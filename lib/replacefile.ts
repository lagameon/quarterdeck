import { closeSync, openSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
/** Write a file as a whole: beside it first, then moved into place, so that a full disk leaves the old one. The file beside it is made here
 *  and by nobody else ("wx"), and only what was made here is removed when something goes wrong. */
export function replaceFile(path: string, text: string, beside = `${path}.${crypto.randomUUID()}.tmp`) {
  const fd = openSync(beside, "wx", 0o600);
  try { try { writeFileSync(fd, text); } finally { closeSync(fd); } renameSync(beside, path); } catch (e) { try { unlinkSync(beside); } catch {} throw e; }
}
