// Is a session in the middle of a turn? Decided from how its transcript ends (lib/phase.ts). The shapes are those of
// real Claude Code transcripts; the "no turn" cases kept the working bubble moving after everything had ended.
import { expect, test } from "bun:test";
import { lastMessageAt, pendingQuestion, phaseOfLines } from "../lib/phase";
import { codexState } from "../lib/codex";

const L = (o: unknown) => JSON.stringify(o);
const user = (content: unknown, extra = {}) => L({ type: "user", message: { role: "user", content }, ...extra });
const asst = (stop: string | null, ...blocks: unknown[]) => L({ type: "assistant", message: { stop_reason: stop, content: blocks } });
const text = { type: "text", text: "ok" }, tool = (name: string) => ({ type: "tool_use", name, id: "t1", input: {} });
const done = [user("hi"), asst("end_turn", text), L({ type: "system", subtype: "turn_duration" })];

test("a finished turn is idle", () => { expect(phaseOfLines(done).phase).toBe("idle"); });
test("a message from the user, a tool call, a tool result: working", () => {
  expect(phaseOfLines([...done, user("next")]).phase).toBe("working");
  expect(phaseOfLines([...done, user("next"), asst("tool_use", tool("Bash"))]).phase).toBe("working");
  expect(phaseOfLines([...done, user("next"), asst("tool_use", tool("Bash")), user([{ type: "tool_result", tool_use_id: "t1", content: "x" }])]).phase).toBe("working");
});
test("a question to the user: waiting", () => { expect(phaseOfLines([user("q"), asst("tool_use", tool("AskUserQuestion"))]).phase).toBe("waiting"); });
test("bookkeeping lines after the end change nothing", () => {
  expect(phaseOfLines([...done, L({ type: "last-prompt" }), L({ type: "attachment", attachment: { type: "file" } }), L({ type: "system", subtype: "informational" }), "not json"]).phase).toBe("idle");
});
test("a local command and its output start no turn", () => {
  expect(phaseOfLines([...done, user("<command-name>/login</command-name>\n<command-message>login</command-message>"), user("<local-command-stdout>Login successful</local-command-stdout>")]).phase).toBe("idle");
  expect(phaseOfLines([...done, user("<local-command-stdout>(no content)</local-command-stdout>")]).phase).toBe("idle");
});
test("…but a slash command that is a prompt does", () => {
  expect(phaseOfLines([...done, user("<command-message>review</command-message>\n<command-name>/review</command-name>")]).phase).toBe("working");
});
test("a '!' shell command and its output start no turn", () => {
  expect(phaseOfLines([...done, user("<bash-input>ls</bash-input>"), user("<bash-stdout>a\nb</bash-stdout><bash-stderr></bash-stderr>")]).phase).toBe("idle");
});
test("a local command typed while a turn is running does not end it", () => {
  expect(phaseOfLines([user("go"), asst("tool_use", tool("Bash")), user("<bash-input>ls</bash-input>"), user("<bash-stdout>a</bash-stdout>")]).phase).toBe("working");
});
test("an interrupted turn is idle", () => {
  expect(phaseOfLines([user("go"), asst("tool_use", tool("Bash")), user([{ type: "tool_result", tool_use_id: "t1", content: "x" }]), user([{ type: "text", text: "[Request interrupted by user for tool use]" }])]).phase).toBe("idle");
});
test("a compaction summary at the end is weak evidence", () => {
  expect(phaseOfLines([...done, L({ type: "system", subtype: "compact_boundary" }), user("This session is being continued from a previous conversation…", { isCompactSummary: true })])).toEqual({ phase: "working", soft: true });
});
test("sub-agent entries are ignored in the main file, and are everything in the sub-agent's own", () => {
  const side = L({ type: "assistant", isSidechain: true, message: { stop_reason: "tool_use", content: [tool("Read")] } });
  expect(phaseOfLines([...done, side]).phase).toBe("idle");
  expect(phaseOfLines([side], true).phase).toBe("working");
});

test("Codex: running between task_started and task_complete; a long turn still being written counts as running", () => {
  const start = '{"type":"event_msg","payload":{"type":"task_started"}}', end = '{"type":"event_msg","payload":{"type":"task_complete"}}';
  expect(codexState(start + "\n…")).toBe("working");
  expect(codexState(start + "\n…\n" + end)).toBe("done");
  expect(codexState("…only output…", 5_000)).toBe("working");
  expect(codexState("…only output…", 120_000)).toBe("done");
});

test("a question waiting for its answer: the transcript still reads 'working', the session's state is newer and says blocked", () => {
  const t0 = Date.parse("2026-12-24T14:38:13.100Z");
  expect(pendingQuestion("working", "blocked", "2026-12-24T14:38:14.597Z", t0)).toBe(true);    // asked 1.5 s after the last transcript line
  expect(pendingQuestion("working", "blocked", "2026-12-24T14:38:14.597Z", t0 + 9000)).toBe(false); // answered: the transcript has moved on, the state lags
  expect(pendingQuestion("working", "active", "2026-12-24T14:38:14.597Z", t0)).toBe(false);
  expect(pendingQuestion("idle", "blocked", "2026-12-24T14:38:14.597Z", t0)).toBe(false);
  expect(pendingQuestion("working", "blocked", undefined, t0)).toBe(false);
});

test("the last message's time: not that of a recap, the end of a turn, a note or a sub-agent", () => {
  const l = (type: string, sec: number, more = {}) => JSON.stringify({ type, timestamp: new Date(sec * 1000).toISOString(), ...more });
  expect(lastMessageAt([l("user", 10), l("assistant", 20), l("system", 30, { subtype: "away_summary" }), l("user", 40, { isMeta: true }), l("assistant", 50, { isSidechain: true }), "{broken"])).toBe(20_000); expect(lastMessageAt([l("system", 30)])).toBe(0);
});
