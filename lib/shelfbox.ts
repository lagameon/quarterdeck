// How a Codex session whose sandbox has no network hands over a file for the shelf: a folder of its own beside the letter box of lib/qdbox.ts, not a part
// of it, so that the letter box stays what it is (small requests about the project memory). Whoever can write in /tmp as this user can put something in.
// What can come of it is one snapshot in the name of a Codex session, or the end of one whose key is given; the server carries out nothing else from here.
// A request is one file: a line of JSON, then the bytes. It is moved into place by the sender and removed here before it is looked at.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { boxReady } from "./qdbox";
import { FILE_MAX } from "./shelf";

export const shelfBox = (box: string) => `${box}-shelf`;
export type Handed = { op: "show"; session: string; name: string; hours?: unknown; bytes: Uint8Array } | { op: "unshow"; id: string; key: string };
const NAME = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(show|tmp|answer)$/, HEAD_MAX = 4096, STALE_MS = 5 * 60_000;
export const handOver = (head: { op: string; session?: string; name?: string; hours?: string; id?: string; key?: string }, bytes: Uint8Array = new Uint8Array()) => Buffer.concat([Buffer.from(JSON.stringify(head) + "\n"), bytes]);
export function parseHanded(b: Buffer): Handed | null {
  const cut = b.subarray(0, HEAD_MAX).indexOf("\n"); let h: any; try { h = JSON.parse(b.subarray(0, cut).toString()); } catch { return null; } if (cut < 0) return null;
  if (h?.op === "show" && typeof h.session === "string" && typeof h.name === "string") return { op: "show", session: h.session, name: h.name, hours: h.hours, bytes: b.subarray(cut + 1) };
  return h?.op === "unshow" && typeof h.id === "string" && typeof h.key === "string" ? { op: "unshow", id: h.id, key: h.key } : null;
}
/** The next request, one at a time: no more than one file is ever in memory. null = nothing waits. `handed` null = not a request, or too large. */
export function takeHanded(dir: string, now = Date.now()): { id: string; handed: Handed | null } | null {
  if (!boxReady(dir)) return null;
  for (const f of readdirSync(dir)) {
    const m = NAME.exec(f), path = join(dir, f); if (!m) continue; let fd = -1;
    try {
      if (m[2] !== "show") { if (now - lstatSync(path).mtimeMs > STALE_MS) unlinkSync(path); continue; }          // nobody has come for the answer, or the sender was stopped
      fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); const st = fstatSync(fd), good = st.isFile() && st.nlink === 1 && st.size <= FILE_MAX + HEAD_MAX, b = good && now - st.mtimeMs <= STALE_MS ? readFileSync(fd) : null;
      unlinkSync(path); if (now - st.mtimeMs <= STALE_MS) return { id: m[1], handed: b && parseHanded(b) };       // older: qd has long said that nothing was kept
    } catch { if (fd < 0) try { if (lstatSync(path).isSymbolicLink()) unlinkSync(path); } catch {} } finally { if (fd >= 0) closeSync(fd); }
  }
  return null;
}
