// UI language. The English text is the key; a missing translation falls back to English, so a new string never
// breaks the page — it just shows in English until someone adds it here. {name} = a value filled in at runtime.
// Language: "lang" in the server's config.json ("en" default, "zh"); a device can override it (stored locally).
// Convention: every key is a plain quoted string ("…" or '…') — no computed keys, no bare names, no template strings —
// and is written once (test/i18n.test.ts).
let lang = "en";
export const getLang = () => lang;
export function setLang(l) { lang = DICT[l] ? l : "en"; document.documentElement.lang = lang === "zh" ? "zh-CN" : "en"; }
export function t(key, vars) {
  let s = DICT[lang]?.[key] || en[key] || key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}
// Static text in index.html: data-i18n (text), data-i18n-title, data-i18n-placeholder. The English original is kept
// on the element, so switching language back and forth works.
export function translateStatic(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) { el.dataset.i18nKey ??= el.textContent; el.textContent = t(el.dataset.i18nKey); }
  for (const a of ["title", "placeholder"]) for (const el of root.querySelectorAll(`[data-i18n-${a}]`)) {
    const k = `i18nKey${a[0].toUpperCase()}${a.slice(1)}`; el.dataset[k] ??= el.getAttribute(a) || ""; el.setAttribute(a, t(el.dataset[k]));
  }
}

