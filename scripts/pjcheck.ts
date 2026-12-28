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
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { codexMeta } from "../lib/codex";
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

// ───────────────────────────── what this run created ─────────────────────────────
// The rule: the check removes a thing only if this run — or the interrupted run whose manifest it recovers — recorded that
// very thing when it was made, by something nothing else can have. Nothing is looked for by a project's name, by a quoted
// text, by the beginning of a name or by a folder in order to delete it. What cannot be identified that way stays and is
// named: "left behind, remove by hand: …", and the run fails.
//
//   the server          its process id together with the moment it started and its command (a later process can get the same number)
//   a Claude session    its id and creation time. Before one is started its name, made for this one session, is written down as
//                       an "intent"; after a kill in between it is found by exactly that name in this folder, or reported
//   a Codex terminal    tmux's own id for it and its creation time, taken once when its command shows this run's port
//   a Codex record      its file, by the session id the check's own server linked to that terminal
//   files in the folder their path below the folder; folders are only ever removed when empty
//   what is in .git     the files `git init` and the first commit make, by name; the objects of the commits recorded, by their hash;
//                       a branch, while it stands at the commit recorded for it. No reflog, no hooks, no gc: so there is nothing else.
//                       (It has to be a plain .git: Claude Code makes no worktree when a part of it is a link or elsewhere)
//   the temp folder     made with mkdtemp and marked with the run's name; the one thing that is removed with all its content
//
// The manifest (.qd-pjcheck.json) is in the folder while the check runs, so that the next run can clean up after one that was killed.
type Made = {
  name: string; pid: number; started: number; temp: string; port: number; server: { pid: number; born: string } | null;
  files: { path: string; text: string | null }[]; dirs: string[]; trees: { path: string; branch: string; tip: string }[]; start: string; objects: string[]; slugs: string[];
  intents: { name: string; agent: string }[]; sessions: { id: string; created: string }[]; sids: string[];
  tmux: { name: string; id: string; created: string; record: string }[]; codex: { id: string; path: string }[]; trust: boolean;
};
const MARKER = ".qd-pjcheck.json", TAG = "qd-pjcheck";
let made: Made | null = null, DIR = "";
const keep = () => { if (made && existsSync(join(DIR, MARKER))) writeFileSync(join(DIR, MARKER), JSON.stringify(made)); };
const JOBS = join(HOME, ".claude", "jobs"), TRANSCRIPTS = join(HOME, ".claude", "projects"), CODEX = join(HOME, ".codex"), RECORDS = join(CODEX, "sessions");
const JOB_ID = /^[0-9a-f]{6,12}$/, UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ls = (d: string) => { try { return readdirSync(d); } catch { return [] as string[]; } };
const stat = (p: string) => { try { return lstatSync(p); } catch { return null; } };
/** What is in the folder, as paths below it (asked before the check has made anything, and after all of it is removed). */
function foreign(): string[] {
  const walk = (rel: string): string[] => ls(join(DIR, rel)).filter((n) => n !== ".DS_Store" && !(made && !rel && n === MARKER)).flatMap((n) => {
    const r = rel ? `${rel}/${n}` : n; if (!lstatSync(join(DIR, r)).isDirectory()) return [r]; const below = walk(r); return below.length ? below : [r + "/"];
  });
  return walk("");
}
/** A recorded path, resolved: only when it is a plain relative one and every folder on the way is a real folder inside the check's, not a link. */
function inside(rel: unknown): string | null {
  if (typeof rel !== "string" || isAbsolute(rel)) return null;
  const parts = rel.split("/"); if (parts.some((x) => !x || x === "." || x === "..")) return null;
  let p = DIR; for (const x of parts.slice(0, -1)) { p = join(p, x); const s = stat(p); if (s && !s.isDirectory()) return null; }
  return join(DIR, rel);
}
const slugOf = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-");
const jobState = (id: string) => (JOB_ID.test(id) ? readJson(join(JOBS, id, "state.json")) : null);
const intend = (name: string, agent = "claude") => { made!.intents.push({ name, agent }); keep(); };
const settled = (name: string) => { const m = made!, n = m.intents.filter((x) => x.name !== name); if (n.length < m.intents.length) { m.intents = n; keep(); } };

