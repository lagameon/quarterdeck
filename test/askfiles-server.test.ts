// "Show me the files" and what stands in the session's terminal (the review's reproductions): a real server, and stand-ins for `claude attach` and `tmux attach`
// that show the screens the test writes and note every byte they are sent.
import { afterAll, beforeAll, expect } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canListen, portTest } from "./port";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-askfiles-server-"))), H = join(T, "home"), conf = join(T, "conf"), bin = join(H, ".local/bin"), JOB = "aaaa1111";
let port = 0, server: ReturnType<typeof Bun.spawn>; const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } }, until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(30)) if (await what()) return true; return false; };
const RULE = "─".repeat(70), claudeBox = (s: string) => `the answer\n${RULE}\n❯ ${s}\n${RULE}\n  ? for shortcuts`, codexBox = (s: string) => `• hello\n\n${RULE}\n\x1b[1m›\x1b[0m ${s}\n${RULE}\n  GPT-6.3 Astra high · ~/proj\n  ← for agents`, HINT = "\x1b[2mAsk Codex to do anything\x1b[0m";      // as codex-cli 0.180 draws it
// the two screens of codex.test.ts, which the page knows from `ask` in the listing only
const APPROVE = [...Array(20).fill("text"), "  Would you like to run the following command?", "", "› 1. Yes, proceed", "  2. No"].join("\n"), TRUST = ["> You are in /x", "", "  Trust this folder?", "", "› 1. Yes, continue", "  2. No, quit"].join("\n");
const HINTED = APPROVE + "\n\n  Press enter to confirm or esc to cancel";
const MENU = `${RULE}\n  Ask · Colour\n\n  Which colour?\n\n  ❯ 1. Red\n    2. Blue\n\n  ↑/↓ to navigate · enter to select · esc to cancel\n${RULE}`;
const typed = (id: string) => read(join(T, "typed-" + id));
beforeAll(async () => {
  if (!canListen) return; for (const d of [conf, bin, join(H, ".claude/jobs", JOB)]) mkdirSync(d, { recursive: true }); writeFileSync(join(H, ".claude/jobs", JOB, "state.json"), JSON.stringify({ sessionId: "", name: "demo", state: "done", tempo: "idle", cwd: H, originCwd: H }));
  const attach = (id: string) => `const { appendFileSync, readFileSync, existsSync, writeFileSync } = require("node:fs"), T = ${JSON.stringify(T)}, id = ${id}; let was = ""; const read = (f) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
process.stdin.setRawMode(true); process.stdin.on("data", (d) => { appendFileSync(T + "/typed-" + id, d); const next = read(T + "/after-" + id); if (next && String(d).includes("[201~")) writeFileSync(T + "/screen-" + id, next); });
setInterval(() => { const s = read(T + "/screen-" + id); if (s !== was) { was = s; process.stdout.write("\\x1b[H\\x1b[2J" + s.replace(/\\n/g, "\\r\\n")); } }, 20);`;
  writeFileSync(join(bin, "claude"), `#!${process.execPath}\nif (process.argv[2] !== "attach") { console.log("[]"); process.exit(0); }\n${attach("process.argv[3]")}\n`);
  writeFileSync(join(T, "attach.js"), attach("process.argv[2]")); writeFileSync(join(bin, "tmux"), `#!/bin/sh\ncase "$1" in attach-session) exec "${process.execPath}" "${T}/attach.js" "$3";; esac\nexit 0\n`); writeFileSync(join(bin, "codex"), "#!/bin/sh\nexit 0\n"); for (const f of ["claude", "tmux", "codex"]) chmodSync(join(bin, f), 0o755);
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }); port = free.port!; free.stop(true); writeFileSync(join(conf, "config.json"), JSON.stringify({ owner: "alex@example.com", port, bindTailscale: false, claude: join(bin, "claude"), codex: join(bin, "codex"), tailscale: "/usr/bin/false", lang: "en" }));
  const out = Bun.file(join(T, "log")); server = Bun.spawn([process.execPath, join(import.meta.dir, "../server.ts")], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: H, QUARTERDECK_PORT: String(port), QUARTERDECK_BIND_TS: "0", QUARTERDECK_CONFIG_DIR: conf, QUARTERDECK_DATA_DIR: conf, QUARTERDECK_TEST_DIR: T, QUARTERDECK_BOX: join(T, "box") }, stdout: out, stderr: out });
  if (!(await until(() => fetch(`http://127.0.0.1:${port}/api/hello`).then((r) => r.ok, () => false)))) throw new Error("the test server did not start:\n" + read(join(T, "log")));
}, 20_000);
afterAll(async () => { server?.kill(); await server?.exited; rmSync(T, { recursive: true, force: true }); });
/** Sends as the page does, into a terminal with this screen; `after`: the screen once the text has been pasted. */
let n = 0; async function send(kind: "claude" | "codex", screen: string, more: object = {}, after = "") {
  const id = kind === "claude" ? JOB : `cx-${String(++n).padStart(4, "0")}`, target = kind === "claude" ? `job:${id}` : `tmux:${id}`; writeFileSync(join(T, "after-" + id), ""); writeFileSync(join(T, "screen-" + id), screen);
  const shows = async () => ((await fetch(`http://127.0.0.1:${port}/api/screen?target=${target}`).then((r) => r.json())) as any).lines?.join("\n").includes(screen.split("\n").at(-1)!.trim()); await until(shows, 6000); await Bun.sleep(150); writeFileSync(join(T, "typed-" + id), ""); writeFileSync(join(T, "after-" + id), after);
  const r = await fetch(`http://127.0.0.1:${port}/api/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target, text: "Show me the files", shown: { menu: "", token: "t" + Math.random() }, ...more }) }), d = (await r.json()) as any; await Bun.sleep(100); return { status: r.status, error: String(d.error || ""), typed: typed(id) };
}
const CLEAR = { clear: true };
portTest("review 1: Codex asks for a command or for trust, and the page has not seen it: nothing is written, whoever sends", async () => {
  for (const s of [APPROVE, TRUST]) for (const more of [CLEAR, {}]) expect(await send("codex", s, more)).toEqual({ status: 409, error: "not sent: it is waiting at a question — answer that first", typed: "" }); expect(await send("codex", HINTED, CLEAR)).toMatchObject({ status: 409, typed: "" }); expect(await send("claude", MENU, CLEAR)).toMatchObject({ status: 409, typed: "" });
}, 40_000);
portTest("review 1: …it comes up after the text and before the Enter: no Enter", async () => {
  const r = await send("codex", codexBox(HINT), CLEAR, APPROVE); expect([r.status, r.error]).toEqual([409, expect.stringContaining("it began to ask something just then")]); expect(r.typed).toContain("Show me the files"); expect(r.typed).not.toContain("\r");
}, 20_000);
portTest("review 2: half a sentence stands unsent in the terminal: the message is not added to it; the user's own message goes in as before", async () => {
  for (const [kind, box] of [["claude", claudeBox], ["codex", codexBox]] as const) for (const s of ["half a sentence", "half a\n  sentence"]) expect([kind, s, await send(kind, box(s), CLEAR)]).toEqual([kind, s, { status: 409, error: expect.stringContaining("something is written in the session's input box and not sent yet"), typed: "" }]);
  const own = await send("codex", codexBox("half a sentence")); expect([own.status, own.typed.includes("Show me the files"), own.typed.endsWith("\r")]).toEqual([200, true, true]);
}, 40_000);
portTest("review 2: an input box that cannot be seen is not taken for an empty one", async () => { for (const kind of ["claude", "codex"] as const) expect(await send(kind, "a long draft whose top\nhas scrolled away", CLEAR)).toMatchObject({ status: 409, error: expect.stringContaining("cannot be read right now"), typed: "" }); }, 20_000);
portTest("a clear box, empty or with the program's own dim suggestion: sent, once, with Enter", async () => {
  for (const [kind, s] of [["claude", claudeBox("")], ["claude", claudeBox("\x1b[2mtry a question\x1b[0m")], ["codex", codexBox(HINT)], ["codex", codexBox("")]] as const) { const r = await send(kind, s, CLEAR); expect([kind, r.status, r.typed.split("Show me the files").length - 1, r.typed.endsWith("\r")]).toEqual([kind, 200, 1, true]); }
}, 40_000);
