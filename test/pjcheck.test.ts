// The project check must not harm anything when it cleans up. It keeps that simple: it only ends what it started, by handle, id or
// exact name, and removes only its own temp folder and single files at paths that follow from an id.
// Invented home folders; stand-ins for `claude`, `tmux` and the tools it must not use, which write down how they were called.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { portTest } from "./port";
import { hasSaid, sessionOf, typedInstead } from "../scripts/pjcheck";

const T = realpathSync(mkdtempSync(join(tmpdir(), "qd-pjc-test-"))), SCRIPT = join(import.meta.dir, "..", "scripts", "pjcheck.ts"), ID = "aaaa1111", SID = `${ID}-0000-4000-8000-000000000001`, CX = "01a2bd8b-b4f0-7df2-9d64-40dd481f94d7";
const put = (f: string, text = "x") => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); return f; };
const until = async (what: () => unknown, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true; return false; };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const procs: number[] = []; afterAll(() => { for (const p of procs) if (alive(p)) process.kill(p, "SIGKILL"); rmSync(T, { recursive: true, force: true }); });

/** A home folder with a trusted, empty check folder. `bg`: what the stand-in does after it has made the session. */
function world(name: string, bg = "") {
  const H = join(T, name), D = join(H, "check"), tmp = join(H, "tmp"), bin = join(H, "bin"), JOBS = join(H, ".claude/jobs"), said = join(H, "calls"), slug = join(H, ".claude/projects", D.replace(/[^a-zA-Z0-9]/g, "-"));
  for (const d of [D, tmp, bin, JOBS, slug]) mkdirSync(d, { recursive: true });
  put(join(H, ".claude.json"), JSON.stringify({ projects: { [D]: { hasTrustDialogAccepted: true } } }));
  const tool = (f: string, body: string) => { put(f, "#!/bin/sh\n" + body); chmodSync(f, 0o755); };
  tool(join(H, ".local/bin/claude"), `case "$1" in agents) echo "[]"; exit;; stop|rm) echo "claude $*" >> "${said}";; esac
[ "$1" = rm ] && { [ -f "${JOBS}/$2/stuck" ] && { echo "it does not want to"; exit 1; }; rm -r "${JOBS}/$2"; }
if [ "$1" = --bg ]; then while [ $# -gt 0 ]; do [ "$1" = -n ] && n="$2"; shift; done; ${bg.startsWith("sleep") ? `${bg}; [ -d "${H}" ] || exit 0` : ""}
  mkdir -p "${JOBS}/${ID}"; printf '{"name":"%s","cwd":"%s","sessionId":"${SID}"}' "$n" "$PWD" > "${JOBS}/${ID}/state.json"; echo '{}' > "${slug}/${SID}.jsonl"; touch "${H}/made"; ${bg.startsWith("sleep") ? "" : bg}
  echo "backgrounded · ${ID} · $n"; fi\n`);
  tool(join(H, ".local/bin/codex"), "exit 0\n");                                    // else the server finds the machine's own and asks npm about it, which writes here after the end
  tool(join(bin, "tmux"), `echo "tmux $*" >> "${said}"; [ "$1" = list-sessions ] && echo cx-0000; exit 0\n`);
  for (const t of ["git", "ps", "pgrep", "lsof", "kill", "codex"]) tool(join(bin, t), `echo "${t} $*" >> "${said}"\n`);
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: H, TMPDIR: tmp, TZ: "UTC" }, start = () => { const p = Bun.spawn([process.execPath, SCRIPT, "--cwd", D], { env, stdout: "pipe", stderr: "pipe" }); procs.push(p.pid); return p; };
  const notes = () => { const n = readdirSync(tmp).find((x) => x.endsWith(".json")); const r = n && JSON.parse(readFileSync(join(tmp, n), "utf8")); if (r?.server && !procs.includes(r.server)) procs.push(r.server); return r; };
  const calls = (re = /./) => { try { return readFileSync(said, "utf8").split("\n").filter((l) => l && re.test(l)); } catch { return []; } };
  const temps = () => readdirSync(tmp).filter((x) => x.startsWith("qd-pjcheck-"));          // the folder and the notes
  /** Run until the session is known, do something, then stop it the way Ctrl-C does. */
  const interrupted = async (meanwhile: () => void = () => {}) => { const p = start(); expect(await until(() => notes()?.sessions.length)).toBe(true); const n = notes(); meanwhile(); p.kill("SIGTERM"); const out = await new Response(p.stdout).text(); await p.exited; return { out, n }; };
  return { H, D, temps, JOBS, slug, start, notes, calls, interrupted };
}

