// What the Chat view recognises in a coordinator's conversation (public/pjtext.js).
import { expect, test } from "bun:test";
// @ts-ignore — a plain browser module
import { parseNotice, parseQdOps, parseReport } from "../public/pjtext.js";

const QD = '"/usr/local/bin/bun" "/srv/quarterdeck/scripts/qd" --port 7690 -p 39a538';
test("text that mentions a report is not one", () => { expect(parseReport("a message from the user about a [report from thread x (claude)]")).toBeNull(); });   // the real ones: reports.test.ts
test("a notice from Quarterdeck", () => {
  expect(parseNotice("[from Quarterdeck] The user merged thread fix's branch.")).toBe("The user merged thread fix's branch.");
  expect(parseNotice("hello")).toBeNull();
});
test("the project memory, also as a thread calls it", () => {
  expect(parseQdOps(`${QD} notes; ${QD} forget 3`)).toEqual([{ cmd: "notes" }, { cmd: "forget", text: "3" }]);
  expect(parseQdOps(`"/usr/local/bin/bun" "/srv/quarterdeck/scripts/qd" --port 7690 --box "/tmp/quarterdeck-501-7690" -p 39a538 --as 固件 note 'the port is 8123'`)).toEqual([{ cmd: "note", text: "the port is 8123" }]);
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
test("qd report and qd reports", () => { expect(parseQdOps(`${QD} reports; ${QD} report fix 12`)).toEqual([{ cmd: "reports" }, { cmd: "report", name: "fix", text: "12" }]); });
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
test("qd through a shell function, with the text partly in a variable — as a real coordinator writes it", () => {
  const cmd = `cd ~/proj; Q(){ ~/.bun/bin/bun ~/tools/quarterdeck/scripts/qd --port 7690 -p 39a538 "$@"; }
M='转告（来自固件）：新缺陷，一次只发一条命令。'
Q send 后台 "$M 请只读检查有没有会连发命令的地方。"
Q send 伙伴 "$M 请写进现场步骤。"
python3 - <<'E'
print("not a qd call: Q send x")
E`;
  expect(parseQdOps(cmd)).toEqual([
    { cmd: "send", name: "后台", text: "转告（来自固件）：新缺陷，一次只发一条命令。 请只读检查有没有会连发命令的地方。" },
    { cmd: "send", name: "伙伴", text: "转告（来自固件）：新缺陷，一次只发一条命令。 请写进现场步骤。" }]);
  expect(parseQdOps(`cd x; Q(){ bun scripts/qd -p a1 "$@"; }\ndate -u; Q send 后台 "决定：搁置。"`)).toEqual([{ cmd: "send", name: "后台", text: "决定：搁置。" }]);
});
test("a word that merely equals the function's name inside other text is not a call", () => {
  expect(parseQdOps(`Q(){ bun scripts/qd -p a1 "$@"; }; echo "ask Q send nothing"`)).toEqual([]);
});

test("rename is a command, and a redirect after it is not part of the name", () => {
  const ops = parseQdOps(`"/usr/bin/bun" "/home/u/quarterdeck/scripts/qd" --port 7690 -p abc123 rename worker "W1 tests" 2>&1`);
  expect(ops).toEqual([{ cmd: "rename", name: "worker", text: "W1 tests" }]);
});
