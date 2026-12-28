// Is a Claude Code session in the middle of a turn? Decided from how its transcript ends — state.json lags in both
// directions. Reading backwards, the first main-chain entry that says something decides:
//   system turn_duration / away_summary        → idle (the turn is over)
//   assistant with end_turn / stop_sequence …  → idle
//   assistant with a tool call                  → working (waiting, if the tool is a question to the user)
//   a message from the user                     → working
// Entries that look like a user message but start no turn must not count, or the "working" bubble keeps moving
// after everything has ended (seen in 10 of 178 finished transcripts):
//   output of a local command (/login, /clear, /model …) and that command's own line
//   "!" shell commands and their output
//   "[Request interrupted by user…]"            → the turn was stopped: idle
//   the summary written by a compaction         → `soft` working: true only while the file is still being written
//     (compaction in the middle of a turn goes on within seconds; a manual /compact ends there)

export type Phase = "working" | "idle" | "waiting";
const END_SUBTYPES = new Set(["turn_duration", "away_summary"]);
const NO_TURN = /^<(local-command-(stdout|stderr)|bash-(input|stdout|stderr))>/;
const LOCAL_OUT = /^<local-command-(stdout|stderr)>/;

const userText = (e: any): string => {
  const c = e.message?.content;
  if (typeof c === "string") return c.trimStart();
  if (Array.isArray(c)) { const b = c.find((x: any) => x?.type === "text"); return b ? String(b.text || "").trimStart() : ""; }
  return "";
};

/** `lines`: the end of a transcript, oldest first. `sidechain`: the file is a sub-agent's own (all its entries are sidechain). */
export function phaseOfLines(lines: string[], sidechain = false): { phase: Phase; soft?: boolean; none?: boolean } {
  let localOut = false;       // a local command's output was just skipped: the <command-name> line before it is that command
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]; if (!l.startsWith("{")) continue;
    let e: any; try { e = JSON.parse(l); } catch { continue; }
    if (e.isSidechain && !sidechain) continue;
    if (e.type === "system") { if (END_SUBTYPES.has(e.subtype)) return { phase: "idle" }; continue; }
    if (e.type === "assistant") {
      const sr = e.message?.stop_reason; const content = Array.isArray(e.message?.content) ? e.message.content : [];
      if (sr === "end_turn" || sr === "stop_sequence" || sr === "max_tokens") return { phase: "idle" };
      const tool = content.find((b: any) => b?.type === "tool_use");
      return { phase: tool && tool.name === "AskUserQuestion" ? "waiting" : "working" };
    }
    if (e.type === "user") {
      if (e.isMeta && e.origin?.kind !== "peer") continue;                  // a message from another session is written as "meta" and starts a turn all the same
      if (e.isCompactSummary) return { phase: "working", soft: true };
      const text = userText(e);
      if (NO_TURN.test(text)) { localOut = localOut || LOCAL_OUT.test(text); continue; }
      if (localOut && /^<command-(name|message)>/.test(text)) { localOut = false; continue; }
      if (text.startsWith("[Request interrupted by user")) return { phase: "idle" };
      return { phase: "working" };
    }
  }
  return { phase: "idle", none: true };                                       // nothing was said yet: it is only being started
}

// A question that is waiting for its answer. Claude Code (2.1.35x) writes the assistant's tool call to the transcript
// only once the tool has finished — for a question, after the answer. Until then the transcript still ends with the
// message that started the turn and reads "working", while the session's own state says "blocked". That state lags
// the other way after an answer (still "blocked" while Claude is already going on), so the two are told apart by
// time: while the question is pending nothing is written to the transcript, so the state is the newer of the two;
// once it is answered the transcript moves on.
export function pendingQuestion(phase: Phase, tempo: string | undefined, stateUpdatedAt: string | undefined, transcriptAt: number): boolean {
  if (phase !== "working" || tempo !== "blocked") return false;
  const at = Date.parse(stateUpdatedAt || ""); return Number.isFinite(at) && at >= transcriptAt - 1000;
}

/** When the last message of the conversation was written (0 = none in these lines). It tells one asking from the next: the
 *  record also grows without a message (a recap, the end of a turn), and two questions can have the same words. */
export function lastMessageAt(lines: string[]): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/"type":"(user|assistant)"/.test(lines[i])) continue;
    try { const e = JSON.parse(lines[i]); if ((e.type === "user" || e.type === "assistant") && !e.isMeta && !e.isSidechain) return Date.parse(e.timestamp) || 0; } catch {}
  }
  return 0;
}
