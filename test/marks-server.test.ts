// Marks on the sessions of another machine, and what a handover leaves behind, through real servers: a hub and a node, each with an invented
// home folder and a stand-in for `claude`. The page's own rule (home.js) reads what the hub answers, as the page does.
import { afterAll, beforeAll, expect } from "bun:test";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";
// @ts-ignore — a plain browser module
import { listRows, listState, stampOf, stillHandled } from "../public/home.js";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-marks-server-")));
const until = async (what: () => unknown, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(15)) if (await what()) return true; return false; };
const put = (f: string, s: string) => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, s); };
const freePort = () => { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }), p = s.port!; s.stop(true); return p; };
type Machine = { id: string; port: number; home: string; conf: string; proc?: ReturnType<typeof Bun.spawn> };
const machine = (id: string): Machine => ({ id, port: canListen ? freePort() : 0, home: join(T, id, "home"), conf: join(T, id, "conf") });
const hub = machine("hub"), box = machine("box");
const get = (m: Machine, p: string) => fetch(`http://127.0.0.1:${m.port}${p}`).then((r) => r.json()) as Promise<any>;
const post = (m: Machine, p: string, b: object) => fetch(`http://127.0.0.1:${m.port}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json()) as Promise<any>;
const sid = (id: string) => `${id}-0000-4000-8000-000000000000`, talk = (m: Machine, id: string) => join(m.home, ".claude/projects/p", sid(id) + ".jsonl");
const state = (m: Machine, id: string, more: object = {}) => put(join(m.home, ".claude/jobs", id, "state.json"), JSON.stringify({ sessionId: sid(id), name: id, state: "done", tempo: "idle", cwd: join(m.home, "proj"), originCwd: join(m.home, "proj"), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...more }));
const line = (m: Machine, id: string, d: object) => appendFileSync(talk(m, id), JSON.stringify({ timestamp: new Date().toISOString(), uuid: crypto.randomUUID(), ...d }) + "\n");
const said = (m: Machine, id: string, text: string) => line(m, id, { type: "assistant", message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] } });
// a session that has asked something in words and waits; its state still says so after the note was written
const waiting = (m: Machine, id: string, updatedAt = new Date().toISOString()) => state(m, id, { name: "Shop · coordinator", state: "blocked", tempo: "blocked", needs: "Keep 72 hours?", updatedAt });
/** What the page shows of a session, from what the hub answers: "needs", "quiet"…, or "" when it is in none of the groups because it was handled. */
const shown = async (node: string, id: string) => {
  const d = await get(hub, "/api/sessions"), jobs = node ? (await get(hub, "/api/fleet")).nodes[0].data.jobs.map((j: any) => ({ ...j, node })) : d.jobs, k = (j: any) => `${j.node || ""}:${j.id}`;
  const own = (j: any) => (j.phase === "working" ? "working" : j.tempo === "blocked" ? "blocked" : j.state), g: any = listRows({ jobs, codex: [], tmux: [], projects: [] }, { jobs, jobState: (j: any) => listState(own(j), j, { marks: d.marks }), needsText: (n: any) => n || "", outText: () => "",
    aside: (_: string, _a: string, s: any, asks: boolean) => (!asks && stillHandled(s, d.marks.handled[k(s)], !!d.marks.replaced[k(s)]) ? "handled" : "") });
  return Object.keys(g).find((x) => g[x].some((r: any) => r.id === id)) || "";
};
const boot = async (m: Machine) => {
  const log = Bun.file(join(T, m.id, "log"));
  m.proc = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { PATH: process.env.PATH || "", HOME: m.home, TMUX_TMPDIR: T, QUARTERDECK_PORT: String(m.port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: m.conf, QUARTERDECK_DATA_DIR: m.conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: join(m.conf, "box") }, stdout: log, stderr: log });
  if (!(await until(() => get(m, "/api/hello").then(() => true, () => false)))) throw new Error("the test server did not start:\n" + readFileSync(join(T, m.id, "log"), "utf8"));
};
const stop = async (m: Machine) => { m.proc?.kill(); await m.proc?.exited; };

beforeAll(async () => {
  if (!canListen) return;
  for (const m of [hub, box]) {
    mkdirSync(join(m.home, "proj"), { recursive: true });
    // attach: an empty input box; what is sent to it is answered with a note. --bg: a new session.
    put(join(T, m.id, "claude"), `#!${process.execPath}
const { appendFileSync, existsSync, mkdirSync, writeFileSync } = require("node:fs"), a = process.argv.slice(2), H = ${JSON.stringify(m.home)}, now = () => new Date().toISOString();
if (a[0] === "attach") { process.stdin.setRawMode(true); let buf = ""; const rule = "\\u2500".repeat(60); process.stdout.write("\\x1b[H\\x1b[2J" + rule + "\\r\\n\\u276f \\r\\n" + rule + "\\r\\n");
  const say = (type, message) => appendFileSync(H + "/.claude/projects/p/" + a[1] + "-0000-4000-8000-000000000000.jsonl", JSON.stringify({ type, timestamp: now(), message }) + "\\n");
  process.stdin.on("data", (d) => { buf += d; if (buf.endsWith("\\r") && buf.length > 1) { buf = ""; say("user", { role: "user", content: "the request" }); say("assistant", { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "Goal: ship the shop. ".repeat(30) }] }); } });
} else if (a[0] === "--bg") { let n = 1; while (existsSync(H + "/.claude/jobs/dddd000" + n)) n++; const id = "dddd000" + n; mkdirSync(H + "/.claude/jobs/" + id, { recursive: true }); if (a[a.indexOf("-n") + 1] === "slow") Bun.sleepSync(12_000); writeFileSync(H + "/.claude/jobs/" + id + "/state.json", JSON.stringify({ sessionId: "", name: a[a.indexOf("-n") + 1], state: "done", tempo: "idle", cwd: H + "/proj", createdAt: now(), updatedAt: now() })); console.log("started " + id); }
else console.log("[]");
`); chmodSync(join(T, m.id, "claude"), 0o755);
    put(join(m.conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port: m.port, bindTailscale: false, claude: join(T, m.id, "claude"), nodeId: m.id, nodeLabel: m.id, ...(m === hub ? { nodes: [{ id: "box", label: "Box", url: `http://127.0.0.1:${box.port}` }] } : {}) }));
    put(join(m.home, ".claude.json"), JSON.stringify({ projects: { [join(m.home, "proj")]: { hasTrustDialogAccepted: true } } }));
    state(m, "bbbb0001"); put(talk(m, "cccc0001"), ""); said(m, "cccc0001", "NEEDS YOU: keep 72 hours?"); waiting(m, "cccc0001"); put(talk(m, "eeee0001"), ""); said(m, "eeee0001", "ready"); state(m, "eeee0001"); put(talk(m, "ffff0001"), ""); said(m, "ffff0001", "ready"); state(m, "ffff0001", { name: "slow" });
  }
  put(join(hub.conf, "projects.json"), JSON.stringify({ projects: [{ id: "abc123", name: "Shop", instructions: "", roots: [{ node: "", cwd: join(hub.home, "proj") }], maxThreads: 4, mode: "auto", coordinator: { id: "cccc0001", at: 1 }, notes: [], created: 1, threads: [] },
    // two threads whose sessions have the same id, one on each machine
    { id: "eee111", name: "Garden", instructions: "", roots: [{ node: "", cwd: join(hub.home, "proj") + "/garden" }, { node: "box", cwd: join(box.home, "proj") }], maxThreads: 4, mode: "auto", coordinator: null, notes: [], created: 1, threads: [{ name: "far", agent: "claude", node: "box", at: 1, id: "eeee0001", state: "idle", refused: { time: 1, why: "x", head: "abc1234" } }, { name: "near", agent: "claude", node: "", at: 1, id: "eeee0001", state: "idle" },
      ...["box", ""].map((node) => ({ name: node ? "full-far" : "full-near", key: "k", agent: "claude", node, at: 1, id: "ffff0001", state: "idle", noted: [1, 2, 3] }))] }] }));
  // on the other machine it is a thread, whose last merge was refused
  put(join(box.conf, "projects.json"), JSON.stringify({ projects: [{ id: "def456", name: "Shop", instructions: "", roots: [{ node: "", cwd: join(box.home, "proj") }], maxThreads: 4, mode: "auto", coordinator: null, notes: [], created: 1, threads: [{ name: "wires", agent: "claude", node: "", at: 1, id: "cccc0001", state: "idle", refused: { time: 1, why: "x", head: "abc1234" } }] }] }));
  await Promise.all([boot(hub), boot(box)]);
  if (!(await until(async () => (await get(hub, "/api/fleet")).nodes[0].online))) throw new Error("the hub does not see its node");
}, 40_000);
afterAll(async () => { await Promise.all([stop(hub), stop(box)]); rmSync(T, { recursive: true, force: true }); });

