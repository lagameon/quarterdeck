// The viewer: a picture or a file of this server, shown in a layer over the page instead of a page of its own. From a home-screen icon
// there is no address bar, so a page of its own has no way back. app.js gives it the clicked links; the rules (first part) have no DOM.

/** Where a link leads: "out" (another site, mail, data), "view" (this app itself), "file" (something this server hands out). */
export function linkKind(href, here) {
  let u; try { u = new URL(href, here); } catch { return "out"; }
  if (u.origin !== new URL(here).origin || !/^https?:$/.test(u.protocol)) return "out";
  return /^\/(index\.html)?$|^\/n\/[\w-]+\/?$/.test(u.pathname) ? "view" : "file";
}
/** How a content type is shown: "picture", "pdf", "text", or "" = not here. A web page is never drawn: it would run as a part of this app. */
export function showAs(type) {
  const x = String(type || "").split(";")[0].trim().toLowerCase();
  if (x.startsWith("image/")) return "picture";
  if (x === "application/pdf") return "pdf";
  return x !== "text/html" && (x.startsWith("text/") || /^application\/(json|xml|yaml|x-yaml|toml|javascript|x-ndjson)$|\+(json|xml)$/.test(x)) ? "text" : "";
}
/** iPhone or iPad, opened from the home-screen icon: a link of this server stays inside the app there, whatever its target. (An iPad calls itself a Mac.) */
export const staysInside = ({ ua, touch, standalone }) => !!standalone && (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1));
export const sizeText = (n) => (!Number.isFinite(n) || n < 0 ? "" : n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} kB` : `${(n / 1e6).toFixed(1)} MB`);
/** The name a file is given: what the server calls it, else the end of the address. */
export function nameOf(url, disposition = "") {
  const star = /filename\*=(?:UTF-8'')([^;]+)/i.exec(disposition), plain = /filename="?([^";]+)/i.exec(disposition), safe = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
  return (star ? safe(star[1]) : plain ? plain[1] : /^data:/.test(url) ? "" : safe(url.split(/[?#]/)[0].split("/").pop())).split(/[\\/]/).pop();
}
/** A name to save under: a picture out of a message is called by its description and has no ending of its own. */
export function withEnding(name, type) {
  const end = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/avif": "avif" }[String(type || "").split(";")[0]];
  return end && !/\.[a-z0-9]{2,5}$/i.test(name) ? `${name.replace(/[\\/:]/g, "-").slice(0, 80)}.${end}` : name;
}
/** How far a picture may be moved: never past its own edge. */
export const within = (at, size, room) => { const far = Math.max(0, (size - room) / 2); return Math.max(-far, Math.min(far, at)); };

/** Why a file that a report names is not shown (lib/reportfile.ts). */
export const REFUSED = { gone: "This file is not there, or not there any more.", notfile: "This is not a file any more, or only a link to one.", empty: "This file is empty.", large: "This file is too large to be shown here: more than 10 MB.", kind: "This cannot be shown here: what is in the file now is not plain text, or not what its name says." };
/** One history entry for a layer over the page (`key` marks it), the address unchanged. Every way out is a step back in the history, so the entry
 *  never stays behind: call leave(), never dialog.close(). `shown`: is the layer up; `hide`: take it away (it may be gone already). */
export function ownEntry(key, shown, hide) {
  let leaving = 0; const mine = () => !!history.state?.[key], gone = () => { clearTimeout(leaving); leaving = 0; hide(); };
  // Forward into the entry, or Back onto it from a later one: there is nothing to show any more, the view under it is meant.
  addEventListener("popstate", () => { if (!mine()) gone(); else if (!shown()) history.back(); });
  if (mine()) history.back();      // loaded anew with the layer open
  return {
    enter: () => { if (!mine()) history.pushState({ [key]: true }, ""); },
    leave: () => { if (!shown() || leaving) return; if (!mine()) return gone(); leaving = setTimeout(gone, 800); history.back(); },      // popstate takes it away; the timer is for a browser that says nothing
  };
}

const TEXT_MAX = 1_000_000;      // characters of a text that are drawn
export function makeViewer({ t, openDlg, unreachable = (x) => x.label }) {
  const $ = (s) => document.querySelector(s), dlg = $("#viewer"), stage = $("#vwStage"), body = $("#vwBody");
  const inside = staysInside({ ua: navigator.userAgent, touch: navigator.maxTouchPoints, standalone: matchMedia("(display-mode: standalone)").matches || navigator.standalone === true });
  let v = null;       // v: what is shown: { items, at, url (of the blob), stop, img }
  let s = 1, x = 0, y = 0;         // the picture's scale and place, from the middle of the stage

  // ── in and out ── The viewer owns one history entry (ownEntry).
  const { enter, leave } = ownEntry("viewer", () => !!v, () => { if (!v) return; drop(); v = null; if (dlg.open) dlg.close(); });
  function open(items, at = 0) {
    if (v || !items.length) return;
    v = { items, at }; enter(); openDlg($("#viewer")); show();
  }
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); leave(); });
  dlg.addEventListener("close", () => { if (v && !dlg.open) leave(); });      // a browser may close it without asking (a second Esc)
  $("#vwBack").onclick = $("#vwX").onclick = leave;

  // ── one file ──
  function drop() { v.stop?.abort(); if (v.url) URL.revokeObjectURL(v.url); v.url = v.img = v.file = null; pts.clear(); body.replaceChildren(); }
  const step = (d) => { const to = v.at + d; if (to < 0 || to >= v.items.length) return false; drop(); v.at = to; show(); return true; };
  function say(what, again) {
    const el = document.createElement("div"); el.className = "vwSay"; el.setAttribute("role", "status");
    for (const [tag, text] of [["b", v.name], ["span", sizeText(v.size)], ["p", what]]) if (text) { const e = document.createElement(tag); e.textContent = text; el.append(e); }
    if (again) { const b = document.createElement("button"); b.textContent = t("Try again"); b.onclick = () => { drop(); show(); }; el.append(b); }
    body.replaceChildren(el); stage.dataset.as = "say";
  }
  async function show() {
    const it = v.items[v.at], stop = (v.stop = new AbortController()), n = v.items.length, data = /^data:/.test(it.url), gone = () => !v || v.stop !== stop;
    v.name = it.label || (it.name || nameOf(it.url)).split("/").pop() || t("Picture"); v.size = NaN; v.type = ""; s = 1; x = y = 0;
    $("#vwAs").textContent = it.note || ""; $("#vwAs").hidden = !it.note;
    const save = $("#vwSave"), head = () => { $("#vwName").textContent = v.name; $("#vwName").title = it.name || v.name; save.download = withEnding(v.name, v.type); }; head();
    $("#vwCount").textContent = n > 1 ? `${v.at + 1} / ${n}` : ""; $("#vwPrev").hidden = $("#vwNext").hidden = n < 2; $("#vwPrev").disabled = !v.at; $("#vwNext").disabled = v.at === n - 1;
    $("#vwPrev").ariaLabel = $("#vwPrev").title = t("Previous picture"); $("#vwNext").ariaLabel = $("#vwNext").title = t("Next picture"); $("#vwX").ariaLabel = $("#vwX").title = t("Close (Esc)");
    const away = $("#vwOpen"), copy = $("#vwCopy"), share = $("#vwShare"); away.href = it.url; away.hidden = data || inside; copy.hidden = data || !inside; copy.textContent = t("Copy link");
    save.hidden = inside; save.href = it.url; share.hidden = !inside; share.disabled = true;
    say(t("Loading…"));
    let r, blob, as = "";
    try {
      r = await fetch(it.url, { signal: stop.signal }); if (gone()) return;
      if (!r.ok) { const why = await r.json().catch(() => ({})); if (gone()) return; save.hidden = share.hidden = true; if (Object.hasOwn(REFUSED, why.refused)) { away.hidden = copy.hidden = true; return say(t(REFUSED[why.refused])); } if (r.status === 410) return say(why.gone === "expired" ? t("This file has expired.") : t("This file was taken back.")); return say(why.unreachable ? unreachable(why.unreachable) : r.status === 404 ? t("This file is not there, or not there any more.") : t("It could not be loaded: {why}", { why: why.error || `HTTP ${r.status}` }), true); }
      if (!it.name && !it.label) { v.name = nameOf(it.url, r.headers.get("content-disposition") || "") || v.name; }
      const type = r.headers.get("content-type") || "", len = r.headers.get("content-length"); as = showAs(type); v.type = type; head(); v.size = len && !r.headers.get("content-encoding") ? Number(len) : NaN;
      // An address this server does not know is answered with the app's own page.
      if (/^text\/html/.test(type)) { blob = await r.blob(); if (gone()) return; if ((await blob.slice(0, 4000).text()).includes('href="/manifest.webmanifest"')) { if (gone()) return; save.hidden = share.hidden = true; return say(t("This file is not there, or not there any more.")); } }
      else if (as || inside) blob = await r.blob();
      else { stop.abort(); v.stop = stop; }                        // not shown here: what the browser's own download fetches is not fetched twice
    } catch { if (!gone()) { save.hidden = share.hidden = true; say(t("It could not be loaded: {why}", { why: t("no connection") }), true); } return; }
    if (gone()) return;
    if (blob) { v.size = blob.size; v.url = URL.createObjectURL(blob); if (!/^text\/html/.test(blob.type)) save.href = v.url; }
    if (inside) { v.file = new File([blob], withEnding(v.name, v.type), { type: blob.type }); share.hidden = !navigator.canShare?.({ files: [v.file] }); share.disabled = false; }
    if (as === "picture") {
      const img = new Image(); img.alt = it.name || v.name; img.draggable = false;
      img.onload = () => { if (gone()) return; v.img = img; body.replaceChildren(img); stage.dataset.as = "picture"; place(); };
      img.onerror = () => { if (!gone()) say(t("This picture cannot be shown here.")); }; img.src = v.url;
    } else if (as === "pdf") {
      const f = document.createElement("iframe"); f.title = v.name; f.src = v.url; body.replaceChildren(f); stage.dataset.as = "pdf";
      if (/iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.maxTouchPoints > 1) { const p = document.createElement("p"); p.className = "vwNote"; p.textContent = t("A phone or tablet may show the first page only. Download it to see all of it."); body.prepend(p); }
    } else if (as === "text") {
      const text = await blob.text(); if (gone()) return; const pre = document.createElement("pre"); pre.textContent = text.slice(0, TEXT_MAX); body.replaceChildren(pre); stage.dataset.as = "text"; stage.scrollTop = 0;
      if (text.length > TEXT_MAX) { const p = document.createElement("p"); p.className = "vwNote"; p.textContent = t("Only the beginning is shown. Download it to see all of it."); body.prepend(p); }
    } else say(t("This kind of file cannot be shown here."));
  }
  $("#vwPrev").onclick = () => step(-1); $("#vwNext").onclick = () => step(1);
  $("#vwShare").onclick = () => navigator.share({ files: [v.file] }).catch(() => {});      // on iOS the share sheet saves it; a download would be a page without a way back again
  $("#vwCopy").onclick = async () => {
    const link = new URL(v.items[v.at].url, location.href).href, b = $("#vwCopy"); let done = false;
    try { await navigator.clipboard.writeText(link); done = true; } catch { const f = document.createElement("textarea"); f.value = link; f.readOnly = true; dlg.append(f); f.select(); try { done = document.execCommand("copy"); } catch {} f.remove(); }
    b.textContent = done ? t("Link copied") : t("Could not copy"); setTimeout(() => (b.textContent = t("Copy link")), 2000);
  };

  // ── zoom ── One way for finger and mouse: pointer events. Double tap and double click are told here, or iOS would count one twice.
  const pts = new Map(); let one = null, two = null, many = false, tap = null;
  const most = () => Math.max(6, (3 * v.img.naturalWidth) / (v.img.offsetWidth || 1)), mid = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
  function place(soft) {
    const i = v?.img; if (!i) return; i.style.transition = soft ? "transform .18s" : "none";
    if (s > 1) { x = within(x, i.offsetWidth * s, stage.clientWidth); y = within(y, i.offsetHeight * s, stage.clientHeight); }
    i.style.transform = `translate(${x}px, ${y}px) scale(${s})`; stage.classList.toggle("zoomed", s > 1);
  }
  /** Zooms so that what is at `at` stays there. */
  function zoom(to, at = [0, 0], soft) { if (!v?.img) return; const n = Math.max(1, Math.min(most(), to)); if (n === 1) x = y = 0; else { x = at[0] - ((at[0] - x) * n) / s; y = at[1] - ((at[1] - y) * n) / s; } s = n; place(soft); }
  const double = (at) => zoom(s > 1 ? 1 : Math.min(most(), Math.max(2.5, stage.clientWidth / v.img.offsetWidth)), at, true);
  const begin = ([id, p]) => { one = { id, p, x, y, t: Date.now(), moved: false }; }, pinch = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; };
  stage.addEventListener("pointerdown", (e) => {
    if (!v?.img || e.button || e.target.closest("button")) return; if (!pts.size) many = false;
    try { stage.setPointerCapture(e.pointerId); } catch {} pts.set(e.pointerId, mid(e));
    if (pts.size === 1) begin([e.pointerId, mid(e)]); else if (pts.size === 2) { many = true; if (s === 1) x = y = 0; two = { ...pinch(), s, x, y }; }
  });
  stage.addEventListener("pointermove", (e) => {
    if (!v?.img || !pts.has(e.pointerId)) return; pts.set(e.pointerId, mid(e));
    if (pts.size === 2 && two) { const p = pinch(), n = Math.max(1, Math.min(most(), (two.s * p.d) / two.d)); x = p.m[0] - ((two.m[0] - two.x) * n) / two.s; y = p.m[1] - ((two.m[1] - two.y) * n) / two.s; s = n; if (s === 1) x = y = 0; place(); }
    else if (pts.size === 1 && one) { const p = mid(e), dx = p[0] - one.p[0], dy = p[1] - one.p[1]; if (Math.hypot(dx, dy) > 8) one.moved = true; if (!one.moved) return; if (s > 1) { x = one.x + dx; y = one.y + dy; } else if (!many && v.items.length > 1) x = dx; place(); }
  });
  const lift = (e) => {
    if (!pts.has(e.pointerId)) return; const p = mid(e); pts.delete(e.pointerId); if (!v?.img) return;
    if (pts.size === 1) { two = null; begin([...pts][0]); return; } if (pts.size) return;
    const was = one; one = two = null; if (many || !was || e.type === "pointercancel") { if (s === 1) x = y = 0; tap = null; return place(true); }
    const dx = p[0] - was.p[0], dy = p[1] - was.p[1];
    if (was.moved) { tap = null; if (s === 1) { x = y = 0; if (v.items.length > 1 && Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy) && step(dx < 0 ? 1 : -1)) return; place(true); } return; }
    if (tap && Date.now() - tap.t < 350 && Math.hypot(p[0] - tap.p[0], p[1] - tap.p[1]) < 30) { tap = null; double(p); } else tap = { t: Date.now(), p };
  };
  stage.addEventListener("pointerup", lift); stage.addEventListener("pointercancel", lift);
  stage.addEventListener("wheel", (e) => { if (!v?.img) return; e.preventDefault(); zoom(s * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 20 : 1))) * (e.ctrlKey ? 0.01 : 0.004)), mid(e)); }, { passive: false });
  let g0 = 1; for (const k of ["gesturestart", "gesturechange"]) stage.addEventListener(k, (e) => { e.preventDefault(); if (pts.size) return; if (k === "gesturestart") g0 = s; else zoom(g0 * e.scale, mid(e)); });      // a trackpad in Safari
  addEventListener("resize", () => { if (v?.img) { s = 1; x = y = 0; place(); } });
  // While it is open every key is its own: none reaches the shortcuts of the page below. Esc comes as `cancel`.
  addEventListener("keydown", (e) => {
    if (!v) return; e.stopImmediatePropagation(); if (e.metaKey || e.ctrlKey || e.altKey) return;
    const f = { ArrowLeft: () => step(-1), ArrowRight: () => step(1), "+": () => zoom(s * 1.5, undefined, true), "=": () => zoom(s * 1.5, undefined, true), "-": () => zoom(s / 1.5, undefined, true), 0: () => zoom(1, undefined, true) }[e.key];
    if (f && (v.items.length > 1 || v.img)) { if (/^Arrow/.test(e.key) ? v.items.length < 2 : !v.img) return; e.preventDefault(); f(); }
  }, true);

  // ── what goes through it ──
  /** Takes a link if it leads to a file of this server. */
  const openLink = (href, name, note = "") => { if (v || linkKind(href, location.href) !== "file") return false; open([{ url: href, name, note }]); return true; };
  function openPicture(img) {
    const all = [...(img.closest(".ev, .mc, .dtext, .dsaid, .rbody") || img.parentElement).querySelectorAll("img.pic")];
    open(all.map((i) => ({ url: i.src, label: i.alt })), Math.max(0, all.indexOf(img)));
  }
  document.addEventListener("click", (e) => {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !e.target.closest || dlg.contains(e.target)) return; const a = e.target.closest("a[href]"), img = e.target.closest("img.pic");
    const set = a?.closest("[data-pics]")?.pics, took = set ? (open(set, Math.max(0, set.findIndex((p) => p.url === a.getAttribute("href")))), true) : a ? openLink(a.href, a.getAttribute("download") || a.dataset.name || "", a.dataset.note) : img ? (openPicture(img), true) : false;
    if (took) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches?.("img.pic")) { e.preventDefault(); e.stopPropagation(); openPicture(e.target); } }, true);
  return { open, openLink };
}
