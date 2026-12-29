// Merging a thread's branch, in throw-away repositories: whatever the user has in the folder must survive.
import { afterAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeBranch as merge, refusalOver } from "../lib/land";

const made: string[] = []; afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const env: Record<string, string> = { PATH: process.env.PATH || "", HOME: tmpdir(), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_EDITOR: "true", GIT_AUTHOR_NAME: "Alex", GIT_AUTHOR_EMAIL: "alex@example.com", GIT_COMMITTER_NAME: "Alex", GIT_COMMITTER_EMAIL: "alex@example.com" };
const tr = (key: string, vars: Record<string, unknown> = {}) => key.replace(/\{(\w+)\}/g, (_, k) => String(vars[k]));
const mergeBranch = (r: typeof run, root: string, branch: string) => merge(r, root, branch, tr);
const run = async (cmd: string[]) => { const p = Bun.spawnSync(cmd, { env, stdout: "pipe", stderr: "pipe" }); return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };
/** The one command that changes the folder. */
const real = (c: string[]) => c.includes("merge") && c.includes("--no-edit");
/** main and two branches that all change a.txt differently; branch "clean" only adds b.txt. */
let template = "";
function repo() {
  const d = mkdtempSync(join(tmpdir(), "qd-land-")); made.push(d);
  const g = (...a: string[]) => Bun.spawnSync(["git", "-C", d, ...a], { env, stdout: "pipe", stderr: "pipe" });
  const put = (f: string, s: string) => writeFileSync(join(d, f), s), get = (f: string) => readFileSync(join(d, f), "utf8");
  const commit = (m: string) => { g("add", "-A"); g("commit", "-qm", m); };
  if (template) cpSync(template, d, { recursive: true }); else {
    g("init", "-q", "-b", "main"); mkdirSync(join(d, "sub")); put("sub/x.txt", "x\n"); put("a.txt", "base\n"); commit("base");
    for (const b of ["thread", "other"]) { g("checkout", "-qb", b, "main"); put("a.txt", b + "\n"); commit(b); }
    g("checkout", "-qb", "clean", "main"); put("b.txt", "b\n"); commit("clean");
    g("checkout", "-q", "main"); put("a.txt", "main\n"); commit("main");
    template = mkdtempSync(join(tmpdir(), "qd-land-")); made.push(template); cpSync(d, template, { recursive: true });   // built once, then copied
  }
  /** Everything a merge could disturb: HEAD, the index, what git calls changed, every file's content, an open operation. */
  const all = () => [["rev-parse", "HEAD"], ["ls-files", "-s"], ["status", "--porcelain"], ["stash", "list"]].map((a) => g(...a).stdout.toString()).join("--\n")
    + [...new Bun.Glob("**/*").scanSync(d)].sort().map((f) => f + "=" + get(f)).join("\n") + mark("MERGE_HEAD");
  const mark = (f: string) => existsSync(join(d, ".git", f));
  return { d, g, put, get, all, mark, head: () => g("rev-parse", "HEAD").stdout.toString() };
}

/** Changes of the user's own, none in a file the branches touch: staged, edited after staging, and a new file. */
const dirty = (r: ReturnType<typeof repo>) => { r.put("sub/x.txt", "staged\n"); r.g("add", "sub/x.txt"); r.put("sub/x.txt", "staged, then edited\n"); r.put("notes.txt", "mine\n"); };

