// An answer goes only to the question it was given to: the rule (lib/asked.ts), and through a real server that writes into a terminal.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";
import { askedElse, spokenSince } from "../lib/asked";
import { answerOf, menuSig, pickOf } from "../public/home.js";
import { parseMenu } from "../menu";
import dialogs from "./fixtures/dialogs.json";

const RULE = "─".repeat(60), dialog = (...labels: string[]) => [RULE, "  Which colour?", "", ...labels.map((l, i) => `  ${i ? " " : "❯"} ${i + 1}. ${l}`), "", "  ↑/↓ to navigate · enter to select · esc to cancel", RULE], menu = (...labels: string[]) => parseMenu(dialog(...labels));
const line = (type: string, ts: number, more = {}) => JSON.stringify({ type, timestamp: new Date(ts).toISOString(), message: { content: "x" }, ...more });

describe("the rule", () => {
  const A = menu("Red", "Blue"), now = (o: any = {}) => ({ menu: A, act: 1000, time: 1600, tail: () => "", ...o }), shown = { menu: menuSig(A), act: 1000, token: "t1" };
  test("the same question: go ahead", () => { expect(askedElse(shown, now())).toBe(""); expect(askedElse({}, now({ act: 9 }))).toBe(""); });
  test("another menu, another order, or none", () => { for (const m of [menu("Blue", "Red"), menu("Red", "Blue", "Green"), null]) expect(askedElse(shown, now({ menu: m }))).toBe("menu"); });
  test("a menu where none was shown", () => expect(askedElse({ menu: "", act: 1000 }, now())).toBe("menu"));
  test("the same menu on the screen is the same question, however the record has grown meanwhile", () => {
    const at = (tail: string) => askedElse(shown, now({ act: 5000, tail: () => tail }));
    expect(at("")).toBe(""); expect(at(line("assistant", 4000))).toBe("");                                                    // the text the agent wrote just before it asked
    expect(at(line("system", 4000) + "\n" + JSON.stringify({ type: "queue-operation", timestamp: new Date(4000).toISOString() }))).toBe("");
    expect(at(JSON.stringify({ type: "user", timestamp: new Date(4000).toISOString(), message: { content: "[report from thread x (claude)] It has stopped." } }))).toBe("");   // a report that came in while the menu waited
    expect(askedElse(shown, now({ act: 5000, menu: menu("Red", "Green") }))).toBe("menu");                                      // another menu is another question
    expect(askedElse(shown, now({ act: 5000, last: { at: 1500, token: "t2" } }))).toBe("moved");                                // and so is one that something else was just typed into
  });
  test("in words: a new message counts, a longer record does not", () => {
    const words = { menu: "", act: 1000 }, at = (tail: string) => askedElse(words, now({ menu: null, act: 5000, tail: () => tail }));
    expect(at(line("assistant", 900) + "\n" + line("system", 4000))).toBe(""); expect(at(line("user", 4000))).toBe("moved"); expect(at(line("assistant", 4000))).toBe("moved");
    const typed = (content: string) => JSON.stringify({ type: "user", timestamp: new Date(4000).toISOString(), message: { content } });       // a report Quarterdeck typed is no answer; the user's words are
    expect(spokenSince(typed("<pasted_content id=\"a\">\n[report from thread x (claude)] It has stopped.\n</pasted_content id=\"a\">"), 1000)).toBe(false); expect(spokenSince(typed("see [report from thread x"), 1000)).toBe(true);
    expect(spokenSince(line("user", 4000, { isMeta: true }) + "\n" + line("assistant", 4000, { isSidechain: true }) + "\nnot json", 1000)).toBe(false);
  });
  test("the next question of a dialog, answered right after the first, is not 'something else has just gone in'", () => {
    const first = menuSig(menu("Yes", "No"));                                                                                  // what the write a second ago was an answer to
    expect(askedElse(shown, now({ last: { at: 1500, token: "t0", menu: first } }))).toBe("");                               // the screen shows this menu now, and the page has seen it
    expect(askedElse(shown, now({ last: { at: 1500, token: "t0", menu: shown.menu } }))).toBe("moved");                     // the SAME menu was just answered by someone else: do not answer it twice
    expect(askedElse(shown, now({ last: { at: 1500, token: "t0", menu: "" } }))).toBe("");                                  // a message went in, then this menu came up
    expect(askedElse({ menu: "", act: 1000, token: "t1" }, now({ menu: null, last: { at: 1500, token: "t0", menu: first } }))).toBe("moved");   // in words there is no screen to go by: still refused
  });
  test("something else has just gone in, which the record does not show yet; the next key of the same answer is not something else", () => {
    expect(askedElse(shown, now({ last: { at: 1500, token: "t2" } }))).toBe("moved"); expect(askedElse({ ...shown, token: undefined }, now({ last: { at: 1500, token: "" } }))).toBe("moved");
    expect(askedElse(shown, now({ last: { at: 1500, token: "t1" } }))).toBe(""); expect(askedElse(shown, now({ last: { at: 900, token: "t2" } }))).toBe("");
    expect(askedElse(shown, now({ last: { at: 1500, token: "t2" }, time: 9000 }))).toBe("");      // long since: another device has ticked something, this one may go on
  });
  test("an option where the text field was, or somebody's text in it: another question", () => { const f = { menu: menuSig(menu("Red", "Type something.")), act: 1000 }; for (const x of ["Delete all", "half a sen"]) expect(askedElse(f, now({ menu: menu("Red", x) }))).toBe("menu"); });
});

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-asked-"))), H = join(T, "home"), conf = join(T, "conf"), SID = "aaaa1111-0000-4000-8000-000000000000", rec = join(H, ".claude/projects/p", SID + ".jsonl"), screen = join(T, "screen");
const typed = () => (existsSync(join(T, "typed")) ? readFileSync(join(T, "typed"), "utf8") : ""), until = async (f: () => unknown, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await f()) return true; return false; };
let port = 0, server: ReturnType<typeof Bun.spawn>;
const post = async (path: string, body: object) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, d: (await r.json()) as any }; };
const draw = (...labels: string[]) => writeFileSync(screen, dialog(...labels).join("\r\n"));
const said = (ms: number) => { writeFileSync(rec, readFileSync(rec, "utf8") + line("user", ms) + "\n"); utimesSync(rec, ms / 1000, ms / 1000); };
beforeAll(async () => {
  if (!canListen) return;
  for (const d of [conf, join(H, ".claude/jobs/aaaa1111"), join(H, ".claude/projects/p")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(H, ".claude/jobs/aaaa1111/state.json"), JSON.stringify({ sessionId: SID, name: "demo", state: "blocked", tempo: "blocked", cwd: H, originCwd: H })); writeFileSync(rec, line("user", Date.now() - 60_000) + "\n"); const t = (Date.now() - 50_000) / 1000; utimesSync(rec, t, t); draw("Red", "Blue");
  writeFileSync(join(T, "claude"), `#!${process.execPath}\nif (process.argv[2] !== "attach") { console.log("[]"); process.exit(0); }\nconst fs = require("node:fs"); process.stdin.setRawMode(true); process.stdin.on("data", (d) => { fs.appendFileSync(${JSON.stringify(join(T, "typed"))}, d); if (String(d).includes("ask me")) setTimeout(() => fs.writeFileSync(${JSON.stringify(screen)}, fs.readFileSync(${JSON.stringify(join(T, "menu"))})), 60); }); setInterval(() => process.stdout.write("\\x1b[H\\x1b[2J" + fs.readFileSync(${JSON.stringify(screen)}, "utf8")), 80);\n`); chmodSync(join(T, "claude"), 0o755);
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true);
  writeFileSync(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(T, "claude") }));
  const log = Bun.file(join(T, "log")); server = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { PATH: process.env.PATH || "", HOME: H, TMUX_TMPDIR: T, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: join(conf, "box") }, stdout: log, stderr: log });
  if (!(await until(() => fetch(`http://127.0.0.1:${port}/api/hello`).then((r) => r.ok, () => false), 15_000))) throw new Error("the test server did not start:\n" + readFileSync(join(T, "log"), "utf8"));
}, 20_000);
afterAll(async () => { server?.kill(); await server?.exited; rmSync(T, { recursive: true, force: true }); });

