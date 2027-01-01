// A file that a report names (lib/reportfile.ts), and who has files to look at (Shelf.openNow, shownBy), without a server. Invented files only.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { NotShown, readReportFile, worthALink } from "../lib/reportfile";
import { FILE_MAX, Shelf } from "../lib/shelf";
import { shownBy } from "../public/shelf.js";
import { REFUSED } from "../public/viewer.js";

const T = mkdtempSync(join(tmpdir(), "qd-reportfile-")); afterAll(() => rmSync(T, { recursive: true, force: true }));
const W = join(T, "work"), ROOT = join(T, "project"), b = (s: string) => Buffer.from(s, "latin1"), PNG = b("\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01"), HTML = "<!doctype html><script>fetch('/api/stop')</script>";
const lay = (f: string, what: string | Uint8Array, dir = W) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), what); return f; }; mkdirSync(W); mkdirSync(ROOT);
const get = (rel: string, dirs = [W, ROOT]) => { try { return readReportFile(dirs, rel).kind as string; } catch (e) { if (!(e instanceof NotShown)) throw e; return `no: ${e.why} ${e.status}`; } }, link = (rel: string, dirs = [W, ROOT]) => worthALink(dirs, rel);

test("pictures, PDF and any sort of text are shown, text always as plain text; each has a link", () => {
  for (const [f, what, kind] of [["a.png", PNG, "png"], ["a.JPG", b("\xff\xd8\xff\xe0\0\x10JFIF"), "jpeg"], ["a.webp", b("RIFF\x24\0\0\0WEBPVP8 "), "webp"], ["a.pdf", b("%PDF-1.7\n"), "pdf"], ["src/main.ts", "export const a = 1;\n", "text"], ["README.md", "# Hello\n\n<b>x</b>", "text"], ["data.json", '{"a": 1}', "text"], ["table.csv", "a;b\n1;2\n", "text"], ["run.log", "\x1b[32mok\x1b[0m\n", "text"], ["Makefile", "all:\n\ttrue\n", "text"], [".gitignore", "dist\n", "text"], ["größe 测试.txt", "größe 测试", "text"]] as const) { lay(f, what); expect([f, get(f), link(f)]).toEqual([f, kind, true]); }
});
test("web pages, drawings, XML, scripts, archives and bytes are not, by their name or by what is in them; they have no link", () => {
  for (const [f, what] of [["page.html", HTML], ["page.htm", "only words"], ["draw.svg", "<svg/>"], ["draw2.svg", "only words"], ["feed.xml", "<a/>"], ["page.txt", HTML], ["page.md", "\n<!-- x -->\n<html>"], ["page.ts", "<script>1</script>"], ["draw.json", "<svg xmlns='x'/>"], ["run", "#!/bin/sh\necho 1\n"], ["run.py", "#!/usr/bin/env python3\n"], ["a.zip", "PK\x03\x04"], ["words.zip", "only words"], ["words.docx", "only words"], ["zip.txt", b("PK\x03\x04\x14\0\0\0")], ["a.docx", "words"], ["movie.mp4", "words"], ["blob.dat", b("\0\x01\x02")], ["latin.txt", b("gr\xf6\xdfe")], ["picture.txt", PNG]] as const) { lay(f, what); expect([f, get(f), link(f)]).toEqual([f, "no: kind 415", false]); }
});
test("a name that promises a picture or a PDF has to keep the promise; it keeps its link, and the viewer says so", () => {
  for (const [f, what] of [["fake.png", HTML], ["fake.jpg", PNG], ["fake.pdf", "words"]] as const) { lay(f, what); expect([f, get(f), link(f)]).toEqual([f, "no: kind 415", true]); }
});
test("text with a page's beginning far down, or bytes after the first part: the beginning gives it a link, all of it decides", () => {
  lay("late.txt", "a".repeat(70_000) + "\0"); expect([link("late.txt"), get("late.txt")]).toEqual([true, "no: kind 415"]); lay("wide.txt", "a" + "测".repeat(40_000)); expect([link("wide.txt"), get("wide.txt")]).toEqual([true, "text"]);      // the first 64 KiB end in the middle of a character
});
test("gone, empty, too large, a folder now: each with its own reason, and a link for it", () => {
  lay("x/now a folder.txt/in.txt", "x"); lay("empty.txt", ""); lay("large.txt", "a"); truncateSync(join(W, "large.txt"), FILE_MAX + 1); lay("file", "x");
  for (const [f, why] of [["gone.txt", "no: gone 404"], ["no/such/folder.txt", "no: gone 404"], ["file/below a file.txt", "no: notfile 415"], ["x/now a folder.txt", "no: notfile 415"], ["empty.txt", "no: empty 415"], ["large.txt", "no: large 413"]] as const) expect([f, get(f)]).toEqual([f, why]);
  for (const f of ["gone.txt", "x/now a folder.txt", "empty.txt"]) expect([f, link(f)]).toEqual([f, true]); for (const why of ["gone", "notfile", "empty", "large", "kind"] as const) expect(readFileSync(join(import.meta.dir, "../public/i18n.js"), "utf8")).toContain(JSON.stringify(REFUSED[why]) + ": ");
});
test("only below the folder, and through no link: a record that points out of it gets nothing", () => {
  lay("secret.txt", "SECRET", T); symlinkSync(join(T, "secret.txt"), join(W, "link.txt")); symlinkSync(T, join(W, "up")); lay("inside.txt", "x"); symlinkSync(join(W, "inside.txt"), join(W, "to-inside.txt")); lay("real/in.txt", "x"); symlinkSync(join(W, "real"), join(W, "alias")); expect(get("real/in.txt")).toBe("text");
  for (const f of ["../secret.txt", "src/../../secret.txt", join(T, "secret.txt"), "./inside.txt", "", "inside.txt\0.png", "..\\secret.txt"]) expect([f, get(f)]).toEqual([f, "no: kind 415"]); for (const f of ["link.txt", "up/secret.txt", "to-inside.txt", "alias/in.txt"]) expect([f, get(f)]).toEqual([f, "no: notfile 415"]);
});
test("while the thread's working copy is there, the project folder's version is not shown for it; once it is gone, that one is", () => {
  lay("both.txt", "old version", ROOT); expect(get("both.txt")).toBe("no: gone 404"); expect(Buffer.from(readReportFile([join(T, "removed"), ROOT], "both.txt").bytes).toString()).toBe("old version"); expect(get("both.txt", [join(T, "removed")])).toBe("no: gone 404");
});
test("who has files to look at: those that can be opened now, by session, oldest first; not what has expired or was taken back, also without tidying", async () => {
  let now = 1_800_000_000_000; const fresh = () => new Shelf(join(T, "shelf"), () => now, () => ({ free: 1e12, total: 1e12 })), s = fresh(), put = (session: string, hours: number) => s.put({ name: "a.txt", session, hours, size: 1 }, async () => b("x")); expect({ ...s.openNow() }).toEqual({});
  const a = await put("one", 1); now += 1000; const c = await put("one", 5), d = await put("two", 5); expect({ ...s.openNow() }).toEqual({ one: [a.id, c.id], two: [d.id] }); expect({ ...fresh().openNow() }).toEqual({ one: [a.id, c.id], two: [d.id] });
  now += 2 * 3600_000; expect({ ...s.openNow() }).toEqual({ one: [c.id], two: [d.id] }); s.takeBack(d.id, null); expect({ ...s.openNow() }).toEqual({ one: [c.id] }); expect(s.of("one").length).toBe(2);
});
test("the page: a machine that is offline or does not say has no number, and no session has another's", () => {
  const shelves = { "": { s1: ["a", "b"] }, gpu: { s2: ["c"] }, old: undefined } as any; expect(shownBy(shelves, "", "s1")).toEqual(["a", "b"]); expect(shownBy(shelves, undefined, "s1")).toEqual(["a", "b"]); expect(shownBy(shelves, "gpu", "s2")).toEqual(["c"]);
  for (const [n, s] of [["gpu", "s1"], ["", "s2"], ["old", "s2"], ["laptop", "s1"], ["", "constructor"], ["", undefined], ["constructor", "name"]] as any) expect([n, s, shownBy(shelves, n, s)]).toEqual([n, s, []]); expect(shownBy(undefined, "", "s1")).toEqual([]);
});
