// The shelf (lib/shelf.ts), the hand-over of a sandboxed Codex (lib/shelfbox.ts) and the card's rules (public/shelf.js), without a server. Invented files only.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, truncateSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COUNT_MAX, FILE_MAX, FREE_MIN, Refused, Shelf, TOTAL_MAX, hoursOf, kindOf, readForShelf, readUpTo, relayedHeaders, safeName, shelfHeaders } from "../lib/shelf";
import { handOver, takeHanded } from "../lib/shelfbox";
import { claudeSession, inCodex, nearestAgent, procsOf } from "../lib/shelfcaller";
import { codexMeta } from "../lib/codex";
import { isShelfLink, leftOf, shelfIds } from "../public/shelf.js";

const T = mkdtempSync(join(tmpdir(), "qd-shelf-")); afterAll(() => rmSync(T, { recursive: true, force: true }));
const MIB = 1024 ** 2, GIB = 1024 ** 3, HOUR = 3600_000, S = "0a0a0a0a-0000-4000-8000-000000000001", OTHER = "0b0b0b0b-0000-4000-8000-000000000002";
const b = (s: string) => new Uint8Array(Buffer.from(s, "latin1")), PNG = b("\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01"), JPG = b("\xff\xd8\xff\xe0\0\x10JFIF"), WEBP = b("RIFF\x24\0\0\0WEBPVP8 "), PDF = b("%PDF-1.7\n%\xe2\xe3"), ZIP = b("PK\x03\x04\x14\0\0\0"), HTML = "<!doctype html><script>fetch('/api/stop')</script>";
let now = 1_800_000_000_000, free = 100 * GIB, total = 500 * GIB, n = 0, dir = "", shelf: Shelf; const fresh = () => new Shelf(dir, () => now, () => ({ free, total }));
beforeEach(() => { now = 1_800_000_000_000; free = 100 * GIB; total = 500 * GIB; dir = join(T, `s${++n}`); shelf = fresh(); });
const put = (name = "notes.txt", bytes: Uint8Array = b("plain words"), hours?: unknown, session = S) => shelf.put({ name, session, hours, size: bytes.length }, async () => bytes);
const why = async (f: () => unknown) => { try { await f(); } catch (e: any) { if (!(e instanceof Refused)) throw e; return e.message; } return "(accepted)"; };
const big = (size: number) => new Uint8Array(size).fill(97), state = (id: string, s = shelf) => { const r = s.find(id); return !r ? "none" : "gone" in r ? r.gone.why : "there"; };

