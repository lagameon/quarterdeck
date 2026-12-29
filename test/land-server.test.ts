// The Merge button through a real server: when a thread counts as merged and its coordinator is told. The server runs on a
// free port with an invented home folder and a stand-in for `claude`, so it sees no real session and needs no login.
import { afterAll, beforeAll, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-land-server-"))), H = join(T, "home"), P = join(H, "proj"), conf = join(T, "conf");
const env: Record<string, string> = { PATH: process.env.PATH || "", HOME: H, TMUX_TMPDIR: T, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const g = (...a: string[]) => { const p = Bun.spawnSync(["git", "-C", P, ...a], { env, stdout: "pipe", stderr: "pipe" }); return p.stdout.toString().trim(); };
const put = (f: string, s: string) => writeFileSync(f, s);
let port = 0, server: ReturnType<typeof Bun.spawn>;
const landed = () => JSON.parse(readFileSync(join(conf, "projects.json"), "utf8")).projects[0].threads[1].landed;
const told = () => readFileSync(join(T, "log"), "utf8").split("local /api/send job:aaaa1111").length - 1;
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const press = async (more: object = {}) => { const r = await fetch(`http://127.0.0.1:${port}/api/project`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "land", id: "abc123", thread: "ready", ...more }) }); return { status: r.status, d: (await r.json()) as any }; };
const refused = async (says: string, more?: object) => { const { status, d } = await press(more); expect(d.error).toContain(says); expect(status).toBe(409); await Bun.sleep(200); expect(landed()).toBeUndefined(); expect(told()).toBe(0); };

beforeAll(async () => {
  if (!canListen) return;
  for (const d of [P, conf, join(H, ".claude/jobs/aaaa1111"), join(H, ".claude/jobs/cccc3333")]) mkdirSync(d, { recursive: true });
  g("init", "-q", "-b", "main"); g("config", "user.name", "Alex"); g("config", "user.email", "alex@example.com");
  put(join(P, "a.txt"), "base\n"); g("add", "-A"); g("commit", "-qm", "base"); g("checkout", "-qb", "thread-b"); put(join(P, "t.txt"), "thread\n"); g("add", "-A"); g("commit", "-qm", "thread");
  g("checkout", "-q", "main"); put(join(P, "a.txt"), "main\n"); g("commit", "-qam", "main"); g("tag", "thread-b", "main");   // a tag with the branch's name, on a commit the folder has
  g("config", "branch.main.mergeoptions", "--no-commit --no-ff");
  const job = (id: string, more = {}) => put(join(H, ".claude/jobs", id, "state.json"), JSON.stringify({ sessionId: "", name: id, state: "done", tempo: "idle", cwd: P, originCwd: P, ...more }));
  job("aaaa1111"); job("cccc3333", { worktreePath: P, worktreeBranch: "thread-b" });
  const rule = "─".repeat(30);                                                       // attach: a screen with an empty input box
  put(join(T, "claude"), `#!/bin/sh\ncase "$1" in agents) echo "[]";; attach) printf '%s\\r\\n❯ \\r\\n%s\\r\\n' ${rule} ${rule}; exec cat >/dev/null;; -p) exit 1;; esac\n`); chmodSync(join(T, "claude"), 0o755);
  put(join(conf, "projects.json"), JSON.stringify({ projects: [{ id: "abc123", name: "demo", instructions: "", roots: [{ node: "", cwd: P }], maxThreads: 4, mode: "auto", coordinator: { id: "aaaa1111", at: 1 }, notes: [], created: 1, threads: [{ name: "far", agent: "claude", node: "away", at: 1, id: "dddd4444", state: "idle" }, { name: "ready", agent: "claude", node: "", at: 1, id: "cccc3333", state: "idle" }] }] }));
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true);
  put(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(T, "claude"), nodes: [{ id: "away", label: "Away", url: "http://127.0.0.1:9" }] }));
  const log = Bun.file(join(T, "log"));
  server = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { ...env, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf, QUARTERDECK_TEST_SPEED: "4" }, stdout: log, stderr: log });
  if (!(await until(() => fetch(`http://127.0.0.1:${port}/api/hello`).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + readFileSync(join(T, "log"), "utf8"));
}, 20_000);
afterAll(async () => { server?.kill(); await server?.exited; rmSync(T, { recursive: true, force: true }); });

