// What a coordinator's conversation is made of besides the user's words and its own: reports that Quarterdeck sends
// in when a thread stops, other notices from Quarterdeck, and the `qd` commands with which it directs its threads.
// Recognised here so that the Chat view can show them as what they are (see lib/projects.ts for where they come from).

/** "[report from thread NAME (agent)] …" → who, what happened, and what the thread said last. */
export function parseReport(text) {
  const m = /^\[report from thread (.+?) \((claude|codex)\)\]\s*([\s\S]*)$/.exec(String(text || "").trim()); if (!m) return null;
  const rest = m[3], no = /^[^\n]*?\(report #(\d+)(?:, project [\w-]+)?\)/.exec(rest), who = { name: m[1], agent: m[2], ...(no ? { n: Number(no[1]) } : {}) };   // n: its number in the ledger; reports from before there was one have none
  if (/^It has stopped\. Its last message:/.test(rest)) return { ...who, kind: "stopped", body: rest.replace(/^It has stopped\. Its last message:[ \t]*(?:\(report #\d+(?:, project [\w-]+)?\))?\s*/, "") };
  if (/^It is waiting for the user/.test(rest)) return { ...who, kind: "asking", body: (rest.match(/own view: ([\s\S]*?)\. This is for your information/) || [])[1] || "" };
  if (/session has been closed/.test(rest)) return { ...who, kind: "closed", body: "" };
  return { ...who, kind: "stopped", body: rest };
}
/** "[from Quarterdeck] …" (instructions on adoption, a merge, a request for a handoff note) → its text. */
export function parseNotice(text) {
  const m = /^\[from Quarterdeck\]\s*([\s\S]*)$/.exec(String(text || "").trim()); return m ? m[1] : null;
}

// Words of a shell command, quotes respected; stops at an unquoted ; & | or newline. Returns [words, charsConsumed].
function words(s) {
  const out = []; let cur = "", q = "", i = 0, any = false;
  for (; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = ""; else if (c === "\\" && q === '"' && i + 1 < s.length) cur += s[++i]; else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; any = true; continue; }
    if (c === "\\" && i + 1 < s.length) { cur += s[++i]; any = true; continue; }
    if (c === ";" || c === "&" || c === "|" || c === "\n") break;
    if (c === " " || c === "\t") { if (cur || any) out.push(cur); cur = ""; any = false; continue; }
    cur += c; any = true;
  }
  if (cur || any) out.push(cur);
  return [out, i];
}
/** The `qd` calls in a shell command: [{cmd, name?, agent?, on?, text?}] in order. Other commands around them are ignored.
 *  Coordinators write the call in several ways, all seen in real sessions:
 *    "/path/bun" "/path/scripts/qd" --port 7690 -p ID send NAME "…"          the tool by its path
 *    Q='… scripts/qd …'; $Q send NAME "…"                                     through a variable
 *    Q(){ … scripts/qd … "$@"; }; Q send NAME "$M …"                          through a shell function, the text partly in a variable */
export function parseQdOps(input) {
  let s = String(input || ""); const ops = [];
  // The page gets a tool's input as JSON text ({"command": "…", "description": "…"}), possibly cut short.
  if (/^\s*\{/.test(s)) { try { const j = JSON.parse(s); if (typeof j?.command === "string") s = j.command; } catch { s = s.replace(/^\s*\{\s*"command"\s*:\s*"/, "").replace(/\\(["\\])/g, "$1").replace(/\\n/g, "\n"); } }
  if (!/scripts\/qd/.test(s)) return ops;
  // names that stand for the tool: shell functions and variables whose definition mentions it
  const fns = [...s.matchAll(/(?:^|[;\n]\s*)(?:function\s+)?([A-Za-z_]\w*)\s*\(\)\s*\{[^}]*scripts\/qd[^}]*\}/g)].map((m) => m[1]);
  const vars = {}; for (const m of s.matchAll(/(?:^|[;\n]\s*)(?:export\s+)?([A-Za-z_]\w*)=(?:'([^']*)'|"((?:[^"\\]|\\.)*)")/g)) vars[m[1]] = m[2] ?? m[3].replace(/\\(.)/g, "$1");
  const toolVars = Object.keys(vars).filter((k) => /scripts\/qd/.test(vars[k]));
  const callers = ['scripts\\/qd"?', ...toolVars.map((v) => `\\$\\{?${v}\\}?`), ...fns.map((f) => `(?:^|[;&|\\n])\\s*${f}`)];   // a function is called at the start of a statement (no look-behind: older Safari has none)
  const re = new RegExp(`(?:${callers.join("|")})((?:\\s+(?:--port\\s+\\d+|-p\\s+\\w+|--as\\s+\\S+|--box\\s+(?:"[^"]*"|\\S+)))*)\\s+(threads|start|send|reports|report|read|notes|note|replace|forget|pin|unpin|rename|done|reopen|review)\\b`, "gm"); let m;
  const expand = (t) => t.replace(/\$\{?([A-Za-z_]\w*)\}?/g, (all, k) => (k in vars && !toolVars.includes(k) ? vars[k] : all));
  while ((m = re.exec(s))) {
    let [w] = words(s.slice(m.index + m[0].length)); const op = { cmd: m[2] }; const rest = [];
    { const cut = w.findIndex((x) => /^\d?>{1,2}/.test(x)); if (cut >= 0) w = w.slice(0, cut); }   // "2>&1", "> file": the shell's, not the command's
    for (let i = 0; i < w.length; i++) { const f = /^--(agent|name|on)$/.exec(w[i]); if (f && i + 1 < w.length) op[f[1]] = w[++i]; else rest.push(w[i]); }
    if (op.cmd === "send" || op.cmd === "read" || op.cmd === "report" || op.cmd === "rename" || op.cmd === "done" || op.cmd === "reopen" || op.cmd === "review") { op.name = rest.shift() || ""; }
    if (rest.length) op.text = expand(rest.join(" "));
    ops.push(op);
  }
  return ops;
}

/** A message as one line of plain words, for an excerpt: no Markdown marks, no table rows, no code blocks. If nothing else
 *  is in it, the words of the table or of the code. Identifiers keep their underscores, "2 * 3" its star. */
export function plainWords(text) {
  const src = String(text || ""), lines = src.replace(/^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, "\n").split("\n");
  const sep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l) && l.includes("|"), out = lines.map((l) => (/^\s*\|/.test(l) ? null : l));
  lines.forEach((l, i) => {                                     // a table can also be written without the outer bars: known by its separator line
    if (!sep(l)) return; out[i] = null; if (lines[i - 1]?.includes("|")) out[i - 1] = null;
    for (let k = i + 1; k < lines.length && lines[k].includes("|"); k++) out[k] = null;
  });
  const inline = (s) => s.replace(/!?\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, "$1").replace(/!?\[([^\]]+)\]\[[^\]]*\]/g, "$1").replace(/<(https?:[^>\s]+)>/g, "$1").replace(/`+/g, "")
    .replace(/(\*{1,3}|~~)(?=\S)([^\n]*?\S)\1/g, "$2").replace(/(^|[\s(])(_{1,2})(?=\S)([^\n]*?\S)\2(?=$|[\s).,:;!?])/g, "$1$3");
  const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, stop = (s, c) => (/[\p{L}\p{N})\]"'%]$/u.test(s) ? s + c : s), kept = out.filter((l) => l !== null && l.trim() && !/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(l)).map((l) => l.replace(/^\s*(?:>\s?)+/, ""));
  const words = kept.map((l, i) => { const h = /^\s*#{1,6}\s+/; if (h.test(l)) return stop(inline(l.replace(h, "").replace(/\s+#+\s*$/, "")).trim(), ":"); if (item.test(l)) return stop(inline(l.replace(item, "")).trim(), kept[i + 1] && item.test(kept[i + 1]) ? ";" : kept[i + 1] ? "." : ""); return inline(l); }).join(" ").replace(/\s+/g, " ").trim();
  return words || inline(src.split("\n").filter((l) => !sep(l) && !/^\s*(```|~~~)/.test(l)).join(" ").replace(/\|/g, " ")).replace(/\s+/g, " ").trim();
}
/** What a thread needs from you: the groups of the project page, and the colour and order of the dots on a project's card. */
export const threadGroup = (x) => (x.state === "done" ? "done" : x.state === "asking" ? "ask" : x.land?.ahead > 0 && x.state !== "working" ? "merge" : x.state === "working" || x.state === "starting" ? "run" : "rest");
/** The open threads in that order, so that what is cut off when there are many is what needs you least. */
export const openThreads = (xs) => { const rank = ["ask", "merge", "run", "rest"]; return xs.filter((x) => x.state !== "gone" && x.state !== "done").sort((a, b) => rank.indexOf(threadGroup(a)) - rank.indexOf(threadGroup(b))); };
/** The project cards beside the sidebar: how many stand in each row, at most four and none narrower than about 260 px (a gap is 12). The rows
 *  differ by one card at most and each is filled, so no card stands alone beside empty space — except the only one there is. */
export function cardRows(n, width) {
  const most = Math.max(1, Math.min(4, Math.floor((width + 12) / 272))), rows = Math.ceil(n / most); return Array.from({ length: rows }, (_, i) => Math.floor(n / rows) + (i < n % rows ? 1 : 0));
}
