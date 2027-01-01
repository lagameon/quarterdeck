// The shelf through real servers: a hub and a second machine with invented home folders, and `scripts/qd` as a session runs it, with and without a network.
import { afterAll, beforeAll, expect } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handOver } from "../lib/shelfbox";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-shelf-server-"))), QD = join(import.meta.dir, "../scripts/qd"), GIB = 1024 ** 3;
type M = { dir: string; conf: string; port: number; box: string; server?: ReturnType<typeof Bun.spawn> }; const mk = (n: string): M => ({ dir: join(T, n), conf: join(T, n, "conf"), port: 0, box: join(T, n, "box") }), hub = mk("hub"), far = mk("far"), full = mk("full");
const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002", CX = "01a2b3c4-0000-7000-8000-00000000c0de", OWNER = "alex@example.com", files = join(T, "work");
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } }, until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const url = (m: M, p: string) => `http://127.0.0.1:${m.port}${p}`, log = (m: M) => read(join(m.dir, "log")), shelf = (m: M) => { try { return readdirSync(join(m.conf, "shelf")); } catch { return []; } };
/** `qd` in a command of a session: what its agent leaves in the environment. */
const qd = async (m: M, who: Record<string, string>, ...a: string[]) => { const x = Bun.spawn([process.execPath, QD, "--port", String(m.port), ...a], { cwd: files, env: { PATH: process.env.PATH || "", HOME: join(T, "nobody"), QUARTERDECK_TEST_SPEED: "10", ...who }, stdout: "pipe", stderr: "pipe" }), out = (await new Response(x.stdout).text()).trim(); return { out, code: await x.exited, id: /\/api\/shelf\/([0-9a-f]{32})/.exec(out)?.[1] || "" }; };
const claude = (id: string) => ({ CLAUDE_CODE_SESSION_ID: id }), codex = { CODEX_THREAD_ID: CX }, sandboxed = (m: M, ...a: string[]) => qd({ ...m, port: 1 }, { ...codex, CODEX_SANDBOX: "seatbelt", QUARTERDECK_BOX: m.box }, ...a);      // nothing listens on port 1: as in Codex's sandbox
const info = async (m: M, id: string, session: string, via = "") => { const r = await fetch(url(m, `${via}/api/shelf/${id}/info?session=${session}`)); return { status: r.status, d: (await r.json()) as any }; };
const boot = async (m: M, disk = `${100 * GIB}:${500 * GIB}`) => {
  const out = Bun.file(join(m.dir, "log")); m.server = Bun.spawn([process.execPath, join(import.meta.dir, "../server.ts")], { env: { PATH: process.env.PATH || "", HOME: join(m.dir, "home"), QUARTERDECK_PORT: String(m.port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: m.conf, QUARTERDECK_DATA_DIR: m.conf, QUARTERDECK_BOX: m.box, QUARTERDECK_TEST_SPEED: "4", QUARTERDECK_TEST_DISK: disk }, stdout: out, stderr: out });
  if (!(await until(() => fetch(url(m, "/api/hello")).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + log(m));
};
// a machine that is no Quarterdeck of ours: it answers what it likes
const SAID: { type: string; body: string | Uint8Array; status?: number; headers?: Record<string, string> } = { type: "text/html", body: "<script>1</script>" }; let asked = 0, hold = 0;
const odd = canListen ? Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (r) => { if (!new URL(r.url).pathname.startsWith("/api/shelf")) return Response.json({ jobs: [] }); asked++; if (hold) await Bun.sleep(hold); return new Response(SAID.body as any, { status: SAID.status || 200, headers: { "content-type": SAID.type, ...SAID.headers } }); } }) : (null as any);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
beforeAll(async () => {
  if (!canListen) return; mkdirSync(files);
  for (const m of [hub, far, full]) {
    const home = join(m.dir, "home"), bin = join(home, ".local/bin"), day = join(home, ".codex/sessions/2027/01/01"); for (const d of [m.conf, bin, join(home, ".claude/jobs"), join(home, ".claude/projects/p"), day]) mkdirSync(d, { recursive: true });
    for (const id of [A, B]) writeFileSync(join(home, ".claude/projects/p", `${id}.jsonl`), JSON.stringify({ type: "user", uuid: "u1", sessionId: id, cwd: files, timestamp: "2027-01-01T10:00:00.000Z", message: { role: "user", content: "hello" } }) + "\n");
    writeFileSync(join(day, `rollout-2027-01-01T10-00-00-${CX}.jsonl`), JSON.stringify({ timestamp: "2027-01-01T10:00:00.000Z", type: "session_meta", payload: { id: CX, cwd: files, originator: "codex-tui", source: "cli", cli_version: "0.180.0" } }) + "\n");
    for (const f of ["claude", "tmux", "codex"]) writeFileSync(join(bin, f), "#!/bin/sh\n[ \"$1\" = agents ] && echo '[]'\nexit 0\n", { mode: 0o755 }); const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); m.port = free.port!; free.stop(true);
  }
  for (const m of [hub, far, full]) writeFileSync(join(m.conf, "config.json"), JSON.stringify({ owner: OWNER, port: m.port, bindTailscale: false, claude: join(m.dir, "home/.local/bin/claude"), codex: join(m.dir, "home/.local/bin/codex"), tailscale: "/usr/bin/false", lang: "en", ...(m === hub ? { nodes: [{ id: "far", label: "Far", url: `http://127.0.0.1:${far.port}` }, { id: "odd", label: "Odd", url: `http://127.0.0.1:${odd.port}` }] } : {}) }));
  await Promise.all([boot(hub), boot(far), boot(full, `${16 * GIB}:${460 * GIB}`)]);
}, 30_000);
afterAll(async () => { odd?.stop(true); for (const m of [hub, far, full]) { m.server?.kill(); await m.server?.exited; } rmSync(T, { recursive: true, force: true }); });
const lay = (name: string, what: string | Uint8Array) => { writeFileSync(join(files, name), what); return name; };
const LOCKED = (h: Headers) => [h.get("x-content-type-options"), h.get("cache-control"), h.get("content-security-policy")?.split("; ").includes("sandbox"), h.get("content-security-policy")?.includes("default-src 'none'"), h.get("cross-origin-resource-policy"), h.get("etag"), h.get("content-encoding")], GOOD = ["nosniff", "no-store", true, true, "same-origin", null, null];

