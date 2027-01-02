// Keys sent to a session whose terminal nobody has opened: the first ones must arrive, and in order. A real server with an
// invented home folder and a stand-in for `claude attach` that, like the real one, throws away what is typed while it starts.
import { afterAll, beforeAll, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { menuSig, pickOf } from "../public/home.js";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-keys-server-"))), H = join(T, "home"), conf = join(T, "conf");
const JOBS = ["aaaa1111", "bbbb2222", "cccc3333", "dddd4444", "eeee5555", "ffff6666"], typed = (id: string) => { const f = join(T, "typed-" + id); return existsSync(f) ? readFileSync(f, "utf8") : ""; };
const SID = "11111111-0000-4000-8000-000000000000";
let port = 0, server: ReturnType<typeof Bun.spawn>;
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const post = (path: string, body: object) => fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

beforeAll(async () => {
  if (!canListen) return;
  mkdirSync(conf); mkdirSync(join(H, ".claude/projects/demo"), { recursive: true }); writeFileSync(join(H, ".claude/projects/demo", SID + ".jsonl"), "");
  for (const id of JOBS) { mkdirSync(join(H, ".claude/jobs", id), { recursive: true }); writeFileSync(join(H, ".claude/jobs", id, "state.json"), JSON.stringify({ sessionId: "", name: "demo", state: "done", tempo: "idle", cwd: H, originCwd: H })); }
  writeFileSync(join(T, "claude"), `#!${process.execPath}
if (process.argv[2] !== "attach") { console.log("[]"); process.exit(0); }
const { appendFileSync } = require("node:fs"); let ready = false;
const asks = () => { clearInterval(paint); let left = 119; const rule = "\u2500".repeat(60); setInterval(() => { left--; process.stdout.write(["\\x1b[H\\x1b[2J" + rule, " Bash command", "\u254c".repeat(60), " ls", "\u254c".repeat(60), "", " \u26a0 Claude Code will automatically block this request in 1:" + String(left % 60).padStart(2, "0") + ", to avoid holding up an unattended session", "", " Do you want to proceed?", " \u276f 1. Yes", "   2. No", "", " tab to amend \u00b7 esc to cancel", rule].join("\\r\\n")); }, 200); };
process.stdin.setRawMode(true); process.stdin.on("data", (d) => { if (ready) appendFileSync(${JSON.stringify(join(T, "typed-"))} + process.argv[3], d); });
const paint = setInterval(() => process.stdout.write("."), 100); setTimeout(() => { ready = true; if (process.argv[3] === "eeee5555") return asks(); if (process.argv[3] === "ffff6666") { clearInterval(paint); return setInterval(() => process.stdout.write("\\x1b[H\\x1b[2J" + require("node:fs").readFileSync(${JSON.stringify(join(T, "asks"))}, "utf8")), 200); } if (process.argv[3] !== "dddd4444") { clearInterval(paint); process.stdout.write("ready"); return; }
  clearInterval(paint); const rule = "\u2500".repeat(60); setInterval(() => process.stdout.write("\\x1b[H\\x1b[2Jworking " + Date.now() + "\\r\\n" + rule + "\\r\\n\u276f \\r\\n" + rule + "\\r\\n"), 100); }, 800);
`); chmodSync(join(T, "claude"), 0o755);
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true);
  writeFileSync(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(T, "claude") }));
  const log = Bun.file(join(T, "log"));
  server = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { PATH: process.env.PATH || "", HOME: H, TMUX_TMPDIR: T, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: join(conf, "box") }, stdout: log, stderr: log });
  if (!(await until(() => fetch(`http://127.0.0.1:${port}/api/hello`).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + readFileSync(join(T, "log"), "utf8"));
}, 20_000);
afterAll(async () => { server?.kill(); await server?.exited; rmSync(T, { recursive: true, force: true }); });