portTest("not merged, not marked, nobody told — then merged, marked and told once", async () => {
  const hook = join(P, ".git/hooks/post-merge"), start = g("rev-parse", "HEAD"), tip = g("rev-parse", "refs/heads/thread-b");
  // a file of the user's that git ignores
  put(join(P, ".git/info/exclude"), "t.txt\n"); put(join(P, "t.txt"), "mine\n");
  await refused("(untracked or ignored): t.txt."); expect(readFileSync(join(P, "t.txt"), "utf8")).toBe("mine\n"); rmSync(join(P, "t.txt"));
  // no branch checked out
  g("checkout", "-q", "--detach"); await refused("detached HEAD"); expect(g("rev-parse", "HEAD")).toBe(start); g("checkout", "-q", "main");
  // git reports success, but the folder ends up on another branch
  mkdirSync(join(P, ".git/hooks"), { recursive: true }); writeFileSync(hook, "#!/bin/sh\ngit checkout -q -b elsewhere\n", { mode: 0o755 });
  await refused("is now on elsewhere, not on main"); rmSync(hook); g("checkout", "-q", "main"); g("reset", "-q", "--hard", start);
  // the branch is not what the page showed: another project's commit, a commit made since, or no commit's name at all
  for (const head of [start.slice(0, 7), "", tip.slice(0, 3), "main", null]) await refused("has changed since it was shown", { head }); expect(g("rev-parse", "HEAD")).toBe(start);
  // nothing in the way: the user's mergeoptions and the tag of the same name change nothing
  const { status, d } = await press({ head: tip.slice(0, 7) }); expect(d.ok).toBe(true); expect(status).toBe(200); expect(tip.startsWith(d.head)).toBe(true);
  expect(g("rev-parse", "HEAD^2")).toBe(tip); expect(existsSync(join(P, ".git/MERGE_HEAD"))).toBe(false); expect(landed()).toBe(d.head);
  expect(await until(() => told() === 1, 10_000)).toBe(true); await Bun.sleep(1000); expect(told()).toBe(1);
}, 30_000);

portTest("a refused merge is kept with the thread until the branch moves or a merge succeeds; what was not refused is not", async () => {
  const kept = () => JSON.parse(readFileSync(join(conf, "projects.json"), "utf8")).projects[0].threads[1].refused, seen = async () => ((await (await fetch(`http://127.0.0.1:${port}/api/sessions`)).json()) as any).projects[0].threads[1];
  const qd = async () => ((await (await fetch(`http://127.0.0.1:${port}/api/pj`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project: "abc123", argv: ["threads"] }) })).json()) as any).text as string;
  // the index and the files stay alone here: the server looks at them at the same time
  const commit = () => g("update-ref", "refs/heads/thread-b", g("commit-tree", "refs/heads/thread-b^{tree}", "-p", "refs/heads/thread-b", "-m", "more")), detach = () => g("update-ref", "--no-deref", "HEAD", g("rev-parse", "HEAD")), attach = () => g("symbolic-ref", "HEAD", "refs/heads/main");
  expect((await press()).d.error).toContain("nothing to merge"); expect(kept()).toBeUndefined();                                                  // there is nothing to do about that
  const far = await press({ thread: "far" }); expect(far.status).toBe(409); expect(readFileSync(join(conf, "projects.json"), "utf8")).not.toContain("refused");      // no answer: nobody knows whether it merged
  commit(); detach(); const t0 = Date.now(), { d } = await press(); expect(d.error).toContain("detached HEAD");
  const r = kept(); expect(r.why).toBe(d.error); expect(r.time).toBeGreaterThanOrEqual(t0); expect(g("rev-parse", "refs/heads/thread-b").startsWith(r.head)).toBe(true);
  expect((await seen()).refused).toEqual(r); expect(await qd()).toContain("merge REFUSED"); expect(await qd()).toContain(d.error);
  await Bun.sleep(6500); expect(kept()).toEqual(r);                                                                                                // looked at again meanwhile (every 5 s here): the branch is where it was
  put(join(H, ".claude/jobs/cccc3333/state.json"), JSON.stringify({ sessionId: "", name: "cccc3333", state: "working", tempo: "active", cwd: P, originCwd: P, worktreePath: P, worktreeBranch: "thread-b" })); expect(await until(async () => (await seen()).state === "working", 6000)).toBe(true);      // also while the thread is at work on it
  commit(); expect(await until(() => !kept(), 12_000)).toBe(true); expect((await seen()).refused).toBeNull(); expect(await qd()).not.toContain("REFUSED");
  await press(); expect(kept()).toBeDefined(); attach(); const ok = await press(); expect(ok.d.ok).toBe(true); expect(kept()).toBeUndefined();
}, 40_000);
