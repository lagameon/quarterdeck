// Marks on sessions, shared by every device. Keys: "<node>:<id>" for Claude Code sessions, "<node>:cx:<id>" for Codex.
//   pinned   kept at the top (the time it was pinned)
//   handled  dealt with: out of the way until the session does something again (how far it was when the user SAW it, by its machine's clock — not when it was marked)
//   later    out of the way until a time, or until it asks something else (`about` is what it was put off for);
//            `done`: not put off but dealt with — this question, or this state of a branch, and no other;
//            `said`: of a question in words, when the session said it (its machine's clock): handled in every list until it says something new
//   replaced continued in a new session on the same machine: that one's id, and when. No page sets it: a handover does (server.ts)
// The page's server keeps them for the sessions of all machines (marks.json). A machine keeps marks of its own only for pages opened on it directly.
export type Marks = { pinned: Record<string, number>; handled: Record<string, number>; later: Record<string, { until: number; about: string; done?: true; said?: number }>; replaced: Record<string, { by: string; at: number }> };
export const ABOUT_MAX = 300, LATER_MAX_MS = 366 * 86400_000;

/** Applies what a page sent. Anything malformed is left out; what is over is dropped; each kind keeps its newest 2000.
 *  A mark says what was seen: "handled" without `upTo` is refused, for the session may have gone on since the page was drawn. */
export function applyMarks(marks: Marks, items: any[], now = Date.now()): Marks {
  for (const it of items.slice(0, 500)) {
    const key = String(it?.key || ""); if (!/^[\w.-]*:(cx:)?[0-9a-f-]{6,40}$/.test(key)) continue;
    if (typeof it.pinned === "boolean") { if (it.pinned) marks.pinned[key] = now; else delete marks.pinned[key]; }
    if (typeof it.handled === "boolean") { if (!it.handled) delete marks.handled[key]; else if (it.upTo > 0 && Number.isFinite(it.upTo)) marks.handled[key] = it.upTo; }
    if (it.later === null) delete marks.later[key];
    else if (it.later && typeof it.later.until === "number" && it.later.until < now + LATER_MAX_MS) marks.later[key] = { until: Math.round(it.later.until), about: String(it.later.about ?? "").slice(0, ABOUT_MAX), ...(it.later.done === true ? { done: true as const, ...(it.later.said > 0 && Number.isFinite(it.later.said) ? { said: it.later.said } : {}) } : {}) };
  }
  for (const k of Object.keys(marks.later)) if (!(marks.later[k]?.until > now)) delete marks.later[k];
  const trim = (m: Record<string, any>, at: (v: any) => number) => { const ks = Object.keys(m); if (ks.length > 2000) for (const k of ks.sort((a, c) => at(m[a]) - at(m[c])).slice(0, ks.length - 2000)) delete m[k]; };
  trim(marks.pinned, (v) => v); trim(marks.handled, (v) => v); trim(marks.later, (v) => v.until);
  return marks;
}
/** A session seen at work has moved on from what it was put off for; asking the same again is a new question. True if anything was dropped. */
export function dropLater(marks: Marks, working: Iterable<string>): boolean { let any = false; for (const k of working) if (marks.later[k]) { delete marks.later[k]; any = true; } return any; }
/** A session has been continued in a new one: it is handled (the user can take that back), its pin goes to its successor. */
export function replaceMark(marks: Marks, node: string, id: string, by: string, at: number) {
  const old = `${node}:${id}`, next = `${node}:${by}`; marks.replaced[old] = { by, at }; marks.handled[old] = at + 5000;
  if (marks.pinned[old]) { marks.pinned[next] = at; delete marks.pinned[old]; }
}
/** Handovers on another machine, from that machine's own marks: each is taken over once, so that "not handled after all" stays. True if there was a new one. */
export function takeReplaced(marks: Marks, node: string, theirs: any): boolean {
  let any = false; const id = /^[0-9a-f]{6,40}$/;
  for (const [key, v] of Object.entries<any>(theirs?.replaced || {})) {
    const own = key.startsWith(":") ? key.slice(1) : ""; if (!id.test(own) || !id.test(v?.by) || typeof v.at !== "number" || marks.replaced[`${node}:${own}`]?.at === v.at) continue;
    replaceMark(marks, node, own, v.by, v.at); any = true;
  }
  return any;
}
