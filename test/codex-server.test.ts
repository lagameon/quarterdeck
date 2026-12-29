// Codex terminals through a real server: which record is shown for which terminal, and whether one waits at a question.
// Invented home folder, stand-ins for `claude`, `codex` and `tmux`; the `tmux` here answers from files the test writes.
import { afterAll, beforeAll, expect } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-codex-server-"))), H = join(T, "home"), P = join(H, "proj"), conf = join(T, "conf"), bin = join(H, ".local/bin");
const days = join(H, ".codex/sessions/2026/12/28"), JOBS = join(H, ".claude/jobs"), log = join(T, "log");
let port = 0, server: ReturnType<typeof Bun.spawn>;
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const get = () => fetch(`http://127.0.0.1:${port}/api/sessions`).then((r) => r.json()) as Promise<any>;
const start = async (prompt: string) => ((await fetch(`http://127.0.0.1:${port}/api/codex/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cwd: P, prompt, quiet: true }) }).then((r) => r.json())) as any).tmux as string;
const tmuxSays = (how: "" | "fail" | "empty") => writeFileSync(join(T, "how"), how);
const record = (id: string, ...said: string[]) => { const at = new Date().toISOString(); writeFileSync(join(days, `rollout-${id}.jsonl`), [
  { timestamp: at, type: "session_meta", payload: { id, timestamp: at, cwd: P, originator: "codex-tui", cli_version: "0.180.0", source: "vscode", thread_source: "user" } },
  ...said.map((text) => ({ timestamp: at, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }))].map((x) => JSON.stringify(x)).join("\n") + "\n"); };
const [idA, idB, idOwn] = ["a", "b", "c"].map((x) => `01a2bd7e-68f4-7cc0-a7f3-00000000000${x}`);

const job = (id: string, name: string, state: string) => { mkdirSync(join(JOBS, id), { recursive: true }); writeFileSync(join(JOBS, id, "state.json"), JSON.stringify({ sessionId: "", name, state, tempo: state === "done" ? "idle" : "active", cwd: P, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })); };

beforeAll(async () => {
  if (!canListen) return;
  for (const d of [P, conf, bin, days, JOBS]) mkdirSync(d, { recursive: true });
  const tool = (name: string, body: string) => { writeFileSync(join(bin, name), "#!/bin/sh\n" + body); chmodSync(join(bin, name), 0o755); };
  tool("claude", `case "$1" in agents) echo "[]";; --bg) echo "$*" > "${T}/bg"; mkdir -p "${JOBS}/bbbb0001"; echo "backgrounded bbbb0001";;
attach) i=0; while [ $i -lt 40 ]; do printf .; sleep 0.1; i=$((i+1)); done; exec cat > /dev/null;; esac\n`);   // attach: a terminal that takes four seconds to settle
  tool("codex", 'echo "codex-cli 0.0.7"\n');                                                     // a version no real one has
  tool("tmux", `case "$1" in
new-session) echo "$4" >> "${T}/names"; echo "$*" >> "${T}/started";;
list-sessions) case "$(cat "${T}/how")" in fail) echo "error connecting (Resource temporarily unavailable)" >&2; exit 1;; empty) exit 0;; esac
  while read n; do printf '%s\\t1\\t0\\t1\\t${P}\\tcodex\\n' "$n"; done < "${T}/names";;
capture-pane) cat "${T}/screen-$4" 2>/dev/null;; esac\n`);
  writeFileSync(join(T, "names"), ""); tmuxSays("");
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true);
  writeFileSync(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(bin, "claude"), codex: join(bin, "codex"), tailscale: "/usr/bin/false", projectThreadModel: "haiku" }));
  writeFileSync(join(H, ".claude.json"), JSON.stringify({ projects: { [P]: { hasTrustDialogAccepted: true } } }));
  writeFileSync(join(conf, "projects.json"), JSON.stringify({ projects: [{ id: "abc123", name: "demo", instructions: "", roots: [{ node: "", cwd: P }], maxThreads: 4, mode: "auto", coordinator: null, threads: [{ name: "y", agent: "claude", node: "", at: 1, id: "bbbb0002", state: "idle", done: 1 }], notes: [], created: 1 }] }));
  job("bbbb0002", "demo · y", "done");
  const out = Bun.file(log);
  server = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { PATH: process.env.PATH || "", HOME: H, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf, QUARTERDECK_BOX: join(T, "box") }, stdout: out, stderr: out });
  if (!(await until(() => fetch(`http://127.0.0.1:${port}/api/hello`).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + readFileSync(log, "utf8"));
}, 20_000);
afterAll(async () => { server?.kill(); await server?.exited; rmSync(T, { recursive: true, force: true }); });