const key = (id: string, data: string) => post("/api/keys", { target: "job:" + id, data });
portTest("the first keys to a terminal that was not open arrive, in order", async () => {
  const first = key("aaaa1111", "a"); await Bun.sleep(300); await Promise.all([first, key("aaaa1111", "b")]);
  await until(() => typed("aaaa1111").length >= 2, 3000); expect(typed("aaaa1111")).toBe("ab");
}, 20_000);
portTest("…also when the menu check or a page's conversation opened the terminal a moment before", async () => {
  const menu = post("/api/prompt", { target: "job:bbbb2222" }); await Bun.sleep(100);
  await Promise.all([menu, key("bbbb2222", "1"), Bun.sleep(150).then(() => key("bbbb2222", "2"))]);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/pty?target=job:cccc3333`); await new Promise((r) => (ws.onmessage = r)); await key("cccc3333", "3"); ws.close();
  await until(() => typed("bbbb2222").length >= 2 && typed("cccc3333"), 3000); expect([typed("bbbb2222"), typed("cccc3333")]).toEqual(["12", "3"]);
}, 20_000);
portTest("a session at work, whose screen never rests, is ready as soon as its input box is there", async () => {
  const t0 = Date.now(); await key("dddd4444", "x"); expect(Date.now() - t0).toBeLessThan(6000);
  await until(() => typed("dddd4444"), 3000); expect(typed("dddd4444")).toBe("x");
}, 20_000);
portTest("a question that counts down stays the same question: the answer to it goes in, seconds after it was drawn", async () => {
  const menu = async () => (await post("/api/prompt", { target: "job:eeee5555" })).menu, m = await menu(); expect(m?.auto?.what).toBe("block");
  expect(await until(async () => (await menu())?.auto?.left !== m.auto.left, 5000)).toBe(true);
  expect(await post("/api/keys", { target: "job:eeee5555", data: "2", shown: { menu: menuSig({ ...m, screen: [" Another one"] }), pick: pickOf(m, 2) } })).toMatchObject({ changed: true });
  expect(await post("/api/keys", { target: "job:eeee5555", data: "2", shown: { menu: menuSig(m), pick: pickOf(m, 2) } })).toEqual({ ok: true });
  await until(() => typed("eeee5555"), 3000); expect(typed("eeee5555")).toBe("2");
}, 20_000);
portTest("two long commands that differ only in their first line: an answer to the one shown does not go to the other (reviewer's case)", async () => {
  const rule = "─".repeat(100), dots = "╌".repeat(100), put = (...cmd: string[]) => writeFileSync(join(T, "asks"), [rule, " Bash command", "", dots, ...cmd, dots, "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " tab to amend · esc to cancel", rule].join("\r\n"));
  const heredoc = (file: string) => [` │ cat > ${file} <<EOF`, " │ " + "─".repeat(20), ...Array(14).fill(" │ hello"), " │ EOF"], target = "job:ffff6666", menu = async () => (await post("/api/prompt", { target })).menu;
  put(...heredoc("a")); await until(async () => (await menu())?.title.includes("cat > a"), 5000); const a = await menu(), say = (sig: string) => post("/api/keys", { target, data: "1", shown: { menu: sig, pick: pickOf(a, 1) } }); expect(a.title).toContain("cat > a");
  put(...heredoc("b")); expect(await until(async () => (await menu())?.title.includes("cat > b"), 5000)).toBe(true); const b = await menu();
  expect(await say(menuSig(a))).toMatchObject({ changed: true });
  // Signed the way it was before (a page left open over an update): refused, too, with the reason, whatever is on the screen.
  const old = await say(JSON.stringify([b.title, false, b.options.map((o: any) => [o.n, [o.label, o.desc]])])); expect(old.error).toContain("another version"); expect(old.changed).toBeUndefined();
  await Bun.sleep(300); expect(typed("ffff6666")).toBe(""); expect(await say(menuSig(b))).toEqual({ ok: true }); await until(() => typed("ffff6666"), 3000); expect(typed("ffff6666")).toBe("1");
}, 30_000);
portTest("an answer that names no question is refused, and one to a question that is gone: no key reaches a session at work", async () => {
  const say = (shown: object) => post("/api/keys", { target: "job:dddd4444", data: "1", shown }), before = typed("dddd4444");
  expect(await say({ menu: "" })).toMatchObject({ changed: true }); for (const odd of [{}, { menu: true }, { menu: [] }, { menu: null }]) expect(await say(odd)).toMatchObject({ changed: true }); expect(await say({ menu: menuSig({ sure: true, screen: [" Go on?"] }) })).toMatchObject({ changed: true });
  await Bun.sleep(300); expect(typed("dddd4444")).toBe(before);
}, 20_000);
portTest("a conversation's stream says that it is alive when it is asked", async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/tail?session=${SID}`), got: string[] = []; ws.onmessage = (m) => got.push(JSON.parse(String(m.data)).t); await new Promise((r) => (ws.onopen = r));
  await Bun.sleep(200); expect(got).not.toContain("alive"); ws.send('{"t":"vis","v":true}'); expect(await until(() => got.includes("alive"), 3000)).toBe(true); ws.close();
}, 20_000);
