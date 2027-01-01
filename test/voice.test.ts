// Voice mode (public/voice.js): what is read, in which order, and when a dictated message goes out. On the page: scripts/demo/pagecheck.py voice.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE, TABLE, askText, dictationOf, isZh, newSince, pauseSend, pieces, reader, spoken } from "../public/voice.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A device's voice under the test's control: nothing begins or ends by itself. */
function device(opt: { hold?: () => boolean; patience?: number } = {}) {
  const said: string[] = []; let on: any = null, cancels = 0, silent = false;
  const r = reader({ speak: (t: string, o: any) => { said.push(t); on = o; }, cancel: () => { cancels++; }, idle: () => silent, patience: 40, every: 5, ...opt });
  return { r, said, start: () => on.start(), end: () => on.end(), fail: (w: string) => on.fail(w), handlers: () => on, silent: (v: boolean) => { silent = v; }, get cancels() { return cancels; } };
}

test("code and tables: one word in the text's language, once, however many there are", () => {
  expect(spoken(`Run this: ${CODE} and then ${CODE} done`)).toBe("Run this: code. and then done");
  expect(spoken(`先运行这个 ${CODE} 然后 ${CODE} 完成，看表 ${TABLE}`)).toBe("先运行这个 代码。 然后 完成，看表 表格。");
  expect(spoken(CODE, true)).toBe("代码。"); expect(spoken(CODE)).toBe("code."); expect(spoken("nothing left out")).toBe("nothing left out");
});
test("language and pieces", () => {
  expect(isZh("请看 README.md")).toBe(true); expect(isZh("The word 你好 in a long English sentence is not Chinese")).toBe(false); expect(isZh("123", true)).toBe(true);
  expect(pieces("One. Two! 三。")).toEqual(["One.", "Two!", "三。"]); expect(pieces("x".repeat(500)).map((p) => p.length)).toEqual([220, 220, 60]);
});
test("a question is read with every option; the text field is not read by its placeholder", () => {
  const menu = { title: "Keep 3 retries?", options: [{ n: 1, label: "Yes" }, { n: 2, label: "Raise to 5" }, { n: 3, label: "Type something." }] };
  expect(askText(menu, 3)).toBe("Keep 3 retries? Option 1: Yes. Option 2: Raise to 5. Option 3: your own answer.");
  expect(askText({ title: "保留三次重试吗", options: [{ n: 1, label: "保留" }] }, null)).toBe("保留三次重试吗。 选项 1：保留。");
});
test("what is new when the stream starts anew: only what follows the last known event, and nothing when that is not there", () => {
  const evs = ["a", "b", "c"].map((id) => ({ id }));
  expect(newSince(evs, "a").map((e) => e.id)).toEqual(["b", "c"]); expect(newSince(evs, "c")).toEqual([]); expect(newSince(evs, "x")).toEqual([]); expect(newSince(evs, undefined)).toEqual([]);
});
test("the system's dictation by device; an unknown one gets nothing", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", of = (userAgent: string, maxTouchPoints = 0) => dictationOf({ userAgent, maxTouchPoints });
  expect([of(mac), of(mac, 5), of("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5), of("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10), of("Mozilla/5.0 (Linux; Android 15)", 5), of("Mozilla/5.0 (X11; Linux x86_64)"), of("Mozilla/5.0 (X11; CrOS x86_64)")]).toEqual(["mac", "ios", "ios", "windows", "android", "", ""]);
});

