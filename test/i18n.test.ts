// Translations: a key written twice silently loses its first entry; a server text without an entry stays English.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const at = (f: string) => join(import.meta.dir, "..", f), read = (f: string) => readFileSync(at(f), "utf8");
/** The body of the object literal that starts at `from` and ends at `to`. */
const literal = (s: string, from: string, to: string) => { const a = s.indexOf(from); expect(a).toBeGreaterThan(-1); return s.slice(a + from.length, s.indexOf(to, a)); };
const STR = String.raw`"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*'|` + "`(?:[^`\\\\]|\\\\[^])*`";
const value = (src: string) => new Function(`return (${src});`)() as any;
/** Every key as written, repeats included. Strings and comments are read whole, so text inside them is never a key. */
const keysOf = (body: string): string[] => [...body.matchAll(new RegExp(String.raw`\/\/[^\n]*|\/\*[^]*?\*\/|(${STR}|[\w$]+)(\s*:)?`, "g"))].filter((m) => m[2]).map((m) => (/^["'\`]/.test(m[1]) ? value(m[1]) : m[1]));
/** The keys written twice. What JavaScript itself makes of the literal must have exactly the keys found, or the reading above missed some. */
function twice(body: string): string[] {
  const keys = keysOf(body); expect([...new Set(keys)].sort()).toEqual(Object.keys(value(`{${body}}`)).sort());
  return keys.filter((k, i) => keys.indexOf(k) !== i);
}

test("the check itself: any kind of quotes, none, and look-alikes inside text", () => {
  expect(twice(`"a": "x", // "b": "no"\n 'b': "\\"a\\": 'y'", /* c: 1 */ "it's": 'z', c: "d: e"`)).toEqual([]);
  expect(twice(`"a": "x", 'a': "y", b: "1", "b": "2", 'say "hi"': "3", "say \\"hi\\"": "4"`)).toEqual(["a", "b", 'say "hi"']);
});
test("public/i18n.js has no key twice", async () => {
  const src = read("public/i18n.js"), zh = literal(src, "const zh = {", "\n};");
  expect(twice(zh)).toEqual([]); expect(twice(literal(src, "const en = {", "};"))).toEqual([]);
  // the literal checked is the one the page uses
  (globalThis as any).document ??= { documentElement: {} };
  // @ts-ignore — a plain browser module
  const { t, setLang } = await import("../public/i18n.js"); setLang("zh"); const all = Object.entries(value(`{${zh}}`)); expect(all.length).toBeGreaterThan(300);
  for (const [k, v] of all) expect(t(k)).toBe(v as string);
  setLang("en");
});
test("server texts: no key twice, and every text given to tr() has a Chinese entry", () => {
  const src = read("server.ts"), zh = literal(src, "const ZH: Record<string, string> = {", "\n};"), keys = keysOf(zh);
  expect(twice(zh)).toEqual([]);
  const files = [src, ...readdirSync(at("lib")).filter((f) => f.endsWith(".ts")).map((f) => read("lib/" + f))], used: string[] = [];
  for (const f of files) for (const m of f.matchAll(new RegExp(String.raw`(?<![\w.]|function )tr\((${STR}|[^)\s]*)`, "g"))) { if (m[1]) { expect(m[1]).toMatch(/^["'\`]/); used.push(value(m[1])); } }   // `tr()` in a comment has no text; anything else must be a literal, or it cannot be checked
  expect(used).toContain("a rebase"); expect(used).toContain("Paused"); expect(used.filter((k) => !keys.includes(k))).toEqual([]);
});
