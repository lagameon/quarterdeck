// Merging a session's branch into the folder it came from, without touching what the user was in the middle of there.
import { existsSync } from "node:fs";
import { join } from "node:path";

type Run = (cmd: string[], opts?: { timeoutMs?: number }) => Promise<{ code: number; out: string; err: string }>;

// What git leaves in its folder while an operation waits to be finished.
const MARKS: [string, string][] = [["MERGE_HEAD", "a merge"], ["rebase-merge", "a rebase"], ["rebase-apply", "a rebase"], ["CHERRY_PICK_HEAD", "a cherry-pick"], ["REVERT_HEAD", "a revert"], ["sequencer", "a cherry-pick or revert"]];

/** Why nothing may be merged into this folder now ("" = go ahead). */
export async function unfinished(run: Run, root: string): Promise<string> {
  const dir = await run(["git", "-C", root, "rev-parse", "--absolute-git-dir"], { timeoutMs: 15000 });
  const un = await run(["git", "-C", root, "diff", "--name-only", "--diff-filter=U"], { timeoutMs: 15000 });
  if (dir.code !== 0 || un.code !== 0) return `git could not read the state of ${root}: ${(dir.err + un.err).trim().slice(0, 300)}`;
  const mark = MARKS.find(([f]) => existsSync(join(dir.out.trim(), f)));
  if (mark) return `${root} is in the middle of ${mark[1]}: finish or abort it there first. Nothing was merged.`;
  const files = un.out.split("\n").filter(Boolean);
  return files.length ? `${root} has unresolved conflicts (${files.slice(0, 3).join(", ")}${files.length > 3 ? ", …" : ""}): resolve them first. Nothing was merged.` : "";
}

export async function mergeBranch(run: Run, root: string, branch: string): Promise<{ ok: boolean; out: string }> {
  const why = await unfinished(run, root); if (why) return { ok: false, out: why };
  const m = await run(["git", "-C", root, "merge", "--no-edit", branch], { timeoutMs: 60000 }), said = (m.out + m.err).trim();
  if (m.code === 0) return { ok: true, out: said };
  // Conflicts or local changes in the way: leave the folder as it was. Only a merge of this branch is ours to abort
  // (none was open before; without MERGE_HEAD, git refused to start and there is nothing to undo).
  if ((await run(["git", "-C", root, "merge-base", "--is-ancestor", "MERGE_HEAD", branch], { timeoutMs: 15000 })).code === 0) await run(["git", "-C", root, "merge", "--abort"], { timeoutMs: 15000 });
  return { ok: false, out: `git could not merge ${branch}: ${said.split("\n").slice(0, 4).join(" · ").slice(0, 400)}` };
}
