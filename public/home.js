// The one list: every session and project in exactly one row, in one of four groups. Worked out from the lists the page
// already has. No DOM and no network in here; public/app.js draws the rows and carries out the actions.

/** The part of a coordinator's last message that is addressed to the user, or "". */
export const needsYou = (last) => (String(last || "").match(/(?:^|\n)\s*\**NEEDS YOU:\**\s*([\s\S]*)/) || [])[1] || "";
export const beforeNeed = (last) => String(last || "").replace(/(?:^|\n)\s*\**NEEDS YOU:[\s\S]*/, "").trim();
export const plain = (s) => String(s || "").replace(/[*`#>]/g, "").replace(/\s+/g, " ").trim();
const at = (x) => (typeof x === "number" ? x : Date.parse(x) || 0);
// Which question it is, for "later": the text alone does not tell two apart that read the same, and a Codex terminal has no
// text at all. While a session waits at a menu nothing is written to its record, so the record's time stands for the question.
// null = nothing to go by: such a row cannot be put off.
export const activity = (s) => at(s?.activityAt ?? s?.mtime ?? s?.updatedAt);
const placed = (s, text) => (activity(s) ? `${activity(s)}|${text || ""}` : null);
// Claude Code writes a waiting question as "answer: Which one? (A · B)": the question is what matters here.
const question = (s) => String(s || "").replace(/^\s*answer:\s*/i, "");
/** What a menu asks. Its title on the screen can carry the step's header in front ("Ask · Colour Pick a colour?"): where the
 *  session's record has the question itself, that is taken. */
export function menuQuestion(title, text) { const q = plain(question(text)).replace(/\s*\([^()]*\)$/, ""), m = plain(title); return !m ? q : q && m.endsWith(q) ? q : m; }
// A thread's title is its session's name; one that was named after the project does not say the project twice.
const threadTitle = (p, x) => { const s = String(x.title || ""), rest = s.toLowerCase().startsWith(p.name.toLowerCase()) ? s.slice(p.name.length).replace(/^[\s·:›–—-]+/, "") : s; return rest || x.name; };
const RANK = { ask: 0, paused: 1, problems: 0, merge: 1 };

/** Everything a menu shows that makes it this menu: its title and every option in order. Not: where the cursor
 *  is, what is ticked, which steps are done, or what has been typed into its text field.
 *  (`input`: the number of its text field, where the caller knows better than the menu itself.) */
export const menuSig = (m, input = m?.input) => (m ? JSON.stringify([m.title, !!m.multiSelect, (m.options || []).map((o) => [o.n, o.n === input ? null : [o.label, o.desc || ""]])]) : "");
/** A thread's latest report as the listing carries it, or null. The one place that knows the names of those fields:
 *  { n, at, result, needs: [what the user must decide], unverified: [what was not checked], review?: { of: the reviewed thread, verdict: "OK"|"PROBLEMS", first: finding } } */
export function reportOf(x) {
  const r = x.report; if (!r || typeof r !== "object") return null;
  const list = (v) => (Array.isArray(v) ? v : []).map((y) => plain(typeof y === "string" ? y : y?.text)).filter((y) => y && !/^(nothing|none|no|-|–|无|没有)\.?$/i.test(y)), v = r.review && typeof r.review === "object" ? r.review : {}, verdict = v.verdict === "OK" || v.verdict === "PROBLEMS" ? v.verdict : "";
  return { n: Number(r.n) || 0, at: at(r.at), result: plain(r.result), needs: list(r.needs), unverified: list(r.unverified), verdict, of: String(v.of || ""), finding: plain(v.first) };
}
/** The latest review of a thread's work: { by, verdict, finding }, as long as it describes the work as it is now: not once
 *  the thread has reported again since. */
export function lastReview(p, x) {
  let best = null; for (const y of p.threads) { const r = reportOf(y); if (r?.verdict && r.of === x.name && (!best || r.at >= best.at)) best = { ...r, by: y.name }; }
  return best && !(reportOf(x)?.at > best.at) ? best : null;
}
const toReview = (p, x) => (x.state !== "idle" ? "" : lastReview(p, x)?.verdict === "PROBLEMS" ? "problems" : x.land?.ahead > 0 ? "merge" : "");
// Merged and at rest: nothing left to see in the list. (Its session stays reachable from the project's page.)
const lastLine = (c) => plain(String(c?.last || c?.output || "").trim().split("\n").pop());      // a Codex session: the last line it wrote, where the listing has it
const gone = (x) => x.state === "done" || x.state === "gone" || (x.state === "idle" && x.land && !x.land.ahead && x.land.head);

/** The groups. `h` holds the page's own rules:
 *   jobs · jobState · cxState · cxTmux · tmuxNeeds · cxLinked · needsText · outText
 *   aside(key, about, session, asks)  the user has put this row aside: "handled", "later", "sent" (just answered), or "".
 *     `asks`: it wants something from the user; then `about` says what, and only that can have been put aside */
export function listRows(d, h) {
  const g = { needs: [], review: [], working: [], quiet: [] }, mine = new Set();
  const job = (node, id) => (d.jobs || []).find((j) => (j.node || "") === (node || "") && j.id === id);
  const cxOf = (x) => (d.codex || []).find((c) => (c.node || "") === (x.node || "") && c.id === x.codexId);
  for (const p of d.projects || []) {
    const c = p.coordinator, home = p.home || "", cj = c && job(home, c.id), kids = []; if (c) mine.add(`job:${home}/${c.id}`);
    for (const x of p.threads) {
      if (x.id) mine.add(`job:${x.node || ""}/${x.id}`); if (x.codexId) mine.add(`cx:${x.node || ""}/${x.codexId}`); if (x.tmux) mine.add(`tmux:${x.node || ""}/${x.tmux}`);
      if (gone(x) && !(x.state === "idle" && reportOf(x)?.needs.length)) continue;
      const s = x.agent === "codex" ? cxOf(x) : job(x.node, x.id), rep = reportOf(x), asks = x.state === "idle" ? rep?.needs || [] : [], kind = x.state === "asking" || asks.length ? "ask" : toReview(p, x), note = x.note || rep?.result || lastLine(s);
      const r = { key: `th:${home}/${p.id}/${x.name}`, who: "thread", p, x, job: x.agent === "claude" ? s : null, cx: x.agent === "codex" ? s : null, id: x.id, node: x.node || "", name: threadTitle(p, x), at: at(s?.updatedAt || s?.mtime || x.at) };
      const busy = x.state === "working" || x.state === "starting"; r.asks = asks; r.sig = asks.length ? `report ${rep.n || rep.at}|${asks.join("\n")}` : x.note || "";
      r.about = asks.length ? r.sig : kind === "ask" ? placed(s, x.note) : `${kind} ${x.land?.head || ""} ${kind === "problems" ? lastReview(p, x).at : ""}`; r.aside = kind ? h.aside(r.key, r.about, s, true) : "";
      if (kind && !r.aside) (kind === "ask" ? g.needs : g.review).push({ ...r, kind, asks, text: asks.length ? asks[0] + (asks.length > 1 ? ` (+${asks.length - 1})` : "") : kind === "problems" ? lastReview(p, x).finding : question(note) });
      else kids.push({ ...r, kind: busy ? "work" : "rest", text: note, at: busy ? at(x.since) || r.at : r.at });
    }
    // The project's own row. While its coordinator is at work it is already dealing with an answer: an old "NEEDS YOU" no longer counts.
    const need = needsYou(c?.last), menu = c?.state === "blocked" && (!need || cj?.phase === "waiting"), asks = c && (menu || (need && c.state !== "working")), kind = asks ? "ask" : p.paused ? "paused" : "";
    const text = menu ? question(h.needsText(cj?.needs) || cj?.detail) : asks ? plain(need) : p.paused || "";
    const r = { key: `co:${home}/${p.id}`, who: "coordinator", p, job: cj, id: c?.id, node: home, name: p.name, kids, at: at(cj?.updatedAt), menuOnly: menu, sig: menu ? text : String(c?.last || ""), about: menu ? placed(cj, text) : text }; r.aside = kind ? h.aside(r.key, r.about, cj, true) : "";
    if (kind && !r.aside) g.needs.push({ ...r, kind, text });
    else { const busy = c?.state === "working" || kids.some((k) => k.kind === "work"); g[busy ? "working" : "quiet"].push({ ...r, kind: busy ? "work" : "rest", text: plain(beforeNeed(c?.last)) }); }
  }
  const single = (key, st, s, r) => {
    if (mine.has(key)) return; const aside = h.aside(key, st !== "blocked" ? "" : s?.phase === "idle" ? r.ask : placed(s, r.ask), s, st === "blocked"), row = { key, name: r.name, at: r.at, kids: [], sig: r.ask, about: st !== "blocked" ? "" : s?.phase === "idle" ? r.ask : placed(s, r.ask), aside, ...r.ref };
    if (st === "blocked" && !aside) g.needs.push({ ...row, kind: "ask", text: question(r.ask) });
    else if (st === "working" || (st === "blocked" && aside === "sent")) g.working.push({ ...row, kind: "work", text: r.text });      // just answered: it goes on
    else if (aside !== "handled" || st === "blocked") g.quiet.push({ ...row, kind: "rest", text: r.text });      // handled and at rest: it has left the list
  };
  for (const j of h.jobs) single(`job:${j.node || ""}/${j.id}`, h.jobState(j), j, { name: j.name, at: at(j.updatedAt), ask: h.needsText(j.needs) || j.detail || "", text: j.detail || h.outText(j.output), ref: { who: "session", job: j, id: j.id, node: j.node || "" } });
  for (const c of d.codex || []) single(`cx:${c.node || ""}/${c.id}`, h.cxState(c), c, { name: c.title, at: at(c.mtime), ask: h.cxTmux(c)?.agent?.message || "", text: lastLine(c), ref: { who: "codex", cx: c, id: c.id, node: c.node || "" } });
  for (const s of d.tmux || []) if (h.tmuxNeeds(s) && !h.cxLinked(s)) single(`tmux:${s.node || ""}/${s.name}`, "blocked", null, { name: s.name, at: at(s.agent?.at || s.activity), ask: s.agent?.message || "", text: s.agent?.message || "", ref: { who: "tmux", tmux: s, id: s.name, node: s.node || "" } });
  g.needs.sort((a, b) => (a.at || Infinity) - (b.at || Infinity));                          // the longest waiting first
  g.review.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.at - b.at);
  g.working.sort((a, b) => (b.who === "coordinator") - (a.who === "coordinator") || b.at - a.at); g.quiet.sort((a, b) => b.at - a.at);
  return g;
}
export const flat = (g) => [...g.needs, ...g.review, ...g.working, ...g.quiet].flatMap((r) => [r, ...(r.kids || [])]);
export const counts = (g) => ({ needs: g.needs.length, review: g.review.length, working: flat(g).filter((r) => r.kind === "work" && !r.kids?.some((k) => k.kind === "work")).length });
/** The same rows by project: [{ p, rows }]. Projects stand in the order of their most urgent row; the sessions of no project come last ({ p: null }). */
export function byProject(g) {
  const all = flat(g), out = new Map(); let rest = [];
  for (const r of all) if (r.p) { const k = `${r.p.home || ""}/${r.p.id}`; if (!out.has(k)) out.set(k, { p: r.p, rows: [] }); out.get(k).rows.push({ ...r, kids: [] }); } else rest.push(r);
  const gs = [...out.values()]; for (const x of gs) x.rows.sort((a, b) => (b.who === "coordinator") - (a.who === "coordinator"));
  if (rest.length) gs.push({ p: null, rows: rest }); return gs;
}
/** When "later" is over. Evening is 18:00 and not offered once it has begun; morning is 8:00. */
export function laterTimes(now = Date.now()) {
  const day = (add, hr) => { const d = new Date(now); d.setDate(d.getDate() + add); d.setHours(hr, 0, 0, 0); return d.getTime(); };
  return [["1 hour", now + 3600_000], ["this evening", day(0, 18)], ["tomorrow morning", day(1, 8)]].filter(([, x]) => x > now + 60_000);
}
/** Something is wrong with a machine: offline, disk nearly full, a login gone or expired. */
export const machineTrouble = (m, now = Date.now()) => !m.online || !!m.machine?.health?.disk?.low || (m.accounts || []).some((a) => !a.loggedIn || (a.loginExpiresAt && at(a.loginExpiresAt) < now));