// ── 1: a snapshot of the chosen file ──
test("the caller's side reads the chosen file itself: no folder, no link, no special file, nothing too large", async () => {
  const f = join(T, "chosen.txt"); writeFileSync(f, "chosen"); expect(Buffer.from(readForShelf(f).bytes).toString()).toBe("chosen"); expect(readForShelf(f).name).toBe("chosen.txt");
  symlinkSync(f, join(T, "link.txt")); expect(await why(() => readForShelf(join(T, "link.txt")))).toContain("This is a link"); expect(await why(() => readForShelf(T))).toContain("This is a folder"); expect(await why(() => readForShelf(join(T, "nothing.txt")))).toContain("no such file");
  Bun.spawnSync(["mkfifo", join(T, "pipe.txt")]); expect(await why(() => readForShelf(join(T, "pipe.txt")))).toContain("not an ordinary file"); expect(await why(() => readForShelf("/dev/null"))).toContain("not an ordinary file");
  writeFileSync(join(T, "large.txt"), ""); truncateSync(join(T, "large.txt"), FILE_MAX + 1); expect(await why(() => readForShelf(join(T, "large.txt")))).toContain("too large"); truncateSync(join(T, "large.txt"), FILE_MAX); expect(readForShelf(join(T, "large.txt")).bytes.length).toBe(FILE_MAX);
});
test("a name is a name: no path, nothing invisible, one line; the address carries it safely", async () => {
  for (const x of ["../up.txt", "/etc/hosts.txt", "a\\b.txt", "", ".", "..", "\u202e.txt"]) expect([x, await why(() => safeName(x))]).not.toEqual([x, "(accepted)"]);
  expect(safeName("a\u202etxt.\r\nX: 1.png")).toBe("atxt.X: 1.png"); expect(safeName("x".repeat(300) + ".png")).toBe("x".repeat(96) + ".png");
  const d = shelfHeaders("png", `ü "q" %0d;'(1).png`, 3)["content-disposition"]; expect(d).toBe(`inline; filename="_ _q_ _0d;'(1).png"; filename*=UTF-8''%C3%BC%20%22q%22%20%250d%3B%27%281%29.png`);
});
// ── 2: kinds ──
test("what may be shown: name and content have to agree", async () => {
  expect([["a.png", PNG], ["a.JPG", JPG], ["a.jpeg", JPG], ["a.webp", WEBP], ["a.pdf", PDF], ["a.txt", b("x")], ["a.log", b("\x1b[1mbold\x1b[0m\r\n")], ["README.md", b("<div align=center>\n\n# Title\n\n<script>1</script>")]].map(([f, x]: any) => kindOf(f, x))).toEqual(["png", "jpeg", "jpeg", "webp", "pdf", "text", "text", "markdown"]);
  const no: [string, Uint8Array][] = [["a.png", b(HTML)], ["a.png", JPG], ["a.jpg", b(HTML)], ["a.webp", b("RIFF\x24\0\0\0WAVEfmt ")], ["a.pdf", b(HTML)], ["a.pdf", b("\n" + "%PDF-1.7")], ["a.txt", PDF], ["a.txt", b(HTML)], ["a.md", b("\xef\xbb\xbf \n<!-- x --><HTML>")], ["a.txt", b("<svg onload=alert(1)>")], ["a.txt", b("<?xml version='1.0'?><svg/>")], ["a.md", b("<?php 1")], ["a.txt", b("#!/bin/sh\nrm x")],
    ["a.txt", ZIP], ["a.txt", b("a\0b")], ["a.txt", b("\xff\xfea\0")], ["a.txt", b("caf\xe9")], ["a.txt", b("")], ["a.html", b(HTML)], ["a.html", PNG], ["a.svg", b("<svg/>")], ["a.js", b("1")], ["a.sh", b("ls")], ["a.zip", ZIP], ["a.gif", b("GIF89a")], ["a.csv", b("1,2")], ["a.json", b("{}")], ["png", PNG], ["a.png.html", PNG], ["a.constructor", b("x")]];
  for (const [f, x] of no) expect([f, Buffer.from(x).toString("latin1").slice(0, 20), await why(() => kindOf(f, x))]).not.toEqual([f, Buffer.from(x).toString("latin1").slice(0, 20), "(accepted)"]);
  expect(await why(() => put("a.png", b(HTML)))).toContain("its content does not"); expect(readdirSync(dir)).toEqual([]);
});
test("each kind has one fixed type, and nothing in it may run; what another machine says is replaced by the same", () => {
  const all = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", pdf: "application/pdf", text: "text/plain; charset=utf-8", markdown: "text/plain; charset=utf-8" } as const;
  for (const k of Object.keys(all) as (keyof typeof all)[]) {
    const h: any = shelfHeaders(k, "a.x", 5), csp = h["content-security-policy"].split("; "); expect([h["content-type"], h["x-content-type-options"], h["cache-control"], h["cross-origin-resource-policy"]]).toEqual([all[k], "nosniff", "no-store", "same-origin"]); expect(csp).toContain("sandbox"); expect(csp).toContain("default-src 'none'");
    expect(relayedHeaders(new Headers(h), 5)).toEqual(h);
  }
  expect(shelfHeaders("pdf", "a.pdf", 1)["content-disposition"]).toStartWith("attachment;");
  const bare = relayedHeaders(new Headers({ "content-type": "image/png", "content-security-policy": "script-src *", "content-disposition": 'inline; filename="a"; x=1, text' }), 7)!; expect(bare["content-security-policy"]).toContain("sandbox"); expect(bare["content-disposition"]).toBe("attachment"); expect(bare["x-content-type-options"]).toBe("nosniff");
  for (const type of ["text/html", "image/svg+xml", "text/html; charset=utf-8", "application/javascript", ""]) expect(relayedHeaders(new Headers({ "content-type": type }), 1)).toBeNull();
});
// ── 5: limits, storing, expiry ──
test("kept as handed over, in a folder and files of ours alone; the source does not matter afterwards", async () => {
  const src = b("first"), x = await put("a.txt", src); src.fill(0); const r = shelf.find(x.id)!; expect("snap" in r && Buffer.from(r.bytes()).toString()).toBe("first");
  expect(statSync(dir).mode & 0o777).toBe(0o700); expect(readdirSync(dir)).toEqual([`${x.id}.shelf`]); expect(statSync(join(dir, `${x.id}.shelf`)).mode & 0o777).toBe(0o600); expect(x.id).toMatch(/^[0-9a-f]{32}$/); expect(state(x.id, fresh())).toBe("there");
  for (const bad of ["../" + x.id, x.id + "/", x.id.toUpperCase() + "0", "", "constructor"]) expect(shelf.find(bad)).toBeNull();
});
test("hours: a day without a word, seven at most, anything else is refused", async () => {
  expect([undefined, "", "0.5", 168].map(hoursOf)).toEqual([24, 24, 0.5, 168]); for (const x of ["0", "-1", "169", "x", "none", "Infinity", "NaN"]) expect([x, await why(() => hoursOf(x))]).not.toEqual([x, "(accepted)"]);
  expect((await put()).until - now).toBe(24 * HOUR); expect(await why(() => put("a.txt", b("x"), 169))).toContain("7 days");
});
test("expired is decided when it is read, not when somebody tidies; the bytes go, the note has no name", async () => {
  const x = await put("private plan.txt", b("x"), 1); now += HOUR - 1; expect(state(x.id)).toBe("there"); now += 1; expect(state(x.id)).toBe("expired"); expect(readdirSync(dir)).toEqual([`${x.id}.gone`]); expect(readFileSync(join(dir, `${x.id}.gone`), "utf8")).not.toContain("private"); expect(state(x.id, fresh())).toBe("expired");
});
test("taken back before its time: with the key of this one file, which is kept as a hash only; the user needs none", async () => {
  const x = await put(), y = await put(); expect(x.key).toMatch(/^[0-9a-f]{32}$/); for (const k of ["", S, x.id, y.key, x.back, x.key.slice(1)]) expect([k, await why(() => shelf.takeBack(x.id, k))]).toEqual([k, expect.stringContaining("not the key")]); expect(state(x.id)).toBe("there");
  expect(readdirSync(dir).some((f) => readFileSync(join(dir, f), "latin1").includes(x.key))).toBe(false); expect(shelf.takeBack(y.id, null).why).toBe("taken back"); expect(shelf.takeBack(x.id, x.key).why).toBe("taken back"); expect(state(x.id)).toBe("taken back"); expect(existsSync(join(dir, `${x.id}.shelf`))).toBe(false); expect(await why(() => shelf.takeBack(x.id, x.key))).toContain("already"); expect(await why(() => shelf.takeBack("ab".repeat(16), x.key))).toContain("no such file");
});
test("what a session has shown is on record for it alone, in order, also after a start again and when it is over", async () => {
  const before = shelf.rev, x = await put("a.txt", b("x"), 1); now += 1000; const y = await put("b.txt", b("x"), 5), z = await put("c.txt", b("x"), 5, OTHER); expect(shelf.rev).toBeGreaterThan(before); const both = [{ id: x.id, at: now - 1000 }, { id: y.id, at: now }]; expect(shelf.of(S)).toEqual(both); expect(shelf.of(OTHER).map((i) => i.id)).toEqual([z.id]); expect(shelf.of("constructor")).toEqual([]);
  now += 2 * HOUR; shelf.sweep(); shelf.takeBack(y.id, null); expect(shelf.of(S)).toEqual(both); expect(fresh().of(S)).toEqual(both); dir = join(T, "never"); expect(fresh().of(S)).toEqual([]); expect(existsSync(dir)).toBe(false);
});
// ── who runs the command ──
test("the agent nearest above the command decides; a shell, a name that only contains the word, or a folder called after it are none", () => {
  const ps = (...l: [number, number, string][]) => procsOf(l.map((x) => x.join(" ")).join("\n")), up: [number, number, string][] = [[1, 0, "/sbin/launchd"], [10, 1, "/opt/x/bin/codex"], [20, 10, "/bin/zsh"], [30, 20, "claude bg-spare"], [40, 30, "/Users/alex/.claude/helper"], [50, 40, "bun"]];
  expect(nearestAgent(50, ps(...up))).toEqual({ agent: "claude", pid: 30 }); expect(nearestAgent(50, ps(...up, [45, 40, "/opt/my tools/codex"], [50, 45, "bun"]))).toEqual({ agent: "codex", pid: 45 }); expect(nearestAgent(30, ps(...up))).toEqual({ agent: "codex", pid: 10 }); expect(nearestAgent(10, ps(...up))).toBeNull(); expect(nearestAgent(99, ps(...up))).toBeNull(); expect(nearestAgent(3, ps([2, 3, "a"], [3, 2, "b"]))).toBeNull();
  const box = { CODEX_THREAD_ID: S, CODEX_SANDBOX: "seatbelt", CODEX_SANDBOX_NETWORK_DISABLED: "1", CLAUDE_CODE_SESSION_ID: OTHER }; expect(inCodex(50, ps(...up), box)).toBe(false);       // a Claude Code that Codex started: what it inherited says nothing
  expect(inCodex(20, ps(...up), box)).toBe(true); expect(inCodex(50, null, box)).toBe(true); expect(inCodex(50, null, { ...box, SANDBOX_RUNTIME: "1" })).toBe(false); expect(inCodex(50, null, { ...box, CODEX_SANDBOX_NETWORK_DISABLED: undefined })).toBe(false); expect(inCodex(20, ps(...up), { ...box, CODEX_THREAD_ID: "" })).toBe(false); expect(inCodex(10, ps(...up), box)).toBe(false);
});
test("the session of a Claude Code process is read from its own file, and that of a Codex sub-agent names who started it", () => {
  const c = join(T, "conf-a"), d = join(T, "conf-b"); for (const x of [c, d]) mkdirSync(join(x, "sessions"), { recursive: true }); writeFileSync(join(c, "sessions/7.json"), JSON.stringify({ pid: 7, sessionId: S })); writeFileSync(join(c, "sessions/8.json"), JSON.stringify({ pid: 9, sessionId: S })); expect([7, 8, 9].map((p) => claudeSession(p, [c, d]))).toEqual([S, "", ""]); writeFileSync(join(d, "sessions/7.json"), JSON.stringify({ pid: 7, sessionId: OTHER })); expect(claudeSession(7, [c, d])).toBe("");
  const head = (more: object) => codexMeta(JSON.stringify({ type: "session_meta", payload: { id: S, parent_thread_id: OTHER, originator: "codex-tui", ...more } })); expect(head({ source: { subagent: {} }, thread_source: "subagent" })).toMatchObject({ mine: false, parent: OTHER }); expect(head({ source: "cli" })!.parent).toBeUndefined();
});
test("10 MiB a file, 50 files, 100 MiB together; also for two that come at the same moment", async () => {
  expect(await why(() => shelf.put({ name: "a.txt", session: S, size: FILE_MAX + 1 }, async () => { throw new Error("must not be read"); }))).toContain("too large"); expect(await why(() => shelf.put({ name: "a.txt", session: S, size: NaN }, async () => b("x")))).toContain("size");
  for (let i = 0; i < COUNT_MAX - 1; i++) await put("a.txt", b("x")); const two = await Promise.all([why(() => put()), why(() => put())]); expect(two.filter((s) => s === "(accepted)").length).toBe(1); expect(two.find((s) => s !== "(accepted)")).toContain("50 files"); expect(readdirSync(dir).length).toBe(COUNT_MAX);
  dir = join(T, "sum"); shelf = fresh(); for (let i = 0; i < 8; i++) await put("a.txt", big(FILE_MAX)); const more = await Promise.all([1, 2, 3].map(() => why(() => put("a.txt", big(8 * MIB))))); expect(more.filter((s) => s === "(accepted)").length).toBe(2); expect(more.join()).toContain("100 MiB");
  expect(readdirSync(dir).reduce((s, f) => s + statSync(join(dir, f)).size, 0)).toBeLessThanOrEqual(TOTAL_MAX); now += 25 * HOUR; expect(await why(() => put("a.txt", big(8 * MIB)))).toBe("(accepted)");      // what has expired takes no room
}, 30_000);
test("a full disk: less than 5 GiB or 5% would stay free, counting what is on its way", async () => {
  free = FREE_MIN + MIB; total = 50 * GIB; expect(await why(() => put())).toBe("(accepted)"); expect(await why(() => put("a.txt", big(MIB)))).toContain("too little room"); free = FREE_MIN - 1; expect(await why(() => put())).toContain("too little room");
  free = 20 * GIB; total = 500 * GIB; expect(await why(() => put())).toContain("4.0%"); free = 26 * GIB; expect(await why(() => put())).toBe("(accepted)"); free = total = NaN; expect(await why(() => put())).toContain("too little room");
  free = FREE_MIN + 3 * MIB; total = 50 * GIB; const two = await Promise.all([1, 2].map(() => why(() => put("a.txt", big(2 * MIB))))); expect(two.filter((s) => s === "(accepted)").length).toBe(1);
  expect(await why(() => new Shelf(join(T, "real")).put({ name: "a.txt", session: S, size: 1 }, async () => b("x")))).toMatch(/accepted|too little room/);      // the real volume can be asked
});
test("there is no link before the file is whole: nothing is left of one that did not arrive, was not what it said, or could not be written", async () => {
  expect(await why(() => shelf.put({ name: "a.txt", session: S, size: 5 }, async () => b("four")))).toContain("did not arrive whole"); await expect(shelf.put({ name: "a.txt", session: S, size: 5 }, async () => { throw new Error("cut off"); })).rejects.toThrow("cut off"); expect(readdirSync(dir)).toEqual([]);
  let seen: string[] = []; await shelf.put({ name: "a.txt", session: S, size: 1 }, async () => { seen = readdirSync(dir); return b("x"); }); expect(seen).toEqual([]);
  await expect(shelf.put({ name: "a.txt", session: S, size: 1 }, async () => { chmodSync(dir, 0o500); return b("x"); })).rejects.toThrow(); chmodSync(dir, 0o700); expect(readdirSync(dir).length).toBe(1);
  free = 100 * GIB; for (let i = 0; i < COUNT_MAX - 1; i++) await put(); expect(readdirSync(dir).length).toBe(COUNT_MAX);      // …and none of the failures keeps its room
  await expect(readUpTo(new Response(big(20) as any).body as any, 19)).rejects.toThrow("too large"); expect((await readUpTo(new Response(big(20) as any).body as any, 20)).length).toBe(20);
});
test("tidying: what has expired and what a crash left, and nothing that is not ours", async () => {
  const old = await put("a.txt", b("x"), 1), kept = await put("b.txt", b("x"), 48), id = "ab".repeat(16), outside = join(T, "outside.txt"); writeFileSync(outside, "mine");
  writeFileSync(join(dir, `${id}.tmp`), "half"); for (const f of ["notes.txt", "x.shelf", `${id}.shelf.bak`, `${"AC".repeat(16)}.tmp`]) writeFileSync(join(dir, f), "not ours"); mkdirSync(join(dir, `${"cd".repeat(16)}.tmp`)); symlinkSync(outside, join(dir, `${"ef".repeat(16)}.tmp`)); writeFileSync(join(dir, `${id}.shelf`), "cannot be read"); utimesSync(join(dir, `${id}.shelf`), new Date(now), new Date(now));
  now += 2 * HOUR; fresh().sweep(); const left = readdirSync(dir).sort(); expect(left).toEqual([`${old.id}.gone`, `${kept.id}.shelf`, "notes.txt", "x.shelf", `${id}.shelf`, `${id}.shelf.bak`, `${"AC".repeat(16)}.tmp`, `${"cd".repeat(16)}.tmp`].sort()); expect(readFileSync(outside, "utf8")).toBe("mine");
  let during = false; await shelf.put({ name: "a.txt", session: S, size: 1 }, async () => { writeFileSync(join(dir, "x"), ""); shelf.sweep(); during = true; return b("x"); }); expect(during).toBe(true);
  utimesSync(join(dir, `${id}.shelf`), new Date(now - 8 * 24 * HOUR), new Date(now - 8 * 24 * HOUR)); shelf.sweep(); expect(existsSync(join(dir, `${id}.shelf`))).toBe(false);
});
test("a folder that is a link, or open to others, is not ours: nothing is written there, read or removed", async () => {
  const real = join(T, "elsewhere"); mkdirSync(real, { mode: 0o700 }); const f = `${"ab".repeat(16)}.tmp`; writeFileSync(join(real, f), "x"); dir = join(T, "linked"); symlinkSync(real, dir); shelf = fresh(); expect(await why(() => put())).toContain("not a folder of Quarterdeck alone"); expect(await why(() => shelf.sweep())).toContain("not a folder"); expect(readdirSync(real)).toEqual([f]);
  dir = join(T, "open"); mkdirSync(dir); chmodSync(dir, 0o755); shelf = fresh(); expect(await why(() => put())).toContain("not a folder of Quarterdeck alone");
});
test("a stored file that was exchanged for a link, or changed in size, is not handed out", async () => {
  const x = await put(), f = join(dir, `${x.id}.shelf`), copy = join(T, "copy"); writeFileSync(copy, readFileSync(f)); writeFileSync(f, readFileSync(f, "utf8") + "more"); expect(state(x.id)).toBe("none"); unlinkSync(f); symlinkSync(copy, f); expect(state(x.id)).toBe("none");
});
// ── the hand-over of a session without network ──
test("the hand-over takes one plain file at a time and removes it first; links, second names, large and old ones carry nothing", () => {
  const box = join(T, "box"), name = () => `${crypto.randomUUID()}.show`, lay = (data: Uint8Array | string, f = name()) => { writeFileSync(join(box, f), data, { mode: 0o600 }); return f; }; expect(takeHanded(box)).toBeNull(); expect(lstatSync(box).mode & 0o777).toBe(0o700);
  const f = lay(handOver({ op: "show", session: S, name: "a.txt", hours: "2" }, b("line\nline"))), got = takeHanded(box)!; expect(got.id + ".show").toBe(f); expect(got.handed).toMatchObject({ op: "show", session: S, name: "a.txt", hours: "2" }); expect(Buffer.from((got.handed as any).bytes).toString()).toBe("line\nline"); expect(readdirSync(box)).toEqual([]);
  const secret = join(T, "secret"); writeFileSync(secret, handOver({ op: "show", session: S, name: "s.txt" }, b("secret"))); symlinkSync(secret, join(box, name())); expect(takeHanded(box)).toBeNull(); expect(readdirSync(box)).toEqual([]); linkSync(secret, join(box, name())); expect(takeHanded(box)!.handed).toBeNull(); expect(existsSync(secret)).toBe(true);
  lay(handOver({ op: "show", session: S, name: "a.txt" }, big(FILE_MAX + 5000))); expect(takeHanded(box)!.handed).toBeNull(); lay(handOver({ op: "show", session: S, name: "a.txt" }, big(FILE_MAX))); expect((takeHanded(box)!.handed as any).bytes.length).toBe(FILE_MAX); for (const x of ["", "{}", "no json\nx", '{"op":"note","session":"x"}\n', '{"op":"show","session":1,"name":"a"}\n']) { lay(x); expect(takeHanded(box)!.handed).toBeNull(); } lay(handOver({ op: "unshow", id: "a", key: "k" })); expect(takeHanded(box)!.handed).toEqual({ op: "unshow", id: "a", key: "k" }); lay(handOver({ op: "unshow", id: "a", session: S })); expect(takeHanded(box)!.handed).toBeNull(); lay("null\n"); expect(takeHanded(box)!.handed).toBeNull();
  const late = lay(handOver({ op: "show", session: S, name: "a.txt" }, b("x"))); expect(takeHanded(box, Date.now() + 6 * 60_000)).toBeNull(); expect(existsSync(join(box, late))).toBe(false); lay("x", "other.show"); lay("x", `${crypto.randomUUID()}.ask`); expect(takeHanded(box, Date.now() + 6 * 60_000)).toBeNull(); expect(readdirSync(box).length).toBe(2);
});
// ── 6: the card ──
const HERE = "https://desk.example.ts.net/#/job/1a";
test("where a card stands: the address of a file, whole, once", () => {
  const id = "0123456789abcdef".repeat(2), no = "f".repeat(32); expect(shelfIds(`Link: /api/shelf/${id}\nhttps://desk.example.ts.net/n/gpu/api/shelf/${no}) again /api/shelf/${id}`, HERE)).toEqual([id, no]); for (const s of [id, `/api/shelf/${id}0`, `/api/shelf/${id.slice(1)}`, `/api/shelf/${id}/info`, `/api/shelves/${id}`, "", null]) expect(shelfIds(s as any, HERE)).toEqual([]);
  for (const s of [`https://docs.example.com/api/shelf/${id}`, `https://docs.example.com/x/api/shelf/${id}`, `http://desk.example.ts.net/api/shelf/${id}`, `docs.example.com/api/shelf/${id}`, `https://desk.example.ts.net/x/api/shelf/${id}`]) expect([s, shelfIds(s, HERE)]).toEqual([s, []]); expect(shelfIds(`(/n/gpu/api/shelf/${id})`, HERE)).toEqual([id]);
  for (const h of [`/api/shelf/${id}`, `/n/gpu/api/shelf/${id}?x`, `https://desk.example.ts.net/api/shelf/${id}`]) expect([h, isShelfLink(h, HERE)]).toEqual([h, true]); for (const h of ["https://docs.example.com/api/shelf/usage", `https://docs.example.com/n/gpu/api/shelf/${id}`, "https://desk.example.ts.net:8443/api/shelf/1", "https://desk.example.ts.net/docs/api/shelf/1", "//docs.example.com/api/shelf/1", "/api/shelves", "https://[", "/api/report-picture?file=1", "https://example.com/?u=/api/shelf/1", "#/api", null]) expect([h, isShelfLink(h as any, HERE)]).toEqual([h, false]);
  expect([59_999, 60_000, HOUR - 1, HOUR, 47.9 * HOUR, 48 * HOUR, 167 * HOUR].map(leftOf)).toEqual([["less than a minute", {}], ["{n} min", { n: 1 }], ["{n} min", { n: 59 }], ["{n} h", { n: 1 }], ["{n} h", { n: 47 }], ["{n} days", { n: 2 }], ["{n} days", { n: 6 }]]);
  const zh = readFileSync(join(import.meta.dir, "../public/i18n.js"), "utf8"); for (const k of ["less than a minute", "{n} min", "{n} h", "{n} days"]) expect(zh).toContain(`"${k}": "`);
});
test("the service worker keeps the page's own files, never a file that is shown", () => {
  const re = new Function("return " + /const isShell = (.*);/.exec(readFileSync(join(import.meta.dir, "../public/sw.js"), "utf8"))![1].replaceAll("self.location.origin", '"https://desk.example.ts.net"'))(), is = (p: string) => re(new URL(p, "https://desk.example.ts.net"));
  expect(is("/shelf.js")).toBe(true); for (const p of ["/api/shelf/" + "a".repeat(32), "/n/gpu/api/shelf/" + "a".repeat(32), "/api/shelf/" + "a".repeat(32) + "/info"]) expect(is(p)).toBe(false);
});
