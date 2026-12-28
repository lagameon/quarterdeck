// The project cards of the home page beside the sidebar: the excerpt of the coordinator's message, the state and order of the
// threads, and the scope of their style rules. What is drawn from it: scripts/demo/pagecheck.py dash.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-ignore — a plain browser module
import { cardRows, openThreads, plainWords, threadGroup } from "../public/pjtext.js";
const read = (f: string) => readFileSync(join(import.meta.dir, f), "utf8");

test("a message with a table, a heading, a list, a link and a code block reads as its sentences", () => {
  expect(plainWords(read("fixtures/coordinator-table.md"))).toBe("Where things stand: The size table of product_page is done, see the preview. Two things are left: wire the data; check it on a phone. I will report when both are through.");
});
test("a table without outer bars, and a sentence with a bar that is no table", () => {
  expect(plainWords("name | open\n--- | ---\nshop | 2\n\nAll merged.")).toBe("All merged.");
  expect(plainWords("| shop | 2 |\n| docs | 0 |\nAll merged.")).toBe("All merged.");      // rows without a separator line
  expect(plainWords("Run `a | b` first.")).toBe("Run a | b first.");
});
test("a message that is only a table or only code still says something", () => {
  expect(plainWords("| thread | state |\n|---|---|\n| tests | done |")).toBe("thread state tests done");
  expect(plainWords("```\nnever closed")).toBe("never closed"); expect(plainWords("")).toBe("");
});
test("what only looks like Markdown stays", () => {
  expect(plainWords("2 * 3 in snake_case_name, report #12, a > b")).toBe("2 * 3 in snake_case_name, report #12, a > b");
  expect(plainWords("Merged.\n---\n1. **先做** 这个\n2. 再做")).toBe("Merged. 先做 这个; 再做");
});

const th = (name: string, state: string, ahead?: number) => ({ name, state, land: ahead === undefined ? null : { ahead } });
test("a thread's state", () => {
  const of = (state: string, ahead?: number) => threadGroup(th("x", state, ahead));
  expect(["working", "starting", "asking", "idle", "offline", "done"].map((s) => of(s))).toEqual(["run", "run", "ask", "rest", "rest", "done"]);
  expect([of("idle", 2), of("idle", 0), of("working", 2), of("asking", 2)]).toEqual(["merge", "rest", "run", "ask"]);      // work to merge counts only once it has stopped, and a question comes first
});
test("open threads: what needs you first, otherwise as they came; finished and closed ones are not among them", () => {
  const xs = [th("rest1", "idle"), th("run", "working"), th("done", "done", 3), th("gone", "gone"), th("rest2", "idle"), th("merge", "idle", 1), th("ask", "asking")];
  expect(openThreads(xs).map((x: any) => x.name)).toEqual(["ask", "merge", "run", "rest1", "rest2"]); expect(xs[0].name).toBe("rest1");
});

test("rows of cards: four fit one row where each has about 260 px, else two by two; no card alone beside empty space", () => {
  expect([1109, 1076, 1075, 849, 570].map((w) => cardRows(4, w))).toEqual([[4], [4], [2, 2], [2, 2], [2, 2]]); expect(cardRows(3, 849)).toEqual([3]); expect(cardRows(5, 1109)).toEqual([3, 2]); expect(cardRows(9, 2000)).toEqual([3, 3, 3]); expect([cardRows(1, 1109), cardRows(0, 1109), cardRows(2, 100)]).toEqual([[1], [], [1, 1]]);
  for (let n = 2; n < 14; n++) for (const w of [560, 849, 1109, 1400]) { const r = cardRows(n, w); expect(r.reduce((a, b) => a + b, 0)).toBe(n); expect(Math.max(...r) - Math.min(...r)).toBeLessThan(2); expect(Math.max(...r)).toBeLessThan(5); if (w > 820) expect(Math.min(...r)).toBeGreaterThan(1); }
});

test("every style rule of the cards starts from the dashboard", () => {
  const css = read("../public/style.css"), part = css.slice(css.indexOf("/* @project-cards"), css.indexOf("/* @end */")).replace(/\/\*[\s\S]*?\*\//g, "");
  const sel = [...part.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith("@")).flatMap((s) => s.split(",")).map((s) => s.trim());
  expect(sel.length).toBeGreaterThan(25); expect(sel.filter((s) => !s.startsWith("#dash "))).toEqual([]);
  expect((css.match(/\.pjcard|\.actm/g) || []).length).toBe((part.match(/\.pjcard|\.actm/g) || []).length);      // and none of them stands outside this part
});
