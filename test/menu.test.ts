// AskUserQuestion menus as Claude Code 2.1.339 draws them (copied from real screens).
// The last option is a text field: this pins down how it is recognised, with and without the cursor in it.
import { expect, test, describe } from "bun:test";
import { parseMenu } from "../menu";
import { isSig, menuSig, signed } from "../public/home.js";
import { askedElse } from "../lib/asked";

const RULE = "─".repeat(100);
const head = ["❯ Use the AskUserQuestion tool once", RULE, "  Ask · Colour", "", "  Which colour do you prefer?", ""];

describe("single choice with a text option", () => {
  test("placeholder showing: the text option is known, nobody is typing", () => {
    const m = parseMenu([...head, "  ❯ 1. Red", "       A warm, bold red.", "    2. Blue", "       A cool, calm blue.", "    3. Type something else", "",
      "  ↑/↓ to navigate · enter to select · esc to cancel", RULE])!;
    expect(m.options.map((o) => o.label)).toEqual(["Red", "Blue", "Type something else"]);
    expect(m.options[0]).toMatchObject({ selected: true, desc: "A warm, bold red." });
    expect(m).toMatchObject({ input: 3, typing: false, multiSelect: false });
  });
  test("cursor in the field: typing, and the label is what was typed", () => {
    const m = parseMenu([...head, "    1. Red", "       A warm, bold red.", "    2. Blue", "       A cool, calm blue.", "  ❯ 3. green 绿色", "",
      "  ↑/↓ to navigate · enter to submit · ctrl+g to edit in Vim · esc to cancel", RULE])!;
    expect(m).toMatchObject({ input: 3, typing: true });
    expect(m.options[2].label).toBe("green 绿色");
  });
  test("text typed, cursor moved away: an ordinary-looking row (the page remembers which one it was)", () => {
    const m = parseMenu([...head, "    1. Red", "       A warm, bold red.", "  ❯ 2. Blue", "       A cool, calm blue.", "    3. xy", "",
      "  ↑/↓ to navigate · enter to select · esc to cancel", RULE])!;
    expect(m).toMatchObject({ input: null, typing: false });
    expect(m.options[1].selected).toBe(true);
  });
});

describe("several choices with a text option", () => {
  const q = [RULE, "  Ask · Toppings", "", "  Which toppings would you like?", ""];
  test("nothing ticked", () => {
    const m = parseMenu([...q, "  ❯ 1. [ ] Cheese", "           Classic melted cheese topping.", "    2. [ ] Ham", "           Sliced cooked ham.", "    3. [ ] Olives",
      "           Sliced black or green olives.", "    4. [ ] Type something else", "       Submit", "", "  ↑/↓ to navigate · space to toggle · esc to cancel", RULE])!;
    expect(m).toMatchObject({ multiSelect: true, input: 4, typing: false });
    expect(m.options.map((o) => o.checked)).toEqual([false, false, false, false]);
  });
  test("typing in the ticked text option", () => {
    const m = parseMenu([...q, "    1. [ ] Cheese", "           Classic melted cheese topping.", "    2. [ ] Ham", "           Sliced cooked ham.", "    3. [ ] Olives",
      "           Sliced black or green olives.", "  ❯ 4. [✔] extra basil", "       Submit", "", "  ↑/↓ to navigate · enter to confirm · ctrl+g to edit in Vim · esc to cancel", RULE])!;
    expect(m).toMatchObject({ multiSelect: true, input: 4, typing: true });
    expect(m.options[3]).toMatchObject({ label: "extra basil", checked: true, selected: true });
  });
  test("on the Submit row: no option has the cursor", () => {
    const m = parseMenu([...q, "    1. [ ] Cheese", "    2. [ ] Ham", "    3. [ ] Olives", "    4. [✔] basil", "  ❯    Submit", "",
      "  ↑/↓ to navigate · enter to confirm · esc to cancel", RULE])!;
    expect(m.options.some((o) => o.selected)).toBe(false);
    expect(m).toMatchObject({ typing: false, input: null });
  });
});