/** Write down a session this run started: `id` as claude or the check's own server gave it. False while its state cannot be read yet. */
function noteSession(id: string, name: string): boolean {
  const m = made!, s = jobState(id); if (!s?.createdAt || (s.originCwd || s.cwd) !== DIR) return false;
  if (!m.sessions.some((x) => x.id === id)) { m.sessions.push({ id, created: s.createdAt }); keep(); }
  settled(name); noteState(id); return true;
}
/** What a recorded session has by now: its conversation ids, and the worktree Claude Code made for it. */
function noteState(id: string) {
  const m = made!, s = sessionIs(id); if (!s) return; let more = false;
  for (const x of [s.sessionId, s.resumeSessionId]) if (UUID.test(x || "") && !m.sids.includes(x)) { m.sids.push(x); more = true; }
  const tree = String(s.worktreePath || ""), rel = tree.startsWith(DIR + "/.claude/worktrees/") ? tree.slice(DIR.length + 1) : ""; if (rel && inside(rel) && !m.trees.some((t) => t.path === rel)) { m.trees.push({ path: rel, branch: String(s.worktreeBranch || ""), tip: m.start }); more = true; }
  if (more) keep();
}
/** The state of a recorded session, if the one with that id is still the one that was recorded. */
const sessionIs = (id: string) => { const rec = made!.sessions.find((x) => x.id === id), s = rec && jobState(id); return s && s.createdAt === rec!.created ? s : null; };

const SHA = /^[0-9a-f]{40}$/;
/** Write down a commit this run made, with everything it consists of. */
async function noteCommit(tip: string) {
  const m = made!, r = await sh(["git", "rev-list", "--objects", tip], DIR); if (r.code) return;
  for (const l of r.out.split("\n")) { const o = l.slice(0, 40); if (SHA.test(o) && !m.objects.includes(o)) m.objects.push(o); } keep();
}
/** Where the sessions' branches stand now. Asked while the run is alive, never when recovering: a commit made since could be anybody's. */
async function noteTips() {
  for (const t of made!.trees) { const p = inside(t.path); if (!p || !stat(p)) continue; const h = await sh(["git", "rev-parse", "HEAD"], p); if (!h.code && SHA.test(h.out) && h.out !== t.tip) { t.tip = h.out; keep(); await noteCommit(h.out); } }
}

const TMUX_GONE = /can't find|no server running|No such file or directory/i;
/** A Codex terminal this run's server started. True when it is written down, or was already closed. */
async function noteTmux(name: string): Promise<boolean> {
  const m = made!; if (m.tmux.some((x) => x.name === name)) return true;
  const r = await sh(["tmux", "display-message", "-p", "-t", `=${name}:`, "#{session_id}\t#{session_created}\t#{pane_start_command}"]); if (r.code !== 0) return TMUX_GONE.test(r.out);
  const [id, created, command = ""] = r.out.split("\t"); if (!/^\$\d+$/.test(id) || !new RegExp(`\\bQUARTERDECK_PORT=${m.port}\\b`).test(command)) return false;
  if (!m.tmux.some((x) => x.name === name)) { m.tmux.push({ name, id, created, record: "" }); keep(); } return true;
}
/** true = still the recorded one, false = gone (or another one by now), null = tmux did not say. */
async function tmuxIs(t: Made["tmux"][number]): Promise<boolean | null> {
  if (!/^\$\d+$/.test(t.id)) return false;
  const r = await sh(["tmux", "display-message", "-p", "-t", `${t.id}:`, "#{session_name}\t#{session_created}"]);
  return r.code === 0 ? r.out === `${t.name}\t${t.created}` : TMUX_GONE.test(r.out) ? false : null;
}
/** The record of one of our terminals: the server linked its id to that terminal; the file is the one whose name ends in the id and whose first line has it. */
function noteCodex(id: string, tmux: string) {
  const m = made!, t = m.tmux.find((x) => x.name === tmux); if (!t || t.record || !UUID.test(id)) return;
  for (let day = m.started - 86400_000; day < Date.now() + 2 * 86400_000; day += 86400_000) {
    const d = join(RECORDS, ...new Date(day).toLocaleDateString("sv").split("-")), n = ls(d).find((x) => x.endsWith(`-${id}.jsonl`));
    if (n && recordIs({ id, path: join(d, n) })) { t.record = id; m.codex.push({ id, path: join(d, n) }); return keep(); }
  }
}
const recordIs = (c: { id: string; path: string }) => { try { return UUID.test(c.id) && c.path.endsWith(`-${c.id}.jsonl`) && dirname(dirname(dirname(dirname(realpathSync(c.path))))) === realpathSync(RECORDS) && codexMeta(readFileSync(c.path, "utf8").slice(0, 8192))?.id === c.id; } catch { return false; } };
/** What the check's own server has recorded about the project's threads. */
async function noteThreads(threads: any[]) {
  const m = made!;
  for (const t of threads) {
    const name = `${m.name} · ${t.name}`;
    if (t.id) noteSession(String(t.id), name);
    if (t.tmux && (await noteTmux(String(t.tmux)))) settled(name);
    if (t.tmux && t.codexId) noteCodex(String(t.codexId), String(t.tmux));
  }
  for (const s of m.sessions) noteState(s.id);
  if (srv) await noteTips();
}

