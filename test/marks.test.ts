// Pinned, handled, later (lib/marks.ts): kept on the server, so what a page sends is checked here.
import { expect, test } from "bun:test";
import { ABOUT_MAX, applyMarks, takeReplaced, type Marks } from "../lib/marks";
const NOW = 1_800_000_000_000, KEY = ":a41c07e2", fresh = (): Marks => ({ pinned: {}, handled: {}, later: {}, replaced: {} }), put = (m: Marks, ...items: any[]) => applyMarks(m, items, NOW);

test("each mark is set and taken away by itself", () => {
  const m = fresh(); put(m, { key: KEY, pinned: true }, { key: KEY, handled: true, upTo: NOW - 7 }, { key: KEY, later: { until: NOW + 5000, about: "Which colour?" } });
  expect(m).toEqual({ pinned: { [KEY]: NOW }, handled: { [KEY]: NOW - 7 }, later: { [KEY]: { until: NOW + 5000, about: "Which colour?" } }, replaced: {} });
  put(m, { key: KEY, handled: false }); expect(m.handled).toEqual({}); expect(m.later[KEY]).toBeDefined(); expect(m.pinned[KEY]).toBe(NOW);
  put(m, { key: KEY, later: null }); expect(m.later).toEqual({}); expect(m.pinned[KEY]).toBe(NOW);
});
test("later: a time that is past, absurd or no number is refused; the text is cut", () => {
  for (const until of [NOW, NOW - 1, NOW + 400 * 86400_000, NaN, Infinity, String(NOW + 5000), undefined]) expect(put(fresh(), { key: KEY, later: { until, about: "" } }).later).toEqual({});
  for (const later of [true, "x", 0, {}]) expect(put(fresh(), { key: KEY, later }).later).toEqual({});
  expect(put(fresh(), { key: KEY, later: { until: NOW + 1, about: "x".repeat(999) } }).later[KEY].about.length).toBe(ABOUT_MAX);
});
test("what is over is dropped the next time something is marked", () => {
  const m = put(fresh(), { key: KEY, later: { until: NOW + 1000, about: "" } }); applyMarks(m, [{ key: ":bbbbbbbb", pinned: true }], NOW + 2000); expect(m.later).toEqual({});
});
test("only keys of sessions are taken", () => {
  for (const key of ["", "a41c07e2", ":../../x", "__proto__", ":a41", null, 5]) expect(put(fresh(), { key, handled: true, upTo: NOW, later: { until: NOW + 1, about: "" } })).toEqual(fresh());
  expect(Object.keys(put(fresh(), { key: "gpu:cx:01a2b3c4-0000-7000", handled: true, upTo: NOW }).handled)).toEqual(["gpu:cx:01a2b3c4-0000-7000"]);
});
test("each kind keeps its newest 2000", () => {
  const m = fresh(); for (let i = 0; i < 2001; i++) m.later[`:${(0xa00000 + i).toString(16)}`] = { until: NOW + 1000 + i, about: "" }; put(m, {});
  expect(Object.keys(m.later).length).toBe(2000); expect(m.later[":a00000"]).toBeUndefined();
});
test("handovers of another machine: its own sessions only, each once; anything malformed is left out", () => {
  const m = fresh(), v = { by: "dddd0001", at: NOW }, theirs = { replaced: { ":cccc0001": v, "far:cccc0002": v, ":../x": v, ":cccc0003": { by: "<b>", at: NOW }, ":cccc0004": { by: "dddd0001", at: "x" }, ":cccc0005": null } };
  expect(takeReplaced(m, "box", theirs)).toBe(true); expect(Object.keys(m.replaced)).toEqual(["box:cccc0001"]); expect(m.handled).toEqual({ "box:cccc0001": NOW + 5000 });
  put(m, { key: "box:cccc0001", handled: false }); expect(takeReplaced(m, "box", theirs)).toBe(false); expect(m.handled).toEqual({});      // taken back by the user
  for (const none of [undefined, null, {}, { replaced: null }]) expect(takeReplaced(m, "box", none)).toBe(false);
});
test("a page cannot say that a session was replaced", () => { expect(put(fresh(), { key: KEY, replaced: { by: "dddd0001", at: NOW } }).replaced).toEqual({}); });
test("a question in words that was handled keeps when it was said; only one that was handled, and only a time", () => {
  const of = (later: object) => put(fresh(), { key: KEY, later: { until: NOW + 1, about: "", ...later } }).later[KEY];
  expect(of({ done: true, said: NOW - 5 })).toEqual({ until: NOW + 1, about: "", done: true, said: NOW - 5 }); expect(of({ said: NOW })).not.toHaveProperty("said"); for (const said of ["x", -1, NaN, Infinity, null, {}]) expect(of({ done: true, said })).not.toHaveProperty("said");
});
test("handled says up to where the session was seen: that and nothing later; without it nothing is marked", () => {
  expect(put(fresh(), { key: KEY, handled: true, upTo: NOW - 60_000 }).handled[KEY]).toBe(NOW - 60_000);
  for (const upTo of [undefined, null, 0, -1, NaN, Infinity, "x"]) expect(put(fresh(), { key: KEY, handled: true, upTo }).handled).toEqual({});
});