portTest.concurrent("interrupted: it ends exactly what it started, and touches neither the folder, nor Codex's configuration, nor anybody's conversation", async () => {
  const w = world("clean"), title = put(join(w.slug, SID, "custom-title.json")), theirs = put(join(w.slug, "bbbb2222-0000-4000-8000-000000000002.jsonl")), conf = put(join(w.H, ".codex/config.toml"), `model = "x"\n\n[projects."/elsewhere"]\ntrust_level = "trusted"\n`), before = readFileSync(conf, "utf8");
  const at = new Date(parseInt(CX.replace("-", "").slice(0, 12), 16)).toLocaleString("sv"), dir = join(w.H, ".codex/sessions", ...at.slice(0, 10).split("-")), file = (id: string) => join(dir, `rollout-${at.replace(" ", "T").replace(/:/g, "-")}-${id}.jsonl`);
  const ours = put(file(CX)), other = put(file(CX.replace(/7$/, "8")), "in the project");
  const { out, n } = await w.interrupted(() => put(join(w.notes().temp, "projects.json"), JSON.stringify({ projects: [{ threads: [{ name: "gamma", tmux: "cx-ab12", codexId: CX }, { name: "x", tmux: "main" }] }] })));
  expect(out).toContain("ok      everything the check created is removed"); expect(alive(n.server)).toBe(false); expect(w.temps()).toEqual([]); expect(readdirSync(w.D)).toEqual([]);
  expect(w.calls(/^claude/)).toEqual([`claude stop ${ID}`, `claude rm ${ID}`]); expect(w.calls(/kill-session/)).toEqual(["tmux kill-session -t =cx-ab12"]);
  expect([join(w.slug, SID + ".jsonl"), dirname(title), theirs, ours, other].map((f) => existsSync(f))).toEqual([false, false, true, false, true]);
  // Codex's configuration has no trust entry for the folder: outside a repository Codex does not ask, so its steps are not left out; the configuration is as it was
  expect(out).not.toContain("skipped two Codex threads"); expect(readFileSync(conf, "utf8")).toBe(before);
  expect(w.calls(/^(git|ps|pgrep|lsof|kill) /)).toEqual([]);
}, 30_000);

portTest.concurrent("killed: the next run stops and removes nothing, says what may be left, and does not start", async () => {
  const w = world("killed"), first = w.start(); expect(await until(() => w.notes()?.sessions.length)).toBe(true); const n = w.notes(); first.kill("SIGKILL"); await first.exited;
  const second = w.start(), err = await new Response(second.stderr).text(); expect(await second.exited).toBe(2);
  for (const x of [`may still be running on port ${n.port} (pid ${n.server} as recorded) — stop it by hand`, `claude stop ${ID}; claude rm ${ID}`, n.temp, "Then remove its notes:  rm "]) expect(err).toContain(x);
  await Bun.sleep(500); expect(alive(n.server)).toBe(true); expect([n.temp, join(w.JOBS, ID), join(w.slug, SID + ".jsonl")].map((f) => existsSync(f))).toEqual([true, true, true]); expect(w.notes()).toEqual(n); expect(w.calls(/^(claude|kill|ps|lsof|pgrep)/)).toEqual([]);
}, 30_000);

portTest.concurrent("killed while a session was being started: its name is in what the next run says", async () => {
  const w = world("starting", "sleep 20"), first = w.start(); expect(await until(() => w.notes()?.starting.length)).toBe(true); const n = w.notes(); first.kill("SIGKILL"); await first.exited;
  const second = w.start(); expect(await new Response(second.stderr).text()).toContain(`perhaps a session "${n.name} · coordinator"`); await second.exited;
}, 30_000);

portTest.concurrent("interrupted while a session is being started: it waits for the id and removes the session", async () => {
  const w = world("midway", "sleep 2"), p = w.start(); expect(await until(() => w.notes()?.starting.length)).toBe(true); await Bun.sleep(300); p.kill("SIGTERM"); await p.exited;
  expect(w.calls(/^claude/)).toEqual([`claude stop ${ID}`, `claude rm ${ID}`]); expect(w.temps()).toEqual([]);
}, 30_000);

