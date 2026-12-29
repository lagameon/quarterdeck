// Merging a session's branch into the folder it came from. The folder is the user's: whether the merge can work is found
// out before anything in it is touched, and nothing here ever aborts or resets, so nothing of theirs can be thrown away.
// What is checked: the folder is on a branch with nothing unfinished in it, the commit to merge fits without conflicts, no
// file outside git is where it would write, and branch and HEAD are still the same just before the merge. What remains, and
// is accepted: a file that appears in the folder in the instant between that last check and git's own merge.
// The messages reach the user: `tr` is the server's translation (their Chinese is in ZH, server.ts).
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

type Run = (cmd: string[], opts?: { timeoutMs?: number }) => Promise<{ code: number; out: string; err: string }>;
type Tr = (key: string, vars?: Record<string, unknown>) => string;

const few = (files: string[]) => files.slice(0, 5).join(", ") + (files.length > 5 ? ", …" : "");
const list = (z: string) => z.split("\0").filter(Boolean);
/** What already exists where `path` would be added: the path itself, or something other than a folder where it needs one.
 *  The disk answers, by its own rules for case and Unicode; names are never compared here. "" = nothing. */
function inTheWay(top: string, path: string): string {
  const parts = path.split("/"); let dir = "";
  for (const [i, part] of parts.entries()) {
    const at = dir ? `${dir}/${part}` : part; let st;
    try { st = lstatSync(join(top, at)); } catch (e: any) { return e?.code === "ENOENT" ? "" : at; }
    if (i === parts.length - 1 || !st.isDirectory()) return onDisk(top, dir, part, st);
    dir = at;
  }
  return "";
}
/** The same thing as its folder lists it, for the message: the entry that is this very file. */
function onDisk(top: string, dir: string, part: string, st: { dev: number; ino: number }): string {
  let name = part;
  try { const all = readdirSync(join(top, dir)); if (!all.includes(part)) name = all.find((n) => { const x = lstatSync(join(top, dir, n)); return x.ino === st.ino && x.dev === st.dev; }) ?? part; } catch {}
  return dir ? `${dir}/${name}` : name;
}
const words = (r: { code: number; out: string; err: string }) => (r.out + r.err).replace(/\0/g, " ").trim().split("\n").slice(0, 4).join(" · ").slice(0, 400) || `git: ${r.code}`;