const psOf = async (pid: number) => (pid > 0 ? (await sh(["ps", "-o", "lstart=,command=", "-p", String(pid)], HOME, 10, { LC_ALL: "C", TZ: "UTC" })).out : "");
const serverRuns = async () => { const s = made!.server; return !!s && s.pid > 0 && !!s.born && (await psOf(s.pid)) === s.born; };
const TRUST = () => [`[projects.${JSON.stringify(DIR)}]`, 'trust_level = "trusted"'];
const codexConf = () => { try { return readFileSync(join(CODEX, "config.toml"), "utf8").split("\n"); } catch { return [] as string[]; } };
const codexTrusts = () => codexConf().includes(TRUST()[0]);
const transcripts = () => [DIR, ...made!.trees.map((t) => join(DIR, t.path))].flatMap((d) => made!.sids.filter((s) => UUID.test(s)).flatMap((sid) => [join(TRANSCRIPTS, slugOf(d), `${sid}.jsonl`), join(TRANSCRIPTS, slugOf(d), sid)])).filter((f) => stat(f));
const tempIsOurs = () => { const t = made!.temp; try { return basename(t).startsWith("qd-pjcheck-") && lstatSync(t).isDirectory() && readFileSync(join(t, TAG), "utf8") === made!.name; } catch { return false; } };
const repoIsOurs = () => { const g = inside(".git/" + TAG); try { return !!g && lstatSync(g).isFile() && readFileSync(g, "utf8") === made!.name; } catch { return false; } };