portTest("the server writes an answer only while its question stands; one answer's keys follow each other", async () => {
  const target = "job:aaaa1111", seen = async () => { let m: any; await until(async () => (m = (await post("/api/prompt", { target })).d.menu)); return { m, menu: menuSig(m), act: statSync(rec).mtimeMs, labels: m.options.map((o: any) => o.label) }; };
  const keys = ({ m, labels, ...shown }: any, data: string) => post("/api/keys", { target, data, shown: { pick: pickOf(m, +data), ...shown } }), shown = await seen(); expect(shown.labels).toEqual(["Red", "Blue"]);
  // the options change places
  draw("Blue", "Red"); await until(async () => (await seen()).labels[0] === "Blue"); expect((await keys(shown, "1")).status).toBe(409); expect((await post("/api/send", { target, text: "72", shown: { menu: "", act: shown.act } })).d.changed).toBe(true); expect(typed()).toBe("");
  // two presses of one answer pass; the same question answered from another device in between does not
  const b = await seen(); expect((await keys({ ...b, token: "A" }, "1")).status).toBe(200); expect((await keys({ ...b, token: "B" }, "2")).status).toBe(409); expect((await keys({ ...b, token: "A" }, "2")).status).toBe(200); await until(() => typed().length >= 2); expect(typed()).toBe("12");
  // the same menu again, after the session has gone on
  said(Date.now() + 1000); expect((await keys({ ...b, token: "A" }, "1")).status).toBe(200); const c = await seen(); expect((await keys({ ...c, token: "A" }, "2")).status).toBe(200); await until(() => typed().length >= 4); expect(typed()).toBe("1212");   // the record grew, the menu on the screen is the same: still the same question
  // the option at that number is another one than was tapped, or it says nothing of what was tapped: no key
  const d = await seen(), n = typed(); for (const pick of [{ ...pickOf(d.m, 1), text: "    1. Delete all" }, { ...pickOf(d.m, 1), kind: "field" }, pickOf(d.m, 2), undefined]) expect((await keys({ ...d, token: "A", pick }, "1")).d.why).toBe("other"); expect((await keys({ ...d, token: "A" }, "x")).status).toBe(409);
  // the cursor is in the text field: a number would be text (reviewer's case)
  writeFileSync(screen, [RULE, "  Ask · Colour", "", "  Which colour?", "    1. Red", "  ❯ 2. gre", "", "  enter to submit · ctrl+g to edit in Vim · esc to cancel", RULE].join("\r\n")); await until(async () => (await seen()).m.typing); const w = await seen(), no = await keys({ ...w, token: "A" }, "1"); expect([no.status, no.d.why]).toEqual([409, "typing"]); expect(no.d.error).toContain("text field");
  // a dialog that cannot be read with certainty: no key at all
  draw("Red", "1. Blue"); writeFileSync(screen, readFileSync(screen, "utf8").replace("    2. 1. Blue", "    2. Blue\r\n       1. Backup\r\n       2. Remove")); await until(async () => !(await seen()).m.sure); const u = await seen(); expect(u.labels).toEqual([]); for (const k of ["1", "\r", "\x1b[A"]) expect((await keys({ ...u, token: "A" }, k)).status).toBe(409); expect(typed()).toBe(n);
  // without saying what it is for, a key is a key
  expect((await post("/api/keys", { target, data: "q" })).status).toBe(200);
}, 30_000);
portTest("no Enter into a question: not when one is there, and not when it comes up between the text and the Enter (reviewer's case)", async () => {
  const target = "job:aaaa1111", rule = "─".repeat(60), before = typed(), send = (text: string) => post("/api/send", { target, text }), menuUp = async () => !!(await post("/api/prompt", { target })).d.menu;
  draw("Red", "Blue"); await until(async () => (await post("/api/prompt", { target })).d.menu?.options.length === 2); const a = await send("hello"); expect(a.status).toBe(409); expect(a.d.error).toContain("waiting at a question"); expect(typed()).toBe(before);
  writeFileSync(join(T, "menu"), readFileSync(screen)); writeFileSync(screen, `working\r\n${rule}\r\n❯ \r\n${rule}\r\n`); await until(async () => !(await menuUp()));
  const b = await send("ask me"); expect(b.status).toBe(409); expect(b.d.error).toContain("input box"); await Bun.sleep(300); expect(typed().slice(before.length)).toBe("\x1b[200~ask me\x1b[201~");      // the text, and no Enter
  writeFileSync(screen, `working\r\n${rule}\r\n❯ \r\n${rule}\r\n`); await until(async () => !(await menuUp())); expect((await send("fine")).d.ok).toBe(true); expect(typed().endsWith("fine\x1b[201~\r")).toBe(true); draw("Red", "Blue");
}, 30_000);
portTest("no message into a question that cannot be read; an Enter hands in what was confirmed (reviewer's cases)", async () => {
  const target = "job:aaaa1111", show = (l: string[]) => writeFileSync(screen, l.join("\r\n")), D = dialogs as Record<string, string[]>, on = D["several answers, on Submit"], before = typed(), menu = async () => (await post("/api/prompt", { target })).d.menu;
  show(on.map((x) => x.replace("Sliced cooked ham topping", "2. Remove"))); expect(await until(async () => (await menu())?.sure === false)).toBe(true);
  for (const shown of [undefined, { menu: "" }, null]) { const r = await post("/api/send", { target, text: "hello", ...(shown === undefined ? {} : { shown }) }); expect(r.status).toBe(409); expect(r.d.error).toContain("cannot be read here"); expect(r.d.ok).toBeUndefined(); } await Bun.sleep(400); expect(typed()).toBe(before);
  show(on); await until(async () => (await menu())?.onSubmit); const m = await menu(), confirm = answerOf(m), enter = (over: object = {}) => post("/api/keys", { target, data: "\r", shown: { menu: menuSig(m), pick: pickOf(m, 0), confirm, ...over } });
  for (const [a, b] of [["2. [ ]", "2. [✔]"], ["basil", "oregano"]]) { show(on.map((x) => x.replace(a, b))); await until(async () => JSON.stringify(answerOf(await menu())) !== JSON.stringify(confirm)); const now = await menu(); expect(now.onSubmit).toBe(true); expect((await enter({ menu: menuSig(now), pick: pickOf(now, 0) })).d.why).toBe("other"); }
  show(on); await until(async () => JSON.stringify(answerOf(await menu())) === JSON.stringify(confirm)); expect((await enter({ confirm: undefined })).status).toBe(409); expect(typed()).toBe(before); expect((await enter()).status).toBe(200); await until(() => typed() !== before); expect(typed()).toBe(before + "\r"); draw("Red", "Blue");
}, 30_000);
portTest("put off or dealt with ends when the session is seen at work, with no page open", async () => {
  const later = () => JSON.parse(readFileSync(join(conf, "marks.json"), "utf8")).later;
  const now = Date.now(); writeFileSync(rec, readFileSync(rec, "utf8") + line("system", now, { subtype: "turn_duration" }) + "\n"); await post("/api/marks", { items: [{ key: ":aaaa1111", later: { until: Date.now() + 3600_000, about: "x", done: true } }] }); expect(later()[":aaaa1111"].done).toBe(true);
  await Bun.sleep(8500); expect(later()[":aaaa1111"]).toBeDefined();      // it only waits
  writeFileSync(join(H, ".claude/jobs/aaaa1111/state.json"), JSON.stringify({ sessionId: SID, name: "demo", state: "working", tempo: "active", cwd: H, originCwd: H })); said(Date.now()); expect(await until(() => !later()[":aaaa1111"], 5000)).toBe(true);
}, 20_000);
