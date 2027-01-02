// The project memory through real servers: a hub with a project and a second machine, `scripts/qd` as threads run it, with and without a
// network. Invented home folders; stand-ins for `claude` and `tmux` keep the text a session is started with.
import { afterAll, beforeAll, expect } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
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
const sh = async (cmd: string[]) => { const x = Bun.spawn(cmd, { env: { PATH: process.env.PATH || "", HOME: join(T, "nobody"), QUARTERDECK_TEST_SPEED: "10" }, stdout: "pipe", stderr: "pipe" }); return (await new Response(x.stdout).text()).trim(); };
const qd = (as: string, ...a: string[]) => sh([process.execPath, QD, "--port", String(hub.port), "-p", "pm", ...(as ? ["--as", full(as)] : []), ...a]);
const boxed = (box: string, as: string, ...a: string[]) => sh([process.execPath, QD, "--port", "1", "--box", box, "-p", "pm", ...(as ? ["--as", full(as)] : []), ...a]);     // nothing listens on port 1: as in Codex's sandbox
/** What a thread calls itself in its command. */
const full = (as: string, project = "pm") => { const k = as && stored(project)?.threads.find((t: any) => t.name === as)?.key; return k ? `${as}.${k}` : as; };
const stored = (id = "pm") => JSON.parse(read(join(hub.conf, "projects.json"))).projects.find((p: any) => p.id === id), texts = () => stored().memory.list.map((e: any) => e.text);
const boot = async (m: M) => {
  const out = Bun.file(join(m.dir, "log")); m.server = Bun.spawn([process.execPath, join(import.meta.dir, "../server.ts")], { env: { PATH: process.env.PATH || "", HOME: join(m.dir, "home"), QUARTERDECK_PORT: String(m.port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: m.conf, QUARTERDECK_DATA_DIR: m.conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: m.box, QUARTERDECK_TEST_SPEED: "4" }, stdout: out, stderr: out });
  if (!(await until(() => fetch(url(m, "/api/hello")).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + read(join(m.dir, "log")));
};
// a third machine that asks the same thing again and again, as one does whose answer got lost on the way; and once in the name of a thread that does not run there
const ASKS: { id: string; project: string; as: string; argv: string[] }[] = [{ id: "ask-1", project: "pm", as: "lost.klost", argv: ["note", "said once"] }, { id: "ask-2", project: "pm", as: "a.ka", argv: ["note", "in the name of another"] }], answers: any[] = [];
const old = canListen ? Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (r) => { if (new URL(r.url).pathname !== "/api/pj-answer") return Response.json({ jobs: [], pjAsks: ASKS }); answers.push(await r.json()); return new Response("lost", { status: 500 }); } }) : (null as any);
/** Shell: the command that the thread has just been given with its text. */
const OWN = `Q=$(sed -n "s/^  \\(.*\\) note 'text'$/\\1/p" "${hub.dir}/claude-text")`;
/** Threads that have added nothing yet: one can add three entries before its report. */
const FRESH = Array.from({ length: 30 }, (_, i) => `w${i}`); let used = 0; const another = () => FRESH[used++];
const thread = (name: string, id: string, node = "") => ({ name, key: "k" + name, agent: "claude", node, at: 1, id, state: "idle", done: 1 });
beforeAll(async () => {
  if (!canListen) return;
  for (const m of [hub, far]) {
    const bin = join(m.dir, "home/.local/bin"); for (const d of [m.proj, m.conf, bin, join(m.dir, "home/.claude/jobs"), join(m.dir, "home/.claude/projects/p")]) mkdirSync(d, { recursive: true });
    // `claude --bg … -- <text>`: keeps the text, and while it is still starting says what the text's own command would say
    writeFileSync(join(bin, "claude"), `#!/bin/sh\ncase "$1" in agents) echo "[]";; --bg) for a; do :; done; printf %s "$a" > "${m.dir}/claude-text"; sh "${m.dir}/early" > "${m.dir}/early-said" 2>&1; [ -f "${m.dir}/lost" ] && exit 1; id=$(printf 'dddd%04x' $$ | cut -c1-8); mkdir -p "${m.dir}/home/.claude/jobs/$id"; echo "backgrounded $id";;\nattach) if [ -f "${m.dir}/deaf-$2" ]; then stty -echo; printf '%s\\r\\n' "${"─".repeat(60)}" "❯ [from Quarterdeck] This conversation is" "${"─".repeat(60)}"; exec cat > /dev/null; fi; i=0; while [ $i -lt 25 ]; do printf .; sleep 0.1; i=$((i+1)); done; exec cat > /dev/null;; esac\n`);   // attach: a terminal that takes some seconds to settle; or one whose input box keeps what is typed
    writeFileSync(join(bin, "tmux"), `#!/bin/sh\ncase "$1" in new-session) shift 10; "$@";; esac\n`); writeFileSync(join(bin, "codex"), `#!/bin/sh\nfor a; do :; done; [ "$1" = --version ] || printf %s "$a" > "${m.dir}/codex-text"\n`); for (const f of ["claude", "tmux", "codex"]) chmodSync(join(bin, f), 0o755);
    writeFileSync(join(m.dir, "home/.claude.json"), JSON.stringify({ projects: { [m.proj]: { hasTrustDialogAccepted: true } } })); writeFileSync(join(m.dir, "early"), "");
    const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); m.port = free.port!; free.stop(true);
    writeFileSync(join(m.conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port: m.port, bindTailscale: false, claude: join(bin, "claude"), codex: join(bin, "codex"), tailscale: "/usr/bin/false", lang: "en", ...(m === hub ? { nodes: [{ id: "far", label: "Far", url: `http://127.0.0.1:${far.port}` }, { id: "old", label: "Old", url: `http://127.0.0.1:${old.port}` }] } : {}) }));
  }
}, 20_000);
beforeAll(async () => {
  if (!canListen) return; const conf = JSON.parse(read(join(hub.conf, "config.json"))); conf.nodes[0].url = `http://127.0.0.1:${far.port}`; writeFileSync(join(hub.conf, "config.json"), JSON.stringify(conf));
  mkdirSync(join(hub.proj, "sub")); const one = (id: string, more: object) => ({ id, name: id, instructions: "", roots: [{ node: "", cwd: hub.proj }, { node: "far", cwd: far.proj }], maxThreads: 9, mode: "auto", coordinator: null, notes: [], created: 1, threads: [], ...more });
  writeFileSync(join(hub.conf, "projects.json"), JSON.stringify({ projects: [one("pm", { notes: ["an old note, “word for word”"], threads: [thread("a", "aaaa0001"), thread("b", "aaaa0002"), thread("away", "aaaa0003", "far"), thread("lost", "aaaa0004", "old"), ...FRESH.map((n, i) => thread(n, `aaab00${10 + i}`))] }), one("other", { roots: [{ node: "", cwd: join(hub.proj, "sub") }], threads: [thread("a", "aaaa0009")] })] }));
  await Promise.all([boot(far), boot(hub)]); await until(async () => (await get("/api/fleet")).nodes?.[0]?.online);
}, 20_000);
afterAll(async () => { old?.stop(true); for (const m of [hub, far]) { m.server?.kill(); await m.server?.exited; } rmSync(T, { recursive: true, force: true }); });
const project = async () => (await get("/api/sessions")).projects.find((p: any) => p.id === "pm");

