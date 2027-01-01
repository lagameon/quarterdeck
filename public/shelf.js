// A file that a session shows for some hours (`qd show`, lib/shelf.ts): its card in that session's conversation. The command prints a link into the session's own record;
// where it stands there, the card stands. Whether it is this session's file the server says: for any other session it knows none, and there is no card.

/** The files named in a text: each once. */
export const shelfIds = (text) => [...new Set([...String(text || "").matchAll(/\/api\/shelf\/([0-9a-f]{32})(?![0-9a-z/])/gi)].map((m) => m[1].toLowerCase()))];
/** Is this the address of such a file? As a link in a message it would lead to the wrong machine, and stand in other conversations too: only the card opens it. */
export const isShelfLink = (href) => /\/api\/shelf(\/|$)/i.test(String(href || "").split(/[?#]/)[0]);
/** How long it can still be opened: [text, values] for t(), rounded down, so that it never promises more than there is. */
export function leftOf(ms) {
  const min = Math.floor(ms / 60_000), h = Math.floor(min / 60);
  return min < 1 ? ["less than a minute", {}] : min < 60 ? ["{n} min", { n: min }] : h < 48 ? ["{n} h", { n: h }] : ["{n} days", { n: Math.floor(h / 24) }];
}

export function makeShelf({ t, viewer, nb, unreachable, sizeText }) {
  /** Puts a card after `place` for every file that `text` names and that has none yet in this conversation. */
  function cards(ctx, text, place) {
    if (!ctx.sessionId) return; const have = (ctx.shelf ||= new Map());
    for (const id of shelfIds(text)) { if (have.has(id)) continue; const el = card(ctx, id); have.set(id, el); place.after(el); place = el; }
  }
  function card(ctx, id) {
    const el = document.createElement("div"), name = document.createElement("b"), meta = document.createElement("span"), open = document.createElement("button"), base = `${nb(ctx.node)}/api/shelf/${id}`;
    el.className = "ev shelf"; el.dataset.shelf = id; open.type = "button"; open.className = "btn"; el.append(name, meta, open); let x = null, until = 0;
    const say = (n, m, button = "") => { name.textContent = n; name.hidden = !n; meta.textContent = m; open.textContent = button; open.hidden = !button; el.classList.toggle("over", !button); };
    el.paint = () => {
      if (!x) return say("", t("Loading…")); if (x.why) return say(x.name || "", x.why, t("Try again"));
      const gone = x.gone || (until <= Date.now() ? "expired" : ""), [left, v] = gone ? [] : leftOf(until - Date.now()), size = sizeText(x.size);
      if (gone) return say(x.name || t("A file that was shown here"), `${size} · ${gone === "expired" ? t("expired") : t("taken back")}`); say(x.name, `${size} · ${t("expires in {t}", { t: t(left, v) })}`, t("Open"));
    };
    const ask = async () => {
      const was = x?.name; let r, d; try { r = await fetch(`${base}/info?session=${encodeURIComponent(ctx.sessionId)}`); d = await r.json(); } catch { d = null; }
      if (r?.status === 404) { el.remove(); return; }
      x = d && r.ok ? { name: was, ...d } : { name: was, why: d?.unreachable ? unreachable(d.unreachable) : t("It could not be loaded: {why}", { why: d?.error || t("no connection") }) }; until = Date.now() + (x.left || 0); el.paint();
    };
    // asked again before it opens: it may have been taken back since the card was drawn
    open.onclick = async () => { open.disabled = true; const retry = !!x?.why; await ask(); open.disabled = false; if (!retry && el.isConnected && !open.hidden && !x.why) viewer.open([{ url: base, name: x.name }]); };
    el.paint(); ask(); return el;
  }
  setInterval(() => document.querySelectorAll(".ev.shelf").forEach((el) => el.paint?.()), 10_000);
  return { cards };
}