portTest.concurrent("two terminals started together get their own records; a failed or a single empty answer of tmux loses neither; a question at the top of the screen is seen", async () => {
  const A = 'You are the worker thread "a".\nDo A.', B = 'You are the worker thread "b".\nDo B.';
  const a = await start(A), b = await start(B); expect(a && b && a !== b).toBeTruthy();
  // it is the stand-in that was started, not a Codex this machine may have
  expect(await until(async () => ((await fetch(`http://127.0.0.1:${port}/api/hello`).then((r) => r.json())) as any).codex?.version === "0.0.7", 5000)).toBe(true);
  expect(readFileSync(join(T, "started"), "utf8").split("\n").filter((l) => l.includes("new-session")).every((l) => l.includes(` ${join(bin, "codex")} `))).toBe(true);
  writeFileSync(join(T, `screen-${a}`), "\n  Folder access\n\n\n  Trust this folder? Codex can read, edit, and run files here\n\n› 1. Trust and continue\n" + "\n".repeat(33));   // 40 lines
  writeFileSync(join(T, `screen-${b}`), "› Ask Codex to do anything\n" + "\n".repeat(39));
  tmuxSays("fail"); await get(); tmuxSays("empty"); await get(); tmuxSays("");                      // no answer, then one answer without them, before they are linked
  // first a session of the user's own that says the same as a, but second; then b's record before a's
  record(idOwn, "What would you do here?", A); await Bun.sleep(20); record(idB, B); await Bun.sleep(20); record(idA, A);
  let s: any; await until(async () => { s = await get(); return s.codex.filter((c: any) => c.tmux).length >= 2; }, 14_000);
  expect(Object.fromEntries(s.codex.map((c: any) => [c.id, c.tmux]))).toEqual({ [idA]: a, [idB]: b, [idOwn]: undefined });
  expect(s.tmux.map((x: any) => [x.name, !!x.ask])).toEqual([[a, true], [b, false]]);
  // linked, they stay linked while tmux gives no answer, however long, and after one answer without them
  const linked = async () => (await get()).codex.filter((c: any) => c.tmux).length;
  tmuxSays("fail"); await linked(); await Bun.sleep(2100); expect(await linked()).toBe(2); tmuxSays("empty"); expect(await linked()).toBe(2); tmuxSays(""); await linked();
  // a linked terminal that tmux does not name twice loses its link, and gets it back when it is there again
  tmuxSays("empty"); await get(); await Bun.sleep(2100); await get(); expect((await get()).codex.some((c: any) => c.tmux)).toBe(false);
  tmuxSays(""); s = await get(); expect(s.codex.find((c: any) => c.id === idA).tmux).toBe(a);
}, 40_000);

portTest.concurrent("a session of the checks that finishes is not pushed, one of the user's is", async () => {
  const names: [string, string][] = [["aaaa0001", "qd self-check"], ["aaaa0002", "qd self-check 3f2a · alpha"], ["aaaa0003", "Fix the qd self-check"]];
  for (const [id, n] of names) job(id, n, "working"); await Bun.sleep(3500); for (const [id, n] of names) job(id, n, "done");
  expect(await until(() => readFileSync(log, "utf8").includes("✓ Fix the qd self-check"), 8000)).toBe(true); await Bun.sleep(300);
  expect(readFileSync(log, "utf8").split("\n").filter((l) => l.includes("[notify]")).map((l) => l.replace(/.*✓ (.*?) — .*/, "$1"))).toEqual(["Fix the qd self-check"]);
}, 25_000);

portTest.concurrent("a Claude thread the coordinator starts runs on projectThreadModel", async () => {
  const r: any = await fetch(`http://127.0.0.1:${port}/api/pj`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project: "abc123", argv: ["start", "--name", "x", "do it"] }) }).then((x) => x.json());
  expect(r.text).toContain("started x [claude]"); expect(readFileSync(join(T, "bg"), "utf8")).toContain("--model haiku ");
});

portTest.concurrent("qd says that a finished thread is open again, also when it is at work before the message is confirmed", async () => {
  const sent = fetch(`http://127.0.0.1:${port}/api/pj`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project: "abc123", argv: ["send", "y", "go on"] }) }).then((x) => x.json()) as Promise<any>;
  await Bun.sleep(300); job("bbbb0002", "demo · y", "working");                                  // the project loop (every 3 s) sees it at work while the terminal still settles
  expect((await sent).text).toBe("sent to y (it was marked finished and is open again)");
}, 20_000);
