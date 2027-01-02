// The shelf: single files that a session shows to the user for some hours (`qd show`, scripts/qd). What is kept is a snapshot of the bytes that
// were handed over; nothing here reads a path for a caller, except `readForShelf`, which runs in the caller's own process.
//
// One folder of ours (0700), one file per snapshot (0600): `<id>.shelf` is a line of JSON and then the bytes, so that one move into place makes the whole
// of it; `<id>.gone` says why one is not there any more; `<id>.tmp` is being written. The id finds a file, it allows nothing: who may ask is decided
// by the server before it gets here. Texts for a caller are English sentences (they are read by a model); none of them goes into the log.
import { createHash, timingSafeEqual } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, statfsSync, unlinkSync, writeFileSync } from "node:fs";
import { open, rename, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { boxReady } from "./qdbox";

const MIB = 1024 ** 2, GIB = 1024 ** 3, HOUR = 3600_000;
export const FILE_MAX = 10 * MIB, TOTAL_MAX = 100 * MIB, COUNT_MAX = 50, HOURS = 24, HOURS_MAX = 7 * 24, FREE_MIN = 5 * GIB, FREE_PART = 0.05;
const HEAD_MAX = 2048, GONE_MS = 30 * 24 * HOUR, GONE_MAX = 500;

/** A refusal, as a sentence for the caller. */
export class Refused extends Error { constructor(why: string, public status = 400) { super(why); } }

// ── kinds: the name and the content have to say the same ──
export type Kind = "png" | "jpeg" | "webp" | "pdf" | "text" | "markdown";
const TYPES: Record<Kind, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", pdf: "application/pdf", text: "text/plain; charset=utf-8", markdown: "text/plain; charset=utf-8" };
export const ENDINGS: Record<string, Kind> = { png: "png", jpg: "jpeg", jpeg: "jpeg", webp: "webp", pdf: "pdf", txt: "text", text: "text", log: "text", md: "markdown", markdown: "markdown" };
const ONLY = "Only PNG, JPEG, WebP, PDF, plain text (.txt, .log) and Markdown (.md) can be shown.";
/** The kind of a binary file by its first bytes; "" = none of ours. */
function signature(b: Uint8Array): Kind | "" {
  const at = (i: number, s: string) => s.length + i <= b.length && [...s].every((c, j) => b[i + j] === c.charCodeAt(0));
  if (at(0, "\x89PNG\r\n\x1a\n") && at(12, "IHDR")) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (at(0, "RIFF") && at(8, "WEBP")) return "webp";
  return at(0, "%PDF-") ? "pdf" : "";
}
/** Does a text begin as a web page, a drawing, XML or a script does? (Markdown may hold HTML, so only the beginning counts.) */
function isCode(s: string, scripts = false): boolean {
  let x = s.replace(/^\uFEFF/, ""); if (x.startsWith("#!")) return !scripts;
  for (x = x.trimStart(); x.startsWith("<!--"); ) { const end = x.indexOf("-->"); if (end < 0) return false; x = x.slice(end + 3).trimStart(); }
  return /^<(!doctype|html|head|body|title|meta|link|base|style|script|iframe|object|embed|svg|math|\?)(?![\w-])/i.test(x) || /^<\?/.test(x);
}
/** What this is, by name and content together; anything else is refused. `scripts`: what begins with "#!" is text, too (a report's files; the shelf itself refuses it). */
export function kindOf(name: string, b: Uint8Array, scripts = false): Kind {
  const end = /\.([^.]+)$/.exec(name)?.[1].toLowerCase() || "", want = Object.hasOwn(ENDINGS, end) ? ENDINGS[end] : null, is = signature(b);
  if (!b.length) throw new Refused("The file is empty.");
  if (!want) throw new Refused(`${ONLY} The name of this one ends in ${end ? `.${end.slice(0, 12)}` : "nothing"}.`, 415);
  if (want !== "text" && want !== "markdown") { if (is !== want) throw new Refused(`${ONLY} The name of this one says ${want.toUpperCase()}, its content does not.`, 415); return want; }
  if (is) throw new Refused(`${ONLY} The name of this one says text, its content is ${is.toUpperCase()}.`, 415);
  let s: string; try { s = new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { throw new Refused(`${ONLY} The name of this one says text, but it is not text in UTF-8.`, 415); }
  if (/[\0-\x07\x0b\x0e-\x1a\x1c-\x1f]/.test(s)) throw new Refused(`${ONLY} The name of this one says text, but it holds bytes that no text has.`, 415);
  if (isCode(s, scripts)) throw new Refused(`${ONLY} This one is a web page, a drawing in SVG, XML or a script, whatever its name says.`, 415);
  return want;
}
/** A name as it may be shown and sent: one line, nothing invisible, no folder. */
export function safeName(name: string): string {
  if (/[\/\\\0]/.test(name) || /^\.{0,2}$/.test(name)) throw new Refused("A name is expected, not a path.");
  const s = name.normalize("NFC").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").trim(), end = /\.[^.]{1,10}$/.exec(s)?.[0] || "", all = [...s]; if (!s || s === end) throw new Refused("The file has no usable name.");
  return all.length > 100 ? all.slice(0, 100 - end.length).join("") + end : s;
}
/** With what a snapshot is sent: one fixed type per kind, and nothing in it may run, whatever it is. A PDF is saved when its address is opened by itself:
 *  under `sandbox` a browser does not draw it (the viewer does). */
export function shelfHeaders(kind: Kind, name: string, size: number): Record<string, string> {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, "_"), star = encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return lockedHeaders(TYPES[kind], `${kind === "pdf" ? "attachment" : "inline"}; filename="${plain}"; filename*=UTF-8''${star}`, size);
}
const lockedHeaders = (type: string, disposition: string, size: number) => ({ "content-type": type, "content-length": String(size), "content-disposition": disposition, "x-content-type-options": "nosniff", "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox", "cross-origin-resource-policy": "same-origin", "referrer-policy": "no-referrer" });
/** The same for a file that comes from another machine: not what that machine says, but what we would have said. null = not a file of a shelf. */
export function relayedHeaders(h: Headers, size: number): Record<string, string> | null {
  const type = h.get("content-type") || "", d = h.get("content-disposition") || ""; if (!Object.values(TYPES).includes(type)) return null;
  return lockedHeaders(type, /^(inline|attachment); filename="[ !#$&-\[\]-~]*"; filename\*=UTF-8''[\w.~!%-]*$/.test(d) ? d : "attachment", size);
}

/** Is a file from another machine what its type says? The hub looks for itself: a page that is called a picture there is not handed on. */
export function isSent(type: string, b: Uint8Array, scripts = false): boolean {
  const kind = (Object.keys(TYPES) as Kind[]).find((k) => TYPES[k] === type); if (!kind) return false; try { return kindOf(`x.${kind === "markdown" ? "md" : kind === "text" ? "txt" : kind}`, b, scripts) === kind; } catch { return false; }
}

// ── reading ──
/** At most `max` bytes of a stream; more is an error, and nothing more is read. */
export async function readUpTo(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []; let n = 0; if (!body) return new Uint8Array();
  for (const r = body.getReader(); ; ) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > max) { r.cancel().catch(() => {}); throw new Refused(tooLarge, 413); } parts.push(value); }
  return Buffer.concat(parts);
}
const tooLarge = `The file is too large: at most ${FILE_MAX / MIB} MiB can be shown.`;
/** In the caller's process: the chosen file itself, never what a link leads to, never a folder or a device. */
export function readForShelf(path: string): { name: string; bytes: Uint8Array } {
  const code = (e: any) => new Refused(e?.code === "ENOENT" ? "There is no such file." : `The file cannot be read (${e?.code || "unknown error"}).`);
  const plain = (s: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }) => { if (s.isSymbolicLink()) throw new Refused("This is a link. Name the file itself."); if (s.isDirectory()) throw new Refused("This is a folder. One file can be shown, not a folder."); if (!s.isFile()) throw new Refused("This is not an ordinary file."); };
  let st; try { st = lstatSync(path); } catch (e) { throw code(e); } plain(st);
  let fd = -1; try {
    try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e: any) { throw e?.code === "ELOOP" ? new Refused("This is a link. Name the file itself.") : code(e); }
    const s = fstatSync(fd); plain(s); if (s.size > FILE_MAX) throw new Refused(tooLarge, 413);
    const b = Buffer.alloc(s.size + 1); let n = 0; for (let k; n < b.length && (k = readSync(fd, b, n, b.length - n, n)) > 0; ) n += k;
    if (n !== s.size) throw new Refused("The file changed while it was read. Try again when it is finished."); return { name: basename(path), bytes: b.subarray(0, n) };
  } finally { if (fd >= 0) closeSync(fd); }
}
/** --hours: how long, in hours; anything but a number in range is refused, not corrected. */
export function hoursOf(x: unknown): number {
  const h = x === undefined || x === null || x === "" ? HOURS : Number(x); if (!(h > 0 && h <= HOURS_MAX)) throw new Refused(`--hours takes a number above 0 and up to ${HOURS_MAX} (7 days).`); return h;
}

