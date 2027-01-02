// A file that a thread's report names, for the viewer: read where it lies, as it is now (a report keeps no snapshot). The caller names the report and the
// file's place in its list; the path comes from our own record (server.ts). What may be opened is what the shelf would take, and nothing more.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from "node:fs";
import { basename, extname, isAbsolute, join, sep } from "node:path";
import { PICTURE, isPicture } from "./reports";
import { ENDINGS, Refused, kindOf, readForShelf, safeName, type Kind } from "./shelf";

/** Why it is not shown, as a word the page makes a sentence of. */
export type Why = "gone" | "notfile" | "empty" | "large" | "kind";
export class NotShown extends Error { constructor(public why: Why, public status: number) { super({ gone: "The file is not there, or not there any more.", notfile: "It is not an ordinary file, or not any more.", empty: "The file is empty.", large: "The file is too large to be shown.", kind: "This kind of file is not shown, or its content is not what its name says." }[why]); } }
// Never opened, whatever is in them: what a browser would run, and what nobody can read as text.
const NEVER = new Set("html htm xhtml xht shtml mht mhtml svg svgz xml xsl xslt gif bmp tif tiff ico heic avif zip gz tgz bz2 xz zst 7z rar tar jar dmg pkg iso doc docx xls xlsx ppt pptx odt ods odp pages numbers key mp3 m4a wav ogg flac mp4 m4v mov mkv avi webm exe dll so dylib a o bin wasm class pyc db sqlite sqlite3 woff woff2 ttf otf".split(" "));
const ending = (rel: string) => /\.([^.\/]+)$/.exec(rel)?.[1]!.toLowerCase() || "";
/** A picture or a PDF by its name: then the content has to be that, too. */
const named = (rel: string) => { const k = Object.hasOwn(ENDINGS, ending(rel)) ? ENDINGS[ending(rel)] : ""; return !!k && k !== "text" && k !== "markdown"; };
/** The shelf's own test. Names it does not know (source code, JSON, CSV …) are taken for text, and the content has to be text. */
function kindHere(rel: string, b: Uint8Array): Kind {
  if (NEVER.has(ending(rel))) throw new NotShown("kind", 415);
  if (!b.length) throw new NotShown("empty", 415);
  try { return kindOf(named(rel) ? basename(rel) : "x.txt", b, true); } catch { throw new NotShown("kind", 415); }
}
/** The one place a file of a report can be at, for the list, the viewer and the small pictures alike: below the first folder that is there, through no link.
 *  Where a thread's working copy still is, the project folder is not asked: it may have another version. The folder has to be the one the report wrote
 *  down, by its real path: once it, or one above it, is a link, it is another folder. */
export function placeOf(dirs: string[], rel: string): string {
  if (!rel || isAbsolute(rel) || rel.includes("\0") || rel.split(/[\\/]/).some((p) => p === ".." || p === "." || p === "")) throw new NotShown("kind", 415);
  const dir = dirs.find((d) => d && lstatSync(d, { throwIfNoEntry: false })); if (!dir) throw new NotShown("gone", 404); let top = ""; try { top = realpathSync(dir); } catch {} if (top !== dir.replace(/(.)\/+$/, "$1")) throw new NotShown("notfile", 415); const parts = rel.split("/"); let at = top;      // (lstat: a link is neither a folder nor a file)
  parts.forEach((p, i) => {
    at = join(at, p); let s; try { s = lstatSync(at); } catch (e: any) { throw e?.code === "ENOENT" || e?.code === "ENOTDIR" ? new NotShown("gone", 404) : new NotShown("notfile", 415); }
    if (!(i < parts.length - 1 ? s.isDirectory() : s.isFile())) throw new NotShown("notfile", 415);
  });
  if (!realpathSync(at).startsWith(top.endsWith(sep) ? top : top + sep)) throw new NotShown("notfile", 415); return at;
}
export function readReportFile(dirs: string[], rel: string): { kind: Kind; name: string; bytes: Uint8Array } {
  if (NEVER.has(ending(rel))) throw new NotShown("kind", 415); const at = placeOf(dirs, rel);
  let bytes: Uint8Array; try { bytes = readForShelf(at).bytes; } catch (e) { throw e instanceof Refused && e.status === 413 ? new NotShown("large", 413) : new NotShown("notfile", 415); }
  const kind = kindHere(rel, bytes); let name = "file"; try { name = safeName(basename(rel)); } catch {} return { kind, name, bytes };
}
const HEAD = 64 * 1024;
/** Is it worth a link? By the name and the beginning; all of it is looked at when it is opened. One that is gone, or is no longer what it was, keeps its link: the viewer says so. */
export function worthALink(dirs: string[], rel: string): boolean {
  if (NEVER.has(ending(rel))) return false; if (named(rel)) return true; let fd = -1;
  try {
    fd = openSync(placeOf(dirs, rel), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); const size = fstatSync(fd).size, b = Buffer.alloc(Math.min(HEAD, size)); let n = readSync(fd, b, 0, b.length, 0);
    if (n < size) { for (let i = 0; i < 3 && n && (b[n - 1]! & 0xc0) === 0x80; i++) n--; if (n && b[n - 1]! >= 0xc0) n--; }      // not in the middle of a character
    kindHere(rel, b.subarray(0, n)); return true;
  } catch (e) { return e instanceof NotShown && e.why !== "kind"; } finally { if (fd >= 0) closeSync(fd); }
}
/** A small picture under the report (GIF and SVG too), or null. */
export function readPicture(dirs: string[], rel: string, max = 25 * 1024 * 1024): { type: string; data: Uint8Array } | null {
  if (!isPicture(rel)) return null; let fd = -1;
  try { fd = openSync(placeOf(dirs, rel), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); const st = fstatSync(fd); return st.isFile() && st.size <= max ? { type: PICTURE[extname(rel).toLowerCase()]!, data: readFileSync(fd) } : null; } catch { return null; } finally { if (fd >= 0) closeSync(fd); }
}
