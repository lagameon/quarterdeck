// Translations: a key written twice silently loses its first entry; a server text without an entry stays English.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8");
const between = (s: string, from: string, to: string) => { const a = s.indexOf(from); expect(a).toBeGreaterThan(-1); return s.slice(a + from.length, s.indexOf(to, a)); };
/** The keys of an object literal of strings, in order. Reads whole strings, so that text inside a value is never taken for a key. */
const keysOf = (body: string) => [...body.matchAll(/\/\/[^\n]*|("(?:[^"\\]|\\.)*")\s*:\s*"(?:[^"\\]|\\.)*"/g)].filter((m) => m[1]).map((m) => JSON.parse(m[1]) as string);
const twice = (keys: string[]) => keys.filter((k, i) => keys.indexOf(k) !== i);

test("the check itself", () => {
  expect(twice(keysOf('"a": "x", // "b": "no"\n "b": "\\"a\\": \\"y\\"", "a": "z"'))).toEqual(["a"]);
});
test("public/i18n.js has no key twice", () => {
  const body = between(read("public/i18n.js"), "const zh = {", "\n};"), keys = keysOf(body);
  expect(keys.length).toBeGreaterThan(300);
  expect(twice(keys)).toEqual([]);
});
test("server.ts: no key twice, and every text given to tr() has a Chinese entry", () => {
  const src = read("server.ts"), keys = keysOf(between(src, "const ZH: Record<string, string> = {", "\n};"));
  const used = [...src.matchAll(/\btr\(("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]) as string);
  expect(used.length).toBeGreaterThan(20); expect(twice(keys)).toEqual([]); expect(used.filter((k) => !keys.includes(k))).toEqual([]);
});
