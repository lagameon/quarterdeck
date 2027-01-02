// OpenAI Codex CLI sessions, read from Codex's own files (~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl).
// Like everything Quarterdeck reads, these are not a public interface; the shapes below are those of codex-cli
// 0.145 – 0.173. Unknown lines are skipped, never an error.
//
// A rollout file starts with a `session_meta` line. `originator` tells who started the session:
//   codex-tui   a person, in a terminal            → listed
//   codex_exec  `codex exec …` — a script or another agent delegating work → not listed (there are thousands)
// and a `source` that is an object marks a sub-agent thread of another session → not listed either.

export type CodexMeta = { id: string; cwd: string; originator: string; version: string; at: string; mine: boolean; parent?: string };      // parent: of a sub-agent, the session that started it

// The first line can be very long (it carries the base instructions), so the few fields are picked out of its start
// instead of parsing the whole line.
export function codexMeta(head: string): CodexMeta | null {
  if (!head.includes('"session_meta"')) return null;
  const str = (k: string) => (head.match(new RegExp(`"${k}":"((?:[^"\\\\]|\\\\.)*)"`)) || [])[1] ?? "";
  const id = str("id") || str("session_id"); if (!id) return null;
  const originator = str("originator"); const source = str("source");               // "" when `source` is an object (a sub-agent)
  let cwd = str("cwd"); try { cwd = JSON.parse(`"${cwd}"`); } catch {}
  const sub = str("thread_source") === "subagent" && str("parent_thread_id");
  return { id, cwd, originator, ...(sub ? { parent: sub } : {}), version: str("cli_version"), at: (head.match(/"timestamp":"([^"]+)"/) || [])[1] || "",
    mine: originator !== "codex_exec" && !!source && str("thread_source") !== "subagent" };
}

// Which record belongs to which terminal? Codex does not say: the record is written by a background process that all
// terminals share, so neither a process id nor an open file leads from one to the other, and folder and time fit every
// session started there at that moment. What a terminal alone has is the message it was started with: it is the first
// message in its record, word for word. (A project's thread is told its own name in it, so no two are the same.)
// Nothing is guessed. A record that two terminals could have written — the same message twice, or two started without
// one — is given to neither; the terminal can still be opened as a terminal.
export type CodexStart = { tmux: string; cwd: string; at: number; prompt: string; gone?: number };   // at: before it was launched · gone: when its terminal was seen closed
export type CodexRecord = { id: string; cwd: string; at: number; first: string };
const words = (s: string) => s.replace(/\s+/g, " ").trim();
// What Codex itself puts before the first message, in a user's name (codex-cli 0.145 – 0.180; every record on one machine was looked at):
// two blocks, each a text of its own, and the instructions of an AGENTS.md. Nothing else is skipped: what a person writes may begin with a tag.
const INJECTED = [/^<environment_context>[\s\S]*<\/environment_context>\s*$/, /^<recommended_plugins>[\s\S]*<\/recommended_plugins>\s*$/, /^# AGENTS\.md instructions(?: for [^\n]+)?\n\n<INSTRUCTIONS>[\s\S]*<\/INSTRUCTIONS>\s*$/];   // " for <folder>" is missing when the instructions are the user's global ~/.codex/AGENTS.md
/** The first message a person gave in a record, unshortened; "" while there is none. */
export function codexFirst(head: string): string {
  for (const l of head.split("\n")) {
    if (!l.includes('"role":"user"')) continue;
    let p: any; try { p = JSON.parse(l).payload; } catch { continue; }
    if (p?.type === "message" && p.role === "user") for (const c of p.content || []) if (typeof c?.text === "string" && c.text.trim() && !INJECTED.some((re) => re.test(c.text))) return c.text;
  }
  return "";
}
export function claimCodex(starts: CodexStart[], records: CodexRecord[]): { id: string; tmux: string }[] {
  const has = (r: CodexRecord, prompt: string) => words(r.first) === words(prompt);
  const could = (s: CodexStart, r: CodexRecord) => r.cwd === s.cwd && r.at >= s.at && r.at <= (s.gone ?? Infinity) &&
    (words(s.prompt) ? has(r, s.prompt) : !!r.first && !starts.some((o) => words(o.prompt) && has(r, o.prompt)));
  return starts.filter((s) => !s.gone).flatMap((s) => {
    const mine = records.filter((r) => could(s, r));
    return mine.length === 1 && !starts.some((o) => o !== s && could(o, mine[0])) ? [{ id: mine[0].id, tmux: s.tmux }] : [];
  });
}

/** Which terminals are gone. One is only when two answers of tmux, asked at least two seconds apart and after it was last seen, do not
 *  name it; a query that failed says nothing, and one that turns up again is back. Times are when tmux was asked, not when it answered. */
export class Terminals {
  private seen = new Map<string, number>(); private missing = new Map<string, { since: number; sure: boolean }>();
  saw(name: string, at: number) { if (at >= (this.seen.get(name) || 0)) { this.seen.set(name, at); this.missing.delete(name); } }
  /** One reading: `names` = what tmux listed, null = it could not be asked. `known`: the terminals that matter. */
  read(names: string[] | null, asked: number, known: string[]) {
    if (names) for (const n of known) {
      if (names.includes(n)) { this.saw(n, asked); continue; }
      const m = this.missing.get(n); if (asked <= (this.seen.get(n) || 0)) continue;                  // asked before it was there
      if (!m) this.missing.set(n, { since: asked, sure: false }); else if (asked - m.since >= 2000) m.sure = true;
    }
    for (const x of [this.seen, this.missing]) for (const n of x.keys()) if (!known.includes(n)) x.delete(n);
  }
  /** When it was first missed, once that is certain; undefined = there, or not known to be gone. */
  gone(name: string): number | undefined { const m = this.missing.get(name); return m?.sure ? m.since : undefined; }
}
/** What `tmux list-sessions` said: its lines, or null when that is no answer (killed, not started, an error). No server running = no sessions. */
export const tmuxAnswer = (r: { code: number; out: string; err: string }): string[] | null =>
  r.code === 0 ? r.out.split("\n").filter(Boolean) : r.code > 0 && /no server running|No such file or directory|no sessions/i.test(r.err) ? [] : null;

type Ev = { k: string; id: string; ts: string; [x: string]: unknown };
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);
const textOf = (content: unknown) => (Array.isArray(content) ? content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("\n") : typeof content === "string" ? content : "");