portTest("notes of an older version are entries now; a new thread, Claude or Codex, here or on another machine, is given the memory and a command that works there", async () => {
  expect(await qd("", "notes")).toContain("- #1 (coordinator, date not known): an old note, “word for word”"); expect(stored().memory.list[0]).toEqual({ n: 1, text: "an old note, “word for word”", by: "", at: 0 });
  writeFileSync(join(hub.dir, "early"), `${OWN}\neval "$Q note 'said while it was starting'"\n`);
  expect(await qd("", "start", "--name", "quick", "count words")).toStartWith("started quick"); writeFileSync(join(hub.dir, "early"), ""); expect(read(join(hub.dir, "early-said"))).toContain("said while it was starting"); expect(stored().threads.find((t: any) => t.name === "quick").noted).toEqual([stored().memory.list.find((e: any) => e.by === "quick").n]);
  expect(await qd("", "start", "--agent", "codex", "--name", "cx", "count words")).toStartWith("started cx"); expect(await qd("", "start", "--name", "remote", "--on", "far", "count words")).toStartWith("started remote");
  for (const [m, f, name] of [[hub, "claude-text", "quick"], [hub, "codex-text", "cx"], [far, "claude-text", "remote"]] as const) {
    const s = read(join(m.dir, f)); expect(s).toContain("an old note, “word for word”"); expect(s.trimEnd().split("\n").at(-1)).toMatch(/^\[from Quarterdeck\] Before your final report: .* note 'text'/);
    const cmd = /^ {2}(".*) note 'text'$/m.exec(s)![1]; expect(cmd).toEndWith(`-p pm --as ${full(name)}`); expect(full(name)).toMatch(/\.[0-9a-f]{16}$/); expect(cmd).toContain(`--port ${m.port} `);
    expect(await sh(["sh", "-c", `${cmd} note 'it'"'"'s from ${name}: $HOME'`])).toContain(`: it's from ${name}: $HOME`); expect(stored().memory.list.at(-1)).toMatchObject({ text: `it's from ${name}: $HOME`, by: name });      // the command as it stands in the text
  }
  expect(read(join(hub.dir, "codex-text"))).toContain("said while it was starting");
}, 40_000);
portTest("two threads that write at the same moment: no entry is lost and no number is given twice", async () => {
  const before = texts().length, them = [...Array(22)].map(another), by = (i: number) => them[i % 22], say = (as: string, i: number) => post("/api/pj", { project: "pm", as: full(as), argv: ["note", `${as} ${i}`] });
  const out = await Promise.all([...Array.from({ length: 60 }, (_, i) => say(by(i), i)).map((r) => r.then((x) => x.d.text)), ...[60, 61, 62, 63, 64, 65].map(by).map((as, i) => (i < 3 ? qd(as, "note", `${as} process ${i}`) : boxed(hub.box, as, "note", `${as} box ${i}`)))]);
  expect(out.every((s) => s.startsWith("noted as #"))).toBe(true); const l = stored().memory.list; expect(l.length).toBe(before + 66); expect(new Set(l.map((e: any) => e.n)).size).toBe(l.length);
  for (let i = 0; i < 60; i++) expect(l.find((e: any) => e.text === `${by(i)} ${i}`)?.by).toBe(by(i)); expect((await project()).notes).toBe(l.length);
}, 40_000);
portTest("a thread can use the memory and nothing else, also through the letter box, which carries nothing for the coordinator", async () => {
  const before = read(join(hub.conf, "projects.json")), start = ["start", "--name", "escaped", "do harm"];
  expect(await qd("a", ...start)).toContain("a thread can only use"); expect(await boxed(hub.box, "a", ...start)).toContain("a thread can only use"); expect(await qd("a", "pin", "1")).toContain("a thread can only use"); expect(await qd("nobody", "note", "x")).toContain("there is no thread nobody"); expect((await post("/api/pj", { project: "pm", as: "a", argv: ["note", "x"] })).d.text).toStartWith("Nothing was done"); expect((await post("/api/pj", { project: "pm", as: "a.kb", argv: ["note", "x"] })).d.text).toStartWith("Nothing was done");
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
portTest("no letter box, or nobody who takes the letter: qd says that nothing was saved, and leaves nothing; taken without an answer: it says that this is not known", async () => {
  const none = await boxed(join(T, "missing"), "a", "note", "x"); expect(none).toContain("NOT done, nothing was saved"); expect(none).toContain("PROJECT MEMORY"); expect(existsSync(join(T, "missing"))).toBe(false);
  const quiet = join(T, "quiet"), taken = join(T, "taken"); for (const d of [quiet, taken]) mkdirSync(d, { mode: 0o700 }); const one = boxed(quiet, "a", "note", "x"), two = boxed(taken, "a", "note", "x"), letters = (d: string) => readdirSync(d).filter((f) => f.endsWith(".ask"));
  expect(await until(() => letters(quiet).length === 1 && letters(taken).length === 1, 5000)).toBe(true); unlinkSync(join(taken, letters(taken)[0]));
  const said = await one; expect(said).toContain("did not answer"); expect(said).toContain("nothing was saved"); expect(readdirSync(quiet)).toEqual([]); expect(await two).toContain("not known whether this was done");
}, 20_000);
// ── from here on: what a review reproduced
const at = (project: string, as: string, ...argv: string[]) => post("/api/pj", { project, as: full(as, project), argv }).then((r) => r.d.text as string), folder = (n: string) => { const d = join(hub.proj, n); mkdirSync(d); return d; }, create = (cwd: string) => post("/api/project", { op: "create", cwd, name: "again" }).then((r) => r.d.id as string);
portTest("a new thread with the name of an old one, after the project was removed and created again, cannot touch the old one's entry", async () => {
  const cwd = folder("again"), one = await create(cwd); expect(await at(one, "", "start", "--name", "same", "do it")).toStartWith("started same"); expect(await at(one, "same", "note", "old data")).toStartWith("noted as #1");
  await post("/api/project", { op: "remove", id: one }); const two = await create(cwd); expect(await at(two, "", "start", "--name", "same", "do it")).toStartWith("started same");
  expect(await at(two, "same", "forget", "1")).toStartWith("Nothing was changed"); expect(await at(two, "same", "replace", "1", "mine")).toStartWith("Nothing was changed"); expect(stored(two).memory.list.map((e: any) => e.text)).toEqual(["old data"]);
  expect(await at(two, "same", "note", "new data")).toStartWith("noted as #2"); expect(await at(two, "same", "replace", "2", "newer")).toStartWith("replaced #2"); expect(await at(two, "same", "forget", "2")).toStartWith("removed #2"); expect(await at(two, "", "forget", "1")).toStartWith("removed #1");
}, 20_000);
portTest("a request of another machine is carried out once, also when the hub is started again before the answer has arrived", async () => {
  const of = (id: string) => answers.filter((x) => x.id === id).map((x) => x.text as string), ask = async (id: string, ...argv: string[]) => { ASKS.push({ id, project: "pm", as: "lost.klost", argv }); expect(await until(() => of(id).length)).toBe(true); return of(id)[0]; }, drop = (id: string) => ASKS.splice(ASKS.findIndex((a) => a.id === id), 1);
  const gone = await ask("r1", "note", "deleted later"), kept = await ask("r2", "note", "v1"), n = (s: string) => /#(\d+)/.exec(s)![1]; expect(await ask("r3", "replace", n(kept), "v2")).toStartWith("replaced"); drop("r2"); expect(await ask("r4", "replace", n(kept), "v3")).toStartWith("replaced"); drop("r4"); expect(await ask("r5", "forget", n(gone))).toStartWith("removed");
  hub.server!.kill(); await hub.server!.exited; const seen = answers.length; await boot(hub); const since = (id: string) => answers.slice(seen).filter((x) => x.id === id).map((x) => x.text); expect(await until(() => since("r1").length && since("r3").length && since("r5").length)).toBe(true);
  expect(texts()).not.toContain("deleted later"); expect(texts()).toContain("v3"); expect(texts()).not.toContain("v2"); expect(since("r1")[0]).toBe(gone); expect(since("r3")[0]).toBe(of("r3")[0]); expect(since("r5")[0]).toBe(of("r5")[0]);       // …and the answer is the one of then
  drop("r1"); drop("r3"); drop("r5"); await until(async () => { await at("pm", "", "note", "x" + Math.random()); return !Object.keys(JSON.parse(read(join(hub.conf, "projects.json"))).heard).some((k) => /r[1-5]$/.test(k)); }); expect(Object.keys(JSON.parse(read(join(hub.conf, "projects.json"))).heard).filter((k) => /r[1-5]$/.test(k))).toEqual([]);   // no longer asked: forgotten
}, 60_000);
portTest("the page removes an entry only as it was shown: pinned meanwhile, or with another text at the same time, it stays", async () => {
  const n = Number(/#(\d+)/.exec(await at("pm", another(), "note", "shown like this"))![1]), now = async () => (await get("/api/project-memory?project=pm")).list.find((e: any) => e.n === n), forget = async (e: any) => (await post("/api/project", { op: "forget", id: "pm", n, at: e.at, by: e.by, text: e.text, pinned: !!e.pinned })).status;
  const shown = await now(); await at("pm", "", "pin", String(n)); expect(await forget(shown)).toBe(409); const pinned = await now(); expect(await forget({ ...pinned, text: "said in the same millisecond" })).toBe(409); expect(await forget({ ...pinned, by: "b" })).toBe(409);
  await at("pm", "", "unpin", String(n)); expect(await forget(pinned)).toBe(409); expect(await now()).toBeTruthy(); expect(await forget(await now())).toBe(200); expect(await now()).toBeUndefined();
}, 20_000);
portTest("saving leaves other files beside projects.json alone, and none of its own", async () => {
  const mine = join(hub.conf, "projects.json.new"); writeFileSync(mine, "somebody's"); expect(await at("pm", another(), "note", "saved beside it")).toStartWith("noted"); expect(read(mine)).toBe("somebody's"); unlinkSync(mine); expect(readdirSync(hub.conf).filter((f) => f.startsWith("projects.json"))).toEqual(["projects.json"]);
});
portTest("qd writes nothing into a letter box that the server would refuse", async () => {
  const real = join(T, "real"), link = join(T, "link"), open = join(T, "open"); mkdirSync(real, { mode: 0o700 }); symlinkSync(real, link); mkdirSync(open); chmodSync(open, 0o777);
  for (const [d, looked] of [[link, real], [open, open]]) { const out = await Promise.race([boxed(d, "a", "note", "x"), Bun.sleep(2000).then(() => "still waiting")]); expect(readdirSync(looked)).toEqual([]); expect(out).toContain("NOT done, nothing was saved"); }
}, 20_000);
portTest("two starts of one name at the same moment: one thread, and the other start is refused", async () => {
  const cwd = folder("twice"), id = await create(cwd), out = await Promise.all(["one", "two"].map((task) => at(id, "", "start", "--name", "twin", task))); expect(out.filter((s) => s.startsWith("started twin")).length).toBe(1); expect(out.filter((s) => s.includes("twin is being started already")).length).toBe(1);
  expect(stored(id).threads.map((t: any) => t.name)).toEqual(["twin"]); expect(await at(id, "", "start", "--name", "twin", "three")).toContain("exists already");
}, 20_000);
portTest("an entry that was removed before the start was confirmed is not counted in the first report", async () => {
  const cwd = folder("count"), id = await create(cwd), cmd = `"${process.execPath}" "${QD}" --port ${hub.port} -p ${id}`; writeFileSync(join(hub.dir, "early"), `${OWN}\neval "$Q note 'gone soon'"\neval "$Q note 'stays'"\n${cmd} forget 1\n`);
  expect(await at(id, "", "start", "--name", "early", "do it")).toStartWith("started early"); writeFileSync(join(hub.dir, "early"), ""); expect(stored(id).memory.list.map((e: any) => e.text)).toEqual(["stays"]);
  const t = stored(id).threads[0].id, sid = `${t}-0000-4000-8000-000000000000`, now = new Date().toISOString(), dir = join(hub.dir, "home/.claude/projects/p"); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, sid + ".jsonl"), [{ type: "user", message: { role: "user", content: "do it" } }, { type: "assistant", message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "RESULT: finished" }] } }].map((d, i) => JSON.stringify({ timestamp: now, uuid: `u${i}`, ...d })).join("\n") + "\n");
  writeFileSync(join(hub.dir, "home/.claude/jobs", t, "state.json"), JSON.stringify({ sessionId: sid, name: "early", state: "done", tempo: "idle", cwd, originCwd: cwd, createdAt: now, updatedAt: now, inFlight: { tasks: 0, queued: 0, kinds: [] } }));
  let l = ""; expect(await until(async () => (l = await at(id, "", "reports")).startsWith("#1"))).toBe(true); expect(l).toContain("[project memory: 1 added]");
}, 30_000);
// ── …and what the second review reproduced
const all = () => JSON.parse(read(join(hub.conf, "projects.json"))), commandIn = (text: string) => /^ {2}(".*) note 'text'$/m.exec(text)![1];
/** A folder whose project was removed: its memory waits for the next one. */
const removed = async (n: string) => { const cwd = folder(n), id = await create(cwd); expect(await at(id, "", "note", `kept of ${n}`)).toStartWith("noted"); expect((await post("/api/project", { op: "remove", id })).status).toBe(200); expect(all().kept[cwd].list.length).toBe(1); return cwd; };
const session = async (id: string) => { const now = new Date().toISOString(), d = join(hub.dir, "home/.claude/jobs", id); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "state.json"), JSON.stringify({ sessionId: "", name: id, state: "done", tempo: "idle", cwd: hub.proj, createdAt: now, updatedAt: now })); expect(await until(async () => (await get("/api/sessions")).jobs.some((j: any) => j.id === id))).toBe(true); return id; };
portTest("a project that is removed while its coordinator is still being told keeps its memory; so does one whose coordinator cannot be told", async () => {
  const cwd = await removed("adopted"), id = await session("eeee0001"), made = post("/api/project", { op: "create", cwd, name: "again", coordinatorId: id }); let p: any; expect(await until(async () => (p = (await get("/api/sessions")).projects.find((x: any) => x.roots[0].cwd === cwd)))).toBe(true);
  expect((await post("/api/project", { op: "remove", id: p.id })).status).toBe(200); const r = await made; expect(all().kept[cwd]?.list.map((e: any) => e.text)).toEqual(["kept of adopted"]); expect(all().projects.some((x: any) => x.roots[0].cwd === cwd)).toBe(false); expect(r.status).toBe(409);
  const other = await removed("untold"), bad = await session("eeee0002"); writeFileSync(join(hub.dir, "deaf-" + bad), ""); expect((await post("/api/project", { op: "create", cwd: other, name: "again", coordinatorId: bad })).status).toBe(502); expect(all().kept[other]?.list.length).toBe(1);
  expect(await at(await create(cwd), "", "notes")).toContain("kept of adopted"); expect(all().kept[cwd]).toBeUndefined();
}, 40_000);
portTest("a session can coordinate a project in another folder than its own (the page's \"Make this session a project\"): it is told, and stays where it is", async () => {
  const cwd = folder("elsewhere"), id = await session("eeee0003"), r = await post("/api/project", { op: "create", cwd, name: "elsewhere", coordinatorId: id }); expect(r.status).toBe(200);
  const p = all().projects.find((x: any) => x.roots[0].cwd === cwd); expect(p.coordinator.id).toBe(id); expect((await get("/api/sessions")).jobs.find((j: any) => j.id === id).cwd).toBe(hub.proj); expect(hub.proj).not.toBe(cwd);
}, 20_000);
portTest("a session whose start was reported as failed cannot act as the thread that was started under its name afterwards", async () => {
  const id = await create(folder("receipt")); writeFileSync(join(hub.dir, "lost"), ""); expect(await at(id, "", "start", "--name", "w", "do it")).toStartWith("could not start w"); unlinkSync(join(hub.dir, "lost")); const stray = commandIn(read(join(hub.dir, "claude-text")));
  expect(await at(id, "", "start", "--name", "w", "do it")).toStartWith("started w"); const real = commandIn(read(join(hub.dir, "claude-text"))); expect(await sh(["sh", "-c", `${real} note 'of the second'`])).toStartWith("noted as #1");
  for (const c of ["forget 1", "replace 1 'x'", "note 'y'"]) expect(await sh(["sh", "-c", `${stray} ${c}`])).toStartWith("Nothing was done"); expect(stored(id).memory.list.map((e: any) => e.text)).toEqual(["of the second"]); expect(await sh(["sh", "-c", `${real} forget 1`])).toStartWith("removed #1");
}, 20_000);
portTest("a folder has one project: of two created at the same moment one is refused, and so is one under another name of the folder", async () => {
  const cwd = folder("single"), link = join(hub.proj, "single-link"); symlinkSync(cwd, link); const make = (cwd: string) => post("/api/project", { op: "create", cwd, name: "again" }).then((r) => r.status);
  expect((await Promise.all([make(cwd), make(cwd), make(link)])).sort()).toEqual([200, 409, 409]); expect(await make(link)).toBe(409); expect(all().projects.filter((x: any) => [cwd, link].includes(x.roots[0].cwd)).length).toBe(1);
}, 20_000);
portTest("a refused request of another machine stays refused when it comes again, also after a restart and when there is such a thread by then", async () => {
  const of = () => answers.filter((x) => x.id === "ghost-1").map((x) => x.text as string); ASKS.push({ id: "ghost-1", project: "pm", as: "ghost.kghost", argv: ["note", "from a ghost"] }); expect(await until(() => of().length)).toBe(true); expect(of()[0]).toContain("there is no thread ghost");
  hub.server!.kill(); await hub.server!.exited; const d = all(); d.projects.find((p: any) => p.id === "pm").threads.push(thread("ghost", "aaaa0005", "old")); writeFileSync(join(hub.conf, "projects.json"), JSON.stringify(d)); const n = of().length; await boot(hub);
  expect(await until(() => of().length > n)).toBe(true); expect(of()[n]).toBe(of()[0]); expect(texts()).not.toContain("from a ghost"); ASKS.pop();
}, 40_000);
portTest("projects.json that is a link stays one: what it leads to is written, made when it is missing, and when that cannot be, it is said", async () => {
  const f = join(hub.conf, "projects.json"), says = full(another()), say = (text: string) => post("/api/pj", { project: "pm", as: says, argv: ["note", text] }).then((r) => r.d.text as string), dir = join(T, "settings"), target = join(dir, "mine.json"), has = (t: string) => read(target).includes(t); mkdirSync(dir); renameSync(f, target); symlinkSync("../../settings/mine.json", f);
  expect(await say("through the link")).toStartWith("noted"); expect(lstatSync(f).isSymbolicLink()).toBe(true); expect(has("through the link")).toBe(true);
  unlinkSync(target); expect(await say("target was gone")).toStartWith("noted"); expect(lstatSync(f).isSymbolicLink()).toBe(true); expect(has("target was gone")).toBe(true);
  renameSync(dir, dir + "-away"); expect(await say("nowhere to go")).toStartWith("NOT saved"); expect(lstatSync(f).isSymbolicLink()).toBe(true); expect(await at("pm", "", "notes")).not.toContain("nowhere to go"); renameSync(dir + "-away", dir); unlinkSync(f); renameSync(target, f);
}, 20_000);
portTest("the page: newest first; an entry is removed only in the form that was shown, and only that one", async () => {
  const w = another(); await qd(w, "note", "wrong <b>one</b>"); const l = await get("/api/project-memory?project=pm"), e = l.list[0], n = l.list.length; expect(e).toMatchObject({ text: "wrong <b>one</b>", by: w }); expect(l.rev).toBe((await project()).notesRev);
  const forget = (b: object) => post("/api/project", { op: "forget", id: "pm", n: e.n, at: e.at, by: e.by, text: e.text, pinned: false, ...b }); expect(await qd(w, "replace", String(e.n), "right now")).toContain("replaced"); expect((await forget({})).status).toBe(409); expect(texts()).toContain("right now");
  const last = (await get("/api/project-memory?project=pm")).list[0], now = { at: last.at, text: last.text }; expect((await forget({ ...now, n: 9999 })).status).toBe(409); expect((await forget(now)).status).toBe(200); expect(texts().length).toBe(n - 1); expect(texts()).not.toContain("right now"); expect((await forget(now)).status).toBe(409); expect((await fetch(url(hub, "/api/project-memory?project=nope"))).status).toBe(404);
}, 20_000);
portTest("what cannot be written to disk is reported as not saved, and is not there", async () => {
  const before = texts(), w = another(); chmodSync(hub.conf, 0o500); let out = ""; try { for (let i = 0; i < 4; i++) out = await qd(w, "note", "for a full disk"); } finally { chmodSync(hub.conf, 0o700); }
  expect(out).toStartWith("NOT saved: the project memory could not be written to disk"); /* what was not saved does not count towards the three */ expect(texts()).toEqual(before); expect(await qd("", "notes")).not.toContain("for a full disk"); expect((await get("/api/project-memory?project=pm")).list.length).toBe(before.length);
  hub.server!.kill(); await hub.server!.exited; await boot(hub); expect((await get("/api/project-memory?project=pm")).list.length).toBe(before.length); expect(texts()).toEqual(before);        // and a restart changes nothing
}, 30_000);
portTest("the fourth entry of a thread since its last report is refused by whatever way it comes, also after a restart; its own can still be replaced, and another thread and the coordinator can add", async () => {
  const w = another(), no = "NOT saved: you have added 3 entries since your last report"; expect(await qd(w, "note", "w one")).toStartWith("noted"); expect(await boxed(hub.box, w, "note", "w two")).toStartWith("noted"); expect(await at("pm", w, "note", "w three")).toStartWith("noted"); const n = stored().memory.top;
  expect(await qd(w, "note", "w four")).toStartWith(no); expect(await boxed(hub.box, w, "note", "w four")).toStartWith(no); expect(await at("pm", w, "forget", String(n))).toStartWith("removed"); expect(await at("pm", w, "note", "w four")).toStartWith(no);      // added is added, also when it is gone again
  hub.server!.kill(); await hub.server!.exited; await boot(hub); expect(await at("pm", w, "note", "w four")).toStartWith(no); expect(texts()).not.toContain("w four"); expect(await at("pm", w, "replace", String(n - 1), "w two and three")).toStartWith("replaced");
  expect(await at("pm", another(), "note", "of another")).toStartWith("noted"); for (let i = 0; i < 5; i++) expect(await at("pm", "", "note", `of the coordinator ${i}`)).toStartWith("noted");
  const say = (id: string, text: string) => { ASKS.push({ id, project: "pm", as: "lost.klost", argv: ["note", text] }); return until(() => answers.some((x) => x.id === id)); }; const has = () => stored().threads.find((t: any) => t.name === "lost").noted?.length || 0; for (let i = has(); i < 3; i++) expect(await say(`fill-${i}`, `filling ${i}`)).toBe(true); expect(has()).toBe(3); expect(await say("fourth", "from far away")).toBe(true); expect(answers.find((x) => x.id === "fourth").text).toStartWith(no); expect(texts()).not.toContain("from far away"); while (!["ask-1", "ask-2"].includes(ASKS.at(-1)!.id)) ASKS.pop();
}, 60_000);
