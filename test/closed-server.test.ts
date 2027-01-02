// Which waiting sessions still raise a notification, through real servers: a hub with a project, and a node one of its threads runs on. Invented home
// folders and a stand-in for `claude`. No device is registered, so a notification is its line in the server's log.
import { afterAll, beforeAll, expect } from "bun:test";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";
// @ts-ignore — a plain browser module
import { listState } from "../public/home.js";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-closed-server-"))), AHEAD = 300_000;      // so much the node's clock is ahead
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const put = (f: string, s: string) => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, s); };
const freePort = () => { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }), p = s.port!; s.stop(true); return p; };
type Machine = { id: string; port: number; home: string; conf: string; proc?: ReturnType<typeof Bun.spawn> };
const machine = (id: string): Machine => ({ id, port: canListen ? freePort() : 0, home: join(T, id, "home"), conf: join(T, id, "conf") });
const hub = machine("hub"), box = machine("box");
const get = (p: string) => fetch(`http://127.0.0.1:${hub.port}${p}`).then((r) => r.json()) as Promise<any>;
const post = (p: string, b: object) => fetch(`http://127.0.0.1:${hub.port}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json()) as Promise<any>;
const qd = async (...argv: string[]) => (await post("/api/pj", { project: "abc123", argv })).text as string;
const sid = (id: string) => `${id}-0000-4000-8000-000000000000`, talk = (m: Machine, id: string) => join(m.home, ".claude/projects/p", sid(id) + ".jsonl");
const line = (m: Machine, id: string, type: string, more: object, at = Date.now()) => appendFileSync(talk(m, id), JSON.stringify({ type, timestamp: new Date(at).toISOString(), message: { role: type, ...more } }) + "\n");
const said = (m: Machine, id: string, text: string, at?: number) => line(m, id, "assistant", { stop_reason: "end_turn", content: [{ type: "text", text }] }, at), told = (m: Machine, id: string, text: string) => line(m, id, "user", { content: text });
const state = (m: Machine, id: string, name: string, more: object = {}, at = Date.now()) => put(join(m.home, ".claude/jobs", id, "state.json"), JSON.stringify({ sessionId: sid(id), name, state: "done", tempo: "idle", cwd: join(m.home, "proj"), createdAt: new Date(1).toISOString(), updatedAt: new Date(at).toISOString(), ...more }));
const waits = (m: Machine, id: string, name: string, at?: number) => state(m, id, name, { state: "blocked", tempo: "blocked", needs: "Agree to go live?" }, at);
const log = () => readFileSync(join(T, "hub", "log"), "utf8"), pushed = (name: string) => log().split("\n").filter((l) => l.includes(`[notify] ⚑ ${name} —`)).length, held = (name: string) => log().split("\n").filter((l) => l.includes("[notify] held (dealt with)") && l.endsWith(`⚑ ${name}`)).length;
const listed = async (m: Machine, id: string) => (m === hub ? (await get("/api/sessions")).jobs : (await get("/api/fleet")).nodes[0].data.jobs.map((j: any) => ({ ...j, node: "box" }))).find((j: any) => j.id === id);
const thread = async (name: string) => (await get("/api/sessions")).projects[0].threads.find((x: any) => x.name === name);
/** What the page shows, from what the hub answers. */
const shown = async (m: Machine, id: string) => { const d = await get("/api/sessions"), j = await listed(m, id); return listState(j.phase === "working" ? "working" : j.tempo === "blocked" ? "blocked" : j.state, j, { marks: d.marks, projects: d.projects }); };
const TICKS = 4600;                                                              // the server looks every 2 s, and asks the node every 3 s

beforeAll(async () => {
  if (!canListen) return;
  for (const m of [hub, box]) {
    mkdirSync(join(m.home, "proj"), { recursive: true }); put(join(T, m.id, "claude"), "#!/bin/sh\necho '[]'\n"); chmodSync(join(T, m.id, "claude"), 0o755);
    put(join(m.conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port: m.port, bindTailscale: false, claude: join(T, m.id, "claude"), tailscale: "/usr/bin/false", lang: "en", nodeId: m.id, nodeLabel: m.id, ...(m === hub ? { nodes: [{ id: "box", label: "Box", url: `http://127.0.0.1:${box.port}` }] } : {}) }));
  }
  for (const [m, id, name] of [[hub, "aaaa0001", "near"], [box, "aaaa0001", "far"], [hub, "aaaa0002", "asks"], [hub, "aaaa0003", "plain"], [hub, "aaaa0004", "marked"], [hub, "aaaa0005", "old"], [hub, "aaaa0007", "helped"]] as const) { put(talk(m, id), ""); told(m, id, "do it"); const at = Date.now() + (m === box ? AHEAD : 0); said(m, id, "Agree to go live?", at); state(m, id, name, {}, at); }
  for (const [id, name] of [["aaaa0008", "longago"], ["aaaa0009", "dayold"]] as const) { const at = Date.now() - (id === "aaaa0008" ? 49 : 47) * 3600_000; put(talk(hub, id), ""); line(hub, id, "user", { content: "do it" }, at - 1000); said(hub, id, "Agree to go live?", at); state(hub, id, name, {}, at); }
  // a dialog that has been open for an hour: nothing was written since
  told(hub, "aaaa0005", "go on"); waits(hub, "aaaa0005", "old", Date.now() - 3590_000); utimesSync(talk(hub, "aaaa0005"), Date.now() / 1000 - 3600, Date.now() / 1000 - 3600);
  const t = (name: string, node: string, id: string, more: object = {}) => ({ name, agent: "claude", node, at: 1, id, state: "idle", ...more });
  put(join(hub.conf, "projects.json"), JSON.stringify({ projects: [{ id: "abc123", name: "Shop", instructions: "", roots: [{ node: "", cwd: join(hub.home, "proj") }], maxThreads: 9, mode: "auto", coordinator: null, notes: [], created: 1, threads: [t("near", "", "aaaa0001"), t("far", "box", "aaaa0001"), t("asks", "", "aaaa0002"), t("old", "", "aaaa0005"), t("helped", "", "aaaa0007"),
    { name: "cx-done", agent: "codex", node: "", at: 1, tmux: "cx-ab11", state: "idle", done: Date.now() + 3600_000 }, { name: "cx-open", agent: "codex", node: "", at: 1, tmux: "cx-ab12", state: "idle" }] }] }));
  await Promise.all([hub, box].map(async (m) => {
    const out = Bun.file(join(T, m.id, "log")); m.proc = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { PATH: process.env.PATH || "", HOME: m.home, TMUX_TMPDIR: T, QUARTERDECK_PORT: String(m.port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: m.conf, QUARTERDECK_DATA_DIR: m.conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: join(m.conf, "box") }, stdout: out, stderr: out });
    if (!(await until(() => fetch(`http://127.0.0.1:${m.port}/api/hello`).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + readFileSync(join(T, m.id, "log"), "utf8"));
  }));
  if (!(await until(async () => (await get("/api/fleet")).nodes[0].online))) throw new Error("the hub does not see its node"); await Bun.sleep(TICKS);      // what is there now is the starting point
}, 50_000);
afterAll(async () => { for (const m of [hub, box]) { m.proc?.kill(); await m.proc?.exited; } rmSync(T, { recursive: true, force: true }); });

