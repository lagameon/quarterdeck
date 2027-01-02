// quarterdeck — remote control for Claude Code over Tailscale.
// One Bun process: HTTP API + static UI + WebSocket PTY hub + transcript tail.
import { readdirSync, statSync, existsSync, openSync, readSync, closeSync, readFileSync, writeFileSync, mkdirSync, chmodSync, realpathSync, unlinkSync, rmSync } from "node:fs";
import webpush from "web-push";
import { Terminal as HeadlessTerm } from "@xterm/headless";
import { parseMenu } from "./menu";
import { startWatchdog } from "./lib/watchdog";
import { liveMerge, liveText, liveTool } from "./lib/livetext";
import { taskNotification } from "./lib/tasknote";
import { queuedUserTexts, userText } from "./lib/usertext";
import { CODEX_BOX, boxState, inputBox, notesOf, type Cell } from "./lib/notes";
import { BLIND_MS, Ledger, REPORT_LIMIT_DEFAULT, changedSince, claudeSaid, codexSaid, deliveryStep, isNews, isPicture, isReport, messageIn, msgMark, paced, parseBlock, parseReview, reportText, settleMs, statusFiles, type Report, type Said } from "./lib/reports";
import { pendingQuestion, lastMessageAt, phaseOfLines } from "./lib/phase";
import { HANDOFF_ASK, ctxLimit, handoffPrompt, lastCompaction, looksLikeNote, usageOfLines } from "./lib/context";
import { applyMarks, dropLater, replaceMark, takeReplaced, type Marks } from "./lib/marks";
import { askedElse, keyRefused, type Last, type Shown } from "./lib/asked";
import { activity, isSig, listState, waitsInWords } from "./public/home.js";
import { addHours, dayHours, hasHours } from "./lib/hours";
import { CHECK_MINUTES_DEFAULT, stillWorkingText, Limiter, MAX_THREADS_DEFAULT, adoptPrompt, coordinatorPrompt, backgroundOnly, needsUser, parseQd, threadBrief, reviewTask, threadName, threadOpen, threadState, type Project, type Thread, type ThreadState } from "./lib/projects";
import { Terminals, claimCodex, codexAsks, codexEvents, codexMeta, codexFirst, codexMark, codexState, type CodexMeta, type CodexStart, tmuxAnswer } from "./lib/codex";
import { MEMORY_COMMANDS, THREAD_COMMANDS, memoryCommand, memoryOf, memoryReminder, newestFirst, hasTidyLine, overBy, tidyLine, tidyShown, type Memory } from "./lib/pjmemory";
import { boxPath, boxReady, parseAsk, putAnswer, takeAsks } from "./lib/qdbox";
import { FILE_MAX, Refused, Shelf, isSent, readUpTo, relayedHeaders, shelfHeaders } from "./lib/shelf";
import { NotShown, readPicture, readReportFile, worthALink } from "./lib/reportfile";
import { protectedBy } from "./lib/protected";
import { shelfBox, takeHanded } from "./lib/shelfbox";
import { PS, claudeSession, isPeer, nearestAgent, procsOf } from "./lib/shelfcaller";
import { replaceFile } from "./lib/replacefile";
import { isSelfCheck } from "./lib/selfname";
import { PROTOCOL, buildId, startHealth } from "./lib/machine";
import { putText, sweepTexts, textRefused, textTaken, withText } from "./lib/codexstart";
import { mergeBranch, refusalOver } from "./lib/land";
import { join, basename, dirname } from "node:path";
import { homedir, hostname as osHostname } from "node:os";
import type { ServerWebSocket } from "bun";
import { deviceAllowed, parseAllowedDevices } from "./lib/devices.ts";

// `bun server.ts --build-id` prints the id of this code and exits (the deploy script compares it with the node's).
const BUILD = buildId(import.meta.dir);
if (process.argv.includes("--build-id")) { console.log(BUILD); process.exit(0); }
const STARTED_AT = Date.now();
const APP_VERSION: string = (() => { try { return JSON.parse(readFileSync(join(import.meta.dir, "package.json"), "utf8")).version || "?"; } catch { return "?"; } })();

// Every log line starts with the local date and time (launchd / systemd files have none of their own).
for (const k of ["log", "warn", "error"] as const) {
  const orig = console[k].bind(console);
  console[k] = (...a: unknown[]) => orig(new Date().toLocaleString("sv").slice(5), ...a); // "11-26 23:07:02"
}
const HOME = homedir();
const CLAUDE_DIR = join(HOME, ".claude");
const JOBS_DIR = join(CLAUDE_DIR, "jobs");
const PROJECTS_DIR = join(CLAUDE_DIR, "projects");

// ───────────────────────────── accounts ("profiles") ─────────────────────────────
// Each profile is a Claude Code config dir with its OWN login and background sessions, so several accounts
// stay signed in side by side and nothing ever copies credentials between them (no refresh-token rotation
// trouble). The default dir (~/.claude) is used WITHOUT CLAUDE_CONFIG_DIR — setting it would move
// ~/.claude.json into the dir. Extra profiles come from config.json: "profiles": [{"id": "work", "dir": "~/.claude-work"}].
type Profile = { id: string; dir: string; isDefault: boolean };
const PROFILES: Profile[] = (() => {
  let list: any[] = [];
  try { list = JSON.parse(readFileSync(join(process.env.QUARTERDECK_CONFIG_DIR || join(HOME, ".config/quarterdeck"), "config.json"), "utf8")).profiles || []; } catch {}
  const norm = (d: string) => d.replace(/^~(?=\/|$)/, HOME).replace(/\/+$/, "");
  const out: Profile[] = [{ id: "default", dir: CLAUDE_DIR, isDefault: true }];
  for (const x of list) {
    const dir = norm(String(x?.dir || "")); if (!dir || dir === CLAUDE_DIR || !existsSync(dir)) continue;
    const id = String(x?.id || basename(dir)).replace(/[^\w.-]/g, "").slice(0, 32);
    if (id && id !== "default" && !out.some((p) => p.id === id || p.dir === dir)) out.push({ id, dir, isDefault: false });
  }
  return out;
})();
const profileById = (id?: unknown): Profile | null => PROFILES.find((p) => p.id === (id ? String(id) : "default")) || null;
const profileEnv = (p: Profile | null): Record<string, string> => (p && !p.isDefault ? { CLAUDE_CONFIG_DIR: p.dir } : {});
function profileOfJob(id: string): Profile | null {
  for (const p of PROFILES) if (existsSync(join(p.dir, "jobs", id, "state.json"))) return p;
  return null;
}
// Transcript roots, de-duplicated (a profile may share ~/.claude/projects through a symlink).
// Looked up again every 30 s, not once at startup: on a fresh machine ~/.claude/projects only appears with the first
// Claude session, and a server started before that saw no sessions at all until restarted (seen on a new node).
let projectRootsCache = { at: 0, list: [] as string[] };
function projectRoots(): string[] {
  if (Date.now() - projectRootsCache.at < 30_000) return projectRootsCache.list;
  const seen = new Set<string>(); const out: string[] = [];
  for (const p of PROFILES) { const d = join(p.dir, "projects"); let r = d; try { r = realpathSync(d); } catch { continue; } if (!seen.has(r)) { seen.add(r); out.push(d); } }
  projectRootsCache = { at: Date.now(), list: out };
  return out;
}
const accounts = swr(60_000, () => Promise.all(PROFILES.map(async (p) => {
  const r = await run([CLAUDE_BIN, "auth", "status"], { timeoutMs: 15000, env: profileEnv(p) });
  let d: any = {}; try { d = JSON.parse(r.out); } catch {}
  return { id: p.id, dir: p.dir.replace(HOME, "~"), isDefault: p.isDefault, loggedIn: !!d.loggedIn, email: d.email || null, planTier: d.planTier || null, loginExpiresAt: d.loginExpiresAt || null };
})), [] as any[]);
const accountsStatus = () => accounts.get();
const PUBLIC = join(import.meta.dir, "public");
const NM = join(import.meta.dir, "node_modules");

// Configuration: ~/.config/quarterdeck/config.json (env vars override). See config.example.json.
const CONF_DIR = process.env.QUARTERDECK_CONFIG_DIR || join(HOME, ".config/quarterdeck");
const CONFIG: Record<string, any> = (() => { try { return JSON.parse(readFileSync(join(CONF_DIR, "config.json"), "utf8")); } catch { return {}; } })();
const PORT = Number(process.env.QUARTERDECK_PORT || CONFIG.port || 7690);
// The ONE Tailscale login allowed in. Required — quarterdeck gives a shell, so there is no default.
const OWNER: string = process.env.QUARTERDECK_OWNER || CONFIG.owner || "";
if (!OWNER) {
  console.error(`[quarterdeck] refusing to start: set "owner" (your Tailscale login, e.g. you@example.com) in ${join(CONF_DIR, "config.json")} or QUARTERDECK_OWNER.`);
  process.exit(1);
}
const TAILSCALE = process.env.QUARTERDECK_TAILSCALE || CONFIG.tailscale || (process.platform === "darwin" ? "/Applications/Tailscale.app/Contents/MacOS/Tailscale" : "tailscale");
const CLAUDE_BIN = process.env.QUARTERDECK_CLAUDE || CONFIG.claude || join(HOME, ".local/bin/claude");
const BIND_TS = (process.env.QUARTERDECK_BIND_TS ?? (CONFIG.bindTailscale === false ? "0" : "1")) !== "0"; // also listen on the Tailscale IP
// "lang" in config.json: the page's default language ("en" | "zh"; each device can switch) and the language of
// the texts the server writes itself (push notifications, a few error messages). English text is the key.
const LANG: string = ["en", "zh"].includes(CONFIG.lang) ? CONFIG.lang : "en";
const ZH: Record<string, string> = {
  "This has changed since it was shown — look again": "显示之后它又变了，请再看一下",
  "it waits at a question for the user": "它正停在一个等你回答的问题上",
  "its turn is over, but a sub-agent it started still runs and the session shows as waiting: it may have a question open for the user. Try again when the sub-agent has ended": "它这一轮结束了，但它派出的子代理还在运行，会话显示为在等待：可能有一个问题等你回答。等子代理结束后再标记完成",
  "not sent: something is written in the session's input box and not sent yet — send or remove it in the Terminal view first": "没有发出：这个会话的输入框里有还没发送的文字，请先到终端视图里发送或删掉它",
  "not sent: the session's input box cannot be read right now, so something unsent may be in it — look in the Terminal view": "没有发出：现在读不到这个会话的输入框，里面可能有没发送的文字，请到终端视图里看一下",
  "not sent: it is waiting at a question — answer that first": "没有发出：它正停在一个问题上，请先回答那个问题",
  "not sent: this page is from another version of Quarterdeck — load it again (and update the other machine if that does not help)": "没有发出：这个页面和那台机器上的 Quarterdeck 版本不同。请重新加载页面（还不行就更新另一台机器）",
  "not sent: the cursor is in the text field there, a number would become part of the text": "没有发出：那边的光标在输入框里，按数字会变成打字",
  "not sent: a question is open there that cannot be read here — answer it in the Terminal view": "没有发出：那边有一个这里读不懂的问题正开着，请在终端视图里回答",
  "not sent: it began to ask something just then. The text may still be in the session's input box — look there first": "没有发出：它刚好开始问问题。文字可能还留在那个会话的输入框里，请先去看一下",
  "{branch} has changed since it was shown (now {now}). Nothing was merged: look at it again.": "{branch} 在显示之后又变了（现在是 {now}）。没有合并，请再看一下。",
  "This thread was continued in a new session since it was shown. Nothing was merged: look at it again.": "这条对话串在显示之后已经由新会话接续。没有合并，请再看一下。",
  "Background sessions can't start in your home folder: pick a project folder.": "后台会话不能在主目录启动：请选一个项目文件夹。",
  "Claude Code has not trusted {dir} itself yet": "Claude Code 还没有信任 {dir} 本身",
  "The text is too long to start Codex with: it has {n} bytes, at most {max} are possible (a Chinese character counts as three). Nothing was started.": "文字太长，无法用它启动 Codex：共 {n} 字节，最多 {max} 字节（一个汉字算三个字节）。没有启动任何会话。",
  "The text contains a NUL character, which cannot be handed to Codex. Nothing was started.": "文字里有一个空字符（NUL），无法交给 Codex。没有启动任何会话。",
  "Paused": "已暂停",
  "The report of {name} could not be saved ({why}). It is tried again.": "{name} 的汇报没能存盘（{why}），会再试。",
  "The report of {name} did not reach the coordinator. Tell it to run: qd report {name}": "{name} 的汇报没能送到协调者。请让它运行：qd report {name}",
  "git could not read the state of {dir}. Nothing was merged.": "git 读不出 {dir} 的状态。没有合并任何内容。",
  "a merge": "合并", "a rebase": "变基（rebase）", "a cherry-pick": "拣选（cherry-pick）", "a revert": "还原（revert）", "a cherry-pick or revert": "拣选或还原（cherry-pick / revert）",
  "{dir} is in the middle of {what}: finish or abort it there first. Nothing was merged.": "{dir} 里有一个还没做完的{what}：请先在那里完成或中止它。没有合并任何内容。",
  "{dir} has unresolved conflicts ({files}): resolve them first. Nothing was merged.": "{dir} 里有未解决的冲突（{files}）：请先解决。没有合并任何内容。",
  "git could not merge {branch}: {said}": "git 没能合并 {branch}：{said}",
  "{dir} is now in the middle of a merge: finish it there (git commit) or abort it (git merge --abort).": "{dir} 现在停在一个没做完的合并里：请在那里完成它（git commit）或中止它（git merge --abort）。",
  "{branch} adds files where something already exists in {dir}, for example a file that is not in git (untracked or ignored): {files}. Merging could replace it. Move or rename it first, or merge by hand. Nothing was merged.": "{branch} 要新增的文件，在 {dir} 里同样的位置已经有东西了，比如没有进 git 的文件（未跟踪或被忽略）：{files}。合并可能会把它覆盖掉。请先移走或改名，或手动合并。没有合并任何内容。",
  "{dir} changed while the merge was being checked. Nothing was merged: look at it and try again.": "检查期间 {dir} 有了变化。没有合并任何内容：请看一下再试。",
  "{dir} is not on a branch (detached HEAD), so there is nothing to merge into: switch to a branch there first. Nothing was merged.": "{dir} 现在不在任何分支上（detached HEAD），没有可以并入的分支：请先在那里切换到一个分支。没有合并任何内容。",
  "no branch": "（没有分支）", "{dir} is now on {now}, not on {was}": "{dir} 现在在 {now} 上，不在 {was} 上", "{branch} is not part of what is checked out there": "那里当前的内容不包含 {branch}",
  "git reported no error, but {branch} is not merged as it should be. Everything was left as it is": "git 没有报错，但 {branch} 并没有正常合并。一切保持原样",
  "{branch} conflicts with the folder in: {files}. Nothing in the folder was touched. The thread's work has to be brought up to date with the folder first (merge the folder's branch into {branch} there), then merge again.": "{branch} 和项目目录有冲突：{files}。目录里什么都没动。要先让这个对话串把目录的最新内容并进 {branch}，再来合并。",
  "Merging from here needs git 2.38 or newer on that machine ({v}). Nothing was merged: merge {branch} by hand, or update git.": "在这里合并需要那台机器上的 git 不低于 2.38（现在是 {v}）。没有合并任何内容：请手动合并 {branch}，或更新 git。",
  "Paused: too many round trips between the coordinator and its threads. Look at it, then resume.": "已暂停：协调者和对话串之间来回太多次。看一下情况，再点继续。",
  "today's budget is used up ({u} of {m} tokens)": "今天的预算用完了（已用 {u}，上限 {m} token）",
  "the account's quota is at {n}% (the project stops at {m}%)": "账号额度已用到 {n}%（项目设定到 {m}% 暂停）",
  " (only a folder above it is trusted, which background sessions don't accept)": "（只有上级文件夹被信任，后台会话不认）",
  ". It will not ask in this folder, because {above} is trusted already: start the session in {above}.": "。在这个文件夹里打开也不会再询问，因为 {above} 已被信任：请在 {above} 里开会话。",
  ". Open Claude in this folder once and accept the trust question, then start the session.": "。先在这个文件夹里打开一次 Claude 并同意信任，再启动会话。",
  "⚠ {m}: disk almost full": "⚠ {m}：磁盘快满了", "⚠ Quarterdeck self-check: {n} failed": "⚠ Quarterdeck 自检：{n} 项未通过", "{p}% free ({f} GB of {t} GB)": "剩 {p}%（{t} GB 中剩 {f} GB）",
  "⚠ {m}: Claude account {a} is logged out": "⚠ {m}：Claude 账号 {a} 已登出", "background sessions on this account can't run until you log in again": "重新登录之前，这个账号的后台会话无法运行",
  "⚠ {m}: Claude login expires today": "⚠ {m}：Claude 登录今天到期", "⚠ {m}: Claude login has expired": "⚠ {m}：Claude 登录已过期", "⚠ {m}: Claude login expires in {n} days": "⚠ {m}：Claude 登录 {n} 天后到期",
  "{a}: run `claude auth login` on {m}": "{a}：在 {m} 上运行 `claude auth login`",
  "⚑ A session needs you": "⚑ 有会话在等你", "needs your reply": "需要你回复", "needs your input": "需要你处理",
  "✓ A session finished": "✓ 有会话完成了", "finished": "已完成",
  "{n} rule files": "{n} 个规则文件", "{n} rule files (some load only for matching paths)": "{n} 个规则文件（部分只在匹配路径时加载）",
  "personal, not in git": "个人用，不进 git", "{i} index lines · {f} topic files": "索引 {i} 行 · 专题文件 {f} 个",
};
function tr(key: string, vars?: Record<string, unknown>): string {
  const s = (LANG === "zh" && ZH[key]) || key;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
}
const DATA_DIR = String(process.env.QUARTERDECK_DATA_DIR || CONFIG.dataDir || join(HOME, ".local/share/quarterdeck")).replace(/^~(?=\/|$)/, HOME);

// ───────────────────────────── helpers ─────────────────────────────
type RunOpts = { cwd?: string; timeoutMs?: number; env?: Record<string, string> };
type RunResult = { code: number; out: string; err: string };
// Every external command (claude, git, tailscale, tmux) runs WITHOUT blocking: a slow or stuck one must never
// freeze the page, the terminals or the push watcher. The timeout kills it; code -1 = failed to start / killed.
const RUN_MAX = 8; let running = 0; const runQueue: (() => void)[] = [];
async function run(cmd: string[], opts: RunOpts = {}): Promise<RunResult> {
  if (running >= RUN_MAX) await new Promise<void>((r) => runQueue.push(r)); // e.g. the Changes view: up to 4 git calls per file
  running++;
  try { return await runNow(cmd, opts); } finally { running--; runQueue.shift()?.(); }
}
async function runNow(cmd: string[], opts: RunOpts): Promise<RunResult> {
  const timeoutMs = opts.timeoutMs ?? 15000;
  let p: ReturnType<typeof Bun.spawn>;
  try { p = Bun.spawn(cmd, { cwd: opts.cwd, env: { ...childEnv(), ...(opts.env || {}) }, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: timeoutMs, killSignal: "SIGKILL" }); }
  catch (e: any) { return { code: -1, out: "", err: String(e?.message || e) }; }
  const [out, err, code] = await Promise.all([new Response(p.stdout as ReadableStream).text(), new Response(p.stderr as ReadableStream).text(), p.exited]);
  if (p.signalCode === "SIGKILL") console.warn(`[run] ${basename(cmd[0])} ${cmd.slice(1, 3).join(" ")}: killed after ${timeoutMs} ms`);
  return { code: p.signalCode ? -1 : code ?? -1, out, err };
}
const plugins: Plugin[] = []; // filled at the end of startup, see "plug-ins"
// Only for one-off calls at startup, before the server accepts requests.
function runSync(cmd: string[], opts: RunOpts = {}): RunResult {
  const p = Bun.spawnSync(cmd, { cwd: opts.cwd, env: { ...childEnv(), ...(opts.env || {}) }, stdout: "pipe", stderr: "pipe", timeout: opts.timeoutMs ?? 15000 });
  return { code: p.exitCode ?? -1, out: p.stdout.toString(), err: p.stderr.toString() };
}
// Cached value refreshed in the background ("stale while revalidate"): callers get the last answer at once and
// only the very first call waits. One refresh at a time.
function swr<T>(maxAgeMs: number, load: () => Promise<T>, initial: T) {
  let val = initial, at = 0, filled = false, inflight: Promise<void> | null = null;
  const refresh = () => (inflight ||= load().then((v) => { val = v; at = Date.now(); filled = true; }, (e) => { console.warn(`[swr] ${e?.message || e}`); at = Date.now(); }).finally(() => { inflight = null; }));
  return {
    async get(): Promise<T> { if (!filled) await refresh(); else if (Date.now() - at > maxAgeMs) refresh(); return val; },
    peek: () => val,
    invalidate() { at = 0; },
  };
}
function childEnv(): Record<string, string> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env.TMUX; delete env.TMUX_PANE; delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT;
  for (const k of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_PID", "CODEX_THREAD_ID", "CODEX_SESSION_ID", "CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED"]) delete env[k];      // of the session this server was started from, if it was
  env.TERM = "xterm-256color"; env.COLORTERM = "truecolor"; env.LANG = env.LANG || "en_US.UTF-8";
  env.PATH = [join(HOME, ".local/bin"), join(HOME, ".bun/bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin", env.PATH || ""].join(":");
  return env;
}
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const readJson = (p: string) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };

function readHead(path: string, bytes: number): string {
  const fd = openSync(path, "r"); try { const b = Buffer.alloc(bytes); const n = readSync(fd, b, 0, bytes, 0); return b.subarray(0, n).toString("utf8"); } finally { closeSync(fd); }
}
function readRange(path: string, from: number, to: number): string {
  const fd = openSync(path, "r"); try { const b = Buffer.alloc(Math.max(0, to - from)); const n = readSync(fd, b, 0, b.length, from); return b.subarray(0, n).toString("utf8"); } finally { closeSync(fd); }
}
function readTail(path: string, bytes: number): string {
  const size = statSync(path).size; const start = Math.max(0, size - bytes);
  const fd = openSync(path, "r"); try { const b = Buffer.alloc(size - start); readSync(fd, b, 0, b.length, start); return b.toString("utf8"); } finally { closeSync(fd); }
}

// ───────────────────────────── auth ─────────────────────────────
// Loopback = local user (or `tailscale serve`, which forwards identity headers).
// Tailnet peers are checked with `tailscale whois`: must be OWNER's own, untagged device — and, when
// "allowedDevices" is set, one of the listed Tailscale IPs. Without the list every untagged machine of the
// owner's gets in, including servers that face the internet.
const ALLOWED_DEVICES = parseAllowedDevices(CONFIG.allowedDevices);
const whoisCache = new Map<string, { ok: boolean; who: string; at: number }>();
const whoisInflight = new Map<string, Promise<{ ok: boolean; who: string }>>();
async function authorize(req: Request, ip: string | undefined): Promise<{ ok: boolean; who: string }> {
  if (!ip) return { ok: false, who: "?" };
  const addr = ip.replace(/^::ffff:/, "");
  if (addr === "127.0.0.1" || addr === "::1") {
    // Via `tailscale serve`: it always adds X-Forwarded-For + Tailscale-Headers-Info, but sends
    // Tailscale-User-Login only for user-owned nodes — tagged nodes arrive WITHOUT it, so a missing
    // login on a proxied request must be a denial, never "local".
    const fwd = req.headers.get("x-forwarded-for");
    const proxied = fwd !== null || req.headers.has("tailscale-headers-info") || req.headers.has("tailscale-user-login");
    if (!proxied) return { ok: true, who: "local" };
    const login = req.headers.get("tailscale-user-login");
    if (login !== OWNER) { console.warn(`[auth] denied proxied request (login=${login ?? "none"}, from=${fwd})`); return { ok: false, who: login || "tagged/unknown" }; }
    const peer = (fwd || "").split(",").map((s) => s.trim()).filter(Boolean).pop();
    if (!peer) return { ok: false, who: login };
    if (peer === "127.0.0.1" || peer === "::1") return { ok: true, who: `${login}@local` };
    return whoisCheck(peer);
  }
  return whoisCheck(addr);
}
function whoisCheck(addr: string): Promise<{ ok: boolean; who: string }> {
  const c = whoisCache.get(addr);
  if (c && Date.now() - c.at < 5 * 60_000) return Promise.resolve(c);
  // A page load fires many requests at once: they share one `tailscale whois`.
  let p = whoisInflight.get(addr);
  if (!p) { p = whoisLookup(addr).finally(() => whoisInflight.delete(addr)); whoisInflight.set(addr, p); }
  return p;
}
async function whoisLookup(addr: string): Promise<{ ok: boolean; who: string }> {
  let res = { ok: false, who: addr, at: Date.now() };
  const r = await run([TAILSCALE, "whois", "--json", addr], { timeoutMs: 5000 });
  if (r.code === 0) {
    try {
      const d = JSON.parse(r.out);
      const tags = d?.Node?.Tags || [];
      const login = d?.UserProfile?.LoginName || "";
      res = { ok: login === OWNER && tags.length === 0 && deviceAllowed(ALLOWED_DEVICES, d?.Node?.Addresses), who: `${login}@${d?.Node?.ComputedName || d?.Node?.Name || addr}`, at: Date.now() };
    } catch {}
  }
  // Cache only real answers: if `tailscale whois` itself failed (CLI hiccup, daemon restarting), deny this
  // request but retry on the next one instead of locking the device out for the full cache period.
  if (r.code === 0) whoisCache.set(addr, res);
  if (!res.ok) console.warn(`[auth] denied ${addr} (${res.who})${r.code === 0 ? "" : ` — whois failed (exit ${r.code}): ${r.err.trim().slice(0, 120)}`}`);
  return res;
}
// Block cross-site requests (a page on another origin poking the API / WS from an allowed device).
// DNS-rebinding guard: a page on another site could re-point its own hostname at 127.0.0.1 and then
// talk to quarterdeck "same-origin". So the Host header must be one of quarterdeck's own names.
const ALLOWED_HOSTS = new Set<string>(["localhost", "127.0.0.1", "[::1]", ...((CONFIG.allowedHosts || []) as string[])]);
function learnTailscaleNames() {
  const r = runSync([TAILSCALE, "status", "--json"], { timeoutMs: 5000 });
  try {
    const d = JSON.parse(r.out); const self = d?.Self || {};
    for (const ip of self.TailscaleIPs || []) ALLOWED_HOSTS.add(ip.includes(":") ? `[${ip}]` : ip);
    const dns = String(self.DNSName || "").replace(/\.$/, ""); if (dns) { ALLOWED_HOSTS.add(dns); ALLOWED_HOSTS.add(dns.split(".")[0]); }
    if (self.HostName) ALLOWED_HOSTS.add(String(self.HostName).toLowerCase());
  } catch {}
}
learnTailscaleNames();
function hostAllowed(req: Request): boolean {
  const h = (req.headers.get("host") || "").toLowerCase();
  const name = h.startsWith("[") ? h.slice(0, h.indexOf("]") + 1) : h.split(":")[0];
  return ALLOWED_HOSTS.has(name);
}
// Fetch metadata (sent by all modern browsers, incl. on no-cors GETs where Origin is absent):
// API and WebSocket calls must come from quarterdeck's own page; any cross-site embedding is refused.
function fetchSiteOk(req: Request, path: string): boolean {
  const site = req.headers.get("sec-fetch-site"); const dest = req.headers.get("sec-fetch-dest") || "";
  if (path.startsWith("/api/") || path.startsWith("/ws/")) return !site || site === "same-origin" || site === "none";
  if (["iframe", "frame", "embed", "object"].includes(dest)) return site === "same-origin" || !site;
  return true; // top-level navigation from a link (e.g. a notification) is fine
}
function sameOrigin(req: Request): boolean {
  const o = req.headers.get("origin");
  if (!o) return true;
  try { return new URL(o).host === req.headers.get("host"); } catch { return false; }
}

// ───────────────────────────── session index ─────────────────────────────
type Job = {
  kind: "job"; id: string; sessionId: string; name: string; state: string; tempo: string;
  detail: string; needs: unknown; output: unknown; intent: string; cwd: string;
  createdAt: string; updatedAt: string; pid?: number; profile: string;
  phase?: "working" | "idle" | "waiting"; activityAt?: number; saidAt?: number;   // the record last written · its last message
  fresh?: boolean;                                              // nothing has been said in it yet
  bg?: number;                                                  // background commands and sub-agents of its own that still run
  subagent?: true;                                              // …not only commands: such a one can put a dialog on the screen although the turn is over
  use?: { d: number; w: number };                               // tokens used today and in the last 7 days
  wt?: { path: string; branch: string; origin: string };       // the git worktree a session works in, and the folder it came from
  ctx?: { used: number; limit?: number; compactions?: number }; // how full its context is; where it compacted last time; how often it has
};

