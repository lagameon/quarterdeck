// Codex session files (~/.codex/sessions/…/rollout-*.jsonl): which sessions are listed, and what the conversation shows.
// The fixture is a real session of codex-cli 0.159 with the account ids and paths replaced.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Terminals, claimCodex, codexAsks, codexEvents, codexMeta, codexFirst, codexState, tmuxAnswer } from "../lib/codex";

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

test("a terminal gets the record that begins with its own message, whatever order the records appear in", () => {
  const start = (tmux: string, at: number, prompt: string, gone?: number) => ({ tmux, cwd: "/p", at, prompt, gone }), rec = (id: string, at: number, first = "") => ({ id, cwd: "/p", at, first });
  const a = start("cx-a", 100, 'You are the worker thread "a".\nDo A.'), b = start("cx-b", 101, 'You are the worker thread "b".\nDo B.');
  // two started together; the second one's record is written first
  expect(claimCodex([a, b], [rec("rb", 900, b.prompt)])).toEqual([{ id: "rb", tmux: "cx-b" }]);
  expect(claimCodex([a, b], [rec("rb", 900, b.prompt), rec("ra", 950, a.prompt + "\n")])).toEqual([{ id: "ra", tmux: "cx-a" }, { id: "rb", tmux: "cx-b" }]);
  expect(claimCodex([a], [rec("x", 900, "something else"), rec("y", 900)])).toEqual([]);          // a session of the user's own; a record without a message yet
  expect(claimCodex([a], [rec("old", 50, a.prompt)])).toEqual([]);                               // older than the terminal
  expect(claimCodex([a], [{ ...rec("ra", 900, a.prompt), cwd: "/q" }])).toEqual([]);
  // what cannot be told apart is not guessed, also when one of the two terminals has been closed since
  const c = start("cx-c", 100, "hello"), d = start("cx-d", 101, "hello");
  expect(claimCodex([c, d], [rec("r1", 900, "hello")])).toEqual([]);
  expect(claimCodex([{ ...c, gone: 1000 }, d], [rec("r1", 900, "hello")])).toEqual([]);
  expect(claimCodex([{ ...c, gone: 500 }, d], [rec("r1", 900, "hello")])).toEqual([{ id: "r1", tmux: "cx-d" }]);   // closed before it was written
  // started without a message: only a record that is nobody else's, and only when there is one such terminal
  const e = start("cx-e", 100, ""), f = start("cx-f", 101, "");
  expect(claimCodex([a, e], [rec("ra", 900, a.prompt), rec("re", 950, "typed later")])).toEqual([{ id: "ra", tmux: "cx-a" }, { id: "re", tmux: "cx-e" }]);
  expect(claimCodex([e, f], [rec("re", 950, "typed later")])).toEqual([]);
});
test("only the first message of a record counts, read whole and without Codex's own notes before it", () => {
  const long = "x ".repeat(5000) + "end", line = (role: string, ...texts: string[]) => JSON.stringify({ type: "response_item", payload: { type: "message", role, content: texts.map((text) => ({ type: "input_text", text })) } });
  const notes = [line("developer", "rules"), line("user", "# AGENTS.md instructions for /p\n\n<INSTRUCTIONS>\nBe brief.\n</INSTRUCTIONS>", "<environment_context>\n  <cwd>/p</cwd>\n</environment_context>"), line("user", "<recommended_plugins>\na list\n</recommended_plugins>")];
  expect(codexFirst([...notes, line("user", long), line("assistant", "ok"), line("user", "second")].join("\n"))).toBe(long);
  // the user's global ~/.codex/AGENTS.md comes without " for <folder>" in its heading: it is Codex's note all the same (without this a terminal
  // started here was never matched to its record, and a Codex thread did not report)
  const global = line("user", "# AGENTS.md instructions\n\n<INSTRUCTIONS>\n# Global rules\nBe brief.\n</INSTRUCTIONS>", "<environment_context>\n  <cwd>/p</cwd>\n</environment_context>");
  expect(codexFirst([line("developer", "rules"), global, line("user", "do it"), line("assistant", "ok")].join("\n"))).toBe("do it");
  expect(codexFirst([line("developer", "rules"), line("user", "# AGENTS.md instructions\n\nnot a block of Codex"), line("user", "do it")].join("\n"))).toBe("# AGENTS.md instructions\n\nnot a block of Codex");
  // what a person writes is a message whatever it looks like: a tag as a whole, words that begin like one of Codex's notes
  for (const own of ["<b>bold</b>", "<stdin>\ntext\n</stdin>", "<environment_context> what is that?", "# AGENTS.md instructions are ignored, why?"]) expect(codexFirst([...notes, line("user", own), line("user", "do it")].join("\n"))).toBe(own);
  expect(codexFirst([...notes, '{"cut":"role":"user"'].join("\n"))).toBe("");
  // a session of the user's own in which the same words come second is not this terminal's
  const own = [...notes, line("user", "hello"), line("assistant", "hi"), line("user", "do it")].join("\n");
  expect(claimCodex([{ tmux: "cx-a", cwd: "/p", at: 1, prompt: "do it" }], [{ id: "r", cwd: "/p", at: 2, first: codexFirst(own) }])).toEqual([]);
  expect(codexFirst(lines.join("\n"))).not.toBe("");
});

test("a terminal is gone only after two answers of tmux without it; a failed query says nothing; one that turns up again is back", () => {
  const T = new Terminals(), k = ["cx-a"]; T.saw("cx-a", 1000);
  T.read([], 900, k); T.read([], 5000, k); expect(T.gone("cx-a")).toBeUndefined();              // a list from before its start does not count, nor does one reading
  T.read(null, 9000, k); T.read([], 5500, k); expect(T.gone("cx-a")).toBeUndefined();           // no answer; two readings of the same moment
  T.read(["cx-a"], 6000, k); T.read([], 8000, k); expect(T.gone("cx-a")).toBeUndefined();        // it was there in between: counted afresh
  T.read([], 10_000, k); expect(T.gone("cx-a")).toBe(8000);
  T.read(null, 11_000, k); expect(T.gone("cx-a")).toBe(8000);
  T.read(["cx-a"], 12_000, k); expect(T.gone("cx-a")).toBeUndefined();
  // …and is matched again
  const s = { tmux: "cx-a", cwd: "/p", at: 1000, prompt: "do it", gone: T.gone("cx-a") };
  expect(claimCodex([s], [{ id: "r", cwd: "/p", at: 9000, first: "do it" }])).toEqual([{ id: "r", tmux: "cx-a" }]);
});
test("what tmux answers, and what is no answer", () => {
  expect(tmuxAnswer({ code: 0, out: "a\t1\nb\t1\n", err: "" })).toEqual(["a\t1", "b\t1"]);
  expect(tmuxAnswer({ code: 1, out: "", err: "no server running on /tmp/tmux-501/default" })).toEqual([]);
  expect(tmuxAnswer({ code: 1, out: "", err: "error connecting to /tmp/tmux-501/default (No such file or directory)" })).toEqual([]);
  expect(tmuxAnswer({ code: 1, out: "", err: "error connecting to /tmp/tmux-501/default (Permission denied)" })).toBeNull();
  expect(tmuxAnswer({ code: -1, out: "", err: "" })).toBeNull();                                  // killed after the timeout, or not started
});