portTest.concurrent("a conversation is not removed through a link on the way to it, and is reported", async () => {
  const w = world("linked"), real = join(w.H, "elsewhere"); renameSync(w.slug, real); symlinkSync(real, w.slug);
  const { out } = await w.interrupted(); expect(existsSync(join(real, SID + ".jsonl"))).toBe(true); expect(out).toContain("left behind, remove by hand: " + join(w.slug, SID + ".jsonl"));
}, 30_000);

portTest.concurrent("the temp folder is removed only while it is the one that was made: a link in its place stays, and what it leads to", async () => {
  const w = world("swapped"), mine = put(join(w.H, "mine/important.txt")); let temp = "";
  const { out } = await w.interrupted(() => { temp = w.notes().temp; renameSync(temp, temp + "-moved"); symlinkSync(dirname(mine), temp); });
  expect(existsSync(mine)).toBe(true); expect(out).toContain("left behind, remove by hand: "); expect(out).toContain(temp);
}, 30_000);

portTest.concurrent("the temp folder is known by what it was, not by its path: another folder in its place is neither read nor removed", async () => {
  const w = world("replaced"); let temp = "", moved = "";
  const { out } = await w.interrupted(() => { temp = w.notes().temp; moved = temp + "-moved"; renameSync(temp, moved); put(join(temp, "mine.txt")); put(join(temp, "projects.json"), JSON.stringify({ projects: [{ threads: [{ name: "gamma", tmux: "cx-ffff" }] }] })); });
  expect(existsSync(join(temp, "mine.txt"))).toBe(true); expect(existsSync(moved)).toBe(true); expect(w.calls(/cx-ffff/)).toEqual([]); expect(out).toContain("left behind, remove by hand: "); expect(out).toContain(temp);
}, 30_000);

portTest.concurrent("another session under the same short id is not stopped, not removed, and nobody's conversation is deleted", async () => {
  const w = world("reused"), theirs = SID.replace(/1$/, "9");
  const { out } = await w.interrupted(() => put(join(w.JOBS, ID, "state.json"), JSON.stringify({ name: "mine", cwd: w.D, sessionId: theirs })));
  expect(w.calls(/^claude (stop|rm)/)).toEqual([]); expect(existsSync(join(w.JOBS, ID))).toBe(true); expect(existsSync(join(w.slug, SID + ".jsonl"))).toBe(true); expect(out).toContain(`perhaps session ${SID}: what is under ${ID} now is not it`);
}, 30_000);

portTest.concurrent("a session whose state cannot be read is not taken for removed: it is reported and its conversation stays", async () => {
  const w = world("unreadable"); const { out } = await w.interrupted(() => put(join(w.JOBS, ID, "state.json"), "{ half"));
  expect(w.calls(/^claude (stop|rm)/)).toEqual([]); expect(existsSync(join(w.slug, SID + ".jsonl"))).toBe(true); expect(out).toContain(`perhaps session ${SID}`); expect(out).toContain("FAILED  everything the check created is removed");
}, 30_000);

portTest.concurrent("a session that stays is reported and its conversation kept; a file that turned up in the folder is reported and left alone", async () => {
  const w = world("stuck"); const { out } = await w.interrupted(() => { put(join(w.JOBS, ID, "stuck")); put(join(w.D, "note.txt")); });
  expect(out).toContain(`session ${ID} (claude rm ${ID} said: it does not want to)`); expect(out).toContain(join(w.D, "note.txt")); expect(existsSync(join(w.D, "note.txt"))).toBe(true); expect(existsSync(join(w.slug, SID + ".jsonl"))).toBe(true);
}, 30_000);

portTest.concurrent("a Codex record that is not at the path its id gives is reported, not looked for", async () => {
  const w = world("record"), odd = put(join(w.H, `.codex/sessions/2020/01/01/rollout-2020-01-01T00-00-00-${CX}.jsonl`));
  const { out } = await w.interrupted(() => put(join(w.notes().temp, "projects.json"), JSON.stringify({ projects: [{ threads: [{ name: "gamma", tmux: "cx-ab12", codexId: CX }] }] })));
  expect(out).toContain(`a Codex record whose name ends in ${CX}.jsonl`); expect(existsSync(odd)).toBe(true);
}, 30_000);

