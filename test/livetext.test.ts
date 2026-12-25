// The live preview is read off Claude Code's terminal screen — an interface nobody promised to keep stable.
// These tests replay screens recorded from real sessions (test/fixtures) and pin down the behaviours that broke
// before: text typed again and again, tables glued into a paragraph, a blinking tool line taken for a reply.
// When a Claude Code update changes how it draws, record new screens (see test/README.md) and run this again.
import { expect, test, describe } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { liveText, liveMerge, liveTool } from "../lib/livetext";

const fx = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
const RULE = "─".repeat(100);
const footer = (busy = true) => ["", "✻ Churning… (3s · ↓ 1.2k tokens)", "", RULE, "❯ ", RULE, `  ⏵⏵ auto mode on (shift+tab to cycle)${busy ? " · esc to interrupt" : ""}`];

// What the page would show: every update the server would send, in order.
function replay(name: string) {
  const { cols, frames } = JSON.parse(fx(name)) as { cols: number; frames: string[][] };
  const sent: string[] = []; let acc = "";
  for (const lines of frames) {
    const live = liveText(lines, cols);
    acc = live ? liveMerge(acc, live) : "";
    if (acc && acc !== sent[sent.length - 1]) sent.push(acc);
  }
  return sent;
}
// A "jump" = the page would visibly lose or replace what it already showed: the text gets much shorter, or less
// than 60 % of what was shown is still there at the start. (A corrected character or a re-joined line is not a jump.)
function jumps(sent: string[]) {
  let n = 0;
  for (let k = 1; k < sent.length; k++) {
    const a = sent[k - 1], b = sent[k]; let i = 0; const m = Math.min(a.length, b.length); while (i < m && a[i] === b[i]) i++;
    if (b.length < a.length - 80 || i < 0.6 * a.length) n++;
  }
  return n;
}
const longLines = (t: string) => t.split("\n").filter((l) => l.trim().length > 30);

describe("a streamed reply (recorded)", () => {
  const sent = replay("stream-reply.json"); const last = sent[sent.length - 1];
  test("is previewed", () => { expect(sent.length).toBeGreaterThan(8); expect(last.length).toBeGreaterThan(1500); });
  test("never jumps back", () => expect(jumps(sent)).toBe(0));
  test("contains no terminal chrome", () => { expect(last).not.toMatch(/tmux focus-events|esc to interrupt|[┌├└│]/); });
  test("has no repeated lines", () => { const l = longLines(last); expect(new Set(l).size).toBe(l.length); });
});

describe("a long streamed reply whose top scrolls off the screen (recorded)", () => {
  const sent = replay("stream-long-reply.json"); const last = sent[sent.length - 1];
  test("is kept from its beginning to its end", () => {
    expect(last.startsWith("DNS 解析的工作原理")).toBe(true);
    expect(last).toContain("总结来说，DNS 解析是一套以层次化命名空间为基础");
    expect(last.length).toBeGreaterThan(3500);
  });
  test("never jumps back", () => expect(jumps(sent)).toBe(0));
  test("has no repeated lines", () => { const l = longLines(last); expect(new Set(l).size).toBe(l.length); });
  test("its table arrives as one Markdown table", () => {
    const rows = last.split("\n").filter((l) => l.startsWith("|"));
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(rows.filter((l) => /^\|( --- \|)+$/.test(l)).length).toBe(1);      // one header rule, not one per screenful
  });
});

describe("a table drawn by the terminal (recorded)", () => {
  const raw = fx("table-screen.txt").split("\n");
  const start = raw.findIndex((l) => l.startsWith("⏺ ")), end = raw.findIndex((l) => l.startsWith("✻ "));
  const reply = raw.slice(start, end);
  const screen = (n: number) => [...raw.slice(0, start), ...reply.slice(0, n), ...footer()];
  test("becomes a Markdown table, wrapped cells joined", () => {
    const t = liveText(screen(reply.length), 100)!.text;
    expect(t).toContain("| Name | What it does in one long sentence of about 25 words | 状态 |\n| --- | --- | --- |");
    expect(t).toContain("| Bash | Executes shell commands in the working directory, letting you run builds, tests, scripts, and git operations, with the output returned for inspection and follow-up actions. | 可用，需按权限模式确认 |");
    expect(t).not.toMatch(/[┌├└│┬┼┴]/);
    expect(t.startsWith("本会话中三个常用工具的简要说明如下。")).toBe(true);
    expect(t.trim().endsWith("以上是当前会话中最常用的三个工具概览。")).toBe(true);
  });
  test("half-drawn: only finished rows, always with a header rule", () => {
    for (let n = 4; n < reply.length; n++) {
      const t = liveText(screen(n), 100)?.text || "";
      const rows = t.split("\n").filter((l) => l.startsWith("|"));
      if (rows.length) expect(rows[1]).toMatch(/^\|( --- \|)+$/);
      expect(t).not.toMatch(/[┌├└│]/);
    }
  });
});

