// Reports of a project's threads: what one holds, how it is kept on disk, what the coordinator is sent of it, and when it
// counts as delivered. No server here, so that every rule can be tested; server.ts ("coordinated projects") does the rest.
//
// A report is written to disk in full before anything is sent, one JSON file each: <data dir>/reports/<project>/<number>.json.
import { constants, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { extname, isAbsolute, join, sep } from "node:path";

export type Block = { result: string; needs: string[]; unverified: string[] };
export type Review = { of: string; verdict: "OK" | "PROBLEMS"; first: string };
export type Report = {
  project: string; n: number; thread: string; agent: "claude" | "codex"; node: string; at: number;
  state: "idle" | "asking" | "gone";                                        // what the thread did that caused it
  text: string; msg: string;                                                // its last message, whole · that message's mark (msgMark)
  needs?: string;                                                            // asking: the question
  branch?: string; head?: string; stat?: string;                            // the thread's branch, when it has one
  dir?: string; root?: string;                                              // its working copy · the project folder on its machine
  files: string[];                                                          // added or changed, relative to dir
  use?: { today?: number; week?: number; context?: number; total?: number }; // tokens: Claude Code by day and week, Codex in all
  user?: string[];                                                          // what the user wrote to the thread directly since its previous report
  block: Block | null; review?: Review;
  delivery: { state: "waiting" | "sent" | "delivered" | "failed"; tries: number; sentAt?: number; at?: number; via?: "message" | "typed"; to?: string; from?: number; why?: string };
};

// ───────────────────────────── the opening block of a final message ─────────────────────────────
/** Asked of every thread, reviewer and handed-over thread (lib/projects.ts). */
export const OPENING = `Begin your final message with exactly these three labelled lines, together at most 600 characters, and only then the details:
RESULT: one sentence — what came out of it
NEEDS THE USER: a numbered list of the decisions only the user can take, each understandable by itself, or "nothing"
NOT VERIFIED: what you did not check yourself, or "nothing"
The user is shown these lines directly, without the rest.`;

const LABELS: [keyof Block, RegExp][] = [["result", /^(?:RESULT|结果)$/i], ["needs", /^(?:NEEDS THE USER|需要(?:创始人|用户)决定)$/i], ["unverified", /^(?:NOT VERIFIED|没验证|未验证)$/i]];
const NOTHING = /^(?:nothing|none|n\/a|no|-|—|无|没有|暂无)(?:\s*[.。])?$/i;
const bare = (s: string) => s.replace(/\*\*|__|`(?=\s*$)/g, "").trim();
/** "**RESULT:** done" → ["result", "done"]; null when the line does not begin with one of the labels and a colon. */
function labelled(line: string): [keyof Block, string] | null {
  const m = /^[\s>#*_•-]*([\p{L} ]{2,20}?)[\s*_]*[:：][\s*_]*(.*)$/u.exec(line); if (!m) return null;
  const hit = LABELS.find(([, re]) => re.test(m[1].trim())); return hit ? [hit[0], m[2]] : null;
}
/** The items of a list, however it is written: "1. a 2. b", one per line, with bullets, or "a; b". "nothing" = none. */
export function listOf(raw: string): string[] {
  const text = raw.trim(); if (!text || NOTHING.test(bare(text))) return [];
  // numbers count only while they go 1, 2, 3 …: "takes 2. 5 s" is not a second item
  const cuts: [number, number][] = []; for (const m of text.matchAll(/(^|\s|[;；。？?！!，,])[(（]?(\d{1,2})[.)、．）](?!\d)\s*/g)) if (Number(m[2]) === cuts.length + 1) cuts.push([m.index! + m[1].length, m.index! + m[0].length]);
  let items: string[];
  if (cuts.length && !text.slice(0, cuts[0][0]).trim()) items = cuts.map(([, from], i) => text.slice(from, cuts[i + 1]?.[0] ?? text.length));
  else if (/\n/.test(text)) items = text.split("\n").map((l) => l.replace(/^\s*[-*•]\s+/, ""));
  else items = text.split(/[;；]\s*/);
  return items.map((x) => bare(x.replace(/\s*\n\s*/g, " ")).replace(/[;；]$/, "")).filter((x) => x && !NOTHING.test(x));
}
/** The three lines a final message is asked to begin with, tolerantly read; null when it does not begin with them. `end`: where the details start. */
export function parseBlock(text: string): (Block & { end: number }) | null {
  const lines = String(text || "").split("\n"); const got: Partial<Record<keyof Block, string[]>> = {}; let on: keyof Block | null = null, pos = 0, end = 0, blank = false, before = 0;
  for (const l of lines) {
    const next = pos + l.length + 1, lab = labelled(l);
    if (lab && !got[lab[0]]) { on = lab[0]; got[on] = [lab[1]]; end = next; blank = false; }
    else if (!on) { if (l.trim() && ++before > 3) return null; }            // a word of greeting before it is forgiven, a report without it is not searched
    else if (!l.trim()) blank = true;
    else {
      const item = /^\s*(?:[-*•]|[(（]?\d{1,2}[.)、．）])\s*\S/.test(l);
      if (/^\s*(?:#|---|```)/.test(l) || (blank && (!item || Object.keys(got).length === 3)) || (!item && on === "unverified" && got[on]!.some((x) => x.trim()))) { if (Object.keys(got).length === 3) break; on = null; before = 4; pos = next; continue; }
      got[on]!.push(l); end = next; blank = false;
    }
    pos = next;
  }
  if (!got.result) return null;
  return { result: bare(got.result.join(" ")), needs: listOf((got.needs || []).join("\n")), unverified: listOf((got.unverified || []).join("\n")), end: Math.min(end, text.length) };
}
/** A reviewer's verdict: "REVIEW of NAME: OK" or "…: PROBLEMS" near the beginning, and the first finding of the list. */
export function parseReview(text: string): Review | null {
  const m = /REVIEW of ([^\s:：]+)\s*[:：][\s*_]*(OK|PROBLEMS)\b/.exec(String(text || "").slice(0, 2000)); if (!m) return null;
  const rest = text.slice(Math.max(parseBlock(text)?.end || 0, m.index + m[0].length));
  const f = m[2] === "PROBLEMS" ? /^\s*(?:[-*•]|\d{1,2}[.)])\s+(\S.*)$/m.exec(rest) : null;
  return { of: m[1], verdict: m[2] as Review["verdict"], first: f ? bare(f[1]).slice(0, 400) : "" };
}