// state.json lags in both directions (seen: "working" 80 s after the turn ended; "blocked" while Claude was
// already answering the user's reply). The transcript is the truth: its last main-chain entry says whether
// a turn is in progress. Cached per file by mtime, so polling stays cheap.
const phaseCache = new Map<string, { mtime: number; phase: "working" | "idle" | "waiting"; soft?: boolean; none?: boolean; used?: number; pre?: number; said?: number }>();
// How often a session has compacted, and how full it was the last time: counted over the whole transcript (they are
// large — a search program does it, off the server's thread), refreshed now and then.
const compCache = new Map<string, { at: number; count: number; pre: number; busy?: boolean }>();
function compactionsOf(file: string): { count: number; pre: number } | null {
  const c = compCache.get(file);
  if (!c || (!c.busy && Date.now() - c.at > 10 * 60_000)) {
    compCache.set(file, { at: c?.at || 0, count: c?.count || 0, pre: c?.pre || 0, busy: true });
    run(["sh", "-c", 'grep -a \'"subtype":"compact_boundary"\' "$1" | awk \'{ l = $0 } END { print NR; print l }\'', "sh", file], { timeoutMs: 60_000 }).then((r) => {
      const [n, ...rest] = r.out.split("\n"); const lc = lastCompaction(rest.join("\n"));
      compCache.set(file, { at: Date.now(), count: Number(n) || 0, pre: lc?.pre || 0 });
    }).catch(() => compCache.set(file, { at: Date.now(), count: c?.count || 0, pre: c?.pre || 0 }));
  }
  return c && c.at ? { count: c.count, pre: c.pre } : null;
}
function transcriptPhase(file: string, tempo: string, sidechain = false): { phase: "working" | "idle" | "waiting"; none?: boolean; at: number; used?: number; pre?: number; said?: number; open: "working" | "idle" | "waiting" } | null {
  let st; try { st = statSync(file); } catch { return null; }
  const ck = sidechain ? file + "#side" : file;
  let c2 = phaseCache.get(ck);
  if (!c2 || c2.mtime !== st.mtimeMs) { const tail = readTail(file, 1_500_000), lines = tail.split("\n"); c2 = { mtime: st.mtimeMs, ...phaseOfLines(lines, sidechain), ...(sidechain ? {} : { said: lastMessageAt(lines), used: usageOfLines(lines)?.used, pre: lastCompaction(tail)?.pre }) }; phaseCache.set(ck, c2); }
  let phase = c2.phase;
  // Weak evidence (a compaction summary at the end) counts only while the file is still being written, or the session says it is active:
  // after a compaction in the middle of a turn Claude may think for minutes without writing a line.
  if (phase === "working" && c2.soft && Date.now() - st.mtimeMs > 90_000 && tempo !== "active") phase = "idle";
  // A crashed/abandoned turn must not look busy forever: no writes for 20 min and not active → idle. (`open`: how the record ends all the same. A dialog
  // writes nothing while it is open, for hours if nobody answers; pendingQuestion goes by this.)
  const open = phase;
  if (phase === "working" && Date.now() - st.mtimeMs > 20 * 60_000 && tempo !== "active") phase = "idle";
  return { phase, ...(c2.none ? { none: true } : {}), at: st.mtimeMs, used: c2.used, pre: c2.pre, said: c2.said, open };
}
// `claude agents` only adds process ids, so it is refreshed in the background and never holds up a listing.
const agentsCache = swr(15_000, async () => {
  const byId = new Map<string, any>();
  for (const p of PROFILES) {
    const r = await run([CLAUDE_BIN, "agents", "--json", "--all"], { timeoutMs: 15000, env: profileEnv(p) });
    try { for (const a of JSON.parse(r.out)) byId.set(a.id, a); } catch {}
  }
  return byId;
}, new Map<string, any>());
// One listing shared by every reader (push watcher every 2 s, each open page every 4 s, the hub every 3 s, the
// picker…): rescanned at most once a second instead of once per caller.
let jobsSnap = { at: 0, jobs: [] as Job[] };
function listJobs(): Job[] {
  if (Date.now() - jobsSnap.at < paced(1000)) return jobsSnap.jobs;
  jobsSnap = { at: Date.now(), jobs: scanJobs() };
  return jobsSnap.jobs;
}
// A job's state.json can carry two ids: sessionId and resumeSessionId. A session that was resumed/recovered keeps
// writing to the transcript of the id it resumed, and no file exists under its own sessionId — so use whichever id
// has a transcript (the more recently written one if both do). Seen: Chat reconnecting forever, Terminal fine.
function jobSessionId(s: any): string {
  const ids: string[] = [...new Set([s.sessionId, s.resumeSessionId].filter((x: unknown) => typeof x === "string" && x))] as string[];
  if (ids.length < 2) return ids[0] || "";
  let best = ids[0], bestM = -1;
  for (const id of ids) { const f = findSessionFile(id); if (!f) continue; let m = 0; try { m = statSync(f).mtimeMs; } catch {} if (m > bestM) { best = id; bestM = m; } }
  return best;
}
// What a session left running when its turn ended. Watched while it happened (Claude Code 2.1.358): `inFlight.tasks` counts background commands
// and sub-agents (`kinds`: local_bash, local_agent) from their start to their end; then `queued` is 1 until the turn they wake has begun, but
// it can stay above 0 in a session that is done, so it counts only while the state says "working" and is recent. `children` was always null.
function backgroundWork(s: any): number {
  const f = s?.inFlight; if (!f || s.state === "stopped" || s.state === "failed") return 0;
  return Number(f.tasks) || (Number(f.queued) > 0 && s.state === "working" && Date.now() - (Date.parse(s.updatedAt || "") || 0) < 60_000 ? 1 : 0);
}
function scanJobs(): Job[] {
  agentsCache.get(); const agents = agentsCache.peek();
  const out: Job[] = [];
  for (const prof of PROFILES) {
  const jobsDir = join(prof.dir, "jobs"); if (!existsSync(jobsDir)) continue;
  for (const id of readdirSync(jobsDir)) {
    const s = readJson(join(jobsDir, id, "state.json"));
    if (!s) continue;
    out.push({
      kind: "job", id, sessionId: jobSessionId(s), name: s.name || s.intent?.slice(0, 60) || id,
      state: s.state || "?", tempo: s.tempo || "", detail: s.detail || "", needs: s.needs ?? null, output: s.output ?? null,
      intent: s.intent || "", cwd: s.cwd || s.originCwd || HOME, createdAt: s.createdAt || "", updatedAt: s.updatedAt || "",
      pid: agents.get(id)?.pid, profile: prof.id,
      ...(s.worktreePath && s.worktreeBranch ? { wt: { path: String(s.worktreePath), branch: String(s.worktreeBranch), origin: String(s.originCwd || s.cwd || "") } } : {}),
    });
    const job = out[out.length - 1]; const tf = job.sessionId ? findSessionFile(job.sessionId) : null;
    const ph = tf ? transcriptPhase(tf, job.tempo) : null; if (ph) { job.phase = pendingQuestion(ph.open, job.tempo, job.updatedAt, ph.at) ? "waiting" : ph.phase; job.activityAt = ph.at; if (ph.said) job.saidAt = ph.said; if (ph.none) job.fresh = true; }
    { const bg = backgroundWork(s); if (bg) { job.bg = bg; const k = s.inFlight?.kinds; if (!Array.isArray(k) || k.some((x: unknown) => x !== "local_bash")) job.subagent = true; } }
    { const u = job.sessionId ? usageMap().get(job.sessionId) : null; if (u) job.use = u; }   // tokens today and in the last 7 days (stats cache, a few minutes old)
    if (ph?.used && tf) { const cm = compactionsOf(tf); const limit = ctxLimit(ph.used, ph.pre || cm?.pre); job.ctx = { used: ph.used, ...(limit ? { limit } : {}), ...(cm ? { compactions: cm.count } : {}) }; }
  }
  }
  return out.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

type Transcript = { kind: "transcript"; sessionId: string; title: string; cwd: string; lastPrompt: string; mtime: number; size: number; project: string };
const transcriptMeta = new Map<string, { mtime: number; meta: Transcript }>();
const sessionFileCache = new Map<string, string>();
function findSessionFile(sessionId: string): string | null {
  if (!/^[0-9a-f-]{8,64}$/i.test(sessionId)) return null;
  const c = sessionFileCache.get(sessionId); if (c && existsSync(c)) return c;
  for (const root of projectRoots()) for (const proj of readdirSync(root)) {
    const p = join(root, proj, `${sessionId}.jsonl`);
    if (existsSync(p)) { sessionFileCache.set(sessionId, p); return p; }
  }
  return null;
}
function transcriptInfo(path: string, project: string): Transcript | null {
  const st = statSync(path);
  const cached = transcriptMeta.get(path);
  if (cached && cached.mtime === st.mtimeMs) return cached.meta;
  const sessionId = basename(path, ".jsonl");
  let title = "", cwd = "", lastPrompt = "";
  const scan = (text: string) => {
    for (const line of text.split("\n")) {
      if (!line.startsWith("{")) continue;
      let d: any; try { d = JSON.parse(line); } catch { continue; }
      if (d.type === "ai-title" && d.aiTitle) title = d.aiTitle;
      if (d.type === "custom-title" && d.customTitle) title = d.customTitle;
      if (d.cwd && !cwd) cwd = d.cwd;
      if (d.type === "last-prompt" && d.lastPrompt) lastPrompt = d.lastPrompt;
      if (d.type === "user" && typeof d.message?.content === "string" && !d.isMeta && !d.message.content.startsWith("<")) lastPrompt = d.message.content;
    }
  };
  scan(readHead(path, 48_000)); scan(readTail(path, 160_000));
  if (!title && !lastPrompt) return null;
  const meta: Transcript = { kind: "transcript", sessionId, title: title || lastPrompt.slice(0, 70), cwd, lastPrompt: lastPrompt.slice(0, 300), mtime: st.mtimeMs, size: st.size, project };
  transcriptMeta.set(path, { mtime: st.mtimeMs, meta });
  sessionFileCache.set(sessionId, path);
  return meta;
}
let transcriptsSnap = { at: 0, key: "", list: [] as Transcript[] };
function listTranscripts(limit = 40, exclude: Set<string>): Transcript[] {
  const key = `${limit}|${[...exclude].sort().join(",")}`;
  if (transcriptsSnap.key === key && Date.now() - transcriptsSnap.at < 2000) return transcriptsSnap.list;
  transcriptsSnap = { at: Date.now(), key, list: scanTranscripts(limit, exclude) };
  return transcriptsSnap.list;
}
function scanTranscripts(limit: number, exclude: Set<string>): Transcript[] {
  const files: { p: string; m: number; proj: string }[] = [];
  for (const root of projectRoots()) for (const proj of readdirSync(root)) {
    const dir = join(root, proj);
    let ents: string[] = []; try { ents = readdirSync(dir); } catch { continue; }
    for (const f of ents) {
      if (!f.endsWith(".jsonl")) continue;
      const p = join(dir, f);
      try { files.push({ p, m: statSync(p).mtimeMs, proj }); } catch {}
    }
  }
  files.sort((a, b) => b.m - a.m);
  const out: Transcript[] = [];
  for (const f of files) {
    if (out.length >= limit) break;
    const sid = basename(f.p, ".jsonl");
    if (exclude.has(sid)) continue;
    try { const t = transcriptInfo(f.p, f.proj); if (t) out.push(t); } catch {}
  }
  return out;
}

type TmuxS = { kind: "tmux"; name: string; windows: number; attached: number; activity: number; path: string; command: string };
// Codex sessions ("cx-…" in tmux) that wait at a question in their terminal (codexAsks).
let cxAsking = new Set<string>(), cxAskAt = 0;
async function cxAskTick(names: string[]) {
  if (Date.now() - cxAskAt < 2500) return; cxAskAt = Date.now(); const s = new Set<string>();
  await Promise.all(names.filter((n) => /^cx-/.test(n)).map(async (n) => { try { const r = await run(["tmux", "capture-pane", "-p", "-t", n], { timeoutMs: 3000 }); if (r.code === 0 && codexAsks(r.out)) s.add(n); } catch {} }));
  cxAsking = s;
}
// `asked`: when tmux was asked. A query that failed keeps the last list and has asked = 0: it is no evidence that a session is gone.
let tmuxLast: TmuxS[] = [];
async function listTmux(): Promise<{ list: TmuxS[]; asked: number }> {
  const asked = Date.now(), r = await run(["tmux", "list-sessions", "-F", "#{session_name}\t#{session_windows}\t#{session_attached}\t#{session_activity}\t#{pane_current_path}\t#{pane_current_command}"], { timeoutMs: 3000 });
  const lines = tmuxAnswer(r); if (!lines) return { list: tmuxLast, asked: 0 };
  tmuxLast = lines.map((l) => {
    const [name, w, a, act, path, command] = l.split("\t");
    return { kind: "tmux", name, windows: +w, attached: +a, activity: +act * 1000, path, command } as TmuxS;
  });
  return { list: tmuxLast, asked };
}

// ───────────────────────────── transcript parsing ─────────────────────────────
type Ev =
  | { k: "user"; id: string; ts: string; text: string }
  | { k: "assistant"; id: string; ts: string; text: string }
  | { k: "tool"; id: string; ts: string; name: string; summary: string; input: string; toolId: string }
  | { k: "result"; id: string; ts: string; toolId: string; text: string; isError: boolean; bg?: string; agentId?: string }
  | { k: "system"; id: string; ts: string; text: string }
  | { k: "bgdone"; id: string; ts: string; taskId: string; status: string };

function clip(s: string, n: number) { return s.length > n ? s.slice(0, n) + `\n… [${s.length - n} more chars]` : s; }
function toolSummary(name: string, inp: any): string {
  if (!inp || typeof inp !== "object") return "";
  if (name === "TaskCreate") return String(inp.subject || "").slice(0, 200);
  if (name === "TaskUpdate") return `#${inp.taskId}${inp.status ? " → " + inp.status : ""}${inp.subject ? " · " + String(inp.subject).slice(0, 150) : ""}`;
  const pick = inp.command ?? inp.file_path ?? inp.pattern ?? inp.description ?? inp.url ?? inp.query ?? inp.prompt ?? inp.skill ?? inp.path ?? "";
  return String(pick).split("\n")[0].slice(0, 200);
}
function resultText(c: any): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((x) => (x?.type === "text" ? x.text : x?.type === "image" ? "[image]" : "")).join("\n");
  return "";
}
function parseLine(line: string, allowSidechain = false): Ev[] {
  if (!line.startsWith("{")) return [];
  let d: any; try { d = JSON.parse(line); } catch { return []; }
  if (d.isSidechain && !allowSidechain) return [];
  const ts = d.timestamp || "", uuid = d.uuid || "";
  const evs: Ev[] = [];
  // What the terminal shows besides messages and tool calls: recaps, notices, messages from other sessions, your own
  // "!" commands, the task list (lib/notes.ts).
  const notes = notesOf(d).map((n, i) => ({ ...n, id: `${uuid || ts}:n${i}`, ts })) as unknown as Ev[];
  if (d.type === "system") return notes;
  // A task notification that arrives while the session is busy is not written as a user message but as a
  // queued command (an attachment line). Without this, a background shell that ended mid-turn stayed "running".
  if (d.type === "attachment") {
    const tn = taskNotification(d); if (tn) return [{ k: "bgdone", id: `${uuid}:bg`, ts, ...tn }];
    const typed = queuedUserTexts(d).map((text, i) => ({ k: "user", id: `${uuid}:q${i}`, ts, text })) as Ev[];   // typed while Claude was working
    return typed.length ? typed : notes;
  }
  if (d.type === "user") {
    const c = d.message?.content;
    if (typeof c === "string") {
      if (d.isMeta) return notes;                                                        // a message from another session; everything else that is "meta" gives none
      if (/^<bash-(?:input|stdout)>/.test(c)) return notes;                              // a command run with "!", and its output
      // A background shell / async sub-agent finished: tell the page which one, so it can stop polling it.
      const tn = taskNotification(d);
      if (tn) evs.push({ k: "bgdone", id: `${uuid}:bg`, ts, ...tn });
      if (c.startsWith("<task-notification>") || c.startsWith("<system-reminder>")) evs.push({ k: "system", id: uuid, ts, text: clip(c.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), 400) });
      else if (c.startsWith("<command-name>") || c.startsWith("<command-message>") || c.startsWith("<local-command")) evs.push({ k: "system", id: uuid, ts, text: clip(c.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), 300) });
      else { const text = userText(c); if (text) evs.push({ k: "user", id: uuid, ts, text }); }
    } else if (Array.isArray(c)) {
      c.forEach((b: any, i: number) => {
        if (b?.type === "tool_result") {
          const tur = d.toolUseResult && typeof d.toolUseResult === "object" ? d.toolUseResult : {};
          evs.push({ k: "result", id: `${uuid}:${i}`, ts, toolId: b.tool_use_id, text: clip(resultText(b.content), 4000), isError: !!b.is_error,
            ...(typeof tur.backgroundTaskId === "string" ? { bg: tur.backgroundTaskId } : {}), ...(typeof tur.agentId === "string" ? { agentId: tur.agentId } : {}) });
        }
        // (the note that names a picture's file is a "meta" line; it is the only meta text that is shown)
        else if (b?.type === "text" && (!d.isMeta || /^\[Image: source: /.test(String(b.text))) && !String(b.text).startsWith("<")) { const text = userText(b.text); if (text) evs.push({ k: "user", id: `${uuid}:${i}`, ts, text }); }
      });
    }
  } else if (d.type === "assistant") {
    const c = d.message?.content;
    if (Array.isArray(c)) c.forEach((b: any, i: number) => {
      if (b?.type === "text" && b.text?.trim()) evs.push({ k: "assistant", id: `${uuid}:${i}`, ts, text: b.text });
      else if (b?.type === "tool_use") evs.push({ k: "tool", id: `${uuid}:${i}`, ts, name: b.name, summary: toolSummary(b.name, b.input), input: clip(JSON.stringify(b.input, null, 2), 3000), toolId: b.id });
    });
  }
  return notes.length ? evs.concat(notes) : evs;
}

// Incremental reader per websocket: tracks byte offset, emits complete lines only.
class Tail {
  off = 0; rem = ""; skipPartial = false; startedMidFile = false;
  constructor(public path: string, maxInitial = 4_000_000, public parse: (line: string) => Ev[] = parseLine) {
    try { const size = statSync(path).size; if (size > maxInitial) { this.off = size - maxInitial; this.skipPartial = true; this.startedMidFile = true; } } catch {}
  }
  // Claude Code moves a session's transcript to another project folder when the session changes its working folder
  // (entering a worktree writes a "relocated" line and the file continues elsewhere). A stream that was open at that
  // moment went on reading a path that no longer exists: the Chat view stood still while the terminal went on.
  relocate?: () => string | null; lookedAt = 0;
  readNew(): Ev[] {
    let size = 0;
    try { size = statSync(this.path).size; } catch {
      if (!this.relocate || Date.now() - this.lookedAt < 2000) return [];
      this.lookedAt = Date.now();
      const now = this.relocate(); if (!now || now === this.path) return [];
      console.log(`[tail] transcript moved: ${basename(this.path)} → ${basename(dirname(now))}`);
      this.path = now; try { size = statSync(now).size; } catch { return []; }
    }
    if (size < this.off) { this.off = 0; this.rem = ""; }
    if (size === this.off) return [];
    const fd = openSync(this.path, "r");
    try {
      const b = Buffer.alloc(size - this.off); readSync(fd, b, 0, b.length, this.off); this.off = size;
      const text = this.rem + b.toString("utf8");
      const lines = text.split("\n"); this.rem = lines.pop() || "";
      if (this.skipPartial) { lines.shift(); this.skipPartial = false; } // started mid-line
      return lines.flatMap((l) => this.parse(l));
    } finally { closeSync(fd); }
  }
}

// ───────────────────────────── Codex sessions ─────────────────────────────
// The OpenAI Codex CLI keeps its sessions in ~/.codex/sessions. Quarterdeck lists the ones a person started
// (not the thousands a script or another agent runs through `codex exec`), shows them as a conversation, and can
// start or resume one — in a tmux session, so it is driven in the Terminal view like any other terminal program.
// Questions and approvals are answered there; there is no option card for Codex. See lib/codex.ts for the file format.
const CODEX_DIR = join(HOME, ".codex", "sessions");
const CODEX_MAX_AGE_DAYS = Number(CONFIG.codexMaxAgeDays ?? 100);
const QD_NOTIFY = join(import.meta.dir, "scripts", "qd-notify");
type CodexFile = { path: string; meta: CodexMeta; title?: string };
const codexSeen = new Map<string, CodexFile | null>();                       // path → its first line (which never changes); null = not a session
const codexById = new Map<string, CodexFile>();
const codexTmux: Record<string, string> = confRead("codex_tmux.json", {});   // session id → the tmux session it runs in
let codexPending: CodexStart[] = [];         // started from here, session id not known yet
let codexScanAt = 0;
function codexScan() {
  if (Date.now() - codexScanAt < 8000) return; codexScanAt = Date.now();
  const ls = (d: string) => { try { return readdirSync(d).sort().reverse(); } catch { return [] as string[]; } };
  let days = 0;
  for (const y of ls(CODEX_DIR)) for (const m of ls(join(CODEX_DIR, y))) for (const day of ls(join(CODEX_DIR, y, m))) {
    if (++days > 400) return;                                                // more than a year of days: enough
    for (const f of ls(join(CODEX_DIR, y, m, day))) {
      if (!f.startsWith("rollout-") || !f.endsWith(".jsonl")) continue;
      const path = join(CODEX_DIR, y, m, day, f); if (codexSeen.has(path)) continue;
      let meta: CodexMeta | null = null; try { meta = codexMeta(readHead(path, 8192)); } catch {}
      const cf = meta ? { path, meta } : null; codexSeen.set(path, cf); if (cf) codexById.set(cf.meta.id, cf);
    }
  }
}
function codexTitle(cf: CodexFile): string {
  if (cf.title) return cf.title;
  let title = "";
  try { for (const l of readHead(cf.path, 600_000).split("\n")) { const u = codexEvents(l).find((e) => e.k === "user"); if (u) { title = String(u.text).split("\n")[0].slice(0, 90); break; } } } catch {}
  if (title) cf.title = title;                                               // a session without a message yet is asked again next time
  return title || `Codex ${cf.meta.id.slice(0, 8)}`;
}
const codexTerms = new Terminals(), codexGone = new Map<string, string>();   // terminal → the session it ran, should it turn up again
function listCodex(tmux: { list: TmuxS[]; asked: number }) {
  codexScan();
  const mine = [...codexById.values()].filter((c) => c.meta.mine);
  // Sessions started from here get the record that begins with the message they were started with (claimCodex). One whose
  // terminal was closed stays for a while as a rival: a record it may have left must not go to another.
  codexPending = codexPending.filter((p) => Date.now() - p.at < 30 * 60_000);
  codexTerms.read(tmux.asked ? tmux.list.map((x) => x.name) : null, tmux.asked, [...codexPending.map((p) => p.tmux), ...Object.values(codexTmux), ...codexGone.keys()]);
  for (const p of codexPending) p.gone = codexTerms.gone(p.tmux);
  if (codexPending.some((p) => !p.gone)) {
    const since = Math.min(...codexPending.map((p) => p.at));
    const recs = mine.filter((c) => !codexTmux[c.meta.id] && Date.parse(c.meta.at) >= since && codexPending.some((p) => p.cwd === c.meta.cwd))
      .map((c) => { let first = ""; try { first = codexFirst(readHead(c.path, 2_000_000)); } catch {} return { id: c.meta.id, cwd: c.meta.cwd, at: Date.parse(c.meta.at), first }; });
    const got = claimCodex(codexPending, recs);
    for (const g of got) codexTmux[g.id] = g.tmux;
    if (got.length) { codexPending = codexPending.filter((p) => !got.some((g) => g.tmux === p.tmux)); confWrite("codex_tmux.json", codexTmux); }
  }
  let changed = false;
  for (const [id, name] of Object.entries(codexTmux)) if (codexTerms.gone(name)) { delete codexTmux[id]; codexGone.set(name, id); changed = true; }
  for (const [name, id] of codexGone) if (!codexTerms.gone(name)) { codexGone.delete(name); if (!codexTmux[id]) { codexTmux[id] = name; changed = true; } }
  if (changed) confWrite("codex_tmux.json", codexTmux);
  const out: any[] = [];
  for (const c of mine) {
    let mtime = 0; try { mtime = statSync(c.path).mtimeMs; } catch { continue; }
    // Old conversations drop off the list by themselves ("codexMaxAgeDays" in the config, default 100; 0 = keep all).
    // Nothing is deleted: Codex keeps its files, `codex resume` still finds them, and one that is open in a terminal stays.
    if (CODEX_MAX_AGE_DAYS > 0 && Date.now() - mtime > CODEX_MAX_AGE_DAYS * 86400_000 && !codexTmux[c.meta.id]) continue;
    out.push({ c, mtime });
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 30).map(({ c, mtime }) => {
    // a command may be quiet for long: while its terminal is there, a turn that has begun and not ended is running
    let state = "done"; if (Date.now() - mtime < (codexTmux[c.meta.id] ? 6 * 60 : 30) * 60_000) { try { state = codexTurn(c.path, Date.now() - mtime); } catch {} }
    return { kind: "codex", id: c.meta.id, title: codexTitle(c), cwd: c.meta.cwd, mtime, state, version: c.meta.version, ...(codexTmux[c.meta.id] ? { tmux: codexTmux[c.meta.id] } : {}) };
  });
}
// Whether a turn runs, from the last start or end mark in the record: looked for from the end backwards once, then only in what is added.
const codexTurns = new Map<string, { size: number; mark: "working" | "done" | "" }>();
function codexTurn(path: string, quietMs: number): "working" | "done" {
  const size = statSync(path).size, LAP = 200; let c = codexTurns.get(path);
  if (!c || size < c.size) { let mark: "working" | "done" | "" = "", end = size; while (end > 0 && !mark) { const from = Math.max(0, end - 1_000_000); mark = codexMark(readRange(path, from, Math.min(size, end + LAP))); end = from; } c = { size, mark }; }
  else if (size > c.size) c = { size, mark: codexMark(readRange(path, Math.max(0, c.size - LAP), size)) || c.mark };
  codexTurns.set(path, c); return c.mark || codexState("", quietMs);
}
function codexFile(id: string): string | null { if (!/^[0-9a-f-]{20,40}$/.test(id)) return null; codexScan(); return codexById.get(id)?.path || null; }
// Where the codex command is: the config's "codex", the usual install places, then PATH. Found once.
let codexBinPath = "";
async function codexBin(): Promise<string> {
  if (codexBinPath && existsSync(codexBinPath)) return codexBinPath;
  const conf = String(CONFIG.codex || "");
  const found = [conf, ...[".local/bin", ".bun/bin", ".npm-global/bin"].map((d) => join(HOME, d, "codex")), "/opt/homebrew/bin/codex", "/usr/local/bin/codex", "/usr/bin/codex"].find((f) => f.startsWith("/") && existsSync(f));
  if (found) return (codexBinPath = found);
  const w = await run(["which", conf || "codex"], { timeoutMs: 15000, env: childEnv() });
  return (codexBinPath = w.code === 0 ? w.out.trim().split("\n")[0] : "");
}
// Which Codex is installed here, how, and what the newest release is — for the version line and the update button
// on the dashboard. How it was installed decides how it is updated:
//   npm   (…/node_modules/@openai/codex/…)  → npm install -g @openai/codex@latest
//   brew  (…/Caskroom/codex/…)              → brew upgrade --cask codex
//   manual (anything else)                   → shown, not updated from here
// The newest release is asked from the same package manager (npm registry / Homebrew), a few times a day.
type CodexInfo = { version: string; install: "npm" | "brew" | "manual"; latest?: string };
let codexInfoVal: CodexInfo | null = null, codexInfoAt = 0, codexInfoBusy = false, codexLatestAt = 0, codexUpdateBusy = false;
const semver = (s: string) => (s.match(/\d+\.\d+\.\d+/) || [""])[0];
function codexInstall(bin: string): { install: CodexInfo["install"]; tool: string } {
  let real = bin; try { real = realpathSync(bin); } catch {}
  const beside = (name: string) => [join(dirname(bin), name), `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/home/linuxbrew/.linuxbrew/bin/${name}`].find((f) => existsSync(f)) || "";
  if (real.includes("/node_modules/@openai/codex/")) { const npm = beside("npm"); if (npm) return { install: "npm", tool: npm }; }
  if (real.includes("/Caskroom/codex/")) { const brew = beside("brew"); if (brew) return { install: "brew", tool: brew }; }
  return { install: "manual", tool: "" };
}
async function codexRefresh(force = false) {
  if (codexInfoBusy || (!force && Date.now() - codexInfoAt < 10 * 60_000)) return;
  codexInfoBusy = true; codexInfoAt = Date.now();
  try {
    const bin = await codexBin(); if (!bin) { codexInfoVal = null; return; }
    const v = await run([bin, "--version"], { timeoutMs: 15000, env: childEnv() });
    const version = v.code === 0 ? semver(v.out) : ""; if (!version) { codexInfoVal = null; return; }
    const { install, tool } = codexInstall(bin);
    let latest = codexInfoVal?.latest;
    if (tool && (force || Date.now() - codexLatestAt > 6 * 3600_000)) {
      codexLatestAt = Date.now();
      const r = install === "npm" ? await run([tool, "view", "@openai/codex", "version"], { timeoutMs: 30000, env: childEnv() })
        : await run([tool, "info", "--cask", "--json=v2", "codex"], { timeoutMs: 60000, env: { ...childEnv(), HOMEBREW_NO_AUTO_UPDATE: "1" } });
      const got = r.code !== 0 ? "" : install === "npm" ? semver(r.out) : semver(String((() => { try { return JSON.parse(r.out).casks?.[0]?.version; } catch { return ""; } })() || ""));
      if (got) latest = got;
    }
    codexInfoVal = { version, install, ...(latest ? { latest } : {}) };
  } catch (e: any) { console.warn(`[codex] version check: ${e?.message || e}`); }
  finally { codexInfoBusy = false; }
}
const codexInfo = () => { codexRefresh(); return codexInfoVal; };
async function actCodexUpdate() {
  if (codexUpdateBusy) return json({ ok: false, out: "an update is already running" }, 409);
  const bin = await codexBin(); if (!bin) return json({ ok: false, out: "the codex command was not found on this machine" }, 400);
  const { install, tool } = codexInstall(bin);
  if (install === "manual") return json({ ok: false, manual: true, out: "Codex on this machine was not installed with npm or Homebrew; update it there by hand" }, 400);
  codexUpdateBusy = true;
  try {
    const r = install === "npm" ? await run([tool, "install", "-g", "@openai/codex@latest"], { timeoutMs: 10 * 60_000, env: childEnv() })
      : await run([tool, "upgrade", "--cask", "codex"], { timeoutMs: 15 * 60_000, env: childEnv() });
    await codexRefresh(true);
    console.log(`[codex-update] ${install} exit ${r.code}, now ${codexInfoVal?.version}`);
    return json({ ok: r.code === 0, version: codexInfoVal?.version || null, out: (r.out + r.err).trim().slice(-2000) }, r.code === 0 ? 200 : 500);
  } finally { codexUpdateBusy = false; }
}
// Start a new Codex session, or resume one, in a tmux session of its own. The notify hook is set for this run only
// (`-c notify=…`), so "finished" reaches Quarterdeck without touching the user's Codex config.
// The message goes through a file, not through tmux, which refuses long commands (lib/codexstart.ts).
const CODEX_TEXTS = join(DATA_DIR, "codex-start"); sweepTexts(CODEX_TEXTS);
async function actCodexStart(body: any) {
  const resume = body.resume ? String(body.resume) : ""; const text = String(body.prompt ?? ""), prompt = text.trim() ? text : "";   // as it was given, to the byte
  let cwd = String(body.cwd || "");
  if (resume) { codexScan(); const c = codexById.get(resume); if (!c) return json({ error: "unknown Codex session" }, 404); cwd = c.meta.cwd; if (codexTmux[resume]) return json({ ok: true, tmux: codexTmux[resume] }); }
  if (!cwd || !existsSync(cwd)) return json({ error: `folder not found: ${cwd}` }, 400);
  if (!projectDirOk(cwd)) return json({ error: tccProtected(cwd) ? "macOS protects this folder (Documents, Desktop, Downloads…); Quarterdeck does not start sessions there" : "not a folder under your home folder" }, 400);
  const no = textRefused(prompt, tr); if (no) return json({ error: no }, 413);
  if (boxReady(BOX)) boxOn = true; else console.warn(`[codex] ${BOX} is not a folder of ours alone: a sandboxed thread cannot write into the project memory`);
  const bin = await codexBin(); if (!bin) { console.warn("[codex] start: codex command not found"); return json({ error: "the codex command was not found on this machine (set \"codex\" in the config to its full path)" }, 400); }
  const name = `cx-${Math.random().toString(16).slice(2, 6)}`;
  // If the user's own Codex config already calls qd-notify, nothing is overridden (an override makes Codex show a
  // startup warning: with `-c` it runs without its shared background server).
  let hooked = false; try { hooked = /^\s*notify\s*=.*qd-notify/m.test(readFileSync(join(HOME, ".codex", "config.toml"), "utf8")); } catch {}
  const cmd = [bin];
  if (!hooked && !body.quiet) cmd.push("-c", `notify=${JSON.stringify([QD_NOTIFY, "codex"])}`);
  if (body.noAsk) cmd.push("-a", "never");                                   // a project's thread that must not stop to ask: Codex's sandbox stays on, a refused command fails instead
  if (resume) cmd.push("resume", resume);
  let file: string | null = null;
  if (prompt) {
    try { sweepTexts(CODEX_TEXTS); file = putText(CODEX_TEXTS, name, prompt); } catch (e: any) { return json({ error: `the text could not be written to ${CODEX_TEXTS}: ${e?.message || e}` }, 500); }
    if (!file) return json({ error: `${CODEX_TEXTS} must be a folder that only you can open (chmod 700)` }, 500);
  }
  const at = Date.now(), r = await run(["tmux", "new-session", "-d", "-s", name, "-c", cwd, "-x", "120", "-y", "40", "env", `QUARTERDECK_PORT=${PORT}`,
    ...(file ? withText(file, [...cmd, "--"]) : cmd)], { timeoutMs: 15000, env: childEnv() });   // "--": a message that starts with "-" is not an option
  if (r.code !== 0) { if (file) rmSync(file, { force: true }); console.warn(`[codex] start failed: ${(r.err || r.out).trim().slice(0, 200)}`); return json({ error: (r.err || r.out || "tmux failed").trim().slice(0, 300) }, 500); }
  if (file && !(await textTaken(file))) {
    await run(["tmux", "kill-session", "-t", `=${name}`], { timeoutMs: 5000 }); console.warn(`[codex] start failed: ${name} did not take its text`);
    return json({ error: "the terminal for Codex did not start its command; nothing was started" }, 500);
  }
  codexTerms.saw(name, Date.now());                                            // a list asked for before this moment says nothing about it
  if (resume) { codexTmux[resume] = name; confWrite("codex_tmux.json", codexTmux); } else codexPending.push({ tmux: name, cwd, at, prompt });
  console.log(`[codex] ${resume ? "resume " + resume.slice(0, 8) : "new"} in tmux ${name}`);
  return json({ ok: true, tmux: name });
}

/** Close the terminal a Codex session runs in: by its exact name, and only while that name is known to be this session's and nobody else's.
 *  Names are short and used again: the caller's may be of a terminal that is gone, and by now belong to another session. */
async function actCodexClose(body: any) {
  const name = String(body.tmux || ""); if (!/^cx-[0-9a-f]{4}$/.test(name)) return json({ error: "bad name" }, 400);
  // looked at once more, here and now: a terminal at work, or at a question, is not closed whatever the caller believed
  const scr = await run(["tmux", "capture-pane", "-p", "-t", name], { timeoutMs: 3000 }), c = listCodex(await listTmux()).find((x: any) => x.id === String(body.id || ""));
  const whose = Object.keys(codexTmux).filter((id) => codexTmux[id] === name);
  if (whose.length !== 1 || whose[0] !== String(body.id || "") || codexPending.some((p) => p.tmux === name)) return json({ error: "that terminal is not known to be this session's" }, 409);
  if (c?.state === "working" || (scr.code === 0 && codexAsks(scr.out))) return json({ error: "it is at work" }, 409);
  const r = await run(["tmux", "kill-session", "-t", `=${name}`], { timeoutMs: 5000 }); return json({ ok: r.code === 0 }, r.code === 0 ? 200 : 404);
}

// ───────────────────────────── PTY hub ─────────────────────────────
// One PTY per target, shared by all viewers (tmux-like). Output kept in a ring buffer
// so a reconnecting / second device gets the screen back (mosh-like).
type WsAuth = { who: string; peer?: string }; // peer = tailnet address to re-check (absent for plain local)
// A chat stream ("tail") also carries the menu of its session (target) and knows whether its page is in front
// (visible) — so a finished turn isn't pushed to a phone while its owner is reading that very session.
type WsData = ({ kind: "pty"; key: string } | { kind: "tail"; tail: Tail; limit: number; timer?: Timer; target?: string; menuSig?: string; liveSig?: string; liveAcc?: string; visible?: boolean ; runSig?: string; shows: string; shown?: string; shelfRev?: number }
  | { kind: "proxy"; target: string; queue: (string | Buffer)[]; up?: WebSocket; visible?: boolean }) & WsAuth;
