// /api/stats of a hub with two nodes: one that has hourly and per-session output figures, one with an older version that has not.
// A real server on an invented home folder; the nodes are stand-ins that give a fixed answer.
import { afterAll, beforeAll, expect } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-stats-server-"))), H = join(T, "home"), conf = join(T, "conf"), TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const day = (back: number) => new Date(Date.now() - back * 86400_000).toLocaleDateString("sv"), hours = (at: Record<number, number>) => Array.from({ length: 24 }, (_, i) => at[i] || 0);
const answer = (more: (back: number) => object, top: object) => ({ ready: true, days: Array.from({ length: 14 }, (_, i) => ({ date: day(13 - i), out: 50, inp: 1, cr: 1, turns: 1, prompts: 0, tools: 0, sessions: 1, models: {}, ...more(13 - i) })), quota: null, ...top });
let server: ReturnType<typeof Bun.spawn>, port = 0; const nodes: ReturnType<typeof Bun.serve>[] = [];
const stats = (q = "") => fetch(`http://127.0.0.1:${port}/api/stats?days=14${q}`).then(async (r) => { const x = await r.text(); try { return JSON.parse(x); } catch { throw new Error(`${r.status}: ${x.slice(0, 300)}`); } }) as Promise<any>;
const cache = (v: number, extra: object) => writeFileSync(join(conf, "stats_cache.json"), JSON.stringify({ v, files: {}, updatedAt: new Date().toISOString(), days: Object.fromEntries([0, 1].map((b) => [day(b), { out: 300, inp: 900, cr: 0, cw: 0, turns: 2, prompts: 1, tools: 0, sessions: { reads: 1100, writes: 210 }, models: {}, ...extra }])) }));
beforeAll(async () => {
  if (!canListen) return; mkdirSync(join(H, ".claude/jobs"), { recursive: true }); mkdirSync(conf);
  const serve = (body: object) => { const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => new URL(r.url).pathname === "/api/stats" ? Response.json(body) : new Response("{}", { status: 404 }) }); nodes.push(s); return `http://127.0.0.1:${s.port}`; };
  const fresh = serve(answer(() => ({ hours: hours({ 3: 20, 9: 30 }), topOut: [{ name: "far", href: "#/job/f1", tokens: 150 }, { name: "gone there", href: "", tokens: 5 }] }), { top: [{ name: "far", href: "#/job/f1", tokens: 5000 }], topOut: [{ name: "far", href: "#/job/f1", tokens: 150 }] })), old = serve(answer(() => ({}), { top: [{ name: "older", href: "#/job/o1", tokens: 7000 }] }));
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = probe.port!; probe.stop(true);
  // No real program: codex, asked for its version, would write into the invented home after that has been removed.
  writeFileSync(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: "/usr/bin/false", codex: "/usr/bin/false", tailscale: "/usr/bin/false", nodeId: "desk", nodeLabel: "Desk", nodes: [{ id: "fresh", label: "Fresh", url: fresh }, { id: "old", label: "Old", url: old }] }));
  cache(4, { hours: hours({ 0: 100, 9: 200 }), outs: { reads: 100, writes: 200 } });
  server = Bun.spawn([process.execPath, join(import.meta.dir, "../server.ts")], { env: { PATH: process.env.PATH || "", HOME: H, TZ, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: join(conf, "box") }, stdout: "ignore", stderr: "ignore" });
  for (const end = Date.now() + 15_000; Date.now() < end; await Bun.sleep(50)) if (await fetch(`http://127.0.0.1:${port}/api/hello`).then((r) => r.ok, () => false)) return; throw new Error("the test server did not start");
});
afterAll(async () => { server?.kill(); await server?.exited; for (const n of nodes) n.stop(true); rmSync(T, { recursive: true, force: true }); });

portTest("the hub adds the nodes' hours; an older node is named, not counted as zero hours", async () => {
  const d = await stats(), y = d.days[12]; expect(y.out).toBe(400); expect([y.hours[0], y.hours[3], y.hours[9], y.hours[10]]).toEqual([100, 20, 230, 0]);
  expect(d.machines.map((m: any) => [m.label, m.ok, m.hours])).toEqual([["Desk", true, true], ["Fresh", true, true], ["Old", true, false]]);
  expect(d.days[0].hours[9]).toBe(30);                             // a day on which only the node did something
});
portTest("the busiest sessions by output, over all machines; the older list by whole use is still there", async () => {
  const d = await stats(); expect(d.topOut.map((x: any) => [x.name, x.tokens, x.node])).toEqual([["writes", 200, undefined], ["far", 150, "Fresh"], ["reads", 100, undefined]]); expect(d.topOut[1].href).toBe("#/job/f1/fresh");
  expect(d.top.map((x: any) => [x.name, x.tokens])).toEqual([["older", 7000], ["far", 5000], ["reads", 1100], ["writes", 210]]);
  for (const x of d.topOut) expect(x.tokens).toBeLessThanOrEqual(d.days[13].out);
});
portTest("every day has its own busiest sessions, over all machines; no link where the record is gone; a machine without them is known", async () => {
  const d = await stats(), of = (i: number) => d.days[i].topOut.map((x: any) => [x.name, x.tokens, x.href, x.node]);
  const far = ["far", 150, "#/job/f1/fresh", "Fresh"], gone = ["gone there", 5, "", "Fresh"], mine = [["writes", 200, "", undefined], far, ["reads", 100, "", undefined], gone];
  expect(of(12)).toEqual(mine); expect(of(13)).toEqual(mine); expect(of(3)).toEqual([far, gone]);      // on the older days only the node did something
  expect(d.machines.map((m: any) => m.dayTops)).toEqual([true, true, false]);
});
portTest("while the cache is an older one: no hours and no such list of its own, instead of zeros", async () => {
  cache(2, {}); const own = await stats("&local=1"); expect(own.days.every((x: any) => x.hours === null)).toBe(true); expect(own.topOut).toBeNull(); expect(own.days.some((x: any) => x.topOut)).toBe(false); expect(own.top.length).toBe(2);
  const all = await stats(); expect(all.machines[0].hours).toBe(false); expect(all.days[12].hours[9]).toBe(30); expect(all.topOut.map((x: any) => x.name)).toEqual(["far"]);
});
