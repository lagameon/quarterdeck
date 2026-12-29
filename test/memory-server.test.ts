// The project memory through real servers: a hub with a project and a second machine, `scripts/qd` as threads run it, with and without a
// network. Invented home folders; stand-ins for `claude` and `tmux` keep the text a session is started with.
import { afterAll, beforeAll, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-memory-server-"))), QD = join(import.meta.dir, "../scripts/qd");
type M = { dir: string; proj: string; conf: string; port: number; box: string; server?: ReturnType<typeof Bun.spawn> };
const mk = (n: string): M => ({ dir: join(T, n), proj: join(T, n, "home/proj"), conf: join(T, n, "conf"), port: 0, box: join(T, n, "box") }), hub = mk("hub"), far = mk("far");
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const url = (m: M, p: string) => `http://127.0.0.1:${m.port}${p}`, get = (p: string) => fetch(url(hub, p)).then((r) => r.json()) as Promise<any>;
const post = async (p: string, b: object) => { const r = await fetch(url(hub, p), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, d: (await r.json()) as any }; };
const sh = async (cmd: string[]) => { const x = Bun.spawn(cmd, { env: { PATH: process.env.PATH || "", HOME: join(T, "nobody") }, stdout: "pipe", stderr: "pipe" }); return (await new Response(x.stdout).text()).trim(); };
const qd = (as: string, ...a: string[]) => sh([process.execPath, QD, "--port", String(hub.port), "-p", "pm", ...(as ? ["--as", as] : []), ...a]);
const boxed = (box: string, as: string, ...a: string[]) => sh([process.execPath, QD, "--port", "1", "--box", box, "-p", "pm", ...(as ? ["--as", as] : []), ...a]);     // nothing listens on port 1: as in Codex's sandbox
const stored = (id = "pm") => JSON.parse(read(join(hub.conf, "projects.json"))).projects.find((p: any) => p.id === id), texts = () => stored().memory.list.map((e: any) => e.text);
const boot = async (m: M) => {
  const out = Bun.file(join(m.dir, "log")); m.server = Bun.spawn([process.execPath, join(import.meta.dir, "../server.ts")], { env: { PATH: process.env.PATH || "", HOME: join(m.dir, "home"), QUARTERDECK_PORT: String(m.port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: m.conf, QUARTERDECK_DATA_DIR: m.conf, QUARTERDECK_BOX: m.box, QUARTERDECK_TEST_SPEED: "4" }, stdout: out, stderr: out });
  if (!(await until(() => fetch(url(m, "/api/hello")).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + read(join(m.dir, "log")));
};
// a third machine that asks the same thing again and again, as one does whose answer got lost on the way; and once in the name of a thread that does not run there
const ASKS = [{ id: "ask-1", project: "pm", as: "lost", argv: ["note", "said once"] }, { id: "ask-2", project: "pm", as: "a", argv: ["note", "in the name of another"] }], answers: any[] = [];
const old = canListen ? Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (r) => { if (new URL(r.url).pathname !== "/api/pj-answer") return Response.json({ jobs: [], pjAsks: ASKS }); answers.push(await r.json()); return new Response("lost", { status: 500 }); } }) : (null as any);
const thread = (name: string, id: string, node = "") => ({ name, agent: "claude", node, at: 1, id, state: "idle", done: 1 });
beforeAll(async () => {
  if (!canListen) return;
  for (const m of [hub, far]) {
    const bin = join(m.dir, "home/.local/bin"); for (const d of [m.proj, m.conf, bin, join(m.dir, "home/.claude/jobs")]) mkdirSync(d, { recursive: true });
    // `claude --bg … -- <text>`: keeps the text, and while it is still starting says what the text's own command would say
    writeFileSync(join(bin, "claude"), `#!/bin/sh\ncase "$1" in agents) echo "[]";; --bg) for a; do :; done; printf %s "$a" > "${m.dir}/claude-text"; sh "${m.dir}/early" > "${m.dir}/early-said" 2>&1; id=$(printf 'dddd%04x' $$ | cut -c1-8); mkdir -p "${m.dir}/home/.claude/jobs/$id"; echo "backgrounded $id";; esac\n`);
    writeFileSync(join(bin, "tmux"), `#!/bin/sh\ncase "$1" in new-session) for a; do :; done; printf %s "$a" > "${m.dir}/codex-text";; esac\n`); for (const f of ["claude", "tmux"]) chmodSync(join(bin, f), 0o755);
    writeFileSync(join(m.dir, "home/.claude.json"), JSON.stringify({ projects: { [m.proj]: { hasTrustDialogAccepted: true } } })); writeFileSync(join(m.dir, "early"), "");
    const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); m.port = free.port!; free.stop(true);
    writeFileSync(join(m.conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port: m.port, bindTailscale: false, claude: join(bin, "claude"), codex: "/usr/bin/false", tailscale: "/usr/bin/false", lang: "en", ...(m === hub ? { nodes: [{ id: "far", label: "Far", url: `http://127.0.0.1:${far.port}` }, { id: "old", label: "Old", url: `http://127.0.0.1:${old.port}` }] } : {}) }));
  }
}, 20_000);
beforeAll(async () => {
  if (!canListen) return; const conf = JSON.parse(read(join(hub.conf, "config.json"))); conf.nodes[0].url = `http://127.0.0.1:${far.port}`; writeFileSync(join(hub.conf, "config.json"), JSON.stringify(conf));
  mkdirSync(join(hub.proj, "sub")); const one = (id: string, more: object) => ({ id, name: id, instructions: "", roots: [{ node: "", cwd: hub.proj }, { node: "far", cwd: far.proj }], maxThreads: 9, mode: "auto", coordinator: null, notes: [], created: 1, threads: [], ...more });
  writeFileSync(join(hub.conf, "projects.json"), JSON.stringify({ projects: [one("pm", { notes: ["an old note, “word for word”"], threads: [thread("a", "aaaa0001"), thread("b", "aaaa0002"), thread("away", "aaaa0003", "far"), thread("lost", "aaaa0004", "old")] }), one("other", { roots: [{ node: "", cwd: join(hub.proj, "sub") }], threads: [thread("a", "aaaa0009")] })] }));
  await Promise.all([boot(far), boot(hub)]); await until(async () => (await get("/api/fleet")).nodes?.[0]?.online);
}, 20_000);
afterAll(async () => { old?.stop(true); for (const m of [hub, far]) { m.server?.kill(); await m.server?.exited; } rmSync(T, { recursive: true, force: true }); });
const project = async () => (await get("/api/sessions")).projects.find((p: any) => p.id === "pm");

