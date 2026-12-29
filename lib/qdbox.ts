// A letter box for `scripts/qd` where it cannot reach this server: a Codex thread runs its commands in a sandbox without network, not even
// to this machine, but may write in /tmp. qd puts a request there as a file and waits for the answer beside it.
//
// Whoever can write in /tmp as this user can put something in, a sandboxed program above all, so the box must not be a way out of the sandbox: the caller
// (server.ts) carries out nothing from it but the memory commands of a thread. Here: only a folder of our own, only plain small files with the
// names qd gives them, and an answer never replaces or follows anything that is there already.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Ask = { project: string; as: string; argv: string[] };
const NAME = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(ask|answer)$/, MAX = 64 * 1024, STALE_MS = 5 * 60_000;
const uid = () => process.getuid?.() ?? -1;
export const boxPath = (port: number | string, base = "/tmp") => join(base, `quarterdeck-${uid()}-${port}`);

/** Is the folder there, a real one, ours, and closed to others? Both sides ask this before they touch anything in it. */
export function boxGood(dir: string): boolean { try { const s = lstatSync(dir); return s.isDirectory() && s.uid === uid() && (s.mode & 0o077) === 0; } catch { return false; } }
/** …made when it is missing. */
export function boxReady(dir: string): boolean {
  try { mkdirSync(dir, { mode: 0o700 }); } catch (e: any) { if (e?.code !== "EEXIST") return false; }
  return boxGood(dir);
}
/** An ask as it was sent, null for anything else. */
export function parseAsk(s: string): Ask | null {
  let d: any; try { d = JSON.parse(s); } catch { return null; }
  return d && typeof d.project === "string" && typeof d.as === "string" && Array.isArray(d.argv) && d.argv.every((x: unknown) => typeof x === "string") ? { project: d.project, as: d.as, argv: d.argv } : null;
}
/** Take what lies in the box: each request once, it is removed before it is carried out. */
export function takeAsks(dir: string, now = Date.now()): { id: string; ask: Ask | null }[] {
  if (!boxReady(dir)) return []; const out: { id: string; ask: Ask | null }[] = [];
  for (const f of readdirSync(dir)) {
    const m = NAME.exec(f), path = join(dir, f); if (!m) continue; let fd = -1;
    try {
      if (m[2] === "answer") { if (now - lstatSync(path).mtimeMs > STALE_MS) unlinkSync(path); continue; }       // nobody has come for it
      fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); const st = fstatSync(fd), good = st.isFile() && st.size <= MAX, s = good ? readFileSync(fd, "utf8") : "";
      unlinkSync(path); if (now - st.mtimeMs <= STALE_MS) out.push({ id: m[1], ask: parseAsk(s) });               // older: qd has long said that it was not saved
    } catch { if (fd < 0) try { if (lstatSync(path).isSymbolicLink()) unlinkSync(path); } catch {} } finally { if (fd >= 0) closeSync(fd); }
  }
  return out;
}
/** Written beside and moved into place, so that qd never reads half of it. */
export function putAnswer(dir: string, id: string, text: string) {
  if (!boxReady(dir)) return; const f = join(dir, `${id}.answer`); writeFileSync(f + ".new", text, { mode: 0o600, flag: "wx" }); renameSync(f + ".new", f);
}
