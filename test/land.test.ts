// Merging a thread's branch, in throw-away repositories: what the user was in the middle of must survive.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeBranch as merge } from "../lib/land";

const made: string[] = []; afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const env: Record<string, string> = { PATH: process.env.PATH || "", HOME: tmpdir(), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_EDITOR: "true", GIT_AUTHOR_NAME: "Alex", GIT_AUTHOR_EMAIL: "alex@example.com", GIT_COMMITTER_NAME: "Alex", GIT_COMMITTER_EMAIL: "alex@example.com" };
const tr = (key: string, vars: Record<string, unknown> = {}) => key.replace(/\{(\w+)\}/g, (_, k) => String(vars[k]));
const mergeBranch = (r: typeof run, root: string, branch: string) => merge(r, root, branch, tr);
const run = async (cmd: string[], opts: { env?: Record<string, string> } = {}) => { const p = Bun.spawnSync(cmd, { env: { ...env, ...opts.env }, stdout: "pipe", stderr: "pipe" }); return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };
/** main and two branches that all change a.txt differently; branch "clean" only adds b.txt. */
function repo() {
  const d = mkdtempSync(join(tmpdir(), "qd-land-")); made.push(d);
  const g = (...a: string[]) => Bun.spawnSync(["git", "-C", d, ...a], { env, stdout: "pipe", stderr: "pipe" });
  const put = (f: string, s: string) => writeFileSync(join(d, f), s), get = (f: string) => readFileSync(join(d, f), "utf8");
  const commit = (m: string) => { g("add", "-A"); g("commit", "-qm", m); };
  g("init", "-q", "-b", "main"); mkdirSync(join(d, "sub")); put("sub/x.txt", "x\n"); put("a.txt", "base\n"); commit("base");
  for (const b of ["thread", "other"]) { g("checkout", "-qb", b, "main"); put("a.txt", b + "\n"); commit(b); }
  g("checkout", "-qb", "clean", "main"); put("b.txt", "b\n"); commit("clean");
  g("checkout", "-q", "main"); put("a.txt", "main\n"); commit("main");
  return { d, g, put, get, head: () => g("rev-parse", "HEAD").stdout.toString(), mark: (f: string) => existsSync(join(d, ".git", f)) };
}

test("a clean merge goes through", async () => {
  const r = repo(); expect((await mergeBranch(run, r.d, "clean")).ok).toBe(true); expect(r.get("b.txt")).toBe("b\n"); expect(r.mark("MERGE_HEAD")).toBe(false);
});
test("a merge that conflicts is undone and the folder is as before", async () => {
  const r = repo(), head = r.head(); const m = await mergeBranch(run, r.d, "thread");
  expect(m.ok).toBe(false); expect(m.out).toContain("could not merge thread");
  expect(r.mark("MERGE_HEAD")).toBe(false); expect(r.get("a.txt")).toBe("main\n"); expect(r.head()).toBe(head);
});
test("local changes in the way: refused by git, and they stay", async () => {
  const r = repo(); r.put("a.txt", "mine, not committed\n");
  expect((await mergeBranch(run, r.d, "thread")).ok).toBe(false); expect(r.get("a.txt")).toBe("mine, not committed\n");
});
for (const [what, start, mark] of [["merge", ["merge", "other"], "MERGE_HEAD"], ["cherry-pick", ["cherry-pick", "other"], "CHERRY_PICK_HEAD"], ["rebase", ["rebase", "other"], "rebase-merge"], ["revert", ["revert", "--no-edit", "HEAD~1"], "REVERT_HEAD"]] as [string, string[], string][])
  test(`the user's own unfinished ${what} is left alone, resolved files included`, async () => {
    const r = repo(); if (what === "revert") { r.put("a.txt", "again\n"); r.g("commit", "-qam", "again"); }
    r.g(...start); expect(r.mark(mark)).toBe(true);
    r.put("a.txt", "resolved by hand\n"); r.g("add", "a.txt");
    for (const from of [r.d, join(r.d, "sub")]) { const m = await mergeBranch(run, from, "clean"); expect(m.ok).toBe(false); expect(m.out).toContain(`in the middle of a ${what}`); }
    expect(r.mark(mark)).toBe(true); expect(r.get("a.txt")).toBe("resolved by hand\n");
  });
