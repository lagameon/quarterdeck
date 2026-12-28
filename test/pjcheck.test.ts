// What the project check removes, and what it must never touch: only things its run wrote down when it made them.
// Invented home folder; stand-ins for `claude` and `tmux` that write down how they were called; git is real, but its calls are written down too.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-pjc-test-"))), H = join(T, "home"), tmp = join(T, "tmp"), bin = join(T, "bin"), JOBS = join(H, ".claude/jobs"), RECORDS = join(H, ".codex/sessions"), day = join(RECORDS, ...new Date().toLocaleDateString("sv").split("-"));
const folders = ["killed", "names", "foreign", "recorded", "commits", "dirty", "later", "reused", "open", "moved"].map((n) => join(H, n)), GIT = Bun.which("git")!;
const env = { PATH: `${bin}:${process.env.PATH || ""}`, HOME: H, TMPDIR: tmp, TMUX_TMPDIR: T, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const check = (dir: string) => Bun.spawn([process.execPath, join(import.meta.dir, "..", "scripts", "pjcheck.ts"), "--cwd", dir, "--no-codex"], { env, stdout: "pipe", stderr: "pipe" });
/** Run it on a folder with a manifest: it cleans up, and refuses to go on when something is left. */
const recover = async (dir: string) => { const p = check(dir), err = await new Response(p.stderr).text(); expect(await p.exited).toBe(2); return err; };
const put = (f: string, text: string) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); return f; };
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const calls = (tool: string) => { try { return readFileSync(join(T, "calls-" + tool), "utf8").split("\n").filter(Boolean); } catch { return []; } };
const AT = "2026-12-28T10:00:00.000Z", uuid = (n: number) => `01a2bd7e-68f4-7cc0-a7f3-${String(n).padStart(12, "0")}`;
const job = (id: string, name: string, cwd: string, more = {}) => put(join(JOBS, id, "state.json"), JSON.stringify({ name, cwd, createdAt: AT, sessionId: "", ...more }));
const record = (id: string, first: string) => put(join(day, `rollout-x-${id}.jsonl`), [{ type: "session_meta", payload: { id, cwd: H } }, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: first }] } }].map((x) => JSON.stringify(x)).join("\n"));
const manifest = (dir: string, more = {}) => put(join(dir, ".qd-pjcheck.json"), JSON.stringify({ name: "qd self-check 00ff", pid: 0, started: Date.now(), temp: join(tmp, "none"), port: 1, server: null, files: [], links: [], dirs: [], trees: [], start: "", objects: [], slugs: [], intents: [], sessions: [], sids: [], tmux: [], codex: [], trust: false, ...more }));
const procs: number[] = []; afterAll(() => { for (const p of procs) if (alive(p)) process.kill(p, "SIGKILL"); rmSync(T, { recursive: true, force: true }); });

beforeAll(() => {
  for (const d of [...folders, tmp, bin, JOBS, day]) mkdirSync(d, { recursive: true });
  put(join(H, ".claude.json"), JSON.stringify({ projects: Object.fromEntries(folders.map((d) => [d, { hasTrustDialogAccepted: true }])) }));
  const tool = (f: string, body: string) => { put(f, "#!/bin/sh\n" + body); chmodSync(f, 0o755); };
  tool(join(bin, "git"), `echo "$*" >> "${T}/calls-git"; exec "${GIT}" "$@"\n`);
  tool(join(H, ".local/bin/claude"), `[ "$1" = rm ] && echo "$*" >> "${T}/calls-claude"
case "$1" in agents) echo "[]";;
--bg) while [ $# -gt 0 ]; do [ "$1" = -n ] && n="$2"; shift; done; mkdir -p "${JOBS}/aaaa1111"
  printf '{"name":"%s","cwd":"%s","createdAt":"${AT}","sessionId":"${uuid(1)}"}' "$n" "$PWD" > "${JOBS}/aaaa1111/state.json"; touch "${T}/asked"; sleep 8;;
rm) j="${JOBS}/$2"; if [ -f "$j/busy" ]; then rm "$j/busy"; echo "a lock names a process that is still running (pid 1)"; exit 1; fi; if [ -f "$j/stuck" ]; then echo "it does not want to"; exit 1; fi
  if [ -f "$j/unpushed" ]; then if [ "$3 $4" != "--discard-unpushed $(cat "$j/unpushed")" ]; then echo "has unpushed commits; to discard: claude rm $2 --discard-unpushed $(cat "$j/unpushed")"; exit 1; fi; rm -r "$(cat "$j/tree")"; fi
  rm -r "$j";; esac\n`);
  tool(join(bin, "tmux"), `echo "$*" >> "${T}/calls-tmux"
case "$1 $4" in 'display-message $1:') [ -f "${T}/killed-1" ] && { echo "can't find session: \\$1" >&2; exit 1; }; printf 'cx-aaaa\\t100\\n';;
'display-message $2:') printf 'cx-bbbb\\t999\\n';; 'display-message $3:') printf 'cx-cccc\\t300\\n';; esac
[ "$1 $3" = 'kill-session $1' ] && touch "${T}/killed-1"; exit 0\n`);
});

