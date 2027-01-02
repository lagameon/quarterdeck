// The Merge button through a real server: when a thread counts as merged and its coordinator is told. The server runs on a
// free port with an invented home folder and a stand-in for `claude`, so it sees no real session and needs no login.
import { afterAll, beforeAll, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-land-server-"))), H = join(T, "home"), P = join(H, "proj"), conf = join(T, "conf");
const env: Record<string, string> = { PATH: process.env.PATH || "", HOME: H, TMUX_TMPDIR: T, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
// (the server looks at the same folder meanwhile: when it holds the index, git gives up at once — tried again here)
const g = (...a: string[]): string => { for (let i = 0; ; i++) { const p = Bun.spawnSync(["git", "-C", P, ...a], { env, stdout: "pipe", stderr: "pipe" }); if (i < 40 && p.stderr.toString().includes("index.lock")) { Bun.sleepSync(25); continue; } return p.stdout.toString().trim(); } };
const put = (f: string, s: string) => writeFileSync(f, s);
let port = 0, server: ReturnType<typeof Bun.spawn>;
// Another machine, played by the test: its sessions, what was handed over there, and answers about a branch that come when the test says so.
const there = { jobs: [{ kind: "job", id: "ffff0001", sessionId: "", name: "ffff0001", state: "done", tempo: "idle", detail: "", updatedAt: "", cwd: "/x" }] as any[], replaced: {} as Record<string, { by: string; at: number }>, asked: [] as string[], hold: null as Promise<void> | null, land: { ahead: 1, head: "01d01d0" } as any, merge: {} as any, status: 200 };
const slow = canListen ? Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: async (r) => {
  const u = new URL(r.url); if (u.pathname === "/api/sessions") return Response.json({ jobs: there.jobs, marks: { replaced: there.replaced } }); if (u.pathname !== "/api/land") return Response.json({});
  const post = r.method === "POST", id = post ? ((await r.json()) as any).id : u.searchParams.get("id"), answer = post ? there.merge : there.land, status = post ? there.status : 200; there.asked.push(`${r.method} ${id}`); await there.hold; return Response.json(answer, { status });
} }) : null;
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
  put(join(T, "claude"), `#!/bin/sh\ncase "$1" in agents) echo "[]";; attach) printf '%s\\r\\n❯ \\r\\n%s\\r\\n' ${rule} ${rule}; exec cat >> '${T}/heard';; -p) exit 1;; esac\n`); chmodSync(join(T, "claude"), 0o755);
  put(join(conf, "projects.json"), JSON.stringify({ projects: [{ id: "abc123", name: "demo", instructions: "", roots: [{ node: "", cwd: P }], maxThreads: 4, mode: "auto", coordinator: { id: "aaaa1111", at: 1 }, notes: [], created: 1, threads: [{ name: "far", agent: "claude", node: "away", at: 1, id: "dddd4444", state: "idle" }, { name: "ready", agent: "claude", node: "", at: 1, id: "cccc3333", state: "idle" }, { name: "moving", agent: "claude", node: "slow", at: 1, id: "ffff0001", state: "idle" }] }] }));
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true);
  put(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(T, "claude"), nodes: [{ id: "away", label: "Away", url: "http://127.0.0.1:9" }, { id: "slow", label: "Slow", url: `http://127.0.0.1:${slow!.port}` }] }));
  const log = Bun.file(join(T, "log"));
  server = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { ...env, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: join(conf, "box"), QUARTERDECK_TEST_SPEED: "4" }, stdout: log, stderr: log });
  if (!(await until(() => fetch(`http://127.0.0.1:${port}/api/hello`).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + readFileSync(join(T, "log"), "utf8"));
}, 20_000);
afterAll(async () => { slow?.stop(true); server?.kill(); await server?.exited; rmSync(T, { recursive: true, force: true }); });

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