// What a tool call does, in one line. Codex runs shell commands through a small script:
//   text(await tools.exec_command({cmd:"cat note.txt",max_output_tokens:2000}));
function toolSummary(name: string, input: string): string {
  const cmd = input.match(/\bcmd\s*:\s*"((?:[^"\\]|\\.)*)"/) || input.match(/"(?:command|cmd)"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (cmd) { try { return JSON.parse(`"${cmd[1]}"`).split("\n")[0].slice(0, 200); } catch { return cmd[1].slice(0, 200); } }
  return input.replace(/\s+/g, " ").trim().slice(0, 200);
}

// One rollout line → chat events, in the vocabulary the page already knows (user, assistant, tool, result, note).
export function codexEvents(line: string): Ev[] {
  if (!line.startsWith("{")) return [];
  let d: any; try { d = JSON.parse(line); } catch { return []; }
  const p = d.payload; if (!p || typeof p !== "object") return [];
  const ts = d.timestamp || "", id = `cx${d.ordinal ?? ""}:${p.id || p.call_id || ts}`;
  if (d.type === "compacted") return [{ k: "note", kind: "compact", id, ts, text: "Conversation compacted" }];
  if (d.type !== "response_item") return [];
  if (p.type === "message") {
    const text = textOf(p.content).trim();
    if (!text) return [];
    if (p.role === "assistant") return [{ k: "assistant", id, ts, text }];
    if (p.role === "user" && !text.startsWith("<") && !text.startsWith("# AGENTS.md instructions")) return [{ k: "user", id, ts, text }];   // "<environment_context>…" etc. are Codex's own notes
    return [];
  }
  if (p.type === "custom_tool_call" || p.type === "function_call" || p.type === "local_shell_call") {
    const input = typeof p.input === "string" ? p.input : typeof p.arguments === "string" ? p.arguments : JSON.stringify(p.action ?? p.input ?? p.arguments ?? "");
    const shell = /exec_command|"command"|\bcmd\b/.test(input) || p.type === "local_shell_call";
    return [{ k: "tool", id, ts, name: shell ? "Shell" : String(p.name || "tool"), summary: toolSummary(String(p.name || ""), input), input: clip(input, 3000), toolId: String(p.call_id || p.id || id) }];
  }
  if (p.type === "custom_tool_call_output" || p.type === "function_call_output" || p.type === "local_shell_call_output") {
    let text = textOf(p.output) || (typeof p.output === "string" ? p.output : "");
    // {"chunk_id":…,"output":"…","exit_code":0}: show the output, flag a non-zero exit
    let isError = false;
    const m = text.match(/\{"chunk_id"[\s\S]*\}\s*$/);
    if (m) { try { const o = JSON.parse(m[0]); text = String(o.output ?? ""); isError = typeof o.exit_code === "number" && o.exit_code !== 0; } catch {} }
    return [{ k: "result", id, ts, toolId: String(p.call_id || ""), text: clip(text.trim(), 4000), isError }];
  }
  return [];
}

// Does a Codex terminal wait at a question — an approval for a command, or whether to trust a folder? Codex writes nothing
// to its record while it waits, so the screen is the only place to see it. The whole visible screen counts: the trust
// question is drawn at the top of an otherwise empty one.
const ASKS = /Would you like to run the following command\?|Press enter to confirm or esc to cancel|Trust this folder\?|Do you trust the (files|contents) |Allow Codex to /;
export const codexAsks = (screen: string) => ASKS.test(screen);

// Is a turn running? The last `task_started` / `task_complete` in the tail of the file says so.
// `quietMs`: how long ago the file was last written. A turn whose start marker lies further back than the tail that was
// read still counts as running while the file is being written.
export function codexState(tail: string, quietMs = Infinity): "working" | "done" {
  const mark = codexMark(tail); if (mark) return mark;
  return quietMs < 20_000 ? "working" : "done";
}
/** The last word of a stretch of a record on whether a turn runs; "" = it says nothing about it. A turn is often longer than what is read
 *  of its record (86 of 275 on one machine passed 400 kB), so a reader that finds nothing has to look further back, not at the clock. */
export function codexMark(tail: string): "working" | "done" | "" {
  const a = tail.lastIndexOf('"type":"task_started"'), b = Math.max(tail.lastIndexOf('"type":"task_complete"'), tail.lastIndexOf('"type":"turn_aborted"'));
  if (a < 0 && b < 0) return "";
  return a > b ? "working" : "done";
}