portTest("a session shows a file: what is opened is what it was then, also when the file is changed and deleted; on this machine and through the hub", async () => {
  for (const [m, via] of [[hub, ""], [far, "/n/far"]] as const) {
    const f = lay("price list.md", "# Prices\n\n" + "one line\n".repeat(400)), x = await qd(m, claude(A), "show", f, "--hours", "3"); expect([x.code, x.out]).toEqual([0, expect.stringContaining("Shown: price list.md, until ")]); expect(x.out).toContain(`qd unshow ${x.id}`);
    writeFileSync(join(files, f), "changed"); rmSync(join(files, f)); const r = await fetch(url(hub, `${via}/api/shelf/${x.id}`), { headers: { "accept-encoding": "gzip" } }); expect(r.status).toBe(200); expect(r.headers.get("content-type")).toBe("text/plain; charset=utf-8"); expect(LOCKED(r.headers)).toEqual(GOOD); expect(r.headers.get("content-disposition")).toBe("inline; filename=\"price list.md\"; filename*=UTF-8''price%20list.md"); expect(await r.text()).toBe("# Prices\n\n" + "one line\n".repeat(400));
    const i = await info(hub, x.id, A, via); expect(i.d).toMatchObject({ name: "price list.md", kind: "markdown", size: 3610 }); expect(i.d.left).toBeGreaterThan(2.9 * 3600_000); expect(i.d.left).toBeLessThanOrEqual(3 * 3600_000);
  }
}, 30_000);
portTest("folders, links, other kinds and a page that calls itself a picture are refused, with the reason; the server takes a name, never a path", async () => {
  const before = shelf(hub).length; lay("real.txt", "x"); symlinkSync(join(files, "real.txt"), join(files, "link.txt")); lay("fake.png", "<!doctype html><script>fetch('/api/stop')</script>"); lay("page.html", "<html>"); lay("draw.svg", "<svg/>");
  for (const [f, why] of [[".", "folder"], ["link.txt", "link"], ["fake.png", "its content does not"], ["page.html", "ends in .html"], ["draw.svg", "ends in .svg"], ["missing.txt", "no such file"]] as const) { const x = await qd(hub, claude(A), "show", f); expect([f, x.code, x.out]).toEqual([f, 1, expect.stringContaining(why)]); expect(x.out).toStartWith("NOT done"); }
  for (const name of ["/etc/hosts.txt", "../conf/config.txt", join(files, "real.txt")]) { const r = await fetch(url(hub, `/api/shelf?${new URLSearchParams({ session: A, name })}`), { method: "POST", body: "x" }); expect([name, r.status]).toEqual([name, 400]); }
  expect((await qd(hub, claude(A), "show", "real.txt", "--hours", "200")).out).toContain("7 days"); expect((await qd(hub, claude(A), "show", "real.txt", "fake.png")).out).toContain("exactly one"); expect(shelf(hub).length).toBe(before);
}, 30_000);
portTest("who may read: those who may use this Quarterdeck. The address alone allows nothing, and no other site gets it", async () => {
  const mine = await qd(hub, claude(A), "show", lay("a.txt", "x")), there = await qd(far, claude(A), "show", "a.txt"); const at = (p: string, h: Record<string, string>) => fetch(url(hub, p), { headers: h }).then((r) => r.status);
  for (const p of [`/api/shelf/${mine.id}`, `/api/shelf/${mine.id}/info?session=${A}`, `/n/far/api/shelf/${there.id}`]) {
    expect([p, await at(p, {})]).toEqual([p, 200]); expect(await at(p, { "sec-fetch-site": "same-origin" })).toBe(200);
    expect(await at(p, { "x-forwarded-for": "100.64.0.9" })).toBe(403); expect(await at(p, { "x-forwarded-for": "100.64.0.9", "tailscale-user-login": "mallory@example.com" })).toBe(403); expect(await at(p, { host: "evil.example.com" })).toBe(403);
    for (const site of ["cross-site", "same-site"]) for (const dest of ["image", "document", "iframe"]) expect([p, site, dest, await at(p, { "sec-fetch-site": site, "sec-fetch-dest": dest })]).toEqual([p, site, dest, 403]);
  }
  const keep = (h: Record<string, string>, via = "") => fetch(url(hub, `${via}/api/shelf?session=${A}&name=a.txt`), { method: "POST", body: "x", headers: h }).then((r) => r.status), n = [shelf(hub).length, shelf(far).length];
  expect(await keep({ "x-forwarded-for": "127.0.0.1", "tailscale-user-login": OWNER })).toBe(403); expect(await keep({ origin: "https://evil.example.com" })).toBe(403); expect(await keep({ "sec-fetch-site": "cross-site" })).toBe(403); expect(await keep({}, "/n/far")).toBe(405);      // the page, another site, another machine: none of them puts anything there
  expect((await fetch(url(hub, `/n/far/api/shelf/${there.id}?session=${A}`), { method: "DELETE" })).status).toBe(405); expect((await fetch(url(hub, `/api/shelf/${mine.id}?session=${A}`), { method: "DELETE", headers: { "x-forwarded-for": "127.0.0.1", "tailscale-user-login": OWNER } })).status).toBe(403); expect([shelf(hub).length, shelf(far).length]).toEqual(n);
}, 30_000);
portTest("a card belongs to one conversation; another session's id, an unknown one or none gets nothing; only its own session takes a file back", async () => {
  const x = await qd(hub, claude(A), "show", lay("a.txt", "x")); expect((await info(hub, x.id, A)).status).toBe(200); expect((await info(hub, x.id, B)).status).toBe(404); expect((await info(hub, x.id, "")).status).toBe(404);
  expect((await qd(hub, claude("cccccccc-0000-4000-8000-000000000003"), "show", "a.txt")).out).toContain("knows no session"); expect((await qd(hub, {}, "show", "a.txt")).out).toContain("only works in a command"); const both = await qd(hub, { ...claude(A), ...codex, CODEX_SANDBOX: "seatbelt" }, "show", "a.txt"); expect((await info(hub, both.id, CX)).status).toBe(200); expect((await info(hub, both.id, A)).status).toBe(404);
  const near = await qd(hub, { ...claude(A), ...codex, CLAUDE_PID: String(process.pid) }, "show", "a.txt"); expect((await info(hub, near.id, A)).status).toBe(200);      // Claude Code, started by somebody who was started by Codex
  const no = await qd(hub, claude(B), "unshow", x.id); expect([no.code, no.out]).toEqual([1, "NOT done: This session shows no file with this id."]); expect((await fetch(url(hub, `/api/shelf/${x.id}`))).status).toBe(200);
  const yes = await qd(hub, claude(A), "unshow", x.id); expect([yes.code, yes.out]).toEqual([0, expect.stringContaining("Taken back")]); const r = await fetch(url(hub, `/api/shelf/${x.id}`)); expect([r.status, ((await r.json()) as any).gone]).toEqual([410, "taken back"]); expect((await info(hub, x.id, A)).d.gone).toBe("taken back"); expect((await info(hub, x.id, B)).status).toBe(404);
}, 30_000);
portTest("one machine is never asked for another's file; one that cannot be reached is said to be that, and an expired file is expired", async () => {
  const here = await qd(hub, claude(A), "show", lay("same.txt", "here")), there = await qd(far, claude(A), "show", lay("same.txt", "there"), "--hours", "0.0006"); expect((await fetch(url(hub, `/api/shelf/${there.id}`))).status).toBe(404); expect((await fetch(url(hub, `/n/far/api/shelf/${here.id}`))).status).toBe(404); expect((await fetch(url(hub, `/n/nobody/api/shelf/${here.id}`))).status).toBe(404);
  await Bun.sleep(2300); const r = await fetch(url(hub, `/n/far/api/shelf/${there.id}`)); expect([r.status, ((await r.json()) as any).gone]).toEqual([410, "expired"]); expect((await info(hub, there.id, A, "/n/far")).d.gone).toBe("expired");
  const kept = await qd(far, claude(A), "show", "same.txt"); far.server!.kill(); await far.server!.exited; for (const p of ["", `/info?session=${A}`]) { const off = await fetch(url(hub, `/n/far/api/shelf/${kept.id}${p}`)), d: any = await off.json(); expect([off.status, d.unreachable?.label]).toEqual([502, "Far"]); }
  writeFileSync(join(far.conf, "shelf", "ab".repeat(16) + ".tmp"), "half"); await boot(far); expect(await (await fetch(url(hub, `/n/far/api/shelf/${kept.id}`))).text()).toBe("there"); expect(shelf(far).some((f) => f.endsWith(".tmp"))).toBe(false);      // a start again keeps what is shown and removes what a crash left
}, 40_000);
portTest("the hub hands on files of a shelf and nothing else a machine may send: no page, nothing endless, nothing cut off, not too many at once", async () => {
  const at = `/n/odd/api/shelf/${"ab".repeat(16)}`, get = async (p = at) => { const r = await fetch(url(hub, p), { redirect: "manual" }); return [r.status, r.headers.get("content-type")?.split(";")[0], (await r.arrayBuffer()).byteLength < 400] as const; };
  const say = (type: string, body: string | Uint8Array, more: Partial<typeof SAID> = {}) => Object.assign(SAID, { type, body, status: 200, headers: undefined, ...more }); say("text/html", "<script>1</script>"); expect(await get()).toEqual([502, "application/json", true]); say("image/svg+xml", "<svg/>"); expect((await get())[0]).toBe(502); say("text/html", "<script>1</script>", { status: 404 }); expect(await get()).toEqual([502, "application/json", true]); say("text/html", "", { status: 302, headers: { location: "https://evil.example.com/" } }); expect((await get())[0]).toBe(502);
  say("image/png", PNG, { headers: { "content-security-policy": "script-src *", "set-cookie": "a=1" } }); const r = await fetch(url(hub, at)); expect(r.status).toBe(200); expect(LOCKED(r.headers)).toEqual(GOOD); expect(r.headers.get("set-cookie")).toBeNull(); expect(r.headers.get("content-disposition")).toBe("attachment");
  say("image/png", new Uint8Array(10 * 1024 ** 2 + 1)); expect(await get()).toEqual([502, "application/json", true]); const n = asked; for (const p of ["/n/odd/api/shelf", "/n/odd/api/shelf/x", `${at}/more`, `${at}/`]) expect([p, (await get(p))[0]]).toEqual([p, 405]); expect(asked).toBe(n);
  say("image/png", PNG); hold = 700; const many = (await Promise.all(Array.from({ length: 7 }, () => get()))).map((x) => x[0]); hold = 0; expect([many.filter((s) => s === 200).length, many.filter((s) => s === 503).length]).toEqual([4, 3]); expect((await get())[0]).toBe(200);
}, 30_000);
portTest("a Codex session without network hands a file over, in the name of a Codex session only; the letter box of the memory does not take files", async () => {
  const x = await sandboxed(hub, "show", lay("draft.pdf", "%PDF-1.7\n1")); expect([x.code, x.out]).toEqual([0, expect.stringContaining("Shown: draft.pdf")]); expect((await info(hub, x.id, CX)).d.name).toBe("draft.pdf"); const r = await fetch(url(hub, `/api/shelf/${x.id}`)); expect(r.headers.get("content-type")).toBe("application/pdf"); expect(r.headers.get("content-disposition")).toStartWith("attachment;");
  const no = await sandboxed(hub, "show", lay("bad.png", "<html>")); expect([no.code, no.out]).toEqual([1, expect.stringContaining("its content does not")]); expect((await sandboxed(hub, "unshow", x.id)).out).toContain("Taken back"); expect(readdirSync(`${hub.box}-shelf`)).toEqual([]);
  const n = shelf(hub).length, letter = async (dir: string, end: string, data: string | Uint8Array) => { const f = join(dir, crypto.randomUUID()); writeFileSync(f + end, data, { mode: 0o600 }); expect(await until(() => existsSync(f + ".answer"), 5000)).toBe(true); return read(f + ".answer"); };
  expect(await letter(`${hub.box}-shelf`, ".show", handOver({ op: "show", session: A, name: "a.txt" }, Buffer.from("x")))).toContain("knows no Codex session"); expect(await letter(`${hub.box}-shelf`, ".show", '{"op":"start","session":"x"}\n')).toContain("NOT done"); expect(await letter(`${hub.box}-shelf`, ".show", JSON.stringify({ project: "pm", as: "a.k", argv: ["note", "x"] }) + "\n")).toContain("NOT done"); expect(shelf(hub).length).toBe(n);
  const out = await qd({ ...hub, port: 1 }, { ...claude(A), QUARTERDECK_BOX: hub.box }, "show", "draft.pdf"); expect([out.code, out.out]).toEqual([1, expect.stringContaining("not reachable")]);
}, 30_000);
portTest("a disk that is nearly full: refused with the numbers, also for the largest file, which is not read then", async () => {
  const x = await qd(full, claude(A), "show", lay("large.txt", "a".repeat(10 * 1024 ** 2))); expect([x.code, x.out]).toEqual([1, expect.stringContaining("16.0 GiB of 460.0 GiB are free (3.5%)")]); expect(shelf(full)).toEqual([]); const y = await qd(hub, claude(A), "show", "large.txt"); expect([y.code, !!y.id]).toEqual([0, true]); expect((await (await fetch(url(hub, `/api/shelf/${y.id}`))).arrayBuffer()).byteLength).toBe(10 * 1024 ** 2);
}, 30_000);
portTest("the log has the id, the kind and the size, and neither a name nor a path", async () => {
  const x = await qd(hub, claude(A), "show", lay("secret-plan-417.txt", "x")); await qd(hub, claude(A), "show", lay("secret-plan-418.html", "<html>")); await qd(hub, claude(A), "unshow", x.id); await sandboxed(hub, "show", "secret-plan-417.txt"); expect(log(hub)).toContain(`[shelf] kept ${x.id} text 1 bytes`); expect(log(hub)).toContain(`[shelf] taken back ${x.id}`);
  for (const m of [hub, far, full]) for (const s of ["secret-plan", "price list", "price%20list", "draft.pdf", "large.txt", files]) expect([s, log(m).includes(s)]).toEqual([s, false]);
}, 30_000);
