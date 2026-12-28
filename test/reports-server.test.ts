// Reports from a thread to its coordinator through a real server: written down, held, delivered, seen. Invented home folder; the stand-in for
// `claude` shows the screens the test writes, notes every key it is sent, and answers `/qd-post` like the real courier — or not, as the test says.
import { afterAll, beforeAll, expect } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-reports-server-"))), H = join(T, "home"), P = join(H, "proj"), W = join(H, "work-tree"), REPO = join(P, "repo"), conf = join(T, "conf"), JOBS = join(H, ".claude/jobs"), SESS = join(H, ".claude/projects/p"), bin = join(H, ".local/bin"), log = join(T, "log");
const env: Record<string, string> = { PATH: process.env.PATH || "", HOME: H, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const put = (f: string, s: string | Uint8Array) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, s); };
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const until = async (what: () => unknown, ms = 25_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(100)) if (await what()) return true; return false; };
const sid = (id: string) => `${id}-0000-4000-8000-000000000000`, talk = (id: string) => join(SESS, sid(id) + ".jsonl");
const RULE = "─".repeat(60), CLEAR = `answer\n${RULE}\n❯ \n${RULE}\n  footer`, MENU = `${RULE}\n  Ask · Colour\n\n  Which colour?\n\n  ❯ 1. Red\n    2. Blue\n\n  ↑/↓ to navigate · enter to select · esc to cancel\n${RULE}`, DRAFT = CLEAR.replace("❯ ", "❯ half a sentence of the user");
const screen = (id: string, s: string) => put(join(T, "screen-" + id), s), typed = (id: string) => read(join(T, "typed-" + id));
/** How the courier behaves for a coordinator: "ok", "none" (this Claude Code does not know it), "lost" (says it was delivered, but nothing arrives). */
const courier = (id: string, how: string) => put(join(T, "courier-" + id), how), couriers = (id: string) => read(join(T, "couriers")).split("\n").filter((l) => l.includes(sid(id))).length;
const line = (id: string, d: object) => appendFileSync(talk(id), JSON.stringify({ timestamp: new Date().toISOString(), uuid: crypto.randomUUID(), ...d }) + "\n");
const asked = (id: string, text: string) => line(id, { type: "user", message: { role: "user", content: text } }), said = (id: string, text: string) => line(id, { type: "assistant", message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] } });
const state = (id: string, more: object = {}) => put(join(JOBS, id, "state.json"), JSON.stringify({ sessionId: sid(id), name: id, state: "done", tempo: "idle", cwd: P, originCwd: P, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), inFlight: { tasks: 0, queued: 0, kinds: [] }, ...more }));
const heard = (id: string) => read(talk(id)).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((d) => d.type === "user" && String(d.message.content).includes("[report from thread")).map((d) => String(d.message.content));
let port = 0, server: ReturnType<typeof Bun.spawn>;
const url = (p: string) => `http://127.0.0.1:${port}${p}`, get = (p: string) => fetch(url(p)).then((r) => r.json()) as Promise<any>, post = (p: string, b: object) => fetch(url(p), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json()) as Promise<any>;
const project = async (id: string) => (await get("/api/sessions")).projects.find((p: any) => p.id === id), thread = async (id: string, n = 0) => (await project(id)).threads[n];
const record = (p: string, n: number) => JSON.parse(read(join(conf, "reports", p, n + ".json")) || "null");
const qd = async (p: string, ...a: string[]) => { const x = Bun.spawn([process.execPath, join(import.meta.dir, "../scripts/qd"), "--port", String(port), "-p", p, ...a], { env, stdout: "pipe" }); return new Response(x.stdout).text(); };
const g = (dir: string, ...a: string[]) => { const p = Bun.spawnSync(["git", "-C", dir, ...a], { env, stdout: "pipe", stderr: "pipe" }); if (p.exitCode) throw new Error(p.stderr.toString()); return p.stdout.toString().trim(); };