const zh = {
  // header, tabs, dialogs (index.html)
  "Back to dashboard": "返回首页", "Switch session (⌘K)": "切换会话（⌘K）", "Chat": "对话", "Terminal": "终端", "Split": "分屏", "Changes": "改动",
  "Enable notifications": "开启通知", "New session (Alt+N)": "新建会话（Alt+N）", "＋ New": "＋ 新建", "Filter sessions…": "筛选会话…",
  "↓ latest": "↓ 最新", "earlier messages": "更早的消息", "Send": "发送", "New background session": "新建后台会话", "Machine": "机器", "Account": "账号", "Project": "项目",
  "Filter projects…": "筛选项目…", "Folder": "文件夹", "Name (optional)": "名称（可选）", "Prompt": "任务", "Permission mode": "权限模式",
  "Cancel": "取消", "Start": "开始", "Jump to session…  (↑↓ Enter)": "跳到会话…（↑↓ 回车）", "Language": "语言", "Look": "外观", "Classic": "经典", "Soft": "柔和", "report not saved": "汇报没存下来", "report not delivered": "汇报没送达", "Top that day": "当天最多", "back to today": "回到今天", "Show this day": "看这一天", "nothing written that day": "当天没有输出", "no list for this day": "这一天没有排行", "Notify me": "通知我", "always": "总是", "only when it needs me": "只在需要我时", "never": "不通知", "off": "关", "Quiet hours (no “finished” notifications)": "免打扰时段（不推送「完成」）", "notifications off for this session": "这个会话不通知", "notifies only when it needs you": "只在需要你时通知",
  // states
  "working": "运行中", "blocked": "等你", "done": "完成", "failed": "失败", "stopped": "已停止",
  // accounts
  "default": "默认", "not logged in": "未登录",
  // in-page notices
  "needs you": "需要你", "Notifications are on for this device — tap to turn them off": "这台设备已开通知——点一下关闭",
  "Notifications are off for this device — tap to turn them on": "这台设备已关通知——点一下开启",
  "{m}: Claude Code {v} is older than {n} on your other machines.": "{m}：Claude Code {v} 比其他机器上的 {n} 旧。",
  "Update to {v}": "更新到 {v}", "Runs the official 'claude update' on that machine": "在那台机器上执行官方的 claude update",
  "Update Claude Code on {m} now?\nIt runs the official 'claude update' there. Sessions that are running keep the old version until they are restarted.": "现在更新 {m} 上的 Claude Code？\n会在那台机器上执行官方的 claude update。正在运行的会话在重启之前仍用旧版本。",
  "{m}: Claude Code is now {v}": "{m}：Claude Code 现在是 {v}",
  "Notifications are off on this device. Tap the bell to turn them on again.": "这台设备的通知已关闭。再点铃铛可以重新开启。",
  
  "Push needs the HTTPS address, opened from the Home Screen app (see README)": "推送需要用 HTTPS 地址，并从主屏幕 App 打开（见 README）",
  "Push needs HTTPS or localhost (see README)": "推送需要 HTTPS 或 localhost（见 README）",
  "This browser has no Web Push. On iPhone: Share → Add to Home Screen, then open Quarterdeck from the Home Screen.": "这个浏览器不支持网页推送。iPhone 上：分享 → 添加到主屏幕，再从主屏幕打开 Quarterdeck。",
  "Notifications were not allowed": "没有允许通知", "Test sent to {n} device(s)": "测试已发到 {n} 台设备", "Push setup failed: {e}": "推送设置失败：{e}",
  // session lists
  "Needs you": "等你处理", "Running": "运行中", "Finished": "已结束", "Interactive": "交互会话", "persistent shell": "常驻 shell",
  "shell on {m}": "{m} 上的 shell", "persistent shell (tmux)": "常驻 shell（tmux）", "show {n} more": "再显示 {n} 个", "none": "无",
  "Finished background sessions": "已结束的后台会话", "Finished sessions": "已结束的会话", "Close and remove from the list (transcript is kept)": "关闭并从列表移除（对话记录保留）",
  "Close session": "关闭会话", "{n} attached": "{n} 个已连接", "{n} win": "{n} 个窗口", "nothing waiting on you": "没有在等你的",
  "Interactive sessions (resume)": "交互会话（可续接）", "no tmux sessions": "没有 tmux 会话", "Open shell (tmux “quarterdeck”)": "打开 shell（tmux「quarterdeck」）",
  "{m} is offline": "{m} 离线", " (last seen {t} ago)": "（{t} 前最后在线）",
  ": its sessions are shown as they were, and actions on them wait until it is back.": "：它的会话按最后一次的状态显示，对它的操作要等它恢复。",
  "Hide this hint": "不再显示", "Hide hint": "隐藏提示",
  "Open any session to get <b>Chat</b> · <b>Terminal</b> · <b>Split</b> (both side by side) · <b>Changes</b> (this session's diffs).": "打开任一会话可用 <b>对话</b> · <b>终端</b> · <b>分屏</b>（两者并排）· <b>改动</b>（这个会话改了哪些文件）。",
  "switch session": "切换会话", "switch view": "切换视图", "new": "新建", "type a message": "输入消息",
  '"{name}" is still running or waiting for you.\nStop it and remove it from the list?': "「{name}」还在运行或在等你。\n停止并从列表移除？",
  'Remove "{name}" from the list?': "把「{name}」从列表移除？",
  '(The transcript is kept — resume it later from "Interactive sessions".)': "（对话记录会保留，之后可在「交互会话」里续接。）",
  "removed": "已移除",
  // overview
  "building usage stats…": "正在生成用量统计…", "Quota {name} (7d)": "额度 {name}（7 天）", "no 5-hour limit": "无 5 小时限制",
  "5-hour window {p}%": "5 小时窗口 {p}%", "; snapshot {h}h old": "；快照 {h} 小时前", "snapshot {h}h old (updates only when Codex is used)": "快照 {h} 小时前（只在用 Codex 时更新）",
  "Quota {name}": "额度 {name}", "login expired — sign in to this account again": "登录失效，请重新登录这个账号", "; data is {h}h old": "；数据停在 {h} 小时前",
  "Quota unavailable": "额度不可用", "data is {h}h old": "数据停在 {h} 小时前", " (collector error)": "（采集出错）", "; not showing stale numbers": "，不显示旧数字",
  "Quota": "额度", "no data": "无数据", "Accounts": "账号", " · until {d}": " · 到 {d}", "Account {id} not logged in": "账号 {id} 未登录", "run": "运行",
  "Today · {out} out · {turns} turns · {done} done": "今天 · 输出 {out} · {turns} 回合 · 完成 {done}", " · quota {q}": " · 额度 {q}",
  "Today": "今天", "stats updated just now": "统计刚刚更新", "stats updated {t} ago": "统计更新于 {t} 前",
  "done today": "今天完成", "active sessions": "活跃会话", "your messages": "你发的消息", "Claude turns": "Claude 回合", "{n} tool calls": "工具调用 {n} 次",
  "output tokens": "输出 tokens", "All machines": "所有机器", "out": "输出", "in": "读入", "not counted (offline): {m}": "未计入（离线）：{m}", "input tokens": "读入 tokens", "{n} from cache": "其中缓存命中 {n}",
  "Output tokens per day (14 days)": "每天输出 tokens（14 天）", "Active sessions per day (14 days)": "每天活跃会话（14 天）",
  "output {o} · input {i}": "输出 {o} · 读入 {i}", "{t} turns · {n} tool calls": "{t} 回合 · 工具 {n} 次", "{s} active sessions · {p} messages from you": "活跃会话 {s} · 你发的消息 {p}",
  "Top sessions by tokens today": "今天最耗 tokens 的会话", "Collapse": "收起",
  // machines
  "{m} runs an older Quarterdeck": "{m} 运行的是旧版 Quarterdeck", " (protocol {p}, this page expects {e})": "（协议 {p}，本页需要 {e}）", ": deploy the update to it.": "：请给它部署更新。",
  "{m}: disk almost full — {p}% free ({g} GB).": "{m}：磁盘快满了——剩 {p}%（{g} GB）。", "{m}: Claude account {a} is logged out.": "{m}：Claude 账号 {a} 已登出。",
  "{m}: Claude login ({a}) expires today.": "{m}：Claude 登录（{a}）今天到期。", "{m}: Claude login ({a}) has expired — sessions on it are refused.": "{m}：Claude 登录（{a}）已过期，这个登录下的会话会被拒绝。", "On that machine, run {c}": "在那台机器上运行 {c}", "profile": "配置", "{m}: Claude login ({a}) expires in {n} days.": "{m}：Claude 登录（{a}）{n} 天后到期。",
  "no machine data": "没有机器数据", " (older version)": "（旧版本）", "disk {p}% free": "磁盘剩 {p}%", "load {l}/{c}": "负载 {l}/{c}", "mem {p}%": "内存 {p}%",
  "login until {d}": "登录到 {d}",
  // session header
  "Details and actions": "详情和操作", "Stop": "停止", "× Close": "× 关闭", 'Stop session "{name}"? (The conversation is kept.)': "停止会话「{name}」？（对话会保留。）",
  "interactive transcript": "交互会话记录", "Account that resumes this conversation": "用哪个账号续接这段对话",
  "Resume in background": "在后台续接", "persistent — closing this page does not stop it": "常驻——关掉页面不会停止它",
  "Message → resumes this session in the background…": "输入消息 → 在后台续接这个会话…", "Message…  (Enter send · Shift+Enter newline)": "输入消息…（回车发送 · Shift+回车换行）", "Message…": "输入消息…",
  // chat
  "loading…": "加载中…", "(older messages omitted)": "（更早的消息已省略）", "Load earlier messages": "加载更早的消息", "sending…": "发送中…",
  "not confirmed yet": "尚未确认", "live connection lost — reconnecting…": "实时连接断开，正在重连…", "can't open this session's transcript (not found on that machine) — still trying; the Terminal view works": "打不开这个会话的对话记录（那台机器上没找到），仍在重试；终端视图可以正常用", "Claude is working": "Claude 正在工作",
  "sent — waiting for Claude to pick it up…": "已发送，等 Claude 接手…", "background": "后台", "{n} in background": "后台运行 {n} 个", "finished": "已结束", "running": "运行中",
  "{n} steps": "{n} 步", "sub-agent": "子代理", "sub-agent running": "子代理运行中", "(output file no longer exists)": "（输出文件已不存在）",
  "(no output yet)": "（还没有输出）", "(empty)": "（空）", "(no output)": "（无输出）", "error": "出错", "updated {t} ago": "{t} 前更新", "updated just now": "刚刚更新",
  "new since {t}": "{t} 之后的新消息",
  // changes
  "{n} file(s) edited by this session": "这个会话改了 {n} 个文件", "diff vs HEAD, current disk state": "对比 HEAD，磁盘当前状态",
  "This session hasn't edited any files.": "这个会话没有改过文件。", "no uncommitted changes (already committed or reverted)": "没有未提交的改动（已提交或已还原）",
  "no diff available": "没有可显示的差异", "{n} unchanged (already committed or reverted)": "{n} 个没有变化（已提交或已还原）",
  // terminal, key bar, composer
  "[process exited — reopen the session to restart it]": "[进程已退出——重新打开会话即可重启]", "[disconnected — reconnecting in {s}s]": "[连接断开——{s} 秒后重连]",
  "⟳ redraw": "⟳ 重绘", "sent": "已发送", "latest": "最新", "Show the thread": "展开对话串", "Hide the thread": "收起对话串", "Narrower / wider": "调整宽度", "Open the conversation": "进入对话", "Stop the {n} running sessions of this project": "停止这个项目里正在运行的 {n} 个会话", "Threads": "对话串", "Projects": "项目", "Message to {n}…": "对 {n} 说…", "this project has no threads yet": "这个项目还没有对话串", "it asks you — open it": "它在问你，点开回答", "Open": "打开", "starting…": "启动中…", "nothing to show yet": "还没有内容", "Look inside": "展开对话", "Close": "收起", "reads": "读", "waits for your answer": "在等你回答", "Open to answer": "打开回答", "The question changed — look again": "问题变了，请再看一下", "Permissions of its Claude threads": "它的 Claude 对话串的权限", "auto — works on its own, asks before risky steps and new websites": "auto：自己干活，有风险的步骤和新网站会先问", "bypass — never asks": "bypass：从不询问", "Applies to threads started from now on. A thread that is running keeps the mode it started with; “Continue in a new session” moves it to this one.": "对之后新开的对话串生效。正在运行的串保持启动时的模式；用「换新会话接着做」可以把它换到这个模式。", "task finished": "已完成", "Finished tasks": "已完成", "Mark finished": "完成", "Open again": "重新启用", "Out of the way and not counted; its session is kept": "收起并不再占名额；会话保留", "Waiting for your answer": "等你回答", "Ready to merge": "待合并", "Working": "运行中", "Stopped": "已停下", "Finished threads — on the project page": "已完成的对话串，在项目页查看", "marks finished": "标记完成", "opens again": "重新启用", "Budget: million tokens a day (0 = none)": "预算：每天多少百万 token（0 = 不限）", "Pause when the account's quota reaches % (0 = never)": "账号额度用到百分之几时暂停（0 = 不暂停）", "Over the budget the project is paused and you are told; resuming lets it run for the rest of the day.": "超过预算时项目暂停并通知你；点恢复后当天不再拦。", "today {d}": "今天 {d}", "7 days {w}": "7 天 {w}", "7 days": "7 天", "Tokens used by the coordinator and its Claude threads (cache reads not counted)": "协调者和它的 Claude 对话串用掉的 token（不含缓存读取）", "today": "今天", "asks for a review": "请求复核", "Review by Codex": "让 Codex 复核", "Review by Claude": "让 Claude 复核", "A second look by a session that did not write it; the verdict goes to the coordinator": "由没写这段代码的会话再看一遍；结论报给协调者", "{n} files also changed by {w}": "有 {n} 个文件 {w} 也改了", "(cut — the change is longer)": "（已截断，改动更长）", "no diff": "没有改动", "Codex threads: with “bypass” they never ask either, but stay inside Codex's sandbox (they write only in the project folder and temp folders).": "Codex 对话串：选 bypass 时同样不再询问，但仍在 Codex 的沙箱里（只能写项目文件夹和临时文件夹）。", "Tell the coordinator when a thread has worked this many minutes without a report (0 = never)": "一条串运行超过多少分钟还没汇报，就提醒协调者（0 = 不提醒）", "quiet for {d}": "{d}没有动静", "Nothing new in its record for that long: a long command, or it hangs": "它的记录这么久没有新内容：可能是一条很长的命令，也可能卡住了", "Sounds: a chime when a session finishes, a lower one when something waits for you": "提示音：会话做完时一声，有事等你时一声较低的", "Sounds on: a chime when a session finishes, a lower one when something waits for you": "提示音已开：会话做完时一声，有事等你时一声较低的", "Read the latest reply aloud": "把最新回复读出来", "(code left out)": "（代码略）", "nothing to read yet": "还没有可读的回复", "renames": "改名", "notes": "记笔记", "looks at its threads": "查看各对话串", "context": "上下文", "Context in use. It compacts by itself near the limit; a fresh session with a handoff note keeps more than a compaction does.": "已用的上下文。接近上限时会自动压缩；换一个带交接说明的新会话，比压缩保留得更多。", "Continue in a fresh session": "换新会话接着做", "Ask it for a handoff note and start a new session from that": "让它写一份交接说明，然后从这份说明开一个新会话", "Continue \"{name}\" in a fresh session?\nThis session is asked to write a handoff note; a new session then starts from it in the same folder with the same name. This one stays, marked handled.": "把「{name}」换到一个新会话里接着做？\n会先让这个会话写一份交接说明，然后在同一目录用同样的名字开一个新会话，从这份说明接上。这个会话保留，标为已处理。", "Asked for the handoff note — the new session starts when it is written": "已请它写交接说明，写完后新会话会自动启动", "writing its handoff note…": "正在写交接说明…", "starting the new session…": "正在启动新会话…", "handover failed": "交接失败", "Try again": "重试", "continued in a new session": "已换到新会话", "Start a new session": "新开一个会话", "Sessions that become its threads": "作为它的对话串的会话", "the short name the coordinator uses for it": "协调者称呼它用的短名字", "no other sessions in this folder": "这个目录下没有其他会话", "Make this a project": "建成项目", "One conversation that hands work to Claude and Codex threads, is told when they stop, and comes to you with what needs you.": "一个对话，把活分给 Claude 和 Codex 的对话串，在它们停下时收到汇报，需要你时来找你。", "Coordinator": "协调者", "starting": "启动中", "stopped (thread)": "已停下", "asks you": "在问你", "closed": "已关闭", "{n} of {m} threads": "对话串 {n}/{m}", "{n}/{m} round trips this hour": "本小时来回 {n}/{m}", "Full conversation": "完整对话", "Settings": "设置", "Resume": "继续", "Pause": "暂停", "Paused": "已暂停", "Forget the coordinator set-up; the sessions stay": "移除协调者设置；会话保留", "Nothing is started or sent, and reports wait, until you resume.": "继续之前，不会开新串、不会发消息，汇报先等着。", "the coordinator has not said anything yet": "协调者还没有说话", "Tell the project what you want…": "对这个项目说…", "may be waiting in its terminal (a folder Codex has not seen asks to be trusted)": "可能在它的终端里等你（Codex 没见过的目录会先问是否信任）", "to merge": "待合并", "{n} commits": "{n} 个提交", "{n} uncommitted changes stay behind": "另有 {n} 处未提交的改动不会被合并", "Merge": "合并", "merged": "已合并", "Project settings": "项目设置", "Save": "保存", "Start the coordinator": "启动协调者", "Name": "名称", "About this project (given to the coordinator and to every thread)": "项目说明（会交给协调者和每个对话串）", "Threads at most": "对话串上限", "The same project on other machines, one per line as machine:folder ({m})": "这个项目在其他机器上的位置，每行一个，格式 机器:目录（{m}）", "saved": "已保存", "The coordinator is starting": "协调者正在启动", "Remove the coordinator set-up of this project?\nIts sessions stay as ordinary sessions; nothing is deleted.": "移除这个项目的协调者设置？\n它的会话会作为普通会话保留，不删除任何东西。", "Merge the work of thread {n} into the project folder?": "把对话串 {n} 的成果合并进项目目录？", "Projects with a coordinator": "有协调者的项目", "{n} threads": "{n} 个对话串", "{n} working": "{n} 个在工作", "{n} to merge": "{n} 个待合并", "paused by you": "由你暂停", "the coordinator's session was closed": "协调者的会话已被关闭", "Pinned": "置顶", "Handled": "已处理", "Finished — to look at": "已结束 · 待看", "all handled": "全部已处理", "nothing left to look at": "没有待看的了", "Mark every finished session here as handled": "把这里所有已结束的会话标为已处理", "Mark {n} finished sessions as handled?": "把 {n} 个已结束的会话标为已处理？", "Handled — take it out of this list": "已处理：从这个列表里收起", "Handled — it comes back when it says something new": "已处理：它说了新的话才会再出现", "This question stays until it is answered": "这个问题要回答后才会消失", "Back to the sessions to look at": "放回待看", "Open this project": "打开这个项目", "All projects": "全部项目", "New session here": "在这里新建会话", "Stop all ({n})": "全部停止（{n}）", "Stop {n} sessions in this project? (The conversations are kept.)": "停止这个项目里的 {n} 个会话？（对话会保留。）", "Memory a session here loads": "这里的会话会加载的记忆", "Pin to the top of the lists": "置顶", "Unpin": "取消置顶", "{m}: the self-check of {d} failed: {f}": "{m}：{d} 的自检未通过：{f}", "Codex is working": "Codex 正在工作", "sent — waiting for Codex to pick it up…": "已发送 — 等 Codex 接手…", "{v} is out": "已有 {v}", "Codex on that machine was not installed with npm or Homebrew: update it there by hand": "这台机器上的 Codex 不是用 npm 或 Homebrew 安装的，需要在那台机器上手动更新", "{m}: Codex is now {v}": "{m}：Codex 现在是 {v}", "Update Codex on {m} now?\nIt runs '{c}' there. Codex sessions that are running may have to be restarted.": "现在更新 {m} 上的 Codex？\n会在那台机器上运行「{c}」。正在运行的 Codex 会话可能需要重启。", "Agent": "助手", "open in a terminal": "终端已打开", "Open in a terminal": "在终端里打开", "Codex is starting in a terminal": "Codex 正在终端里启动", "Message → resumes this Codex session in a terminal…": "发消息 → 在终端里续接这个 Codex 会话…", "Pasted into the terminal but not submitted — open the Terminal view and press ⏎": "文字已贴进终端但没有提交——请到终端页按一下 ⏎", "Message from {name}": "来自 {name} 的消息", "{d}/{n} tasks done": "任务 {d}/{n} 已完成", "{n} lines of output": "已输出 {n} 行", "Type your own answer…": "输入你自己的回答…", "Attach a picture or file": "添加图片或文件", "Remove": "移除", "At most {n} files per message": "每条消息最多 {n} 个文件", "{name} is larger than 25 MB": "{name} 超过 25 MB", "Saved outside the project folder: Claude will ask before reading it": "已存到项目目录之外：Claude 读取前会先询问", "Resume this conversation as a background session? (If it is still open in a terminal, Claude starts a copy.)": "把这段对话作为后台会话续接？（如果它还在某个终端里开着，Claude 会另起一份。）",
  "resumed": "已续接", "started": "已开始",
  // menus in chat
  "Check the answers, then tap “Submit answers”": "核对答案，然后点「Submit answers」", "Tick as many as you like, then tap Next ›": "可以多选，选完点「下一步 ›」", "Tick as many as you like, then tap Submit": "可以多选，选完点「提交」", "Submit ✓": "提交 ✓",
  "Pick one — it moves to the next question": "选一个，会自动进入下一题", "‹ Back": "‹ 上一步", "Next ›": "下一步 ›", "waiting for your choice": "等你选择", "⏎ Enter": "⏎ 回车",
  // new-session dialog
  "A session": "一个会话", "A project (with a coordinator)": "建成项目（带协调者）", "New project": "新建项目", "Continue": "继续", "Make this session a project": "把这个会话建成项目", "Open its page": "打开它的页面", "This folder has a project already: {name}": "这个文件夹已经有项目了：{name}",
  "Its folder {dir} has a project already ({name}). Choose a different folder for the new project, a subfolder for example. The session “{s}” stays where it is.": "它所在的文件夹 {dir} 已经有项目了（{name}）。请给新项目另选一个文件夹，比如它的子文件夹。会话「{s}」留在原处不动。",
  "recent": "最近", "has its own CLAUDE.md": "有自己的 CLAUDE.md", "only a folder above it is trusted; background sessions need this folder itself": "只有上级文件夹被信任；后台会话需要这个文件夹本身被信任",
  "not trusted yet": "尚未信任", "untrusted": "未信任", "no match: type the folder below": "没有匹配：在下面直接输入文件夹",
  "Memory this session loads, top to bottom": "这个会话会加载的记忆（从上到下）", "no CLAUDE.md or memory files for this folder": "这个文件夹没有 CLAUDE.md 或记忆文件",
  "⚠ Not trusted yet: a background session can't start here until Claude Code trusts this folder itself": "⚠ 尚未信任：Claude Code 信任这个文件夹本身之前，后台会话不能在这里启动",
  " (a folder above it is trusted, but that doesn't count for background sessions)": "（上级文件夹被信任，但对后台会话不算数）",
  "Open Claude here to trust it": "在这里打开 Claude 来信任它", "no match": "没有匹配",
  "← does nothing here: Claude's session overview is the Quarterdeck home page": "这里按 ← 不起作用：会话总览就是 Quarterdeck 首页", "Notifications reach no device since {d} ({n} not delivered): the phone's subscription ended. Open Quarterdeck on the phone and tap 🔔.": "从 {d} 起通知发不到任何设备（已有 {n} 条没送达）：手机上的订阅失效了。在手机上打开 Quarterdeck，点一下 🔔。",
  "updating…": "更新中…", "A new version is ready — tap to reload": "有新版本——点这里刷新",
  "global": "全局", "global rules": "全局规则", "parent": "上级", "parent rules": "上级规则", "this folder": "本文件夹", "this folder rules": "本文件夹规则", "auto-memory": "自动记忆",
  // voice mode
  "Voice mode": "语音模式", "on": "开", "Voice mode is on": "语音模式已打开", "Turn voice mode off": "关闭语音模式", "Reading…": "正在朗读…", "Stop reading": "停止朗读", "{n} earlier skipped": "跳过了前面 {n} 条",
  "Reads on when you have finished writing": "等你写完再继续朗读", "Send after a pause": "停顿后发送", "Sending in {n}…": "{n} 秒后发送…", "Read it now": "现在朗读", "Do not show this again": "不再显示",
  "The browser did not let the page speak. It has to be started by a tap:": "浏览器没有让页面出声，需要你点一下才能开始：", "The device's voice did not work ({why}).": "设备的语音没有工作（{why}）。", "If you hear nothing, check silent mode and the volume": "如果听不到声音，请检查静音模式和音量",
  "To dictate: press Fn (🌐) twice, or the microphone key": "口述：连按两下 Fn（🌐）键，或按麦克风键", "To dictate: tap the microphone on the keyboard": "口述：点键盘上的麦克风", "To dictate: press Win + H": "口述：按 Win + H",
  // a thread's report
  "machine offline": "机器离线", "Result:": "结果：", "Needs you:": "需要你决定：", "Not verified:": "没验证：", "Show all": "显示全部", "Show less": "收起", "Files ({n})": "文件（{n}）",
  // the previous home page beside the sidebar: project cards, the statistics in one line
  "Quota (7d)": "额度（7 天）", "Activity · last {n} days": "活动 · 最近 {n} 天", "less": "少", "more": "多", "{n} output tokens": "输出 {n} tokens", "The hourly figures are being worked out…": "正在计算每小时的数字…",
  "{d}, {a}–{b}: {n} tokens": "{d} {a}–{b} 点：{n} tokens", "tokens written per hour": "每小时输出的 tokens", "all machines": "所有机器", "without {m}": "不含 {m}", "tokens written": "tokens 输出",
  "about {n}× a usual day": "约为平常一天的 {n} 倍", "about a usual day": "和平常差不多", "a quiet day so far": "到现在比平常少", "high": "偏高", "very high": "很高", "signed out": "已退出登录", "snapshot is {h} hours old": "快照是 {h} 小时前的",
  "Top today": "今天最多", "Models": "模型", "{n} active sessions": "{n} 个活跃会话", "{n} messages from you": "你发了 {n} 条消息", "{n} turns": "{n} 个回合", "{n} input tokens": "读入 {n} tokens", "All statistics": "全部统计",
  // the turn dots under a finger, and the contents behind them
  "you": "你", "compacted": "已压缩", "Earlier messages": "更早的消息", "Lift to load more": "松手加载更多", "Lift: back to where you were": "松手：回到原来的位置", "In this conversation": "这个对话里",
  // the viewer: a picture or a file over the page
  "← Back": "← 返回", "Open in the browser": "在浏览器中打开", "Copy link": "复制链接", "Link copied": "链接已复制", "Could not copy": "复制失败", "Download": "下载", "Save or share…": "存储或分享…", "Close (Esc)": "关闭（Esc）",
  "Previous picture": "上一张", "Next picture": "下一张", "Picture": "图片", "Loading…": "加载中…", "no connection": "连接不上", "It could not be loaded: {why}": "加载失败：{why}", "This file is not there, or not there any more.": "没有这个文件，或者它已经不在了。",
  "This picture cannot be shown here.": "这张图片在这里显示不了。", "This kind of file cannot be shown here.": "这种文件在这里显示不了。", "Only the beginning is shown. Download it to see all of it.": "只显示了开头，下载后可看全部。",
  "A phone or tablet may show the first page only. Download it to see all of it.": "手机和平板上可能只显示第一页，下载后可看全部。",
  // a file that a session shows for some hours
  "Files to look at · {n}": "要看的文件 · {n}", "Show me the files": "把要我看的文件摆出来", "Sends this to the session:": "会发给这个会话：",
  "Show me the files you want me to look at. Choose them yourself: what you have made or found in this conversation that I should see. For each one, run this command exactly as written, with the path of the file between the single quotes:\n\n{qd} show 'FILE'\n\nEach file then appears in this conversation with a button to open it. It takes pictures (PNG, JPEG, WebP), PDF, plain text (.txt, .log) and Markdown (.md), up to 10 MB. If it refuses a file, name it with its path and say that it cannot be shown here. Say in your message what you have shown. If there is nothing for me to look at, just say so.": "把要我看的文件摆出来。由你来选：这个对话里你做出来或找到的、我该看一眼的文件。每个文件运行一次下面这条命令，照原样写，单引号里填文件的路径：\n\n{qd} show 'FILE'\n\n文件就会出现在这个对话里，带一个打开按钮。它接受图片（PNG、JPEG、WebP）、PDF、纯文本（.txt、.log）和 Markdown（.md），每个不超过 10 MB。如果它拒绝某个文件，就写出文件名和路径，并说明这里不能展示。请在消息里说明你摆出了哪些文件。如果没有要我看的，直接说没有就行。",
  "The file as it is now, not as it was when the report was written": "这是文件现在的内容，不是写报告时的样子", "picture below": "图片在下面", "cannot be shown here": "这里不能展示", "on {m}: cannot be shown here yet": "在 {m} 上：这里暂时不能展示",
  "This is not a file any more, or only a link to one.": "这里已经不是一个文件了，或者只是一个链接。", "This file is empty.": "这个文件是空的。", "This file is too large to be shown here: more than 10 MB.": "这个文件太大，这里不能展示：超过 10 MB。", "This cannot be shown here: what is in the file now is not plain text, or not what its name says.": "这里不能展示：文件现在的内容不是纯文本，或者和它的名字不符。",
  "expires in {t}": "{t}后过期", "expired": "已过期", "{n} min": "{n} 分钟", "{n} h": "{n} 小时", "{n} days": "{n} 天", "less than a minute": "不到一分钟", "A file that was shown here": "这里展示过的一个文件", "This file has expired.": "这个文件已过期。", "This file was taken back.": "这个文件已被撤回。", "taken back": "已撤回", "Take back": "撤回", "Really take back?": "确定撤回？", "Not taken back: {why}": "没有撤回：{why}",
  // the one list and what is selected in it
  "1 thread": "1 条对话串", "{n} need you": "{n} 件等你", "{n} to review": "{n} 件待审查", "{n} more": "还有 {n} 条", "show fewer": "收起", "{n} finished": "已完成 {n} 条",
  "Earlier": "更早", "Asked more than two days ago, and nothing said since. Not counted; it comes back when it says something new.": "两天多以前问的，之后再没说过话。不计数；它说了新的话会自动回来。", "It can only be answered: a question is, or may be, open on its screen": "只能回答：它的屏幕上开着（或可能开着）一个问题",
  "To review": "待审查", "Quiet": "安静", "No project": "不属于项目", "By state": "按状态", "By project": "按项目", "Group the list by project or by state (G)": "按项目或按状态分组（G）", "Its threads": "它的对话串", "Earlier sessions, terminals": "以前的会话、终端",
  "waiting {t}": "等了 {t}", "asked just now": "刚问", "It has gone on since — not marked": "它之后又动过了，没有标记", "The page was closed while this was being sent. See whether it has arrived before you send it again.": "发送时页面关了。再发之前请先看看它是不是已经收到。",
  "stopped halfway — look at the question there": "按到一半停下了，请去看一下那边的问题", "your answer was not sent": "你的答案没有发出", "You had left the conversation": "你已经离开了那个对话", "The question changed": "问题变了", "The plan": "计划", "In the field there now: {x}": "那边输入框里现在是：{x}", "This question cannot be read with certainty here — answer it in the Terminal view.": "这里没有把握读懂这个问题，请在终端视图里回答。", "The cursor is in the text field there, a number would become part of the text.": "那边的光标在输入框里，按数字会变成打字。", "The cursor is in the text field there: write your answer below, or leave the field with ↑ to choose.": "那边的光标在输入框里：在下面写你的答案，或者按 ↑ 离开输入框再选。", "That machine runs an older Quarterdeck, which cannot tell its questions apart — answer in the Terminal view, or update it": "那台机器上的 Quarterdeck 版本较旧，分不清不同的问题。请在终端视图里回答，或先更新它", "That question is no longer open": "那个问题已经不在了", "That question is gone, another one is open now": "那个问题已经不在了，现在问的是另一个", "Without an answer Claude Code blocks this in {t}": "没有回答的话，Claude Code 会在 {t} 后自动拦下", "Without an answer Claude Code goes on in {t}": "没有回答的话，Claude Code 会在 {t} 后自动继续", "your message was not sent": "你的消息没有发出", "not sent: it has started to ask something": "没有发出：它开始问问题了", "Sent to {n}": "已发给 {n}", "It no longer asks. Your reply was not sent:": "它已经不在问了。你的回复没有发出：", "The question changed, your answer was not sent — look again": "问题变了，你的答案没有发出，请再看一下", "This has changed since it was shown — look again": "显示之后又变了，请再看一下", "back at {t}": "{t} 回来", "Back at {t}": "{t} 再提醒", "paused": "已暂停", "ready to merge": "可以合并", "review: problems": "审查有问题", "review: OK": "审查通过", "Review: problems": "审查有问题", "Review: OK": "审查通过", "Not reviewed yet": "还没审查过", "Not verified": "没验证的",
  "Nothing is waiting for you": "没有事等你", "Nothing is waiting for you, {n} to review": "没有事等你，{n} 件待审查", "{n} things are waiting for you": "{n} 件事等你处理",
  "Reply…": "回复…", "Sending in a moment: {what}": "马上发出：{what}", "sending your answer…": "正在发出你的答案…", "Undo": "撤销", "Later": "稍后", "More": "更多", "Come back in": "什么时候回来", "1 hour": "1 小时后", "this evening": "今晚", "tomorrow morning": "明天早上", "Read the review": "看审查", "Project page": "项目页", "What it said last": "它最后说的话",
  "This one has to be answered in the conversation.": "这个问题要到对话里回答。", "Usage": "用量", "Machines": "机器", "A machine needs a look": "有机器需要看一下", "Try the new home page": "试试新首页", "Back to the old home page": "回到旧首页",
  "replaced": "已被接替", "Continued in a new session — tap to open that one": "已在一个新会话里继续——点这里打开那个会话", "Continued in a new session, which has been closed": "已在一个新会话里继续，那个会话已经关闭",
  "Merge refused at {t}: {why}": "{t} 合并被拒绝：{why}", "merge refused": "合并被拒绝", "{m} cannot be reached. {why}": "连不上 {m}。{why}",
  "no open threads": "没有进行中的对话串", "It did not answer in time.": "它没有及时回应。", "It refuses the connection: Quarterdeck is probably not running there.": "它拒绝了连接：那台机器上的 Quarterdeck 可能没有在运行。", "Its name was not found on the network.": "在网络上找不到它的名字。", "No connection: Quarterdeck may not be running there, or its name was not found.": "连接不上：那台机器上的 Quarterdeck 可能没有在运行，或者找不到它的名字。", "There is no way to it over the network.": "网络上没有通往它的路。", "The check was broken off before it answered.": "它还没回应，检查就中断了。", "It answers, but does not accept this machine: check its owner and its Tailscale login.": "它有回应，但不接受这台机器：请检查它的所有者设置和 Tailscale 登录。", "It could not be reached.": "连接不到它。",
  "move": "移动", "open": "打开", "choose": "选答案", "handled": "已处理", "later": "稍后", "undo": "撤销", "by project": "按项目",
  "Project memory": "项目记忆", "{n} new since last tidy": "上次整理后新增 {n} 条", "{n} left out of starting texts": "{n} 条放不进开场文字", "date not known": "日期不详", "Delete": "删除", "Nothing yet. Threads write here what a later one needs to know.": "还没有内容。对话串会把后来者需要知道的事写在这里。", "Delete this entry from the project memory? New threads will not be given it any more.": "从项目记忆里删除这一条？之后的新对话串不会再看到它。",
};
// Where one English word needs two translations, the second use has a key of its own; this is what English shows for it.
const en = { "stopped (thread)": "stopped" };
const DICT = { en, zh };