test("a clean merge goes through, also from a subfolder", async () => {
  for (const sub of ["", "sub"]) { const r = repo(); expect((await mergeBranch(run, join(r.d, sub), "clean")).ok).toBe(true); expect(r.get("b.txt")).toBe("b\n"); expect(r.mark("MERGE_HEAD")).toBe(false); }
});
test("a conflict is found by the trial: named, and nothing in the folder is touched", async () => {
  for (const mess of [false, true]) for (const sub of ["", "sub"]) {
    const r = repo(); if (mess) dirty(r); const was = r.all(), ran: string[] = [];
    const m = await mergeBranch(async (c) => { if (real(c)) ran.push("merge"); return run(c); }, join(r.d, sub), "thread");
    expect(m.ok).toBe(false); expect(m.out).toContain("conflicts with the folder in: a.txt."); expect(r.all()).toBe(was); expect(ran).not.toContain("merge");
  }
});
test("the user's staged change in another file survives a clean merge, or git refuses and it is untouched", async () => {
  const ff = repo(); ff.g("reset", "-q", "--hard", "HEAD~1"); dirty(ff);                          // fast-forward: git merges around it
  expect((await mergeBranch(run, ff.d, "clean")).ok).toBe(true); expect(ff.get("b.txt")).toBe("b\n");
  expect(ff.g("show", ":sub/x.txt").stdout.toString()).toBe("staged\n"); expect(ff.get("sub/x.txt")).toBe("staged, then edited\n"); expect(ff.get("notes.txt")).toBe("mine\n");
  const r = repo(); dirty(r); const was = r.all(), m = await mergeBranch(run, r.d, "clean");      // a merge commit: git wants a clean index
  expect(m.ok).toBe(false); expect(m.out).toContain("sub/x.txt"); expect(m.out).not.toContain("in the middle"); expect(r.all()).toBe(was);
});
for (const [what, start, mark] of [["merge", ["merge", "other"], "MERGE_HEAD"], ["merge", ["merge", "--no-commit", "clean"], "MERGE_HEAD"], ["cherry-pick", ["cherry-pick", "other"], "CHERRY_PICK_HEAD"], ["rebase", ["rebase", "other"], "rebase-merge"], ["revert", ["revert", "--no-edit", "HEAD~1"], "REVERT_HEAD"]] as [string, string[], string][])
  test(`the user's own unfinished ${what} (git ${start.join(" ")}) is refused up front`, async () => {
    const r = repo(); if (what === "revert") { r.put("a.txt", "again\n"); r.g("commit", "-qam", "again"); }
    r.g(...start); expect(r.mark(mark)).toBe(true); r.put("a.txt", "resolved by hand\n"); r.g("add", "a.txt"); const was = r.all();
    for (const from of [r.d, join(r.d, "sub")]) expect((await mergeBranch(run, from, "clean")).out).toContain(`in the middle of a ${what}: finish or abort it there first`);
    expect(r.all()).toBe(was); expect(r.mark(mark)).toBe(true);
  });
test("conflicts without an open operation (git stash pop) are refused up front", async () => {
  const r = repo(); r.put("a.txt", "stashed\n"); r.g("stash"); r.put("a.txt", "moved on\n"); r.g("commit", "-qam", "on"); r.g("stash", "pop"); const was = r.all();
  expect((await mergeBranch(run, join(r.d, "sub"), "clean")).out).toContain("unresolved conflicts (a.txt)"); expect(r.all()).toBe(was);
});
test("the real merge fails after a clean trial (a hook): the state stays and the error says so", async () => {
  const r = repo(), head = r.head(); writeFileSync(join(r.d, ".git", "hooks", "pre-merge-commit"), "#!/bin/sh\necho not today >&2\nexit 1\n", { mode: 0o755 });
  const m = await mergeBranch(run, r.d, "clean"); expect(m.ok).toBe(false); expect(m.out).toContain("not today"); expect(m.out).toContain("is now in the middle of a merge");
  expect(r.mark("MERGE_HEAD")).toBe(true); expect(r.head()).toBe(head); expect(r.get("b.txt")).toBe("b\n");
});
for (const [what, act] of [["an unresolved merge", ["merge", "other"]], ["a clean one, not committed", ["merge", "--no-commit", "clean"]]] as [string, string[]][])
  test(`${what} that the user starts after the trial stays, with what is staged`, async () => {
    const r = repo(); let was = "";
    const m = await mergeBranch(async (c) => { if (!real(c)) return run(c); r.g(...act); r.put("sub/x.txt", "staged\n"); r.g("add", "sub/x.txt"); was = r.all(); return run(c); }, r.d, "clean");
    expect(m.ok).toBe(false); expect(m.out).toContain("is now in the middle of a merge"); expect(r.all()).toBe(was);
  });