test("messages: in order, one at a time; of several that arrived meanwhile the newest, and the number of the others", () => {
  const d = device(); d.r.add("one"); d.start(); for (const x of ["two", "three", "four"]) d.r.add(x);
  expect(d.said).toEqual(["one"]); expect(d.r.state.skipped).toBe(0); d.end(); expect(d.said).toEqual(["one", "four"]); expect(d.r.state.skipped).toBe(2);
  d.start(); d.r.add("five"); d.end(); expect(d.said.at(-1)).toBe("five"); expect(d.r.state.skipped).toBe(0); d.r.stop();
});
test("a question waits for the message, is not skipped by newer messages, is read once, and one that is gone is not read on", () => {
  const d = device(); d.r.add("one"); d.start(); d.r.ask("q", "Which?"); d.r.add("two"); d.end(); d.start(); d.end(); expect(d.said).toEqual(["one", "two", "Which?"]);
  d.start(); d.r.ask("q", "Which?"); d.end(); d.r.ask("q", "Which?"); expect(d.said.length).toBe(3);
  d.r.ask("", ""); d.r.ask("q", "Which?"); expect(d.said.length).toBe(4); d.start(); const n = d.cancels; d.r.ask("", ""); expect(d.cancels).toBe(n + 1); expect(d.r.state.reading).toBe(false);
  d.r.add("three"); d.start(); d.r.ask("r", "Gone soon?"); d.r.ask("", ""); d.end(); expect(d.said.at(-1)).toBe("three");
});
test("stop: at once, with everything that was to follow, and the stopped voice's late events change nothing", () => {
  const d = device(); d.r.add("one"); d.start(); const old = d.handlers(); d.r.add("two"); d.r.ask("q", "Which?"); d.r.stop();
  expect(d.cancels).toBe(1); old.end(); old.fail("canceled"); expect(d.said).toEqual(["one"]); expect(d.r.state).toMatchObject({ reading: false, refused: "" });
  d.r.stop(); expect(d.cancels).toBe(1);                      // nothing of ours is being read: the device's voice is left alone
});
test("writing: what is read stops; what comes meanwhile waits, the newest of it, until the user is done", () => {
  let writing = false; const d = device({ hold: () => writing }); d.r.add("one"); d.start(); writing = true; d.r.typing(); expect(d.cancels).toBe(1);
  d.r.add("two"); d.r.typing(); d.r.add("three"); d.r.typing(); expect(d.said).toEqual(["one"]); expect(d.r.state.waiting).toBe(true);
  writing = false; d.r.pump(); expect(d.said).toEqual(["one", "three"]); expect(d.r.state.skipped).toBe(1); d.r.stop();
});
test("refused, with an error or without a word: said so, kept for the tap, and not tried again by itself", async () => {
  for (const how of ["error", "silence"]) {
    const d = device(); d.r.add("one"); if (how === "error") d.fail("not-allowed"); else await sleep(80);
    expect(d.r.state.refused).toBe(how === "error" ? "not-allowed" : "silent"); expect(d.r.state.reading).toBe(false); d.r.pump(); expect(d.said).toEqual(["one"]);
    d.r.retry(); expect(d.said).toEqual(["one", "one"]); expect(d.r.state.refused).not.toBe(""); expect(d.r.state.heard).toBe(false); d.start(); expect(d.r.state).toMatchObject({ refused: "", heard: true }); d.r.stop();
  }
  const d = device(); d.r.ask("q", "Which?"); d.fail("not-allowed"); d.r.retry(); expect(d.said).toEqual(["Which?", "Which?"]); d.r.stop();
});
test("a browser that loses the end of a text does not hold up the next one; one that is still speaking is not cut off", async () => {
  const d = device(); d.r.add("one"); d.start(); d.r.add("two"); await sleep(80); expect(d.said).toEqual(["one"]); d.silent(true); await sleep(40); expect(d.said).toEqual(["one", "two"]); d.r.stop();
});

