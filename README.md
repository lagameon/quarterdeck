# Quarterdeck

**A self-hosted, no-wrapper, no-relay remote for your coding agents.** It works with Claude Code and Codex: your own sessions, on your own machines, reachable only inside your **Tailscale** tailnet — from a phone, an iPad or another laptop.

<p align="center"><img src="docs/img/demo.gif" width="300" alt="A reply typed out live in the Chat view, then a question answered with one tap"></p>

See every session, read it as a chat while the reply is being written, jump into the real terminal, answer Claude's questions with a tap, and get a push notification when a session needs you.

| | |
|---|---|
| ![The list, and beside it a question with its choices and the conversation](docs/img/dashboard-desktop.png) | ![Chat beside the live terminal](docs/img/split-desktop.png) |
| One page for every machine | Chat beside the real terminal |

<p align="center">
<img src="docs/img/dashboard-phone.png" width="230" alt="Phone: what needs you comes first">
<img src="docs/img/chat-phone.png" width="230" alt="Phone: a question from Claude as buttons">
<img src="docs/img/new-session-phone.png" width="230" alt="Phone: pick a project and see the memory the session will load">
</p>

And when one conversation is not enough: give a project a **coordinator** that hands the work to threads — Claude Code and Codex, on any of your machines — and comes back to you with what it needs.

