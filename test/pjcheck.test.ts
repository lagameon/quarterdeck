// The project check cleans up after a run that was killed: exactly what that run made, never a file somebody put there since.
// Invented home folder, a stand-in for `claude` that hangs while it starts the first session, the check's own real server.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
  const second = check(), err = await new Response(second.stderr).text(); expect(await second.exited).toBe(2);
  for (const f of ["mine.txt", ".claude/settings.json", "README.md"]) expect(err).toContain(f);
  expect(readFileSync(join(D, "mine.txt"), "utf8")).toBe("mine\n"); expect(readFileSync(join(D, "README.md"), "utf8")).toBe("my notes\n");
  expect(readdirSync(D).sort()).toEqual([".claude", "README.md", "mine.txt"]);                    // .git and the manifest are gone
  expect(readdirSync(tmp).filter((n) => n.startsWith("qd-pjcheck-"))).toEqual([]); expect(alive(server)).toBe(false);
}, 60_000);
