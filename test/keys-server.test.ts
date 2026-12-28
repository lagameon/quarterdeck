// Keys sent to a session whose terminal nobody has opened: the first ones must arrive, and in order. A real server with an
// invented home folder and a stand-in for `claude attach` that, like the real one, throws away what is typed while it starts.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-keys-server-"))), H = join(T, "home"), conf = join(T, "conf"), typed = join(T, "typed");
let port = 0, server: ReturnType<typeof Bun.spawn>;
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const post = (path: string, body: object) => fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

beforeAll(async () => {
  for (const d of [conf, join(H, ".claude/jobs/aaaa1111")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(H, ".claude/jobs/aaaa1111/state.json"), JSON.stringify({ sessionId: "", name: "demo", state: "done", tempo: "idle", cwd: H, originCwd: H }));
  writeFileSync(join(T, "claude"), `#!${process.execPath}
if (process.argv[2] !== "attach") { console.log("[]"); process.exit(0); }
const { appendFileSync } = require("node:fs"); let ready = false;
process.stdin.setRawMode(true); process.stdin.on("data", (d) => { if (ready) appendFileSync(${JSON.stringify(typed)}, d); });
const paint = setInterval(() => process.stdout.write("."), 100); setTimeout(() => { clearInterval(paint); ready = true; process.stdout.write("ready"); }, 800);
`); chmodSync(join(T, "claude"), 0o755);
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true);
  writeFileSync(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(T, "claude") }));
  const log = Bun.file(join(T, "log"));
  server = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { PATH: process.env.PATH || "", HOME: H, TMUX_TMPDIR: T, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf }, stdout: log, stderr: log });
  if (!(await until(() => fetch(`http://127.0.0.1:${port}/api/hello`).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + readFileSync(join(T, "log"), "utf8"));
}, 20_000);
afterAll(async () => { server?.kill(); await server?.exited; rmSync(T, { recursive: true, force: true }); });

test("the first keys to a terminal that was not open arrive, in order", async () => {
  const first = post("/api/keys", { target: "job:aaaa1111", data: "a" }); await Bun.sleep(300);
  await Promise.all([first, post("/api/keys", { target: "job:aaaa1111", data: "b" })]);
  await until(() => existsSync(typed) && readFileSync(typed, "utf8").length >= 2, 3000);
  expect(existsSync(typed) ? readFileSync(typed, "utf8") : "").toBe("ab");
}, 20_000);
