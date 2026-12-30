// Voice mode: what is read aloud, in which order, and when a dictated message goes out. No DOM, no network and no speech in
// here; app.js ("voice mode") brings those. Tests: test/voice.test.ts, scripts/demo/pagecheck.py voice.

/** The language a text is read in. A text without a letter goes by the page's language. */
export const isZh = (text, pageZh = false) => (/\p{L}/u.test(text) ? (text.match(/[\u4e00-\u9fff]/g) || []).length > text.length * 0.15 : pageZh);
/** In pieces: one very long utterance is cut off by some browsers. */
export const pieces = (text) => (text.match(/[^。！？.!?\n]{1,220}[。！？.!?]?/g) || [text]).map((p) => p.trim()).filter(Boolean);

/** Stand-ins for a code block and a table in a text that is to be read (private-use characters: no message has them). */
export const CODE = "\uE000", TABLE = "\uE001";
const WORD = { en: { [CODE]: "code", [TABLE]: "table" }, zh: { [CODE]: "代码", [TABLE]: "表格" } };
/** The text as it is read: one word for the first code block and one for the first table, nothing for further ones. */
export function spoken(text, pageZh) {
  const zh = isZh(text.replace(/[\uE000\uE001]/g, ""), pageZh), said = new Set();
  return text.replace(/[\uE000\uE001]/g, (m) => { if (said.has(m)) return " "; said.add(m); return ` ${WORD[zh ? "zh" : "en"][m]}${zh ? "。" : "."} `; }).replace(/\s+/g, " ").trim();
}
/** A question with its options. `input`: the number of the option that is a text field. */
export function askText(menu, input, pageZh) {
  const all = [menu.title, ...menu.options.map((o) => o.label)].join(" "), zh = isZh(all, pageZh), end = (s) => (/[.!?。！？:：]$/.test(s) ? s : s + (zh ? "。" : "."));
  const label = (o) => (o.n === input ? (zh ? "自己写答案" : "your own answer") : o.label);
  // (Not a whole script: the end of it, with the question.)
  return [end(String(menu.title || "").split("\n").slice(-12).join(" ").replace(/\s+/g, " ").trim() || (zh ? "请选择" : "Please choose")), ...menu.options.map((o) => end(zh ? `选项 ${o.n}：${label(o)}` : `Option ${o.n}: ${label(o)}`))].join(" ");
}
/** The events after the last one already known, when the stream starts anew. None when that one is not in it: then nobody can say what is new. */
export function newSince(evs, lastId) { const i = lastId ? evs.findLastIndex((e) => e.id === lastId) : -1; return i < 0 ? [] : evs.slice(i + 1); }

/** The system's own dictation, by device: "ios", "mac", "windows", "android" or "". An iPad calls itself a Macintosh; a Mac has no touch screen. */
export function dictationOf(nav) {
  const ua = nav.userAgent || "";
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return "ios";
  return /Android/.test(ua) ? "android" : /Windows NT/.test(ua) ? "windows" : /Macintosh/.test(ua) ? "mac" : "";
}

/** Reads one text at a time. Of messages that arrive meanwhile only the newest is kept (`skipped` counts the others); a question waits its
 *  turn and is never skipped. `speak(text, { start, end, fail })` starts the device's voice, `idle()` says that it is silent, `hold()` that
 *  nothing may be started now (the user is writing). `state` is for the page: reading, heard (the voice has really begun), waiting, skipped, refused. */
