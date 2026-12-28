// Merging a session's branch into the folder it came from. The folder is the user's: whether the merge can work is found
// out before anything in it is touched, and nothing here ever aborts or resets, so nothing of theirs can be thrown away.
// The messages reach the user: `tr` is the server's translation (their Chinese is in ZH, server.ts).
import { existsSync } from "node:fs";
import { join } from "node:path";

type Run = (cmd: string[], opts?: { timeoutMs?: number }) => Promise<{ code: number; out: string; err: string }>;
type Tr = (key: string, vars?: Record<string, unknown>) => string;

const few = (files: string[]) => files.slice(0, 5).join(", ") + (files.length > 5 ? ", …" : "");
const words = (r: { code: number; out: string; err: string }) => (r.out + r.err).replace(/\0/g, " ").trim().split("\n").slice(0, 4).join(" · ").slice(0, 400) || `git: ${r.code}`;

export async function mergeBranch(run: Run, root: string, branch: string, tr: Tr): Promise<{ ok: boolean; out: string }> {
  const git = (dir: string, ...args: string[]) => run(["git", "-C", dir, ...args], { timeoutMs: 60000 });
  const no = (out: string) => ({ ok: false, out });
  // 1. Not while the user is in the middle of something there.
  const gd = await git(root, "rev-parse", "--absolute-git-dir"), top = await git(root, "rev-parse", "--show-toplevel"), un = await git(root, "diff", "--name-only", "-z", "--diff-filter=U");
  if (gd.code !== 0 || top.code !== 0 || un.code !== 0) return no(tr("git could not read the state of {dir}. Nothing was merged.", { dir: root }));
  const has = (f: string) => existsSync(join(gd.out.trim(), f));
  const marks: [string, string][] = [["MERGE_HEAD", tr("a merge")], ["rebase-merge", tr("a rebase")], ["rebase-apply", tr("a rebase")], ["CHERRY_PICK_HEAD", tr("a cherry-pick")], ["REVERT_HEAD", tr("a revert")], ["sequencer", tr("a cherry-pick or revert")]];
  const mark = marks.find(([f]) => has(f));
  if (mark) return no(tr("{dir} is in the middle of {what}: finish or abort it there first. Nothing was merged.", { dir: root, what: mark[1] }));
  const open = un.out.split("\0").filter(Boolean);
  if (open.length) return no(tr("{dir} has unresolved conflicts ({files}): resolve them first. Nothing was merged.", { dir: root, files: few(open) }));
  // 2. A trial that touches neither the index nor the files. From the top folder: it names files relative to where it runs.
  const trial = await git(top.out.replace(/\n$/, ""), "merge-tree", "--write-tree", "-z", "--name-only", "--no-messages", "HEAD", branch);
  if (trial.code === 129) return no(tr("Merging from here needs git 2.38 or newer on that machine ({v}). Nothing was merged: merge {branch} by hand, or update git.", { v: (await git(root, "--version")).out.trim(), branch }));   // 129 = git does not know these options
  const [tree, ...files] = trial.out.split("\0").filter(Boolean);
  if (trial.code === 1 && /^[0-9a-f]{40,64}$/.test(tree || "")) return no(tr("{branch} conflicts with the folder in: {files}. Nothing in the folder was touched. The thread's work has to be brought up to date with the folder first (merge the folder's branch into {branch} there), then merge again.", { branch, files: few(files) }));   // code 1 without a tree is an error, e.g. no such branch
  if (trial.code !== 0) return no(tr("git could not merge {branch}: {said}", { branch, said: words(trial) }));
  // 3. The real one. If it fails all the same (a hook, local changes in the way, something that changed since), the folder stays as git left it.
  const m = await git(root, "merge", "--no-edit", branch);
  if (m.code === 0) return { ok: true, out: (m.out + m.err).trim() };
  return no(tr("git could not merge {branch}: {said}", { branch, said: words(m) }) + (has("MERGE_HEAD") ? " — " + tr("{dir} is now in the middle of a merge: finish it there (git commit) or abort it (git merge --abort).", { dir: root }) : ""));
}
