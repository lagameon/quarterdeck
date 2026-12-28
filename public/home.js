// The one list: every session and project in exactly one row, in one of four groups. Worked out from the lists the page
// already has. No DOM and no network in here; public/app.js draws the rows and carries out the actions.

/** The part of a coordinator's last message that is addressed to the user, or "". */
export const needsYou = (last) => (String(last || "").match(/(?:^|\n)\s*\**NEEDS YOU:\**\s*([\s\S]*)/) || [])[1] || "";
export const beforeNeed = (last) => String(last || "").replace(/(?:^|\n)\s*\**NEEDS YOU:[\s\S]*/, "").trim();
export const plain = (s) => String(s || "").replace(/[*`#>]/g, "").replace(/\s+/g, " ").trim();
const at = (x) => (typeof x === "number" ? x : Date.parse(x) || 0);
const RANK = { ask: 0, paused: 1, problems: 0, merge: 1 };

/** A review that found problems, and still describes the work as it is now (nothing was committed since). */
export const lastReview = (x) => (x.review && (!x.review.head || !x.land?.head || x.review.head === x.land.head) ? x.review : null);
const toReview = (x) => (x.state !== "idle" ? "" : lastReview(x)?.result === "PROBLEMS" ? "problems" : x.land?.ahead > 0 ? "merge" : "");
// Merged and at rest: nothing left to see in the list. (Its session stays reachable from the project's page.)
const gone = (x) => x.state === "done" || x.state === "gone" || (x.state === "idle" && x.land && !x.land.ahead && x.land.head);

/** The groups. `h` holds the page's own rules:
 *   jobs · jobState · cxState · cxTmux · tmuxNeeds · cxLinked · needsText · outText
 *   aside(key, about, session)  the user has put this row aside: "handled", "later", "sent" (just answered), or "" */
export function listRows(d, h) {
  const g = { needs: [], review: [], working: [], quiet: [] }, mine = new Set();
  const job = (node, id) => (d.jobs || []).find((j) => (j.node || "") === (node || "") && j.id === id);
  const cxOf = (x) => (d.codex || []).find((c) => (c.node || "") === (x.node || "") && c.id === x.codexId);
  for (const p of d.projects || []) {
    const c = p.coordinator, home = p.home || "", cj = c && job(home, c.id), kids = []; if (c) mine.add(`job:${home}/${c.id}`);
    for (const x of p.threads) {
      if (x.id) mine.add(`job:${x.node || ""}/${x.id}`); if (x.codexId) mine.add(`cx:${x.node || ""}/${x.codexId}`); if (x.tmux) mine.add(`tmux:${x.node || ""}/${x.tmux}`);
      if (gone(x)) continue;
      const s = x.agent === "codex" ? cxOf(x) : job(x.node, x.id), kind = x.state === "asking" ? "ask" : toReview(x);
      const r = { key: `th:${home}/${p.id}/${x.name}`, who: "thread", p, x, job: x.agent === "claude" ? s : null, cx: x.agent === "codex" ? s : null, id: x.id, node: x.node || "", name: x.title || x.name, at: at(s?.updatedAt || s?.mtime || x.at) };
      const busy = x.state === "working" || x.state === "starting"; r.aside = kind ? h.aside(r.key, kind === "ask" ? x.note : x.land?.head || "", s) : "";
      if (kind && !r.aside) { const rv = lastReview(x); (kind === "ask" ? g.needs : g.review).push({ ...r, kind, text: kind === "problems" ? rv.text || "" : x.note || "" }); }
      else kids.push({ ...r, kind: busy ? "work" : "rest", text: x.note || "", at: busy ? at(x.since) || r.at : r.at });
    }
    // The project's own row. While its coordinator is at work it is already dealing with an answer: an old "NEEDS YOU" no longer counts.
    const need = needsYou(c?.last), asks = c && (c.state === "blocked" || (need && c.state !== "working")), kind = asks ? "ask" : p.paused ? "paused" : "";
    const text = c?.state === "blocked" ? h.needsText(cj?.needs) || cj?.detail || "" : asks ? plain(need) : p.paused || "";
    const r = { key: `co:${home}/${p.id}`, who: "coordinator", p, job: cj, id: c?.id, node: home, name: p.name, kids, at: at(cj?.updatedAt), menuOnly: c?.state === "blocked" }; r.aside = kind ? h.aside(r.key, text, cj) : "";
    if (kind && !r.aside) g.needs.push({ ...r, kind, text });
    else { const busy = c?.state === "working" || kids.some((k) => k.kind === "work"); g[busy ? "working" : "quiet"].push({ ...r, kind: busy ? "work" : "rest", text: plain(beforeNeed(c?.last)) }); }
  }
  const single = (key, st, s, r) => {
    if (mine.has(key)) return; const aside = h.aside(key, r.ask, s), row = { key, name: r.name, at: r.at, kids: [], aside, ...r.ref };
    if (st === "blocked" && !aside) g.needs.push({ ...row, kind: "ask", text: r.ask });
    else if (st === "working" || (st === "blocked" && aside === "sent")) g.working.push({ ...row, kind: "work", text: r.text });      // just answered: it goes on
    else if (aside !== "handled" || st === "blocked") g.quiet.push({ ...row, kind: "rest", text: r.text });      // handled and at rest: it has left the list
  };
  for (const j of h.jobs) single(`job:${j.node || ""}/${j.id}`, h.jobState(j), j, { name: j.name, at: at(j.updatedAt), ask: h.needsText(j.needs) || j.detail || "", text: j.detail || h.outText(j.output), ref: { who: "session", job: j, id: j.id, node: j.node || "" } });
  for (const c of d.codex || []) single(`cx:${c.node || ""}/${c.id}`, h.cxState(c), c, { name: c.title, at: at(c.mtime), ask: h.cxTmux(c)?.agent?.message || "", text: "", ref: { who: "codex", cx: c, id: c.id, node: c.node || "" } });
  for (const s of d.tmux || []) if (h.tmuxNeeds(s) && !h.cxLinked(s)) single(`tmux:${s.node || ""}/${s.name}`, "blocked", null, { name: s.name, at: at(s.agent?.at || s.activity), ask: s.agent?.message || "", text: s.agent?.message || "", ref: { who: "tmux", tmux: s, id: s.name, node: s.node || "" } });
  g.needs.sort((a, b) => (a.at || Infinity) - (b.at || Infinity));                          // the longest waiting first
  g.review.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.at - b.at);
  g.working.sort((a, b) => (b.who === "coordinator") - (a.who === "coordinator") || b.at - a.at); g.quiet.sort((a, b) => b.at - a.at);
  return g;
}
export const flat = (g) => [...g.needs, ...g.review, ...g.working, ...g.quiet].flatMap((r) => [r, ...(r.kids || [])]);
export const counts = (g) => ({ needs: g.needs.length, review: g.review.length, working: flat(g).filter((r) => r.kind === "work" && !r.kids?.some((k) => k.kind === "work")).length });
/** The same rows by project: [{ p, rows }], projects that need the user first, then the sessions of no project ({ p: null }). */
export function byProject(g) {
  const all = flat(g), out = new Map(); let rest = [];
  for (const r of all) if (r.p) { const k = `${r.p.home || ""}/${r.p.id}`; if (!out.has(k)) out.set(k, { p: r.p, rows: [] }); out.get(k).rows.push({ ...r, kids: [] }); } else rest.push(r);
  const gs = [...out.values()]; for (const x of gs) x.rows.sort((a, b) => (b.who === "coordinator") - (a.who === "coordinator"));
  const w = (k) => (k.rows.some((r) => r.kind === "ask" || r.kind === "paused") ? 0 : k.rows.some((r) => r.kind === "problems" || r.kind === "merge") ? 1 : k.rows.some((r) => r.kind === "work") ? 2 : 3);
  gs.sort((a, b) => w(a) - w(b)); if (rest.length) gs.push({ p: null, rows: rest }); return gs;
}
/** When "later" is over. Evening is 18:00 and not offered once it has begun; morning is 8:00. */
export function laterTimes(now = Date.now()) {
  const day = (add, hr) => { const d = new Date(now); d.setDate(d.getDate() + add); d.setHours(hr, 0, 0, 0); return d.getTime(); };
  return [["1 hour", now + 3600_000], ["this evening", day(0, 18)], ["tomorrow morning", day(1, 8)]].filter(([, x]) => x > now + 60_000);
}
/** Something is wrong with a machine: offline, disk nearly full, a login gone or expired. */
export const machineTrouble = (m, now = Date.now()) => !m.online || !!m.machine?.health?.disk?.low || (m.accounts || []).some((a) => !a.loggedIn || (a.loginExpiresAt && at(a.loginExpiresAt) < now));
