import { closeSync, lstatSync, openSync, readlinkSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
/** Where a file really is: links are followed also when there is nothing at their end yet. Throws when that cannot be told. */
function behindLinks(path: string): string {
  for (let i = 0; i < 20; i++) {
    let link = false; try { link = lstatSync(path).isSymbolicLink(); } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
    if (!link) return path; path = resolve(realpathSync(dirname(path)), readlinkSync(path));
  }
  throw new Error("too many links");
}
/** Write a file as a whole: beside it first, then moved into place, so that a full disk leaves the old one. A link stays a link, what it leads to is
 *  written. The file beside it is made here and by nobody else ("wx"), and only what was made here is removed when something goes wrong. */
export function replaceFile(path: string, text: string, beside = "") {
  const target = behindLinks(path), own = beside || `${target}.${crypto.randomUUID()}.tmp`, fd = openSync(own, "wx", 0o600);
  try { try { writeFileSync(fd, text); } finally { closeSync(fd); } renameSync(own, target); } catch (e) { try { unlinkSync(own); } catch {} throw e; }
}