const openSockets = new Set<ServerWebSocket<WsData>>();
const RING = 400_000;
class Pty {
  proc: any; chunks: Uint8Array[] = []; bytes = 0; clients = new Set<ServerWebSocket<WsData>>();
  cols = 120; rows = 36; lastOut = Date.now(); lastClientAt = Date.now(); exited = false; last?: Last; ready: Promise<void> = Promise.resolve();   // set by getPty
  // Server-side mirror of the screen, so the Chat view can see menus that only exist in the TUI.
  screen = new HeadlessTerm({ cols: 120, rows: 36, allowProposedApi: true, scrollback: 0 });
  constructor(public key: string, cmd: string[], cwd: string, extraEnv: Record<string, string> = {}) {
    this.proc = Bun.spawn(cmd, {
      cwd: existsSync(cwd) ? cwd : HOME, env: { ...childEnv(), ...extraEnv },
      terminal: { cols: this.cols, rows: this.rows, data: (_t: any, d: Uint8Array) => this.onData(d) },
      onExit: () => { this.exited = true; for (const c of this.clients) { try { c.send(JSON.stringify({ t: "exit" })); } catch {} } ptys.delete(this.key); },
    } as any);
  }
  onData(d: Uint8Array) {
    const copy = new Uint8Array(d); this.lastOut = Date.now(); this.screen.write(copy);
    this.chunks.push(copy); this.bytes += copy.length;
    while (this.bytes > RING && this.chunks.length > 1) this.bytes -= this.chunks.shift()!.length;
    for (const c of this.clients) { try { c.sendBinary(copy); } catch {} }
  }
  /** One message at a time: text, Enter and the look at the box belong together. Two sent at the same moment would otherwise become one. */
  private queue: Promise<unknown> = Promise.resolve();
  alone<T>(f: () => Promise<T>): Promise<T> { const r = this.queue.then(f); this.queue = r.catch(() => {}); return r; }
  write(s: string) { if (!this.exited) this.proc.terminal.write(s); }
  resize(cols: number, rows: number) {
    cols = Math.max(20, Math.min(400, cols | 0)); rows = Math.max(5, Math.min(200, rows | 0));
    if (cols === this.cols && rows === this.rows) return;
    this.cols = cols; this.rows = rows; try { this.proc.terminal.resize(cols, rows); this.screen.resize(cols, rows); } catch {}
  }
  // Force a full repaint (TUIs redraw on SIGWINCH).
  nudge() { const c = this.cols, r = this.rows; try { this.proc.terminal.resize(c - 1, r); setTimeout(() => { try { this.proc.terminal.resize(c, r); } catch {} }, 60); } catch {} }
  lines(): string[] { const b = this.screen.buffer.active; const out: string[] = []; for (let i = 0; i < this.screen.rows; i++) out.push(b.getLine(b.viewportY + i)?.translateToString(true) ?? ""); return out; }
  /** The same lines, cell by cell: what is dim or inverse (see boxState). */
  cells(): Cell[][] { const b = this.screen.buffer.active; return Array.from({ length: this.screen.rows }, (_, i) => { const l = b.getLine(b.viewportY + i), out: Cell[] = []; for (let x = 0; l && x < this.screen.cols; x++) { const c = l.getCell(x); if (c && c.getWidth()) out.push({ ch: c.getChars(), dim: !!c.isDim(), inverse: !!c.isInverse() }); } return out; }); }
  replay(): Uint8Array { const out = new Uint8Array(this.bytes); let o = 0; for (const c of this.chunks) { out.set(c, o); o += c.length; } return out; }
  kill() { try { this.proc.kill(); } catch {} }
}
const ptys = new Map<string, Pty>();

// ───────────────────────────── projects: where a session starts, and what memory it loads ─────────────────────────────
// Claude Code loads CLAUDE.md from the session's folder and every folder above it (plus the global one and that
// folder's auto-memory), so picking the folder picks the memory. Folders come from "projectRoots" in config.json
// (default ~/Projects, else ~): children that look like projects, plus trusted and recently used folders.
const PROJECT_MARKERS = ["CLAUDE.md", ".git", "AGENTS.md", "package.json", "pyproject.toml", "setup.py", "requirements.txt", "Cargo.toml", "go.mod", "Makefile"];
const expandHome = (d: string) => d.replace(/^~(?=\/|$)/, HOME).replace(/\/+$/, "") || "/";
const tccProtected = protectedBy(HOME, process.platform, process.env.QUARTERDECK_TEST_DIR);      // never touch these (lib/protected.ts)
function projectDirOk(dir: string): boolean {
  if (!dir.startsWith("/") || dir.includes("\0") || tccProtected(dir)) return false;
  try { const r = realpathSync(dir); return statSync(r).isDirectory() && r.startsWith(HOME + "/"); } catch { return false; }
}
let trustCache: { at: number; key: string; dirs: string[] } = { at: 0, key: "", dirs: [] };
function trustedDirs(prof: Profile): string[] {
  const f = prof.isDefault ? join(HOME, ".claude.json") : join(prof.dir, ".claude.json");
  if (trustCache.key === f && Date.now() - trustCache.at < 10_000) return trustCache.dirs;
  const pr = readJson(f)?.projects || {};
  const dirs = Object.keys(pr).filter((k) => pr[k]?.hasTrustDialogAccepted);
  trustCache = { at: Date.now(), key: f, dirs }; return dirs;
}
// Background sessions (`claude --bg`) accept ONLY a trust entry for the exact folder: a trusted parent is not enough
// (tested 2026-11). "parent" is reported for information; anything but "yes" means "can't start here yet".
// The home folder itself never counts (Claude trusts it one session at a time).
const trustOf = (dir: string, t: string[]) => (t.includes(dir) && dir !== HOME ? "yes" : t.some((x) => x !== HOME && dir.startsWith(x + "/")) ? "parent" : "no");
function listProjects(prof: Profile, recent: string[]) {
  const conf = readJson(join(CONF_DIR, "config.json")) || {};
  const roots = (Array.isArray(conf.projectRoots) ? conf.projectRoots : existsSync(join(HOME, "Projects")) ? ["~/Projects"] : ["~"]).map((r: string) => expandHome(String(r)));
  const trusted = trustedDirs(prof); const out = new Map<string, any>();
  const add = (d0: string, src: string) => {
    if (tccProtected(d0)) return;
    let dir = ""; try { dir = realpathSync.native(d0); } catch { return; } // one entry per real folder (macOS ignores case)
    if (out.has(dir) || dir === HOME || !projectDirOk(dir)) return;
    out.set(dir, { path: dir, name: basename(dir), src, git: existsSync(join(dir, ".git")), claudeMd: existsSync(join(dir, "CLAUDE.md")), trust: trustOf(dir, trusted) });
  };
  recent.forEach((d) => add(d, "recent"));
  for (const root of roots) {
    let names: string[] = []; try { names = readdirSync(root); } catch { continue; }
    for (const n of names.sort((a, b) => a.localeCompare(b))) {
      if (n.startsWith(".") || n === "node_modules") continue;
      const d = join(root, n); if (PROJECT_MARKERS.some((m) => existsSync(join(d, m)))) add(d, "root");
    }
  }
  trusted.filter((t) => t.startsWith(HOME + "/")).sort().forEach((t) => add(t, "trusted"));
  return [...out.values()].slice(0, 200);
}
function memoryLayers(dir: string, prof: Profile) {
  const layers: { label: string; path: string; bytes: number; note?: string }[] = [];
  const short = (x: string) => x.replace(HOME, "~");
  const file = (f: string, label: string, note?: string) => { try { const st = statSync(f); if (st.isFile()) layers.push({ label, path: short(f), bytes: st.size, note }); } catch {} };
  const countMd = (d: string): [number, number] => { let n = 0, b = 0; const walk = (x: string, depth: number) => { let es: string[] = []; try { es = readdirSync(x); } catch { return; } for (const e of es) { const q = join(x, e); try { const st = statSync(q); if (st.isDirectory() && depth < 4) walk(q, depth + 1); else if (e.endsWith(".md")) { n++; b += st.size; } } catch {} } }; walk(d, 0); return [n, b]; };
  file(join(prof.dir, "CLAUDE.md"), "global");
  { const [n, b] = countMd(join(prof.dir, "rules")); if (n) layers.push({ label: "global rules", path: short(join(prof.dir, "rules")) + "/", bytes: b, note: tr("{n} rule files", { n }) }); }
  const chain: string[] = []; for (let d = dir; ; d = join(d, "..")) { chain.unshift(d); if (d === "/" || chain.length > 30) break; }
  for (const d of chain) {
    const label = d === dir ? "this folder" : "parent";
    file(join(d, "CLAUDE.md"), label); if (d !== HOME) file(join(d, ".claude", "CLAUDE.md"), label); file(join(d, "CLAUDE.local.md"), label, tr("personal, not in git"));
    if (d !== HOME) { const [n, b] = countMd(join(d, ".claude", "rules")); if (n) layers.push({ label: label + " rules", path: short(join(d, ".claude", "rules")) + "/", bytes: b, note: tr("{n} rule files (some load only for matching paths)", { n }) }); }
  }
  const mem = join(prof.dir, "projects", dir.replace(/[^a-zA-Z0-9]/g, "-"), "memory");
  try { const idx = readFileSync(join(mem, "MEMORY.md"), "utf8"); layers.push({ label: "auto-memory", path: short(join(mem, "MEMORY.md")), bytes: idx.length, note: tr("{i} index lines · {f} topic files", { i: idx.split("\n").filter((l) => l.trim()).length, f: readdirSync(mem).filter((x) => x.endsWith(".md")).length - 1 }) }); } catch {}
  return { dir, trust: trustOf(dir, trustedDirs(prof)), layers };
}

function targetCommand(key: string): { cmd: string[]; cwd: string; env?: Record<string, string> } | null {
  const [kind, ...rest] = key.split(":"); const arg = rest.join(":");
  if (kind === "here") { // an interactive Claude in a project folder, e.g. to answer its trust question from a phone
    const i = arg.indexOf(":"); const prof = profileById(arg.slice(0, i)); const dir = arg.slice(i + 1);
    if (!prof || !projectDirOk(dir)) return null;
    return { cmd: [CLAUDE_BIN], cwd: dir, env: profileEnv(prof) };
  }
  if (kind === "job") {
    if (!/^[0-9a-f]{6,12}$/.test(arg)) return null;
    const prof = profileOfJob(arg);
    const s = prof ? readJson(join(prof.dir, "jobs", arg, "state.json")) : null;
    return { cmd: [CLAUDE_BIN, "attach", arg], cwd: s?.cwd || HOME, env: profileEnv(prof) };
  }
  if (kind === "tmux") {
    if (!/^[\w.@%+-]{1,64}$/.test(arg)) return null;
    return { cmd: ["tmux", "attach-session", "-t", arg], cwd: HOME };
  }
  if (kind === "shell") {
    // Persistent shell = a tmux session, so it outlives quarterdeck restarts.
    const cwd = arg && existsSync(arg) ? arg : HOME;
    return { cmd: ["tmux", "new-session", "-A", "-s", "quarterdeck", "-c", cwd], cwd };
  }
  return null;
}
// All shell targets share one tmux session, so they share one key (otherwise every distinct
// "shell:<x>" string would spawn another attach process).
const normKey = (k: string) => (k.startsWith("shell:") ? "shell:" : k);
const MAX_PTYS = 24;
// A session that is being removed must not be attached to again: the page that still shows it reconnects its terminal
// (and its chat stream keeps an attach client alive) within the same second, and `claude attach` on a session that
// has just been removed puts it back on the list — "×" then seemed to do nothing.
const removing = new Map<string, number>();
const beingRemoved = (key: string) => key.startsWith("job:") && Date.now() - (removing.get(key.slice(4)) || 0) < 60_000;
function getPty(key: string): Pty | null {
  key = normKey(key);
  if (beingRemoved(key)) return null;
  let p = ptys.get(key);
  if (p && !p.exited) return p;
  const t = targetCommand(key); if (!t) return null;
  if (ptys.size >= MAX_PTYS) {
    // Reap the longest-unwatched attach client without viewers; refuse if every PTY is in use.
    const idle = [...ptys.values()].filter((x) => x.clients.size === 0).sort((x, y) => x.lastClientAt - y.lastClientAt)[0];
    if (!idle) return null; idle.kill(); ptys.delete(idle.key);
  }
  p = new Pty(key, t.cmd, t.cwd, t.env); ptys.set(key, p); p.ready = whenReady(p);
  console.log(`[pty] spawn ${key}: ${t.cmd.join(" ")}`);
  return p;
}
// Reap attach clients nobody has watched for 30 min (the Claude session itself keeps running).
setInterval(() => {
  for (const [k, p] of ptys) if (p.clients.size === 0 && Date.now() - p.lastClientAt > 30 * 60_000) { console.log(`[pty] reap ${k}`); p.kill(); ptys.delete(k); }
}, 60_000);

// A terminal that has just been opened drops what is typed while it starts. Whoever opened it — a key, a message, the menu
// check, a page — it is ready once Claude Code's input box or a menu stands on its screen for half a second (a session at
// work never falls quiet), or when nothing has been printed for a while. Everything that types for the user waits for this one promise,
// and so keeps its order. Only the Terminal view does not: what is typed there goes to the screen the person sees.
async function whenReady(p: Pty) {
  const start = Date.now(); let drawn = 0;
  while (!p.exited && Date.now() - start < 12_000) {
    if (Date.now() - p.lastOut > 1500) return;
    const lines = p.lines(); drawn = inputBox(lines) !== null || parseMenu(lines) ? drawn || Date.now() : 0;
    if (drawn && Date.now() - drawn >= 500) return;
    await Bun.sleep(100);
  }
}


// ───────────────────────────── actions ─────────────────────────────
// Refuse up front instead of letting `claude --bg` fail with "Workspace not trusted" after a long wait.
function bgTrustError(cwd: string, prof: Profile): string | null {
  const t = trustedDirs(prof); let real = cwd; try { real = realpathSync(cwd); } catch {}
  if (trustOf(cwd, t) === "yes" || trustOf(real, t) === "yes") return null;
  if (cwd === HOME || real === HOME) return tr("Background sessions can't start in your home folder: pick a project folder.");
  // Below a trusted folder Claude Code does not ask again when opened there, so "open it once and accept" cannot work: say where a session can start instead.
  const above = trustedAbove(cwd, prof);
  if (above) return tr("Claude Code has not trusted {dir} itself yet", { dir: cwd.replace(HOME, "~") }) + tr(" (only a folder above it is trusted, which background sessions don't accept)") + tr(". It will not ask in this folder, because {above} is trusted already: start the session in {above}.", { above: above.replace(HOME, "~") });
  return tr("Claude Code has not trusted {dir} itself yet", { dir: cwd.replace(HOME, "~") }) + tr(". Open Claude in this folder once and accept the trust question, then start the session.");
}
/** The nearest trusted folder above an untrusted one (never the home folder), or "". */
function trustedAbove(cwd: string, prof: Profile): string {
  const t = trustedDirs(prof); let real = cwd; try { real = realpathSync(cwd); } catch {}
  for (const d of [cwd, real]) { const hit = t.filter((x) => x !== HOME && d.startsWith(x + "/")).sort((a, b) => b.length - a.length)[0]; if (hit) return hit; }
  return "";
}
function parseBgId(code: number, text: string, prof: Profile | null = profileById()): string | null {
  if (code !== 0) return null;
  const jobsDir = join((prof || PROFILES[0]).dir, "jobs");
  const known = new Set(existsSync(jobsDir) ? readdirSync(jobsDir) : []);
  for (const m of text.matchAll(/\b([0-9a-f]{8})\b/g)) if (known.has(m[1])) return m[1];
  return null;
}
async function actNew(body: any) {
  const cwd = String(body.cwd || HOME); if (!existsSync(cwd)) return json({ error: `cwd not found: ${cwd}` }, 400);
  const prompt = String(body.prompt || "").trim(); if (!prompt) return json({ error: "prompt required" }, 400);
  const prof = profileById(body.profile); if (!prof) return json({ error: "unknown account" }, 400);
  let runIn = cwd, lead = "";
  const untrusted = bgTrustError(cwd, prof);
  if (untrusted) {
    // A project's sessions (coordinator, threads) may start in the trusted folder above the project's own: they are told which folder is theirs.
    const above = body.trustFallback ? trustedAbove(cwd, prof) : "";
    if (!above) return json({ error: untrusted, trust: "no" }, 409);
    runIn = above; lead = `Your folder for this work is ${cwd} — you were started in ${above}, the folder above it that Claude Code trusts. Work in your folder.\n\n`;
  }
  const cmd = [CLAUDE_BIN, "--bg"];
  if (body.name) cmd.push("-n", String(body.name).slice(0, 80));
  if (body.permissionMode) cmd.push("--permission-mode", String(body.permissionMode));
  if (body.model) cmd.push("--model", String(body.model));
  cmd.push("--", lead + prompt);
  const r = await run(cmd, { cwd: runIn, timeoutMs: 60000, env: profileEnv(prof) });
  agentsCache.invalidate(); jobsSnap.at = 0;
  return json({ ok: r.code === 0, id: parseBgId(r.code, r.out + r.err, prof), startedIn: runIn === cwd ? "" : runIn, out: (r.out + r.err).trim().slice(0, 2000) }, r.code === 0 ? 200 : 500);
}
async function actResume(body: any) {
  const sid = String(body.sessionId || ""); const file = findSessionFile(sid);
  if (!file) return json({ error: "session not found" }, 404);
  const meta = transcriptInfo(file, basename(join(file, "..")));
  const cwd = meta?.cwd && existsSync(meta.cwd) ? meta.cwd : HOME;
  const prof = profileById(body.profile); if (!prof) return json({ error: "unknown account" }, 400);
  const untrusted = bgTrustError(cwd, prof); if (untrusted) return json({ error: untrusted, trust: "no" }, 409);
  const cmd = [CLAUDE_BIN, "--bg", "--resume", sid];
  if (body.prompt) cmd.push("--", String(body.prompt));
  const r = await run(cmd, { cwd, timeoutMs: 60000, env: profileEnv(prof) });
  agentsCache.invalidate(); jobsSnap.at = 0;
  return json({ ok: r.code === 0, id: parseBgId(r.code, r.out + r.err, prof), out: (r.out + r.err).trim().slice(0, 2000) }, r.code === 0 ? 200 : 500);
}
// ───────────────────────────── attachments (a picture or file sent from the page) ─────────────────────────────
// Saved INSIDE the session's project folder (<project>/.quarterdeck/uploads/): Claude Code reads files of its own
// project without asking, and asks for permission for anything outside — tested. The folder ignores itself for git
// (a .gitignore with "*"), so nothing ends up in a commit. Without a usable project folder (a plain shell, the home
// folder) the file goes to Quarterdeck's own data folder and Claude will ask before reading it.
// The message then simply names the path; nothing is executed or opened here. Files older than 30 days are removed.
const UPLOAD_MAX = Math.max(1, Number(CONFIG.uploadMaxMB ?? 25)) * 1024 * 1024;
async function uploadDirFor(url: URL): Promise<{ dir: string; inProject: boolean } | null> {
  const key = normKey(url.searchParams.get("target") || ""); const sid = url.searchParams.get("session") || "";
  let cwd = "";
  if (key) {
    const tc = targetCommand(key); if (!tc) return null;
    if (key.startsWith("tmux:")) { const r = await run(["tmux", "display-message", "-p", "-t", key.slice(5), "#{pane_current_path}"], { timeoutMs: 3000 }); cwd = r.code === 0 ? r.out.trim() : ""; }
    else if (!key.startsWith("shell:")) cwd = tc.cwd;
  } else if (sid) {
    const f = findSessionFile(sid); if (!f) return null;
    try { cwd = transcriptInfo(f, basename(join(f, "..")))?.cwd || ""; } catch {}
  } else return null;
  if (cwd && cwd !== HOME && projectDirOk(cwd)) return { dir: join(cwd, ".quarterdeck", "uploads"), inProject: true };
  return { dir: join(DATA_DIR, "uploads"), inProject: false };
}
async function actUpload(req: Request, url: URL) {
  if (Number(req.headers.get("content-length") || 0) > UPLOAD_MAX) return json({ error: `larger than ${UPLOAD_MAX >> 20} MB` }, 413);
  const where = await uploadDirFor(url); if (!where) return json({ error: "bad target" }, 400);
  const buf = new Uint8Array(await req.arrayBuffer());
  if (!buf.length) return json({ error: "empty file" }, 400);
  if (buf.length > UPLOAD_MAX) return json({ error: `larger than ${UPLOAD_MAX >> 20} MB` }, 413);
  const safe = basename(String(url.searchParams.get("name") || "file")).normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^\.+/, "").slice(-80) || "file";
  mkdirSync(where.dir, { recursive: true, mode: 0o700 });
  if (where.inProject) { const gi = join(where.dir, "..", ".gitignore"); if (!existsSync(gi)) writeFileSync(gi, "*\n"); }
  try { for (const n of readdirSync(where.dir)) { const p = join(where.dir, n); if (Date.now() - statSync(p).mtimeMs > 30 * 86400_000) unlinkSync(p); } } catch {}
  const stamp = new Date().toLocaleString("sv").replace(/[-: ]/g, "").slice(4, 14);          // MMDDhhmmss
  const file = join(where.dir, `${stamp}${Math.random().toString(36).slice(2, 4)}-${safe}`);
  writeFileSync(file, buf, { mode: 0o600 });
  console.log(`[upload] ${buf.length} bytes → ${where.inProject ? "project folder" : "data folder"}`);
  return json({ path: file, size: buf.length, inProject: where.inProject });
}
async function actSend(body: any) {
  const key = normKey(String(body.target || "")); const text = String(body.text ?? "");
  const p = getPty(key); if (!p) return json({ error: "bad target" }, 400);
  agentCleared(key);
  await p.ready; return p.alone(() => sendInto(p, key, text, body));
}
/** The question on a terminal's screen. A plan is shown in part there; its file is found by the end of its name, which has to fit one only. */
const menuOn = (p: Pty) => parseMenu(p.lines(), (nameEnd) => {
  const found = PROFILES.flatMap((prof) => { const d = join(prof.dir, "plans"); try { return readdirSync(d).filter((f) => f.endsWith(nameEnd)).map((f) => join(d, f)); } catch { return []; } }), one = [...new Set(found.map((f) => { try { return realpathSync(f); } catch { return f; } }))];
  try { return one.length === 1 && statSync(one[0]).size < 200_000 ? readFileSync(one[0], "utf8") : null; } catch { return null; }
});
async function sendInto(p: Pty, key: string, text: string, body: any) {
  // Something is asked that cannot be read: a message and its Enter would go into it.
  const unread = () => { const l = p.lines(), m = parseMenu(l); return !!m && !m.sure && inputBox(l) === null && !menuOn(p)?.sure; };
  const closed = () => { console.log(`[send] ${key}: not sent, a question is open that cannot be read`); return json({ error: tr("not sent: a question is open there that cannot be read here — answer it in the Terminal view"), held: "menu" }, 409); };
  if (unread()) return closed();
  // `guard`: only into a session that is clear — no menu open that the keys would answer (below), nothing half-written that they would be added to.
  const no = await elseAsked(key, p, body.shown); if (no) return no;
  // An Enter into a question would answer it. Looked at before the text goes in, and again right before the Enter.
  // A Codex terminal is asked in Codex's own way: its approvals and its trust question are no menu of Claude Code.
  const codex = /^tmux:cx-/.test(key) || Object.values(codexTmux).includes(key.replace(/^tmux:/, ""));
  const asks = () => { const l = p.lines(); return (!!parseMenu(l) && inputBox(l) === null) || (codex && codexAsks(l.join("\n"))); };
  if (asks()) return json({ error: tr("not sent: it is waiting at a question — answer that first"), held: "menu" }, 409);
  if (body.guard) { const box = boxState(p.cells()); if (box !== "empty") return json({ ok: false, held: box }); }
  // `clear`: a message the user did not type there themselves (the page's "Show me the files"). It must not take along what somebody has written in the terminal and not sent.
  if (body.clear) { const box = boxState(p.cells(), codex ? CODEX_BOX : undefined); if (box !== "empty") return json({ error: box === "text" ? tr("not sent: something is written in the session's input box and not sent yet — send or remove it in the Terminal view first") : tr("not sent: the session's input box cannot be read right now, so something unsent may be in it — look in the Terminal view"), held: box }, 409); }
  if (!body.guard) wrote(p, body);                                             // a report is no answer: it must not make the user's own, sent at the same moment, look late
  if (text) p.write(`\x1b[200~${text}\x1b[201~`);
  let stuck = false, retries = 0;
  if (body.enter !== false) {
    await Bun.sleep(text ? 250 : 0);
    // Not cleared: what a key does in a question that has just come up is not known.
    if (asks()) { console.log(`[send] ${key}: a question came up, Enter not pressed`); return json({ error: tr("not sent: it began to ask something just then. The text may still be in the session's input box — look there first"), held: "menu", pasted: true }, 409); }
    p.write("\r");
    // Claude Code sometimes swallows an Enter that comes right after a paste: the text then sits in its input box,
    // unsent, while the page says "sent". Look at the box; while the text is still there, press Enter again.
    // (Only then — an Enter into anything else could answer a question that has just appeared.)
    const key16 = text.replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 16);
    const inBox = () => { const b = inputBox(p.lines()); return !!b && !!key16 && b.replace(/[^\p{L}\p{N}]+/gu, "").includes(key16); };
    if (key16) for (let i = 0; i < 4; i++) {
      await Bun.sleep(450 + i * 350);
      if (!inBox()) { stuck = false; break; }
      stuck = true; if (i < 3 && !asks()) { p.write("\r"); retries++; }
    }
    if (retries) console.log(`[send] ${key}: Enter repeated ${retries}×${stuck ? " — still not submitted" : ""}`);
  }
  return json({ ok: true, ...(stuck ? { stuck: true } : {}) });
}
// In a Claude session's main view with an empty input box, Left opens Claude Code's own "all sessions" overview
// (hint "← N agents" in the footer). Quarterdeck's dashboard is that overview, and leaving it with Esc closes the
// attach client — so that one key press is dropped. Everywhere else (editing text, menus, settings, shells) Left works.
const LEFT_KEYS = new Set(["\x1b[D", "\x1bOD"]);
function opensOverview(key: string, p: Pty, data: string): boolean {
  if (!key.startsWith("job:") || !LEFT_KEYS.has(data)) return false;
  const lines = p.lines().map((l) => l.trimEnd()).filter(Boolean).slice(-8);
  if (!lines.some((l) => /←\s*\d+\s+agents?\b/.test(l))) return false;       // the hint is only shown in the main view
  const prompt = [...lines].reverse().find((l) => /^\s*[❯>]/.test(l));           // the input line: "❯" + what was typed
  return !!prompt && /^\s*[❯>]\s*$/.test(prompt);                               // empty → Left would open the overview
}
// An answer that says which question it is for (`shown`): is that still what the session asks? Looked at right before writing, with nothing
// in between. A menu can be missing for a moment while the program repaints: then once more.
async function elseAsked(key: string, p: Pty, shown: Shown | undefined) {
  if (!shown || typeof shown !== "object") return null;
  // Signed in another way than here (a page left open over an update, a hub that is not updated yet): it cannot be told whether it is the same question.
  if (shown.menu && !isSig(shown.menu)) { console.log(`[act] ${key}: not sent, the page is of another version`); return json({ error: tr("not sent: this page is from another version of Quarterdeck — load it again (and update the other machine if that does not help)") }, 409); }
  for (let i = 0; i < 4 && shown.menu && !parseMenu(p.lines()); i++) await Bun.sleep(150);
  const job = key.startsWith("job:") ? listJobs().find((j) => j.id === key.slice(4)) : undefined, f = job?.sessionId ? findSessionFile(job.sessionId) : null;
  const act = f ? statSync(f).mtimeMs : job ? activity(job) : 0, why = askedElse(shown, { menu: menuOn(p), act, tail: () => (f ? readTail(f, 400_000) : ""), last: p.last });
  if (!why) return null;
  console.log(`[act] ${key}: not sent, it was meant for another question (${why}${why === "menu" ? (parseMenu(p.lines()) ? ": another one is open" : ": none is open") : ""})`); return json({ error: "the question has changed", changed: true }, 409);
}
const wrote = (p: Pty, body: any) => { p.last = { at: Date.now(), token: String(body.shown?.token || ""), ...(typeof body.shown?.menu === "string" ? { menu: body.shown.menu } : {}) }; };
async function actKeys(body: any) {
  const key = normKey(String(body.target || ""));
  const p = getPty(key); if (!p) return json({ error: "bad target" }, 400);
  const data = String(body.data || "");
  await p.ready;
  if (opensOverview(key, p, data)) return json({ ok: true, blocked: "overview" });
  // An answer that names no question would pass as "none was shown, none is there", and its key would go into a session at work.
  if (body.shown !== undefined && (typeof body.shown?.menu !== "string" || !body.shown.menu)) return json({ error: "the question has changed", changed: true }, 409);
  const no = await elseAsked(key, p, body.shown); if (no) return no;
  // An answer says what its key means there; looked at on the same screen, nothing in between. (Keys of the key bar carry no `shown`.)
  const why = body.shown ? keyRefused(data, body.shown, menuOn(p)) : "";
  if (why) { console.log(`[act] ${key}: not sent, the key would do something else there (${why})`); return json({ error: why === "typing" ? tr("not sent: the cursor is in the text field there, a number would become part of the text") : "the question has changed", changed: true, why }, 409); }
  wrote(p, body); p.write(data); return json({ ok: true });
}
async function actRm(body: any) {
  // "×" in the UI: remove a background session from the list. `claude rm` keeps the transcript, so the
  // conversation stays resumable from "Interactive sessions". A running session is stopped first.
  const id = String(body.id || ""); if (!/^[0-9a-f]{6,12}$/.test(id)) return json({ error: "bad id" }, 400);
  const prof = profileOfJob(id); const env = profileEnv(prof);
  const st = prof ? readJson(join(prof.dir, "jobs", id, "state.json")) : null;
  let out = "";
  removing.set(id, Date.now()); for (const [k, at] of removing) if (Date.now() - at > 120_000) removing.delete(k);
  const p = ptys.get(`job:${id}`); if (p) { p.kill(); ptys.delete(`job:${id}`); }
  if (st && st.state !== "done") out += ((await run([CLAUDE_BIN, "stop", id], { timeoutMs: 30000, env })).out + "\n");
  const r = await run([CLAUDE_BIN, "rm", id], { timeoutMs: 30000, env }); agentsCache.invalidate(); jobsSnap.at = 0;
  if (r.code !== 0) removing.delete(id);                      // not removed (e.g. unpushed work in its worktree): it can be opened again
  console.log(`[rm] ${id} exit ${r.code}${r.code ? ": " + (r.out + r.err).trim().slice(0, 200) : ""}`);
  return json({ ok: r.code === 0, out: (out + r.out + r.err).trim() }, r.code === 0 ? 200 : 500);
}