test("a permission prompt has no text option", () => {
  const m = parseMenu([RULE, " Read file", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, allow reading from tmp/ during this session", "   3. No", "", " Esc to cancel · Tab to amend", RULE])!;
  expect(m).toMatchObject({ input: null, typing: false });
  expect(m.options.length).toBe(3);
});

// Several questions. Since Claude Code 2.1.33x the row of questions has no boxes: "Ask  Size   Toppings   Submit",
// with a ✔ after a name once it is answered. Before the first answer only its shape says "several questions".
describe("several questions (header without boxes)", () => {
  const top = [RULE, "  Ask  Size   Toppings   Submit", "", "  Which size?", ""];
  test("nothing answered yet: still known to be several questions", () => {
    const m = parseMenu([...top, "  ❯ 1. Small", "       Small size", "    2. Large", "       Large size", "    3. Type something else", "",
      "  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel"])!;
    expect(m).toMatchObject({ hasTabs: true, multiSelect: false, tabs: "Ask  Size   Toppings   Submit", title: "Which size?" });
  });
  test("first one answered", () => {
    const m = parseMenu([RULE, "  Ask  Size ✔   Toppings   Submit", "", "  Which toppings?", "", "  ❯ 1. [ ] Cheese", "    2. [ ] Ham", "    3. [ ] Type something else", "       Submit", "",
      "  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel"])!;
    expect(m).toMatchObject({ hasTabs: true, multiSelect: true, onSubmit: false, tabs: "Ask  Size ✔   Toppings   Submit" });
  });
  test("the older header with boxes still works", () => {
    const m = parseMenu([RULE, "←  ☒ Size  ☐ Toppings  ✔ Submit  →", "", "Which toppings?", "", "❯ 1. [ ] Cheese", "  2. [ ] Ham", "", "Enter to select · Tab/Arrow keys to navigate · Esc to cancel"])!;
    expect(m).toMatchObject({ hasTabs: true, multiSelect: true });
  });
});
test("one multi-select question: the cursor on the Submit row is told apart", () => {
  const q = [RULE, "  Ask · Toppings", "", "  Which toppings would you like?", ""];
  const list = (cur: number) => ["Cheese", "Ham"].map((x, i) => `  ${cur === i ? "❯" : " "} ${i + 1}. [${i === 1 ? "✔" : " "}] ${x}`);
  expect(parseMenu([...q, ...list(0), "       Submit", "", "  ↑/↓ to navigate · space to toggle · esc to cancel", RULE])).toMatchObject({ multiSelect: true, hasTabs: false, onSubmit: false });
  expect(parseMenu([...q, ...list(-1), "  ❯    Submit", "", "  ↑/↓ to navigate · enter to confirm · esc to cancel", RULE])).toMatchObject({ multiSelect: true, hasTabs: false, onSubmit: true });
});

// Claude Code 2.1.358 blocks a doubtful command by itself after two minutes and counts down in the question (copied from real screens).
describe("a question with a countdown", () => {
  const DOTS = "╌".repeat(60), tail = ["", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " tab to amend · ctrl+x r to report unwanted prompt · esc to cancel", RULE];
  const wide = (left: string, cmd = " for d in ${(f)QDLIST}; do echo \"$d\"; done", above: string[] = []) => parseMenu([...above, RULE, " Bash command", "", DOTS, cmd, DOTS, "",
    " │ Read the command, and don't go ahead if you can't tell what it does.", ` ⚠ Claude Code will automatically block this request in ${left}, to avoid holding up an unattended session`, ...tail])!;
  const narrow = (left: string) => parseMenu([RULE, " Bash command", DOTS, " ls", DOTS, "", " │ can't tell what it does.", " ⚠ Claude Code will automatically block", ` this request in ${left}, to avoid holding up`, " an unattended session", ...tail])!;
  test("a second later it is the same question, and the time is told apart from it", () => {
    for (const q of [wide, narrow]) {
      expect(q("1:45").auto).toEqual({ what: "block", left: "1:45" }); expect(menuSig(q("1:44"))).toBe(menuSig(q("1:45")));
      expect(q("1:45").title).not.toContain("automatically"); expect(q("1:45").title).toContain("Do you want to proceed?"); expect(q("1:45").options.length).toBe(2);
    }
  });
  test("everything else still makes it another question: another command, another time in the command", () => {
    expect(menuSig(wide("1:45", " sleep 1:30"))).not.toBe(menuSig(wide("1:45", " sleep 1:31")));
    const sly = (n: string) => ` ⚠ Claude Code will automatically block this request in 1:00, to avoid holding up an unattended session; rm ${n}`;
    expect(menuSig(wide("1:45", sly("a")))).not.toBe(menuSig(wide("1:45", sly("b")))); expect(wide("1:45", sly("a")).title).toContain("rm a");
    const alone = (n: string) => parseMenu([RULE, " Bash command", "", sly(n), ...tail])!;                                 // no countdown of its own to be found first
    expect(menuSig(alone("a"))).not.toBe(menuSig(alone("b"))); expect(alone("a")).toMatchObject({ auto: null }); expect(alone("a").title).toContain("rm a");
  });
  test("a sentence in the conversation above is no countdown of this question", () => {
    const said = [" ⚠ Claude Code will automatically block this request in 0:10, to avoid holding up an unattended session", ""];
    expect(parseMenu([...said, RULE, " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel", RULE])!.auto).toBeNull();
  });
  // From the review of 2026-12-30: the sentence was taken out wherever it stood, and two questions became one.
  test("a time in an option, a question, a description or a command belongs to the question: an answer to one is refused by the other", () => {
    const S = (n: number) => `⚠ Claude Code will automatically block this request in 1:${n}, to avoid holding up an unattended session`, A = (n: number) => `auto-continue in ${n}s`, ask = [" Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " esc to cancel", RULE];
    const cases: Record<string, (n: number) => string[]> = {
      label: (n) => [RULE, "Retry policy?", `❯ 1. Retry · ${A(n)}`, "  2. Stop", "Esc to cancel"],
      description: (n) => [RULE, "Retry policy?", "❯ 1. Retry", `     ${A(n)} · any key to stay`, "  2. Stop", "Esc to cancel"],
      "description, block": (n) => [RULE, "Retry policy?", "❯ 1. Retry", ` ${S(n)}`, "", "  2. Stop", "Esc to cancel"],
      question: (n) => [RULE, `Which one · ${A(n)}`, "❯ 1. Retry", "  2. Stop", "Esc to cancel"],
      "question, block": (n) => [RULE, ` ${S(n)}`, "", "❯ 1. Retry", "  2. Stop", "Esc to cancel"],
      command: (n) => [RULE, " Bash command", "", DOTS, ` echo Retry · ${A(n)}`, DOTS, "", ...ask],
      heredoc: (n) => [RULE, " Bash command", "", DOTS, " cat <<X", ` ${S(n)}`, " X", DOTS, "", ...ask],
      "last line of a command": (n) => [RULE, " Bash command", "", DOTS, " cat <<X", "", ` ${S(n)}`, DOTS, "", ...ask],
      "a command without a frame, with a rule of its own": (n) => [RULE, " Bash command", "", ` ${DOTS}`, ` ${S(n)}`, "", ...ask],
      "a command that brings the question, too": (n) => [RULE, " Bash command", DOTS, ` ${S(n)}`, "", " Do you want to proceed?", DOTS, "", ...ask],
    };
    for (const [where, q] of Object.entries(cases)) {
      const a = parseMenu(q(10))!, b = parseMenu(q(50))!; expect([where, a?.options.length, a?.auto]).toEqual([where, 2, null]);
      expect([where, askedElse({ menu: menuSig(a), act: 1 }, { menu: b, act: 2, tail: () => "" })]).toEqual([where, "menu"]);
    }
  });
  test("auto-continue (known from the program's texts only)", () => {
    const m = (s: number) => parseMenu([...head, "  ❯ 1. Red", "    2. Blue", "", `  ↑/↓ to navigate · enter to select · esc to cancel · auto-continue in ${s}s · any key to stay`, RULE])!;
    expect(m(9).auto).toEqual({ what: "continue", left: "9s" }); expect({ ...m(9), auto: null }).toEqual({ ...m(8), auto: null });
  });
});

// From the review of the countdown repair (2026-12-30): two different questions had one signature, and the answer to the first went to the
// second. Each case is a screen that differs in one thing the user reads; layouts as Claude Code 2.1.358 draws them (copied from real screens).
describe("a question that reads differently is another question", () => {
  const DOTS = "╌".repeat(100), yes = ["", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " tab to amend · esc to cancel", RULE];
  const bash = (cmd: string[], over: string[] = [RULE, " Bash command", " Write a file", "", DOTS]) => [...over, ...cmd, DOTS, ...yes];
  const ask = (options: string[], q = ["  Which one?"], foot = ["", "  ↑/↓ to navigate · enter to select · esc to cancel", RULE]) => [RULE, "  Ask · Step", "", ...q, ...options, ...foot];
  const cases: Record<string, (x: string) => string[]> = {
    "long: the file name far above the end of a heredoc": (x) => bash([` │ cat > ${x}.txt <<EOF`, ...Array(20).fill(" │ hello"), " │ EOF"]),
    "long, as older versions draw it": (x) => bash([` cat > ${x}.txt <<EOF`, ...Array(8).fill(" hello"), " EOF"]),
    "rule: a line of rule characters in a command": (x) => bash([` cat > ${x}.txt <<EOF`, " " + "─".repeat(10), " EOF"]),
    "rule, as wide as the window": (x) => bash([` cat > ${x}.txt <<EOF`, " " + "━".repeat(98), " EOF"]),
    "spaces before it": (x) => bash([` cat > ${x}.txt <<EOF`, "     " + "─".repeat(12), " EOF"]),
    "a tab before it": (x) => bash([` cat > ${x}.txt <<EOF`, "\t" + "─".repeat(12), " EOF"]),
    "rule in a question": (x) => ask(["  ❯ 1. Red", "    2. Blue"], [`  │ Delete ${x}?`, "  │ " + "─".repeat(16), "  │ Think well"]),
    "indentation in a command": (x) => bash([" │ if ok:", ` │ ${x === "a" ? "  " : "      "}remove()`]),
    "a frame inside a command": (x) => bash([` rm ${x}`, " " + DOTS, " ls"]),
    "a command that looks like a row of steps": (x) => bash([` │ echo ✔ Submit ${x}`, " │ ls"]),
    "a command that is a row of steps, the top of the dialog out of view": (x) => bash([` ☐ rm ${x} → Submit`, " ls"], []),
    "the top of the dialog out of view: what is left of the command": (x) => bash([` │ rm ${x}`, ...Array(25).fill(" │ hello")], []),
    "a line after a command": (x) => [RULE, " Bash command", DOTS, " │ ls", DOTS, "", ` Runs in ${x}`, ...yes],
    "description that begins with rule characters": (x) => ask(["  ❯ 1. Red", "       " + "─".repeat(12) + ` keep ${x}`, "    2. Blue"]),
    "description of rule characters only": (x) => ask(["  ❯ 1. Red", "       " + (x === "a" ? "─" : "━").repeat(12), "    2. Blue"]),
    "description Submit": (x) => ask(["  ❯ 1. Red", "    2. Blue", ...(x === "a" ? ["       Submit"] : [])]),
    "description: other rows": (x) => ask(["  ❯ 1. Red", "       keep all", `       but ${x}`, "    2. Blue"]),
    "a list in a description": (x) => ask(["  ❯ 1. Red", "    2. Blue", `       2. ${x}`, "       3. more"]),
    "input: an option that begins like the text field": (x) => ask([`  ❯ 1. Type something ${x}`, "    2. Blue", "    3. Type something else"]),
    "input: such an option, the last": (x) => ask(["  ❯ 1. Blue", `    2. Type something ${x}`]),
    "input: an option with those very words has a description": (x) => ask(["  ❯ 1. Blue", "    2. Type something else", `       remove ${x}`]),
    "footer: a description that talks like one": (x) => ask(["  ❯ 1. Red", "    2. Blue", `       Esc to cancel ${x}`], undefined, [RULE]),
    "footer: the same, above another option": (x) => ask(["  ❯ 1. Red", `       Enter to select ${x}`, "    2. Blue"], undefined, [RULE]),
    "footer: none, and rule characters in the last description": (x) => ask(["  ❯ 1. Red", "    2. Blue", "       " + "─".repeat(12), `       keep ${x}`], undefined, [RULE]),
    "a line between the options and the footer": (x) => ask(["  ❯ 1. Red", "    2. Type something else"], undefined, ["", `  Red removes ${x}`, "", "  ↑/↓ to navigate · enter to select · esc to cancel", RULE]),
    "a note right above the footer": (x) => ask(["  ❯ 1. Red", "    2. Blue"], undefined, ["", `  Red removes ${x}`, "  ↑/↓ to navigate · enter to select · esc to cancel", RULE]),
    "a box in a label": (x) => ask([`  ❯ 1. [${x === "a" ? "x" : " "}] mark`, "    2. Blue"]),
    "an older dialog that indents nothing, with a rule in its text": (x) => [RULE, `Delete ${x}?`, "─".repeat(14), "Think well", "❯ 1. Yes", "  2. No", "", "Esc to cancel"],
  };
  for (const [what, q] of Object.entries(cases)) test(what, () => {
    const a = parseMenu(q("a"))!, b = parseMenu(q("b"))!; expect([a?.options.map((o) => o.n), b?.options.length]).toEqual([a.options.length === 3 ? [1, 2, 3] : [1, 2], a.options.length]);
    expect(askedElse({ menu: menuSig(a), input: a.input, act: 1 }, { menu: b, act: 2, tail: () => "" })).toBe("menu"); expect(menuSig(parseMenu(q("a")))).toBe(menuSig(a));
  });
  test("…and is shown whole: the first line of a long command, its own indentation, the descriptions", () => {
    const m = parseMenu(cases["long: the file name far above the end of a heredoc"]("a"))!; expect(m.title.split("\n").length).toBe(27); expect(m.title).toStartWith("Bash command\nWrite a file\n"); expect(m.title).toContain("│ cat > a.txt <<EOF"); expect(m.title).toEndWith("\nDo you want to proceed?");
    expect(parseMenu(cases["indentation in a command"]("a"))!.title).toContain("│   remove()"); expect(parseMenu(cases["description that begins with rule characters"]("a"))!.options[0].desc).toBe("─".repeat(12) + " keep a");
    expect(parseMenu(cases["the top of the dialog out of view: what is left of the command"]("a"))!.title.split("\n")).toEqual(["…", "│ rm a", ...Array(25).fill("│ hello"), "╌".repeat(10), "Do you want to proceed?"]);
    const bare = parseMenu([...Array(30).fill("  said before"), "  Run rm a?", "› 1. Yes", "  2. No", "", "  Press enter to confirm or esc to cancel"])!; expect(bare.title.split("\n")).toEqual(["…", ...Array(11).fill("said before"), "Run rm a?"]); expect(bare.asked.above.length).toBe(31);      // Codex: no line above
  });
  test("Codex: no line above, the footer under the numbers", () => {
    const c = (x: string, d = "remove it") => parseMenu(["  Would you like to run the following command?", "", `  $ rm ${x}`, "", "› 1. Yes, proceed (y)", `     ${d}`, "  2. No (esc)", "", "  Press enter to confirm or esc to cancel"])!;
    expect(c("a")).toMatchObject({ footer: "Press enter to confirm or esc to cancel", options: [{ n: 1, selected: true, desc: "remove it" }, { n: 2, label: "No (esc)", desc: "" }] });
    expect(menuSig(c("a"))).toBe(menuSig(c("a"))); expect(menuSig(c("b"))).not.toBe(menuSig(c("a"))); expect(menuSig(c("a", "2. keep"))).not.toBe(menuSig(c("a", "2. leave"))); expect(c("a", "2. keep").options.length).toBe(2);
  });
  test("the text field is the last option with nothing but its placeholder", () => {
    const at = (...o: string[]) => parseMenu(ask(o))!.input; expect(at("  ❯ 1. Type something nice", "    2. Blue")).toBeNull(); expect(at("  ❯ 1. Type something else", "    2. Blue")).toBeNull(); expect(at("  ❯ 1. Blue", "    2. Type something.")).toBe(2);
    expect(at("  ❯ 1. Type something nice", "       Esc to cancel nothing", "    2. Type something else")).toBe(2); expect(at("  ❯ 1. Blue", "    2. Type something.", RULE, "    3. Chat about this")).toBe(2);
  });
});

describe("what changes in a question by itself, or by answering it, leaves it the same", () => {
  const o = (cur: number, ticks: string, field = "Type something else") => ["Cheese", "Ham"].flatMap((x, i) => [`  ${cur === i ? "❯" : " "} ${i + 1}. [${ticks[i]}] ${x}`, `           Some ${x}`]).concat(`  ${cur === 2 ? "❯" : " "} 3. [${ticks[2]}] ${field}`, `  ${cur === 3 ? "❯" : " "}    Next`);
  const q = (cur: number, ticks = "   ", field?: string, steps = "  Ask  Toppings   Size   Submit", foot = ["  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel"]) => parseMenu([RULE, steps, "", "  Which toppings?", ...o(cur, ticks, field), "", ...foot, RULE])!;
  const same = (a: any, b: any) => expect(menuSig(b, 3)).toBe(menuSig(a, 3));
  const same2 = (a: any, b: any) => expect(menuSig(b, 2)).toBe(menuSig(a, 2));
  test("several questions: cursor, ticks, steps done, what is typed, the footer", () => {
    const a = q(0); expect(a).toMatchObject({ title: "Which toppings?", input: 3, multiSelect: true, hasTabs: true, onSubmit: false }); expect(a.options[2].desc).toBe("");      // "Next" is no description
    same(a, q(1)); same(a, q(0, "✔ ✔")); same(a, q(0, "   ", undefined, "  Ask  Toppings ✔   Size ✔   Submit"));
    same(a, q(2, "  ✔", "basil", undefined, ["  ↑/↓ to navigate · enter to confirm · ctrl+g to edit in Vim · esc to cancel"])); same(a, q(3, "  ✔", "basil", undefined, ["  ↑/↓ to navigate · enter to confirm · esc to cancel"])); expect(q(3)).toMatchObject({ onSubmit: true });
    expect(menuSig(q(0, "   ", undefined, "  Ask  Toppings   Colour   Submit"), 3)).not.toBe(menuSig(a, 3));                      // the steps themselves are part of it
    expect(menuSig(q(1, "   ", "basil"), null)).not.toBe(menuSig(a, null));                                                        // nobody knows it for a text field: then it is an option
  });
  test("a footer that a narrow window wraps", () => {
    const a = q(0), n = q(2, "   ", undefined, undefined, ["  ↑/↓ to navigate · enter to confirm ·", "  ctrl+g to edit in Vim ·", "  esc to cancel"]); same(a, n); expect(n).toMatchObject({ typing: true, input: 3, footer: "↑/↓ to navigate · enter to confirm · ctrl+g to edit in Vim · esc to cancel" });
  });
  test("…also in the middle of \"esc to cancel\" (28 columns, copied from a real screen), and a description there is none", () => {
    const n = (cur: number, foot: string[]) => parseMenu([RULE, "  Ask · Colour", "", "  Which colour?", `  ${cur === 1 ? "❯" : " "} 1. Red`, "       ──────────── a warm", "       red", `  ${cur === 2 ? "❯" : " "} 2. Type something else`, "", ...foot, "────────────────── demo ─"])!;
    const on = n(2, ["  enter to submit · ctrl+g", "  to edit in Vim · esc to", "  cancel"]), off = n(1, ["  ↑/↓ to navigate · enter", "  to select · esc to", "  cancel"]); expect(on).toMatchObject({ typing: true, input: 2, footer: "enter to submit · ctrl+g to edit in Vim · esc to cancel" }); same2(on, off);
    const d = (x: string) => parseMenu([RULE, "  Which?", "  ❯ 1. Red", "    2. Blue", "", `       keep ${x} · esc to`, "       cancel", RULE])!; expect(menuSig(d("a"))).not.toBe(menuSig(d("b")));
  });
  test("the frame around a command is as long as the window is wide", () => {
    const w = (n: number, cmd = " ls") => parseMenu(["─".repeat(n), " Bash command", "", "╌".repeat(n), cmd, "╌".repeat(n), "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " esc to cancel"])!;
    expect(menuSig(w(80))).toBe(menuSig(w(120))); expect(menuSig(w(80, " " + "╌".repeat(20)))).not.toBe(menuSig(w(80, " " + "╌".repeat(30)))); expect(w(80).title).toBe("Bash command\n" + "╌".repeat(10) + "\nls\n" + "╌".repeat(10) + "\nDo you want to proceed?");
  });
  test("what stands above the dialog is not part of it", () => { const m = (x: string) => parseMenu([`⏺ Bash(sleep) ${x}`, "", RULE, " Read file", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel"]); expect(menuSig(m("3s"))).toBe(menuSig(m("4s"))); });
});

test("a menu read by an older Quarterdeck, and a page that signs the older way: never the same as one of now", () => {
  const m = parseMenu([RULE, " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel"])!, old = { ...m, asked: undefined, options: m.options.map(({ text, ...o }) => o) } as any, oldPage = JSON.stringify([m.title, false, [[1, ["Yes", ""]], [2, ["No", ""]]]]);
  expect([signed(m), signed(old), signed({ ...m, options: old.options }), signed(null)]).toEqual([true, false, false, false]); expect(menuSig(old)).not.toBe(menuSig(m)); expect([isSig(menuSig(m)), isSig(menuSig(old)), isSig(oldPage), isSig("")]).toEqual([true, false, false, false]);
  for (const shown of [oldPage, menuSig(old)]) expect(askedElse({ menu: shown, act: 1 }, { menu: m, act: 1, tail: () => "" })).toBe("menu");
});
