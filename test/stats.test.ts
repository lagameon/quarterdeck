// Usage statistics: every message counted once — also when Claude Code moves a session's transcript to another
// project folder (it does, whenever the session changes directory), and across several accounts.
import { afterEach, expect, test, beforeEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, renameSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const STATS = join(import.meta.dir, "..", "lib", "stats.ts");
const SID = "11111111-2222-3333-4444-555555555555";
let dir = "", a = "", b = "";
const msgs = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(),
  message: { id: `m${from + k}`, model: "claude-x", content: [], usage: { output_tokens: 100, input_tokens: 10 } } })).join("\n") + "\n";
// The child gets this process's time zone: `bun test` runs in UTC whatever the machine's zone is, and a child left on
// the machine's zone put "today" on another day for the hour after local midnight — these tests then failed.
function run(dirs = [join(a, "projects")]) {
  const r = Bun.spawnSync(["bun", STATS], { env: { ...process.env, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone, QUARTERDECK_DATA_DIR: dir, QUARTERDECK_PROJECT_DIRS: dirs.join(":") }, stdout: "pipe", stderr: "pipe" });
  expect(r.exitCode).toBe(0);
  const c = JSON.parse(readFileSync(join(dir, "stats_cache.json"), "utf8"));
  const day = c.days[new Date().toLocaleDateString("sv")] || { out: 0, turns: 0, sessions: {} };
  return { out: day.out, turns: day.turns, sessions: Object.keys(day.sessions).length, keys: Object.keys(c.files), days: Object.keys(c.days).length, v: c.v };
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "qd-stats-")); a = join(dir, "accA"); b = join(dir, "accB");
  for (const p of [join(a, "projects", "projA"), join(a, "projects", "projB"), join(b, "projects", "projC")]) mkdirSync(p, { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("a transcript that moves between project folders is not counted again", () => {
  const f1 = join(a, "projects", "projA", `${SID}.jsonl`), f2 = join(a, "projects", "projB", `${SID}.jsonl`);
  writeFileSync(f1, msgs(0, 10)); expect(run().out).toBe(1000);
  renameSync(f1, f2);             expect(run().out).toBe(1000);
  appendFileSync(f2, msgs(10, 15)); expect(run()).toMatchObject({ out: 1500, turns: 15, sessions: 1, keys: [SID] });
  renameSync(f2, f1);             expect(run().out).toBe(1500);
});
test("every account's folder is read", () => {
  writeFileSync(join(a, "projects", "projA", `${SID}.jsonl`), msgs(0, 4));
  writeFileSync(join(b, "projects", "projC", "99999999-2222-3333-4444-555555555555.jsonl"), msgs(100, 106));
  expect(run([join(a, "projects"), join(b, "projects")])).toMatchObject({ out: 1000, turns: 10, sessions: 2 });
});
test("a sub-agent's tokens belong to its session", () => {
  writeFileSync(join(a, "projects", "projA", `${SID}.jsonl`), msgs(0, 2));
  mkdirSync(join(a, "projects", "projA", SID, "subagents"), { recursive: true });
  writeFileSync(join(a, "projects", "projA", SID, "subagents", "agent-abc.jsonl"), msgs(50, 53));
  expect(run()).toMatchObject({ out: 500, sessions: 1 });
});
test("a cache from before the fix is rebuilt, not trusted", () => {
  writeFileSync(join(a, "projects", "projA", `${SID}.jsonl`), msgs(0, 3));
  writeFileSync(join(dir, "stats_cache.json"), JSON.stringify({ files: { "/old/path.jsonl": { size: 1, off: 1 } }, days: { "2020-01-01": { out: 999 } } }));
  expect(run()).toMatchObject({ out: 300, days: 1, v: 4 });
});
test("a session's output is kept beside its whole use; together the sessions' output is the day's", () => {
  writeFileSync(join(a, "projects", "projA", `${SID}.jsonl`), msgs(0, 3)); const other = "99999999-2222-3333-4444-555555555555"; writeFileSync(join(a, "projects", "projB", `${other}.jsonl`), msgs(20, 25)); run();
  const day = Object.values(JSON.parse(readFileSync(join(dir, "stats_cache.json"), "utf8")).days as Record<string, any>)[0]; expect(day.outs).toEqual({ [SID]: 300, [other]: 500 }); expect(day.sessions).toEqual({ [SID]: 330, [other]: 550 }); expect(day.out).toBe(800);
});
