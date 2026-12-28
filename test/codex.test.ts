// Codex session files (~/.codex/sessions/…/rollout-*.jsonl): which sessions are listed, and what the conversation shows.
// The fixture is a real session of codex-cli 0.159 with the account ids and paths replaced.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { codexAsks, codexEvents, codexMeta, codexState } from "../lib/codex";

const lines = readFileSync(join(import.meta.dir, "fixtures", "codex-rollout.jsonl"), "utf8").split("\n").filter(Boolean);
const evs = lines.flatMap(codexEvents);

test("the first line says whose session it is", () => {
  const m = codexMeta(lines[0].slice(0, 8192))!;
  expect(m.id).toBe("01a26c23-db65-7142-a239-7ea08ec70a4a");
  expect(m.cwd).toBe("/home/me/proj");
  expect(m.version).toBe("0.159.0");
  expect(m.mine).toBe(true);
});
test("a session run by `codex exec` (a script, another agent) is not listed", () => {
  expect(codexMeta(lines[0].replace('"originator":"codex-tui"', '"originator":"codex_exec"').replace('"source":"vscode"', '"source":"exec"'))!.mine).toBe(false);
});
test("a sub-agent thread of another session is not listed", () => {
  expect(codexMeta(lines[0].replace('"source":"vscode"', '"source":{"subagent":{"thread_spawn":{"parent_thread_id":"x"}}}'))!.mine).toBe(false);
});
test("a line that is not a session start gives no meta", () => { expect(codexMeta(lines[3].slice(0, 8192))).toBeNull(); });

test("the conversation: message, reply, command with its output, reply", () => {
  expect(evs.map((e) => e.k)).toEqual(["user", "assistant", "tool", "result", "assistant"]);
  expect(evs[0].text).toBe("Read note.txt with a shell command, then reply with one sentence quoting it.");
  expect(evs[2]).toMatchObject({ name: "Shell", summary: "cat note.txt" });
  expect(evs[3]).toMatchObject({ toolId: evs[2].toolId, text: "hello from the test file", isError: false });
  expect(evs[4].text).toContain("hello from the test file");
});
test("Codex's own notes to the model are not shown as messages from the user", () => {
  const note = (text: string) => JSON.stringify({ timestamp: "t", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
  expect(codexEvents(note("<environment_context>\n  <cwd>/x</cwd>"))).toEqual([]);
  expect(codexEvents(note("# AGENTS.md instructions for /x\n\n…"))).toEqual([]);
  expect(codexEvents(note("hello"))).toHaveLength(1);
  expect(codexEvents(JSON.stringify({ type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "rules" }] } }))).toEqual([]);
});
test("a failed command is flagged", () => {
  const out = JSON.stringify({ type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c1", output: [{ type: "input_text", text: "Script completed\nOutput:\n" }, { type: "input_text", text: JSON.stringify({ chunk_id: "a", wall_time_seconds: 0.1, exit_code: 2, output: "ls: nope: No such file" }) }] } });
  expect(codexEvents(out)[0]).toMatchObject({ k: "result", toolId: "c1", isError: true, text: "ls: nope: No such file" });
});
test("the older function_call shape (JSON arguments) reads as a shell command too", () => {
  const call = JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "shell", call_id: "c2", arguments: JSON.stringify({ command: "git status", workdir: "/x" }) } });
  expect(codexEvents(call)[0]).toMatchObject({ k: "tool", name: "Shell", summary: "git status", toolId: "c2" });
});
test("unknown or broken lines are skipped", () => {
  expect(codexEvents("not json")).toEqual([]);
  expect(codexEvents('{"type":"world_state","payload":{"full":true}}')).toEqual([]);
  expect(codexEvents('{"type":"response_item"}')).toEqual([]);
});
test("running or finished, from the end of the file", () => {
  const all = lines.join("\n");
  expect(codexState(all)).toBe("done");
  expect(codexState(all.slice(0, all.lastIndexOf('"type":"task_complete"')))).toBe("working");
});

test("a terminal that waits at a question is recognised wherever the question stands on the screen", () => {
  // codex-cli 0.177, 120 × 40: the question at the top, the rest of the screen empty
  const trust = ["", "  Folder access", "  /home/me/proj", "", "  Trust this folder? Codex can read, edit, and run files here, subject to your permission settings. Folder settings",
    "  can run code automatically, even without a model request. Continue only if you trust these files. Your trust", "  decision will be saved.", "", "› 1. Trust and continue", "  2. Back to Agent Command Center", "", "  enter continue · esc back · ⌃c quit"];
  expect(codexAsks([...trust, ...Array(40 - trust.length).fill("")].join("\n") + "\n")).toBe(true);
  expect(codexAsks([...Array(36).fill("text"), "  Would you like to run the following command?", "", "› 1. Yes, proceed", "  2. No"].join("\n"))).toBe(true);
  expect(codexAsks([...Array(37).fill("text"), "› Ask Codex to do anything", "", "  gpt-6 high · ~/proj"].join("\n"))).toBe(false);
});