portTest("killed before a session's id was known: found by its exact name in this folder; everything else in the folder, and every look-alike, stays", async () => {
  const D = folders[0], first = check(D); expect(await until(() => existsSync(join(T, "asked")))).toBe(true); first.kill("SIGKILL"); await first.exited;
  const m = JSON.parse(readFileSync(join(D, ".qd-pjcheck.json"), "utf8")); procs.push(m.server.pid); expect(alive(m.server.pid)).toBe(true);
  expect(m.sessions).toEqual([]); expect(m.intents).toEqual([{ name: `${m.name} · coordinator`, agent: "claude" }]);
  const mine = { "mine.txt": "mine", ".claude/settings.json": "{}", "README.md": "my notes", ".git/hooks/pre-commit": "mine", ".git/logs/notes.txt": "mine" }; for (const [f, text] of Object.entries(mine)) { rmSync(join(D, f), { force: true }); put(join(D, f), text); }
  // look-alikes: a longer name, the same name in another folder, a Codex session and a conversation of somebody's
  job("bbbb2222", `${m.name} · coordinator 2`, D); job("cccc3333", `${m.name} · coordinator`, H);
  const quoting = record(uuid(7), `You are the worker thread "gamma" in the project "${m.name}".`), slug = join(H, ".claude/projects", D.replace(/[^a-zA-Z0-9]/g, "-"));
  const ours = put(join(slug, uuid(1) + ".jsonl"), "{}"), theirs = put(join(slug, uuid(2) + ".jsonl"), "{}");
  const err = await recover(D); for (const f of Object.keys(mine)) expect(err).toContain(f);
  for (const [f, text] of Object.entries(mine)) expect(readFileSync(join(D, f), "utf8")).toBe(text);
  expect(readdirSync(join(D, ".git")).sort()).toEqual(["hooks", "logs"]); expect(existsSync(join(D, ".qd-pjcheck.json"))).toBe(false);
  expect(calls("claude").filter((c) => /aaaa1111|bbbb2222|cccc3333/.test(c))).toEqual(["rm aaaa1111"]);
  expect([ours, theirs, quoting].map((f) => existsSync(f))).toEqual([false, true, true]);
  expect(readdirSync(tmp).filter((n) => n.startsWith("qd-pjcheck-"))).toEqual([]); expect(alive(m.server.pid)).toBe(false);
  expect(calls("git").filter((c) => /\b(push|remote|clean)\b/.test(c))).toEqual([]);
}, 60_000);

test("a name that fits two sessions, or none, is reported and nothing is removed", async () => {
  const D = folders[1]; job("dddd4444", "qd self-check 00ff · alpha", D); job("dddd5555", "qd self-check 00ff · alpha", D);
  manifest(D, { intents: [{ name: "qd self-check 00ff · alpha", agent: "claude" }, { name: "qd self-check 00ff · beta", agent: "claude" }, { name: "qd self-check 00ff · gamma", agent: "codex" }] });
  const err = await recover(D); expect(err).toContain("left behind, remove by hand: "); for (const x of ["dddd4444", "dddd5555", "· beta", "Codex terminal (cx-…) for \"qd self-check 00ff · gamma\""]) expect(err).toContain(x);
  expect(calls("claude").filter((c) => /dddd/.test(c))).toEqual([]); expect(existsSync(join(JOBS, "dddd4444"))).toBe(true);
});

