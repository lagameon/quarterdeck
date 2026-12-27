// What a coordinator's conversation is made of besides the user's words and its own: reports that Quarterdeck sends
// in when a thread stops, other notices from Quarterdeck, and the `qd` commands with which it directs its threads.
// Recognised here so that the Chat view can show them as what they are (see lib/projects.ts for where they come from).

/** "[report from thread NAME (agent)] …" → who, what happened, and what the thread said last. */
export function parseReport(text) {
  const m = /^\[report from thread (.+?) \((claude|codex)\)\]\s*([\s\S]*)$/.exec(String(text || "").trim()); if (!m) return null;
  const rest = m[3];
  if (/^It has stopped\. Its last message:/.test(rest)) return { name: m[1], agent: m[2], kind: "stopped", body: rest.replace(/^It has stopped\. Its last message:\s*/, "") };
  if (/^It is waiting for the user/.test(rest)) return { name: m[1], agent: m[2], kind: "asking", body: (rest.match(/own view: ([\s\S]*?)\. This is for your information/) || [])[1] || "" };
  if (/session has been closed/.test(rest)) return { name: m[1], agent: m[2], kind: "closed", body: "" };
  return { name: m[1], agent: m[2], kind: "stopped", body: rest };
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
/** The `qd` calls in a shell command: [{cmd, name?, agent?, on?, text?}] in order. Other commands around them are ignored. */
export function parseQdOps(input) {
  let s = String(input || ""); const ops = [];
  // The page gets a tool's input as JSON text ({"command": "…", "description": "…"}), possibly cut short.
  if (/^\s*\{/.test(s)) { try { const j = JSON.parse(s); if (typeof j?.command === "string") s = j.command; } catch { s = s.replace(/^\s*\{\s*"command"\s*:\s*"/, "").replace(/\\(["\\])/g, "$1").replace(/\\n/g, "\n"); } }
  // the tool by its path, or through a variable it was put in ($Q, ${QD} …), followed by its options and a command
  const re = /(?:scripts\/qd"?|\$\{?[A-Za-z_]\w*\}?)((?:\s+(?:--port\s+\d+|-p\s+\w+))*)\s+(threads|start|send|read|note)\b/g; let m;
  while ((m = re.exec(s))) {
    if (!/scripts\/qd/.test(m[0]) && !/scripts\/qd/.test(s)) continue;        // a variable only counts when the command mentions the tool at all
    const [w] = words(s.slice(m.index + m[0].length)); const op = { cmd: m[2] }; const rest = [];
    for (let i = 0; i < w.length; i++) { const f = /^--(agent|name|on)$/.exec(w[i]); if (f && i + 1 < w.length) op[f[1]] = w[++i]; else rest.push(w[i]); }
    if (op.cmd === "send" || op.cmd === "read") { op.name = rest.shift() || ""; }
    if (rest.length) op.text = rest.join(" ");
    ops.push(op);
  }
  return ops;
}
