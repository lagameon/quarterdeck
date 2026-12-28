// The activity block: tokens per hour from the transcripts to the shade of a cell, across machines; the comparison, quota and ranking beside it.
import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addHours, dayHours, hasHours } from "../lib/hours";
// @ts-ignore — a plain browser module
import { STEPS, activityRows, compareDay, quotaBar, ranked, shadeScale, shownDay, withoutHours } from "../public/activity.js";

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
  const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], s = shadeScale(xs), huge = shadeScale([...xs.slice(0, 9), 1e9]);
  expect(xs.map(s)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]); expect(xs.slice(0, 9).map(huge)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5]); expect(huge(1e9)).toBe(STEPS);
  expect(s(0)).toBe(0); expect(shadeScale([0, 0, null])(0)).toBe(0); expect(shadeScale([0, 0, 0, 5, 9])(5)).toBe(3);      // zeros do not take part
  const same = shadeScale([4, 4, 4, 9]); expect(same(4)).toBe(4); expect(same(9)).toBe(5);
});
test("rows: weekends, a day without figures, hours to come have no cell, the day's share of the largest", () => {
  const c = activityRows([{ date: "2026-12-11", out: 0, hours: null }, { date: "2026-12-12", out: 50, hours: H({ 3: 9 }) }, { date: "2026-12-14", out: 200, hours: H({ 1: 5, 20: null, 21: null, 22: null, 23: null }) }]);
  expect(c.map((x: any) => [x.weekend, x.known, x.cells.length, x.share])).toEqual([[false, false, 0, 0], [true, true, 24, 25], [false, true, 20, 100]]);
  expect([c[1].cells[3].shade, c[2].cells[1].shade, c[2].cells[2].shade, c[2].cells.at(-1).hour]).toEqual([5, 3, 0, 19]);
});
test("today against a usual day: the average of the days before, today not among them, idle days counted", () => {
  const of = (today: number, before: number[] = Array(13).fill(100)) => compareDay([...before, today].map((out) => ({ out })));
  expect([of(180), of(124), of(125), of(75), of(74), of(0), of(1234)]).toEqual([{ kind: "more", times: "1.8" }, { kind: "usual", times: "1.2" }, { kind: "more", times: "1.3" }, { kind: "usual", times: "0.8" }, { kind: "quiet", times: "0.7" }, { kind: "quiet", times: "0.0" }, { kind: "more", times: "12" }]);
  expect(of(100, [...Array(8).fill(0), ...Array(5).fill(130)])).toEqual({ kind: "more", times: "2.0" });
  expect(of(100, [...Array(11).fill(0), 5, 5])).toBeNull(); expect(of(100, Array(13).fill(0))).toBeNull();      // too little to compare with
});
test("machines that are not in the map: no answer, or no hourly figures", () => {
  expect(withoutHours([{ label: "a", ok: true, hours: true }, { label: "b", ok: true, hours: false }, { label: "c", ok: true }, { label: "d", ok: false }])).toEqual(["b", "c", "d"]); expect(withoutHours(undefined)).toEqual([]);
});
test("quota: high from 80 %, very high from 95 %, an old snapshot says so, a figure that cannot be trusted is not shown", () => {
  expect([79, 80, 94, 95].map((w) => quotaBar({ label: "a", state: "ok", w, h: 10 }).level)).toEqual(["", "high", "high", "full"]); expect(quotaBar({ label: "a", state: "ok", w: 5, h: 85 })).toMatchObject({ w: 5, h: 85, level: "", hLevel: "high" });
  expect(quotaBar({ label: "c", codex: true, state: "stale", w: 41, h: 50, ageHours: 30 })).toMatchObject({ w: 41, h: null, note: "old", age: 30 }); expect(quotaBar({ label: "c", codex: true, state: "ok", w: 41, h: null, ageHours: 0 })).toMatchObject({ h: null, note: "" });
  expect(quotaBar({ label: "a", state: "auth", w: 98 })).toMatchObject({ w: null, level: "", note: "out" }); expect(quotaBar({ label: "a", state: "stale", w: 28 })).toMatchObject({ w: null, note: "bad" });
});
test("the ranked list: largest first, five at most, shares of the largest, the list it came from unchanged", () => {
  const xs = [["a", 10], ["b", 40], ["c", 0], ["d", 20], ["e", 5], ["f", 1], ["g", 2]].map(([name, tokens]) => ({ name, tokens }));
  expect(ranked(xs).map((x: any) => [x.name, x.share])).toEqual([["b", 100], ["d", 50], ["a", 25], ["e", 12.5], ["g", 5]]); expect(xs[0].name).toBe("a"); expect(ranked([])).toEqual([]); expect(ranked(undefined)).toEqual([]);
});
test("the day that is shown: the chosen one; today when none is chosen or it is no longer on the map", () => {
  const st = { topOut: ["now"], days: [{ date: "a", topOut: ["x"] }, { date: "b" }, { date: "c", topOut: ["c"] }], machines: [{ label: "m1", ok: true, dayTops: true }, { label: "m2", ok: true }, { label: "m3", ok: false }] };
  expect(shownDay(st, "a")).toEqual({ i: 0, day: st.days[0], today: false, top: ["x"], lacking: ["m2", "m3"] }); expect(shownDay(st, "b").top).toBeNull();
  for (const none of ["", "c", "gone"]) expect(shownDay(st, none)).toMatchObject({ i: 2, today: true, top: ["now"], lacking: [] });
});
test("the blue steps: each clearly lighter than the one before, the darkest visible on the page, an empty hour hardly", () => {
  const css = readFileSync(join(import.meta.dir, "../public/style.css"), "utf8"), hex = (n: string) => new RegExp(`--${n}: (#[0-9a-f]{6})`).exec(css)![1];
  const lum = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const on = (n: string) => (lum(hex(n)) + 0.05) / (lum(hex("bg")) + 0.05), steps = Array.from({ length: STEPS }, (_, i) => on(`s${i + 1}`));
  expect(steps[0]).toBeGreaterThan(2); for (let i = 1; i < STEPS; i++) expect(steps[i] / steps[i - 1]).toBeGreaterThan(1.25); expect(on("s0")).toBeGreaterThan(1.05); expect(on("s0")).toBeLessThan(1.3);
});
