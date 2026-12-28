// The project check cleans up after a run that was killed: exactly what that run made, never a file somebody put there since.
// Invented home folder, a stand-in for `claude` that hangs while it starts the first session, the check's own real server.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-pjc-test-"))), H = join(T, "home"), D = join(H, "check"), tmp = join(T, "tmp"), manifest = join(D, ".qd-pjcheck.json");
const env = { PATH: process.env.PATH || "", HOME: H, TMPDIR: tmp, TMUX_TMPDIR: T, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const check = () => Bun.spawn([process.execPath, join(import.meta.dir, "..", "scripts", "pjcheck.ts"), "--cwd", D, "--no-codex"], { env, stdout: "pipe", stderr: "pipe" });
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
let server = 0; afterAll(() => { if (server && alive(server)) process.kill(server, "SIGKILL"); rmSync(T, { recursive: true, force: true }); });

test("after a killed run the next one removes what that run made, names a foreign file and leaves it alone", async () => {
  for (const d of [D, tmp, join(H, ".local/bin")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(H, ".claude.json"), JSON.stringify({ projects: { [D]: { hasTrustDialogAccepted: true } } }));
  writeFileSync(join(H, ".local/bin/claude"), `#!/bin/sh\ncase "$1" in agents) echo "[]";; --bg) touch "${T}/asked"; sleep 8;; esac\n`); chmodSync(join(H, ".local/bin/claude"), 0o755);
  const first = check(); expect(await until(() => existsSync(join(T, "asked")))).toBe(true); first.kill("SIGKILL"); await first.exited;
  const m = JSON.parse(readFileSync(manifest, "utf8")); server = m.server; expect(alive(server)).toBe(true); expect(existsSync(join(D, ".git"))).toBe(true);
  // the user puts files there: one of their own, one in a folder the check uses too, and their own text in the check's README
  writeFileSync(join(D, "mine.txt"), "mine\n"); mkdirSync(join(D, ".claude")); writeFileSync(join(D, ".claude/settings.json"), "{}"); writeFileSync(join(D, "README.md"), "my notes\n");
  mkdirSync(join(D, ".git/hooks")); writeFileSync(join(D, ".git/hooks/pre-commit"), "mine\n");
  // Codex records of that run which no list ever named: known by the thread's brief, where JSON writes the quotes as \\"
  const days = join(H, ".codex/sessions/2026/12/28"); mkdirSync(days, { recursive: true });
  const record = (n: string, ...said: string[]) => writeFileSync(join(days, `rollout-${n}.jsonl`), [JSON.stringify({ type: "session_meta", payload: { id: n } }), ...said.map((text) => JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }))].join("\n"));
  const brief = `You are the worker thread "gamma" in the project "${m.name}". A coordinator gave you the task below`;
  record("ours", "<environment_context>x</environment_context>", brief); record("other", "What does this mean?", brief);   // the second only quotes it
  const second = check(), err = await new Response(second.stderr).text(); expect(await second.exited).toBe(2);
  for (const f of ["mine.txt", ".claude/settings.json", "README.md", ".git/hooks/pre-commit"]) expect(err).toContain(f);
  expect(readFileSync(join(D, "mine.txt"), "utf8")).toBe("mine\n"); expect(readFileSync(join(D, "README.md"), "utf8")).toBe("my notes\n");
  expect(readdirSync(D).sort()).toEqual([".claude", ".git", "README.md", "mine.txt"]); expect(readdirSync(join(D, ".git"))).toEqual(["hooks"]);   // of the repository only the foreign hook is left; the manifest is gone
  expect(readdirSync(days)).toEqual(["rollout-other.jsonl"]);
  expect(readdirSync(tmp).filter((n) => n.startsWith("qd-pjcheck-"))).toEqual([]); expect(alive(server)).toBe(false);
}, 60_000);
test("what cannot be removed is reported, and the manifest stays for the next run", async () => {
  const gone = Bun.spawn(["true"]); await gone.exited;
  for (const n of [".claude/settings.json", "README.md", "mine.txt"]) rmSync(join(D, n)); rmdirSync(join(D, ".claude")); rmSync(join(D, ".git"), { recursive: true });
  const temp = mkdtempSync(join(tmp, "qd-pjcheck-")), job = join(H, ".claude/jobs/abcd1234"); mkdirSync(job, { recursive: true }); writeFileSync(join(job, "state.json"), JSON.stringify({ name: "qd self-check" }));   // the stand-in's `claude rm` says nothing and does nothing
  writeFileSync(manifest, JSON.stringify({ files: [], trees: [], pid: gone.pid, name: "qd self-check 0000", dir: D, temp, server: 0, port: 1, ids: ["abcd1234"], sids: [], tmux: [], codex: [], codexTrusted: false, slugs: [], started: Date.now() - 5000 }));
  const locked = join(H, ".codex/sessions/2026/12/29"); mkdirSync(locked, { recursive: true });
  writeFileSync(join(locked, "rollout-stays.jsonl"), JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: 'You are the worker thread "gamma" in the project "qd self-check 0000".' }] } })); chmodSync(locked, 0o555);
  const p = check(), err = await new Response(p.stderr).text(); expect(await p.exited).toBe(2); expect(err).toContain("Could not remove: session abcd1234"); expect(err).toContain("rollout-stays.jsonl"); chmodSync(locked, 0o755); expect(existsSync(manifest)).toBe(true);
}, 60_000);