// ───────────────────────────── usage stats ─────────────────────────────
const STATS_CACHE = join(DATA_DIR, "stats_cache.json");
// Tokens per session, today and over the last seven days, from the same cache the overview is drawn from (output +
// fresh input + cache writes; cache reads are not counted, as in the overview). Re-read only when the file changes.
const usageCache = { m: -1, map: new Map<string, { d: number; w: number }>() };
function usageMap(): Map<string, { d: number; w: number }> {
  try {
    const m = statSync(STATS_CACHE).mtimeMs; if (m === usageCache.m) return usageCache.map;
    const c = JSON.parse(readFileSync(STATS_CACHE, "utf8")); const map = new Map<string, { d: number; w: number }>();
    for (let i = 0; i < 7; i++) {
      const day = c.days?.[new Date(Date.now() - i * 86400000).toLocaleDateString("sv")]; if (!day) continue;
      for (const [sid, tok] of Object.entries(day.sessions as Record<string, number>)) { const u = map.get(sid) || { d: 0, w: 0 }; u.w += Number(tok) || 0; if (i === 0) u.d += Number(tok) || 0; map.set(sid, u); }
    }
    usageCache.m = m; usageCache.map = map;
  } catch {}
  return usageCache.map;
}
let statsRunning = false;
function refreshStats() {
  if (statsRunning) return; statsRunning = true;
  const p = Bun.spawn(["nice", "-n", "10", "bun", join(import.meta.dir, "lib/stats.ts")], { stdout: "ignore", stderr: "pipe", env: { ...childEnv(), QUARTERDECK_DATA_DIR: DATA_DIR, QUARTERDECK_PROJECT_DIRS: projectRoots().join(":") } });
  p.exited.then(() => { statsRunning = false; });
}
setInterval(refreshStats, 5 * 60_000); setTimeout(refreshStats, 5000);
// Optional: subscription quota from a quotad-compatible endpoint ({ts, err, bars:[{id,label,h,w,state,note,age}]}).
async function quotaStatus() {
  if (!CONFIG.quotaUrl) return null;
  try {
    const q: any = await (await fetch(CONFIG.quotaUrl, { signal: AbortSignal.timeout(3000) })).json();
    const ageH = (Date.now() / 1000 - q.ts) / 3600;
    return { ok: !q.err && ageH < 1, ageHours: Math.round(ageH * 10) / 10, err: q.err || "", bars: (q.bars || []).map((b: any) => ({ label: b.label, codex: b.id === "codex", h: b.h, w: b.w, state: b.state, note: b.note, ageHours: Math.round((b.age || 0) / 360) / 10 })) };
  } catch (e: any) { return { ok: false, ageHours: null, err: `quota endpoint unreachable: ${e?.message}`, bars: [] }; }
}
// A node's own numbers, for the hub's totals. Kept for a minute; a node that does not answer is reported, not guessed.
const nodeStatsCache = new Map<string, { at: number; d: any }>();
async function nodeStats(n: NodeConf, daysN: number): Promise<any | null> {
  const key = `${n.id}:${daysN}`; const c = nodeStatsCache.get(key);
  if (c && Date.now() - c.at < 60_000) return c.d;
  try {
    const r = await fetch(`${n.url}/api/stats?days=${daysN}&local=1`, { signal: AbortSignal.timeout(5000) });
    const d = r.ok ? await r.json() : null; if (!d?.ready) return null;
    nodeStatsCache.set(key, { at: Date.now(), d }); return d;
  } catch { return null; }
}
// A session's transcript, for its title. One that is gone is looked for again only after ten minutes: that search goes through every project folder.
const statsGone = new Map<string, number>();
function statsFile(sid: string): string | null {
  if (Date.now() - (statsGone.get(sid) || 0) < 600_000) return null;
  const f = findSessionFile(sid); if (f) statsGone.delete(sid); else statsGone.set(sid, Date.now()); return f;
}
// `localOnly`: this machine's numbers alone (what the hub asks a node for). Otherwise the hub adds every node:
// the overview is about all your machines, like the session lists are.
async function statsApi(daysN: number, localOnly = false) {
  if (!existsSync(STATS_CACHE)) { refreshStats(); return { ready: false }; }
  const c = JSON.parse(readFileSync(STATS_CACHE, "utf8"));
  const days: any[] = [];
  for (let i = daysN - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toLocaleDateString("sv"); const x = c.days[d], hours = dayHours(x, c.v >= 3, i === 0);
    days.push(x ? { date: d, hours, out: x.out, inp: x.inp + x.cw, cr: x.cr, turns: x.turns, prompts: x.prompts, tools: x.tools, sessions: Object.keys(x.sessions).length, models: x.models } : { date: d, hours, out: 0, inp: 0, cr: 0, turns: 0, prompts: 0, tools: 0, sessions: 0, models: {} });
  }
  const today = c.days[new Date().toLocaleDateString("sv")];
  const names = new Map<string, { name: string; href: string }>();
  for (const j of listJobs()) if (j.sessionId) names.set(j.sessionId, { name: j.name, href: `#/job/${j.id}` });
  const five = (by: Record<string, number>) => Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([sid, tok]) => {
    const n = names.get(sid); if (n) return { ...n, tokens: tok };
    const f = statsFile(sid); const t = f ? transcriptInfo(f, basename(join(f, ".."))) : null;
    return { name: t?.title || sid.slice(0, 8), href: `#/t/${sid}`, tokens: tok };
  });
  // `top`: by output, fresh input and cache writes together. `topOut`: by output alone, the measure of a day's `out`; null while the cache has no such figures.
  const top = five(today?.sessions || {}), topOut = c.v >= 4 ? five(today?.outs || {}) : null;
  // The same list for every day (the page shows it for the day that is chosen); no link where the transcript is gone.
  if (c.v >= 4) for (const d of days) d.topOut = five(c.days[d.date]?.outs || {}).map((x) => (x.href.startsWith("#/t/") && !statsFile(x.href.slice(4)) ? { ...x, href: "" } : x));
  const last = days[days.length - 1], dayTops = (xs: any[]) => xs.every((x) => Array.isArray(x.topOut));
  if (localOnly) return { ready: true, updatedAt: c.updatedAt, days, top, topOut, quota: null };
  const machines: any[] = [{ id: FLEET.self.id, label: FLEET.self.label, ok: true, hours: hasHours(days), dayTops: dayTops(days), out: last.out, inp: last.inp + last.cr }];
  const theirs = await Promise.all(FLEET.nodes.map((n) => nodeStats(n, daysN)));
  type Top = { name: string; href: string; tokens: number; node?: string }[]; let all = top as Top, allOut = topOut as Top | null;
  FLEET.nodes.forEach((n, i) => {
    const d = theirs[i]; if (!d) { machines.push({ id: n.id, label: n.label, ok: false }); return; }
    const fromNode = (xs: any): Top => (Array.isArray(xs) ? xs : []).map((x: any) => ({ name: String(x.name), href: x.href ? `${String(x.href)}/${n.id}` : "", tokens: Number(x.tokens) || 0, node: n.label }));
    for (const x of d.days as any[]) {
      const m = days.find((y) => y.date === x.date); if (!m) continue;
      for (const k of ["out", "inp", "cr", "turns", "prompts", "tools", "sessions"]) m[k] += Number(x[k]) || 0;
      m.hours = addHours(m.hours, x.hours); if (Array.isArray(x.topOut)) m.topOut = (m.topOut || []).concat(fromNode(x.topOut));
      for (const [k, v] of Object.entries(x.models || {})) m.models[k] = (m.models[k] || 0) + (Number(v) || 0);
    }
    const t = d.days[d.days.length - 1]; machines.push({ id: n.id, label: n.label, ok: true, hours: hasHours(d.days), dayTops: dayTops(d.days), out: t?.out || 0, inp: (t?.inp || 0) + (t?.cr || 0) });
    all = all.concat(fromNode(d.top)); if (d.topOut) allOut = (allOut || []).concat(fromNode(d.topOut));
  });
  const most = (xs: Top) => xs.sort((a, b) => b.tokens - a.tokens).slice(0, 5); all = most(all); if (allOut) allOut = most(allOut); for (const d of days) if (d.topOut) d.topOut = most(d.topOut);
  return { ready: true, updatedAt: c.updatedAt, days, top: all, topOut: allOut, quota: await quotaStatus(), machines: FLEET.nodes.length ? machines : undefined };
}

// Runs Claude Code's own updater on this machine (`claude update`: native installs update themselves, package-manager
// installs go through the package manager). One at a time; the health line shows the new version right away.
let claudeUpdateBusy = false;
async function actClaudeUpdate() {
  if (claudeUpdateBusy) return json({ ok: false, out: "an update is already running" }, 409);
  claudeUpdateBusy = true;
  try {
    const r = await run([CLAUDE_BIN, "update"], { timeoutMs: 10 * 60_000 });
    const v = await run([CLAUDE_BIN, "--version"], { timeoutMs: 15000 });
    const version = v.code === 0 ? v.out.trim().split(/\s+/)[0] : null;
    health.recheck(); agentsCache.invalidate();
    console.log(`[claude-update] exit ${r.code}, now ${version}`);
    return json({ ok: r.code === 0, version, out: (r.out + r.err).trim().slice(-2000) }, r.code === 0 ? 200 : 500);
  } finally { claudeUpdateBusy = false; }
}
async function actStop(body: any) {
  const id = String(body.id || ""); if (!/^[0-9a-f]{6,12}$/.test(id)) return json({ error: "bad id" }, 400);
  const r = await run([CLAUDE_BIN, "stop", id], { timeoutMs: 30000, env: profileEnv(profileOfJob(id)) }); agentsCache.invalidate(); jobsSnap.at = 0;
  return json({ ok: r.code === 0, out: (r.out + r.err).trim() });
}

// ───────────────────────────── per-session changes ─────────────────────────────
// Files this session edited (from its own Edit/Write tool calls; what its sub-agents edited is not included), each with
// its current git diff vs HEAD. Session-scoped on purpose: many sessions share one dirty tree.
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const repoRootCache = new Map<string, string | null>();
async function repoRoot(dir: string): Promise<string | null> {
  if (repoRootCache.has(dir)) return repoRootCache.get(dir)!;
  const r = await run(["git", "-C", dir, "rev-parse", "--show-toplevel"], { timeoutMs: 5000 });
  const root = r.code === 0 ? r.out.trim() : null; repoRootCache.set(dir, root); return root;
}
async function sessionChanges(sessionId: string) {
  const file = findSessionFile(sessionId); if (!file) return null;
  const touched = new Map<string, { last: string; tool: string; n: number }>();
  let started = "";
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!started) { const m = line.match(/"timestamp":"([^"]+)"/); if (m) started = m[1]; }
    if (!line.includes('"tool_use"')) continue;
    let d: any; try { d = JSON.parse(line); } catch { continue; }
    for (const b of d.message?.content || []) {
      if (b?.type !== "tool_use" || !EDIT_TOOLS.has(b.name)) continue;
      const p = b.input?.file_path || b.input?.notebook_path; if (!p) continue;
      const t = touched.get(p); touched.set(p, { last: d.timestamp || "", tool: b.name, n: (t?.n || 0) + 1 });
    }
  }
  const files = await Promise.all([...touched.entries()].sort((a, b) => b[1].last.localeCompare(a[1].last)).slice(0, 80).map(async ([path, info]) => {
    const exists = existsSync(path);
    const dir = join(path, "..");
    const root = existsSync(dir) ? await repoRoot(dir) : null;
    let status = exists ? "" : "deleted", diff = "", add = 0, del = 0;
    if (root) {
      const st = (await run(["git", "-C", root, "status", "--porcelain=v1", "--", path], { timeoutMs: 5000 })).out.trim();
      status = st.slice(0, 2).trim() || (exists ? "clean" : "deleted");
      if (status === "??") {
        status = "new"; try { const c = readFileSync(path, "utf8"); diff = c.slice(0, 30000).split("\n").map((l) => "+" + l).join("\n"); add = c.split("\n").length; } catch {}
      } else {
        let base = "HEAD";
        if (status === "clean" && started) {
          // Already committed: diff from just before the first commit this session made to the file.
          const shas = (await run(["git", "-C", root, "log", `--since=${started}`, "--format=%H", "--", path], { timeoutMs: 8000 })).out.trim().split("\n").filter(Boolean);
          if (shas.length) { base = `${shas.at(-1)}^`; status = "committed"; }
        }
        if (status !== "clean") diff = (await run(["git", "-C", root, "diff", base, "--no-color", "--", path], { timeoutMs: 8000 })).out;
        for (const l of diff.split("\n")) { if (l.startsWith("+") && !l.startsWith("+++")) add++; else if (l.startsWith("-") && !l.startsWith("---")) del++; }
        if (diff.length > 60000) diff = diff.slice(0, 60000) + "\n… [diff truncated]";
      }
    } else status = exists ? "not in git" : "deleted";
    return { path, rel: root ? path.slice(root.length + 1) : path.replace(HOME, "~"), repo: root ? basename(root) : null, ...info, status, add, del, diff };
  }));
  return { files };
}

// ───────────────────────────── push notifications ─────────────────────────────
// Server-side, so they arrive with every page closed. Channels: Web Push (PWA / desktop
// browser; tap opens the session) and optionally a dedicated Telegram bot.
// State lives in ~/.config/quarterdeck (outside the repo): vapid.json, subscriptions.json, config.json.
mkdirSync(CONF_DIR, { recursive: true }); mkdirSync(DATA_DIR, { recursive: true });
function confRead(name: string, dflt: any) { return readJson(join(CONF_DIR, name)) ?? dflt; }
function confWrite(name: string, v: any) { const p = join(CONF_DIR, name); writeFileSync(p, JSON.stringify(v, null, 2), { mode: 0o600 }); chmodSync(p, 0o600); }
try { chmodSync(CONF_DIR, 0o700); if (existsSync(join(CONF_DIR, "config.json"))) chmodSync(join(CONF_DIR, "config.json"), 0o600); } catch {}
let vapid = confRead("vapid.json", null);
if (!vapid) { vapid = webpush.generateVAPIDKeys(); confWrite("vapid.json", vapid); }
// Apple rejects a "localhost" subject with 403 BadJwtToken, so use the real HTTPS origin.
// VAPID subject: Apple's push service rejects "localhost" subjects (403 BadJwtToken) → use the real HTTPS origin.
webpush.setVapidDetails(process.env.QUARTERDECK_VAPID_SUBJECT || CONFIG.baseUrl || `mailto:${OWNER}`, vapid.publicKey, vapid.privateKey);
type Sub = { subscription: any; label: string; at: string };
let subs: Sub[] = confRead("subscriptions.json", []);
const notifyConf = () => confRead("config.json", {}) as { baseUrl?: string; telegram?: { token: string; chatId: string }; notifyDone?: boolean };

