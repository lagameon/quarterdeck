// The activity grid: tokens per hour from the transcripts to the shade of a square, across machines; and the quota bars.
import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addHours, dayHours, hasHours } from "../lib/hours";
// @ts-ignore — a plain browser module
import { STEPS, activityColumns, quotaBar, shadeScale } from "../public/activity.js";

/** Runs the real lib/stats.ts on one transcript, in a time zone. Dates near now: older files' days are dropped after 35 days. */
function bucket(tz: string, at: [string, number][], first?: object) {
  const dir = mkdtempSync(join(tmpdir(), "qd-hours-")), p = join(dir, "projects", "x"); mkdirSync(p, { recursive: true });
  try {
    if (first) writeFileSync(join(dir, "stats_cache.json"), JSON.stringify(first));
    writeFileSync(join(p, "11111111-2222-3333-4444-555555555555.jsonl"), at.map(([timestamp, n], i) => JSON.stringify({ type: "assistant", timestamp, message: { id: `m${i}`, model: "claude-x", content: [], usage: { output_tokens: n } } })).join("\n") + "\n");
    // the clock of the run stands at the transcript's time, so that a change of the clocks in any year can be tested
    const fake = join(dir, "clock.ts"), now = Math.max(...at.map(([t]) => Date.parse(t))) + 3600_000; writeFileSync(fake, `Date.now = () => ${now};`);
    const r = Bun.spawnSync(["bun", "--preload", fake, join(import.meta.dir, "../lib/stats.ts")], { env: { ...process.env, TZ: tz, QUARTERDECK_DATA_DIR: dir, QUARTERDECK_PROJECT_DIRS: join(dir, "projects") }, stderr: "pipe" }); expect(r.stderr.toString()).toBe("");
    const c = JSON.parse(readFileSync(join(dir, "stats_cache.json"), "utf8")); return Object.fromEntries(Object.entries(c.days as Record<string, any>).map(([d, x]) => [d, Object.fromEntries(x.hours.map((v: number, h: number) => [h, v]).filter((e: number[]) => e[1]))]));
  } finally { rmSync(dir, { recursive: true }); }
}
test("midnight: a message belongs to the hour and the day of the machine's own clock", () => {
  const at: [string, number][] = [["2026-12-10T22:59:59Z", 5], ["2026-12-10T23:00:00Z", 7], ["2026-12-10T23:30:00Z", 1]];
  expect(bucket("Europe/Berlin", at)).toEqual({ "2026-12-10": { 23: 5 }, "2026-12-11": { 0: 8 } });
  expect(bucket("UTC", at)).toEqual({ "2026-12-10": { 22: 5, 23: 8 } });
});
test("the clocks change: the hour that comes twice holds both, the one left out stays empty, the offset is that of the day", () => {
  expect(bucket("Europe/Berlin", [["2026-10-24T10:00:00Z", 1], ["2026-10-25T00:30:00Z", 2], ["2026-10-25T01:30:00Z", 3], ["2026-10-26T10:00:00Z", 4]])).toEqual({ "2026-10-24": { 12: 1 }, "2026-10-25": { 2: 5 }, "2026-10-26": { 11: 4 } });
  expect(bucket("Europe/Berlin", [["2026-03-29T00:59:00Z", 2], ["2026-03-29T01:01:00Z", 3]])).toEqual({ "2026-03-29": { 1: 2, 3: 3 } });
  expect(bucket("Asia/Kolkata", [["2026-12-10T18:29:00Z", 2], ["2026-12-10T18:31:00Z", 3]])).toEqual({ "2026-12-10": { 23: 2 }, "2026-12-11": { 0: 3 } });      // half an hour's offset
});
test("a cache without hours is rebuilt, so past days have them", () => {
  expect(bucket("UTC", [["2026-12-08T09:00:00Z", 4], ["2026-12-10T10:00:00Z", 6]], { v: 2, files: { "11111111-2222-3333-4444-555555555555": { size: 9e6, off: 9e6 } }, days: { "2026-12-08": { out: 4 } } })).toEqual({ "2026-12-08": { 9: 4 }, "2026-12-10": { 10: 6 } });
});

