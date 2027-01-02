// Reports from a thread to its coordinator through a real server: written down, held, delivered, seen. Invented home folder; the stand-in for
// `claude` shows the screens the test writes, notes every key it is sent, and answers `/qd-post` like the real courier — or not, as the test says.
import { afterAll, beforeAll, expect } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { canListen, portTest } from "./port";
import { tidyLine } from "../lib/pjmemory";
// @ts-ignore — a plain browser module
import { listRows } from "../public/home.js";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-reports-server-"))), H = join(T, "home"), P = join(H, "proj"), W = join(H, "work-tree"), REPO = join(P, "repo"), conf = join(T, "conf"), JOBS = join(H, ".claude/jobs"), SESS = join(H, ".claude/projects/p"), bin = join(H, ".local/bin"), log = join(T, "log");
const env: Record<string, string> = { PATH: process.env.PATH || "", HOME: H, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
// The server's timers run four times faster, and so do the waits here: the times below are those of a normal server.
const SPEED = 4, nap = (ms: number) => Bun.sleep(ms / SPEED); env.QUARTERDECK_TEST_SPEED = String(SPEED);
const put = (f: string, s: string | Uint8Array) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, s); };
const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const until = async (what: () => unknown, ms = 25_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const sid = (id: string) => `${id}-0000-4000-8000-000000000000`, talk = (id: string) => join(SESS, sid(id) + ".jsonl");
const RULE = "─".repeat(60), CLEAR = `answer\n${RULE}\n❯ \n${RULE}\n  footer`, MENU = `${RULE}\n  Ask · Colour\n\n  Which colour?\n\n  ❯ 1. Red\n    2. Blue\n\n  ↑/↓ to navigate · enter to select · esc to cancel\n${RULE}`, DRAFT = CLEAR.replace("❯ ", "❯ half a sentence of the user");
const LONG_DRAFT = Array.from({ length: 20 }, (_, i) => `  line ${i} of a long draft`).join("\n") + `\n${RULE}\n  footer`;
const screen = (id: string, s: string) => put(join(T, "screen-" + id), s), typed = (id: string) => read(join(T, "typed-" + id));
/** How the courier behaves for a coordinator: "ok", "refused" (it says no), "lost" (says it was delivered, but nothing arrives). */
const courier = (id: string, how: string) => put(join(T, "courier-" + id), how), couriers = (id: string) => read(join(T, "couriers")).split("\n").filter((l) => l.includes(sid(id))).length;
const line = (id: string, d: object) => appendFileSync(talk(id), JSON.stringify({ timestamp: new Date().toISOString(), uuid: crypto.randomUUID(), ...d }) + "\n");
const asked = (id: string, text: string) => line(id, { type: "user", message: { role: "user", content: text } }), parts = (id: string, ...texts: string[]) => { const mid = crypto.randomUUID(); for (const text of texts) line(id, { type: "assistant", message: { id: mid, role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] } }); };
const said = (id: string, text: string) => line(id, { type: "assistant", message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] } });
const state = (id: string, more: object = {}) => put(join(JOBS, id, "state.json"), JSON.stringify({ sessionId: sid(id), name: id, state: "done", tempo: "idle", cwd: P, originCwd: P, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), inFlight: { tasks: 0, queued: 0, kinds: [] }, ...more }));
const heard = (id: string) => read(talk(id)).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((d) => d.type === "user" && String(d.message.content).includes("[report from thread")).map((d) => String(d.message.content));
let port = 0, server: ReturnType<typeof Bun.spawn>;
const url = (p: string) => `http://127.0.0.1:${port}${p}`, get = (p: string) => fetch(url(p)).then((r) => r.json()) as Promise<any>, post = (p: string, b: object) => fetch(url(p), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json()) as Promise<any>;
const project = async (id: string) => (await get("/api/sessions")).projects.find((p: any) => p.id === id), thread = async (id: string, n = 0) => (await project(id)).threads[n];
const record = (p: string, n: number) => JSON.parse(read(join(conf, "reports", p, n + ".json")) || "null");
const qd = async (p: string, ...a: string[]) => { const x = Bun.spawn([process.execPath, join(import.meta.dir, "../scripts/qd"), "--port", String(port), "-p", p, ...a], { env, stdout: "pipe" }); return new Response(x.stdout).text(); };
const g = (dir: string, ...a: string[]) => { const p = Bun.spawnSync(["git", "-C", dir, ...a], { env, stdout: "pipe", stderr: "pipe" }); if (p.exitCode) throw new Error(p.stderr.toString()); return p.stdout.toString().trim(); };

