// What the home page shows, worked out from the lists the page already has: who waits for the user and in which
// order, the state of a project's threads, one light per machine, the quota percentages. No DOM and no network in
// here; public/app.js draws it and carries out the actions.

/** The part of a coordinator's last message that is addressed to the user, or "". */
export const needsYou = (last) => (String(last || "").match(/(?:^|\n)\s*\**NEEDS YOU:\**\s*([\s\S]*)/) || [])[1] || "";
export const plain = (s) => String(s || "").replace(/[*`#>]/g, "").replace(/\s+/g, " ").trim();
const at = (x) => (typeof x === "number" ? x : Date.parse(x) || 0);

/** Every session that belongs to a project, as "job:<machine>/<id>", "cx:…", "tmux:…". Those are shown with their project. */
export function projectMembers(projects) {
  const s = new Set();
  for (const p of projects || []) {
    if (p.coordinator) s.add(`job:${p.home || ""}/${p.coordinator.id}`);
    for (const x of p.threads) {
      if (x.id) s.add(`job:${x.node || ""}/${x.id}`);
      if (x.codexId) s.add(`cx:${x.node || ""}/${x.codexId}`);
      if (x.tmux) s.add(`tmux:${x.node || ""}/${x.tmux}`);
    }
  }
  return s;
}
/** How a thread is shown: the same order of precedence as the groups on the project page. */
export const threadLook = (x) => (x.state === "done" || x.state === "gone" ? x.state : x.state === "asking" ? "asking"
  : x.land?.ahead > 0 && x.state !== "working" ? "merge" : x.state === "working" || x.state === "starting" ? "working" : "rest");
/** A review that found problems, and still describes the work as it is now (nothing was committed since). */
export const badReview = (x) => (x.review?.result === "PROBLEMS" && !["working", "asking", "done", "gone"].includes(x.state) && (!x.review.head || !x.land?.head || x.review.head === x.land.head) ? x.review : null);

// Someone who waits for an answer stands still; so does a paused project. Work with problems comes before work that is fine.
export const RANK = { ask: 0, paused: 1, problems: 2, merge: 3 };
/** One list of everything that needs the user. `h` holds the page's own rules for the state of a session. */
export function waitingItems(d, h) {
  const out = [], mine = projectMembers(d.projects), job = (node, id) => (d.jobs || []).find((j) => (j.node || "") === (node || "") && j.id === id);
  const push = (kind, key, when, rest) => out.push({ kind, key, at: at(when), ...rest });
  for (const j of h.jobs) if (h.jobState(j) === "blocked" && !mine.has(`job:${j.node || ""}/${j.id}`)) push("ask", `job:${j.node || ""}/${j.id}`, j.updatedAt, { who: "session", job: j, text: h.needsText(j.needs) || j.detail });
  for (const c of d.codex || []) if (h.cxState(c) === "blocked" && !mine.has(`cx:${c.node || ""}/${c.id}`)) push("ask", `cx:${c.node || ""}/${c.id}`, c.mtime, { who: "codex", cx: c, text: h.cxTmux(c)?.agent?.message || "" });
  for (const s of d.tmux || []) if (h.tmuxNeeds(s) && !h.cxLinked(s) && !mine.has(`tmux:${s.node || ""}/${s.name}`)) push("ask", `tmux:${s.node || ""}/${s.name}`, s.agent?.at || s.activity, { who: "tmux", tmux: s, text: s.agent?.message || "" });
  for (const p of d.projects || []) {
    const c = p.coordinator, cj = c && job(p.home, c.id), need = needsYou(c?.last), k = `${p.home || ""}/${p.id}`;
    // while the coordinator is at work it is already dealing with an answer: its old "NEEDS YOU" no longer counts
    if (c && (c.state === "blocked" || (need && c.state !== "working"))) push("ask", `co:${k}`, cj?.updatedAt, { who: "coordinator", p, job: cj, id: c.id, node: p.home || "", menuOnly: c.state === "blocked", text: c.state === "blocked" ? h.needsText(cj?.needs) || cj?.detail || "" : plain(need) });
    if (p.paused) push("paused", `pa:${k}`, 0, { p, text: p.paused });
    for (const x of p.threads) {
      const look = threadLook(x), tj = x.id && job(x.node, x.id), base = { p, x, key2: x.name }, when = tj?.updatedAt || x.at;
      if (look === "asking") push("ask", `th:${k}/${x.name}`, when, { ...base, who: "thread", job: tj, id: x.id, node: x.node || "", text: x.note });
      else if (badReview(x)) push("problems", `th:${k}/${x.name}`, when, { ...base, text: badReview(x).text || "" });
      else if (look === "merge") push("merge", `th:${k}/${x.name}`, when, base);
    }
  }
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind] || (a.at || Infinity) - (b.at || Infinity));      // within a kind: the longest waiting first
}

/** One light per machine: "ok", "warn" or "off", and in a few words why it is not green. */
export function machineLight(m, now = Date.now()) {
  if (!m.online) return { level: "off", why: "offline" };
  const d = m.machine?.health?.disk; if (d?.low) return { level: "warn", why: "disk {p}% free", p: d.freePct };
  for (const a of m.accounts || []) {
    if (!a.loggedIn) return { level: "warn", why: "logged out" };
    if (a.loginExpiresAt && at(a.loginExpiresAt) - now < 7 * 86400_000) return { level: "warn", why: at(a.loginExpiresAt) < now ? "login expired" : "login ends soon" };
  }
  return { level: "ok", why: "" };
}
/** The accounts' quota: the 7-day and the 5-hour percentage, null where there is none or the number is too old to show. */
export function quotaBars(q) {
  const pct = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(100, Math.round(Number(v)))));
  return (q?.bars || []).map((b) => { const ok = !!q.ok && b.state === "ok", w = ok ? pct(b.w) : null, h = ok ? pct(b.h) : null; return { label: b.label, w, h, hot: Math.max(w ?? 0, h ?? 0) >= 85, bad: !ok }; });
}