// ───────────────────────────── when a thread has finished ─────────────────────────────
/** How long a thread must stay as it is before that is believed. Claude Code: the moment between the end of a background
 *  command and the turn it starts was under a second, five give the record time as well. Codex: of 275 recorded turns that were
 *  followed by another, no person was quicker than five seconds, and Codex went on by itself twice: at once, and after 69 s — twenty
 *  seconds cover the first; waiting for the second would delay every report by more than a minute. */
export const settleMs = (agent: string, state: string) => (state !== "idle" ? 2500 : agent === "codex" ? 20_000 : 5000);
const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + "." + s.length; };
/** A message's mark: its id in the record, and its content for machines whose Quarterdeck does not send the id yet. "" = no message. */
export const msgMark = (m: { id?: string; text: string } | null | undefined) => (m && m.text.trim() ? `${m.id || ""}#${hash(m.text)}` : "");
export function sameMessage(a: string, b: string): boolean {
  const [ia, ha] = a.split("#"), [ib, hb] = b.split("#"); return ia && ib ? ia === ib : ha === hb;
}
/** Is this message something to report? Not when there is none, and not when it was reported already. */
export const isNews = (mark: string, reported: string | undefined) => !!mark && !(reported && sameMessage(mark, reported));

// ───────────────────────────── what the coordinator is sent ─────────────────────────────
export const REPORT_LIMIT_DEFAULT = 8000;
/** The beginning and the end, and between them a line that says what is missing and how to get it. Whole when it fits. */
export function cutMiddle(text: string, limit: number, how: string): string {
  if (text.length <= limit) return text;
  let a = Math.ceil(limit * 0.55), b = text.length - (limit - a);
  if (/[\ud800-\udbff]/.test(text[a - 1])) a--; if (/[\udc00-\udfff]/.test(text[b])) b++;         // never half a character
  return `${text.slice(0, a)}\n\n[… ${b - a} characters left out here. To read all of it: ${how} …]\n\n${text.slice(b)}`;
}
const one = (s: string) => s.replace(/\s+/g, " ").trim();
/** `qd`: the command prefix the coordinator uses. The first line is what public/pjtext.js and reportIn() recognise. */
export function reportText(r: Report, limit = REPORT_LIMIT_DEFAULT, qd = "qd"): string {
  const who = `[report from thread ${r.thread} (${r.agent})]`, no = `(report #${r.n})`;
  const user = r.user?.length ? `\n\nThe user wrote to this thread directly: ${r.user.map((u) => JSON.stringify(cutMiddle(u, 1000, `look into thread ${r.thread}`))).join(" · ")}` : "";
  if (r.state === "asking") return `${who} It is waiting for the user at a question in its own view${r.needs ? `: ${one(r.needs).slice(0, 300)}` : ""}. This is for your information — the user answers it. ${no}${user}`;
  if (r.state === "gone") return `${who} Its session has been closed. ${no}${user}`;
  const files = r.files.length ? `\n\nFiles it added or changed (${r.files.length}): ${r.files.slice(0, 20).map(one).join(", ")}${r.files.length > 20 ? `, +${r.files.length - 20} more` : ""}` : "";
  return `${who} It has stopped. Its last message: ${no}\n${cutMiddle(r.text, limit, `${qd} report ${r.thread} ${r.n}`)}${files}${user}`;
}