type Note = { title: string; body: string; url: string; tag: string };
let pushLost: { at: string; missed: number } | null = confRead("push_state.json", null);
if (pushLost && subs.length) pushLost = null;
async function sendAll(n: Note): Promise<{ push: number; pushFailed: number; telegram: boolean | null }> {
  let push = 0, pushFailed = 0;
  const dead = new Set<string>();
  await Promise.all(subs.map(async (s) => {
    try { await webpush.sendNotification(s.subscription, JSON.stringify(n), { TTL: 6 * 3600, urgency: "high", timeout: 20000 }); push++; }
    catch (e: any) { pushFailed++; if (e?.statusCode === 404 || e?.statusCode === 410) dead.add(s.subscription.endpoint); console.warn(`[push] ${s.label}: ${e?.statusCode || e?.message}`); }
  }));
  if (dead.size) {
    subs = subs.filter((s) => !dead.has(s.subscription.endpoint)); confWrite("subscriptions.json", subs);
    // The push service says this device's subscription is gone (expired, app removed, new phone). If it was the last
    // one, nothing reaches the owner any more — remember since when, the dashboard warns until a device subscribes again.
    if (!subs.length) { pushLost = { at: new Date().toISOString(), missed: 0 }; confWrite("push_state.json", pushLost); console.warn("[push] no device is subscribed any more — notifications reach nobody until one subscribes again"); }
  }
  if (!subs.length && pushLost) { pushLost.missed++; if (pushLost.missed % 10 === 1) confWrite("push_state.json", pushLost); }
  let telegram: boolean | null = null;
  const c = notifyConf();
  if (c.telegram?.token && c.telegram?.chatId) {
    const link = `${(c.baseUrl || `http://127.0.0.1:${PORT}`).replace(/\/$/, "")}${n.url}`;
    try {
      const r = await fetch(`https://api.telegram.org/bot${c.telegram.token}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: c.telegram.chatId, text: `${n.title}\n${n.body}\n${link}`, disable_web_page_preview: true }),
      });
      telegram = r.ok; if (!r.ok) console.warn(`[telegram] ${r.status} ${await r.text()}`);
    } catch (e: any) { telegram = false; console.warn(`[telegram] ${e?.message}`); }
  }
  console.log(`[notify] ${n.title} — push ${push}/${push + pushFailed}${telegram === null ? "" : `, telegram ${telegram}`}`);
  return { push, pushFailed, telegram };
}
// A resumed/attached session keeps state "done" while it generates; only tempo turns "active" — count that as
// working, so a follow-up reply finishing still triggers the "done" notification.
// Real phase first (transcript), then state.json: a reply in progress is "working" even if state.json still
// says blocked; a finished turn is not "working" even if state.json still says so.
const jobStateOf = (j: Job) => (j.phase === "working" ? "working" : j.phase === "waiting" ? "blocked"
  : j.tempo === "blocked" || j.state === "blocked" || (j.needs && j.state !== "done") ? "blocked"
  : j.phase === "idle" && j.state === "working" ? "done" : j.tempo === "active" ? "working" : j.state);
const textOf = (v: any) => (v == null ? "" : typeof v === "string" ? v : v.text || v.question || v.result || v.headline || JSON.stringify(v));
// ───────────────────────────── fleet (one page for several machines) ─────────────────────────────
// config.json: "nodeId" / "nodeLabel" name this machine; "nodes": [{"id": "mbp", "label": "MBP", "url": "http://100.x.y.z:7690"}]
// lists the other machines running Quarterdeck. This machine (the hub) forwards /n/<id>/api|ws/… to them — only
// to nodes named here — and polls their session lists so push notifications cover every machine. Each node still
// authorises the hub itself (tailscale whois: the owner's own, untagged device).
type NodeConf = { id: string; label: string; url: string };
const FLEET = (() => {
  const c = readJson(join(CONF_DIR, "config.json")) || {};
  const host = osHostname().split(".")[0].toLowerCase();
  const clean = (v: unknown) => String(v || "").toLowerCase().replace(/[^\w-]/g, "").slice(0, 24);
  const self = { id: clean(c.nodeId) || clean(host) || "local", label: String(c.nodeLabel || c.nodeId || host).slice(0, 24) };
  const nodes: NodeConf[] = [];
  for (const n of Array.isArray(c.nodes) ? c.nodes : []) {
    const id = clean(n?.id), url = String(n?.url || "").replace(/\/+$/, "");
    if (!id || id === self.id || nodes.some((x) => x.id === id) || !/^https?:\/\/[\w.\-\[\]:]+$/.test(url)) { console.warn(`[fleet] ignoring node entry ${JSON.stringify(n)}`); continue; }
    nodes.push({ id, label: String(n.label || id).slice(0, 24), url });
  }
  return { self, nodes };
})();
type NodeState = { online: boolean; at: number; lastOk: number; error: string; data: any; fails?: number };
// A node is called offline after this many failed checks in a row (about 15–25 s), not after one: a laptop on Wi-Fi
// or just waking up misses single checks all the time, and every miss used to flip it to "offline" and back
// (seen: 76 flips in one hour).
const NODE_FAILS_FOR_OFFLINE = 3;
const nodeState = new Map<string, NodeState>(); const nodeBusy = new Set<string>();
async function pollNode(n: NodeConf) {
  if (nodeBusy.has(n.id)) return; nodeBusy.add(n.id);
  const prev = nodeState.get(n.id);
  try {
    const r = await fetch(`${n.url}/api/sessions`, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}${r.status === 403 ? " (the node does not accept this machine: check its owner / Tailscale login)" : ""}`);
    const data: any = await r.json(); nodeState.set(n.id, { online: true, at: Date.now(), lastOk: Date.now(), error: "", data, fails: 0 }); takeHandovers(n.id, data?.marks);
      relayAnswers(n.id, data?.pjAsks || []).catch((e) => console.warn(`[fleet] ${n.label}: ${e?.message || e}`));
    if (!prev?.online) console.log(`[fleet] ${n.label} online${prev ? ` (was unreachable for ${Math.round((Date.now() - (prev.lastOk || prev.at)) / 1000)} s)` : ""}`);
  } catch (e: any) {
    const fails = (prev?.fails || 0) + 1; const error = String(e?.message || e).slice(0, 200);
    // Never reached since start → offline at once (nothing to keep showing). Otherwise it stays "online" with its last
    // known sessions until the failures add up.
    const online = !!prev?.online && fails < NODE_FAILS_FOR_OFFLINE;
    if (prev?.online !== false && !online) console.warn(`[fleet] ${n.label} offline: ${error}`);
    nodeState.set(n.id, { online, at: Date.now(), lastOk: prev?.lastOk || 0, error, data: prev?.data || null, fails });
  } finally { nodeBusy.delete(n.id); }
}
if (FLEET.nodes.length) {
  const tick = () => FLEET.nodes.forEach((n) => pollNode(n)); tick(); setInterval(tick, 3000);
  console.log(`[fleet] this machine: ${FLEET.self.label}; nodes: ${FLEET.nodes.map((n) => `${n.label} ${n.url}`).join(", ")}`);
}
const fleetStatus = () => ({ self: FLEET.self, nodes: FLEET.nodes.map((n) => { const st = nodeState.get(n.id); return { id: n.id, label: n.label, online: !!st?.online, lastOk: st?.lastOk || 0, error: st?.error || "", data: st?.data || null }; }) });
async function proxyToNode(req: Request, server: any, url: URL, id: string, inner: string, auth: { who: string }, ip?: string): Promise<Response | undefined> {
  const node = FLEET.nodes.find((n) => n.id === id); if (!node) return json({ error: "unknown machine" }, 404);
  if (!sameOrigin(req)) return json({ error: "bad origin" }, 403);
  if (/^\/api\/shelf(\/|$)/.test(inner)) return shelfFrom(req, node, inner, url.search);
  if (inner === "/api/report-file") return shelfFrom(req, node, inner, reportFileQuery(url));
  const target = node.url + inner + url.search;
  if (inner.startsWith("/ws/")) {
    if (server.upgrade(req, { data: { kind: "proxy", target: target.replace(/^http/, "ws"), queue: [], who: auth.who, peer: authPeer(req, ip) } })) return;
    return new Response("upgrade failed", { status: 400 });
  }
  try {
    const sent = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
    const r = await fetch(target, { method: req.method, redirect: "manual", signal: AbortSignal.timeout(60_000),
      headers: { "content-type": req.headers.get("content-type") || "application/json" },
      body: sent });
    if (inner === "/api/send" && sent && r.ok) { try { const b = JSON.parse(new TextDecoder().decode(sent)); userSaid(id, String(b.target || ""), String(b.text || "")); } catch {} }
    const keep = ["content-security-policy", "x-content-type-options"].flatMap((h) => (r.headers.get(h) ? [[h, r.headers.get(h)!]] : []));
    return new Response(await r.arrayBuffer(), { status: r.status, headers: { "content-type": r.headers.get("content-type") || "application/json", "cache-control": "no-store", ...Object.fromEntries(keep) } });
  } catch (e: any) { const raw = String(e?.message || e).slice(0, 200); return json({ error: `${node.label} is unreachable (${raw})`, unreachable: { label: node.label, raw } }, 502); }      // the page makes a sentence of the second (api in app.js)
}

// ───────────────────────────── the shelf: files a session shows for some hours (lib/shelf.ts) ─────────────────────────────
// Kept on the machine where they were made. A program on that machine hands the bytes over (`qd show`); the page reads them, from another machine through
// shelfFrom, which takes nothing but these files and sends them with our own headers, not with that machine's.
const shelf = new Shelf(join(DATA_DIR, "shelf"), Date.now, testDisk());
/** For tests, which must not depend on how full the disk is they run on: "<free>:<total>" in bytes. */
function testDisk() { const m = /^(\d+):(\d+)$/.exec(process.env.QUARTERDECK_TEST_DISK || ""); return m ? () => ({ free: Number(m[1]), total: Number(m[2]) }) : undefined; }
const SHELF_BOX = shelfBox(process.env.QUARTERDECK_BOX || boxPath(PORT));
const sweepShelf = () => { try { const n = shelf.sweep(); if (n) console.log(`[shelf] removed ${n}`); } catch (e: any) { console.warn(`[shelf] not tidied: ${e?.code || "the folder is not ours alone"}`); } };
if (existsSync(shelf.dir)) sweepShelf(); setInterval(() => { if (existsSync(shelf.dir)) sweepShelf(); }, paced(5 * 60_000));
/** What went wrong, for the caller; the text of a file system error names a path, so only its code is passed on. */
const shelfWhy = (e: any) => (e instanceof Refused ? { why: e.message, status: e.status } : { why: `It could not be done (${e?.code || "unknown error"}).`, status: 500 });
/** Whose conversation a file is shown in: of the Codex session with this id, or of the one that started it, if its record names one. Its own record says so, not the caller. */
function shelfOfCodex(id: string): { session: string; where: "here" | "parent" | "alone" } {
  const at = codexFile(id) && codexById.get(id); if (!at) throw new Refused("Quarterdeck knows no Codex session with the id this command was run with.", 404);
  let top = at; for (let i = 0; i < 8 && top.meta.parent; i++) { const up = codexFile(top.meta.parent) && codexById.get(top.meta.parent); if (!up) break; top = up; }
  return top.meta.mine ? { session: top.meta.id, where: top === at ? "here" : "parent" } : { session: id, where: "alone" };
}
/** …of the command at the other end of this connection: the agent nearest above it in the process tree decides, not what it says about itself (lib/shelfcaller.ts). */
async function shelfCaller(pid: number, port: number, codex: string): Promise<ReturnType<typeof shelfOfCodex>> {
  const no = (why: string) => new Refused(`It cannot be told for certain which session runs this command: ${why}. Nothing was kept.`, 409);
  if (!(await isPeer(pid, port, run))) throw no("the process could not be found"); const r = await run(PS, { timeoutMs: 5000 }), a = r.code === 0 ? nearestAgent(pid, procsOf(r.out)) : null;
  if (!a) throw no("neither Claude Code nor Codex is running it"); if (a.agent === "codex") return shelfOfCodex(codex);
  const s = claudeSession(a.pid, PROFILES.map((p) => p.dir)); if (!s || !findSessionFile(s)) throw no("Claude Code has not written down in which session it is"); return { session: s, where: "here" };
}
async function shelfKeep(o: { name: string; hours?: unknown; size: number }, { session, where }: ReturnType<typeof shelfOfCodex>, read: () => Promise<Uint8Array>): Promise<string> {
  const x = await shelf.put({ ...o, session }, read); console.log(`[shelf] kept ${x.id} ${x.kind} ${x.size} bytes`);
  const card = !shelf.of(session).some((y) => y.id === x.id) ? "It is kept, but no card could be put on record: give the user the link." : where === "here" ? "A card with \"Open\" appears in this conversation." : where === "parent" ? "A card with \"Open\" appears in the conversation of the session that started this one, not here."
    : "Its card appears in this session only, and Quarterdeck does not list this session: the user will not come across it. Have the session the user talks to show the file instead.";
  return `Shown: ${x.name}, until ${new Date(x.until).toLocaleString("sv").slice(0, 16)}. ${card}\nLink: /api/shelf/${x.id}\nTo take it back before that: qd unshow ${x.id} ${x.key}`;
}
function shelfBack(id: string, key: string | null): string { const g = shelf.takeBack(id, key); console.log(`[shelf] taken back ${g.id} ${g.kind} ${g.size} bytes`); return "Taken back: it cannot be opened any more. What was saved from it on a device stays there."; }
async function shelfApi(req: Request, url: URL, who: string, port: number): Promise<Response> {
  const m = /^\/api\/shelf(?:\/([0-9a-f]{32})(\/info|\/back)?)?$/.exec(url.pathname), q = (k: string) => url.searchParams.get(k) || ""; if (!m) return json({ error: "no such file" }, 404);
  if (m[1] && ((req.method === "GET" && m[2] !== "/back") || (req.method === "POST" && m[2] === "/back"))) {
    const r = shelf.find(m[1]), session = r && ("snap" in r ? r.snap : r.gone).session; if (!r || (m[2] && session !== q("session"))) return json({ error: "no such file" }, 404);       // the card stands in the conversation it belongs to and in no other
    if (m[2] === "/back") {                                      // the user, on the card: from our own page, here or through the hub. A browser says where a request comes from; a command has the key
      if (!req.headers.get("origin")) return json({ error: "only from the page" }, 403);
      try { return json({ text: shelfBack(m[1], null) }); } catch (e) { const { why, status } = shelfWhy(e); return json({ error: why }, status); }
    }
    if (m[2]) return json("snap" in r ? { name: r.snap.name, kind: r.snap.kind, size: r.snap.size, left: r.snap.until - Date.now() } : { gone: r.gone.why, size: r.gone.size });
    if ("gone" in r) return json({ error: r.gone.why, gone: r.gone.why }, 410);
    try { return new Response(r.bytes() as any, { headers: shelfHeaders(r.snap.kind, r.snap.name, r.snap.size) }); } catch { return json({ error: "no such file" }, 404); }
  }
  if (!((req.method === "POST" && !m[1]) || (req.method === "DELETE" && m[1] && !m[2]))) return json({ error: "not possible" }, 405);
  if (who !== "local") return json({ error: "only from this machine" }, 403);
  try {
    if (m[1]) return json({ text: shelfBack(m[1], req.headers.get("x-shelf-key") || "") }); const whose = await shelfCaller(Number(q("pid")), port, q("codex"));
    const size = req.headers.get("content-length"); return json({ text: await shelfKeep({ name: q("name"), hours: q("hours"), size: size === null ? NaN : Number(size) }, whose, () => readUpTo(req.body, FILE_MAX)) });
  } catch (e) { const { why, status } = shelfWhy(e); return json({ error: why }, status); }
}
const shelfWaiting: (() => void)[] = []; let shelfComing = 0;
/** A file of another machine's shelf, or one that a report there names, for the page. Reading, and the user taking one back; four at a time, the others wait their turn, each as large as a snapshot can be and no larger. */
async function shelfFrom(req: Request, node: NodeConf, inner: string, search: string): Promise<Response> {
  const back = req.method === "POST"; if (!(back ? /^\/api\/shelf\/[0-9a-f]{32}\/back$/ : req.method === "GET" ? /^\/api\/(shelf\/[0-9a-f]{32}(\/info)?|report-file)$/ : /^$/).test(inner)) return json({ error: "not possible" }, 405); if (back && !req.headers.get("origin")) return json({ error: "only from the page" }, 403);
  if (shelfComing < 4) shelfComing++; else if (shelfWaiting.length < 200) await new Promise<void>((go) => shelfWaiting.push(go)); else return json({ error: "too many files at once, try again" }, 503);      // who waited takes over the place of who left
  const stop = new AbortController(); let timer = setTimeout(() => stop.abort(new Error("timeout")), 15_000);
  try {
    const r = await fetch(node.url + inner + search, { redirect: "manual", signal: stop.signal, ...(back ? { method: "POST", headers: { origin: new URL(node.url).origin } } : {}) }); clearTimeout(timer); timer = setTimeout(() => stop.abort(new Error("timeout")), 120_000);
    if (back || inner.endsWith("/info") || r.status !== 200) { const d = JSON.parse(new TextDecoder().decode(await readUpTo(r.body, 4096)) || "{}"); return json(d, [200, 404, 410, 413, 415].includes(r.status) ? r.status : 502); }
    const b = await readUpTo(r.body, FILE_MAX), said = r.headers.get("content-length"), h = relayedHeaders(r.headers, b.length); if (!h || !isSent(h["content-type"]!, b, inner === "/api/report-file") || (said && Number(said) !== b.length)) return json({ error: `${node.label} did not send it whole, or not as a file that is shown` }, 502);
    return new Response(b as any, { headers: h });
  } catch (e: any) { if (e instanceof Refused || e instanceof SyntaxError) return json({ error: `${node.label} did not send a file that is shown` }, 502); const raw = String(e?.message || e).slice(0, 200); return json({ error: `${node.label} is unreachable (${raw})`, unreachable: { label: node.label, raw } }, 502); }
  finally { clearTimeout(timer); const next = shelfWaiting.shift(); if (next) next(); else shelfComing--; }
}
// A Codex session without network (lib/shelfbox.ts). What lies there is carried out one after the other, in the name of a Codex session only.
let shelfTaking = false;
const shelfTake = async () => {
  if (shelfTaking || !existsSync(CODEX_DIR)) return; shelfTaking = true;
  try {
    for (let x; (x = takeHanded(SHELF_BOX)); ) {
      const h = x.handed; let text: string;
      try { if (!h) throw new Refused("This is not a file to be shown, or it is too large."); text = h.op === "unshow" ? shelfBack(h.id, h.key) : await shelfKeep({ name: h.name, hours: h.hours, size: h.bytes.length }, shelfOfCodex(h.session), async () => h.bytes); }
      catch (e) { text = `NOT done: ${shelfWhy(e).why}`; }
      putAnswer(SHELF_BOX, x.id, text);
    }
  } catch (e: any) { console.warn(`[shelf] hand-over: ${e?.code || "failed"}`); } finally { shelfTaking = false; }
};
setInterval(shelfTake, 500);

// ───────────────────────────── this machine: build + health ─────────────────────────────
const health = startHealth(run, CLAUDE_BIN, HOME);
// "diskWarnPct" in config.json (default 10): below this much free space the page warns and a daily push goes out.
const DISK_WARN_PCT = Number(CONFIG.diskWarnPct ?? 10);
const machineInfo = () => { const h = health(); return { node: FLEET.self, qd: `${QD} --box "${BOX}"`, codex: codexInfo(), ...(SELF?.cwd && selfLast ? { selfCheck: { at: selfLast.at, ok: selfLast.ok, failed: selfLast.failed } } : {}), quarterdeck: { version: APP_VERSION, build: BUILD, protocol: PROTOCOL, startedAt: STARTED_AT },
  health: h && h.disk ? { ...h, disk: { ...h.disk, low: h.disk.freePct < DISK_WARN_PCT } } : h }; };
// ───────────────────────────── weekly self-check ─────────────────────────────
// Claude Code and Codex change their screens and files with every release, and what Quarterdeck reads off them breaks
// quietly. With "selfCheck": { "cwd": "<a trusted empty folder>", "day": 1, "hour": 4, "codex": false } in the config,
// scripts/selfcheck.ts runs once a week against this server (a throw-away Haiku session: question → answer → message →
// close), and a failure is pushed and shown on the dashboard. POST /api/selfcheck runs it now.
const SELF: { cwd?: string; day?: number; hour?: number; codex?: boolean } | null = CONFIG.selfCheck && typeof CONFIG.selfCheck === "object" ? CONFIG.selfCheck : null;
let selfLast: { at: string; ok: boolean; failed: string[]; version?: string; results?: unknown[]; error?: string } | null = confRead("selfcheck.json", null);
let selfBusy = false;
async function runSelfCheck(push: boolean) {
  if (selfBusy) return selfLast; if (!SELF?.cwd) return null;
  selfBusy = true;
  try {
    const cwd = SELF.cwd.replace(/^~/, HOME);
    const r = await run([process.execPath, join(import.meta.dir, "scripts", "selfcheck.ts"), "--json", "--url", `http://127.0.0.1:${PORT}`, "--cwd", cwd, ...(SELF.codex ? ["--codex"] : [])], { timeoutMs: 15 * 60_000 });
    let res: any = null; try { res = JSON.parse(r.out.trim().split("\n").pop() || ""); } catch {}
    selfLast = res || { at: new Date().toISOString(), ok: false, failed: ["the check itself did not run"], error: (r.err || r.out).trim().slice(-300) };
    confWrite("selfcheck.json", selfLast);
    console.log(`[selfcheck] ${selfLast!.ok ? "ok" : "FAILED: " + selfLast!.failed.join("; ")}`);
    if (push && !selfLast!.ok) sendAll({ title: tr("⚠ Quarterdeck self-check: {n} failed", { n: selfLast!.failed.length }), body: selfLast!.failed.join(" · ").slice(0, 200), url: "/", tag: "selfcheck" });
    return selfLast;
  } finally { selfBusy = false; }
}
if (SELF?.cwd) setInterval(() => {
  const now = new Date(), day = SELF.day ?? 1, hour = SELF.hour ?? 4;
  if (now.getDay() !== day || now.getHours() < hour) return;
  if (selfLast && new Date(selfLast.at).toDateString() === now.toDateString()) return;
  runSelfCheck(true).catch((e) => console.warn(`[selfcheck] ${e?.message || e}`));
}, 10 * 60_000);

// Push once a day per problem: disk almost full, an account logged out or its login about to expire.
const alerted = new Map<string, number>();
function healthAlerts() {
  const machines = [{ id: "", label: FLEET.self.label, m: machineInfo() as any, accounts: accounts.peek() as any[] },
    ...FLEET.nodes.filter((n) => nodeState.get(n.id)?.online).map((n) => { const d = nodeState.get(n.id)!.data || {}; return { id: n.id, label: n.label, m: d.machine, accounts: d.accounts || [] }; })];
  const say = (key: string, title: string, body: string) => {
    if (Date.now() - (alerted.get(key) || 0) < 24 * 3600_000) return; alerted.set(key, Date.now());
    sendAll({ title, body, url: "/", tag: key });
  };
  for (const x of machines) {
    const disk = x.m?.health?.disk;
    if (disk?.low) say(`disk:${x.id}`, tr("⚠ {m}: disk almost full", { m: x.label }), tr("{p}% free ({f} GB of {t} GB)", { p: disk.freePct, f: disk.freeGB, t: disk.totalGB }));
    for (const a of x.accounts) {
      const left = a.loginExpiresAt ? (Date.parse(a.loginExpiresAt) - Date.now()) / 86400_000 : Infinity;
      if (!a.loggedIn) say(`login:${x.id}:${a.id}`, tr("⚠ {m}: Claude account {a} is logged out", { m: x.label, a: a.email || a.id }), tr("background sessions on this account can't run until you log in again"));
      else if (left < 0) say(`login:${x.id}:${a.id}`, tr("⚠ {m}: Claude login has expired", { m: x.label }), tr("{a}: run `claude auth login` on {m}", { a: `${a.email || a.id}${a.isDefault ? "" : ` (${a.id})`}`, m: x.label }));
      else if (left < 3) say(`login:${x.id}:${a.id}`, left < 1 ? tr("⚠ {m}: Claude login expires today", { m: x.label }) : tr("⚠ {m}: Claude login expires in {n} days", { m: x.label, n: Math.ceil(left) }), tr("{a}: run `claude auth login` on {m}", { a: a.email || a.id, m: x.label }));
    }
  }
}
setInterval(healthAlerts, 5 * 60_000); setTimeout(healthAlerts, 60_000); // after the first node polls and health samples

// ───────────────────────────── other agents (Codex, OpenCode, Gemini CLI, an interactive claude …) ─────────────────────────────
// Any agent running in a tmux session can be watched and driven in the Terminal view. What the terminal cannot tell
// us is WHEN it needs you or has finished — a quiet screen is not "done" (spinners, long tools). The agents know:
// each has hooks. `scripts/qd-notify` is called from such a hook and posts here; that becomes a push notification
// and a state on the tmux session. Local callers only; nothing is executed, the text is only shown.
type AgentEvent = { id: string; at: number; agent: string; event: "needs" | "done" | "info"; message: string; tmux: string; cwd: string; cleared?: boolean };
const agentEvents: AgentEvent[] = [];
let clientLogAt: number[] = [];
function agentNotify(f: Record<string, unknown>): AgentEvent | null {
  let raw: any = {}; try { raw = typeof f.raw === "string" && f.raw.trim().startsWith("{") ? JSON.parse(f.raw) : {}; } catch {}
  const str = (v: unknown, n: number) => String(v ?? "").replace(/[\x00-\x08\x0b-\x1f]/g, " ").trim().slice(0, n);
  // What the hook itself said (Claude Code passes JSON on stdin, Codex appends a JSON argument) fills in what the caller left out.
  let event = str(f.event, 12).toLowerCase(); let message = str(f.message, 500);
  const hook = str(raw.hook_event_name || raw.type, 40);
  if (!["needs", "done", "info"].includes(event)) event = /Notification|PermissionRequest|permission|approval/i.test(hook) ? "needs" : /Stop|complete|idle/i.test(hook) ? "done" : "info";
  if (!message) message = str(raw.message || raw["last-assistant-message"] || raw.last_assistant_message || "", 500);
  const e: AgentEvent = { id: Math.random().toString(36).slice(2, 10), at: Date.now(), agent: str(f.agent, 24) || "agent", event: event as AgentEvent["event"],
    message, tmux: /^[\w.@%+-]{1,64}$/.test(str(f.tmux, 64)) ? str(f.tmux, 64) : "", cwd: str(f.cwd || raw.cwd, 300) };
  // The same thing twice within seconds (Codex 0.159 runs its notify program twice per turn) is one event.
  const dup = agentEvents.find((x) => Date.now() - x.at < 5000 && x.tmux === e.tmux && x.event === e.event && x.agent === e.agent && (e.tmux || x.message === e.message));
  if (dup && !dup.message) dup.message = e.message;
  if (dup || agentEvents.filter((x) => Date.now() - x.at < 60_000).length >= 30) return null;   // a hook gone wild must not flood the phone
  for (const x of agentEvents) if (x.tmux === e.tmux && x.agent === e.agent) x.cleared = true;      // only the latest state of a session counts
  agentEvents.push(e); if (agentEvents.length > 60) agentEvents.shift();
  console.log(`[agent] ${e.agent} ${e.event}${e.tmux ? " tmux:" + e.tmux : ""}`);
  return e;
}
// You answered in that terminal → it no longer "needs you".
function agentCleared(key: string) { if (key.startsWith("tmux:")) for (const x of agentEvents) if (x.tmux === key.slice(5) && x.event === "needs") x.cleared = true; }
const agentOf = (tmux: string) => { const e = [...agentEvents].reverse().find((x) => x.tmux === tmux && Date.now() - x.at < 24 * 3600_000); return e ? { name: e.agent, event: e.cleared && e.event === "needs" ? "info" : e.event, at: e.at, message: e.message } : undefined; };
const seenAgentEvents = new Set<string>(); let agentBaseline = false;
function pushAgentEvents() {
  const all: { e: AgentEvent; node: NodeConf | null }[] = agentEvents.map((e) => ({ e, node: null }));
  for (const n of FLEET.nodes) { const ns = nodeState.get(n.id); if (ns?.online && Array.isArray(ns.data?.agentEvents)) for (const e of ns.data.agentEvents) all.push({ e, node: n }); }
  for (const { e, node } of all) {
    const key = `${node?.id || ""}:${e.id}`; if (seenAgentEvents.has(key)) continue; seenAgentEvents.add(key);
    if (!agentBaseline || Date.now() - e.at > 120_000 || e.event === "info") continue;       // what was there at startup, or is old, is not news
    if (e.event === "done" && notifyConf().notifyDone === false) continue;
    const ask = node ? !!nodeState.get(node.id)?.data?.tmux?.find((x: any) => x.name === e.tmux)?.ask : cxAsking.has(e.tmux);
    if (e.event === "needs" && listState("blocked", { kind: "tmux", name: e.tmux, node: node?.id || "", ask, agent: e }, waitsFor()) !== "blocked") continue;      // a finished thread's
    const hide = !!(notifyConf() as any).hideBody; const where = e.tmux || basename(e.cwd || "") || "terminal"; const at = node ? `[${node.label}] ` : "";
    sendAll({ title: hide ? (e.event === "needs" ? tr("⚑ A session needs you") : tr("✓ A session finished")) : `${e.event === "needs" ? "⚑" : "✓"} ${at}${e.agent} · ${where}`,
      body: hide ? "" : (e.message || (e.event === "needs" ? tr("needs your input") : tr("finished"))).slice(0, 300),
      url: e.tmux ? `/#/tmux/${encodeURIComponent(e.tmux)}${node ? "/" + node.id : ""}` : "/", tag: `agent:${key}` });
  }
  agentBaseline = true; if (seenAgentEvents.size > 2000) seenAgentEvents.clear();
}
setInterval(pushAgentEvents, 2000);

function beingWatched(j: Job, node: NodeConf | null): boolean {
  for (const ws of openSockets) {
    const d = ws.data; if (d.kind === "pty" || !d.visible) continue;
    if (!node && d.kind === "tail" && j.sessionId && basename(d.tail.path, ".jsonl") === j.sessionId) return true;
    if (node && d.kind === "proxy" && j.sessionId && d.target.startsWith(node.url.replace(/^http/, "ws") + "/ws/tail") && d.target.includes(`session=${j.sessionId}`)) return true;
  }
  return false;
}
let lastStates: Map<string, string> | null = null;
const seenNodes = new Set<string>(); // a node's first answer is a baseline, not a burst of notifications
// Notification preferences (kept by the machine that sends the pushes — the hub, for every machine):
//   sessions  "<node>:<job id>" → "needs" (only when it needs you) | "mute"; absent = everything
//   quiet     "22-7": no "finished" pushes between those hours (local time); "needs you" still comes through
// Plus a limit nobody has to set: one "finished" push per session per `doneGapMinutes` (config, default 15, 0 = off) —
// a session that works by itself for hours ends a turn every few minutes and used to buzz the phone each time.
type NotifyPrefs = { sessions: Record<string, "needs" | "mute">; quiet: string };
const notifyPrefs: NotifyPrefs = { sessions: {}, quiet: "", ...(confRead("notify_prefs.json", {}) || {}) };
const quietNow = () => {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(notifyPrefs.quiet || ""); if (!m) return false;
  const h = new Date().getHours(), a = +m[1], b = +m[2];
  return a <= b ? h >= a && h < b : h >= a || h < b;
};
const DONE_GAP_MS = Math.max(0, Number((notifyConf() as any).doneGapMinutes ?? 15)) * 60_000;
const lastDonePush = new Map<string, number>();
function heldDone(key: string): string {                       // "" = send it
  if (notifyPrefs.sessions[key]) return "session setting";
  if (quietNow()) return "quiet hours";
  if (DONE_GAP_MS && Date.now() - (lastDonePush.get(key) || 0) < DONE_GAP_MS) return "too soon after the last one";
  return "";
}
// Marks on sessions, shared by every device: pinned, handled, later (lib/marks.ts).
const marks: Marks = { pinned: {}, handled: {}, later: {}, replaced: {}, ...(confRead("marks.json", {}) || {}) };
let markedAt = 0;
/** When a session of another machine last did something, as that machine says. */
function nodeStamp(key: string): number {
  const [, node, cx, id] = /^([\w.-]+):(cx:)?(.+)$/.exec(key) || [], d = node ? nodeState.get(node)?.data : null; if (!d) return 0;
  if (cx) return Number(d.codex?.find((c: any) => c.id === id)?.mtime) || 0;
  const j = d.jobs?.find((x: any) => x.id === id); return j ? Math.max(Date.parse(j.updatedAt) || 0, j.activityAt || 0) : 0;
}
/** What decides whether something that waits still needs the user (listState in home.js), as the page has it: a project's threads name their machine as seen from here. */
const waitsFor = () => ({ marks, projects: [...pj.projects, ...FLEET.nodes.flatMap((n) => (nodeState.get(n.id)?.data?.projects || []).map((p: any) => ({ ...p, home: n.id, threads: (p.threads || []).map((t: any) => ({ ...t, node: t.node || n.id })) })))] });
/** Marked finished now; by the clock of the thread's machine where that is ahead, so that what it said before counts as before. */
const closeThread = (t: Thread) => { t.done = Math.max(Date.now(), nodeStamp(`${t.node}:${t.agent === "codex" ? `cx:${t.codexId}` : t.id}`)); };
/** Marks a thread finished, or says why not: where the lists would go on showing it as waiting (they ask listState, and so does this), it is not finished. */
function finishThread(t: Thread, snap: { jobs: any[] }): string {
  const j = jobOfThread(t, snap), was = t.done; closeThread(t);
  if (!j || listState(jobStateOf(j), j, waitsFor()) !== "blocked") return "";
  if (was) t.done = was; else delete t.done;
  return j.subagent && j.phase !== "waiting" ? tr("its turn is over, but a sub-agent it started still runs and the session shows as waiting: it may have a question open for the user. Try again when the sub-agent has ended") : tr("it waits at a question for the user");
}
function setMarks(b: any) { markedAt = Date.now(); applyMarks(marks, Array.isArray(b?.items) ? b.items : [b], markedAt); confWrite("marks.json", marks); return json(marks); }
// "Later" ends when the session goes on, also while no page is open to see it. Not right after a mark was set: the listings used
// here are up to a few seconds old and may still show the session at work before it began to ask.
setInterval(() => {
  if (!Object.keys(marks.later).length || Date.now() - markedAt < 6000) return;
  const busy = (node: string, jobs: any[]) => jobs.filter((j) => jobStateOf(j) === "working").map((j) => `${node}:${j.id}`);
  if (dropLater(marks, [...busy("", listJobs()), ...FLEET.nodes.flatMap((n) => busy(n.id, nodeState.get(n.id)?.data?.jobs || []))])) confWrite("marks.json", marks);
}, 2000);
// A handover happens on the machine of its session and is noted there; the page and the projects look here. Called by pollNode in the same step in which
// that machine's answer is stored, with nothing to wait for in between: no command may still find the old session in a project once the hub knows better.
function takeHandovers(node: string, theirs: any) {
  try {
    if (takeReplaced(marks, node, theirs)) confWrite("marks.json", marks);
    // A project's record lives here, its thread there: it follows its session. Asked of the marks every time, so that nothing is missed when one of the two could not be written.
    let moved = false; for (const p of pj.projects) for (const t of p.threads) { const by = t.agent === "claude" && t.node === node && t.id ? marks.replaced[`${node}:${t.id}`]?.by : ""; if (by) { console.log(`[handoff] ${node}/${t.id} → ${by}: thread ${t.name} of project ${p.name}`); threadMoved(p, t, by); moved = true; } }
    if (moved) pjSave();
  } catch (e: any) { console.warn(`[handoff] from ${node}: ${e?.message || e}`); }      // not a reason to call that machine offline
}
function setNotifyPrefs(b: any) {
  if (typeof b?.key === "string" && /^[\w-]{0,24}:[0-9a-f]{6,12}$/.test(b.key) && ["all", "needs", "mute"].includes(b.mode)) {
    if (b.mode === "all") delete notifyPrefs.sessions[b.key]; else notifyPrefs.sessions[b.key] = b.mode;
  }
  if (typeof b?.quiet === "string" && /^(\d{1,2}-\d{1,2})?$/.test(b.quiet)) notifyPrefs.quiet = b.quiet;
  confWrite("notify_prefs.json", notifyPrefs);
  return json(notifyPrefs);
}
let prefsPrunedAt = Date.now();
function watchJobs() {
  let local: Job[]; try { local = listJobs(); } catch { return; }
  // Every machine's sessions, keyed "<node>:<id>" (this machine = ""). An offline node keeps its last states,
  // so coming back does not re-announce what was already waiting.
  const all: { key: string; j: Job; node: NodeConf | null }[] = local.map((j) => ({ key: `:${j.id}`, j, node: null }));
  for (const n of FLEET.nodes) { const ns = nodeState.get(n.id); if (ns?.online && Array.isArray(ns.data?.jobs)) for (const j of ns.data.jobs) all.push({ key: `${n.id}:${j.id}`, j, node: n }); }
  // "held": it waits, but no longer for the user (a finished thread's old words, a question that was handled)
  const seen = lastStates ? waitsFor() : {}, now = new Map(all.map((x) => { const st = jobStateOf(x.j); return [x.key, st === "blocked" && listState(st, { ...x.j, node: x.node?.id || "" }, seen) !== st ? "held" : st]; }));
  if (lastStates) for (const [k, v] of lastStates) if (!now.has(k) && FLEET.nodes.some((n) => k.startsWith(`${n.id}:`) && !nodeState.get(n.id)?.online)) now.set(k, v);
  if (lastStates) for (const { key, j, node } of all) {
    if (node && !seenNodes.has(node.id)) continue;
    const st = now.get(key)!, prev = lastStates.get(key);
    const url = node ? `/#/job/${j.id}/${node.id}` : `/#/job/${j.id}`, at = node ? `[${node.label}] ` : "";
    if (st === prev) continue;
    if (st === "held") { if (prev !== "blocked") console.log(`[notify] held (dealt with) ⚑ ${at}${j.name}`); continue; }
    if (prev === "held" && st === "blocked" && waitsInWords(j)) continue;   // open again, or the mark taken back: the same old words are no news
    if (isSelfCheck(j.name)) continue;                         // the checks' throw-away sessions are nobody's news
    if (st === "done" && pj.projects.some((p) => (!node && p.coordinator?.id === j.id) || p.threads.some((t) => t.agent === "claude" && t.id === j.id && t.node === (node?.id || "")))) continue;
    // …and the same for a project that lives on another machine (its own server tells its coordinator; pjNodeWatch pushes when that one asks for the user)
    if (st === "done" && node && (nodeState.get(node.id)?.data?.projects || []).some((p: any) => p.coordinator?.id === j.id || (p.threads || []).some((t: any) => t.agent === "claude" && t.id === j.id && !t.node))) continue;
    // A plug-in may take over the notification for its own sessions (e.g. a private Q&A answer: no text on the lock screen).
    if (!node && plugins.some((pl) => { try { return pl.onSessionChange?.(j, st, prev, { url, key }) === true; } catch (e: any) { console.warn(`[plugin] ${pl.name}: ${e?.message || e}`); return false; } })) continue;
    const hide = !!notifyConf().hideBody; // optional lock-screen privacy for all sessions
    if (st === "blocked" && notifyPrefs.sessions[key] === "mute") console.log(`[notify] held (session setting) ⚑ ${at}${j.name}`);
    else if (st === "blocked") sendAll({ title: hide ? tr("⚑ A session needs you") : `⚑ ${at}${j.name}`, body: hide ? tr("needs your reply") : (textOf(j.needs) || j.detail || tr("needs your input")).slice(0, 300), url, tag: key });
    // "prev === undefined" normally means "was already there when this server started": no announcement. But a session
    // created after the start whose first turn ended between two checks is first seen as done — that one is news.
    else if (st === "done" && (prev !== undefined || Date.parse(j.createdAt) > STARTED_AT) && notifyConf().notifyDone !== false && !beingWatched(j, node) && heldDone(key)) console.log(`[notify] held (${heldDone(key)}) ✓ ${at}${j.name}`);
    else if (st === "done" && (prev !== undefined || Date.parse(j.createdAt) > STARTED_AT) && notifyConf().notifyDone !== false && !beingWatched(j, node) && (lastDonePush.set(key, Date.now()), true)) sendAll({ title: hide ? tr("✓ A session finished") : `✓ ${at}${j.name}`, body: hide ? tr("finished") : (textOf(j.output) || j.detail || tr("finished")).slice(0, 300), url, tag: key });
  }
  lastStates = now;
  if (Date.now() - prefsPrunedAt > 3600_000) {                 // settings of sessions that no longer exist
    prefsPrunedAt = Date.now(); let cut = false;
    for (const k of Object.keys(notifyPrefs.sessions)) if (!now.has(k)) { delete notifyPrefs.sessions[k]; cut = true; }
    if (cut) confWrite("notify_prefs.json", notifyPrefs);
    for (const k of lastDonePush.keys()) if (!now.has(k)) lastDonePush.delete(k);
  }
  for (const n of FLEET.nodes) if (nodeState.get(n.id)?.online) seenNodes.add(n.id);
}
setInterval(watchJobs, 2000); watchJobs(); // 2 s: short "active" phases of quick follow-up replies must not slip between checks



// ───────────────────────────── static ─────────────────────────────
const VENDOR: Record<string, string> = {
  "xterm.mjs": "@xterm/xterm/lib/xterm.mjs",
  "xterm.css": "@xterm/xterm/css/xterm.css",
  "addon-fit.mjs": "@xterm/addon-fit/lib/addon-fit.mjs",
  "addon-web-links.mjs": "@xterm/addon-web-links/lib/addon-web-links.mjs",
  "marked.mjs": "marked/lib/marked.esm.js",
  "purify.mjs": "dompurify/dist/purify.es.mjs",
};
const SEC_HEADERS = {
  "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'",
  "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
};
function staticFile(path: string): Response | null {
  const pf = path.match(/^\/plugins\/([\w-]{1,32})\.(js|css)$/); // a plug-in's browser files (paths it declared itself)
  if (pf) {
    const pl = plugins.find((x) => x.name === pf[1]); const f = pl && (pf[2] === "js" ? pl.ui : pl.css);
    return f && existsSync(f) ? new Response(Bun.file(f), { headers: { "content-type": pf[2] === "js" ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8", "cache-control": "no-cache", ...SEC_HEADERS } }) : null;
  }
  if (path.startsWith("/vendor/")) {
    const rel = VENDOR[path.slice(8)]; if (!rel) return null;
    return new Response(Bun.file(join(NM, rel)), { headers: { "cache-control": "max-age=86400", ...SEC_HEADERS } });
  }
  const name = path === "/" ? "index.html" : path.slice(1);
  if (name.includes("..") || name.includes("/")) return null;
  const f = join(PUBLIC, name);
  if (!existsSync(f)) return null;
  return new Response(Bun.file(f), { headers: { "cache-control": "no-cache", ...SEC_HEADERS } });
}

// ───────────────────────────── handing a session over to a fresh one ─────────────────────────────
// A session that has grown long is asked for a handoff note (lib/context.ts); when it has written it, a new session
// starts from that note in the same folder, with the same name, model and permission mode. In a coordinated project
// the new session takes the old one's place. The old session is left as it is, marked handled and as replaced (lib/marks.ts).
type Handoff = { state: "asking" | "starting" | "done" | "failed"; at: number; name: string; newId?: string; error?: string; stamp?: number };
const handoffs = new Map<string, Handoff>();
/** A thread goes on in another session: what was noted about the one before does not hold for it. */
function threadMoved(p: Project, t: Thread, id: string) { t.id = id; t.at = Date.now(); t.state = "starting"; t.said = ""; delete t.landed; delete t.refused; pjLandCache.delete(`${p.id}/${t.name}`); }
async function actHandoff(b: any) {
  const id = String(b.id || ""); const j = listJobs().find((x) => x.id === id); if (!j) return json({ error: "no such session on this machine" }, 404);
  const h = handoffs.get(id); if (h && (h.state === "asking" || h.state === "starting")) return json({ error: "a handover of this session is under way" }, 409);
  if (j.phase === "waiting") return json({ error: "it is waiting at a question — answer that first" }, 409);
  try { const r = await machine("", "/api/send", { target: `job:${id}`, text: HANDOFF_ASK }); if (r.stuck) return json({ error: "the request stayed in its input box" }, 502); } catch (e: any) { return json({ error: e?.message || String(e) }, 502); }
  handoffs.set(id, { state: "asking", at: Date.now(), name: j.name, stamp: j.activityAt || 0 }); console.log(`[handoff] ${id} (${j.name}): asked for its note`);
  return json({ ok: true });
}
async function handoffTick() {
  for (const [id, h] of handoffs) {
    if (h.state !== "asking") { if (Date.now() - h.at > 3600_000) handoffs.delete(id); continue; }
    const j = listJobs().find((x) => x.id === id);
    const fail = (why: string) => { h.state = "failed"; h.error = why; console.warn(`[handoff] ${id}: ${why}`); };
    if (!j) { fail("the session was closed before it wrote its note"); continue; }
    if (Date.now() - h.at > 30 * 60_000) { fail("no note after 30 minutes"); continue; }
    if (j.phase !== "idle" || (j.activityAt || 0) <= (h.stamp || 0) || Date.now() - (j.activityAt || 0) < 2500) continue;   // still writing, or has not begun
    const f = findSessionFile(j.sessionId); const note = f ? lastText(f) : "";
    if (!looksLikeNote(note)) { fail("its reply does not look like a handoff note — open it and see"); continue; }
    h.state = "starting";
    try {
      const prof = PROFILES.find((p) => p.id === j.profile) || PROFILES[0];
      const flags: string[] = (readJson(join(prof.dir, "jobs", id, "state.json")) || {}).respawnFlags || []; const flag = (k: string) => { const i = flags.indexOf(k); return i >= 0 ? String(flags[i + 1] || "") : ""; };
      const own = (t: Thread) => t.agent === "claude" && t.node === "" && t.id === id;      // a session on another machine can have the same id
      const p = pj.projects.find((x) => x.coordinator?.id === id || x.threads.some(own));
      const pt = p?.threads.find(own), threadCmd = p && pt ? qdOfThread(p, pt) : "";
      const extra = [j.wt ? `The earlier session worked in the git worktree ${j.wt.path} on branch ${j.wt.branch}. Work that is not merged or not committed is there, not in the folder you start in.` : "",
        p && p.coordinator?.id === id ? adoptPrompt(p, qdPrefix(p.id), nodeLabel) : p ? threadBrief(p, pt!.name, "Carry on from the handoff note below.", threadCmd).split("\nYour task:")[0] + "\n" + memoryReminder(threadCmd) : ""].filter(Boolean).join("\n\n");
      const r = await machine("", "/api/new", { cwd: j.wt?.origin || j.cwd, name: j.name, profile: j.profile, ...(flag("--model") ? { model: flag("--model") } : {}), ...(p && p.coordinator?.id !== id ? { permissionMode: pjMode(p.mode), trustFallback: true } : flag("--permission-mode") ? { permissionMode: flag("--permission-mode") } : {}), prompt: handoffPrompt(j.name, note, extra) });
      if (!r.id) throw new Error(String(r.out || "the new session did not start").slice(0, 300));
      h.newId = r.id; h.state = "done"; h.at = Date.now();
      if (p) { if (p.coordinator?.id === id) p.coordinator = { id: r.id, at: Date.now() }; const t = p.threads.find(own); if (t) threadMoved(p, t, r.id); pjSave(); }
      replaceMark(marks, "", id, r.id, Date.now()); confWrite("marks.json", marks);
      console.log(`[handoff] ${id} → ${r.id} (${j.name})${p ? ` in project ${p.name}` : ""}`);
    } catch (e: any) { fail(e?.message || String(e)); }
  }
}
setInterval(() => handoffTick().catch((e) => console.warn(`[handoff] ${e?.message || e}`)), 3000);

// ───────────────────────────── coordinated projects ─────────────────────────────
// A project with a coordinator: an ordinary Claude Code session on this machine that hands work to threads — Claude
// Code or Codex sessions on any machine of the fleet — with `scripts/qd`, and is told when they stop. Records live
// here on the hub (projects.json). See lib/projects.ts for the rules given to the coordinator and to threads.
//   limits      threads per project; round trips per hour (reports in + instructions out) — over it, the project pauses
//   questions   a thread's menu or permission prompt goes to the user as always; the coordinator is only told
//   landing     a Claude thread works on a branch of its own; merging it into the folder is the user's click (/api/land)
// `kept`: the memory of projects that were removed, by folder. To remove a project and create it again is the way out when its coordinator is gone.
// `heard`: what was answered to the requests of other machines, "<machine>/<id>", as long as they are still asked (relayAnswers).
const pj: { projects: Project[]; kept?: Record<string, Memory>; heard?: Record<string, string> } = { projects: [], ...(confRead("projects.json", {}) || {}) };
for (const p of pj.projects) memoryOf(p);                                   // notes from before there was a memory become entries of it
// With a full disk the old record stays, and what was to be saved is reported as not saved.
function pjSave() {
  replaceFile(join(CONF_DIR, "projects.json"), JSON.stringify(pj, null, 2));                                             // it may be a link into the user's own collection of settings
}
// The hourly limit is a guard against a project that spins (coordinator and thread answering each other without end), not a
// budget for honest work: four busy threads reach 40 reports and instructions in an hour easily. So it grows with the number
// of threads the project may have — 30 for each, at least 40 — unless config.json sets "projectTripsPerHour" for all projects.
const tripsMax = (p: Project) => (CONFIG.projectTripsPerHour != null ? Number(CONFIG.projectTripsPerHour) || 40 : Math.max(40, 30 * (p.maxThreads || MAX_THREADS_DEFAULT)));
const pjLimiter = new Map<string, Limiter>(), pjSteady = new Map<string, { sig: string; since: number; done?: boolean }>(), pjLandCache = new Map<string, { key: string; at: number; info: any }>();
const pjCoord = new Map<string, { stamp: string; text: string; state: string; said?: number }>();
let pjCodexLocal: any[] = [];
// "projectThreadModel" in config.json: the model of the Claude threads a coordinator starts, reviewers included; absent = the account's default.
const PJ_MODEL = String(CONFIG.projectThreadModel || "").trim();
const limiterOf = (p: Project) => { let l = pjLimiter.get(p.id); if (!l) pjLimiter.set(p.id, (l = new Limiter(tripsMax(p)))); l.max = tripsMax(p); return l; };
const nodeLabel = (n: string) => (n ? FLEET.nodes.find((x) => x.id === n)?.label || n : FLEET.self.label);
const nodeByName = (s: string) => { const k = String(s || "").toLowerCase(); if (!k || k === FLEET.self.label.toLowerCase() || k === FLEET.self.id?.toLowerCase?.()) return ""; return FLEET.nodes.find((n) => n.id.toLowerCase() === k || n.label.toLowerCase() === k)?.id ?? null; };
// One way to reach a machine's own API, this one included (loopback).
async function machine(node: string, path: string, body?: unknown): Promise<any> {
  const base = node ? FLEET.nodes.find((n) => n.id === node)?.url : `http://127.0.0.1:${PORT}`;
  if (!base) throw new Error(`unknown machine: ${node}`);
  if (path === "/api/send") body = { ...(body as object), by: "qd" };        // not the user's words: see userSaid
  const r = await fetch(base + path, body !== undefined ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) } : { signal: AbortSignal.timeout(20_000) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || d.out || `${nodeLabel(node)} answered ${r.status}`), { status: r.status, held: d.held, pasted: d.pasted, head: d.head });
  return d;
}
function pjSnapshot() {
  const jobs: any[] = listJobs().map((j) => ({ ...j, node: "" })), codex: any[] = pjCodexLocal.map((c) => ({ ...c, node: "" }));
  for (const n of FLEET.nodes) { const d = nodeState.get(n.id)?.data; if (!d) continue; for (const j of d.jobs || []) jobs.push({ ...j, node: n.id }); for (const c of d.codex || []) codex.push({ ...c, node: n.id }); }
  // terminals of Codex threads that show a question, as "<machine>/<tmux name>"
  const asks = new Set<string>([...cxAsking].map((n) => "/" + n));
  for (const n of FLEET.nodes) for (const x of nodeState.get(n.id)?.data?.tmux || []) if (x.ask) asks.add(`${n.id}/${x.name}`);
  return { jobs, codex, asks };
}
const jobOfThread = (t: Thread, snap: { jobs: any[] }) => (t.agent === "claude" ? snap.jobs.find((j) => j.node === t.node && j.id === t.id) : undefined);
const cxOfThread = (t: Thread, snap: { codex: any[]; asks?: Set<string> }) => {
  if (t.agent !== "codex") return undefined;
  const c = snap.codex.find((c) => c.node === t.node && (c.tmux === t.tmux || (t.codexId && c.id === t.codexId)));
  return t.tmux && snap.asks?.has(`${t.node}/${t.tmux}`) ? { ...(c || {}), asking: true } : c;   // also before Codex has a record (the trust question)
};
// The last things an agent said in a session, read from its record on this machine.
function lastSaid(file: string, codex = false, n = 2): Said[] {
  // a long report can be followed, or preceded, by much tool output: look further back until there are two, as the first may lack its beginning
  let out: Said[] = [];
  for (const bytes of [800_000, 8_000_000, 80_000_000]) { out = (codex ? codexSaid : claudeSaid)(readTail(file, bytes).split("\n")); if (out.length > 1 || statSync(file).size <= bytes) break; }
  return out.slice(-n);
}
const lastText = (file: string) => lastSaid(file, false, 1)[0]?.text || "";
/** Codex: tokens of the whole conversation, from the last count in its record. */
function codexTokens(file: string): number { const m = [...readTail(file, 400_000).matchAll(/"total_token_usage":\{[^}]*"total_tokens":(\d+)/g)].pop(); return m ? Number(m[1]) : 0; }
/** …of a thread, on whatever machine; null = it could not be asked. */
async function threadSaid(t: Thread, snap: { jobs: any[]; codex: any[] }): Promise<{ said: Said[]; tokens?: number } | null> {
  const j = jobOfThread(t, snap), c = cxOfThread(t, snap);
  const q = t.agent === "claude" ? (j?.sessionId ? `session=${j.sessionId}` : "") : c?.id ? `codex=${c.id}` : "";
  if (!q) return { said: [] };
  try { const d = await machine(t.node, `/api/last?${q}`); return { said: (d.texts || []).map((text: string, i: number) => ({ text, id: d.ids?.[i] })), tokens: d.tokens }; } catch { return null; }
}
/** What a thread is doing. A machine that cannot be reached says nothing about its threads: not that they work, and not that they are closed. */
const stateOf = (t: Thread, snap: ReturnType<typeof pjSnapshot>): ThreadState => (t.node && !nodeState.get(t.node)?.online ? "offline" : threadState(t, jobOfThread(t, snap), cxOfThread(t, snap) as any));
const threadLast = async (t: Thread, snap: { jobs: any[]; codex: any[] }) => ((await threadSaid(t, snap))?.said || []).map((x) => x.text);
function pjView() {
  const snap = pjSnapshot();
  return pj.projects.map((p) => {
    const cj = p.coordinator ? snap.jobs.find((j) => j.node === "" && j.id === p.coordinator!.id) : null;
    return { id: p.id, name: p.name, instructions: p.instructions, roots: p.roots, maxThreads: p.maxThreads, mode: pjMode(p.mode), use: pjUse(p, snap), dailyTokens: p.dailyTokens || 0, quotaStop: p.quotaStop || 0, quota: pjQuota.pct, checkMinutes: p.checkMinutes ?? CHECK_MINUTES_DEFAULT, paused: p.paused || "", notes: memoryOf(p).list.length, notesRev: memoryOf(p).rev, ...tidyShown(memoryOf(p)), reportLimit: reportLimitOf(p), unwritten: p.threads.flatMap((t) => (pjUnwritten.has(`${p.id}/${t.name}`) ? [{ thread: t.name, why: pjUnwritten.get(`${p.id}/${t.name}`)! }] : [])), undelivered: ledger.list(p.id).filter((r) => r.delivery.state === "failed").length, trips: limiterOf(p).count(), tripsMax: tripsMax(p),
      coordinator: p.coordinator ? { id: p.coordinator.id, state: !cj ? "gone" : jobStateOf(cj), last: pjCoord.get(p.id)?.text || "", said: pjCoord.get(p.id)?.said || 0 } : null,
      threads: p.threads.map((t) => { const j = jobOfThread(t, snap), c = cxOfThread(t, snap); const mine = pjLandCache.get(`${p.id}/${t.name}`)?.info;
        // files this thread's unmerged work shares with another thread's unmerged work: merging both will need care
        const overlap = mine?.ahead > 0 && mine.files?.length ? p.threads.filter((o) => o !== t && !o.done).map((o) => { const li = pjLandCache.get(`${p.id}/${o.name}`)?.info; if (!li?.ahead || li.root !== mine.root || o.node !== t.node) return null;
          const same = (li.files || []).filter((f: string) => mine.files.includes(f)); return same.length ? { with: o.name, n: same.length, files: same.slice(0, 3) } : null; }).filter(Boolean) : [];
        // `quiet`: seconds, but in whole minutes — a value that moves with every poll would defeat the "nothing changed" answer
        // `name` is the handle the coordinator uses and never changes; `title` is what the session is called now, when someone has renamed it
        const title = j && j.name && j.name !== t.name && j.name !== `${p.name} · ${t.name}` ? String(j.name).slice(0, 80) : "";
        return { name: t.name, title, report: pjLatest(p, t), agent: t.agent, node: t.node, id: t.id, tmux: t.tmux, codexId: c?.id || t.codexId, state: t.done ? "done" : stateOf(t, snap), done: t.done || 0, refused: t.refused || null, use: j?.use || null, overlap, since: t.since || 0, quiet: t.since && j?.activityAt ? Math.max(0, Math.floor((Date.now() - j.activityAt) / 60_000) * 60) : null, note: j ? String(textOf(j.needs) && j.needs !== "None" ? textOf(j.needs) : j.detail || "").slice(0, 160) : "", at: t.at,
          land: t.agent === "claude" ? pjLandCache.get(`${p.id}/${t.name}`)?.info || null : null }; }) };
  });
}
// Every 3 s: tell coordinators about threads that stopped, keep merge information fresh, notice a coordinator that asks for the user.
// Projects on other machines: their own server runs them; from here only one thing is done — the push when a coordinator asks for the user.
const pjNodeSaid = new Map<string, string>();
function pjNodeWatch() {
  for (const n of FLEET.nodes) for (const p of (nodeState.get(n.id)?.data?.projects || []) as any[]) {
    const key = `${n.id}/${p.id}`, text = String(p.coordinator?.last || ""), had = pjNodeSaid.get(key); pjNodeSaid.set(key, text);
    if (had !== undefined && text && text !== had && needsUser(text)) sendAll({ title: `⚑ [${n.label}] ${p.name}`, body: (text.split(/NEEDS YOU:\**/)[1] || text).trim().slice(0, 180), url: `/#/job/${p.coordinator.id}/${n.id}`, tag: `pj:${key}` });
  }
}
let pjBusy = false;
async function pjTick() {
  try { pjNodeWatch(); } catch {}
  if (pjBusy || !pj.projects.length) return; pjBusy = true;
  try {
    if (pj.projects.some((p) => p.threads.some((t) => t.agent === "codex" && t.node === ""))) { try { const tm = await listTmux(); await cxAskTick(tm.list.map((x) => x.name)); pjCodexLocal = listCodex(tm); } catch {} }
    const snap = pjSnapshot(); let dirty = false; await pjQuotaTick();
    for (const p of pj.projects) {
      const cj = p.coordinator ? snap.jobs.find((j) => j.node === "" && j.id === p.coordinator!.id) : null;
      // the coordinator's latest words (shown on the project page; a "NEEDS YOU:" in them is the only reason to push)
      if (cj) {
        const stamp = `${cj.updatedAt}|${cj.activityAt}`, had = pjCoord.get(p.id);
        if (cj.phase !== "working" && had?.stamp !== stamp) {
          const f = findSessionFile(cj.sessionId); const text = f ? lastText(f) : "";
          pjCoord.set(p.id, { stamp, text, state: jobStateOf(cj), said: cj.saidAt });
          if (had && text && text !== had.text && needsUser(text)) sendAll({ title: `⚑ ${p.name}`, body: (text.split(/NEEDS YOU:\**/)[1] || text).trim().slice(0, 180), url: `/#/job/${cj.id}`, tag: `pj:${p.id}` });
        }
      } else if (p.coordinator && Date.now() - p.coordinator.at > 90_000 && !p.paused) { p.paused = "the coordinator's session was closed"; dirty = true; }
      if (pjBudget(p, snap)) dirty = true;
      for (const t of p.threads) {
        if (stateOf(t, snap) === "offline") continue;           // nothing is known; what it was doing before stays noted
        const key = `${p.id}/${t.name}`, j = jobOfThread(t, snap), c = cxOfThread(t, snap);
        if (c?.id && !t.codexId) { t.codexId = c.id; dirty = true; }
        const st = threadState(t, j, c), was = t.state;
        // how long it has been at it, and a word to the coordinator when that gets long (once per period, never while paused)
        if (st === "working" && !t.since) { t.since = Date.now(); dirty = true; }
        else if (st !== "working" && st !== "starting" && (t.since || t.nudged)) { delete t.since; delete t.nudged; dirty = true; }
        const every = (p.checkMinutes ?? CHECK_MINUTES_DEFAULT) * 60_000;
        if (every > 0 && st === "working" && t.since && cj && !p.paused && Date.now() - Math.max(t.since, t.nudged || 0) >= every) {
          t.nudged = Date.now(); dirty = true;
          if (limiterOf(p).hit()) {
            const quiet = j?.activityAt ? Math.round((Date.now() - j.activityAt) / 60_000) : null;
            tellCoordinator(p, stillWorkingText(t.name, Math.round((Date.now() - t.since) / 60_000), quiet, j ? String(j.detail || "") : "", backgroundOnly(t, j)));
          }
        }
        if (t.done && ((st === "working" && !backgroundOnly(t, j)) || st === "asking")) { delete t.done; dirty = true; console.log(`[project] ${p.name}: ${t.name} is at work again — open`); }
        // merge information for a Claude thread that has a branch, refreshed when the session moves
        // — and every 20 s while there is something to merge: the user may merge it by hand, which moves nothing in the session
        // (also of a thread at work whose last merge was refused: that is over as soon as its branch moves)
        if (j?.wt && (st !== "working" || t.refused)) {
          const lk = `${j.updatedAt}|${j.activityAt}|${t.landed || ""}`, lc = pjLandCache.get(key);
          if (!lc || (lc.key !== lk && st !== "working") || (lc.info?.ahead > 0 && Date.now() - lc.at > paced(20_000))) { pjLandCache.set(key, { key: lk, at: Date.now(), info: lc?.info || null }); const from = Date.now(), id = t.id; machine(t.node, `/api/land?id=${id}`).then((info) => { if (t.id !== id) return; pjLandCache.set(key, { key: lk, at: Date.now(), info }); if (t.refused && from > t.refused.time && refusalOver(t.refused, info)) { delete t.refused; pjSave(); } }).catch(() => {}); }
        }
        // Something to report? Only what has stayed as it is for a while (settleMs), and only once per message.
        const sig = `${st}|${j?.activityAt ?? c?.mtime ?? 0}`, steady = pjSteady.get(key);
        if (st === "working" || st === "starting") { pjSteady.delete(key); if (was !== st) { t.state = st; dirty = true; } continue; }
        if (steady?.sig !== sig) { pjSteady.set(key, { sig, since: Date.now() }); continue; }
        if (steady.done || Date.now() - steady.since < paced(settleMs(t.agent, st))) continue;
        // Written down first, noted as dealt with after: whatever fails here is done again in the next round.
        const settled = (said?: string) => { steady.done = true; t.state = st; if (said !== undefined) t.said = said; dirty = true; };
        if (st !== "idle") { if (was === undefined || was === st || (was === "starting" && st === "gone") || st === "offline" || (await pjRecord(p, t, st, { text: "" }, snap))) settled(); continue; }
        const last = await threadSaid(t, snap); if (!last) continue;                                                              // could not be asked
        const msg = last.said[last.said.length - 1], mark = msgMark(msg), told = ledger.list(p.id).findLast((r) => r.thread === t.name && r.state === "idle")?.msg;
        // a thread that has never been looked at (taken in, or from before there were records) and is at rest has nothing new to say
        if (t.said === undefined && (was === "idle" || was === undefined)) { settled(mark); continue; }
        if (!isNews(mark, t.said) || !isNews(mark, told)) { settled(t.said ?? ""); continue; }
        if (await pjRecord(p, t, st, msg, snap, last.tokens)) settled(mark);
      }
    }
    if (dirty) pjSave();
  } catch (e: any) { console.warn(`[project] ${e?.message || e}`); } finally { pjBusy = false; }
}
setInterval(pjTick, paced(3000));

// ── reports: written down in full first, then delivered (lib/reports.ts)
const ledger = new Ledger(join(DATA_DIR, "reports"));
const reportLimitOf = (p: Project) => Math.max(1000, Math.min(200_000, Math.round(Number(p.reportLimit || CONFIG.projectReportLimit) || REPORT_LIMIT_DEFAULT)));
const pjReport = (url: URL) => { const p = pj.projects.find((x) => x.id === url.searchParams.get("project")); return p ? ledger.get(p.id, Number(url.searchParams.get("n"))) : undefined; };
/** Where its files can be: the thread's working copy, else the project folder. */
const reportDirs = (r: Report) => { const all = [r.dir || "", r.root || ""].filter(Boolean), no = all.findIndex(tccProtected); return no < 0 ? all : all.slice(0, no); };      // (where the first must not be looked at, the second is no answer either)
/** What a request for such a file may say to another machine: which report, and which of its files. */
const reportFileQuery = (url: URL) => "?" + ["project", "n", "file"].map((k) => `${k}=${encodeURIComponent((url.searchParams.get(k) || "").slice(0, 40))}`).join("&");
/** A thread's latest report as the project listing carries it: what the user has to know without the coordinator repeating it. */
function pjLatest(p: Project, t: Thread) {
  const r = ledger.latest(p.id, t.name, "idle"); if (!r) return null;
  return { n: r.n, at: r.at, ...(r.said ? { said: r.said } : {}), result: r.block?.result || "", needs: r.block?.needs || [], unverified: r.block?.unverified || [], delivery: r.delivery.state, ...(r.review ? { review: r.review } : {}) };
}
/** What the user wrote to a thread from the page, kept for that thread's next report. `node`: the machine the message went to. */
function userSaid(node: string, target: string, text: string) {
  const key = normKey(target); if (!text.trim() || /^\/[\w:-]+(\s|$)/.test(text.trim())) return;      // a slash command is for the program, not for the agent
  for (const p of pj.projects) for (const t of p.threads) if (t.node === node && ((t.agent === "claude" && t.id && key === `job:${t.id}`) || (t.agent === "codex" && t.tmux && key === `tmux:${t.tmux}`))) { t.user = [...(t.user || []), text.trim()].slice(-20); pjSave(); }
}
// What is different in a folder that is a git repository: every file git does not have as it is there, with a mark that changes when the file
// does; and, since a commit, the files committed after it. Paths are relative to the folder.
async function folderChanges(dir: string, since = ""): Promise<{ head: string; files: Record<string, string>; committed: string[] } | null> {
  if (!projectDirOk(dir)) return null; const g = (...a: string[]) => run(["git", "-C", dir, ...a], { timeoutMs: 15000 });
  const pre = await g("rev-parse", "--show-prefix"); if (pre.code !== 0) return null; const prefix = pre.out.replace(/\n$/, ""), inside = (f: string) => (f.startsWith(prefix) ? [f.slice(prefix.length)] : []);
  const st = await g("status", "--porcelain", "-z", "--untracked-files=all", "--", "."); if (st.code !== 0) return null;
  const files: Record<string, string> = {}; for (const [f, code] of [...statusFiles(st.out)].slice(0, 3000)) for (const rel of inside(f)) { let m = ""; try { const s = statSync(join(dir, rel)); m = `${Math.round(s.mtimeMs)}.${s.size}`; } catch {} files[rel] = `${code} ${m}`; }
  const head = (await g("rev-parse", "-q", "--verify", "HEAD")).out.trim(); let committed: string[] = [];
  if (/^[0-9a-f]{40,64}$/.test(since) && head && since !== head) { const d = await g("diff", "--name-only", "-z", "--diff-filter=d", since, head, "--", "."); if (d.code === 0) committed = d.out.split("\0").filter(Boolean).flatMap(inside); }
  return { head, files, committed };
}
const seenFile = (p: Project, t: Thread) => join(DATA_DIR, "reports", p.id, `files-${t.name}.json`);
/** What changed in the folder since the thread's previous report or, before the first one, since it was started; `keep` makes how it looks now the next starting point. */
async function folderMark(p: Project, t: Thread, dir: string): Promise<{ files: string[]; keep: () => void }> {
  const before = readJson(seenFile(p, t)); let now: any; try { now = await machine(t.node, `/api/folder-changes?dir=${encodeURIComponent(dir)}${before?.head ? "&since=" + before.head : ""}`); } catch { return { files: [], keep() {} }; }
  const keep = () => { mkdirSync(dirname(seenFile(p, t)), { recursive: true, mode: 0o700 }); writeFileSync(seenFile(p, t), JSON.stringify({ head: now.head, files: now.files }), { mode: 0o600 }); };
  return { files: before ? [...new Set([...(now.committed || []), ...changedSince(before.files, now.files)])] : [], keep };
}
async function pjRecord(p: Project, t: Thread, st: "idle" | "asking" | "gone", msg: Said, snap: { jobs: any[]; codex: any[] }, tokens?: number): Promise<boolean> {
  // being handed over, here or on its machine ("done": the session that takes over is not its session here yet): the note is no report of its work, so what it has added counts on
  const moving = t.agent === "claude" && ["asking", "starting", "done"].includes((t.node ? nodeState.get(t.node)?.data?.handoffs : Object.fromEntries(handoffs))?.[t.id || ""]?.state);
  let keep = () => {}; const j = jobOfThread(t, snap), root = (p.roots.find((r) => r.node === t.node) || p.roots[0]).cwd; let more: Partial<Report> = { files: [] };
  if (st === "idle") {
    const land: any = t.agent === "claude" && j?.wt ? await machine(t.node, `/api/land?id=${t.id}`).catch(() => null) : null;
    if (land) more = { branch: land.branch, head: land.head, stat: land.stat, dir: j.wt.path, root: land.root, files: [...new Set<string>([...(land.kept || land.files || []), ...(land.work || [])])] };
    else { const f = await folderMark(p, t, root); keep = f.keep; more = { dir: root, root, files: f.files }; }
    const use = { ...(j?.use ? { today: j.use.d, week: j.use.w } : {}), ...(j?.ctx?.used ? { context: j.ctx.used } : {}), ...(tokens ? { total: tokens } : {}) }; if (Object.keys(use).length) more.use = use;
  }
  // Where the files are is written down as the real place: should a folder become a link to another one later, its files are not taken for these.
  if (!t.node) { const real = (d?: string) => { if (!d || tccProtected(d)) return d; try { return realpathSync(d); } catch { return d; } }; more = { ...more, ...(more.dir ? { dir: real(more.dir) } : {}), ...(more.root ? { root: real(more.root) } : {}) }; }
  const b = st === "idle" ? parseBlock(msg.text) : null, review = st === "idle" && /^review-/.test(t.name) ? parseReview(msg.text) : null;
  let r: Report; try { r = ledger.add({ project: p.id, thread: t.name, agent: t.agent, node: t.node, at: Date.now(), state: st, text: msg.text, msg: msgMark(msg), ...(st === "idle" && j?.saidAt ? { said: j.saidAt } : {}), ...(st === "asking" && j ? { needs: textOf(j.needs) } : {}), files: [], ...more, ...(t.user?.length ? { user: t.user } : {}), block: b ? { result: b.result, needs: b.needs, unverified: b.unverified } : null, ...(st !== "asking" && !moving ? { noted: (t.noted || []).filter((n) => memoryOf(p).list.some((e) => e.n === n)).length } : {}), ...(review ? { review } : {}) }); }
  catch (e: any) {
    const why = String(e?.message || e).slice(0, 200), key = `${p.id}/${t.name}`; if (!pjUnwritten.has(key)) sendAll({ title: `⚠ ${p.name}`, body: tr("The report of {name} could not be saved ({why}). It is tried again.", { name: t.name, why }), url: "/", tag: `pjwrite:${p.id}` });
    pjUnwritten.set(key, why); console.warn(`[project] ${p.name}: the report of ${t.name} could not be written down: ${why}`); return false;
  }
  pjUnwritten.delete(`${p.id}/${t.name}`); try { keep(); } catch (e: any) { console.warn(`[project] ${p.name}: ${e?.message || e}`); }
  delete t.user; if (st !== "asking" && !moving) delete t.noted; console.log(`[project] ${p.name}: report #${r.n} of ${t.name} (${st}) written down`); return true;
}
/** Reports that could not be written to disk, and why: tried again every round, and shown meanwhile. "<project>/<thread>" */
const pjUnwritten = new Map<string, string>();

// Delivery. A report goes to the coordinator as a message from another session, Claude Code's own way for one session to tell another
// something (lib/qd-post): read between two steps when the coordinator is at work, the start of a turn when it is not, never an answer to a
// menu. Where that does not work (an older Claude Code, a setting against it) it is typed into the coordinator's terminal, when that is clear.
const courier = { offUntil: 0 }, NO_MESSAGES = "messages between sessions do not work with this Claude Code";
async function peerSend(p: Project, cj: Job, text: string): Promise<string> {
  const prof = PROFILES.find((x) => x.id === cj.profile) || PROFILES[0], sid = agentsCache.peek().get(cj.id)?.sessionId || cj.sessionId; if (!UUIDISH.test(sid)) return "the coordinator's session has no id yet";
  const dir = join(DATA_DIR, "outbox"), file = join(dir, `${p.id}-${Date.now()}.txt`); mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(file, text, { mode: 0o600 });
  try {
    // It must never reach a model: the mod answers the command itself, and should the mod not be loaded, the line would be a prompt — so there is
    // no API to reach (a dead address), no tool but the one that carries the message, and no more time than it needs. None of the user's hooks run.
    // The mode is that of the project's threads, for which it speaks: a coordinator that never asks holds back messages from sessions that do.
    const r = await run([CLAUDE_BIN, "-p", `/qd-post ${sid} ${file}`, "-n", "Quarterdeck", "--plugin-dir", join(import.meta.dir, "lib", "qd-post"), "--setting-sources", "local", "--strict-mcp-config", "--tools", "SendMessage", "--permission-mode", pjMode(p.mode), "--output-format", "json", "--no-session-persistence"],
      { cwd: dir, timeoutMs: 15_000, env: { ...profileEnv(prof), ANTHROPIC_BASE_URL: "http://127.0.0.1:9", CLAUDE_CODE_MAX_RETRIES: "0" } });
    let said: any = null; try { said = JSON.parse((String(JSON.parse(r.out).result).match(/\{"isDelivered".*\}/s) || [])[0] || ""); } catch {}
    if (!said) { courier.offUntil = Date.now() + 3600_000; return NO_MESSAGES; }
    return said.isDelivered ? "" : String(said.reason || "refused").slice(0, 300);
  } finally { try { unlinkSync(file); } catch {} }
}
const UUIDISH = /^[0-9a-f-]{16,64}$/i;
/** What stands in the way at the coordinator: an open menu, or something written and not sent. */
type Screen = { menu: boolean; box: "empty" | "text" | "unknown" };
async function coordScreen(cj: Job): Promise<Screen> {
  if (cj.phase === "waiting") return { menu: true, box: "unknown" };
  const t = getPty(`job:${cj.id}`); if (!t) return { menu: false, box: "unknown" };       // cannot be seen, so nothing is typed there
  await t.ready; const l = t.lines(); return { menu: !!parseMenu(l) && inputBox(l) === null, box: boxState(t.cells()) };
}
/** Why nothing may be sent now ("" = go ahead); `typed`: it would be typed. */
const inTheWay = (s: Screen, typed: boolean) => (s.menu ? "a menu is open at the coordinator" : !typed || s.box === "empty" ? "" : s.box === "text" ? "something is written in the coordinator's input box and not sent" : "the coordinator's input box cannot be read");
/** Send a text to the coordinator, one way or the other. "" = on its way, "held" = not now, else what went wrong. */
async function coordSend(p: Project, cj: Job, text: string, preferTyped: boolean): Promise<{ via?: "message" | "typed"; held?: boolean; why?: string; refused?: string }> {
  const s = await coordScreen(cj); if (s.menu) return { held: true, why: inTheWay(s, false) };
  let why = Date.now() <= courier.offUntil ? NO_MESSAGES : "";                    // why it was not sent as a message
  if (!preferTyped && Date.now() > courier.offUntil) { why = await peerSend(p, cj, text); if (!why) return { via: "message" }; }
  if (inTheWay(s, true)) return { held: true, why: inTheWay(s, true), refused: why };
  // 409 with `held`: a question came up in between. Not a failure: later again — or, when the text is already in the box, look out for it as for one that was sent.
  const r = await machine("", "/api/send", { target: `job:${cj.id}`, text: text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ""), guard: true })   // no control characters: they would be keys
    .catch((e: any) => { if (e.status !== 409 || !e.held) throw e; return e.pasted ? { stuck: true } : { held: e.held }; });
  if (r.held) return { held: true, why: inTheWay({ menu: r.held === "menu", box: r.held }, true), refused: why };
  return r.stuck ? { via: "typed", why: "it stayed in the input box" } : { via: "typed", ...(why ? { why } : {}) };
}
/** Short notices (merged, still working): in memory, sent when the coordinator is clear, before the reports that wait. */
type Notice = { text: string; tries: number; blind?: number };
const pjNotices = new Map<string, Notice[]>();
const tellCoordinator = (p: Project, text: string) => { pjNotices.set(p.id, [...(pjNotices.get(p.id) || []), { text, tries: 0 }]); };
/** The reminder to tidy the project memory: a last line of what is sent anyway, never a message of its own. "" = not due, or on its way with another message that has not been seen yet. */
const tidyWith = (p: Project, by: Report | Notice) => {
  const m = memoryOf(p), n = pjTidySent.get(p.id), report = "delivery" in by, every = report && overBy(m) > 0;      // every: while not all entries fit into a starting text, whatever else is on its way
  const s = !every && ((n && n.by !== by) || ledger.open(p.id).some((x) => x !== by && x.delivery.tidy)) ? "" : tidyLine(m, qdPrefix(p.id), Date.now(), report); return s && `\n\n${s}`;
};
const tidyTold = (p: Project) => { memoryOf(p).told = Date.now(); try { pjSave(); console.log(`[project] ${p.name}: the coordinator has been reminded to tidy the project memory`); } catch (e: any) { console.warn(`[project] ${p.name}: ${e?.message || e}`); } };
/** The notice that was sent with the reminder, until that is seen in the coordinator's conversation (in the session `sid`, after `from`) or has had a minute to appear. */
const pjTidySent = new Map<string, { by: Notice; sid: string; from: number; until: number }>();
function tidySeen(p: Project) {
  const x = pjTidySent.get(p.id); if (!x) return; const f = findSessionFile(x.sid); let queued = false;
  try { if (f) for (const l of readRange(f, x.from, statSync(f).size).split("\n")) { const m = l.includes("[from Quarterdeck]") ? messageIn(l) : null; if (!m?.texts.some(hasTidyLine)) continue; if (m.how === "read") { pjTidySent.delete(p.id); return tidyTold(p); } queued = true; } } catch {}
  if (!queued && Date.now() > x.until && !pjNotices.get(p.id)?.includes(x.by)) pjTidySent.delete(p.id);
}
/** Is this report in the coordinator's own transcript, from where it ended when the report was sent? */
function reportSeen(cj: Job, r: Report): { how: "read" | "queued" | ""; tidy: boolean } {
  const f = findSessionFile(cj.sessionId), out: ReturnType<typeof reportSeen> = { how: "", tidy: false }; if (!f) return out;      // tidy: a copy that was read had the reminder
  try { const size = statSync(f).size, from = r.delivery.to === cj.id && (r.delivery.from || 0) <= size ? r.delivery.from || 0 : 0; for (const l of readRange(f, from, size).split("\n")) { const how = isReport(l, r); if (how === "read") { out.how = how; out.tidy ||= !!messageIn(l)?.texts.some(hasTidyLine); } else if (how) out.how ||= how; } } catch {}
  return out;
}
const pjDelivering = new Set<string>(), UNREADABLE = inTheWay({ menu: false, box: "unknown" }, true);
async function pjDeliver(p: Project) {
  tidySeen(p); const notices = pjNotices.get(p.id) || [];
  if (pjDelivering.has(p.id) || p.paused || !p.coordinator || !(notices.length || ledger.open(p.id).length)) return;
  const cj = listJobs().find((j) => j.id === p.coordinator!.id); if (!cj || cj.fresh) return; pjDelivering.add(p.id);
  try {
    while (notices.length) { const n = notices[0], tidy = tidyWith(p, n), f = findSessionFile(cj.sessionId); let from = 0; try { from = f ? statSync(f).size : 0; } catch {}
      const s = await coordSend(p, cj, n.text + tidy, n.tries > 0); if (tidy && s.via) pjTidySent.set(p.id, { by: n, sid: cj.sessionId, from, until: Date.now() + paced(60_000) });
      if (s.held) { if (s.refused) n.tries++; if (s.why === UNREADABLE) { n.blind ||= Date.now(); if (Date.now() - n.blind >= paced(BLIND_MS)) { notices.shift(); console.warn(`[project] ${p.name}: a notice was NOT delivered: ${s.why}`); continue; } } else delete n.blind; return; } if (s.via && !(s.via === "typed" && s.why === "it stayed in the input box")) { notices.shift(); console.log(`[project] ${p.name}: told the coordinator: ${n.text.slice(0, 80)}`); } else if (++n.tries >= 3) notices.shift(); else return; }
    const r = ledger.open(p.id)[0]; if (!r) return; const d = r.delivery;
    const found = d.state === "sent" ? reportSeen(cj, r) : null, seen = found?.how || "", typed = d.typed || d.tries > 0 || Date.now() <= courier.offUntil, why = seen === "read" ? "" : inTheWay(await coordScreen(cj), typed);
    if (why === UNREADABLE) d.blind ||= Date.now(); else delete d.blind;
    const step = deliveryStep(d, { now: Date.now(), seen, clear: !why, busy: cj.phase === "working" });
    if (step === "wait") { if (d.state === "waiting" && why && d.why !== why) { ledger.mark(r, { ...d, why }); console.log(`[project] ${p.name}: report #${r.n} held: ${why}`); } return; }
    if (step === "delivered") {
      ledger.mark(r, { state: "delivered", tries: d.tries, sentAt: d.sentAt, at: Date.now(), via: d.via, to: d.to, ...(d.why ? { why: d.why } : {}) }); console.log(`[project] ${p.name}: report #${r.n} of ${r.thread} delivered (${d.via})`); if (d.tidy && found?.tidy) tidyTold(p);
      if (!limiterOf(p).hit()) pjSpinning(p);
      const t = p.threads.find((x) => x.name === r.thread);
      // A reviewer has one thing to say: once its verdict has arrived, it is out of the way — unless it asks the user to decide something (a finished thread is not in the list), and if that is still the last thing it did. An old report
      // that arrives late says nothing about a reviewer that was given more to do, or that has asked something since.
      const sn = pjSnapshot(), moved = t ? jobOfThread(t, sn)?.activityAt ?? cxOfThread(t, sn)?.mtime ?? 0 : 0;
      if (t && r.review && !r.block?.needs.length && /^review-/.test(t.name) && ledger.latest(p.id, t.name)?.n === r.n && stateOf(t, sn) === "idle" && t.state === "idle" && moved <= r.at) {
        closeThread(t); if (t.agent === "codex" && t.tmux) machine(t.node, "/api/codex/close", { tmux: t.tmux, id: t.codexId }).then(() => console.log(`[project] ${p.name}: closed the terminal of ${t.name} (${t.tmux})`)).catch(() => {});
      }
      pjSave(); return;
    }
    if (step === "failed") {
      const said = why || d.why || "it never appeared in the coordinator's conversation"; ledger.mark(r, { ...d, state: "failed", why: said }); console.warn(`[project] ${p.name}: report #${r.n} of ${r.thread} NOT delivered after ${d.tries} tries: ${said}`);
      sendAll({ title: `⚠ ${p.name}`, body: tr("The report of {name} did not reach the coordinator. Tell it to run: qd report {name}", { name: r.thread }), url: `/#/job/${cj.id}`, tag: `pjreport:${p.id}` }); return;
    }
    if (d.tries === 0 && !limiterOf(p).room()) { pjSpinning(p); pjSave(); return; }
    // "sent" is written down first: after a crash in between it is looked for before it is sent again
    const f = findSessionFile(cj.sessionId); let from = 0; try { from = f ? statSync(f).size : 0; } catch {}
    const before = { ...d }, again = d.tries > 0 && d.to === cj.id && d.first; if (again) from = d.from || 0;       // an earlier try may still arrive
    const tidy = tidyWith(p, r);
    { const { why: _, ...was } = d; ledger.mark(r, { ...was, ...(tidy ? { tidy: true as const } : {}), state: "sent", tries: d.tries + 1, sentAt: Date.now(), to: cj.id, from, first: again || Date.now() }); }
    let s: Awaited<ReturnType<typeof coordSend>>; try { s = await coordSend(p, cj, reportText(r, reportLimitOf(p), qdPrefix(p.id)) + tidy, typed); } catch (e: any) { s = { why: e?.message || String(e) }; }
    ledger.mark(r, s.held ? { ...before, why: s.why, ...(s.refused ? { typed: true } : {}) } : { ...r.delivery, via: s.via, sentAt: Date.now(), ...(s.why ? { why: s.why } : {}) });
  } finally { pjDelivering.delete(p.id); }
}
function pjSpinning(p: Project) {
  p.paused = `more than ${tripsMax(p)} round trips in an hour`; console.warn(`[project] ${p.name} paused: ${p.paused}`);
  sendAll({ title: `⚠ ${p.name}`, body: tr("Paused: too many round trips between the coordinator and its threads. Look at it, then resume."), url: "/", tag: `pj:${p.id}` });
}
setInterval(() => { for (const p of pj.projects) pjDeliver(p).catch((e) => console.warn(`[project] ${p.name}: delivery: ${e?.message || e}`)); }, paced(1500));
const QD = `"${process.execPath}" "${join(import.meta.dir, "scripts", "qd")}" --port ${PORT}`;
const qdPrefix = (id: string) => `${QD} -p ${id}`;

// ── project memory (lib/pjmemory.ts): the coordinator writes with the prefix above, a thread with this one
const BOX = process.env.QUARTERDECK_BOX || boxPath(PORT); let boxOn = existsSync(BOX);   // for a sandboxed thread (lib/qdbox.ts); made when the first Codex session starts
/** The command of a thread, for the machine it runs on. It carries the key of this one start (`--as name.key`): a name can be given again, also after a start that was reported as failed and was none. "" = the Quarterdeck there is too old to have one, or was never reached. */
function qdOfThread(p: Project, t: Thread): string {
  if (!t.key) { t.key = crypto.randomUUID().replace(/-/g, "").slice(0, 16); if (p.threads.includes(t)) pjSave(); }      // it must still be known after a restart
  const cmd = t.node ? nodeState.get(t.node)?.data?.machine?.qd : `${QD} --box "${BOX}"`; return typeof cmd === "string" && cmd ? `${cmd} -p ${p.id} --as ${t.name}.${t.key}` : "";
}
const pjStarting = new Map<string, Thread>();                  // "<project>/<name>": being started, so that it can write before its start is confirmed
/** Change the memory and save it. All in one go, nothing is awaited: two that write at the same moment come one after the other. `t`: the thread that
 *  speaks, null = the coordinator or, with `user`, the user. `heard`: the key of a request from another machine, saved in the same moment as what it did. */
function pjMemory(p: Project, t: Thread | null, argv: string[], heard = "", user = false): string {
  const before = structuredClone(memoryOf(p)), noted = t?.noted, r = memoryCommand(p.memory!, t && { name: t.name, id: t.key!, added: t.noted?.length }, argv, Date.now(), user); if (!r.changed) return r.text;
  if (t && r.added) t.noted = [...(t.noted || []), r.added]; if (heard) (pj.heard ||= {})[heard] = r.text;
  try { pjSave(); } catch (e: any) { p.memory = before; if (t) t.noted = noted; if (heard) delete pj.heard![heard]; console.warn(`[project] ${p.name}: the project memory could not be saved: ${e?.message || e}`); return `NOT saved: the project memory could not be written to disk (${e?.message || e}). Nothing was changed.`; }
  console.log(`[project] ${p.name}: memory: ${t?.name || "coordinator"}: ${argv[0]} #${r.added ?? argv[1]}`); return r.text;
}
/** A thread speaks: `from` is the machine it was heard on. It may use the memory and nothing else. */
function pjThreadSays(p: Project, as: string, argv: string[], from: string, heard = ""): string {
  const [name, key] = as.split("."), t = p.threads.find((x) => x.name === name) || pjStarting.get(`${p.id}/${name}`);
  if (!t || t.node !== from) return `Nothing was done: there is no thread ${name} on this machine in the project ${p.name}`;
  if (!key || key !== t.key) return `Nothing was done: this is not the command that the thread ${name} was given. Put what later threads need to know into your final message instead, under the heading PROJECT MEMORY.`;
  if (!THREAD_COMMANDS.includes(argv[0])) return `Nothing was done: a thread can only use ${THREAD_COMMANDS.join(", ")}`;
  return pjMemory(p, t, argv, heard);
}
// The memory is on the machine of the coordinator. A thread elsewhere speaks to the Quarterdeck of its own machine, which cannot call the
// hub: the hub finds the request in the listing it fetches every few seconds anyway (pollNode) and brings the answer.
type Relay = { id: string; project: string; as: string; argv: string[]; shown?: boolean; done: (text: string) => void };
const relays = new Map<string, Relay>(), relaying = new Set<string>(), RELAY_MS = 30_000;
/** What waits here for the hub; from then on it may have been carried out. */
const relaysShown = () => [...relays.values()].slice(0, 20).map((r) => { r.shown = true; return { id: r.id, project: r.project, as: r.as, argv: r.argv }; });
async function pjAsk(project: string, argv: string[], as: string): Promise<string> {
  const p = pj.projects.find((x) => x.id === project);
  if (!as) return pjCommand(project, argv); if (p) return pjThreadSays(p, as, argv, "");
  if (!THREAD_COMMANDS.includes(argv[0])) return `Nothing was done: a thread can only use ${THREAD_COMMANDS.join(", ")}`;
  const id = crypto.randomUUID();
  return new Promise((ok) => {
    const done = (text: string) => { clearTimeout(timer); relays.delete(id); ok(text); };
    const timer = setTimeout(() => done(relays.get(id)?.shown ? 'There was no answer in time from the machine of the coordinator, so it is not known whether this was done. Look with "notes" before you do it again.' : "NOT done, nothing was saved: the machine of the coordinator did not ask for it. Put it into your final message instead, under the heading PROJECT MEMORY."), paced(RELAY_MS));
    relays.set(id, { id, project, as, argv, done });
  });
}
/** Carry out what threads on another machine ask, once each: also when the answer is lost, or this server is started again, before it has arrived. */
async function relayAnswers(node: string, asks: any[]) {
  if (relaying.has(node)) return; relaying.add(node);                          // one listing at a time: an older one must not bring back what a newer one has settled
  try { await relayOnce(node, asks.slice(0, 20)); } finally { relaying.delete(node); }
}
async function relayOnce(node: string, asks: any[]) {
  const open = new Set(asks.map((a) => `${node}/${a?.id}`)); for (const k of Object.keys(pj.heard || {})) if (k.startsWith(node + "/") && !open.has(k)) delete pj.heard![k];   // it has its answer, or has given up
  for (const a of asks) {
    const key = `${node}/${a?.id}`, ask = parseAsk(JSON.stringify(a)); if (!ask || typeof a.id !== "string") continue;
    const p = pj.projects.find((x) => x.id === ask.project); let text = pj.heard?.[key];
    if (text === undefined) {
      text = p ? pjThreadSays(p, ask.as, ask.argv, node, key) : "unknown project";
      // a refusal is remembered, too: later it might not be one any more. What cannot be remembered is not answered, but looked at again with the next listing.
      if (ask.argv[0] !== "notes" && pj.heard?.[key] === undefined) { (pj.heard ||= {})[key] = text; try { pjSave(); } catch { delete pj.heard[key]; continue; } }
    }
    await machine(node, "/api/pj-answer", { id: a.id, text }).catch(() => {});                       // it is still in the next listing then
  }
}
setInterval(() => {
  if (!boxOn) return;
  for (const { id, ask } of takeAsks(BOX)) {
    // never for the coordinator: what comes out of a sandbox must not start sessions or write to them
    const answer = ask?.as ? pjAsk(ask.project, ask.argv, ask.as) : Promise.resolve("Nothing was done: only a thread can ask this way");
    answer.catch((e) => `NOT done: ${e?.message || e}`).then((text) => putAnswer(BOX, id, text)).catch((e) => console.warn(`[project] letter box: ${e?.message || e}`));
  }
}, 500);
// `qd` from the coordinator. Answers are plain text: they are read by a model.
async function pjCommand(pid: string, argv: string[]): Promise<string> {
  const p = pj.projects.find((x) => x.id === pid); if (!p) return "unknown project";
  const { cmd, flags, rest } = parseQd(argv); const snap = pjSnapshot();
  const find = (n: string) => p.threads.find((t) => t.name === threadName(n));
  const away = (t: Thread) => `${nodeLabel(t.node)}, the machine ${t.name} runs on, cannot be reached. Nothing was done; what ${t.name} is doing is not known.`;
  if (cmd === "threads") {
    if (!p.threads.length) return "(no threads yet)";
    return p.threads.map((t) => { const j = jobOfThread(t, snap), c = cxOfThread(t, snap), st = stateOf(t, snap); const land = pjLandCache.get(`${p.id}/${t.name}`)?.info;
      const refused = t.refused ? `  (merge REFUSED ${new Date(t.refused.time).toLocaleString("sv").slice(5, 16)}: ${t.refused.why})` : "";
      if (t.done) return `${t.name}  [${t.agent}]  finished (does not count; "send" brings it back)${refused}`;
      return `${t.name}${j && j.name && j.name !== t.name && j.name !== `${p.name} · ${t.name}` ? ` ("${j.name}")` : ""}  [${t.agent}${p.roots.length > 1 ? " on " + nodeLabel(t.node) : ""}]  ${st === "offline" ? `offline (${nodeLabel(t.node)} cannot be reached, so nothing is known about it)` : st}${land?.ahead ? `  (ready to merge: ${land.ahead} commit${land.ahead > 1 ? "s" : ""} on its branch)` : ""}${refused}${j?.detail ? "  — " + String(j.detail).slice(0, 100) : ""}`; }).join("\n");
  }
  if (MEMORY_COMMANDS.includes(cmd)) return pjMemory(p, null, argv);
  if (cmd === "read") { const t = find(rest[0] || ""); if (!t) return "no such thread — see: threads"; const tx = await threadLast(t, snap); return tx.length ? tx.join("\n---\n") : "(nothing written yet)"; }
  if (cmd === "report") {                                    // printed exactly as the thread wrote it, nothing added
    const t = find(rest[0] || ""), n = Number(String(rest[1] || "").replace(/^#/, "")); if (!rest[0]) return "usage: report <thread-name> [number] — see: reports";
    const r = rest[1] ? ledger.get(p.id, n) : ledger.latest(p.id, threadName(rest[0]), "idle");
    if (!r || r.thread !== threadName(rest[0])) return rest[1] ? `${rest[0]} has no report ${rest[1]} — see: reports` : t ? `${t.name} has not reported yet — see: read ${t.name}` : "no such thread — see: threads";
    return r.state === "asking" ? `It waited for the user at a question: ${r.needs || ""}` : r.state === "gone" ? "Its session was closed." : r.text;
  }
  if (cmd === "reports") {
    const l = ledger.list(p.id).slice(-20), un = p.threads.flatMap((t) => (pjUnwritten.has(`${p.id}/${t.name}`) ? [`NOT SAVED  ${t.name}: its report could not be written to disk (${pjUnwritten.get(`${p.id}/${t.name}`)}); it is tried again. See: read ${t.name}`] : []));
    if (!l.length && !un.length) return "(no reports yet)";
    return [...l.map((r) => `#${r.n}  ${r.thread}  ${new Date(r.at).toLocaleString("sv").slice(5, 16)}  ${r.state === "idle" ? "stopped" : r.state === "asking" ? "asks the user" : "closed"}  ${r.delivery.state === "failed" ? "NOT DELIVERED" : r.delivery.state === "delivered" ? "delivered" : r.delivery.state === "sent" ? "sent, not seen yet" : "waiting"}${r.delivery.why && r.delivery.state !== "delivered" ? ` (${r.delivery.why})` : ""}${r.block?.result ? `  — ${r.block.result.slice(0, 160)}` : ""}${r.noted !== undefined ? `  [project memory: ${r.noted} added]` : ""}`), ...un].join("\n");
  }
  if (cmd === "review") {                                    // a second look by a session that did not write the work — by default the other agent
    const t = find(rest[0] || ""); if (!t) return 'usage: review <thread-name> [--agent claude|codex] — starts a reviewer thread for that thread\'s work';
    const st = stateOf(t, snap); if (st === "working" || st === "starting") return `${t.name} is still working — review it when it has reported`; if (st === "offline") return away(t);
    const land = pjLandCache.get(`${p.id}/${t.name}`)?.info; const root = p.roots.find((r) => r.node === t.node) || p.roots[0];
    if (t.agent === "claude" && !land?.ahead) return `${t.name} has nothing unmerged on its branch to review`;
    const agent = flags.agent === "claude" || flags.agent === "codex" ? flags.agent : t.agent === "claude" ? "codex" : "claude";
    let rname = threadName(`review-${t.name}`); for (let i = 2; p.threads.some((x) => x.name === rname); i++) rname = threadName(`review-${t.name}`.slice(0, 21) + "-" + i);
    const report = (await threadLast(t, snap)).pop() || "";
    const out = await pjCommand(pid, ["start", "--agent", agent, "--name", rname, ...(p.roots.length > 1 ? ["--on", nodeLabel(t.node)] : []), reviewTask(t.name, land?.root || root.cwd, t.agent === "claude" ? land.branch : "", land?.ahead || 0, report)]);
    return out.startsWith("started") ? `started ${rname} [${agent}] to review ${t.name}. Its report (first line "REVIEW of ${t.name}: OK" or "…: PROBLEMS") arrives here when it stops.` : out;
  }
  if (cmd === "done" || cmd === "reopen") {
    const t = find(rest[0] || ""); if (!t) return `usage: ${cmd} <thread-name> — see: threads`;
    if (cmd === "reopen") { delete t.done; pjSave(); return `${t.name} is open again`; }
    const st = stateOf(t, snap); if ((st === "working" && !backgroundOnly(t, jobOfThread(t, snap))) || st === "starting") return `${t.name} is still working — wait for its report`;
    if (st === "offline") return away(t);
    if (st === "asking") return `${t.name} waits at a question for the user — not finished`;
    const land = pjLandCache.get(`${p.id}/${t.name}`)?.info;
    const why = finishThread(t, snap); if (why) return `${t.name} is NOT marked finished: ${why}.`;
    pjSave(); console.log(`[project] ${p.name}: ${t.name} marked finished`);
    return `${t.name} is marked finished: it has left the user's lists and no longer counts towards the limit. Its session is kept; "send ${t.name} …" brings it back.${jobOfThread(t, snap)?.subagent ? " A sub-agent it started still runs: while that has a question open, the user sees the session listed again." : ""}${land?.ahead ? ` Note: its branch still has ${land.ahead} commit${land.ahead > 1 ? "s" : ""} the user has not merged — tell them, the Merge button stays on the project page.` : ""}`;
  }
  if (cmd === "rename") {                                    // the session's name as the user sees it in every list; the thread's handle stays
    const who = rest[0] || "", title = rest.slice(1).join(" ").replace(/\s+/g, " ").trim().slice(0, 60);
    const t = find(who), self = /^(coordinator|me|self)$/i.test(who);
    if ((!t && !self) || !title) return 'usage: rename <thread-name>|coordinator "New name" — the name shown to the user; you keep addressing the thread by its short name';
    if (title.startsWith("/")) return "a name cannot begin with /";
    if (t && t.agent !== "claude") return `${t.name} is a Codex thread; Codex sessions have no name to change`;
    if (t && stateOf(t, snap) === "gone") return `${t.name} is closed`;
    try { const r = await machine(t ? t.node : "", "/api/send", { target: `job:${t ? t.id : p.coordinator!.id}`, text: `/rename ${title}` }); if (r.stuck) return "NOT renamed: the text stayed in its input box"; }
    catch (e: any) { return `could not rename: ${e?.message || e}`; }
    console.log(`[project] ${p.name}: rename ${t ? t.name : "coordinator"} → ${title}`);
    return `${t ? t.name : "this conversation"} is now shown as "${title}"${t ? `. Keep using "${t.name}" with send and read.` : ""}`;
  }
  if (cmd !== "start" && cmd !== "send") return 'commands: threads | review <name> | done <name> | rename <name>|coordinator "New name" | start --agent claude|codex --name <short-name> [--on <machine>] "task" | send <name> "message" | read <name> | report <name> [number] | reports | note \'text\' | notes | replace <number> \'text\' | forget <number> | pin <number> | unpin <number>';
  if (p.paused) return `The project is paused (${p.paused}). Nothing was sent. Tell the user; they resume it in Quarterdeck.`;
  if (!limiterOf(p).hit()) { p.paused = `more than ${tripsMax(p)} round trips in an hour`; pjSave(); return `Limit reached: the project is now paused (${p.paused}). Tell the user.`; }
  if (cmd === "send") {
    const t = find(rest[0] || ""); const text = rest.slice(1).join(" ").trim(); if (!t || !text) return "usage: send <name> \"message\" — see: threads";
    const st = stateOf(t, snap); if (st === "gone") return `${t.name} is closed; start a new thread instead`; if (st === "offline") return away(t);
    if (t.said === undefined) t.said = msgMark((await threadSaid(t, snap))?.said.pop());   // what it said before is not an answer to this
    const back = !!t.done;                                    // asked before: pjTick may see it at work, and open, before the message is confirmed
    const asks = `NOT sent: ${t.name} is waiting at a question that only the user can answer, in the thread's own view. Tell the user, and send this again when they have answered.`;
    if (st === "asking") return asks;
    let r: any; try { r = await machine(t.node, "/api/send", { target: t.agent === "claude" ? `job:${t.id}` : `tmux:${t.tmux}`, text }); }
    catch (e: any) { if (e.status === 409 && e.held) return e.pasted ? `${asks} (The question came up while this was being sent: the text may still be in its input box.)` : asks; throw e; }
    if (r.stuck) return `NOT delivered to ${t.name}: the text stayed in its input box`;
    delete t.done; t.state = "working"; pjSave(); return `sent to ${t.name}${back ? " (it was marked finished and is open again)" : ""}`;
  }
  const name = threadName(flags.name || ""), task = rest.join(" ").trim(), agent = flags.agent === "codex" ? "codex" : "claude";
  if (!name || !task) return 'usage: start --agent claude|codex --name <short-name> "task"';
  if (find(name)) return `a thread named ${name} exists already — use: send ${name} "…"`;
  if (pjStarting.has(`${p.id}/${name}`)) return `a thread named ${name} is being started already — nothing was started`;
  if (p.threads.filter((t) => threadOpen(t, stateOf(t, snap))).length >= p.maxThreads) return `limit reached: ${p.maxThreads} open threads in this project. Mark a thread whose task is finished with "done <name>", or give the work to an existing thread.`;
  const node = flags.on ? nodeByName(flags.on) : p.roots[0].node; if (node === null) return `unknown machine "${flags.on}". This project is on: ${p.roots.map((r) => nodeLabel(r.node)).join(", ")}`;
  const root = p.roots.find((r) => r.node === node); if (!root) return `this project has no folder on ${nodeLabel(node)}. It is on: ${p.roots.map((r) => nodeLabel(r.node)).join(", ")}`;
  const t: Thread = { name, agent, node, at: Date.now(), state: "starting", said: "" }, prompt = threadBrief(p, name, task, qdOfThread(p, t)), key = `${p.id}/${name}`; let startedIn = ""; pjStarting.set(key, t);
  { const f = await folderMark(p, t, root.cwd); try { f.keep(); } catch {} }      // before it starts, so that its first report can say what changed since
  try {
    if (agent === "claude") { const r = await machine(node, "/api/new", { cwd: root.cwd, name: `${p.name} · ${name}`, permissionMode: pjMode(p.mode), ...(PJ_MODEL ? { model: PJ_MODEL } : {}), prompt, trustFallback: true }); if (!r.id) return `could not start: ${String(r.out || "").slice(0, 300)}`; t.id = r.id; if (r.startedIn) startedIn = r.startedIn; }
    else { const r = await machine(node, "/api/codex/start", { cwd: root.cwd, prompt, quiet: true, noAsk: pjMode(p.mode) === "bypassPermissions" || /^review-/.test(name) }); t.tmux = r.tmux; }
    p.threads.push(t);
  } catch (e: any) { return `could not start ${name}: ${e?.message || e}`; } finally { pjStarting.delete(key); }
  pjSave(); console.log(`[project] ${p.name}: started ${name} [${agent}] on ${nodeLabel(node)}`);
  return `started ${name} [${agent}${p.roots.length > 1 ? " on " + nodeLabel(node) : ""}]. A report arrives here when it stops.${startedIn ? ` (It was started in ${startedIn}, the trusted folder above the project's, and told that ${root.cwd} is its folder.)` : ""}${agent === "codex" ? " (If Codex has not seen this folder before, it first asks the user to trust it in its terminal.)" : ""}`;
}
// How a project's Claude threads are started: "auto" (asks before risky steps) or "bypassPermissions" (never asks) — the user's choice per project.
// What a project has used: its coordinator and its Claude threads, today and over seven days. (Codex keeps no such record here.)
function pjUse(p: Project, snap: { jobs: any[] }) {
  let d = 0, w = 0; const add = (j: any) => { if (j?.use) { d += j.use.d || 0; w += j.use.w || 0; } };
  if (p.coordinator) add(snap.jobs.find((j) => j.node === "" && j.id === p.coordinator!.id));
  for (const t of p.threads) add(jobOfThread(t, snap));
  return { d, w };
}
// The account's quota, where this machine has it (config "quotaUrl"): the highest percentage of its Claude bars, asked once a minute.
const pjQuota = { at: 0, pct: null as number | null };
async function pjQuotaTick() {
  if (!CONFIG.quotaUrl || Date.now() - pjQuota.at < 60_000) return; pjQuota.at = Date.now();
  try { const q: any = await quotaStatus(); const xs = (q?.ok ? q.bars : []).filter((b: any) => !b.codex).flatMap((b: any) => [b.h, b.w]).filter((x: any) => typeof x === "number"); pjQuota.pct = xs.length ? Math.max(...xs) : null; } catch { pjQuota.pct = null; }
}
/** Budget and quota: a project that has used its day's tokens, or runs while the account is nearly spent, is paused and the user told. */
function pjBudget(p: Project, snap: { jobs: any[] }): boolean {
  const today = new Date().toLocaleDateString("sv"); if (p.budgetDay && p.budgetDay !== today) delete p.budgetDay;
  if (p.quotaOver && (pjQuota.pct === null || !p.quotaStop || pjQuota.pct < p.quotaStop)) delete p.quotaOver;
  if (p.paused) return false;
  const fmt = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1e3) + "k");
  let why = "";
  if (p.dailyTokens && p.budgetDay !== today) { const u = pjUse(p, snap).d; if (u >= p.dailyTokens) why = tr("today's budget is used up ({u} of {m} tokens)", { u: fmt(u), m: fmt(p.dailyTokens) }); }
  if (!why && p.quotaStop && !p.quotaOver && pjQuota.pct !== null && pjQuota.pct >= p.quotaStop) why = tr("the account's quota is at {n}% (the project stops at {m}%)", { n: Math.round(pjQuota.pct), m: p.quotaStop });
  if (!why) return false;
  p.paused = why; console.warn(`[project] ${p.name} paused: ${why}`);
  sendAll({ title: `⏸ ${p.name}`, body: tr("Paused") + ": " + why, url: `/#/proj/${encodeURIComponent(p.roots[0].cwd)}`, tag: `pjbudget:${p.id}` });
  return true;
}
const pjMode = (m: unknown) => (m === "bypassPermissions" ? "bypassPermissions" : "auto");
/** Take a project out of the record; its memory waits for the next one in the same folder. */
function pjRemove(p: Project) {
  if (!pj.projects.includes(p)) return; if (memoryOf(p).list.length) (pj.kept ||= {})[p.roots[0].cwd] = p.memory!;
  pj.projects = pj.projects.filter((x) => x !== p); pjSave();
}
const folderOf = (d: string) => { try { return realpathSync(d); } catch { return d; } }, pjCreating = new Set<string>();     // folders for which a project is being created
// The page's part: create, change, pause, resume, remove a project; merge a thread's branch.
async function pjAct(b: any) {
  if (b.op !== "create") return pjDo(b);
  const d = folderOf(String(b.cwd || "")); if (pjCreating.has(d)) return json({ error: "this folder has a coordinator already" }, 409);
  pjCreating.add(d); try { return await pjDo(b); } finally { pjCreating.delete(d); }
}
async function pjDo(b: any) {
  const p = pj.projects.find((x) => x.id === String(b.id || ""));
  const cleanRoots = (v: any): { node: string; cwd: string }[] => (Array.isArray(v) ? v : []).map((r: any) => ({ node: String(r?.node || ""), cwd: String(r?.cwd || "").replace(/\/+$/, "") })).filter((r) => r.cwd.startsWith("/") && (r.node === "" || FLEET.nodes.some((n) => n.id === r.node))).slice(0, 6);
  const cleanLimit = (v: unknown) => { const n = Math.round(Number(v) || 0); return n > 0 ? Math.max(1000, Math.min(200_000, n)) : undefined; };   // 0 = the default
  if (b.op === "create") {
    const cwd = String(b.cwd || "").replace(/\/+$/, ""); if (!cwd || !existsSync(cwd)) return json({ error: `folder not found on ${FLEET.self.label}: ${cwd}` }, 400);
    if (pj.projects.some((x) => x.roots[0].node === "" && folderOf(x.roots[0].cwd) === folderOf(cwd))) return json({ error: "this folder has a coordinator already" }, 409);
    const np: Project = { id: Math.random().toString(16).slice(2, 8), name: String(b.name || basename(cwd)).slice(0, 60), instructions: String(b.instructions || "").slice(0, 16000), roots: [{ node: "", cwd }, ...cleanRoots(b.roots).filter((r) => r.node !== "")],
      maxThreads: Math.max(1, Math.min(12, Number(b.maxThreads) || MAX_THREADS_DEFAULT)), mode: pjMode(b.mode), ...(b.reportLimit !== undefined ? { reportLimit: cleanLimit(b.reportLimit) } : {}), dailyTokens: Math.max(0, Math.min(5e9, Math.round(Number(b.dailyTokens) || 0))), quotaStop: Math.max(0, Math.min(100, Math.round(Number(b.quotaStop) || 0))), ...(b.checkMinutes !== undefined ? { checkMinutes: Math.max(0, Math.min(1440, Math.round(Number(b.checkMinutes) || 0))) } : {}), coordinator: null, threads: [], memory: structuredClone(pj.kept?.[cwd]) || { top: 0, rev: 0, list: [] }, notes: [], created: Date.now() };
    // Sessions that exist already can be taken in: one becomes the coordinator, others its threads. They keep running as
    // they are; the coordinator is sent the rules as a message, the threads are not sent anything.
    const jobsNow = listJobs(), adoptId = String(b.coordinatorId || "");
    for (const x of Array.isArray(b.threads) ? b.threads.slice(0, np.maxThreads) : []) {
      const j = jobsNow.find((y) => y.id === String(x?.id || "")), name = threadName(x?.name || j?.name || "");
      if (!j || !name || j.id === adoptId || np.threads.some((t) => t.name === name || t.id === j.id)) continue;
      const t: Thread = { name, agent: "claude", node: "", at: Date.now(), id: j.id }; t.state = threadState(t, j, undefined); np.threads.push(t);
    }
    if (adoptId) {
      if (!jobsNow.some((j) => j.id === adoptId)) return json({ error: "that session is not on this machine any more" }, 404);
      if (pj.projects.some((x) => x.coordinator?.id === adoptId)) return json({ error: "that session is a coordinator already" }, 409);
      np.coordinator = { id: adoptId, at: Date.now() }; pj.projects.push(np); delete pj.kept?.[cwd]; pjSave();             // from here on the project has the memory, and whoever removes it keeps it
      try { const s = await machine("", "/api/send", { target: `job:${adoptId}`, text: adoptPrompt(np, qdPrefix(np.id), nodeLabel) }); if (s.stuck) throw new Error("the instructions stayed in its input box"); }
      catch (e: any) { pjRemove(np); return json({ error: `the coordinator could not be told: ${e?.message || e}` }, 502); }
      if (!pj.projects.includes(np)) return json({ error: "the project was removed while its coordinator was being told" }, 409);
      console.log(`[project] created ${np.name} (${np.id}) around session ${adoptId} with ${np.threads.length} threads`);
      return json({ ok: true, id: np.id, coordinator: adoptId, adopted: np.threads.map((t) => t.name) });
    }
    let r: any; try { r = await machine("", "/api/new", { cwd, name: `${np.name} · coordinator`, permissionMode: np.mode, trustFallback: true, ...(b.model ? { model: String(b.model) } : {}), prompt: coordinatorPrompt(np, qdPrefix(np.id), nodeLabel) }); } catch (e: any) { return json({ error: e?.message || String(e) }, 400); }
    if (!r.id) return json({ error: String(r.out || "the coordinator did not start").slice(0, 300) }, 500);
    np.coordinator = { id: r.id, at: Date.now() }; pj.projects.push(np); delete pj.kept?.[cwd]; pjSave(); console.log(`[project] created ${np.name} (${np.id}), coordinator ${r.id}`);
    return json({ ok: true, id: np.id, coordinator: r.id });
  }
  if (!p) return json({ error: "unknown project" }, 404);
  if (b.op === "update") {
    if (typeof b.name === "string" && b.name.trim()) p.name = b.name.trim().slice(0, 60);
    if (typeof b.instructions === "string") p.instructions = b.instructions.slice(0, 16000);
    if (b.maxThreads) p.maxThreads = Math.max(1, Math.min(12, Number(b.maxThreads) || p.maxThreads));
    if (b.checkMinutes !== undefined) p.checkMinutes = Math.max(0, Math.min(1440, Math.round(Number(b.checkMinutes) || 0)));
    if (b.reportLimit !== undefined) p.reportLimit = cleanLimit(b.reportLimit);
    if (b.dailyTokens !== undefined) { p.dailyTokens = Math.max(0, Math.min(5e9, Math.round(Number(b.dailyTokens) || 0))); delete p.budgetDay; }
    if (b.quotaStop !== undefined) { p.quotaStop = Math.max(0, Math.min(100, Math.round(Number(b.quotaStop) || 0))); delete p.quotaOver; }
    if (typeof b.mode === "string") { const was = pjMode(p.mode); p.mode = pjMode(b.mode); if (was !== p.mode) console.log(`[project] ${p.name}: threads now start in ${p.mode}`); }
    if (Array.isArray(b.roots)) p.roots = [p.roots[0], ...cleanRoots(b.roots).filter((r) => r.node !== "")];
    pjSave(); return json({ ok: true });                       // new threads get the new instructions; the coordinator is not told by itself
  }
  if (b.op === "forget") {                                    // an entry of the project memory, sent as it was shown: only that is removed
    const e = memoryOf(p).list.find((x) => x.n === Number(b.n)); if (!e || e.at !== b.at || e.text !== b.text || e.by !== b.by || !!e.pinned !== b.pinned) return json({ error: tr("This has changed since it was shown — look again") }, 409);
    const out = pjMemory(p, null, ["forget", String(e.n)], "", true); return out.startsWith("removed") ? json({ ok: true }) : json({ error: out }, 500);
  }
  if (b.op === "pause") { p.paused = "paused by you"; pjSave(); return json({ ok: true }); }
  if (b.op === "resume") {
    delete p.paused; pjLimiter.delete(p.id); for (const r of ledger.list(p.id)) if (r.delivery.state === "failed") { ledger.mark(r, { state: "waiting", tries: 0 }); } p.budgetDay = new Date().toLocaleDateString("sv"); if (p.quotaStop && pjQuota.pct !== null && pjQuota.pct >= p.quotaStop) p.quotaOver = true; pjSave();
    if (p.coordinator && !listJobs().some((j) => j.id === p.coordinator!.id)) return json({ error: "the coordinator's session is gone — remove the project and create it again" }, 409);
    return json({ ok: true });
  }
  if (b.op === "remove") { pjRemove(p); return json({ ok: true }); }   // the sessions stay; they are ordinary sessions
  if (b.op === "land") {
    const t = p.threads.find((x) => x.name === String(b.thread || "")); if (!t || t.agent !== "claude" || !t.id) return json({ error: "no such Claude thread" }, 404);
    if (b.session !== undefined && b.session !== t.id) return json({ error: tr("This thread was continued in a new session since it was shown. Nothing was merged: look at it again.") }, 409);
    // The answer can take a while. If the thread has been handed over by then, it is about the session before, and nothing is noted with the new one.
    const id = t.id, still = () => t.id === id; let r: any; try { r = await machine(t.node, "/api/land", { id, head: b.head }); } catch (e: any) {
      if (!still()) return json({ error: e?.message || String(e) }, 409);
      const why = e?.message || String(e), k = `${p.id}/${t.name}`, was = pjLandCache.get(k); if (was) pjLandCache.set(k, { ...was, key: "", at: 0 });      // looked at again at once
      // Kept with the thread. Only what the machine itself has refused: when it did not answer, nobody knows whether it merged.
      if (e?.status === 409 && why !== NOTHING_TO_MERGE) { t.refused = { time: Date.now(), why: why.slice(0, 1000), head: String(e.head || was?.info?.head || "") }; pjSave(); console.log(`[project] ${p.name}: merging ${t.name} refused`); }
      return json({ error: why }, 409);
    }
    if (r.ok && !still()) console.log(`[project] ${p.name}: merged ${r.branch} of session ${id}; ${t.name} has gone on in ${t.id} meanwhile`);
    else if (r.ok) {
      delete t.refused; t.landed = r.head || "merged"; pjLandCache.delete(`${p.id}/${t.name}`); pjSave(); console.log(`[project] ${p.name}: merged ${t.name} (${r.branch})`);
      if (p.coordinator && !p.paused) tellCoordinator(p, `[from Quarterdeck] The user merged thread ${t.name}'s branch (${r.branch}, ${r.head}) into the project folder. If that thread's task is finished, mark it with: done ${t.name}`);
    }
    return json(r, r.ok ? 200 : 409);
  }
  if (b.op === "review") {                                    // the user's button: the same as the coordinator's "review <name>"
    const out = await pjCommand(p.id, ["review", String(b.thread || ""), ...(b.agent ? ["--agent", String(b.agent)] : [])]);
    return out.startsWith("started") ? json({ ok: true, text: out }) : json({ error: out }, 409);
  }
  if (b.op === "done" || b.op === "reopen") {                 // the user's own button on the project page
    const t = p.threads.find((x) => x.name === String(b.thread || "")); if (!t) return json({ error: "no such thread" }, 404);
    if (b.op === "done") { const why = finishThread(t, pjSnapshot()); if (why) return json({ error: `${t.name}: ${why}` }, 409); } else delete t.done;
    pjSave(); console.log(`[project] ${p.name}: ${t.name} ${b.op === "done" ? "marked finished" : "open again"} by the user`); return json({ ok: true });
  }
  return json({ error: "bad op" }, 400);
}
// Merging a session's branch into the folder it came from — on the machine that has them. Read: what would be merged.
async function landInfo(id: string) {
  if (!/^[0-9a-f]{6,12}$/.test(id)) return null;
  const j = listJobs().find((x) => x.id === id); if (!j?.wt?.origin || !j.wt.branch) return null;
  const g = (args: string[], cwd = j.wt!.origin) => run(["git", "-C", cwd, ...args], { timeoutMs: 15000 });
  const ref = `refs/heads/${j.wt.branch}`;                      // in full: a tag of the same name would be taken first
  const ahead = await g(["rev-list", "--count", `HEAD..${ref}`]); if (ahead.code !== 0) return null;
  const stat = await g(["diff", "--shortstat", `HEAD...${ref}`]); const dirty = await g(["status", "--porcelain"], j.wt.path);
  const head = await g(["rev-parse", "--short", ref]);
  const diff = async (...o: string[]) => { if (!(Number(ahead.out.trim()) > 0)) return []; const r = await g(["diff", "--name-only", "-z", ...o, `HEAD...${ref}`]); return r.code === 0 ? r.out.split("\0").filter(Boolean).slice(0, 400) : []; };
  const names = await diff(), kept = await diff("--diff-filter=d"), work = await g(["status", "--porcelain", "-z", "--untracked-files=all"], j.wt.path);
  return { branch: j.wt.branch, root: j.wt.origin, ahead: Number(ahead.out.trim()) || 0, stat: stat.out.trim(), files: names, kept, work: work.code === 0 ? [...statusFiles(work.out).keys()].slice(0, 400) : [], uncommitted: dirty.code === 0 ? dirty.out.split("\n").filter(Boolean).length : 0, head: head.out.trim() };
}
const NOTHING_TO_MERGE = "nothing to merge: the folder already has this branch's commits";
async function actLand(b: any) {
  const info = await landInfo(String(b.id || "")); if (!info) return json({ error: "this session has no branch of its own to merge" }, 400);
  if (!info.ahead) return json({ ok: false, error: NOTHING_TO_MERGE, ...info }, 409);
  const m = await mergeBranch(run, info.root, info.branch, tr, b.head === undefined ? undefined : String(b.head));
  if (!m.ok) return json({ ok: false, error: m.out, ...info }, 409);
  console.log(`[land] merged ${info.branch} into ${info.root}`);
  return json({ ok: true, ...info, head: m.tip!.slice(0, info.head.length), out: m.out.split("\n").slice(-2).join(" · ").slice(0, 300) });
}

// ───────────────────────────── server ─────────────────────────────
// ───────────────────────────── slow links: compress, and don't resend what the browser already has ─────────────────────────────
// Over a relayed Tailscale link or a phone network the cost is bytes and round trips, not server time. Every text
// response (pages, scripts, JSON) gets an ETag and is gzipped; a request that already holds the current version
// (If-None-Match) gets an empty 304. For the polled listings the tag ignores fields that change on every call
// (clocks), so an unchanged dashboard costs ~100 bytes per poll instead of ~90 KB.
const TEXT_TYPES = /^(text\/|application\/(json|javascript|manifest\+json)|image\/svg)/;
const gzCache = new Map<string, Uint8Array>(); // etag → gzipped body, for the static files (re-used across requests)
async function finalize(req: Request, res: Response | undefined): Promise<Response | undefined> {
  if (!res || req.method !== "GET" || res.status !== 200 || res.headers.has("content-encoding")) return res;
  let type = res.headers.get("content-type") || "";
  const path = new URL(req.url).pathname;
  if (!type) type = /\.(m?js)$/.test(path) ? "text/javascript; charset=utf-8" : /\.css$/.test(path) ? "text/css; charset=utf-8" : /\.(html)$|^\/$/.test(path) ? "text/html; charset=utf-8" : "";
  if (!TEXT_TYPES.test(type)) return res;
  if (/\/api\/(shelf(\/|$)|report-file$)/.test(path)) return res;          // no tag and no copy of a file that is shown for some hours only, or lies in a project
  const body = new Uint8Array(await res.arrayBuffer());
  const isApi = path.includes("/api/");
  // Clock-like fields must not defeat the tag: "now", a node's "lastOk"/"at", health sample time.
  const stable = isApi ? new TextDecoder().decode(body).replace(/"(now|lastOk|at|startedAt)":\d+,?/g, "") : body;
  const etag = `"${Bun.hash(stable).toString(36)}"`;
  const headers = new Headers(res.headers); headers.set("etag", etag); headers.set("vary", "Accept-Encoding"); headers.set("content-type", type);
  if (req.headers.get("if-none-match") === etag) { headers.delete("content-length"); return new Response(null, { status: 304, headers }); }
  if (body.length < 1024 || !/\bgzip\b/.test(req.headers.get("accept-encoding") || "")) return new Response(body, { status: 200, headers });
  let gz = isApi ? undefined : gzCache.get(etag);
  if (!gz) { gz = Bun.gzipSync(body, { level: isApi ? 4 : 9 }); if (!isApi) { if (gzCache.size > 64) gzCache.clear(); gzCache.set(etag, gz); } }
  headers.set("content-encoding", "gzip"); headers.delete("content-length");
  return new Response(gz, { status: 200, headers });
}
const serve = async (req: Request, server: any) => finalize(req, await handle(req, server));

async function handle(req: Request, server: any): Promise<Response | undefined> {
  if (!hostAllowed(req)) return new Response("forbidden: unknown Host header (add it to allowedHosts in config.json)\n", { status: 403 });
  const ip = server.requestIP(req)?.address;
  const auth = await authorize(req, ip);
  if (!auth.ok) return new Response("forbidden: not an authorised Tailscale identity\n", { status: 403 });
  const url = new URL(req.url); const path = url.pathname;
  const viaNode = path.match(/^\/n\/([\w-]{1,24})(\/(?:api|ws)\/.*)$/); // another machine, same checks on the inner path
  if (viaNode) return fetchSiteOk(req, viaNode[2]) ? proxyToNode(req, server, url, viaNode[1], viaNode[2], auth, ip) : new Response("forbidden: cross-site request\n", { status: 403 });
  if (!fetchSiteOk(req, path)) return new Response("forbidden: cross-site request\n", { status: 403 });

  if (path === "/ws/pty" || path === "/ws/tail") {
    if (!sameOrigin(req)) return new Response("bad origin", { status: 403 });
    if (path === "/ws/pty") {
      const key = normKey(url.searchParams.get("target") || "");
      if (!targetCommand(key)) return new Response("bad target", { status: 400 });
      if (server.upgrade(req, { data: { kind: "pty", key, who: auth.who, peer: authPeer(req, ip) } })) return;
    } else {
      const cx = url.searchParams.get("codex");
      const file = cx ? codexFile(cx) : findSessionFile(url.searchParams.get("session") || "");
      if (!file) return new Response("no session", { status: 404 });
      // "Load earlier" re-opens the tail with a larger event limit and byte window (both capped).
      const num = (k: string, def: number, lo: number, hi: number) => { const v = Number(url.searchParams.get(k)); return Number.isFinite(v) && v > 0 ? Math.max(lo, Math.min(hi, Math.floor(v))) : def; };
      const limit = num("limit", 150, 50, 6000), bytes = num("bytes", 3_000_000, 1_000_000, 40_000_000);
      const tkey = normKey(url.searchParams.get("target") || ""); const target = tkey && targetCommand(tkey) ? tkey : undefined;
      const sid = url.searchParams.get("session") || "";
      const mk = () => { const tl = new Tail(file, bytes, cx ? (codexEvents as unknown as (l: string) => Ev[]) : parseLine); if (!cx) tl.relocate = () => findSessionFile(sid); return tl; };
      if (server.upgrade(req, { data: { kind: "tail", tail: mk(), limit, target: cx ? undefined : target, shows: cx || sid, who: auth.who, peer: authPeer(req, ip) } })) return;
    }
    return new Response("upgrade failed", { status: 400 });
  }

  if (path.startsWith("/api/")) {
    if (req.method !== "GET" && !sameOrigin(req)) return json({ error: "bad origin" }, 403);
    if (/^\/api\/shelf(\/|$)/.test(path)) return shelfApi(req, url, auth.who, server.requestIP(req)?.port || 0);
    if (path === "/api/fleet") return json(fleetStatus());
    if (path === "/api/hello") return json(machineInfo());
    if (path === "/api/last") {                              // the last things said in a session, for a coordinator's "read" and its reports
      const cx = url.searchParams.get("codex"); const f = cx ? codexFile(cx) : findSessionFile(url.searchParams.get("session") || "");
      if (!f) return json({ error: "no such session" }, 404);
      const said = lastSaid(f, !!cx);
      return json({ texts: said.map((x) => x.text), ids: said.map((x) => x.id), ...(cx ? { tokens: codexTokens(f) } : {}) });
    }
    if (path === "/api/folder-changes") { const c = await folderChanges(url.searchParams.get("dir") || "", url.searchParams.get("since") || ""); return c ? json(c) : json({ error: "not a git repository" }, 404); }
    if (path === "/api/project-memory") { const p = pj.projects.find((x) => x.id === url.searchParams.get("project")); return p ? json({ rev: memoryOf(p).rev, list: newestFirst(p.memory!.list) }) : json({ error: "unknown project" }, 404); }
    if (path === "/api/report") {                            // one report in full, for its card in the coordinator's conversation
      const r = pjReport(url); if (!r) return json({ error: "no such report" }, 404);
      const { dir, root, delivery, ...open } = r; return json({ ...open, details: (r.block && parseBlock(r.text)?.end) || 0, delivery: delivery.state, pictures: r.node === "" ? r.files.flatMap((f, i) => (isPicture(f) ? [i] : [])) : [] });
    }
    if (path === "/api/report-picture") {                    // the n-th file of a report: the request never names a path
      const r = pjReport(url), i = url.searchParams.get("file") || "", f = r && /^\d{1,5}$/.test(i) ? r.files[Number(i)] : undefined;
      const pic = r && f && r.node === "" ? readPicture(reportDirs(r), f) : null; if (!pic) return json({ error: "no such picture" }, 404);
      return new Response(pic.data as any, { headers: { "content-type": pic.type, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });   // an SVG opened by itself runs nothing
    }
    if (path === "/api/report-files") { const r = pjReport(url); return r ? json({ show: r.node === "" ? r.files.flatMap((f, i) => (worthALink(reportDirs(r), f) ? [i] : [])) : [] }) : json({ error: "no such report" }, 404); }      // which of them can be opened
    if (path === "/api/report-file") {                       // one of them, as it is now: by its place in the report's list, never by a path
      if (req.method !== "GET") return json({ error: "not possible" }, 405); const r = pjReport(url), i = url.searchParams.get("file") || "", f = r && r.node === "" && /^\d{1,5}$/.test(i) ? r.files[Number(i)] : undefined;
      try { if (!r || f === undefined) throw new NotShown("gone", 404); const x = readReportFile(reportDirs(r), f); return new Response(x.bytes as any, { headers: shelfHeaders(x.kind, x.name, x.bytes.length) }); }
      catch (e) { return e instanceof NotShown ? json({ error: e.message, refused: e.why }, e.status) : json({ error: "It could not be read." }, 500); }
    }
    if (path === "/api/land" && req.method === "GET") {
      const info: any = await landInfo(url.searchParams.get("id") || ""); if (!info) return json({ error: "no branch" }, 404);
      if (url.searchParams.get("diff")) {                       // what merging would bring in, for reading before the merge
        const d = await run(["git", "-C", info.root, "diff", `HEAD...refs/heads/${info.branch}`], { timeoutMs: 20000 });
        info.diff = d.code === 0 ? d.out.slice(0, 400_000) : ""; info.cut = d.out.length > 400_000;
      }
      return json(info);
    }
    if (path === "/api/screen") { // what a terminal currently shows, as text (same content the Terminal view streams) — for diagnosing menu / live-text parsing
      const key = normKey(url.searchParams.get("target") || ""); const p = targetCommand(key) ? getPty(key) : null;
      return p ? json({ cols: p.cols, rows: p.rows, lines: p.lines() }) : json({ error: "bad target" }, 400);
    }
    if (path === "/api/ui") return json({ lang: LANG });
    if (path === "/api/plugins") return json(plugins.map((pl) => ({ name: pl.name, ui: pl.ui ? `/plugins/${pl.name}.js` : null, css: pl.css ? `/plugins/${pl.name}.css` : null })));
    if (path === "/api/projects") {
      const prof = profileById(url.searchParams.get("profile") || "default"); if (!prof) return json({ error: "unknown account" }, 400);
      const jobs = listJobs(); const tr = listTranscripts(40, new Set(jobs.map((j) => j.sessionId)));
      const recent = [...new Set([...jobs.map((j) => j.cwd), ...tr.map((t) => t.cwd)].filter(Boolean))].slice(0, 12);
      return json({ projects: listProjects(prof, recent), home: HOME });
    }
    if (path === "/api/memory") {
      const prof = profileById(url.searchParams.get("profile") || "default"); const dir = (url.searchParams.get("dir") || "").replace(/\/+$/, "");
      if (!prof || !projectDirOk(dir)) return json({ error: tccProtected(dir) ? "macOS protects this folder (Documents, Desktop, Downloads…); Quarterdeck does not open it" : "not a folder under your home folder" }, 400);
      return json(memoryLayers(dir, prof));
    }
    if (path === "/api/sessions") {
      const jobs = listJobs();
      const jobSids = new Set(jobs.map((j) => j.sessionId));
      const transcripts = listTranscripts(Number(url.searchParams.get("limit") || 40), jobSids);
      const tm = await listTmux(), tmux0 = tm.list; await cxAskTick(tmux0.map((x) => x.name));
      const tmux = tmux0.map((x) => ({ ...x, agent: agentOf(x.name), ...(cxAsking.has(x.name) ? { ask: true } : {}) }));
      const cwds = [...new Set([...jobs.map((j) => j.cwd), ...transcripts.map((t) => t.cwd)].filter(Boolean))].slice(0, 25);
      let codex: any[] = []; try { codex = listCodex(tm).map((c: any) => (c.tmux && cxAsking.has(c.tmux) ? { ...c, asking: true } : c)); } catch (e: any) { console.warn(`[codex] ${e?.message || e}`); }
      pjCodexLocal = codex;
      let shown = {}; try { shown = shelf.openNow(); } catch {}                // (a folder that is not ours alone: nothing is shown)
      return json({ jobs, transcripts, tmux, codex, cwds, marks, shelf: shown, projects: pjView(), ...(relays.size ? { pjAsks: relaysShown() } : {}), handoffs: Object.fromEntries(handoffs), ptys: [...ptys.keys()], accounts: await accountsStatus(), machine: machineInfo(), push: { devices: subs.length, lost: pushLost }, agentEvents: agentEvents.slice(-30), notifyPrefs, who: auth.who, now: Date.now() });
    }
    if (path === "/api/job") {
      const id = url.searchParams.get("id") || "";
      const j = listJobs().find((x) => x.id === id);
      return j ? json(j) : json({ error: "not found" }, 404);
    }
    if (path === "/api/stats") return json(await statsApi(Math.min(31, Math.max(7, Number(url.searchParams.get("days")) || 14)), url.searchParams.get("local") === "1"));
    if (path === "/api/push/key") return json({ publicKey: vapid.publicKey, devices: subs.map((x) => ({ label: x.label, at: x.at, endpoint: x.subscription.endpoint.slice(0, 60) })), telegram: !!notifyConf().telegram?.token });
    if (path === "/api/changes") {
      const c = await sessionChanges(url.searchParams.get("session") || "");
      return c ? json(c) : json({ error: "not found" }, 404);
    }
    if (path === "/api/subagent") {
      // A sub-agent's own transcript lives in <session>/subagents/agent-<id>.jsonl; its .meta.json names the
      // parent's tool_use id, which is how the Chat view finds it.
      const sid = url.searchParams.get("session") || "", tool = url.searchParams.get("tool") || "";
      const f = findSessionFile(sid); if (!f || !/^[\w-]{8,80}$/.test(tool)) return json({ error: "not found" }, 404);
      const dir = join(f.replace(/\.jsonl$/, ""), "subagents");
      let found: { meta: any; file: string } | null = null;
      try { for (const m of readdirSync(dir)) if (m.endsWith(".meta.json")) { const meta = readJson(join(dir, m)); if (meta?.toolUseId === tool) { found = { meta, file: join(dir, m.replace(/\.meta\.json$/, ".jsonl")) }; break; } } } catch {}
      if (!found || !existsSync(found.file)) return json({ found: false });
      const evs = readTail(found.file, 600_000).split("\n").flatMap((l) => parseLine(l, true));
      const ph = transcriptPhase(found.file, "", true);
      const steps = evs.filter((e) => e.k === "tool").length;
      return json({ found: true, description: found.meta.description || "", agentType: found.meta.agentType || "", model: found.meta.model || "", background: found.meta.requestShape === "background",
        status: ph?.phase === "working" ? "running" : "done", updatedAt: ph?.at || 0, steps, events: evs.slice(-120) });
    }
    if (path === "/api/bgout") {
      // Output of a background shell: only <tmp>/claude-<uid>/<project>/<session>/tasks/<task>.output.
      const sid = url.searchParams.get("session") || "", task = url.searchParams.get("task") || "";
      if (!/^[0-9a-f-]{8,64}$/i.test(sid) || !/^[a-z0-9]{4,24}$/i.test(task)) return json({ error: "bad id" }, 400);
      const root = `${existsSync("/private/tmp") ? "/private/tmp" : "/tmp"}/claude-${process.getuid?.() ?? ""}`;
      let file = "";
      try { for (const proj of readdirSync(root)) { const c = join(root, proj, sid, "tasks", `${task}.output`); if (existsSync(c)) { file = c; break; } } } catch {}
      if (!file) return json({ exists: false });
      const st = statSync(file);
      return json({ exists: true, size: st.size, mtime: st.mtimeMs, text: readTail(file, 12_000) });
    }
    if (path === "/api/transcript-meta") {
      const f = findSessionFile(url.searchParams.get("session") || "");
      return f ? json(transcriptInfo(f, basename(join(f, "..")))) : json({ error: "not found" }, 404);
    }
    let body: any = null;
    if (req.method === "POST" && path === "/api/notify") {
      if (auth.who !== "local") return json({ error: "local callers only (run qd-notify on the machine itself)" }, 403);
      const ct = req.headers.get("content-type") || ""; const text = await req.text();
      let f: Record<string, unknown> = {};
      try { f = ct.includes("json") ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text)); } catch {}
      const e = agentNotify(f);
      return json({ ok: !!e, id: e?.id });
    }
    if (req.method === "POST" && path === "/api/upload") return actUpload(req, url);
    if (req.method === "POST" && path === "/api/clientlog") {
      // A page reports a few numbers about itself (how a gesture went on that device) so a problem that only shows on
      // a phone can be read in the log. Short tag, flat object of numbers / booleans / short words; rate-limited.
      // Nothing in the page uses it all the time; it is here for the next device-only problem:
      //   fetch("/api/clientlog", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tag, data }) })
      const b: any = await req.json().catch(() => ({}));
      const now = Date.now(); clientLogAt = clientLogAt.filter((t) => now - t < 60_000);
      if (clientLogAt.length < 30 && b && typeof b.tag === "string" && b.data && typeof b.data === "object") {
        clientLogAt.push(now);
        const data = Object.entries(b.data).slice(0, 14).filter(([k, v]) => /^\w{1,16}$/.test(k) && (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && /^[\w.?-]{0,16}$/.test(v))));
        console.log(`[client] ${String(b.tag).replace(/[^\w-]/g, "").slice(0, 24)} ${JSON.stringify(Object.fromEntries(data))} (${auth.who})`);
      }
      return json({ ok: true });
    }
    if (req.method === "POST") {
      body = await req.json().catch(() => ({}));
      const ref = [body.id, body.target, body.sessionId].filter((x) => typeof x === "string" && /^[\w:.\-]{1,80}$/.test(x)).join(" ");
      if (path !== "/api/prompt") console.log(`[act] ${auth.who} ${path}${ref ? " " + ref : ""}`); // the menu check is a poll, not an action
      if (path === "/api/push/subscribe") {
        const sub = body.subscription;
        if (!sub?.endpoint || !/^https:\/\//.test(String(sub.endpoint)) || !sub.keys?.p256dh || !sub.keys?.auth) return json({ error: "invalid subscription" }, 400);
        subs = subs.filter((x) => x.subscription.endpoint !== sub.endpoint);
        subs.push({ subscription: sub, label: String(body.label || auth.who).slice(0, 80), at: new Date().toISOString() });
        confWrite("subscriptions.json", subs);
        if (pushLost) { pushLost = null; confWrite("push_state.json", null); }
        return json({ ok: true, devices: subs.length });
      }
      if (path === "/api/push/unsubscribe") { subs = subs.filter((x) => x.subscription.endpoint !== body.endpoint); confWrite("subscriptions.json", subs); return json({ ok: true }); }
      if (path === "/api/push/test") return json(await sendAll({ title: "🔔 Quarterdeck test", body: `Notifications work on this channel (${new Date().toLocaleTimeString()}).`, url: "/", tag: "quarterdeck-test" }));
      if (path === "/api/prompt") {
        // Ensures an attach client exists so the screen mirror is live, then reports the current menu (if any).
        const key = normKey(String(body.target || ""));
        if (!targetCommand(key)) return json({ error: "bad target" }, 400);
        const p = getPty(key); if (!p) return json({ error: "too many open terminals" }, 429);
        p.lastClientAt = Date.now();
        await p.ready;
        return json({ menu: menuOn(p) });
      }
      if (path === "/api/new") return actNew(body);
      if (path === "/api/resume") return actResume(body);
      if (path === "/api/send") { const r = await actSend(body); if (body.by !== "qd" && r.ok) userSaid("", String(body.target || ""), String(body.text ?? "")); return r; }
      if (path === "/api/codex/close") return actCodexClose(body);
      if (path === "/api/codex/start") return actCodexStart(body);
      if (path === "/api/notify-prefs") return setNotifyPrefs(body);
      if (path === "/api/marks") return setMarks(body);
      if (path === "/api/land") return actLand(body);
      if (path === "/api/handoff") return actHandoff(body);
      if (path === "/api/project") return pjAct(body);
      if (path === "/api/pj-answer") { relays.get(String(body.id || ""))?.done(String(body.text || "")); return json({ ok: true }); }   // from the hub, for a thread that runs here
      if (path === "/api/pj") {                              // scripts/qd, from a coordinator on this machine only
        if (auth.who !== "local") return json({ error: "only from this machine" }, 403);
        try { return json({ text: await pjAsk(String(body.project || ""), Array.isArray(body.argv) ? body.argv.map(String) : [], String(body.as || "")) }); } catch (e: any) { return json({ text: `error: ${e?.message || e}` }); }
      }
      if (path === "/api/keys") return actKeys(body);
      if (path === "/api/stop") return actStop(body);
      if (path === "/api/claude-update") return actClaudeUpdate();
      if (path === "/api/codex/update") return actCodexUpdate();
      if (path === "/api/selfcheck") { if (!SELF?.cwd) return json({ error: 'not set up: add "selfCheck": { "cwd": "<a trusted empty folder>" } to the config' }, 400); return json(await runSelfCheck(false)); }
      if (path === "/api/rm") return actRm(body);
    }
    const pm = path.match(/^\/api\/p\/([\w-]{1,32})(\/.*)?$/); // a plug-in's own API: /api/p/<name>/<sub-path>
    const pl = pm && plugins.find((x) => x.name === pm[1]);
    if (pl?.api) {
      try { const r = await pl.api(pm![2] || "/", { method: req.method, url, body, who: auth.who }); if (r) return r; }
      catch (e: any) { console.warn(`[plugin] ${pl.name} ${path}: ${e?.message || e}`); return json({ error: `plug-in error: ${e?.message || e}` }, 500); }
    }
    return json({ error: "not found" }, 404);
  }
  return staticFile(path) ?? staticFile("/")!;
}

// The tailnet address whose authorisation a connection depends on (forwarded peer behind `tailscale serve`).
function authPeer(req: Request, ip?: string): string | undefined {
  const addr = (ip || "").replace(/^::ffff:/, "");
  if (addr !== "127.0.0.1" && addr !== "::1") return addr;
  const fwd = req.headers.get("x-forwarded-for"); if (!fwd) return undefined;
  const peer = fwd.split(",").map((x) => x.trim()).filter(Boolean).pop();
  return peer && peer !== "127.0.0.1" && peer !== "::1" ? peer : undefined;
}
setInterval(async () => {
  whoisCache.clear();
  for (const ws of openSockets) {
    const peer = ws.data.peer; if (!peer) continue;
    if (!(await whoisCheck(peer)).ok) { console.warn(`[auth] closing connection from ${peer}: no longer authorised`); try { ws.close(1008, "unauthorised"); } catch {} }
  }
}, 5 * 60_000);

const websocket = {
  open(ws: ServerWebSocket<WsData>) {
    openSockets.add(ws);
    const d = ws.data;
    if (d.kind === "proxy") { // relay to the node's own /ws/…; the node authorises this machine itself
      const up = new WebSocket(d.target); up.binaryType = "arraybuffer"; d.up = up;
      up.onopen = () => { for (const m of d.queue) up.send(m); d.queue = []; };
      up.onmessage = (m) => { try { typeof m.data === "string" ? ws.send(m.data) : ws.sendBinary(new Uint8Array(m.data as ArrayBuffer)); } catch {} };
      up.onclose = (e) => { try { ws.close(e.code >= 3000 || e.code === 1000 || e.code === 1008 ? e.code : 1011, e.reason || "machine closed the connection"); } catch {} };
      up.onerror = () => { try { ws.close(1011, "machine unreachable"); } catch {} };
      return;
    }
    if (d.kind === "pty") {
      const p = getPty(d.key); if (!p) { ws.close(1011, "spawn failed"); return; }
      p.clients.add(ws); p.lastClientAt = Date.now();
      ws.send(JSON.stringify({ t: "hello", cols: p.cols, rows: p.rows }));
      const r = p.replay(); if (r.length) ws.sendBinary(r);
      setTimeout(() => p.nudge(), 120);
    } else {
      const evs = d.tail.readNew();
      ws.send(JSON.stringify({ t: "events", evs: evs.slice(-d.limit), truncated: evs.length > d.limit || d.tail.startedMidFile, initial: true }));
      const sendShelf = () => {                                  // what this session has shown, from our own record: the command's output may be cut, or not be here at all
        if (d.shelfRev === shelf.rev) return; d.shelfRev = shelf.rev; const items = shelf.of(d.shows), sig = items.map((x) => x.id).join(); if (sig === (d.shown || "")) return; d.shown = sig; ws.send(JSON.stringify({ t: "shelf", items }));
      };
      try { sendShelf(); } catch {}
      const sendMenu = () => {
        if (!d.target) return;
        const p = getPty(d.target); if (!p) return;        // keeps an attach client alive, so the screen mirror is current
        p.lastClientAt = Date.now();
        const menu = menuOn(p); const sig = menu ? JSON.stringify(menu) : "";
        if (sig !== d.menuSig) { d.menuSig = sig; ws.send(JSON.stringify({ t: "menu", menu })); }
        // The reply being written right now, read off the screen (the transcript only gets it when it is complete).
        // A long reply scrolls: the screen then holds only its tail. Each tail overlaps what was seen before, so the
        // text is kept from its beginning and only the new part is appended.
        const live = menu ? null : liveText(p.lines(), p.cols);
        let acc = "";
        if (live) {
          acc = liveMerge(d.liveAcc || "", live);
          if (acc.length > 60_000) acc = acc.slice(-60_000);
        }
        d.liveAcc = acc;
        if (acc !== (d.liveSig || "")) { d.liveSig = acc; ws.send(JSON.stringify({ t: "live", text: acc, ...(live?.settled ? { settled: true } : {}) })); }
        // A foreground shell command in progress: how long, how many lines so far (shown on its tool box).
        const run = menu ? null : liveTool(p.lines()); const runSig = run ? `${run.secs}:${run.lines}` : "";
        if (runSig !== (d.runSig || "")) { d.runSig = runSig; ws.send(JSON.stringify({ t: "run", run })); }
      };
      let tick = 0;
      d.timer = setInterval(() => {
        try {
          if (tick++ % 2 === 0) { const n = d.tail.readNew(); if (n.length) { ws.send(JSON.stringify({ t: "events", evs: n })); } sendShelf(); }
          sendMenu();
        } catch {}
      }, 350);
    }
  },
  message(ws: ServerWebSocket<WsData>, msg: string | Buffer) {
    const d = ws.data;
    if (d.kind === "proxy" || d.kind === "tail") { // page in front / in the background (the hub notes it for relayed streams too)
      if (typeof msg === "string" && msg.length < 40 && msg.startsWith('{"t":"vis"')) {
        try { d.visible = !!JSON.parse(msg).v; } catch {}
        if (d.kind === "tail") ws.send('{"t":"alive"}');      // the page asks this way whether its stream still leads here (streamsAlive)
      }
    }
    if (d.kind === "proxy") { if (d.up?.readyState === 1) d.up.send(msg); else if (d.queue.length < 200) d.queue.push(msg); return; }
    if (d.kind !== "pty") return;
    const p = ptys.get(d.key); if (!p) return;
    let m: any; try { m = JSON.parse(String(msg)); } catch { return; }
    p.lastClientAt = Date.now();
    if (m.t === "in" && typeof m.d === "string") { agentCleared(d.key); if (opensOverview(d.key, p, m.d)) { try { ws.send(JSON.stringify({ t: "blocked", why: "overview" })); } catch {} } else p.write(m.d); }
    else if (m.t === "resize") p.resize(m.cols, m.rows);
    else if (m.t === "redraw") p.nudge();
  },
  close(ws: ServerWebSocket<WsData>) {
    openSockets.delete(ws);
    const d = ws.data;
    if (d.kind === "pty") { const p = ptys.get(d.key); if (p) { p.clients.delete(ws); p.lastClientAt = Date.now(); } }
    else if (d.kind === "proxy") { try { d.up?.close(); } catch {} }
    else if (d.timer) clearInterval(d.timer);
  },
  idleTimeout: 120, sendPings: true, perMessageDeflate: true,
};

// ───────────────────────────── plug-ins ─────────────────────────────
// Optional features kept outside this repo (e.g. a private Q&A layer): "plugins": ["/path/to/plugin.ts"] in config.json.
// The module's default export receives the context below and returns a Plugin. It runs with this server's full
// rights — list only code you wrote or trust. A plug-in that fails to load is skipped (logged), never fatal.
export type PluginCtx = {
  run: typeof run; claudeBin: string; home: string; dataDir: string;
  parseBgId: (code: number, text: string) => string | null;
  listJobs: () => Job[]; jobState: (j: Job) => string; refreshJobs: () => void;
  notify: (n: Note) => Promise<unknown>; json: typeof json; log: (msg: string) => void;
};
export type Plugin = {
  name: string;                                     // [\w-], used in /api/p/<name>/ and /plugins/<name>.js|css
  ui?: string; css?: string;                        // absolute paths of its browser module / stylesheet
  api?: (sub: string, r: { method: string; url: URL; body: any; who: string }) => Response | undefined | Promise<Response | undefined>;
  onSessionChange?: (j: Job, state: string, prev: string | undefined, at: { url: string; key: string }) => boolean; // true = handled, skip the default push
};
const pluginCtx = (name: string): PluginCtx => ({
  run, claudeBin: CLAUDE_BIN, home: HOME, dataDir: DATA_DIR, parseBgId: (c, t) => parseBgId(c, t), listJobs, jobState: jobStateOf,
  refreshJobs: () => { agentsCache.invalidate(); jobsSnap.at = 0; }, notify: sendAll, json, log: (m) => console.log(`[${name}] ${m}`),
});
for (const spec of Array.isArray(CONFIG.plugins) ? CONFIG.plugins : []) {
  const file = expandHome(String(spec));
  try {
    const mod = await import(file);
    const pl: Plugin = await mod.default(pluginCtx(basename(file)));
    if (!pl || !/^[\w-]{1,32}$/.test(pl.name || "") || plugins.some((x) => x.name === pl.name)) throw new Error("missing, invalid or duplicate name");
    plugins.push(pl); console.log(`[plugin] ${pl.name} (${file})`);
  } catch (e: any) { console.error(`[plugin] could not load ${file}: ${e?.message || e}`); }
}

function tailscaleIP(): string | null {
  const r = runSync([TAILSCALE, "ip", "-4"], { timeoutMs: 5000 });
  const ip = r.out.trim().split("\n")[0]; return /^100\./.test(ip) ? ip : null;
}
const hosts = ["127.0.0.1"]; if (BIND_TS) { const ip = tailscaleIP(); if (ip) hosts.push(ip); else console.warn("[quarterdeck] no Tailscale IP; loopback only"); }
for (const hostname of hosts) {
  Bun.serve({ hostname, port: PORT, fetch: serve as any, websocket: websocket as any });
  console.log(`[quarterdeck] listening http://${hostname}:${PORT}  (owner=${OWNER})`);
}
console.log(`[quarterdeck] build ${BUILD} (protocol ${PROTOCOL})`);
// "watchdogSeconds" in config.json (default 45, 0 = off): a main thread stuck that long gets the process restarted.
const WATCHDOG_S = Number(process.env.QUARTERDECK_WATCHDOG ?? CONFIG.watchdogSeconds ?? 45);
if (startWatchdog(WATCHDOG_S)) console.log(`[quarterdeck] watchdog: restart if unresponsive for ${WATCHDOG_S} s`);
