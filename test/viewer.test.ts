// The rules of the viewer (public/viewer.js). The layer itself is clicked through in scripts/demo/pagecheck.py viewer.
import { expect, test } from "bun:test";
import { linkKind, nameOf, showAs, sizeText, staysInside, within, withEnding } from "../public/viewer.js";
const HERE = "https://desk.example.ts.net/#/job/1a";
test("only a file of this server goes into the viewer", () => {
  const kind = (h: string) => linkKind(h, HERE);
  for (const h of ["/api/report-picture?project=1&n=2&file=0", "/n/gpu/api/report-picture?file=0", "docs/x.md", "/icon.svg", "https://desk.example.ts.net/api/p/x/file.pdf", "/n/gpu/api"]) expect([h, kind(h)]).toEqual([h, "file"]);
  for (const h of ["#/job/2b", "/", "/#/usage", "/index.html#/x", "/?a=1#/x", "/n/gpu/", "/n/gpu/#/job/2b", ""]) expect([h, kind(h)]).toEqual([h, "view"]);
  for (const h of ["https://example.com/a.png", "http://desk.example.ts.net/a.png", "https://desk.example.ts.net:8443/a.png", "//example.com/a.png", "mailto:alex@example.com", "data:image/png;base64,AA", "blob:https://desk.example.ts.net/1", "javascript:alert(1)", "https://["]) expect([h, kind(h)]).toEqual([h, "out"]);
});
test("what is drawn: pictures, PDF, text; never a web page", () => {
  expect(["image/png", "image/svg+xml", "IMAGE/JPEG; x=1", "application/pdf", "text/plain; charset=utf-8", "text/markdown", "application/json", "application/ld+json"].map(showAs)).toEqual(["picture", "picture", "picture", "pdf", "text", "text", "text", "text"]);
  expect(["text/html", "text/html; charset=utf-8", "TEXT/HTML", "application/xhtml+zip", "application/zip", "video/mp4", "", undefined as any].map(showAs)).toEqual(Array(8).fill(""));
});
test("links stay inside the app only on an iPhone or iPad opened from the icon", () => {
  const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)", mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", droid = "Mozilla/5.0 (Linux; Android 15)";
  expect([[phone, 5, true], [mac, 5, true]].map(([ua, touch, standalone]: any) => staysInside({ ua, touch, standalone }))).toEqual([true, true]);
  expect([[phone, 5, false], [mac, 5, false], [mac, 0, true], [droid, 5, true]].map(([ua, touch, standalone]: any) => staysInside({ ua, touch, standalone }))).toEqual([false, false, false, false]);
});
test("names, sizes, edges", () => {
  expect(nameOf("/api/p/x/a%20b.pdf?x=1/2#y")).toBe("a b.pdf"); expect(nameOf("/api/file?id=1", 'attachment; filename="../up/plan.zip"')).toBe("plan.zip"); expect(nameOf("/x", "attachment; filename*=UTF-8''%C3%BCber.txt")).toBe("über.txt"); expect(nameOf("/x/%E0%A4%A")).toBe("%E0%A4%A"); expect(nameOf("data:image/png;base64,AA/BB")).toBe("");
  expect(withEnding("first/one", "image/png")).toBe("first-one.png"); expect(withEnding("a.jpeg", "image/jpeg")).toBe("a.jpeg"); expect(withEnding("LICENSE", "text/plain")).toBe("LICENSE");
  expect([12, 2048, 3_400_000, NaN, -1].map(sizeText)).toEqual(["12 B", "2 kB", "3.4 MB", "", ""]);
  expect([within(500, 300, 100), within(-500, 300, 100), within(40, 300, 100), within(40, 80, 100)]).toEqual([100, -100, 40, 0]);
});
