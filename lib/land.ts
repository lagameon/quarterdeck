// Merging a session's branch into the folder it came from, without touching what the user was in the middle of there.
// The messages reach the user: `tr` is the server's translation (their Chinese is in ZH, server.ts).
import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

type Run = (cmd: string[], opts?: { timeoutMs?: number; env?: Record<string, string> }) => Promise<{ code: number; out: string; err: string }>;
type Tr = (key: string, vars?: Record<string, unknown>) => string;

const git = (run: Run, root: string, ...args: string[]) => run(["git", "-C", root, ...args], { timeoutMs: 15000 });
const unmerged = async (run: Run, root: string) => { const r = await git(run, root, "diff", "--name-only", "-z", "--diff-filter=U"); return r.code === 0 ? r.out.split("\0").filter(Boolean) : null; };

/** Why nothing may be merged into this folder now ("" = go ahead). */
async function unfinished(run: Run, root: string, dir: string, tr: Tr): Promise<string> {
  const files = await unmerged(run, root);
  if (!dir || !files) return tr("git could not read the state of {dir}. Nothing was merged.", { dir: root });
  // What git leaves in its folder while an operation waits to be finished.
  const marks: [string, string][] = [["MERGE_HEAD", tr("a merge")], ["rebase-merge", tr("a rebase")], ["rebase-apply", tr("a rebase")], ["CHERRY_PICK_HEAD", tr("a cherry-pick")], ["REVERT_HEAD", tr("a revert")], ["sequencer", tr("a cherry-pick or revert")]];
  const mark = marks.find(([f]) => existsSync(join(dir, f)));
  if (mark) return tr("{dir} is in the middle of {what}: finish or abort it there first. Nothing was merged.", { dir: root, what: mark[1] });
  return files.length ? tr("{dir} has unresolved conflicts ({files}): resolve them first. Nothing was merged.", { dir: root, files: files.slice(0, 3).join(", ") + (files.length > 3 ? ", …" : "") }) : "";
}

/** Is the open merge the one our own command has just left, untouched since? Anything short of proof is a no: aborting
 *  a merge throws away what was resolved in it, and the user may have started or continued one at the same moment. */
async function oursUntouched(run: Run, root: string, dir: string, m: { code: number; out: string; err: string }): Promise<boolean> {
  // git says one of these only for a merge this very command started; with another one open it refuses with code 128.
  if (m.code !== 1 || !/^(Automatic merge failed; fix conflicts|Not committing merge; use 'git commit')/m.test(m.out + "\n" + m.err)) return false;
  try {
    // MERGE_MSG is the last thing git writes, with every conflict in it: one that is resolved by now, or a file changed later, is the user's work.
    const msg = join(dir, "MERGE_MSG"), listed = [...readFileSync(msg, "utf8").matchAll(/^[^\t\n]?\t(.+)$/gm)].map((x) => x[1]).sort();
    const open = await unmerged(run, root), top = (await git(run, root, "rev-parse", "--show-toplevel")).out.replace(/\n$/, "");
    if (!open || !top || open.sort().join("\0") !== listed.join("\0")) return false;
    const last = statSync(msg).mtimeMs;
    return open.every((f) => { try { return lstatSync(join(top, f)).mtimeMs <= last; } catch { return true; } });
  } catch { return false; }
}

export async function mergeBranch(run: Run, root: string, branch: string, tr: Tr): Promise<{ ok: boolean; out: string }> {
  const gd = await git(run, root, "rev-parse", "--absolute-git-dir"), dir = gd.code === 0 ? gd.out.trim() : "";
  const why = await unfinished(run, root, dir, tr); if (why) return { ok: false, out: why };
  const m = await run(["git", "-C", root, "merge", "--no-edit", branch], { timeoutMs: 60000, env: { LC_ALL: "C" } }), said = (m.out + m.err).trim();
  if (m.code === 0) return { ok: true, out: said };
  // Leave the folder as it was. No MERGE_HEAD: git did not start (e.g. local changes in the way), nothing to undo.
  let left = existsSync(join(dir, "MERGE_HEAD"));
  if (left && await oursUntouched(run, root, dir, m)) left = (await git(run, root, "merge", "--abort")).code !== 0;
  return { ok: false, out: tr("git could not merge {branch}: {said}", { branch, said: said.split("\n").slice(0, 4).join(" · ").slice(0, 400) })
    + (left ? " — " + tr("a merge is open in {dir}. It may be yours, so it was left as it is: finish or abort it there.", { dir: root }) : "") };
}
