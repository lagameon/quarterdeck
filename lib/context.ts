// How full a session's context is, and handing a session's work over to a fresh one.
//
// Context: every assistant line in a Claude Code transcript carries the usage of its request. What was sent — new
// input plus what was read from and written to the cache — is the size of the context at that moment. Claude Code
// compacts by itself near a limit; each compaction leaves a `compact_boundary` line that says how full it was
// (`preTokens`), which is the best available measure of where that limit is for this session.

export type Ctx = { used: number; model?: string };
/** `lines`: the end of a transcript, oldest first. The context size at the last request of the main conversation. */
export function usageOfLines(lines: string[]): Ctx | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]; if (!l.startsWith("{") || !l.includes('"usage"')) continue;
    let e: any; try { e = JSON.parse(l); } catch { continue; }
    if (e.type !== "assistant" || e.isSidechain) continue;
    const u = e.message?.usage; if (!u) continue;
    const used = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    if (used > 0) return { used, model: e.message?.model };
  }
  return null;
}
/** The newest compaction in a piece of transcript: how full the context was, and how full it was afterwards. */
export function lastCompaction(text: string): { pre: number; post: number; trigger: string } | null {
  const i = text.lastIndexOf('"subtype":"compact_boundary"'); if (i < 0) return null;
  const a = text.lastIndexOf("\n", i) + 1, b = text.indexOf("\n", i);
  try { const m = JSON.parse(text.slice(a, b < 0 ? undefined : b)).compactMetadata || {}; return m.preTokens ? { pre: m.preTokens, post: m.postTokens || 0, trigger: String(m.trigger || "") } : null; } catch { return null; }
}

/** Where this session will compact, as far as it can be told. A session compacts near the size at which it compacted
 *  last (`pre`). If it is already past that, its window has changed (another model): sessions seen in the wild compact
 *  near 370k or near 970k, so past 400k the larger one is assumed. Unknown before the first compaction below that. */
export function ctxLimit(used: number, pre?: number): number | undefined {
  if (pre && used <= pre * 1.03) return pre;
  return used > 400_000 ? 970_000 : undefined;
}

// Handing over: a session that has grown long writes down what a successor needs, and a new session starts from that
// note in the same folder under the same name. Nothing of the old conversation is carried over except the note.
export const HANDOFF_ASK = `[from Quarterdeck] This conversation is being continued in a fresh session, which will see none of it. Write the handoff note for that session now, as your whole reply (markdown, no preamble, do not use any tools for it unless you must look something up):

1. Goal — what this work is for, in two or three sentences.
2. State — what is done, what is half done, what is not started. Be specific: file paths, branch and worktree names, commit ids, test names, commands, ids of running jobs.
3. Decisions — what was decided and why, including what the user ruled out. Quote the user's own words where they set a rule.
4. Open questions and things waiting on someone.
5. Next steps, in order.
6. Traps — what went wrong before and must not be repeated.

Write it so that someone who was never here could carry on. Do not start or change any work because of this message.`;

export function handoffPrompt(name: string, note: string, extra = ""): string {
  return `You are continuing work that was done in an earlier session ("${name}"). That conversation is not available to you; its handoff note is below. Read it, check the few things that are quick to check inside this folder (do not search outside it; if something is not where the note says, say so instead of looking for it elsewhere), then tell the user in a few sentences where things stand and what you will do next — and wait for their go-ahead before changing anything.
${extra ? "\n" + extra.trim() + "\n" : ""}
--- handoff note ---
${note.trim()}
--- end of handoff note ---`;
}
/** A reply is a usable note when it has some length and is not just an acknowledgement. */
export const looksLikeNote = (text: string) => (text || "").trim().length >= 300;