describe("what is not a reply", () => {
  const prose = ["⏺ The fix is in and the tests pass.", "", "  Next I will look at the retry policy."];
  test("nothing while no turn is running", () => expect(liveText([...prose, ...footer(false)], 100)).toBeNull());
  test("a tool call", () => expect(liveText(["⏺ Bash(npm test)", "  ⎿  Running…", ...footer()], 100)).toBeNull());
  test("text with a tool under it: the text alone, marked as settled", () => {
    const r = liveText(["⏺ I will start by running the loop.", "", "  Running 1 shell command · 6s…", "  ⎿  $ for i in 1 2 3; do echo $i; done (7s · 4 lines)", "     (ctrl+b to run in background)", ...footer()], 100)!;
    expect(r).toMatchObject({ text: "I will start by running the loop.", settled: true });
    expect(liveText(["⏺ Running 1 shell command · 2s…", "  ⎿  $ sleep 6", ...footer()], 100)).toBeNull();
  });
  test("a collapsed tool line — with its bullet and with the bullet blinked off", () => {
    for (const line of ["⏺ Running 1 shell command…", "  Running 1 shell command…", "  Ran 2 shell commands", "⏺ Reading 3 files… (ctrl+o to expand)"]) {
      const r = liveText([...prose, "", line, ...footer()], 100);
      expect(!r || (r.settled === true && !/shell command|Reading 3 files/.test(r.text))).toBe(true);
    }
  });
  test("plain prose is un-wrapped and otherwise untouched", () => {
    const t = liveText(["⏺ " + "word ".repeat(19).trim(), "  continues on the next line because the terminal wrapped it here and so on", "", "  Second paragraph.", ...footer()], 100)!.text;
    expect(t).toBe("word ".repeat(19) + "continues on the next line because the terminal wrapped it here and so on\n\nSecond paragraph.");
  });
  test("a sentence that merely starts like a tool line stays", () => {
    const t = liveText(["⏺ Running the migration took 3 minutes, and here is what it changed in the schema.", ...footer()], 100);
    expect(t?.text).toContain("Running the migration");
  });
});

describe("joining a scrolled reply to its beginning", () => {
  const prev = "Title\n\nFirst paragraph of the answer, long enough to be found again.\nSecond line of the answer that is also long enough.\nThird line, the last one that was seen so far.";
  test("a screen that is not scrolled replaces everything", () => expect(liveMerge(prev, { text: "new", partial: false })).toBe("new"));
  test("the tail is appended where it overlaps", () => {
    const tail = "Second line of the answer that is also long enough.\nThird line, the last one that was seen so far.\nAnd a fourth line that is new.";
    expect(liveMerge(prev, { text: tail, partial: true })).toBe(prev + "\nAnd a fourth line that is new.");
  });
  test("a first line cut in the middle does not prevent the join", () => {
    const tail = "at is also long enough.\nThird line, the last one that was seen so far.\nAnd a fourth line that is new.";
    expect(liveMerge(prev, { text: tail, partial: true })).toBe(prev + "\nAnd a fourth line that is new.");
  });
  test("no overlap but clearly the same reply: keep what we have", () => {
    const tail = "xx\nThird line, the last one that was seen so far.";       // too little to join on, yet part of prev
    expect(liveMerge(prev + "\n" + "y".repeat(30), { text: "zz " + "Third line, the last one that was seen so far.", partial: true }).startsWith("Title")).toBe(true);
    expect(tail.length).toBeGreaterThan(0);
  });
  test("something unrelated is a new reply", () => expect(liveMerge(prev, { text: "A completely different text that shares nothing with it at all.", partial: true })).toBe("A completely different text that shares nothing with it at all."));
  test("a screen that starts inside a table does not add a second header rule", () => {
    const table = "Intro line of some length here.\n\n| Name | Role |\n| --- | --- |\n| alpha one | first role in the table |\n| beta two | second role in the table |";
    const tail = "| beta two | second role in the table |\n| --- | --- |\n| gamma three | third role in the table |";
    const out = liveMerge(table, { text: tail, partial: true });
    expect(out).toBe(table + "\n| gamma three | third role in the table |");
  });
});

