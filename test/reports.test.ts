// Reports of a project's threads: the rules that need no server (lib/reports.ts), and what they rest on (lib/notes.ts, lib/phase.ts, lib/codex.ts).
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger, MAX_TRIES, OPENING, changedSince, cutMiddle, deliveryStep, isNews, listOf, msgMark, parseBlock, parseReview, readPicture, reportIn, reportText, settleMs, statusFiles, type Report } from "../lib/reports";
import { Limiter, backgroundOnly, reviewTask, threadBrief, threadState } from "../lib/projects";
import { draftIn, notesOf, type Cell } from "../lib/notes";
import { phaseOfLines } from "../lib/phase";
import { codexMark, codexState } from "../lib/codex";
// @ts-ignore — a plain browser module
import { parseReport } from "../public/pjtext.js";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-reports-"))); afterAll(() => rmSync(T, { recursive: true, force: true }));
const rec = (more: Partial<Report> = {}): Report => ({ project: "p1", n: 7, thread: "alpha", agent: "claude", node: "", at: 1, state: "idle", text: "All done.", msg: "m#1", files: [], block: null, delivery: { state: "waiting", tries: 0 }, ...more });

test("a long report keeps its beginning and its end, and a line says how much is missing and how to read it", () => {
  const text = "BEGIN " + "x".repeat(11_980) + "\nLAST-LINE-MARK", s = reportText(rec({ text }), 8000, "QD -p p1");
  expect(s).toContain("BEGIN "); expect(s.endsWith("LAST-LINE-MARK")).toBe(true);
  const m = /\[… (\d+) characters left out here\. To read all of it: QD -p p1 report alpha 7 …\]/.exec(s)!; expect(m).not.toBeNull();
  const [a, b] = cutMiddle(text, 8000, "X").split(/\n\n\[… \d+ characters[^\n]*\]\n\n/); expect(a.length + b.length + Number(m[1])).toBe(text.length); expect(a.length + b.length).toBe(8000);
  expect(reportText(rec({ text: "y".repeat(8000) }), 8000)).not.toContain("left out");         // at the limit: whole
  const smile = cutMiddle("😀".repeat(3000), 1001, "X"); expect(smile.isWellFormed()).toBe(true);
});
test("files: at most twenty names, then how many more; and what the user wrote to the thread", () => {
  const s = reportText(rec({ files: Array.from({ length: 23 }, (_, i) => `f${i}.ts`), user: ["use the blue one"] }));
  expect(s).toContain("(23): f0.ts,"); expect(s).toContain("f19.ts, +3 more"); expect(s).not.toContain("f20.ts"); expect(s).toContain('The user wrote to this thread directly: "use the blue one"');
  const bare = reportText(rec()); expect(bare).not.toContain("Files it"); expect(bare).not.toContain("The user wrote");
});
test("the page recognises each kind of report, with its number", () => {
  expect(parseReport(reportText(rec({ text: "候选版 13 通过。\n下一步：发布。" })))).toEqual({ name: "alpha", agent: "claude", n: 7, kind: "stopped", body: "候选版 13 通过。\n下一步：发布。" });
  expect(parseReport(reportText(rec({ state: "asking", needs: "Which\nrouter?" })))).toEqual({ name: "alpha", agent: "claude", n: 7, kind: "asking", body: "Which router?" });
  expect(parseReport(reportText(rec({ state: "gone" })))).toMatchObject({ kind: "closed", n: 7 });
  expect(parseReport("[report from thread x (claude)] It has stopped. Its last message:\nsee (report #3)")).toEqual({ name: "x", agent: "claude", kind: "stopped", body: "see (report #3)" });   // from before there were numbers
});

