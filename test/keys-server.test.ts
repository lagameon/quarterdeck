// Keys sent to a session whose terminal nobody has opened: the first ones must arrive, and in order. A real server with an
// invented home folder and a stand-in for `claude attach` that, like the real one, throws away what is typed while it starts.
import { afterAll, beforeAll, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-keys-server-"))), H = join(T, "home"), conf = join(T, "conf");
const JOBS = ["aaaa1111", "bbbb2222", "cccc3333", "dddd4444"], typed = (id: string) => { const f = join(T, "typed-" + id); return existsSync(f) ? readFileSync(f, "utf8") : ""; };
let port = 0, server: ReturnType<typeof Bun.spawn>;
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const post = (path: string, body: object) => fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

beforeAll(async () => {
  if (!canListen) return;
  mkdirSync(conf);
  for (const id of JOBS) { mkdirSync(join(H, ".claude/jobs", id), { recursive: true }); writeFileSync(join(H, ".claude/jobs", id, "state.json"), JSON.stringify({ sessionId: "", name: "demo", state: "done", tempo: "idle", cwd: H, originCwd: H })); }
  writeFileSync(join(T, "claude"), `#!${process.execPath}
if (process.argv[2] !== "attach") { console.log("[]"); process.exit(0); }
const { appendFileSync } = require("node:fs"); let ready = false;
process.stdin.setRawMode(true); process.stdin.on("data", (d) => { if (ready) appendFileSync(${JSON.stringify(join(T, "typed-"))} + process.argv[3], d); });
const paint = setInterval(() => process.stdout.write("."), 100); setTimeout(() => { ready = true; if (process.argv[3] !== "dddd4444") { clearInterval(paint); process.stdout.write("ready"); return; }
  clearInterval(paint); const rule = "\u2500".repeat(60); setInterval(() => process.stdout.write("\\x1b[H\\x1b[2Jworking " + Date.now() + "\\r\\n" + rule + "\\r\\n\u276f \\r\\n" + rule + "\\r\\n"), 100); }, 800);
`); chmodSync(join(T, "claude"), 0o755);
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true);
  writeFileSync(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(T, "claude") }));
  const log = Bun.file(join(T, "log"));
  server = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { PATH: process.env.PATH || "", HOME: H, TMUX_TMPDIR: T, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf }, stdout: log, stderr: log });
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
