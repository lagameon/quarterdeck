// A file that a session shows for some hours (`qd show`, lib/shelf.ts): its card in that session's conversation. Which files a session has shown, and when, comes with the
// stream of its conversation, from the server's own record. A link in the session's text is a second way: a card stands there, too, if the server knows the file as this session's.

const PATH = /^(?:\/n\/[\w-]+)?\/api\/shelf(?:\/|$)/i, IDS = /(?<![^\s"'`(<[])(https?:\/\/[^\s"'`<>()/]+)?(?:\/n\/[\w-]+)?\/api\/shelf\/([0-9a-f]{32})(?![0-9a-z/])/gi;
/** The files named in a text: each once. `here`: the address of this page; what another site has under such a path is none of ours. */
export const shelfIds = (text, here) => [...new Set([...String(text || "").matchAll(IDS)].filter((m) => !m[1] || sameSite(m[1], here)).map((m) => m[2].toLowerCase()))];
const sameSite = (href, here) => { try { return new URL(href, here).origin === new URL(here).origin; } catch { return false; } };
/** Is this the address of such a file? As a link in a message it would lead to the wrong machine, and stand in other conversations too: only the card opens it. */
export const isShelfLink = (href, here) => !!href && sameSite(href, here) && PATH.test(new URL(href, here).pathname);
/** How long it can still be opened: [text, values] for t(), rounded down, so that it never promises more than there is. */
export function leftOf(ms) {
  const min = Math.floor(ms / 60_000), h = Math.floor(min / 60);
  return min < 1 ? ["less than a minute", {}] : min < 60 ? ["{n} min", { n: min }] : h < 48 ? ["{n} h", { n: h }] : ["{n} days", { n: Math.floor(h / 24) }];
}

/** The files of a session that can be opened now, as its machine lists them (`shelves`: by machine, then by session). A machine that is offline, or is too old to say, has none: no number is better than a wrong one. */
export const shownBy = (shelves, node, session) => (session && shelves && Object.hasOwn(shelves, node || "") && shelves[node || ""] && Object.hasOwn(shelves[node || ""], session) ? shelves[node || ""][session] : []);

export function makeShelf({ t, viewer, nb, unreachable, sizeText, toast, changed = () => {} }) {
  // What is known of a file is kept once a conversation, for all its cards: the one in the text, and the one above the message box.
  const fileOf = (ctx, id) => { const all = (ctx.files ||= new Map()); if (!all.has(id)) all.set(id, { x: null, until: 0, els: new Set() }); return all.get(id); };
  /** Is it known here that it cannot be opened any more, though the list does not say so yet? */
  const over = (ctx, id) => { const f = ctx.files?.get(id); return !!f?.x && !f.x.why && (!!f.x.gone || f.until <= Date.now()); };
  /** Puts a card after `place` for every file that `text` names and that has none yet in this conversation. */
  function cards(ctx, text, place) {
    if (!ctx.sessionId) return; const have = (ctx.shelf ||= new Map());
    for (const id of shelfIds(text, location.href)) { if (have.has(id)) continue; const el = card(ctx, id); have.set(id, el); if (place.dataset.at) el.dataset.at = place.dataset.at; place.after(el); place = el; }
  }
  /** …and for every one on the server's record, where it was shown: after the last thing that is older. `cut`: the conversation does not begin at its beginning here. */
  function listed(ctx, items, box, cut) {
    const have = (ctx.shelf ||= new Map());
    for (const { id, at } of items) {
      if (have.has(id)) continue; const place = [...box.children].findLast((x) => Number(x.dataset.at) <= at); if (!place && cut) continue;
      const el = card(ctx, id); el.dataset.at = at; have.set(id, el); if (place) place.after(el); else box.prepend(el);
    }
  }
  function card(ctx, id) {
    const el = document.createElement("div"), name = document.createElement("b"), meta = document.createElement("span"), open = document.createElement("button"), back = document.createElement("button"), base = `${nb(ctx.node)}/api/shelf/${id}`;
    el.className = "ev shelf"; el.dataset.shelf = id; open.type = "button"; open.className = "btn"; back.type = "button"; back.className = "btn quiet"; el.append(name, meta, back, open); const f = fileOf(ctx, id); f.els.add(el);
    const say = (n, m, button = "") => { name.textContent = n; name.hidden = !n; meta.textContent = m; open.textContent = button; open.hidden = !button; back.hidden = !f.x?.left || !!f.x.why || !!f.x.gone || f.until <= Date.now(); if (!back.dataset.sure) back.textContent = t("Take back"); el.classList.toggle("over", !button); };
    el.paint = () => {
      const { x, until } = f; if (!x) return say("", t("Loading…")); if (x.why) return say(x.name || "", x.why, t("Try again"));
      const gone = x.gone || (until <= Date.now() ? "expired" : ""), [left, v] = gone ? [] : leftOf(until - Date.now()), size = sizeText(x.size);
      if (gone) return say(x.name || t("A file that was shown here"), `${size} · ${gone === "expired" ? t("expired") : t("taken back")}`); say(x.name, `${size} · ${t("expires in {t}", { t: t(left, v) })}`, t("Open"));
    };
    const ask = async () => {
      const was = f.x?.name; let r, d, x; try { r = await fetch(`${base}/info?session=${encodeURIComponent(ctx.sessionId)}`); d = await r.json(); } catch { d = null; }
      if (r?.status === 404) { for (const e of f.els) e.remove(); f.x = { gone: "taken back", size: 0 }; changed(); return; }
      x = d && r.ok ? { name: was, ...d } : { name: was, why: d?.unreachable ? unreachable(d.unreachable) : t("It could not be loaded: {why}", { why: d?.error || t("no connection") }) }; f.x = x; f.until = Date.now() + (x.left || 0); for (const e of f.els) if (e.isConnected || e === el) e.paint(); else f.els.delete(e); changed();
    };
    // asked again before it opens: it may have been taken back since the card was drawn
    open.onclick = async () => { open.disabled = true; const retry = !!f.x?.why; await ask(); open.disabled = false; if (!retry && el.isConnected && !open.hidden && !f.x.why) viewer.open([{ url: base, name: f.x.name }]); };
    // what is taken back is gone for good, so it takes a second tap
    back.onclick = async () => {
      if (!back.dataset.sure) { back.dataset.sure = "1"; back.textContent = t("Really take back?"); setTimeout(() => { delete back.dataset.sure; el.paint(); }, 4000); return; }
      delete back.dataset.sure; back.disabled = true; let why = ""; try { const r = await fetch(`${base}/back?session=${encodeURIComponent(ctx.sessionId)}`, { method: "POST" }), d = await r.json().catch(() => ({})); if (!r.ok && r.status !== 410) why = d.unreachable ? unreachable(d.unreachable) : d.error || `HTTP ${r.status}`; } catch { why = t("no connection"); }
      back.disabled = false; if (why) toast(t("Not taken back: {why}", { why }), 6000); await ask();
    };
    el.paint(); ask(); return el;
  }
  setInterval(() => document.querySelectorAll(".ev.shelf").forEach((el) => el.paint?.()), 10_000);
  return { cards, listed, over, card: (ctx, id) => card(ctx, id), drop: (ctx, id, el) => { ctx.files?.get(id)?.els.delete(el); el.remove(); } };
}