// ── the folder ──
export type Snapshot = { id: string; name: string; kind: Kind; size: number; session: string; at: number; until: number; back: string };      // back: hash of the key it can be taken back with
export type Gone = { id: string; shown: number; why: "expired" | "taken back"; session: string; kind: Kind; size: number; at: number };
type Disk = { free: number; total: number };
/** Of the volume the folder itself is on, whatever that is: asked of the folder, not of the home folder. "free" is what we may use, "total" that and what is used (as `df` counts). */
const volumeOf = (dir: string): Disk => { const s = statfsSync(dir); return { free: s.bavail * s.bsize, total: (s.blocks - s.bfree + s.bavail) * s.bsize }; };
const hash = (key: string) => createHash("sha256").update(key).digest("hex");
const ID = /^[0-9a-f]{32}$/, OURS = /^([0-9a-f]{32})\.(shelf|gone|tmp)$/;
export class Shelf {
  /** Goes up with every change, so that whoever follows a session need not look at the disk again and again. */
  rev = 1; private told: { rev: number; by: Map<string, { id: string; at: number }[]>; live: { session: string; id: string; until: number }[] } = { rev: 0, by: new Map(), live: [] };
  private writing = new Map<string, number>();                     // id → bytes set aside for it
  constructor(public dir: string, private now: () => number = Date.now, private disk: (dir: string) => Disk = volumeOf) {}
  private path = (id: string, end: "shelf" | "gone" | "tmp") => join(this.dir, `${id}.${end}`);
  /** What is there under our names. Throws when the folder is not ours alone: then nothing is written, read or removed. */
  private list(): { id: string; end: string; size: number; mtime: number }[] {
    if (!boxReady(this.dir)) throw new Refused("The folder for shown files is not a folder of Quarterdeck alone. Nothing was kept.", 500);
    return readdirSync(this.dir).flatMap((f) => { const m = OURS.exec(f); if (!m) return []; try { const s = lstatSync(join(this.dir, f)); return [{ id: m[1], end: m[2], size: s.size, mtime: s.mtimeMs }]; } catch { return []; } });
  }
  /** Set room aside, all in one go (nothing is awaited), so that two at once cannot both take the last of it. */
  private reserve(id: string, size: number) {
    this.sweep(); const kept = this.list().filter((f) => f.end === "shelf" && !this.writing.has(f.id)), sum = (a: number[]) => a.reduce((x, y) => x + y, 0), coming = sum([...this.writing.values()]), need = size + HEAD_MAX;
    if (kept.length + this.writing.size >= COUNT_MAX) throw new Refused(`${COUNT_MAX} files are shown on this machine already. Take one back (qd unshow), or wait until one expires.`, 507);
    if (sum(kept.map((f) => f.size)) + coming + need > TOTAL_MAX) throw new Refused(`The files shown on this machine would be more than ${TOTAL_MAX / MIB} MiB together. Take one back (qd unshow), or wait until one expires.`, 507);
    const d = this.disk(this.dir), left = d.free - coming - need, gib = (n: number) => (n / GIB).toFixed(1);
    if (!(left >= FREE_MIN && left >= d.total * FREE_PART)) throw new Refused(`There is too little room on the disk of this machine: ${gib(d.free)} GiB of ${gib(d.total)} GiB are free (${((100 * d.free) / d.total).toFixed(1)}%), and ${FREE_MIN / GIB} GiB and ${FREE_PART * 100}% have to stay free. Nothing was kept.`, 507);
    this.writing.set(id, need);
  }
  /** Keep a snapshot. `read` gives the bytes once there is room for them. It returns when the file is on the disk, under its name. */
  async put(o: { name: string; session: string; hours?: unknown; size: number }, read: () => Promise<Uint8Array>): Promise<Snapshot & { key: string }> {
    const name = safeName(o.name), hours = hoursOf(o.hours), size = o.size; if (!(Number.isInteger(size) && size >= 0)) throw new Refused("The size of the file is not known.", 411); if (size > FILE_MAX) throw new Refused(tooLarge, 413);
    const random = () => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex"), id = random(), key = random(); this.reserve(id, size);
    const tmp = this.path(id, "tmp"); let mine = false;
    try {
      const bytes = await read(); if (bytes.length !== size) throw new Refused("The file did not arrive whole. Nothing was kept.");
      const kind = kindOf(name, bytes), at = this.now(), snap: Snapshot = { id, name, kind, size, session: o.session, at, until: at + hours * HOUR, back: hash(key) }, head = Buffer.from(JSON.stringify(snap) + "\n"); if (head.length > HEAD_MAX) throw new Refused("The name is too long.");
      const f = await open(tmp, "wx", 0o600); mine = true; try { await f.writeFile(head); await f.writeFile(bytes); await f.sync(); } finally { await f.close(); }
      await rename(tmp, this.path(id, "shelf")); mine = false; this.writing.delete(id); this.rev++; return { ...snap, key };
    } finally { if (mine) await unlink(tmp).catch(() => {}); this.writing.delete(id); }
  }
  /** One snapshot as it is now: itself, why it is gone, or null = there is none (and never was one, or that is too long ago). */
  find(id: string): { snap: Snapshot; bytes: () => Uint8Array } | { gone: Gone } | null {
    if (!ID.test(id) || !boxReady(this.dir)) return null; const r = this.open(id);
    if (!r) { try { const g = JSON.parse(readFileSync(this.path(id, "gone"), "utf8")); return g?.id === id ? { gone: g } : null; } catch { return null; } }
    return r.snap.until > this.now() ? r : { gone: this.end(r.snap, "expired") };
  }
  private open(id: string): { snap: Snapshot; bytes: () => Uint8Array } | null {
    let b: Buffer, fd = -1; try { fd = openSync(this.path(id, "shelf"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return null; }
    try {
      const st = fstatSync(fd); if (!st.isFile()) return null; b = Buffer.alloc(Math.min(HEAD_MAX, st.size)); readSync(fd, b, 0, b.length, 0);
      const cut = b.indexOf("\n"); if (cut < 0) return null; let s: any; try { s = JSON.parse(b.subarray(0, cut).toString()); } catch { return null; }
      if (s?.id !== id || !Object.hasOwn(TYPES, s.kind) || typeof s.name !== "string" || typeof s.session !== "string" || !/^[0-9a-f]{64}$/.test(s.back) || s.size !== st.size - cut - 1 || !(s.until <= s.at + HOURS_MAX * HOUR)) return null;
      return { snap: s, bytes: () => { const all = readFileSync(this.path(id, "shelf")); if (all.length !== st.size) throw new Error("changed"); return all.subarray(cut + 1); } };
    } finally { closeSync(fd); }
  }
  /** Remove the bytes; a note without the name stays for some weeks, so that the card can say what became of it. */
  private end(s: Snapshot, why: Gone["why"]): Gone {
    const g: Gone = { id: s.id, shown: s.at, why, session: s.session, kind: s.kind, size: s.size, at: this.now() }; try { unlinkSync(this.path(s.id, "shelf")); } catch (e: any) { if (e?.code !== "ENOENT" && why !== "expired") throw e; }
    try { writeFileSync(this.path(s.id, "gone"), JSON.stringify(g), { mode: 0o600, flag: "wx" }); } catch {} this.rev++; return g;
  }
  /** What a session has shown and when, also what is over: its cards are drawn from this, whatever became of the words the command printed. */
  of(session: string): { id: string; at: number }[] { return this.known().by.get(session) || []; }
  /** The files that can be opened now, by session: for the lists, and for the line above the message box. */
  openNow(): Record<string, string[]> {
    const out: Record<string, string[]> = Object.create(null), now = this.now(); for (const x of this.known().live) if (x.until > now) (out[x.session] ||= []).push(x.id); return out;
  }
  private known() {
    if (this.told.rev !== this.rev) {
      const by: typeof this.told.by = new Map(), live: (typeof this.told.live[number] & { at: number })[] = [], rev = this.rev, add = (s: string, id: string, at: unknown) => { if (typeof at === "number") by.set(s, [...(by.get(s) || []), { id, at }]); };
      if (existsSync(this.dir)) for (const f of this.list()) {
        if (f.end === "shelf" && !this.writing.has(f.id)) { const r = this.open(f.id); if (r) { add(r.snap.session, f.id, r.snap.at); live.push({ session: r.snap.session, id: f.id, until: r.snap.until, at: r.snap.at }); } }
        else if (f.end === "gone") try { const g = JSON.parse(readFileSync(this.path(f.id, "gone"), "utf8")); add(g.session, f.id, g.shown); } catch {}
      }
      for (const l of by.values()) l.sort((a, b) => a.at - b.at); this.told = { rev, by, live: live.sort((a, b) => a.at - b.at) };
    }
    return this.told;
  }
  /** Before its time: with the key that whoever showed it was given, or (null) for the user, whose page needs none. */
  takeBack(id: string, key: string | null): Gone {
    const r = this.find(id); if (!r) throw new Refused("There is no such file.", 404);
    if (key !== null && "snap" in r && !timingSafeEqual(Buffer.from(hash(key)), Buffer.from(r.snap.back))) throw new Refused("This is not the key it can be taken back with. Nothing was changed.", 403);
    if ("gone" in r) throw new Refused(r.gone.why === "expired" ? "It has expired already." : "It was taken back already.", 410); return this.end(r.snap, "taken back");
  }
  /** At the start and from time to time: what has expired, and what a crash left. Only files with our names in our folder. */
  sweep(): number {
    let n = 0; const files = this.list(), now = this.now(), rm = (id: string, end: "gone" | "tmp" | "shelf") => { try { unlinkSync(this.path(id, end)); n++; } catch {} };
    for (const f of files) {
      if (f.end === "tmp") { if (!this.writing.has(f.id)) rm(f.id, "tmp"); continue; } if (f.end !== "shelf" || this.writing.has(f.id)) continue;
      const r = this.open(f.id); if (r ? r.snap.until <= now : now - f.mtime > HOURS_MAX * HOUR) { if (r) { this.end(r.snap, "expired"); n++; } else { rm(f.id, "shelf"); this.rev++; } }      // one that cannot be read has no date: it goes when no file could be valid any more
    }
    files.filter((f) => f.end === "gone").sort((a, b) => b.mtime - a.mtime).forEach((f, i) => { if (i >= GONE_MAX || now - f.mtime > GONE_MS) rm(f.id, "gone"); });
    return n;
  }
}