// project id → its coordinator and its thread
const ids = { a1: ["aaaa0001", "bbbb0001"], a2: ["aaaa0002", "bbbb0002"], a3: ["aaaa0003", "bbbb0003"], a4: ["aaaa0004", "bbbb0004"], a5: ["aaaa0005", "bbbb0005"], a6: ["aaaa0006", "bbbb0006"], a7: ["aaaa0007", "bbbb0007"], a8: ["aaaa0008", "bbbb0008"], a9: ["aaaa0009", "bbbb0009"], b1: ["aaaa0010", "bbbb0010"], b2: ["aaaa0012", "bbbb0012"], d1: ["aaaa0013", "bbbb0013"], d2: ["aaaa0014", "bbbb0014"], d3: ["aaaa0015", "bbbb0015"], c2: ["aaaa0016", "bbbb0016"], d4: ["aaaa0017", "bbbb0017"], e1: ["aaaa0018", "bbbb0018"], e2: ["aaaa0019", "bbbb0019"], e3: ["aaaa0020", "bbbb0020"], f1: ["aaaa0021", "bbbb0021"], g1: ["aaaa0022", "bbbb0022"], g2: ["aaaa0023", "bbbb0023"], g3: ["aaaa0024", "bbbb0024"], g4: ["aaaa0025", "bbbb0025"], g5: ["aaaa0026", "bbbb0026"], g6: ["aaaa0027", "bbbb0027"], g7: ["aaaa0028", "bbbb0028"], g8: ["aaaa0029", "bbbb0029"], h1: ["aaaa0030", "bbbb0030"], h2: ["aaaa0031", "bbbb0031"] } as const;
const boot = async () => {
  const out = Bun.file(log); server = Bun.spawn([process.execPath, join(import.meta.dir, "..", "server.ts")], { env: { ...env, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: join(T, "box") }, stdout: out, stderr: out });
  if (!(await until(() => fetch(url("/api/hello")).then((r) => r.ok, () => false), 15_000))) throw new Error("the test server did not start:\n" + read(log));
};
const CX1 = "01a2bd7e-68f4-7cc0-a7f3-00000000000b", cx1 = join(H, ".codex/sessions/2026/12/28", `rollout-${CX1}.jsonl`), R1 = join(H, "codex-repo");
const codexTurn = (text: string) => appendFileSync(cx1, [{ type: "event_msg", payload: { type: "task_started" } }, { type: "response_item", payload: { type: "message", role: "assistant", id: crypto.randomUUID(), content: [{ type: "output_text", text: "  " }, { type: "output_text", text }] } }, { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1, total_tokens: 4321 } } } }, { type: "event_msg", payload: { type: "task_complete" } }].map((x) => JSON.stringify({ timestamp: new Date().toISOString(), ...x })).join("\n") + "\n");
const codexRecord = (id: string, cwd: string, marks: string[]) => { const f = join(H, ".codex/sessions/2026/12/28", `rollout-${id}.jsonl`); put(f, [JSON.stringify({ timestamp: new Date().toISOString(), type: "session_meta", payload: { id, cwd, originator: "codex-tui", cli_version: "0.180.0", source: "vscode", thread_source: "user" } }), ...marks.map((m) => `{"type":"event_msg","payload":{"type":"${m}"}}`)].join("\n") + "\n"); utimesSync(f, Date.now() / 1000 - 60, Date.now() / 1000 - 60); };
const REVIEWERS = [["review-x", "cx-ab12", "REVIEW of x: OK", "task_complete"], ["review-busy", "cx-ab13", "REVIEW of x: OK", "task_started"], ["review-asks", "cx-ab14", "REVIEW of x: OK", "task_complete"], ["review-dunno", "cx-ab15", "Which branch do you mean?", "task_complete"], ["review-again", "cx-ab16", "REVIEW of x: OK", "task_complete"], ["review-reused", "cx-ab17", "REVIEW of x: OK", "task_complete"]].map(([name, tmux, text, mark], i) => ({ name, tmux, text, id: `01a2bd7e-68f4-7cc0-a7f3-0000000001${i}0`, marks: [mark] }));
const OTHER = "01a2bd7e-68f4-7cc0-a7f3-000000000900";                             // runs in the terminal that was review-reused's: the name was given out again
const R2 = join(H, "codex-repo-2");
const CX = "01a2bd7e-68f4-7cc0-a7f3-00000000000a", cxFile = join(H, ".codex/sessions/2026/12/28", `rollout-${CX}.jsonl`);
beforeAll(async () => {
  if (!canListen) return;
  for (const d of [P, conf, SESS, JOBS, bin]) mkdirSync(d, { recursive: true });
  put(join(bin, "claude"), `#!${process.execPath}
const { appendFileSync, readFileSync, writeSync } = require("node:fs"), T = ${JSON.stringify(T)}, a = process.argv.slice(2), read = (f) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const user = (sid, content, more = {}) => appendFileSync(${JSON.stringify(SESS)} + "/" + sid + ".jsonl", JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content }, ...more }) + "\\n" + JSON.stringify({ type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "noted" }] } }) + "\\n");
if (a[0] === "attach") { const id = a[1]; process.stdin.setRawMode(true); let buf = "", was = "";
  process.stdin.on("data", (d) => { appendFileSync(T + "/typed-" + id, d); buf += d; if (read(T + "/popup-" + id) && buf.includes("[201~") && !buf.endsWith("\\r")) require("node:fs").writeFileSync(T + "/screen-" + id, read(T + "/popup-" + id)); if (buf.endsWith("\\r") && buf.length > 1) { const t = buf.replace(/\\x1b\\[20[01]~/g, "").replace(/\\r$/, ""); buf = ""; if (t && !read(T + "/screen-" + id).includes("to navigate")) user(id + "-0000-4000-8000-000000000000", t); } });
  setInterval(() => { const s = read(T + "/screen-" + id); if (s !== was) { was = s; writeSync(1, "\\x1b[H\\x1b[2J" + s.replace(/\\n/g, "\\r\\n")); } }, 50);
} else if (a[0] === "-p") { const [, sid, file] = a[1].split(" "), how = read(T + "/courier-" + sid.slice(0, 8)) || "ok"; appendFileSync(T + "/couriers", sid + " " + process.env.ANTHROPIC_BASE_URL + "\\n"); if (how === "refused") { console.log(JSON.stringify({ result: 'qd-post: {"isDelivered":false,"reason":"messages are refused there"}' })); process.exit(0); }
  if (how === "ok") user(sid, 'Another Claude session sent a message:\\n<cross-session-message from="uds:x" from-name="Quarterdeck" from-plugin="qd-post">\\n' + readFileSync(file, "utf8") + "\\n</cross-session-message>\\n\\nThis came from another Claude session", { isMeta: true, origin: { kind: "peer", plugin: "qd-post" } });
  console.log(JSON.stringify({ result: 'qd-post: {"isDelivered":true}' }));
} else console.log("[]");\n`); chmodSync(join(bin, "claude"), 0o755);
  put(join(bin, "tmux"), `#!/bin/sh\necho "$*" >> "${T}/tmux"\ncase "$1" in new-session) echo "$4" >> "${T}/terms"; shift 10; "$@";; capture-pane) cat "${T}/tmux-$4" 2>/dev/null;; list-sessions) while read n; do printf '%s\\t1\\t0\\t1\\t${P}\\tcodex\\n' "$n"; done < "${T}/terms";; esac\nexit 0\n`); chmodSync(join(bin, "tmux"), 0o755); put(join(bin, "codex"), `#!/bin/sh\nfor a; do :; done; [ "$1" = --version ] || printf %s "$a" > "${T}/prompt"\n`); chmodSync(join(bin, "codex"), 0o755);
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
  // …and four that must stay: one back at work, one with a question open (its verdict is old by now), one that has given no verdict, one that has said more since
  put(join(T, "terms"), REVIEWERS.map((r) => r.tmux + "\n").join("")); put(join(T, "tmux-cx-ab14"), "Would you like to run the following command?\n");
  REVIEWERS.forEach((r, i) => { codexRecord(r.id, P, [...r.marks]); reports("a9", i + 1, { thread: r.name, agent: "codex", at: Date.now(), text: r.text, ...(r.text.startsWith("REVIEW") ? { review: { of: "x", verdict: "OK", first: "" } } : {}), delivery: { state: "waiting", tries: 0 } }); });
  codexRecord(OTHER, P, ["task_complete"]); put(join(conf, "codex_tmux.json"), JSON.stringify(Object.fromEntries(REVIEWERS.map((r) => [r.name === "review-reused" ? OTHER : r.id, r.tmux]))));
  reports("a9", 7, { thread: "review-again", agent: "codex", at: Date.now(), text: "I looked again and have a question.", delivery: { state: "waiting", tries: 0 } });   // its verdict, number 5, is not the last thing it said
  reports("a7", 2, { text: "never seen", delivery: { state: "sent", tries: 5, sentAt: 1, to: ids.a7[0], from: 0 } });
  // a Codex session in the middle of a long turn: more than a megabyte since it began, and a command that has been quiet for five minutes
  put(cxFile, JSON.stringify({ timestamp: new Date().toISOString(), type: "session_meta", payload: { id: CX, cwd: P, originator: "codex-tui", cli_version: "0.180.0", source: "vscode", thread_source: "user" } }) + '\n{"type":"event_msg","payload":{"type":"task_started"}}\n' + ('{"type":"response_item","payload":{"type":"x","t":"' + "o".repeat(1000) + '"}}\n').repeat(1300)); utimesSync(cxFile, Date.now() / 1000 - 300, Date.now() / 1000 - 300);
  const one = (id: string, [c, t]: readonly string[], th: object = {}) => ({ id, name: id, instructions: "", roots: [{ node: "", cwd: P }], maxThreads: 4, mode: "auto", coordinator: { id: c, at: 1 }, notes: [], created: 1, threads: [{ name: "x", key: "kx", agent: "claude", node: "", at: 1, id: t, state: "working", said: "", ...th }] });
  // c1: a Codex thread that works straight in a repository
  put(cx1, JSON.stringify({ timestamp: new Date().toISOString(), type: "session_meta", payload: { id: CX1, cwd: R1, originator: "codex-tui", cli_version: "0.180.0", source: "vscode", thread_source: "user" } }) + "\n"); state("aaaa0011"); screen("aaaa0011", CLEAR); put(talk("aaaa0011"), ""); said("aaaa0011", "ready");
  mkdirSync(R2); g(R2, "init", "-q", "-b", "main"); put(join(R2, "was-there.txt"), "the user's");
  mkdirSync(R1); g(R1, "init", "-q", "-b", "main"); g(R1, "config", "user.name", "Alex"); g(R1, "config", "user.email", "alex@example.com"); put(join(R1, "old.txt"), "old"); g(R1, "add", "-A"); g(R1, "commit", "-qm", "base"); put(join(R1, "was-dirty.txt"), "the user's");
  const rows: any[] = Object.entries(ids).map(([id, x]) => one(id, x)); const row = (id: string) => rows.find((r) => r.id === id);
  delete row("a8").threads[0].said; row("a8").threads[0].state = "idle"; row("b2").threads[0].name = "review-y"; row("b2").threads.push({ name: "review-z", agent: "claude", node: "", at: 1, id: "cccc0003", state: "working", said: "" }, { name: "z", agent: "claude", node: "", at: 1, id: "cccc0004", state: "idle" }); for (const x of ["cccc0003", "cccc0004"]) { state(x); put(talk(x), ""); asked(x, "do it"); } said("cccc0004", "did it"); row("b2").threads.push({ name: "far", agent: "claude", node: "n1", at: 1, id: "cccc0001", state: "idle", said: "" }); row("a9").threads.push(...REVIEWERS.map((r) => ({ name: r.name, agent: "codex", node: "", at: 1, tmux: r.tmux, codexId: r.id, state: "idle" })));
  Object.assign(row("d4"), { maxThreads: 1, threads: [{ name: "far", agent: "claude", node: "n1", at: 1, id: "cccc0002", state: "idle", said: "" }] }); Object.assign(row("c2"), { roots: [{ node: "", cwd: R2 }], maxThreads: 4 });
  // g1 to g4: a project memory that wants tidying (g3: one entry short of it); in g2, and in g4 as soon as it is allowed to, a thread that has been at work for long
  for (const [id, n] of [["g1", 10], ["g2", 10], ["g3", 9], ["g4", 10], ["g5", 10], ["g6", 10], ["g7", 10], ["g8", 10]] as const) row(id).memory = { top: n, rev: n, list: Array.from({ length: n }, (_, i) => ({ n: i + 1, text: `entry ${i + 1}`, by: "", at: 1 })) };
  row("e2").threads[0].noted = [1, 2, 3]; row("h2").threads[0].since = 1; state(ids.h2[1], { state: "working", tempo: "active" }); courier(ids.h2[0], "lost");
  row("h1").memory = row("h2").memory = { top: 8, rev: 8, list: Array.from({ length: 8 }, (_, i) => ({ n: i + 1, text: `entry ${i + 1} ` + "x".repeat(1900), by: "", at: 1 })) }; row("h1").checkMinutes = 0; row("h1").threads.push({ name: "slow", agent: "claude", node: "", at: 1, id: "cccc0006", state: "working", since: 1, said: "" }); state("cccc0006", { state: "working", tempo: "active" }); put(talk("cccc0006"), ""); asked("cccc0006", "do it");
  for (const id of ["g5", "g6"] as const) { state(ids[id][1], { state: "working", tempo: "active" }); row(id).threads[0].since = 1; } courier(ids.g5[0], "refused"); put(join(T, "popup-" + ids.g5[0]), MENU); courier(ids.g6[0], "lost");      // a question comes up while the notice is being typed; one that never arrives
  screen(ids.g2[0], MENU); state(ids.g2[1], { state: "working", tempo: "active" }); row("g2").threads[0].since = 1; state("cccc0005", { state: "working", tempo: "active" }); put(talk("cccc0005"), ""); asked("cccc0005", "do it"); row("g4").checkMinutes = 0; row("g4").threads.push({ name: "slow", agent: "claude", node: "", at: 1, id: "cccc0005", state: "working", since: 1, said: "" });
  put(join(conf, "reports", "d1"), "a file where the folder should be");
  reports("d2", 1, { text: "for a box nobody can read", delivery: { state: "waiting", tries: 0, typed: true, blind: 1 } });
  rows.push({ ...one("c1", ["aaaa0011", ""]), roots: [{ node: "", cwd: R1 }], threads: [{ name: "x", agent: "codex", node: "", at: 1, tmux: "cx-cd34", codexId: CX1, state: "working", said: "" }] });
  put(join(conf, "projects.json"), JSON.stringify({ projects: rows }));
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true);
  put(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(bin, "claude"), tailscale: "/usr/bin/false", codex: join(bin, "codex"), lang: "en", nodes: [{ id: "n1", label: "N1", url: "http://127.0.0.1:1" }] })); await boot();
}, 20_000);
afterAll(async () => { server?.kill(); await server?.exited; rmSync(T, { recursive: true, force: true }); });