portTest("a mark set on the hub's page for another machine's session is kept by the hub, not by that machine, and outlives a restart", async () => {
  const key = "box:bbbb0001"; await post(hub, "/api/marks", { items: [{ key, handled: true, upTo: Date.now(), pinned: true, later: { until: Date.now() + 3600_000, about: "Which?" } }] });
  const kept = async () => { const { marks: m } = await get(hub, "/api/sessions"); return [m.handled[key] > 0, m.pinned[key] > 0, m.later[key]?.about, Object.keys(m.handled).length]; };
  expect(await kept()).toEqual([true, true, "Which?", 1]);                          // …and not on the hub's own session with the same id
  expect((await get(box, "/api/sessions")).marks).toMatchObject({ handled: {}, pinned: {} });
  await stop(hub); await boot(hub); expect(await kept()).toEqual([true, true, "Which?", 1]);
}, 40_000);

portTest("handled holds for what was seen, also where that machine's clock is ahead; an answer that came since stays to be looked at", async () => {
  const at = Date.now() + 300_000; state(box, "bbbb0001", { updatedAt: new Date(at).toISOString() });
  const listed = async () => (await get(hub, "/api/fleet")).nodes[0].data.jobs.find((j: any) => j.id === "bbbb0001"); expect(await until(async () => Date.parse((await listed()).updatedAt) === at)).toBe(true);
  const seen = stampOf(await listed()), tap = async () => (await post(hub, "/api/marks", { items: [{ key: "box:bbbb0001", handled: true, upTo: seen }] })).handled["box:bbbb0001"]; expect(stillHandled(await listed(), await tap())).toBe(true);
  state(box, "bbbb0001", { updatedAt: new Date(at + 500).toISOString() }); expect(await until(async () => Date.parse((await listed()).updatedAt) === at + 500)).toBe(true); expect(stillHandled(await listed(), await tap())).toBe(false);      // the tap comes after it, from a page that has not seen it
}, 20_000);
portTest("a handover, here and on the other machine: the old session is handled and names its successor; the user can take that back, and it stays taken back", async () => {
  expect([await shown("", "cccc0001"), await shown("box", "cccc0001")]).toEqual(["needs", "needs"]);
  await post(hub, "/api/marks", { items: [{ key: ":cccc0001", pinned: true }, { key: "box:cccc0001", pinned: true }] });
  expect(await Promise.all([post(hub, "/api/handoff", { id: "cccc0001" }), post(hub, "/n/box/api/handoff", { id: "cccc0001" })])).toEqual([{ ok: true }, { ok: true }]);
  const marks = async () => (await get(hub, "/api/sessions")).marks; expect(await until(async () => { const r = (await marks()).replaced; return r[":cccc0001"] && r["box:cccc0001"]; }, 25_000)).toBe(true);
  const m = await marks(); expect([m.replaced[":cccc0001"].by, m.replaced["box:cccc0001"].by]).toEqual(["dddd0001", "dddd0001"]); expect(Object.keys(m.pinned)).toEqual(expect.arrayContaining([":dddd0001", "box:dddd0001"])); expect(m.pinned[":cccc0001"] || m.pinned["box:cccc0001"]).toBeUndefined();
  // afterwards the old question is written down once more: later than the mark, but nothing new was said
  const later = new Date(Date.now() + 60_000).toISOString(); for (const x of [hub, box]) waiting(x, "cccc0001", later);
  expect(await until(async () => (await get(hub, "/api/fleet")).nodes[0].data.jobs.some((j: any) => j.id === "cccc0001" && j.updatedAt === later) && (await get(hub, "/api/sessions")).jobs.some((j: any) => j.id === "cccc0001" && j.updatedAt === later))).toBe(true);
  expect([await shown("", "cccc0001"), await shown("box", "cccc0001")]).toEqual(["", ""]);
  for (const x of [hub, box]) { const j = (await get(x, "/api/sessions")).jobs.find((y: any) => y.id === "cccc0001"); expect([j.name, j.state]).toEqual(["Shop · coordinator", "blocked"]); }      // not renamed, not stopped
  expect((await get(hub, "/api/sessions")).projects[0].coordinator.id).toBe("dddd0001");
  const wires = (await get(box, "/api/sessions")).projects[0].threads[0]; expect([wires.id, wires.refused]).toEqual(["dddd0001", null]);      // the new session has a branch of its own
  await post(hub, "/api/marks", { items: [{ key: ":cccc0001", handled: false }, { key: "box:cccc0001", handled: false }] }); await stop(hub); await boot(hub); expect(await until(async () => (await get(hub, "/api/fleet")).nodes[0].online)).toBe(true); await Bun.sleep(4500);
  expect([await shown("", "cccc0001"), await shown("box", "cccc0001")]).toEqual(["needs", "needs"]); expect((await marks()).replaced["box:cccc0001"].by).toBe("dddd0001");
}, 60_000);
portTest("a project's threads follow a handover, wherever they run: the one that was handed over, not another machine's with the same id", async () => {
  const [far, near] = [0, 1].map((n) => async () => (await get(hub, "/api/sessions")).projects.find((p: any) => p.id === "eee111").threads[n]);
  expect(await post(hub, "/api/handoff", { id: "eeee0001" })).toEqual({ ok: true }); expect(await until(async () => (await get(hub, "/api/sessions")).marks.replaced[":eeee0001"], 25_000)).toBe(true);
  const next = (await get(hub, "/api/sessions")).marks.replaced[":eeee0001"].by; await Bun.sleep(3500); /* the other machine's next answer is in */ expect((await near()).id).toBe(next); expect([(await far()).id, (await far()).refused?.head]).toEqual(["eeee0001", "abc1234"]);
  // the project is the hub's, the session the other machine's: the hub is what `qd` asks
  expect(await post(hub, "/n/box/api/handoff", { id: "eeee0001" })).toEqual({ ok: true }); const sends = () => (readFileSync(join(T, "box", "log"), "utf8").match(/\/api\/send job:\w+/g) || []), before = sends().length;
  // from the moment the other machine's answer is in: nothing is waited for here
  let there = ""; expect(await until(async () => (there = (await get(hub, "/api/fleet")).nodes[0].data.marks.replaced[":eeee0001"]?.by || ""), 25_000)).toBe(true);
  expect((await post(hub, "/api/pj", { project: "eee111", argv: ["send", "far", "go on"] })).text).toContain("sent to far"); expect(sends().slice(before)).toEqual([`/api/send job:${there}`]);
  expect((await get(hub, "/api/sessions")).marks.replaced["box:eeee0001"].by).toBe(there); expect(JSON.parse(readFileSync(join(hub.conf, "projects.json"), "utf8")).projects[1].threads[0].id).toBe(there); expect([(await far()).id, (await far()).refused, (await near()).id]).toEqual([there, null, next]);
}, 60_000);
portTest("a thread that is handed over carries on what it has added to the project memory, here and on the other machine: its handoff note is not the report that makes room", async () => {
  const row = (name: string) => JSON.parse(readFileSync(join(hub.conf, "projects.json"), "utf8")).projects[1].threads.find((t: any) => t.name === name), names = ["full-near", "full-far"], listed = async (name: string) => (await get(hub, "/api/sessions")).projects.find((p: any) => p.id === "eee111").threads.find((t: any) => t.name === name);
  expect(await until(() => names.every((n) => row(n).said))).toBe(true);      // what they said before is known: the note is news
  expect(await Promise.all([post(hub, "/api/handoff", { id: "ffff0001" }), post(hub, "/n/box/api/handoff", { id: "ffff0001" })])).toEqual([{ ok: true }, { ok: true }]);
  expect(await until(async () => (await Promise.all(names.map(listed))).every((t) => t.report), 30_000)).toBe(true); expect(names.map((n) => row(n).id)).toEqual(["ffff0001", "ffff0001"]);      // the note was written down as a report while the new session was still starting
  expect(await until(() => names.every((n) => row(n).id !== "ffff0001"), 30_000)).toBe(true); expect(names.map((n) => row(n).noted)).toEqual([[1, 2, 3], [1, 2, 3]]);
  expect((await post(hub, "/api/pj", { project: "eee111", as: "full-near.k", argv: ["note", "a fourth"] })).text).toStartWith("NOT saved: you have added 3 entries");
}, 90_000);
portTest("a machine that does not answer: the hub says which one and why, for the page to put in words", async () => {
  await stop(box); const r = await fetch(`http://127.0.0.1:${hub.port}/n/box/api/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), d: any = await r.json();
  expect(r.status).toBe(502); expect(d.unreachable.label).toBe("Box"); expect(d.unreachable.raw).toMatch(/connect/i);
}, 20_000);