for (const [what, own] of [["stages a change in another file", false], ["aborts that merge, starts a clean one uncommitted and stages a change", true]] as [string, boolean][])
  test(`after the real merge has failed the user ${what}: it stays`, async () => {
    const r = repo(); let was = ""; writeFileSync(join(r.d, ".git", "hooks", "pre-merge-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const m = await mergeBranch(async (c) => { const x = await run(c); if (real(c)) { if (own) { r.g("merge", "--abort"); r.g("merge", "--no-commit", "clean"); } r.put("sub/x.txt", "staged\n"); r.g("add", "sub/x.txt"); was = r.all(); } return x; }, r.d, "clean");
    expect(was).toContain("sub/x.txt=staged"); expect(m.ok).toBe(false); expect(r.all()).toBe(was);
  });
// ── the user's files that are not in git ──
/** Branch "adds" brings these files; `r.d` is on main, one commit further (or not: fast-forward), and ignores *.log, out and data. */
function adding(files: string[], ff: boolean) {
  const r = repo(); r.g("reset", "-q", "--hard"); r.put(".gitignore", "*.log\nout\ndata\n"); r.g("add", "-A"); r.g("commit", "-qm", "ignore"); r.g("checkout", "-qb", "adds");
  for (const f of files) { mkdirSync(join(r.d, f, ".."), { recursive: true }); r.put(f, "thread\n"); } r.g("add", "-f", "."); r.g("commit", "-qm", "adds"); r.g("checkout", "-q", "main");
  if (!ff) { r.put("a.txt", "on\n"); r.g("commit", "-qam", "on"); }
  return r;
}
for (const ff of [true, false]) for (const [what, theirs, mine, named = mine] of [["an ignored file", "build.log", "build.log"], ["an untracked file", "new.txt", "new.txt"], ["an ignored folder where a file comes", "out", "out/deep", "out"], ["an ignored file where a folder comes", "data/x", "data"]])
  test(`${what} is not replaced (${ff ? "fast-forward" : "merge commit"})`, async () => {
    const r = adding([theirs, "fine.txt"], ff); mkdirSync(join(r.d, mine, ".."), { recursive: true }); r.put(mine, "mine\n"); const was = r.all();
    const m = await mergeBranch(run, join(r.d, "sub"), "adds"); expect(r.all()).toBe(was); expect(r.get(mine)).toBe("mine\n"); expect(m.ok).toBe(false); expect(m.out).toContain(`(untracked or ignored): ${named}.`);
  });
for (const [theirs, mine] of [["Notes.log", "notes.log"], ["Ä.log", "ä.log"], ["\u00c4.log", "a\u0308.log"], ["STRA\u1e9eE.log", "stra\u00dfe.log"], ["Über/x.log", "über"]])
  test(`${theirs} is not written over the user's ignored ${mine} where the disk takes them for one`, async () => {
    const r = adding([theirs], false); r.put(".git/info/exclude", mine + "\n"); r.put(mine, "mine\n"); const m = await mergeBranch(run, r.d, "adds");
    expect(r.get(mine)).toBe("mine\n");
    if (!existsSync(join(r.d, theirs.split("/")[0])) || m.ok) { console.log(`skipped: this disk tells ${theirs} and ${mine} apart, both can exist`); return; }
    expect(m.out.normalize("NFC")).toContain(`(untracked or ignored): ${mine.normalize("NFC")}.`);
  });
test("ignored files elsewhere are no reason to refuse", async () => {
  const r = adding(["sub/new.txt"], false); r.put("sub/other.log", "mine\n"); expect((await mergeBranch(run, r.d, "adds")).ok).toBe(true); expect(r.get("sub/other.log")).toBe("mine\n");
});

// ── exactly the commit that was checked ──
test("a tag with the branch's name is not what gets merged", async () => {
  const r = repo(); r.g("tag", "clean", "other"); const m = await mergeBranch(run, r.d, "clean");
  expect(m.ok).toBe(true); expect(r.get("b.txt")).toBe("b\n"); expect(r.g("merge-base", "--is-ancestor", "refs/tags/clean", "HEAD").exitCode).toBe(1);
  expect(m.tip).toBe(r.g("rev-parse", "refs/heads/clean").stdout.toString().trim()); expect(r.g("log", "-1", "--format=%s").stdout.toString()).toBe("Merge branch 'clean'\n");
});
test("only a tag of that name, no branch: refused", async () => {
  const r = repo(); r.g("tag", "gone", "clean"); const was = r.all(); expect((await mergeBranch(run, r.d, "gone")).ok).toBe(false); expect(r.all()).toBe(was);
});
test("a branch that moves on after the checks: only the commit that was checked is merged", async () => {
  const r = repo(), checked = r.g("rev-parse", "clean").stdout.toString().trim();
  const m = await mergeBranch(async (c) => { if (real(c)) r.g("branch", "-f", "clean", r.g("commit-tree", "clean^{tree}", "-p", "clean", "-p", "other", "-m", "later").stdout.toString().trim()); return run(c); }, r.d, "clean");
  expect(m.ok).toBe(true); expect(m.tip).toBe(checked); expect(r.g("merge-base", "--is-ancestor", checked, "HEAD").exitCode).toBe(0); expect(r.g("merge-base", "--is-ancestor", "clean", "HEAD").exitCode).toBe(1);
});
test("a folder on no branch (detached HEAD): refused", async () => {
  const r = repo(); r.g("checkout", "-q", "--detach"); const was = r.all(), m = await mergeBranch(run, r.d, "clean");
  expect(m.ok).toBe(false); expect(m.out).toContain("is not on a branch (detached HEAD)"); expect(r.all()).toBe(was);
});

// ── what changes meanwhile, and what counts as merged ──
for (const [what, act] of [["switches branch", ["checkout", "-qb", "elsewhere"]], ["starts a rebase", ["rebase", "other"]], ["commits", ["commit", "-q", "--allow-empty", "-m", "x"]]] as [string, string[]][])
  test(`the user ${what} after the trial: nothing is merged`, async () => {
    const r = repo(); let was = "";
    const m = await mergeBranch(async (c) => { const x = await run(c); if (c.includes("merge-tree")) { r.g(...act); was = r.all(); } return x; }, r.d, "clean");
    expect(was).not.toBe(""); expect(r.all()).toBe(was); expect(m.ok).toBe(false); expect(m.out).toContain("Nothing was merged");
  });
test("git says it went well, but the folder shows otherwise: not reported as merged", async () => {
  for (const [act, says] of [[["checkout", "-qb", "elsewhere"], "is now on elsewhere, not on main"], [["reset", "-q", "--hard", "HEAD~1"], "clean is not part of what is checked out there"], [["merge", "--no-commit", "other"], "is now in the middle of a merge"]] as [string[], string][]) {
    const r = repo(); let was = "";
    const m = await mergeBranch(async (c) => { const x = await run(c); if (real(c)) { expect(x.code).toBe(0); r.g(...act); was = r.all(); } return x; }, r.d, "clean");
    expect(m.ok).toBe(false); expect(m.out).toContain("git reported no error, but clean is not merged"); expect(m.out).toContain(says); expect(r.all()).toBe(was);
  }
});

// ── the user's git settings (in the test repository only) ──
test("merge.autoStash on: git refuses because of the staged change, which stays staged", async () => {
  const r = repo(); r.g("config", "merge.autoStash", "true"); dirty(r); const was = r.all();
  const m = await mergeBranch(run, r.d, "clean"); expect(r.all()).toBe(was); expect(m.ok).toBe(false); expect(m.out).toContain("sub/x.txt");
});
for (const opts of ["--no-commit --no-ff", "--squash", "-s ours"])
  test(`branch.main.mergeoptions = ${opts}: merged for real all the same`, async () => {
    const r = repo(); r.g("config", "branch.main.mergeoptions", opts); const m = await mergeBranch(run, r.d, "clean");
    expect(r.mark("MERGE_HEAD")).toBe(false); expect(r.g("merge-base", "--is-ancestor", "clean", "HEAD").exitCode).toBe(0); expect(r.g("show", "HEAD:b.txt").stdout.toString()).toBe("b\n"); expect(m.ok).toBe(true);
  });

test("git too old for the trial, and a branch that does not exist: refused, untouched", async () => {
  const r = repo(), was = r.all();
  const old = await mergeBranch(async (c) => (c[3] === "merge-tree" ? { code: 129, out: "", err: "usage: git merge-tree <base-tree> <branch1> <branch2>" } : c[3] === "--version" ? { code: 0, out: "git version 2.34.1\n", err: "" } : run(c)), r.d, "clean");
  expect(old.ok).toBe(false); expect(old.out).toContain("needs git 2.38 or newer on that machine (git version 2.34.1)");
  const none = await mergeBranch(run, r.d, "nope"); expect(none.ok).toBe(false); expect(none.out).toContain("could not merge nope"); expect(r.all()).toBe(was);
});
test("a refusal is over when the branch has moved or its commits are in the folder, and not when nothing is known", () => {
  const over = (head: string, land: any) => refusalOver({ head }, land);
  expect([over("abc1234", { ahead: 1, head: "def5678" }), over("abc1234", { ahead: 0, head: "abc1234" })]).toEqual([true, true]);
  expect([over("abc1234", { ahead: 2, head: "abc1234" }), over("abc1234", { ahead: 2, head: "abc12345" }), over("abc1234", null), over("abc1234", { ahead: 1 }), over("", { ahead: 1, head: "abc1234" })]).toEqual([false, false, false, false, false]);
});
