// What the Chat view recognises in a coordinator's conversation (public/pjtext.js).
import { expect, test } from "bun:test";
// @ts-ignore — a plain browser module
import { parseNotice, parseQdOps, parseReport } from "../public/pjtext.js";
import { reportText } from "../lib/projects";

const QD = '"/usr/local/bin/bun" "/srv/quarterdeck/scripts/qd" --port 7690 -p 39a538';
test("a report, exactly as the server writes it", () => {
  const t = { name: "固件", agent: "claude" as const, node: "", at: 0 };
  expect(parseReport(reportText(t, "idle", "候选版 13 通过过夜测试。\n下一步：发布。"))).toEqual({ name: "固件", agent: "claude", kind: "stopped", body: "候选版 13 通过过夜测试。\n下一步：发布。" });
  expect(parseReport(reportText(t, "asking", "", "Which router?"))).toEqual({ name: "固件", agent: "claude", kind: "asking", body: "Which router?" });
  expect(parseReport(reportText({ ...t, agent: "codex" }, "gone", ""))).toMatchObject({ agent: "codex", kind: "closed" });
  expect(parseReport("a message from the user about a [report from thread x (claude)]")).toBeNull();
});
test("a notice from Quarterdeck", () => {
  expect(parseNotice("[from Quarterdeck] The user merged thread fix's branch.")).toBe("The user merged thread fix's branch.");
  expect(parseNotice("hello")).toBeNull();
});
test("qd calls in a command", () => {
  expect(parseQdOps(`${QD} send 固件 "重跑过夜测试，用候选版 13；完成后报告 \\"通过\\" 或失败原因"`)).toEqual([{ cmd: "send", name: "固件", text: '重跑过夜测试，用候选版 13；完成后报告 "通过" 或失败原因' }]);
  expect(parseQdOps(`${QD} start --agent codex --name tests "Write unit tests for count_words"`)).toEqual([{ cmd: "start", agent: "codex", name: "tests", text: "Write unit tests for count_words" }]);
  expect(parseQdOps(`${QD} threads; cat wordfreq.py`)).toEqual([{ cmd: "threads" }]);
  expect(parseQdOps(`${QD} read fix && echo ---- && ${QD} threads`)).toEqual([{ cmd: "read", name: "fix" }, { cmd: "threads" }]);
});
test("qd through a shell variable", () => {
  expect(parseQdOps(`Q='"/usr/local/bin/bun" "/srv/quarterdeck/scripts/qd" --port 7690 -p 39a538'; $Q read fix; echo ----; $Q threads`).map((o: any) => o.cmd)).toEqual(["read", "threads"]);
});
test("other commands are not qd calls", () => {
  expect(parseQdOps("git send-email --to x; $HOME/bin/tool start now")).toEqual([]);
  expect(parseQdOps("")).toEqual([]);
});
test("the tool input as the page receives it: JSON, whole or cut short", () => {
  const cmd = `${QD} send 固件 "Reply with exactly: passed, 39 recordings complete."`;
  const whole = JSON.stringify({ command: cmd, description: "Send message to thread" }, null, 1);
  expect(parseQdOps(whole)).toEqual([{ cmd: "send", name: "固件", text: "Reply with exactly: passed, 39 recordings complete." }]);
  expect(parseQdOps(whole.slice(0, whole.indexOf("description") - 4))).toMatchObject([{ cmd: "send", name: "固件" }]);
});