test("the opening block, as it is asked for and as it may come back", () => {
  const plain = "RESULT: The parser works.\nNEEDS THE USER: 1. Keep v2.1 or not? 2. Which name?\nNOT VERIFIED: nothing\n\nDetails: RESULT: no";
  expect(parseBlock(plain)).toMatchObject({ result: "The parser works.", needs: ["Keep v2.1 or not?", "Which name?"], unverified: [] });
  expect(plain.slice(parseBlock(plain)!.end).trim()).toBe("Details: RESULT: no");
  expect(parseBlock("**RESULT:** Done\n**NEEDS THE USER**:\n1. Merge it?\n2. Delete the old one?\n\n**NOT VERIFIED:** the iPad; the phone\n\n- not part of it")).toMatchObject({ result: "Done", needs: ["Merge it?", "Delete the old one?"], unverified: ["the iPad", "the phone"] });
  expect(parseBlock("**结果**：做完了。\n**需要创始人决定**：1、要不要上线？2、用哪个名字？\n没验证：无\n\n细节……")).toMatchObject({ result: "做完了。", needs: ["要不要上线？", "用哪个名字？"], unverified: [] });
  expect(parseBlock("RESULT: ok\nNEEDS THE USER: nothing\nNOT VERIFIED: nothing\nThen I changed a.ts")).toMatchObject({ needs: [], unverified: [] });
});
test("a message without the block has none, and one that mentions the labels later neither", () => {
  expect(parseBlock("I fixed it.")).toBeNull(); expect(parseBlock("")).toBeNull();
  expect(parseBlock("a\nb\nc\nd\nRESULT: x")).toBeNull(); expect(parseBlock("The RESULT: is fine")).toBeNull(); expect(parseBlock("RESULTS: 3 of 5")).toBeNull();
  expect(listOf("It takes 2. 5 seconds")).toEqual(["It takes 2. 5 seconds"]); expect(listOf("None.")).toEqual([]);
});
test("a reviewer's verdict, whom it is about, and the first finding", () => {
  const s = "RESULT: REVIEW of alpha: PROBLEMS — two mistakes\nNEEDS THE USER: 1. Is this wanted?\nNOT VERIFIED: nothing\n\nFindings:\n1. **a.ts:3** loses the last line\n2. b.ts:9 typo";
  expect(parseReview(s)).toEqual({ of: "alpha", verdict: "PROBLEMS", first: "a.ts:3 loses the last line" });
  expect(parseReview("REVIEW of 固件: OK\n- all fine")).toEqual({ of: "固件", verdict: "OK", first: "" });
  expect(parseReview("I looked at it: OK")).toBeNull(); expect(parseReview("REVIEW of x: OKAY-ish")).toBeNull();
});
test("every thread and every reviewer is asked for the block; the reviewer gets the branch by its full name", () => {
  const p: any = { name: "P", instructions: "", notes: [], roots: [] }, task = reviewTask("mul", "/p", "worktree-mul", 2, "START" + "z".repeat(30_000) + "END-OF-REPORT");
  for (const l of ["RESULT:", "NEEDS THE USER:", "NOT VERIFIED:", "600 characters"]) expect(OPENING).toContain(l);
  expect(threadBrief(p, "x", task)).toContain(OPENING); expect(threadBrief(p, "x", "t").split("\nYour task:")[0]).toContain(OPENING);   // the second is what a handed-over thread gets
  const cmds = [...task.matchAll(/git -C "\/p" (?:log|diff|archive)[^\n]*?(\S*worktree-mul)/g)].map((m) => m[1].replace(/^HEAD\.+/, "")); expect(cmds).toEqual(["refs/heads/worktree-mul", "refs/heads/worktree-mul", "refs/heads/worktree-mul"].slice(0, cmds.length)); expect(cmds.length).toBeGreaterThan(1);
  expect(task).toContain("END-OF-REPORT"); expect(task).toContain("characters left out");
});

test("a thread is finished only when nothing of its own still runs; one that has said nothing is still starting", () => {
  const t: any = { name: "a", agent: "claude", node: "", at: 1 };
  expect(threadState(t, { phase: "idle", bg: 1 }, undefined)).toBe("working"); expect(threadState(t, { phase: "idle" }, undefined)).toBe("idle"); expect(threadState(t, { phase: "waiting", bg: 1 }, undefined)).toBe("asking");
  expect(backgroundOnly(t, { phase: "idle", bg: 1 })).toBe(true); expect(backgroundOnly(t, { phase: "working", bg: 1 })).toBe(false);
  expect(threadState(t, { phase: "idle", fresh: true }, undefined)).toBe("starting");
  expect(phaseOfLines([JSON.stringify({ type: "attachment", attachment: { type: "hook_success" } })])).toEqual({ phase: "idle", none: true });
  expect(settleMs("codex", "idle")).toBeGreaterThan(settleMs("claude", "idle"));
});
test("no message is no news, the same message is none either — the same words in a new message are", () => {
  const a = msgMark({ id: "u1:0", text: "done" }), b = msgMark({ id: "u2:0", text: "done" });
  expect(msgMark({ id: "u", text: "  \n" })).toBe(""); expect(msgMark(undefined)).toBe(""); expect(isNews("", undefined)).toBe(false);
  expect(isNews(a, a)).toBe(false); expect(isNews(b, a)).toBe(true); expect(isNews(a, "")).toBe(true);
  expect(isNews(msgMark({ text: "done" }), a)).toBe(false);                    // a machine that does not send ids: by the words
});
test("a Codex turn longer than what was read of it is not over", () => {
  const start = '{"type":"event_msg","payload":{"type":"task_started"}}\n', noise = '{"type":"response_item"}\n'.repeat(50), end = '{"payload":{"type":"task_complete"}}\n';
  expect(codexMark(noise)).toBe(""); expect(codexMark(start + noise)).toBe("working"); expect(codexMark(start + noise + end)).toBe("done"); expect(codexState(start + noise, 1e9)).toBe("working");
});

