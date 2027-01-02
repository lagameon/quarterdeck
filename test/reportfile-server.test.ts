// A report's files through real servers: a hub and a second machine with invented home folders, each with a project and a report of its own.
import { afterAll, beforeAll, expect } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-reportfile-server-"))), SELF = "cccccccc-0000-4000-8000-000000000001", OWNER = "alex@example.com";
type M = { dir: string; conf: string; work: string; port: number; server?: ReturnType<typeof Bun.spawn> }; const mk = (n: string): M => ({ dir: join(T, n), conf: join(T, n, "conf"), work: join(T, n, "work"), port: 0 }), hub = mk("hub"), far = mk("far");
const url = (m: M, p: string) => `http://127.0.0.1:${m.port}${p}`, until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"), HTML = "<!doctype html><script>fetch('/api/stop')</script>";
const FILES = ["pic.png", "fake.png", "src/a b.ts", "page.html", "gone.txt", "link.txt", "../secret.txt", "", "doc.pdf", "long.csv", "old.png"], PIC = 0, FAKE = 1, CODE = 2, PAGE = 3, GONE = 4, LINK = 5, OUT = 6, LONG = 9, OLD = 10;
// a machine that answers what it likes
const SAID = { type: "text/html", body: HTML as string | Uint8Array, status: 200, headers: {} as Record<string, string> }; let asked: string[] = [];
const odd = canListen ? Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => { const u = new URL(r.url); if (!u.pathname.startsWith("/api/report-file")) return Response.json({ jobs: [] }); asked.push(r.method + " " + u.pathname + u.search); return new Response(SAID.body as any, { status: SAID.status, headers: { "content-type": SAID.type, ...SAID.headers } }); } }) : (null as any);
beforeAll(async () => {
  if (!canListen) return; writeFileSync(join(T, "secret.txt"), "SECRET");
  for (const m of [hub, far]) {
    const bin = join(m.dir, "home/.local/bin"); for (const d of [join(m.conf, "reports/p1"), bin, join(m.dir, "home/.claude/jobs"), join(m.dir, "home/.claude/projects/p"), join(m.work, "src"), join(m.dir, "root"), join(m.dir, "another")]) mkdirSync(d, { recursive: true });
    for (const f of ["claude", "tmux", "codex"]) writeFileSync(join(bin, f), "#!/bin/sh\n[ \"$1\" = agents ] && echo '[]'\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(m.work, "pic.png"), PNG); writeFileSync(join(m.work, "fake.png"), HTML); writeFileSync(join(m.dir, "root/old.png"), PNG); writeFileSync(join(m.dir, "another/pic.png"), PNG); writeFileSync(join(m.dir, "another/long.csv"), "SECRET"); writeFileSync(join(m.work, "src/a b.ts"), `const here = "${m === hub ? "hub" : "far"}";\n`); writeFileSync(join(m.work, "page.html"), HTML); writeFileSync(join(m.dir, "secret.txt"), "SECRET"); symlinkSync(join(m.dir, "secret.txt"), join(m.work, "link.txt")); writeFileSync(join(m.work, "doc.pdf"), "%PDF-1.7\n1"); writeFileSync(join(m.work, "long.csv"), "a;b\n".repeat(2000));
    const r = { project: "p1", thread: "x", agent: "claude", at: 1, state: "idle", text: "t", msg: "", files: FILES, dir: m.work, root: join(m.dir, "root"), block: null, delivery: { state: "delivered", tries: 1 } };
    writeFileSync(join(m.conf, "reports/p1/1.json"), JSON.stringify({ ...r, n: 1, node: "" })); writeFileSync(join(m.conf, "reports/p1/2.json"), JSON.stringify({ ...r, n: 2, node: "elsewhere" }));
    writeFileSync(join(m.conf, "projects.json"), JSON.stringify({ projects: [{ id: "p1", name: "p1", instructions: "", roots: [{ node: "", cwd: m.work }], maxThreads: 4, mode: "auto", coordinator: null, notes: [], created: 1, threads: [] }] }));
    const id = (m === hub ? "a" : "b").repeat(32), snap = { id, name: "a.txt", kind: "text", size: 1, session: SELF, at: Date.now(), until: Date.now() + 3600_000, back: "0".repeat(64) }; mkdirSync(join(m.conf, "shelf"), { mode: 0o700 }); writeFileSync(join(m.conf, "shelf", id + ".shelf"), JSON.stringify(snap) + "\nx"); const over = "c".repeat(32); writeFileSync(join(m.conf, "shelf", over + ".shelf"), JSON.stringify({ ...snap, id: over, until: Date.now() - 1 }) + "\nx");
    const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); m.port = free.port!; free.stop(true);
  }
  for (const m of [hub, far]) {
    writeFileSync(join(m.conf, "config.json"), JSON.stringify({ owner: OWNER, port: m.port, bindTailscale: false, claude: join(m.dir, "home/.local/bin/claude"), codex: join(m.dir, "home/.local/bin/codex"), tailscale: "/usr/bin/false", lang: "en", ...(m === hub ? { nodes: [{ id: "far", label: "Far", url: `http://127.0.0.1:${far.port}` }, { id: "odd", label: "Odd", url: `http://127.0.0.1:${odd.port}` }] } : {}) }));
    const out = Bun.file(join(m.dir, "log")); m.server = Bun.spawn([process.execPath, join(import.meta.dir, "../server.ts")], { env: { PATH: process.env.PATH || "", HOME: join(m.dir, "home"), QUARTERDECK_PORT: String(m.port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: m.conf, QUARTERDECK_DATA_DIR: m.conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: join(m.dir, "box"), QUARTERDECK_TEST_SPEED: "4" }, stdout: out, stderr: out });
  }
  for (const m of [hub, far]) if (!(await until(() => fetch(url(m, "/api/hello")).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + readFileSync(join(m.dir, "log"), "utf8"));
}, 30_000);
afterAll(async () => { odd?.stop(true); for (const m of [hub, far]) { m.server?.kill(); await m.server?.exited; } rmSync(T, { recursive: true, force: true }); });
const WAYS = ["", "/n/far"], at = (i: number | string, via = "", n = 1) => url(hub, `${via}/api/report-file?project=p1&n=${n}&file=${i}`);
const LOCKED = (h: Headers) => [h.get("x-content-type-options"), h.get("cache-control"), h.get("content-security-policy")?.split("; ").includes("sandbox"), h.get("content-security-policy")?.includes("default-src 'none'"), h.get("cross-origin-resource-policy"), h.get("etag"), h.get("content-encoding")], GOOD = ["nosniff", "no-store", true, true, "same-origin", null, null];

portTest("a file is opened by its place in the report, here and on another machine, with a fixed type and locked headers; text is plain text", async () => {
  for (const via of WAYS) {
    const list = (await (await fetch(url(hub, `${via}/api/report-files?project=p1&n=1`))).json()) as any; expect([via, list]).toEqual([via, { show: [PIC, FAKE, CODE, GONE, LINK, 8, LONG, OLD] }]);
    for (const [i, type] of [[PIC, "image/png"], [CODE, "text/plain; charset=utf-8"], [8, "application/pdf"], [LONG, "text/plain; charset=utf-8"]] as const) { const r = await fetch(at(i, via), { headers: { "accept-encoding": "gzip" } }); expect([via, i, r.status, r.headers.get("content-type"), LOCKED(r.headers)]).toEqual([via, i, 200, type, GOOD]); }
    const r = await fetch(at(CODE, via)); expect(await r.text()).toBe(`const here = "${via ? "far" : "hub"}";\n`); expect(r.headers.get("content-disposition")).toBe("inline; filename=\"a b.ts\"; filename*=UTF-8''a%20b.ts");
  }
}, 20_000);
portTest("a web page that is called a picture is not handed out, here or through the hub; nor is one under its own name", async () => {
  for (const via of WAYS) for (const i of [FAKE, PAGE]) { const r = await fetch(at(i, via)), body = await r.text(); expect([via, i, r.status, r.headers.get("content-type")?.split(";")[0], JSON.parse(body).refused]).toEqual([via, i, 415, "application/json", "kind"]); expect(body).not.toContain("<script"); }
});
portTest("a place outside the list, no place, or a path instead of one: nothing; and no record leads out of the folder", async () => {
  for (const via of WAYS) {
    for (const i of ["11", "99999", "-1", "1.5", "0x0", "", "length", "pic.png", "../secret.txt", encodeURIComponent(join(hub.dir, "secret.txt")), "0&path=/etc/hosts&file=77"]) { const r = await fetch(at(i, via)), b = await r.text(); if (i.startsWith("0&")) { expect([via, i, r.headers.get("content-type")]).toEqual([via, i, "image/png"]); continue; } expect([via, i, r.status]).toEqual([via, i, 404]); expect(b).not.toContain("SECRET"); }
    for (const i of [LINK, OUT, 7]) { const r = await fetch(at(i, via)), b = await r.text(); expect([via, i, r.status]).toEqual([via, i, 415]); expect(b).not.toContain("SECRET"); } expect(((await (await fetch(at(GONE, via))).json()) as any).refused).toBe("gone");
    for (const q of ["project=p2&n=1&file=0", "project=p1&n=9&file=0", "project=../p1&n=1&file=0", "file=0"]) expect([q, (await fetch(url(hub, `${via}/api/report-file?${q}`))).status]).toEqual([q, 404]);
    expect((await fetch(at(PIC, via, 2))).status).toBe(404); expect(await (await fetch(url(hub, `${via}/api/report-files?project=p1&n=2`))).json()).toEqual({ show: [] });      // made on a third machine: a file of that name here is another one
  }
});
portTest("only for those who may use this Quarterdeck, and for no other site; only reading", async () => {
  for (const via of WAYS) for (const p of [at(PIC, via), url(hub, `${via}/api/report-files?project=p1&n=1`)]) {
    const st = (h: Record<string, string>, method = "GET") => fetch(p, { headers: h, method }).then((r) => r.status); expect(await st({ "sec-fetch-site": "same-origin" })).toBe(200);
    for (const h of [{ "x-forwarded-for": "100.64.0.9" }, { "x-forwarded-for": "100.64.0.9", "tailscale-user-login": "mallory@example.com" }, { host: "evil.example.com" }, { "sec-fetch-site": "cross-site", "sec-fetch-dest": "image" }, { "sec-fetch-site": "same-site", "sec-fetch-dest": "iframe" }, { "sec-fetch-site": "cross-site", "sec-fetch-dest": "document" }] as Record<string, string>[]) expect([p, h, await st(h)]).toEqual([p, h, 403]);
    if (p.includes("report-file?")) expect([p, await st({ origin: url(hub, "") }, "POST")]).toEqual([p, 405]);
  }
});
portTest("what another machine sends is not trusted: its type, its headers, its size; and it is told the report and the place only", async () => {
  const get = async () => { const r = await fetch(at(0, "/n/odd"), { redirect: "manual" }); return { r, s: [r.status, r.headers.get("content-type")?.split(";")[0]] }; }, say = (type: string, body: string | Uint8Array, more = {}) => Object.assign(SAID, { type, body, status: 200, headers: {}, ...more });
  say("text/html", HTML); expect((await get()).s).toEqual([502, "application/json"]); say("image/svg+xml", "<svg/>"); expect((await get()).s[0]).toBe(502); say("text/html", "", { status: 302, headers: { location: "https://evil.example.com/" } }); expect((await get()).s[0]).toBe(502); say("image/png", new Uint8Array(10 * 1024 ** 2 + 1)); expect((await get()).s[0]).toBe(502);
  say("image/png", HTML); expect((await get()).s).toEqual([502, "application/json"]);      // review: a page that it calls a picture
  say("image/png", PNG, { headers: { "content-security-policy": "script-src *", "set-cookie": "a=1", "content-disposition": "inline; filename=x.html\"" } }); const { r } = await get(); expect([r.status, r.headers.get("content-type"), LOCKED(r.headers), r.headers.get("set-cookie"), r.headers.get("content-disposition")]).toEqual([200, "image/png", GOOD, null, "attachment"]);
  asked = []; await fetch(at(0, "/n/odd") + "&path=/etc/hosts"); expect(asked).toEqual(["GET /api/report-file?project=p1&n=1&file=0"]);
});
portTest("the listing says which sessions have files to look at, for each machine its own; an expired one is not among them", async () => {
  expect(((await (await fetch(url(hub, "/api/sessions"))).json()) as any).shelf).toEqual({ [SELF]: ["a".repeat(32)] }); expect(await until(async () => ((await (await fetch(url(hub, "/api/fleet"))).json()) as any).nodes.find((n: any) => n.id === "far").data?.shelf?.[SELF]?.[0] === "b".repeat(32))).toBe(true);
});
portTest("review: the small picture and the file come from one place: one that is gone from the working copy is gone in both", async () => {
  for (const via of WAYS) for (const p of ["report-file", "report-picture"]) expect([via, p, (await fetch(url(hub, `${via}/api/${p}?project=p1&n=1&file=${OLD}`))).status]).toEqual([via, p, 404]);
});
portTest("review: the working folder has become a link to another one: none of that one's files, here or through the hub", async () => {
  const both = async (via: string) => Promise.all([at(LONG, via), at(PIC, via), at(PIC, via).replace("report-file", "report-picture")].map(async (u) => { const r = await fetch(u); return [r.status, (await r.text()).includes("SECRET")]; }));
  for (const [m, via] of [[hub, ""], [far, "/n/far"]] as const) { renameSync(m.work, m.work + "-moved"); symlinkSync(join(m.dir, "another"), m.work); try { expect([via, await both(via)]).toEqual([via, [[415, false], [415, false], [404, false]]]); } finally { rmSync(m.work); renameSync(m.work + "-moved", m.work); } expect((await both(via)).map((x) => x[0])).toEqual([200, 200, 200]); }
});