const H = (x: Record<number, number | null> = {}) => Array.from({ length: 24 }, (_, i) => (i in x ? x[i] : 0));
test("no figures, nothing written and still to come are three different things", () => {
  const now = new Date(2026, 11, 10, 14, 20);
  expect(dayHours({ hours: H({ 9: 5 }) as number[] }, false, false, now)).toBeNull(); expect(dayHours(undefined, true, false, now)).toEqual(H());
  const today = dayHours({ hours: H({ 9: 5, 14: 2 }) as number[] }, true, true, now)!; expect([today[9], today[13], today[14], today[15], today[23]]).toEqual([5, 0, 2, null, null]);
});
test("machines are added hour by hour; one without figures is no zero and takes nothing away", () => {
  expect(addHours(H({ 9: 5 }), H({ 9: 2, 3: 1 }))).toEqual(H({ 9: 7, 3: 1 }));
  for (const none of [undefined, null, [], [1, 2]]) { expect(addHours(H({ 9: 5 }), none)).toEqual(H({ 9: 5 })); expect(addHours(null, none)).toBeNull(); }
  expect(addHours(null, H({ 9: 2 }))).toEqual(H({ 9: 2 })); expect(addHours(H({ 23: null }), H({ 23: 4 }))![23]).toBe(4); expect(addHours(H({ 23: null }), H({ 23: null }))![23]).toBeNull();
  expect(hasHours([{ date: "x", out: 5 }])).toBe(false); expect(hasHours([{ hours: null }, { hours: H() }])).toBe(true);
});

test("shades: by quantile, so that one huge hour does not flatten the rest", () => {
  const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], s = shadeScale(xs), huge = shadeScale([...xs.slice(0, 11), 1e9]);
  expect(xs.map(s)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]); expect(xs.slice(0, 11).map(huge)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6]); expect(huge(1e9)).toBe(STEPS);
  expect(s(0)).toBe(0); expect(shadeScale([0, 0, null])(0)).toBe(0); expect(shadeScale([0, 0, 0, 5])(5)).toBe(STEPS);      // zeros do not take part
  const same = shadeScale([4, 4, 4, 9]); expect(same(4)).toBe(5); expect(same(9)).toBe(6);
});
test("columns: weekends, a day without figures, hours to come", () => {
  const c = activityColumns([{ date: "2026-12-11", hours: null }, { date: "2026-12-12", hours: H({ 3: 9 }) }, { date: "2026-12-14", hours: H({ 1: 5, 20: null }) }]);
  expect(c.map((x: any) => [x.weekend, x.known, x.cells.length])).toEqual([[false, false, 0], [true, true, 24], [false, true, 24]]);
  expect([c[1].cells[3].shade, c[2].cells[1].shade, c[2].cells[2].shade, c[2].cells[20].shade]).toEqual([6, 3, 0, -1]);
});
test("quota bars: amber from 80 %, an old snapshot says so, a figure that cannot be trusted is not shown", () => {
  expect([79, 80].map((w) => quotaBar({ label: "a", state: "ok", w, h: 10 }).near)).toEqual([false, true]); expect(quotaBar({ label: "a", state: "ok", w: 5, h: 85 })).toMatchObject({ w: 5, h: 85, near: false, hNear: true });
  expect(quotaBar({ label: "c", codex: true, state: "stale", w: 41, h: 50, ageHours: 30 })).toMatchObject({ w: 41, h: null, note: "old", age: 30 }); expect(quotaBar({ label: "c", codex: true, state: "ok", w: 41, h: null, ageHours: 0 })).toMatchObject({ h: null, note: "" });
  expect(quotaBar({ label: "a", state: "auth", w: 28 })).toMatchObject({ w: null, note: "auth" }); expect(quotaBar({ label: "a", state: "stale", w: 28 })).toMatchObject({ w: null, note: "bad" });
});