const peer = (text: string) => `<cross-session-message from="uds:/tmp/x.sock" from-name="Quarterdeck" from-mode="prompting" from-plugin="qd-post">\n${text}\n</cross-session-message>`;
const typed = (text: string) => JSON.stringify({ type: "user", message: { role: "user", content: text } });
test("a report counts as seen only when the coordinator's transcript has it as a message", () => {
  const s = reportText(rec());
  expect(reportIn(typed(s))).toEqual({ n: 7, how: "read" }); expect(reportIn(typed(`<pasted_content id="a1">\n${s}\n</pasted_content id="a1">`))).toEqual({ n: 7, how: "read" });
  expect(reportIn(JSON.stringify({ type: "user", isMeta: true, origin: { kind: "peer" }, message: { content: `Another Claude session sent a message:\n${peer(s)}\n\nThis came from another Claude session` } }))).toEqual({ n: 7, how: "read" });
  expect(reportIn(JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt: peer(s), origin: { kind: "peer" } } }))).toEqual({ n: 7, how: "read" });
  expect(reportIn(JSON.stringify({ type: "queue-operation", operation: "enqueue", content: peer(s) }))).toEqual({ n: 7, how: "queued" });
  // quoted by the user, printed by a tool, said by the coordinator, inside another report, taken out of the queue, without a number
  for (const l of [typed("look at this: " + s), JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: s }] } }), JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: s }] } }),
    JSON.stringify({ type: "queue-operation", operation: "remove", content: peer(s) }), typed("[report from thread x (claude)] It has stopped. Its last message:\nold (report #7)"), "not json [report from thread "]) expect(reportIn(l)).toBeNull();
  expect(reportIn(typed(reportText(rec({ n: 8, text: s }))))).toEqual({ n: 8, how: "read" });
});
test("in the Chat view a report that came as a message from another session is a report; anyone else's message is not", () => {
  const s = reportText(rec()), line = (text: string) => ({ type: "user", isMeta: true, origin: { kind: "peer", name: "x", body: text }, message: { content: `Another Claude session sent a message:\n${text}` } });
  expect(notesOf(line(peer(s) + "\n\nThis came from another Claude session — not typed"))).toEqual([{ k: "user", text: s }]);
  expect(notesOf({ type: "attachment", attachment: { type: "queued_command", origin: { kind: "peer" }, prompt: peer(s) } })).toEqual([{ k: "user", text: s }]);
  expect(notesOf(line(peer(s).replace('from-name="Quarterdeck"', 'from-name="other"')))).toMatchObject([{ k: "note", kind: "peer" }]);
  expect(phaseOfLines([JSON.stringify({ type: "system", subtype: "turn_duration" }), JSON.stringify(line(peer(s)))]).phase).toBe("working");      // and it starts a turn
});

test("delivery: held while the coordinator is not clear, sent again when it was not seen, given up visibly", () => {
  const o = { now: 1e6, seen: "" as const, clear: true, busy: false }, sent = (tries: number, ago: number) => ({ state: "sent" as const, tries, sentAt: 1e6 - ago });
  expect(deliveryStep({ state: "waiting", tries: 0 }, o)).toBe("send"); expect(deliveryStep({ state: "waiting", tries: 0 }, { ...o, clear: false })).toBe("wait");
  expect(deliveryStep(sent(1, 5000), o)).toBe("wait"); expect(deliveryStep(sent(1, 20_000), o)).toBe("send"); expect(deliveryStep(sent(1, 20_000), { ...o, clear: false })).toBe("wait");
  expect(deliveryStep(sent(1, 0), { ...o, seen: "read" })).toBe("delivered"); expect(deliveryStep(sent(1, 600_000), { ...o, seen: "queued", busy: true })).toBe("wait");
  expect(deliveryStep(sent(MAX_TRIES, 600_000), o)).toBe("failed"); expect(deliveryStep(sent(MAX_TRIES - 1, 600_000), o)).toBe("send");
});
test("the limiter says whether there is room without counting", () => { const l = new Limiter(1); expect([l.room(0), l.room(0), l.hit(0), l.room(0)]).toEqual([true, true, true, false]); });