portTest.concurrent("a finished thread's last words raise no notification, here and on the other machine, also not when it is opened again; new words do", async () => {
  for (const name of ["near", "far"]) expect(await qd("done", name)).toContain("is marked finished");
  waits(hub, "aaaa0001", "near"); waits(box, "aaaa0001", "far", Date.now() + AHEAD);                 // Claude Code writes its state down late
  expect(await until(() => held("near") && held("[Box] far"))).toBe(true); expect([await shown(hub, "aaaa0001"), await shown(box, "aaaa0001")]).toEqual(["done", "done"]);
  for (const name of ["near", "far"]) expect(await qd("reopen", name)).toContain("open again");
  await Bun.sleep(TICKS); expect([await shown(hub, "aaaa0001"), await shown(box, "aaaa0001")]).toEqual(["blocked", "blocked"]); expect([pushed("near"), pushed("[Box] far")]).toEqual([0, 0]);
  for (const [m, name] of [[hub, "near"], [box, "far"]] as const) { told(m, "aaaa0001", "one more thing"); state(m, "aaaa0001", name, { state: "working", tempo: "active" }); } await Bun.sleep(TICKS);
  for (const [m, name] of [[hub, "near"], [box, "far"]] as const) { const at = Date.now() + (m === box ? AHEAD : 0); said(m, "aaaa0001", "And this?", at); waits(m, "aaaa0001", name, at); } expect(await until(() => pushed("near") === 1 && pushed("[Box] far") === 1)).toBe(true);
}, 60_000);
portTest.concurrent("a dialog on a finished thread's screen does: it is open again and asks", async () => {
  expect(await qd("done", "asks")).toContain("is marked finished"); expect((await thread("asks")).state).toBe("done");
  told(hub, "aaaa0002", "run it"); await Bun.sleep(30); waits(hub, "aaaa0002", "asks"); expect(await until(() => pushed("asks") === 1)).toBe(true); expect(await shown(hub, "aaaa0002")).toBe("blocked"); expect(await until(async () => (await thread("asks")).state === "asking")).toBe(true);
}, 30_000);
portTest.concurrent("a dialog that has been open for an hour is still one: the thread asks, and cannot be marked finished", async () => {
  expect((await listed(hub, "aaaa0005")).phase).toBe("waiting"); expect((await thread("old")).state).toBe("asking"); expect(await qd("done", "old")).toContain("waits at a question");
}, 20_000);
portTest.concurrent("done says what is true: refused while a sub-agent still runs and the session waits, by the coordinator and by the button; possible once that has ended", async () => {
  const runs = { inFlight: { tasks: 1, queued: 0, kinds: ["local_agent"] } }, button = () => post("/api/project", { op: "done", id: "abc123", thread: "helped" });
  state(hub, "aaaa0007", "helped", { state: "blocked", tempo: "blocked", needs: "May I?", ...runs }); await Bun.sleep(1300); const no = await qd("done", "helped"); expect(no).toContain("NOT marked finished"); expect(no).toContain("sub-agent"); expect((await button()).error).toContain("sub-agent"); expect((await thread("helped")).done).toBe(0); expect(await shown(hub, "aaaa0007")).toBe("blocked");
  state(hub, "aaaa0007", "helped", { state: "working", ...runs }); await Bun.sleep(1300); const yes = await qd("done", "helped"); expect(yes).toContain("is marked finished"); expect(yes).toContain("sub-agent"); await qd("reopen", "helped");
  waits(hub, "aaaa0007", "helped"); await Bun.sleep(1300); expect(await qd("done", "helped")).toContain("has left the user's lists"); expect(await shown(hub, "aaaa0007")).toBe("done");
}, 30_000);
portTest.concurrent("what still runs after the turn: a sub-agent may put a dialog on the screen, a command cannot", async () => {
  const runs = async (kinds: unknown) => { state(hub, "aaaa0006", "busy", { state: "working", inFlight: { tasks: 1, queued: 0, kinds } }); await Bun.sleep(1300); const j = await listed(hub, "aaaa0006"); return [j.bg, !!j.subagent]; };
  expect([await runs(["local_bash"]), await runs(["local_bash", "local_agent"]), await runs(undefined)]).toEqual([[1, false], [1, true], [1, true]]);
}, 20_000);
portTest.concurrent("any other session's words do; once handled, the same words written down again do not", async () => {
  waits(hub, "aaaa0003", "plain"); expect(await until(() => pushed("plain") === 1)).toBe(true);
  const { saidAt } = await listed(hub, "aaaa0004"); await post("/api/marks", { items: [{ key: ":aaaa0004", later: { until: Date.now() + 3600_000, about: "x", done: true, said: saidAt } }] });
  waits(hub, "aaaa0004", "marked"); expect(await until(() => held("marked"))).toBe(true); expect([pushed("marked"), await shown(hub, "aaaa0004")]).toEqual([0, "done"]);
}, 30_000);
portTest.concurrent("a finished Codex thread's hook raises none, an open one's does", async () => {
  for (const [tmux, message] of [["cx-ab11", "closed"], ["cx-ab12", "open"]]) await post("/api/notify", { agent: "codex", event: "needs", tmux, message });
  const of = (n: string) => log().includes(`[notify] ⚑ codex · ${n} —`); expect(await until(() => of("cx-ab12"))).toBe(true); await Bun.sleep(300); expect(of("cx-ab11")).toBe(false);
}, 20_000);
portTest.concurrent("words of more than 48 hours ago raise none when their state is written again; younger ones and new ones do", async () => {
  waits(hub, "aaaa0008", "longago"); waits(hub, "aaaa0009", "dayold"); expect(await until(() => held("longago") && pushed("dayold") === 1)).toBe(true); expect([pushed("longago"), await shown(hub, "aaaa0008"), await shown(hub, "aaaa0009")]).toEqual([0, "earlier", "blocked"]);
  told(hub, "aaaa0008", "go on"); state(hub, "aaaa0008", "longago", { state: "working", tempo: "active" }); await Bun.sleep(TICKS); said(hub, "aaaa0008", "And this?"); waits(hub, "aaaa0008", "longago"); expect(await until(() => pushed("longago") === 1)).toBe(true); expect(await shown(hub, "aaaa0008")).toBe("blocked");
}, 40_000);
