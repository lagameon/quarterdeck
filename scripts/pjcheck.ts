#!/usr/bin/env bun
// Quarterdeck project check: walks "projects with a coordinator" end to end — adoption, threads, reports, limits,
// pause, budget, rename, review, removal — with a Quarterdeck of its own and throw-away sessions it removes again.
//
//   bun scripts/pjcheck.ts [--cwd <folder>] [--no-codex] [--json]
//
// <folder>: an empty folder you have trusted in Claude Code (run `claude` there once); without --cwd, the folder of
// "selfCheck" in config.json. It is a git repository only while the check runs. Only what the check made is removed from it.
// The server is this checkout's, on a free port, with a temporary config and data folder; the one you use is never
// contacted. Claude sessions run on Haiku. With Codex installed, one Codex thread and one Codex review run as well.
// Exit code 0 = nothing failed; 1 = something failed; 2 = it could not start.
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { codexFirst, tmuxAnswer } from "../lib/codex";
import { SELF_NAME, isSelfCheck } from "../lib/selfname";

const HOME = homedir(), REPO = dirname(import.meta.dir), MODEL = "haiku", LIVE_PORT = 7690;
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const JSON_OUT = process.argv.includes("--json"), NO_CODEX = process.argv.includes("--no-codex");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => { if (!JSON_OUT) console.log(s); };
const readJson = (p: string): any => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const refuse = (s: string): never => { console.error(s); process.exit(2); };