const RULE = "─".repeat(40), cells = (s: string, dim = false, cursor = -1): Cell[] => [...s].map((ch, i) => ({ ch, dim: dim && i > 1 && i !== cursor, inverse: i === cursor }));
test("something written in the input box counts, Claude Code's own dim suggestion does not", () => {
  const box = (l: Cell[]) => [cells("answer"), cells(RULE), l, cells(RULE), cells("  footer")];
  expect(draftIn(box(cells("❯ half a sentence")))).toBe(true); expect(draftIn(box(cells("❯ a")))).toBe(true); expect(draftIn(box(cells("❯ a", false, 2)))).toBe(true);
  expect(draftIn(box(cells("❯ run the tests", true, 2)))).toBe(false); expect(draftIn(box(cells("❯ ")))).toBe(false); expect(draftIn(box(cells("❯  ", false, 2)))).toBe(false);
});

test("the ledger: numbered, whole, still there after a restart, and a file that cannot be read costs neither the others nor its number", () => {
  const dir = join(T, "led"), l = new Ledger(dir), { n: _n, delivery: _d, ...r } = rec({ text: "é\r\n\t尾 " });
  expect([l.add(r).n, l.add({ ...r, thread: "beta" }).n, l.add(r).n]).toEqual([1, 2, 3]); const one = l.get("p1", 1)!; one.delivery.state = "delivered"; l.save(one);
  writeFileSync(join(dir, "p1", "3.json"), '{"n":3,'); const again = new Ledger(dir);
  expect(again.get("p1", 1)!.text).toBe(r.text); expect(again.open("p1").map((x) => x.n)).toEqual([2]); expect(again.latest("p1", "alpha")!.n).toBe(1); expect(again.add(r).n).toBe(4);
  expect(readdirSync(join(dir, "p1")).filter((f) => f.endsWith(".new"))).toEqual([]); expect(() => l.all("../x")).toThrow();
});

test("a picture is read only inside the folder it belongs to", () => {
  const dir = join(T, "work"), out = join(T, "out"); for (const d of [join(dir, "sub"), out]) mkdirSync(d, { recursive: true });
  for (const f of [join(dir, "a.png"), join(dir, "sub/b.SVG"), join(out, "secret.png"), join(dir, "text.txt"), join(T, "work2.png")]) writeFileSync(f, f);
  symlinkSync(join(out, "secret.png"), join(dir, "link.png")); symlinkSync(out, join(dir, "linked")); symlinkSync(join(dir, "text.txt"), join(dir, "text.png")); symlinkSync("a.png", join(dir, "near.png")); mkdirSync(join(dir, "d.png"));
  const read = (f: string) => readPicture([dir], f), text = (x: any) => Buffer.from(x.data).toString();
  expect(read("a.png")!.type).toBe("image/png"); expect(read("sub/b.SVG")!.type).toBe("image/svg+xml"); expect(text(read("near.png"))).toBe(join(dir, "a.png"));
  for (const f of ["../out/secret.png", "sub/../../out/secret.png", "sub/../a.png", join(dir, "a.png"), "link.png", "linked/secret.png", "text.png", "text.txt", "d.png", "none.png", "", "../work2.png", "a.png\0"]) expect(read(f)).toBeNull();
  expect(readPicture(["", join(T, "gone"), dir], "a.png")).not.toBeNull(); expect(readPicture([dir], "a.png", 3)).toBeNull();   // the working copy is gone: the project folder · too large
});
test("what changed in a folder: git's list compared with the one before; nothing without one", () => {
  expect([...statusFiles(" M a.ts\0?? new file.png\0R  now.ts\0was.ts\0 D gone.ts\0?? ü.txt\0").keys()]).toEqual(["a.ts", "new file.png", "now.ts", "ü.txt"]);
  expect(changedSince({ a: "M 1", b: "M 1" }, { a: "M 1", b: "M 2", c: "?? 1" })).toEqual(["b", "c"]); expect(changedSince(null, { a: "M 1" })).toEqual([]);
});
test("the courier's mod says only what it was given to say", () => { expect(readFileSync(join(import.meta.dir, "../lib/qd-post/hooks/post.js"), "utf8")).toContain("$.session.send({ to: { sessionId"); });
