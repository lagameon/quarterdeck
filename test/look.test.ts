// The second look (public/look-apple.css): it cannot reach the classic one, and every colour it uses for text is readable on every surface
// it can stand on. What is drawn: scripts/demo/pagecheck.py look.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const read = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8"), css = read("public/look-apple.css").replace(/\/\*[\s\S]*?\*\//g, "");
/** Every selector of a sheet, lists taken apart at the commas outside brackets; @media and @supports are looked into. */
function selectors(src: string): string[] {
  const out: string[] = []; let buf = "", q = "";
  const flush = () => { const s = buf.trim(); buf = ""; if (s.startsWith("@media") || s.startsWith("@supports")) return; let d = 0, cur = ""; for (const c of s) { if ("([".includes(c)) d++; if (")]".includes(c)) d--; if (c === "," && !d) { out.push(cur.trim()); cur = ""; } else cur += c; } out.push(cur.trim()); };
  for (const c of src) { if (q) { if (c === q) q = ""; buf += c; } else if (c === '"' || c === "'") { q = c; buf += c; } else if (c === "{") flush(); else if (c === "}" || c === ";") buf = ""; else buf += c; }
  return out;
}
const stray = (src: string) => selectors(src).filter((s) => !/^\[data-look="apple"\]($| )/.test(s));
test("every rule of the look starts from its attribute", () => {
  expect(selectors(css).length).toBeGreaterThan(150); expect(stray(css)).toEqual([]);
  expect(stray(`[data-look="apple"] a, .b { color: red } @media (x) { .c { x: y } } [data-look="apple"] :is(d, e) {}`)).toEqual([".b", ".c"]); expect(stray(":root { --a: 1 } @font-face { x: y }")).toEqual([":root", "@font-face"]);
});
test("classic is the default: only a stored \"apple\" sets the attribute, before the first paint, and the copy for slow links has the sheet", () => {
  const page = read("public/index.html"), script = /<script>(try \{.*?)<\/script>/.exec(page)![1]; expect(page).toMatch(/<html lang="en">/); expect(page.indexOf(script)).toBeLessThan(page.indexOf("<body>")); expect(page.indexOf('href="/look-apple.css"')).toBeGreaterThan(page.indexOf('href="/style.css"'));
  const run = (stored: string | null) => { const el: any = { dataset: {} }, meta: any = {}; new Function("localStorage", "document", script)({ getItem: (k: string) => (k === "look" ? stored : null) }, { documentElement: el, querySelector: () => meta }); return [el.dataset.look, meta.content]; };
  expect(run("apple")).toEqual(["apple", "#1c1c1e"]); for (const x of [null, "classic", "", "Apple"]) expect(run(x)).toEqual([undefined, undefined]);
  expect((read("public/sw.js").match(/look-apple\\\.css/g) || []).length).toBe(2);
});

type C = [number, number, number, number];
const vars = Object.fromEntries([...css.slice(0, css.indexOf("}")).matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
function col(x: string): C { const v = vars[x] ?? x, r = /^var\(--([\w-]+)\)$/.exec(v); if (r) return col(r[1]); if (v.startsWith("#")) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)).concat(1) as C; const m = v.match(/^rgba\(([^)]+)\)$/); if (!m) throw new Error(`no colour: ${x}`); return m[1].split(",").map(Number) as C; }
const over = (f: C, b: C): C => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1) as C;
const lum = (c: C) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
/** Contrast of a colour on layers laid on each other, the lowest first. */
const on = (text: string, ...layers: string[]) => { const b = layers.map(col).reduce((a, x) => over(x, a)), a = lum(over(col(text), b)), z = lum(b); return (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05); };
const SURFACES = ["page", "raised", "fill"], TEXT = ["label", "label2", "blue-text", "orange", "green", "red-text"], TAGS = ["blue", "orange", "green", "clay", "teal", "purple", "gray"], PROMPT = "#2b2518";
const pairs = (): [string, number][] => [
  ...TEXT.flatMap((t) => SURFACES.map((s): [string, number] => [`${t} on ${s}`, on(t, s)])),
  ...TAGS.flatMap((t) => SURFACES.map((s): [string, number] => [`tag ${t} on ${s}`, on(`ink-${t}`, s, `tag-${t}`)])),
  ...["label", "label2"].flatMap((t) => [["page", "control"], ["raised", "control"], ["page", "control-on"], ["raised", "control-on"], ["page", "tag-orange"], ["well"], ["user"], [PROMPT], [PROMPT, "fill"]].map((s): [string, number] => [`${t} on ${s.join(" + ")}`, on(t, ...s)])),
  ["white on the blue button", on("#ffffff", "blue-button")], ["orange on the question card", on("orange", PROMPT)], ["code", on("blue-text", "well")], ["red on a button", on("red-text", "raised", "control")],
  ["the bar's text over the brightest page", on("label", "#ffffff", /background: (rgba\(28[^)]+\))/.exec(css)![1])],
];
test("text: 4.5:1 on every surface, also inside tags, buttons and the question card", () => {
  expect(on("#ffffff", "#000000")).toBeCloseTo(21, 5); expect(on("#ffffff", "#0a84ff")).toBeLessThan(4.5);      // the plain accent under white would not do, hence --blue-button
  expect(css).toContain(PROMPT); expect(pairs().filter(([, c]) => c < 4.5)).toEqual([]); expect(pairs().length).toBeGreaterThan(55);
});
test("dots and bars: 3:1 on every surface", () => { expect(["blue", "orange", "green", "red"].flatMap((m) => SURFACES.map((s): [string, number] => [`${m} on ${s}`, on(m, s)])).filter(([, c]) => c < 3)).toEqual([]); });
test("a text colour that is not checked above is not used", () => {
  const used = [...new Set([...css.matchAll(/(?<![\w-])color:\s*([^;}]+)/g)].map((m) => m[1].trim()))], known = [...TEXT.map((x) => `var(--${x})`), ...TAGS.map((x) => `var(--ink-${x})`), "#ffffff", "rgba(255, 255, 255, .8)"];
  expect(used.length).toBeGreaterThan(8); expect(used.filter((x) => !known.includes(x))).toEqual([]); expect(css).not.toMatch(/(?<![\w-])color:\s*var\(--label3\)/);
  for (const [own, name] of [["bg", "page"], ["panel", "raised"], ["panel2", "fill"], ["text", "label"], ["dim", "label2"], ["accent", "blue-text"], ["accent2", "blue-text"], ["ok", "green"], ["warn", "orange"], ["bad", "red-text"]]) expect([own, vars[own]]).toEqual([own, `var(--${name})`]);
});
test("the blue steps of the map: each clearly lighter than the one before, the darkest visible on the card, an empty hour hardly", () => {
  const steps = [1, 2, 3, 4, 5].map((i) => on(new RegExp(`--s${i}: (#[0-9a-f]{6})`).exec(css)![1], "raised")), none = on(/--s0: (#[0-9a-f]{6})/.exec(css)![1], "raised");
  expect(steps[0]).toBeGreaterThan(2); for (let i = 1; i < 5; i++) expect(steps[i] / steps[i - 1]).toBeGreaterThan(1.25); expect(none).toBeGreaterThan(1.05); expect(none).toBeLessThan(1.3);
});
test("material: only the top bar and the sidebar, solid where the browser cannot blur or the user wants no translucency", () => {
  const block = (head: string) => { const a = css.indexOf(head), z = css.indexOf("\n}", a); expect(a).toBeGreaterThan(-1); return { at: a, text: css.slice(a, z) }; };
  const sup = block("@supports (backdrop-filter"), red = block("@media (prefers-reduced-transparency: reduce)"), bars = `[data-look="apple"] body > header#top, [data-look="apple"] body:not(.onelist) #side {`;
  expect(sup.text).toContain(bars); expect(red.text).toContain(`${bars} background: var(--page); -webkit-backdrop-filter: none; backdrop-filter: none; }`); expect(red.at).toBeGreaterThan(sup.at);
  const rest = css.replace(sup.text, "").replace(red.text, ""); expect(rest).not.toContain("backdrop-filter"); for (const s of ["body > header#top", "#side"]) expect(rest).toMatch(new RegExp(`\\[data-look="apple"\\] ${s} \\{[^}]*background: var\\(--page\\)`));
});
