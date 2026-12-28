// Marks on sessions, shared by every device. Keys: "<node>:<id>" for Claude Code sessions, "<node>:cx:<id>" for Codex.
//   pinned   kept at the top (the time it was pinned)
//   handled  dealt with: out of the way until the session does something again (the time it was marked)
//   later    out of the way until a time, or until it asks something else (`about` is what it was put off for);
//            `done`: not put off but dealt with — this question, or this state of a branch, and no other
export type Marks = { pinned: Record<string, number>; handled: Record<string, number>; later: Record<string, { until: number; about: string; done?: true }> };
export const ABOUT_MAX = 300, LATER_MAX_MS = 366 * 86400_000;

/** Applies what a page sent. Anything malformed is left out; what is over is dropped; each kind keeps its newest 2000. */
export function applyMarks(marks: Marks, items: any[], now = Date.now()): Marks {
  for (const it of items.slice(0, 500)) {
    const key = String(it?.key || ""); if (!/^[\w.-]*:(cx:)?[0-9a-f-]{6,40}$/.test(key)) continue;
    if (typeof it.pinned === "boolean") { if (it.pinned) marks.pinned[key] = now; else delete marks.pinned[key]; }
    if (typeof it.handled === "boolean") { if (it.handled) marks.handled[key] = now; else delete marks.handled[key]; }
    if (it.later === null) delete marks.later[key];
    else if (it.later && typeof it.later.until === "number" && it.later.until < now + LATER_MAX_MS) marks.later[key] = { until: Math.round(it.later.until), about: String(it.later.about ?? "").slice(0, ABOUT_MAX), ...(it.later.done === true ? { done: true as const } : {}) };
  }
  for (const k of Object.keys(marks.later)) if (!(marks.later[k]?.until > now)) delete marks.later[k];
  const trim = (m: Record<string, any>, at: (v: any) => number) => { const ks = Object.keys(m); if (ks.length > 2000) for (const k of ks.sort((a, c) => at(m[a]) - at(m[c])).slice(0, ks.length - 2000)) delete m[k]; };
  trim(marks.pinned, (v) => v); trim(marks.handled, (v) => v); trim(marks.later, (v) => v.until);
  return marks;
}
/** A session seen at work has moved on from what it was put off for; asking the same again is a new question. True if anything was dropped. */
export function dropLater(marks: Marks, working: Iterable<string>): boolean { let any = false; for (const k of working) if (marks.later[k]) { delete marks.later[k]; any = true; } return any; }