// A session started from inside another Claude Code session must not inherit that session's variables.
const ENV: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !/^(CLAUDE|QUARTERDECK_|TMUX$|TMUX_PANE$)/.test(k))) as Record<string, string>;
const CLAUDE = [join(HOME, ".local/bin/claude"), Bun.which("claude") || ""].find((f) => f && existsSync(f)) || "";
async function sh(cmd: string[], cwd = HOME, secs = 60, env: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  let p; try { p = Bun.spawn(cmd, { cwd, env: { ...ENV, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: secs * 1000 }); } catch (e: any) { return { code: -1, out: String(e?.message || e) }; }
  const [o, e, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code: code ?? -1, out: (o + e).trim() };
}

// ───────────────────────────── results ─────────────────────────────
type Res = { name: string; ok: boolean; detail: string; ms: number; skipped?: boolean };
const secs = (t0: number) => `${Math.round((Date.now() - t0) / 1000)} s`;
const results: Res[] = []; let stopping = false;   // stopping: only the clean-up still runs
async function step(name: string, f: () => Promise<string | void>, cleaning = false): Promise<boolean> {
  if (stopping && !cleaning) return false; const t0 = Date.now();
  try { const d = (await f()) || ""; results.push({ name, ok: true, detail: d, ms: Date.now() - t0 }); log(`  ok      ${name}${d ? " — " + d : ""}  (${secs(t0)})`); return true; }
  catch (e: any) { if (stopping && !cleaning) return false; const d = String(e?.message || e).slice(0, 400); results.push({ name, ok: false, detail: d, ms: Date.now() - t0 }); log(`  FAILED  ${name} — ${d}  (${secs(t0)})`); return false; }
}
const skip = (name: string, why: string) => { if (stopping) return; results.push({ name, ok: true, skipped: true, detail: why, ms: 0 }); log(`  skipped ${name} — ${why}`); };
async function until<T>(what: string, secs: number, f: () => Promise<T | null | undefined | false> | T | null | undefined | false): Promise<T> {
  const end = Date.now() + secs * 1000; let last = "";
  while (Date.now() < end) {
    if (stopping) throw new Error("interrupted");
    try { const v = await f(); if (v) return v; last = ""; } catch (e: any) { last = e?.message || String(e); }
    await sleep(500);
  }
  throw new Error(`${what}: not within ${secs} s${last ? ` (${last})` : ""}`);
}
const expect = (ok: unknown, why: string) => { if (!ok) throw new Error(why); };

// ───────────────────────────── what this run created ─────────────────────────────
// The manifest: every file, session and terminal of the check, written down before or as it is made, in the folder itself
// (.qd-pjcheck.json), so that the next run can clean up after one that was killed. Only what it names is removed, file by
// file; anything else in the folder is somebody's and stays. (.git has to be a real one: with its data elsewhere Claude Code
// takes the folder for a worktree and gives threads none of their own.)
type Made = { files: { path: string; text: string }[]; trees: string[]; pid: number; name: string; dir: string; temp: string; server: number; port: number; ids: string[]; sids: string[]; tmux: string[]; codex: string[]; codexTrusted: boolean; slugs: string[]; started: number };
const markerOf = (dir: string) => join(dir, ".qd-pjcheck.json");
let made: Made | null = null;
const keep = () => { if (made && existsSync(markerOf(made.dir))) writeFileSync(markerOf(made.dir), JSON.stringify(made)); };
const note = (list: string[], v?: string) => { if (v && !list.includes(v)) { list.push(v); keep(); } };
const JOBS = join(HOME, ".claude", "jobs"), TRANSCRIPTS = join(HOME, ".claude", "projects"), CODEX_CONF = join(HOME, ".codex", "config.toml");
const ls = (d: string) => { try { return readdirSync(d); } catch { return [] as string[]; } };
/** What is in the folder, as paths below it (asked before the check has made anything, and after all of it is removed). */
function foreign(dir: string): string[] {
  const walk = (rel: string): string[] => ls(join(dir, rel)).filter((n) => n !== ".DS_Store").flatMap((n) => {
    const r = rel ? `${rel}/${n}` : n; if (!lstatSync(join(dir, r)).isDirectory()) return [r]; const below = walk(r); return below.length ? below : [r + "/"];
  });
  return walk("");
}
const slugsOf = (dir: string) => { const s = dir.replace(/[^a-zA-Z0-9]/g, "-"); return ls(TRANSCRIPTS).filter((x) => x === s || x.startsWith(s + "--claude-worktrees-")); };
const codexTrusts = (dir: string) => { try { return readFileSync(CODEX_CONF, "utf8").split("\n").includes(`[projects.${JSON.stringify(dir)}]`); } catch { return false; } };

/** Note every session and terminal of this run: from the test server's record, and by the run's own name (one that was being started when things broke off). */
function collect(m: Made) {
  for (const p of readJson(join(m.temp, "projects.json"))?.projects || []) for (const t of p.threads || []) { note(m.ids, t.id); note(m.tmux, t.tmux); note(m.codex, t.codexId); }
  for (const [id, tmux] of Object.entries(readJson(join(m.temp, "codex_tmux.json")) || {})) if (m.tmux.includes(String(tmux))) note(m.codex, id);
  for (const id of ls(JOBS)) {
    const s = readJson(join(JOBS, id, "state.json")); if (!s) continue;
    if (String(s.name || "").startsWith(m.name + " · ")) note(m.ids, id);
    if (m.ids.includes(id)) { if (String(s.worktreePath || "").startsWith(join(m.dir, ".claude", "worktrees") + "/")) note(m.trees, String(s.worktreePath)); note(m.sids, s.sessionId); note(m.sids, s.resumeSessionId); }
  }
}
function codexRecords(m: Made): string[] {                      // by id, or — one that never got listed — by the run's name in the first message, which is the thread's brief
  const out: string[] = []; const root = join(HOME, ".codex", "sessions");
  const walk = (d: string, depth: number) => { for (const n of ls(d)) { const p = join(d, n);
    if (depth < 3) walk(p, depth + 1);
    else if (n.endsWith(".jsonl")) try { if (m.codex.some((c) => n.endsWith(`-${c}.jsonl`)) || (statSync(p).mtimeMs > m.started && codexFirst(readFileSync(p, "utf8")).includes(`in the project "${m.name}"`))) out.push(p); } catch {} } };
  walk(root, 0); return out;
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const ours = async (m: Made) => alive(m.server) && (await sh(["ps", "-o", "command=", "-p", String(m.server)])).out.includes("server.ts") &&
  (await fetch(`http://127.0.0.1:${m.port}/api/hello`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json(), () => null) as any)?.node?.id === "pjcheck";

const transcriptsOf = (m: Made) => slugsOf(m.dir).flatMap((slug) => m.sids.flatMap((sid) => [join(TRANSCRIPTS, slug, `${sid}.jsonl`), join(TRANSCRIPTS, slug, sid)])).filter((f) => existsSync(f));
/** The repository: only one that carries this run's name, and in it only what git itself keeps there. A hook, or any other file, was put there by somebody. */
const TAG = "qd-pjcheck", GIT_FILES = ["HEAD", "config", "index", "packed-refs", "COMMIT_EDITMSG", "ORIG_HEAD", "FETCH_HEAD", "gc.log", "info/exclude", "info/refs"], GIT_DATA = ["objects", "refs", "logs", "worktrees"];
function removeRepo(m: Made) {
  const g = join(m.dir, ".git"); try { if (readFileSync(join(g, TAG), "utf8") !== m.name) return; } catch { return; }
  for (const f of GIT_FILES) rmSync(join(g, f), { force: true });
  for (const d of GIT_DATA) rmSync(join(g, d), { recursive: true, force: true });
  try { rmdirSync(join(g, "info")); } catch {} unlinkSync(join(g, TAG)); try { rmdirSync(g); } catch {}
}
/** What `m` names, or carries the run's name, and is there now. This is what "removed" is judged by, not what the removing commands said. */
async function remaining(m: Made): Promise<string[]> {
  collect(m); const out: string[] = [];
  if (srv?.pid === m.server ? srv.exitCode === null && srv.signalCode === null : m.server && (await ours(m))) out.push(`the test server (pid ${m.server})`);
  for (const id of m.ids) if (existsSync(join(JOBS, id, "state.json"))) out.push(`session ${id}`);
  out.push(...transcriptsOf(m), ...codexRecords(m), ...m.trees.filter((t) => existsSync(t)));
  if (m.tmux.length) {
    const r = await sh(["tmux", "list-sessions", "-F", "#{session_name}"]), names = tmuxAnswer({ code: r.code, out: r.out, err: r.out });
    if (!names) out.push(`perhaps the tmux sessions ${m.tmux.join(", ")}: tmux did not answer (${r.out.slice(0, 80)})`); else out.push(...m.tmux.filter((t) => names.includes(t)).map((t) => `tmux session ${t}`));
  }
  if (!m.codexTrusted && codexTrusts(m.dir)) out.push(`the entry for ${m.dir} in ${CODEX_CONF}`);
  return out;
}

/** Remove everything `m` names, and nothing else; then look again. Returns what of it is still there. */
async function cleanup(m: Made): Promise<string[]> {
  const why: string[] = [];
  collect(m);
  if (m.server && alive(m.server)) {                            // only if it is still our server, not a later process with its number
    if (srv?.pid === m.server || (await ours(m))) {
      try { process.kill(m.server, "SIGTERM"); } catch {}
      for (let i = 0; i < 20 && alive(m.server); i++) await sleep(250);
      if (alive(m.server)) { try { process.kill(m.server, "SIGKILL"); } catch {} await sleep(300); }
    }
  }
  collect(m);                                                   // a thread that was being started when the server stopped
  await Promise.all(m.tmux.map((t) => sh(["tmux", "kill-session", "-t", "=" + t])));
  // `claude rm` keeps a session whose branch has commits on no remote: give the repository one, next to the config.
  if (existsSync(markerOf(m.dir)) && existsSync(m.temp)) {
    const bare = join(m.temp, "origin.git"); await sh(["git", "init", "-q", "--bare", bare]);
    await sh(["git", "remote", "add", "origin", bare], m.dir); await sh(["git", "push", "-q", "origin", "--all"], m.dir);
  }
  const rm = async (id: string) => { if (!existsSync(join(JOBS, id, "state.json"))) return ""; await sh([CLAUDE, "stop", id]); const r = await sh([CLAUDE, "rm", id]); return existsSync(join(JOBS, id, "state.json")) ? r.out : ""; };
  await Promise.all(m.ids.map(rm)); collect(m);
  for (const id of m.ids) { const said = await rm(id); if (said) why.push(`claude rm ${id}: ${said.slice(0, 160)}`); }
  const records = () => { for (const f of transcriptsOf(m)) rmSync(f, { recursive: true, force: true }); for (const f of codexRecords(m)) { try { unlinkSync(f); } catch {} } };
  records(); await sleep(1000); records();                      // twice: an agent that was still closing may write its record once more
  for (const slug of slugsOf(m.dir)) if (!m.slugs.includes(slug)) { const d = join(TRANSCRIPTS, slug); try { rmdirSync(join(d, "memory")); } catch {} try { rmdirSync(d); } catch {} }   // rmdir: only when empty
  if (!m.codexTrusted && codexTrusts(m.dir)) {                   // Codex remembered the folder because we answered its question: forget it again
    const lines = readFileSync(CODEX_CONF, "utf8").split("\n"), a = lines.indexOf(`[projects.${JSON.stringify(m.dir)}]`);
    let b = a + 1; while (b < lines.length && !lines[b].startsWith("[")) b++;
    lines.splice(a, b - a); writeFileSync(CODEX_CONF, lines.join("\n"));
  }
  // `claude rm` takes a worktree away with its session. One that is left: git removes it, but not when it holds something git does not know.
  for (const t of m.trees) if (existsSync(t)) { await sh(["git", "worktree", "remove", t], m.dir); if (existsSync(t)) why.push(`${t}: git would not remove it, it holds changes or files that are not committed`); }
  // While something of ours is still there, the manifest and the repository stay, for the next run to finish.
  const left = await remaining(m); if (left.length) return [...left, ...why];
  removeRepo(m);
  for (const f of m.files) { try { if (readFileSync(f.path, "utf8") === f.text) unlinkSync(f.path); } catch {} }
  for (const d of [join(m.dir, ".claude", "worktrees"), join(m.dir, ".claude")]) { try { rmdirSync(d); } catch {} }   // rmdir: only when empty
  if (basename(m.temp).startsWith("qd-pjcheck-") && dirname(m.temp) === tmpdir()) rmSync(m.temp, { recursive: true, force: true });   // made by this check with mkdtemp, outside the folder
  if (existsSync(m.temp)) return [m.temp];
  rmSync(markerOf(m.dir), { force: true }); return [];
}

// ───────────────────────────── the test server ─────────────────────────────
let srv: ReturnType<typeof Bun.spawn> | null = null, URL0 = "", project = "";
async function api(path: string, body?: unknown): Promise<any> {
  const r = await fetch(URL0 + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(100_000) } : { signal: AbortSignal.timeout(30_000) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || d.out || `${r.status} ${r.statusText}`);
  return d;
}
const op = (o: string, more: object = {}) => api("/api/project", { op: o, id: project, ...more });
/** The coordinator's command, run the way the coordinator runs it. */
const qd = async (...a: string[]) => (await sh([process.execPath, join(REPO, "scripts", "qd"), "--port", String(made!.port), "-p", project, ...a], HOME, 130)).out;
async function view(): Promise<any> {
  const p = (await api("/api/sessions")).projects.find((x: any) => x.id === project); if (!p) throw new Error("the project is not listed");
  for (const t of p.threads) { note(made!.ids, t.id); note(made!.tmux, t.tmux); note(made!.codex, t.codexId); }
  return p;
}
const thread = async (name: string) => (await view()).threads.find((t: any) => t.name === name);
const threadIs = (name: string, state: string, secs: number) => until(`thread ${name} ${state}`, secs, async () => { const t = await thread(name); return t?.state === state ? t : null; });
const jobOf = async (id: string) => (await api("/api/sessions")).jobs.find((j: any) => j.id === id);

// The coordinator's conversation, as the page gets it.
const evs: any[] = []; let ws: WebSocket | null = null;
function openTail(sid: string) { ws = new WebSocket(URL0.replace(/^http/, "ws") + "/ws/tail?session=" + sid); ws.onmessage = (m) => { try { const d = JSON.parse(String(m.data)); if (d.t === "events") evs.push(...d.evs); } catch {} }; }
const heard = (name: string, text: string) => evs.some((e) => e.k === "user" && String(e.text).includes(`[report from thread ${name} `) && String(e.text).includes(text));
const report = (name: string, text: string, secs = 120) => until(`report of ${name} with "${text}" in the coordinator's conversation`, secs, () => heard(name, text));

async function freePort(): Promise<number> {
  for (;;) { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); const p = s.port!; await s.stop(true); if (p !== LIVE_PORT) return p; }
}

async function checks(m: Made) {
  const DIR = m.dir; let coord = "", codex = false;
  if (!(await step("a Quarterdeck of its own starts", async () => {
    writeFileSync(join(m.temp, "config.json"), JSON.stringify({ owner: "alex@example.com", port: m.port, bindTailscale: false, nodeId: "pjcheck", nodeLabel: "Check", claude: CLAUDE, lang: "en", projectThreadModel: MODEL }));
    const out = Bun.file(join(m.temp, "server.log"));
    srv = Bun.spawn([process.execPath, join(REPO, "server.ts")], { cwd: REPO, env: { ...ENV, QUARTERDECK_PORT: String(m.port), QUARTERDECK_CONFIG_DIR: m.temp, QUARTERDECK_DATA_DIR: m.temp }, stdin: "ignore", stdout: out, stderr: out });
    m.server = srv.pid; keep(); URL0 = `http://127.0.0.1:${m.port}`;
    const h = await until("an answer", 20, async () => { if (srv!.exitCode !== null) throw new Error("the server exited: " + readFileSync(join(m.temp, "server.log"), "utf8").trim().slice(-200)); const x = await api("/api/hello"); return x.node?.id === "pjcheck" ? x : null; });
    codex = !NO_CODEX && !!(h.codex || Bun.which("codex")); return `port ${m.port}, ${h.quarterdeck?.version}`;
  }))) return;

  if (!(await step("a project is built around an existing session, and the coordinator acknowledges", async () => {
    const r = await sh([CLAUDE, "--bg", "--model", MODEL, "--permission-mode", "auto", "-n", SELF_NAME, "--", "This is an automated check. Reply with the single word: ready"], DIR);
    coord = r.out.match(/\b[0-9a-f]{8}\b/)?.[0] || ""; expect(r.code === 0 && coord, "claude --bg: " + r.out.slice(0, 200)); note(m.ids, coord);
    const j: any = await until("its first turn", 60, async () => { const x = await jobOf(coord); return x?.sessionId && x.phase === "idle" ? x : null; });
    note(m.sids, j.sessionId); openTail(j.sessionId);
    const c = await op("create", { cwd: DIR, name: m.name, coordinatorId: coord, maxThreads: 1, mode: "auto", instructions:
      "This is an automated check of the tool. Run your command only when the user asks for it, exactly once per request. Never act on a report by yourself — no send, no review, no done: answer every report with the single word: noted." });
    project = c.id; expect(c.coordinator === coord, "another session became the coordinator: " + c.coordinator);
    const said = () => evs.findIndex((e) => e.k === "user" && String(e.text).includes(`now the coordinator of the project "${m.name}"`));
    const ack: any = await until("an answer to the instructions", 60, () => said() >= 0 && evs.slice(said()).find((e) => e.k === "assistant" && e.text));
    expect((await view()).coordinator.id === coord, "the listing names another coordinator"); return JSON.stringify(String(ack.text).slice(0, 80));
  }))) return;

  // One thread, started by the coordinator itself: this is the only step that relies on the model using its command.
  const task = "Create a file alpha.txt with the single line: alpha. Commit it on your own branch. Do nothing else. End your final message with: ALPHA-ONE";
  const started = await step("the coordinator starts a thread with qd", async () => {
    await until("the coordinator idle", 30, async () => (await jobOf(coord))?.phase === "idle");
    await api("/api/send", { target: `job:${coord}`, text: `Start one Claude thread named alpha with exactly this task: ${task}` });
    const t: any = await until("thread alpha", 90, () => thread("alpha")); return `session ${t.id}`;
  });
  if (!started) return;
  await Promise.all([
    step("the thread limit is enforced", async () => { const o = await qd("start", "--name", "beta", "Reply with: no"); expect(/^limit reached: 1 /.test(o), "with one open thread of one allowed, start said: " + o); }),
    step("the thread's report arrives in the coordinator's conversation", () => report("alpha", "ALPHA-ONE", 180).then(() => {})),
  ]);
  await step("threads run on the model set with projectThreadModel", async () => {
    const id = (await thread("alpha")).id, sid = readJson(join(JOBS, id, "state.json"))?.sessionId; note(m.sids, sid);
    const f = ls(TRANSCRIPTS).map((s) => join(TRANSCRIPTS, s, `${sid}.jsonl`)).find((x) => existsSync(x)); expect(f, "no transcript of the thread");
    const models = [...new Set(readFileSync(f!, "utf8").split("\n").map((l) => { try { const d = JSON.parse(l); return d.type === "assistant" ? String(d.message?.model || "") : ""; } catch { return ""; } }).filter((x) => x.startsWith("claude-")))]; expect(models.length && models.every((x) => x.includes(MODEL)), "it ran on: " + models.join(", ")); return models.join(", ");
  });
  await step("qd threads and qd read answer", async () => {
    const l = await qd("threads"); expect(/^alpha\b.*\bidle\b/m.test(l), "threads said: " + l); const r = await qd("read", "alpha"); expect(r.includes("ALPHA-ONE"), "read said: " + r.slice(0, 200));
  });
  await step("a finished thread leaves the limit; pause stops a start, resume allows it", async () => {
    const d = await qd("done", "alpha"); expect(/marked finished/.test(d), "done said: " + d); expect((await thread("alpha")).state === "done", "the listing does not show it as done");
    await op("pause"); expect((await view()).paused, "the listing does not show the pause");
    const no = await qd("start", "--name", "beta", "Reply with: no"); expect(/^The project is paused/.test(no), "start while paused said: " + no);
    const no2 = await qd("send", "alpha", "Reply with: no"); expect(/^The project is paused/.test(no2), "send while paused said: " + no2);
    await op("resume"); expect(!(await view()).paused, "still paused after resume");
    const yes = await qd("start", "--name", "beta", "Reply with exactly: BETA-ONE"); expect(/^started beta/.test(yes), "start after resume said: " + yes);
  });
  await step("qd send reaches a finished thread and opens it again", async () => {
    const o = await qd("send", "alpha", "Reply with exactly: ALPHA-TWO"); expect(/^sent to alpha .*open again/.test(o), "send said: " + o);
    const t = await thread("alpha"); expect(t.state !== "done", "still listed as done");
    const more = await qd("start", "--name", "gamma", "Reply with: no"); expect(/^limit reached/.test(more), "it does not count towards the limit again; start said: " + more);
    await Promise.all([report("alpha", "ALPHA-TWO"), report("beta", "BETA-ONE")]);
  });
  await step("a report held back by a pause arrives after resume", async () => {
    const o = await qd("send", "beta", "Reply with exactly: BETA-TWO"); expect(/^sent to beta/.test(o), "send said: " + o); await op("pause");
    try { await until("beta's answer", 60, async () => (await qd("read", "beta")).trimEnd().endsWith("BETA-TWO")); await threadIs("beta", "idle", 30); await sleep(7000); expect(!heard("beta", "BETA-TWO"), "it was delivered during the pause"); }
    finally { await op("resume"); }
    await report("beta", "BETA-TWO", 60);
  });
  await op("update", { maxThreads: 8 });

  await Promise.all([
    step("qd rename changes the title, not the handle", async () => {
      const title = `${m.name} renamed`, o = await qd("rename", "alpha", title); expect(o.includes("is now shown as"), "rename said: " + o);
      const t: any = await until("the new title in the listing", 30, async () => { const x = await thread("alpha"); return x?.title === title ? x : null; }); expect(t.name === "alpha", "the handle changed: " + t.name);
    }),
    codexThread(codex),
    review(codex),                                              // together with the thread above on purpose: two records in one folder must not be swapped
  ]);
  const counted = await step("the listing carries state, title and use for each thread", async () => {
    // The server counts tokens every five minutes; this is the same count, now.
    const r = await sh([process.execPath, join(REPO, "lib", "stats.ts")], REPO, 120, { QUARTERDECK_DATA_DIR: m.temp }); expect(r.code === 0, "lib/stats.ts: " + r.out.slice(-200));
    const p: any = await until("tokens for both threads", 30, async () => { const v = await view(); return v.threads.filter((t: any) => ["alpha", "beta"].includes(t.name)).every((t: any) => t.use?.d > 0) ? v : null; });
    const [a, b] = ["alpha", "beta"].map((n) => p.threads.find((t: any) => t.name === n)); expect(a.state === "idle" && b.state === "idle", `states: alpha ${a.state}, beta ${b.state}`);
    expect(b.title === "", "beta was not renamed but has the title " + b.title); expect(p.use.d >= a.use.d + b.use.d, "the project's sum is smaller than its threads'");
    return `project ${Math.round(p.use.d / 1000)}k tokens today`;
  });
  if (counted) await step("the daily budget pauses the project, and resume holds", async () => {
    await op("update", { dailyTokens: 1 });
    const why: any = await until("the pause", 20, async () => (await view()).paused); expect(/budget/.test(why), "paused for another reason: " + why);
    const o = await qd("start", "--name", "delta", "Reply with: no"); expect(/^The project is paused \(today's budget/.test(o), "start over budget said: " + o);
    await op("resume"); await sleep(8000); expect(!(await view()).paused, "paused again: " + (await view()).paused); return why;
  }); else skip("the daily budget pauses the project, and resume holds", "it needs the token count, which failed");

  await step("removing the project leaves its sessions alone; all carry the name that is kept out of notifications", async () => {
    const p = await view(); collect(m); await op("remove"); await sleep(4000);
    const s = await api("/api/sessions"); expect(!s.projects.length, "the project is still listed");
    for (const id of [p.coordinator.id, ...p.threads.map((t: any) => t.id).filter(Boolean)]) expect(s.jobs.some((j: any) => j.id === id), `session ${id} is gone`);
    const loud = s.jobs.filter((j: any) => m.ids.includes(j.id) && !isSelfCheck(j.name)).map((j: any) => j.name); expect(!loud.length, "these names would reach the user's phone from their own Quarterdeck: " + loud.join(", "));
    for (const t of p.threads) if (t.tmux) expect(s.tmux.some((x: any) => x.name === t.tmux), `terminal ${t.tmux} is gone`);
  });
}

// The report of a Codex thread; on the way there it answers the question whether to trust the folder (asked in a folder
// Codex has not seen). The question is looked for on the terminal itself, so that a server that misses it is noticed.
async function codexReport(name: string, text: string, secs: number): Promise<string> {
  let asked = 0, listed = false, answered = 0, times = 0, screen = "", tmux = "", missed = "";
  await until(`report of ${name} with "${text}"`, secs, async () => {
    if (heard(name, text)) return true;
    const t = await thread(name); if (!t?.tmux) return false;
    tmux = t.tmux; screen = (await sh(["tmux", "capture-pane", "-p", "-t", `=${tmux}:`])).out;
    const asks = /Trust this folder\?|Do you trust the/i.test(screen);
    if (t.state === "asking") listed = true;
    if (!asked && asks) asked = Date.now();
    if (asks && Date.now() - answered > 5000 && (listed || Date.now() - asked > 8000)) {       // the server looks at the terminals every three seconds
      times++; await api("/api/keys", { target: "tmux:" + t.tmux, data: "\r" }); answered = Date.now();   // the first key to a terminal nobody has opened
      if (!listed) missed ||= `its terminal waited at the question whether to trust the folder, but the listing said "${t.state}", not "asking"`;
    }
    return false;
  }).catch((e) => { throw new Error(`${e.message}; reported under this name: ${JSON.stringify(evs.filter((e) => e.k === "user" && String(e.text).includes(`[report from thread ${name} `)).map((e) => String(e.text).split("\n").slice(1).join(" ").slice(0, 120)))}; its terminal: ${screen.split("\n").map((l) => l.trim()).filter(Boolean).slice(-8).join(" | ").slice(-300)}`); });
  expect(!missed, missed); expect(times < 2, `the Enter that answers its question about the folder had to be sent ${times} times`);
  return !asked ? "Codex did not ask about the folder" : `its question about the folder was listed as asking, and answered`;
}
async function codexThread(codex: boolean) {
  const name = "a Codex thread starts and its report arrives";
  if (!codex) return skip(name, NO_CODEX ? "--no-codex" : "no codex on this machine");
  await step(name, async () => {
    const o = await qd("start", "--agent", "codex", "--name", "gamma", "Reply with exactly: GAMMA-ONE"); expect(/^started gamma \[codex\]/.test(o), "start said: " + o);
    return codexReport("gamma", "GAMMA-ONE", 240);
  });
}
// With Codex the other agent reviews, as it does by default; without it a Claude session does, so that the path is walked anyway.
async function review(codex: boolean) {
  if (!codex) skip("qd review by Codex", NO_CODEX ? "--no-codex" : "no codex on this machine");
  await step(`qd review by ${codex ? "Codex" : "Claude"}: a verdict is reported and the reviewer leaves the list`, async () => {
    await until("alpha's unmerged commit in the listing", 30, async () => (await thread("alpha"))?.land?.ahead > 0);
    const o = await qd("review", "alpha", ...(codex ? [] : ["--agent", "claude"])); expect(o.startsWith(`started review-alpha [${codex ? "codex" : "claude"}]`), "review said: " + o);
    const how = await codexReport("review-alpha", "REVIEW of alpha:", 420); await threadIs("review-alpha", "done", 15);
    return String(evs.find((e) => e.k === "user" && String(e.text).includes("[report from thread review-alpha"))?.text).match(/REVIEW of alpha: ?\w+/)?.[0] + (codex ? `; ${how}` : "");
  });
}

// ───────────────────────────── main ─────────────────────────────
async function prepare(): Promise<Made> {
  const conf = readJson(join(process.env.QUARTERDECK_CONFIG_DIR || join(HOME, ".config/quarterdeck"), "config.json"));
  const given = (arg("--cwd") || conf?.selfCheck?.cwd || "").replace(/^~(?=\/|$)/, HOME);
  const once = (d: string) => `Do this once:  mkdir -p ${d} && cd ${d} && claude   — answer "Yes" to the question whether to trust the folder, then leave with /exit.`;
  if (!given) refuse(`This check needs an empty folder that Claude Code trusts.\n${once("~/qd-selfcheck")}\nThen run:  bun scripts/pjcheck.ts --cwd ~/qd-selfcheck`);
  if (!existsSync(given)) refuse(`There is no folder ${given}.\n${once(given)}`);
  if (!CLAUDE) refuse("The claude command was not found.");
  const dir = realpathSync(given), trust = readJson(join(HOME, ".claude.json"))?.projects || {};
  if (dir === HOME) refuse("Not in the home folder: background sessions cannot start there.");
  if (!trust[dir]?.hasTrustDialogAccepted && !trust[given]?.hasTrustDialogAccepted) refuse(`Claude Code has not trusted ${dir} itself (a trusted folder above it is not enough for background sessions).\n${once(dir)}`);
  const old: Made | null = readJson(markerOf(dir));
  if (old) {
    if (alive(old.pid)) refuse(`Another pjcheck (pid ${old.pid}) is running in ${dir}.`);
    log("An earlier run was cut off; removing what it left."); const left = await cleanup(old); if (left.length) refuse("Could not remove: " + left.join("; "));
  }
  const others = foreign(dir);
  if (others.length) refuse(`${dir} is not empty. The check needs a folder with nothing of yours in it, and has left these alone: ${others.slice(0, 10).join(", ")}${others.length > 10 ? ` and ${others.length - 10} more` : ""}`);
  const temp = mkdtempSync(join(tmpdir(), "qd-pjcheck-")), readme = "A throw-away repository of Quarterdeck's project check.\n";
  const m: Made = { files: [{ path: join(dir, "README.md"), text: readme }], trees: [], pid: process.pid, name: `${SELF_NAME} ${Math.random().toString(16).slice(2, 6)}`, dir, temp, server: 0, port: await freePort(), ids: [], sids: [], tmux: [], codex: [], codexTrusted: codexTrusts(dir), slugs: slugsOf(dir), started: Date.now() };
  writeFileSync(markerOf(dir), JSON.stringify(m), { flag: "wx" }); made = m;
  mkdirSync(join(dir, ".git")); writeFileSync(join(dir, ".git", TAG), m.name);
  for (const c of [["init", "-q", "-b", "main", "--template="], ["config", "user.name", "Alex"], ["config", "user.email", "alex@example.com"], ["config", "commit.gpgsign", "false"]]) await sh(["git", ...c], dir);
  writeFileSync(join(dir, "README.md"), readme, { flag: "wx" }); mkdirSync(join(dir, ".git", "info"), { recursive: true }); appendFileSync(join(dir, ".git", "info", "exclude"), ".claude/\n.quarterdeck/\n.qd-pjcheck.json\n");
  await sh(["git", "add", "README.md"], dir); const c = await sh(["git", "commit", "-q", "-m", "Start"], dir); if (c.code) { await cleanup(m); refuse("git commit failed: " + c.out); }
  return m;
}

if (import.meta.main) {
  const t0 = Date.now(), m = await prepare(); let ended: Promise<void> | null = null;
  const end = () => (ended ||= (async () => {
    stopping = true; try { ws?.close(); } catch {}
    if (results.some((r) => !r.ok)) log("\n  the test server's last lines:\n" + (() => { try { return readFileSync(join(m.temp, "server.log"), "utf8").trim().split("\n").filter((l) => !l.includes("[notify]")).slice(-25).map((l) => "    " + l).join("\n"); } catch { return ""; } })() + "\n");
    await step("everything the check created is removed", async () => { const left = await cleanup(m); expect(!left.length, "still there: " + left.join("; ")); const others = foreign(m.dir); expect(!others.length, `${m.dir} holds files the check did not make; they were left alone: ` + others.slice(0, 10).join(", ")); return `${m.ids.length} Claude sessions, ${m.tmux.length} Codex terminals, the server and its folder`; }, true);
  })());
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => { log(`\n${s}: cleaning up`); end().then(() => process.exit(130)); });
  log(`Quarterdeck project check in ${m.dir}, as "${m.name}"`);
  try { await checks(m); } catch (e: any) { if (!stopping) results.push({ name: "the check itself", ok: false, detail: String(e?.message || e), ms: 0 }), log(`  FAILED  the check itself — ${e?.stack || e}`); }
  await end();
  const failed = results.filter((r) => !r.ok), skipped = results.filter((r) => r.skipped);
  if (JSON_OUT) console.log(JSON.stringify({ at: new Date().toISOString(), ok: !failed.length, seconds: Math.round((Date.now() - t0) / 1000), failed: failed.map((r) => r.name), results }));
  else log(`\n${results.length - failed.length - skipped.length} ok, ${failed.length} FAILED, ${skipped.length} skipped in ${secs(t0)}${failed.length ? "" : " — nothing failed"}`);
  process.exit(failed.length ? 1 : 0);
}
