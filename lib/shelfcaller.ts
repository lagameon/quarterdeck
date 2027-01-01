// Which session runs `qd show`? A variable in the environment does not say it: it is inherited by everything a session starts, other agents included (a
// Codex that was first started from Claude Code carries that session's id for good). What counts is the agent nearest above the command in the process tree.
//
// Two places ask: the server, which can see the processes of this machine and knows whose connection it is talking on, and `qd` itself before it uses the
// hand-over folder, where there is no connection. Whatever cannot be told is refused; nothing is guessed.
import { existsSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { basename, join } from "node:path";

export type Proc = { pid: number; ppid: number; name: string };
export const PS = ["ps", "-axo", "pid=,ppid=,comm="];
export const procsOf = (out: string): Map<number, Proc> => new Map(out.split("\n").flatMap((l) => { const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(l); return m ? [[Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), name: m[3] }] as const] : []; }));
/** Linux cuts the name after 15 characters, and some versions of Claude Code are called after their number: there the command line and the program count, too. */
function names(p: Proc): string[] {
  const more: string[] = []; if (process.platform === "linux") { try { more.push(readFileSync(`/proc/${p.pid}/cmdline`, "utf8").split("\0")[0]!); } catch {} try { more.push(...readlinkSync(`/proc/${p.pid}/exe`).split("/").filter((x) => x === "claude")); } catch {} }
  return [p.name, ...more].map((x) => basename(x));
}
/** The agent nearest above a process: which program, and its process. null = none is there. */
export function nearestAgent(pid: number, procs: Map<number, Proc>): { agent: "claude" | "codex"; pid: number } | null {
  for (let p = procs.get(procs.get(pid)?.ppid ?? 0), i = 0; p && i < 64; p = procs.get(p.ppid), i++) {
    const n = names(p); if (n.some((x) => /^claude(\s|$)/.test(x))) return { agent: "claude", pid: p.pid }; if (n.some((x) => /^codex(\W|$)/.test(x))) return { agent: "codex", pid: p.pid };
  }
  return null;
}
/** The session a Claude Code process is in now, as Claude Code itself keeps it (<config>/sessions/<pid>.json). Not a public interface: "" when it is not there. */
export function claudeSession(pid: number, configDirs: string[]): string {
  const ids = new Set(configDirs.flatMap((d) => { try { const s = JSON.parse(readFileSync(join(d, "sessions", `${pid}.json`), "utf8")); return s?.pid === pid && typeof s.sessionId === "string" ? [s.sessionId] : []; } catch { return []; } }));
  return ids.size === 1 ? [...ids][0]! : "";
}
/** Is this process at the other end of a connection to us? It names itself, so it is checked. `port`: of its end. */
export async function isPeer(pid: number, port: number, run: (cmd: string[], o: { timeoutMs: number }) => Promise<{ code: number; out: string }>): Promise<boolean> {
  if (!(Number.isInteger(pid) && pid > 1 && port > 0)) return false;
  if (existsSync("/proc/net/tcp")) try {
    const end = `:${port.toString(16).toUpperCase().padStart(4, "0")}`, node = readFileSync("/proc/net/tcp", "utf8").split("\n").map((l) => l.trim().split(/\s+/)).find((c) => c[1]?.endsWith(end) && c[3] === "01")?.[9];
    return !!node && readdirSync(`/proc/${pid}/fd`).some((f) => { try { return readlinkSync(`/proc/${pid}/fd/${f}`) === `socket:[${node}]`; } catch { return false; } });
  } catch { return false; }
  const r = await run(["lsof", "-nPbw", "-a", "-p", String(pid), `-iTCP:${port}`, "-Fn"], { timeoutMs: 5000 }); return r.code === 0 && r.out.split("\n").some((l) => l.startsWith("n") && l.includes(`:${port}->`));
}
/** For the hand-over folder, asked by `qd`: does this command run in Codex's own sandbox? `ps` = the processes, or null when they may not be listed.
 *  Without them we are in a sandbox. Claude Code marks its own (SANDBOX_RUNTIME), and cannot itself run inside one without network, so the other kind is Codex's. */
export function inCodex(pid: number, ps: Map<number, Proc> | null, env: Record<string, string | undefined>): boolean {
  if (!env.CODEX_THREAD_ID) return false; if (ps && ps.has(pid)) { const a = nearestAgent(pid, ps); if (a) return a.agent === "codex"; return ps.get(1)?.name.startsWith("bwrap") === true && !!env.CODEX_SANDBOX_NETWORK_DISABLED; }      // (Linux: the sandbox has a list of processes of its own)
  return !!env.CODEX_SANDBOX_NETWORK_DISABLED && !env.SANDBOX_RUNTIME;
}