test("conflicts without an open operation (git stash pop) are left alone, also seen from a subfolder", async () => {
  const r = repo(); r.put("a.txt", "stashed\n"); r.g("stash"); r.put("a.txt", "moved on\n"); r.g("commit", "-qam", "on"); r.g("stash", "pop");
  const before = r.get("a.txt"); expect(before).toContain("<<<<<<<");
  const m = await mergeBranch(run, join(r.d, "sub"), "clean"); expect(m.ok).toBe(false); expect(m.out).toContain("unresolved conflicts (a.txt)"); expect(r.get("a.txt")).toBe(before);
});
/** The user acts right before, or right after, our own "git merge" runs. */
const isMerge = (cmd: string[]) => cmd.includes("merge") && cmd.includes("--no-edit");
const before = (act: () => void): typeof run => async (cmd, o) => { if (isMerge(cmd)) act(); return run(cmd, o); };
const after = (act: () => void): typeof run => async (cmd, o) => { const x = await run(cmd, o); if (isMerge(cmd)) act(); return x; };
const LEFT = "It may be yours, so it was left as it is";

// what the user merges, in relation to the branch we merge: unrelated, the same commit, an ancestor of it
for (const theirs of ["other", "thread", "thread~1"]) for (const resolved of [true, false])
  test(`the user starts a merge of ${theirs} after the check${resolved ? " and resolves it" : ""}: it stays`, async () => {
    const r = repo(); r.g("checkout", "-q", "thread"); r.put("c.txt", "c\n"); r.g("add", "-A"); r.g("commit", "-qm", "more"); r.g("checkout", "-q", "main");
    let was = "";
    const m = await mergeBranch(before(() => { r.g("merge", theirs); if (resolved) { r.put("a.txt", "resolved by hand\n"); r.g("add", "a.txt"); } was = r.get("a.txt"); }), r.d, "thread");
    expect(m.ok).toBe(false); expect(m.out).toContain(LEFT); expect(r.mark("MERGE_HEAD")).toBe(true); expect(r.get("a.txt")).toBe(was);
    if (resolved) expect(r.g("show", ":a.txt").stdout.toString()).toBe("resolved by hand\n");
  });
test("a conflict of ours that the user resolves before we get to abort: it stays, staged or not", async () => {
  for (const stage of [true, false]) {
    const r = repo(); const m = await mergeBranch(after(() => { Bun.sleepSync(20); r.put("a.txt", "resolved by hand\n"); if (stage) r.g("add", "a.txt"); }), r.d, "thread");
    expect(m.out).toContain(LEFT); expect(r.mark("MERGE_HEAD")).toBe(true); expect(r.get("a.txt")).toBe("resolved by hand\n");
  }
});
test("the user aborts ours and has one of their own resolved: it stays", async () => {
  const r = repo(); const m = await mergeBranch(after(() => { r.g("merge", "--abort"); r.g("merge", "thread"); r.put("a.txt", "resolved by hand\n"); r.g("add", "a.txt"); }), r.d, "thread");
  expect(m.out).toContain(LEFT); expect(r.get("a.txt")).toBe("resolved by hand\n");
});
test("a merge that a commit hook refuses is undone", async () => {
  const r = repo(), head = r.head(); writeFileSync(join(r.d, ".git", "hooks", "commit-msg"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const m = await mergeBranch(run, r.d, "clean"); expect(m.ok).toBe(false); expect(m.out).not.toContain(LEFT);
  expect(r.mark("MERGE_HEAD")).toBe(false); expect(r.head()).toBe(head); expect(existsSync(join(r.d, "b.txt"))).toBe(false);
});
test("a conflict in a file with an unusual name, merged from a subfolder, is undone", async () => {
  const r = repo(), f = "sub/ü name.txt"; r.put(f, "base\n"); r.g("add", "-A"); r.g("commit", "-qm", "b"); r.g("checkout", "-qb", "odd"); r.put(f, "odd\n"); r.g("commit", "-qam", "o"); r.g("checkout", "-q", "main"); r.put(f, "main\n"); r.g("commit", "-qam", "m");
  const m = await mergeBranch(run, join(r.d, "sub"), "odd"); expect(m.ok).toBe(false); expect(m.out).not.toContain(LEFT);
  expect(r.mark("MERGE_HEAD")).toBe(false); expect(r.get(f)).toBe("main\n");
});
