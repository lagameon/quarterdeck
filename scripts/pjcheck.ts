#!/usr/bin/env bun
// Quarterdeck project check: walks "projects with a coordinator" end to end — adoption, threads, reports (long, held, after background
// work), limits, pause, budget, rename, removal and, with Codex, two Codex threads — with a Quarterdeck of its own and throw-away sessions it removes again.
//
//   bun scripts/pjcheck.ts [--cwd <folder>] [--no-codex] [--json] [--claude <another claude command>]
//
// <folder>: an empty folder, not in a git repository, that you have trusted in Claude Code (run `claude` there once); without
// --cwd, the folder of "selfCheck" in config.json. Nothing is created in it.
// The server is this checkout's, on a free port, with a temporary config and data folder; the one you use is never
// contacted. Claude sessions run on Haiku. The Codex steps run when Codex is on this machine: outside a git
// repository — and the check runs nowhere else — it does not ask whether to trust the folder (seen with codex-cli 0.180).
// Not covered: branches and merging (test/land*.test.ts), a review (it reads git; test/reports*.test.ts), Codex's questions in its terminal (test/codex-server.test.ts).
// Exit code 0 = nothing failed; 1 = something failed; 2 = it could not start.
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { tmuxAnswer } from "../lib/codex";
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
const CLAUDE = [arg("--claude") || "", join(HOME, ".local/bin/claude"), Bun.which("claude") || ""].find((f) => f && existsSync(f)) || "";
async function sh(cmd: string[], cwd = HOME, secs = 60, env: Record<string, string> = {}): Promise<{ code: number; out: string; raw: string }> {
  let p; try { p = Bun.spawn(cmd, { cwd, env: { ...ENV, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: secs * 1000 }); } catch (e: any) { return { code: -1, out: String(e?.message || e), raw: "" }; }
  const [o, e, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code: code ?? -1, out: (o + e).trim(), raw: o };
}

// ───────────────────────────── results ─────────────────────────────
type Res = { name: string; ok: boolean; detail: string; ms: number; skipped?: boolean };
const secs = (t0: number) => `${Math.round((Date.now() - t0) / 1000)} s`;
const results: Res[] = []; let stopping = false;   // stopping: only the clean-up still runs
async function step(name: string, f: () => Promise<string | void>, cleaning = false): Promise<boolean> {
  if (stopping && !cleaning) return false; const t0 = Date.now();
  try { const d = (await f()) || ""; results.push({ name, ok: true, detail: d, ms: Date.now() - t0 }); log(`  ok      ${name}${d ? " — " + d : ""}  (${secs(t0)})`); return true; }
  catch (e: any) { if (stopping && !cleaning) return false; const d = String(e?.message || e).slice(0, cleaning ? 4000 : 400); results.push({ name, ok: false, detail: d, ms: Date.now() - t0 }); log(`  FAILED  ${name} — ${d}  (${secs(t0)})`); return false; }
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

// ───────────────────────────── what this run created, and how it goes away ─────────────────────────────
// Kept small on purpose, so that the clean-up cannot harm anything:
//   the check folder   nothing is created in it and nothing is removed from it; it is no git repository, so sessions leave no branches or worktrees
//   the server         a child process, stopped through the handle that started it
//   Claude sessions    `claude stop <id>` and `claude rm <id>`, with the id written down when each was created, and only while the session
//                      under that id has the full session id written down with it
//   Codex terminals    tmux sessions, closed by the exact name the check's own server gave them
//   conversations      single files, at the path that follows from the session's id; never through a link, and only when the session is seen to be gone
//   the temp folder    the one mkdtemp made in this run, known by device and inode, not by its path: the only thing removed with its content
// Codex's configuration is not touched. What cannot be removed this way is named as "left behind, remove by hand", and the run fails.
// The notes of the run are in one file in the system's temp folder. Only the run that wrote it cleans up by it. If it was killed,
// the next run removes nothing and stops nothing: it says what may be left and how to remove it.
type Run = { pid: number; name: string; dir: string; temp: string; tempId: string; port: number; server: number; starting: string[]; sessions: { id: string; sid: string }[]; tmux: string[]; codex: string[] };
let DIR = "", TEMP = "", TEMP_ID = "", NOTES = "", run = null as unknown as Run;   // TEMP, TEMP_ID: set once, to what mkdtemp returned and what was there then
const keep = () => writeFileSync(NOTES, JSON.stringify(run));
const JOBS = join(HOME, ".claude", "jobs"), UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const stat = (p: string) => { try { return lstatSync(p); } catch { return null; } };
const inFolder = () => readdirSync(DIR).filter((n) => n !== ".DS_Store");
const jobState = (id: string) => (/^[0-9a-f]{8}$/.test(id) ? readJson(join(JOBS, id, "state.json")) : null);
/** What is under a session's short id now: "ours" (the full id is the one written down), "gone" (nothing is there), "other" (somebody else's session,
 *  or a state that cannot be read: it is not ours to touch, and not known to be gone). */
function whose(s: { id: string; sid: string }): "ours" | "gone" | "other" {
  try { lstatSync(join(JOBS, s.id)); } catch (e: any) { return e?.code === "ENOENT" ? "gone" : "other"; }
  return jobState(s.id)?.sessionId === s.sid ? "ours" : "other";
}
/** A file below the home folder that is a plain file, with no link anywhere on the way to it. */
function plainFile(p: string): boolean {
  let at = realpathSync(HOME); const parts = p.slice(HOME.length + 1).split("/"); if (!p.startsWith(HOME + "/") || parts.includes("..")) return false;
  for (const x of parts.slice(0, -1)) { at = join(at, x); if (!stat(at)?.isDirectory()) return false; }
  return !!stat(p)?.isFile();
}
const conversation = (s: { sid: string }) => join(HOME, ".claude", "projects", DIR.replace(/[^a-zA-Z0-9]/g, "-"), `${s.sid}.jsonl`);
const titleOf = (s: { sid: string }) => join(conversation(s).slice(0, -6), "custom-title.json");      // what a rename leaves beside it, in a folder of its own
/** Where Codex keeps the record of a session: its id begins with the time it was made, and the file's name is that time — or a few seconds later — and the id. */
const codexRecord = (id: string) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((s) => { const at = new Date(parseInt(id.replace("-", "").slice(0, 12), 16) + s * 1000).toLocaleString("sv"); return join(HOME, ".codex", "sessions", ...at.slice(0, 10).split("-"), `rollout-${at.replace(" ", "T").replace(/:/g, "-")}-${id}.jsonl`); });

/** A session about to be started: its name first, its id as soon as there is one. */
const starting = (name: string) => { run.starting.push(name); keep(); };
const started = (name: string) => { run.starting = run.starting.filter((x) => x !== name); keep(); };
function noteSession(id: string, name: string): boolean {
  const sid = String(jobState(id)?.sessionId || ""); if (!UUID.test(sid) || !sid.startsWith(id)) return false;      // not written yet
  if (!run.sessions.some((s) => s.id === id)) run.sessions.push({ id, sid }); started(name); return true;
}
/** What the check's own server says about the project's threads. */
function noteThreads(threads: any[]) {
  for (const t of threads) {
    const name = `${run.name} · ${t.name}`;
    if (t.id) noteSession(String(t.id), name);
    if (/^cx-[0-9a-f]{4}$/.test(t.tmux || "") && !run.tmux.includes(t.tmux)) { run.tmux.push(t.tmux); started(name); }
    if (UUID.test(t.codexId || "") && !run.codex.includes(t.codexId)) { run.codex.push(t.codexId); keep(); }
  }
}
const idOf = (p: string) => { const s = stat(p); return s?.isDirectory() ? `${s.dev}:${s.ino}` : ""; };
/** Is the temp folder still the one this run made? Its path may meanwhile lead to another folder, or be a link. Asked before anything in it is read or removed. */
const tempIsOurs = () => !!TEMP && !!TEMP_ID && idOf(TEMP) === TEMP_ID;
const inTemp = (f: string) => { try { return tempIsOurs() ? readFileSync(join(TEMP, f), "utf8") : ""; } catch { return ""; } };
function removeTemp() { if (tempIsOurs() && realpathSync(TEMP).startsWith(realpathSync(tmpdir()) + "/")) rmSync(TEMP, { recursive: true, force: true }); }

async function cleanup(): Promise<string[]> {
  const left: string[] = [];
  await Promise.race([Promise.allSettled([...inflight]), sleep(20_000)]);                          // something is being started right now: let it get its id first
  if (srv) { srv.kill(); await Promise.race([srv.exited, sleep(5000)]); if (srv.exitCode === null && srv.signalCode === null) { srv.kill("SIGKILL"); await srv.exited; } }
  let kept: any = null; try { kept = JSON.parse(inTemp("projects.json")); } catch {}
  noteThreads((kept?.projects || []).flatMap((p: any) => p.threads || []));
  for (const name of run.starting) left.push(`perhaps a session "${name}", whose id did not get known (see: claude agents, tmux ls)`);
  await Promise.all(run.tmux.map((t) => sh(["tmux", "kill-session", "-t", `=${t}`])));
  await Promise.all(run.sessions.map(async (s) => {
    let said = ""; if (whose(s) === "ours") await sh([CLAUDE, "stop", s.id]);
    if (whose(s) === "ours") said = (await sh([CLAUDE, "rm", s.id])).out.replace(/\s+/g, " ").slice(0, 200);   // asked again: stopping takes a while
    const now = whose(s);
    if (now === "ours") left.push(`session ${s.id} (claude rm ${s.id} said: ${said})`);
    else if (now === "other") left.push(`perhaps session ${s.sid}: what is under ${s.id} now is not it, or cannot be read, so it was not touched`);
  }));
  await sleep(1000);                                            // a session that was still closing may write its last lines
  for (const id of run.codex) if (!codexRecord(id).some((f) => stat(f))) left.push(`a Codex record whose name ends in ${id}.jsonl, under ~/.codex/sessions: it is not where it was expected`);
  const over = run.sessions.filter((s) => whose(s) === "gone");
  for (const f of [...over.map(conversation), ...run.codex.flatMap(codexRecord)]) if (plainFile(f)) unlinkSync(f);
  for (const f of over.map(titleOf)) if (plainFile(f)) { unlinkSync(f); try { rmdirSync(dirname(f)); } catch {} }   // rmdir: only when empty
  // removed is what is not there any more, not what a command said
  const tm = run.tmux.length ? tmuxAnswer(await sh(["tmux", "list-sessions", "-F", "#{session_name}"]).then((r) => ({ ...r, err: r.out }))) : [];
  for (const t of run.tmux) if (!tm || tm.includes(t)) left.push(`tmux session ${t}`);
  for (const s of run.sessions) for (const f of [conversation(s), conversation(s).slice(0, -6)]) if (stat(f)) left.push(f);
  for (const f of run.codex.flatMap(codexRecord)) if (stat(f)) left.push(f);
  if (run.tmux.length > run.codex.length) left.push(`perhaps a Codex record of ${run.tmux.join(", ")} under ~/.codex/sessions: its id did not get known`);
  removeTemp(); if (stat(TEMP)) left.push(TEMP);
  left.push(...inFolder().map((n) => join(DIR, n)));            // a session wrote something there after all; whose it is cannot be told
  if (stat(NOTES)?.isFile()) unlinkSync(NOTES);
  return left;
}

// ───────────────────────────── the test server ─────────────────────────────
const inflight = new Set<Promise<unknown>>(); const track = <T>(p: Promise<T>): Promise<T> => { inflight.add(p); const off = () => inflight.delete(p); p.then(off, off); return p; };   // starts whose id is not known yet
let srv: ReturnType<typeof Bun.spawn> | null = null, URL0 = "", project = "";
async function api(path: string, body?: unknown): Promise<any> {
  const r = await fetch(URL0 + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(100_000) } : { signal: AbortSignal.timeout(30_000) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || d.out || `${r.status} ${r.statusText}`);
  return d;
}
const op = (o: string, more: object = {}) => api("/api/project", { op: o, id: project, ...more });
/** The coordinator's command, run the way the coordinator runs it. */
const qd = async (...a: string[]) => (await sh([process.execPath, join(REPO, "scripts", "qd"), "--port", String(run.port), "-p", project, ...a], HOME, 130)).out;
/** …when it is meant to start a thread: its name is written down first. `name`: the thread's, when it is not in the arguments. */
async function qdStart(name: string, ...a: string[]): Promise<string> {
  const full = `${run.name} · ${name}`; starting(full);
  const o = await track(qd(...a)); if (/^started /.test(o)) await view(); else if (/^(limit reached|The project is paused)/.test(o)) started(full); return o;
}
async function view(): Promise<any> {
  const p = (await api("/api/sessions")).projects.find((x: any) => x.id === project); if (!p) throw new Error("the project is not listed");
  noteThreads(p.threads);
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

/** Claude Code has had plug-ins that can send a message to another session since this version (the oldest its documentation names). */
const MODS_SINCE = [2, 1, 292];
/** What is wrong with the way the reports went: nothing (""), or which were typed although messages between sessions work here, and why. null: they cannot here. */
export function typedInstead(reports: { n: number; delivery: { via?: string; why?: string } }[], version: string): string | null {
  const v = (/(\d+)\.(\d+)\.(\d+)/.exec(version) || []).slice(1).map(Number), i = MODS_SINCE.findIndex((x, k) => x !== v[k]);
  if (v.length === 3 && i >= 0 && v[i] < MODS_SINCE[i]) return null;
  const typed = reports.filter((r) => r.delivery.via !== "message"); return typed.length ? `fell back to typing: ${typed.map((r) => `#${r.n} (${r.delivery.why || "no reason noted"})`).join(", ")}` : "";
}
/** Has a thread said this? `read`: what `qd read` printed, only the thread's own words. It need not end there: a thread is told to open its report with three
 *  lines and to think of the project memory, and may add a sentence about that after the text it was asked for. */
export const hasSaid = (read: string, text: string) => read.includes(text);
/** Wait for that; when it does not come, say what was there instead. */
async function says(name: string, text: string, secs: number) {
  let last = ""; await until(`${name}'s answer "${text}"`, secs, async () => hasSaid(last = await qd("read", name), text)).catch((e) => { throw new Error(`${e.message}; it said last: ${JSON.stringify(last.slice(-200))}`); });
}
/** The session of a thread, as the check wrote it down; without one, what is missing. */
export function sessionOf<S extends { id: string }>(name: string, t: { id?: string } | undefined, sessions: S[]): S {
  if (!t) throw new Error(`the project lists no thread ${name}`); if (!t.id) throw new Error(`thread ${name} has no session id in the project's listing`);
  const s = sessions.find((x) => x.id === t.id); if (!s) throw new Error(`the full session id of thread ${name} (${t.id}) did not get known, so its conversation cannot be read`); return s;
}
async function checks() {
  let coord = "", codex = false;
  if (!(await step("a Quarterdeck of its own starts", async () => {
    writeFileSync(join(TEMP, "config.json"), JSON.stringify({ owner: "alex@example.com", port: run.port, bindTailscale: false, nodeId: "pjcheck", nodeLabel: "Check", claude: CLAUDE, lang: "en", projectThreadModel: MODEL }));
    const out = Bun.file(join(TEMP, "server.log"));
    srv = Bun.spawn([process.execPath, join(REPO, "server.ts")], { cwd: REPO, env: { ...ENV, QUARTERDECK_PORT: String(run.port), QUARTERDECK_CONFIG_DIR: TEMP, QUARTERDECK_DATA_DIR: TEMP, QUARTERDECK_BOX: join(TEMP, "box") }, stdin: "ignore", stdout: out, stderr: out });
    run.server = srv.pid; keep(); URL0 = `http://127.0.0.1:${run.port}`;
    const h = await until("an answer", 20, async () => { if (srv!.exitCode !== null) throw new Error("the server exited: " + readFileSync(join(TEMP, "server.log"), "utf8").trim().slice(-200)); const x = await api("/api/hello"); return x.node?.id === "pjcheck" ? x : null; });
    codex = !NO_CODEX && !!(h.codex || Bun.which("codex")); return `port ${run.port}, ${h.quarterdeck?.version}`;
  }))) return;
  if (!codex) skip("two Codex threads", NO_CODEX ? "--no-codex" : "no codex on this machine");

  if (!(await step("a project is built around an existing session, and the coordinator acknowledges", async () => {
    const name = `${run.name} · coordinator`; starting(name);
    await track((async () => {                                  // as one piece: an interruption waits until the id is written down
      const r = await sh([CLAUDE, "--bg", "--model", MODEL, "--permission-mode", "auto", "-n", name, "--", "This is an automated check. Reply with the single word: ready"], DIR);
      const id = r.out.match(/\b[0-9a-f]{8}\b/)?.[0] || ""; expect(r.code === 0 && id, "claude --bg: " + r.out.slice(0, 200));
      for (let i = 0; i < 20 && !noteSession(id, name); i++) await sleep(500);
      expect(run.sessions.length, `session ${id} has no state of its own`); coord = id;
    })());
    const j: any = await until("its first turn", 60, async () => { const x = await jobOf(coord); return x?.sessionId && x.phase === "idle" ? x : null; });
    openTail(j.sessionId);
    const c = await op("create", { cwd: DIR, name: run.name, coordinatorId: coord, maxThreads: 1, mode: "auto", instructions:
      "This is an automated check of the tool. Run your command only when the user asks for it, exactly once per request. Never act on a report by yourself — no send, no review, no done: answer every report with the single word: noted." });
    project = c.id; expect(c.coordinator === coord, "another session became the coordinator: " + c.coordinator);
    const said = () => evs.findIndex((e) => e.k === "user" && String(e.text).includes(`now the coordinator of the project "${run.name}"`));
    const ack: any = await until("an answer to the instructions", 60, () => said() >= 0 && evs.slice(said()).find((e) => e.k === "assistant" && e.text));
    expect((await view()).coordinator.id === coord, "the listing names another coordinator"); return JSON.stringify(String(ack.text).slice(0, 80));
  }))) return;

  // One thread, started by the coordinator itself: this is the only step that relies on the model using its command.
  const task = "Reply with exactly: ALPHA-ONE";
  const started = await step("the coordinator starts a thread with qd", async () => {
    await until("the coordinator idle", 30, async () => (await jobOf(coord))?.phase === "idle");
    starting(`${run.name} · alpha`);
    await api("/api/send", { target: `job:${coord}`, text: `Start one Claude thread named alpha with exactly this task: ${task}` });
    const t: any = await until("thread alpha", 90, () => thread("alpha")); return `session ${t.id}`;
  });
  if (!started) return;
  await Promise.all([
    step("the thread limit is enforced", async () => { const o = await qdStart("beta", "start", "--name", "beta", "Reply with: no"); expect(/^limit reached: 1 /.test(o), "with one open thread of one allowed, start said: " + o); }),
    step("the thread's report arrives in the coordinator's conversation", () => report("alpha", "ALPHA-ONE", 180).then(() => {})),
  ]);
  await step("threads run on the model set with projectThreadModel", async () => {
    const f = conversation(sessionOf("alpha", await thread("alpha"), run.sessions));
    const models = [...new Set(readFileSync(f, "utf8").split("\n").map((l) => { try { const d = JSON.parse(l); return d.type === "assistant" ? String(d.message?.model || "") : ""; } catch { return ""; } }).filter((x) => x.startsWith("claude-")))]; expect(models.length && models.every((x) => x.includes(MODEL)), "it ran on: " + models.join(", ")); return models.join(", ");
  });
  await step("qd threads and qd read answer", async () => {
    const l = await qd("threads"); expect(/^alpha\b.*\bidle\b/m.test(l), "threads said: " + l); const r = await qd("read", "alpha"); expect(r.includes("ALPHA-ONE"), "read said: " + r.slice(0, 200));
  });
  await step("a finished thread leaves the limit; pause stops a start, resume allows it", async () => {
    const d = await qd("done", "alpha"); expect(/marked finished/.test(d), "done said: " + d); expect((await thread("alpha")).state === "done", "the listing does not show it as done");
    await op("pause"); expect((await view()).paused, "the listing does not show the pause");
    const no = await qdStart("beta", "start", "--name", "beta", "Reply with: no"); expect(/^The project is paused/.test(no), "start while paused said: " + no);
    const no2 = await qd("send", "alpha", "Reply with: no"); expect(/^The project is paused/.test(no2), "send while paused said: " + no2);
    await op("resume"); expect(!(await view()).paused, "still paused after resume");
    const yes = await qdStart("beta", "start", "--name", "beta", "Reply with exactly: BETA-ONE"); expect(/^started beta/.test(yes), "start after resume said: " + yes);
  });
  await step("qd send reaches a finished thread and opens it again", async () => {
    const o = await qd("send", "alpha", "Reply with exactly: ALPHA-TWO"); expect(/^sent to alpha .*open again/.test(o), "send said: " + o);
    const t = await thread("alpha"); expect(t.state !== "done", "still listed as done");
    const more = await qdStart("gamma", "start", "--name", "gamma", "Reply with: no"); expect(/^limit reached/.test(more), "it does not count towards the limit again; start said: " + more);
    await Promise.all([report("alpha", "ALPHA-TWO"), report("beta", "BETA-ONE")]);
  });
  await step("a report held back by a pause arrives after resume", async () => {
    const o = await qd("send", "beta", "Reply with exactly: BETA-TWO"); expect(/^sent to beta/.test(o), "send said: " + o); await op("pause");
    try { await says("beta", "BETA-TWO", 60); await threadIs("beta", "idle", 30); await sleep(7000); expect(!heard("beta", "BETA-TWO"), "it was delivered during the pause"); }
    finally { await op("resume"); }
    await report("beta", "BETA-TWO", 60);
  });
  await op("update", { maxThreads: 8 });

  await step("a long report arrives with its end and a line about what was left out; qd report prints all of it", async () => {
    await op("update", { reportLimit: 1000 });
    const o = await qd("send", "beta", "Do not use any tool. Write the numbers from 1 to 500, separated by one space, on one line, nothing left out; then a new line with exactly: LONG-END-MARK"); expect(/^sent to beta/.test(o), "send said: " + o);
    await report("beta", "LONG-END-MARK"); const s = String(evs.find((e) => e.k === "user" && String(e.text).includes("LONG-END-MARK")).text), m = /\[… (\d+) characters left out here\. To read all of it: .* report beta (\d+) …\]/.exec(s); expect(m, "no line about the cut in: " + s.slice(0, 200));
    const f = conversation(sessionOf("beta", await thread("beta"), run.sessions)), wrote = readFileSync(f, "utf8").split("\n").flatMap((l) => { try { const d = JSON.parse(l); return d.type === "assistant" ? d.message.content.filter((b: any) => b.type === "text" && b.text.trim()).map((b: any) => b.text) : []; } catch { return []; } }).pop();
    const all = await sh([process.execPath, join(REPO, "scripts", "qd"), "--port", String(run.port), "-p", project, "report", "beta", m![2]]).then((r) => r.raw); expect(all === wrote, `qd report printed ${all.length} characters, the thread wrote ${wrote?.length}`);
    await op("update", { reportLimit: 0 }); return `${all.length} characters, ${m![1]} of them left out`;
  });
  await step("a report is held while the coordinator has a question open, and does not answer it", async () => {
    await until("the coordinator idle", 60, async () => (await jobOf(coord))?.phase === "idle");
    await api("/api/send", { target: `job:${coord}`, text: 'Use the AskUserQuestion tool now, once: question "Which colour?", options "Red" and "Blue". When it is answered, reply with exactly: CHOSEN and the colour.' });
    const menu = () => api("/api/prompt", { target: `job:${coord}` }).then((r) => r.menu); await until("the question", 60, menu).catch((e) => { throw new Error(`${e.message}; the coordinator said last: ${JSON.stringify(String(evs.filter((x) => x.k === "assistant").pop()?.text || "").slice(0, 200))}`); });
    const o = await qd("send", "alpha", "Reply with exactly: ALPHA-HELD"); expect(/^sent to alpha/.test(o), "send said: " + o);
    await until("the report being held", 60, async () => /waiting \(a menu is open/.test(await qd("reports"))); await sleep(6000);
    expect(await menu(), "the question is not open any more"); expect(!heard("alpha", "ALPHA-HELD"), "the report was delivered while the question was open");
    await api("/api/keys", { target: `job:${coord}`, data: "2" }); await until("the answer Blue", 60, () => evs.some((e) => e.k === "assistant" && /CHOSEN.*Blue/i.test(String(e.text)))); await report("alpha", "ALPHA-HELD", 60);
  });
  await step("no report while a background command of the thread runs, one when it has ended", async () => {
    const count = () => evs.filter((e) => e.k === "user" && String(e.text).includes("[report from thread alpha ")).length, before = count();
    const o = await qd("send", "alpha", "With the Bash tool and run_in_background set to true, run exactly: sleep 25   Then end your turn at once with exactly: BG-STARTED   When you are told that the command has finished, reply with exactly: BG-ENDED"); expect(/^sent to alpha/.test(o), "send said: " + o);
    await says("alpha", "BG-STARTED", 60); await sleep(12_000);
    expect((await thread("alpha")).state === "working", "listed as " + (await thread("alpha")).state); expect(count() === before, "it was reported while the command ran");
    await report("alpha", "BG-ENDED", 90); await sleep(8000); expect(count() === before + 1, `${count() - before} reports instead of one`);
  });
  await step("reports travel as messages between sessions, and every one is marked delivered", async () => {
    const l = await qd("reports"); expect(!/waiting|not seen yet|NOT DELIVERED/.test(l), "reports said: " + l); const v = await view(), all: any[] = [];
    for (let n = 1; ; n++) { const t = inTemp(join("reports", v.id, `${n}.json`)); if (!t) break; all.push(JSON.parse(t)); } expect(all.length >= 6, `only ${all.length} reports were written down`);
    const version = (await sh([CLAUDE, "--version"])).out, bad = typedInstead(all, version); expect(!bad, bad!); return bad === null ? `typed: Claude Code ${version} has no messages from plug-ins` : `${all.length} reports, all as messages`;
  });

  await step("qd rename changes the title, not the handle", async () => {
    const title = `${run.name} renamed`, o = await qd("rename", "alpha", title); expect(o.includes("is now shown as"), "rename said: " + o);
    const t: any = await until("the new title in the listing", 30, async () => { const x = await thread("alpha"); return x?.title === title ? x : null; }); expect(t.name === "alpha", "the handle changed: " + t.name);
  });
  if (codex) await codexSteps();
  const counted = await step("the listing carries state, title and use for each thread", async () => {
    // The server counts tokens every five minutes; this is the same count, now.
    const r = await sh([process.execPath, join(REPO, "lib", "stats.ts")], REPO, 120, { QUARTERDECK_DATA_DIR: TEMP }); expect(r.code === 0, "lib/stats.ts: " + r.out.slice(-200));
    const p: any = await until("tokens for both threads", 30, async () => { const v = await view(); return v.threads.filter((t: any) => ["alpha", "beta"].includes(t.name)).every((t: any) => t.use?.d > 0) ? v : null; });
    const [a, b] = ["alpha", "beta"].map((n) => p.threads.find((t: any) => t.name === n)); expect(a.state === "idle" && b.state === "idle", `states: alpha ${a.state}, beta ${b.state}`);
    expect(b.title === "", "beta was not renamed but has the title " + b.title); expect(p.use.d >= a.use.d + b.use.d, "the project's sum is smaller than its threads'");
    return `project ${Math.round(p.use.d / 1000)}k tokens today`;
  });
  if (counted) await step("the daily budget pauses the project, and resume holds", async () => {
    await op("update", { dailyTokens: 1 });
    const why: any = await until("the pause", 20, async () => (await view()).paused); expect(/budget/.test(why), "paused for another reason: " + why);
    const o = await qdStart("epsilon", "start", "--name", "epsilon", "Reply with: no"); expect(/^The project is paused \(today's budget/.test(o), "start over budget said: " + o);
    await op("resume"); await sleep(8000); expect(!(await view()).paused, "paused again: " + (await view()).paused); return why;
  }); else skip("the daily budget pauses the project, and resume holds", "it needs the token count, which failed");

  await step("removing the project leaves its sessions alone; all carry the name that is kept out of notifications", async () => {
    const p = await view(); await op("remove"); await sleep(4000);
    const s = await api("/api/sessions"); expect(!s.projects.length, "the project is still listed");
    for (const id of [p.coordinator.id, ...p.threads.map((t: any) => t.id).filter(Boolean)]) expect(s.jobs.some((j: any) => j.id === id), `session ${id} is gone`);
    const loud = s.jobs.filter((j: any) => run.sessions.some((x) => x.id === j.id) && !isSelfCheck(j.name)).map((j: any) => j.name); expect(!loud.length, "these names would reach the user's phone from their own Quarterdeck: " + loud.join(", "));
    for (const t of p.threads) if (t.tmux) expect(s.tmux.some((x: any) => x.name === t.tmux), `terminal ${t.tmux} is gone`);
  });
}

const reported = (name: string) => JSON.stringify(evs.filter((e) => e.k === "user" && String(e.text).includes(`[report from thread ${name} `)).map((e) => String(e.text).split("\n").slice(1).join(" ").slice(0, 120)));
/** Two Codex threads started together in one folder: their records must not be swapped. One has a text longer than tmux takes in a command (16 KB). */
async function codexSteps() {
  await step("two Codex threads started together report under their own names", () => Promise.all([["gamma", "GAMMA-ONE"], ["delta", "DELTA-ONE"]].map(async ([name, text]) => {
    const o = await qdStart(name, "start", "--agent", "codex", "--name", name, `Reply with exactly: ${text}` + (name === "delta" ? "\nWhat follows is filler, ignore it:" + "\n- nothing to do here".repeat(1500) : "")); expect(o.startsWith(`started ${name} [codex]`), "start said: " + o);
    await report(name, text, 240).catch((e) => { throw new Error(`${e.message}; reported under this name: ${reported(name)}`); });
  })).then(() => {}));
}

// ───────────────────────────── main ─────────────────────────────
async function prepare() {
  const conf = readJson(join(process.env.QUARTERDECK_CONFIG_DIR || join(HOME, ".config/quarterdeck"), "config.json"));
  const given = (arg("--cwd") || conf?.selfCheck?.cwd || "").replace(/^~(?=\/|$)/, HOME);
  const once = (d: string) => `Do this once:  mkdir -p ${d} && cd ${d} && claude   — answer "Yes" to the question whether to trust the folder, then leave with /exit.`;
  if (!given) refuse(`This check needs an empty folder that Claude Code trusts.\n${once("~/qd-selfcheck")}\nThen run:  bun scripts/pjcheck.ts --cwd ~/qd-selfcheck`);
  if (!existsSync(given)) refuse(`There is no folder ${given}.\n${once(given)}`);
  if (!CLAUDE) refuse("The claude command was not found.");
  DIR = realpathSync(given); const trust = readJson(join(HOME, ".claude.json"))?.projects || {};
  if (DIR === HOME) refuse("Not in the home folder: background sessions cannot start there.");
  if (!trust[DIR]?.hasTrustDialogAccepted && !trust[given]?.hasTrustDialogAccepted) refuse(`Claude Code has not trusted ${DIR} itself (a trusted folder above it is not enough for background sessions).\n${once(DIR)}`);
  for (let d = DIR; ; d = dirname(d)) { if (stat(join(d, ".git"))) refuse(`${DIR} is in a git repository (${d}). The check needs a folder outside of one, so that its sessions leave no branches or worktrees.`); if (d === dirname(d)) break; }
  NOTES = join(realpathSync(tmpdir()), `qd-pjcheck-${Bun.hash(DIR).toString(16)}.json`);
  if (stat(NOTES)) {
    const o: Run | null = readJson(NOTES);
    refuse(`Another pjcheck is running in ${DIR}, or one was killed there. This run has removed and stopped nothing. If none is running, remove by hand what the other one left:
${o ? [o.server || o.port ? `  a Quarterdeck from an interrupted run may still be running on port ${o.port} (pid ${o.server || "not known"} as recorded) — stop it by hand` : "",
    ...(o.sessions || []).map((s) => `  claude stop ${s.id}; claude rm ${s.id}      (its conversation: ${conversation(s)})`), ...(o.starting || []).map((n) => `  perhaps a session "${n}" (see: claude agents)`),
    ...(o.tmux || []).map((t) => `  tmux kill-session -t =${t}`), ...(o.codex || []).map((c) => `  a Codex record whose name ends in ${c}.jsonl, under ~/.codex/sessions`), `  its temp folder: ${o.temp}`].filter(Boolean).join("\n") : "  (its notes cannot be read)"}
Then remove its notes:  rm ${NOTES}`);
  }
  if (inFolder().length) refuse(`${DIR} is not empty: ${inFolder().slice(0, 10).join(", ")}. The check starts sessions there, so give it a folder with nothing in it.`);
  const port = await freePort(); TEMP = mkdtempSync(join(realpathSync(tmpdir()), "qd-pjcheck-")); TEMP_ID = idOf(TEMP);
  run = { pid: process.pid, name: `${SELF_NAME} ${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`, dir: DIR, temp: TEMP, tempId: TEMP_ID, port, server: 0, starting: [], sessions: [], tmux: [], codex: [] };
  try { writeFileSync(NOTES, JSON.stringify(run), { flag: "wx" }); } catch (e: any) { removeTemp(); refuse(`Could not write ${NOTES}: ${e?.message || e}`); }
}

if (import.meta.main) {
  const t0 = Date.now(); await prepare(); let ended: Promise<void> | null = null;
  const end = () => (ended ||= (async () => {
    stopping = true; try { ws?.close(); } catch {}
    if (results.some((r) => !r.ok)) log("\n  the test server's last lines:\n" + (() => { try { return inTemp("server.log").trim().split("\n").filter((l) => !l.includes("[notify]")).slice(-25).map((l) => "    " + l).join("\n"); } catch { return ""; } })() + "\n");
    await step("everything the check created is removed", async () => { const left = await cleanup(); expect(!left.length, "left behind, remove by hand: " + left.join("; ")); return `${run.sessions.length} Claude sessions, ${run.tmux.length} Codex terminals, the server and its temp folder`; }, true);
  })());
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => { log(`\n${s}: cleaning up`); end().then(() => process.exit(130)); });
  log(`Quarterdeck project check in ${DIR}, as "${run.name}"`);
  try { await checks(); } catch (e: any) { if (!stopping) results.push({ name: "the check itself", ok: false, detail: String(e?.message || e), ms: 0 }), log(`  FAILED  the check itself — ${e?.stack || e}`); }
  await end();
  const failed = results.filter((r) => !r.ok), skipped = results.filter((r) => r.skipped);
  if (JSON_OUT) console.log(JSON.stringify({ at: new Date().toISOString(), ok: !failed.length, seconds: Math.round((Date.now() - t0) / 1000), failed: failed.map((r) => r.name), results }));
  else log(`\n${results.length - failed.length - skipped.length} ok, ${failed.length} FAILED, ${skipped.length} skipped in ${secs(t0)}${failed.length ? "" : " — nothing failed"}`);
  process.exit(failed.length ? 1 : 0);
}
