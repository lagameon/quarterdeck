// The second look (public/look-soft.css): it cannot reach the classic one, and it brings no palette of its own. What is drawn: scripts/demo/pagecheck.py look.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const read = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8"), css = read("public/look-soft.css").replace(/\/\*[\s\S]*?\*\//g, "");
/** Every selector of a sheet, lists taken apart at the commas outside brackets; @media and @supports are looked into. */
function selectors(src: string): string[] {
  const out: string[] = []; let buf = "", q = "";
  const flush = () => { const s = buf.trim(); buf = ""; if (s.startsWith("@media") || s.startsWith("@supports")) return; let d = 0, cur = ""; for (const c of s) { if ("([".includes(c)) d++; if (")]".includes(c)) d--; if (c === "," && !d) { out.push(cur.trim()); cur = ""; } else cur += c; } out.push(cur.trim()); };
  for (const c of src) { if (q) { if (c === q) q = ""; buf += c; } else if (c === '"' || c === "'") { q = c; buf += c; } else if (c === "{") flush(); else if (c === "}" || c === ";") buf = ""; else buf += c; }
  return out;
}
const stray = (src: string) => selectors(src).filter((s) => !/^\[data-look="soft"\]($| )/.test(s));
test("every rule of the look starts from its attribute", () => {
  expect(selectors(css).length).toBeGreaterThan(50); expect(stray(css)).toEqual([]);
  expect(stray(`[data-look="soft"] a, .b { color: red } @media (x) { .c { x: y } } [data-look="soft"] :is(d, e) {}`)).toEqual([".b", ".c"]); expect(stray(":root { --a: 1 } @font-face { x: y }")).toEqual([":root", "@font-face"]);
});
/** What index.html makes of a stored value (Error: the storage itself is refused), and which look app.js then goes by. */
function lookWith(stored: string | null | Error, page = read("public/index.html"), app = read("public/app.js")) {
  const script = /<script>(.*?localStorage.*?)<\/script>/.exec(page)![1], el: any = { dataset: {} }, at = /<html [^>]*data-look="([^"]*)"/.exec(page); if (at) el.dataset.look = at[1];
  const storage = { getItem: (k: string) => { if (stored instanceof Error) throw stored; return k === "look" ? stored : null; } }, doc = { documentElement: el };
  new Function("localStorage", "document", script)(storage, doc);
  const store = { get: (k: string) => { try { return storage.getItem(k); } catch { return null; } } };
  return [el.dataset.look, new Function("store", "document", `return (${/^const look = (.*);$/m.exec(app)![1]})()`)(store, doc)];
}
test("Soft is the default: nothing stored", () => expect(lookWith(null)).toEqual(["soft", "soft"]));
test("a stored \"classic\" stays classic: no attribute at all", () => expect(lookWith("classic")).toEqual([undefined, "classic"]));
test("a stored \"soft\" stays soft", () => expect(lookWith("soft")).toEqual(["soft", "soft"]));
test("a broken or unknown value, or a storage that is refused: soft", () => { for (const x of ["", "Classic", "apple", "null", new Error("denied")]) expect(lookWith(x)).toEqual(["soft", "soft"]); });
test("the look is settled before the body, its sheet comes after the classic one, and the copy for slow links has it", () => {
  const page = read("public/index.html"); expect(page.search(/<script>.*?localStorage/)).toBeGreaterThan(0); expect(page.search(/<script>.*?localStorage/)).toBeLessThan(page.indexOf("<body>")); expect(page.indexOf('href="/look-soft.css"')).toBeGreaterThan(page.indexOf('href="/style.css"'));
  expect((read("public/sw.js").match(/look-soft\\\.css/g) || []).length).toBe(2);
});
test("the classic colours: no variable is set anew, and a written-out colour is one of style.css (but for the red ground, its outline and one hover fill)", () => {
  const own = css.replace(/'[^']*'/g, ""), classic = read("public/style.css"); expect(own).not.toMatch(/--[\w-]+\s*:/);
  const used = [...new Set(own.match(/#[0-9a-f]{6}\b/g))]; expect(used.length).toBeGreaterThan(3); expect(used.filter((c) => !classic.includes(c))).toEqual(["#2b1518", "#6e3237", "#262b36"]);
});
test("text on the amber and the red ground, also of the selected row: 4.5:1", () => {
  const lum = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const on = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }, v = (n: string) => new RegExp(`--${n}: (#[0-9a-f]{6})`).exec(read("public/style.css"))![1];
  const ground = (tone: string, sel = "") => new RegExp(`${sel.replace(".", "\\.")}\\[data-tone="${tone}"\\] \\{ background: (#[0-9a-f]{6})`).exec(css)![1], red = /\.look-word\.problem \{ color: (#[0-9a-f]{6})/.exec(css)![1], chip = /look-problem \{ background: (#[0-9a-f]{6})/.exec(css)![1];
  const second = /:is\(\.d, \.n i\) \{ color: (#[0-9a-f]{6})/.exec(css)![1];
  const pairs: [string, number][] = [["needs", v("warn")], ["problem", red]].flatMap(([tone, word]) => ["", ".si.on"].flatMap((sel) => [["text", v("text")], ["dim", sel ? second : v("dim")], ["word", word]].map(([n, c]): [string, number] => [`${n} on ${tone}${sel}`, on(c, ground(tone, sel))])));
  pairs.push(["the red tag", on(red, chip)]); expect(pairs.length).toBe(13); expect(pairs.filter(([n, c]) => c < 4.5)).toEqual([]);
});
