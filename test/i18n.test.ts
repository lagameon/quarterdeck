// Translations: a key written twice silently loses its first entry; a server text without an entry stays English.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8");
const STR = String.raw`"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'`;
const text = (literal: string) => new Function(`return ${literal}`)() as string;
/** The keys of the table between `from` and `to`, repeats included. Convention: plain quoted strings only; anything else fails here. */
function keysOf(src: string, from: string, to: string): string[] {
  const a = src.indexOf(from); expect(a).toBeGreaterThan(-1); const body = src.slice(a + from.length, src.indexOf(to, a)), keys: string[] = [];
  const rest = body.replace(new RegExp(String.raw`//.*|(${STR})(\s*:)?`, "g"), (_, s, colon) => { if (colon) keys.push(text(s)); return s ? (colon ? "K" : "V") : ""; });
  expect(rest.replace(/\s/g, "")).toMatch(/^(KV,)*(KV)?$/);       // key, value, comma — no computed key, bare name or template string
  return keys;
}
const twice = (keys: string[]) => keys.filter((k, i) => keys.indexOf(k) !== i);

test("the check itself", () => {
  expect(twice(keysOf(`{"a": "x", // "b": 1\n 'b': "\\"a\\": 'y'", 'a': "z"}`, "{", "}"))).toEqual(["a"]);
  for (const bad of ['["a"]: "x"', 'a: "x"', '`a`: "x"', "...more"]) expect(() => keysOf(`{"k": "v", ${bad}}`, "{", "}")).toThrow();
});
test("public/i18n.js: plain keys, none twice", () => {
  const src = read("public/i18n.js"), zh = keysOf(src, "const zh = {", "\n};");
  expect(zh.length).toBeGreaterThan(300); expect(twice(zh)).toEqual([]); expect(twice(keysOf(src, "const en = {", "};"))).toEqual([]);
});
test("the page: every text given to t() as it stands, and every data-i18n text, has a Chinese entry", () => {
  const zh = keysOf(read("public/i18n.js"), "const zh = {", "\n};"), page = read("public/index.html");
  const used = [...(read("public/app.js") + read("public/viewer.js") + read("public/shelf.js")).matchAll(new RegExp(String.raw`(?<![\w.])t\(\s*(${STR})`, "g"))].map((m) => text(m[1])).concat([...page.matchAll(/data-i18n(?: [^>]*)?>([^<]+)</g)].map((m) => m[1]));
  expect(used.length).toBeGreaterThan(300); expect([...new Set(used)].filter((k) => k && !zh.includes(k))).toEqual([]);
});
test("server texts: none twice, and every text given to tr() has a Chinese entry", () => {
  const keys = keysOf(read("server.ts"), "const ZH: Record<string, string> = {", "\n};"); expect(twice(keys)).toEqual([]);
  const src = ["server.ts", ...readdirSync(join(import.meta.dir, "../lib")).filter((f) => f.endsWith(".ts")).map((f) => "lib/" + f)].map(read).join("\n");
  const used = [...src.matchAll(new RegExp(String.raw`(?<![\w.]|function )tr\(\s*(${STR}|[^)\s])`, "g"))].map((m) => m[1]);
  expect(used.filter((s) => !/^["']./.test(s))).toEqual([]);       // only literals can be checked
  expect(used.length).toBeGreaterThan(30); expect(used.map(text).filter((k) => !keys.includes(k))).toEqual([]);
});