export async function mergeBranch(run: Run, root: string, branch: string, tr: Tr, seen?: string): Promise<{ ok: boolean; out: string; tip?: string }> {
  const git = (dir: string, ...args: string[]) => run(["git", "-C", dir, ...args], { timeoutMs: 60000 });
  const no = (out: string) => ({ ok: false, out });
  const readable = tr("git could not read the state of {dir}. Nothing was merged.", { dir: root });
  const gd = await git(root, "rev-parse", "--absolute-git-dir"), td = await git(root, "rev-parse", "--show-toplevel"); if (gd.code !== 0 || td.code !== 0) return no(readable);
  const top = td.out.replace(/\n$/, ""), has = (f: string) => existsSync(join(gd.out.trim(), f));
  const where = async () => ({ on: (await git(root, "symbolic-ref", "-q", "HEAD")).out.trim().replace(/^refs\/heads\//, ""), head: (await git(root, "rev-parse", "-q", "--verify", "HEAD")).out.trim() });   // on "" = no branch
  /** Why nothing may be merged now, because the user is in the middle of something there ("" = go ahead). */
  const busy = async (): Promise<string> => {
    const marks: [string, string][] = [["MERGE_HEAD", tr("a merge")], ["rebase-merge", tr("a rebase")], ["rebase-apply", tr("a rebase")], ["CHERRY_PICK_HEAD", tr("a cherry-pick")], ["REVERT_HEAD", tr("a revert")], ["sequencer", tr("a cherry-pick or revert")]];
    const mark = marks.find(([f]) => has(f)); if (mark) return tr("{dir} is in the middle of {what}: finish or abort it there first. Nothing was merged.", { dir: root, what: mark[1] });
    const un = await git(root, "diff", "--name-only", "-z", "--diff-filter=U"); if (un.code !== 0) return readable;
    return un.out ? tr("{dir} has unresolved conflicts ({files}): resolve them first. Nothing was merged.", { dir: root, files: few(list(un.out)) }) : "";
  };
  // 1. Not while the user is in the middle of something. What is merged into what is settled here: a commit, not a name —
  // a tag may have the same name, and the branch may move on.
  const start = await where(); if (!start.head) return no(readable);
  const first = await busy(); if (first) return no(first);
  if (!start.on) return no(tr("{dir} is not on a branch (detached HEAD), so there is nothing to merge into: switch to a branch there first. Nothing was merged.", { dir: root }));
  const ref = await git(root, "rev-parse", "--verify", `refs/heads/${branch}^{commit}`), tip = ref.out.trim();
  if (ref.code !== 0) return no(tr("git could not merge {branch}: {said}", { branch, said: words(ref) }));
  // What is merged is what the user looked at: `seen` is the start of the commit's name that was on the page.
  if (seen !== undefined && !(/^[0-9a-f]{7,64}$/.test(seen) && tip.startsWith(seen))) return no(tr("{branch} has changed since it was shown (now {now}). Nothing was merged: look at it again.", { branch, now: tip.slice(0, 7) }));
  // 2. A trial that touches neither the index nor the files. From the top folder: it names files relative to where it runs.
  const trial = await git(top, "merge-tree", "--write-tree", "-z", "--name-only", "--no-messages", start.head, tip);
  if (trial.code === 129) return no(tr("Merging from here needs git 2.38 or newer on that machine ({v}). Nothing was merged: merge {branch} by hand, or update git.", { v: (await git(root, "--version")).out.trim(), branch }));   // 129 = git does not know these options
  const [tree = "", ...files] = list(trial.out);
  if (trial.code === 1 && /^[0-9a-f]{40,64}$/.test(tree)) return no(tr("{branch} conflicts with the folder in: {files}. Nothing in the folder was touched. The thread's work has to be brought up to date with the folder first (merge the folder's branch into {branch} there), then merge again.", { branch, files: few(files) }));   // code 1 without a tree is an error
  if (trial.code !== 0) return no(tr("git could not merge {branch}: {said}", { branch, said: words(trial) }));
  // git replaces an ignored file without a word when the merge brings one of that name (or a folder where the file is, or the other way round).
  const added = await git(top, "diff-tree", "-r", "--name-only", "-z", "--no-renames", "--diff-filter=A", start.head, tree); if (added.code !== 0) return no(readable);
  const met = [...new Set(list(added.out).map((f) => inTheWay(top, f)).filter(Boolean))];
  if (met.length) return no(tr("{branch} adds files where something already exists in {dir}, for example a file that is not in git (untracked or ignored): {files}. Merging could replace it. Move or rename it first, or merge by hand. Nothing was merged.", { branch, dir: root, files: few(met) }));
  // 3. The real one, if everything is still as it was when checked. The user's settings must not change what "merge" means:
  // the branch's mergeoptions are emptied and the options spelled out; without autostash git itself refuses when local changes are in the way.
  const again = await busy(); if (again) return no(again);
  const now = await where();
  if (now.on !== start.on || now.head !== start.head) return no(tr("{dir} changed while the merge was being checked. Nothing was merged: look at it and try again.", { dir: root }));
  const m = await git(root, "-c", `branch.${start.on}.mergeoptions=`, "merge", "--commit", "--no-edit", "--no-squash", "--no-autostash", "-s", "ort", "-m", `Merge branch '${branch}'`, tip);
  // 4. Merged is what the folder shows, not what the exit code says. Whatever is found is left as it is.
  const end = await where(), found: string[] = [];
  if (end.on !== start.on) found.push(tr("{dir} is now on {now}, not on {was}", { dir: root, now: end.on || tr("no branch"), was: start.on }));
  if (has("MERGE_HEAD")) found.push(tr("{dir} is now in the middle of a merge: finish it there (git commit) or abort it (git merge --abort).", { dir: root }));
  else if ((await git(root, "merge-base", "--is-ancestor", tip, "HEAD")).code !== 0) found.push(tr("{branch} is not part of what is checked out there", { branch }));
  if (!found.length) return { ok: true, out: (m.out + m.err).trim(), tip };
  return no([m.code === 0 ? tr("git reported no error, but {branch} is not merged as it should be. Everything was left as it is", { branch }) : tr("git could not merge {branch}: {said}", { branch, said: words(m) }), ...found].join(" — "));
}

/** A refused merge is kept with its thread until this says so: the branch has moved, or its commits are in the folder. `land`: what `/api/land` says now; without it nothing is known. */
export function refusalOver(refused: { head: string }, land: { ahead?: number; head?: string } | null | undefined): boolean {
  if (!land) return false; if (land.ahead === 0) return true;
  const a = refused.head, b = land.head || ""; return !!a && !!b && !a.startsWith(b) && !b.startsWith(a);      // git shortens a commit's name to as many digits as it needs that day
}