describe("text, a running shell command, more text (recorded)", () => {
  const { cols, frames } = JSON.parse(fx("tool-run.json")) as { cols: number; frames: string[][] };
  const texts = frames.map((l) => liveText(l, cols)?.text || "");
  test("the tool's status is never previewed as reply text", () => {
    for (const t of texts) expect(t).not.toMatch(/shell command|ctrl\+b to run|⎿|\(\d+s · \d+ lines?\)/);
  });
  test("a finished sentence is not previewed again while its command runs", () => {
    const running = frames.map((l, i) => (liveTool(l) ? i : -1)).filter((i) => i >= 0);
    expect(running.length).toBeGreaterThan(10);
    // …it may still be handed out, but only marked as settled (the page then drops it if it already shows that message)
    for (const i of running) { const r = liveText(frames[i], cols); expect(!r || r.settled === true).toBe(true); }
  });
  test("the text written between the two commands and after them is previewed", () => {
    expect(texts.some((t) => t.includes("tick loop finished"))).toBe(true);
    expect(texts.filter(Boolean).length).toBeGreaterThan(3);
  });
  test("the running command reports its time and a growing number of lines", () => {
    const runs = frames.map((l) => liveTool(l)).filter(Boolean) as { secs: string; lines: number | null }[];
    const counts = runs.map((r) => r.lines).filter((n): n is number => n !== null);
    expect(Math.max(...counts)).toBeGreaterThanOrEqual(7);
    expect(runs.every((r) => /^\d+(m \d+)?s$/.test(r.secs))).toBe(true);
  });
  test("nothing is reported when no command runs", () => {
    expect(liveTool(["⏺ All done.", "", "─".repeat(100), "❯ ", "─".repeat(100), "  ⏵⏵ auto mode on"])).toBeNull();
    expect(liveTool(frames[frames.length - 1])).toBeNull();
  });
});

// Claude Code 2.1.358: a running tool is a block of its own under the text; its bullet blinks and its "⎿" line comes late.
{
  const screen = (bullet: boolean, sub: string[], gap = true) => [
    "❯ run three timed commands",
    "",
    "⏺ I'm about to run a short shell command that sleeps and then prints one, which confirms that the shell can run a",
    "  delayed command. It doesn't touch any files, so no worktree is needed.",
    ...(gap ? [""] : []),
    `${bullet ? "⏺" : " "} Running 1 shell command…`,
    ...sub,
    "", "", "",
    "✽ Seasoning… (2s · ↓ 233 tokens)",
    "",
    "─".repeat(120),
    "❯ ",
    "─".repeat(120),
    "  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt",
  ];
  const subs = [[], ["  ⎿  $ sleep 14; echo one"], ["  ⎿  $ sleep 14; echo one (4s)", "     (ctrl+b to run in background)"]];
  test("while a tool runs, the text above it stays — whatever the bullet and the '⎿' line are doing", () => {
    const want = liveText(screen(true, subs[1]), 120);
    expect(want?.text).toContain("no worktree is needed.");
    expect(want?.text).not.toContain("Running 1 shell");
    expect(want?.settled).toBe(true);
    for (const gap of [true, false]) for (const sub of subs) for (const bullet of [true, false]) expect(liveText(screen(bullet, sub, gap), 120)).toEqual(want);
  });
  test("a tool running under another tool call, or under the prompt, previews nothing", () => {
    const top = (above: string[]) => [...above, "", "⏺ Running 1 shell command…", "  ⎿  $ ls", "", "✽ Seasoning… (2s)", "", "─".repeat(120), "❯ ", "─".repeat(120), "  esc to interrupt"];
    expect(liveText(top(["⏺ Read 2 files (ctrl+o to expand)"]), 120)).toBeNull();
    expect(liveText(top(["❯ list the files"]), 120)).toBeNull();
    expect(liveText(top(["⏺ Bash(ls)", "  ⎿  a.txt"]), 120)).toBeNull();
  });
}