// A thread on the other machine is handed over. Everything below goes on the moment the hub has that machine's answer; it does not wait for the project to be updated.
const saved = () => JSON.parse(readFileSync(join(conf, "projects.json"), "utf8")).projects[0].threads[2], seen = async (p = "/api/sessions") => (await (await fetch(`http://127.0.0.1:${port}${p}`)).json()) as any;
const held = () => { let go = () => {}; there.hold = new Promise((r) => (go = () => { there.hold = null; r(); })); return () => go(); }, asked = (what: string) => until(() => there.asked.includes(what), 8000);
const session = (id: string, wt = false) => ({ kind: "job", id, sessionId: "", name: id, state: "done", tempo: "idle", detail: "", updatedAt: "", cwd: "/x", ...(wt ? { wt: { path: "/x", branch: "b", origin: "/x" } } : {}) });
// What the coordinator was told about this thread. (Counting every message would count an earlier test's, which can still be on its way.)
const announced = () => (existsSync(join(T, "heard")) ? readFileSync(join(T, "heard"), "utf8") : "").split("merged thread moving's branch").length - 1;
let last = 1; const now = () => `ffff000${last}`;
const handover = async () => { const from = now(), to = `ffff000${++last}`; there.jobs = [session(to)]; there.replaced[`:${from}`] = { by: to, at: Date.now() };
  for (const end = Date.now() + 12_000; Date.now() < end; await Bun.sleep(5)) if ((await seen("/api/fleet")).nodes.find((n: any) => n.id === "slow").data?.marks.replaced[`:${from}`]) return true; return false; };
const REFUSED = { ok: false, error: "conflicts in a.txt", head: "01d01d0" }, MERGED = { ok: true, branch: "b", head: "01d01d0" };
portTest("handed over while a merge is on its way: a refusal is not noted with the successor", async () => {
  const from = now(), go = held(), answer = press({ thread: "moving" }); there.merge = REFUSED; there.status = 409; expect(await asked(`POST ${from}`)).toBe(true);
  expect(await handover()).toBe(true); go(); expect((await answer).d.error).toContain("conflicts"); expect([saved().id, saved().refused]).toEqual([now(), undefined]);
}, 25_000);
portTest("…nor a success, and the coordinator is not told", async () => {
  const from = now(), n = announced(), go = held(), answer = press({ thread: "moving" }); there.merge = MERGED; there.status = 200; expect(await asked(`POST ${from}`)).toBe(true);
  expect(await handover()).toBe(true); go(); expect((await answer).d.ok).toBe(true); await Bun.sleep(1500); expect([saved().landed, announced() - n]).toEqual([undefined, 0]);
}, 25_000);
portTest("…nor what there was to merge, read before", async () => {
  const from = now(), go = held(); there.jobs = [session(from, true)]; expect(await asked(`GET ${from}`)).toBe(true); expect(await handover()).toBe(true); go(); await Bun.sleep(1500); expect((await seen()).projects[0].threads[2].land).toBeNull();
}, 25_000);
portTest("a merge asked for on a page that still shows the session before is refused, and asked of neither session", async () => {
  const from = now(), before = there.asked.filter((x) => x.startsWith("POST")).length; there.merge = MERGED; there.status = 200; expect(await handover()).toBe(true);
  const old = await press({ thread: "moving", session: from }); expect(old.status).toBe(409); expect(there.asked.filter((x) => x.startsWith("POST")).length).toBe(before); expect(saved().refused).toBeUndefined();
}, 25_000);
portTest("with no handover in between, all of it is kept and told", async () => {
  const n = announced(); there.merge = REFUSED; there.status = 409; await press({ thread: "moving", session: now() }); expect(saved().refused.why).toBe("conflicts in a.txt");
  there.merge = MERGED; there.status = 200; await press({ thread: "moving", session: now() }); expect([saved().landed, saved().refused]).toEqual(["01d01d0", undefined]); expect(await until(() => announced() === n + 1, 8000)).toBe(true);
}, 25_000);