export function reader({ speak, cancel, idle, hold = () => false, changed = () => {}, patience = 4000, every = 500 }) {
  let cur = null, next = null, ask = null, askKey = "", missed = 0, gen = 0, timer = 0;
  const state = { reading: false, heard: false, waiting: false, skipped: 0, refused: "", endedAt: 0 };
  const draw = () => { state.reading = !!cur; state.heard &&= !!cur; state.waiting = !cur && !!(next || ask) && !state.refused; changed(); };
  const drop = () => { if (!cur) return; gen++; clearInterval(timer); cur = null; if (state.heard) state.endedAt = Date.now(); state.heard = false; cancel(); };
  function refuse(why) {                                      // kept, for the tap that may start it
    const it = cur; drop(); state.refused = why || "silent";
    if (it.key) { if (it.key === askKey) ask = it; } else if (next) missed++; else next = it;
    draw();
  }
  function start(it) {
    const g = ++gen, mine = (f) => (x) => { if (g === gen && cur === it) f(x); }, at = Date.now(); let begun = false, quiet = 0; cur = it;
    // Some browsers say nothing at all when they refuse, and some lose the end of a text: both would leave the reader waiting for ever.
    timer = setInterval(mine(() => { if (!begun) { if (Date.now() - at >= patience) refuse(""); } else if (!idle()) quiet = 0; else if (++quiet > 1) done(); }), every);
    const done = () => { clearInterval(timer); cur = null; state.heard = false; state.endedAt = Date.now(); pump(); };
    speak(it.text, { start: mine(() => { begun = state.heard = true; state.refused = ""; draw(); }), end: mine(done), fail: mine(refuse) });
  }
  /** `force`: also after a refusal, for a new text or a tap. `tap`: also while the user is writing. */
  function pump(force, tap) {
    if (!cur && (next || ask) && (tap || !hold()) && (force || !state.refused)) {
      const it = next || ask; if (next) { state.skipped = missed; missed = 0; next = null; } else ask = null;
      start(it);
    }
    draw();
  }
  return {
    state, pump: () => pump(),
    /** Asked for by a tap: what was refused, or `text`. */
    retry(text) { if (text) { next = { text }; missed = 0; } pump(true, true); },
    /** A finished message. */
    add(text) { if (!text) return; if (next) missed++; next = { text }; pump(true); },
    /** The question on the screen, "" when there is none. The same one is read once; one that is gone is not read on. */
    ask(key, text) { if (key === askKey) return; askKey = key; ask = null; if (cur?.key) drop(); if (key) ask = { key, text }; pump(!!key); },
    stop() { next = ask = null; missed = state.skipped = 0; state.refused = ""; drop(); draw(); },
    /** The user has begun to write: what is being read stops, and what was to follow. A message that comes later waits (`hold`). */
    typing() { if (cur) this.stop(); },
  };
}

/** "Send after a pause": a text that came into the box without key presses, unchanged for `quiet` ms, goes out after a countdown.
 *  A text of any other or of unknown origin (keys, paste, a draft brought back) never does, nor one that came while a question waited
 *  (`blocked`): it may be the answer, also when the question has gone since. Nor one whose countdown was cancelled. */
export function pauseSend({ active, blocked, busy, fire, visible = () => true, changed = () => {}, quiet = 2500, secs = 3, second = 1000 }) {
  let other = false, off = false, key = false, composing = false, armed = false, timer = 0;
  const halt = () => { clearTimeout(timer); timer = 0; if (me.left) { me.left = 0; changed(); } };
  const me = {
    left: 0,
    clear() { armed = false; halt(); },
    /** The page is hidden, and in front again: nothing goes out behind it, and the pause starts anew. */
    hide() { halt(); }, show() { if (armed && !timer) wait(); },
    /** The box was emptied, or filled by the page (`filled`). */
    reset(filled) { me.clear(); other = !!filled; off = key = false; },
    keydown(modifier) { if (!modifier) key = true; }, keyup() { key = false; },
    /** The input method has begun or finished a word: a countdown is put off, and the pause starts anew. */
    composing(on) { composing = on; if (timer) { halt(); wait(); } },
    /** An input event of the box. `echo`: the page was reading aloud, so this may be its own voice, picked up by the microphone. */
    input(type, value, echo) {
      if (!value) return me.reset(false);
      me.clear(); if (key || echo || blocked() || !/^(insert|delete)/.test(type || "") || /^insertFrom(Paste|Drop|Yank)|^deleteByDrag/.test(type)) other = true;
      wait();
    },
    /** A key or a tap anywhere. A modifier alone ends only a countdown: on some machines it starts the dictation. */
    cancel(modifier) { if (timer && (me.left || !modifier)) { off = true; me.clear(); } },
  };
  const ok = () => active() && !other && !off;
  function wait() { armed = ok(); if (armed && visible()) timer = setTimeout(count, quiet); }
  function count() {
    if (!ok()) return me.clear();
    if (!visible()) return halt();
    if (blocked()) { off = true; return me.clear(); }
    if (composing || (!me.left && busy())) { halt(); return wait(); }      // the last words are not settled yet, or a message is still on its way
    if (me.left === 1) { off = true; me.clear(); return fire(); }          // once: the box is emptied by sending
    me.left = me.left ? me.left - 1 : secs; changed(); timer = setTimeout(count, second);
  }
  return me;
}