portTest("notes of an older version are entries now; a new thread, Claude or Codex, here or on another machine, is given the memory and a command that works there", async () => {
  expect(await qd("", "notes")).toContain("- #1 (coordinator, date not known): an old note, “word for word”"); expect(stored().memory.list[0]).toEqual({ n: 1, text: "an old note, “word for word”", by: "", at: 0 });
  writeFileSync(join(hub.dir, "early"), `"${process.execPath}" "${QD}" --port ${hub.port} -p pm --as quick note 'said while it was starting'\n`);
  expect(await qd("", "start", "--name", "quick", "count words")).toStartWith("started quick"); writeFileSync(join(hub.dir, "early"), ""); expect(read(join(hub.dir, "early-said"))).toContain("said while it was starting"); expect(stored().threads.find((t: any) => t.name === "quick").noted).toEqual([stored().memory.list.find((e: any) => e.by === "quick").n]);
  expect(await qd("", "start", "--agent", "codex", "--name", "cx", "count words")).toStartWith("started cx"); expect(await qd("", "start", "--name", "remote", "--on", "far", "count words")).toStartWith("started remote");
  for (const [m, f, name] of [[hub, "claude-text", "quick"], [hub, "codex-text", "cx"], [far, "claude-text", "remote"]] as const) {
    const s = read(join(m.dir, f)); expect(s).toContain("an old note, “word for word”"); expect(s.trimEnd().split("\n").at(-1)).toContain("Before your final message: add to the project memory");
    const cmd = /^ {2}(".*) note 'text'$/m.exec(s)![1]; expect(cmd).toEndWith(`-p pm --as ${name}`); expect(cmd).toContain(`--port ${m.port} `);
    expect(await sh(["sh", "-c", `${cmd} note 'it'"'"'s from ${name}: $HOME'`])).toContain(`: it's from ${name}: $HOME`); expect(stored().memory.list.at(-1)).toMatchObject({ text: `it's from ${name}: $HOME`, by: name });      // the command as it stands in the text
  }
  expect(read(join(hub.dir, "codex-text"))).toContain("said while it was starting");
}, 40_000);
portTest("two threads that write at the same moment: no entry is lost and no number is given twice", async () => {
  const before = texts().length, say = (as: string, i: number) => post("/api/pj", { project: "pm", as, argv: ["note", `${as} ${i}`] });
  const out = await Promise.all([...Array.from({ length: 60 }, (_, i) => say(i % 2 ? "a" : "b", i)).map((r) => r.then((x) => x.d.text)), ...["a", "b", "a", "b", "a", "b"].map((as, i) => (i < 3 ? qd(as, "note", `${as} process ${i}`) : boxed(hub.box, as, "note", `${as} box ${i}`)))]);
  expect(out.every((s) => s.startsWith("noted as #"))).toBe(true); const l = stored().memory.list; expect(l.length).toBe(before + 66); expect(new Set(l.map((e: any) => e.n)).size).toBe(l.length);
  for (let i = 0; i < 60; i++) expect(l.find((e: any) => e.text === `${i % 2 ? "a" : "b"} ${i}`)?.by).toBe(i % 2 ? "a" : "b"); expect((await project()).notes).toBe(l.length);
}, 40_000);
portTest("a thread can use the memory and nothing else, also through the letter box, which carries nothing for the coordinator", async () => {
  const before = read(join(hub.conf, "projects.json")), start = ["start", "--name", "escaped", "do harm"];
  expect(await qd("a", ...start)).toContain("a thread can only use"); expect(await boxed(hub.box, "a", ...start)).toContain("a thread can only use"); expect(await qd("a", "pin", "1")).toContain("a thread can only use"); expect(await qd("nobody", "note", "x")).toContain("there is no thread nobody");
  expect(await qd("away", "note", "x")).toContain("there is no thread away on this machine"); expect(await boxed(hub.box, "", ...start)).toContain("not reachable");
  for (const as of ["", "coordinator"]) { const id = crypto.randomUUID(); writeFileSync(join(hub.box, `${id}.ask`), JSON.stringify({ project: "pm", as, argv: start })); expect(await until(() => existsSync(join(hub.box, `${id}.answer`)))).toBe(true); expect(read(join(hub.box, `${id}.answer`))).toStartWith("Nothing was done"); }
  expect(read(join(hub.conf, "projects.json"))).toBe(before);
}, 30_000);
portTest("another machine that asks twice is answered twice and heard once; it speaks for its own threads only; and where nobody knows the project, qd says so", async () => {
  const of = (id: string) => answers.filter((x) => x.id === id).map((x) => x.text); expect(await until(() => of("ask-1").length > 1)).toBe(true);
  expect(of("ask-1").every((s) => /^noted as #\d+: said once$/.test(s))).toBe(true); expect(texts().filter((x: string) => x === "said once").length).toBe(1); expect(of("ask-2")[0]).toContain("there is no thread a on this machine"); expect(texts()).not.toContain("in the name of another");
  const ask = (m: M) => sh([process.execPath, QD, "--port", String(m.port), "-p", "nowhere", "--as", "a", "note", "x"]); const [here, there] = await Promise.all([ask(hub), ask(far)]); expect(here).toMatch(/^NOT done, nothing was saved|it is not known whether this was done/); expect(there).toBe("unknown project");
}, 30_000);
portTest("a project that is removed and created again in its folder has its memory; one in another folder does not get it", async () => {
  const cwd = join(hub.proj, "sub"), say = (project: string, ...argv: string[]) => post("/api/pj", { project, argv }).then((r) => r.d.text as string), create = (cwd: string) => post("/api/project", { op: "create", cwd, name: "again" });
  expect(await say("other", "note", "the port is 8123")).toContain("noted as #1"); expect((await post("/api/project", { op: "remove", id: "other" })).status).toBe(200); expect(stored("other")).toBeUndefined();
  mkdirSync(join(hub.proj, "sub2")); const b = await create(join(hub.proj, "sub2")); expect(await say(b.d.id, "notes")).toBe("(the project memory is empty)");
  const a = await create(cwd); expect(a.status).toBe(200); expect(await say(a.d.id, "notes")).toContain("the port is 8123"); expect(await say(a.d.id, "note", "more")).toContain("noted as #2"); expect(JSON.parse(read(join(hub.conf, "projects.json"))).kept).toEqual({});
}, 20_000);
portTest("no letter box, or nobody who empties it: qd says that nothing was saved", async () => {
  expect(await boxed(join(T, "missing"), "a", "note", "x")).toContain("NOT done, nothing was saved"); expect(await boxed(join(T, "missing"), "a", "note", "x")).toContain("PROJECT MEMORY");
});
portTest("the page: newest first; an entry is removed only in the form that was shown, and only that one", async () => {
  await qd("a", "note", "wrong <b>one</b>"); const l = await get("/api/project-memory?project=pm"), e = l.list[0], n = l.list.length; expect(e).toMatchObject({ text: "wrong <b>one</b>", by: "a" }); expect(l.rev).toBe((await project()).notesRev);
  const forget = (b: object) => post("/api/project", { op: "forget", id: "pm", n: e.n, at: e.at, ...b }); expect(await qd("a", "replace", String(e.n), "right now")).toContain("replaced"); expect((await forget({})).status).toBe(409); expect(texts()).toContain("right now");
  const at = (await get("/api/project-memory?project=pm")).list[0].at; expect((await forget({ at, n: 9999 })).status).toBe(409); expect((await forget({ at })).status).toBe(200); expect(texts().length).toBe(n - 1); expect(texts()).not.toContain("right now"); expect((await forget({ at })).status).toBe(409); expect((await fetch(url(hub, "/api/project-memory?project=nope"))).status).toBe(404);
}, 20_000);
portTest("what cannot be written to disk is reported as not saved, and is not there", async () => {
  const before = texts(); chmodSync(hub.conf, 0o500); let out = ""; try { out = await qd("a", "note", "for a full disk"); } finally { chmodSync(hub.conf, 0o700); }
  expect(out).toStartWith("NOT saved"); expect(texts()).toEqual(before); expect(await qd("", "notes")).not.toContain("for a full disk"); expect((await get("/api/project-memory?project=pm")).list.length).toBe(before.length);
  hub.server!.kill(); await hub.server!.exited; await boot(hub); expect((await get("/api/project-memory?project=pm")).list.length).toBe(before.length); expect(texts()).toEqual(before);        // and a restart changes nothing
}, 30_000);