portTest.concurrent("a start that fails leaves nothing behind", async () => {
  const w = world("failed", "exit 1"), p = w.start(); expect(await until(() => w.notes()?.server)).toBe(true); const n = w.notes(); expect(await p.exited).toBe(1); expect(w.temps()).toEqual([]); expect(alive(n.server)).toBe(false);
}, 30_000);

test("it does not start in a folder with something in it, or in a git repository", async () => {
  const w = world("refuse"), err = async () => { const p = w.start(), e = await new Response(p.stderr).text(); expect(await p.exited).toBe(2); return e; };
  const f = put(join(w.D, "mine.txt")); expect(await err()).toContain("is not empty: mine.txt"); expect(existsSync(f)).toBe(true); rmSync(f);
  mkdirSync(join(w.H, ".git")); expect(await err()).toContain("is in a git repository"); expect(w.temps()).toEqual([]);
});

test("a thread's answer counts with a remark after it, and not before it is there", () => {
  const head = "RESULT: Replied as asked.\nNEEDS THE USER: nothing\nNOT VERIFIED: nothing\n\n", one = head.replace("as asked", "with BETA-ONE") + "BETA-ONE";      // as Haiku wrote them
  expect(hasSaid(`${one}\n---\n${head}BETA-TWO\n`, "BETA-TWO")).toBe(true); expect(hasSaid(`${one}\n---\n${head}BETA-TWO\n\nNothing to pass on, so I added no project memory entries.`, "BETA-TWO")).toBe(true);
  expect(hasSaid(one, "BETA-TWO")).toBe(false); expect(hasSaid("(nothing written yet)", "BETA-TWO")).toBe(false);
});
test("a thread whose session is not known is a plain message of what is missing", () => {
  const s = { id: ID, sid: SID }; expect(sessionOf("beta", { id: ID }, [{ id: "bbbb2222", sid: "" }, s])).toBe(s);
  expect(() => sessionOf("beta", undefined, [s])).toThrow("the project lists no thread beta"); expect(() => sessionOf("beta", {}, [s])).toThrow("thread beta has no session id"); expect(() => sessionOf("beta", { id: "cccc3333" }, [s])).toThrow("the full session id of thread beta (cccc3333) did not get known");
});
test("no step waits for a thread's text to be the last thing it wrote, or takes a session from an earlier step", () => {
  const s = readFileSync(SCRIPT, "utf8"); expect(s).not.toMatch(/\.endsWith\("[A-Z]/); expect(s).not.toMatch(/run\.sessions\.find\(/); expect(s.match(/await says\("/g)?.length).toBe(2);
});
test("a run whose reports were typed is a failure with the reason, unless this Claude Code cannot send messages", () => {
  const r = (n: number, via?: string, why?: string) => ({ n, delivery: { via, why } }), now = "2.1.358 (Claude Code)";
  expect(typedInstead([r(1, "message"), r(2, "message")], now)).toBe(""); expect(typedInstead([r(1, "message"), r(2, "typed", "refused")], now)).toBe("fell back to typing: #2 (refused)");
  expect(typedInstead([r(1)], now)).toContain("#1"); expect(typedInstead([r(1, "typed")], "2.1.200")).toBeNull(); expect(typedInstead([r(1, "typed")], "2.1.292")).toContain("fell back"); expect(typedInstead([r(1, "typed")], "?")).toContain("fell back");
});
test("the script has no way to do more: no git, no looking for processes, one recursive removal, and it writes only its notes and its server's config", () => {
  const s = readFileSync(SCRIPT, "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  expect(s).not.toMatch(/\[\s*["'`](git|ps|pgrep|lsof|kill|pkill|killall|rm)["'`]/); expect(s).not.toMatch(/process\.kill|discard-unpushed/);
  expect(s.match(/recursive: true/g)?.length).toBe(1); expect(s).toContain("rmSync(TEMP, { recursive: true");
  expect([...s.matchAll(/\b(writeFileSync|appendFileSync|renameSync|symlinkSync|copyFileSync|mkdirSync)\(((?:\w+\([^)]*\)|[^,(])+)/g)].map((m) => m[2])).toEqual(["NOTES", 'join(TEMP, "config.json")', "NOTES"]);
});
