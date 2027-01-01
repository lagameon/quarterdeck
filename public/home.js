// The one list: every session and project in exactly one row, in one of four groups. Worked out from the lists the page
// already has. No DOM and no network in here; public/app.js draws the rows and carries out the actions.

/** The part of a coordinator's last message that is addressed to the user, or "". */
export const needsYou = (last) => (String(last || "").match(/(?:^|\n)\s*\**NEEDS YOU:\**\s*([\s\S]*)/) || [])[1] || "";
export const beforeNeed = (last) => String(last || "").replace(/(?:^|\n)\s*\**NEEDS YOU:[\s\S]*/, "").trim();
export const plain = (s) => String(s || "").replace(/[*`#>]/g, "").replace(/\s+/g, " ").trim();
const at = (x) => (typeof x === "number" ? x : Date.parse(x) || 0);
// Which asking it is, for "later" and "handled": the time of the session's last message, not the words — the same sentence can be
// asked again about something else, and a Codex terminal has none. (No such time: the record's own.) null = nothing to go by.
export const activity = (s) => at(s?.activityAt ?? s?.mtime ?? s?.updatedAt);
// While the session's state is older than its last message, `text` is still what it asked before: then the state's time counts.
const placed = (s, text, said) => { const when = said || (waitsInWords(s) && at(s.updatedAt) && at(s.updatedAt) < at(s.saidAt) ? at(s.updatedAt) : at(s?.saidAt)) || activity(s); return when ? `${when}|${text || ""}` : null; };
// Claude Code writes a waiting question as "answer: Which one? (A · B)": the question is what matters here. (Never over a menu's
// buttons: there stands the menu's own title, whole — "Cancel Deploy?" also ends like "Deploy?".)
const question = (s) => String(s || "").replace(/^\s*answer:\s*/i, "");
// A thread's title is its session's name; one that was named after the project does not say the project twice.
const threadTitle = (p, x) => { const s = String(x.title || ""), rest = s.toLowerCase().startsWith(p.name.toLowerCase()) ? s.slice(p.name.length).replace(/^[\s·:›–—-]+/, "") : s; return rest || x.name; };
const RANK = { ask: 0, paused: 1, problems: 0, merge: 1 };

/** Which question it is: the dialog's lines as they stand on the screen (`screen`, see menu.ts), all of them, and a plan whole. Page and server both sign with
 *  this. The 2 in front is the way of signing: whoever signs in another way (an older Quarterdeck, a page left open over an update) is
 *  never taken to mean the same. Change what is compared → raise it. */
export const menuSig = (m) => (!m ? "" : signed(m) ? JSON.stringify([2, !!m.sure, m.screen, ...(m.plan === undefined ? [] : [m.plan])]) : JSON.stringify(["unsigned", m.title, (m.options || []).map((o) => [o.n, o.label, o.desc || ""])]));
/** Has the machine that read this menu said what an answer to it is compared by? An older one (before protocol 4) does not: no answer from here. */
export const signed = (m) => Array.isArray(m?.screen);
export const isSig = (s) => typeof s === "string" && s.startsWith("[2,");
/** What pressing a key means, sent with it: the option as it was shown, or the row the cursor was on (n 0: the "Submit" row). */
export const pickOf = (m, n) => { const o = (m?.options || []).find((x) => x.n === n); return o ? { n, text: o.text, kind: o.kind } : { n: 0, text: "", kind: "submit" }; };
/** The answer an Enter hands in: what stands in the text field, and which boxes are ticked. It goes along as the user confirmed it, not as the
 *  screen has it by then: another terminal can have written or ticked something in between. */
export const answerOf = (m, text) => ({ field: text === undefined ? m?.field ?? null : String(text).replace(/\s+/g, ""), ticked: (m?.options || []).filter((o) => o.checked).map((o) => o.n) });
/** Between the keys of ONE answer (into the text field, the text, Enter) the screen changes by those very keys: footer, cursor, the field.
 *  Is it the same question still? Everything that is asked, and every option but the field, line by line. What the next key needs is
 *  checked on top of this, and the key is then sent for the screen as it is now. */
export const goesOn = (a, b) => !!a?.sure && !!b?.sure && JSON.stringify(a.screen.slice(0, a.from)) === JSON.stringify(b.screen.slice(0, b.from)) && a.plan === b.plan && a.options.length === b.options.length
  && a.options.every((o, i) => { const p = b.options[i]; return o.kind === "option" ? p.kind === "option" && o.text === p.text : p.kind !== "option"; });
/** A thread's latest report as the listing carries it, or null. The one place that knows the names of those fields:
 *  { n, at, result, said: when the session said it, needs: [what the user must decide], unverified: [what was not checked], review?: { of: the reviewed thread, verdict: "OK"|"PROBLEMS", first: finding } } */
export function reportOf(x) {
  const r = x.report; if (!r || typeof r !== "object") return null;
  const list = (v) => (Array.isArray(v) ? v : []).map((y) => plain(typeof y === "string" ? y : y?.text)).filter((y) => y && !/^(nothing|none|no|-|–|无|没有)\.?$/i.test(y)), v = r.review && typeof r.review === "object" ? r.review : {}, verdict = v.verdict === "OK" || v.verdict === "PROBLEMS" ? v.verdict : "";
  return { n: Number(r.n) || 0, at: at(r.at), ...(r.said ? { said: at(r.said) } : {}), result: plain(r.result), needs: list(r.needs), unverified: list(r.unverified), verdict, of: String(v.of || ""), finding: plain(v.first) };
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

/** The groups: needs · review · working · quiet, and `earlier`, what has waited in words for so long that it no longer counts (longSilent). `h` holds the page's own rules:
 *   now  the time (left out: the present)
 *   jobs · jobState · cxState · cxTmux · tmuxNeeds · cxLinked · needsText · outText
 *   aside(key, about, session, asks, wait)  the user has put this row aside: "handled", "later", "sent" (just answered), or "".
 *     `asks`: it wants something from the user; then `about` says what, and only that can have been put aside; `wait`: how it asks, "words" or "dialog"; "" = it is work to look at.
 *   A row that asks has `wait` too, and `said`: when the words it SHOWS were said (0 = not known). The session may have said more since. */
export function listRows(d, h) {
  const g = { needs: [], earlier: [], review: [], working: [], quiet: [] }, mine = new Set(), old = (r, x) => r.wait === "words" && longSilent(x, h.now), ask = (r, x) => (old(r, x) ? g.earlier.push({ ...r, earlier: true }) : g.needs.push(r));
  const job = (node, id) => (d.jobs || []).find((j) => (j.node || "") === (node || "") && j.id === id);
  const cxOf = (x) => (d.codex || []).find((c) => (c.node || "") === (x.node || "") && c.id === x.codexId);
  const speaker = (s, cx) => (cx ? h.cxTmux(s) : s), dialogOn = (s, cx) => { const v = s && speaker(s, cx); return !!v && (cx ? h.tmuxNeeds(v) : h.jobState(s) === "blocked") && !waitsInWords(v); };
  for (const p of d.projects || []) {
    const c = p.coordinator, home = p.home || "", cj = c && job(home, c.id), kids = []; if (c) mine.add(`job:${home}/${c.id}`);
    for (const x of p.threads) {
      if (x.id) mine.add(`job:${x.node || ""}/${x.id}`); if (x.codexId) mine.add(`cx:${x.node || ""}/${x.codexId}`); if (x.tmux) mine.add(`tmux:${x.node || ""}/${x.tmux}`);
      const s = x.agent === "codex" ? cxOf(x) : job(x.node, x.id), dialog = x.state === "asking" || dialogOn(s, x.agent === "codex");      // a sub-agent of a thread at work, or finished, can ask
      if (gone(x) && !dialog && !(x.state === "idle" && reportOf(x)?.needs.length)) continue;
      const rep = reportOf(x), asks = x.state === "idle" || x.state === "offline" ? rep?.needs || [] : [], kind = dialog || asks.length ? "ask" : toReview(p, x), note = x.note || rep?.result || lastLine(s);
      const r = { key: `th:${home}/${p.id}/${x.name}`, who: "thread", p, x, job: x.agent === "claude" ? s : null, cx: x.agent === "codex" ? s : null, id: x.id, node: x.node || "", name: threadTitle(p, x), at: at(s?.updatedAt || s?.mtime || x.at) };
      const busy = x.state === "working" || x.state === "starting"; r.asks = asks; r.wait = kind !== "ask" ? "" : dialog ? "dialog" : "words"; r.said = r.wait === "words" ? rep.said || 0 : 0; r.sig = asks.length ? `report ${rep.n || rep.at}|${asks.join("\n")}` : x.note || "";
      r.about = asks.length ? r.sig : kind === "ask" ? placed(s, x.note) : `${kind} ${x.land?.head || ""} ${kind === "problems" ? lastReview(p, x).at : ""}`; r.aside = kind ? h.aside(r.key, r.about, s, true, r.wait) : "";
      if (kind && !r.aside) (kind === "ask" ? (y) => ask(y, s || { saidAt: rep?.said || rep?.at }) : (y) => g.review.push(y))({ ...r, kind, asks, text: asks.length ? asks[0] + (asks.length > 1 ? ` (+${asks.length - 1})` : "") : kind === "problems" ? lastReview(p, x).finding : question(note) });
      else kids.push({ ...r, kind: busy ? "work" : "rest", text: note, at: busy ? at(x.since) || r.at : r.at });
    }
    // The project's own row. While its coordinator is at work it is already dealing with an answer: an old "NEEDS YOU" no longer counts.
    const need = needsYou(c?.last), menu = c?.state === "blocked" && (!need || cj?.phase === "waiting"), asks = c && (menu || (need && c.state !== "working")), kind = asks ? "ask" : p.paused ? "paused" : "";
    const text = menu ? question(h.needsText(cj?.needs) || cj?.detail) : asks ? plain(need) : p.paused || "";
    const r = { key: `co:${home}/${p.id}`, who: "coordinator", p, job: cj, id: c?.id, node: home, name: p.name, kids, at: at(cj?.updatedAt), menuOnly: menu, sig: menu ? text : String(c?.last || ""), wait: !asks ? "" : dialogOn(cj) ? "dialog" : "words", said: !asks ? 0 : menu ? wordsSeen(cj) : c.said || 0, about: placed(cj, text, menu ? 0 : c?.said || at(cj?.saidAt)) }; r.aside = kind ? h.aside(r.key, r.about, cj, true, r.wait) : "";
    // Folded away it takes the threads at rest along; one that works stays in sight, as a row of its own.
    if (kind && !r.aside) { const y = { ...r, kind, text }, x = cj || { saidAt: c?.said }; if (old(y, x)) { y.kids = kids.filter((k) => k.kind !== "work"); g.working.push(...kids.filter((k) => k.kind === "work").map((k) => ({ ...k, alone: true }))); } ask(y, x); }
    else { const busy = c?.state === "working" || kids.some((k) => k.kind === "work"); g[busy ? "working" : "quiet"].push({ ...r, kind: busy ? "work" : "rest", text: plain(beforeNeed(c?.last)) }); }
  }
  const single = (key, is, s, r) => {
    const st = is === "earlier" ? "blocked" : is;
    if (mine.has(key)) return; const v = speaker(s, r.ref.who === "codex"), wait = st !== "blocked" ? "" : waitsInWords(v) ? "words" : "dialog", aside = h.aside(key, st !== "blocked" ? "" : placed(s, r.ask), s, st === "blocked", wait), row = { key, wait, said: wait === "words" ? wordsSeen(v) : 0, name: r.name, at: r.at, kids: [], sig: r.ask, about: st !== "blocked" ? "" : placed(s, r.ask), aside, ...r.ref };
    if (st === "blocked" && !aside) (is === "earlier" ? g.earlier : g.needs).push({ ...row, ...(is === "earlier" ? { earlier: true } : {}), kind: "ask", text: question(r.ask) });
    else if (st === "working" || (st === "blocked" && aside === "sent")) g.working.push({ ...row, kind: "work", text: r.text });      // just answered: it goes on
    else if (aside !== "handled" || st === "blocked") g.quiet.push({ ...row, kind: "rest", text: r.text });      // handled and at rest: it has left the list
  };
  for (const j of h.jobs) single(`job:${j.node || ""}/${j.id}`, h.jobState(j), j, { name: j.name, at: at(j.updatedAt), ask: h.needsText(j.needs) || j.detail || "", text: j.detail || h.outText(j.output), ref: { who: "session", job: j, id: j.id, node: j.node || "" } });
  for (const c of d.codex || []) single(`cx:${c.node || ""}/${c.id}`, h.cxState(c), c, { name: c.title, at: at(c.mtime), ask: h.cxTmux(c)?.agent?.message || "", text: lastLine(c), ref: { who: "codex", cx: c, id: c.id, node: c.node || "" } });
  for (const s of d.tmux || []) if (h.tmuxNeeds(s) && !h.cxLinked(s)) single(`tmux:${s.node || ""}/${s.name}`, "blocked", null, { name: s.name, at: at(s.agent?.at || s.activity), ask: s.agent?.message || "", text: s.agent?.message || "", ref: { who: "tmux", tmux: s, id: s.name, node: s.node || "" } });
  for (const xs of [g.needs, g.earlier]) xs.sort((a, b) => (a.at || Infinity) - (b.at || Infinity));      // the longest waiting first
  g.review.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.at - b.at);
  g.working.sort((a, b) => (b.who === "coordinator") - (a.who === "coordinator") || b.at - a.at); g.quiet.sort((a, b) => b.at - a.at);
  return g;
}
export const flat = (g) => [...g.needs, ...g.review, ...g.working, ...g.earlier, ...g.quiet].flatMap((r) => [r, ...(r.kids || [])]);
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
/** Why a machine is offline, as a sentence (a key of i18n.js), from the raw error of the hub's fetch. Bun words a refused connection and an unknown name the same way. */
export function offlineWhy(raw) {
  const s = String(raw || ""), is = (re) => re.test(s);
  if (is(/timed? ?out|ETIMEDOUT|TimeoutError/i)) return "It did not answer in time.";
  if (is(/ECONNREFUSED|connection refused/i)) return "It refuses the connection: Quarterdeck is probably not running there.";
  if (is(/ENOTFOUND|EAI_AGAIN|getaddrinfo|DNS/i)) return "Its name was not found on the network.";
  if (is(/^Unable to connect\b/i)) return "No connection: Quarterdeck may not be running there, or its name was not found.";
  if (is(/EHOSTUNREACH|ENETUNREACH|EHOSTDOWN|no route to host|(network|host) is (unreachable|down)|FailedToOpenSocket|typo in the url or port/i)) return "There is no way to it over the network.";
  if (is(/\babort(ed)?\b|AbortError/i)) return "The check was broken off before it answered.";
  if (is(/^HTTP 403\b/)) return "It answers, but does not accept this machine: check its owner and its Tailscale login.";
  return "It could not be reached.";
}
/** When a session last did something. (Its machine's clock.) */
export const stampOf = (x) => (x.kind === "codex" ? x.mtime : Math.max(Date.parse(x.updatedAt) || 0, x.activityAt || 0)) || 0;
/** …as far as a list SHOWS it: while the state is older than the last message, what stands there (its result, its question) is from before that message. */
export const seenStamp = (x) => (x.kind !== "codex" && at(x.saidAt) > at(x.updatedAt) ? at(x.updatedAt) : stampOf(x));
/** Is a mark "handled" still true? `mark` is how far the session was when the user saw it (stampOf): anything it does after that ends it. One that was continued in a new session (`replaced`)
 *  goes by its last message: its old question is written down again after the handover, with nothing new said. */
export const stillHandled = (x, mark, replaced = false) => (mark || 0) >= ((replaced && x.saidAt) || stampOf(x));
/* Does something that waits still need the user? Decided here and nowhere else: the page asks for every list, count, colour and toast, the server
   before it sends a notification. `x`: a Claude Code session, or the tmux session of a Codex one (`codex`: that session, where it is known). */
export const markKeyOf = (x) => `${x.node || ""}:${x.kind === "codex" ? "cx:" : ""}${x.id}`;
/** It waits in what it WROTE: its turn is over and no dialog is on its screen. Whatever cannot be told counts as a dialog, which only the user can answer:
 *  a sub-agent that still runs may ask for permission; of terminals only those of Codex ("cx-…") have their screen read (`ask`). */
export const waitsInWords = (x) => (x?.kind === "tmux" ? !x.ask && /^cx-/.test(x.name) : x?.phase === "idle" && !x.subagent);
/** When it said that. 0 = not known. */
export const saidLast = (x) => at(x?.kind === "tmux" ? x.agent?.at : x?.saidAt);
/** …of the words a list shows for it (`needs`; a hook's message): 0 while its state is older than its last message, for then they are the words before that one. */
export const wordsSeen = (x) => (!waitsInWords(x) || (x.kind !== "tmux" && at(x.updatedAt) < at(x.saidAt)) ? 0 : saidLast(x));
/** The user has marked these very words handled (`later`: a mark of lib/marks.ts), and it has said nothing since. */
export const dealtWith = (x, later) => !!later?.done && saidLast(x) > 0 && saidLast(x) <= (later.said || 0);
/** What only waits in words, and has been silent for longer than this, is asked about no more: every list folds it away under "Earlier". The one place for this number. */
export const EARLIER_MS = 48 * 3600_000;
/** Has it been silent that long? Silent: no message from either side since, and nothing it started still runs (`bg`). That its record or state was written again is no
 *  sign of life: a restart of Claude Code and its cost notes do that to sessions nobody has touched for days. Only where the time of its words is not known does the record count. */
export const longSilent = (x, now = Date.now()) => { const t = saidLast(x) || stampOf(x); return t > 0 && !x.bg && now - t > EARLIER_MS; };
/** When the coordinator (or the user) marked the thread that runs in `x` finished. 0 = it is no thread, or an open one in any project. */
export function closedAt(projects, x) {
  let when = 0; for (const p of projects || []) {
    if (x.kind !== "tmux" && p.coordinator?.id === x.id && (p.home || "") === (x.node || "")) return 0;
    for (const t of p.threads) if ((t.node || "") === (x.node || "") && (x.kind === "tmux" ? t.agent === "codex" && t.tmux === x.name : t.agent === "claude" && t.id === x.id)) { if (!t.done) return 0; when = Math.max(when, t.done); }
  }
  return when;
}
/** The state a list shows. "blocked" becomes "done" for a session that was continued in a new one, and is handled; and, while it waits in words only, for a
 *  thread that was marked finished after them (what a thread writes goes to its coordinator, who has closed the matter) and for words the user has handled. It becomes
 *  "earlier" for words that nobody has come back to for EARLIER_MS: still open, but folded away, not counted and not announced. */
export function listState(state, x, { marks, projects, codex, now } = {}) {
  if (state !== "blocked") return state; const k = markKeyOf(codex || x), mark = marks?.handled?.[k];
  if (!waitsInWords(x)) return state; if (marks?.replaced?.[k] && mark && stillHandled(x, mark, true)) return "done";
  const closed = closedAt(projects, x); return (closed && saidLast(x) <= closed) || dealtWith(x, marks?.later?.[k]) ? "done" : longSilent(x, now) ? "earlier" : state;
}
/** The session in which `id` was continued. Where that one was continued and closed in its turn: the next one that is there. "" = none is. */
export function successorOf(replaced, node, id, there) {
  for (let i = 0, by = id; i < 50; i++) { by = replaced?.[`${node || ""}:${by}`]?.by; if (!by || by === id) return ""; if (there(by)) return by; } return "";
}
/** Something is wrong with a machine: offline, disk nearly full, a login gone or expired. */
export const machineTrouble = (m, now = Date.now()) => !m.online || !!m.machine?.health?.disk?.low || (m.accounts || []).some((a) => !a.loggedIn || (a.loginExpiresAt && at(a.loginExpiresAt) < now));
/* What the Soft look shows of a state: { tone, word, mark, more } or null (quiet). tone: "needs" and "problem" colour the whole card, "work" and "ready"
   are a dot before the name. word: always there, so that no state is told by its colour alone (a key of i18n.js); mark: its glyph; more: what exactly. */
const tone = (name, word, mark, more = "") => ({ tone: name, word, mark, more }), NEEDS = (more) => tone("needs", "needs you", "⚑", more), WORK = () => tone("work", "working", "▶");
const broken = (state) => (state === "failed" || state === "error" ? tone("problem", state, "✕") : null);
/** A session that belongs to no project. `handled`: the user has put it away. */
export const sessionTone = (state, handled) => (state === "blocked" ? NEEDS() : state === "working" ? WORK() : handled ? null : broken(state) || (state === "done" ? tone("ready", "finished", "✓") : null));
/** A project's thread. `state`: that of its session, where there is one. A question comes first, then what went wrong, then work, then what can be merged. */
export function threadTone(p, x, state = "") {
  if (x.state === "asking") return NEEDS(); if (x.state === "done" || x.state === "gone") return null;
  const lost = (p.unwritten || []).find((u) => u.thread === x.name); if (lost) return tone("problem", "report not saved", "✕", lost.why);
  if (x.report?.delivery === "failed") return tone("problem", "report not delivered", "✕");
  if (x.state === "working" || x.state === "starting") return WORK(); if (broken(state)) return broken(state);
  if (x.refused) return tone("problem", "merge refused", "✕", x.refused.why);
  const g = toReview(p, x); return g === "problems" ? tone("problem", "review: problems", "✕", lastReview(p, x).finding) : x.land?.ahead > 0 ? tone("ready", "Ready to merge", "↑") : null;
}
/** The project's coordinator. */
export function coordinatorTone(p) {
  const c = p.coordinator; if (c && (c.state === "blocked" || needsYou(c.last))) return NEEDS(); if (p.paused) return tone("needs", "paused", "⏸", p.paused);
  return p.undelivered > 0 ? tone("problem", "report not delivered", "✕") : c?.state === "working" ? WORK() : broken(c?.state);
}
/** The whole project: the most urgent of its coordinator and its threads. `stateOf(x)`: the state of a thread's session. */
export function projectTone(p, stateOf = () => "") {
  const all = [coordinatorTone(p), ...p.threads.map((x) => threadTone(p, x, stateOf(x)))]; for (const k of ["needs", "problem", "work", "ready"]) { const m = all.find((y) => y?.tone === k); if (m) return m; } return null;
}
/** A thread's report in its coordinator's conversation. It tells of a moment that is over, so only a reviewer's "PROBLEMS" (as lib/reports.ts reads it)
 *  colours the card; else a dot beside the words that are there anyway: green = it has stopped, amber = it asked, none = closed. */
export const reportTone = (kind, text) => (/REVIEW of [^\s:：]+\s*[:：][\s*_]*PROBLEMS\b/.test(String(text || "").slice(0, 2000)) ? tone("problem", "review: problems", "✕") : kind === "stopped" ? tone("ready", "stopped (thread)", "") : kind === "asking" ? tone("asked", "asks you", "") : null);