// project id → its coordinator and its thread
const ids = { a1: ["aaaa0001", "bbbb0001"], a2: ["aaaa0002", "bbbb0002"], a3: ["aaaa0003", "bbbb0003"], a4: ["aaaa0004", "bbbb0004"], a5: ["aaaa0005", "bbbb0005"], a6: ["aaaa0006", "bbbb0006"], a7: ["aaaa0007", "bbbb0007"], a8: ["aaaa0008", "bbbb0008"], a9: ["aaaa0009", "bbbb0009"], b1: ["aaaa0010", "bbbb0010"], b2: ["aaaa0012", "bbbb0012"] } as const;
const boot = async () => {
  const out = Bun.file(log); server = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { ...env, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf }, stdout: out, stderr: out });
  if (!(await until(() => fetch(url("/api/hello")).then((r) => r.ok, () => false), 15_000))) throw new Error("the test server did not start:\n" + read(log));
};
const CX1 = "01a2bd7e-68f4-7cc0-a7f3-00000000000b", cx1 = join(H, ".codex/sessions/2026/12/28", `rollout-${CX1}.jsonl`), R1 = join(H, "codex-repo");
const codexTurn = (text: string) => appendFileSync(cx1, [{ type: "event_msg", payload: { type: "task_started" } }, { type: "response_item", payload: { type: "message", role: "assistant", id: crypto.randomUUID(), content: [{ type: "output_text", text }] } }, { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1, total_tokens: 4321 } } } }, { type: "event_msg", payload: { type: "task_complete" } }].map((x) => JSON.stringify({ timestamp: new Date().toISOString(), ...x })).join("\n") + "\n");
const CX = "01a2bd7e-68f4-7cc0-a7f3-00000000000a", cxFile = join(H, ".codex/sessions/2026/12/28", `rollout-${CX}.jsonl`);
beforeAll(async () => {
  if (!canListen) return;
  for (const d of [P, conf, SESS, JOBS, bin]) mkdirSync(d, { recursive: true });
  put(join(bin, "claude"), `#!${process.execPath}
const { appendFileSync, readFileSync, writeSync } = require("node:fs"), T = ${JSON.stringify(T)}, a = process.argv.slice(2), read = (f) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const user = (sid, content, more = {}) => appendFileSync(${JSON.stringify(SESS)} + "/" + sid + ".jsonl", JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content }, ...more }) + "\\n" + JSON.stringify({ type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "noted" }] } }) + "\\n");
if (a[0] === "attach") { const id = a[1]; process.stdin.setRawMode(true); let buf = "", was = "";
  process.stdin.on("data", (d) => { appendFileSync(T + "/typed-" + id, d); buf += d; if (buf.endsWith("\\r") && buf.length > 1) { const t = buf.replace(/\\x1b\\[20[01]~/g, "").replace(/\\r$/, ""); buf = ""; if (t && !read(T + "/screen-" + id).includes("to navigate")) user(id + "-0000-4000-8000-000000000000", t); } });
  setInterval(() => { const s = read(T + "/screen-" + id); if (s !== was) { was = s; writeSync(1, "\\x1b[H\\x1b[2J" + s.replace(/\\n/g, "\\r\\n")); } }, 50);
} else if (a[0] === "-p") { const [, sid, file] = a[1].split(" "), how = read(T + "/courier-" + sid.slice(0, 8)) || "ok"; appendFileSync(T + "/couriers", sid + " " + process.env.ANTHROPIC_BASE_URL + "\\n"); if (how === "none") process.exit(1);
  if (how === "ok") user(sid, 'Another Claude session sent a message:\\n<cross-session-message from="uds:x" from-name="Quarterdeck" from-plugin="qd-post">\\n' + readFileSync(file, "utf8") + "\\n</cross-session-message>\\n\\nThis came from another Claude session", { isMeta: true, origin: { kind: "peer", plugin: "qd-post" } });
  console.log(JSON.stringify({ result: 'qd-post: {"isDelivered":true}' }));
} else console.log("[]");\n`); chmodSync(join(bin, "claude"), 0o755);
  put(join(bin, "tmux"), `#!/bin/sh\necho "$*" >> "${T}/tmux"\n[ "$1" = list-sessions ] && printf 'cx-ab12\\t1\\t0\\t1\\t${P}\\tcodex\\n'\nexit 0\n`); chmodSync(join(bin, "tmux"), 0o755);
  // a repository with a thread's branch in a working copy of its own
  mkdirSync(REPO); g(REPO, "init", "-q", "-b", "main"); g(REPO, "config", "user.name", "Alex"); g(REPO, "config", "user.email", "alex@example.com"); put(join(REPO, "a.txt"), "a\n"); g(REPO, "add", "-A"); g(REPO, "commit", "-qm", "base");
  g(REPO, "worktree", "add", "-q", "-b", "thread-x", W); put(join(W, "bild ü.png"), "PNGDATA"); g(W, "add", "-A"); g(W, "commit", "-qm", "picture"); put(join(W, "draft.md"), "x");
  g(REPO, "worktree", "add", "-q", "-b", "thread-y", W + "-y"); put(join(W + "-y", "y.txt"), "y"); g(W + "-y", "add", "-A"); g(W + "-y", "commit", "-qm", "y");
  for (const [c, t] of Object.values(ids)) { state(c); state(t); screen(c, CLEAR); screen(t, CLEAR); put(talk(c), ""); said(c, "ready"); put(talk(t), ""); asked(t, "do it"); }
  state(ids.a1[1], { worktreePath: W, worktreeBranch: "thread-x", originCwd: REPO }); state(ids.a8[1], { worktreePath: W + "-y", worktreeBranch: "thread-y", originCwd: REPO }); said(ids.a8[1], "said before the server ran");
  put(talk(ids.a4[1]), JSON.stringify({ type: "attachment", attachment: { type: "hook_success" } }) + "\n");                     // a4: listed, nothing said yet
  const reports = (p: string, n: number, more: object) => put(join(conf, "reports", p, n + ".json"), JSON.stringify({ project: p, n, thread: "x", agent: "claude", node: "", at: 1, state: "idle", text: "t", msg: "", files: [], block: null, delivery: { state: "delivered", tries: 1 }, ...more }));
  // a7: a record whose files point out of the working copy, as a damaged or hostile one could
  put(join(T, "secret.png"), "SECRET"); mkdirSync(join(H, "pics")); put(join(H, "pics/ok.png"), "OK"); symlinkSync(join(T, "secret.png"), join(H, "pics/link.png"));
  reports("a7", 1, { files: ["ok.png", "../../secret.png", "link.png", join(T, "secret.png"), "gone.png"], dir: join(H, "pics"), root: P });
  // a9: a reviewer's report not delivered yet, and one that was sent for the last time long ago and never seen
  reports("a9", 1, { thread: "review-x", agent: "codex", text: "REVIEW of x: OK", delivery: { state: "waiting", tries: 0 } });
  reports("a7", 2, { text: "never seen", delivery: { state: "sent", tries: 5, sentAt: 1, to: ids.a7[0], from: 0 } });
  // a Codex session in the middle of a long turn: more than a megabyte since it began, and a command that has been quiet for five minutes
  put(cxFile, JSON.stringify({ timestamp: new Date().toISOString(), type: "session_meta", payload: { id: CX, cwd: P, originator: "codex-tui", cli_version: "0.180.0", source: "vscode", thread_source: "user" } }) + '\n{"type":"event_msg","payload":{"type":"task_started"}}\n' + ('{"type":"response_item","payload":{"type":"x","t":"' + "o".repeat(1000) + '"}}\n').repeat(1300)); utimesSync(cxFile, Date.now() / 1000 - 300, Date.now() / 1000 - 300);
  const one = (id: string, [c, t]: readonly string[], th: object = {}) => ({ id, name: id, instructions: "", roots: [{ node: "", cwd: P }], maxThreads: 4, mode: "auto", coordinator: { id: c, at: 1 }, notes: [], created: 1, threads: [{ name: "x", agent: "claude", node: "", at: 1, id: t, state: "working", said: "", ...th }] });
  // c1: a Codex thread that works straight in a repository
  put(cx1, JSON.stringify({ timestamp: new Date().toISOString(), type: "session_meta", payload: { id: CX1, cwd: R1, originator: "codex-tui", cli_version: "0.180.0", source: "vscode", thread_source: "user" } }) + "\n"); state("aaaa0011"); screen("aaaa0011", CLEAR); put(talk("aaaa0011"), ""); said("aaaa0011", "ready");
  mkdirSync(R1); g(R1, "init", "-q", "-b", "main"); g(R1, "config", "user.name", "Alex"); g(R1, "config", "user.email", "alex@example.com"); put(join(R1, "old.txt"), "old"); g(R1, "add", "-A"); g(R1, "commit", "-qm", "base"); put(join(R1, "was-dirty.txt"), "the user's");
  const rows: any[] = Object.entries(ids).map(([id, x]) => one(id, x)); const row = (id: string) => rows.find((r) => r.id === id);
  delete row("a8").threads[0].said; row("a8").threads[0].state = "idle"; row("b2").threads[0].name = "review-y"; row("b2").threads.push({ name: "far", agent: "claude", node: "n1", at: 1, id: "cccc0001", state: "idle", said: "" }); row("a9").threads.push({ name: "review-x", agent: "codex", node: "", at: 1, tmux: "cx-ab12", state: "idle", said: "" });
  rows.push({ ...one("c1", ["aaaa0011", ""]), roots: [{ node: "", cwd: R1 }], threads: [{ name: "x", agent: "codex", node: "", at: 1, tmux: "cx-cd34", codexId: CX1, state: "working", said: "" }] });
  put(join(conf, "projects.json"), JSON.stringify({ projects: rows }));
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true);
  put(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(bin, "claude"), tailscale: "/usr/bin/false", codex: "/usr/bin/false", lang: "en", nodes: [{ id: "n1", label: "N1", url: "http://127.0.0.1:1" }] })); await boot();
}, 20_000);
afterAll(async () => { server?.kill(); await server?.exited; rmSync(T, { recursive: true, force: true }); });