// ───────────────────────────── delivery ─────────────────────────────
/** Which report a line of the coordinator's transcript shows, and whether it has been read ("read") or lies in the queue ("queued").
 *  Only a message that IS a report counts: one that quotes a report, or a tool's output with one in it, does not. */
export function reportIn(line: string): { n: number; how: "read" | "queued" } | null {
  if (!line.includes("[report from thread ")) return null;
  let d: any; try { d = JSON.parse(line); } catch { return null; }
  if (d.isSidechain) return null;
  const texts: unknown[] = d.type === "queue-operation" && d.operation === "enqueue" ? [d.content] : d.type === "attachment" && d.attachment?.type === "queued_command" ? (Array.isArray(d.attachment.prompt) ? d.attachment.prompt.map((b: any) => b?.text) : [d.attachment.prompt])
    : d.type === "user" ? (typeof d.message?.content === "string" ? [d.message.content] : (Array.isArray(d.message?.content) ? d.message.content : []).filter((b: any) => b?.type === "text").map((b: any) => b.text)) : [];
  for (const t of texts) {
    const m = /^\[report from thread \S+ \((?:claude|codex)\)\] [^\n]*\(report #(\d+)\)/.exec(unwrap(String(t ?? "")));
    if (m) return { n: Number(m[1]), how: d.type === "queue-operation" ? "queued" : "read" };
  }
  return null;
}
/** A message without what Claude Code puts around it: a message from another session, or a paste. */
export function unwrap(t: string): string {
  return t.replace(/^\s*(?:Another Claude session sent a message[^\n]*\n)?\s*<cross-session-message\b[^>]*>\n?/, "").replace(/^\s*<pasted_content(?: id="[^"]*")?>\n?/, "").trimStart();
}
export const MAX_TRIES = 5;
/** What to do with the report whose turn it is. `clear`: no menu is open at the coordinator (and, for typing, its input box is empty). */
export function deliveryStep(d: Report["delivery"], o: { now: number; seen: "read" | "queued" | ""; clear: boolean; busy: boolean }): "send" | "wait" | "delivered" | "failed" {
  if (o.seen === "read") return "delivered";
  if (d.state === "sent") {
    const quiet = o.now - (d.sentAt || 0);
    if (o.seen === "queued" && (o.busy || !o.clear || quiet < 60_000)) return "wait";           // it has it, and reads it between two steps
    if (quiet < 15_000 * Math.max(1, d.tries)) return "wait";
    if (!o.clear) return "wait";
    if (d.tries >= MAX_TRIES) return "failed";
  }
  return o.clear ? "send" : "wait";
}

// ───────────────────────────── on disk ─────────────────────────────
export class Ledger {
  private mem = new Map<string, Report[]>(); private top = new Map<string, number>();
  constructor(private dir: string) {}
  private at(project: string) { if (!/^[\w-]{1,40}$/.test(project)) throw new Error("bad project id"); return join(this.dir, project); }
  /** All reports of a project, oldest first. */
  all(project: string): Report[] {
    const had = this.mem.get(project); if (had) return had;
    const out: Report[] = [], dir = this.at(project); let top = 0, names: string[] = []; try { names = readdirSync(dir); } catch {}
    for (const f of names) {
      const n = Number(/^(\d+)\.json$/.exec(f)?.[1] || 0); if (!n) continue; top = Math.max(top, n);   // a number is used once, also when its file cannot be read
      try { const r = JSON.parse(readFileSync(join(this.at(project), f), "utf8")); if (r?.n === n && r.delivery) out.push(r); } catch (e: any) { console.warn(`[project] report ${project}/${f} cannot be read: ${e?.message || e}`); }
    }
    out.sort((a, b) => a.n - b.n); this.mem.set(project, out); this.top.set(project, top); return out;
  }
  add(r: Omit<Report, "n" | "delivery">): Report {
    const list = this.all(r.project), rec: Report = { ...r, n: (this.top.get(r.project) || 0) + 1, delivery: { state: "waiting", tries: 0 } };
    this.save(rec); this.top.set(r.project, rec.n); list.push(rec); return rec;
  }
  /** Written beside and moved into place: a crash leaves the old one or the new one, never half of one. */
  save(r: Report) {
    const d = this.at(r.project); mkdirSync(d, { recursive: true, mode: 0o700 });
    const f = join(d, `${r.n}.json`); writeFileSync(f + ".new", JSON.stringify(r), { mode: 0o600 }); renameSync(f + ".new", f);
  }
  get(project: string, n: number) { return this.all(project).find((r) => r.n === n); }
  latest(project: string, thread: string, state?: Report["state"]) { return this.all(project).findLast((r) => r.thread === thread && (!state || r.state === state)); }
  /** Those still to be delivered, in order. */
  open(project: string) { return this.all(project).filter((r) => r.delivery.state === "waiting" || r.delivery.state === "sent"); }
}

// ───────────────────────────── pictures among the files ─────────────────────────────
export const PICTURE: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };
export const isPicture = (f: string) => extname(f).toLowerCase() in PICTURE;
/** A picture below one of the folders, by the relative path a report names; null for anything else. What is opened is the real file: a
 *  link that leads out of the folder, "..", an absolute path or another kind of file is refused. */
export function readPicture(dirs: string[], rel: string, max = 25 * 1024 * 1024): { type: string; data: Uint8Array } | null {
  if (!rel || isAbsolute(rel) || rel.includes("\0") || rel.split(/[\\/]/).includes("..") || !isPicture(rel)) return null;
  for (const dir of dirs) {
    if (!dir || !existsSync(dir)) continue;
    let fd = -1;
    try {
      const top = realpathSync(dir), real = realpathSync(join(top, rel));
      if (!real.startsWith(top.endsWith(sep) ? top : top + sep) || !isPicture(real)) continue;
      fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); const st = fstatSync(fd);
      if (!st.isFile() || st.size > max) continue;
      return { type: PICTURE[extname(real).toLowerCase()], data: readFileSync(fd) };
    } catch {} finally { if (fd >= 0) closeSync(fd); }
  }
  return null;
}

// ───────────────────────────── what changed in a folder ─────────────────────────────
/** `git status --porcelain -z`: path → code; a deleted file is left out, a renamed one is there under its new name. */
export function statusFiles(z: string): Map<string, string> {
  const out = new Map<string, string>(), parts = z.split("\0");
  for (let i = 0; i < parts.length; i++) { const code = parts[i].slice(0, 2), path = parts[i].slice(3); if (!path) continue; if (/[RC]/.test(code)) i++; if (!code.includes("D")) out.set(path, code); }
  return out;
}
/** The files that are different now from when `before` was taken. Without one nothing can be said, so nothing is. */
export const changedSince = (before: Record<string, string> | null | undefined, now: Record<string, string>) => (before ? Object.keys(now).filter((f) => now[f] !== before[f]) : []);
