// Transcript lines that are neither a message nor a tool call, in the shapes Claude Code 2.1.33x writes them.
import { expect, test, describe } from "bun:test";
import { notesOf, inputBox } from "../lib/notes";

describe("what the terminal shows besides messages", () => {
  test("a recap after you have been away", () => {
    expect(notesOf({ type: "system", subtype: "away_summary", content: "You asked whether the build can be cached: it can. Next: turn it on in CI. (disable recaps in /config)" }))
      .toEqual([{ k: "note", kind: "recap", text: "You asked whether the build can be cached: it can. Next: turn it on in CI." }]);
  });
  test("the conversation was compacted", () => {
    expect(notesOf({ type: "system", subtype: "compact_boundary", content: "Conversation compacted", level: "info", compactMetadata: { preTokens: 967604, postTokens: 22460 } }))
      .toEqual([{ k: "note", kind: "compact", text: "Conversation compacted (968k → 22k tokens)" }]);
  });
  test("a notice and a warning", () => {
    expect(notesOf({ type: "system", subtype: "informational", level: "notice", content: "Safeguards stopped the response above · continuing once" })[0]).toMatchObject({ kind: "info" });
    expect(notesOf({ type: "system", subtype: "informational", level: "warning", content: "A monitor did not resume." })[0]).toMatchObject({ kind: "warn" });
  });
  test("bookkeeping lines stay out", () => {
    for (const subtype of ["turn_duration", "stop_hook_summary", "local_command"]) expect(notesOf({ type: "system", subtype, content: "x" })).toEqual([]);
    for (const type of ["total_tokens_reminder", "environment", "nested_memory", "hook_success", "date"]) expect(notesOf({ type: "attachment", attachment: { type, text: "x" } })).toEqual([]);
  });
  test("a message from another session", () => {
    const prompt = '<cross-session-message from="uds:/tmp/cc-socks/1.sock" from-name="firmware flash" from-mode="bypass">\nSession A on your two questions. Agreed in principle.\n</cross-session-message>';
    expect(notesOf({ type: "attachment", attachment: { type: "queued_command", origin: { kind: "peer" }, isMeta: true, prompt } }))
      .toEqual([{ k: "note", kind: "peer", from: "firmware flash", text: "Session A on your two questions. Agreed in principle." }]);
  });
  test("a command you ran yourself with ! and its output", () => {
    expect(notesOf({ type: "user", message: { content: "<bash-input> git status --short</bash-input>" } })).toEqual([{ k: "user", text: "! git status --short" }]);
    expect(notesOf({ type: "user", message: { content: "<bash-stdout> M server.ts</bash-stdout><bash-stderr></bash-stderr>" } })).toEqual([{ k: "note", kind: "shell", text: "M server.ts" }]);
    expect(notesOf({ type: "user", message: { content: "<bash-stdout>(Bash completed with no output)</bash-stdout><bash-stderr></bash-stderr>" } })[0]).toMatchObject({ kind: "shell" });
  });
  test("sub-agent lines are not the main conversation", () => expect(notesOf({ isSidechain: true, type: "system", subtype: "away_summary", content: "x" })).toEqual([]));
});

describe("the task list", () => {
  test("a snapshot replaces the list", () => {
    expect(notesOf({ type: "attachment", attachment: { type: "task_reminder", itemCount: 2, content: [{ id: "1", subject: "Write the plan", status: "completed", description: "…" }, { id: "2", subject: "Build it", status: "in_progress" }] } }))
      .toEqual([{ k: "tasks", items: [{ id: "1", subject: "Write the plan", status: "completed" }, { id: "2", subject: "Build it", status: "in_progress" }] }]);
  });
  test("a task is created (the tool result names it)", () => {
    expect(notesOf({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "Task #3 created successfully: Run the tests" }] }, toolUseResult: { task: { id: "3", subject: "Run the tests" } } }))
      .toEqual([{ k: "task", id: "3", subject: "Run the tests", status: "pending" }]);
  });
  test("a task changes state or name; other updates are not events", () => {
    const upd = (input: any) => notesOf({ type: "assistant", message: { content: [{ type: "tool_use", name: "TaskUpdate", id: "t2", input }] } });
    expect(upd({ taskId: "3", status: "in_progress" })).toEqual([{ k: "task", id: "3", status: "in_progress" }]);
    expect(upd({ taskId: "3", status: "completed", description: "done in abc123" })).toEqual([{ k: "task", id: "3", status: "completed" }]);
    expect(upd({ taskId: "2", subject: "Build it, v2" })).toEqual([{ k: "task", id: "2", subject: "Build it, v2" }]);
    expect(upd({ taskId: "2", addBlockedBy: ["1"] })).toEqual([]);
  });
});

describe("the terminal's input box", () => {
  const R = "─".repeat(100);
  test("empty", () => expect(inputBox(["⏺ done", R, "❯ ", R, "  ⏵⏵ auto mode on"])).toBe(""));
  test("a message that was pasted but not submitted", () => expect(inputBox(["✻ Cooked for 14s", R, "❯ ST-LINK is connected to 006", R, "  ⏵⏵ bypass permissions on"])).toBe("ST-LINK is connected to 006"));
  test("several lines", () => expect(inputBox([R, "❯ first line", "  second line", R, "  footer"])).toBe("first line\nsecond line"));
  test("a question on screen is not an input box", () => expect(inputBox([R, "  Ask · Colour", "  ❯ 1. Red", "    2. Blue", "  ↑/↓ to navigate", R])).toBeNull());
});