test("a path in the manifest counts only below the folder: no \"..\", no absolute one, none through a link; folders only when empty, the temp folder only with the run's mark", async () => {
  const D = folders[2], out = put(join(H, "outside.txt"), "x"), abs = put(join(H, "absolute.txt"), "x"), linked = put(join(H, "linked/x.txt"), "x"), dir = join(H, "empty"), full = put(join(D, "full/mine.txt"), "x"), folder = join(H, "qd-pjcheck-mine"); mkdirSync(dir); symlinkSync(join(H, "linked"), join(D, "link"));
  const own = put(join(D, "own.txt"), "ours");
  put(join(folder, "x"), "x"); put(join(folder, "projects.json"), JSON.stringify({ projects: [{ threads: [{ name: "t", id: "eeee2222" }] }] })); job("eeee2222", "somebody's", D);   // without the mark: neither removed nor believed
  manifest(D, { files: ["../outside.txt", abs, "link/x.txt", "own.txt"].map((path) => ({ path, text: null })), dirs: ["../empty", "full"], temp: folder });
  const err = await recover(D); for (const f of ["../outside.txt", abs, "link/x.txt"]) expect(err).toContain(`manifest entry ${f}: not a path in the folder`); expect(err).toContain("left behind, remove by hand: ");
  for (const f of [out, abs, linked, dir, full, join(folder, "x"), join(JOBS, "eeee2222")]) expect(`${f} ${existsSync(f)}`).toBe(`${f} true`);
  expect(existsSync(own)).toBe(false);                                                         // it did get as far as removing files
});
test("a session, a process, a terminal and a record count only while they are the very ones that were recorded", async () => {
  const D = folders[7]; job("eeee1111", "somebody's", D);                                      // the id is in use again, by a session made at another time
  const other = Bun.spawn(["sleep", "30"]); procs.push(other.pid); const elsewhere = put(join(H, `rollout-${uuid(8)}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id: uuid(8) } }));
  manifest(D, { server: { pid: other.pid, born: "Mon Dec 28 10:00:00 2026 bun server.ts" }, sessions: [{ id: "eeee1111", created: "2026-12-01T00:00:00.000Z" }], tmux: [{ name: "cx-bbbb", id: "$2", created: "200", record: uuid(8) }], codex: [{ id: uuid(8), path: elsewhere }] });
  await recover(D); expect([existsSync(elsewhere), existsSync(join(JOBS, "eeee1111")), alive(other.pid)]).toEqual([true, true, true]);
  expect(calls("claude").filter((c) => c.includes("eeee"))).toEqual([]); expect(calls("tmux").filter((c) => c.startsWith("kill") && c.includes("$2"))).toEqual([]);
});

test("what was recorded is removed; what cannot be is reported, and the manifest stays for the next run", async () => {
  const D = folders[3], rec = record(uuid(9), "hello"); job("ffff1111", "a", D); job("ffff2222", "b", D); put(join(JOBS, "ffff2222/stuck"), ""); put(join(JOBS, "ffff1111/busy"), ""); put(join(D, "README.md"), "ours");   // the first one is still ending when it is asked
  manifest(D, { files: [{ path: "README.md", text: "ours" }], sessions: ["ffff1111", "ffff2222"].map((id) => ({ id, created: AT })), tmux: [{ name: "cx-aaaa", id: "$1", created: "100", record: uuid(9) }], codex: [{ id: uuid(9), path: rec }] });
  const err = await recover(D); expect(err).toContain("session ffff2222: claude rm said: it does not want to"); expect(err).not.toContain("ffff1111"); expect(err).not.toContain("README.md"); expect(calls("claude").filter((c) => c.includes("ffff1111"))).toEqual(["rm ffff1111", "rm ffff1111"]); expect(existsSync(join(JOBS, "ffff1111"))).toBe(false);
  expect(existsSync(rec)).toBe(false); expect(calls("tmux").filter((c) => c.startsWith("kill"))).toEqual(["kill-session -t $1"]); expect(existsSync(join(D, ".qd-pjcheck.json"))).toBe(true);
});

test("a terminal that would not close is reported, and the manifest stays", async () => {
  const D = folders[8]; manifest(D, { tmux: [{ name: "cx-cccc", id: "$3", created: "300", record: "" }] });
  const err = await recover(D); expect(err).toContain("tmux session cx-cccc"); expect(err).toContain("perhaps a Codex record of terminal cx-cccc"); expect(existsSync(join(D, ".qd-pjcheck.json"))).toBe(true);
});

/** A repository with a session's worktree in it, one commit ahead. */
function withWorktree(D: string, id: string) {
  const g = (cwd: string, ...a: string[]) => { const p = Bun.spawnSync([GIT, "-C", cwd, "-c", "user.name=Alex", "-c", "user.email=alex@example.com", ...a], { env, stdout: "pipe", stderr: "pipe" }); if (p.exitCode) throw new Error(p.stderr.toString()); return p.stdout.toString().trim(); };
  const tree = join(D, ".claude/worktrees/alpha"); g(D, "init", "-q", "-b", "main", "--template="); g(D, "commit", "-q", "--allow-empty", "-m", "s"); g(D, "worktree", "add", "-q", "-b", "wt", tree); put(join(tree, "alpha.txt"), "alpha"); g(tree, "add", "."); g(tree, "commit", "-qm", "a");
  job(id, "alpha", D, { originCwd: D, worktreePath: tree }); put(join(JOBS, id, "unpushed"), `${g(tree, "rev-parse", "HEAD").slice(0, 12)}@wt-1`); put(join(JOBS, id, "tree"), tree); return { tree, tip: g(tree, "rev-parse", "HEAD"), commit: () => { put(join(tree, "b.txt"), "b"); g(tree, "add", "."); g(tree, "commit", "-qm", "mine"); } };
}
test("a session with commits is removed by confirming exactly its commit and worktree; nothing is pushed", async () => {
  const D = folders[4], { tree, tip } = withWorktree(D, "abab1111"), commit = readFileSync(join(JOBS, "abab1111/unpushed"), "utf8"); manifest(D, { sessions: [{ id: "abab1111", created: AT }], trees: [{ path: ".claude/worktrees/alpha", branch: "wt", tip }] });
  await recover(D);                                                                            // (it refuses to go on: the .git here is the test's)
  expect(calls("claude").filter((c) => c.includes("abab1111"))).toEqual(["rm abab1111", `rm abab1111 --discard-unpushed ${commit}`]); expect(existsSync(tree)).toBe(false);
  expect(calls("git").filter((c) => /\b(push|remote|clean)\b/.test(c))).toEqual([]);
});
test("…but not while its worktree holds something that is not committed", async () => {
  const D = folders[5], { tree, tip } = withWorktree(D, "abab2222"), mine = put(join(tree, "mine.txt"), "mine"); manifest(D, { sessions: [{ id: "abab2222", created: AT }], trees: [{ path: ".claude/worktrees/alpha", branch: "wt", tip }] });
  expect(await recover(D)).toContain("holds something that is not committed"); expect(readFileSync(mine, "utf8")).toBe("mine"); expect(calls("claude").filter((c) => c.includes("abab2222"))).toEqual([]);
});
test("…nor when it is at a commit the run did not record", async () => {
  const D = folders[6], { tree, tip, commit } = withWorktree(D, "abab3333"); manifest(D, { sessions: [{ id: "abab3333", created: AT }], trees: [{ path: ".claude/worktrees/alpha", branch: "wt", tip }] }); commit();
  expect(await recover(D)).toContain("a commit this run did not record"); expect(existsSync(join(tree, "b.txt"))).toBe(true); expect(calls("claude").filter((c) => c.includes("abab3333"))).toEqual([]);
});
test("in the check's own repository, the commits it recorded go and somebody's later commit stays, with the branch that names it", async () => {
  const D = folders[9], g = (...a: string[]) => Bun.spawnSync([GIT, "-C", D, "-c", "user.name=Alex", "-c", "user.email=alex@example.com", ...a], { env, stdout: "pipe" }).stdout.toString().trim();
  g("init", "-q", "-b", "main", "--template="); g("commit", "-q", "--allow-empty", "-m", "Start"); const start = g("rev-parse", "HEAD"); put(join(D, ".git/qd-pjcheck"), "qd self-check 00ff");
  g("commit", "-q", "--allow-empty", "-m", "mine"); const mine = g("rev-parse", "HEAD"), object = (o: string) => existsSync(join(D, ".git/objects", o.slice(0, 2), o.slice(2)));
  manifest(D, { files: [{ path: ".git/qd-pjcheck", text: "qd self-check 00ff" }], start, objects: [start] });
  expect(await recover(D)).toContain(".git/refs/heads/main"); expect(readFileSync(join(D, ".git/refs/heads/main"), "utf8").trim()).toBe(mine); expect([object(start), object(mine)]).toEqual([false, true]);
});