const LONG = "RESULT: The long one is done.\nNEEDS THE USER: 1. Merge it? 2. Keep the old name?\nNOT VERIFIED: the phone\n\n" + "é\t".repeat(5940) + "\nLAST-LINE-MARK";
portTest.concurrent("a report of 12,000 characters: its end and a line about the cut arrive; the record has all of it, its files and its opening lines; pictures are served from it", async () => {
  const [c, t] = ids.a1; expect(LONG.length).toBeGreaterThan(11_900); said(t, LONG);
  expect(await until(() => heard(c).length)).toBe(true); const s = heard(c)[0];
  expect(s).toContain("[report from thread x (claude)] It has stopped. Its last message: (report #1)\nRESULT: The long one"); expect(s).toContain("LAST-LINE-MARK"); expect(s).toMatch(/\[… \d+ characters left out here\. To read all of it: .*scripts\/qd" --port \d+ -p a1 report x 1 …\]/);
  expect(s).toContain("Files it added or changed (2): bild ü.png, draft.md"); expect(await qd("a1", "report", "x")).toBe(LONG); expect(await qd("a1", "report", "x", "1")).toBe(LONG); expect(await qd("a1", "read", "x")).toContain("LAST-LINE-MARK");
  expect(await until(async () => (await thread("a1")).report?.delivery === "delivered", 6000)).toBe(true); const x = await thread("a1");
  expect(x.report).toMatchObject({ n: 1, result: "The long one is done.", needs: ["Merge it?", "Keep the old name?"], unverified: ["the phone"] }); expect((await project("a1")).trips).toBe(1);
  expect(record("a1", 1)).toMatchObject({ branch: "thread-x", head: g(W, "rev-parse", "--short", "HEAD"), text: LONG }); expect(record("a1", 1).stat).toContain("1 file changed");
  expect(await qd("a1", "reports")).toMatch(/^#1  x  .*stopped  delivered  — The long one is done\./);
  const r = await get("/api/report?project=a1&n=1"); expect(r.text).toBe(LONG); expect(r.text.slice(r.details).trimStart().startsWith("é\t")).toBe(true); expect(r.pictures).toEqual([0]); expect(r.dir).toBeUndefined();
  const pic = await fetch(url("/api/report-picture?project=a1&n=1&file=0")); expect([pic.status, pic.headers.get("content-type"), await pic.text()]).toEqual([200, "image/png", "PNGDATA"]); expect(pic.headers.get("content-security-policy")).toContain("sandbox");
  // the page's conversation shows it as a report, too
  const evs: any[] = [], ws = new WebSocket(url("/ws/tail?session=" + sid(c)).replace("http", "ws")); ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); if (d.t === "events") evs.push(...d.evs); };
  expect(await until(() => evs.some((e) => e.k === "user" && e.text.startsWith("[report from thread x (claude)]") && e.text.endsWith("draft.md")), 5000)).toBe(true); ws.close();
  expect((await fetch(url("/api/report-picture?project=a1&n=1&file=1"))).status).toBe(404); expect(read(join(T, "couriers"))).toContain(`${sid(c)} http://127.0.0.1:9\n`);   // and no model can be reached from there
}, 45_000);
portTest.concurrent("the listing carries a reviewer's verdict and is where a decision for the user is found; a machine that never answered closes nobody's session", async () => {
  const [c, t] = ids.b2; said(t, "RESULT: REVIEW of y: PROBLEMS — one mistake\nNEEDS THE USER: 1. Is this wanted?\nNOT VERIFIED: nothing\n\n1. a.ts:3 loses a line"); expect(await until(() => heard(c).length)).toBe(true); expect(await until(async () => (await thread("b2")).state === "done", 8000)).toBe(true);
  expect((await thread("b2")).report).toMatchObject({ needs: ["Is this wanted?"], unverified: [], review: { of: "y", verdict: "PROBLEMS", first: "a.ts:3 loses a line" } }); await Bun.sleep(3000); expect(record("b2", 2)).toBeNull(); expect(heard(c).join()).not.toContain("has been closed");
}, 40_000);
portTest.concurrent("a thread that waits at a question is reported once, and one whose session is closed", async () => {
  const [c, t] = ids.a9; asked(t, "choose"); state(t, { state: "working", tempo: "blocked", needs: "Which colour?", updatedAt: new Date(Date.now() + 5000).toISOString() }); expect(await until(() => heard(c).some((s) => s.includes("own view: Which colour?. This is")))).toBe(true);
  rmSync(join(JOBS, t), { recursive: true }); expect(await until(() => heard(c).some((s) => s.includes("Its session has been closed")))).toBe(true); expect(heard(c).filter((s) => s.includes("Which colour?")).length).toBe(1);
}, 60_000);
portTest.concurrent("the length up to which a report is sent whole is a setting of the project", async () => {
  const set = async (reportLimit: number) => { await post("/api/project", { op: "update", id: "a7", reportLimit }); return (await project("a7")).reportLimit; }; expect([await set(3000), await set(5), await set(0)]).toEqual([3000, 1000, 8000]);
});
portTest.concurrent("the picture endpoint refuses what is outside the working copy: '..', a link, an absolute path, a path in the request", async () => {
  const at = (q: string) => fetch(url("/api/report-picture?project=a7&n=1&" + q)); const ok = await at("file=0"); expect([ok.status, await ok.text()]).toEqual([200, "OK"]);
  for (const q of ["file=1", "file=2", "file=3", "file=4", "file=9", "file=-1", "file=ok.png", "file=../pics/ok.png", ""]) { const r = await at(q); expect(r.status).toBe(404); expect(await r.text()).not.toContain("SECRET"); }
});
portTest.concurrent("held while a menu is open: nothing is sent and the menu gets no key; it arrives when the menu is gone", async () => {
  const [c, t] = ids.a2; screen(c, MENU); said(t, "finished A2"); expect(await until(() => record("a2", 1)?.delivery.why === "a menu is open at the coordinator")).toBe(true); await Bun.sleep(4000);
  expect([heard(c).length, couriers(c), typed(c), (await thread("a2")).report.delivery, (await project("a2")).trips]).toEqual([0, 0, "", "waiting", 0]);
  screen(c, CLEAR); expect(await until(() => heard(c).length === 1, 8000)).toBe(true); expect(heard(c)[0]).toContain("finished A2");
}, 50_000);
portTest.concurrent("typed only where nothing is written: with a Claude Code that cannot take messages, a half-written text of the user holds it", async () => {
  const [c, t] = ids.a5; courier(c, "none"); screen(c, DRAFT); said(t, "finished \x1b[201~\x03A5"); expect(await until(() => String(record("a5", 1)?.delivery.why).includes("input box"))).toBe(true); await Bun.sleep(3000); expect(typed(c)).toBe("");
  screen(c, CLEAR); expect(await until(() => record("a5", 1).delivery.state === "delivered", 15_000)).toBe(true); expect(heard(c).length).toBe(1); expect(typed(c)).toContain("finished [201~A5"); expect(typed(c).split("\x1b[201~").length).toBe(2);   // what a thread writes cannot end the paste and press keys
  expect(record("a5", 1).delivery.via).toBe("typed");
}, 50_000);
portTest.concurrent("no report while something of the thread runs in the background; one when it has ended", async () => {
  const [c, t] = ids.a3; state(t, { state: "working", inFlight: { tasks: 1, queued: 0, kinds: ["local_bash"] } }); said(t, "started it"); await Bun.sleep(12_000);
  expect([record("a3", 1), heard(c).length, (await thread("a3")).state]).toEqual([null, 0, "working"]);
  state(t); asked(t, "<task-notification>done</task-notification>"); said(t, "it has ended"); expect(await until(() => heard(c).length)).toBe(true); await Bun.sleep(7000); expect(heard(c).length).toBe(1); expect(heard(c)[0]).toContain("it has ended"); expect(record("a3", 2)).toBeNull();
}, 60_000);
portTest.concurrent("a thread that has said nothing is never reported; when it speaks it is, once, and again only for a new message", async () => {
  const [c, t] = ids.a4; await Bun.sleep(12_000); expect((await thread("a4")).state).toBe("starting"); asked(t, "do it"); line(t, { type: "system", subtype: "turn_duration" }); await Bun.sleep(10_000);
  expect([record("a4", 1), heard(c).length]).toEqual([null, 0]); expect(read(log)).not.toContain("(it wrote nothing)");
  said(t, "done"); expect(await until(() => heard(c).length === 1)).toBe(true); line(t, { type: "system", subtype: "turn_duration" }); await Bun.sleep(9000); expect(heard(c).length).toBe(1);
  asked(t, "once more"); said(t, "done"); expect(await until(() => heard(c).length === 2)).toBe(true);                             // the same word, but another message
}, 90_000);
portTest.concurrent("what the user writes to a thread from the page comes with its next report; what the coordinator sends does not", async () => {
  const [c, t] = ids.a6; await post("/api/send", { target: "job:" + t, text: "Use the blue one,\nplease" }); await post("/api/send", { target: "job:" + t, text: "/rename Blue" }); expect(await qd("a6", "send", "x", "and be quick")).toContain("sent to x");
  said(t, "blue it is"); expect(await until(() => heard(c).some((s) => s.includes("blue it is")))).toBe(true); const s = heard(c).find((x) => x.includes("blue it is"))!;
  expect(record("a6", 1).user.concat(record("a6", 2)?.user || [])).toEqual(["Use the blue one,\nplease"]); expect(heard(c).join("\n")).toContain('The user wrote to this thread directly: "Use the blue one,\\nplease"'); expect(s).not.toContain("be quick");
  asked(t, "more"); said(t, "second answer"); expect(await until(() => heard(c).some((x) => x.includes("second answer")))).toBe(true); expect(heard(c).find((x) => x.includes("second answer"))).not.toContain("The user wrote");
}, 60_000);
portTest.concurrent("a message that says it was delivered but never arrives is sent again, typed; one never seen after five tries is shown as not delivered", async () => {
  const [c, t] = ids.b1; courier(c, "lost"); said(t, "finished B1"); expect(await until(() => record("b1", 1)?.delivery.state === "sent")).toBe(true); expect(heard(c).length).toBe(0); expect((await project("b1")).trips).toBe(0);
  expect(await until(() => record("b1", 1).delivery.state === "delivered", 35_000)).toBe(true); expect(record("b1", 1).delivery).toMatchObject({ via: "typed", tries: 2 }); expect(couriers(c)).toBe(1); expect(heard(c).length).toBe(1);
  expect(record("a7", 2).delivery.state).toBe("failed"); expect((await project("a7")).undelivered).toBe(1); expect(await qd("a7", "reports")).toContain("NOT DELIVERED"); expect(read(log)).toContain("report #2 of x NOT delivered after 5 tries");
}, 60_000);
portTest.concurrent("a reviewer's Codex terminal is closed by its exact name once its report has arrived; a long Codex turn is not taken for finished", async () => {
  expect(await until(() => read(join(T, "tmux")).includes("kill-session"), 15_000)).toBe(true); expect(read(join(T, "tmux")).split("\n").filter((l) => l.includes("kill"))).toEqual(["kill-session -t =cx-ab12"]);
  expect(record("a9", 1).delivery.state).toBe("delivered"); expect((await thread("a9", 1)).state).toBe("done"); expect((await get("/api/sessions")).codex.find((x: any) => x.id === CX).state).toBe("working");
  expect((await fetch(url("/api/codex/close"), { method: "POST", headers: { "content-type": "application/json" }, body: '{"tmux":"cx-ab12x"}' })).status).toBe(400);
}, 30_000);
portTest.concurrent("a thread at rest from before there were records is not reported again; its branch merged by hand is no longer ready to merge", async () => {
  expect(await until(async () => (await thread("a8")).land?.ahead === 1)).toBe(true); await Bun.sleep(9000); expect(record("a8", 1)).toBeNull();
  g(REPO, "merge", "-q", "--no-edit", "thread-y"); expect(await until(async () => (await thread("a8")).land?.ahead === 0, 30_000)).toBe(true); expect(await qd("a8", "threads")).not.toContain("ready to merge");
}, 60_000);
portTest.concurrent("a Codex thread that ends a turn and goes on within seconds is reported once; its report names what changed in the folder since the one before", async () => {
  const c = "aaaa0011"; codexTurn("step one"); await Bun.sleep(12_000); expect(record("c1", 1)).toBeNull(); codexTurn("all steps done"); expect(await until(() => heard(c).length === 1, 40_000)).toBe(true);
  expect(record("c1", 1)).toMatchObject({ text: "all steps done", files: [], use: { total: 4321 } });                          // nothing to compare with yet, so nothing is claimed
  put(join(R1, "new.png"), "x"); put(join(R1, "done.txt"), "x"); g(R1, "add", "done.txt"); g(R1, "commit", "-qm", "codex"); codexTurn("made two files"); expect(await until(() => heard(c).length === 2, 40_000)).toBe(true);
  expect(record("c1", 2).files.sort()).toEqual(["done.txt", "new.png"]);
}, 100_000);
// last, by itself: it restarts the server
portTest("what was not delivered survives a restart and is sent then, in order; so is what waited for a paused project", async () => {
  const [c, t] = ids.a2, before = heard(c).length; screen(c, MENU); asked(t, "more"); said(t, "report before the restart"); expect(await until(() => record("a2", 2))).toBe(true); await post("/api/project", { op: "pause", id: "a2" });
  asked(t, "more"); said(t, "a second one"); expect(await until(() => record("a2", 3))).toBe(true); server.kill(); await server.exited; screen(c, CLEAR); await boot(); await Bun.sleep(4000);
  expect(heard(c).length).toBe(before); await post("/api/project", { op: "resume", id: "a2" }); expect(await until(() => heard(c).length === before + 2)).toBe(true);
  expect(heard(c).slice(before).map((s) => /report #(\d+)\)\n(.*)/.exec(s)!.slice(1))).toEqual([["2", "report before the restart"], ["3", "a second one"]]);
}, 90_000);
