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
test("classic is the default: only a stored \"soft\" sets the attribute, before the first paint, and the copy for slow links has the sheet", () => {
  const page = read("public/index.html"), script = /<script>(try \{.*?)<\/script>/.exec(page)![1]; expect(page).toMatch(/<html lang="en">/); expect(page.indexOf(script)).toBeLessThan(page.indexOf("<body>")); expect(page.indexOf('href="/look-soft.css"')).toBeGreaterThan(page.indexOf('href="/style.css"'));
  const run = (stored: string | null) => { const el: any = { dataset: {} }; new Function("localStorage", "document", script)({ getItem: (k: string) => (k === "look" ? stored : null) }, { documentElement: el }); return el.dataset.look; };
  expect(run("soft")).toBe("soft"); for (const x of [null, "classic", "", "Soft", "apple"]) expect(run(x)).toBeUndefined();
  expect((read("public/sw.js").match(/look-soft\\\.css/g) || []).length).toBe(2);
});
test("the classic colours: no variable is set anew, and a written-out colour is one of style.css (one hover fill apart)", () => {
  const own = css.replace(/'[^']*'/g, ""), classic = read("public/style.css"); expect(own).not.toMatch(/--[\w-]+\s*:/);
  const used = [...new Set(own.match(/#[0-9a-f]{6}\b/g))]; expect(used.length).toBeGreaterThan(3); expect(used.filter((c) => !classic.includes(c))).toEqual(["#262b36"]);
});
