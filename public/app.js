import { Terminal } from "/vendor/xterm.mjs";
import { FitAddon } from "/vendor/addon-fit.mjs";
import { WebLinksAddon } from "/vendor/addon-web-links.mjs";
import { marked } from "/vendor/marked.mjs";
import DOMPurify from "/vendor/purify.mjs";
import { t, setLang, getLang, translateStatic } from "/i18n.js";
import { cardRows, openThreads, parseNotice, parseQdOps, parseReport, plainWords, threadGroup } from "/pjtext.js";
import { STEPS, activityRows, compareDay, quotaBar, ranked, shownDay, withoutHours } from "/activity.js";
import { CODE, TABLE, askText, dictationOf, isZh, newSince, pauseSend, pieces, reader, spoken } from "/voice.js";
import { beforeNeed, byProject, coordinatorTone, counts, flat, lastReview, laterTimes, listRows, machineTrouble, answerOf, goesOn, menuSig, pickOf, signed, activity, needsYou, offlineWhy, plain, projectTone, reportOf, reportTone, sessionTone, seenStamp, stampOf, stillHandled, listState, dealtWith, wordsSeen, waitsInWords, markKeyOf, successorOf, threadTone } from "/home.js";
import { makeViewer, ownEntry, sizeText } from "/viewer.js";
import { isShelfLink, makeShelf, shownBy } from "/shelf.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// External images in transcripts could be tracking beacons: keep them as text, load nothing.
// The two switches in the top bar: the Soft look draws them, classic keeps the system's emoji.
const LINE = { sound: ["M3.5 6.75v4.5h3L11 15V3L6.5 6.75z", "M13 6.75a3.4 3.4 0 0 1 0 4.5M14.8 4.75a6.2 6.2 0 0 1 0 8.5"], bell: ["M4.5 12.5V8a4.5 4.5 0 0 1 9 0v4.5l1 1h-11zM7.5 15.5a1.6 1.6 0 0 0 3 0", ""] };
const lineIcon = (name, on) => `<svg class="look-icon" data-icon="${name}" data-on="${on ? 1 : 0}" viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${LINE[name][0]}"/>${on ? (LINE[name][1] ? `<path d="${LINE[name][1]}"/>` : "") : `<path stroke="var(--panel)" stroke-width="3" d="M2.5 2.5l13 13"/><path class="look-slash" d="M2.5 2.5l13 13"/>`}</svg>`;
const drawSwitch = (el, name, on, emoji) => { if (soft()) el.innerHTML = lineIcon(name, on); else el.textContent = emoji; };
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "IMG") {
    const src = node.getAttribute("src") || "";
    if (!src.startsWith("data:")) { node.removeAttribute("src"); node.removeAttribute("srcset"); node.setAttribute("alt", `[external image not loaded: ${src}]`); }
    else { node.classList.add("pic"); if (!node.closest("a")) { node.setAttribute("tabindex", "0"); node.setAttribute("role", "button"); } }      // opens in the viewer
  }
  if (node.tagName === "A" && isShelfLink(node.getAttribute("href"), location.href)) node.removeAttribute("href");      // its card opens it (shelf.js)
  if (node.tagName === "A") { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer"); }
});
const md = (s) => DOMPurify.sanitize(marked.parse(String(s ?? ""), { breaks: true, gfm: true }));
// Layout follows width, not device type: an iPad with a keyboard or a MacBook gets the desktop layout.
const wide = () => innerWidth >= 900;
// The session sidebar fits from iPad-portrait width up (narrower than the two-column dashboard).
const sideOn = () => innerWidth >= 760;
// A newer version of the page was fetched in the background (service worker): offer it, never reload on our own.
// Registered first thing — the notice can arrive while the page is still starting.
let updateSeen = false;
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (e.data?.t !== "updated" || updateSeen) return; updateSeen = true;
  setTimeout(() => toast(t("A new version is ready — tap to reload"), 20000, { href: location.hash || "#", kind: "done", reload: true }), 1500);
});
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

function ago(t) {
  const ms = Date.now() - (typeof t === "number" ? t : Date.parse(t));
  if (!isFinite(ms)) return "";
  const s = ms / 1000;
  if (s < 60) return "now"; if (s < 3600) return `${Math.floor(s / 60)}m`; if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
// Toasts sit at the top (below the header on phones, top-right on desktop) so they never cover the composer.
// Session events are clickable (open that session) and dismissable; plain notices never block taps.
function toast(msg, ms = 2500, opts = {}) {
  const box = $("#toasts"); if (!box) return;
  const el = document.createElement("div"), raw = [...rawOf].find(([said]) => String(msg).includes(said))?.[1]; if (raw) el.title = raw;
  el.className = `toast${opts.href ? " link" : ""}${raw ? " raw" : ""}${opts.kind ? " " + opts.kind : ""}`;
  el.innerHTML = `<span class="tmsg"></span>${opts.href ? `<button class="tx" aria-label="Dismiss">×</button>` : ""}`;
  el.querySelector(".tmsg").textContent = msg;
  const close = () => { el.classList.remove("on"); setTimeout(() => el.remove(), 200); };
  if (opts.href) el.onclick = (e) => { if (!e.target.closest(".tx")) { if (opts.reload) return location.reload(); location.hash = opts.href; } close(); };
  box.prepend(el); while (box.children.length > 3) box.lastElementChild.remove();
  requestAnimationFrame(() => el.classList.add("on"));
  setTimeout(close, ms);
}
// GET answers are remembered with the server's ETag: when nothing changed the server sends an empty 304 and the last
// copy is reused — on a slow link the polls then cost almost nothing.
const rawOf = new Map(); // what the page says about a machine that did not answer → the technical text, for the tooltip of the notice (see toast)
function unreachable({ label, raw }) { const said = t("{m} cannot be reached. {why}", { m: label, why: t(offlineWhy(raw)) }); if (rawOf.size > 30) rawOf.clear(); rawOf.set(said, raw); return said; }
const apiCache = new Map(); // path → { etag, data }
// `opts.keepalive`: the request goes on although the page is being closed (up to 64 kB).
async function api(path, body, opts = {}) {
  const hit = body ? null : apiCache.get(path);
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...opts } : hit ? { headers: { "if-none-match": hit.etag } } : {});
  if (r.status === 304 && hit) return hit.data;
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((d.unreachable && unreachable(d.unreachable)) || d.error || d.out || r.statusText), { changed: !!d.changed });
  const etag = body ? null : r.headers.get("etag");
  if (etag) { if (apiCache.size > 60) apiCache.clear(); apiCache.set(path, { etag, data: d }); }
  return d;
}
/** The only way a dialog is opened. It keeps its returnValue from the last time and Esc does not change it: after one OK, Esc would count as OK. */
const openDlg = (d) => { d.returnValue = ""; d.showModal(); };
const viewer = makeViewer({ t, openDlg, unreachable });      // pictures and files of this server: a layer over the page, never a page of its own
const short = (p) => (p || "").replace(/^\/(?:Users|home)\/[^/]+/, "~");
// mcp__server__tool → tool (full name on hover). A bare path shows the file name first, the folder dimmed after it,
// so the part that matters survives truncation on a phone.
const toolName = (n) => (/^mcp__/.test(n || "") ? n.split("__").pop() : n);
function pathHtml(p) {
  const s = short(p); const i = s.replace(/\/$/, "").lastIndexOf("/");
  return i < 0 ? `<span class="pb">${esc(s)}</span>` : `<span class="pp" title="${esc(s)}"><span class="pb">${esc(s.slice(i + 1))}</span><span class="pd">${esc(s.slice(0, i + 1))}</span></span>`;
}
const sumHtml = (x) => `<span class="ts">${/^[~/][^\s]*$/.test(short(x)) ? pathHtml(x) : esc(x)}</span>`;
const needsText = (n) => (n == null ? "" : typeof n === "string" ? n : n.text || n.question || JSON.stringify(n));
const outText = (o) => (o == null ? "" : typeof o === "string" ? o : o.result || o.text || o.headline || JSON.stringify(o));
// ───────────── accounts ─────────────
const accountsOf = (node) => (node ? nodeOf(node)?.data?.accounts : data.accounts) || [];
const multiAccount = (node = "") => accountsOf(node).length > 1;
const acctOf = (id, node = "") => accountsOf(node).find((a) => a.id === (id || "default"));
const acctLabel = (id, node = "") => {
  const a = acctOf(id, node); const local = a?.email ? a.email.split("@")[0] : "";
  const clash = local && accountsOf(node).some((b) => b.id !== a.id && (b.email || "").split("@")[0] === local);
  return local && !clash ? local : (id || "default");
};
const acctBadge = (id, node = "") => (multiAccount(node) ? `<span class="chip acct" title="${esc(acctOf(id, node)?.email || id)}">${esc(acctLabel(id, node))}</span>` : "");
function acctOptions(selected, node = "") {
  return accountsOf(node).map((a) => `<option value="${esc(a.id)}" ${a.id === selected ? "selected" : ""} ${a.loggedIn ? "" : "disabled"}>${esc(a.email || a.id)}${a.isDefault ? ` (${t("default")})` : ""}${a.loggedIn ? "" : ` — ${t("not logged in")}`}</option>`).join("");
}
const staleBlocked = (j) => j.tempo === "blocked" || j.state === "blocked" || (j.needs && j.state !== "done");
// A resumed/attached session keeps state "done" while it generates; only tempo turns "active".
// Prefer the transcript-derived phase (server) over the lagging state.json fields.
const ownState = (j) => (j.phase === "working" ? "working" : j.phase === "waiting" ? "blocked"
  : staleBlocked(j) ? "blocked" : j.phase === "idle" && j.state === "working" ? "done" : j.tempo === "active" ? "working" : j.state);
// Whether what waits still needs you is decided by listState (home.js), for sessions here and for Codex terminals in tmuxNeeds. The one list keeps
// handled questions as rows of its own (`rows`): it looks at those marks itself (aside).
const waitsFor = (rows) => ({ marks: rows ? { ...data.marks, later: null } : data.marks, projects: data.projects });
const jobState = (j, rows) => listState(ownState(j), j, waitsFor(rows));
// "Needs you" = the same answer jobState gives: a session state.json still calls blocked while Claude is already
// answering (transcript says working) is not waiting for you.
const isBlocked = (j) => jobState(j) === "blocked";
// "earlier": it waits still, but has been folded away. Where one session is shown by itself (its header, a plug-in) that is no state of its own.
const openState = (st) => (st === "earlier" ? "blocked" : st);
const stLabel = (st) => t(st); // state chips: working / blocked / done / failed …

// ───────────── plug-ins: optional extra features loaded from the server's config ("plugins") ─────────────
// A plug-in's browser module registers through window.QD: a block at the top of the dashboard (mounted once,
// updated on every refresh, so a half-typed text box survives), full pages at #/<name>, buttons in a session's
// header, and a refresh function called before the dashboard or its page renders. Its API lives under /api/p/<name>/.
// A plug-in that shows some sessions in a place of its own can keep them out of the dashboard and the sidebar
// (QD.hideJob); they stay reachable by link. QD.jobs() / QD.current() tell it what the page knows.
const plug = { tops: [], pages: {}, jobButtons: [], refresh: [], hide: [] };
const listedJobs = () => (plug.hide.length ? data.jobs.filter((j) => !plug.hide.some((f) => { try { return f(j); } catch { return false; } })) : data.jobs);
window.QD = {
  api, esc, md, toast, ago, short, $, t, lang: () => getLang(), poll: () => poll(),
  dashTop: (p) => plug.tops.push(p), page: (name, p) => (plug.pages[name] = p),
  jobButton: (fn) => plug.jobButtons.push(fn), onRefresh: (fn) => plug.refresh.push(fn),
  hideJob: (fn) => plug.hide.push(fn), jobs: () => data.jobs, jobState: (j) => openState(jobState(j)), current: () => cur,
  rerender: () => { const v = route().view; if (isHome(v)) renderDash(); else if (plug.pages[v]) renderPage(v); else { if ($("#meta")) $("#meta")._sig = ""; refreshMeta(); } },
};
const HOME_VIEWS = ["list", "proj", "usage"];   // the list (with what is selected in it), one project, the usage page
const isHome = (v) => HOME_VIEWS.includes(v);
const isDashView = (v) => isHome(v) || !!plug.pages[v];
// The home page and the sidebar became one list. The earlier ones stay behind a switch kept on this device.
// The one-list home page is opt-in for now ("Try the new home page" at the bottom of the old one): its owner found it confusing on first
// use, and it stays behind the switch until that is sorted out. Devices that never chose get the old page.
const newHome = () => store.get("home") === "new";
// The Soft look's signs of a state (home.js decides which): a fill for the whole card, or a dot before the name — each with a word or a glyph. In the
// classic look every one of these is "", and the page is written exactly as before.
const soft = () => look() === "soft", toneAttr = (m) => (m ? ` data-tone="${m.tone}"` : ""), filled = (m) => m?.tone === "needs" || m?.tone === "problem";
const toneDot = (m) => (m && !filled(m) ? `<span class="look-dot ${m.tone}"></span>` : ""), toneMark = (m) => (m && !filled(m) ? `<span class="look-mark" title="${t(m.word)}" aria-label="${t(m.word)}">${m.mark}</span>` : "");
const toneWord = (m) => (!filled(m) ? "" : `<span class="look-word ${m.tone}" title="${t(m.word)}">${m.word === "needs you" ? m.mark : `${m.mark} ${t(m.word)}`}</span> `), toneChip = (m) => (filled(m) ? `<span class="chip look-chip ${m.tone === "problem" ? "look-problem" : "blocked"}">${t(m.word)}</span>` : "");
const sessionOf = (x) => (x.agent === "claude" && x.id ? findJob(x.id, x.node) : null), threadSign = (p, x) => (soft() ? threadTone(p, x, sessionOf(x) ? jobState(sessionOf(x)) : "") : null);
// A session in a list: as the coordinator or the thread it is, else by its own state.
function sessionSign(s, codex) {
  if (!soft()) return null; const node = s.node || "";
  for (const p of data.projects || []) { if (!codex && p.coordinator?.id === s.id && (p.home || "") === node) return coordinatorTone(pjSeen(p)); const x = p.threads.find((y) => (y.node || "") === node && (codex ? y.codexId === s.id : y.agent === "claude" && y.id === s.id)); if (x && x.state !== "done" && x.state !== "gone") return threadTone(p, x, codex ? "" : jobState(s)); }
  return sessionTone(codex ? cxState(s) : jobState(s), isHandled(s));
}
function signReport(div, kind, text) {
  if (!soft()) return; const m = reportTone(kind, text), rh = div.querySelector(".rh"); rh.querySelectorAll(".look-dot, .look-chip").forEach((x) => x.remove()); delete div.dataset.tone; if (!m) return;
  div.dataset.tone = m.tone; if (filled(m)) rh.querySelector(".rstate").insertAdjacentHTML("afterend", toneChip(m)); else rh.insertAdjacentHTML("afterbegin", toneDot(m));
}
const refreshPlugins = () => Promise.all(plug.refresh.map((f) => Promise.resolve().then(f).catch((e) => console.warn(e))));
// Language: this device's own choice (the switch at the bottom of the dashboard), else the server's "lang" setting.
const LANGS = [["en", "English"], ["zh", "中文"]];
// The look is this device's choice, too: "soft" (the default; public/look-soft.css: rounder shapes, and a day of the activity map can be chosen) or "classic". Only index.html decides, before the first paint; here it is read from the page, so the two cannot differ.
const look = () => (document.documentElement.dataset.look === "soft" ? "soft" : "classic");
const lookLinks = () => `${t("Look")}: ${[["classic", t("Classic")], ["soft", t("Soft")]].map(([k, n]) => (k === look() ? `<b>${n}</b>` : `<a href="#" data-setlook="${k}">${n}</a>`)).join(" · ")}`;
// Both start from what this device saw last time (no waiting on the network) and are refreshed in the background;
// a changed server setting applies on the next open.
async function initLang() {
  let l = store.get("lang") || store.get("srvLang");
  const fresh = api("/api/ui").then((u) => { store.set("srvLang", u.lang || "en"); return u.lang; }).catch(() => null);
  if (!l) l = await fresh;
  setLang(l || "en"); translateStatic();
}
async function loadPluginUi() {
  let list = null; try { list = JSON.parse(store.get("plugins") || "null"); } catch {}
  const fresh = api("/api/plugins").then((x) => { store.set("plugins", JSON.stringify(x)); return x; }).catch(() => null);
  if (!list) list = (await fresh) || [];
  for (const p of list) {
    if (p.css) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = p.css; document.head.append(l); }
    if (p.ui) try { await import(p.ui); } catch (e) { console.warn(`plug-in ${p.name}:`, e); }
  }
}

// ───────────── state + polling + notifications ─────────────
let data = { jobs: [], transcripts: [], tmux: [], cwds: [], ptys: [] };
// ───────────── fleet: several machines in one page (hub forwards /n/<machine>/… to the others) ─────────────
let fleet = { self: null, nodes: [] };
const multiHost = () => (fleet.nodes || []).length > 0;
const nb = (node) => (node ? `/n/${encodeURIComponent(node)}` : ""); // URL prefix for a machine's API / WebSockets
const shelf = makeShelf({ t, viewer, nb, unreachable, sizeText, toast, changed: () => drawShelf() });      // files a session shows for some hours: their cards
const nodeOf = (node) => (fleet.nodes || []).find((n) => n.id === node);
const hostLabel = (node) => (node ? nodeOf(node)?.label || node : fleet.self?.label || "this machine");
const hostChip = (node) => (multiHost() ? `<span class="chip host${node && !nodeOf(node)?.online ? " off" : ""}" title="${node && !nodeOf(node)?.online ? "offline" : "machine"}">${esc(hostLabel(node))}</span>` : "");
const hrefOf = (view, id, node) => `#/${view}/${view === "tmux" ? encodeURIComponent(id) : id}${node ? "/" + node : ""}`;
const findJob = (id, node) => data.jobs.find((x) => x.id === id && (x.node || "") === (node || ""));
function mergeFleet(loc, fl) {
  fleet = fl || { self: null, nodes: [] };
  const tag = (arr, node, offline) => (arr || []).map((x) => ({ ...x, node, offline }));
  const out = { ...loc, jobs: tag(loc.jobs, "", false), transcripts: tag(loc.transcripts, "", false), tmux: tag(loc.tmux, "", false), codex: tag(loc.codex, "", false), projects: (loc.projects || []).map((p) => ({ ...p, home: "" })), shelves: { "": loc.shelf, ...Object.fromEntries(fleet.nodes.filter((n) => n.online).map((n) => [n.id, n.data?.shelf])) } };
  for (const n of fleet.nodes) if (n.data) {
    out.jobs.push(...tag(n.data.jobs, n.id, !n.online)); out.transcripts.push(...tag(n.data.transcripts, n.id, !n.online)); out.tmux.push(...tag(n.data.tmux, n.id, !n.online)); out.codex.push(...tag(n.data.codex, n.id, !n.online));
    // a project lives on the machine its coordinator runs on; seen from here, "this machine" in its record means that one
    for (const p of n.data.projects || []) out.projects.push({ ...p, home: n.id, roots: p.roots.map((r) => ({ ...r, node: r.node || n.id })), threads: p.threads.map((x) => ({ ...x, node: x.node || n.id })) });
  }
  if (fleet.nodes.length) {
    const t = (x) => (typeof x === "number" ? x : Date.parse(x) || 0);
    out.jobs.sort((a, b) => t(b.updatedAt) - t(a.updatedAt)); out.transcripts.sort((a, b) => t(b.mtime) - t(a.mtime));
  }
  return out;
}
let prevJobState = null;
const showAll = { done: false, tr: false };
// The last listing is kept on this device, so opening the page shows it at once (marked "updating…") while the
// fresh one is on its way. Only the lists are kept — never terminal or chat content.
// The snapshot only serves the next cold start, so it does not need to be fresh to the second: writing ~80 kB to
// localStorage is synchronous, and doing it on every poll was a regular hitch on tablets.
let snapLatest = null, snapAt = 0;
function saveSnapshot(loc, fl, now) {
  if (loc) snapLatest = { loc, fl };
  if (!snapLatest || (!now && Date.now() - snapAt < 60_000)) return;
  try { localStorage.setItem("snap", JSON.stringify({ at: Date.now(), ...snapLatest })); } catch {}
  snapAt = Date.now(); snapLatest = null;
}
addEventListener("pagehide", () => saveSnapshot(null, null, true));
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && saveSnapshot(null, null, true));
function loadSnapshot() {
  try {
    const s = JSON.parse(store.get("snap") || "null"); if (!s?.loc || Date.now() - s.at > 7 * 86400_000) return false;
    data = mergeFleet(s.loc, s.fl); data.shelves = {}; document.body.classList.add("stale"); $("#home").title = t("updating…"); return true;
  } catch { return false; }
}

// Contact with the server was lost (a poll failed, or none ran for a while: the device slept) and is back, or another server process answers
// than before. What was read from a session's screen until then may be long over, so it is not shown again before it has been read again.
let okAt = 0, lost = false;
const serverOf = (node) => { const n = node ? nodeOf(node) : null, q = (node ? n?.data?.machine : data.machine)?.quarterdeck; return node && !n?.online ? "offline" : `${q?.build}:${q?.startedAt}`; };
function contact() {
  const back = lost || (okAt && Date.now() - okAt > 15_000), now = cur ? serverOf(cur.node) : "", other = cur?.server && cur.server !== now; okAt = Date.now(); lost = false; if (cur) cur.server = now;
  if (back) { hn.menus.clear(); tAsk.menus.clear(); lookAtSel(); threadAsksTick(); }
  if (!cur || !(back || other)) return;
  if (!$("#promptCard").hidden) { $("#promptCard").hidden = true; readPrompt(cur); }
  streamsAlive(cur);
}
async function poll() {
  try {
    const [loc, fl] = await Promise.all([api("/api/sessions").catch((e) => { lost = true; throw e; }), api("/api/fleet").catch(() => null)]);
    data = mergeFleet(loc, fl); contact();
    saveSnapshot(loc, fl); document.body.classList.remove("stale");
    notifyTransitions();
    if (typingNow()) { pollPaintDue = true; return; }   // the lists can wait a second; a hitch while typing cannot
    pollPaint();
  } catch (e) { console.warn(e); }
}
// Typing (any text field, including an input method's candidate window) holds back the list refresh: rebuilding the
// side list and the header in the middle of a keystroke made typing stutter every few seconds on a tablet.
let typedAt = 0, composing = false, pollPaintDue = false;
const typingNow = () => composing || Date.now() - typedAt < 1200;
for (const ev of ["keydown", "input", "compositionupdate"]) document.addEventListener(ev, (e) => { if (e.target?.matches?.("textarea, input")) typedAt = Date.now(); }, true);
document.addEventListener("compositionstart", () => { composing = true; }, true);
document.addEventListener("compositionend", () => { composing = false; typedAt = Date.now(); }, true);
setInterval(() => { if (pollPaintDue && !typingNow()) pollPaint(); }, 400);
async function pollPaint() {
  pollPaintDue = false;
  try {
    const v = route().view;
    if (isHome(v)) { renderDash(); Promise.all([refreshPlugins(), loadStats()]).then(() => isHome(route().view) && renderDash()); }
    else if (plug.pages[v]) { await refreshPlugins(); renderPage(v); } else refreshMeta();
    renderSide();
    const blocked = newHome() ? listNow().needs.length : listedJobs().filter(isBlocked).length + data.tmux.filter((s) => tmuxNeeds(s)).length;
    const title = blocked ? `(${blocked}) Quarterdeck` : "Quarterdeck"; if (document.title !== title) document.title = title;
    const off = (fleet.nodes || []).filter((n) => !n.online).length; $("#home").title = off ? `${off} machine(s) offline` : "";
    const sw = $("#swBtn"); const swText = blocked ? `⚑ ${blocked}` : "☰"; if (sw.textContent !== swText) sw.textContent = swText; sw.classList.toggle("warn", !!blocked);
  } catch (e) { console.warn(e); }
}
// ── Sounds and reading aloud ──
// Sounds (off until switched on with the button in the header): a short rising chime when a session finishes, a lower
// falling one when something waits for you. Made with the Web Audio API — no files. Browsers allow sound only after a
// tap, so the button itself plays the chime once.
let audioCtx = null, prevAsking = null;
const soundOn = () => store.get("sound") === "1";
function chime(kind, force) {
  if (!force && !soundOn()) return;
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === "suspended") audioCtx.resume();
    const notes = kind === "ask" ? [[392, 0], [294, 0.22]] : [[659, 0], [880, 0.16]], t0 = audioCtx.currentTime + 0.02;
    for (const [hz, at] of notes) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain(); o.type = "sine"; o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(kind === "ask" ? 0.22 : 0.16, t0 + at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + (kind === "ask" ? 0.7 : 0.45));
      o.connect(g).connect(audioCtx.destination); o.start(t0 + at); o.stop(t0 + at + 0.8);
    }
  } catch {}
}
function refreshSoundBtn() { const b = $("#soundBtn"); if (b) { drawSwitch(b, "sound", soundOn(), soundOn() ? "🔈" : "🔇"); b.classList.toggle("on", soundOn()); } }
$("#soundBtn")?.addEventListener("click", () => { store.set("sound", soundOn() ? "0" : "1"); refreshSoundBtn(); if (soundOn()) { chime("done", true); toast(t("Sounds on: a chime when a session finishes, a lower one when something waits for you"), 4000); } });
refreshSoundBtn(); if (soft()) drawSwitch($("#notif"), "bell", false);              // until refreshBell knows better
// Reading aloud: the latest reply of the conversation on screen, with the device's own voice. Code, tables and
// tool output are left out — they are not meant for the ear. A second tap stops it.
const canSpeak = () => "speechSynthesis" in window && typeof SpeechSynthesisUtterance === "function";
function speakableText(el, left = () => t("(code left out)")) {
  const c = el.cloneNode(true);
  c.querySelectorAll("pre, table, details, .tool, .subrow, button, .st").forEach((x) => x.replaceWith(document.createTextNode(x.tagName === "PRE" || x.tagName === "TABLE" ? ` ${left(x.tagName)} ` : " ")));
  return c.innerText.replace(/https?:\/\/\S+/g, " ").replace(/[*_`#>|]+/g, " ").replace(/\s+/g, " ").trim();
}
function speakLatest() {
  if (!canSpeak()) return;
  if (voiceOn() && say.state.reading) return say.stop();
  const btn = $("#speak"); if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); btn.classList.remove("on"); btn.textContent = "🔊"; return; }
  const all = [...document.querySelectorAll("#events .ev.assistant:not(.live)")]; const last = all[all.length - 1]; if (!last) return toast(t("nothing to read yet"));
  if (voiceOn()) return say.retry(voiceText(last));            // so that typing, leaving and hiding the page stop it, too
  const text = speakableText(last); if (!text) return toast(t("nothing to read yet"));
  const zh = isZh(text), parts = pieces(text);
  btn.classList.add("on"); btn.textContent = "■";
  parts.forEach((p, i) => { const u = new SpeechSynthesisUtterance(p); u.lang = zh ? "zh-CN" : "en-US"; u.rate = 1.05; if (i === parts.length - 1) u.onend = u.onerror = () => { btn.classList.remove("on"); btn.textContent = "🔊"; }; speechSynthesis.speak(u); });
}
$("#speak")?.addEventListener("click", speakLatest);
if ($("#speak")) $("#speak").hidden = !canSpeak();
const ofSelfCheck = (name) => /^qd self-check( |$)/.test(name || "");   // the checks' throw-away sessions and projects (lib/selfname.ts): no toast, no vibration, no sound
function notifyTransitions() {
  const now = new Map(data.jobs.map((j) => [`${j.node}:${j.id}`, ownState(j)]));      // its own state: a mark that is set or taken back is no news
  if (prevJobState) for (const [id, st] of now) {
    const was = prevJobState.get(id);
    if (was && was !== st && (st === "blocked" || st === "done")) {
      const j = data.jobs.find((x) => `${x.node}:${x.id}` === id);
      if (ofSelfCheck(j.name) || (st === "blocked" && jobState(j) !== "blocked")) continue;      // …or it asks for nothing any more (a finished thread's old words)
      // a thread finishing is its coordinator's news (it gets the report); the coordinator's own turn ending is news only when it asks for you
      const pr = (data.projects || []).find((r) => ((j.node || "") === r.home && r.coordinator?.id === j.id) || r.threads.some((x) => x.agent === "claude" && x.id === j.id && (x.node || "") === (j.node || "")));
      if (pr && st === "done" && !(pr.coordinator?.id === j.id && /(^|\n)\s*\**NEEDS YOU:/.test(pr.coordinator.last || ""))) continue;
      const msg = st === "blocked" ? `${t("needs you")}: ${needsText(j.needs) || j.detail}` : `${t("done")}: ${outText(j.output) || j.detail}`;
      // System notifications now come from the server (Web Push), so only an in-page toast here.
      const h = hrefOf("job", j.id, j.node);
      if (location.hash !== h) toast(`${multiHost() ? `[${hostLabel(j.node)}] ` : ""}${j.name} — ${msg}`, 8000, { href: h, kind: st }); // already looking at it → no toast
      navigator.vibrate?.(120); chime(st === "blocked" ? "ask" : "done");
    }
  }
  prevJobState = now;
  // a thread that starts to wait at a question (its coordinator cannot answer those): the lower sound
  const asking = new Set((data.projects || []).filter((r) => !ofSelfCheck(r.name)).flatMap((r) => r.threads.filter((x) => x.state === "asking").map((x) => `${r.home}/${r.id}/${x.name}`)));
  if (prevAsking && [...asking].some((k) => !prevAsking.has(k))) chime("ask");
  prevAsking = asking;
}
// ───────────── push notifications (server → this device) ─────────────
const b64ToU8 = (b) => { const s = atob((b + "=".repeat((4 - (b.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
async function pushState() {
  if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window)) return "unsupported";
  const reg = await navigator.serviceWorker.getRegistration(); const sub = await reg?.pushManager.getSubscription();
  return sub ? "on" : "off";
}
async function refreshBell() { const st = await pushState().catch(() => "off"); drawSwitch($("#notif"), "bell", st === "on", st === "on" ? "🔔" : "🔕"); $("#notif").title = st === "on" ? t("Notifications are on for this device — tap to turn them off") : t("Notifications are off for this device — tap to turn them on"); }
const pushLabel = () => `${/iPhone/.test(navigator.userAgent) ? "iPhone" : /iPad/.test(navigator.userAgent) ? "iPad" : /Mac/.test(navigator.userAgent) ? "Mac" : "device"} · ${navigator.userAgent.match(/(Chrome|Safari|Firefox|Edg)\/[\d.]+/)?.[0] || ""}`;
// A device that had push switched on keeps it: the subscription is re-created if the browser dropped it (expired,
// app re-installed) and re-announced to the server on every open (the server may have forgotten it).
async function ensurePush() {
  try {
    if (!window.isSecureContext || !("PushManager" in window) || Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker.ready; let sub = await reg.pushManager.getSubscription();
    if (!sub && store.get("pushOn") !== "1") return;           // never switched on here
    if (!sub) { const { publicKey } = await api("/api/push/key"); sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(publicKey) }); }
    store.set("pushOn", "1");
    await api("/api/push/subscribe", { subscription: sub.toJSON(), label: pushLabel() });
    refreshBell();
  } catch (e) { console.warn("push:", e); }
}
// Bell = a switch for this device: on → one tap turns notifications off; off → one tap turns them on (and sends one
// test so you see it works). Off stays off: the page does not subscribe again on its own.
async function pushOff(sub) {
  store.set("pushOn", "0");
  const endpoint = sub.endpoint; await sub.unsubscribe().catch(() => {});
  await api("/api/push/unsubscribe", { endpoint });
  toast(t("Notifications are off on this device. Tap the bell to turn them on again."), 5000);
}
$("#notif").onclick = async () => {
  try {
    if (!window.isSecureContext) {
      const ios = /iPhone|iPad/.test(navigator.userAgent);
      return toast(ios ? t("Push needs the HTTPS address, opened from the Home Screen app (see README)") : t("Push needs HTTPS or localhost (see README)"), 6000);
    }
    if (!("PushManager" in window)) return toast(t("This browser has no Web Push. On iPhone: Share → Add to Home Screen, then open Quarterdeck from the Home Screen."), 7000);
    const reg = await navigator.serviceWorker.register("/sw.js"); await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub) { await pushOff(sub); return refreshBell(); }
    if (!sub) {
      if ((await Notification.requestPermission()) !== "granted") return toast(t("Notifications were not allowed"));
      const { publicKey } = await api("/api/push/key");
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(publicKey) });
      await api("/api/push/subscribe", { subscription: sub.toJSON(), label: pushLabel() });
    }
    store.set("pushOn", "1");
    const r = await api("/api/push/test", {});
    toast(`${t("Test sent to {n} device(s)", { n: r.push })}${r.telegram === null ? "" : `, Telegram ${r.telegram ? "ok" : "failed"}`}`, 4000);
  } catch (e) { toast(t("Push setup failed: {e}", { e: e.message }), 6000); }
  refreshBell();
};

// ───────────── all sessions as one flat list (sidebar, switcher) ─────────────
// Folded away under "Earlier": words that have waited for too long (listState), also those of a coordinator whose session does not call itself waiting.
const coordRec = (x) => (x.kind === "codex" ? null : (data.projects || []).find((r) => r.coordinator?.id === x.id && (r.home || "") === (x.node || "")));
const isEarlier = (x, st = x.kind === "codex" ? cxState(x) : jobState(x)) => st === "earlier" || (st !== "blocked" && st !== "working" && !isHandled(x) && !!coordRec(x) && needsYou(coordOf(coordRec(x))?.last) && oldWords(x));
const stCls = (st) => (st === "earlier" ? "" : st);                                  // no colour of its own (and ".earlier" is a button in a conversation)
const ageOf = (j, st) => (st === "earlier" && j.saidAt) || j.updatedAt;              // folded away: how old its words are, not when its state was last written
const oldWords = (j) => listState("blocked", j, waitsFor()) === "earlier";
const groupOf = (x, st) => (isPinned(x) ? "Pinned" : st === "blocked" ? "Needs you" : st === "working" ? "Running" : isEarlier(x, st) ? "Earlier" : isHandled(x) ? "Handled" : "Finished");
function allItems() {
  const order = { blocked: 0, working: 1 };
  const jobs = [...listedJobs()].sort((a, b) => (order[jobState(a)] ?? 2) - (order[jobState(b)] ?? 2));
  const flat = [
    ...jobs.map((j) => ({ files: filesOf(j), sign: sessionSign(j), tag: replacedTag(j), agent: "claude", href: hrefOf("job", j.id, j.node), node: j.node, cwd: j.cwd, x: j, st: jobState(j), group: groupOf(j, jobState(j)), cls: stCls(jobState(j)), name: j.name, sub: isBlocked(j) || jobState(j) === "earlier" ? needsText(j.needs) || j.detail : j.detail, age: ageOf(j, jobState(j)), key: `${j.name} ${j.id} ${j.detail} ${j.cwd} ${hostLabel(j.node)}` })),
    ...(data.codex || []).map((c) => { const st = cxState(c); return { files: filesOf(c), sign: sessionSign(c, true), agent: "codex", href: hrefOf("cx", c.id, c.node), node: c.node, cwd: c.cwd, x: c, st, group: groupOf(c, st), cls: st === "done" ? "" : stCls(st), name: c.title, sub: ((st === "blocked" || st === "earlier") && cxTmux(c)?.agent?.message) || short(c.cwd), age: cxStamp(c), key: `codex ${c.title} ${c.cwd} ${hostLabel(c.node)}` }; }),
    ...data.transcripts.map((t) => ({ files: filesOf(t), href: hrefOf("t", t.sessionId, t.node), node: t.node, group: "Interactive", cls: "", name: t.title, sub: t.lastPrompt, age: t.mtime, key: `${t.title} ${t.lastPrompt} ${t.cwd} ${hostLabel(t.node)}` })),
    ...data.tmux.filter((s) => !cxLinked(s)).map((s) => ({ sign: soft() && tmuxNeeds(s) ? sessionTone("blocked") : null, href: hrefOf("tmux", s.name, s.node), node: s.node, x: s, group: tmuxNeeds(s) ? "Needs you" : "tmux", cls: tmuxNeeds(s) ? "blocked" : "", name: `${s.agent ? s.agent.name + " · " : "tmux: "}${s.name}`, sub: s.agent?.message || `${s.command} · ${short(s.path)}`, age: s.agent?.at || s.activity, key: `tmux ${s.name} ${s.path} ${s.agent?.name || ""}` })),
    { href: "#/shell", group: "tmux", cls: "", name: "shell (tmux quarterdeck)", sub: t("persistent shell"), age: "", key: "shell Quarterdeck" },
    ...(fleet.nodes || []).filter((n) => n.online).map((n) => ({ href: `#/shell/main/${n.id}`, node: n.id, group: "tmux", cls: "", name: t("shell on {m}", { m: n.label }), sub: t("persistent shell (tmux)"), age: "", key: `shell ${n.label}` })),
  ];
  const rank = { Pinned: -1, "Needs you": 0, Earlier: 0.5, Running: 1, Handled: 9 };   // keeps every group together: pinned, then what needs you … handled last
  return flat.map((x, i) => [x, i]).sort((a, b) => (rank[a[0].group] ?? 2) - (rank[b[0].group] ?? 2) || a[1] - b[1]).map((x) => x[0]);
}
// The files a session shows that can be opened now: a small sheet with their number, wherever the session is listed. It changes no row's height.
const filesOf = (x) => (x ? shownBy(data.shelves, x.node, x.kind === "codex" ? x.id : x.sessionId).length : 0);
const threadFiles = (x) => (x.agent === "codex" ? shownBy(data.shelves, x.node, x.codexId).length : filesOf(sessionOf(x)));
/** …of a whole project, on its card: its coordinator's and its open threads' (a mark at each thread could break the card's lines anew). */
const projectFiles = (r, live) => (r.coordinator ? filesOf(findJob(r.coordinator.id, r.home)) : 0) + live.reduce((n, x) => n + threadFiles(x), 0);
const filesMark = (n) => (n ? `<small class="fm" title="${t("Files to look at · {n}", { n })}"><svg viewBox="0 0 10 12" width="9" height="11" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M1 1h5l3 3v7H1zM6 1v3h3"/></svg>${n}</small>` : "");
// `asks`: a row of the sidebar's "Needs you". It has the ✓ of the cards; one with a dialog open has none, and says why.
function itemHtml(it, extra = "", asks = false) {
  const mk = asks && it.x.kind !== "tmux" ? markBtn(it.x, it.st) : "", why = asks && !mk && !waitsInWords(speaker(it.x)) ? ` title="${t("It can only be answered: a question is, or may be, open on its screen")}"` : "";
  return `<a class="si ${it.cls} ${extra}${mk ? " can" : ""}"${why}${toneAttr(it.sign)} href="${it.href}"><div class="n">${toneDot(it.sign)}<b>${esc(it.name)}</b>${it.tag || ""}${toneMark(it.sign)}${filesMark(it.files)}${it.agent && multiAgent() ? `<span class="hn ag ${it.agent}">${it.agent === "codex" ? "Codex" : "Claude"}</span>` : ""}${multiHost() && it.node !== undefined ? `<span class="hn">${esc(hostLabel(it.node))}</span>` : ""}<i>${ago(it.age)}</i></div><div class="d">${toneWord(it.sign)}${esc(it.sign?.more || it.sub)}</div>${mk}</a>`;
}
function match(it, q) { return !q || q.toLowerCase().split(/\s+/).every((w) => it.key.toLowerCase().includes(w) || it.name.toLowerCase().includes(w)); }

// ───────────── finished sessions grouped by project (= folder on a machine) ─────────────
const projKey = (x) => `${x.node || ""}|${x.cwd || ""}`;
const projName = (cwd) => (cwd || "").replace(/\/+$/, "").split("/").pop() || "~";
function groupByProject(list, timeOf) {
  const m = new Map();
  for (const x of list) {
    const k = projKey(x); if (!m.has(k)) m.set(k, { k, node: x.node, cwd: x.cwd, items: [], last: 0 });
    const g = m.get(k); g.items.push(x); g.last = Math.max(g.last, timeOf(x));
  }
  return [...m.values()].sort((a, b) => b.last - a.last);
}
// ───────────── context: how full a session is ─────────────
// Shown in a session's header always, on its card once it is getting full. The limit is where this session compacted
// the last time; before its first compaction only the size is known.
const kTok = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n || 0));
function ctxChip(j, always) {
  const c = j.ctx; if (!c?.used) return "";
  const pct = c.limit ? Math.min(99, Math.round((c.used / c.limit) * 100)) : null, hot = pct !== null && pct >= 80;
  if (!always && !(pct !== null ? pct >= 60 : c.used >= 250_000)) return "";
  return `<span class="chip ctx ${hot ? "hot" : ""}" title="${t("Context in use. It compacts by itself near the limit; a fresh session with a handoff note keeps more than a compaction does.")}">${t("context")} ${kTok(c.used)}${c.limit ? "/" + kTok(c.limit) : ""}${c.compactions ? ` · ⟲${c.compactions}` : ""}</span>`;
}
async function handoff(j) {
  if (!confirm(t("Continue \"{name}\" in a fresh session?\nThis session is asked to write a handoff note; a new session then starts from it in the same folder with the same name. This one stays, marked handled.", { name: j.name }))) return;
  try { await api(nb(j.node) + "/api/handoff", { id: j.id }); toast(t("Asked for the handoff note — the new session starts when it is written"), 6000); cur.handoffWatch = j.id; await poll(); } catch (e) { toast(e.message, 8000); }
}
// ───────────── marks: pinned, handled — kept on the server, the same on every device ─────────────
const markKey = markKeyOf;
const isPinned = (x) => !!data.marks?.pinned?.[markKey(x)];
// Handled holds until the session does something again: then it is back in the pile to look at.
const isHandled = (x) => { const k = markKey(x); return stillHandled(x, data.marks?.handled?.[k], !!data.marks?.replaced?.[k]) || dealtWith(speaker(x), data.marks?.later?.[k]); };
// What shows whether a session waits in words, and since when: itself, or the terminal a Codex session runs in.
const speaker = (x) => (x?.kind === "codex" ? cxTmux(x) || x : x);
// A project's coordinator as the cards and bars show it: once the user has handled what it asked in words, it no longer asks.
function coordOf(r) {
  const c = r.coordinator, j = c && findJob(c.id, r.home); if (!j || !waitsInWords(j) || !dealtWith(j, data.marks?.later?.[markKey(j)])) return c;
  return asksNoMore(c);
}
const asksNoMore = (c) => ({ ...c, state: c.state === "blocked" ? "done" : c.state, last: String(c.last || "").replace(/((?:^|\n)\s*\**)NEEDS YOU:/g, "$1") });
// …nor once that has been folded away under "Earlier". (coordOf alone is for the ✓ there: it can still be handled.)
const pjSeen = (r) => { const c = coordOf(r), j = c && findJob(c.id, r.home); return { ...r, coordinator: j && oldWords(j) ? asksNoMore(c) : c }; };
// A session that was continued in a new one says so wherever it is listed; the tag leads there. (Rows and cards are links themselves, so it is not one.)
function replacedTag(j) {
  if (!data.marks?.replaced?.[markKey(j)]) return ""; const by = successorOf(data.marks.replaced, j.node, j.id, (id) => !!findJob(id, j.node));
  return `<small class="chip replaced"${by ? ` role="link" tabindex="0" data-successor="${hrefOf("job", by, j.node)}"` : ""} title="${t(by ? "Continued in a new session — tap to open that one" : "Continued in a new session, which has been closed")}">${t("replaced")}</small>`;
}
{ const open = (e) => { const x = e.target.closest?.("[data-successor]"); if (!x || (e.type === "keydown" && e.key !== "Enter")) return; e.preventDefault(); e.stopPropagation(); if ($("#findDlg").open) $("#findDlg").close(); location.hash = x.dataset.successor; };
  for (const ev of ["click", "keydown"]) document.addEventListener(ev, open, true); }
async function setMark(items) { try { data.marks = await api("/api/marks", { items }); pollPaint(); return true; } catch (e) { toast(e.message); return false; } }
// ───────────── a project = a folder on a machine; its page is the dashboard narrowed to that folder ─────────────
const projHref = (cwd, node) => `#/proj/${encodeURIComponent(cwd || "")}${node ? "/" + node : ""}`;
const projNow = () => { const r = route(); return r.view === "proj" ? { cwd: r.id || "", node: r.node || "" } : null; };
const inProj = (p) => (x) => !p || ((x.node || "") === p.node && (x.cwd || x.path || "") === p.cwd);
const projMem = { key: "", html: "" };
async function loadProjMem(p) {
  const key = `${p.node}|${p.cwd}`; if (projMem.key === key) return; projMem.key = key; projMem.html = "";
  try {
    const m = await api(`${nb(p.node)}/api/memory?profile=default&dir=${encodeURIComponent(p.cwd)}`);
    const kb = (b) => (b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);
    projMem.html = m.layers.length ? `<details class="pmem"><summary>${t("Memory a session here loads")} · ${m.layers.length}</summary>` + m.layers.map((l) => `<div class="ml"><span class="mlk">${esc(t(l.label))}</span><span class="mlp">${pathHtml(l.path)}</span><span class="mls">${kb(l.bytes)}</span></div>`).join("") + `</details>` : "";
  } catch { projMem.html = ""; }
  if (projMem.key === key && projNow()) renderDash();
}
// ───────────── the project a session belongs to ─────────────
const pjOfCur = () => (cur ? (data.projects || []).find((r) => (cur.kind === "job" && (cur.node || "") === r.home && r.coordinator?.id === cur.id) || r.threads.some((x) => threadIsCur(x))) : null);
const threadIsCur = (x) => !!cur && (x.node || "") === (cur.node || "") && ((cur.kind === "job" && x.agent !== "codex" && x.id === cur.id) || (cur.kind === "codex" && x.codexId === cur.id) || (cur.kind === "tmux" && x.tmux === cur.id));
const curIsCoord = () => { const p = pjOfCur(); return !!p && cur.kind === "job" && (cur.node || "") === p.home && p.coordinator?.id === cur.id; };
const threadSession = (x) => (x.agent === "codex" ? (x.codexId ? { q: `codex=${encodeURIComponent(x.codexId)}`, target: x.tmux ? `tmux:${x.tmux}` : "" } : null)
  : (() => { const j = findJob(x.id, x.node); return j?.sessionId ? { q: `session=${encodeURIComponent(j.sessionId)}`, target: `job:${x.id}` } : null; })());

// ───────────── mini chat: another session's conversation in a small space ─────────────
// Used where a second conversation is shown next to (or inside) the one you are in: a thread beside its coordinator,
// a thread opened up under its report. It is a simpler reading of the same stream — what was said, tools as one line
// each — with a box to talk to that session. Questions as buttons, attachments and the rest are in the full view.
function miniChat(host, o) {
  host.innerHTML = `<div class="mc-ev"></div><button type="button" class="mc-jump" hidden>↓ ${t("latest")}</button><div class="mc-live" hidden></div><div class="mc-status" hidden></div>${o.composer ? `<form class="mc-form"><textarea rows="1" placeholder="${t("Message to {n}…", { n: esc(o.name || "") })}"></textarea><button class="primary">${t("Send")}</button></form>` : ""}`;
  const evs = host.querySelector(".mc-ev"), liveEl = host.querySelector(".mc-live"), jump = host.querySelector(".mc-jump"), statusEl = host.querySelector(".mc-status"); let ws = null, closed = false, tools = null;
  let busy = false, step = "", run = null, started = false;
  const status = () => { const on = busy && (step || run); statusEl.hidden = !on; if (on) statusEl.innerHTML = `<span class="mc-spin"></span>${esc(step || t("working"))}${run ? ` · ${esc(String(run.secs))}${run.lines != null ? " · " + t("{n} lines of output", { n: run.lines }) : ""}` : ""}`; };
  const scroller = o.scroller || evs; const atEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  const add = (cls, html, text) => { const d = document.createElement("div"); d.className = `mc ${cls}`; if (html !== null) d.innerHTML = html; else d.textContent = text; evs.appendChild(d); tools = null; while (evs.children.length > (o.limit || 200)) evs.firstChild.remove(); return d; };
  const onEv = (e) => {
    if (e.k === "user" && started && !parseNotice(e.text)) { const d = document.createElement("div"); d.className = "mc-sep"; const at = Date.parse(e.ts); d.textContent = at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""; evs.appendChild(d); }
    started = true;
    if (e.k === "user") { const r = parseReport(e.text), n = r ? null : parseNotice(e.text); if (r) add("note", null, `↩ ${r.name}: ${r.body.slice(0, 160)}`); else if (n !== null) add("note", null, `ℹ ${n.slice(0, 120)}`); else { evs.querySelectorAll(".mc.user.pending").forEach((p) => p.dataset.text === e.text.replace(/\s+/g, " ").trim() && p.remove()); add("user", null, e.text); } }
    else if (e.k === "assistant" && e.text) { liveEl.hidden = true; add("assistant", md(e.text)); step = ""; run = null; status(); }
    else if (e.k === "tool") {                                // consecutive tools share one line: the last one, and how many
      if (!tools) { const d = add("tool", ""); tools = { d, n: 0 }; }
      tools.n++; tools.d.innerHTML = `<span class="tn">${esc(toolName(e.name))}</span> ${esc(String(e.summary || "").slice(0, 90))}${tools.n > 1 ? `<span class="tc">+${tools.n - 1}</span>` : ""}`;
      step = `${toolName(e.name)} ${String(e.summary || "").slice(0, 70)}`; run = null; status();
    }
    else if (e.k === "note" && (e.kind === "compact" || e.kind === "recap")) add("note", null, (e.kind === "compact" ? "⟲ " : "※ ") + String(e.text).slice(0, 200));
  };
  const connect = () => {
    if (closed || !host.isConnected) return;
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${nb(o.node)}/ws/tail?${o.q}&limit=${o.limit || 120}${o.live && o.target ? "&target=" + encodeURIComponent(o.target) : ""}`);
    ws.onopen = () => { if (!o.unwatched) ws.send(JSON.stringify({ t: "vis", v: true })); };   // a watched session sends no "finished" push
    ws.onmessage = (m) => {
      let d; try { d = JSON.parse(m.data); } catch { return; } const stick = atEnd();
      if (d.t === "live") { liveEl.hidden = !d.text; liveEl.textContent = (d.text || "").slice(-600); }
      else if (d.t === "run") { run = d.run || null; status(); return; }
      else if (d.t === "events") { if (d.initial) { evs.innerHTML = ""; tools = null; started = false; } (d.evs || []).forEach(onEv); if (d.initial) { step = ""; status(); } }
      else return;
      if (stick || d.initial) scroller.scrollTop = scroller.scrollHeight; else if (d.t === "events" && (d.evs || []).length) jump.hidden = false;
    };
    ws.onclose = () => { if (!closed) setTimeout(connect, 3000); };
  };
  connect();
  scroller.addEventListener("scroll", () => { if (atEnd()) jump.hidden = true; }, { passive: true });
  jump.onclick = () => { scroller.scrollTop = scroller.scrollHeight; jump.hidden = true; };
  const form = host.querySelector(".mc-form");
  if (form) {
    const ta = form.querySelector("textarea"); const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(140, ta.scrollHeight + 2) + "px"; };
    ta.addEventListener("input", grow);
    form.onsubmit = async (e) => {
      e.preventDefault(); const text = ta.value.trim(); if (!text || !o.target) return;
      const p = add("user pending", null, text); p.dataset.text = text.replace(/\s+/g, " ").trim(); scroller.scrollTop = scroller.scrollHeight; ta.value = ""; grow();
      try { const r = await api(nb(o.node) + "/api/send", { target: o.target, text, shown: shownAs(null, 0, newToken()) }); if (r.stuck) { p.remove(); ta.value = text; toast(t("Pasted into the terminal but not submitted — open the Terminal view and press ⏎")); } }
      catch (err) { p.remove(); ta.value = text; toast(err.message, 6000); }
    };
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && ((wide() && !e.shiftKey) || e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); } });
  }
  return { close() { closed = true; try { ws?.close(); } catch {} }, focus() { form?.querySelector("textarea")?.focus(); }, setBusy(b) { if (busy !== b) { busy = b; if (!b) { step = ""; run = null; } status(); } } };
}
// ───────────── a thread beside its coordinator ("Threads" view, wide screens) ─────────────
const peer = { chat: null, key: "", headSig: "" };
function peerClose() { peer.chat?.close(); peer.chat = null; peer.key = ""; peer.headSig = ""; if ($("#peerBody")) $("#peerBody").innerHTML = ""; if ($("#peer")) { $("#peer").style.flex = ""; $("#session").classList.remove("pjmode"); $("#session").style.removeProperty("--coordw"); } }
// Which thread stands in the pane. None open = no pane, whatever was chosen last — but one that finishes while a message to it is being written, or on
// its way, stays until that is gone: closing the pane would lose the text.
const peerBusy = () => !!$("#peerBody textarea")?.value.trim() || !!$("#peerBody .mc.user.pending");
function peerThread() { const p = pjOfCur(); if (!p) return null; if (!openThreads(p.threads).length) return (peerBusy() && p.threads.find((x) => peer.key.startsWith(`${p.id}/${x.name}/`))) || null; const want = store.get(`peer:${p.id}`); const live = p.threads.filter((x) => (x.state !== "gone" && x.state !== "done") || x.name === want); return live.find((x) => x.name === want) || live.find((x) => x.state === "working") || live[0] || null; }
const PEER_W = [34, 50, 66];
const peerW = () => { const v = Number(store.get("peerW")); return PEER_W.includes(v) ? v : 50; };
const peerCollapsed = () => store.get("peerCol") === "1";
// widths of the two columns, and of the message box under the coordinator's column
function peerLayout() {
  const on = !!cur && cur.tab === "pj" && !!peerThread(), col = on && peerCollapsed(), w = peerW();
  if ($("#peer").hidden === on) { const stick = following(), c = $("#chat"); $("#peer").hidden = !on; $("#panes").classList.toggle("pjsplit", on); if (stick) c.scrollTop = c.scrollHeight; }      // the text gets another width: who was at its end stays there
  $("#peer").classList.toggle("col", col); $("#peer").style.flex = !on ? "" : col ? "0 0 40px" : `0 0 ${w}%`;
  $("#session").classList.toggle("pjmode", on); $("#session").style.setProperty("--coordw", !on ? "100%" : col ? "calc(100% - 40px)" : `${100 - w}%`);
}
function renderPeer() {
  if (!cur || cur.tab !== "pj") return; const p = pjOfCur(), x = peerThread(), head = $("#peerHead");
  peerLayout();
  if (!x) return peerClose();                                 // no open thread: the conversation has the whole width, the thread bar says why
  if (peerCollapsed()) {                                      // a narrow rail: which thread, its state, and the way back
    peer.chat?.close(); peer.chat = null; peer.key = ""; $("#peerBody").innerHTML = "";
    const html = `<button class="icon" id="peerExp" title="${t("Show the thread")}">«</button><span class="prail ${x.state}"><i></i>${esc(x.title || x.name)}</span>`;
    if (peer.headSig !== html) { peer.headSig = html; head.innerHTML = html; head.querySelector("#peerExp").onclick = () => { store.set("peerCol", "0"); peer.headSig = ""; renderPeer(); }; }
    return;
  }
  const j = x.agent === "claude" ? findJob(x.id, x.node) : null;
  const html = `<b>${esc(x.title || x.name)}</b>${agentTag(x.agent === "codex")}${multiHost() ? hostChip(x.node) : ""}<span class="tstate ${x.state}">${t(TSTATE[x.state] || x.state)}</span>${j ? ctxChip(j, false) : ""}${x.land?.ahead > 0 ? `<span class="tland">${t("to merge")}</span>` : ""}<span class="spacer"></span>${x.state === "asking" ? `<a class="chip blocked" href="${threadHref(x)}">${t("it asks you — open it")}</a>` : ""}<a class="mini-link" href="${threadHref(x)}">${t("Open")}</a><button class="icon" id="peerWBtn" title="${t("Narrower / wider")}">⇔</button><button class="icon" id="peerColBtn" title="${t("Hide the thread")}">»</button>`;
  if (peer.headSig !== html) {
    peer.headSig = html; head.innerHTML = html;
    head.querySelector("#peerWBtn").onclick = () => { store.set("peerW", String(PEER_W[(PEER_W.indexOf(peerW()) + 1) % PEER_W.length])); peerLayout(); };
    head.querySelector("#peerColBtn").onclick = () => { store.set("peerCol", "1"); peer.headSig = ""; renderPeer(); };
  }
  peer.chat?.setBusy(x.state === "working");
  const ses = threadSession(x), key = ses ? `${p.id}/${x.name}/${ses.q}` : "";
  if (key === peer.key) return;
  peer.chat?.close(); peer.chat = null; peer.key = key;
  if (!ses) { $("#peerBody").innerHTML = `<div class="empty">${t(x.state === "starting" ? "starting…" : "nothing to show yet")}</div>`; return; }
  peer.chat = miniChat($("#peerBody"), { node: x.node, q: ses.q, target: ses.target, name: x.title || x.name, composer: true, live: x.agent === "claude", limit: 160, scroller: null });
  peer.chat.setBusy(x.state === "working");
}
function peerSelect(name) { const p = pjOfCur(); if (!p) return; store.set(`peer:${p.id}`, name); store.set("peerCol", "0"); $("#threadBar")._html = ""; renderThreadBar(); renderPeer(); }
// ───────────── thread bar: in the coordinator's conversation or in one of its threads, the others are one tap away ─────────────
function threadBarHtml() {
  if (!cur) return "";
  const mine = threadIsCur, p = pjOfCur(); if (!p) return "";
  const sel = cur.tab === "pj" ? peerThread()?.name : "";
  const c = pjSeen(p).coordinator, asks = /(^|\n)\s*\**NEEDS YOU:/.test(c?.last || ""), onCoord = cur.kind === "job" && (cur.node || "") === p.home && c?.id === cur.id;
  const tab = (href, label, cls, on, mark, tn = "") => `<a class="tb ${cls} ${on ? "on" : ""} ${tn && tn === sel ? "sel" : ""}" href="${href}" ${tn ? `data-tn="${esc(tn)}"` : ""}><i></i>${esc(label)}${mark}</a>`;
  return `<a class="tbp" href="${projHref(p.roots[0].cwd, p.roots[0].node)}" title="${t("Open this project")}">${esc(p.name)}</a>` +
    (c ? tab(hrefOf("job", c.id, p.home), "◆ " + (findJob(c.id, p.home)?.name || t("Coordinator")), asks || c.state === "blocked" ? "asking" : c.state === "working" ? "working" : "idle", onCoord, "") : "") +
    p.threads.filter((x) => (x.state !== "gone" && x.state !== "done") || mine(x) || (sel && sel === x.name)).sort((a, b) => (b.state === "asking") - (a.state === "asking"))
      .map((x) => tab(threadHref(x), (x.state === "asking" ? "⚑ " : "") + (x.title || x.name), x.state + (sel === x.name && peerCollapsed() ? " folded" : ""), mine(x), x.land?.ahead > 0 ? `<b title="${t("to merge")}">↑</b>` : "", x.name)).join("") +
    doneBit(p, cur.tab === "pj" && !peerThread());
}
// The end of the bar: how many are finished. In the Threads view without an open thread (`alone`) it is the line that says why there is no pane.
function doneBit(p, alone) {
  const n = p.threads.filter((x) => x.state === "done").length, link = (text) => (n ? `<a class="tbdone" href="${projHref(p.roots[0].cwd, p.roots[0].node)}" title="${t("Finished threads — on the project page")}">${text}</a>` : "");
  if (!alone) return link(`✓ ${n}`);
  return `<span class="tbnone">${t(p.threads.length ? "no open threads" : "this project has no threads yet")}${n ? " ·" : ""}</span>${link(t("{n} finished", { n }))}`;
}
// A tap on a thread's name, on a wide screen in the coordinator's conversation: show that thread beside the coordinator;
// a tap on the one that is showing folds its pane away, another tap brings it back. (Its own page: "Open" in the pane.)
function threadBarTap(name) {
  const p = pjOfCur(); if (!p) return;
  if (cur.tab !== "pj") { store.set(`peer:${p.id}`, name); store.set("peerCol", "0"); setTab("pj", true); return; }
  if (peerThread()?.name === name) { store.set("peerCol", peerCollapsed() ? "0" : "1"); $("#threadBar")._html = ""; renderThreadBar(); return; }
  peerSelect(name);
}
// ── Threads that wait at a question: the question comes to where the user is ──
// In any conversation of a project, the threads stopped at a choice are listed above the message box with their
// choices as buttons. A plain choice is answered right there; anything richer (several answers, steps, typing) opens the thread.
const tAsk = { menus: new Map(), busy: false, sent: new Map() };
const simpleMenu = (m) => !!m && !m.multiSelect && !m.hasTabs && Array.isArray(m.options) && m.options.length > 0 && m.options.every((o) => o.checked === null || o.checked === undefined);
/** Its options can be buttons: only where the screen was read with certainty (`sure`, menu.ts), under its own question, and not while the
 *  cursor is in the text field: there a number is text. Everything else is answered in the session. */
const offered = (m) => simpleMenu(m) && signed(m) && !!m.sure && !m.typing && !!plain(m.title);
/** What a menu asks. A plan is Markdown and drawn like the conversation, all of it. A link says where it leads. Where drawing would
 *  hide something else (a comment, a tag, a picture, a reference; not in code) it is shown as it is written. */
const hides = (s) => /<[a-z!\/?]|!\[|^\s*\[[^\]]+\]:/im.test(s.replace(/^( *)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ *\2 *$/gm, "").replace(/(`+)[^`\n][^\n]*?\1/g, ""));
const planHtml = (s) => (hides(s) ? `<pre>${esc(s)}</pre>` : md(s).replace(/<a [^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, (x, to, said) => (said === to ? x : `${x} <small>(${to})</small>`)));
const titleHtml = (m, cls) => (!m.title ? "" : m.plan === undefined ? `<div class="${cls}">${esc(m.title)}</div>` : `<div class="${cls} plan"><b>${t("The plan")}</b>${planHtml(m.plan)}<p>${esc(m.title.split("\n").pop())}</p></div>`);
const choices = (m) => m.options.filter((o) => o.kind === "option");
// What an answer is for, sent with it: the server compares it with the session's screen and record at the moment it writes, and
// refuses (`changed`) if something else is asked by then. A machine with an older Quarterdeck does not compare (`checksShown`).
// `n`: the option that is tapped (0: the row that submits); the server presses its number only where that very option stands.
// `answer`: for Enter, what it hands in (answerOf); the server presses it only when that and nothing else stands there.
const shownAs = (menu, act, token, n, answer) => ({ menu: menuSig(menu), ...(n === undefined ? {} : { pick: pickOf(menu, n) }), ...(answer ? { confirm: answer } : {}), ...(act ? { act } : {}), token });
const checksShown = (node) => ((node ? nodeOf(node)?.data?.machine : data.machine)?.quarterdeck?.protocol || 0) >= 3;
const newToken = () => Math.random().toString(36).slice(2, 12);
// Presses an option's number, but only if the session still shows the question the user saw: the whole menu, and nothing written
// to its record since (two questions can read the same). `was`: { menu, act } as drawn. onSend runs just before.
async function answerMenu(node, id, was, n, onSend) {
  const [now, job] = await Promise.all([api(nb(node) + "/api/prompt", { target: `job:${id}` }).then((d) => d.menu), api(nb(node) + "/api/sessions").then((d) => d.jobs.find((j) => j.id === id))]);
  if (!was || !job || !offered(now) || menuSig(now) !== menuSig(was.menu) || activity(job) !== was.act) return { changed: true, menu: now || null };
  onSend(); try { await api(nb(node) + "/api/keys", { target: `job:${id}`, data: String(n), shown: shownAs(was.menu, was.act, newToken(), +n) }); } catch (e) { if (e.changed) return { changed: true, menu: null }; throw e; } return { changed: false };
}
async function threadAsksTick() {
  const el = $("#threadAsks"); if (!el) return;
  const p = cur && !$("#session").hidden ? pjOfCur() : null;
  const asking = p ? p.threads.filter((x) => x.state === "asking" && !threadIsCur(x)) : [], sk = (x) => `${x.node || ""}/${x.id || x.name}`;      // by session: another project can have a thread of the same name
  if (!asking.length) { tAsk.menus.clear(); if (!el.hidden) { el.hidden = true; el.innerHTML = ""; el._html = ""; fitTerm(); } return; }
  if (!tAsk.busy) {
    tAsk.busy = true;
    try { await Promise.all(asking.filter((x) => x.agent === "claude" && x.id).map(async (x) => { try { const d = await api(nb(x.node) + "/api/prompt", { target: `job:${x.id}` }); tAsk.menus.set(sk(x), { menu: d.menu || null, act: activity(findJob(x.id, x.node)) }); } catch {} })); } finally { tAsk.busy = false; }
  }
  for (const k of [...tAsk.menus.keys()]) if (!asking.some((x) => sk(x) === k)) tAsk.menus.delete(k);
  if (pjOfCur()?.id !== p.id) return;                                             // the user has gone elsewhere meanwhile
  const html = asking.map((x) => {
    const m = tAsk.menus.get(sk(x))?.menu, ok = offered(m), sent = tAsk.sent.get(sk(x)) > Date.now() - 6000;
    const opts = ok ? choices(m).map((o) => `<button type="button" class="ta-opt" data-sk="${esc(sk(x))}" data-node="${esc(x.node || "")}" data-id="${esc(x.id)}" data-n="${o.n}" ${sent ? "disabled" : ""}><b>${o.n}.</b> ${esc(o.label)}${o.desc ? `<small>${esc(o.desc)}</small>` : ""}</button>`).join("") : "";
    const what = (m?.sure !== false && m?.title) || x.note || t("waits for your answer");
    return `<div class="ta"><div class="ta-h"><span class="chip blocked">⚑ ${esc(x.title || x.name)}</span><span class="ta-q${ok ? " all" : ""}">${esc(ok ? m.title : String(what).slice(0, 400))}</span><a class="ta-open" href="${threadHref(x)}" data-open="${esc(x.name)}">${t(ok ? "Open" : "Open to answer")}</a></div>${opts ? `<div class="q-auto" data-auto="${esc(sk(x))}"></div><div class="ta-opts">${opts}</div>` : ""}</div>`;
  }).join("");
  if (el._html !== html) { el._html = html; el.innerHTML = html; } el._shown = new Map(tAsk.menus); el.querySelectorAll("[data-auto]").forEach((x) => showAuto(x, tAsk.menus.get(x.dataset.auto)?.menu));
  if (el.hidden) { el.hidden = false; fitTerm(); }
  if (!el._wired) {
    el._wired = true;
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("button.ta-opt"), o = e.target.closest("a[data-open]"), p = pjOfCur();
      if (o && p && wide() && curIsCoord()) { e.preventDefault(); store.set(`peer:${p.id}`, o.dataset.open); store.set("peerCol", "0"); if (cur.tab !== "pj") setTab("pj", true); else peerSelect(o.dataset.open); return; }
      if (!b) return; const { sk: k, node, id, n } = b.dataset;                      // the button says which session it answers, whatever is open by now
      // the question may have changed since it was drawn: answer only if the thread still shows the same one
      try {
        const r = await answerMenu(node, id, el._shown.get(k), n, () => {
          tAsk.sent.set(k, Date.now()); el.querySelectorAll(`button.ta-opt[data-sk="${CSS.escape(k)}"]`).forEach((y) => (y.disabled = true)); b.classList.add("sending");
        });
        if (r.changed) { tAsk.menus.delete(k); el._html = ""; toast(t("The question changed — look again")); threadAsksTick(); return; }
        setTimeout(threadAsksTick, 900); setTimeout(() => { poll(); }, 1500);
      } catch (err) { tAsk.sent.delete(k); toast(err.message); el._html = ""; threadAsksTick(); }
    });
  }
}
setInterval(() => { if (!document.hidden) threadAsksTick(); }, 3000);
function renderThreadBar() {
  const el = $("#threadBar"); if (!el) return; const html = threadBarHtml();
  if (el._html !== html) { el._html = html; el.innerHTML = html; el.querySelector(".tb.on")?.scrollIntoView({ block: "nearest", inline: "center" }); }
  el.hidden = !html;
  if (!el._wired) { el._wired = true; el.addEventListener("click", (e) => { const a = e.target.closest("a[data-tn]"); if (a && wide() && curIsCoord() && !e.metaKey && !e.ctrlKey) { e.preventDefault(); threadBarTap(a.dataset.tn); } }); }
  renderPeer();
}
// On a phone the thread bar's tabs are small. A horizontal swipe that STARTS AT THE EDGE of the screen goes to the
// next or previous conversation of the project (a swipe that starts inside the text belongs to tables and code).
{
  let sw = null; const EDGE = 26;
  const order = () => [...$("#threadBar").querySelectorAll("a.tb")];
  $("#session").addEventListener("touchstart", (e) => {
    sw = null; if (wide() || e.touches.length !== 1 || $("#threadBar").hidden || e.target.closest("#turnNav, #askFab, #askPanel, #xterm")) return;
    const x = e.touches[0].clientX; if (x > EDGE && x < innerWidth - EDGE) return;
    sw = { x, y: e.touches[0].clientY, right: x >= innerWidth - EDGE };
  }, { passive: true });
  $("#session").addEventListener("touchend", (e) => {
    const s0 = sw; sw = null; if (!s0) return; const tch = e.changedTouches[0], dx = tch.clientX - s0.x, dy = tch.clientY - s0.y;
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6 || (s0.right ? dx > 0 : dx < 0)) return;      // inward, mostly horizontal, far enough
    const tabs = order(), i = tabs.findIndex((a) => a.classList.contains("on")), to = tabs[i + (s0.right ? 1 : -1)];
    if (to) { location.hash = to.getAttribute("href"); navigator.vibrate?.(8); }
  }, { passive: true });
}
// ───────────── a project's coordinator: one conversation that hands work to threads (Claude Code and Codex, on any machine) ─────────────
const pjRec = (p) => (data.projects || []).find((x) => (x.roots[0].node || "") === (p.node || "") && x.roots[0].cwd === p.cwd);
const TSTATE = { starting: "starting", working: "working", idle: "stopped (thread)", asking: "asks you", gone: "closed", offline: "machine offline", done: "task finished" };
const threadHref = (t) => (t.agent === "claude" ? hrefOf("job", t.id, t.node) : t.codexId ? hrefOf("cx", t.codexId, t.node) : hrefOf("tmux", t.tmux, t.node));
// The first thing on the home page: every coordinated project in one glance — what its coordinator said last (or what
// it needs from you) and its threads. A card opens the project. On a phone a strip of small cards with counts; beside
// the sidebar (`wide`) larger ones, on which every open thread is a link.
function renderPjStrip(show) {
  const el = $("#pjStrip"); if (!el) return; const ps = show ? (data.projects || []).map(pjSeen) : [], big = wide();
  const html = ps.map((r) => {
    const c = r.coordinator, last = c?.last || "", need = (last.match(/(?:^|\n)\s*\**NEEDS YOU:\**\s*([\s\S]*)/) || [])[1] || "", asks = !!need || c?.state === "blocked";
    const live = openThreads(r.threads), run = live.filter((x) => x.state === "working").length, merge = live.filter((x) => x.land?.ahead > 0).length, ask = live.filter((x) => x.state === "asking").length;
    const line = big ? plainWords(need || last).slice(0, 500) : (need || last).replace(/[*`#>]/g, "").replace(/\s+/g, " ").trim().slice(0, 150), href = projHref(r.roots[0].cwd, r.roots[0].node);
    const cls = asks || ask ? "blocked" : run || c?.state === "working" ? "working" : "", said = esc(line) || `<i>${t("the coordinator has not said anything yet")}</i>`;
    const marks = `${r.paused ? `<span class="chip blocked">⏸</span>` : ""}${asks || ask ? `<span class="chip blocked">${t("needs you")}</span>` : ""}`;
    const sign = soft() ? projectTone(r, (x) => (sessionOf(x) ? jobState(sessionOf(x)) : "")) : null, trouble = sign?.tone === "problem" ? toneChip(sign) : "";
    if (big) return bigCard(r, { live, cls, href, said, marks: marks + trouble, need: !!need, sign });
    return `<a class="pjc ${cls}"${toneAttr(sign)} href="${href}"><div class="pjc1">${toneDot(sign)}<b>${esc(r.name)}</b>${sign && !run && !merge ? toneMark(sign) : ""}${marks}${trouble}${run ? `<span class="chip working">${run} ▶</span>` : ""}${merge ? `<span class="chip tomerge">${merge} ↑</span>` : ""}<span class="pjn">${live.length}</span></div><div class="pjc2 ${need ? "need" : ""}">${filesMark(projectFiles(r, live))}${said}</div></a>`;
  }).join("");
  el.classList.toggle("pjcards", big);
  if (el._html !== html) { el._html = html; el.innerHTML = html; el._fit = 0; }
  el.hidden = !html; if (big) fitCards(el);
}
// How many cards stand in a row depends on their number and the width (cardRows). At most two rows of threads on a card; the rest is
// a "+N" that leads to the project. How many fit is known only once they are drawn.
function fitCards(el) {
  if (!el.clientWidth || el._fit === el.clientWidth) return; el._fit = el.clientWidth;
  const cards = [...el.children]; let at = 0; for (const n of cardRows(cards.length, el.clientWidth)) for (let k = 0; k < n; k++) cards[at++].style.gridColumn = `span ${12 / Math.max(n, cards.length === 1 ? 2 : 1)}`;
  el.querySelectorAll(".pjcard-ths").forEach((box) => {
    const more = box.lastElementChild, xs = [...box.children].slice(0, -1); more.hidden = true; for (const x of xs) x.hidden = false;
    const rows = () => new Set([...box.children].filter((x) => !x.hidden).map((x) => x.offsetTop)).size;
    for (let n = xs.length; n > 1 && rows() > 2; ) { xs[--n].hidden = true; more.hidden = false; more.textContent = `+${xs.length - n}`; more.title = t("{n} more", { n: xs.length - n }); }
  });
}
// The project's link covers the whole card (a link cannot hold other links); the threads' links lie above it.
function bigCard(r, { live, cls, href, said, marks, need, sign }) {
  const home = r.roots[0].node || "", done = r.threads.filter((x) => x.state === "done").length, rest = !cls && !live.some((x) => threadGroup(x) !== "rest");
  const dot = (x) => { const g = threadGroup(x), m = threadSign(r, x), state = m?.tone === "problem" ? m.word : g === "merge" ? "Ready to merge" : TSTATE[x.state] || x.state;
    return `<a class="pjcard-th ${g}"${toneAttr(m)} href="${threadHref(x)}" title="${esc([x.title ? x.name : "", t(state), refusedText(x), x.note].filter(Boolean).join(" · "))}"><i></i><span>${esc(x.title || x.name)}</span>${m ? `<span class="look-mark">${m.mark}</span>` : ""}${x.agent === "codex" ? agentTag(true) : ""}${(x.node || "") !== home ? hostChip(x.node) : ""}</a>`; };
  const foot = [r.use ? t("today {d}", { d: fmtTok(r.use.d || 0) }) : "", done ? t("{n} finished", { n: done }) : ""].filter(Boolean).join(" · ") || "&nbsp;";
  return `<div class="pjcard ${cls} ${rest ? "rest" : ""}"${toneAttr(sign)}><div class="pjcard-top">${toneDot(sign)}<a class="pjcard-name" href="${href}">${esc(r.name)}</a>${toneMark(sign)}${filesMark(projectFiles(r, live))}${marks}</div><div class="pjcard-said ${need ? "need" : ""}">${said}</div>${live.length ? `<div class="pjcard-ths">${live.map(dot).join("")}<a class="pjcard-more" href="${href}" hidden></a></div>` : ""}<div class="pjcard-foot">${foot}</div></div>`;
}
// What a thread has to merge and the buttons for it — on the project page and in the home page's list.
const landText = (land) => `${t("to merge")}: ${esc(land.stat || t("{n} commits", { n: land.ahead }))}${land.uncommitted ? ` · ${t("{n} uncommitted changes stay behind", { n: land.uncommitted })}` : ""}`;
// The last merge of a thread that was refused, until it succeeds or the branch moves (kept by the server).
const refusedText = (x) => (x?.refused ? t("Merge refused at {t}: {why}", { t: clock(x.refused.time), why: x.refused.why }) : ""), refusedHtml = (x) => (x?.refused ? `<div class="trefused">✕ ${esc(refusedText(x))}</div>` : "");
const threadOf = (j) => { for (const p of data.projects || []) { const x = p.threads.find((y) => y.agent === "claude" && y.id === j.id && (y.node || "") === (j.node || "")); if (x) return x; } return null; };
const inProject = (j) => !!threadOf(j) || (data.projects || []).some((p) => p.coordinator?.id === j.id && (p.home || "") === (j.node || ""));
// A button carries what it acts on, as it was when it was drawn: project and machine, thread, session, the branch's commit.
// Nothing here may look at which project or row is open when it is pressed.
const target = (p, x) => ` data-pj="${esc(p.id)}" data-home="${esc(p.home || "")}"${x ? ` data-th="${esc(x.name)}" data-sid="${esc(x.id || x.codexId || x.tmux || "")}" data-head="${esc(x.land?.head || "")}"` : ""}`;
const targetOf = (b) => ({ id: b.dataset.pj, home: b.dataset.home, thread: b.dataset.th, session: b.dataset.sid, head: b.dataset.head });
/** The project a target names, if it still is what was drawn: the same project on the same machine, the thread the same session. */
function stillThere(tg) {
  const p = (data.projects || []).find((r) => r.id === tg.id && (r.home || "") === tg.home), x = p && tg.thread !== undefined ? p.threads.find((y) => y.name === tg.thread) : null;
  if (p && (tg.thread === undefined || (x && (x.id || x.codexId || x.tmux || "") === tg.session))) return p;
  toast(t("This has changed since it was shown — look again"), 6000); return null;
}
const diffButton = (x) => (x.agent === "claude" ? `<button class="mini" data-diff="${esc(x.id)}" data-node="${esc(x.node || "")}" data-head="${esc(x.land?.head || "")}">${t("Changes")}</button>` : "");
const reviewButton = (p, x) => `<button class="mini" data-review${target(p, x)} ${x.state === "working" ? "disabled" : ""} title="${t("A second look by a session that did not write it; the verdict goes to the coordinator")}">⚖ ${t(x.agent === "claude" ? "Review by Codex" : "Review by Claude")}</button>`;
const mergeButton = (p, x, soft) => `<button class="mini ${soft ? "" : "primary"}" data-land${target(p, x)} ${x.state === "working" ? "disabled" : ""}>${t("Merge")}</button>`;
const workButtons = (p, x) => diffButton(x) + reviewButton(p, x) + mergeButton(p, x);
const overlapHtml = (x) => (x.overlap || []).map((o) => `<span class="toverlap">⚠ ${t("{n} files also changed by {w}", { n: o.n, w: o.with })}: ${esc(o.files.join(", "))}${o.n > o.files.length ? " …" : ""}</span>`).join("");
function coordBlock(pj) {
  const rec = pjRec(pj), r = rec && pjSeen(rec);
  if (!r) return `<div class="coord none"><button id="pjCreate">＋ ${t("Make this a project")}</button><span class="dim">${t("One conversation that hands work to Claude and Codex threads, is told when they stop, and comes to you with what needs you.")}</span></div>`;
  const c = r.coordinator, st = !c ? "gone" : c.state, asks = /(^|\n)\s*\**NEEDS YOU:/.test(c?.last || "");
  const row = (x) => {
    const land = x.land, stuck = x.agent === "codex" && x.state === "starting" && Date.now() - x.at > 20_000;
    return `<div class="trow ${x.state}">${toneDot(threadSign(r, x))}<a class="tname" href="${threadHref(x)}"${x.title ? ` title="${esc(x.name)}"` : ""}>${esc(x.title || x.name)}</a>${agentTag(x.agent === "codex")}${multiHost() ? hostChip(x.node) : ""}<span class="tstate">${t(TSTATE[x.state] || x.state)}${x.state === "working" && x.since ? ` ${ago(x.since)}` : ""}</span>${x.state === "working" && x.quiet !== null && x.quiet >= 600 ? `<span class="tquiet" title="${t("Nothing new in its record for that long: a long command, or it hangs")}">${t("quiet for {d}", { d: ago(Date.now() - x.quiet * 1000) })}</span>` : ""}${x.use && x.use.w ? `<span class="tuse" title="${t("today")} · ${t("7 days")}">${fmtTok(x.use.d)} · ${fmtTok(x.use.w)}</span>` : ""}` +
      `<span class="tnote">${stuck ? `<a href="${hrefOf("tmux", x.tmux, x.node)}">${t("may be waiting in its terminal (a folder Codex has not seen asks to be trusted)")}</a>` : esc(x.note || "")}</span>` +
      (land && land.ahead > 0 ? `<span class="tland">${landText(land)}</span>${workButtons(r, x)}${overlapHtml(x)}` : land && !land.ahead && land.head ? `<span class="tland done">✓ ${t("merged")}</span>` : "") + refusedHtml(x) +
      (x.state === "done" ? `<button class="mini" data-reopen${target(r, x)}>${t("Open again")}</button>` : x.state === "idle" || x.state === "gone" ? `<button class="mini" data-done${target(r, x)} title="${t("Out of the way and not counted; its session is kept")}">✓ ${t("Mark finished")}</button>` : "") + `</div>`;
  };
  // by what a thread needs from you: a question first, then work to merge, then what runs, what rests, what is finished
  const G = [["ask", "Waiting for your answer"], ["merge", "Ready to merge"], ["run", "Working"], ["rest", "Stopped"], ["done", "Finished tasks"]];
  const rows = G.map(([k, label]) => { const xs = r.threads.filter((x) => threadGroup(x) === k); if (!xs.length) return "";
    const body = xs.map(row).join("");
    return k === "done" ? `<details class="tgrp done" ${store.get("pjDoneOpen") === "1" ? "open" : ""}><summary class="tgh">${t(label)} <span>${xs.length}</span></summary>${body}</details>` : `<div class="tgrp ${k}"><div class="tgh">${t(label)} <span>${xs.length}</span></div>${body}</div>`; }).join("");
  return `<div class="coord" data-id="${esc(r.id)}">
    <div class="chead">${toneDot(soft() ? coordinatorTone(r) : null)}<b>${t("Coordinator")}</b><span class="chip ${st === "blocked" || asks ? "blocked" : st}">${t(st === "gone" ? "closed" : asks && st !== "working" ? "needs you" : stLabel(st))}</span><span class="dim">${t("{n} of {m} threads", { n: r.threads.filter((x) => x.state !== "gone" && x.state !== "done").length, m: r.maxThreads })} · ${t("{n}/{m} round trips this hour", { n: r.trips, m: r.tripsMax })}${r.use && (r.use.d || r.use.w) ? ` · <span class="puse ${r.dailyTokens && r.use.d >= r.dailyTokens * 0.8 ? "near" : ""}" title="${t("Tokens used by the coordinator and its Claude threads (cache reads not counted)")}">${t("today {d}", { d: fmtTok(r.use.d) })}${r.dailyTokens ? " / " + fmtTok(r.dailyTokens) : ""} · ${t("7 days {w}", { w: fmtTok(r.use.w) })}</span>` : ""}</span><span class="spacer"></span>
      ${c ? `<a class="btnlink primary" href="${hrefOf("job", c.id, r.home)}">${t("Open the conversation")}</a>` : ""}<button class="mini" id="pjEdit">${t("Settings")}</button>${r.paused ? `<button class="mini primary" id="pjResume">${t("Resume")}</button>` : `<button class="mini" id="pjPause">${t("Pause")}</button>`}<button class="mini" id="pjRemove" title="${t("Forget the coordinator set-up; the sessions stay")}">×</button></div>
    ${r.paused ? `<div class="hint warn">⏸ ${t("Paused")}: ${esc(t(r.paused))}. ${t("Nothing is started or sent, and reports wait, until you resume.")}</div>` : ""}
    ${c?.last ? `<a class="clast2 ${asks ? "need" : ""}" href="${hrefOf("job", c.id, r.home)}">${esc(((c.last.match(/(?:^|\n)\s*\**NEEDS YOU:\**\s*([\s\S]*)/) || [])[1] || c.last).replace(/[*`#>]/g, "").replace(/\s+/g, " ").trim().slice(0, 260))}</a>` : `<div class="empty">${t("the coordinator has not said anything yet")}</div>`}
    ${rows ? `<div class="threads">${rows}</div>` : ""}${memoryBlock(r)}</div>`;
}
// The project's memory: folded, and fetched only when it is opened (the listing has the number of entries, and one that goes up with every change).
const pjMem = new Map(), pjMemOf = (r) => { const k = `${r.home || ""}/${r.id}`; if (!pjMem.has(k)) pjMem.set(k, { open: false }); return pjMem.get(k); };
const memoryDay = (at) => (at ? new Date(at).toLocaleDateString(getLang(), { year: "numeric", month: "short", day: "numeric" }) : t("date not known"));
const memoryEntry = (r, e) => `<div class="pjmem-e"><div class="pjmem-h"><b>${esc(e.by || t("Coordinator"))}</b><span>${memoryDay(e.at)}</span>${e.pinned ? `<span>${t("Pinned")}</span>` : ""}<button class="mini" data-memdel="${e.n}" data-at="${e.at}"${target(r)}>${t("Delete")}</button></div><div class="pjmem-t">${esc(e.text)}</div></div>`;
const memoryList = (r, m) => (m.list ? m.list.map((e) => memoryEntry(r, e)).join("") || `<div class="dim">${t("Nothing yet. Threads write here what a later one needs to know.")}</div>` : `<div class="dim">${esc(m.error || t("loading…"))}</div>`);
const memoryBlock = (r) => (r.notesRev === undefined ? "" : `<details class="pjmem" ${pjMemOf(r).open ? "open" : ""}><summary>${t("Project memory")} · ${r.notes}${r.notesNew === undefined ? "" : ` · ${t("{n} new since last tidy", { n: r.notesNew })}`}${r.notesLeft ? ` · ${t("{n} left out of starting texts", { n: r.notesLeft })}` : ""}</summary><div class="pjmem-l">${memoryList(r, pjMemOf(r))}</div></details>`);
function wireMemory(root, r) {
  const box = root.querySelector("details.pjmem"); if (!box) return; const m = pjMemOf(r), list = box.querySelector(".pjmem-l");
  const press = () => list.querySelectorAll("[data-memdel]").forEach((b) => (b.onclick = async () => {
    const tg = targetOf(b), n = Number(b.dataset.memdel), at = Number(b.dataset.at), e = m.list.find((x) => x.n === n && x.at === at); if (!e || !stillThere(tg)) return;
    if (!confirm(`${t("Delete this entry from the project memory? New threads will not be given it any more.")}\n\n${e.text.length > 300 ? e.text.slice(0, 300) + "…" : e.text}`)) return;
    b.disabled = true; if (!(await projectOp(tg, "forget", { n, at, by: e.by, text: e.text, pinned: !!e.pinned }))) { b.disabled = false; await poll(); }
  }));
  const load = async () => {
    if (!m.open || m.busy || m.rev === r.notesRev) return; m.busy = true;
    try { const d = await api(`${nb(r.home)}/api/project-memory?project=${encodeURIComponent(r.id)}`); m.list = d.list; m.rev = d.rev; m.error = ""; } catch (e) { m.error = e.message; } finally { m.busy = false; }
    if (list.isConnected) { list.innerHTML = memoryList(r, m); press(); } else if (projNow() && !m.error) renderDash();   // drawn anew meanwhile
  };
  box.addEventListener("toggle", () => { m.open = box.open; load(); }); press(); load();
}
function openPjDlg(pj, rec) {
  const nodes = (fleet.nodes || []);
  $("#pjDlgTitle").textContent = rec ? t("Project settings") : t("Make this a project"); $("#pjOk").textContent = t(rec ? "Save" : "Start the coordinator");
  $("#pjName").value = rec?.name || projName(pj.cwd); $("#pjInstr").value = rec?.instructions || ""; $("#pjMax").value = rec?.maxThreads || 4; $("#pjMode").value = rec?.mode === "bypassPermissions" ? "bypassPermissions" : "auto";
  $("#pjCheck").value = rec ? rec.checkMinutes ?? 45 : 45; $("#pjBudget").value = rec?.dailyTokens ? Math.round(rec.dailyTokens / 1e6) : 0; $("#pjQuota").value = rec?.quotaStop || 0; $("#pjQuotaRow").hidden = !rec || rec.quota === null || rec.quota === undefined;
  $("#pjRootsRow").hidden = !nodes.length; $("#pjRootsLabel").textContent = t("The same project on other machines, one per line as machine:folder ({m})", { m: nodes.map((n) => n.id).join(", ") });
  $("#pjRoots").value = (rec?.roots || []).slice(1).map((r) => `${r.node}:${r.cwd}`).join("\n");
  // A new project can be built around sessions that exist: one as the coordinator, others as its threads.
  $("#pjAdopt").hidden = !!rec;
  if (!rec) {
    const taken = new Set((data.projects || []).flatMap((x) => [x.coordinator?.id, ...x.threads.map((y) => y.id)]));
    const cand = data.jobs.filter((j) => (j.node || "") === (pj.node || "") && j.cwd === pj.cwd && !taken.has(j.id));
    $("#pjCoordPick").innerHTML = `<option value="">${t("Start a new session")}</option>` + cand.map((j) => `<option value="${esc(j.id)}">${esc(j.name)}</option>`).join("");
    const picks = () => { const c = $("#pjCoordPick").value; $("#pjThreadPick").innerHTML = cand.filter((j) => j.id !== c).map((j) => `<label class="tp"><input type="checkbox" data-tid="${esc(j.id)}"><span class="tpn">${esc(j.name)}</span><input class="tpname" data-tname="${esc(j.id)}" value="${esc(j.name.replace(/\s+/g, "-").slice(0, 24))}" title="${t("the short name the coordinator uses for it")}"></label>`).join("") || `<div class="empty">${t("no other sessions in this folder")}</div>`; $("#pjThreadsLabel").hidden = !cand.length; };
    $("#pjCoordPick").onchange = picks; picks();
  }
  if (pj.node) $("#pjRootsRow").hidden = true;                 // a project on another machine stays on that machine
  $("#pjDlg").dataset.cwd = pj.cwd; $("#pjDlg").dataset.node = pj.node || ""; $("#pjDlg").dataset.id = rec?.id || ""; openDlg($("#pjDlg"));
}
/** The dialog for a new project in a folder; with a session, that one is chosen as the coordinator, wherever it runs on that machine. */
function makeProject(pj, j) {
  openPjDlg(pj, null); if (!j) return;
  const s = $("#pjCoordPick"); if (![...s.options].some((o) => o.value === j.id)) s.add(new Option(j.name, j.id));      // the dialog lists the sessions of its own folder only
  s.value = j.id; s.onchange();
}
/** From a session's menu. A folder has one project: when the session's has one already, another folder is chosen first. */
function sessionToProject(j) {
  if (inProject(j)) { toast(t("This has changed since it was shown — look again"), 6000); return refreshMeta(); }
  if (pjRec(j)) { newAdopt = { j, host: $("#newHost").value, cwd: $("#newCwd").value }; openNew(); } else makeProject({ cwd: j.cwd, node: j.node || "" }, j);
}
$("#pjDlg").addEventListener("close", async () => {
  const d = $("#pjDlg"); if (d.returnValue !== "ok") return;
  const roots = $("#pjRoots").value.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(":"); return { node: l.slice(0, i).trim(), cwd: l.slice(i + 1).trim() }; });
  const body = { name: $("#pjName").value, instructions: $("#pjInstr").value, maxThreads: Number($("#pjMax").value) || 4, mode: $("#pjMode").value, dailyTokens: (Number($("#pjBudget").value) || 0) * 1e6, quotaStop: Number($("#pjQuota").value) || 0, checkMinutes: Math.max(0, Number($("#pjCheck").value) || 0), roots };
  if (!d.dataset.id) { body.coordinatorId = $("#pjCoordPick").value; body.threads = [...$("#pjThreadPick").querySelectorAll("[data-tid]:checked")].map((c) => ({ id: c.dataset.tid, name: $("#pjThreadPick").querySelector(`[data-tname="${c.dataset.tid}"]`).value })); body.maxThreads = Math.max(body.maxThreads, body.threads.length); }
  try { await api(nb(d.dataset.node || "") + "/api/project", d.dataset.id ? { op: "update", id: d.dataset.id, ...body } : { op: "create", cwd: d.dataset.cwd, ...body }); toast(t(d.dataset.id ? "saved" : "The coordinator is starting")); await poll(); }
  catch (e) { toast(e.message, 8000); }
});
// Open/closed per group is remembered (shared by dashboard and sidebar); unset → the two most recent are open.
const grpOpen = (k, i) => { const v = store.get(`grp:${k}`); return v === null ? i < 2 : v === "1"; };
const rememberGroups = (root, sel, when = () => true) => root.querySelectorAll(sel).forEach((d) => d.addEventListener("toggle", () => { if (when()) store.set(`grp:${d.dataset.g}`, d.open ? "1" : "0"); }));
const earlierOpen = () => store.get("grp:earlier") === "1";
const earlierHead = (n, cls) => `<summary title="${t("Asked more than two days ago, and nothing said since. Not counted; it comes back when it says something new.")}"><span class="${cls}">${t("Earlier")} · ${n}</span></summary>`;
function finishedSection(all, bare) {
  const stamp = (x) => (x.kind === "codex" ? x.mtime : Date.parse(x.updatedAt)) || 0;
  all = [...all].sort((a, b) => stamp(b) - stamp(a));
  const list = all.filter((x) => !isHandled(x)), handled = all.filter(isHandled);
  const hAll = showAll.handled, hShown = hAll ? handled : handled.slice(0, 8);
  const handledHtml = handled.length ? `<details class="grp handled" data-g="handled" ${store.get("grp:handled") === "1" ? "open" : ""}><summary><span class="gname">${t("Handled")}</span><span class="gcount">${handled.length}</span></summary>` +
    hShown.map((j) => anyCard(j, { stateChip: true, handled: true })).join("") + (!hAll && handled.length > 8 ? `<button class="more" data-more="handled">${t("show {n} more", { n: handled.length - 8 })}</button>` : "") + `</details>` : "";
  const groups = groupByProject(list, stamp);
  const body = groups.map((g, i) => {
    const all = showAll[`g:${g.k}`], shown = all ? g.items : g.items.slice(0, 5);
    return `<details class="grp" data-g="${esc(g.k)}" ${grpOpen(g.k, i) ? "open" : ""}><summary><span class="gname">${esc(projName(g.cwd))}</span>${projNow() ? "" : `<a class="gopen" href="${projHref(g.cwd, g.node)}" title="${t("Open this project")}">↗</a>`}${hostChip(g.node)}<span class="gpath">${esc(short(g.cwd))}</span><span class="gcount">${g.items.length}</span><span class="age">${ago(g.last)}</span></summary>` +
      shown.map((j) => anyCard(j, { stateChip: true, inGroup: true })).join("") +
      (!all && g.items.length > 5 ? `<button class="more" data-more="g:${esc(g.k)}">${t("show {n} more", { n: g.items.length - 5 })}</button>` : "") + `</details>`;
  }).join("") || `<div class="empty">${t(handled.length ? "nothing left to look at" : "none")}</div>`;
  if (bare) return body + handledHtml;
  return `<div><h2>${t("Finished — to look at")}<span class="count">${list.length}</span>${list.length > 1 ? `<button class="mini h2btn" id="handleAll" title="${t("Mark every finished session here as handled")}">✓ ${t("all handled")}</button>` : ""}</h2>${body}${handledHtml}</div>`;
}
function renderSide() {
  const side = $("#side"); if (side.hidden) return;
  if (newHome()) return renderList();
  const q = $("#sideFilter").value.trim(); const here = location.hash;
  const inPjHref = new Set((data.projects || []).flatMap((r) => [r.coordinator ? hrefOf("job", r.coordinator.id, r.home) : "", ...r.threads.map((x) => threadHref(x))]));
  const items = allItems().filter((i) => match(i, q)).filter((i) => !inPjHref.has(i.href) || ["Needs you", "Earlier", "Pinned"].includes(i.group)); const fin = items.filter((i) => i.group === "Finished");
  let html = "", group = "";
  // sessions of a coordinated project are listed under their project (and still under "Needs you" when they do)
  const pjs = (data.projects || []).map(pjSeen);
  const pjHtml = () => pjs.map((r) => {
    const c = r.coordinator, asks = /(^|\n)\s*\**NEEDS YOU:/.test(c?.last || ""), live = r.threads.filter((x) => x.state !== "gone" && x.state !== "done"), run = live.filter((x) => x.state === "working").length, merge = live.filter((x) => x.land?.ahead > 0).length;
    const rows = [c ? { files: filesOf(findJob(c.id, r.home)), sign: soft() ? coordinatorTone(r) : null, href: hrefOf("job", c.id, r.home), name: "◆ " + (findJob(c.id, r.home)?.name || t("Coordinator")), cls: asks || c.state === "blocked" ? "blocked" : c.state === "working" ? "working" : "", sub: (c.last || "").replace(/[*`#]/g, "").slice(0, 90) } : null,
      ...live.map((x) => ({ files: threadFiles(x), sign: threadSign(r, x), href: threadHref(x), name: x.title || x.name, cls: x.state === "working" ? "working" : x.state === "asking" ? "blocked" : "", sub: refusedText(x) || x.note || "", agent: x.agent, mark: x.land?.ahead > 0 ? " ↑" : "" }))].filter(Boolean)
      .filter((x) => !q || `${r.name} ${x.name} ${x.sub}`.toLowerCase().includes(q.toLowerCase()));
    if (!rows.length) return "";
    const k = `pj:${r.id}`, open = q || store.get(`grp:${k}`) !== "0" || rows.some((x) => x.href === here);
    return `<details class="sgrp spj" data-g="${esc(k)}" ${open ? "open" : ""}><summary><span class="sgn">${esc(r.name)}</span><a class="gopen" href="${projHref(r.roots[0].cwd, r.roots[0].node)}" title="${t("Open this project")}">↗</a>${r.paused ? `<span class="hn">⏸</span>` : ""}${run ? `<span class="hn ag claude">${run} ▶</span>` : ""}${merge ? `<span class="hn ag codex">${merge} ↑</span>` : ""}<span class="sgc">${live.length}</span></summary>` +
      rows.map((x) => `<a class="si ${x.cls} ${x.href === here ? "on" : ""}"${toneAttr(x.sign)} href="${x.href}"><div class="n">${toneDot(x.sign)}<b>${esc(x.name)}${x.mark || ""}</b>${x.sign?.mark === "↑" ? "" : toneMark(x.sign)}${filesMark(x.files)}${x.agent === "codex" ? `<span class="hn ag codex">Codex</span>` : ""}</div><div class="d">${toneWord(x.sign)}${esc(x.sign?.more || x.sub)}</div></a>`).join("") + `</details>`;
  }).join("");
  let pjDone = !pjs.length;
  for (const it of items) {
    if (it.group === "Earlier") {                                                  // the end of "Needs you", folded; its rows are the same
      if (group === "Earlier") continue; const xs = items.filter((i) => i.group === "Earlier"); if (group !== "Needs you") html += `<div class="sg">${t("Needs you")}</div>`; group = "Earlier";
      html += `<details class="sgrp" data-g="earlier" ${q || earlierOpen() ? "open" : ""}>${earlierHead(xs.length, "sgn")}${xs.map((x) => itemHtml(x, x.href === here ? "on" : "", true)).join("")}</details>`;
      continue;
    }
    if (!pjDone && it.group !== "Pinned" && it.group !== "Needs you") { const h = pjHtml(); if (h) html += `<div class="sg">${t("Projects")}</div>` + h; pjDone = true; group = ""; }

    if (it.group === "Finished") {
      if (group === "Finished") continue; group = "Finished";
      fin.sort((a, b) => (Date.parse(b.age) || 0) - (Date.parse(a.age) || 0));
      html += `<div class="sg">${t("Finished")}<span class="sgc">${fin.length}</span></div>` + groupByProject(fin, (x) => Date.parse(x.age) || 0).map((g, i) =>
        `<details class="sgrp" data-g="${esc(g.k)}" ${q || grpOpen(g.k, i) || g.items.some((x) => x.href === here) ? "open" : ""}><summary><span class="sgn">${esc(projName(g.cwd))}</span><a class="gopen" href="${projHref(g.cwd, g.node)}" title="${t("Open this project")}">↗</a>${multiHost() ? `<span class="hn">${esc(hostLabel(g.node))}</span>` : ""}<span class="sgc">${g.items.length}</span></summary>` +
        g.items.map((x) => itemHtml({ ...x, node: undefined }, x.href === here ? "on" : "")).join("") + `</details>`).join("");
      continue;
    }
    if (it.group === "Handled") {
      if (group === "Handled") continue; group = "Handled"; const hs = items.filter((i) => i.group === "Handled");
      html += `<details class="sgrp" data-g="handled" ${q || store.get("grp:handled") === "1" || hs.some((x) => x.href === here) ? "open" : ""}><summary><span class="sgn">${t("Handled")}</span><span class="sgc">${hs.length}</span></summary>` + hs.slice(0, 40).map((x) => itemHtml(x, x.href === here ? "on" : "")).join("") + `</details>`;
      continue;
    }
    if (it.group !== group) { group = it.group; html += `<div class="sg">${esc(t(group))}</div>`; }
    html += itemHtml(it, it.href === here ? "on" : "", it.group === "Needs you");
  }
  if (!pjDone) { const h = pjHtml(); if (h) html += `<div class="sg">${t("Projects")}</div>` + h; }
  const el = $("#sideList"); if (el._html === html) return; el._html = html;   // unchanged → keep the DOM (no layout, no lost taps)
  const y = el.scrollTop; el.innerHTML = html; el.scrollTop = y;
  wireMarks(el); rememberGroups(el, "details.sgrp", () => !$("#sideFilter").value.trim()); // a filter opens everything; don't remember that
}
$("#sideFilter").addEventListener("input", renderSide);

// ───────────── dashboard ─────────────
// Per-session notification setting (kept by the server that sends the pushes): "all" | "needs" | "mute".
const notifyMode = (j) => data.notifyPrefs?.sessions?.[`${j.node || ""}:${j.id}`] || "all";
const notifyChip = (j) => { const m = notifyMode(j); return m === "all" ? "" : `<span class="chip quiet" title="${m === "mute" ? t("notifications off for this session") : t("notifies only when it needs you")}">${m === "mute" ? "🔕" : "🔕 ✓"}</span>`; };
function jobCard(j, opt = {}) {
  const st = jobState(j);
  const old = st === "earlier", nt = isBlocked(j) || old ? needsText(j.needs) : "";
  const needs = nt ? (old ? `<div class="l2">${esc(nt)}</div>` : `<div class="needs">⚑ ${esc(nt)}</div>`) : "";
  const ot = outText(j.output);
  const res = j.state === "done" && ot ? `<div class="result">${esc(ot.slice(0, 220))}</div>` : "";
  const dup = (nt && nt === j.detail) || (j.state === "done" && ot && (ot.startsWith(j.detail) || j.detail.startsWith(ot.slice(0, 40))));
  const detail = dup ? "" : `<div class="l2">${esc(j.detail || j.intent)}</div>`;
  // The section heading already says the state; only an unusual one (failed, stopped…) gets a chip.
  const chip = opt.stateChip && st !== "done" && !old ? `<span class="chip ${st}">${esc(stLabel(st))}</span>` : "";
  const sign = sessionSign(j);
  return `<a class="card ${stCls(st)}"${toneAttr(sign)} href="${hrefOf("job", j.id, j.node)}">
    <div class="l1">${toneDot(sign)}<span class="name">${isPinned(j) ? "📌 " : ""}${esc(j.name)}</span>${replacedTag(j)}${toneMark(sign)}${filesMark(filesOf(j))}<span class="age">${ago(ageOf(j, st))}</span>${markBtn(j, st, opt)}<button class="x" data-rm="${j.id}" data-node="${esc(j.node || "")}" title="${t("Close and remove from the list (transcript is kept)")}" aria-label="${t("Close session")}">×</button></div>
    ${detail}${needs}${res}${refusedHtml(threadOf(j))}<div class="l2 lm">${opt.inGroup ? "" : hostChip(j.node)}${agentTag(false)}${ctxChip(j, false)}${acctBadge(j.profile, j.node)}${(nt && sign?.word === "needs you" ? "" : toneChip(sign)) || chip}${notifyChip(j)}${opt.inGroup ? "" : esc(short(j.cwd)) + " · "}${esc(j.id)}</div></a>`;
}
// Which agent a session belongs to — shown like the machine chip, and only when there is more than one kind to tell apart.
const multiAgent = () => (data.codex || []).length > 0;
const agentTag = (codex) => (multiAgent() ? `<span class="chip agent ${codex ? "codex" : "claude"}">${codex ? "Codex" : "Claude"}</span>` : "");
// Codex sessions (read from Codex's own files) are listed with the Claude Code sessions: needs you / running / finished
// by project. One that runs in a terminal here takes its "needs you" from that terminal's notify hook.
const cxTmux = (c) => (c.tmux ? data.tmux.find((s) => s.name === c.tmux && (s.node || "") === (c.node || "")) : null);
const cxState = (c, rows) => { const s = cxTmux(c); const w = s ? tmuxWaits(s, rows) : ""; return w === "blocked" || w === "earlier" ? w : c.state === "working" ? "working" : "done"; };
const cxStamp = (c) => new Date(c.mtime || 0).toISOString();
const cxLinked = (s) => (data.codex || []).some((c) => c.tmux === s.name && (c.node || "") === (s.node || ""));   // that terminal is shown as its Codex session
const codexCard = (c, opt = {}) => { const st = cxState(c), s = cxTmux(c), sign = sessionSign(c, true);
  return `<a class="card ${st === "done" ? "" : stCls(st)}"${toneAttr(sign)} href="${hrefOf("cx", c.id, c.node)}"><div class="l1">${toneDot(sign)}<span class="name">${isPinned(c) ? "📌 " : ""}${esc(c.title)}</span>${toneMark(sign)}${filesMark(filesOf(c))}<span class="age">${ago(c.mtime)}</span>${markBtn(c, st, opt)}</div>
    ${st === "blocked" && s?.agent?.message ? `<div class="needs">⚑ ${esc(s.agent.message)}</div>` : ""}<div class="l2 lm">${opt.inGroup ? "" : hostChip(c.node)}${agentTag(true)}${st === "blocked" && s?.agent?.message ? "" : toneChip(sign)}${c.tmux ? `<span class="chip live">${t("open in a terminal")}</span>` : ""}${opt.inGroup ? "" : esc(short(c.cwd))}</div></a>`; };
const anyCard = (x, opt) => (x.kind === "codex" ? codexCard(x, opt) : jobCard(x, opt));
// ✓ on a finished session: handled, out of the pile to look at. ↩ in the handled list brings it back.
function markBtn(x, st, opt = {}) {
  // What asks in words can be handled: those words (`data-said`), until it says something new. A dialog cannot: it stays open until it is answered.
  const s = speaker(x), waits = st === "blocked" || st === "earlier", asks = waits || (x.kind !== "codex" && (data.projects || []).some((r) => r.coordinator?.id === x.id && (r.home || "") === (x.node || "") && needsYou(coordOf(r)?.last))), said = !asks ? 0 : waits ? wordsSeen(s) : waitsInWords(s) ? coordOf((data.projects || []).find((r) => r.coordinator?.id === x.id && (r.home || "") === (x.node || ""))).said || 0 : 0;
  if (st === "working" || (waits && !said)) return "";
  return opt.handled ? `<button class="x mk" data-mark="${esc(markKey(x))}" data-h="0" title="${t("Back to the sessions to look at")}" aria-label="${t("Back to the sessions to look at")}">↩</button>`
    : `<button class="x mk" data-mark="${esc(markKey(x))}" data-h="1" data-upto="${seenStamp(x)}"${said ? ` data-said="${said}"` : ""} title="${t(said ? "Handled — it comes back when it says something new" : "Handled — take it out of this list")}" aria-label="${t("Handled")}">✓</button>`;
}
/** What a tap on ✓ or ↩ stores. A mark says what was SEEN, as it was drawn with the button: these words (`said`), or the session as far as it was then (`upto`).
 *  What has come since, and the page does not show yet, stays to be looked at. ↩ takes back either kind. */
const markOf = ({ mark: key, h, said, upto }) => (h !== "1" ? { key, handled: false, ...(data.marks?.later?.[key]?.done ? { later: null } : {}) } : said ? { key, later: { until: Date.now() + YEAR, about: `${said}|`, done: true, said: +said } } : { key, handled: true, upTo: +upto });
const trCard = (t) => `<a class="card" href="${hrefOf("t", t.sessionId, t.node)}"><div class="l1"><span class="name">${esc(t.title)}</span>${filesMark(filesOf(t))}<span class="age">${ago(t.mtime)}</span></div><div class="l2">${esc(t.lastPrompt)}</div><div class="l2 lm">${hostChip(t.node)}${esc(short(t.cwd))}</div></a>`;
// A tmux session whose agent reported through its hook (scripts/qd-notify): "needs you" / "finished".
// An agent's hook said so, or a Codex terminal shows a question — unless that is dealt with (listState).
const tmuxNeeds = (s, rows) => tmuxWaits(s, rows) === "blocked";
const tmuxWaits = (s, rows) => (s.agent?.event !== "needs" && !s.ask ? "" : listState("blocked", s, { ...waitsFor(rows), codex: (data.codex || []).find((c) => c.tmux === s.name && (c.node || "") === (s.node || "")) }));
const agentChip = (s) => (s.agent ? `<span class="chip ${tmuxNeeds(s) ? "blocked" : s.agent.event === "done" ? "done" : ""}" title="${esc(s.agent.message || "")}">${esc(s.agent.name)}${tmuxNeeds(s) ? " · " + t("needs you") : s.agent.event === "done" ? " · " + t("done") : ""}</span>` : "");
const tmuxCard = (s) => `<a class="card ${tmuxNeeds(s) ? "blocked" : ""}"${soft() && tmuxNeeds(s) ? toneAttr(sessionTone("blocked")) : ""} href="${hrefOf("tmux", s.name, s.node)}"><div class="l1"><span class="name">tmux: ${esc(s.name)}</span>${agentChip(s)}${s.attached ? `<span class="chip live">${t("{n} attached", { n: s.attached })}</span>` : ""}<span class="age">${ago(s.agent?.at || s.activity)}</span></div>${s.agent?.message ? `<div class="${tmuxNeeds(s) ? "needs" : "l2"}">${tmuxNeeds(s) ? "⚑ " : ""}${esc(s.agent.message.slice(0, 220))}</div>` : ""}<div class="l2 lm">${hostChip(s.node)}${esc(s.command)} · ${esc(short(s.path))} · ${t("{n} win", { n: s.windows })}</div></a>`;
function section(title, items, render, opt = {}) {
  let list = items, more = "";
  if (opt.limit && !showAll[opt.key] && items.length > opt.limit) { list = items.slice(0, opt.limit); more = `<button class="more" data-more="${opt.key}">${t("show {n} more", { n: items.length - opt.limit })}</button>`; }
  const body = list.length ? list.map(render).join("") : `<div class="empty">${opt.empty || t("none")}</div>`;
  return `<div><h2>${title}<span class="count">${items.length}</span></h2>${body}${more}${opt.after || ""}</div>`;
}
// ───────────── overview (today tiles + 14-day charts) ─────────────
let stats = null;
async function loadStats() { try { stats = await api("/api/stats?days=14"); } catch (e) { console.warn(e); } }
function dashSkeleton() {
  if ($("#overview")) return;
  $("#dash").innerHTML = `<div id="homeA" hidden><div id="paneTop"></div><div id="paneChat" hidden></div></div><div id="pjStrip" hidden></div><div id="dashTop" hidden></div><div id="pluginTop"></div><div id="overview"></div><div id="dashBody"></div><div id="pluginPage" hidden></div>`;
}
// Dashboard vs. a plug-in's own page share #dash: show one set of blocks, hide the other.
function dashMode(page) {
  dashSkeleton();
  for (const id of ["#pluginTop", "#overview", "#dashBody"]) $(id).hidden = !!page;
  if (page) for (const id of ["#pjStrip", "#homeA"]) $(id).hidden = true;
  if (page) $("#dashTop").hidden = true;
  $("#pluginPage").hidden = !page;
}
function renderPluginTops() {
  const box = $("#pluginTop");
  plug.tops.forEach((p, i) => {
    let el = box.querySelector(`[data-pt="${i}"]`);
    if (!el) { el = document.createElement("div"); el.dataset.pt = String(i); box.append(el); try { p.mount?.(el); } catch (e) { console.warn(e); } }
    try { p.update?.(el); } catch (e) { console.warn(e); }
  });
}
function renderPage(name) {
  const p = plug.pages[name]; if (!p) return;
  dashMode(true); $("#subtitle").textContent = p.title || "";
  try { p.render($("#pluginPage")); } catch (e) { console.warn(e); }
}
const fmtTok = (n) => n >= 1e9 ? (n / 1e9).toFixed(1) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n);
let overviewSig = "", pickedDay = "";      // pickedDay: the day chosen in the activity map ("" = today); not kept
const ovOpen = () => route().view === "usage" || store.get("ovOpen") === "1"; // the overview is one tappable line until opened; remembered on this device
function renderOverview() {
  const st = stats; const el = $("#overview"); if (!el) return;
  const jobsNow = { run: data.jobs.filter((j) => jobState(j) === "working").length, wait: data.jobs.filter(isBlocked).length,
    doneToday: data.jobs.filter((j) => j.state === "done" && j.updatedAt && new Date(j.updatedAt).toDateString() === new Date().toDateString()).length };
  const sig = JSON.stringify([st?.updatedAt, st?.quota, st?.machines, jobsNow, wide(), ovOpen(), data.accounts, pickedDay]); if (sig === overviewSig) return; overviewSig = sig;
  if (!st?.ready) { el.innerHTML = `<div class="empty">${t("building usage stats…")}</div>`; return; }
  const td = st.days[st.days.length - 1];
  const tile = (label, val, sub = "") => `<div class="tile"><div class="tv">${val}</div><div class="tl">${label}</div>${sub ? `<div class="ts2">${sub}</div>` : ""}</div>`;
  // Optional quota tiles (config.quotaUrl). Each account carries its own state: never show a stale number as current.
  const q = st.quota;
  const pct = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(100, Math.round(Number(v)))));
  const hrs = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : 0);
  for (const b of (st.quota?.bars || [])) { b.h = pct(b.h); b.w = pct(b.w); b.ageHours = hrs(b.ageHours); }
  if (st.quota) st.quota.ageHours = hrs(st.quota.ageHours);
  const qBar = (b) => b.state === "ok"
    ? tile(t("Quota {name} (7d)", { name: esc(b.label) }), b.w == null ? "–" : `${b.w}%`, (b.h == null ? t("no 5-hour limit") : t("5-hour window {p}%", { p: b.h })) + (b.codex && b.ageHours ? t("; snapshot {h}h old", { h: b.ageHours }) : ""))
    : b.codex && b.state === "stale"
    ? tile(t("Quota {name} (7d)", { name: esc(b.label) }), b.w == null ? "–" : `${b.w}%`, t("snapshot {h}h old (updates only when Codex is used)", { h: b.ageHours }))
    : `<div class="tile warn"><div class="tv">⚠</div><div class="tl">${t("Quota {name}", { name: esc(b.label) })}</div><div class="ts2">${esc(b.state === "auth" ? t("login expired — sign in to this account again") : b.note || b.state)}${b.ageHours ? t("; data is {h}h old", { h: b.ageHours }) : ""}</div></div>`;
  const quota = !q ? "" : q.bars.length ? (q.ok ? q.bars.map(qBar).join("")
      : `<div class="tile warn"><div class="tv">⚠</div><div class="tl">${t("Quota unavailable")}</div><div class="ts2">${t("data is {h}h old", { h: q.ageHours })}${q.err ? t(" (collector error)") : ""}${t("; not showing stale numbers")}</div></div>`)
    : `<div class="tile warn"><div class="tv">⚠</div><div class="tl">${t("Quota")}</div><div class="ts2">${esc(q.err || t("no data"))}</div></div>`;
  // One tile for all signed-in accounts (one tile each left a lone tile on its own row); a missing login still warns.
  const accts = data.accounts || [], signedIn = accts.filter((a) => a.loggedIn);
  const acctTiles = !multiAccount() ? "" : (signedIn.length ? `<div class="tile"><div class="tv">${signedIn.length}</div><div class="tl">${t("Accounts")}</div>${signedIn.map((a) =>
      `<div class="ts2" title="${esc(a.email || a.id)}">${esc(acctLabel(a.id))}${a.isDefault ? ` (${t("default")})` : ""}${a.planTier ? " · " + esc(a.planTier) : ""}${a.loginExpiresAt ? t(" · until {d}", { d: esc(a.loginExpiresAt.slice(5, 10)) }) : ""}</div>`).join("")}</div>` : "") +
    accts.filter((a) => !a.loggedIn).map((a) => `<div class="tile warn"><div class="tv">⚠</div><div class="tl">${t("Account {id} not logged in", { id: esc(a.id) })}</div><div class="ts2">${t("run")} <code>CLAUDE_CONFIG_DIR=${esc(a.dir)} claude auth login</code></div></div>`).join("");
  if (!wide() && !ovOpen()) {
    const qs = (q?.bars || []).filter((b) => b.state === "ok" && b.w != null).map((b) => `${esc(b.label)} ${b.w}%`).join(" · ");
    el.innerHTML = `<button class="ov-line" id="ovToggle"><span class="ov-car">▸</span><span>${t("Today · {out} out · {turns} turns · {done} done", { out: fmtTok(td.out), turns: td.turns, done: jobsNow.doneToday })}${qs ? t(" · quota {q}", { q: qs }) : ""}</span></button>`;
    $("#ovToggle").onclick = () => { store.set("ovOpen", "1"); overviewSig = ""; renderOverview(); };
    return;
  }
  // The numbers cover every machine; say how they split, and say so when one could not be counted.
  const ms = st.machines || []; const off = ms.filter((m) => !m.ok);
  const byMachine = ms.length < 2 ? "" : `<div class="ov-m">${t("All machines")}: ${ms.filter((m) => m.ok).map((m) => `<span>${esc(m.label)} <b>${fmtTok(m.out)}</b> ${t("out")} · ${fmtTok(m.inp)} ${t("in")}</span>`).join("")}${off.length ? `<span class="warn">⚠ ${t("not counted (offline): {m}", { m: esc(off.map((m) => m.label).join(", ")) })}</span>` : ""}</div>`;
  const usage = route().view === "usage";                     // the new home's own page keeps the tiles and charts
  const models = Object.entries(td.models || {}).sort((a, b) => b[1] - a[1]).map(([m, v]) => `${esc(m)} ${fmtTok(v)}`).join(" · ");
  if (!usage) return drawActivity(el, st, { done: jobsNow.doneToday, models, byMachine, signedIn });
  el.innerHTML = `<h2>${t("Today")}<span class="count">${esc(td.date)}</span><span class="ov-upd">${ago(st.updatedAt) === "now" ? t("stats updated just now") : t("stats updated {t} ago", { t: ago(st.updatedAt) })}</span></h2>
    <div class="tiles">
      ${tile(t("done today"), jobsNow.doneToday)}
      ${tile(t("active sessions"), td.sessions)}${tile(t("your messages"), td.prompts)}${tile(t("Claude turns"), td.turns, t("{n} tool calls", { n: td.tools }))}
      ${tile(t("output tokens"), fmtTok(td.out), models)}${tile(t("input tokens"), fmtTok(td.inp + td.cr), t("{n} from cache", { n: fmtTok(td.cr) }))}
      ${quota}${acctTiles}
    </div>
    ${byMachine}
    <div class="charts">
      ${barChart(t("Output tokens per day (14 days)"), st.days, (d) => d.out, (d) => `${d.date}<br>${t("output {o} · input {i}", { o: fmtTok(d.out), i: fmtTok(d.inp + d.cr) })}<br>${t("{t} turns · {n} tool calls", { t: d.turns, n: d.tools })}`, fmtTok)}
      ${barChart(t("Active sessions per day (14 days)"), st.days, (d) => d.sessions, (d) => `${d.date}<br>${t("{s} active sessions · {p} messages from you", { s: d.sessions, p: d.prompts })}`, String)}
    </div>
    ${st.top.length ? `<div class="top-s"><div class="tl">${t("Top sessions by tokens today")}</div>${st.top.map((x) => `<a href="${x.href}"><span>${x.node ? `<i class="hostchip">${esc(x.node)}</i> ` : ""}${esc(x.name)}</span><b>${fmtTok(x.tokens)}</b></a>`).join("")}</div>` : ""}`;
  el.querySelectorAll(".bar").forEach((b) => {
    b.addEventListener("mouseenter", (e) => showTip(b.dataset.tip, e)); b.addEventListener("mousemove", (e) => showTip(b.dataset.tip, e));
    b.addEventListener("mouseleave", hideTip); b.addEventListener("click", (e) => showTip(b.dataset.tip, e));
  });
}
// The home page's statistics: the activity map, and beside it today, quota and the busiest sessions; further numbers in words once unfolded.
const dayWords = (date) => { const d = new Date(date + "T12:00"), zh = getLang() === "zh", f = (o) => d.toLocaleDateString(zh ? "zh-CN" : "en-GB", o); return zh ? `${f({ month: "long", day: "numeric" })}${f({ weekday: "short" })}` : `${f({ weekday: "short" })} ${d.getDate()} ${f({ month: "short" })}`; };
function drawActivity(el, st, { done, models, byMachine, signedIn }) {
  const td = st.days[st.days.length - 1], rows = activityRows(st.days), some = rows.some((r) => r.known), open = ovOpen(), narrow = !wide(), zh = getLang() === "zh", last = rows.length - 1, picks = look() === "soft", on = shownDay(st, picks ? pickedDay : ""), dd = on.day;
  const letter = (d) => new Date(d + "T12:00").toLocaleDateString(zh ? "zh-CN" : "en-GB", { weekday: "narrow" }), figures = (d) => [t("{n} output tokens", { n: fmtTok(d.out) }), t("{n} active sessions", { n: d.sessions }), t("{n} turns", { n: d.turns })].join(" · ");
  const map = rows.map((r, i) => { const d = st.days[i];
    return `<div class="actm-row${r.weekend ? " we" : ""}${i === last ? " today" : ""}${!on.today && i === on.i ? " sel" : ""}"${picks ? ` data-day="${r.date}" role="button" tabindex="0" aria-pressed="${!on.today && i === on.i}" aria-label="${esc(`${t("Show this day")}: ${dayWords(r.date)}, ${figures(d)}`)}"` : ""}><span class="actm-day">${i === last ? t("today") : `${Number(r.date.slice(8))} <i>${letter(r.date)}</i>`}</span><div class="actm-cells">${r.cells.map((c) => `<i class="s${c.shade}" data-tip="${esc(t("{d}, {a}–{b}: {n} tokens", { d: dayWords(r.date), a: c.hour, b: c.hour + 1, n: fmtTok(c.value) }))}"></i>`).join("")}</div>` +
      `<span class="actm-total" data-tip="${esc(`${dayWords(r.date)}: ${figures(d)}`)}"><i style="width:${r.share * 1.2}px"></i><b>${fmtTok(d.out)}</b></span></div>`; }).join("");
  const lacking = withoutHours(st.machines), what = !some ? t("The hourly figures are being worked out…") : t("tokens written per hour") + (lacking.length ? ` · ${t("without {m}", { m: esc(lacking.join(", ")) })}` : (st.machines || []).length > 1 ? ` · ${t("all machines")}` : "");
  const cmp = compareDay(st.days), than = !cmp ? "" : cmp.kind === "more" ? t("about {n}× a usual day", { n: cmp.times }) : t(cmp.kind === "quiet" ? "a quiet day so far" : "about a usual day");
  const q = st.quota, words = { high: t("high"), full: t("very high") };
  const quota = !q ? "" : `<section class="${q.ok && q.bars.some((b) => quotaBar(b).level) ? "words" : ""}"><h3>${t("Quota (7d)")}</h3>${!q.ok || !q.bars.length ? `<p>${t("Quota unavailable")}: ${q.err ? esc(q.err) : q.bars.length ? t("data is {h}h old", { h: q.ageHours }) : t("no data")}</p>` : q.bars.map((raw) => {
    const b = quotaBar(raw), why = b.note === "out" ? t("signed out") : b.note === "bad" ? raw.note || raw.state : b.w === null ? t("no data") : "";
    const notes = [b.hLevel ? `${t("5-hour window {p}%", { p: b.h })}, ${words[b.hLevel]}` : "", b.note === "old" ? t("snapshot is {h} hours old", { h: b.age }) : ""].filter(Boolean).join(" · ");
    return `<div class="actm-q" title="${b.h === null ? "" : esc(t("5-hour window {p}%", { p: b.h }))}"><span class="actm-name">${esc(b.label)}</span>${why ? `<span class="actm-why">${esc(why)}</span>` : `<span class="actm-meter"><span><i class="${b.level}" style="width:${b.w}%"></i></span>${b.h === null ? "" : `<span class="five"><i class="${b.hLevel}" style="width:${b.h}%"></i></span>`}</span><span class="actm-pct ${b.level}">${b.w}%</span><span class="actm-word ${b.level}">${b.level ? words[b.level] : ""}</span>`}${notes ? `<small>${esc(notes)}</small>` : ""}</div>`; }).join("")}</section>`;
  const tops = ranked(on.top), top = !tops.length && on.today ? "" : `<section><h3>${on.today ? t("Top today") : t("Top that day")}</h3>${!on.top ? `<p>${t("no list for this day")}</p>` : !tops.length ? `<p>${t("nothing written that day")}</p>` : ""}${tops.map((x) => `<a class="actm-top"${x.href ? ` href="${x.href}"` : ""}><span class="actm-name">${esc(x.name)}</span>${x.node ? `<span class="chip host">${esc(x.node)}</span>` : ""}<span class="actm-bar"><i style="width:${x.share}%"></i></span><span class="actm-n">${fmtTok(x.tokens)}</span></a>`).join("")}${on.top && on.lacking.length ? `<p>${t("without {m}", { m: esc(on.lacking.join(", ")) })}</p>` : ""}</section>`;
  const line = (...xs) => `<p>${xs.filter(Boolean).join(" · ")}</p>`;
  const more = !open ? "" : `<div class="actm-words">${byMachine}${line(t("{n} turns", { n: td.turns }), t("{n} tool calls", { n: td.tools }))}${line(t("{n} input tokens", { n: fmtTok(td.inp + td.cr) }), t("{n} from cache", { n: fmtTok(td.cr) }))}${models ? line(`${t("Models")}: ${models}`) : ""}
    ${multiAccount() && signedIn.length ? line(`${t("Accounts")}: ${signedIn.map((a) => `<span title="${esc(a.email || a.id)}">${esc(acctLabel(a.id))}${a.planTier ? ` (${esc(a.planTier)})` : ""}${a.loginExpiresAt ? t(" · until {d}", { d: esc(a.loginExpiresAt.slice(5, 10)) }) : ""}</span>`).join(", ")}`) : ""}${line(ago(st.updatedAt) === "now" ? t("stats updated just now") : t("stats updated {t} ago", { t: ago(st.updatedAt) }))}</div>`;
  el.innerHTML = `<div class="actm"><h3>${t("Activity · last {n} days", { n: rows.length })}</h3><div class="actm-cols"><div class="actm-left"><div class="actm-map${on.today ? "" : " picked"}"><div class="actm-hours">${[0, 6, 12, 18, 24].map((h) => `<span style="left:${(h / 24) * 100}%">${h}</span>`).join("")}</div>${map}</div>
      ${narrow ? `<p class="actm-now">${on.today ? t("Today") : dayWords(dd.date)}: ${figures(dd)}</p>` : ""}<div class="actm-legend"><span>${t("less")}${Array.from({ length: STEPS }, (_, k) => `<i class="s${k + 1}"></i>`).join("")}${t("more")}</span><span>${what}</span></div></div>
    <div class="actm-right"><section><h3>${on.today ? t("Today") : `${dayWords(dd.date)} <button class="actm-back">${t("back to today")}</button>`}</h3><div class="actm-big">${fmtTok(dd.out)} <small>${t("tokens written")}</small></div>${than && on.today ? `<p>${than}</p>` : on.today ? "" : `<p>${t("{n} turns", { n: dd.turns })}</p>`}<p class="actm-few">${[on.today ? t("{n} finished", { n: done }) : "", t("{n} active sessions", { n: dd.sessions }), t("{n} messages from you", { n: dd.prompts })].filter(Boolean).join(" · ")}</p></section>${quota}${top}</div></div>
    <div class="actm-end"><button id="ovToggle" aria-expanded="${open}">${open ? `${t("Collapse")} ▴` : `${t("All statistics")} ▾`}</button></div>${more}</div>`;
  $("#ovToggle").onclick = () => { store.set("ovOpen", open ? "0" : "1"); overviewSig = ""; hideTip(); renderOverview(); };
  const g = el.firstElementChild, tip = (e) => { const c = e.target.closest("[data-tip]"); c ? showTip(c.dataset.tip, e) : hideTip(); };
  g.addEventListener("mousemove", tip); g.addEventListener("click", tip); g.addEventListener("mouseleave", hideTip);
  if (!picks) return;
  // A day of the map: chosen by a tap or Enter, put back by a second one, by "back to today" or by choosing today itself.
  const pick = (date) => { pickedDay = date === td.date || date === pickedDay ? "" : date; renderOverview(); };
  g.querySelector(".actm-map").addEventListener("click", (e) => { const r = e.target.closest("[data-day]"); if (r) pick(r.dataset.day); });
  g.querySelector(".actm-map").addEventListener("keydown", (e) => { const r = e.target.closest("[data-day]"); if (!r || (e.key !== "Enter" && e.key !== " ")) return; e.preventDefault(); const date = r.dataset.day; pick(date); $(`#overview [data-day="${date}"]`)?.focus(); });
  g.querySelector(".actm-back")?.addEventListener("click", () => pick(""));
}
// Single-series column chart: thin columns (≤24px), 4px rounded top, hairline baseline, peak labelled, tooltip per column.
function barChart(title, days, val, tip, fmt) {
  const W = 320, H = 110, padB = 18, padT = 14, n = days.length, slot = W / n, bw = Math.min(16, slot - 4);
  const max = Math.max(1, ...days.map(val)); const peak = days.reduce((a, d, i) => (val(d) > val(days[a]) ? i : a), 0);
  const bars = days.map((d, i) => {
    const v = val(d), h = v ? Math.max(2, (v / max) * (H - padB - padT)) : 0, x = i * slot + (slot - bw) / 2, y = H - padB - h;
    const r = Math.min(4, h / 2);
    const path = h ? `M${x},${H - padB} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${H - padB} Z` : "";
    return `<g class="bar" data-tip="${esc(tip(d))}"><rect x="${i * slot}" y="0" width="${slot}" height="${H}" fill="transparent"/>${path ? `<path d="${path}"/>` : ""}
      ${i === peak && v ? `<text x="${x + bw / 2}" y="${y - 3}" text-anchor="middle" class="peak">${fmt(v)}</text>` : ""}
      ${i % 2 === (n - 1) % 2 ? `<text x="${x + bw / 2}" y="${H - 4}" text-anchor="middle" class="ax">${d.date.slice(5).replace("-", "/")}</text>` : ""}</g>`;
  }).join("");
  return `<figure class="chart"><figcaption>${esc(title)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
    <line x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}" class="base"/>${bars}</svg></figure>`;
}
function showTip(html, e) { const t = $("#tip"); t.innerHTML = html; t.hidden = false; const x = Math.min(innerWidth - t.offsetWidth - 8, e.clientX + 12); t.style.left = x + "px"; t.style.top = (e.clientY - t.offsetHeight - 10) + "px"; }
function hideTip() { $("#tip").hidden = true; }

// ───────────── machines: health + version (from each machine's own /api/sessions) ─────────────
function machinesBlock() {
  const mine = data.machine?.quarterdeck?.protocol || 0;
  const ms = [{ id: "", label: hostLabel(""), m: data.machine, accounts: data.accounts || [], online: true },
    ...(fleet.nodes || []).map((n) => ({ id: n.id, label: n.label, m: n.data?.machine, accounts: n.data?.accounts || [], online: n.online }))];
  const warns = [], rows = [];
  if (data.push?.lost) warns.push(t("Notifications reach no device since {d} ({n} not delivered): the phone's subscription ended. Open Quarterdeck on the phone and tap 🔔.", { d: esc(new Date(data.push.lost.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })), n: data.push.lost.missed }));
  // Claude Code: the newest version among the machines that are online; an older one is flagged and can be updated here.
  const vnum = (v) => String(v || "").split(".").map((n) => parseInt(n, 10) || 0);
  const vcmp = (a, b) => { const x = vnum(a), y = vnum(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
  const newest = ms.filter((x) => x.online && x.m?.health?.claudeVersion).map((x) => x.m.health.claudeVersion).sort(vcmp).pop();
  // Codex: the newest of what the machines have and what their package managers say is out.
  const newestCx = ms.filter((x) => x.online && x.m?.codex?.version).flatMap((x) => [x.m.codex.version, x.m.codex.latest].filter(Boolean)).sort(vcmp).pop();
  for (const x of ms) {
    if (!x.online) continue; // the offline banner covers it
    const h = x.m?.health, qd = x.m?.quarterdeck, bad = [], cx = x.m?.codex;
    if (x.id && (!qd || qd.protocol < mine)) { bad.push("old"); warns.push(t("{m} runs an older Quarterdeck", { m: `<b>${esc(x.label)}</b>` }) + (qd ? t(" (protocol {p}, this page expects {e})", { p: qd.protocol, e: mine }) : "") + t(": deploy the update to it.")); }
    if (h?.claudeVersion && newest && vcmp(h.claudeVersion, newest) < 0) warns.push(t("{m}: Claude Code {v} is older than {n} on your other machines.", { m: `<b>${esc(x.label)}</b>`, v: esc(h.claudeVersion), n: esc(newest) }));
    if (h?.disk?.low) { bad.push("disk"); warns.push(t("{m}: disk almost full — {p}% free ({g} GB).", { m: `<b>${esc(x.label)}</b>`, p: h.disk.freePct, g: h.disk.freeGB })); }
    for (const a of x.accounts) {
      const left = a.loginExpiresAt ? (Date.parse(a.loginExpiresAt) - Date.now()) / 86400000 : Infinity;
      // Two profiles signed in with the same e-mail look alike: say which one. And name the command that fixes it —
      // a second profile needs its folder in front, or the login goes to the default one (and the warning stays).
      const twin = x.accounts.some((b) => b !== a && (b.email || b.id) === (a.email || a.id));
      const who = a.email ? esc(a.email) + (twin ? ` · ${t("profile")} ${esc(a.id)}` : "") : `${t("profile")} ${esc(a.id)}`;
      const cmd = `<code>${a.isDefault ? "" : `CLAUDE_CONFIG_DIR=${esc(a.dir)} `}claude auth login</code>`;
      const m = `<b>${esc(x.label)}</b>`;
      if (!a.loggedIn) { bad.push("login"); warns.push(t("{m}: Claude account {a} is logged out.", { m, a: who }) + " " + t("On that machine, run {c}", { c: cmd })); }
      // `claude auth status` keeps saying "logged in" after the date has passed, but requests are refused from then on.
      else if (left < 0) { bad.push("login"); warns.push(t("{m}: Claude login ({a}) has expired — sessions on it are refused.", { m, a: who }) + " " + t("On that machine, run {c}", { c: cmd })); }
      else if (left < 7) { bad.push("login"); warns.push((left < 1 ? t("{m}: Claude login ({a}) expires today.", { m, a: who }) : t("{m}: Claude login ({a}) expires in {n} days.", { m, a: who, n: Math.ceil(left) })) + " " + t("On that machine, run {c}", { c: cmd })); }
    }
    const sc = x.m?.selfCheck;
    if (sc && !sc.ok) warns.push(t("{m}: the self-check of {d} failed: {f}", { m: `<b>${esc(x.label)}</b>`, d: esc(new Date(sc.at).toLocaleDateString()), f: esc((sc.failed || []).join(" · ")) }));
    if (!h) { rows.push(`<div class="mrow"><b>${esc(x.label)}</b><span class="dim">${t("no machine data")}${qd ? "" : t(" (older version)")}</span></div>`); continue; }
    const login = x.accounts.filter((a) => a.loggedIn && a.loginExpiresAt).map((a) => a.loginExpiresAt.slice(5, 10)).sort()[0];
    const parts = [
      h.disk ? `<span class="${h.disk.low ? "warnt" : ""}">${t("disk {p}% free", { p: h.disk.freePct })}</span>` : "",
      t("load {l}/{c}", { l: h.load1, c: h.cpus }),
      h.mem && h.mem.usedPct >= 0 ? t("mem {p}%", { p: h.mem.usedPct }) : "",
      ...h.gpu.map((g) => `GPU ${g.utilPct}% · ${g.memUsedGB}/${g.memTotalGB} GB`),
      h.claudeVersion ? (newest && vcmp(h.claudeVersion, newest) < 0
        ? `<span class="warnt">Claude ${esc(h.claudeVersion)}</span> <button class="mini" data-cu="${esc(x.id)}" data-label="${esc(x.label)}" title="${t("Runs the official 'claude update' on that machine")}">${t("Update to {v}", { v: esc(newest) })}</button>`
        : `Claude ${esc(h.claudeVersion)}`) : "",
      cx ? (newestCx && vcmp(cx.version, newestCx) < 0
        ? `<span class="warnt">Codex ${esc(cx.version)}</span> ` + (cx.install === "manual" ? `<span class="dim" title="${t("Codex on that machine was not installed with npm or Homebrew: update it there by hand")}">${t("{v} is out", { v: esc(newestCx) })}</span>`
          : `<button class="mini" data-cxu="${esc(x.id)}" data-label="${esc(x.label)}" data-how="${cx.install}" title="${cx.install === "npm" ? "npm install -g @openai/codex@latest" : "brew upgrade --cask codex"}">${t("Update to {v}", { v: esc(newestCx) })}</button>`)
        : `Codex ${esc(cx.version)}`) : "",
      login ? `<span class="${bad.includes("login") ? "warnt" : ""}">${t("login until {d}", { d: esc(login) })}</span>` : "",
    ].filter(Boolean);
    rows.push(`<div class="mrow" title="Quarterdeck ${esc(qd?.version || "?")} · build ${esc(qd?.build || "?")} · protocol ${qd?.protocol ?? "?"}"><b>${esc(x.label)}</b>${parts.map((p) => `<span>${p}</span>`).join("")}</div>`);
  }
  const warnHtml = warns.length ? `<div class="hint warn">⚠ ${warns.join("<br>⚠ ")}</div>` : "";
  return warnHtml + (multiHost() ? `<div class="machines">${rows.join("")}</div>` : "");
}

// Codex: updated with the package manager it was installed with on that machine (npm or Homebrew).
async function updateCodex(node, label, how, btn) {
  if (claudeUpdating) return;
  if (!confirm(t("Update Codex on {m} now?\nIt runs '{c}' there. Codex sessions that are running may have to be restarted.", { m: label, c: how === "npm" ? "npm install -g @openai/codex@latest" : "brew upgrade --cask codex" }))) return;
  claudeUpdating = "cx:" + (node || "self"); btn.disabled = true; btn.textContent = t("updating…");
  try {
    const r = await api(nb(node) + "/api/codex/update", {});
    toast(r.ok ? t("{m}: Codex is now {v}", { m: label, v: r.version || "?" }) : `${label}: ${String(r.out || "").slice(-300)}`, r.ok ? 6000 : 15000);
  } catch (e) { toast(`${label}: ${e.message}`, 12000); }
  claudeUpdating = ""; await poll();
}
let claudeUpdating = "";
async function updateClaude(node, label, btn) {
  if (claudeUpdating) return;
  if (!confirm(t("Update Claude Code on {m} now?\nIt runs the official 'claude update' there. Sessions that are running keep the old version until they are restarted.", { m: label }))) return;
  claudeUpdating = node || "self"; btn.disabled = true; btn.textContent = t("updating…");
  try {
    const r = await api(nb(node) + "/api/claude-update", {});
    toast(r.ok ? t("{m}: Claude Code is now {v}", { m: label, v: r.version || "?" }) : `${label}: ${String(r.out || "").slice(-300)}`, r.ok ? 6000 : 15000);
  } catch (e) { toast(`${label}: ${e.message}`, 12000); }
  claudeUpdating = ""; await poll();
}
const offlineHints = () => (fleet.nodes || []).filter((n) => !n.online).map((n) => `<div class="hint warn">⚠ ${t("{m} is offline", { m: `<b>${esc(n.label)}</b>` })}${n.lastOk ? t(" (last seen {t} ago)", { t: ago(n.lastOk) }) : ""}${t(": its sessions are shown as they were, and actions on them wait until it is back.")}${n.error ? `<br><small title="${esc(n.error)}">${t(offlineWhy(n.error))}</small>` : ""}</div>`).join("");
function renderDash() {
  dashMode(false); renderPluginTops();
  if (route().view === "usage") return renderUsage();
  if (newHome() && !projNow()) return renderPane();
  $("#homeA").hidden = true; $("#dashBody")._html = ""; renderOverview();
  const pj = projNow(), mine = inProj(pj);
  if (pj) { $("#pluginTop").hidden = true; $("#overview").hidden = true; loadProjMem(pj); }
  renderPjStrip(!pj);
  const cxAll = (data.codex || []).filter(mine);
  const pinned = pj ? [] : [...listedJobs(), ...cxAll].filter(isPinned);          // on the home page pinned sessions get their own place
  const unp = (x) => pj || !isPinned(x);
  const shown = listedJobs().filter(mine).filter(unp);
  const blocked = shown.filter(isBlocked);
  const working = shown.filter((j) => jobState(j) === "working");
  const rest = shown.filter((j) => !isBlocked(j) && jobState(j) !== "working" && !isEarlier(j));
  const el = $("#dashBody"); const y = $("#dash").scrollTop;
  const hint = !pj && wide() && store.get("hintHidden") !== "1" ? `<div class="hint"><button class="hx" title="${t("Hide this hint")}" aria-label="${t("Hide hint")}">×</button>${t("Open any session to get <b>Chat</b> · <b>Terminal</b> · <b>Split</b> (both side by side) · <b>Changes</b> (this session's diffs).")}
    <kbd>⌘K</kbd> ${t("switch session")} · <kbd>Alt+1–4</kbd> ${t("switch view")} · <kbd>Alt+N</kbd> ${t("new")} · <kbd>/</kbd> ${t("type a message")}</div>` : "";
  // What needs you and what is running: left column on wide screens, the very top on phones.
  const cx = cxAll.filter(unp), tmuxShown = data.tmux.filter((s) => !cxLinked(s)).filter(mine);
  const running = [...working, ...cx.filter((c) => cxState(c) === "working")];
  const projHead = pj ? `<div class="projhead"><a class="pback" href="#">‹ ${t("All projects")}</a><div class="prow"><h1>${esc(pjRec(pj)?.name || projName(pj.cwd))}</h1>${hostChip(pj.node)}<span class="ppath">${esc(short(pj.cwd))}</span><span class="spacer"></span>` +
    `<button id="projNew" class="primary">＋ ${t("New session here")}</button></div>${projMem.key === `${pj.node}|${pj.cwd}` ? projMem.html : ""}${coordBlock(pj)}${working.length ? `<div class="pstop"><button id="projStop" class="mini">${t("Stop the {n} running sessions of this project", { n: working.length })}</button></div>` : ""}</div>` : "";
  const pinnedHtml = (pinned.length ? section(`📌 ${t("Pinned")}`, pinned, (x) => anyCard(x, { stateChip: true })) : "");
  const old = [...shown, ...cx].filter((x) => isEarlier(x)), oldHtml = old.length ? `<details class="grp" data-g="earlier" ${earlierOpen() ? "open" : ""}>${earlierHead(old.length, "gname")}${old.map((x) => anyCard(x)).join("")}</details>` : "";
  const top = pinnedHtml + section(t("Needs you"), [...blocked, ...cx.filter((c) => cxState(c) === "blocked"), ...tmuxShown.filter((s) => tmuxNeeds(s))], (x) => (x.kind === "tmux" ? tmuxCard(x) : anyCard(x)), { empty: t("nothing waiting on you"), after: oldHtml })
    + section(t("Running"), running, anyCard);
  const foot = (pj ? "" : `<p><button id="shellBtn">${t("Open shell (tmux “quarterdeck”)")}</button></p>` +
    `<p class="langrow">${t("Quiet hours (no “finished” notifications)")}: ${[["", t("off")], ["22-7", "22–7"], ["23-8", "23–8"], ["0-8", "0–8"]].map(([k, n]) => (data.notifyPrefs?.quiet || "") === k ? `<b>${n}</b>` : `<a href="#" data-quiet="${k}">${n}</a>`).join(" · ")}</p>` +
    `<p class="langrow">${t("Language")}: ${LANGS.map(([k, n]) => k === getLang() ? `<b>${n}</b>` : `<a href="#" data-lang="${k}">${n}</a>`).join(" · ")} — ${lookLinks()} — <a href="#" data-home="new">${t("Try the new home page")}</a></p>`);
  const others = finishedSection([...rest, ...cx.filter((c) => cxState(c) === "done" && !isEarlier(c))]) +
    section(t("Interactive sessions (resume)"), data.transcripts.filter(mine), trCard, { limit: 8, key: "tr" }) +
    (pj && !tmuxShown.length ? "" : section("tmux", tmuxShown, tmuxCard, { empty: t("no tmux sessions") })) +
    foot;
  // Beside the sidebar the home page has no cards of sessions: the sidebar lists the same ones. A project page keeps its columns.
  const cols = pj ? `<div class="cols"><div class="col">${top}</div><div class="col">${others}</div></div>` : foot;
  const off = offlineHints() + (pj ? "" : machinesBlock());
  const dt = $("#dashTop"); dt.hidden = wide(); dt.innerHTML = wide() ? "" : projHead + off + top;
  el.innerHTML = wide() ? projHead + off + hint + cols : others;
  $("#dash").scrollTop = y;
  if ($("#shellBtn")) $("#shellBtn").onclick = () => (location.hash = "#/shell");
  wireCards($("#dash"));
  if ($("#handleAll")) $("#handleAll").onclick = () => { const xs = [...rest, ...cx.filter((c) => cxState(c) === "done" && !isEarlier(c))].filter((x) => !isHandled(x)); if (confirm(t("Mark {n} finished sessions as handled?", { n: xs.length }))) setMark(xs.map((x) => ({ key: markKey(x), handled: true, upTo: seenStamp(x) }))); };
  const rec = pj ? pjRec(pj) : null, pjOp = (op, extra) => projectOp(rec, op, extra);
  if ($("#pjCreate")) $("#pjCreate").onclick = () => makeProject(pj);
  if ($("#pjEdit")) $("#pjEdit").onclick = () => openPjDlg(pj, rec);
  if ($("#pjPause")) $("#pjPause").onclick = () => pjOp("pause");
  if ($("#pjResume")) $("#pjResume").onclick = () => pjOp("resume");
  if ($("#pjRemove")) $("#pjRemove").onclick = () => { if (confirm(t("Remove the coordinator set-up of this project?\nIts sessions stay as ordinary sessions; nothing is deleted."))) pjOp("remove"); };
  wireWork($("#dash")); if (rec) wireMemory($("#dash"), rec);
  $("#dash").querySelectorAll("[data-done], [data-reopen]").forEach((b) => (b.onclick = async () => { const tg = targetOf(b); if (!stillThere(tg)) return; b.disabled = true; await projectOp(tg, b.matches("[data-done]") ? "done" : "reopen", { thread: tg.thread }); }));
  $("#dash").querySelector("details.tgrp.done")?.addEventListener("toggle", (e) => store.set("pjDoneOpen", e.target.open ? "1" : "0"));
  if ($("#projNew")) $("#projNew").onclick = () => { openNew(); if (pj.node && [...$("#newHost").options].some((o) => o.value === pj.node)) $("#newHost").value = pj.node; else if (!pj.node) $("#newHost").value = ""; fillNewHost(true); $("#newCwd").value = pj.cwd; renderProjects(); loadMemory(); };
  if ($("#projStop")) $("#projStop").onclick = async () => {
    const xs = [...working]; if (!confirm(t("Stop {n} sessions in this project? (The conversations are kept.)", { n: xs.length }))) return;
    for (const j of xs) { try { await api(nb(j.node) + "/api/stop", { id: j.id }); } catch (e) { toast(`${j.name}: ${e.message}`); } }
    await poll();
  };
  rememberGroups($("#dash"), "details.grp");
  el.querySelector(".hint .hx")?.addEventListener("click", () => { store.set("hintHidden", "1"); renderDash(); });
}
/** `rec`: { id, home } — taken from what was drawn. */
async function projectOp(rec, op, extra = {}) { try { const r = await api(nb(rec.home) + "/api/project", { op, id: rec.id, ...extra }); await poll(); return r; } catch (e) { toast(e.message, 9000); return null; } }
// Changes, Review and Merge under `root`. Each button acts on what it carries itself (`target`).
function wireWork(root) {
  // "Changes": what merging this thread would bring in, opened under its row
  root.querySelectorAll("[data-diff]").forEach((b) => (b.onclick = async () => {
    const row = b.closest(".trow, .dact"), next = row.nextElementSibling;
    if (next?.classList.contains("tdiff")) { next.remove(); pjDiffOpen.delete(b.dataset.diff); return; }
    const box = document.createElement("div"); box.className = "tdiff"; box.innerHTML = `<div class="empty">${t("loading…")}</div>`; row.after(box); pjDiffOpen.add(b.dataset.diff);
    const ck = `${b.dataset.node}|${b.dataset.diff}|${b.dataset.head}`, had = pjDiffCache.get(ck); if (had) box.innerHTML = had.html;          // a redraw of the page must not blank what is being read
    if (had && Date.now() - had.at < 30_000) return;
    try { const r = await api(nb(b.dataset.node) + `/api/land?id=${encodeURIComponent(b.dataset.diff)}&diff=1`); const html = r.diff ? diffHtml(r.diff) + (r.cut ? `<div class="empty">${t("(cut — the change is longer)")}</div>` : "") : `<div class="empty">${t("no diff")}</div>`; pjDiffCache.set(ck, { at: Date.now(), html }); if (box.isConnected) box.innerHTML = html; }
    catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }));
  for (const id of pjDiffOpen) root.querySelector(`[data-diff="${CSS.escape(id)}"]`)?.click();   // the page was redrawn: keep what was open, open
  root.querySelectorAll("[data-review]").forEach((b) => (b.onclick = async () => {
    const tg = targetOf(b); if (!stillThere(tg)) return;
    b.disabled = true; const r = await projectOp(tg, "review", { thread: tg.thread, session: tg.session }); if (r?.text) toast(r.text, 7000);
  }));
  root.querySelectorAll("[data-land]").forEach((b) => (b.onclick = async () => {
    const tg = targetOf(b), p = stillThere(tg); if (!p || !confirm(t("Merge the work of thread {n} into the project folder?", { n: `${p.name} › ${tg.thread}` })) || !stillThere(tg)) return;
    b.disabled = true; const r = await projectOp(tg, "land", { thread: tg.thread, session: tg.session, head: tg.head }); if (r?.ok) toast(t("merged") + (r.out ? `: ${r.out}` : ""), 6000); else poll();      // the refusal is kept: shown at once
  }));
}
/** ✓ or ↩ on a card or a row. After ✓ a line offers Undo: it puts back the mark that was there before, or none. Shown once the mark is stored, for the latest ✓ only.
 *  `byKey`: pressed with the keyboard, whose place in the page goes with the row; so it goes on to Undo, and from there back to the row. */
let markTaps = 0;
async function markTapped(b, byKey) {
  const it = markOf(b.dataset), key = it.key, n = ++markTaps, had = data.marks?.later?.[key], seen = data.marks?.handled?.[key]; hideUndo();
  const back = it.later ? { key, later: had || null } : seen ? { key, handled: true, upTo: seen } : { key, handled: false };
  if (!(await setMark([it])) || b.dataset.h !== "1" || n !== markTaps) return;
  showUndo(t("Handled"), async () => { const keys = document.activeElement?.closest("#undoBar"); if (await setMark([back]) && keys) [...document.querySelectorAll("[data-mark]")].find((x) => x.dataset.mark === key)?.focus(); }, true);
  if (byKey) $("#undoBar button").focus();
}
const wireMarks = (root) => root.querySelectorAll("[data-mark]").forEach((b) => (b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); markTapped(b, !e.detail); }));
// The small buttons and links on cards and in the page's footer.
function wireCards(root) {
  const all = (sel, fn) => root.querySelectorAll(sel).forEach(fn);
  all("[data-more]", (b) => (b.onclick = () => { showAll[b.dataset.more] = true; renderDash(); }));
  wireMarks(root);
  all(".gopen", (a) => (a.onclick = (e) => e.stopPropagation()));
  all(".card [data-rm]", (b) => (b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); removeJob(b.dataset.rm, b.dataset.node || ""); }));
  all("[data-cu]", (b) => (b.onclick = () => updateClaude(b.dataset.cu, b.dataset.label, b)));
  all("[data-cxu]", (b) => (b.onclick = () => updateCodex(b.dataset.cxu, b.dataset.label, b.dataset.how, b)));
  all("[data-quiet]", (a) => (a.onclick = async (e) => { e.preventDefault(); try { data.notifyPrefs = await api("/api/notify-prefs", { quiet: a.dataset.quiet }); renderDash(); } catch (err) { toast(err.message); } }));
  all("[data-lang]", (a) => (a.onclick = (e) => { e.preventDefault(); store.set("lang", a.dataset.lang); location.reload(); }));
  all("[data-setlook]", (a) => (a.onclick = (e) => { e.preventDefault(); store.set("look", a.dataset.setlook); location.reload(); }));
  all("[data-home]", (a) => (a.onclick = (e) => { e.preventDefault(); store.set("home", a.dataset.home); location.hash = ""; go(); }));
}

// ───────────── the one list, and beside it whatever is selected ─────────────
// Left: every session and project in exactly one row (home.js decides which group). Right on a wide screen, or in a
// sheet from the bottom on a phone: the selected row, with what can be done about it. In a conversation the list stays.
const hn = { sel: null, more: false, menus: new Map(), drafts: new Map(), last: new Map(), sent: new Map(), held: new Map(), going: new Map(), doubt: new Set(), open: new Set(), later: false, shown: null, undo: null, undoTimer: 0, asking: false };
const byPj = () => store.get("listBy") === "project";
const snoozeOf = (s) => (s ? data.marks?.later?.[markKey(s)] : null);
function aside(key, about, s, asks, wait) {
  if (hn.held.has(key) || hn.sent.get(key) > Date.now() - 20_000) return "sent";       // just answered: gone at once, back if it still waits
  const z = about === null ? null : snoozeOf(s); if (z && z.until > Date.now() && z.about === String(about).slice(0, 300) && !(z.done && wait === "dialog")) return z.done ? "handled" : "later";   // a new question comes back at once
  if (wait === "words" && dealtWith(speaker(s), z)) return "handled";      // …these words, handled on the session's card
  return !asks && s && isHandled(s) ? "handled" : "";      // "handled" at some time says nothing about a question: it may have come a moment before
}
const listNow = (out = aside) => listRows(data, { jobs: listedJobs(), jobState: (j) => jobState(j, true), cxState: (c) => cxState(c, true), cxTmux, cxLinked, tmuxNeeds: (s) => tmuxNeeds(s, true), needsText, outText, aside: out });
const rowOf = (key, g = listNow()) => flat(g).find((r) => r.key === key);
const convHref = (r) => (r.who === "session" ? hrefOf("job", r.id, r.node) : r.who === "codex" ? hrefOf("cx", r.id, r.node) : r.who === "tmux" ? hrefOf("tmux", r.id, r.node) : r.who === "coordinator" ? (r.id ? hrefOf("job", r.id, r.node) : projHref(r.p.roots[0].cwd, r.p.roots[0].node)) : threadHref(r.x));
const pressable = (r) => (r.who === "session" || r.who === "coordinator" || (r.who === "thread" && r.x.agent === "claude")) && !!r.id;   // its questions can be answered from here
const markable = (r) => (r.job ? r.job : r.cx);
const inWords = (r) => (r.who === "coordinator" && !r.menuOnly) || !!r.asks?.length;      // asked in a message or a report, not by a menu on the screen
const YEAR = 365 * 86400_000;
const canHandle = (r) => r.kind !== "work" && r.kind !== "paused" && !!markable(r) && r.wait !== "dialog" && !(r.who === "coordinator" && r.kind === "rest");      // a dialog stays until it is answered
const canLater = (r) => hot(r) && !!markable(r) && r.about !== null;
const hot = (r) => ["ask", "paused", "problems", "merge"].includes(r.kind);
const lookOf = (r) => (r.earlier ? "quiet" : { ask: "needs", paused: "needs", problems: "bad", merge: r.x?.refused ? "bad" : "review", work: "working", rest: "quiet" }[r.kind]);
const rowTitle = (r, inPj) => (r.who === "thread" ? (inPj || !(hot(r) || r.alone) ? r.name : `${r.p.name} › ${r.name}`) : r.who === "coordinator" && inPj ? t("Coordinator") : r.name);
const rowText = (r) => ((r.kind === "merge" || r.kind === "problems") && r.x.refused ? refusedText(r.x) : r.aside === "sent" && (hn.held.has(r.key) || hn.going.has(r.key)) ? t("sending your answer…") : r.aside === "later" ? t("back at {t}", { t: clock(snoozeOf(markable(r))?.until) }) : r.kind === "paused" ? `${t("Paused")}: ${t(r.text)}` : r.kind === "problems" ? [t("review: problems"), r.text].filter(Boolean).join(" — ") : r.kind === "merge" && lastReview(r.p, r.x)?.verdict === "OK" ? [t("review: OK"), r.text].filter(Boolean).join(" — ") : r.text || (r.kind === "work" ? t("working") : r.kind === "rest" ? t("stopped (thread)") : r.kind === "merge" ? t("ready to merge") : ""));
const waited = (r) => (Date.now() - r.at < 60_000 ? t("asked just now") : t("waiting {t}", { t: ago(r.at) }));
const clock = (x) => (x ? new Date(x).toLocaleString([], new Date(x).toDateString() === new Date().toDateString() ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "");
function rowHtml(r, o = {}) {
  const on = o.here ? convHref(r) === o.here : r.key === hn.sel, k = r.kids?.length, open = hn.open.has(r.key);
  return `<div class="lr ${lookOf(r)} ${on ? "sel" : ""} ${o.kid ? "kid" : ""}" data-k="${esc(r.key)}"><i class="ld"></i><b>${esc(rowTitle(r, o.inPj))}</b>${r.job ? replacedTag(r.job) : ""}<span>${esc(plain(rowText(r)).slice(0, 220))}</span>${k ? `<button class="lk" data-kids title="${t("Its threads")}">${open ? "−" : "+"}${t(k === 1 ? "1 thread" : "{n} threads", { n: k })}</button>` : ""}<em>${filesMark(filesOf(r.job || r.cx))}${r.kind === "ask" && r.at ? waited(r) : r.kind === "paused" ? "" : r.at ? ago(r.at) : ""}</em></div>` +
    (k && open ? r.kids.map((x) => rowHtml(x, { ...o, kid: true })).join("") : "");
}
function renderList() {
  const g = listNow(); hn.rows = new Map(flat(g).map((r) => [r.key, r])); const n = counts(g), q = $("#sideFilter").value.trim().toLowerCase(), here = isDashView(route().view) ? "" : location.hash;
  if (!here) settle(g);
  // Seen at work or at rest: what it was put off for is over, and asking the same again is a new question.
  const over = flat(g).filter((r) => !hot(r) && !r.aside && snoozeOf(markable(r)) && !dealtWith(speaker(markable(r)), snoozeOf(markable(r)))).map((r) => markKey(markable(r)));
  if (over.length && !document.body.classList.contains("stale")) { for (const k of over) delete data.marks.later[k]; setMark(over.map((key) => ({ key, later: null }))); }
  const hit = (r) => !q || `${rowTitle(r)} ${r.p?.name || ""} ${rowText(r)} ${hostLabel(r.node)}`.toLowerCase().includes(q), o = { here };
  const ms = [{ online: true, machine: data.machine, accounts: data.accounts }, ...(fleet.nodes || []).map((x) => ({ online: x.online, machine: x.data?.machine, accounts: x.data?.accounts }))];
  setBlock($("#listHead"), `<span class="lc"><b class="${n.needs ? "needs" : ""}">${t("{n} need you", { n: n.needs })}</b> · <b class="${n.review ? "review" : ""}">${t("{n} to review", { n: n.review })}</b> · ${t("{n} working", { n: n.working })}</span><a class="lu ${route().view === "usage" ? "on" : ""}" href="#/usage">${t("Usage")}${ms.some((m) => machineTrouble(m)) || data.push?.lost ? `<i title="${t("A machine needs a look")}"></i>` : ""}</a><button class="ln" data-new title="${t("New session (Alt+N)")}">＋</button>`, (el) => { el.querySelector("[data-new]").onclick = openNew; });
  $("#grpBtn").textContent = t(byPj() ? "By project" : "By state"); $("#grpBtn").title = t("Group the list by project or by state (G)");
  let html = "";
  const fold = (rows, key, max, oo) => { const show = q || hn.open.has(key) ? rows : rows.filter((r, i) => i < max || isPinned(markable(r) || {}) || r.key === hn.sel), more = rows.length - show.length;
    return show.map((r) => rowHtml(r, oo)).join("") + (more ? `<button class="lm" data-fold="${key}">… ${t("{n} more", { n: more })}</button>` : hn.open.has(key) && rows.length > max ? `<button class="lm" data-fold="${key}">${t("show fewer")}</button>` : ""); };
  const early = ({ needs, earlier: xs }) => (!xs.length ? "" : (needs.length ? "" : `<div class="lg">${t("Needs you")}</div>`) + `<button class="lm" data-earlier aria-expanded="${earlierOpen()}">${earlierOpen() ? "▾" : "▸"} ${t("Earlier")} · ${xs.length}</button>` + (earlierOpen() ? xs.map((r) => rowHtml(r, o)).join("") : ""));
  if (q) html = flat(g).filter(hit).map((r) => rowHtml({ ...r, kids: [] }, o)).join("") + searchMore(q);
  else if (byPj()) html = byProject(g).map((x) => `<div class="lg">${x.p ? `<a href="${projHref(x.p.roots[0].cwd, x.p.roots[0].node)}">${esc(x.p.name)}</a>${x.p.paused ? ` ⏸` : ""}` : t("No project")}</div>` + (x.p ? x.rows.map((r) => rowHtml(r, { ...o, inPj: true })).join("") : fold(x.rows, "solo", x.rows.filter((r) => r.kind !== "rest").length, o))).join("");
  else html = [["needs", "Needs you"], ["earlier", ""], ["review", "To review"], ["working", "Working"]].map(([k, label]) => (k === "earlier" ? early(g) : g[k].length ? `<div class="lg ${k}">${t(label)}</div>${g[k].map((r) => rowHtml(r, o)).join("")}` : "")).join("") + (g.quiet.length ? `<div class="lg">${t("Quiet")}</div>${fold(g.quiet, "quiet", 2, o)}` : "");
  const calm = !sideOn() && !n.needs && !n.review && !q ? `<div class="lcalm"><b>${t("Nothing is waiting for you")}</b></div>` : "";
  const el = $("#sideList"), y = el.scrollTop; setBlock(el, calm + (html || `<div class="empty lm">${t("none")}</div>`)); el.scrollTop = y;
  $("#listHelp").hidden = !wide() || store.get("listHelp") === "0";
}
// Conversations to resume and terminals are not work in progress: they turn up when searched for.
const searchMore = (q) => { const xs = allItems().filter((i) => (i.group === "Interactive" || i.group === "tmux" || i.group === "Handled") && match(i, q)).slice(0, 30); return xs.length ? `<div class="lg">${t("Earlier sessions, terminals")}</div>${xs.map((i) => `<a class="lr quiet" href="${i.href}"><i class="ld"></i><b>${esc(i.name)}</b>${i.tag || ""}<span>${esc(i.sub)}</span><em>${filesMark(i.files)}${ago(i.age)}</em></a>`).join("")}` : ""; };
// Replaces a block only when it changed, and keeps a half-typed reply and the cursor in it.
function setBlock(el, html, wire) {
  if (el._html === html) return; el._html = html;
  const f = el.contains(document.activeElement) && document.activeElement.matches(".dreply textarea") ? document.activeElement.selectionStart : null;
  el.innerHTML = html; wire?.(el);
  if (f !== null) { const i = el.querySelector(".dreply textarea"); if (i) { i.focus(); try { i.setSelectionRange(f, f); } catch {} } }
}
// ── Selection ── null = nothing chosen yet: a wide screen then takes the first row that needs the user. "" = none, on purpose.
const nextKey = (g, not) => [...g.needs, ...g.review].find((r) => r.key !== not)?.key || "";
function settle(g) { if (hn.sel === null) hn.sel = sideOn() ? nextKey(g) : ""; else if (hn.sel && !rowOf(hn.sel, g)) hn.sel = nextKey(g); }
function select(key) { flushHeld(); hn.sel = key; hn.later = hn.more = false; if (!isDashView(route().view) || route().view !== "list") location.hash = "#"; renderList(); renderPane(); lookAtSel(); $("#sideList .lr.sel")?.scrollIntoView({ block: "nearest" }); }
const goNext = (from) => { hn.later = hn.more = false; hn.sel = nextKey(listNow(), from); renderList(); renderPane(); lookAtSel(); $("#sideList .lr.sel")?.scrollIntoView({ block: "nearest" }); };
// ── Undo instead of asking first ──
// Marks and "later" are done at once and taken back; an answer is held for a few seconds, because a key that has been
// pressed in a session cannot be taken back. Leaving the page sends what is held.
const HOLD = 4000, QUIET = 6000;
/** `quiet`: after the ✓ of a card or a sidebar row: a plain line, for longer, and without the key Z, which only the one list knows. */
function showUndo(text, back, quiet = false) {
  hn.undo = back; clearTimeout(hn.undoTimer); const el = $("#undoBar"); el.innerHTML = `<span>${esc(text)}</span>${quiet ? `<i>·</i><button>${t("Undo")}</button>` : `<button>${t("Undo")}<kbd>Z</kbd></button>`}`; el.classList.toggle("quiet", quiet); el.style.bottom = ""; el.hidden = false; el.querySelector("button").onclick = undo;
  hn.undoTimer = setTimeout(hideUndo, quiet ? QUIET : HOLD); if (quiet) placeUndo();
}
// In a conversation the line stands above everything below the text: message box, keys, a question's buttons. They come and go (and a conversation can be opened meanwhile), so it follows.
let undoFrame = 0;
function placeUndo() {
  cancelAnimationFrame(undoFrame);
  const el = $("#undoBar"); if (el.hidden || !el.classList.contains("quiet")) return;
  const tops = ["#taskStrip", "#bgStrip", "#threadAsks", "#promptCard", "#keys", "#attachRow", "#voiceBar", "#shelfStrip", "#composer"].map((q) => $(q).getBoundingClientRect()).filter((r) => r.height).map((r) => r.top);
  el.style.bottom = tops.length ? `${Math.min(innerHeight - Math.min(...tops) + 8, innerHeight - el.offsetHeight - 8)}px` : ""; undoFrame = requestAnimationFrame(placeUndo);
}
const hideUndo = () => { clearTimeout(hn.undoTimer); hn.undo = null; $("#undoBar").hidden = true; };
function undo() { const f = hn.undo; hideUndo(); f?.(); }
// One answer on its way. `path`, `body`: the request; `was`: what it answers ({ row, menu }); `refused(why, menu)`: it was not sent.
// Normally the page compares first (askedNow) and the server again as it writes. When the page is about to go there is no time to
// compare here: the one request goes out at once, marked to outlive the page, and the server alone compares. Where the
// server cannot (an older one), or the text is too long for such a request, nothing is held in the first place.
function hold(r, label, { path, body, was, done, refused, back }) {
  flushHeld(); const e = { step: "held" }; let timer = 0;
  const go = async (leaving) => {
    if (e.step !== "held" && !(leaving && e.step === "checking")) return;      // on its way already
    clearTimeout(timer); hn.sent.set(r.key, Date.now()); hn.held.delete(r.key); hn.going.set(r.key, go);
    try {
      if (!leaving) { e.step = "checking"; const now = await askedNow(was); if (e.step !== "checking") return; if (now.changed) return refused(CHANGED(), now.menu); }
      e.step = "sent"; const res = await api(path, body, { keepalive: true });
      if (res.stuck) return refused(t("Pasted into the terminal but not submitted — open the Terminal view and press ⏎"), null);
      done(); toast(t("Sent to {n}", { n: rowTitle(r) }), 2500);                  // said only now: the server has taken it
    } catch (err) { if (e.step !== "sent" || !leaving || document.visibilityState === "visible" || err.changed) refused(err.changed ? CHANGED() : err.message); }
    finally { if (e.step === "sent" || !leaving) { if (hn.going.get(r.key) === go) hn.going.delete(r.key); poll(); } }
  };
  hn.held.set(r.key, go); goNext(r.key);
  if (!checksShown(r.node) || new TextEncoder().encode(JSON.stringify(body)).length > 50_000) { go(); return; }
  timer = setTimeout(go, HOLD); showUndo(label, () => { clearTimeout(timer); e.step = "undone"; hn.held.delete(r.key); back?.(); select(r.key); });
}
// Going on to something else is the end of the time to think again: what is held goes out now, and Undo goes with it.
function flushHeld(leaving = false) { if (hn.held.size) hideUndo(); for (const f of [...hn.held.values(), ...(leaving ? hn.going.values() : [])]) f(leaving); }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushHeld(true); });
addEventListener("pagehide", () => flushHeld(true)); addEventListener("hashchange", () => flushHeld());
// "Handled" is for what the row shows. A question or a piece of work: this one and no other (a mark with `about`), so that one
// which came a moment before the key was pressed is not swept along. A session at rest: as far as it was when the row was drawn.
function handle(r) {
  flushHeld(); const s = markable(r); if (r.wait === "dialog") toast(t("This question stays until it is answered")); if (!s || !canHandle(r)) return; const key = markKey(s); let off = false; data.marks ||= {};
  if (hot(r)) {
    const mark = { until: Date.now() + YEAR, about: String(r.about ?? "").slice(0, 300), done: true, ...(r.said ? { said: r.said } : {}) }; data.marks.later = { ...data.marks.later, [key]: mark }; setMark([{ key, later: mark }]);
    showUndo(t("Handled"), async () => { await setMark([{ key, later: null }]); select(r.key); }); return goNext(r.key);
  }
  data.marks.handled = { ...data.marks.handled, [key]: seenStamp(s) };
  showUndo(t("Handled"), async () => { off = true; await setMark([{ key, handled: false }]); select(r.key); }); goNext(r.key);
  freshRow(r).then((now) => { if (off) return; if (now && now.id === r.id && now.kind === r.kind && seenStamp(s) === stampOf(s) && activity(markable(now)) === activity(s)) return setMark([{ key, handled: true, upTo: seenStamp(s) }]); delete data.marks.handled?.[key]; hideUndo(); bringBack(r, t("It has gone on since — not marked")); }).catch((e) => { toast(e.message); poll(); });
}
const later = (r, until) => { if (!canLater(r)) return; flushHeld(); const key = markKey(markable(r)), about = String(r.about || "").slice(0, 300); (data.marks ||= {}).later = { ...data.marks.later, [key]: { until, about } }; setMark([{ key, later: { until, about } }]); showUndo(t("Back at {t}", { t: clock(until) }), async () => { await setMark([{ key, later: null }]); select(r.key); }); goNext(r.key); };
// Before an answer goes out, the question it was given to is compared with what is asked now — all of it. `was` is what was
// on the screen when the answer was given: { row, menu }. Returns "" or why it must not be sent, with the menu that is there.
async function askedNow(was) {
  const r = was.row, now = await freshRow(r); if (!now || now.id !== r.id || (r.kind === "ask" && now.kind !== "ask")) return { changed: true };
  const { menu } = await api(nb(r.node) + "/api/prompt", { target: `job:${r.id}` });
  if (r.kind !== "ask") return { changed: !!menu, menu };                       // a message to a session that was not asking anything (see unsent): only not into a menu
  if (was.menu) return { changed: !offered(menu) || menuSig(menu) !== menuSig(was.menu) || activity(now.job) !== activity(r.job), menu };      // two menus can read the same: the record has moved on between them
  if (menu || now.sig !== r.sig) return { changed: true, menu };
  return { changed: activity(now.job) !== activity(r.job) && (await saidSince(r)), menu };                                                          // the record also grows without a new message (a recap)
}
/** The row as its machines have it at this moment: what the hub knows of another machine is a few seconds old. */
async function freshRow(r) {
  const [loc, fl] = await Promise.all([api("/api/sessions"), api("/api/fleet").catch(() => null)]), nodes = [];
  for (const n of fl?.nodes || []) nodes.push(n.id === r.node || n.id === r.p?.home ? { ...n, data: { ...n.data, ...(await api(nb(n.id) + "/api/sessions")) } } : n);
  data = mergeFleet(loc, fl ? { ...fl, nodes } : null); return rowOf(r.key, listNow(() => ""));
}
/** Has the session been spoken to, or said anything, since the row was drawn? Unknown counts as yes. */
const saidSince = (r) => new Promise((done) => {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${nb(r.node)}/ws/tail?session=${encodeURIComponent(r.job?.sessionId || "")}&limit=40`), end = (v) => { clearTimeout(timer); done(v); ws.close(); }, timer = setTimeout(() => end(true), 6000);
  ws.onmessage = (m) => { let d; try { d = JSON.parse(m.data); } catch { return; } if (d.t === "events") { const said = (d.evs || []).filter((e) => e.k === "assistant" || e.k === "user"); end(!said.length || said.some((e) => !(Date.parse(e.ts) <= activity(r.job)))); } }; ws.onerror = () => end(true);
});
/** Not sent: the row is shown again as it is now, unless the user is in the middle of writing something else. */
function bringBack(r, why, menu) {
  hn.sent.delete(r.key); if (menu !== undefined) hn.menus.set(r.key, menu); else hn.menus.delete(r.key); toast(`${rowTitle(r)}: ${why}`, 8000);
  if (route().view === "list" && !document.activeElement?.matches?.(".dreply textarea") && rowOf(r.key)) { hn.sel = r.key; hn.later = hn.more = false; } renderList(); renderPane(); lookAtSel(); return false;
}
const CHANGED = () => t("The question changed, your answer was not sent — look again");
function pick(r, n) {
  const m = hn.shown?.key === r.key ? hn.shown.menu : null, o = offered(m) && choices(m).find((x) => x.n === n); if (!o) return;
  hold(r, t("Sending in a moment: {what}", { what: o.label }), { was: { row: r, menu: m }, path: nb(r.node) + "/api/keys", body: { target: `job:${r.id}`, data: String(n), shown: shownAs(m, activity(r.job), newToken(), n) },
    done: () => hn.menus.delete(r.key), refused: (why, menu) => bringBack(r, why, menu) });
}
function reply(r, text) {
  hn.drafts.delete(r.key); hn.doubt.delete(r.key); onItsWay(r.key, text); const keep = () => { onItsWay(r.key, null); hn.drafts.set(r.key, text); };
  hold(r, t("Sending in a moment: {what}", { what: text.replace(/\s+/g, " ").slice(0, 60) }), { was: { row: r }, path: nb(r.node) + "/api/send", body: { target: `job:${r.id}`, text, shown: r.kind === "ask" ? shownAs(null, activity(r.job), newToken()) : { menu: "" } },
    done: () => onItsWay(r.key, null), refused: (why, menu) => { keep(); bringBack(r, why, menu); }, back: keep });
}
// A reply is kept on the device until it is known to have arrived. If the page was closed (or killed) before that, the text is
// there again at the next start, with the remark that it may have arrived.
function onItsWay(key, text) { let m = {}; try { m = JSON.parse(store.get("onItsWay") || "{}"); } catch {} if (text) m[key] = { text, at: Date.now() }; else delete m[key]; store.set("onItsWay", JSON.stringify(m)); }
function lostReplies() {      // younger ones may still be on their way, from another tab: looked at again later
  let m = {}; try { m = JSON.parse(store.get("onItsWay") || "{}"); } catch {}
  for (const [k, v] of Object.entries(m)) { if (Date.now() - v.at < 10_000) setTimeout(lostReplies, 10_500 - (Date.now() - v.at)); else if (!hn.held.has(k) && !hn.drafts.get(k) && !hn.doubt.has(k)) { hn.drafts.set(k, v.text); hn.doubt.add(k); if (hn.sel === k) { $("#paneTop")._html = $("#sheetBody")._html = ""; renderPane(); } } }
}
lostReplies();
const doubtNote = (r) => (hn.doubt.has(r.key) ? `<div class="dnote">${t("The page was closed while this was being sent. See whether it has arrived before you send it again.")}</div>` : "");
// ── What the selected row shows ──
// The menu on its screen (asking for it opens a terminal client on the server: only ever for the one row that is selected)
// and its last message, read once from the conversation's stream.
const replying = () => typingNow() && !!document.activeElement?.matches?.(".dreply textarea");      // not under the fingers of somebody who is writing there
async function lookAtSel() {
  const r = hn.sel && rowOf(hn.sel); if (!r || document.hidden || !newHome() || route().view !== "list") return;
  if (!sideOn()) readLast(r);
  if (r.kind !== "ask" || !pressable(r) || (inWords(r) && !hn.menus.get(r.key)) || hn.asking) return;      // one that asked in words: only while a menu is known to be in its way
  hn.asking = true; try { hn.menus.set(r.key, (await api(nb(r.node) + "/api/prompt", { target: `job:${r.id}` })).menu || null); } catch {} finally { hn.asking = false; }
  if (hn.sel === r.key) { if (!replying()) renderPane(); } else lookAtSel();
}
setInterval(lookAtSel, 4000);
function readLast(r) {
  const s = r.job || r.cx, q = r.job?.sessionId ? `session=${encodeURIComponent(r.job.sessionId)}` : r.cx ? `codex=${encodeURIComponent(r.cx.id)}` : ""; if (r.who === "coordinator" || !q) return;
  const stamp = stampOf(s), had = hn.last.get(r.key); if (had?.stamp === stamp) return; hn.last.set(r.key, { stamp, text: had?.text || "" });
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${nb(r.node)}/ws/tail?${q}&limit=40`), end = setTimeout(() => ws.close(), 8000);
  ws.onmessage = (m) => { let d; try { d = JSON.parse(m.data); } catch { return; } if (d.t !== "events") return; clearTimeout(end); ws.close(); hn.last.set(r.key, { stamp, text: (d.evs || []).filter((e) => e.k === "assistant" && e.text).pop()?.text || "" }); if (hn.sel === r.key && !replying()) renderPane(); };
}
const K = (k) => `<kbd>${k}</kbd>`;
function lastHtml(r, skip = "") {
  if (sideOn()) return "";      // a wide screen has the conversation itself under this
  const c = r.who === "coordinator" ? beforeNeed(r.p.coordinator?.last) : hn.last.get(r.key)?.text || outText(r.job?.output) || (r.kind === "ask" ? "" : r.job?.detail) || "";
  return c && plain(c) !== plain(skip) ? `<div class="dlast"><h4>${t("What it said last")}</h4><div class="dtext">${md(c.slice(0, 1800))}</div></div>` : "";
}
function paneHtml(r) {
  const p = r.p, x = r.x, where = [r.who === "thread" ? p.name : "", multiHost() ? hostLabel(r.node) : "", r.who === "codex" || x?.agent === "codex" ? "Codex" : ""].filter(Boolean).map(esc).join(" · ");
  const st = { ask: r.at ? waited(r) : t("asks you"), paused: t("paused"), problems: t("review: problems"), merge: t("ready to merge"), work: r.at ? `${t("working")} ${ago(r.at)}` : t("working"), rest: r.at ? t("quiet for {d}", { d: ago(r.at) }) : t("stopped") }[r.kind];
  let main = "";
  const acts = []; let sec = `${canHandle(r) ? `<button data-e>${t("Handled")}${K("E")}</button>` : ""}${canLater(r) ? `<button data-h class="${hn.later ? "on" : ""}">${t("Later")}${K("H")}</button>` : ""}<a class="btn" href="${convHref(r)}">${t("Open")}${K("⏎")}</a>`;
  if (r.kind === "ask") {
    const m = pressable(r) ? hn.menus.get(r.key) : undefined, live = offered(m), q = live ? m.title : r.text;
    main = !live && r.asks?.length > 1 ? `<ol class="dqs">${r.asks.map((y) => `<li>${esc(y)}</li>`).join("")}</ol>` : live ? titleHtml(m, "dq live") : `<div class="dq">${esc(r.asks?.[0] || plain(q) || t("waits for your answer"))}</div>`;
    if (live) main += `<div class="q-auto" data-auto></div><div class="dopts">${choices(m).map((o) => `<button data-n="${o.n}">${K(o.n)}<span>${esc(o.label)}${o.desc ? `<small>${esc(o.desc)}</small>` : ""}</span></button>`).join("")}</div>`;
    // A reply box only where no menu waits on the session's screen: a choice that cannot be shown here is answered in the session.
    else if (pressable(r) && !r.menuOnly && ((inWords(r) && !m) || (m === null && r.job?.phase !== "waiting"))) main += doubtNote(r) + replyBox();
    else if (m !== undefined || !pressable(r)) main += `<div class="dnote">${m?.typing ? t("The cursor is in the text field there, a number would become part of the text.") + " " : ""}${t("This one has to be answered in the conversation.")} <a href="${convHref(r)}">${t("Open")} ›</a></div>`;
    main += unverified(r) + lastHtml(r, q); if (x?.land?.ahead > 0) acts.push(mergeButton(p, x, true), diffButton(x));
  } else if (r.kind === "paused") {
    main = `<div class="dq">${t("Paused")}: ${esc(t(r.text))}</div><div class="dnote">${t("Nothing is started or sent, and reports wait, until you resume.")}</div>`; acts.push(`<button class="primary" data-resume${target(p)}>${t("Resume")}</button>`); main += lastHtml(r);
  } else if (r.kind === "problems" || r.kind === "merge") {
    const rv = lastReview(p, x), by = rv && p.threads.find((y) => y.name === rv.by), bad = r.kind === "problems", land = x.land, title = reportOf(x)?.result || plain(x.note);
    main = `<div class="dq">${esc(title || t("ready to merge"))}</div>${refusedHtml(x)}${rv ? `<div class="dv ${bad ? "bad" : "ok"}"><b>${t(bad ? "Review: problems" : "Review: OK")}</b> ${esc(rv.finding)}</div>` : `<div class="dnote">${t("Not reviewed yet")}</div>`}` +
      (land?.ahead > 0 ? `<div class="dnote">${esc(land.stat || "")}${land.uncommitted ? ` · ${t("{n} uncommitted changes stay behind", { n: land.uncommitted })}` : ""}</div>` : "") + (x.overlap?.length ? `<div class="dover">${overlapHtml(x)}</div>` : "") + unverified(r) + lastHtml(r, title);
    const read = by ? `<a class="btn ${bad ? "primary" : ""}" href="${threadHref(by)}">${t("Read the review")}</a>` : "";
    acts.push(bad ? read : "", land?.ahead > 0 ? mergeButton(p, x, bad) : "", bad ? "" : read, land?.ahead > 0 ? diffButton(x) : ""); sec = reviewButton(p, x) + sec;
  } else if (r.who === "coordinator") {
    const xs = flat(listNow()).filter((y) => y.who === "thread" && y.p === p);
    main = `<div class="dsaid">${md(beforeNeed(p.coordinator?.last) || t("the coordinator has not said anything yet"))}</div>` + (xs.length ? `<div class="dths">${xs.map((y) => `<div class="lr ${lookOf(y)}" data-k="${esc(y.key)}"><i class="ld"></i><b>${esc(y.name)}</b><span>${esc(plain(rowText(y)))}</span><em>${ago(y.at)}</em></div>`).join("")}</div>` : "");
  } else main = `<div class="dsaid">${esc(r.text)}</div>${lastHtml(r, r.text)}`;
  main += unsent(r);
  const pjLine = r.who === "coordinator" ? `<div class="dfoot"><a href="${projHref(p.roots[0].cwd, p.roots[0].node)}">${t("Project page")}</a>${p.use?.d ? ` · ${t("today {d}", { d: fmtTok(p.use.d) })}` : ""} · ${t("{n} finished", { n: p.threads.filter((y) => y.state === "done").length })}</div>` : "";
  return `<div class="dp ${lookOf(r)}" data-k="${esc(r.key)}" data-sid="${esc(r.id || "")}"><div class="dh"><i class="ld"></i><b>${esc(r.name)}</b>${r.job ? replacedTag(r.job) : ""}<span>${where}</span><em>${st}</em></div>${main}` +
    `<div class="dact">${acts.join("")}${!sideOn() && !hn.more && (r.kind === "problems" || r.kind === "merge") ? `<button data-more-acts>${t("More")}</button>` : `<span class="dsec">${sec}</span>`}</div>${hn.later ? `<div class="dlater"><span>${t("Come back in")}</span>${laterTimes().map(([l, u], i) => `<button data-until="${u}">${K(i + 1)}${t(l)}<small>${clock(u)}</small></button>`).join("")}</div>` : ""}${pjLine}</div>`;
}
const unverified = (r) => { const u = (r.x && reportOf(r.x)?.unverified) || []; return u.length ? `<div class="dnote"><b>${t("Not verified")}:</b> ${esc(u.join(" · "))}</div>` : ""; };
const replyBox = () => `<form class="dreply"><textarea rows="2" enterkeyhint="send" placeholder="${t("Reply…")}"></textarea><button class="primary">${t("Send")}</button></form>`;
// A reply that was held back, to a session that no longer asks: the text must not vanish with the question.
const unsent = (r) => (r.kind !== "ask" && pressable(r) && hn.drafts.get(r.key)?.trim() ? `${doubtNote(r) || `<div class="dnote">${t("It no longer asks. Your reply was not sent:")}</div>`}${replyBox()}` : "");
// Nothing selected: one calm line, and each project's latest word.
function calmHtml(g) {
  const n = g.needs.length, m = g.review.length;
  return `<div class="dp calm"><div class="dq">${n ? t("{n} things are waiting for you", { n }) : m ? t("Nothing is waiting for you, {n} to review", { n: m }) : t("Nothing is waiting for you")}</div>${(data.projects || []).map((p) => `<div class="cw" data-k="${esc(`co:${p.home || ""}/${p.id}`)}"><b>${esc(p.name)}</b><p>${esc(plain(needsYou(p.coordinator?.last) && p.coordinator.state !== "working" ? needsYou(p.coordinator.last) : beforeNeed(p.coordinator?.last)).slice(0, 260)) || t("the coordinator has not said anything yet")}</p></div>`).join("")}</div>`;
}
function wirePane(el) {
  const r = () => shownRow(), on = (sel, f) => el.querySelectorAll(sel).forEach((b) => (b.onclick = (e) => { const x = r(); if (x || b.matches("[data-k]")) f(x, b, e); }));
  wireWork(el);
  on("[data-e]", handle); on("[data-more-acts]", () => { hn.more = true; renderPane(); }); on("[data-h]", () => { hn.later = !hn.later; renderPane(); }); on("[data-until]", (x, b) => later(x, +b.dataset.until)); on("[data-n]", (x, b) => pick(x, +b.dataset.n));
  on("[data-resume]", (_, b) => { const tg = targetOf(b); if (!stillThere(tg)) return; b.disabled = true; projectOp(tg, "resume"); }); on(".lr[data-k], .cw[data-k]", (_, b) => select(b.dataset.k));
  const f = el.querySelector(".dreply"); if (!f) return; const ta = f.querySelector("textarea"), k = hn.sel; ta.value = hn.drafts.get(k) || ""; ta.oninput = () => hn.drafts.set(k, ta.value);
  ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); f.requestSubmit(); } };
  f.onsubmit = (e) => { e.preventDefault(); const x = r(), v = ta.value.trim(); if (x && v) { ta.blur(); typedAt = 0; reply(x, v); } };
}
const shownRow = () => (hn.shown && hn.shown.key === hn.sel ? hn.shown.row : null);
function renderPane() {
  if (route().view !== "list") { $("#sheet").hidden = true; paneChat(null); return; }
  const g = listNow(); settle(g); const r = hn.sel && rowOf(hn.sel, g), side = sideOn();
  for (const k of ["#pjStrip", "#dashTop", "#overview", "#dashBody"]) $(k).hidden = true;
  $("#homeA").hidden = !side; $("#pluginTop").hidden = !side || !!r; const host = side ? $("#paneTop") : $("#sheetBody"), sh = $("#sheet"); sh.hidden = side || !r;
  if (!side && !r) { paneChat(null); $("#sheetBody").innerHTML = ""; $("#sheetBody")._html = ""; return; }
  // What is on the screen now, for whatever is pressed next: the row and the menu as they are drawn, not as they may have become.
  hn.shown = r ? { key: r.key, row: r, menu: hn.menus.get(r.key) } : null;
  const was = host._for; setBlock(host, r ? paneHtml(r) : calmHtml(g), wirePane); showAuto(host.querySelector("[data-auto]"), hn.shown?.menu); host._for = hn.sel; if (was !== hn.sel) host.scrollTop = 0;
  paneChat(side ? r : null);
}
// The lower part of a wide screen: the selected session's conversation, as it goes on. Opened a moment after the row was
// selected, so that running through the list with the keys does not open a stream for each; it does not count as watched.
const pc = { key: "", chat: null, timer: 0 };
function paneChat(r) {
  const box = $("#paneChat"), q = r && (r.job?.sessionId ? `session=${encodeURIComponent(r.job.sessionId)}` : r.cx ? `codex=${encodeURIComponent(r.cx.id)}` : ""), key = q ? `${r.node}|${q}` : "";
  if (pc.key === key) return; pc.key = key; clearTimeout(pc.timer); pc.chat?.close(); pc.chat = null; if (!box) return; box.innerHTML = ""; box.hidden = !key; $("#homeA").classList.toggle("withchat", !!key);
  if (key) pc.timer = setTimeout(() => { pc.chat = miniChat(box, { node: r.node, q, name: r.name, limit: 60, unwatched: true }); }, 220);
}
// ── Taps, swipes, keys ──
$("#sideList").addEventListener("click", (e) => {
  if (!newHome()) return; if (e.target.closest("[data-earlier]")) { store.set("grp:earlier", earlierOpen() ? "0" : "1"); return renderList(); }
  const fold = e.target.closest("[data-fold]"), el = e.target.closest(".lr[data-k]"), tog = (k) => { hn.open.has(k) ? hn.open.delete(k) : hn.open.add(k); renderList(); };
  if (fold) return tog(fold.dataset.fold); if (!el || el._swiped) return; if (e.target.closest("[data-kids]")) return tog(el.dataset.k);
  const r = rowOf(el.dataset.k); if (!r) return; if (!isDashView(route().view)) location.hash = convHref(r); else select(r.key);      // while reading a conversation, a row opens the next one
});
{ // one way = handled, the other = later (an hour); the sheet has both as buttons
  let s = null; const list = $("#sideList"), done = () => { if (s) { s.el.style.transform = ""; s.el.classList.remove("swh", "swl"); } s = null; };
  list.addEventListener("touchstart", (e) => { const el = e.target.closest(".lr[data-k]"); s = newHome() && el && !sideOn() && e.touches.length === 1 ? { el, r: hn.rows?.get(el.dataset.k), x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0 } : null; }, { passive: true });
  list.addEventListener("touchmove", (e) => { if (!s?.r) return; const dx = e.touches[0].clientX - s.x, dy = e.touches[0].clientY - s.y; if (!s.on) { if (Math.abs(dy) > 10) return void (s = null); if (Math.abs(dx) < 12) return; s.on = true; }
    const ok = dx > 0 ? canHandle(s.r) : canLater(s.r); s.dx = ok ? dx : dx / 5; s.ok = ok; e.preventDefault(); s.el.style.transform = `translateX(${s.dx}px)`; s.el.classList.toggle("swh", dx > 0 && ok); s.el.classList.toggle("swl", dx < 0 && ok); }, { passive: false });
  list.addEventListener("touchend", () => { const x = s; done(); if (!x?.on) return; x.el._swiped = true; setTimeout(() => (x.el._swiped = false), 400); if (!x.ok || Math.abs(x.dx) < 80) return; x.dx > 0 ? handle(x.r) : later(x.r, Date.now() + 3600_000); hn.sel = ""; renderPane(); });
  list.addEventListener("touchcancel", done);
}
const closeSheet = () => { hn.sel = ""; hn.later = hn.more = false; renderList(); renderPane(); };
$("#sheetBack").onclick = closeSheet; $("#sheetX").onclick = closeSheet;
{ let y0 = null; const c = $("#sheetCard"), grip = $("#sheetGrip"); grip.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; }, { passive: true }); grip.addEventListener("touchmove", (e) => { if (y0 !== null) c.style.transform = `translateY(${Math.max(0, e.touches[0].clientY - y0)}px)`; }, { passive: true });
  grip.addEventListener("touchend", (e) => { const d = e.changedTouches[0].clientY - y0; y0 = null; c.style.transform = ""; if (d > 70) closeSheet(); }); }
// iOS draws the keyboard over the page: lift the sheet by what it covers.
visualViewport?.addEventListener("resize", () => { const c = Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop); $("#sheet").style.setProperty("--kb", `${c}px`); });
$("#grpBtn").onclick = () => { store.set("listBy", byPj() ? "state" : "project"); renderList(); };
$("#listHelp").querySelector("button").onclick = () => { store.set("listHelp", "0"); renderList(); };
$("#home").addEventListener("click", () => { if (newHome() && route().view === "list") { hn.sel = ""; renderList(); renderPane(); } });
addEventListener("keydown", (e) => {
  if (!newHome() || route().view !== "list" || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || document.querySelector("dialog[open]")) return;
  if (e.target?.matches?.("input, textarea, select")) { if (e.key === "Escape") e.target.blur(); return; }
  const r = shownRow(), k = e.key.length === 1 ? e.key.toLowerCase() : e.key, rows = [...document.querySelectorAll("#sideList .lr[data-k]")].map((x) => x.dataset.k), i = rows.indexOf(hn.sel), move = (d) => rows.length && select(rows[Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + d))]);
  const f = { j: () => move(1), ArrowDown: () => move(1), k: () => move(-1), ArrowUp: () => move(-1), z: () => undo(), g: () => $("#grpBtn").click(), Escape: () => (hn.later ? ((hn.later = false), renderPane()) : closeSheet()),
    Enter: e.target?.closest?.("button, a") ? null : r && (() => (location.hash = convHref(r))), e: () => (r ? handle(r) : flushHeld()), h: r && canLater(r) && (() => { hn.later = !hn.later; renderPane(); }) }[k]
    || (/^[1-9]$/.test(k) && r ? () => (hn.later ? laterTimes()[k - 1] && later(r, laterTimes()[k - 1][1]) : pick(r, +k)) : null);
  if (f) { e.preventDefault(); f(); }
});
// The statistics, accounts and machines, and this device's settings: a page of their own.
function renderUsage() {
  for (const k of ["#homeA", "#pjStrip", "#dashTop"]) $(k).hidden = true; $("#pluginTop").hidden = sideOn() || !newHome();
  renderOverview();
  setBlock($("#dashBody"), `<h2>${t("Machines")}</h2>${offlineHints()}${machinesBlock()}<p class="langrow">${t("Quiet hours (no “finished” notifications)")}: ${[["", t("off")], ["22-7", "22–7"], ["23-8", "23–8"], ["0-8", "0–8"]].map(([k, n]) => (data.notifyPrefs?.quiet || "") === k ? `<b>${n}</b>` : `<a href="#" data-quiet="${k}">${n}</a>`).join(" · ")}</p>` +
    `<p class="langrow">${t("Language")}: ${LANGS.map(([k, n]) => k === getLang() ? `<b>${n}</b>` : `<a href="#" data-lang="${k}">${n}</a>`).join(" · ")} — ${lookLinks()} — ${newHome() ? `<a href="#" data-home="old">${t("Back to the old home page")}</a>` : `<a href="#" data-home="new">${t("Try the new home page")}</a>`}</p>`, wireCards);
}

async function removeJob(id, node = "") {
  const j = findJob(id, node); if (!j) return;
  const running = j.state !== "done";
  if (!confirm(`${running ? t('"{name}" is still running or waiting for you.\nStop it and remove it from the list?', { name: j.name }) : t('Remove "{name}" from the list?', { name: j.name })}\n${t('(The transcript is kept — resume it later from "Interactive sessions".)')}`)) return;
  try { await api(nb(node) + "/api/rm", { id }); toast(t("removed")); if (location.hash === hrefOf("job", id, node)) location.hash = ""; await poll(); } catch (e) { toast(e.message, 5000); }
}

// ───────────── routing ─────────────
let wantTab = ""; const pjDiffOpen = new Set(), pjDiffCache = new Map();
function route() {
  const [, view, id, node] = location.hash.split("/"); // #/<view>/<id>[/<machine>]
  return view ? { view, id: id && decodeURIComponent(id), node: node ? decodeURIComponent(node) : "" } : { view: "list", node: "" };
}
let cur = null;
window.addEventListener("hashchange", go);
$("#back").onclick = () => (location.hash = "");
$("#swBtn").onclick = () => openFind();
let lastDashView = "list";

function applyLayout() {
  const inSession = !isDashView(route().view);
  const list = newHome(), v = route().view;
  $("#side").hidden = !sideOn() && !(list && v === "list"); if (list && !inSession) $("#dash").hidden = !sideOn() && v === "list";   // a phone shows the list or one page, never both
  document.body.classList.toggle("onelist", list); for (const id of ["#listHead", "#grpBtn"]) $(id).hidden = !list; if (!list) $("#listHelp").hidden = $("#sheet").hidden = true;
  document.body.classList.toggle("wide", wide());
  $("#back").hidden = (!inSession && !(list && v !== "list")) || sideOn();
  $("#swBtn").hidden = !inSession || sideOn();
}
function go() {
  teardown();
  const r = route(); const inSession = !isDashView(r.view);
  $("#dash").hidden = inSession; $("#session").hidden = !inSession;
  $("#tabs").hidden = !inSession; document.body.classList.toggle("in-session", inSession); applyLayout();
  if (inSession) paneChat(null);
  $("#threadAsks").hidden = true; $("#threadAsks")._html = $("#threadAsks").innerHTML = "";
  if (r.view !== "list") { $("#sheet").hidden = true; if (!sideOn()) { hn.sel = ""; hn.later = hn.more = false; } }      // the sheet belongs to the list
  if (!inSession) {
    if (r.view !== lastDashView) { $("#dash").scrollTop = 0; lastDashView = r.view; } renderSide();
    if (plug.pages[r.view]) { renderPage(r.view); refreshPlugins().then(() => route().view === r.view && renderPage(r.view)); return; }
    $("#subtitle").textContent = ""; renderDash(); Promise.all([loadStats(), refreshPlugins()]).then(() => isHome(route().view) && renderDash()); lookAtSel(); return;
  }
  if (r.view === "job") {
    const j = findJob(r.id, r.node);
    cur = { kind: "job", node: r.node, id: r.id, target: `job:${r.id}`, sessionId: j?.sessionId, title: j?.name || r.id };
  } else if (r.view === "t") {
    const t = data.transcripts.find((x) => x.sessionId === r.id && (x.node || "") === r.node);
    cur = { kind: "transcript", node: r.node, id: r.id, sessionId: r.id, title: t?.title || r.id };
  } else if (r.view === "cx") {
    // A Codex session: the conversation comes from Codex's own file; if it runs in a tmux session here, that is its terminal.
    const c = (data.codex || []).find((x) => x.id === r.id && (x.node || "") === r.node);
    cur = { kind: "codex", codex: true, node: r.node, id: r.id, sessionId: r.id, target: c?.tmux ? `tmux:${c.tmux}` : undefined, title: c?.title || `Codex ${r.id.slice(0, 8)}` };
  } else if (r.view === "tmux") cur = { kind: "tmux", node: r.node, id: r.id, target: `tmux:${r.id}`, title: `tmux: ${r.id}` };
  else if (r.view === "shell") cur = { kind: "shell", node: r.node, id: "quarterdeck", target: "shell:", title: "shell (tmux quarterdeck)" };
  else if (r.view === "here") cur = { kind: "here", node: r.node, id: r.id, target: `here:${r.id}`, title: `claude in ${r.id.slice(r.id.indexOf(":") + 1).split("/").pop()}` };
  else { location.hash = ""; return; }
  cur.href = location.hash;
  $("#subtitle").textContent = (multiHost() ? `[${hostLabel(cur.node)}] ` : "") + cur.title;
  const has = { chat: !!cur.sessionId, term: !!cur.target, split: !!(cur.sessionId && cur.target), changes: !!cur.sessionId && !cur.codex };
  // a coordinator on a wide screen: its conversation with one of its threads beside it
  has.pj = wide() && cur.kind === "job" && (data.projects || []).some((r) => (cur.node || "") === r.home && r.coordinator?.id === cur.id && r.threads.length);
  document.querySelectorAll("#tabs .tab").forEach((b) => (b.hidden = !has[b.dataset.tab]));
  cur.has = has;
  refreshMeta(); renderKeys(); renderSide();
  $("#input").placeholder = t(cur.kind === "codex" && !cur.target ? "Message → resumes this Codex session in a terminal…" : cur.kind === "transcript" ? "Message → resumes this session in the background…" : wide() ? "Message…  (Enter send · Shift+Enter newline)" : "Message…");
  syncSend();
  openDraft();
  const saved = store.get(`tab:${cur.kind}:${wide() ? "w" : "n"}`);
  const savedPj = has.pj ? store.get("tab:coord") : null;
  const want = wantTab; wantTab = "";                           // a link that asked for a particular view (e.g. "Changes" on the project page)
  setTab(want && has[want] ? want : savedPj && has[savedPj] ? savedPj : has.pj && !savedPj ? "pj" : saved && has[saved] && (saved !== "split" || wide()) ? saved : has.chat ? (wide() && has.split && (cur.kind === "job" || cur.kind === "codex") ? "split" : "chat") : "term");
}
addEventListener("resize", () => {
  const was = document.body.classList.contains("wide"); applyLayout(); renderSide();
  if (!cur && isHome(route().view) && (newHome() ? !typingNow() : was !== wide())) renderDash();      // the previous home page: only when the sidebar comes or goes (a tablet is turned)
  if (wide() && !$("#dash").hidden && $("#pjStrip")) fitCards($("#pjStrip"));
  if (cur?.tab === "split" && !wide()) setTab("chat");
});

function refreshMeta() {
  renderThreadBar(); drawShelf(); drawAskFiles();
  if (!cur) return;
  const m = $("#meta");
  if (cur.kind === "job") {
    const j = findJob(cur.id, cur.node);
    if (!j) { m.innerHTML = `<span>${esc(cur.id)}</span>`; m._sig = ""; return; }
    if (!cur.sessionId && j.sessionId) { cur.sessionId = j.sessionId; go(); return; }
    const st = openState(jobState(j)); const nt = st === "blocked" ? needsText(j.needs) : "";
    // One row: name · state · detail · Stop (only while it is doing something) · ⋯ (full detail, folder, id, Close).
    const canStop = st === "working" || st === "blocked";
    const extra = plug.jobButtons.flatMap((f) => { try { return f(j) || []; } catch { return []; } }); // plug-in buttons: [{ label, title?, onClick }]
    const html = `<div class="meta-row"><b class="meta-name">${esc(j.name)}</b>${replacedTag(j)}<span class="chip ${st}">${esc(stLabel(st))}</span>${hostChip(j.node)}<a class="chip proj" href="${projHref(j.cwd, j.node)}" title="${t("Open this project")}">${esc(projName(j.cwd))}</a>${acctBadge(j.profile, j.node)}${ctxChip(j, true)}${notifyChip(j)}<span class="meta-detail">${esc(j.detail)}</span><span class="spacer"></span><button id="pinBtn" class="icon${isPinned(j) ? " on" : ""}" title="${t(isPinned(j) ? "Unpin" : "Pin to the top of the lists")}">📌</button>
      ${extra.map((b, i) => `<button data-pb="${i}" title="${esc(b.title || "")}">${esc(b.label)}</button>`).join("")}${canStop ? `<button id="stopBtn" class="danger">${t("Stop")}</button>` : ""}<button id="moreBtn" class="icon" title="${t("Details and actions")}" aria-expanded="${!!cur.metaOpen}">⋯</button></div>
      ${nt && nt !== j.detail ? `<div class="needs">⚑ ${esc(nt)}</div>` : ""}
      <div class="meta-more" ${cur.metaOpen ? "" : "hidden"}><div class="mm-detail">${esc(j.detail || j.intent || "")}</div><div class="mm-row mm-notify"><span>${t("Notify me")}:</span>${[["all", t("always")], ["needs", t("only when it needs me")], ["mute", t("never")]].map(([k, l]) => `<button data-nm="${k}" class="${notifyMode(j) === k ? "on" : ""}">${l}</button>`).join("")}</div>${voiceRow()}<div class="mm-row"><span title="${esc(j.cwd)}">${esc(short(j.cwd))}</span><span>${esc(j.id)}</span><span class="spacer"></span>${(() => { const h = (nodeOf(j.node)?.data?.handoffs || (j.node ? {} : data.handoffs) || {})[j.id]; return h && (h.state === "asking" || h.state === "starting") ? `<span class="chip working">${t(h.state === "asking" ? "writing its handoff note…" : "starting the new session…")}</span>` : h?.state === "failed" ? `<span class="chip blocked" title="${esc(h.error || "")}">${t("handover failed")}: ${esc((h.error || "").slice(0, 60))}</span><button id="hoBtn">${t("Try again")}</button>` : h?.state === "done" ? `<a class="chip live" href="${hrefOf("job", h.newId, j.node)}">${t("continued in a new session")} →</a>` : `<button id="hoBtn" title="${t("Ask it for a handoff note and start a new session from that")}">${t("Continue in a fresh session")}</button>`; })()}${inProject(j) ? "" : `<button id="mkPjBtn" title="${t("One conversation that hands work to Claude and Codex threads, is told when they stop, and comes to you with what needs you.")}">${t("Make this session a project")}</button>`}<button id="rmBtn" title="${t("Close and remove from the list (transcript is kept)")}">${t("× Close")}</button></div></div>`;
    if (m._sig === html) return; m._sig = html; m.innerHTML = html; // unchanged → keep the DOM (no flicker, no lost taps)
    const toggle = () => { cur.metaOpen = !cur.metaOpen; m._sig = ""; refreshMeta(); };
    $("#moreBtn").onclick = toggle; m.querySelector(".meta-detail").onclick = toggle;
    $("#rmBtn").onclick = () => removeJob(j.id, j.node);
    if ($("#hoBtn")) $("#hoBtn").onclick = () => handoff(j);
    if ($("#mkPjBtn")) $("#mkPjBtn").onclick = () => sessionToProject(findJob(j.id, j.node) || j);
    { const h = (nodeOf(j.node)?.data?.handoffs || (j.node ? {} : data.handoffs) || {})[j.id];        // the handover you started from here has finished: go to the new session
      if (cur.handoffWatch === j.id && h?.state === "done" && h.newId) { cur.handoffWatch = ""; toast(t("continued in a new session")); location.hash = hrefOf("job", h.newId, j.node); return; }
      if (cur.handoffWatch === j.id && h?.state === "failed") { cur.handoffWatch = ""; toast(`${t("handover failed")}: ${h.error || ""}`, 9000); } }
    $("#pinBtn").onclick = () => setMark([{ key: markKey(j), pinned: !isPinned(j) }]);
    m.querySelectorAll("[data-nm]").forEach((b) => (b.onclick = async () => {
      try { const p = await api("/api/notify-prefs", { key: `${j.node || ""}:${j.id}`, mode: b.dataset.nm }); data.notifyPrefs = p; m._sig = ""; refreshMeta(); } catch (e) { toast(e.message); }
    }));
    m.querySelectorAll("[data-pb]").forEach((b) => (b.onclick = () => extra[+b.dataset.pb].onClick(j)));
    if ($("#stopBtn")) $("#stopBtn").onclick = async () => { if (!confirm(t('Stop session "{name}"? (The conversation is kept.)', { name: j.name }))) return; try { await api(nb(j.node) + "/api/stop", { id: j.id }); toast(t("stopped")); poll(); } catch (e) { toast(e.message); } };
  } else if (cur.kind === "codex") {
    const c = (data.codex || []).find((x) => x.id === cur.id && (x.node || "") === (cur.node || ""));
    if (c?.tmux && !cur.target) { go(); return; }                // it has been opened in a terminal meanwhile: show that too
    if (!c?.tmux && cur.target) { go(); return; }                // …or that terminal has closed
    const html = `<b class="meta-name">${esc(cur.title)}</b><span class="chip agent codex">Codex</span>${c?.state === "working" ? `<span class="chip working">${t("running")}</span>` : ""}${hostChip(cur.node)}${c ? `<a class="chip proj" href="${projHref(c.cwd, c.node)}" title="${t("Open this project")}">${esc(projName(c.cwd))}</a>` : ""}<span class="meta-detail">${esc(short(c?.cwd || ""))}</span><span class="spacer"></span>${voiceBtn()}${c ? `<button id="pinBtn" class="icon${isPinned(c) ? " on" : ""}" title="${t(isPinned(c) ? "Unpin" : "Pin to the top of the lists")}">📌</button>` : ""}${cur.target ? "" : `<button id="cxResume" class="primary">${t("Open in a terminal")}</button>`}`;
    if (m._sig === html) return; m._sig = html; m.innerHTML = html;
    if ($("#cxResume")) $("#cxResume").onclick = () => codexResume(cur, "").catch((e) => toast(e.message, 6000));
    if ($("#pinBtn")) $("#pinBtn").onclick = () => setMark([{ key: markKey(c), pinned: !isPinned(c) }]);
  } else if (cur.kind === "transcript") {
    m._sig = "";
    const tr = data.transcripts.find((x) => x.sessionId === cur.id && (x.node || "") === (cur.node || ""));
    m.innerHTML = `<b class="meta-name">${esc(cur.title)}</b><span class="chip">${t("interactive transcript")}</span><span>${esc(short(tr?.cwd))}</span><span class="spacer"></span>${hostChip(cur.node)}${multiAccount(cur.node) ? `<select id="resumeProfile" title="${t("Account that resumes this conversation")}">${acctOptions(cur.resumeProfile || "default", cur.node)}</select>` : ""}${voiceBtn()}<button id="resumeBtn">${t("Resume in background")}</button>`;
    $("#resumeBtn").onclick = () => confirm(RESUME_ASK()) && resume(cur, "", $("#resumeProfile")?.value || "default").catch((e) => toast(e.message, 6000));
    if ($("#resumeProfile")) $("#resumeProfile").onchange = (e) => { cur.resumeProfile = e.target.value; };
  } else {
    if (cur.kind === "tmux") { const c = (data.codex || []).find((x) => x.tmux === cur.id && (x.node || "") === (cur.node || "")); if (c) { location.replace(hrefOf("cx", c.id, c.node)); return; } }
    m.innerHTML = `<b class="meta-name">${esc(cur.title)}</b><span class="chip">${esc(cur.kind)}</span><span>${t("persistent — closing this page does not stop it")}</span>`;
  }
}

// ───────────── tabs ─────────────
document.querySelectorAll("#tabs .tab").forEach((b) => (b.onclick = () => setTab(b.dataset.tab, true)));
function setTab(tab, byUser) {
  if (!cur || !cur.has[tab]) return;
  cur.tab = tab;
  // Remember only explicit choices — an automatic fallback (e.g. Terminal while the transcript id
  // is still unknown) must not overwrite the user's preferred view.
  if (byUser) { if (cur.has.pj) store.set("tab:coord", tab); else store.set(`tab:${cur.kind}:${wide() ? "w" : "n"}`, tab); }
  document.querySelectorAll("#tabs .tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  const showChat = tab === "chat" || tab === "split" || tab === "pj", showTerm = tab === "term" || tab === "split";
  $("#panes").classList.toggle("split", tab === "split"); $("#panes").classList.toggle("pjsplit", tab === "pj");
  $("#peer").hidden = tab !== "pj"; if (tab !== "pj") peerClose(); $("#threadBar")._html = ""; renderThreadBar();
  $("#chat").hidden = !showChat; $("#term").hidden = !showTerm; $("#changes").hidden = tab !== "changes";
  $("#keys").hidden = !cur.target || tab === "changes" || tab === "chat" || tab === "pj";
  if (cur.kind === "job") $("#input").placeholder = tab === "pj" ? t("Message to {n}…", { n: cur.title }) : t(wide() ? "Message…  (Enter send · Shift+Enter newline)" : "Message…");
  $("#composer").hidden = tab === "changes"; drawShelf(); drawAskFiles();
  if (!showChat) say.stop(); drawVoice();
  if (showChat && !cur.tailWs) openChat();
  setTimeout(navBuild, 0);
  if (showChat && cur.target && !cur.codex) readPrompt(cur);   // once, now; changes then arrive over the chat stream (Claude Code only: Codex's questions are answered in the terminal)
  if (!showChat) $("#promptCard").hidden = true;
  sendVisible();
  if (showTerm) { if (!cur.term) openTerm(); else setTimeout(() => fitTerm(true), 30); }
  if (tab === "changes") loadChanges();
}

// ───────────── chat (rendered transcript, live) ─────────────
function openChat(opt = {}) {
  const ev = $("#events"); if (!opt.keep) ev.innerHTML = `<div class="empty">${t("loading…")}</div>`;
  cur.toolEls = new Map(); cur.shelf = null; cur.lastTs = 0; cur.subs = new Map(); cur.bgs = new Map(); cur.agentIds = new Map();
  cur.tailLimit = cur.tailLimit || 150; cur.newDiv = null;
  // What arrived since you last read this session (on this device) gets a "new since" divider.
  if (cur.seenAt === undefined) cur.seenAt = Number(store.get(`seen:${cur.sessionId}`)) || 0;
  const q = `${cur.codex ? "codex" : "session"}=${encodeURIComponent(cur.sessionId)}&limit=${cur.tailLimit}&bytes=${Math.min(40_000_000, cur.tailLimit * 20_000)}${cur.target && !cur.codex ? "&target=" + encodeURIComponent(cur.target) : ""}`;
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${nb(cur.node)}/ws/tail?${q}`);
  cur.tailWs = ws; const ctx = cur;
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data); if (ctx !== cur) return; ctx.heardAt = Date.now();
    if (d.t === "menu") { ctx.menuPushed = true; newest(ctx, ctx.asked = (ctx.asked || 0) + 1); if (!$("#chat").hidden) renderPrompt(d.menu); return; } // menus come with the stream — no polling
    if (d.t === "live") { renderLive(d); return; }
    if (d.t === "run") {                                       // the shell command that is running: time and lines so far, on its box
      const det = d.run && ctx.runningTool && ctx.toolEls.get(ctx.runningTool);
      if (det) { const st = det.querySelector(".st"); if (st?.classList.contains("pending")) st.textContent = `${t("running")} · ${d.run.secs}${d.run.lines != null ? " · " + t("{n} lines of output", { n: d.run.lines }) : ""}`; }
      return;
    }
    if (d.t === "shelf") { if (ctx.shelfHeard) poll(); ctx.shelfHeard = true; const end = following(); shelf.listed(ctx, d.items, ev, ctx.cut); if (end) $("#chat").scrollTop = $("#chat").scrollHeight; return; }
    if (d.t !== "events") return;
    const chat = $("#chat"); const stick = !d.initial && following();
    if (d.initial) {
      ctx.cut = !!d.truncated; ev.innerHTML = !d.truncated ? "" : ctx.tailLimit >= 6000 ? `<div class="empty">${t("(older messages omitted)")}</div>` : `<div class="earlier"><button id="earlierBtn">${t("Load earlier messages")}</button></div>`;
      if ($("#earlierBtn")) $("#earlierBtn").onclick = () => loadEarlier();
      ctx.initialLoad = true;
    }
    for (const e of d.evs) addEvent(e);
    ctx.initialLoad = false; voiceEvents(ctx, d);
    renderActivity();
    if (d.initial) {
      const anchor = opt.anchor && ev.querySelector(`[data-id="${CSS.escape(opt.anchor)}"]`);
      const to = (el) => { chat.scrollTop += el.getBoundingClientRect().top - chat.getBoundingClientRect().top - 8; };
      if (anchor) { to(anchor); if (opt.off !== undefined) chat.scrollTop += 8 - opt.off; }
      else if (ctx.newDiv?.nextElementSibling) { to(ctx.newDiv); $("#jump").hidden = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60; }
      else { chat.scrollTop = chat.scrollHeight; markSeen(); }
      follow.on = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60; follow.top = chat.scrollTop;
      if (anchor && opt.off !== undefined) holdPlace(anchor, opt.off);
    } else if (stick) { chat.scrollTop = chat.scrollHeight; markSeen(); }
    else if (d.evs.length) $("#jump").hidden = false;
    if (!d.initial && d.evs.some((e) => e.k === "tool" && /Edit|Write/.test(e.name)) && cur.tab === "changes") loadChanges();
  };
  ws.onopen = () => { ws._opened = true; ctx.tailFails = 0; sendVisible(); renderActivity(); };
  ws.onclose = () => { if (ctx === cur && !ctx.closing) { if (!ws._opened) ctx.tailFails = (ctx.tailFails || 0) + 1; ctx.tailWs = null; renderActivity(); setTimeout(() => ctx === cur && !ctx.tailWs && openChat(), 2000); } };
}
// A connection can be dead without the browser knowing: the device slept while the server was restarted, and nothing has been sent since.
// Then no message, no question and no "the question is gone" comes any more. Both streams are asked for a sign of life; without one they are opened anew.
function streamsAlive(ctx) {
  const at = Date.now(), tail = ctx.tailWs, pty = ctx.ptyWs; ctx.heardAt = ctx.ptyHeardAt = 0;
  if (tail?.readyState === 1) sendVisible(); if (pty?.readyState === 1) sendPty({ t: "redraw" });
  setTimeout(() => {
    if (ctx !== cur || ctx.closing) return; const drop = (ws) => { ws.onclose = ws.onmessage = null; ws.close(); };
    if (tail?.readyState === 1 && ctx.tailWs === tail && ctx.heardAt < at) {
      const top = $("#chat").getBoundingClientRect().top, seen = following() ? null : [...$("#events").querySelectorAll(".ev[data-id]")].find((x) => x.getBoundingClientRect().bottom > top);
      drop(tail); ctx.tailWs = null; openChat({ keep: true, anchor: seen?.dataset.id });
    }
    if (pty?.readyState === 1 && ctx.ptyWs === pty && ctx.ptyHeardAt < at) { drop(pty); connectPty(ctx); }
  }, 4000);
}
// The server skips the "finished" push for a session whose page is in front right now.
function sendVisible() { const ws = cur?.tailWs; if (ws?.readyState === 1) ws.send(JSON.stringify({ t: "vis", v: document.visibilityState === "visible" && !$("#chat").hidden })); }
// The reply being written right now (read off the terminal screen by the server). It looks like any other reply and
// is typed out smoothly; when the transcript delivers the finished message, this same element becomes that message.
const live = { target: "", shown: 0, raf: 0, drawn: 0, endTimer: 0 };
function liveEl(create) {
  let el = $("#liveText"); if (el || !create) return el;
  el = document.createElement("div"); el.id = "liveText"; el.className = "ev assistant live";
  const ev = $("#events"), act = $("#activity");
  if (act && act.parentNode === ev) ev.insertBefore(el, act); else ev.appendChild(el);
  return el;
}
function liveStop() { cancelAnimationFrame(live.raf); clearTimeout(live.endTimer); live.raf = 0; live.endTimer = 0; live.target = ""; live.shown = 0; live.drawn = 0; }
function liveDrop() { liveStop(); $("#liveText")?.remove(); }
// The typewriter reveals character by character, but half a table row is not a table: Markdown would show it as
// "| Name | Wh" and then jump. Inside a table the reveal goes row by row, and a header comes with its rule.
function liveCut(text, n) {
  if (n >= text.length) return text;
  const ls = text.lastIndexOf("\n", n - 1) + 1;
  if (text[ls] !== "|") return text.slice(0, n);
  let le = text.indexOf("\n", n); if (le < 0) le = text.length;
  const prev = text.lastIndexOf("\n", ls - 2) + 1;
  if (ls === 0 || text[prev] !== "|") { const next = text.indexOf("\n", le + 1); if (text[le + 1] === "|") le = next < 0 ? text.length : next; }  // header + its rule
  return text.slice(0, le);
}
function liveFrame() {
  live.raf = 0; const el = liveEl(false); if (!el) return liveStop();
  const left = live.target.length - live.shown;
  if (left > 0) live.shown += Math.max(1, Math.ceil(left / 14));           // catches up quickly when far behind, eases out at the end
  const now = performance.now();
  if (left <= 0 || now - live.drawn > 45) {                                  // re-render at most ~20×/s
    const chat = $("#chat"); const stick = following();
    el.innerHTML = md(liveCut(live.target, live.shown)); live.drawn = now;
    if (stick) chat.scrollTop = chat.scrollHeight;
  }
  if (live.shown < live.target.length) live.raf = requestAnimationFrame(liveFrame);
}
// Letters and digits only: the terminal shows Markdown rendered (no **, other bullets), the transcript has it raw.
const bare = (x) => String(x || "").replace(/[^\p{L}\p{N}]+/gu, "");
function renderLive(d) {
  let text = d.text || "";
  // Text with a tool already under it is a finished message. If the conversation has it, do not show it a second time.
  if (d.settled && text) { const head = bare(text).slice(0, 40); if (head && (cur.lastAsst || "").includes(head)) text = ""; }
  if (!text) {                                   // the turn left the screen: the finished message is about to arrive — keep the text until then
    if ($("#liveText") && !live.endTimer) live.endTimer = setTimeout(liveDrop, 4000);
    return;
  }
  clearTimeout(live.endTimer); live.endTimer = 0;
  liveEl(true);
  // The text is read off a terminal screen, and the terminal keeps re-flowing what it already printed (a wrapped line
  // joins differently, a word gets its formatting). Re-typing from the first difference made the whole reply run
  // again and again. What is already on the page is corrected in place; only text that is really new is typed.
  if (text.length < live.shown) live.shown = text.length;
  if (text.slice(0, live.shown) !== live.target.slice(0, live.shown)) live.drawn = 0;   // draw the correction on the next frame
  live.target = text;
  if (!live.raf) live.raf = requestAnimationFrame(liveFrame);
}
function loadEarlier(place) {      // place (placeNow): what is being read stays where it is; without it the view goes to what was the first message
  if (!cur?.tailWs) return;
  const first = place?.el || $("#events").querySelector(".ev[data-id]");
  const btn = $("#earlierBtn"); if (btn) { btn.disabled = true; btn.textContent = t("loading…"); }
  cur.tailLimit = Math.min(6000, cur.tailLimit * 4);
  const ws = cur.tailWs; ws.onclose = null; ws.close(); cur.tailWs = null;
  openChat({ anchor: first?.dataset.id, keep: true, off: place?.off });
}
function markSeen() { if (cur?.sessionId && cur.lastTs) store.set(`seen:${cur.sessionId}`, String(cur.lastTs)); }
// Following the bottom is a state, not a distance check. New text used to pull the view down whenever it was within
// ~150 px of the end — and while a reply is written that happens twenty times a second, so a finger could never get
// away from the bottom: on a phone the conversation could not be scrolled during a reply. Now: scrolling up (or just
// holding a finger on the conversation) stops the following; coming back to the bottom starts it again.
const follow = { on: true, top: 0, touch: false };
const following = () => follow.on && !follow.touch;
$("#chat").addEventListener("scroll", () => {
  const c = $("#chat"); const dist = c.scrollHeight - c.scrollTop - c.clientHeight;
  if (c.scrollTop < follow.top - 1 && dist > 8) follow.on = false;          // moved towards older messages
  else if (dist < 40) follow.on = true;                                     // back at the end
  follow.top = c.scrollTop;
  if (dist < 60) { $("#jump").hidden = true; markSeen(); }
});
$("#chat").addEventListener("touchstart", () => { follow.touch = true; }, { passive: true });
for (const ev of ["touchend", "touchcancel"]) $("#chat").addEventListener(ev, (e) => { if (!e.touches.length) follow.touch = false; }, { passive: true });
$("#jump").onclick = () => { const c = $("#chat"); c.scrollTop = c.scrollHeight; follow.on = true; $("#jump").hidden = true; markSeen(); };

// ───────────── activity indicator (Chat view) ─────────────
// Shows that a message went out and the session is alive: an optimistic "sending" bubble, then a
// "Claude is working · <what> · <elapsed>" bubble with animated dots, or a warning if the live link dropped.
function addPending(text) {
  const ev = $("#events"); const d = document.createElement("div");
  d.className = "ev user pending"; d.dataset.text = text.replace(/\s+/g, " ").trim(); d.dataset.at = String(Date.now());
  d.innerHTML = `<span class="ptext"></span><span class="pstate">${t("sending…")}</span>`; d.querySelector(".ptext").textContent = text;
  ev.appendChild(d); const c = $("#chat"); c.scrollTop = c.scrollHeight; follow.on = true;
  return d;
}
const fmtSecs = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);
function renderActivity() {
  const ev = $("#events"); if (!ev || !cur || $("#chat").hidden || !cur.sessionId) return;
  const j = cur.kind === "job" ? data.jobs.find((x) => x.id === cur.id) : null;
  // "Working" = the session says so, OR we sent a message and the session hasn't yet reported done/waiting
  // with an update newer than that send (the session list refreshes only every few seconds).
  // After a send, the transcript needs a moment to show the new turn: bridge that gap with awaitingSince,
  // and drop it once the server reports any phase newer than the send (working → the phase takes over).
  // The same for a Codex session: its record says whether a turn is running.
  const cx = cur.kind === "codex" ? (data.codex || []).find((x) => x.id === cur.id && (x.node || "") === (cur.node || "")) : null;
  const busyNow = j ? j.phase === "working" : cx ? cx.state === "working" : false;
  const phaseAfterSend = cur.awaitingSince && ((j && j.activityAt && j.activityAt > cur.awaitingSince) || (cx && cx.mtime > cur.awaitingSince));
  // The device's clock may be ahead of the machine's: then "newer than the send" never comes true and the bubble kept
  // moving for ten minutes after a quick reply. Having seen the turn run and then stop is proof enough that it is over.
  if (cur.awaitingSince && busyNow) cur.sawBusy = true;
  const ranAndStopped = cur.awaitingSince && cur.sawBusy && !busyNow && Date.now() - cur.awaitingSince > 4000;
  if (phaseAfterSend || ranAndStopped || (cur.awaitingSince && Date.now() - cur.awaitingSince > 10 * 60_000)) { cur.awaitingSince = null; cur.sawBusy = false; }
  // Note: a resumed/attached session keeps state "done" while generating; only tempo turns "active".
  const menuShown = !$("#promptCard")?.hidden; // waiting for a choice → the option card says so, no bubble
  const working = !!(j && !menuShown && (j.phase ? j.phase === "working" : (!isBlocked(j) && (j.state === "working" || j.tempo === "active"))) || (j && cur.awaitingSince && !menuShown)
    || (cx && (cx.state === "working" || cur.awaitingSince) && cxState(cx) !== "blocked"));
  const detailFresh = j && !(cur.awaitingSince && Date.parse(j.updatedAt) <= cur.awaitingSince) && Date.parse(j.updatedAt) >= (j.activityAt || 0) - 60_000; // don't show a stale status line
  const pending = [...ev.querySelectorAll(".ev.user.pending")];
  for (const p of pending) if (Date.now() - Number(p.dataset.at) > 30_000) p.querySelector(".pstate").textContent = t("not confirmed yet");
  let text = "", cls = "";
  if (cur.tailWs?.readyState !== 1) { text = t((cur.tailFails || 0) >= 3 ? "can't open this session's transcript (not found on that machine) — still trying; the Terminal view works" : "live connection lost — reconnecting…"); cls = "warn"; }
  else if (working) {
    if (!cur.workSince) cur.workSince = Date.now();
    text = `${t(cx ? "Codex is working" : "Claude is working")}${j && j.detail && detailFresh ? " · " + j.detail : ""} · ${fmtSecs(Math.round((Date.now() - cur.workSince) / 1000))}`;
  } else if (pending.some((p) => Date.now() - Number(p.dataset.at) < 120_000)) text = t(cx ? "sent — waiting for Codex to pick it up…" : "sent — waiting for Claude to pick it up…");   // a bubble that never gets confirmed keeps its own "not confirmed yet"; this line does not stay for ever
  if (!working && !pending.length) cur.workSince = null;
  let el = $("#activity");
  if (!text) { el?.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "activity"; el.innerHTML = `<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="atext" role="status"></span>`; }
  el.className = `ev activity ${cls}`; el.querySelector(".atext").textContent = text;
  if (ev.lastElementChild !== el) {
    const c = $("#chat"); const stick = following();
    ev.appendChild(el); if (stick) c.scrollTop = c.scrollHeight;
  }
}
setInterval(renderActivity, 1000);

// ───────────── live sub-agents & background shells (Chat view) ─────────────
function markBgDone(taskId, status, ts) {
  const bg = cur?.bgs.get(taskId);
  if (bg) {
    bg.done = true; bg.doneAt = ts || Date.now(); bg.box.querySelector(".bghead").textContent = `✓ ${t("background")} · ${status || t("finished")}`;
    const st = bg.det.querySelector(".st"); st.textContent = `✓ ${t("background")} · ${status || t("finished")}`; st.className = "st"; pollBg(taskId);
  }
  const tool = cur?.agentIds.get(taskId); const sub = tool && cur.subs.get(tool);
  if (sub) { sub.done = true; sub.doneAt = ts || Date.now(); pollSub(tool, true); }
  renderBgStrip();
}
async function pollSub(toolId, force) {
  const ctx = cur, sub = ctx?.subs.get(toolId); if (!sub || (sub.busy && !force)) return;
  sub.busy = true;
  try {
    const d = await api(`${nb(ctx.node)}/api/subagent?session=${encodeURIComponent(ctx.sessionId)}&tool=${encodeURIComponent(toolId)}`);
    if (ctx !== cur || !d.found) return;
    // Async sub-agents finish with a task notification (markBgDone); the file's own status is display-only —
    // right after launch it can briefly read "done" before the first step is written.
    if (d.status === "done" && !sub.async && !sub.done) { sub.done = true; sub.doneAt = Date.now(); }
    const evs = d.events || []; const lastTool = [...evs].reverse().find((x) => x.k === "tool");
    const st = sub.det.querySelector(".st");
    st.textContent = sub.done ? `✓ ${t("{n} steps", { n: d.steps })}` : `${t("running")} · ${t("{n} steps", { n: d.steps })}${lastTool ? " · " + toolName(lastTool.name) : ""}`;
    st.className = `st ${sub.done ? "" : "pending"}`;
    if (sub.det.open) {
      sub.feed.innerHTML = `<div class="subhead">${t("sub-agent")}${d.agentType ? " · " + esc(d.agentType) : ""}${d.model ? " · " + esc(d.model) : ""}${d.background ? ` · ${t("background")}` : ""}</div>` +
        evs.filter((x) => x.k === "tool" || x.k === "assistant").slice(-30).map((x) => x.k === "tool"
          ? `<div class="subrow"><span class="tn">${esc(toolName(x.name))}</span> ${sumHtml(x.summary)}</div>`
          : `<div class="subrow say">${esc(String(x.text).slice(0, 300))}</div>`).join("");
    }
  } catch {} finally { sub.busy = false; }
}
async function pollBg(taskId) {
  const ctx = cur, bg = ctx?.bgs.get(taskId); if (!bg || bg.busy) return;
  bg.busy = true;
  try {
    const d = await api(`${nb(ctx.node)}/api/bgout?session=${encodeURIComponent(ctx.sessionId)}&task=${encodeURIComponent(taskId)}`);
    if (ctx !== cur) return;
    const out = bg.box.querySelector(".bgout");
    // No output file two minutes after the start: the shell is gone (session restarted, files cleaned) — not "running".
    if (!d.exists) { out.textContent = bg.done ? t("(output file no longer exists)") : t("(no output yet)"); bg.gone = !bg.done && Date.now() - bg.at > 120_000; return; }
    bg.gone = false;
    const lines = String(d.text || "").split("\n"); out.textContent = lines.slice(-30).join("\n") || t("(empty)");
    if (!bg.done) { const last = lines.filter((l) => l.trim()).pop() || ""; const st = bg.det.querySelector(".st"); st.textContent = `${t("background")} · ${t("running")}${last ? " · " + last.slice(0, 40) : ""}`; }
    if (!bg.done) bg.box.querySelector(".bghead").textContent = `⏳ ${t("background")} · ${t("running")} · ${ago(d.mtime) === "now" ? t("updated just now") : t("updated {t} ago", { t: ago(d.mtime) })}`;
  } catch {} finally { bg.busy = false; }
}
setInterval(() => {
  if (!cur?.sessionId || $("#chat").hidden || !cur.subs) return;
  [...cur.subs.entries()].filter(([, x]) => !x.done).slice(-6).forEach(([id]) => pollSub(id));
  [...cur.bgs.entries()].filter(([, x]) => !x.done).slice(-6).forEach(([id]) => pollBg(id));
}, 2000);

// What is still running in the background, right above the message box: the tool call that started it scrolls
// away, this does not. One chip per sub-agent / background shell; tap = jump to it in the conversation.
// A finished one shows "✓" for 20 seconds, then leaves.
// The task list Claude keeps (the terminal shows it under the conversation; ctrl+t there). One line above the
// message box: how many are done and what is in progress; tap to see all of them.
function renderTasks() {
  const el = $("#taskStrip"); if (!el) return;
  const items = cur?.tasks && !$("#chat").hidden ? [...cur.tasks.entries()].filter(([, x]) => x.subject) : [];
  const open = items.filter(([, x]) => x.status !== "completed");
  if (!items.length || !open.length) { el.hidden = true; el.innerHTML = ""; return; }
  const done = items.length - open.length; const now = items.find(([, x]) => x.status === "in_progress");
  const mark = (s) => (s === "completed" ? "✔" : s === "in_progress" ? "◼" : "◻");
  el.hidden = false;
  el.innerHTML = `<button type="button" class="tsum"><span class="tcar">${cur.tasksOpen ? "▾" : "▸"}</span><b>${t("{d}/{n} tasks done", { d: done, n: items.length })}</b>${now ? `<span class="tnow">◼ ${esc(now[1].subject)}</span>` : ""}</button>` +
    (cur.tasksOpen ? `<div class="tlist">${items.map(([, x]) => `<div class="trow ${x.status}"><span>${mark(x.status)}</span>${esc(x.subject)}</div>`).join("")}</div>` : "");
  el.querySelector(".tsum").onclick = () => { cur.tasksOpen = !cur.tasksOpen; renderTasks(); };
}
function renderBgStrip() {
  const el = $("#bgStrip"); if (!el) return;
  const now = Date.now(); const items = [];
  const shown = (x) => (x.done ? now - (x.doneAt || 0) < 20_000 : now - x.at < 24 * 3600_000);
  if (cur?.subs && cur.kind === "job" && !$("#chat").hidden) {
    for (const [id, x] of cur.subs) if (shown(x)) items.push({ id, x, kind: t("sub-agent") });
    for (const [id, x] of cur.bgs) if (!x.gone && shown(x)) items.push({ id: "bg:" + id, x, kind: "shell" });
  }
  items.sort((a, b) => a.x.at - b.x.at);
  const running = items.filter((i) => !i.x.done).length;
  const html = !items.length ? "" : `<span class="bgn">${running ? t("{n} in background", { n: running }) : t("background")}</span>` + items.map((i) => {
    const st = (i.x.det.querySelector(".st")?.textContent || "").replace(/^✓\s*/, "").replace(new RegExp("^" + t("background") + " · "), "");
    return `<button type="button" class="bgchip ${i.x.done ? "done" : ""}" data-bg="${esc(i.id)}"><span class="bgi">${i.x.done ? "✓" : `<span class="spin"></span>`}</span><b>${esc(i.kind)}</b><span class="bgl">${esc(i.x.label || "")}</span><span class="bgs">${esc(st)}</span></button>`;
  }).join("");
  if (el._html !== html) { el.innerHTML = html; el._html = html; }
  el.hidden = !items.length;
}
setInterval(renderBgStrip, 1000);
$("#bgStrip").addEventListener("click", (e) => {
  const b = e.target.closest("[data-bg]"); if (!b || !cur) return;
  const id = b.dataset.bg; const x = id.startsWith("bg:") ? cur.bgs.get(id.slice(3)) : cur.subs.get(id); if (!x) return;
  x.det.open = true; x.det.scrollIntoView({ block: "center", behavior: "smooth" });
  x.det.classList.add("flash"); setTimeout(() => x.det.classList.remove("flash"), 1600);
});

const asItIs = () => t("The file as it is now, not as it was when the report was written");
/** When the list is opened: which of the files the viewer can show. Without an answer the list stays plain text, and the next opening asks again. */
async function reportLinks(list, p, at, r) {
  if (list._asked) return; list._asked = true; let show; try { show = new Set((await api(`${nb(p.home)}/api/report-files?${at}`)).show); } catch { list._asked = false; return; }
  const pics = new Set(r.pictures || []);
  list.querySelectorAll("li").forEach((li, i) => {
    if (show.has(i)) { const a = document.createElement("a"); a.href = `${nb(p.home)}/api/report-file?${at}&file=${i}`; a.rel = "noopener"; a.textContent = a.dataset.name = r.files[i]; a.dataset.note = asItIs(); li.replaceChildren(a); }
    else { const s = document.createElement("small"); s.textContent = pics.has(i) ? t("picture below") : r.node ? t("on {m}: cannot be shown here yet", { m: hostLabel(r.node) }) : t("cannot be shown here"); li.append(" ", s); }
  });
}

// A report's card, from the project's record of it (GET /api/report): the three opening lines set apart, the whole text, the files, the pictures.
// What the conversation holds may be cut in the middle. Without an answer the card stays as the conversation has it.
async function fillReport(div, p, n) {
  const at = `project=${encodeURIComponent(p.id)}&n=${n}`; let r; try { r = await api(`${nb(p.home)}/api/report?${at}`); } catch { return; }
  const body = div.querySelector(".rbody"); if (!body || !r?.text) return; signReport(div, "stopped", r.text);
  const row = (k, label, v) => (v.length ? `<div class="rl ${k}"><b>${label}</b> ${v.length > 1 ? `<ol>${v.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : esc(v[0])}</div>` : "");
  const b = r.block, html = b ? row("res", t("Result:"), [b.result]) + row("needs", t("Needs you:"), b.needs) + row("open", t("Not verified:"), b.unverified) : "";
  if (html) { const el = document.createElement("div"); el.className = "rblock"; el.innerHTML = html; body.before(el); }
  body.innerHTML = md(html && r.details ? r.text.slice(r.details) : r.text);      // the three lines stand above, so the text goes on after them
  const more = document.createElement("button"); more.type = "button"; more.className = "mini rall";
  const paint = () => { more.textContent = body.classList.contains("clamp") ? t("Show all") : t("Show less"); }; paint();
  more.onclick = () => body.classList.toggle("clamp"); new MutationObserver(paint).observe(body, { attributes: true, attributeFilter: ["class"] }); body.after(more);
  requestAnimationFrame(() => { more.hidden = body.classList.contains("clamp") && body.scrollHeight <= body.clientHeight + 2; });
  if (r.files?.length) {
    const el = document.createElement("div"); el.className = "rfiles";
    el.innerHTML = `<details><summary>${t("Files ({n})", { n: r.files.length })}</summary><ul>${r.files.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></details>`;
    const list = el.querySelector("details"); list.ontoggle = () => { if (list.open) reportLinks(list, p, at, r); };
    const pics = r.pictures || []; if (pics.length) { const box = document.createElement("div"); box.className = "rpics"; box.dataset.pics = pics.length; box.pics = pics.map((i) => ({ url: `${nb(p.home)}/api/report-picture?${at}&file=${i}`, name: r.files[i], note: asItIs() })); el.append(box);
      for (const i of pics.slice(0, 12)) { const a = document.createElement("a"), img = document.createElement("img"); a.href = img.src = `${nb(p.home)}/api/report-picture?${at}&file=${i}`; a.target = "_blank"; a.rel = "noopener"; img.loading = "lazy"; img.alt = a.title = r.files[i]; img.onerror = () => a.remove(); a.append(img); box.append(a); } }
    more.after(el);
  }
}
function addEvent(e) {
  const ev = $("#events");
  const ts = Date.parse(e.ts);
  if (ts && ts - cur.lastTs > 20 * 60_000) { const d = document.createElement("div"); d.className = "ts-label"; d.textContent = new Date(ts).toLocaleString(); ev.appendChild(d); }
  if (ts) cur.lastTs = ts;
  if (e.k === "bgdone") { markBgDone(e.taskId, e.status, ts); return; }
  if (e.k === "tasks") { cur.tasks = new Map(e.items.map((x) => [x.id, { subject: x.subject, status: x.status }])); renderTasks(); return; }
  if (e.k === "task") {
    const m = (cur.tasks ||= new Map()); const old = m.get(e.id) || { subject: "", status: "pending" };
    if (e.status === "deleted") m.delete(e.id); else m.set(e.id, { subject: e.subject || old.subject, status: e.status || old.status });
    renderTasks(); return;
  }
  if (e.k === "result") {
    const det = cur.toolEls.get(e.toolId); shelf.cards(cur, e.text, det?.closest(".ev") || ev.lastElementChild || ev.appendChild(document.createElement("div"))); if (!det) return;
    if (cur.runningTool === e.toolId) cur.runningTool = null;
    { const st = det.querySelector(".st"); st.textContent = e.isError ? t("error") : "✓"; st.className = `st ${e.isError ? "err" : ""}`; } // generic first; special states below override it
    const sub = cur.subs.get(e.toolId);
    if (sub) { // sub-agent: async ones keep running until their task notification; sync ones are done now
      if (e.agentId) cur.agentIds.set(e.agentId, e.toolId);
      if (!/^Async agent launched/i.test(e.text || "")) { sub.done = true; sub.doneAt = ts || Date.now(); }
      else { sub.async = true; const st = det.querySelector(".st"); st.textContent = t("sub-agent running"); st.className = "st pending"; } // launched in the background: done only when its task notification arrives
    }
    if (e.bg) { // background shell: a live output box, polled until its task notification arrives
      const box = document.createElement("div"); box.className = "bgbox";
      box.innerHTML = `<div class="bghead">⏳ ${t("background")} · ${t("running")}</div><pre class="bgout">…</pre>`;
      det.appendChild(box); cur.bgs.set(e.bg, { det, box, done: false, at: ts || Date.now(), label: det.dataset.label || "" });
      const st = det.querySelector(".st"); st.textContent = `${t("background")} · ${t("running")}`; st.className = "st pending";
      if (Date.now() - Date.parse(e.ts) < 10 * 60_000) det.open = true; // just started → show the live output
    }
    const pre = document.createElement("pre"); pre.textContent = e.text || t("(no output)"); det.appendChild(pre);
    return;
  }
  if (e.k === "user") { // the transcript confirmed it → drop the matching optimistic bubble
    const norm = (x) => String(x || "").replace(/\s+/g, " ").trim();
    // With an attachment the transcript's text is not what was sent (the path line becomes an image), so the bubble
    // is matched on the words before "Attached file", or — a picture alone — on being the oldest attachment bubble.
    const core = (x) => norm(x).replace(/\[Image #\d+\]/g, "").split(/ ?Attached files?:/)[0].trim();
    for (const p of ev.querySelectorAll(".ev.user.pending")) {
      const sent = p.dataset.text;
      if (sent === norm(e.text) || (/Attached files?:/.test(sent) && (core(sent) ? core(sent) === core(e.text) : e.text.codePointAt(0) === 0x1F5BC))) { p.remove(); break; }
    }
  }
  if (cur.initialLoad && !cur.newDiv && cur.seenAt && ts > cur.seenAt && ev.querySelector(".ev")) {
    const at = new Date(cur.seenAt), today = at.toDateString() === new Date().toDateString();
    const nd = document.createElement("div"); nd.className = "new-div";
    nd.textContent = t("new since {t}", { t: today ? at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : at.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) });
    ev.appendChild(nd); cur.newDiv = nd;
  }
  // The reply that was being typed out is now final: the same element becomes the message (no remove-and-redraw).
  let div = null;
  if (e.k === "assistant" && $("#liveText")) { div = $("#liveText"); liveStop(); div.removeAttribute("id"); div.className = "ev assistant"; div.innerHTML = ""; }
  else if (e.k === "tool" || e.k === "user") liveDrop();
  const reused = !!div;
  if (!div) div = document.createElement("div");
  div.className = `ev ${e.k}`; if (e.id) div.dataset.id = e.id; if (ts) div.dataset.at = ts;
  if (e.k === "note") {
    // recap after being away · conversation compacted · a notice · a message from another session · output of your own "!" command
    div.className = `ev note ${e.kind}`;
    if (e.kind === "peer") div.innerHTML = `<details><summary>✉ ${t("Message from {name}", { name: `<b>${esc(e.from || "")}</b>` })}<span class="nprev">${esc(e.text.slice(0, 90))}</span></summary><div class="nbody"></div></details>`, div.querySelector(".nbody").textContent = e.text;
    else if (e.kind === "shell") { const pre = document.createElement("pre"); pre.textContent = e.text; div.appendChild(pre); }
    else div.textContent = ({ recap: "※ ", compact: "⟲ ", warn: "⚠ ", info: "ℹ " }[e.kind] || "") + e.text;
  }
  else if (e.k === "user" && parseReport(e.text)) {
    // a thread's report to its coordinator: who, what happened, its last words; open the thread here or go to it
    const r = parseReport(e.text), p = pjOfCur(), x = p?.threads.find((y) => y.name === r.name);
    div.className = `ev report ${r.kind}`;
    div.innerHTML = `<div class="rh"><span class="rarrow">↩</span>${x ? `<a class="rname" href="${threadHref(x)}">${esc(r.name)}</a>` : `<b class="rname">${esc(r.name)}</b>`}${agentTag(r.agent === "codex")}<span class="rstate">${t({ stopped: "stopped (thread)", asking: "asks you", closed: "closed" }[r.kind])}</span><span class="spacer"></span>${x ? `<button class="mini" data-peek>${t("Look inside")}</button>` : ""}</div>${r.body ? `<div class="rbody clamp">${md(r.body)}</div>` : ""}<div class="rpeek" hidden></div>`;
    div.querySelector(".rbody")?.addEventListener("click", (ev2) => { if (!ev2.target.closest("a, img, button")) ev2.currentTarget.classList.toggle("clamp"); });
    signReport(div, r.kind, r.body); if (r.n && r.kind === "stopped" && p) fillReport(div, p, r.n);
    const pk = div.querySelector("[data-peek]");
    if (pk) pk.onclick = () => {
      const box = div.querySelector(".rpeek"), ses = threadSession(x);
      if (cur.tab === "pj" && !$("#peer").hidden && box.hidden) { peerSelect(r.name); return; }       // the thread is, or can be, right beside
      if (!box.hidden) { box._mc?.close(); box._mc = null; box.hidden = true; box.innerHTML = ""; pk.textContent = t("Look inside"); return; }
      if (!ses) { toast(t("nothing to show yet")); return; }
      box.hidden = false; pk.textContent = t("Close"); box._mc = miniChat(box, { node: x.node, q: ses.q, target: ses.target, name: x.name, composer: true, limit: 14 });
    };
  }
  else if (e.k === "user" && parseNotice(e.text) !== null) { const n = parseNotice(e.text); div.className = "ev note info"; div.innerHTML = `<details><summary>ℹ Quarterdeck: <span class="nprev">${esc(n.slice(0, 110))}</span></summary><div class="nbody"></div></details>`; div.querySelector(".nbody").textContent = n; }
  else if (e.k === "user" || e.k === "system") div.textContent = e.text;
  else if (e.k === "assistant") {
    div.innerHTML = md(e.text); cur.lastAsst = bare(e.text);
    if (curIsCoord()) div.querySelectorAll("p").forEach((p) => /^\s*NEEDS YOU:/.test(p.textContent) && p.classList.add("needsyou"));
  }
  else if (e.k === "tool") {
    const det = document.createElement("details"); det.className = "tool";
    det.innerHTML = `<summary><span class="tn" title="${esc(e.name)}">${esc(toolName(e.name))}</span>${sumHtml(e.summary)}<span class="st pending">…</span></summary>`;
    // a coordinator directing its threads: say what it did, not how the command was spelled
    const ops = e.name === "Bash" ? parseQdOps(e.input) : [];
    if (ops.length) {
      det.className = "tool dispatch";
      const line = (o) => o.cmd === "send" ? `<span class="dq">→ <b>${esc(o.name)}</b></span> ${esc((o.text || "").slice(0, 220))}` : o.cmd === "start" ? `<span class="dq">＋ <b>${esc(o.name || "")}</b>${o.agent ? ` (${esc(o.agent)})` : ""}</span> ${esc((o.text || "").slice(0, 220))}`
        : o.cmd === "read" ? `<span class="dq dim">${t("reads")} <b>${esc(o.name)}</b></span>` : o.cmd === "note" ? `<span class="dq dim">${t("notes")}</span> ${esc((o.text || "").slice(0, 160))}` : ["notes", "replace", "forget", "pin", "unpin"].includes(o.cmd) ? `<span class="dq dim">${t("Project memory")}</span> ${o.cmd === "notes" ? "" : esc(`${o.cmd} ${o.text || ""}`.slice(0, 160))}` : o.cmd === "review" ? `<span class="dq">⚖ <b>${esc(o.name)}</b></span> <span class="dim">${t("asks for a review")}</span>` : o.cmd === "done" || o.cmd === "reopen" ? `<span class="dq dim">${t(o.cmd === "done" ? "marks finished" : "opens again")} <b>${esc(o.name)}</b></span>` : o.cmd === "rename" ? `<span class="dq dim">${t("renames")} <b>${esc(o.name)}</b></span> ${esc((o.text || "").slice(0, 80))}` : `<span class="dq dim">${t("looks at its threads")}</span>`;
      det.querySelector("summary").innerHTML = `<span class="dlines">${ops.map((o) => `<span class="dl">${line(o)}</span>`).join("")}</span><span class="st pending">…</span>`;
    }
    const pre = document.createElement("pre"); pre.textContent = e.input; det.appendChild(pre);
    cur.toolEls.set(e.toolId, det); div.appendChild(det);
    if (e.name === "Bash") cur.runningTool = e.toolId;
    { const tmp = document.createElement("span"); tmp.innerHTML = sumHtml(e.summary); det.dataset.label = tmp.textContent.trim().slice(0, 80); }
    if (e.name === "Agent" || e.name === "Task") {
      const feed = document.createElement("div"); feed.className = "subfeed"; feed.textContent = "…"; det.appendChild(feed);
      cur.subs.set(e.toolId, { det, feed, done: false, steps: 0, at: ts || Date.now(), label: det.dataset.label || "" });
      det.addEventListener("toggle", () => det.open && pollSub(e.toolId, true));
    }
  }
  if (!reused) ev.appendChild(div);
  if (e.k === "assistant") shelf.cards(cur, e.text, div);      // named in words: a command of a sub-agent, or one in the background, leaves no output here
}

// ───────────── changes (files this session edited, with diffs) ─────────────
async function loadChanges() {
  const el = $("#changes"); const ctx = cur;
  if (!el.dataset.loaded) el.innerHTML = `<div class="empty">${t("loading…")}</div>`;
  let d; try { d = await api(`${nb(cur.node)}/api/changes?session=${encodeURIComponent(cur.sessionId)}`); } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (ctx !== cur) return;
  const open = new Set([...el.querySelectorAll("details.file[open]")].map((x) => x.dataset.p));
  el.dataset.loaded = "1";
  const totA = d.files.reduce((s, f) => s + f.add, 0), totD = d.files.reduce((s, f) => s + f.del, 0);
  el.innerHTML = `<div class="chg-head"><span>${t("{n} file(s) edited by this session", { n: d.files.length })}</span><span class="add">+${totA}</span><span class="del">−${totD}</span><span class="spacer"></span><span>${t("diff vs HEAD, current disk state")}</span><button id="chgRefresh">⟳</button></div>` +
    (d.files.length ? "" : `<div class="empty">${t("This session hasn't edited any files.")}</div>`) +
    (() => {
      const fileHtml = (f) => `<details class="file" data-p="${esc(f.path)}" ${open.has(f.path) ? "open" : ""}><summary>
      <span class="stat ${esc(f.status)}">${esc(f.status)}</span><span class="p" title="${esc(f.path)}">${pathHtml(f.rel)}</span>
      ${f.repo ? `<span class="stat">${esc(f.repo)}</span>` : ""}<span class="add">+${f.add}</span><span class="del">−${f.del}</span><span class="stat">${ago(f.last)}</span></summary>
      ${f.diff ? diffHtml(f.diff) : `<div class="empty" style="padding:4px 10px 8px">${f.status === "clean" ? t("no uncommitted changes (already committed or reverted)") : t("no diff available")}</div>`}</details>`;
      const chg = d.files.filter((f) => f.status !== "clean"), same = d.files.filter((f) => f.status === "clean");
      return chg.map(fileHtml).join("") + (same.length ? `<details class="unchanged" ${el.querySelector("details.unchanged[open]") ? "open" : ""}><summary>${t("{n} unchanged (already committed or reverted)", { n: same.length })}</summary>${same.map(fileHtml).join("")}</details>` : "");
    })();
  $("#chgRefresh").onclick = loadChanges;
}
function diffHtml(diff) {
  return `<div class="diff">${diff.split("\n").map((l) => {
    const c = l.startsWith("@@") ? "h" : l.startsWith("+++") || l.startsWith("---") || l.startsWith("diff ") || l.startsWith("index ") ? "m" : l.startsWith("+") ? "a" : l.startsWith("-") ? "r" : "";
    return `<div class="${c}">${esc(l) || " "}</div>`;
  }).join("")}</div>`;
}

// ───────────── terminal (shared PTY over WebSocket) ─────────────
function openTerm() {
  const term = new Terminal({
    fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', fontSize: wide() ? 13 : 11, cursorBlink: true,
    scrollback: 10000, allowProposedApi: true, macOptionIsMeta: true,
    theme: { background: "#0b0d11", foreground: "#e6e8ee", cursor: "#d97757", selectionBackground: "#33415580" },
  });
  const fit = new FitAddon(); term.loadAddon(fit); term.loadAddon(new WebLinksAddon((e, uri) => { if (viewer.openLink(uri)) return; const w = window.open(); if (w) { try { w.opener = null; } catch {} w.location.href = uri; } }));
  term.open($("#xterm"));
  // Let the page's own shortcuts through even when the terminal has focus.
  term.attachCustomKeyEventHandler((e) => !(e.type === "keydown" && ((e.metaKey && e.key === "k") || (e.altKey && /^Digit[1-5]$/.test(e.code)))));
  cur.term = term; cur.fit = fit;
  term.onData((d) => sendPty({ t: "in", d }));
  const ro = new ResizeObserver(() => fitTerm()); ro.observe($("#term")); cur.ro = ro;
  connectPty(cur);
  setTimeout(() => fitTerm(true), 50);
  if (wide() && cur.tab === "term") term.focus();
}
// Finger scrolling in the terminal. A full-screen program such as Claude Code scrolls its own view and expects mouse
// wheel events; the terminal turns a real wheel into those, but a finger drag produced nothing — on a phone the
// terminal could not be scrolled at all. A vertical drag is sent as wheel steps (one per ~22 px), with a short glide
// after the finger lifts. Programs that do not ask for the mouse (a plain shell) keep the terminal's own scrollback.
{
  const el = $("#xterm"); let ty = 0, tx = 0, acc = 0, moved = false, vel = 0, lastT = 0, glide = 0;
  const STEP = 22;
  const mouseMode = () => { const m = cur?.term?.modes?.mouseTrackingMode; return !!m && m !== "none"; };
  const wheel = (steps) => {                                   // steps > 0 = towards older content
    const t = cur?.term; if (!t || !steps) return;
    const r = el.getBoundingClientRect();
    const col = Math.max(1, Math.min(t.cols, Math.floor(((tx - r.left) / r.width) * t.cols) + 1));
    const row = Math.max(1, Math.min(t.rows, Math.floor(((ty - r.top) / r.height) * t.rows) + 1));
    sendPty({ t: "in", d: `\x1b[<${steps > 0 ? 64 : 65};${col};${row}M`.repeat(Math.min(12, Math.abs(steps))) });
  };
  // Capture phase: the terminal library has its own touch handling further down; ours must see the drag first.
  el.addEventListener("touchstart", (e) => {
    cancelAnimationFrame(glide); if (e.touches.length !== 1) return;
    ty = e.touches[0].clientY; tx = e.touches[0].clientX; acc = 0; moved = false; vel = 0; lastT = e.timeStamp;
  }, { passive: true, capture: true });
  el.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 1 || !mouseMode()) return;
    // From the very first move: on iOS a drag that is not claimed at once becomes a page pan and cannot be claimed later
    // (checked on a real iPhone; Chrome's phone emulation does not show this).
    if (e.cancelable) e.preventDefault();
    const y = e.touches[0].clientY, dy = y - ty; const dt = Math.max(1, e.timeStamp - lastT);
    if (!moved && Math.abs(dy) < 8) return;                    // a tap (focus, keyboard) stays a tap
    moved = true; e.stopPropagation();                          // the library must not also act on it
    acc += dy; vel = 0.7 * vel + 0.3 * (dy / dt); ty = y; lastT = e.timeStamp;
    const steps = Math.trunc(acc / STEP); if (steps) { acc -= steps * STEP; wheel(steps); }
  }, { passive: false, capture: true });
  const end = (e) => {
    if (e.type !== "touchend" || !moved || Math.abs(vel) < 0.5) return;   // px/ms: a flick keeps going for a moment
    let v = vel * 16, carry = 0;
    const f = () => { carry += v; v *= 0.93; const steps = Math.trunc(carry / STEP); if (steps) { carry -= steps * STEP; wheel(steps); } if (Math.abs(v) > 1.5) glide = requestAnimationFrame(f); };
    glide = requestAnimationFrame(f);
  };
  el.addEventListener("touchend", end, { passive: true, capture: true });
  el.addEventListener("touchcancel", end, { passive: true, capture: true });
}
function connectPty(ctx) {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${nb(ctx.node)}/ws/pty?target=${encodeURIComponent(ctx.target)}`);
  ws.binaryType = "arraybuffer"; ctx.ptyWs = ws;
  ws.onopen = () => { ctx.retry = 0; ctx.term.reset(); fitTerm(true); };
  ws.onmessage = (m) => {
    ctx.ptyHeardAt = Date.now(); if (ctx.closing || ctx !== cur) return; // late bytes after a view switch: the terminal is already disposed
    if (typeof m.data === "string") { const d = JSON.parse(m.data); if (d.t === "blocked") { if (Date.now() - (ctx.blockedAt || 0) > 6000) { ctx.blockedAt = Date.now(); toast(t("← does nothing here: Claude's session overview is the Quarterdeck home page"), 3500); } return; } if (d.t === "exit") { ctx.term.write(`\r\n\x1b[33m${t("[process exited — reopen the session to restart it]")}\x1b[0m\r\n`); ctx.exited = true; } return; }
    ctx.term.write(new Uint8Array(m.data));
  };
  ws.onclose = () => {
    if (ctx !== cur || ctx.closing || ctx.exited) return;
    const wait = Math.min(8000, 500 * 2 ** (ctx.retry = (ctx.retry || 0) + 1));
    ctx.term.write(`\r\n\x1b[90m${t("[disconnected — reconnecting in {s}s]", { s: wait / 1000 })}\x1b[0m`);
    setTimeout(() => ctx === cur && connectPty(ctx), wait);
  };
}
function sendPty(m) { const ws = cur?.ptyWs; if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
function fitTerm(force) {
  if (!cur?.term || $("#term").hidden) return;
  // In split view the option card takes room from the terminal. If the terminal then told the program to shrink to what
  // is left, the question no longer fitted on its screen, the card (which is read off that screen) vanished, the
  // terminal grew back, the card came back … a loop, three times a second — and whatever you were typing in the card
  // was thrown away each time. So while the card shows, the terminal never asks the program for FEWER rows; it is
  // simply cut off at the bottom until the question is answered.
  let prop = null; try { prop = cur.fit.proposeDimensions(); } catch {}
  const floor = !$("#promptCard").hidden ? cur.rows || 24 : 0;
  if (prop && prop.rows < floor) { try { cur.term.resize(prop.cols, floor); } catch {} }
  else { try { cur.fit.fit(); } catch {} }
  const { cols, rows } = cur.term;
  if (force || cols !== cur.cols || rows !== cur.rows) { cur.cols = cols; cur.rows = rows; sendPty({ t: "resize", cols, rows }); }
}
// Whichever device you touch last owns the PTY size (tmux "latest client").
addEventListener("focus", () => fitTerm(true));
document.addEventListener("visibilitychange", () => { sendVisible(); if (document.visibilityState === "visible") { fitTerm(true); poll(); } });

// ───────────── key bar (touch keyboards lack Esc / Tab / arrows / ctrl) ─────────────
const KEYS = [
  ["Esc", "\x1b"], ["⇧Tab", "\x1b[Z"], ["Tab", "\t"], ["↑", "\x1b[A"], ["↓", "\x1b[B"], ["←", "\x1b[D"], ["→", "\x1b[C"],
  ["⏎", "\r"], ["1", "1"], ["2", "2"], ["3", "3"], ["^C", "\x03"], ["^D", "\x04"], ["^R", "\x12"], ["/", "/"], ["^B", "\x02"],
];
function renderKeys() {
  const k = $("#keys");
  if (!cur.target) { k.innerHTML = ""; return; }
  k.innerHTML = KEYS.map(([l], i) => `<button data-k="${i}">${esc(l)}</button>`).join("") + `<button data-redraw>${t("⟳ redraw")}</button>`;
  k.querySelectorAll("[data-k]").forEach((b) => (b.onclick = async (ev) => {
    ev.preventDefault(); const seq = KEYS[+b.dataset.k][1];
    if (cur.ptyWs?.readyState === 1) sendPty({ t: "in", d: seq });
    else await api(nb(cur.node) + "/api/keys", { target: cur.target, data: seq }).catch((e) => toast(e.message));
    if (wide()) cur.term?.focus();
  }));
  k.querySelector("[data-redraw]").onclick = () => sendPty({ t: "redraw" });
}

// ───────────── composer ─────────────
const input = $("#input");
const sendingTo = new Set();                                       // conversations (ctxKey) with a message on its way
const syncSend = () => { $("#send").disabled = (!input.value.trim() && !attach.files.length) || (!!cur && sendingTo.has(ctxKey(cur))); if (!input.value) pauser.reset(false); say.pump(); drawAskFiles(); };

// ───────────── attachments: pictures and files sent with a message ─────────────
// The file is uploaded to the session's machine (into its project folder, see the server) and the message names the
// path — Claude Code reads it from there. Photos are made smaller first: a 12-megapixel picture is slow to send over
// a phone connection and costs tokens for nothing; HEIC (iPhone) becomes JPEG, which Claude Code can read.
const attach = { files: [] };
const ATTACH_MAX = 25 * 1024 * 1024, ATTACH_COUNT = 8;
const fmtSize = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
async function shrinkImage(f) {
  const heic = /image\/hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name);
  if (!heic && !(f.type.startsWith("image/") && !/gif|svg/.test(f.type) && f.size > 3_000_000)) return f;
  const bmp = await createImageBitmap(f); const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.88));
  return blob && (heic || blob.size < f.size) ? new File([blob], f.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" }) : f;
}
async function addFiles(list) {
  const files = attach.files;                                     // of this conversation, also if another one is open when a picture has been made smaller
  for (const f0 of list) {
    if (files.length >= ATTACH_COUNT) { toast(t("At most {n} files per message", { n: ATTACH_COUNT })); break; }
    let f = f0; try { f = await shrinkImage(f0); } catch {}
    if (f.size > ATTACH_MAX) { toast(t("{name} is larger than 25 MB", { name: f.name })); continue; }
    files.push(f);
  }
  if (files === attach.files) renderAttach();
}
function renderAttach() {
  const el = $("#attachRow"); el.hidden = !attach.files.length;
  el.innerHTML = attach.files.map((f, i) => `<span class="achip"><span class="an">${esc(f.name)}</span><span class="as">${fmtSize(f.size)}</span><button type="button" data-ax="${i}" aria-label="${t("Remove")}">×</button></span>`).join("");
  el.querySelectorAll("[data-ax]").forEach((b) => (b.onclick = () => { attach.files.splice(+b.dataset.ax, 1); renderAttach(); }));
  syncSend();
}
async function uploadAttachments(ctx, files, here) {
  const where = ctx.kind === "transcript" ? `session=${encodeURIComponent(ctx.id)}` : `target=${encodeURIComponent(ctx.target)}`;
  const paths = []; let asked = false;
  for (let i = 0; i < files.length; i++) {
    const f = files[i]; if (here()) $("#send").textContent = `${i + 1}/${files.length}…`;
    const r = await fetch(`${nb(ctx.node)}/api/upload?${where}&name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: f });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || r.statusText);
    paths.push(d.path); if (!d.inProject) asked = true;
  }
  if (asked) toast(t("Saved outside the project folder: Claude will ask before reading it"));
  return paths;
}
$("#attach").onclick = () => $("#file").click();
$("#file").addEventListener("change", (e) => { const fs = [...e.target.files]; e.target.value = ""; addFiles(fs); });
$("#session").addEventListener("dragover", (e) => { if (e.dataTransfer?.types?.includes("Files")) e.preventDefault(); });
$("#session").addEventListener("drop", (e) => { const fs = [...(e.dataTransfer?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
input.addEventListener("input", syncSend);
input.addEventListener("paste", (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });   // a screenshot from the clipboard
input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, innerHeight * 0.4) + "px"; });
input.addEventListener("keydown", (e) => {
  if (e.isComposing || e.keyCode === 229) return; // IME candidate selection
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey || (wide() && !e.shiftKey))) { e.preventDefault(); $("#composer").requestSubmit(); }
});
// A message is for the conversation it was written in, however long its files take and whatever is open by then. It leaves the box
// when Send is pressed, so that the next one can be written.
const RESUME_ASK = () => t("Resume this conversation as a background session? (If it is still open in a terminal, Claude starts a copy.)");
const ctxKey = (c) => `${c.kind}|${c.node || ""}|${c.id}`;
// The box belongs to the conversation that is open. What is in it is put away when another one is opened, and is there again on coming back.
const drafts = new Map();
const setBox = (text, files) => { input.value = text; pauser.reset(!!text); attach.files = files; input.style.height = "auto"; if (text) input.style.height = Math.min(input.scrollHeight, innerHeight * 0.4) + "px"; renderAttach(); };
const putAway = () => { drafts.set(ctxKey(cur), { text: input.value, files: attach.files }); setBox("", []); };
const openDraft = () => { const d = drafts.get(ctxKey(cur)); setBox(d?.text || "", d?.files || []); $("#send").textContent = t("Send"); };
/** A message that was not sent goes back into its own conversation's box, before what has been written there since. */
function putBack(key, text, files) {
  const open = !!cur && ctxKey(cur) === key, d = open ? { text: input.value, files: attach.files } : drafts.get(key) || { text: "", files: [] };
  d.files.unshift(...files); d.text = [text, d.text].filter((x) => x.trim()).join("\n\n"); if (open) setBox(d.text, d.files); else drafts.set(key, d);
}
/** Sends a text to a conversation, the one way for everything the user says there: through the server, which looks at the session's screen first. `text`: may have to be made first. `back`: what becomes of it when it was not sent. */
async function sendTo(ctx, { shown, text: make, profile, back, clear }) {
  const key = ctxKey(ctx), here = () => !!cur && ctxKey(cur) === key; let pend = null; sendingTo.add(key); syncSend();
  try {
    const text = await make(here);
    if (ctx.kind === "transcript") await resume(ctx, text, profile);
    else if (ctx.kind === "codex" && !ctx.target) await codexResume(ctx, text);
    else {   // always through the server: it checks that the Enter after the paste was taken, and repeats it if not
      // The "sending…" bubble goes up BEFORE the call: the server answers only after it has checked the terminal
      // (0.7 s and more), and by then the transcript has often delivered the message already — a bubble added
      // afterwards found nothing left to be confirmed by and stayed next to the real one.
      const bubble = ctx === cur && (ctx.kind === "job" || ctx.kind === "codex") && !$("#chat").hidden && text.trim();
      if (bubble) { pend = addPending(text); ctx.workSince = ctx.awaitingSince = Date.now(); ctx.sawBusy = false; renderActivity(); }
      const r = await api(nb(ctx.node) + "/api/send", { target: ctx.target, text, shown, ...(clear ? { clear } : {}) });
      if (r.stuck) { pend?.remove(); pend = null; ctx.awaitingSince = null; toast(`${here() ? "" : ctx.title + ": "}${t("Pasted into the terminal but not submitted — open the Terminal view and press ⏎")}`, 8000); }
      else if (!here()) toast(t("Sent to {n}", { n: ctx.title }), 6000, { href: ctx.href, kind: "done" });
      else if (!bubble) toast(t("sent"));
      pend = null;
    }
  } catch (err) {
    if (pend) { pend.remove(); ctx.awaitingSince = null; if (ctx === cur) renderActivity(); }
    back(); const why = err.changed ? t("not sent: it has started to ask something") : err.message;
    toast(here() ? why : `${ctx.title}: ${t("your message was not sent")} (${why})`, here() ? 8000 : 15_000, here() ? {} : { href: ctx.href });
  } finally { sendingTo.delete(key); if (here()) $("#send").textContent = t("Send"); syncSend(); }
}
$("#composer").onsubmit = async (e) => {
  e.preventDefault(); const ctx = cur, typed = input.value;
  if (!ctx || (!typed.trim() && !attach.files.length)) return; // empty Send must not press Enter in the session — ⏎ on the key bar does that
  const key = ctxKey(ctx); if (sendingTo.has(key)) return;
  if (ctx.kind === "transcript" && !confirm(RESUME_ASK())) return;
  const profile = $("#resumeProfile")?.value || "default", card = $("#promptCard").hidden ? null : ctx.promptQ, shown = shownAs(card?.menu, 0, newToken());      // the question on the screen, or that there was none
  const files = attach.files.splice(0); input.value = ""; input.style.height = "auto"; renderAttach();
  await sendTo(ctx, { shown, profile, back: () => putBack(key, typed, files), text: async (here) => {
    if (!files.length) return typed; const paths = await uploadAttachments(ctx, files, here);
    return `${typed.trim()}${typed.trim() ? "\n\n" : ""}${paths.length > 1 ? "Attached files:" : "Attached file:"}\n${paths.join("\n")}`;
  } });
};

// ───────────── files to look at ─────────────
// What the session shows (`qd show`) and can still be opened, in one line above the message box; a tap opens the same cards that stand in the conversation. The
// number comes from the listing, as everywhere else, so it is there in the Terminal view too, and not for a machine that is offline.
function drawShelf() {
  const el = $("#shelfStrip"), ids = cur && cur.tab !== "changes" ? shownBy(data.shelves, cur.node, cur.sessionId).filter((id) => !shelf.over(cur, id)) : [], was = el.offsetHeight;
  if (el._for !== cur) { el._for = cur; el.replaceChildren(); el._cards = new Map(); }
  el.hidden = !ids.length; if (ids.length) {
    if (!el.firstChild) { el.innerHTML = `<button type="button" class="sh-head"></button><div class="sh-list"></div>`; el.querySelector(".sh-head").onclick = () => { el._for.shelfOpen = !el._for.shelfOpen; drawShelf(); }; }
    const head = el.querySelector(".sh-head"), list = el.querySelector(".sh-list"), open = !!cur.shelfOpen, text = `${open ? "▾" : "▸"} ${t("Files to look at · {n}", { n: ids.length })}`;
    if (head.textContent !== text) head.textContent = text; head.setAttribute("aria-expanded", open); list.hidden = !open;
    for (const [id, c] of el._cards) if (!open || !ids.includes(id)) { shelf.drop(cur, id, c); el._cards.delete(id); }
    if (open) for (const id of ids) if (!el._cards.has(id)) { const c = shelf.card(cur, id); el._cards.set(id, c); list.append(c); }
  } else { for (const [id, c] of el._cards) shelf.drop(cur, id, c); el._cards.clear(); }
  if (el.offsetHeight !== was && following()) $("#chat").scrollTop = $("#chat").scrollHeight;
}
setInterval(drawShelf, 10_000);      // one runs out

// "Show me the files": a session that has never heard of `qd show` is told how, with the command of its own machine, and asked to do it.
const askFilesText = () => {
  const d = !cur ? null : cur.node ? (nodeOf(cur.node)?.online ? nodeOf(cur.node).data : null) : data, qd = d?.shelf && d.machine?.qd; if (!qd) return "";
  return t("Show me the files you want me to look at. Choose them yourself: what you have made or found in this conversation that I should see. For each one, run this command exactly as written, with the path of the file between the single quotes:\n\n{qd} show 'FILE'\n\nEach file then appears in this conversation with a button to open it. It takes pictures (PNG, JPEG, WebP), PDF, plain text (.txt, .log) and Markdown (.md), up to 10 MB. If it refuses a file, name it with its path and say that it cannot be shown here. Say in your message what you have shown. If there is nothing for me to look at, just say so.", { qd });
};
/** Is a dialog open in this conversation, as far as the page knows? The server looks again before it types anything. */
function dialogHere() {
  if (cur.promptWant || !$("#promptCard").hidden || codexAsks()) return true;
  const j = cur.kind === "job" && findJob(cur.id, cur.node); return !!j && jobState(j) === "blocked" && !waitsInWords(j);
}
const canAskFiles = () => !!cur && (cur.kind === "job" ? !!findJob(cur.id, cur.node) : cur.kind === "codex" && (data.codex || []).some((c) => c.id === cur.id && (c.node || "") === (cur.node || ""))) && !dialogHere() && !!askFilesText();
function drawAskFiles() {
  const b = $("#askFiles"), on = canAskFiles(); b.hidden = !on; if (!on) return; b.disabled = sendingTo.has(ctxKey(cur));
  const title = `${t("Show me the files")}\n\n${t("Sends this to the session:")}\n${askFilesText()}`; if (b.title !== title) b.title = title; b.ariaLabel = t("Show me the files");
}
new MutationObserver(drawAskFiles).observe($("#promptCard"), { attributes: true, attributeFilter: ["hidden"] });
$("#askFiles").onclick = () => {
  if (!canAskFiles() || sendingTo.has(ctxKey(cur))) return drawAskFiles(); const text = askFilesText();
  sendTo(cur, { shown: shownAs(null, 0, newToken()), text: () => text, back: () => {}, clear: true });      // what is in the message box stays there; `clear`: and what is in the terminal's
};

// ───────────── voice mode (per device, off by default) ─────────────
// Finished messages of the conversation in front are read as they arrive, and so is a question. What is read when, and when a dictated
// message goes out, is decided in voice.js; here are the device's voice, the events and the bar above the message box.
function voiceOn() { return store.get("voice") === "1" && canSpeak(); }
const voiceHere = () => voiceOn() && !!cur?.has?.chat;
const chatInFront = () => !!cur && !$("#chat").hidden && document.visibilityState === "visible";
function voiceText(el) { return spoken(speakableText(el, (tag) => (tag === "PRE" ? CODE : TABLE)), getLang() === "zh"); }
let spokenParts = [];                                              // kept: a browser may drop an utterance nobody holds, and its "end" with it
const say = reader({
  speak(text, on) {
    const zh = isZh(text, getLang() === "zh"), parts = pieces(text); let last;
    spokenParts = parts.map((p) => { const u = (last = new SpeechSynthesisUtterance(p)); u.lang = zh ? "zh-CN" : "en-US"; u.rate = 1.05; u.onstart = on.start; u.onerror = (e) => (/^(interrupted|canceled)$/.test(e.error) ? u === last && on.end() : on.fail(e.error)); return u; });
    last.onend = on.end; spokenParts.forEach((u) => speechSynthesis.speak(u));
  },
  cancel: () => speechSynthesis.cancel(),
  idle: () => !speechSynthesis.speaking && !speechSynthesis.pending,
  hold: () => document.activeElement === input && !!input.value.trim(),
  changed: () => drawVoice(),
});
const codexAsks = () => { const c = cur?.codex && (data.codex || []).find((x) => x.id === cur.id && (x.node || "") === (cur.node || "")), s = c && cxTmux(c); return !!s && !!tmuxNeeds(s); };
const pauser = pauseSend({
  active: () => voiceHere() && store.get("voiceSend") === "1" && !$("#composer").hidden,
  // An answer to a question is never sent by itself. Behind the terminal the page does not hear of questions, and Codex asks only there.
  blocked: () => !!cur?.promptWant || !$("#promptCard").hidden || $("#chat").hidden || codexAsks(),
  visible: () => document.visibilityState === "visible",
  busy: () => $("#send").disabled,
  fire: () => $("#send").click(),
  changed: () => drawVoice(),
});
/** The messages of a batch that are new and in front of the user. Those that came while the page was hidden are not read afterwards. */
function voiceEvents(ctx, d) {
  const fresh = !d.initial ? d.evs : ctx.voiceAway ? [] : newSince(d.evs, ctx.voiceLast), known = d.evs.findLast((e) => e.id); if (known) ctx.voiceLast = known.id;
  if (document.visibilityState === "visible") ctx.voiceAway = false;
  if (!voiceHere() || !chatInFront()) return;
  for (const e of fresh) if (e.k === "assistant") { const el = document.createElement("div"); el.innerHTML = md(e.text); say.add(voiceText(el)); }
}
/** The question on the choice card, or that there is none. */
function voiceAsk() {
  const q = !$("#promptCard").hidden && cur?.promptWant && cur.promptQ; if (!voiceHere() || !chatInFront()) return;
  say.ask(q ? (q.menu.sure === false ? `?${q.menu.title.replace(/\d/g, "")}` : menuSig(q.menu)) : "", q ? askText(q.menu, q.menu.input, getLang() === "zh") : "");
}
function setVoice(on) {
  store.set("voice", on ? "1" : "0"); say.stop(); say.ask(""); pauser.clear();
  if (on) {                                                         // said within the tap: from then on an iPhone lets the page speak
    if (speechSynthesis.speaking) speechSynthesis.cancel();        // the button's reading
    say.retry(t("Voice mode is on")); voiceAsk(); if (dictationOf(navigator) === "ios") toast(t("If you hear nothing, check silent mode and the volume"), 6000);
  }
  refreshMeta(); drawVoice();
}
const voiceRow = () => (canSpeak() ? `<div class="mm-row mm-notify"><span>${t("Voice mode")}:</span>${[["1", t("on")], ["0", t("off")]].map(([k, l]) => `<button data-voice="${k}" class="${voiceOn() === (k === "1") ? "on" : ""}">${l}</button>`).join("")}</div>` : "");
const voiceBtn = () => (canSpeak() && !voiceOn() ? `<button data-voice="1">${t("Voice mode")}</button>` : "");
$("#meta").addEventListener("click", (e) => { const b = e.target.closest("[data-voice]"); if (b && voiceOn() !== (b.dataset.voice === "1")) setVoice(b.dataset.voice === "1"); });
const DICTATE = () => ({ mac: t("To dictate: press Fn (🌐) twice, or the microphone key"), ios: t("To dictate: tap the microphone on the keyboard"), windows: t("To dictate: press Win + H"), android: t("To dictate: tap the microphone on the keyboard") }[dictationOf(navigator)] || "");
function drawVoice() {
  const el = $("#voiceBar"), s = say.state, on = voiceHere() && cur.tab !== "changes"; el.hidden = !on;
  { const b = $("#speak"), r = voiceOn() && s.reading; if (r !== !!b._voice) { b._voice = r; b.classList.toggle("on", r); b.textContent = r ? "■" : "🔊"; } }
  if (!on) { el._html = el.innerHTML = ""; return; }
  const status = [s.heard ? t("Reading…") : s.waiting ? t("Reads on when you have finished writing") : t("Voice mode is on"), s.skipped ? t("{n} earlier skipped", { n: s.skipped }) : ""].filter(Boolean).join(" · ");
  const hint = store.get("voiceHint") === "0" ? "" : DICTATE(), auto = store.get("voiceSend") === "1";
  const html = `<div class="vb-row">${pauser.left ? `<b class="vb-status vb-count" role="alert">${t("Sending in {n}…", { n: pauser.left })}</b><button type="button" data-vb="cancel">${t("Cancel")}</button>`
    : `<span class="vb-status" role="status">${status}</span>${s.reading ? `<button type="button" data-vb="stop">${t("Stop reading")}</button>` : ""}<button type="button" data-vb="auto" aria-pressed="${auto}">${auto ? "☑" : "☐"} ${t("Send after a pause")}</button>`}<button type="button" class="vb-x" data-vb="off" aria-label="${t("Turn voice mode off")}" title="${t("Turn voice mode off")}">×</button></div>
    ${s.refused ? `<div class="vb-line vb-refused" role="alert"><span>${s.refused === "silent" || s.refused === "not-allowed" ? t("The browser did not let the page speak. It has to be started by a tap:") : t("The device's voice did not work ({why}).", { why: esc(s.refused) })}</span><button type="button" data-vb="read">${t("Read it now")}</button></div>` : ""}
    ${hint ? `<div class="vb-line vb-hint"><span>${hint}</span><button type="button" class="vb-x" data-vb="hint" aria-label="${t("Do not show this again")}" title="${t("Do not show this again")}">×</button></div>` : ""}`;
  if (el._html !== html) { el._html = html; el.innerHTML = html; }
}
$("#voiceBar").addEventListener("mousedown", (e) => e.preventDefault());       // the message box keeps the focus, and a phone its keyboard
$("#voiceBar").addEventListener("click", (e) => {
  const b = e.target.closest("[data-vb]")?.dataset.vb;
  if (b === "stop") say.stop(); else if (b === "read") say.retry(); else if (b === "off") setVoice(false); else if (b === "cancel") pauser.cancel();
  else if (b === "auto") { store.set("voiceSend", store.get("voiceSend") === "1" ? "0" : "1"); pauser.clear(); } else if (b === "hint") store.set("voiceHint", "0");
  drawVoice();
});
const isModifier = (e) => /^(Shift|Control|Alt|Meta|Fn|FnLock|CapsLock)$/.test(e.key);
document.addEventListener("keydown", (e) => { pauser.cancel(isModifier(e)); if (!isModifier(e) && !e.metaKey && !e.ctrlKey && e.target.matches?.("input, textarea")) say.typing(); }, true);
document.addEventListener("pointerdown", () => pauser.cancel(), true);
document.addEventListener("input", (e) => {                        // before the box's own listeners
  if (e.target === input) pauser.input(e.inputType, input.value, voiceOn() && (say.state.reading || Date.now() - say.state.endedAt < 1000));
  say.typing();
}, true);
input.addEventListener("keydown", (e) => pauser.keydown(isModifier(e))); input.addEventListener("keyup", () => pauser.keyup());
input.addEventListener("compositionstart", () => pauser.composing(true)); input.addEventListener("compositionend", () => pauser.composing(false));
input.addEventListener("blur", () => setTimeout(() => say.pump()));
const voiceHide = () => { if (cur) cur.voiceAway = true; say.stop(); pauser.hide(); };
document.addEventListener("visibilitychange", () => (document.visibilityState === "hidden" ? voiceHide() : (voiceAsk(), pauser.show()))); addEventListener("pagehide", voiceHide);

// A Codex session that is not open anywhere: `codex resume <id>` in a new tmux session on its machine.
async function codexResume(ctx, prompt) {
  const r = await api(nb(ctx.node) + "/api/codex/start", { resume: ctx.id, prompt });
  toast(ctx === cur ? t("Codex is starting in a terminal") : t("Sent to {n}", { n: ctx.title }), 4000); await poll();
  if (ctx === cur && r.tmux) { go(); if (prompt && cur) { cur.workSince = cur.awaitingSince = Date.now(); renderActivity(); } }
}
async function resume(ctx, prompt, profile) {
  const r = await api(nb(ctx.node) + "/api/resume", { sessionId: ctx.id, prompt, profile });
  toast(ctx === cur ? r.out.split("\n")[0] || t("resumed") : t("Sent to {n}", { n: ctx.title }), 4000);
  await poll();
  if (r.id && ctx === cur) location.hash = hrefOf("job", r.id, ctx.node);
}

// ───────────── menus in Chat view (AskUserQuestion, permission prompts) ─────────────
// The server mirrors the TUI screen; when it shows a numbered menu, render it as buttons.
async function pollPrompt() {
  const ctx = cur; if (!ctx?.target || ctx.promptBusy) return;
  ctx.promptBusy = true;
  try {
    const n = ctx.asked = (ctx.asked || 0) + 1, d = await api(nb(ctx.node) + "/api/prompt", { target: ctx.target });
    if (ctx === cur && (d.menu || !ctx.menuPushed) && newest(ctx, n)) renderPrompt(d.menu);   // once the stream delivers menus, "none" comes from the stream only
  } catch {} finally { ctx.promptBusy = false; }
}
/** Looks at the session's screen are numbered as they are asked for (a frame of the stream: as it arrives): one that comes in after a later one was shown is out of date. */
const newest = (ctx, n) => { if (n < (ctx.askedShown || 0)) return false; ctx.askedShown = n; return true; };
/** What is asked right now, read again and shown whatever the card showed: a question that is gone takes its card with it at once. */
async function readPrompt(ctx) {
  const n = ctx.asked = (ctx.asked || 0) + 1; let m; try { m = (await api(nb(ctx.node) + "/api/prompt", { target: ctx.target })).menu || null; } catch { if (ctx === cur) setTimeout(() => ctx === cur && readPrompt(ctx), 3000); return n < (ctx.askedShown || 0) ? ctx.promptWant || null : undefined; }      // something newer has been shown meanwhile: that is known
  if (ctx !== cur || $("#chat").hidden) return m; if (!newest(ctx, n)) return ctx.promptWant || null;
  renderPrompt(m, true); if (!m) setTimeout(pollPrompt, 800);                 // the screen may just have been in the middle of a repaint
  return m;
}
// How far the session's record has come: with it, a question that reads like the last one is still told apart from it.
async function recordOf(ctx) {
  try { const d = await api(nb(ctx.node) + "/api/sessions"); return activity(ctx.kind === "job" ? d.jobs.find((j) => j.id === ctx.id) : ctx.kind === "codex" ? (d.codex || []).find((c) => c.id === ctx.id) : null); } catch { return 0; }
}
// The keys of one answer on the choice card. They belong to the session and the question the card showed (`q`) when the first was
// pressed. A step: { key: (menu) => the key, or "" for none, n: (menu) => what it is pressed on (pickOf), need: (menu) => can it be pressed now, wait }.
// The first goes out for the screen as it was shown. The next ones find a screen that the one before has changed: it is read again, must
// be the same question (goesOn) in the state that the key needs, and the key goes out for that screen. Returns false, having said so, when it had to stop.
// For Enter a step has the `answer` that the user confirmed (answerOf): never taken from the screen as it has become since.
const K_ENTER = "\r";
async function answerKeys(ctx, q, steps) {
  let n = 0;
  const stop = async (why, changed) => {
    if (ctx === cur) { ctx.promptSig = ""; q.over = true; if (changed) { const m = await readPrompt(ctx); if (m === undefined && ctx === cur && ctx.promptQ?.token === q.token) $("#promptCard").hidden = true; if (m === null) why = t("That question is no longer open"); else if (m && menuSig(m) !== menuSig(q.menu)) why = t("That question is gone, another one is open now"); } }
    toast(`${ctx.title}: ${n ? t("stopped halfway — look at the question there") : t("your answer was not sent")}. ${why}`, 10_000, ctx === cur ? {} : { href: ctx.href }); return false;
  };
  if (!signed(q.menu)) return stop(t("That machine runs an older Quarterdeck, which cannot tell its questions apart — answer in the Terminal view, or update it"));
  const read = async () => (await api(nb(ctx.node) + "/api/prompt", { target: ctx.target })).menu;
  let m = q.menu;
  for (const { key, n: on, need = () => true, answer, wait } of steps) {
    if (ctx !== cur) return stop(t("You had left the conversation"));
    try { for (let i = 0; n && i < 8; i++) { m = await read(); if (goesOn(q.menu, m) && need(m)) break; await new Promise((r) => setTimeout(r, 120)); } } catch (e) { return stop(e.message); }
    if (n ? !goesOn(q.menu, m) || !need(m) : !need(m)) return stop(t("The question changed"), true);
    const data = key(m); if (!data) continue;
    const shown = shownAs(m, ctx.kind === "job" ? await q.act : 0, q.token, on?.(m), data === K_ENTER ? answer : undefined);
    if (!checksShown(ctx.node)) return stop(t("That machine runs an older Quarterdeck, which cannot tell its questions apart — answer in the Terminal view, or update it"));
    if (ctx !== cur) return stop(t("You had left the conversation"));
    try { await api(nb(ctx.node) + "/api/keys", { target: ctx.target, data, shown }); } catch (e) { return stop(e.changed ? t("The question changed") : e.message, e.changed); }
    n++; if (wait) await new Promise((r) => setTimeout(r, wait));
  }
  setTimeout(pollPrompt, 400); setTimeout(pollPrompt, 1200); return true;
}
/** The countdown of a question that Claude Code settles by itself. It changes every second: written into its place, never a reason to draw anew. */
const autoText = (m) => (!m?.auto ? "" : t(m.auto.what === "block" ? "Without an answer Claude Code blocks this in {t}" : "Without an answer Claude Code goes on in {t}", { t: m.auto.left }));
const showAuto = (el, m) => { if (el && el.textContent !== autoText(m)) el.textContent = autoText(m); };
/** `sure`: just read for this purpose, not a frame of the stream that a repaint may have emptied. */
function renderPrompt(m, sure) {
  const el = $("#promptCard");
  if (m && !cur.promptWant && cur.promptQ) { cur.promptQ.act = recordOf(cur); cur.promptQ.token = newToken(); }      // it was gone and one that reads the same is there
  cur.promptWant = m || null;
  if (!m) {
    // A menu that is gone for a moment (the program repaints its screen, e.g. after a resize) must not tear the card
    // down: wait, and take it away only if it is still gone.
    if (el.hidden) { cur.promptSig = ""; clearTimeout(cur.promptGone); return; }
    const ctx = cur, gone = () => { if (ctx === cur && !ctx.promptWant) { ctx.promptSig = ""; ctx.promptMenu = null; el.hidden = true; el.innerHTML = ""; voiceAsk(); fitTerm(); } };
    clearTimeout(ctx.promptGone); if (sure) gone(); else ctx.promptGone = setTimeout(gone, 900);
    return;
  }
  clearTimeout(cur.promptGone);
  showAuto(el.querySelector("[data-auto]"), m);
  // Not read with certainty: its text as it is, and no button of any kind. A countdown in it may run: only the text is written anew.
  if (m.sure === false) {
    const same = !el.hidden && cur.promptMenu?.sure === false && el.querySelector(".pc-title"); cur.promptMenu = m; cur.promptSig = "";
    cur.promptQ = { menu: m, act: 0, token: newToken() }; if (same) { if (same.textContent !== m.title) same.textContent = m.title; voiceAsk(); return; }
    el.hidden = false; el.innerHTML = `<div class="pc-head"><span class="chip blocked">${t("waiting for your choice")}</span></div><div class="pc-title raw">${esc(m.title)}</div>
      <div class="pc-foot"><span>${t("This question cannot be read with certainty here — answer it in the Terminal view.")}</span><button type="button" class="primary" data-term>${t("Terminal")}</button></div>`;
    const say = el.querySelector(".pc-title"); say.scrollTop = say.scrollHeight; el.querySelector("[data-term]").onclick = () => setTab("term"); voiceAsk(); fitTerm(); return;
  }
  const sig = JSON.stringify({ ...m, auto: null });
  if (sig === cur.promptSig && !el.hidden) return; cur.promptSig = sig;
  const before = cur.promptMenu; cur.promptMenu = m;            // the handlers below always read the latest menu
  // Someone is typing in the card's text field and it is still the same question: do not rebuild the card under their
  // fingers (that drops the focus, the keyboard and an input method's half-typed word) — only update the marks.
  if (!el.hidden && before && cur.promptQ && menuSig(before) === menuSig(m) && document.activeElement?.classList?.contains("pc-text")) {
    cur.promptQ.menu = m;                                          // the cursor may have moved: Enter is for the row it is on
    for (const o of m.options) {
      const row = el.querySelector(`.pc-opt[data-n="${o.n}"]`); if (!row) continue;
      row.classList.toggle("sel", !!o.selected); row.classList.toggle("on", !!o.checked);
      const mark = row.querySelector(".box"); if (mark) mark.textContent = o.checked ? "☑" : "☐";
    }
    return;
  }
  el.hidden = false;
  // Tab bar ("← ☒ Color ☐ Toppings ✔ Submit →") → readable steps: answered ones get a check mark.
  // Both header styles: "☒ Size  ☐ Toppings  ✔ Submit" (mark first) and "Ask  Size ✔   Toppings   Submit" (mark after).
  const steps = m.tabs ? m.tabs.replace(/[←→]/g, "").replace(/^Ask\s{2,}/, "").trim().split(/\s{2,}/).filter(Boolean).map((t) => {
    const done = /^[☒☑]/.test(t) || /\s[✔✓]$/.test(t), label = t.replace(/^[☐☑☒✔✓]\s*/, "").replace(/\s[✔✓]$/, "");
    return `<span class="pc-step ${done ? "done" : ""}">${done ? "✓ " : ""}${esc(label)}</span>`;
  }).join('<span class="pc-sep">›</span>') : "";
  // Next/Back = Tab / Shift-Tab: moves between questions and to the "Review your answers" page.
  const K = { up: "\x1b[A", down: "\x1b[B", enter: "\r", esc: "\x1b", next: "\t", back: "\x1b[Z" };
  // The "type your own answer" option, where the screen itself says that it is one. With text in it and the cursor elsewhere it is a row
  // without a button: nothing on the screen tells it from an option.
  const inputN = m.input ?? null;
  // What was being typed stays with its question, also when the window's width wraps it in other places.
  const words = String(m.title).replace(/\s+/g, ""); if (cur.promptWords !== words) { if (cur.promptWords !== undefined) cur.promptDraft = ""; cur.promptWords = words; }
  const ctx = cur, same = ctx.promptQ && !ctx.promptQ.over && menuSig(ctx.promptQ.menu) === menuSig(m) ? ctx.promptQ : null;
  const q = (ctx.promptQ = { menu: m, act: same ? same.act : recordOf(ctx), token: same ? same.token : newToken() });      // what this card shows; redrawn (a tick) it is still the same question
  voiceAsk();
  const inLabel = m.options.find((o) => o.n === inputN)?.label || "";
  const typedNow = m.field ? inLabel : "";      // what the terminal already holds in that field
  const hadFocus = document.activeElement?.classList?.contains("pc-text");
  const review = m.options.some((o) => /^Submit answers/i.test(o.label));
  // One multi-select question on its own: there is no next question — "Next" (Tab) only moved the cursor to the Submit
  // row and then did nothing. It gets one button that submits: Tab to that row (unless already there), then Enter.
  const lone = m.multiSelect && !m.hasTabs;
  const hint = t(review ? "Check the answers, then tap “Submit answers”" : lone ? "Tick as many as you like, then tap Submit" : m.multiSelect ? "Tick as many as you like, then tap Next ›" : m.hasTabs ? "Pick one — it moves to the next question" : ""), still = m.typing ? t("The cursor is in the text field there: write your answer below, or leave the field with ↑ to choose.") + (m.field && cur.promptDraft && m.field !== cur.promptDraft.replace(/\s+/g, "") ? " " + t("In the field there now: {x}", { x: m.options.find((o) => o.n === m.input)?.label || "" }) : "") : "";
  // Back/Next sit in the header so they stay visible on a phone without scrolling the card.
  const nav = lone ? `<span class="pc-nav"><button data-submit class="primary">${t("Submit ✓")}</button></span>`
    : m.hasTabs || m.multiSelect ? `<span class="pc-nav"><button data-k="back">${t("‹ Back")}</button>${review ? "" : `<button data-k="next" class="primary">${t("Next ›")}</button>`}</span>` : "";
  // (Arrows only where they lead to something a tap does not. With the cursor off "Yes", a permission question no longer says whether numbers choose.)
  el.innerHTML = `<div class="pc-head"><span class="chip blocked">${t("waiting for your choice")}</span>${steps ? `<span class="pc-tabs">${steps}</span>` : ""}${nav}</div>
    ${titleHtml(m, "pc-title")}
    <div class="q-auto" data-auto>${esc(autoText(m))}</div>
    ${still || hint ? `<div class="pc-hint">${esc(still || hint)}</div>` : ""}
    <div class="pc-opts">${m.options.map((o) => {
      const mark = o.checked !== null ? `<span class="box">${o.checked ? "☑" : "☐"}</span>` : `<b>${o.n}.</b>`;
      const cls = `pc-opt ${o.selected ? "sel" : ""} ${o.checked !== null ? "cb" : ""} ${o.checked ? "on" : ""}`;
      if (o.n === inputN) return `<div class="${cls} pc-input" data-n="${o.n}">${mark}<input type="text" class="pc-text" enterkeyhint="send" autocapitalize="off" placeholder="${t("Type your own answer…")}"><button type="button" class="primary pc-send">${t("Send")}</button></div>`;
      if (m.typing || o.kind === "filled") return `<div class="${cls} pc-still" data-n="${o.n}">${mark} ${esc(o.label)}${o.desc ? `<small>${esc(o.desc)}</small>` : ""}</div>`;
      return `<button class="${cls}" data-n="${o.n}">${mark} ${esc(o.label)}${o.desc ? `<small>${esc(o.desc)}</small>` : ""}</button>`;
    }).join("")}</div>
    <div class="pc-foot">${m.typing || m.multiSelect ? '<button data-k="up">↑</button><button data-k="down">↓</button>' : ""}<button data-k="enter">${t("⏎ Enter")}</button><button data-k="esc">Esc</button></div>`;
  const at = (m) => m.options.find((o) => o.selected)?.n ?? 0, M = () => (ctx === cur && ctx.promptMenu) || m, enter = () => ({ key: () => K.enter, n: at, answer: answerOf(M()) });                    // Enter is for the row that has the cursor, and hands in what the card shows
  el.querySelectorAll("button.pc-opt").forEach((b) => (b.onclick = async () => {
    b.classList.add("sending"); const n = +b.dataset.n; await answerKeys(ctx, q, [{ key: () => String(n), n: () => n }]); b.classList.remove("sending");
  }));
  const box = el.querySelector(".pc-text");
  if (box) {
    box.value = cur.promptDraft || typedNow; if (hadFocus) box.focus();
    box.oninput = () => { ctx.promptDraft = box.value; };
    const sendText = async () => {
      const text = box.value.trim(); if (!text) { box.focus(); return; }
      const btn = el.querySelector(".pc-send"); btn.disabled = true;
      // Into the field (its number leads there; in a list with boxes the number ticks it, and the arrows lead there), clear it (Ctrl+U), write, Enter.
      const inField = (m) => m.typing && m.input === inputN, field = () => inputN, down = (m) => (m.onSubmit ? K.up : at(m) < inputN ? K.down.repeat(inputN - at(m)) : ""), steps = [];
      if (m.multiSelect) steps.push({ key: (m) => (m.typing || m.options.find((o) => o.n === inputN)?.checked ? "" : String(inputN)), n: field, wait: 180 }, { key: (m) => (m.typing ? "" : down(m)), wait: 180 });
      else steps.push({ key: (m) => (m.typing ? "" : String(inputN)), n: field, wait: 180 });
      // Ctrl+U clears one line: again while there is something. What cannot be cleared is somebody's text: then nothing is written.
      for (let i = 0; i < 6; i++) steps.push({ key: (m) => (m.field ? "\x15" : ""), n: field, need: inField, wait: 120 });
      steps.push({ key: () => `\x1b[200~${text}\x1b[201~`, n: field, need: (m) => inField(m) && m.field === "", wait: 200 },
        { ...enter(), answer: answerOf({ options: M().options.map((o) => ({ ...o, checked: o.checked || (m.multiSelect && o.n === inputN) })) }, text), need: (m) => inField(m) && !!m.field });          // Enter only when the text has arrived, and for this text
      if (await answerKeys(ctx, q, steps)) ctx.promptDraft = ""; else btn.disabled = false;
    };
    el.querySelector(".pc-send").onclick = sendText;
    box.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); sendText(); } };
  }
  el.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => answerKeys(ctx, q, [b.dataset.k === "enter" ? enter() : { key: () => K[b.dataset.k] }])));
  const sub = el.querySelector("[data-submit]");
  if (sub) sub.onclick = async () => { sub.disabled = true; if (!(await answerKeys(ctx, q, [{ key: (m) => (m.onSubmit ? "" : m.typing ? K.enter : K.next), n: at, answer: answerOf(M()), wait: 250 }, { ...enter(), need: (m) => m.onSubmit }]))) sub.disabled = false; };
}

// ───────────── turn dots: one dot per message of yours, to jump back to where a turn began ─────────────
// A thin column beside the conversation — left on wide screens, right on a phone (the left edge belongs to the
// system's back gesture). Hover or slide along it for the first words of each message; click or lift to jump there.
// Only the most recent turns get a dot; the top one loads / reveals earlier ones. Compaction marks have their own dot.
// That is for a mouse. Where the finger is the pointer, the strip is another one: see "turn dots for a finger" below.
const NAV_STEP = 20;
const nav = { el: null, tip: null, items: [], sig: "", max: NAV_STEP, pick: -1, down: false, raf: 0, timer: 0 };
function navInit() {
  nav.el = document.createElement("div"); nav.el.id = "turnNav"; nav.el.hidden = true;
  nav.tip = document.createElement("div"); nav.tip.id = "turnTip"; nav.tip.hidden = true;
  document.body.append(nav.el, nav.tip);
  const at = (e) => { let best = -1, d = 1e9; nav.el.querySelectorAll("i").forEach((dot, i) => { const r = dot.getBoundingClientRect(), x = Math.abs(e.clientY - (r.top + r.height / 2)); if (x < d) { d = x; best = i; } }); return best; };
  const show = (i) => {
    nav.pick = i; nav.el.querySelectorAll("i").forEach((dot, k) => dot.classList.toggle("pick", k === i));
    const it = nav.items[i], dot = nav.el.children[i]; if (!it || !dot) { nav.tip.hidden = true; return; }
    nav.tip.className = ""; nav.tip.textContent = it.label; nav.tip.style.cssText = ""; nav.tip.hidden = false;
    const r = dot.getBoundingClientRect(), right = nav.el.classList.contains("right");
    nav.tip.style.top = Math.max(60, Math.min(innerHeight - 60, r.top - 8)) + "px";
    nav.tip.style.left = right ? "" : r.right + 8 + "px"; nav.tip.style.right = right ? innerWidth - r.left + 8 + "px" : "";
  };
  const hide = () => { nav.pick = -1; nav.down = false; nav.tip.hidden = true; nav.el.querySelectorAll("i.pick").forEach((d) => d.classList.remove("pick")); };
  navTouch();
  nav.el.addEventListener("pointerdown", (e) => { if (byFinger(e)) return; nav.down = true; try { nav.el.setPointerCapture(e.pointerId); } catch {} show(at(e)); e.preventDefault(); });
  nav.el.addEventListener("pointermove", (e) => { if (byFinger(e)) return; if (e.pointerType === "mouse" || nav.down) show(at(e)); });
  nav.el.addEventListener("pointerup", (e) => { if (byFinger(e)) return; const i = nav.down ? at(e) : -1; hide(); if (i >= 0) navGo(i); });
  nav.el.addEventListener("pointercancel", (e) => { if (!byFinger(e)) hide(); }); nav.el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hide(); });
  new MutationObserver(() => { clearTimeout(nav.timer); nav.timer = setTimeout(navBuild, 250); }).observe($("#events"), { childList: true });
  $("#chat").addEventListener("scroll", () => { if (!nav.raf) nav.raf = requestAnimationFrame(() => { nav.raf = 0; navMark(); }); }, { passive: true });
  addEventListener("resize", navPlace);
}
function navBuild() {
  if (!nav.el || nav.g) return;      // not under a finger: the dots would change places
  // In a coordinator's conversation the landmarks are also the threads' reports: since reports arrive as messages from Quarterdeck and the
  // user often answers by a choice rather than in words, such a conversation can have very few messages "of yours" — and then had no dots at all.
  const all = [...$("#events").querySelectorAll(":scope > .ev.user:not(.pending), :scope > .ev.report, :scope > .ev.note.compact")];
  const shown = all.slice(-nav.max), more = all.length > shown.length || !!$("#earlierBtn");
  const items = shown.map((el) => ({ el, kind: el.classList.contains("user") ? "user" : el.classList.contains("report") ? "report" : "compact", label: (el.classList.contains("report") ? "↩ " : "") + (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 70) || "…" }));
  if (more) items.unshift({ el: null, kind: "more", label: t("earlier messages") });
  const sig = (cur?.sessionId || "") + "|" + items.map((x) => x.kind[0] + (x.el?.dataset.id || "")).join(",");
  nav.items = items;
  if (sig !== nav.sig) { nav.sig = sig; nav.el.innerHTML = items.map((x) => `<i class="${x.kind}"></i>`).join(""); }
  navPlace(); navMark(); turnList.draw();
}
function navPlace() {
  if (!nav.el) return;
  if (nav.g) navEnd(true);
  const chat = $("#chat"), on = !!cur && !$("#session").hidden && !chat.hidden && nav.items.length >= 3;   // counting the "earlier" mark: a session full of tool calls may have only two of your messages loaded
  nav.el.hidden = !on; if (!on) { nav.tip.hidden = true; return; }
  const r = chat.getBoundingClientRect(), right = innerWidth < 700, touch = coarse.matches;
  if (touch !== nav.el.classList.contains("touch")) { nav.el.classList.toggle("touch", touch); nav.el.style.cssText = ""; for (const d of nav.el.children) d.style.cssText = ""; }
  if (touch) return navPlaceTouch(r);
  nav.el.classList.toggle("right", right);
  nav.el.style.left = right ? "" : r.left + "px"; nav.el.style.right = right ? "0" : "";
  nav.el.style.top = r.top + r.height / 2 + "px"; nav.el.style.maxHeight = Math.max(80, r.height - 40) + "px";
}
// The dot of the turn that is on screen: the last one whose message starts above the middle of the view.
function navMark() {
  if (!nav.el || nav.el.hidden) return;
  if (coarse.matches) { const at = markHere(nav.items.filter((x) => x.el && x.kind !== "compact").map((x) => x.el)); [...nav.el.children].forEach((d, i) => d.classList.toggle("on", !!at && nav.items[i]?.el === at)); return; }
  const c = $("#chat").getBoundingClientRect(), line = c.top + c.height * 0.5; let on = -1;
  nav.items.forEach((x, i) => { if (x.el && x.kind === "user" && x.el.getBoundingClientRect().top <= line) on = i; });
  [...nav.el.children].forEach((d, i) => d.classList.toggle("on", i === on));
}
function navGo(i) {
  const it = nav.items[i]; if (!it) return;
  if (it.kind === "more") {   // older turns: show more of what is loaded, else load earlier messages
    const loaded = $("#events").querySelectorAll(":scope > .ev.user:not(.pending), :scope > .ev.note.compact").length;
    if (loaded > nav.max) { nav.max += NAV_STEP; navBuild(); } else if ($("#earlierBtn")) { nav.max += NAV_STEP; loadEarlier(); }
    return;
  }
  const chat = $("#chat"); chat.scrollTop += it.el.getBoundingClientRect().top - chat.getBoundingClientRect().top - 8;
  it.el.classList.add("flash"); setTimeout(() => it.el.classList.remove("flash"), 900);
}

// ───────────── turn dots for a finger (pointer: coarse) ─────────────
// At the right edge of the conversation (the left edge of the screen is the system's back gesture), 44 px wide, the dots as small as ever.
// Press and slide: the dots spread, the label stands up and to the left of the finger, the conversation follows at once; lifting stays there,
// lifting away from the strip goes back. A short tap opens the contents (turnList) instead and moves nothing.
const coarse = matchMedia("(pointer: coarse)"), byFinger = (e) => coarse.matches && e.pointerType !== "mouse";
const TAP_PX = 8, TAP_MS = 350, AWAY_PX = 60, SPREAD = 26, NEAR = 90;
const navMarks = () => [...$("#events").querySelectorAll(":scope > .ev.user:not(.pending), :scope > .ev.report, :scope > .ev.note.compact")];
/** Where the conversation stands: the first message in view and its distance from the top. */
function placeNow() {
  const c = $("#chat"), top = c.getBoundingClientRect().top, el = [...$("#events").querySelectorAll(":scope > .ev[data-id]")].find((x) => x.getBoundingClientRect().bottom > top + 1);
  return { el, off: el ? el.getBoundingClientRect().top - top : 0, top: c.scrollTop, height: c.scrollHeight, on: follow.on };
}
function goBackTo(p) {
  const c = $("#chat");
  if (c.scrollHeight === p.height) c.scrollTop = p.top; else if (p.on) c.scrollTop = c.scrollHeight;      // it was at its end, and the end has moved
  else if (p.el?.isConnected) c.scrollTop += p.el.getBoundingClientRect().top - c.getBoundingClientRect().top - p.off;
  follow.on = p.on; follow.top = c.scrollTop;
}
/** After earlier messages were loaded, reports and pictures above still get their full height: for some seconds the place is kept, until a hand moves it. */
let letPlaceGo = () => {};
function holdPlace(el, off) {
  letPlaceGo(); const c = $("#chat"), ends = ["touchstart", "wheel", "pointerdown"];
  const ro = new ResizeObserver(() => {
    if (!el.isConnected) return letPlaceGo();
    if (following()) c.scrollTop = c.scrollHeight; else { const d = el.getBoundingClientRect().top - c.getBoundingClientRect().top - off; if (Math.abs(d) >= 1) { c.scrollTop += d; follow.top = c.scrollTop; } }
  });
  const timer = setTimeout(() => letPlaceGo(), 6000);
  letPlaceGo = () => { ro.disconnect(); clearTimeout(timer); for (const k of ends) c.removeEventListener(k, letPlaceGo); letPlaceGo = () => {}; };
  for (const k of ends) c.addEventListener(k, letPlaceGo, { passive: true }); ro.observe($("#events"));
}
/** Of these messages the one whose turn is in view: the last that starts at or above the top; at the end of the conversation the last of all. */
function markHere(els) {
  const c = $("#chat"), line = c.getBoundingClientRect().top + 24; if (c.scrollHeight - c.scrollTop - c.clientHeight < 8) return els.at(-1);
  return els.findLast((el) => el.getBoundingClientRect().top <= line) || els[0];
}
function goToMark(el) {
  if (!el.isConnected) el = el.dataset.id && $("#events").querySelector(`[data-id="${CSS.escape(el.dataset.id)}"]`); if (!el) return null;      // the conversation was loaded anew
  letPlaceGo(); const c = $("#chat"); c.scrollTop += el.getBoundingClientRect().top - c.getBoundingClientRect().top - 8; return el;
}
const flashMark = (el) => { el?.classList.add("gone-to"); setTimeout(() => el?.classList.remove("gone-to"), 900); };
/** Whose it is, when it was, its first words. */
function markWords(el) {
  const at = Number(el.dataset.at), d = new Date(at), hm = { hour: "2-digit", minute: "2-digit" }, report = el.classList.contains("report"), compact = el.classList.contains("compact");
  const when = !at ? "" : d.toLocaleString(getLang() === "zh" ? "zh-CN" : "en-GB", d.toDateString() === new Date().toDateString() ? hm : { month: "short", day: "numeric", ...hm });
  const res = report && el.querySelector(".rblock .rl.res"), from = !report ? el : res || el.querySelector(".rbody") || el.querySelector(".rstate");
  let text = (from?.textContent || "").slice(0, 1200); if (res) text = text.slice(res.querySelector("b")?.textContent.length || 0);
  return { who: compact ? t("compacted") : report ? el.querySelector(".rname")?.textContent || "" : t("you"), when, text: text.replace(/^⟲ /, "").replace(/\s+/g, " ").trim().replace(/^RESULT:\s*/, "").slice(0, 240) || "…" };
}
/** More turns: those that are loaded already get their dots, else earlier messages are loaded. What is being read stays where it is. */
function moreTurns(place) {
  if (navMarks().length > nav.max) { nav.max += NAV_STEP; navBuild(); } else if ($("#earlierBtn") && !$("#earlierBtn").disabled) { nav.max += NAV_STEP; loadEarlier(place); }
}
function navPlaceTouch(r) {
  const n = nav.items.length, step = Math.max(2, Math.min(13, (Math.max(60, r.height - 100) - 12) / n)), h = Math.max(44, n * step + 12), y0 = r.top + (r.height - h) / 2;      // clear of "↓ latest" below
  nav.el.classList.add("right"); nav.el.style.cssText = `top:${y0}px;height:${h}px;--r:${innerWidth - r.right}px`;
  nav.rest = nav.items.map((_, i) => y0 + (h - n * step) / 2 + (i + 0.5) * step);
  nav.rest.forEach((y, i) => { nav.el.children[i].style.cssText = `--y:${y - y0}px`; });
}
/** The finger is gone. `back`: it did not choose, so the conversation goes back to where it was. */
function navEnd(back) {
  const g = nav.g; if (!g) return; nav.g = null; clearTimeout(g.t1); clearTimeout(g.t2); follow.touch = false; nav.tip.hidden = true;
  nav.el.classList.remove("down", "away"); nav.el.querySelectorAll("i.pick").forEach((d) => d.classList.remove("pick"));
  if (back && g.slide) goBackTo(g.place); setTimeout(navBuild, 0);
}
function navTouch() {
  const nearest = (ys, y) => ys.reduce((b, v, i) => (Math.abs(v - y) < Math.abs(ys[b] - y) ? i : b), 0);
  function spread() {      // the dot under the finger stays there, the others make room as far as the conversation reaches
    const g = nav.g; if (!g || g.pos) return; const r = $("#chat").getBoundingClientRect(), A = r.top + 20, B = r.bottom - 20, n = nav.rest.length, i0 = nearest(nav.rest, g.y), y = nav.rest[i0], step = n > 1 ? nav.rest[1] - nav.rest[0] : SPREAD;
    const up = Math.max(step, Math.min(SPREAD, (y - A) / (i0 || 1))), down = Math.max(step, Math.min(SPREAD, (B - y) / (n - 1 - i0 || 1)));
    g.pos = nav.rest.map((_, i) => y + (i - i0) * (i < i0 ? up : down)); g.top = Math.min(A, g.pos[0]) - 12;
    nav.el.classList.add("down"); nav.el.style.top = `${g.top}px`; nav.el.style.height = `${Math.max(B, g.pos[n - 1]) + 12 - g.top}px`; show();
  }
  function show() {
    const g = nav.g, i = nearest(g.pos, g.y), it = nav.items[i], k = 0.8; nav.el.classList.toggle("away", g.away);
    [...nav.el.children].forEach((d, j) => {      // those near the finger are pushed apart and grow
      const dy = g.pos[j] - g.y, u = Math.abs(dy) / NEAR, w = g.away ? 0 : Math.max(0, 1 - u), y = u < 1 && !g.away ? g.y + Math.sign(dy) * NEAR * (((k + 1) * u) / (k * u + 1)) : g.pos[j];
      d.style.cssText = `--y:${y - g.top}px;--s:${1 + 1.6 * w * w};--x:${-16 * w * w}px`; d.classList.toggle("pick", j === i && !g.away);
    });
    const tip = nav.tip, who = document.createElement("b"), p = document.createElement("span"), m = it.el && markWords(it.el);
    who.textContent = g.away ? t("Cancel") : m ? [m.who, m.when].filter(Boolean).join(" · ") : t("Earlier messages"); p.textContent = g.away ? t("Lift: back to where you were") : m ? m.text : t("Lift to load more");
    tip.className = `touch${g.away ? " away" : ""}`; tip.replaceChildren(who, p); tip.hidden = false; tip.style.cssText = "";
    const box = nav.el.getBoundingClientRect(), edge = Math.min(box.left - 4, g.x - 40), low = $("#chat").getBoundingClientRect(), left = Math.max(8, edge - tip.offsetWidth);
    tip.style.left = `${left}px`; tip.style.top = `${Math.max(low.top + 4, g.y - tip.offsetHeight - 14)}px`; if (left + tip.offsetWidth > edge) tip.style.maxWidth = `${Math.max(120, edge - left)}px`;
  }
  function slide() {       // the conversation goes along
    const g = nav.g, r = nav.el.getBoundingClientRect(), was = g.away; if (!g.slide) { g.slide = true; g.place = placeNow(); } if (!g.pos) spread();
    g.away = g.x < r.left - AWAY_PX || g.x > r.right + AWAY_PX; show();
    if (g.away) { if (!was) { goBackTo(g.place); g.at = null; } return; }
    const el = nav.items[nearest(g.pos, g.y)].el; if (el && el !== g.at) { g.at = el; if (el.isConnected) goToMark(el); }
  }
  /** The strip is wider than its dots: a button or link under the added part is still that button's. */
  function under(e) {
    const r = nav.el.getBoundingClientRect(); if (e.clientX > r.right - 24) return null;
    nav.el.style.pointerEvents = "none"; const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest("#chat :is(button, a[href], summary, img.pic)"); nav.el.style.pointerEvents = ""; return hit;
  }
  nav.el.addEventListener("touchstart", (e) => { if (coarse.matches && e.cancelable) e.preventDefault(); }, { passive: false });      // no click afterwards (it would hit the list that has just opened), no magnifier; the keyboard stays while sliding
  nav.el.addEventListener("pointerdown", (e) => {
    if (!byFinger(e)) return; e.preventDefault(); if (nav.g || !nav.rest?.length) return; letPlaceGo(); try { nav.el.setPointerCapture(e.pointerId); } catch {}
    nav.g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, at0: e.timeStamp, away: false, t1: setTimeout(spread, 120), t2: setTimeout(slide, TAP_MS) }; follow.touch = true;      // new text does not pull the view away meanwhile
  });
  nav.el.addEventListener("pointermove", (e) => {
    const g = nav.g; if (g?.id !== e.pointerId) return; g.x = e.clientX; g.y = e.clientY;
    if (g.slide || Math.hypot(g.x - g.x0, g.y - g.y0) >= TAP_PX) slide();
  });
  nav.el.addEventListener("pointerup", (e) => {
    const g = nav.g; if (g?.id !== e.pointerId) return; g.x = e.clientX; g.y = e.clientY;
    if (!g.slide && e.timeStamp - g.at0 < TAP_MS && Math.hypot(g.x - g.x0, g.y - g.y0) < TAP_PX) { navEnd(); const b = under(e); if (b) b.click(); else turnList.open(); return; }
    slide(); const it = nav.items[nearest(g.pos, g.y)], { away, place, at } = g; navEnd(); if (away) return;
    if (it.kind === "more") moreTurns(placeNow()); else flashMark(at);
  });
  nav.el.addEventListener("pointercancel", (e) => { if (nav.g?.id === e.pointerId) navEnd(true); });      // the system took the finger: nothing was chosen
  coarse.addEventListener("change", () => { navPlace(); navMark(); });
  new ResizeObserver(() => { if (coarse.matches && !nav.g) navPlace(); }).observe($("#chat"));      // a question card or the keyboard makes the conversation lower: the strip stays inside it
}

// The contents: every message of the user and every report that is loaded, in a sheet from the bottom. Like the viewer it owns one history entry.
const turnList = (() => {
  const dlg = document.createElement("dialog"); dlg.id = "turnList"; dlg.tabIndex = -1; dlg.setAttribute("aria-labelledby", "tlName");
  dlg.innerHTML = `<div id="tlHead"><i></i><b id="tlName"></b><button type="button" id="tlX">✕</button></div><div id="tlBody"></div>`; document.body.append(dlg);
  const body = dlg.querySelector("#tlBody"); let up = false, rows = [], sig = "";
  const { enter, leave } = ownEntry("turns", () => up, () => { if (!up) return; up = false; rows = []; body.replaceChildren(); dlg.style.transform = ""; if (dlg.open) dlg.close(); });
  function draw(first) {
    if (!up) return; const els = navMarks().filter((x) => !x.classList.contains("compact")), here = markHere(els), early = $("#earlierBtn"), words = els.map(markWords);
    const now = JSON.stringify([words, els.map((x) => x.dataset.id), els.indexOf(here), !!early, !!early?.disabled, !!cur?.cut]); if (now === sig && !first) { rows = els; return; } sig = now;
    const top = body.scrollTop, seen = first ? -1 : [...body.querySelectorAll(".tlRow")].findIndex((b) => b.offsetTop + b.offsetHeight > top), keep = rows[seen], off = keep ? body.querySelectorAll(".tlRow")[seen].offsetTop - top : 0;
    rows = els; body.replaceChildren();
    if (early) { const b = document.createElement("button"); b.type = "button"; b.id = "tlMore"; b.disabled = early.disabled; b.textContent = early.disabled ? t("loading…") : t("Earlier messages"); b.onclick = () => { nav.max += NAV_STEP; loadEarlier(placeNow()); draw(); }; body.append(b); }
    else if (cur?.cut) { const p = document.createElement("div"); p.className = "empty"; p.textContent = t("(older messages omitted)"); body.append(p); }
    els.forEach((el, i) => {
      const b = document.createElement("button"), who = document.createElement("small"), p = document.createElement("span"); b.type = "button"; b.className = `tlRow${el.classList.contains("report") ? " report" : ""}`;
      who.textContent = [words[i].who, words[i].when].filter(Boolean).join(" · "); p.textContent = words[i].text; b.append(who, p); if (el === here) { b.classList.add("on"); b.setAttribute("aria-current", "true"); }
      b.onclick = () => { flashMark(goToMark(rows[i] || el)); leave(); }; body.append(b);
    });
    const all = body.querySelectorAll(".tlRow"), on = body.querySelector(".on"), again = keep ? els.findIndex((x) => x === keep || (x.dataset.id && x.dataset.id === keep.dataset.id)) : -1;
    if (first && on) { body.scrollTop = on.offsetTop - (body.clientHeight - on.offsetHeight) / 2; } else if (again >= 0) body.scrollTop = all[again].offsetTop - off;
  }
  function open() {
    if (up || !cur || document.querySelector("dialog[open]")) return; document.activeElement?.blur?.();      // the keyboard goes, and does not come back when the list closes
    up = true; sig = ""; dlg.querySelector("#tlName").textContent = t("In this conversation"); const x = dlg.querySelector("#tlX"); x.ariaLabel = x.title = t("Close (Esc)"); enter(); openDlg(dlg); dlg.focus(); draw(true);
  }
  dlg.querySelector("#tlX").onclick = leave; dlg.addEventListener("click", (e) => { if (e.target === dlg) leave(); });      // the dialog itself is hit only outside its content
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); leave(); }); dlg.addEventListener("close", () => { if (up && !dlg.open) leave(); });
  addEventListener("keydown", (e) => { if (up) e.stopImmediatePropagation(); }, true);      // no shortcut of the page below; Esc comes as `cancel`
  // A swipe down: by its head, or anywhere while the list is at its top.
  let y0 = null, x0 = 0, dy = 0;
  dlg.addEventListener("touchstart", (e) => { const q = e.touches[0]; y0 = e.touches.length === 1 && (e.target.closest("#tlHead") || body.scrollTop <= 0) ? q.clientY : null; x0 = q.clientX; dy = 0; }, { passive: true });
  dlg.addEventListener("touchmove", (e) => {
    if (y0 === null) return; const q = e.touches[0], d = q.clientY - y0; if (!dy && (d < 0 || Math.abs(q.clientX - x0) > d)) { if (Math.abs(d) > 4) y0 = null; return; }
    dy = Math.max(0, d); if (e.cancelable) e.preventDefault(); dlg.style.transform = `translateY(${dy}px)`;
  }, { passive: false });
  for (const k of ["touchend", "touchcancel"]) dlg.addEventListener(k, (e) => { if (y0 === null) return; y0 = null; if (dy > 70 && k === "touchend") leave(); else dlg.style.transform = ""; });
  return { open, draw };
})();
navInit();

function teardown() {
  navEnd(); letPlaceGo();
  nav.max = NAV_STEP; nav.sig = ""; nav.items = []; if (nav.el) { nav.el.hidden = true; nav.tip.hidden = true; }
  peerClose(); if ($("#peer")) $("#peer").hidden = true;
  if (!cur) return;
  say.stop(); say.ask(""); putAway();
  cur.closing = true; $("#promptCard").hidden = true; $("#promptCard").innerHTML = "";
  cur.tailWs?.close(); cur.ptyWs?.close(); cur.ro?.disconnect(); cur.term?.dispose();
  liveStop(); cur = null; $("#events").innerHTML = ""; $("#xterm").innerHTML = ""; $("#changes").innerHTML = ""; delete $("#changes").dataset.loaded; $("#jump").hidden = true;
}

// ───────────── new session, or a folder for a new project ─────────────
// "project" uses only the machine and the folder of this dialog and goes on to the project dialog (makeProject).
// newAdopt: a session that is to be the coordinator, but whose own folder has a project; with the machine and folder that stood here before.
let newKind = "session", newAdopt = null, newFiltered = false;      // newFiltered: the filter was filled in here, not by the user
const newDir = () => $("#newCwd").value.trim().replace(/\/+$/, ""), newProf = () => (newKind === "project" ? "default" : $("#newProfile").value || "default");      // a coordinator starts under the default account
function drawNew() {
  const p = newKind === "project", cx = !p && $("#newAgent").value === "codex", j = newAdopt?.j;
  $("#newTitle").textContent = j ? t("Make this session a project") : p ? t("New project") : t("New background session"); $("#newOk").textContent = p ? t("Continue") : t("Start");
  $("#newKind").hidden = !!j; $("#newKind").querySelectorAll("button").forEach((b) => { const on = b.dataset.kind === newKind; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  $("#newWhy").hidden = !p; $("#newWhy").textContent = !p ? "" : j ? t("Its folder {dir} has a project already ({name}). Choose a different folder for the new project, a subfolder for example. The session “{s}” stays where it is.", { dir: short(j.cwd), name: pjRec(j)?.name || "", s: j.name }) : t("One conversation that hands work to Claude and Codex threads, is told when they stop, and comes to you with what needs you.");
  $("#newHost").disabled = !!j; $("#newAgentRow").hidden = $("#newPromptRow").hidden = p; $("#newPrompt").required = !p;
  $("#newNameRow").hidden = $("#newModeRow").hidden = p || cx; $("#newMem").hidden = cx; $("#newProfileRow").hidden = p || cx || !multiAccount($("#newHost").value);
  drawTaken();
}
/** A folder that has a project is said here, not after the whole form of the project has been filled in. */
function drawTaken() {
  const p = newKind === "project", r = p && newDir() ? pjRec({ cwd: newDir(), node: $("#newHost").value }) : null, el = $("#newTaken");
  el.hidden = !r; el.innerHTML = r ? `${esc(t("This folder has a project already: {name}", { name: r.name }))} <button type="button">${t("Open its page")}</button>` : "";
  if (r) el.querySelector("button").onclick = () => { $("#newDlg").close("cancel"); location.hash = projHref(r.roots[0].cwd, r.roots[0].node); };
  $("#newOk").disabled = p && (!!r || !newDir()); return !!r;
}
$("#newKind").addEventListener("click", (e) => { const k = e.target.closest("[data-kind]")?.dataset.kind; if (!k || k === newKind) return; newKind = k; drawNew(); loadProjects(); });
$("#newForm").addEventListener("submit", async (e) => {
  if (newKind !== "project" || e.submitter?.value !== "ok") return; e.preventDefault();
  const cwd = newDir(), node = $("#newHost").value, j = newAdopt?.j; if (!cwd || drawTaken()) return;
  const same = () => $("#newDlg").open && newKind === "project" && newAdopt?.j === j && newDir() === cwd && $("#newHost").value === node;
  $("#newOk").disabled = true;
  try { await api(`${nb(node)}/api/memory?profile=default&dir=${encodeURIComponent(cwd)}`); }                                       // is it a folder there at all?
  catch (err) { if (same()) $("#newMem").innerHTML = `<div class="mtrust">${esc(err.message)}</div>`; drawTaken(); return; }
  if (!same() || drawTaken()) return drawTaken();
  $("#newDlg").close("cancel"); makeProject({ cwd, node }, j);
});
function openNew() {
  newKind = newAdopt ? "project" : "session";
  const hosts = [{ id: "", label: hostLabel("") }, ...(fleet.nodes || []).filter((n) => n.online).map((n) => ({ id: n.id, label: n.label }))];
  const sel = $("#newHost"), keep = sel.value, j = newAdopt?.j;
  if (j && !hosts.some((h) => h.id === (j.node || ""))) hosts.push({ id: j.node, label: hostLabel(j.node) });
  sel.innerHTML = hosts.map((h) => `<option value="${esc(h.id)}">${esc(h.label)}</option>`).join("");
  sel.value = j ? j.node || "" : hosts.some((h) => h.id === keep) ? keep : hosts.some((h) => h.id === cur?.node) ? cur.node : "";
  $("#newHostRow").hidden = hosts.length < 2;
  $("#newProjFilter").value = j ? short(j.cwd).replace(/^~/, "") + "/" : newFiltered ? "" : $("#newProjFilter").value; newFiltered = !!j;
  fillNewHost(sel.value !== keep); if (j) { $("#newCwd").value = j.cwd + "/"; drawNew(); }
  openDlg($("#newDlg")); if (newKind === "session") $("#newPrompt").focus();
}
// Codex has no accounts, names or permission modes here; its trust question is answered in its terminal.
$("#newAgent").addEventListener("change", drawNew);
// Folders and accounts belong to the chosen machine.
function fillNewHost(resetCwd) {
  const node = $("#newHost").value; const cwds = (node ? nodeOf(node)?.data?.cwds : data.cwds) || [];
  $("#cwdList").innerHTML = cwds.map((c) => `<option value="${esc(c)}">`).join("");
  if (resetCwd) $("#newCwd").value = "";
  $("#newProfileRow").hidden = !multiAccount(node); $("#newProfile").innerHTML = acctOptions($("#newProfile").value || "default", node);
  drawNew();
  loadProjects();
}
// Project picker: the folder decides which CLAUDE.md layers and auto-memory the session loads, so show them.
let newProj = { list: [] }, newLoad = 0, memTimer = null;
async function loadProjects() {
  const node = $("#newHost").value, prof = newProf(), list = $("#newProjList"), mine = ++newLoad;      // an answer for the machine chosen before must not fill in its folder
  list.innerHTML = `<div class="empty">${t("loading…")}</div>`;
  try { const l = (await api(`${nb(node)}/api/projects?profile=${encodeURIComponent(prof)}`)).projects || []; if (mine !== newLoad) return; newProj = { list: l }; }
  catch (e) { if (mine !== newLoad) return; newProj = { list: [] }; list.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (!$("#newCwd").value && newProj.list[0]) $("#newCwd").value = newProj.list[0].path;
  renderProjects(); loadMemory();
}
function renderProjects() {
  drawTaken(); const q = $("#newProjFilter").value.trim().toLowerCase(), cwd = $("#newCwd").value.trim();
  const rows = newProj.list.filter((x) => !q || x.path.toLowerCase().includes(q));
  $("#newProjList").innerHTML = rows.map((x) => `<button type="button" class="pj ${x.path === cwd ? "on" : ""}" data-p="${esc(x.path)}"><b>${esc(x.name)}</b><span class="pjp">${esc(short(x.path))}</span>${x.src === "recent" ? `<span class="pb rc">${t("recent")}</span>` : ""}${x.claudeMd ? `<span class="pb md" title="${t("has its own CLAUDE.md")}">CLAUDE.md</span>` : ""}${x.git ? `<span class="pb">git</span>` : ""}${x.trust !== "yes" ? `<span class="pb warn" title="${x.trust === "parent" ? t("only a folder above it is trusted; background sessions need this folder itself") : t("not trusted yet")}">${t("untrusted")}</span>` : ""}</button>`).join("")
    || `<div class="empty">${t("no match: type the folder below")}</div>`;
  $("#newProjList").querySelectorAll(".pj").forEach((b) => (b.onclick = () => { $("#newCwd").value = b.dataset.p; renderProjects(); loadMemory(); }));
}
async function loadMemory() {
  const node = $("#newHost").value, prof = newProf(), dir = $("#newCwd").value.trim().replace(/\/+$/, ""), el = $("#newMem");
  if (!dir) { el.innerHTML = ""; return; }
  try {
    const m = await api(`${nb(node)}/api/memory?profile=${encodeURIComponent(prof)}&dir=${encodeURIComponent(dir)}`);
    if (dir !== $("#newCwd").value.trim().replace(/\/+$/, "")) return;
    const kb = (b) => (b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);
    el.innerHTML = `<div class="mm-h">${t("Memory this session loads, top to bottom")}</div>` +
      m.layers.map((l) => `<div class="ml"><span class="mlk">${esc(t(l.label))}</span><span class="mlp">${pathHtml(l.path)}</span><span class="mls">${kb(l.bytes)}</span>${l.note ? `<div class="mln">${esc(l.note)}</div>` : ""}</div>`).join("") +
      (m.layers.length ? "" : `<div class="mln">${t("no CLAUDE.md or memory files for this folder")}</div>`) +
      (m.trust !== "yes" && !(newKind === "project" && m.trust === "parent") ? `<div class="mtrust">${t("⚠ Not trusted yet: a background session can't start here until Claude Code trusts this folder itself")}${m.trust === "parent" ? t(" (a folder above it is trusted, but that doesn't count for background sessions)") : ""}. <button type="button" id="trustBtn">${t("Open Claude here to trust it")}</button></div>` : "");
    if ($("#trustBtn")) $("#trustBtn").onclick = () => { $("#newDlg").close("cancel"); location.hash = `#/here/${encodeURIComponent(prof + ":" + dir)}${node ? "/" + node : ""}`; };
  } catch (e) { el.innerHTML = `<div class="mtrust">${esc(e.message)}</div>`; }
}
$("#newProfile").onchange = loadProjects;
$("#newProjFilter").addEventListener("input", renderProjects);
$("#newCwd").addEventListener("input", () => { renderProjects(); clearTimeout(memTimer); memTimer = setTimeout(loadMemory, 400); });
$("#newHost").onchange = () => fillNewHost(true);
$("#newBtn").onclick = openNew;
$("#newPrompt").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $("#newDlg").close("ok"); } });
$("#newDlg").addEventListener("close", async () => {
  if (newAdopt) { $("#newHost").value = newAdopt.host; $("#newCwd").value = newAdopt.cwd; newAdopt = null; }
  if (newKind === "project") return;                              // it has gone on to the project dialog, or was left
  if ($("#newDlg").returnValue !== "ok") return;
  try {
    const node = $("#newHost").value;
    if ($("#newAgent").value === "codex") {                      // Codex runs in a terminal of its own; its conversation appears under "Codex" once it has started
      const c = await api(nb(node) + "/api/codex/start", { cwd: $("#newCwd").value, prompt: $("#newPrompt").value });
      $("#newPrompt").value = ""; await poll(); location.hash = hrefOf("tmux", c.tmux, node); return;
    }
    const r = await api(nb(node) + "/api/new", { cwd: $("#newCwd").value, name: $("#newName").value, prompt: $("#newPrompt").value, permissionMode: $("#newMode").value, profile: $("#newProfile").value || "default" });
    toast(r.out.split("\n")[0] || t("started")); $("#newPrompt").value = ""; $("#newName").value = "";
    await poll(); if (r.id) location.hash = hrefOf("job", r.id, node);
  } catch (e) { toast(e.message, 5000); }
});

// ───────────── ⌘K quick switcher ─────────────
let findSel = 0, findItems = [];
function openFind() { $("#findInput").value = ""; renderFind(); openDlg($("#findDlg")); $("#findInput").focus(); }
function renderFind() {
  findItems = allItems().filter((i) => match(i, $("#findInput").value.trim())).slice(0, 40);
  findSel = Math.min(findSel, Math.max(0, findItems.length - 1));
  $("#findList").innerHTML = findItems.map((it, i) => itemHtml(it, i === findSel ? "sel" : "")).join("") || `<div class="empty" style="padding:8px">${t("no match")}</div>`;
  $("#findList .sel")?.scrollIntoView({ block: "nearest" });
}
$("#findBtn").onclick = openFind;
$("#findInput").addEventListener("input", () => { findSel = 0; renderFind(); });
$("#findInput").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); findSel = Math.min(findSel + 1, findItems.length - 1); renderFind(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); findSel = Math.max(findSel - 1, 0); renderFind(); }
  else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); const it = findItems[findSel]; if (it) { $("#findDlg").close(); location.hash = it.href; } }
});
$("#findList").addEventListener("click", (e) => { if (e.target.closest("a")) $("#findDlg").close(); });
$("#findDlg").addEventListener("click", (e) => { if (e.target === $("#findDlg")) $("#findDlg").close(); });

// ───────────── global shortcuts (MacBook / iPad keyboard) ─────────────
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openFind(); return; }
  if (e.altKey && /^Digit[1-5]$/.test(e.code) && cur) { e.preventDefault(); setTab(["chat", "term", "split", "changes", "pj"][+e.code.slice(5) - 1], true); return; }
  if (e.altKey && e.code === "KeyN") { e.preventDefault(); openNew(); return; }
  const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName) || document.activeElement?.closest?.(".xterm");
  if (!typing && cur && e.key === "/" ) { e.preventDefault(); input.focus(); }
  if (!typing && !cur && e.key === "/") { e.preventDefault(); openFind(); }
});

if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/sw.js").then(refreshBell).catch(() => {});
else refreshBell();
ensurePush();
await Promise.all([initLang(), loadPluginUi()]); // plug-ins before the first route, so a page like #/cleanse is known
if (loadSnapshot()) { go(); await poll(); } // last known lists first, fresh ones as soon as they arrive
else { await poll(); go(); }

setInterval(poll, 4000);
