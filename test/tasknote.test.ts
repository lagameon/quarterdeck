import { expect, test } from "bun:test";
import { taskNotification } from "../lib/tasknote";

const note = (id: string, status: string) => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<output-file>/tmp/x.output</output-file>\n<status>${status}</status>\n<summary>Background command "x" ${status}</summary>\n</task-notification>`;

test("finished while the session was idle: a user line", () => {
  expect(taskNotification({ type: "user", message: { role: "user", content: note("bo28yplrs", "completed") } })).toEqual({ taskId: "bo28yplrs", status: "completed" });
});
test("finished while the session was busy: a queued command (attachment line)", () => {
  expect(taskNotification({ type: "attachment", attachment: { type: "queued_command", prompt: note("bz2fipb1r", "failed") } })).toEqual({ taskId: "bz2fipb1r", status: "failed" });
});
test("everything else is not a notification", () => {
  expect(taskNotification({ type: "user", message: { content: "please check <task-notification> handling" } })).toBeNull();
  expect(taskNotification({ type: "user", message: { content: [{ type: "tool_result", content: note("a", "completed") }] } })).toBeNull();
  expect(taskNotification({ type: "attachment", attachment: { type: "file", prompt: note("a", "completed") } })).toBeNull();
  expect(taskNotification({ type: "queue-operation", content: note("a", "completed") })).toBeNull();
  expect(taskNotification(null)).toBeNull();
});