function box(opt: any = {}) { const sent: number[] = [], t0 = Date.now(); const p = pauseSend({ active: () => true, blocked: () => false, busy: () => false, fire: () => sent.push(Date.now() - t0), quiet: 60, second: 20, ...opt }); return { p, sent }; }
test("a dictated text goes out once after the pause and the countdown, not before", async () => {
  const { p, sent } = box(); p.input("insertText", "hello"); await sleep(45); p.input("insertText", "hello there"); await sleep(45); expect(p.left).toBe(0); await sleep(25); expect(p.left).toBeGreaterThan(0); expect(sent).toEqual([]);
  await sleep(120); expect(sent.length).toBe(1); expect(sent[0]).toBeGreaterThanOrEqual(160);
});
test("never by itself: keys, a key among dictated words, paste, drop, undo, a draft brought back, an unknown origin, the page's own voice, switched off", async () => {
  const cases: ((p: any) => void)[] = [
    (p) => { p.keydown(false); p.input("insertText", "a"); p.keyup(); },
    (p) => { p.input("insertText", "dictated"); p.keydown(false); p.input("insertText", "dictated!"); p.keyup(); p.input("insertText", "dictated! more"); },
    (p) => p.input("insertFromPaste", "x"), (p) => p.input("insertFromDrop", "x"), (p) => p.input("historyUndo", "x"), (p) => p.input(undefined, "x"),
    (p) => { p.reset(true); p.input("insertText", "draft and more"); }, (p) => p.input("insertText", "x", true),
  ];
  const all = cases.map((f) => { const b = box(); f(b.p); return b; }), off = box({ active: () => false }); off.p.input("insertText", "x"); await sleep(260);
  expect([...all, off].map((b) => b.sent.length)).toEqual(Array(9).fill(0));
});
test("…but after the box was emptied, and after a key that wrote nothing or only started the dictation, a dictated text does", async () => {
  const a = box(), b = box(), c = box(); a.p.keydown(false); a.p.input("insertText", "a"); a.p.keyup(); a.p.input("deleteContentBackward", ""); a.p.input("insertText", "dictated");
  b.p.keydown(false); b.p.keyup(); b.p.input("insertText", "dictated"); c.p.keydown(true); c.p.input("insertText", "dictated"); await sleep(260); expect([a, b, c].map((x) => x.sent.length)).toEqual([1, 1, 1]);
});
test("a key or a tap ends it for this text, also during the pause; a modifier alone only the countdown", async () => {
  const a = box(), b = box(), c = box(), d = box(); for (const x of [a, b, c, d]) x.p.input("insertText", "x"); b.p.cancel(); c.p.cancel(true); await sleep(75); expect(a.p.left).toBeGreaterThan(0); a.p.cancel(); expect(a.p.left).toBe(0); d.p.cancel(true); a.p.input("insertText", "x and more"); await sleep(220);
  expect([a, b, c, d].map((x) => x.sent.length)).toEqual([0, 0, 1, 0]);
});
test("a question on the screen, also one that comes during the countdown, ends it; words not settled yet and a message on its way only delay it", async () => {
  let asked = false, busy = true; const a = box({ blocked: () => true }), b = box({ blocked: () => asked }), c = box(), d = box({ busy: () => busy }); c.p.composing(true); for (const x of [a, b, c, d]) x.p.input("insertText", "x");
  await sleep(75); expect([a.p.left, c.p.left, d.p.left]).toEqual([0, 0, 0]); expect(b.p.left).toBeGreaterThan(0); asked = true; await sleep(125); expect([a, b, c, d].map((x) => x.sent.length)).toEqual([0, 0, 0, 0]);
  c.p.composing(false); busy = false; asked = false; await sleep(200); expect([a, b, c, d].map((x) => x.sent.length)).toEqual([0, 0, 1, 1]);
});
test("a text that came while a question waited never goes by itself, also when the question has gone before the pause is over; once the box was emptied the next one does", async () => {
  let asked = true; const a = box({ blocked: () => asked }); a.p.input("insertText", "yes"); await sleep(20); asked = false; await sleep(200); a.p.input("insertText", "yes and more"); await sleep(200); expect(a.sent.length).toBe(0);
  a.p.input("deleteContentBackward", ""); a.p.input("insertText", "a new one"); await sleep(200); expect(a.sent.length).toBe(1);
});
test("a hidden page neither starts nor completes a sending; back in front the pause starts anew, but not for a text that was cancelled", async () => {
  let seen = false; const opt = { visible: () => seen }, a = box(opt), b = box(opt), c = box(opt); a.p.input("insertText", "x"); seen = true; b.p.input("insertText", "x"); c.p.input("insertText", "x"); await sleep(75); expect(b.p.left).toBeGreaterThan(0); c.p.cancel(); seen = false; b.p.hide(); expect(b.p.left).toBe(0);
  await sleep(200); expect([a, b, c].map((x) => x.sent.length)).toEqual([0, 0, 0]); seen = true; for (const x of [a, b, c]) x.p.show(); await sleep(45); expect([a.p.left, b.p.left]).toEqual([0, 0]); await sleep(155); expect([a, b, c].map((x) => x.sent.length)).toEqual([1, 1, 0]);
  seen = false; const d = box(opt); d.p.input("insertText", "x"); await sleep(40); seen = true; d.p.show(); await sleep(45); expect(d.p.left).toBe(0); await sleep(25); expect(d.p.left).toBeGreaterThan(0); d.p.cancel();
});
test("composing that starts during the countdown puts it off, also when the box was empty in between; after its end the pause starts anew", async () => {
  const a = box(), b = box(); for (const x of [a, b]) x.p.input("insertText", "x"); b.p.composing(true); b.p.input("deleteCompositionText", ""); b.p.input("insertCompositionText", "ni"); await sleep(75); expect(a.p.left).toBeGreaterThan(0); a.p.composing(true); expect(a.p.left).toBe(0);
  await sleep(200); expect([a, b].map((x) => x.sent.length)).toEqual([0, 0]); for (const x of [a, b]) x.p.composing(false); await sleep(45); expect([a.p.left, b.p.left]).toEqual([0, 0]); await sleep(155); expect([a, b].map((x) => x.sent.length)).toEqual([1, 1]);
});
test("every module the page loads is in the copy for slow links, and a new version of it is noticed", () => {
  const read = (f: string) => readFileSync(join(import.meta.dir, "../public", f), "utf8"), sw = read("sw.js"); expect(read("app.js")).toContain('from "/voice.js"'); expect((sw.match(/voice\\\.js/g) || []).length).toBe(2); expect(read("app.js")).toContain('from "/viewer.js"'); expect((sw.match(/viewer\\\.js/g) || []).length).toBe(2);
});