| | |
|---|---|
| ![A coordinated project: the coordinator's conversation with one of its threads beside it](docs/img/project-desktop.png) | <img src="docs/img/project-phone.png" width="230" alt="Phone: a thread's report as a card in the coordinator's conversation"> |
| The coordinator, with one of its threads beside it | A thread's report, on a phone |

## How it differs

Most remotes for coding agents wrap the agent in their own launcher and sync through a relay server. Quarterdeck does neither:

- **No wrapper.** It is built on Claude Code's own background sessions (`claude --bg`, `claude attach`). Sessions you start anywhere — a terminal, a script, another tab — show up by themselves, and what you see in the Terminal view is the real TUI, not a re-implementation.
- **No relay, no account, no cloud.** The server listens on loopback and your Tailscale address only, and admits one Tailscale login: yours. The connection is Tailscale's, encrypted between your devices; there is no server of this project in between, and no service of ours that could be down.
- **No app to install.** A web page you add to the Home Screen, with real push notifications.
- **Several machines, one page.** A desktop, a laptop and a GPU box side by side, with disk, load, GPU, Claude Code version and login expiry for each.
- **Several Claude accounts side by side**, each with its own login and sessions.
- **Small enough to read.** About six thousand lines, no build step, and a [security model](#security-model) written down. Private features go in [plug-ins](#plug-ins), not forks.

What it is not: a replacement for Claude Code's own [Remote Control](https://code.claude.com/docs/en/remote-control) and [cloud sessions](https://code.claude.com/docs/en/claude-code-on-the-web) — if your work can run in the cloud, or one machine under Remote Control is enough, use those. Quarterdeck is for work that has to stay on your own machines: hardware on a desk, a GPU box, several machines and accounts on one page, every background session without connecting each one, and no vendor's or project's server holding the conversation. The full experience (buttons for questions, live typing, changes) is for Claude Code; Codex gets its conversation and a terminal, [other agents](#other-agents) the terminal and notifications. And it has no native app. A longer comparison is on the [project page](https://lagameon.github.io/quarterdeck/compare.html).

> Not affiliated with Anthropic or OpenAI. Quarterdeck runs the unmodified `claude` and `codex` programs you installed and signed in to yourself; it never sees your login, never calls either company's API, and is meant for one person on their own machines. It reads the files those programs write locally and drives their terminals; those are not stable public interfaces (see [Limitations](#limitations)).

## Features

- **One list** — every session and project in exactly one row, by what it needs from you: *Needs you* (the longest waiting first, with the question itself), *To review* (work ready to merge, or a review that found problems), *Working*, *Quiet*. `G` groups the same rows by project. Beside it, on a phone in a sheet from the bottom, the selected row: the question with its choices as buttons or a reply box, the change with *Merge* / *Changes*, the conversation as it goes on. Answer, and the next one that waits is selected. Mark a row *handled* or put it off until *later* (the same on every device); marks and answers can be undone for four seconds. On a phone swipe a row right for *handled*, left for *later* (an hour). Keys: `↑↓`/`J K`, `Enter`, `1–9`, `E`, `H`, `Z`, `G`. Earlier sessions and terminals turn up in the filter and with `⌘K`. The tab title shows how many are waiting. Statistics, machines, language and quiet hours are on the *Usage* page, and there you can go back to the previous home page.
- **Chat view** — the session transcript rendered as a conversation (Markdown, tool calls folded with their output). The reply is typed out while Claude writes it, tables included; a running shell command shows for how long it has run and how many lines it has printed; a message you send while Claude is working appears in its place. Readable on a phone, unlike a TUI.
- **Terminal view** — the real Claude Code TUI (`claude attach <id>`) in xterm.js. One PTY per session on the server, shared by all your devices (tmux-style); the screen is replayed when you reconnect (mosh-style). A key bar provides Esc, ⇧Tab, arrows, 1/2/3, ^C for touch keyboards.
- **Sub-agents & background shells** — an Agent call shows the sub-agent live (running / done, step count, latest tool) and, expanded, its own steps; a background Bash command shows its output tail live and turns ✓ when it finishes.
- **Menus as buttons** — when Claude shows a numbered menu (a question, several questions in a row, a multi-select, a permission prompt), the Chat view shows it as a card of tappable buttons with Back / Next / Submit; the "type your own answer" option is a text field. The server keeps a headless terminal mirror of each attached session to see it.
- **Composer** — works with CJK input methods; text is pasted into the session and submitted.
- **Split view & changes** — on wide screens (≥ 900 px: laptop, iPad landscape) the list, chat beside the live terminal, and a *Changes* tab with the diffs of the files *this* session edited.
- **Continue / start / stop / close** — resume an interactive transcript as a background session, start a new one in a chosen directory, stop one, or close it (×). Closing runs `claude rm`; the transcript stays, so the conversation remains resumable.
- **Push notifications** — Web Push (iOS/iPadOS Home Screen app, desktop browsers) and optionally a Telegram bot, sent by the server when a session becomes *blocked* or *done*. Tapping opens that session. You decide how much: each session can be set to *always / only when it needs me / never*, quiet hours hold back "finished" at night, and a session that works by itself for hours sends at most one "finished" per 15 minutes. Nothing is sent for a session you are looking at.
- **Overview** — today's tiles (running / waiting / done, active sessions, your messages, Claude turns and tool calls, output and input tokens by model) and 14-day charts, built incrementally from your local transcripts. Optional subscription-quota tiles from a [quotad](#optional-quota-tiles)-compatible endpoint.
- **Several accounts** — keep more than one Claude account signed in side by side and pick the account when you start or resume a session; every session shows which account it runs on. See [Several accounts](#several-accounts).
- **Several machines** — one page for the Claude Code sessions on all your machines (e.g. a desktop, a laptop and a Linux workstation): every session shows its machine, and Start / Chat / Terminal / menus / Stop act on the machine it lives on. The dashboard has one line per machine (free disk, load, memory, GPU, Claude Code version, login expiry) and warns about low disk, an expiring login or a machine on an older Quarterdeck. See [Several machines](#several-machines).
- **Project picker** — *New session* lists the chosen machine's projects (folders under `projectRoots`, default `~/Projects`, that contain a `CLAUDE.md`, `.git` or a build file; plus trusted and recently used folders) and shows the memory the session will load: the global `CLAUDE.md`, every `CLAUDE.md` / `CLAUDE.local.md` / `.claude/rules` from the top down to that folder, and the folder's auto-memory index, with sizes. A folder Claude Code does not trust yet gets an *Open Claude here* button (an interactive Claude in the Terminal view, to answer the trust question from a phone). On macOS, privacy-protected folders (Documents, Desktop, Downloads, …) are never opened: touching them from a login service would block on a permission dialog.
- **Slow connections** — responses are compressed, an unchanged listing is answered with an empty reply, the page's own files are kept on the device, and the last known session lists appear at once while fresh ones load. Measured at 250 ms / 750 kbps: reopening the page shows content in about 0.1 s instead of 5 s, and an idle dashboard uses about 0.1 MB a minute instead of 1.4 MB.
- **Languages** — English and Chinese (`lang` in the config; each device can switch for itself). Translations are one file, `public/i18n.js`.
- **Plug-ins** — private features (your own routes, a dashboard block, pages, session buttons) live outside the repo and load from the config, so you never need a fork. See [Plug-ins](#plug-ins).
- **Stays up** — every `claude` / `git` / `tailscale` call runs without blocking and with a timeout; if the server's main thread is ever stuck for 45 s it exits and the service manager starts a fresh one.
- **Pictures and files** — attach a screenshot, a photo or a file to a message (📎, paste, or drop). It is uploaded to the session's machine, into `<project>/.quarterdeck/uploads/` (a folder that ignores itself for git), and Claude Code reads it from there without a permission question; a picture goes to the model as an image. Large photos are made smaller first, HEIC becomes JPEG. Up to 8 files of 25 MB (`uploadMaxMB`) per message; uploads older than 30 days are removed.
- **A coordinator for a project** — one conversation that hands work to Claude Code and Codex threads on your machines, hears back when they stop, and brings you what needs you; you merge a thread's work with a button. See [Projects with a coordinator](#projects-with-a-coordinator).
- **Projects, handled, pinned** — every project (a folder on a machine) has a page of its own with all its sessions, the memory they load, and *New session here*. A finished session you have dealt with is marked *handled* with one tap and leaves the pile to look at until it does something again; a session you keep coming back to can be pinned to the top. These marks are kept on the server, so every device shows the same.
- **Long sessions** — each session shows how full its context is (size, the size at which it compacted last, how often it has compacted), on its card once it is getting full. *Continue in a fresh session* asks a session for a handoff note and starts a new one from it in the same folder, with the same name, model and permission mode; in a coordinated project the new session takes the old one's place.
- **Codex** — your Codex sessions are listed and shown as a conversation; start or resume one from the page (it runs in tmux). See [Other agents](#other-agents).
- **Other agents** — OpenCode, Antigravity CLI or anything else running in a tmux session: watch and drive it in the Terminal view, and get a push when it finishes or needs you, reported by the agent's own hook. See [Other agents](#other-agents).
- **Keyboard** — ⌘K session switcher, Alt+1–4 Chat / Terminal / Split / Changes, Alt+N new session, `/` focus the composer.
- **Sounds and reading aloud** — 🔇/🔈 in the header switches on two chimes (a session finished; something waits for you); 🔊 beside the message box reads the latest reply with the device's own voice, leaving out code and tables.

## Requirements

- macOS or Linux with [Bun](https://bun.sh) ≥ 1.3.10 (uses Bun's built-in PTY — no native modules)
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) with background sessions (`claude --bg`, `claude attach`, `claude agents --json`). Developed against **2.1.31x**.
- [Tailscale](https://tailscale.com) on the host and on every device you use Quarterdeck from
- `tmux` (optional, for the shell / tmux views)

## Install

```bash
git clone https://github.com/lagameon/quarterdeck && cd quarterdeck
bun install
mkdir -p ~/.config/quarterdeck && cp config.example.json ~/.config/quarterdeck/config.json
# edit ~/.config/quarterdeck/config.json — at minimum set "owner" to your Tailscale login
bun server.ts
```

Quarterdeck listens on `127.0.0.1` and on the host's Tailscale IP (port 7690 by default) — never on your LAN. Open `http://<tailscale-ip>:7690` from another device on your tailnet.

To run it as a macOS login service, adapt `com.quarterdeck.server.plist.example`.

### HTTPS (needed for push notifications and "Add to Home Screen")

Browsers only allow Web Push on HTTPS. Tailscale can provide a certificate:

1. Tailscale admin console → **DNS** → enable **HTTPS Certificates**.
2. `tailscale serve --bg --https=8443 http://127.0.0.1:7690`
3. Use `https://<machine>.<tailnet>.ts.net:8443`, and set it as `baseUrl` in the config.
4. **iPhone / iPad:** open that URL in Safari → Share → **Add to Home Screen** → open Quarterdeck *from the Home Screen* → tap 🔕 → Allow. (iOS only offers Web Push to Home Screen apps.) **Desktop:** open the URL and tap 🔕.

## Configuration

`~/.config/quarterdeck/config.json` (environment variables `QUARTERDECK_*` override):

| Key | Default | Meaning |
|---|---|---|
| `owner` | **required** | The one Tailscale login allowed in. Quarterdeck refuses to start without it. |
| `allowedDevices` | — | Tailscale IPs of the only devices let in, e.g. `["100.64.0.1"]`. Without it every untagged device of yours gets in, so set it (or tag your servers) if any of them faces the internet. |
| `port` | `7690` | |
| `bindTailscale` | `true` | Also listen on the Tailscale IP (otherwise loopback only, e.g. behind `tailscale serve`). |
| `baseUrl` | — | Your HTTPS URL; used in notification links and as the Web Push (VAPID) subject. |
| `allowedHosts` | `[]` | Extra Host names to accept (localhost and the machine's Tailscale names/IPs are always allowed). |
| `notifyDone` | `true` | Also notify when a session finishes, not only when it needs you. |
| `hideBody` | `false` | Notifications show neither session names nor text (lock-screen privacy). |
| `doneGapMinutes` | `15` | At most one "finished" notification per session in this many minutes (`0` = no limit). |
| `uploadMaxMB` | `25` | Largest picture or file that can be attached to a message. |
| `claude`, `tailscale` | auto | Paths to the CLIs. |
| `quotaUrl` | — | Optional quota endpoint, see below. |
| `telegram` | — | `{ "token": "...", "chatId": "..." }` for a **dedicated** bot. |
| `profiles` | `[]` | Extra Claude accounts: `[{ "id": "work", "dir": "~/.claude-work" }]`, see [Several accounts](#several-accounts). |
| `diskWarnPct` | `10` | Below this much free disk space (the home folder's volume) the dashboard warns and a push goes out once a day. |
| `lang` | `"en"` | Interface language: `"en"` or `"zh"` (Chinese). Also used for push texts. Each device can switch for itself at the bottom of the *Usage* page. Translations live in `public/i18n.js` (English text is the key; anything missing shows in English). |
| `projectReportLimit` | `8000` | A thread's report up to this many characters is sent to its coordinator whole; a longer one keeps its beginning and end. A project can have its own (`reportLimit`). |
| `projectThreadModel` | — | Model of the Claude threads a [coordinator](#projects-with-a-coordinator) starts, reviewers included, e.g. `"haiku"`. Without it they use the account's default model. |
| `plugins` | `[]` | Paths of optional plug-in modules, see [Plug-ins](#plug-ins). |
| `dataDir` | `~/.local/share/quarterdeck` | Where the usage-stats cache is kept, and files attached to a message when they cannot go into the project folder. |
| `watchdogSeconds` | `45` | If the server's main thread is stuck this long, it exits so launchd / systemd starts a fresh one (`0` = off). |

State lives in `~/.config/quarterdeck/` (push keys and subscriptions, mode 600) and `~/.local/share/quarterdeck/` (usage-stats cache, some attached files).

## Several accounts

Claude Code keeps one login per **config directory** (`CLAUDE_CONFIG_DIR`). Quarterdeck uses that: each extra account is its own config directory with its own login and its own background sessions, so accounts never share or copy credentials (copying them breaks on refresh-token rotation). Your default `~/.claude` stays exactly as it is.

1. Create a directory for the second account and share what should be common — settings, global instructions, skills, plugins, and `projects` (transcripts and project memory) — via symlinks:
   ```bash
   mkdir -m 700 ~/.claude-work
   for x in CLAUDE.md settings.json commands skills plugins projects; do
     [ -e ~/.claude/$x ] && ln -s ~/.claude/$x ~/.claude-work/$x
   done
   ```
   Optionally copy `~/.claude.json` to `~/.claude-work/.claude.json` without its `oauthAccount` and `userID` fields, so trusted folders and MCP servers carry over (a copy, not a symlink — each account writes its own account fields there).
2. Sign in once: `CLAUDE_CONFIG_DIR=~/.claude-work claude auth login` — make sure the browser is signed in to the *other* account (a private window is easiest).
3. Add it to the config and restart Quarterdeck:
   ```json
   "profiles": [ { "id": "work", "dir": "~/.claude-work" } ]
   ```

The overview then shows one tile per account (email, plan, login expiry, or the login command if it isn't signed in), the *New* dialog and *Resume* get an account picker, and every session card shows its account. A session keeps the account it was started with; stop, close, attach and send all run with that session's `CLAUDE_CONFIG_DIR`.

## Several machines

Run Quarterdeck on every machine that runs Claude Code. Pick one, always-on machine as the **hub**: the address you open on your phone / iPad / laptop. The others are **nodes**. In the hub's `config.json`:

```json
{ "nodeId": "studio", "nodeLabel": "Studio",
  "nodes": [ { "id": "laptop", "label": "Laptop", "url": "http://100.x.y.z:7690" },
             { "id": "box",    "label": "Workstation", "url": "http://100.a.b.c:7690" } ] }
```

`url` is each node's Tailscale address and port. On each node, `nodeId` / `nodeLabel` are optional; its `owner` must be the same Tailscale login.

- The hub forwards `/n/<id>/api/…` and `/n/<id>/ws/…` to that node — **only to nodes listed in its config** — and polls each node's session list every 3 s, so push notifications (sent by the hub only) cover every machine; their titles carry the machine name.
- Each node still authorises the hub itself: the hub's request comes from the hub's own Tailscale address, so `tailscale whois` must resolve it to `owner`'s own, untagged device. Nothing else is shared between machines: no keys, no tokens.
- A machine that is asleep or offline shows a banner; its sessions are listed as last seen, and actions on them fail until it is back. When it comes back, nothing that was already waiting is re-announced.
- The overview's token statistics add up all machines; one that does not answer is named as missing.
- The *Usage* page shows one line per machine: free disk, load, memory (Linux), GPU (`nvidia-smi`), Claude Code version and login expiry. It warns when a node runs an older Quarterdeck than the hub expects, when disk space is low and when a Claude login is gone or expires within 7 days (the last two also as a daily push).

**Updating a node:** `scripts/deploy-node.sh <ssh-host> [remote-dir] [port]` copies this checkout to the node (default `~/quarterdeck`), runs `bun install`, restarts its service (launchd `com.quarterdeck.server` or systemd `--user` unit `quarterdeck`; override with `QD_SERVICE`) and then asks the node which build it runs. It exits non-zero unless the node answers with the same build id as `bun server.ts --build-id` here (a hash of the server, `lib/`, `public/`, `package.json`, `bun.lock` and the two scripts every machine runs, `scripts/qd` and `scripts/qd-notify`).

Linux nodes: see `quarterdeck.service.example` (a systemd user service; run `loginctl enable-linger $USER` so it starts without a login). Keep its `KillMode=process`: with systemd's default, restarting or updating Quarterdeck also kills the Claude daemon it may have started, and with it every background session on that machine.

## Other agents

Quarterdeck's chat view, buttons and status are built for Claude Code. Any other terminal agent works at a simpler level:

| | Claude Code | Any agent in tmux (Codex, OpenCode, Antigravity CLI, an interactive `claude` …) |
|---|---|---|
| See and drive the session | Chat view + real terminal | Real terminal (attach the tmux session) |
| "Needs you" / "finished" on the dashboard, push notification | Automatic | When the agent's hook calls `scripts/qd-notify` |
| Questions as buttons, live typing, changes, usage | Yes | No |

### Codex

The OpenAI Codex CLI gets more than a terminal, because it keeps a record of each session that Quarterdeck can read (`~/.codex/sessions`, developed against codex-cli 0.145 – 0.173):

- **Listed** — the sessions you started yourself appear in the same lists as Claude Code sessions (by project), marked *Codex*. Runs of `codex exec` (scripts, other agents delegating work) and sub-agent threads are left out. One not touched for 100 days leaves the list (`"codexMaxAgeDays"` in the config; `0` keeps all) — the files stay, `codex resume` still finds it.
- **Chat view** — your messages, the replies, and each command with its output, updating while Codex works.
- **Start and resume** — *New* has an *Agent* choice; a message typed into a listed session resumes it (`codex resume <id>`). Either way Codex runs in a tmux session of its own on that machine, so the Terminal and Split views work and it survives closing the page.
- **Finished → push** — set for that run only (`-c notify=…`), your Codex config is not changed. Codex shows a startup warning about running without its shared background server when given `-c`; to avoid it, put the `notify` line below into `~/.codex/config.toml` yourself, and Quarterdeck passes nothing.

Not there for Codex: questions and approvals as buttons (answer them in the Terminal view — including the "trust this folder" question of a new folder), live typing, the Changes view, usage numbers.

### Any agent in tmux

Run the agent inside tmux (`tmux new -s work`, then start it) — the session appears under *tmux* on the dashboard of that machine. A quiet terminal does not tell Quarterdeck that an agent is done, so let the agent say so: point its hook at `scripts/qd-notify`.

```sh
qd-notify <agent-name> <needs|done> [message]     # e.g.  qd-notify opencode needs "Run npm install?"
qd-notify <agent-name>                            # event and message are read from what the hook passes (JSON on stdin or as an argument)
```

It posts to the Quarterdeck on the same machine (loopback only, 2-second limit, never fails the agent); the session moves to *Needs you* until you answer in its terminal, and your devices get the push.

- **Codex** (tested with codex-cli 0.159) — in `~/.codex/config.toml`: `notify = ["/path/to/quarterdeck/scripts/qd-notify", "codex"]`. Fires when a turn completes, with the last message as the text.
- **OpenCode** (tested with 1.19) — copy `scripts/hooks/opencode.js` to `~/.config/opencode/plugins/` and put `qd-notify` on your PATH (or set `QD_NOTIFY`). Reports *finished* when a session goes idle and *needs you* when it asks for permission, with the command it wants to run.
- **Claude Code in a terminal** (not a background session; tested with 2.1) — in `~/.claude/settings.json`:

  ```json
  {"hooks": {
    "Stop":         [{"hooks": [{"type": "command", "command": "/path/to/quarterdeck/scripts/qd-notify claude"}]}],
    "Notification": [{"matcher": "permission_prompt", "hooks": [{"type": "command", "command": "/path/to/quarterdeck/scripts/qd-notify claude"}]}]
  }}
  ```

  Keep the `permission_prompt` matcher: without it Claude Code also fires an "is waiting for your input" notification a minute after every finished turn, which would show up as a second, wrong *needs you*.
- **Antigravity CLI** (`agy`, the successor of Gemini CLI; tested with 1.5) — in `~/.gemini/config/hooks.json` (every project) or `<project>/.agents/hooks.json`:

  ```json
  {"quarterdeck": {"Stop": [{"type": "command", "command": "/path/to/quarterdeck/scripts/qd-notify antigravity done", "timeout": 5}]}}
  ```

  Reports *finished* after each turn. Antigravity has no hook for "waiting for your approval", so there is no *needs you* for it.
- **Others** — anything that can run a command on "turn finished" or "permission asked" works with the two-argument form above.

## Projects with a coordinator

Choose *A project (with a coordinator)* under *＋ New*, *Make this a project* on a folder's page (↗ next to its name), or *Make this session a project* under a session's `⋯`. The project gets a **coordinator**: an ordinary Claude Code session that does none of the work itself. You tell it what you want; it starts **threads** — separate Claude Code or Codex sessions, on this machine or on another one of yours — gives follow-up work to the thread it belongs to, is told when a thread stops, and comes back to you with a summary or with a paragraph that begins *NEEDS YOU:*. Everything runs on your own machines, and every thread is a normal session you can open, talk to and close.

A project can also be built around sessions that already exist: in the project dialog, pick one as the coordinator and tick the ones that become its threads. They keep running as they are; the coordinator is sent the rules as a message. And wherever you are — in the coordinator's conversation or in one of its threads — a bar across the top lists the others with their state, one tap away.

The page follows the project: in the coordinator's conversation a thread's report is a card (its name, what happened, its last words; *Look inside* opens that thread's conversation right there, with a box to answer it), an instruction it gives is one line (*→ thread: …*), and a paragraph that begins *NEEDS YOU:* stands out. On a wide screen the *Threads* view puts one thread beside the coordinator — the bar across the top chooses which; the thread's side has three widths, folds away to a narrow rail, and says what the thread is running right now. On a phone, a swipe that starts at the edge of the screen moves between the coordinator and its threads. The sidebar lists each coordinated project as a group of its own: coordinator, then threads, with what is running and what waits to be merged.

A thread is for a task, not for ever. When its task is finished it is marked **finished** — by the coordinator (`done <name>`) or by you on the project page: it leaves the bar and the sidebar and no longer counts towards the limit, its session is kept, and giving it work again brings it back. The project page lists threads by what they need from you: waiting for your answer, ready to merge, working, stopped, finished.

What Quarterdeck adds is the plumbing, not the judgement:

- **`scripts/qd`** — the coordinator's only tool: `threads`, `start --agent claude|codex --name <n> [--on <machine>] "task"`, `send <n> "…"`, `read <n>`, `report <n> [number]`, `reports`, `note '…'`, `notes`, `replace <number> '…'`, `forget <number>`, `pin <number>`, `rename <n>|coordinator "New name"` (what a session is called in your lists; rename a thread's session yourself and the project shows the new name too — the short name stays the coordinator's handle). It talks to the Quarterdeck on the same machine.
- **Project memory** — what a later thread would get wrong or lose hours over without it: your decisions and their reason, traps that were hit, places and commands that cannot be found by looking. Threads and the coordinator add entries (`note`; a thread three at most between two of its reports); every new thread is given them when it starts (when there are many, the pinned and the newest ones, and a line that says how many more there are), and is reminded once, in that text, to add what is missing before its final report. A thread can correct or remove only its own entries, the coordinator any. The project page lists them under *Project memory*, folded, where you can delete one. The program tidies nothing by itself: after ten new entries the coordinator is reminded in the next report or notice, once a day at most; while not all of them fit into a new thread's starting text, in every report, with how much is too much and how many entries a new thread does not see. The page says *N new since last tidy* or *N left out of starting texts*, or both. Threads get `qd` for this and nothing else.
- **Reports** — when a thread has finished (its turn is over and nothing it started in the background still runs), its last message is written down in full and sent into the coordinator's conversation; one too long for that keeps its beginning and end, and `report <n>` prints all of it. It waits while the coordinator has a question open, and is sent again until it is seen there. Every thread begins its report with three lines — the result, what only you can decide, what it did not verify — which its card shows apart, with the files and pictures it made. The coordinator sees reports, not every step.
- **Who answers what** — a thread's menu or permission prompt goes to you as always. It comes to where you are: in any conversation of the project, the threads that wait at a question are listed above the message box with their choices as buttons, and the bar across the top puts them first with a flag. On a wide screen a tap on a thread's name in that bar shows it beside the coordinator, and a second tap folds it away. A question a thread writes as text goes to the coordinator, which answers the obvious ones and brings real decisions to you.
- **Merging is your click.** A Claude Code thread works on a branch of its own; the project page shows what it would merge and a *Merge* button (`git merge` in the folder, after a trial that touches nothing: on a conflict the folder stays as it was and you are told which files; needs git 2.38 or newer). A Codex thread writes straight into the folder.
- **What it costs** — the project page shows the tokens the project and each thread used today and over seven days (cache reads not counted). A project can have a daily budget and, where the machine knows your account's quota (`"quotaUrl"`), a percentage at which it stops: over either it is paused and you are told; *Resume* holds for the rest of the day.
- **A second look** — threads' unmerged work is compared file by file, and the page warns when two of them touch the same files. *Changes* opens a thread's diff under its row. *Review by Codex / Claude* (the coordinator: `review <name>`) starts a reviewer — the other agent, which did not write the work — that reads the diff against the thread's report, runs the tests in an exported copy, and reports `REVIEW of <name>: OK` or `PROBLEMS`.
- **Long at work** — a working thread shows for how long, and "quiet for …" when its record has had nothing new for ten minutes. After 45 minutes without a report (a setting; 0 turns it off) the coordinator is told once per period, so that it can look.
- **Codex that waits** — a Codex terminal that stops at an approval or at the question whether to trust a folder counts as asking, and is listed with the questions that wait for you.
- **Permissions** — a project's Claude threads start in Claude Code's `auto` mode (they work on their own and ask before risky steps and websites they have not used); the project's settings can make that `bypassPermissions`, which never asks. It applies to threads started from then on; *Continue in a new session* moves a running thread over.
- **Limits** — threads per project (default 4), and round trips per hour between coordinator and threads (30 for each thread the project may have, at least 40 — 120 with four threads; `"projectTripsPerHour"` in the config sets one number for all projects). It is a guard against a project that spins, not a budget: over it the project pauses and you are told. *Pause* stops new starts, messages and reports at any time.
- **Notifications** — a thread finishing is the coordinator's news, not yours; the coordinator's own turn ending is pushed only when it says *NEEDS YOU:*.

A project lives on the machine its coordinator runs on. Created from a folder on the hub, it can list the same repository on other machines, and the coordinator chooses with `--on`. Created from a folder on another machine (that machine's project page), it stays there: coordinator and threads run on that machine, its own Quarterdeck carries the reports, and the hub's page shows it like any other project and sends the push when its coordinator says *NEEDS YOU:*. Known edges: Codex asks in its terminal before working in a folder it has not seen, so a Codex thread there waits until you have answered; and Claude Code refuses to close a session whose branch has commits that are on no remote.

## Showing a file

A session can show you one file it has made — a picture, a PDF, a text — on whatever device you are using. Tell it to run:

```sh
/path/to/quarterdeck/scripts/qd show chart.png            # for 24 hours
/path/to/quarterdeck/scripts/qd show chart.png --hours 3  # at most 168 (7 days)
```

A card with the name, the size, the time left and *Open* appears in that session's conversation. It works in any Claude Code or Codex session on any of your machines, also in a Codex sandbox without network; what a Codex sub-agent shows appears in the conversation of the session that started it. Add `--port` if Quarterdeck does not listen on 7690.

You need not type that: 🗂️ *Show me the files* beside the message box asks the session to do it, and the coordinator and threads of a project know it from their start. While there is something to open, *Files to look at · N* stands above the message box, and the session has a small mark with the number in the lists.

- You see the file as it was at that moment; changing or deleting it afterwards changes nothing. *Take back* on the card ends it early, and so does `qd unshow <id> <key>` with the key the session was given. What you have saved on a device stays there.
- PNG, JPEG, WebP, PDF, plain text (`.txt`, `.log`) and Markdown (shown as plain text). Everything else is refused, web pages and SVG above all: a page would run with your rights in Quarterdeck.
- At most 10 MiB a file, 50 files and 100 MiB a machine. Nothing is kept when less than 5 GiB or 5% of the disk would stay free.
- In a thread's report, *Files (N)* opens pictures, PDF and plain text, too. Those are not copies: you see the file as it is now.
- The file stays on the machine where it was made; while that machine is offline it cannot be opened.

## Plug-ins

Features you want only for yourself (say, a private Q&A over your own notes) can live outside this repo as a plug-in, so you keep running the same Quarterdeck as everyone else. List them in `config.json`: `"plugins": ["~/my-quarterdeck-plugin/plugin.ts"]`.

- **Server part:** the module's default export receives a context (`run` a command without blocking, `listJobs`, `jobState`, `notify` to send a push, `parseBgId`, `refreshJobs`, `json`, `log`) and returns `{ name, api?, onSessionChange?, ui?, css? }`. `api(subPath, { method, url, body, who })` answers requests to `/api/p/<name>/…` (same authentication and origin checks as everything else); `onSessionChange(job, state, prev)` may return `true` to replace the default push for one of its own sessions. Types: `PluginCtx` / `Plugin` in `server.ts`.
- **Browser part:** `ui` / `css` are files the page loads from `/plugins/<name>.js|css`. The module registers through `window.QD`: `dashTop({ mount, update })` (a block shown while no row is selected, on a phone on the *Usage* page), `page(name, { title, render })` (a full page at `#/<name>`), `jobButton(job => [{ label, onClick }])` (buttons in a session's header), `onRefresh(fn)` (load data before the dashboard or a page renders), `hideJob(job => bool)` (keep sessions the plug-in shows in a place of its own out of the dashboard and sidebar), `jobs()` / `jobState(job)` / `current()` (what the page knows: the sessions, a session's state, the open session), plus helpers `api`, `esc`, `md`, `toast`, `ago`, `poll`, `rerender`, `t` (translate) and `lang()`.
- A plug-in runs with the server's full rights: list only code you wrote or trust. One that fails to load is skipped and logged, never fatal.

## Security model

**Anyone who gets past Quarterdeck's checks has the same power as you at this machine's terminal** — Claude sessions run with your permission modes, and the shell view is a shell. The checks are:

- **Network:** listens on loopback and the Tailscale IP only.
- **Identity:** every tailnet caller is resolved with `tailscale whois`; only `owner`'s own, **untagged** devices are allowed — narrowed to `allowedDevices` when set. Tagged devices (e.g. shared or managed machines on the same tailnet) are refused. Results are cached for 5 minutes, and every open WebSocket is re-checked every 5 minutes — so revoking or retagging a device takes effect within about 5 minutes, not instantly.
- **Through `tailscale serve`:** requests arrive on loopback with Tailscale's identity headers. A proxied request must carry `Tailscale-User-Login == owner` (tagged nodes arrive without it and are refused), and its `X-Forwarded-For` peer is re-checked with `whois`.
- **Browser attacks:** the `Host` header must be one of Quarterdeck's own names (blocks DNS rebinding); API and WebSocket calls must be same-origin according to the browser's `Sec-Fetch-Site` header (this also covers cross-site GETs), and POSTs/WebSockets additionally check `Origin`; pages are served with `X-Frame-Options: DENY` / `frame-ancestors 'none'` (no clickjacking); external images in transcripts are not loaded.
- **Plain loopback without proxy headers is trusted as "local".** On a shared multi-user machine, other local users could reach it — don't run it there.

**Files.** `~/.config/quarterdeck/` is created `0700`; push keys, subscriptions and `config.json` (which may hold a Telegram token) are `0600`. The usage-stats cache in `~/.local/share/quarterdeck/` (mode `0600`) holds daily token counts per session id. Quarterdeck logs actions and session ids, never request bodies; if you run it as a service, keep its log file private (`chmod 600`).

**What leaves the machine.** Quarterdeck itself only contacts: your browser vendor's push service (Apple / Google / Mozilla) with end-to-end-encrypted Web Push payloads, the Telegram API if you configure a bot, and `quotaUrl` if you set one. Claude Code and the tools it runs have their own network traffic, which Quarterdeck does not change.

**Notifications.** `hideBody: true` hides both the session name and its text in notifications. Push subscriptions are independent of Tailscale: removing a device from your tailnet does **not** stop notifications to it — remove its entry from `~/.config/quarterdeck/subscriptions.json` (or unsubscribe in that browser) as well.

**On your devices.** The browser keeps a copy of the page's own files (service worker) and, in local storage, the last session lists (names, state lines, folders) so the page opens at once; never chat or terminal content. Clear the site's data in the browser to remove them.

Please report security issues privately via GitHub's *Report a vulnerability* rather than a public issue.

## Optional: quota tiles

If you run a collector that exposes JSON like below, set `quotaUrl` and the overview shows per-account quota with its data age (stale numbers are never shown as current):

```json
{ "ts": 1790000000, "err": null,
  "bars": [ { "id": "acct1", "label": "WORK", "h": null, "w": 12, "state": "ok", "note": "", "age": 0 } ] }
```

`h` / `w` = 5-hour / 7-day utilisation in percent (`null` = no such window), `state` ∈ `ok | stale | auth | rate | err`, `age` = seconds since the numbers were last fetched.

## Limitations

- Quarterdeck depends on Claude Code internals that are **not documented interfaces**: `~/.claude/jobs/*/state.json`, the transcript JSONL format in `~/.claude/projects/`, and the output of `claude --bg` / `claude agents --json`. A Claude Code update can break parts of it.
- Menus are recognised by parsing the terminal screen (`menu.ts`); unusual menus may not be detected — the Terminal view always works.
- Single user by design (one `owner`).
- Several machines: the hub forwards to nodes over plain HTTP inside the tailnet (WireGuard-encrypted); don't point `nodes` at addresses outside your tailnet.
- Background sessions need the folder itself to be trusted by Claude Code (a trusted parent folder is not enough). A project whose folder lies below a trusted one is the exception: its coordinator and threads are started in the trusted folder above and told which folder is theirs. Quarterdeck refuses early and says so; *Open Claude here* in the New-session dialog lets you answer the trust question from a phone.
- After an update, a device shows the previous version of the page once and then offers "A new version is ready — tap to reload" (the page's files are kept on the device for fast opening).

## Development

`server.ts` (API, auth, transcript parser, PTY hub, push, stats endpoint) · `menu.ts` (menu parser) · `lib/stats.ts` (incremental usage stats) · `public/` (the page; plain ES modules, no build step).

**Tests.** `bun test` — recorded Claude Code screens and transcript lines replayed against the parsing code (see `test/README.md`); it also runs on every push and before a release.

**Self-check.** Claude Code and Codex change their screens and files with every release, and what Quarterdeck reads off them can break without an error. `bun scripts/selfcheck.ts --cwd <an empty folder you have trusted in Claude Code>` walks the paths that have broken before against the running server — a question as buttons, answering it, a question in the middle of a session, sending a message, closing an open session, and with `--codex` a Codex session — using a throw-away Haiku session that it removes again (about 40 seconds). To have the server run it once a week and push when something fails, add to the config:

```json
"selfCheck": { "cwd": "~/qd-selfcheck", "day": 1, "hour": 4, "codex": false }
```

(`day` 0 = Sunday; a failure also shows on the dashboard; `POST /api/selfcheck` runs it now.) The steps for checking a change by hand are in `.claude/skills/verify/SKILL.md`, which Claude Code loads as the `verify` skill in this repository.

**Project check.** `bun scripts/pjcheck.ts --cwd <the same trusted, empty folder>` does the same for [projects with a coordinator](#projects-with-a-coordinator): it starts a Quarterdeck of its own on a free port with a temporary config, builds a project around a throw-away Haiku session, has it start threads, and checks reports (a long one, one held back by an open question, none while a background command runs), limits, pause and resume, the daily budget, renaming and removal (about three minutes, three short Haiku sessions). When Codex is on the machine, two Codex threads run too (`--no-codex` leaves them out); outside a git repository Codex does not ask whether to trust the folder, and the check never changes its configuration. Branches, merging and reviews are not part of it. It creates nothing in the folder, ends only what it started, and names anything it could not remove. After a run that was killed, the next one stops and removes nothing: it lists what may be left. Without `--cwd` it takes the folder from `selfCheck` in the config. It needs a Claude login, so it is not part of the GitHub workflow.

**Screenshots and releases.** `python3 scripts/demo/shots.py` regenerates `docs/img/` (it starts a throw-away server and answers every request from fictional data in `scripts/demo/fixtures.py`, so no real session can end up in a picture). `scripts/release.sh` prints the notes for the next release from the commit subjects; `--publish` tags it and creates the GitHub release. The project page in `docs/` is plain HTML served by GitHub Pages.

## License

MIT