// two text parts, as Claude Code writes them, with indentation and an end that a trim would take away
const PARTS = ["\nRESULT: The long one is done.\nNEEDS THE USER: 1. Merge it? 2. Keep the old name?\nNOT VERIFIED: the phone\n\n    indented\n", "\t" + "é\t".repeat(5940) + "\nLAST-LINE-MARK  \n\n"], LONG = PARTS.join("");
portTest.concurrent("a report of 12,000 characters: its end and a line about the cut arrive; the record has all of it, its files and its opening lines; pictures are served from it", async () => {
  const [c, t] = ids.a1; expect(LONG.length).toBeGreaterThan(11_900); parts(t, ...PARTS);
  expect(await until(() => heard(c).length)).toBe(true); const s = heard(c)[0];
  // the listing says when the words it shows were said, of the report and of the coordinator: a mark "handled" goes by that
  const when = (id: string) => Date.parse(JSON.parse(read(talk(id)).trim().split("\n").findLast((l) => l.includes('"assistant"') && l.includes("timestamp"))!).timestamp); expect((await thread("a1")).report.said).toBe(when(t)); expect((await project("a1")).coordinator.said).toBeGreaterThan(0);
  expect(s).toContain("[report from thread x (claude)] It has stopped. Its last message: (report #1, project a1)\n\nRESULT: The long one"); expect(s).toContain("LAST-LINE-MARK"); expect(s).toMatch(/\[… \d+ characters left out here\. To read all of it: .*scripts\/qd" --port \d+ -p a1 report x 1 …\]/);
  expect(s).toContain("Files it added or changed (2): bild ü.png, draft.md"); expect(await qd("a1", "report", "x")).toBe(LONG); expect(await qd("a1", "report", "x", "1")).toBe(LONG); expect(await qd("a1", "read", "x")).toContain("LAST-LINE-MARK");
  expect(await until(async () => (await thread("a1")).report?.delivery === "delivered", 6000)).toBe(true); const x = await thread("a1");
  expect(x.report).toMatchObject({ n: 1, result: "The long one is done.", needs: ["Merge it?", "Keep the old name?"], unverified: ["the phone"] }); expect((await project("a1")).trips).toBe(1);
  expect(record("a1", 1)).toMatchObject({ branch: "thread-x", head: g(W, "rev-parse", "--short", "HEAD"), text: LONG }); expect(record("a1", 1).stat).toContain("1 file changed");
  expect(await qd("a1", "reports")).toMatch(/^#1  x  .*stopped  delivered  — The long one is done\./);
  const r = await get("/api/report?project=a1&n=1"); expect(r.text).toBe(LONG); expect(r.text.slice(r.details).trimStart().startsWith("indented\n\té\t")).toBe(true); expect(r.pictures).toEqual([0]); expect(r.dir).toBeUndefined();
  const pic = await fetch(url("/api/report-picture?project=a1&n=1&file=0")); expect([pic.status, pic.headers.get("content-type"), await pic.text()]).toEqual([200, "image/png", "PNGDATA"]); expect(pic.headers.get("content-security-policy")).toContain("sandbox");
  // the page's conversation shows it as a report, too
  const evs: any[] = [], ws = new WebSocket(url("/ws/tail?session=" + sid(c)).replace("http", "ws")); ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); if (d.t === "events") evs.push(...d.evs); };
  expect(await until(() => evs.some((e) => e.k === "user" && e.text.startsWith("[report from thread x (claude)]") && e.text.endsWith("draft.md")), 5000)).toBe(true); ws.close();
  expect((await fetch(url("/api/report-picture?project=a1&n=1&file=1"))).status).toBe(404); expect(read(join(T, "couriers"))).toContain(`${sid(c)} http://127.0.0.1:9\n`);   // and no model can be reached from there
}, 45_000);
portTest.concurrent("the listing carries a reviewer's verdict and is where a decision for the user is found; a machine that never answered closes nobody's session", async () => {
  const [c, t] = ids.b2; said(t, "RESULT: REVIEW of y: PROBLEMS — one mistake\nNEEDS THE USER: 1. Is this wanted?\nNOT VERIFIED: nothing\n\n1. a.ts:3 loses a line"); said("cccc0003", "RESULT: REVIEW of z: PROBLEMS — one mistake\nNEEDS THE USER: nothing\nNOT VERIFIED: nothing\n\n1. b.ts:9 never ends");
  expect(await until(() => heard(c).length === 2)).toBe(true); const state2 = async (n: string) => (await project("b2")).threads.find((x: any) => x.name === n).state; expect(await until(async () => (await state2("review-z")) === "done", 8000)).toBe(true); expect(await state2("review-y")).toBe("idle");   // it asks the user something: not out of the way
  // the home page's own list, made from what the server really sends
  const d = await get("/api/sessions"); d.projects = d.projects.filter((p: any) => p.id === "b2"); const g = listRows(d, { jobs: [], jobState: () => "done", cxState: () => "done", cxTmux: () => null, tmuxNeeds: () => false, cxLinked: () => false, needsText: (n: any) => n || "", outText: () => "", aside: () => "" }) as any;
  expect(g.needs.map((r: any) => [r.x?.name, r.kind, r.text])).toEqual([["review-y", "ask", "Is this wanted?"]]); expect(g.review.map((r: any) => [r.x?.name, r.kind, r.text])).toEqual([["z", "problems", "b.ts:9 never ends"]]); expect(d.jobs.find((j: any) => j.id === t).saidAt).toBeGreaterThan(1e12);
  expect((await thread("b2")).report).toMatchObject({ needs: ["Is this wanted?"], unverified: [], review: { of: "y", verdict: "PROBLEMS", first: "a.ts:3 loses a line" } }); await nap(3000); expect(record("b2", 3)).toBeNull(); expect(heard(c).join()).not.toContain("has been closed");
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
  const [c, t] = ids.a2; screen(c, MENU); said(t, "finished A2"); expect(await until(() => record("a2", 1)?.delivery.why === "a menu is open at the coordinator")).toBe(true); await nap(4000);
  expect([heard(c).length, couriers(c), typed(c), (await thread("a2")).report.delivery, (await project("a2")).trips]).toEqual([0, 0, "", "waiting", 0]);
  screen(c, CLEAR); expect(await until(() => heard(c).length === 1, 8000)).toBe(true); expect(heard(c)[0]).toContain("finished A2");
}, 50_000);
portTest.concurrent("typed only where nothing is written: where messages are refused, a half-written text of the user holds it", async () => {
  const [c, t] = ids.a5; courier(c, "refused"); screen(c, DRAFT); said(t, "finished \x1b[201~\x03A5"); expect(await until(() => String(record("a5", 1)?.delivery.why).includes("input box"))).toBe(true); await nap(3000); expect(typed(c)).toBe("");
  screen(c, CLEAR); expect(await until(() => record("a5", 1).delivery.state === "delivered", 15_000)).toBe(true); expect(heard(c).length).toBe(1); expect(typed(c)).toContain("finished [201~A5"); expect(typed(c).split("\x1b[201~").length).toBe(2);   // what a thread writes cannot end the paste and press keys
  expect(record("a5", 1).delivery.via).toBe("typed");
}, 50_000);
portTest.concurrent("no report while something of the thread runs in the background; one when it has ended", async () => {
  const [c, t] = ids.a3; state(t, { state: "working", inFlight: { tasks: 1, queued: 0, kinds: ["local_bash"] } }); said(t, "started it"); await nap(12_000);
  expect([record("a3", 1), heard(c).length, (await thread("a3")).state]).toEqual([null, 0, "working"]);
  state(t); asked(t, "<task-notification>done</task-notification>"); said(t, "it has ended"); expect(await until(() => heard(c).length)).toBe(true); await nap(7000); expect(heard(c).length).toBe(1); expect(heard(c)[0]).toContain("it has ended"); expect(record("a3", 2)).toBeNull();
}, 60_000);
portTest.concurrent("a thread that has said nothing is never reported; when it speaks it is, once, and again only for a new message", async () => {
  const [c, t] = ids.a4; await nap(12_000); expect((await thread("a4")).state).toBe("starting"); asked(t, "do it"); line(t, { type: "system", subtype: "turn_duration" }); await nap(10_000);
  expect([record("a4", 1), heard(c).length]).toEqual([null, 0]); expect(read(log)).not.toContain("(it wrote nothing)");
  said(t, "done"); expect(await until(() => heard(c).length === 1)).toBe(true); line(t, { type: "system", subtype: "turn_duration" }); await nap(9000); expect(heard(c).length).toBe(1);
  asked(t, "once more"); said(t, "done"); expect(await until(() => heard(c).length === 2)).toBe(true);                             // the same word, but another message
}, 90_000);
portTest.concurrent("what the user writes to a thread from the page comes with its next report; what the coordinator sends does not", async () => {
  const [c, t] = ids.a6; await post("/api/send", { target: "job:" + t, text: "Use the blue one,\nplease" }); await post("/api/send", { target: "job:" + t, text: "/rename Blue" }); expect(await qd("a6", "send", "x", "and be quick")).toContain("sent to x");
  expect(typed(t)).toContain("and be quick"); expect(typed(t)).not.toMatch(/\[from Quarterdeck\]|project memory/);      // …nothing is added to it: a thread is reminded of the memory in its starting text, and only there
  said(t, "blue it is"); expect(await until(() => heard(c).some((s) => s.includes("blue it is")))).toBe(true); const s = heard(c).find((x) => x.includes("blue it is"))!;
  expect(record("a6", 1).user.concat(record("a6", 2)?.user || [])).toEqual(["Use the blue one,\nplease"]); expect(heard(c).join("\n")).toContain('The user wrote to this thread directly: "Use the blue one,\\nplease"'); expect(s).not.toContain("be quick");
  asked(t, "more"); said(t, "second answer"); expect(await until(() => heard(c).some((x) => x.includes("second answer")))).toBe(true); expect(heard(c).find((x) => x.includes("second answer"))).not.toContain("The user wrote");
}, 60_000);
portTest.concurrent("the listing of reports says how many entries the thread has added to the project memory since the report before, none as 0", async () => {
  const [c, t] = ids.f1; for (const s of ["one", "two", "a mistake"]) expect(await qd("f1", "--as", "x.kx", "note", s)).toContain("noted as"); expect(await qd("f1", "note", "the coordinator's")).toContain("noted as"); expect(await qd("f1", "--as", "x.kx", "forget", "3")).toContain("removed #3"); expect(await qd("f1", "--as", "x.kx", "note", "a fourth")).toStartWith("NOT saved: you have added 3 entries");
  said(t, "RESULT: first\nNEEDS THE USER: nothing\nNOT VERIFIED: nothing"); expect(await until(() => heard(c).length === 1)).toBe(true); expect(await qd("f1", "reports")).toMatch(/^#1  x .*— first  \[project memory: 2 added\]$/m);
  for (const s of ["after the report", "and another"]) expect(await qd("f1", "--as", "x.kx", "note", s)).toStartWith("noted as"); /* the report has made room */ for (const s of ["4", "5", "6"]) await qd("f1", "--as", "x.kx", "forget", s);
  asked(t, "more"); said(t, "RESULT: second\nNEEDS THE USER: nothing\nNOT VERIFIED: nothing"); expect(await until(() => heard(c).length === 2)).toBe(true); expect(await qd("f1", "reports")).toMatch(/^#2  x .*— second  \[project memory: 0 added\]$/m);
  expect(await qd("a7", "reports")).not.toContain("project memory");      // from before they were counted: not known is not 0
  expect(await qd("f1", "send", "x", "/compact")).toContain("sent to x"); expect(typed(t)).toContain("/compact"); expect(typed(t)).not.toContain("[from Quarterdeck]");
}, 60_000);
portTest.concurrent("a message that says it was delivered but never arrives is sent again, typed; one never seen after five tries is shown as not delivered", async () => {
  const [c, t] = ids.b1; courier(c, "lost"); said(t, "finished B1"); expect(await until(() => record("b1", 1)?.delivery.state === "sent")).toBe(true); expect(heard(c).length).toBe(0); expect((await project("b1")).trips).toBe(0);
  expect(await until(() => record("b1", 1).delivery.state === "delivered", 35_000)).toBe(true); expect(record("b1", 1).delivery).toMatchObject({ via: "typed", tries: 2 }); expect(couriers(c)).toBe(1); expect(heard(c).length).toBe(1);
  expect(record("a7", 2).delivery.state).toBe("failed"); expect((await project("a7")).undelivered).toBe(1); expect(await qd("a7", "reports")).toContain("NOT DELIVERED"); expect(read(log)).toContain("report #2 of x NOT delivered after 5 tries");
}, 60_000);
portTest.concurrent("a reviewer's Codex terminal is closed, by its exact name, once its verdict has arrived — not while it works or asks, not without a verdict, not for an old report, and not when the name belongs to another session by now", async () => {
  const [c] = ids.a9; expect(await until(() => read(join(T, "tmux")).includes("kill-session"), 15_000)).toBe(true); expect(await until(() => [1, 2, 3, 4, 5, 6, 7].every((n) => record("a9", n).delivery.state === "delivered"))).toBe(true); await nap(3000);
  expect(read(join(T, "tmux")).split("\n").filter((l) => l.includes("kill"))).toEqual(["kill-session -t =cx-ab12"]); expect((await project("a9")).threads.slice(1).map((x: any) => x.state)).toEqual(["done", "working", "asking", "idle", "idle", "done"]);
  for (const [tmux, status, id] of [["cx-ab13", 409, REVIEWERS[1].id], ["cx-ab14", 409, REVIEWERS[2].id], ["cx-ab17", 409, REVIEWERS[5].id], ["cx-ab16", 409, ""], ["cx-ab12x", 400, ""]] as const) expect((await fetch(url("/api/codex/close"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tmux, id }) })).status).toBe(status);
  expect((await get("/api/sessions")).codex.find((x: any) => x.id === CX).state).toBe("working"); void c;    // a long Codex turn is not taken for finished
}, 30_000);
portTest.concurrent("a report that cannot be written to disk is not lost: it is shown as not saved, tried again, and sent once when it can be", async () => {
  const [c, t] = ids.d1; said(t, "finished D1"); expect(await until(async () => (await project("d1")).unwritten.length === 1)).toBe(true); expect((await project("d1")).unwritten[0].thread).toBe("x"); expect(await qd("d1", "reports")).toContain("NOT SAVED  x:"); await nap(8000);
  expect([heard(c).length, record("d1", 1)]).toEqual([0, null]); rmSync(join(conf, "reports", "d1")); expect(await until(() => heard(c).length === 1)).toBe(true); expect(heard(c)[0]).toContain("finished D1"); await nap(9000); expect(heard(c).length).toBe(1); expect(record("d1", 2)).toBeNull(); expect((await project("d1")).unwritten).toEqual([]);
}, 60_000);
portTest.concurrent("a draft whose beginning has scrolled off the screen is not typed into; what cannot be delivered for that reason is shown as not delivered", async () => {
  const [c, t] = ids.d2; courier(c, "refused"); screen(c, LONG_DRAFT); expect(await until(() => record("d2", 1).delivery.state === "failed", 15_000)).toBe(true); expect(record("d2", 1).delivery.why).toContain("input box cannot be read");
  said(t, "finished D2"); expect(await until(() => String(record("d2", 2)?.delivery.why).includes("cannot be read"))).toBe(true); await nap(8000); expect([typed(c), heard(c).length, record("d2", 2).delivery.state]).toEqual(["", 0, "waiting"]);
  expect(await post("/api/send", { target: "job:" + c, text: "x", guard: true })).toEqual({ ok: false, held: "unknown" }); expect(typed(c)).toBe("");
  screen(c, CLEAR); expect(await until(() => heard(c).length === 1)).toBe(true); expect(heard(c)[0]).toContain("finished D2");
}, 60_000);
portTest.concurrent("another report with the same number in the coordinator's conversation does not count as this one", async () => {
  const [c, t] = ids.d3; courier(c, "lost"); asked(c, "[report from thread x (claude)] It has stopped. Its last message: (report #1, project d3)\nfrom an earlier life"); said(t, "finished D3"); expect(await until(() => record("d3", 1)?.delivery.state === "sent")).toBe(true);
  asked(c, "[report from thread other (claude)] It has stopped. Its last message: (report #1, project d3)\nnot this one"); asked(c, "[report from thread x (claude)] It has stopped. Its last message: (report #1, project zz)\nnor this one"); await nap(6000);
  expect(record("d3", 1).delivery.state).toBe("sent"); expect(await until(() => heard(c).some((s) => s.includes("finished D3")))).toBe(true); expect(await until(() => record("d3", 1).delivery.state === "delivered")).toBe(true); expect(record("d3", 1).delivery.tries).toBe(2);
}, 60_000);
portTest.concurrent("a thread on a machine that cannot be reached is offline, not closed, and keeps its place under the limit", async () => {
  expect((await thread("d4")).state).toBe("offline"); expect(await qd("d4", "threads")).toContain("offline (N1 cannot be reached"); expect(await qd("d4", "start", "--name", "more", "do it")).toContain("limit reached: 1");
  for (const a of [["send", "far", "hello"], ["done", "far"], ["review", "far"]]) expect(await qd("d4", ...a)).toContain("cannot be reached");
});
portTest.concurrent("a Codex thread's first report names what changed since the thread was started, and not what was there before", async () => {
  const [c] = ids.c2; expect(await qd("c2", "start", "--agent", "codex", "--name", "z", "make a file")).toContain("started z [codex]"); put(join(R2, "made.txt"), "x");
  const id = "01a2bd7e-68f4-7cc0-a7f3-000000000200", f = join(H, ".codex/sessions/2026/12/28", `rollout-${id}.jsonl`), at = new Date().toISOString();
  put(f, [{ type: "session_meta", payload: { id, timestamp: at, cwd: R2, originator: "codex-tui", cli_version: "0.180.0", source: "vscode", thread_source: "user" } }, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: read(join(T, "prompt")) }] } }, { type: "event_msg", payload: { type: "task_started" } }, { type: "response_item", payload: { type: "message", role: "assistant", id: "z1", content: [{ type: "output_text", text: "made it" }] } }, { type: "event_msg", payload: { type: "task_complete" } }].map((x) => JSON.stringify({ timestamp: at, ...x })).join("\n") + "\n");
  expect(await until(() => heard(c).some((s) => s.includes("made it")), 40_000)).toBe(true); expect(record("c2", 1).files).toEqual(["made.txt"]);
}, 60_000);
portTest.concurrent("a thread at rest from before there were records is not reported again; its branch merged by hand is no longer ready to merge", async () => {
  expect(await until(async () => (await thread("a8")).land?.ahead === 1)).toBe(true); await nap(9000); expect(record("a8", 1)).toBeNull();
  g(REPO, "merge", "-q", "--no-edit", "thread-y"); expect(await until(async () => (await thread("a8")).land?.ahead === 0, 30_000)).toBe(true); expect(await qd("a8", "threads")).not.toContain("ready to merge");
}, 60_000);
portTest.concurrent("a Codex thread that ends a turn and goes on within seconds is reported once; a later report names what changed since the one before", async () => {
  const c = "aaaa0011"; codexTurn("step one"); await nap(12_000); expect(record("c1", 1)).toBeNull(); codexTurn("all steps done\n"); expect(await until(() => heard(c).length === 1, 40_000)).toBe(true);
  expect(record("c1", 1)).toMatchObject({ text: "  all steps done\n", files: [], use: { total: 4321 } });                          // this one was not started from here: nothing to compare with, so nothing is claimed
  put(join(R1, "new.png"), "x"); put(join(R1, "done.txt"), "x"); g(R1, "add", "done.txt"); g(R1, "commit", "-qm", "codex"); codexTurn("made two files"); expect(await until(() => heard(c).length === 2, 40_000)).toBe(true);
  expect(record("c1", 2).files.sort()).toEqual(["done.txt", "new.png"]);
}, 100_000);
portTest.concurrent("two messages sent at the same moment arrive as two, whichever is first", async () => {
  const [c] = ids.e1, body = (text: string) => ({ target: "job:" + c, text }); await Promise.all([post("/api/send", body("the user's reply")), post("/api/send", { ...body("[report from thread x (claude)] typed by us"), by: "qd", guard: true }), post("/api/send", body("and one more"))]);
  const got = read(talk(c)).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((d) => d.type === "user").map((d) => d.message.content); expect(got.sort()).toEqual(["[report from thread x (claude)] typed by us", "and one more", "the user's reply"]);
}, 30_000);
portTest.concurrent("qd send to a thread at a question says who has to answer it, and answers nothing", async () => {
  const [, t] = ids.e2; screen(t, MENU); const race = await qd("e2", "send", "x", "go on"); expect(race).toContain("NOT sent: x is waiting at a question that only the user can answer");          // the listing does not know yet
  line(t, { type: "assistant", message: { stop_reason: "tool_use", content: [{ type: "tool_use", name: "AskUserQuestion" }] } }); expect(await until(async () => (await thread("e2")).state === "asking")).toBe(true);
  expect(await qd("e2", "send", "x", "go on")).toContain("NOT sent: x is waiting at a question that only the user can answer"); expect(typed(t)).toBe("");
  expect(await until(() => record("e2", 1)?.state === "asking")).toBe(true); await nap(4000); expect(await qd("e2", "--as", "x.kx", "note", "a fourth")).toStartWith("NOT saved: you have added 3 entries");      // that it asks is no report that makes room in the memory
  const r = await fetch(url("/api/send"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target: "job:" + t, text: "x", guard: true }) }); screen(t, CLEAR); await nap(2000); expect(await qd("e2", "send", "x", "go on")).toContain("NOT sent");   // also when the screen does not show it as a menu
  expect([r.status, ((await r.json()) as any).held]).toEqual([409, "menu"]);
}, 30_000);
portTest.concurrent("a question that comes up while a report is being typed holds it: no Enter, no further try, and not 'not delivered'", async () => {
  const [c, t] = ids.e3; courier(c, "refused"); put(join(T, "popup-" + c), MENU); said(t, "finished E3"); expect(await until(() => typed(c).includes("finished E3"))).toBe(true); await nap(60_000);
  expect(typed(c)).not.toContain("\r"); expect(typed(c).split("finished E3").length).toBe(2); expect(record("e3", 1).delivery).toMatchObject({ state: "sent", tries: 1, why: "it stayed in the input box" });
  asked(c, typed(c).replace(/\x1b\[20[01]~/g, "")); expect(await until(() => record("e3", 1).delivery.state === "delivered")).toBe(true);     // the user sends off what stands in the box
}, 60_000);
const TIDY = "The project memory, which every new thread is given", memory = (id: string) => JSON.parse(read(join(conf, "projects.json"))).projects.find((p: any) => p.id === id).memory;
const notices = (id: string) => read(talk(id)).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((d) => d.type === "user" && /^\S*\[from Quarterdeck\]|\n\[from Quarterdeck\] Thread/.test(d.message.content)).map((d) => String(d.message.content));
portTest.concurrent("the reminder to tidy the memory is the last line of a report, not typed or sent while a question is open, and not repeated with the next one", async () => {
  const [c, t] = ids.g1; screen(c, MENU); said(t, "finished G1"); expect(await until(() => record("g1", 1)?.delivery.why === "a menu is open at the coordinator")).toBe(true); await nap(4000); expect([heard(c).length, couriers(c), typed(c), memory("g1").told, record("g1", 1).delivery.tidy]).toEqual([0, 0, "", undefined, undefined]);
  screen(c, CLEAR); expect(await until(() => memory("g1").told)).toBe(true); expect(heard(c).length).toBe(1); expect(heard(c)[0]).toMatch(/\(report #1, project g1\)\nfinished G1\n\n\[from Quarterdeck\] The project memory, .* it has 10 entries, 10 of them new since the project began .*scripts\/qd" --port \d+ -p g1 notes  shows/); expect(record("g1", 1).text).toBe("finished G1");
  asked(t, "more"); said(t, "again G1"); expect(await until(() => record("g1", 2)?.delivery.state === "delivered")).toBe(true); expect(heard(c)[1]).toContain("again G1"); expect(heard(c)[1]).not.toContain(TIDY);
}, 60_000);
portTest.concurrent("…or of a notice, which waits while a question is open, and then not of the report after it", async () => {
  const [c, t] = ids.g2; await nap(16_000); expect(memory("g2").tidied).toBeUndefined(); expect(read(log)).not.toContain("g2: told the coordinator"); expect([notices(c).length, couriers(c), typed(c), memory("g2").told]).toEqual([0, 0, "", undefined]); screen(c, CLEAR);
  expect(await until(() => read(log).includes("g2: told the coordinator"))).toBe(true); expect(await until(() => read(log).includes("g2: the coordinator has been reminded"))).toBe(true); expect(memory("g2").told).toBeGreaterThan(1);      // on disk by the time it counts
  expect(notices(c).length).toBe(1); expect(notices(c)[0]).toContain("Thread x has been working for"); expect(notices(c)[0].split(TIDY).length).toBe(2);
  state(t); said(t, "finished G2"); expect(await until(() => heard(c).length === 1)).toBe(true); expect(heard(c)[0]).not.toContain(TIDY);
}, 60_000);
portTest.concurrent("no reminder below ten new entries; it never comes by itself; the page has the number until the coordinator tidies, not when the user deletes one", async () => {
  const [c, t] = ids.g3, shown = async () => (await project("g3")).notesNew; expect(await shown()).toBeUndefined(); said(t, "finished G3"); expect(await until(() => record("g3", 1)?.delivery.state === "delivered")).toBe(true); expect(heard(c)[0]).not.toContain(TIDY); expect(memory("g3").told).toBeUndefined();
  await qd("g3", "--as", "x.kx", "note", "the tenth"); expect(await shown()).toBe(10); await qd("g3", "note", "the eleventh"); const n = read(talk(c)).length, sent = couriers(c); await nap(8000); expect([read(talk(c)).length, couriers(c), typed(c)]).toEqual([n, sent, ""]);
  expect(await post("/api/project", { op: "forget", id: "g3", n: 1, at: 1, by: "", text: "entry 1", pinned: false })).toEqual({ ok: true }); expect(await shown()).toBe(10); expect(await qd("g3", "pin", "2")).toStartWith("pinned #2"); expect(await shown()).toBeUndefined();
  for (let i = 0; i < 7; i++) await qd("g3", "note", `${i}` + "x".repeat(1900)); const p = await project("g3"); expect(p.notesNew).toBeUndefined(); expect(p.notesLeft).toBeGreaterThan(0);      // seven new ones are no reason, those that do not fit are
  for (let i = 0; i < 3; i++) await qd("g3", "note", `short ${i}`); expect(await project("g3")).toMatchObject({ notesNew: 10, notesLeft: expect.any(Number) });
}, 60_000);
portTest.concurrent("a report that did not arrive has the reminder again when it is sent again; no other message has it meanwhile", async () => {
  const [c, t] = ids.g4; courier(c, "lost"); said(t, "finished G4"); expect(await until(() => record("g4", 1)?.delivery.state === "sent" && couriers(c) === 1)).toBe(true); expect(memory("g4").told).toBeUndefined(); courier(c, "ok");
  await post("/api/project", { op: "update", id: "g4", checkMinutes: 1 }); expect(await until(() => notices(c).length === 1)).toBe(true); expect(notices(c)[0]).toContain("Thread slow has been working"); expect(record("g4", 1).delivery.state).toBe("sent"); expect(notices(c)[0]).not.toContain(TIDY);
  expect(await until(() => record("g4", 1).delivery.state === "delivered", 35_000)).toBe(true); expect(heard(c)[0]).toContain(TIDY); expect(await until(() => memory("g4").told)).toBe(true);
}, 60_000);
portTest.concurrent("a notice that was pasted but not sent has reminded nobody; when it is sent after all, it has", async () => {
  const [c] = ids.g5; expect(await until(() => typed(c).includes(TIDY))).toBe(true); await nap(16_000); expect(typed(c)).not.toContain("\r"); expect([notices(c).length, memory("g5").told]).toEqual([0, undefined]);
  rmSync(join(T, "popup-" + c)); screen(c, CLEAR); expect(await until(() => notices(c).length)).toBe(true); expect(notices(c)[0]).toContain(TIDY); expect(await until(() => memory("g5").told)).toBe(true);
}, 60_000);
portTest.concurrent("a notice that never appears in the coordinator's conversation has reminded nobody: a later report has the line", async () => {
  const [c, t] = ids.g6; expect(await until(() => read(log).includes("g6: told the coordinator"))).toBe(true); await nap(8000); expect([notices(c).length, memory("g6").told]).toEqual([0, undefined]);
  courier(c, "ok"); state(t); said(t, "finished G6"); expect(await until(() => heard(c).length === 1)).toBe(true); expect(heard(c)[0]).not.toContain(TIDY); await nap(60_000);      // the notice may still arrive: not a second time meanwhile
  asked(t, "more"); said(t, "more of G6"); expect(await until(() => heard(c).length === 2)).toBe(true); expect(heard(c)[1]).toContain(TIDY); expect(await until(() => memory("g6").told)).toBe(true);
}, 90_000);
portTest.concurrent("a report that was lost and is sent again without the reminder, as the coordinator has tidied meanwhile, has reminded nobody", async () => {
  const [c, t] = ids.g7; courier(c, "lost"); said(t, `finished G7, it quotes: ${TIDY}`); expect(await until(() => record("g7", 1)?.delivery.state === "sent")).toBe(true); expect(record("g7", 1).delivery.tidy).toBe(true); expect(await qd("g7", "pin", "1")).toStartWith("pinned");
  expect(await until(() => record("g7", 1).delivery.state === "delivered", 35_000)).toBe(true); expect(record("g7", 1).delivery.tries).toBe(2); expect(heard(c).length).toBe(1); expect(heard(c)[0]).not.toContain("wants tidying"); await nap(4000); expect(memory("g7").told).toBeUndefined();
}, 60_000);
portTest.concurrent("…and when it is the first copy, with the reminder, that arrives after all, it has", async () => {
  const [c, t] = ids.g8; courier(c, "lost"); said(t, "finished G8"); expect(await until(() => record("g8", 1)?.delivery.state === "sent" && couriers(c) === 1)).toBe(true); const m = memory("g8"); expect(await qd("g8", "pin", "1")).toStartWith("pinned");
  asked(c, `[report from thread x (claude)] It has stopped. Its last message: (report #1, project g8)\nfinished G8\n\n${tidyLine(m, "qd")}`); expect(await until(() => record("g8", 1).delivery.state === "delivered")).toBe(true); expect(await until(() => memory("g8").told)).toBe(true);
}, 60_000);
portTest.concurrent("while not all of the memory fits into a starting text every report has the reminder, never a message of its own; a notice only once in 24 hours; when it fits again, neither", async () => {
  const [c, t] = ids.h1, OVER = /wants tidying: it has 8 entries, .*; it is \d+ characters over the 12000 .* and 2 entries are NOT seen by a new thread\. [^\n]*$/m; courier(c, "lost"); said(t, "finished H1"); expect(await until(() => record("h1", 1)?.delivery.state === "sent" && couriers(c) === 1)).toBe(true); await nap(4000); expect(memory("h1").told).toBeUndefined(); courier(c, "ok");      // sent is not seen
  expect(await until(() => memory("h1").told, 35_000)).toBe(true); expect(heard(c).length).toBe(1); expect(heard(c)[0]).toMatch(OVER); const first = memory("h1").told;
  asked(t, "more"); said(t, "again H1"); expect(await until(() => heard(c).length === 2)).toBe(true); expect(heard(c)[1]).toContain("again H1"); expect(heard(c)[1]).toMatch(OVER); expect(await until(() => memory("h1").told > first)).toBe(true);
  const now = () => [read(talk(c)).length, couriers(c), typed(c).length], rest = now(); await nap(8000); expect(now()).toEqual(rest);
  await post("/api/project", { op: "update", id: "h1", checkMinutes: 1 }); expect(await until(() => notices(c).some((s) => s.includes("Thread slow has been working")))).toBe(true); expect(notices(c).find((s) => s.includes("Thread slow has been working"))).not.toContain(TIDY);
  for (const e of ["1", "2"]) expect(await qd("h1", "forget", e)).toStartWith("removed"); asked(t, "more"); said(t, "third H1"); expect(await until(() => heard(c).length === 3)).toBe(true); expect(heard(c)[2]).not.toContain(TIDY);
}, 90_000);
portTest.concurrent("…also a report that comes while a notice with the reminder has not been seen", async () => {
  const [c, t] = ids.h2; expect(await until(() => read(log).includes("h2: told the coordinator"))).toBe(true); expect(notices(c).length).toBe(0); courier(c, "ok"); state(t); said(t, "finished H2"); expect(await until(() => heard(c).length === 1)).toBe(true); expect(heard(c)[0]).toContain(TIDY);
}, 60_000);
// last, by themselves: they restart the server
portTest("when the coordinator was reminded survives a restart; after 24 hours it is reminded again", async () => {
  const [c1, t1] = ids.g1, [c2, t2] = ids.g2, a = heard(c1).length, b = heard(c2).length; server.kill(); await server.exited; const f = join(conf, "projects.json"), d = JSON.parse(read(f)); d.projects.find((p: any) => p.id === "g2").memory.told -= 24 * 3600_000; put(f, JSON.stringify(d)); await boot();
  for (const t of [t1, t2]) { asked(t, "more"); said(t, "after the restart"); } expect(await until(() => heard(c1).length > a && heard(c2).length > b)).toBe(true); expect(heard(c1).at(-1)).toContain("after the restart"); expect(heard(c1).at(-1)).not.toContain(TIDY); expect(heard(c2).at(-1)).toContain(TIDY);
}, 60_000);
portTest("what was not delivered survives a restart and is sent then, in order; so is what waited for a paused project", async () => {
  const [c, t] = ids.a2, before = heard(c).length; screen(c, MENU); asked(t, "more"); said(t, "report before the restart"); expect(await until(() => record("a2", 2))).toBe(true); await post("/api/project", { op: "pause", id: "a2" });
  asked(t, "more"); said(t, "a second one"); expect(await until(() => record("a2", 3))).toBe(true); server.kill(); await server.exited; screen(c, CLEAR); await boot(); await nap(4000);
  expect(heard(c).length).toBe(before); await post("/api/project", { op: "resume", id: "a2" }); expect(await until(() => heard(c).length === before + 2)).toBe(true);
  expect(heard(c).slice(before).map((s) => /report #(\d+), project a2\)\n(.*)/.exec(s)!.slice(1))).toEqual([["2", "report before the restart"], ["3", "a second one"]]);
}, 90_000);
