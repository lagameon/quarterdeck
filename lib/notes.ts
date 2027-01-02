// Things the terminal shows that are neither a user line, an assistant line nor a tool call — and that the Chat view
// therefore left out: a recap after you have been away, "conversation compacted", notices from Claude Code, a message
// from another session, a shell command you ran yourself with "!", and the task list.
// One transcript line in, zero or more events out. Shapes are those of Claude Code 2.1.33x transcripts.
import { unwrap } from "./reports";
export type Note =
  | { k: "note"; kind: "recap" | "compact" | "info" | "warn" | "peer" | "shell"; text: string; from?: string }
  | { k: "user"; text: string }
  | { k: "tasks"; items: { id: string; subject: string; status: string }[] }
  | { k: "task"; id: string; subject?: string; status?: string };

/** What Quarterdeck itself sends a coordinator as a message from another session (a report, a notice): its text, shown like one that was typed. */
function fromQuarterdeck(raw: string): string | null {
  if (!/<cross-session-message\b[^>]*\bfrom-name="Quarterdeck"/.test(raw)) return null;
  const text = unwrap(raw).replace(/\n?<\/cross-session-message>[\s\S]*$/, "").trim(); return /^\[(?:report from thread |from Quarterdeck\])/.test(text) ? text : null;
}
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);
const kTok = (n: unknown) => (typeof n === "number" ? `${Math.round(n / 1000)}k` : "");

export function notesOf(d: any): Note[] {
  if (!d || d.isSidechain) return [];
  if (d.type === "system") {
    const text = String(d.content || "").trim();
    if (d.subtype === "away_summary" && text) return [{ k: "note", kind: "recap", text: clip(text.replace(/\s*\(disable recaps in \/config\)\s*$/, ""), 1200) }];
    if (d.subtype === "compact_boundary") {
      const m = d.compactMetadata || {};
      return [{ k: "note", kind: "compact", text: (text || "Conversation compacted") + (m.preTokens ? ` (${kTok(m.preTokens)} → ${kTok(m.postTokens)} tokens)` : "") }];
    }
    if (d.subtype === "informational" && text) return [{ k: "note", kind: d.level === "warning" ? "warn" : "info", text: clip(text, 600) }];
    return [];
  }
  if (d.type === "attachment") {
    const a = d.attachment || {};
    if (a.type === "task_reminder" && Array.isArray(a.content))
      return [{ k: "tasks", items: a.content.filter((t: any) => t && t.id != null).map((t: any) => ({ id: String(t.id), subject: String(t.subject || ""), status: String(t.status || "pending") })) }];
    const origin = typeof a.origin === "string" ? a.origin : a.origin?.kind;
    if (a.type === "queued_command" && origin === "peer" && typeof a.prompt === "string") {
      const own = fromQuarterdeck(a.prompt); if (own) return [{ k: "user", text: own }];
      const m = a.prompt.match(/^<cross-session-message\b([^>]*)>\n?([\s\S]*?)\n?(?:<\/cross-session-message>\s*)?$/);
      if (m) return [{ k: "note", kind: "peer", from: (m[1].match(/from-name="([^"]*)"/) || [])[1] || "another session", text: clip(m[2].trim(), 2000) }];
    }
    return [];
  }
  if (d.type === "user") {
    const c = d.message?.content;
    if (typeof c === "string" && d.isMeta && d.origin?.kind === "peer") {                 // …the same, when it came while nothing was running
      const own = fromQuarterdeck(c); if (own) return [{ k: "user", text: own }];
      return [{ k: "note", kind: "peer", from: d.origin.name || "another session", text: clip(String(d.origin.body ?? unwrap(c)).trim(), 2000) }];
    }
    if (typeof c === "string" && !d.isMeta) {
      const cmd = c.match(/^<bash-input>([\s\S]*?)<\/bash-input>\s*$/);
      if (cmd) return [{ k: "user", text: "! " + cmd[1].trim() }];                       // a command you ran yourself with "!"
      const out = c.match(/^<bash-stdout>([\s\S]*?)<\/bash-stdout>\s*(?:<bash-stderr>([\s\S]*?)<\/bash-stderr>)?\s*$/);
      if (out) return [{ k: "note", kind: "shell", text: clip([out[1], out[2] || ""].map((x) => x.trim()).filter(Boolean).join("\n") || "(no output)", 3000) }];
    }
    // a task was created: the result names it
    const task = d.toolUseResult && typeof d.toolUseResult === "object" ? d.toolUseResult.task : null;
    if (task && task.id != null && typeof task.subject === "string") return [{ k: "task", id: String(task.id), subject: task.subject, status: "pending" }];
    return [];
  }
  if (d.type === "assistant") {
    const out: Note[] = [];
    for (const b of Array.isArray(d.message?.content) ? d.message.content : [])
      if (b?.type === "tool_use" && b.name === "TaskUpdate" && b.input?.taskId != null && (b.input.status || b.input.subject))
        out.push({ k: "task", id: String(b.input.taskId), ...(b.input.status ? { status: String(b.input.status) } : {}), ...(b.input.subject ? { subject: String(b.input.subject) } : {}) });
    return out;
  }
  return [];
}

// What is in the terminal's input box right now (between the two rules above the footer), without the "❯ ".
// Used after pasting a message: if the text is still there, the Enter that followed it was not taken.
export function inputBox(lines: string[], sign = "❯"): string | null {
  const L = lines.map((l) => l.replace(/\s+$/, ""));
  const rules: number[] = []; for (let i = 0; i < L.length; i++) if (/^[─━]{20,}/.test(L[i])) rules.push(i);
  if (rules.length < 2) return null;
  const body = L.slice(rules[rules.length - 2] + 1, rules[rules.length - 1]);
  if (!body.length || !body[0].trimStart().startsWith(sign)) return null;
  return body.map((l, i) => (i === 0 ? l.trimStart().slice(1) : l).trim()).join("\n").trim();
}
/** Codex (seen: 0.180) draws its box the same way with this sign, and its suggestion dim as well. Without the two rules the box is "unknown". */
export const CODEX_BOX = "›";
/** One cell of a terminal line. */
export type Cell = { ch: string; dim: boolean; inverse: boolean };
/** What stands in the input box and was not sent: "text", nothing ("empty"), or "unknown" when the box is not on the screen as a whole — a draft
 *  of many lines whose top has scrolled away looks like no box at all — and then nobody may type there. Claude Code draws a suggestion of its
 *  own in it, dim, with the cursor (inverse) on its first letter: that is not text. `cells`: the same lines as inputBox reads. */
export function boxState(cells: Cell[][], sign = "❯"): "empty" | "text" | "unknown" {
  const lines = cells.map((l) => l.map((c) => c.ch || " ").join("")), box = inputBox(lines, sign); if (box === null) return "unknown"; if (!box) return "empty";
  const rules: number[] = []; lines.forEach((l, i) => { if (/^[─━]{20,}/.test(l)) rules.push(i); });
  const body = cells.slice(rules[rules.length - 2] + 1, rules[rules.length - 1]).flat(), text = body.slice(body.findIndex((c) => c.ch === sign) + 1).filter((c) => c.ch.trim());
  if (text.some((c) => !c.dim && !c.inverse)) return "text";
  return text.length > 0 && !text.some((c) => c.dim) ? "text" : "empty";                          // only the letter under the cursor: written, unless it begins a dim suggestion
}