/** Close one recorded session. Its worktree goes with it, and with that what it committed there — but nothing that is not committed: that could be anybody's. */
async function removeSession(id: string): Promise<string> {
  const s = sessionIs(id); if (!s) return "";
  noteState(id); await sh([CLAUDE, "stop", id]);
  const rec = made!.trees.find((t) => join(DIR, t.path) === s.worktreePath), tree = rec && inside(rec.path);
  if (s.worktreePath && !tree) return `session ${id}: its worktree ${s.worktreePath} is not one this run recorded`;
  if (tree && stat(tree)) { const g = await sh(["git", "status", "--porcelain", "--ignored", "--untracked-files=all"], tree); if (g.code || g.out) return `session ${id}: its worktree ${tree} holds something that is not committed: ${g.out.slice(0, 120)}`; }
  const head = tree && stat(tree) ? (await sh(["git", "rev-parse", "HEAD"], tree)).out : ""; if (head && head !== rec!.tip) return `session ${id}: its worktree ${tree} is at ${head.slice(0, 12)}, a commit this run did not record`;
  // "stop" answers before the session's process has ended, and until then rm keeps it: ask again, for up to 20 seconds. Its lock is never touched.
  const rm = async (...more: string[]) => { let r = await sh([CLAUDE, "rm", id, ...more]); for (let i = 0; i < 20 && sessionIs(id) && /still running/.test(r.out); i++) { await sleep(1000); r = await sh([CLAUDE, "rm", id, ...more]); } return r; };
  const r = await rm(); if (!sessionIs(id)) return "";
  // It keeps a session with commits that are on no remote, and names the commit and the worktree to confirm. Confirmed only for the commit that worktree is at.
  const d = /--discard-unpushed\s+(([0-9a-f]{7,40})@[^\s'"`]+)/.exec(r.out);
  if (d && SHA.test(head) && head.startsWith(d[2])) { const r2 = await rm("--discard-unpushed", d[1]); if (!sessionIs(id)) return ""; r.out += " / " + r2.out; }
  return `session ${id}: claude rm said: ${r.out.replace(/\s+/g, " ").slice(0, 300)}`;
}

/** Remove what the manifest names, and nothing else; then look again. Returns what is left behind. */
async function cleanup(m: Made): Promise<string[]> {
  const left: string[] = []; made = m;
  await Promise.race([Promise.allSettled([...inflight]), sleep(20_000)]);                          // something is being started right now: let it get its id first
  if (srv) { srv.kill(); await Promise.race([srv.exited, sleep(5000)]); if (srv.exitCode === null && srv.signalCode === null) { srv.kill("SIGKILL"); await srv.exited; } }
  else if (await serverRuns()) { process.kill(m.server!.pid, "SIGTERM"); for (let i = 0; i < 20 && (await serverRuns()); i++) await sleep(250); if (await serverRuns()) { process.kill(m.server!.pid, "SIGKILL"); await sleep(300); } }
  if (srv ? srv.exitCode === null && srv.signalCode === null : await serverRuns()) left.push(`the test server, process ${m.server!.pid}`);
  if (m.server && !m.server.pid) left.push(`perhaps a Quarterdeck on port ${m.port}: the check was cut off while it started one`);

  if (srv) await noteTips();
  if (tempIsOurs()) await noteThreads((readJson(join(m.temp, "projects.json"))?.projects || []).flatMap((p: any) => p.threads || []));
  for (const x of [...m.intents]) {                             // started, but cut off before its id was known: by its exact name, in this folder, or not at all
    const hits = x.agent === "claude" ? ls(JOBS).filter((id) => { const s = jobState(id); return s?.name === x.name && (s.originCwd || s.cwd) === DIR; }) : [];
    if (hits.length !== 1 || !noteSession(hits[0], x.name)) left.push(x.agent === "claude" ? `perhaps a Claude session named "${x.name}" in this folder (${hits.length ? hits.join(", ") : "none found by that name"})` : `perhaps a Codex terminal (cx-…) for "${x.name}"`);
    settled(x.name);                                            // said once; the next run has nothing more to go by
  }

  let open = false;                                            // a terminal that would not close
  for (const t of m.tmux) {
    if (await tmuxIs(t)) await sh(["tmux", "kill-session", "-t", t.id]);
    const still = await tmuxIs(t); if (still !== false) open = true, left.push(`tmux session ${t.name}${still === null ? " (tmux did not answer)" : ""}`);
    if (!t.record) left.push(`perhaps a Codex record of terminal ${t.name}, under ${RECORDS}: it was not identified`);
  }
  for (const said of await Promise.all(m.sessions.map((s) => removeSession(s.id)))) if (said) left.push(said);
  for (const t of m.trees) {                                    // one that outlived its session: git removes it, unless it holds something that is not committed
    const p = inside(t.path); if (!p) left.push(`manifest entry ${t.path}: not a path in the folder`);
    else if (stat(p) && repoIsOurs() && !m.sessions.some((s) => sessionIs(s.id)?.worktreePath === p)) {
      const g = await sh(["git", "status", "--porcelain", "--ignored", "--untracked-files=all"], p); const h = await sh(["git", "rev-parse", "HEAD"], p); if (!g.code && !g.out && h.out === t.tip) await sh(["git", "worktree", "remove", p], DIR);
    }
    if (p && stat(p) && !left.some((x) => x.includes(p))) left.push(p);
  }
  if (!m.sessions.some((s) => sessionIs(s.id))) for (let i = 0; i < 2; i++) { for (const f of transcripts()) rmSync(f, { recursive: true, force: true }); await sleep(500); }   // named by the conversation's own id; twice: a session that was still closing may write once more
  for (const d of [DIR, ...m.trees.map((t) => join(DIR, t.path))].map(slugOf)) if (!m.slugs.includes(d)) for (const x of [join(TRANSCRIPTS, d, "memory"), join(TRANSCRIPTS, d)]) { try { rmdirSync(x); } catch {} }   // the folder this run's sessions got, when empty
  for (const f of transcripts()) left.push(f);
  for (const c of m.codex) { if (recordIs(c)) unlinkSync(c.path); if (stat(c.path)) left.push(c.path); }
  if (m.trust && codexTrusts()) {                               // Codex remembered the folder because this run answered its question: the two lines it wrote, if they are just that
    const l = codexConf(), a = l.indexOf(TRUST()[0]); if (l[a + 1] === TRUST()[1] && (!l[a + 2] || l[a + 2].startsWith("["))) { l.splice(a, l[a + 2] === "" ? 3 : 2); writeFileSync(join(CODEX, "config.toml"), l.join("\n")); }
    if (codexTrusts()) left.push(`the entry for ${DIR} in ${join(CODEX, "config.toml")}`);
  }
  // While a session, a worktree, a terminal, a record or the server is still there, the manifest and the repository stay, for the next run to finish.
  if (open || m.sessions.some((s) => sessionIs(s.id)) || m.trees.some((t) => { const p = inside(t.path); return p && stat(p); }) || (srv ? false : await serverRuns()) || m.codex.some((c) => stat(c.path)) || transcripts().length) return left;
  const repo = repoIsOurs(), branch = (b: string, tip: string) => { const p = inside(".git/refs/heads/" + b); if (p && SHA.test(tip) && stat(p)?.isFile() && readFileSync(p, "utf8").trim() === tip) unlinkSync(p); };
  if (repo) {
    branch("main", m.start); for (const t of m.trees) branch(t.branch, t.tip);
    for (const o of m.objects) if (SHA.test(o)) { const p = inside(`.git/objects/${o.slice(0, 2)}/${o.slice(2)}`); if (p && stat(p)?.isFile()) { unlinkSync(p); try { rmdirSync(dirname(p)); } catch {} } }
  }
  for (const f of m.files) {
    const p = inside(f.path); if (!p) { left.push(`manifest entry ${f.path}: not a path in the folder`); continue; }
    if ((f.path.startsWith(".git/") && !repo) || !stat(p)?.isFile() || (f.text !== null && readFileSync(p, "utf8") !== f.text)) continue;   // not ours any more: `foreign` names it
    unlinkSync(p);
  }
  for (const d of m.dirs) { const p = inside(d); if (p && stat(p)?.isDirectory()) { try { rmdirSync(p); } catch {} } }          // only when empty
  if (stat(m.temp)) { if (tempIsOurs()) rmSync(m.temp, { recursive: true, force: true }); if (stat(m.temp)) left.push(m.temp); }
  unlinkSync(join(DIR, MARKER)); return left;
}
/** Files in the folder that are not the check's — known only once its own are gone, which is when the manifest is. */
const others = () => (stat(join(DIR, MARKER)) ? [] : foreign());
const leftBehind = (left: string[]) => "left behind, remove by hand: " + left.join("; ");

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
const qd = async (...a: string[]) => (await sh([process.execPath, join(REPO, "scripts", "qd"), "--port", String(made!.port), "-p", project, ...a], HOME, 130)).out;
/** …when it is meant to start a thread: its name is written down first. `name`: the thread's, when it is not in the arguments. */
async function qdStart(name: string, agent: string, ...a: string[]): Promise<string> {
  const full = `${made!.name} · ${name}`; intend(full, agent);
  const o = await track(qd(...a)); if (/^started /.test(o)) await view(); else if (/^(limit reached|The project is paused)/.test(o)) settled(full); return o;
}
async function view(): Promise<any> {
  const p = (await api("/api/sessions")).projects.find((x: any) => x.id === project); if (!p) throw new Error("the project is not listed");
  await noteThreads(p.threads);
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
  let coord = "", codex = false;
  if (!(await step("a Quarterdeck of its own starts", async () => {
    writeFileSync(join(m.temp, "config.json"), JSON.stringify({ owner: "alex@example.com", port: m.port, bindTailscale: false, nodeId: "pjcheck", nodeLabel: "Check", claude: CLAUDE, lang: "en", projectThreadModel: MODEL }));
    const out = Bun.file(join(m.temp, "server.log"));
    m.server = { pid: 0, born: "" }; keep();
    srv = Bun.spawn([process.execPath, join(REPO, "server.ts")], { cwd: REPO, env: { ...ENV, QUARTERDECK_PORT: String(m.port), QUARTERDECK_CONFIG_DIR: m.temp, QUARTERDECK_DATA_DIR: m.temp }, stdin: "ignore", stdout: out, stderr: out });
    m.server = { pid: srv.pid, born: await psOf(srv.pid) }; keep(); URL0 = `http://127.0.0.1:${m.port}`;
    const h = await until("an answer", 20, async () => { if (srv!.exitCode !== null) throw new Error("the server exited: " + readFileSync(join(m.temp, "server.log"), "utf8").trim().slice(-200)); const x = await api("/api/hello"); return x.node?.id === "pjcheck" ? x : null; });
    codex = !NO_CODEX && !!(h.codex || Bun.which("codex")); return `port ${m.port}, ${h.quarterdeck?.version}`;
  }))) return;

  if (!(await step("a project is built around an existing session, and the coordinator acknowledges", async () => {
    const name = `${m.name} · coordinator`; intend(name);
    const r = await track(sh([CLAUDE, "--bg", "--model", MODEL, "--permission-mode", "auto", "-n", name, "--", "This is an automated check. Reply with the single word: ready"], DIR));
    coord = r.out.match(/\b[0-9a-f]{8}\b/)?.[0] || ""; expect(r.code === 0 && coord, "claude --bg: " + r.out.slice(0, 200)); await until("the session's own state", 10, () => noteSession(coord, name));
    const j: any = await until("its first turn", 60, async () => { const x = await jobOf(coord); return x?.sessionId && x.phase === "idle" ? x : null; });
    noteState(coord); openTail(j.sessionId);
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
    intend(`${m.name} · alpha`);
    await api("/api/send", { target: `job:${coord}`, text: `Start one Claude thread named alpha with exactly this task: ${task}` });
    const t: any = await until("thread alpha", 90, () => thread("alpha")); return `session ${t.id}`;
  });
  if (!started) return;
  await Promise.all([
    step("the thread limit is enforced", async () => { const o = await qdStart("beta", "claude", "start", "--name", "beta", "Reply with: no"); expect(/^limit reached: 1 /.test(o), "with one open thread of one allowed, start said: " + o); }),
    step("the thread's report arrives in the coordinator's conversation", () => report("alpha", "ALPHA-ONE", 180).then(() => {})),
  ]);
  await step("threads run on the model set with projectThreadModel", async () => {
    const id = (await thread("alpha")).id, sid = readJson(join(JOBS, id, "state.json"))?.sessionId; noteState(id);
    const f = ls(TRANSCRIPTS).map((s) => join(TRANSCRIPTS, s, `${sid}.jsonl`)).find((x) => existsSync(x)); expect(f, "no transcript of the thread");
    const models = [...new Set(readFileSync(f!, "utf8").split("\n").map((l) => { try { const d = JSON.parse(l); return d.type === "assistant" ? String(d.message?.model || "") : ""; } catch { return ""; } }).filter((x) => x.startsWith("claude-")))]; expect(models.length && models.every((x) => x.includes(MODEL)), "it ran on: " + models.join(", ")); return models.join(", ");
  });
  await step("qd threads and qd read answer", async () => {
    const l = await qd("threads"); expect(/^alpha\b.*\bidle\b/m.test(l), "threads said: " + l); const r = await qd("read", "alpha"); expect(r.includes("ALPHA-ONE"), "read said: " + r.slice(0, 200));
  });
  await step("a finished thread leaves the limit; pause stops a start, resume allows it", async () => {
    const d = await qd("done", "alpha"); expect(/marked finished/.test(d), "done said: " + d); expect((await thread("alpha")).state === "done", "the listing does not show it as done");
    await op("pause"); expect((await view()).paused, "the listing does not show the pause");
    const no = await qdStart("beta", "claude", "start", "--name", "beta", "Reply with: no"); expect(/^The project is paused/.test(no), "start while paused said: " + no);
    const no2 = await qd("send", "alpha", "Reply with: no"); expect(/^The project is paused/.test(no2), "send while paused said: " + no2);
    await op("resume"); expect(!(await view()).paused, "still paused after resume");
    const yes = await qdStart("beta", "claude", "start", "--name", "beta", "Reply with exactly: BETA-ONE"); expect(/^started beta/.test(yes), "start after resume said: " + yes);
  });
  await step("qd send reaches a finished thread and opens it again", async () => {
    const o = await qd("send", "alpha", "Reply with exactly: ALPHA-TWO"); expect(/^sent to alpha .*open again/.test(o), "send said: " + o);
    const t = await thread("alpha"); expect(t.state !== "done", "still listed as done");
    const more = await qdStart("gamma", "claude", "start", "--name", "gamma", "Reply with: no"); expect(/^limit reached/.test(more), "it does not count towards the limit again; start said: " + more);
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
    const o = await qdStart("delta", "claude", "start", "--name", "delta", "Reply with: no"); expect(/^The project is paused \(today's budget/.test(o), "start over budget said: " + o);
    await op("resume"); await sleep(8000); expect(!(await view()).paused, "paused again: " + (await view()).paused); return why;
  }); else skip("the daily budget pauses the project, and resume holds", "it needs the token count, which failed");

  await step("removing the project leaves its sessions alone; all carry the name that is kept out of notifications", async () => {
    const p = await view(); await op("remove"); await sleep(4000);
    const s = await api("/api/sessions"); expect(!s.projects.length, "the project is still listed");
    for (const id of [p.coordinator.id, ...p.threads.map((t: any) => t.id).filter(Boolean)]) expect(s.jobs.some((j: any) => j.id === id), `session ${id} is gone`);
    const loud = s.jobs.filter((j: any) => m.sessions.some((x) => x.id === j.id) && !isSelfCheck(j.name)).map((j: any) => j.name); expect(!loud.length, "these names would reach the user's phone from their own Quarterdeck: " + loud.join(", "));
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
      times++; if (!codexTrusts()) { made!.trust = true; keep(); }   // what Codex writes for this answer is ours to take out again
      await api("/api/keys", { target: "tmux:" + t.tmux, data: "\r" }); answered = Date.now();   // the first key to a terminal nobody has opened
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
    const o = await qdStart("gamma", "codex", "start", "--agent", "codex", "--name", "gamma", "Reply with exactly: GAMMA-ONE"); expect(/^started gamma \[codex\]/.test(o), "start said: " + o);
    return codexReport("gamma", "GAMMA-ONE", 240);
  });
}
// With Codex the other agent reviews, as it does by default; without it a Claude session does, so that the path is walked anyway.
async function review(codex: boolean) {
  if (!codex) skip("qd review by Codex", NO_CODEX ? "--no-codex" : "no codex on this machine");
  await step(`qd review by ${codex ? "Codex" : "Claude"}: a verdict is reported and the reviewer leaves the list`, async () => {
    await until("alpha's unmerged commit in the listing", 30, async () => (await thread("alpha"))?.land?.ahead > 0);
    const o = await qdStart("review-alpha", codex ? "codex" : "claude", "review", "alpha", ...(codex ? [] : ["--agent", "claude"])); expect(o.startsWith(`started review-alpha [${codex ? "codex" : "claude"}]`), "review said: " + o);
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
  DIR = dir;
  if (stat(join(dir, MARKER))) {
    const old: Made | null = readJson(join(dir, MARKER));
    if (!old || !old.name || !["files", "objects", "dirs", "trees", "slugs", "intents", "sessions", "sids", "tmux", "codex"].every((k) => Array.isArray((old as any)[k]))) refuse(`${join(dir, MARKER)} is not a manifest this version can read; look at it and remove it by hand.`);
    if (old!.pid && (await psOf(old!.pid)).includes("pjcheck.ts")) refuse(`Another pjcheck (process ${old!.pid}) is running in ${dir}.`);
    log("An earlier run was cut off; removing what it left."); const left = await cleanup(old!), theirs = others(); if (left.length) refuse(leftBehind(left) + (theirs.length ? `; and not the check's own, left alone: ${theirs.slice(0, 10).join(", ")}` : "")); made = null;
  }
  const found = foreign();
  if (found.length) refuse(`${dir} is not empty. The check needs a folder with nothing of yours in it, and has left these alone: ${found.slice(0, 10).join(", ")}${found.length > 10 ? ` and ${found.length - 10} more` : ""}`);
  const temp = mkdtempSync(join(tmpdir(), "qd-pjcheck-")), name = `${SELF_NAME} ${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const own = { "README.md": "A throw-away repository of Quarterdeck's project check.\n", [".git/" + TAG]: name, ".git/info/exclude": `.claude/\n.quarterdeck/\n${MARKER}\n` };
  const m: Made = { name, pid: process.pid, started: Date.now(), temp, port: await freePort(), server: null,
    files: [...Object.entries(own).map(([path, text]) => ({ path, text })), ...["HEAD", "config", "index", "COMMIT_EDITMSG"].map((f) => ({ path: ".git/" + f, text: null }))],
    dirs: [".git/info", ".git/worktrees", ".git/refs/heads", ".git/refs/tags", ".git/refs", ".git/objects/info", ".git/objects/pack", ".git/objects", ".git", ".claude/worktrees", ".claude"], trees: [], start: "", objects: [],
    slugs: ls(TRANSCRIPTS).filter((x) => x.startsWith(slugOf(dir))),                              // those that were there before: never removed
    intents: [], sessions: [], sids: [], tmux: [], codex: [], trust: false };
  writeFileSync(join(temp, TAG), name); writeFileSync(join(dir, MARKER), JSON.stringify(m), { flag: "wx" }); made = m;
  mkdirSync(join(dir, ".git")); mkdirSync(join(dir, ".git", "info"));
  for (const [path, text] of Object.entries(own)) writeFileSync(join(dir, path), text, { flag: "wx" });
  let said = ""; for (const c of [["init", "-q", "-b", "main", "--template="], ["config", "core.logAllRefUpdates", "false"], ["config", "user.name", "Alex"], ["config", "user.email", "alex@example.com"], ["config", "commit.gpgsign", "false"], ["config", "gc.auto", "0"], ["add", "README.md"], ["commit", "-q", "-m", "Start"]]) { const r = await sh(["git", ...c], dir); if (r.code) { said = `git ${c[0]}: ${r.out}`; break; } }
  if (!said) { const h = await sh(["git", "rev-parse", "HEAD"], dir); if (SHA.test(h.out)) { m.start = h.out; await noteCommit(h.out); } else said = "git rev-parse: " + h.out; }
  if (said) { const left = await cleanup(m); refuse(said + (left.length ? "\n" + leftBehind(left) : "")); }
  return m;
}

if (import.meta.main) {
  const t0 = Date.now(), m = await prepare(); let ended: Promise<void> | null = null;
  const end = () => (ended ||= (async () => {
    stopping = true; try { ws?.close(); } catch {}
    if (results.some((r) => !r.ok)) log("\n  the test server's last lines:\n" + (() => { try { return readFileSync(join(m.temp, "server.log"), "utf8").trim().split("\n").filter((l) => !l.includes("[notify]")).slice(-25).map((l) => "    " + l).join("\n"); } catch { return ""; } })() + "\n");
    await step("everything the check created is removed", async () => { const left = [...await cleanup(m), ...others().map((f) => join(DIR, f) + " (not made by the check itself; keep it if it is yours)")]; expect(!left.length, leftBehind(left)); return `${m.sessions.length} Claude sessions, ${m.tmux.length} Codex terminals, the server and its folder`; }, true);
  })());
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => { log(`\n${s}: cleaning up`); end().then(() => process.exit(130)); });
  log(`Quarterdeck project check in ${DIR}, as "${m.name}"`);
  try { await checks(m); } catch (e: any) { if (!stopping) results.push({ name: "the check itself", ok: false, detail: String(e?.message || e), ms: 0 }), log(`  FAILED  the check itself — ${e?.stack || e}`); }
  await end();
  const failed = results.filter((r) => !r.ok), skipped = results.filter((r) => r.skipped);
  if (JSON_OUT) console.log(JSON.stringify({ at: new Date().toISOString(), ok: !failed.length, seconds: Math.round((Date.now() - t0) / 1000), failed: failed.map((r) => r.name), results }));
  else log(`\n${results.length - failed.length - skipped.length} ok, ${failed.length} FAILED, ${skipped.length} skipped in ${secs(t0)}${failed.length ? "" : " — nothing failed"}`);
  process.exit(failed.length ? 1 : 0);
}
