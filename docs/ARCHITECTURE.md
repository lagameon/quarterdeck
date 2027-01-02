# Architecture

A map of the code for someone who has to change it and has never seen it. It describes version 0.5.0. Places are
given as a file plus a comment banner or a function name; search for the name, line numbers move.

The [README](../README.md) says what Quarterdeck does for its user and lists the configuration. This file says where that lives.

## The shape of it

Quarterdeck is one Bun process per machine and one web page, with no build step and no database.

```
 page (public/app.js)
   │  HTTP polls (4 s)  ·  /ws/tail (conversation)  ·  /ws/pty (terminal)
   ▼
 server.ts on the hub ── /n/<id>/… ──▶ server.ts on a node (the same program)
   │ reads                         │ drives
   ▼                               ▼
 ~/.claude, ~/.codex files       claude / codex / tmux in PTYs, git, tailscale
```

Five ideas explain most of the code:

1. **The agents own the sessions.** Quarterdeck lists what Claude Code and Codex write to disk and types into their
   terminals. It has no session store, so closing or restarting it does not stop a session.
2. **What the agents write is not a public interface.** Parsing is kept in small pure functions (`menu.ts`, `lib/`)
   with tests built from real records. See [the list of dependencies](#what-it-relies-on-that-is-not-a-public-interface).
3. **A session's state comes from its transcript first**, and from Claude Code's `state.json` second, because the latter lags in both directions.
4. **Hub and node are the same program.** A machine is the hub because its config has `nodes`. The page prefixes a
   request with `/n/<id>` to reach another machine.
5. **Nothing may block the main thread.** After startup, one-off external commands go through `run()`: asynchronous, with a
   timeout, at most eight at once. File reads are synchronous but bounded or cached (*Changes* is the exception: it reads a whole transcript).

### Files

| Path | Content |
|---|---|
| `server.ts` | The server: everything that touches the system. Divided by `// ───── name ─────` banners |
| `menu.ts` | `parseMenu`: a numbered menu on a terminal screen → an object |
| `lib/*.ts` | Pure parsing and rules, plus `stats.ts` (a separate process), `machine.ts` (health, build id), `land.ts` (merging a thread's branch) and `watchdog.ts` |
| `public/app.js` | The page: one ES module, divided by `// ───── name ─────` and `// ── name ──` comments |
| `public/` (rest) | `index.html` (all static elements and dialogs), `style.css`, `look-soft.css` (the Soft look, the default: the classic colours in rounder shapes, every rule under `<html data-look="soft">`; the choice is kept on the device as `look`; `index.html` has the attribute and takes it away before the first paint where `classic` is stored, `look()` in `app.js` reads it from there; offered by `lookLinks` in `app.js`), `i18n.js`, `home.js` (what is in the list, and where), `activity.js` (activity map, quota, ranking), `pjtext.js` (reads a coordinator's messages; what a thread needs), `voice.js` (voice mode: what is read, when a dictated message goes out), `sw.js` |
| `scripts/` | `qd` (a coordinator's command; `show` and `unshow` for every session), `qd-notify` (hook for other agents), `selfcheck.ts`, `pjcheck.ts`, `deploy-node.sh`, `release.sh`, `record-screens.ts`, `demo/` (screenshots from fictional data) |
| `test/` | `bun test`; recorded screens and records in `test/fixtures/` |

### State on disk

The config directory is `~/.config/quarterdeck` (`QUARTERDECK_CONFIG_DIR`), read and written with `confRead` / `confWrite` (mode 600).
The data directory is `~/.local/share/quarterdeck` (`QUARTERDECK_DATA_DIR` or `dataDir`).

| File | Kept by | Content |
|---|---|---|
| `config.json` | you | Settings. Most are read once at startup; `projectRoots`, `baseUrl`, `telegram`, `notifyDone` and `hideBody` are read again when used |
| `vapid.json`, `subscriptions.json`, `push_state.json` | push | Push keys · subscribed devices · since when no device is reachable |
| `notify_prefs.json` | push | Per-session setting and quiet hours |
| `marks.json` | `setMarks`, `lib/marks.ts` | Pinned and handled sessions, what is put off until later (with the time and what it was about), and which session was continued in which (`replaced`) |
| `projects.json` | coordinated projects | Projects, their threads (with the last refused merge, `refused`), memory, limits. Written beside and moved into place (`pjSave`) |
| `codex_tmux.json` | Codex | Codex session id → the tmux session it runs in |
| `selfcheck.json` | self-check | The last result |
| data: `stats_cache.json` | `lib/stats.ts` | Token counts per day, hour and session, read offset per transcript; `v` is raised when its form changes, and it is then rebuilt from the transcripts |
| data: `uploads/` | attachments | Files for sessions without a usable project folder |
| data: `reports/<project>/<n>.json` | `Ledger` (`lib/reports.ts`) | One report of a thread each, in full, with its delivery state; kept when the project is removed |
| data: `reports/<project>/files-<thread>.json` | `folderMark` | How the folder looked at the thread's last report, to tell what changed since |
| `/tmp/quarterdeck-<uid>-<port>/` (`QUARTERDECK_BOX`) | `lib/qdbox.ts` | The letter box of sandboxed threads; made with the first Codex session, each file lives for a second |
| data: `shelf/` | `Shelf` (`lib/shelf.ts`) | Files that sessions show for some hours: `<id>.shelf` (a line of JSON, then the bytes), `<id>.gone` (why one is over, without its name; 30 days). Folder 0700, files 0600 |
| `/tmp/quarterdeck-<uid>-<port>-shelf/` | `lib/shelfbox.ts` | Where a Codex session without network hands such a file over; each lies there for a second. Made when this machine has Codex sessions |
| data: `codex-start/` | `lib/codexstart.ts` | The text a Codex session is being started with (mode 600); each file is gone once Codex has it |
| data: `outbox/` | `peerSend` | The text on its way to a coordinator; each file lives for a second |

The page keeps its own small state in `localStorage` through `store` (chosen tab, language, look, open groups, "seen until", and a snapshot of the last session lists).

## Server modules

### Accounts ("profiles")

Several Claude accounts side by side. Each is a Claude Code config directory with its own login.

- **Where:** `server.ts`, *accounts ("profiles")*: `PROFILES`, `profileEnv`, `profileOfJob`, `projectRoots`, `accounts`.
- **Endpoints:** none of its own; `accounts` is part of `/api/sessions`.
- **State:** login status refreshed in the background every 60 s; transcript roots looked up every 30 s.
- **Depends on:** `claude auth status`. Every `claude` call for a session must pass `profileEnv(...)`, otherwise it acts on the default account.

### Helpers

`run` (commands), `swr` (cached value refreshed in the background), `childEnv` (the environment children get), `json`,
`readHead`, `readTail`. They are in the *helpers* banner. The *slow links* section (`finalize`) adds an ETag and gzip to every text answer. For
API answers the tag ignores the numeric fields `now`, `lastOk`, `at` and `startedAt`; any other field that changes on every
call makes each poll a full download.

### Auth

Lets in one Tailscale login from its own untagged devices, and nobody else.

- **Where:** *auth*: `authorize`, `whoisCheck`, `hostAllowed`, `fetchSiteOk`, `sameOrigin`; `lib/devices.ts` for `allowedDevices`; `authPeer` near the end.
- **Flow:** `handle` checks the Host header, then the caller (loopback without proxy headers = `"local"`, otherwise
  `tailscale whois`), then that the request comes from Quarterdeck's own page. All of this runs before any route.
- **State:** `whoisCache` (5 minutes). Open WebSockets are checked again every 5 minutes.
- **Depends on:** the `tailscale` CLI and the headers of `tailscale serve`. `/api/pj` and `/api/notify` accept only `"local"`.

### Session index

The lists on the dashboard: background sessions, resumable transcripts, tmux sessions.

- **Where:** *session index*. Background jobs: `scanJobs` / `listJobs`. State of a turn: `transcriptPhase` with
  `phaseOfLines` and `pendingQuestion` (`lib/phase.ts`). Context size: `lib/context.ts`. Transcripts: `scanTranscripts`,
  `transcriptInfo`, `findSessionFile`. tmux: `listTmux`.
- **Endpoints:** `GET /api/sessions` (the big one: every list, marks, projects, accounts, machine, preferences),
  `/api/job?id=`, `/api/transcript-meta?session=`, `/api/last?session=|codex=` (the last two things the agent said).
- **State:** in memory only: a job snapshot (1 s), a transcript snapshot (2 s), and caches per file keyed by modification time.
- **Two similar functions to know:** `jobStateOf` (server, for notifications) and `jobState` (page) both combine phase and
  `state.json` into working / blocked / done. Change them together.
- **Whether something that waits still needs the user** is decided in one place, `listState` in `public/home.js`. The page asks it in `jobState` and `tmuxNeeds` (every
  group, count, colour, toast and the tab's number come from these two), the server in `watchJobs` and `pushAgentEvents` before it sends a notification (`waitsFor` gathers what it needs).
  "blocked" becomes "done" only for what waits in words (`waitsInWords`): a thread that was marked finished after its last message (`closedAt`), and words the user has marked handled
  (`dealtWith`, a mark `later` with `done` and `said`). `finishThread` asks it, too: a thread the lists would go on showing as waiting cannot be marked finished. Whatever may be a dialog counts, whoever has closed the thread: phase `waiting`, no phase, a sub-agent still running (`subagent`),
  a question on a Codex terminal (`ask`). `pjTick` opens a finished thread again when it works or has a dialog open.
  For words that nobody has come back to for 48 hours (`EARLIER_MS`, `longSilent`) the answer is "earlier": still open, but folded away at the end of *Needs you*, not counted, not announced (to the
  server it is "held"). Silent means: no message from either side, and nothing it started still runs. The times of the record and of `state.json` do not count, because Claude Code writes both again
  (cost notes, a restart) for sessions nobody has touched for days. A dialog never gets there. On the page `isEarlier` adds a coordinator whose old `NEEDS YOU:` is all that asks; `pjSeen` takes that from its project's card.
- A dialog writes nothing to the transcript while it is open. `transcriptPhase` calls a turn that has written nothing for 20 minutes idle, so `pendingQuestion` goes by `open`, how the record ends.

### Codex sessions

Your Codex sessions as conversations, started and resumed in tmux; the installed version and its update.

- **Where:** *Codex sessions*: `codexScan`, `listCodex`, `actCodexStart`, `codexRefresh`, `actCodexUpdate`; the file format is in `lib/codex.ts`. The screen check
  `cxAskTick` (the question texts: `codexAsks` in `lib/codex.ts`) sits in *session index*.
- **Endpoints:** `POST /api/codex/start` (`cwd`, `prompt`, or `resume`; `quiet` = no notify hook, `noAsk` = never stop to ask), `POST /api/codex/update`.
- **State:** `codexSeen` / `codexById` (first line of each file), `codex_tmux.json`, and `codexPending`: a session started
  here gets the record whose first message is the one it was started with (`claimCodex`). Records are written by a process all Codex terminals share, so a process id
  does not help. Two terminals with the same message, or none, in one folder at the same time stay unlinked rather than being guessed. A terminal counts as closed only after two answers of tmux without it (`Terminals`); a failed query (`tmuxAnswer`) changes nothing.
- **The text it is started with** does not go through tmux, which refuses a command of about 16 KB ("command too long"): it is left in a file of ours, and
  `lib/codex-start.sh`, run in the terminal, hands it to Codex as its last argument, byte for byte, and removes the file (`lib/codexstart.ts`). A start counts only once the file has been taken.
  More than `TEXT_MAX` (120,000 bytes: Linux takes 131,071 in one argument) is refused with a sentence. A message to an open session is pasted into its terminal and has no such limit.
- **Depends on:** `~/.codex/sessions`, tmux (names begin with `cx-`), npm or Homebrew for updates.

### Transcript parsing and the tail stream

Turns transcript lines into the events the Chat view shows, and streams new ones.

- **Where:** *transcript parsing*: `parseLine` (one line → events), `Tail` (reads what was appended; finds a file that has
  moved). Pieces: `lib/notes.ts`, `lib/usertext.ts`, `lib/tasknote.ts`; Codex uses `codexEvents`. The stream itself is in
  `websocket.open` near the end of the file.
- **Events:** `user`, `assistant`, `tool`, `result`, `system`, `bgdone`, `note`, `tasks`, `task`.
- **Endpoints:** `/ws/tail?session=|codex=&limit=&bytes=&target=`; `GET /api/subagent?session=&tool=` and
  `GET /api/bgout?session=&task=` for sub-agents and background shells.

Frames of `/ws/tail` (JSON; field `t`):

| Direction | Frame | Meaning |
|---|---|---|
| to page | `events` | `evs`; the first one has `initial: true` and `truncated` |
| to page | `menu` | The menu on the session's screen, or `null` |
| to page | `alive` | The answer to every `vis`: the page asks this way whether a stream still leads here |
| to page | `live` | The reply being written, read off the screen; `settled` = that text is complete, a tool now runs |
| to page | `shelf` | The files this session has shown, with the time of each (see *The shelf*) |
| to page | `run` | A running shell command: seconds, lines so far |
| to server | `vis` | Whether this page is in front; a watched session sends no "finished" push |

`menu`, `live` and `run` come only when `target` is given, because that keeps a terminal attached. New records are read about every 0.7 s, the screen every 0.35 s.

### PTY hub and screen mirror

One real terminal per session, shared by all devices, and a headless copy of its screen that the server can read.

- **Where:** *PTY hub* (`Pty`: ring buffer, clients, `screen`, `lines`) and, under the *projects: where a session starts*
  banner, `targetCommand`, `getPty` and the reaper.
- **Targets:** `job:<id>` (`claude attach`), `tmux:<name>`, `shell:` (tmux session `quarterdeck`), `here:<profile>:<folder>` (an interactive `claude`).
- **Endpoints:** `/ws/pty?target=` (to page: `hello`, binary output, `exit`, `blocked`; to server: `in`, `resize`, `redraw`);
  `GET /api/screen?target=` (screen as text, for diagnosis); `POST /api/prompt` (the current menu); `POST /api/keys` (raw keys).
- **Reading the screen:** `parseMenu` (`menu.ts`), `liveText` / `liveMerge` / `liveTool` (`lib/livetext.ts`), `inputBox` (`lib/notes.ts`), `opensOverview` (drops one Left key).
- **Which question it is** (`menu.ts`, `menuSig` in `public/home.js`, used by page and server alike): the dialog's lines as they stand on the screen (`screen`), all of them. Three things are replaced and nothing is left out: the cursor mark, the check marks, the digits of the dialog's own countdown. Do not add a fourth: every rule about what does not count was a hole through which an answer went to another question (five rounds of review in December 2026). What it costs is a refused tap, after which the page shows the present state.
- **Buttons only for a certain reading** (`certain`, `sure`): exactly the known layout, line by line, with the line above and the footer in view. Everything else that asks has `sure: false` and no options: the page shows its text and leads to the terminal, and no key of an answer is accepted. So far without buttons: Codex, a question that is not whole on the screen (a long command, a low window), numbered lines in a description or a question, a permission question somebody has written into. A new layout gets buttons only from a copy of a real screen in `test/fixtures/dialogs.json`. `asks` (is there a question at all?) may guess: the signs of a dialog are enough, and then no message is written into the session either (`sendInto`, `unread`).
- **Plan approval** (`certainPlan`): the screen holds a part of a long plan only. The plan's file is found by the end of its name, which stands in the footer (`menuOn` in `server.ts`, folder `plans` of the profiles; exactly one may fit), everything the screen shows must be in it (`saysSo`), and `plan` is signed with the screen and shown whole. Without that file only a plan that is whole on the screen gets buttons.
- **A key says what it means:** `shown.pick` (`pickOf`) is the option as it was shown, its lines and its kind; for Enter the row with the cursor; for text the text field. Enter also carries the answer it hands in as the user confirmed it (`confirm`, `answerOf`: the field's text and the ticked boxes), never as the page has read it since. `keyRefused` (`lib/asked.ts`) presses it only where that stands, and never a number while the cursor is in the text field. Keys an answer does not consist of are refused.
- **Several keys for one answer** (`answerKeys` in `app.js`): each changes the screen, so before the next one the screen is read again; it must be the same question (`goesOn`) in the state that key needs, and the key is sent for that screen.
- **Versions:** the signature begins with its way of signing (`[2,`). An answer signed in another way gets 409 with the reason and without `changed` (`isSig`, `elseAsked`), and a menu from a machine before protocol 4 has no `screen`: the page offers no buttons for it in lists, and in its conversation says that the machine must be updated (`signed`). Change what is compared → raise the number and `PROTOCOL`.
- **An answer in `/api/keys`** (one with `shown`) must name a question: anything but a non-empty string is refused, or its key would go into a session at work. Keys of the key bar carry no `shown` and are not compared.
- **State:** `ptys`, at most 24; one without viewers for 30 minutes is closed (the session goes on). `removing` blocks attaching to a session for a minute after it was removed, because attaching would bring it back.

### Folders, trust and memory

The project picker in *New session*: which folders exist, whether Claude Code trusts them, what memory a session would load.

- **Where:** *projects: where a session starts, and what memory it loads*: `listProjects`, `trustOf`, `memoryLayers`, `projectDirOk`.
- **Endpoints:** `GET /api/projects?profile=`, `GET /api/memory?profile=&dir=`.
- **Watch out:** on macOS never touch a folder in `TCC_DIRS` from the server: the call blocks on a permission dialog.

### Actions

Starting, resuming, talking to, stopping and removing a session.

- **Where:** *actions*: `actNew`, `actResume`, `actRm`; `actSend` and `actKeys` (with `elseAsked`) stand under *attachments*, `actStop` and `actClaudeUpdate` under *usage stats*.
- **Endpoints (POST):** `/api/new`, `/api/resume`, `/api/send`, `/api/stop`, `/api/rm`, `/api/claude-update`.
- **Never into a question:** `sendInto` looks before the text and again before the Enter: for a menu (`parseMenu`), and in a Codex terminal for an approval or the trust question (`codexAsks`).
- **Sending** is a bracketed paste, then Enter, then a look at the input box: while the text is still there Enter is repeated; the answer carries `stuck` if it stays. One message at a time per terminal (`Pty.alone`): two sent at the same moment would otherwise become one.
- **Depends on:** the PTY hub, and `bgTrustError` (a background session needs the exact folder trusted). `trustFallback` lets a project's sessions start in the trusted folder above.

### Attachments

- **Where:** *attachments*: `uploadDirFor`, `actUpload`. **Endpoint:** `POST /api/upload?target=|session=&name=` with the raw file as body.
- **State:** `<project>/.quarterdeck/uploads/`, inside the project so that Claude Code reads it without asking. Files older than 30 days are deleted at the next upload to that folder.

### The shelf: files a session shows

`qd show <file>` gives the user one file for some hours, as a card in the conversation of the session that ran it.

- **Where:** *the shelf* in `server.ts` (`shelfApi`, `shelfFrom`, `shelfTake`); `lib/shelf.ts` (kinds, names, headers, the folder and its limits), `lib/shelfbox.ts` (hand-over without network), `scripts/qd`, `public/shelf.js` (the card).
- **Endpoints:** `POST /api/shelf?session=&name=&hours=` with the bytes as body and `DELETE /api/shelf/<id>` (key in `x-shelf-key`), both from this machine only; `GET /api/shelf/<id>` (the file) and `GET /api/shelf/<id>/info?session=` (what the card needs).
- **The bytes are handed over, never a path:** `qd` reads the file with the caller's own rights (`readForShelf`: no link, no folder, no special file). What is kept is a snapshot.
- **Whose it is** is not taken from a variable: those are inherited, also from one agent to another. The server checks that the process that names itself is the one on the connection (`isPeer`), and the agent nearest above it in the process tree decides (`nearestAgent`, `lib/shelfcaller.ts`): for Claude Code the session in `<config>/sessions/<pid>.json`, for Codex `CODEX_THREAD_ID`, because all its sessions share one process. Whoever cannot be told is refused. Through the hand-over folder, which has no connection, `qd` decides by itself whether it is in Codex's sandbox (`inCodex`), and only a Codex session can be named. What is left: a program that sets out to can name another Codex session of the same user.
- **A Codex sub-agent** has a session of its own, which no list shows. Its record names who started it (`parent` in `codexMeta`), and the file is registered with that one (`shelfOfCodex`); the command's answer says where the card is.
- **The card comes from the server's record**, not from what the command printed: both transcript parsers cut a result after 4000 characters. `/ws/tail` sends `{t: "shelf", items: [{id, at}]}` when a stream opens and after every change (`Shelf.of`, `Shelf.rev`), and `listed` in `shelf.js` puts each card after the last event that is older. A link in the text is a second way in, checked by `/info`. Only links of this origin count.
- **Who has files to look at:** `shelf` in `/api/sessions` (`Shelf.openNow`): by session, the ids that can be opened now. The page's only source for the marks in the lists (`filesMark`) and the line above the message box (`drawShelf`); `shownBy` in `shelf.js` gives a machine that is offline, or does not send the field, no number.
- **How a session knows:** `showHow` (`lib/projects.ts`) is in every starting text of a project. Any other session is told by the button beside the message box (`askFilesText`, `canAskFiles`), which sends its message through `sendTo` like everything the user writes, with `clear`: `sendInto` then writes only into an input box that is seen to be empty (`boxState`, for Codex with `CODEX_BOX`), so that nothing half-written in the terminal goes along. The command is the `qd` of `machineInfo`.
- **Taking back:** `qd unshow <id> <key>`; the key is printed once by `qd show` and kept as a hash. The user does it on the card (`POST /api/shelf/<id>/back`, which wants an `Origin`, as browsers send it), here or through the hub.
- **What is served** has one of four fixed types, `nosniff`, `no-store` and a CSP with `sandbox`; a PDF opened by its address is saved, because no browser draws one under `sandbox`. `finalize` leaves these answers alone (no ETag, no copy). Do not serve another kind without asking what it can do when its address is opened directly.
- **Another machine's file** stays there. `shelfFrom` takes the place of `proxyToNode` for it: reading and the user's taking back only, four at a time while the others wait, 10 MiB each, and our own headers instead of that machine's (`relayedHeaders`). The hub tests the content against the type once more (`isSent`): a page that a machine calls a picture is not handed on. (`/api/report-picture`, the small pictures, goes through `proxyToNode` like any other request: the type is that machine's, the content is not looked at again; its `nosniff` and CSP are kept.) Nothing is looked for elsewhere when it fails.
- **Limits** (constants in `lib/shelf.ts`): room is set aside before the bytes are read, without an `await` in between (`reserve`). Free space is asked of the volume the shelf's folder is on (`statfs` of the folder itself), not of the home folder. Expiry is decided when a file is read; `sweep` (start, every 5 minutes) only tidies, and touches only files with our names in a folder that is ours alone.
- **Log:** id, kind, size. An error of the file system is logged by its code, because its text has a path.
- **Left out on purpose:** a page that lists all files, HTML, copying between machines, anything that goes back to the session.
- **Tests on a mounted volume:** the server touches nothing under `/Volumes` (`lib/protected.ts`). When `$TMPDIR` is there, a test server is told its own folder, `QUARTERDECK_TEST_DIR`; only that one is let through.
- **Tests:** `test/shelf.test.ts`, `test/shelf-server.test.ts` (`QUARTERDECK_TEST_DISK` stands in for the disk), `pagecheck.py shelf`.

### Usage stats

Tokens and activity per day, for the overview and for project budgets.

- **Where:** *usage stats*: `refreshStats` starts `lib/stats.ts` as a low-priority process every 5 minutes; `statsApi` reads its cache; the hub adds the nodes' numbers. `usageMap` gives each session its tokens for today and seven days.
- **Endpoint:** `GET /api/stats?days=7..31` (`local=1` = this machine only).
- **Depends on:** transcripts; optionally `quotaUrl` (`quotaStatus`). Codex usage is not counted.

### Per-session changes

- **Where:** *per-session changes*: `sessionChanges`. **Endpoint:** `GET /api/changes?session=`.
- It lists the files named in the session's own Edit/Write calls and diffs each with git. Files changed through shell commands do not appear. It scans the main transcript only; edits made by sub-agents, which have files of their own, are not found.

### Push notifications, preferences, marks

- **Where:** *push notifications* (`sendAll`: Web Push and Telegram). What triggers them is under *other agents*: `watchJobs`
  (every 2 s, compares states on all machines), `heldDone`, `setNotifyPrefs`, `setMarks`. Health warnings: `healthAlerts` under *weekly self-check*.
- **Endpoints:** `GET /api/push/key`; `POST /api/push/subscribe`, `/unsubscribe`, `/test`; `POST /api/notify-prefs`; `POST /api/marks`.
- **State:** the files above; in memory the last state of each session and the time of its last "finished" push.
- **Only the server the devices subscribed to sends**, normally the hub. Marks and preferences are kept there too, with keys `<node>:<id>`.
  A node has a `marks.json` of its own, for pages opened on it directly; the hub reads only `replaced` from it (`takeReplaced`, each handover once). *Handled* is compared with the session's own times, so for a node's session it is never set earlier than that node's clock says (`nodeStamp`).

### Fleet

One page for several machines.

- **Where:** *fleet*: `FLEET`, `pollNode` (every 3 s), `fleetStatus`, `proxyToNode`; the WebSocket relay is the `proxy` kind in `websocket`.
- **Endpoints:** `GET /api/fleet`; `/n/<id>/api/…` and `/n/<id>/ws/…` are forwarded to that node.
- **State:** `nodeState`: the node's last `/api/sessions` answer. Offline after three failed checks.
- **Depends on:** each node authorising the hub's Tailscale address itself.

### Machine health and build id

- **Where:** `lib/machine.ts` (`startHealth`, `buildId`, `PROTOCOL`), `machineInfo` in *this machine: build + health*. **Endpoint:** `GET /api/hello`.
- `buildId` hashes `server.ts`, `menu.ts`, `package.json`, `bun.lock`, `lib/`, `public/` and the two scripts that run on every machine, `scripts/qd` and `scripts/qd-notify`. The rest of `scripts/` is not in it.
  `scripts/deploy-node.sh` uses the id to prove that a node runs the new code.
- `PROTOCOL` is a number to raise when hub and node must be updated together; the page warns about a node with a lower one.
- `lib/watchdog.ts` kills the process when its main thread hangs, so that the service manager restarts it.

### Weekly self-check

- **Where:** *weekly self-check*: `runSelfCheck` runs `scripts/selfcheck.ts` against this server with a throw-away session. **Endpoint:** `POST /api/selfcheck`. **State:** `selfcheck.json`.

### Project check

- **Where:** `scripts/pjcheck.ts`, run by hand (`bun run pjcheck --cwd <folder>`), never by the server or the GitHub workflow: it needs a Claude login.
- It starts this checkout's server on a free port with a temporary config, builds a project around a throw-away Haiku session and walks
  through threads, reports (a long one, one held while a question is open, none while a background command runs), limits, pause, budget, rename and removal; two Codex threads too, when Codex is on the machine.
- **Not covered:** branches and merging (`test/land*.test.ts`), a review (it reads git: `test/reports*.test.ts`), and Codex's questions in its terminal (`test/codex-server.test.ts`).
- **Clean-up is kept trivial** (the comment above `type Run` says how): nothing is created in the folder, there is no git, Codex's configuration is
  not touched, processes are stopped only through their handles, the temp folder is known by device and inode, a session is touched only while its full id is the recorded one, and its conversation is deleted only once the session is seen to be gone. A killed run is not cleaned up after; the next one says what it left. Keep it that way: `test/pjcheck.test.ts` fails when the script gets the means to do more.
- **Names:** every session of both checks is called `qd self-check` or `qd self-check …` (`lib/selfname.ts`); `watchJobs` and the page's `notifyTransitions` keep those out of pushes, toasts and sounds.

### Other agents and hooks

Anything in tmux can report "needs you" or "finished" through its own hook.

- **Where:** *other agents*: `agentNotify`, `agentOf`, `pushAgentEvents`; `scripts/qd-notify`, `scripts/hooks/opencode.js`.
- **Endpoint:** `POST /api/notify` (this machine only). **State:** `agentEvents`, the last 60, in memory.

### Handing a session over to a fresh one

- **Where:** *handing a session over*: `actHandoff` asks for a note, `handoffTick` (every 3 s) waits for it and starts the new session; texts in `lib/context.ts`.
- **Endpoint:** `POST /api/handoff`. **State:** `handoffs`, in memory: a restart in between forgets the request.
- In a coordinated project the new session replaces the old one in the project's record (`threadMoved`). Where project and thread are on different machines, the project's machine learns of it from the marks (`replaced`) in that machine's next answer, and takes it over in the same step (`takeHandovers`, called by `pollNode`). A thread is known by machine *and* session id.
- The old session is left as it is; `replaceMark` (`lib/marks.ts`) marks it handled and notes its successor in `replaced`. On the page such a session, while handled, does not count as waiting although `state.json` still has its old question (`listState`, `stillHandled` in `home.js`: only a new message ends that), and `replacedTag` leads to the successor.

### Coordinated projects

A coordinator session hands work to threads (Claude Code or Codex, on any machine), hears when they stop, and the user merges.

- **Where:** *coordinated projects* in `server.ts`; `lib/projects.ts` has the types, `threadState`, `Limiter`, and the
  texts a coordinator, thread or reviewer is given; `lib/reports.ts` has everything about a report that needs no server. A project's record lives on the machine its coordinator runs on.
- **`scripts/qd`** is what the coordinator runs. It passes its arguments to `POST /api/pj` on the same machine; `pjCommand` carries them out and answers in plain text.
- **`POST /api/project`** is the page's side (`pjAct`): `op` = `create`, `update`, `pause`, `resume`, `remove`, `land`, `review`, `done`, `reopen`, `forget`.
- **`/api/land`** works on the machine that has the branch: GET shows what would be merged (`diff=1` adds the diff), POST merges (`landInfo`, `actLand`; the merge itself is `mergeBranch` in `lib/land.ts`).
- **`machine(node, path, body)`** is the one way to call any machine's API, this one included.
- **`projectThreadModel`** in the config (`PJ_MODEL`) is the model of the Claude threads started by `pjCommand`, reviewers included; without it, the account's default.
- **State:** `projects.json` and the reports (below); in memory the hourly limiter, notices not sent yet, merge information, the coordinator's last words, the quota.

`pjTick` runs every 3 s and, for each project:

1. notes the coordinator's latest message, and pushes only if a paragraph in it begins `NEEDS YOU:`;
2. pauses the project if its coordinator is gone or its budget is used (`pjBudget`: daily tokens, account quota);
3. works out each thread's state, how long it has been working, and tells the coordinator after `checkMinutes`;
4. refreshes merge information for a thread that has a branch, when the session moved and every 20 s while there is something to merge (the user may merge by hand);
5. when a thread has finished, asks something or closed, writes a report down (`pjRecord`), also while the project is paused.

**When a thread has finished.** All of: `threadState` is `idle`; nothing it started in the background still runs (`backgroundWork` reads `inFlight` of
`state.json`; such a thread counts as `working`, `backgroundOnly` tells the two apart); this has not changed for `settleMs` (5 s, Codex 20 s); its last
message is not empty and is not the one reported before (`msgMark`: the message's id, so the same words said again are news). A session in which nothing has been said is `fresh` and counts
as `starting`. For Codex, `codexTurn` looks for the last start or end mark as far back as it takes: turns are often longer than any fixed tail.

A thread whose machine cannot be reached is `offline` (`stateOf`): nothing is reported or concluded about it, and it keeps its place under the thread limit.

**A report** (`Report` in `lib/reports.ts`) holds the whole last message (`claudeSaid`, `codexSaid`: every text part in order, to the byte; Claude Code writes the parts of one message as lines with the same `message.id`), the three opening lines every thread is asked for (`OPENING`, read by `parseBlock`),
a reviewer's verdict, the branch with head and diffstat, the files (of the branch and not yet committed; without a branch, what `git status` and new commits show since the
thread's previous report, or since it was started, whoever changed it; none for the first report of a session that was taken in), tokens, and what the user wrote to the thread from the page (`userSaid`; `machine()` marks the server's own messages with `by: "qd"`).
`pjView` gives the page the latest one per thread as `report`. `qd report <thread> [n]` prints one to the byte, `qd reports` lists them with their delivery state.

It is on disk before anything is noted as dealt with (`settled` in `pjTick`, `Ledger.mark`). When it cannot be written it is tried again every round; meanwhile `pjView` has it under `unwritten` and `qd reports` says NOT SAVED.
*Known limits:* a write fails, and the thread answers again before the disk recovers: only the later report is stored, as only a thread's latest message is looked at. The page does not show `unwritten` yet.

**Delivery** (`pjDeliver`, every 1.5 s; the decision is `deliveryStep`). Oldest first, one at a time. What is sent is `reportText`: whole up to `reportLimit` of the project
(or `projectReportLimit` in the config, 8000 characters), else beginning and end with a line between them that says what is missing. Two ways:

- *A message from another session* (`peerSend`), Claude Code's documented way: `claude -p "/qd-post <session> <file>"` with the small plug-in in `lib/qd-post`, whose
  `command.run` hook calls `$.session.send`. No model is called; should the plug-in not load, the line would be a prompt, so the command has a dead API address, one tool and 15 s. A
  message is read between two steps or starts a turn, and never answers a menu. `crossSessionInbound` of the user's Claude Code settings applies.
- *Typed* (`/api/send` with `guard`), when the first does not work on this machine or was not seen: only while no menu is open (`/api/send` answers 409 with `held` then, which means later again; `pasted`: a question came up between text and Enter, so the report counts as sent and is looked out for) and the input box is seen, whole and empty (`coordScreen`, `boxState`: a dim suggestion is not text; a box whose top is off the screen is `unknown`, which is not empty). An unreadable box for as long as all tries together take (`BLIND_MS`) makes the report `failed`. *Known limit:* a draft the user pastes in the 250 ms between the paste and the Enter of `actSend` is submitted with the report.

Either way it waits while a menu is open at the coordinator. A report is `delivered` only when a message with its project, thread and number, later than the first sending, appears in the coordinator's own transcript (`isReport`), and only then does it count for the `Limiter`.
Otherwise it is sent again, five times at most, then it is `failed`: shown by `qd reports` and `undelivered`, pushed to the user, and tried again when the project is resumed. *Known limit:* a report not delivered yet counts as delivered when the user pastes its heading line to the coordinator: a typed report looks the same.
Notices (merged, still working) take the same way through `tellCoordinator`, but are kept in memory only.

**Project memory** (`lib/pjmemory.ts`; what was `notes` up to 0.5.0, taken over by `memoryOf`): entries with number, text, author and time in the project's record. `by` is the author's name, to be shown; whose an entry is goes by `who`, the `key` of the thread's record, because a project that is created again can have another thread of that name. `memoryCommand` carries out
`note`, `notes`, `replace`, `forget`, and for the coordinator `pin` and `unpin`; `pjMemory` saves, all in one go without an `await` in between, and takes the change back when the disk refuses. A thread uses `qd` with `--as <name>.<key>`
(`qdOfThread`) and can do nothing else with it (`pjThreadSays`); the key is made for each start, so a session whose start was taken for failed cannot act as the one started after it. It keeps threads apart and is no protection against a program that wants to deceive: any on this machine can read it. `threadBrief` puts `memoryStart` (the pinned and the newest entries in full, at most `START_MAX`, and a line about the rest), how to write
(`memoryHow`) and, at its very end, `memoryReminder` into the starting text. That is the only reminder: a `send` is passed on as it was written. What an entry is, threads and coordinator are told in the same words (`ENTRY_IS`). A thread can add `THREAD_ADDS` entries between two of its reports; `memoryCommand` refuses the next one. The count is `noted` in the thread's record: every entry added since the last report, also one that was removed again. A report that it waits at a question does not reset it, and neither does a handoff note (`moving` in `pjRecord`), so the session that takes over goes on with it. A report keeps how many of them are still there, shown by `qd reports`. Two ways lead to the memory when the thread cannot reach this server:

- *Codex's sandbox* has no network, not even to this machine. `qd` then leaves the request as a file in the letter box (`lib/qdbox.ts`) and waits for the answer there. Whoever is in the sandbox can write there, so nothing but a thread's memory commands is ever carried out from it.
- *A thread on another machine* asks its own Quarterdeck, which shows the request in `/api/sessions` (`pjAsks`); the hub finds it with its next poll and brings the answer (`relayAnswers`, `POST /api/pj-answer`). What was answered, a refusal too, is saved together with what was done (`heard` in `projects.json`) and forgotten when that machine no longer asks, so a lost answer or a restart does not carry it out twice. `machine.qd` in the same listing is the command of that machine; one too old to have it makes the thread put its entries into its report instead.

*Tidying* is the coordinator's; the program only reminds. `untidy` says when: `TIDY_AFTER` entries newer than `tidied` (the last number given out when the coordinator last replaced, forgot or pinned one; the user's delete button does not count), or entries that do not fit into a starting text. `tidyLine` then goes, through `tidyWith`, as last line with the next report or notice, once in `TIDY_EVERY`: `told` is when. While the entries are larger than a starting text holds (`overBy`), it goes with every report, and says by how many characters, and how many entries a new thread does not see; notices keep to `TIDY_EVERY`.
It is recorded only when a message that ends with the line (`hasTidyLine`) is seen in the coordinator's conversation. Until then no other message has it (but every report while `overBy` is more than 0): a report that was sent with it is marked `delivery.tidy`, a notice stands in `pjTidySent` (in memory, `tidySeen`) for up to a minute, or as long as it is to be sent again. `tidied` and `told` are part of the memory in `projects.json`. The coordinator's instructions say the same (`TIDY_HOW`).

A project that is removed leaves its memory under `kept` in `projects.json`, by folder; a project created there again takes it over.

The page gets the number (`notes`) and a counter of changes (`notesRev`) with the listing, and what `tidyShown` makes of `untidy` (`notesNew`: new entries, when they are enough to be a reason; `notesLeft`: entries left out), and fetches the entries when they are unfolded: `GET /api/project-memory?project=`; `op: "forget"` of `/api/project` removes one, if its text, author, pin and time still are what was shown.

**For the page:** `GET /api/report?project=&n=` is a report in full; `GET /api/report-picture?project=&n=&file=<index>` serves a picture among its files. The path comes from the record, never from the request,
and `readPicture` (`lib/reportfile.ts`) opens it where `placeOf` says. Pictures on another machine are listed, not shown.
`GET /api/report-files?project=&n=` says which of the files are worth a link (`worthALink`: name and beginning), asked when the list is unfolded; `GET /api/report-file?project=&n=&file=<index>` serves one (`readReportFile`, `lib/reportfile.ts`) as the shelf would: its test of the kind, its size limit, its headers, and through the hub its `shelfFrom`, not `proxyToNode`. Names the shelf does not know are taken for text and sent as `text/plain`, and so is what begins with `#!`, which the shelf itself refuses.
It is the file as it is now: `placeOf`, the one place for the list, the viewer and the small pictures, takes the working copy while that exists (then the project folder is not asked, it may have another version) and goes through no link. The report keeps the real path of both folders; one whose real path is another now is not read. (In reports from before this, a folder that was itself reached through a link is not read either.) A refusal carries `refused`, a word of `REFUSED` in `viewer.js`. A file of a thread that ran on a third machine (`node` of the report) is listed with the machine's name, not opened (backlog): the record is here and the file is there, and no request between machines names a path.

`qd` commands and delivered reports pass the `Limiter`; over the hourly limit the project pauses. A **review** is an ordinary thread named
`review-…`, started with `reviewTask` and marked finished once its report is delivered; a Codex reviewer's terminal is closed then (`/api/codex/close`: by its exact name, and only while `codexTmux` gives that name to this session id and to no other). Only if that report is the reviewer's latest and has a verdict, and it is idle and has done nothing since; one whose report asks the user to decide something stays, because the list leaves finished threads out. **Merging** is a plain `git merge` in the project
folder (`lib/land.ts`). It is refused while the folder has a merge, rebase, cherry-pick or revert of the user's open, or unresolved
conflicts, or is on no branch. The thread's branch is resolved once, as `refs/heads/…`, and that commit is what is checked and merged. Then `git merge-tree --write-tree` tries the merge without touching the index or the files (**git 2.38 or newer**; an older one is
refused with that message): on conflicts the error names the files and the folder is untouched. It is also refused when anything
exists on disk where the branch adds a file (or where it needs a folder): git would replace an ignored file without a word. The disk itself is
asked (`lstat`), so its own rules for case and Unicode apply. This also refuses a rename that only changes case on a disk that ignores case,
and a tracked file that becomes a folder or the other way round: those are merged by hand. Only then, and only if the
folder's branch and HEAD are still what was checked, does the real merge run, with autostash off and `branch.<name>.mergeoptions` emptied.
**Success is read from the folder, not from the exit code**: same branch as before, no open merge, the thread's commit contained in HEAD. Only
then does `pjAct` mark the thread as merged and tell the coordinator. Otherwise the folder stays as git left it and the error says what was found,
and `pjAct` keeps it as `refused` (time, reason, the branch's head) with the thread, until a merge succeeds, the branch moves or its commits are in the folder (`refusalOver`, asked when `pjTick` reads the merge information). Not kept: "nothing to merge", and a machine that did not answer, as nobody knows then whether it merged. An answer that comes after the thread was handed over is about the session before: nothing is noted with the successor.
**Nothing here ever aborts or resets in the user's folder**: whose merge state it is cannot be told afterwards. One gap is accepted: a file that
appears in the folder in the instant between the last check and git's own merge. `pjNodeWatch` sends the push for projects that live on other machines.

### Plug-ins

- **Where:** *plug-ins*, types `PluginCtx` and `Plugin`. Loaded at startup from `plugins` in the config, with the server's full rights.
- **Endpoints:** `/api/plugins` (list), `/api/p/<name>/…` (the plug-in's own API), `/plugins/<name>.js|css`.
- **Page side:** `window.QD` in `app.js`, *plug-ins*. Both are used by code outside this repository: keep them compatible.

### Remaining endpoints

`GET /api/ui` (default language) and `POST /api/clientlog` (a few numbers from a device into the log, for problems seen only
there). Any other path is a static file (*static*: `public/`, and `/vendor/` from a fixed list of packages) or falls back to the page.

## The page

`app.js` holds the merged answer of all machines in `data`, the open session in `cur`, and redraws from them. `poll` runs
every 4 s; `mergeFleet` tags each item with its `node` (`""` = the machine that serves the page) and `nb(node)` gives the URL
prefix. Painting waits while someone types. Blocks that would flicker compare their HTML with the last one (`_html`, `_sig`)
and keep the DOM when nothing changed; do the same in new blocks.

| Part | Main functions | Notes |
|---|---|---|
| Routing | `route`, `go`, `teardown` | `#/<view>/<id>[/<machine>]`; views `job`, `t` (transcript), `cx` (Codex), `tmux`, `shell`, `here`, `proj`, or a plug-in's page |
| The list | `renderList`, `rowHtml`; the rules in `home.js` | From 760 px beside the page, on a phone the page itself (`applyLayout`) |
| The selected row | `renderPane`, `paneHtml`, `paneChat`, `lookAtSel` | `#homeA`, on a phone `#sheet`; see below |
| Usage page | `renderUsage`, `renderOverview`, `machinesBlock` | `#/usage`; also the device's settings |
| Project page, default home page | `renderDash`, `jobCard`, `codexCard`, `finishedSection` | A project page is this dashboard narrowed to one folder; beside the sidebar the home page draws no session cards, see below |
| Switcher, previous sidebar | `allItems`, `renderFind`, `renderSide` | |
| Header of a session | `refreshMeta` | Stop, pin, notification setting, context, handover (`handoff`) |
| Views | `setTab` | `chat`, `term`, `split`, `changes`, `pj`; the choice is remembered per kind of session |
| Chat | `openChat`, `addEvent`, `renderLive`, `renderActivity`, `follow` | `/ws/tail`; the live preview element becomes the finished message |
| Background work, tasks | `pollSub`, `pollBg`, `renderBgStrip`, `renderTasks` | |
| Questions | `renderPrompt`, `readPrompt`, `pollPrompt` | Menu → card of buttons; an answer is keystrokes. `readPrompt` reads what is asked now and believes it, also "nothing"; `pollPrompt` leaves "nothing" to the stream |
| Contact | `contact`, `streamsAlive` | After failed polls, a pause of 15 s (sleep) or another server build: the card is hidden until it has been read again, and a stream that gives no sign of life in 4 s is opened anew |
| Dialogs | `openDlg` | The only way a `<dialog>` is opened: it resets `returnValue`, or Esc would count as the OK of the last time (`test/dialogs.test.ts`) |
| A file shown by a session | `makeShelf` in `shelf.js`, called by `addEvent` | The card; only in the main Chat view, not in the small conversations (`miniChat`) |
| Files to look at, *Show me the files* | `drawShelf`, `drawAskFiles`; drawn with `refreshMeta` | `#shelfStrip`, `#askFiles`. What is known of a file is kept once a conversation (`ctx.files`), for its card in the text and the one in the line |
| Viewer | `makeViewer` in `viewer.js`, `openLink` | Pictures and files of this server, in a layer over the page; see below |
| Turn dots | `navInit`, `navBuild`; for a finger `navTouch`, `turnList` | See below |
| Terminal | `openTerm`, `connectPty`, `fitTerm`, `renderKeys` | xterm.js on `/ws/pty`; finger scrolling is sent as mouse wheel |
| Split view | `setTab("split")`, `fitTerm` | While a question card shows, the terminal must not ask for fewer rows, or the card flickers |
| Composer, files | `$("#composer").onsubmit`, `addPending`, `uploadAttachments` | |
| Changes | `loadChanges`, `diffHtml` | |
| New session | `openNew`, `loadProjects`, `loadMemory` | |
| Push, sounds | `ensurePush`, `pushOff`, `chime`, `speakLatest`, `notifyTransitions` | |
| Voice mode | `setVoice`, `voiceEvents`, `voiceAsk`, `drawVoice`; the rules in `voice.js` | `#voiceBar`; per device: `voice`, `voiceSend`, `voiceHint`; see below |

**The one list.** `public/home.js` has no DOM and no network: `listRows` puts every session and project into one of four groups (and `earlier`, folded at the end of *Needs you*),
exactly once; `byProject` regroups the same rows; `lastReview` and `reportOf` read what the project listing says about reports.
`reportOf` is the only place that knows the names of those fields; without them everything goes by a thread's state.
What to know before changing it:

- A row's `key` (`job:`, `cx:`, `tmux:`, `co:`, `th:`) is its identity for selection, drafts and what is held back.
- `aside` in `app.js` says whether the user has put a row out of the way: `handled` and `later` are marks on the server (`lib/marks.ts`), `sent` is local, for a row just answered. A mark `later` holds for one question or one state of the branch (`about`). Which asking it is, is told by the time of the session's last message (`saidAt`, `lastMessageAt`) or the number of the report, not by its words; a row with neither cannot be put off, and one seen at work loses its mark.
- An answer is held for `HOLD` (4 s) because a key pressed in a session cannot be taken back. `flushHeld` sends it as soon as the user moves on, opens something or leaves the page. Before it goes out, what was shown (`hn.shown`) is compared with what is asked now (`askedNow`): the whole menu (`menuSig`), the text, and whether the session has gone on since. On any difference nothing is sent and the row is shown again. Over a menu's buttons stands its own title, whole, never the words of a report or of the session's record.
- An action never looks at what is open. A button carries its target as it was drawn (`target`, `targetOf`): project, machine, thread, session, commit; `stillThere` refuses when that has changed, and the server merges only the commit that was shown (`head` in `op: "land"`).
- The server compares, too, at the moment it writes into the terminal (`shown` in `/api/keys` and `/api/send`, `elseAsked`, `lib/asked.ts`): the menu, how far the session's record had come, and what has just been written by somebody else. It answers 409 with `changed`. The page's own look cannot be enough: its listing is up to a second old. The choice card in a conversation uses the same (`answerKeys`): one `token` for all a card does about one question.
- When the page is hidden or closed, a held answer goes out as one `keepalive` request without the page's comparison; the server's is enough. A node with `PROTOCOL` below 3 does not compare, so nothing is held for it. A reply is kept in `localStorage` (`onItsWay`) until its arrival is known.
- **A mark says what was seen**, never "up to now": the listing can be seconds old, and an answer or a question may have come since. *Handled* on something that asks is a mark `later` with `done`, for that question only, and with `said`, when the words SHOWN were said (`row.said`: of the report, of the coordinator's last words, or `wordsSeen` of the session): by that every other list knows it, and this one knows a ✓ tapped on a card. *Handled* on a session at rest is the time in `handled`: how far the session was as drawn (`seenStamp`, sent as `upTo`; the server refuses a mark without it). A key, a tap and a swipe act on the row as it was drawn (`hn.shown`, `hn.rows`, the button's `data-` attributes), never on what the lists have become. A dialog (`row.wait`) cannot be marked handled by any of them. The list leaves those marks to `aside` (`jobState(j, true)`), so that a handled question stays a row under *Quiet*.
- ✓ on a card or a sidebar row goes through `markTapped`: once the mark is stored, `showUndo` with `quiet` offers Undo for six seconds, which stores the mark that was there before (or none). `placeUndo` keeps that line above the message box.
- The menu on a session's screen is asked for only for the selected row: `/api/prompt` opens a terminal client on the server.
- The conversation under the row is a `miniChat` with `unwatched`: it must not count as being read, or the phone gets no push.
- `newHome()` is the switch back to the previous home page, kept on the device; both draw into `#dash`.

**The default home page** (`newHome()` false) has two forms, chosen by `wide()` (900 px, where the sidebar shows):

- Beside the sidebar: `renderPjStrip` draws `bigCard`s, then `#pluginTop`, `renderOverview` → `drawActivity`: the activity map with today, quota and the busiest sessions under it (at most 1200 px wide), and once unfolded (`ovOpen`, the same device setting as on a phone) the numbers in words, `machinesBlock`, and the device's settings. No session cards: the sidebar lists the same sessions.
- Without it: a strip of small project cards and the columns of session cards.
- The excerpt on a big card is `plainWords`, a thread's colour and place `threadGroup` and `openThreads` (all in `pjtext.js`, with `cardRows`; the project page groups by the same `threadGroup`). `cardRows` says how many cards stand in each row, and `fitCards` lays them out and hides what does not fit in two rows once the card is drawn, from the end, so a thread that asks is the last to go.
- The block: `activityRows`, `shadeScale` (five shades by quantile), `compareDay`, `quotaBar`, `ranked` in `public/activity.js`. In the Soft look a day can be chosen (`shownDay`, `pickedDay`): each day carries its own `topOut`, and `machines[].dayTops` is false for a node too old to send them. A day's `hours` are 24 numbers from `lib/stats.ts` through `lib/hours.ts`; `null` for the day = no figures (an older cache or node, never drawn as zero), `null` for an hour = still to come. *Top today* is `topOut`, by output like the day's total; `top` adds fresh input and cache writes. The usage page of the one-list home keeps the tiles and charts.
- The style rules stand between `@project-cards` and `@end` in `style.css` and start from `#dash`. Tests: `test/dashcards.test.ts`, `pagecheck.py dash`.

**The message box** belongs to the open conversation: text and files are put away (`putAway`) and brought back (`openDraft`) per `ctxKey`.
A message leaves the box when Send is pressed; one that was not sent goes back into its own conversation's (`putBack`). `/api/send` presses
no Enter while a question is on the screen: it looks before the text goes in and again before the Enter.

**The viewer** (`viewer.js`, `<dialog id="viewer">`). From a home-screen icon there is no address bar, so a page of its own has no way back: nothing of this server may be opened as one.

- One click listener on the document takes every link for which `linkKind` says `file` (same origin, not the app itself, `/n/<id>/api/…` included), the report pictures (`data-pics`: all of that report) and `img.pic` (pictures in Markdown, marked by the DOMPurify hook; those of one message together). With ⌘, Ctrl or Shift the browser has the click. Other sites and views of the app are left alone.
- It owns one history entry (`ownEntry`, `history.state.viewer`), with the address unchanged, so `go` does not run. Every way out is `history.back()`, and `popstate` closes; an entry met without a viewer (Forward, a reload) is left at once. Do not close the dialog directly: the entry would stay behind.
- Files are fetched and drawn from a blob: that gives type, size and the reason of a failure. HTML is never drawn. The app's own page as an answer means that there is no such file (`staticFile` falls back to it).
- `staysInside` (iPhone and iPad from the icon): *Open in the browser* and a download would stay inside the app there, so there are *Copy link* and the share sheet.
- Tests: `test/viewer.test.ts`, `pagecheck.py viewer`. Not covered: the system's back gesture, the share sheet, PDFs and the real safe areas of a device.

**Turn dots** (`#turnNav`, `app.js`). Two strips in one element; which one it is, `(pointer: coarse)` says, and of the events on it `pointerType` (a trackpad on a tablet still points and clicks).

- Mouse: at the left edge (right below 700 px), hover shows the label, a click jumps. Keep it as it is.
- Finger (class `touch`): 44 px at the conversation's right edge, positions set by `navPlaceTouch`, again whenever `#chat` changes its size (a question card). `nav.g` is the gesture; while it exists `navBuild` does nothing and `follow.touch` keeps new text from pulling the view. Every end goes through `navEnd`; `navEnd(true)` goes back to `placeNow()` of the start. Under the added part of the strip a button or link of the conversation still gets its tap (`under`).
- A tap opens the contents (`turnList`, `<dialog id="turnList">`): all loaded messages of the user and reports, more than there are dots. Opened with `openDlg`; its history entry is `ownEntry("turns", …)` in `viewer.js`, the same as the viewer's: leave it with `leave()`, never with `dialog.close()`.
- `loadEarlier(place)` keeps what is being read where it is; `holdPlace` goes on with that for some seconds, because reports above get their full text later.
- Layers: strip 15 and label 16, below the sheet of the list (25), toasts and the undo bar; question cards are beside the conversation, not under the strip; the viewer and the contents are modal dialogs above everything.
- Test: `pagecheck.py dots`. Not covered: how it feels, the system's gestures at the edges, the keyboard going away.

**Voice mode** (off by default, switched on under `⋯` of a session, in the header of a Codex or earlier conversation). `voice.js` has the rules, without DOM and speech; `app.js` brings events and the device's voice.

- `reader` reads one text at a time and keeps only the newest message that arrives meanwhile; a question waits its turn and is read once (told apart by `menuSig`). `hold`: nothing starts while the box has the focus and text in it. What stops it: `say.stop()` in `teardown`, `setTab`, `voiceHide`; `say.typing()`.
- What is new: every event after the first batch; when the stream starts anew, what follows the last known id (`newSince`). What came while the page was hidden is not read afterwards, but a question that still waits is.
- A refusal shows as an error (`not-allowed`) or as no `start` within 4 s; the text is kept for *Read it now*. The page cannot see an iPhone's silent mode, so it only mentions it.
- `pauseSend` sends a text only when every input event of it came without a key press, and by pressing the Send button. Pasted, brought back (`setBox`), typed or unknown text never goes, nor text that came while the page was speaking or up to 1 s after: it may be the page's own voice. Nor does text that came while a question waited, even when the question has gone since, or where the page does not hear of questions (behind the terminal). A hidden page and an input method that is composing put it off; the pause then starts anew. An unknown case must stay on the side of not sending.
- Tests: `test/voice.test.ts`, `pagecheck.py voice` and `dictate`, with a stand-in for `speechSynthesis`. Not covered: which events a real device's dictation sends, and whether it lets the page speak.

**Coordinated projects on the page:**

- *Project page*: `coordBlock` (coordinator, threads grouped by what they need), `openPjDlg` (settings, and the form of a new project), `renderPjStrip`, `bigCard` (cards on the home page). Buttons are wired in `renderDash`.
- *Making a project*: always `makeProject`, which opens that form, from three places: the folder's page (`#pjCreate`), a session's `⋯` (`sessionToProject`; not for a coordinator or a thread, `inProject`) and *New* (`newKind` = `project`: the dialog then asks for machine and folder only, `drawNew`). `drawTaken` says there that a folder has a project (`pjRec`), so that nobody fills in a form the server refuses. A session whose own folder has one goes through *New* first (`newAdopt`), for another folder: a coordinator need not run in its project's folder. *Known limit:* the page compares paths as text; a symbolic link to a folder that has a project is refused only by the server. Test: `pagecheck.py newproject` and `newcases`.
- *Thread bar*: `threadBarHtml`, `renderThreadBar`, `threadBarTap`: the project's conversations across the top.
- *Threads view*: `renderPeer`, `peerThread`, `peerLayout`: one thread beside its coordinator, drawn by `miniChat`, a smaller reader of the same stream. Without an open thread `peerThread` is null: no pane, and the thread bar (`doneBit`) says so; a message being written there (`peerBusy`) keeps the pane until it is gone. Test: `pagecheck.py threads`.
- *Waiting questions*: `threadAsksTick` (every 3 s) lists asking threads above the message box; it answers only if the question is still the same.
- *Reports and commands*: `pjtext.js` recognises `[report from thread …]` with its number, `[from Quarterdeck] …` and `qd` calls in shell commands. Its patterns must match the texts in `lib/projects.ts` and `reportText`. `fillReport` completes a card from `/api/report`: opening lines, whole text, files, pictures.

**An offline machine.** `offlineWhy` (`home.js`) turns the raw error of the hub's fetch (`pollNode`) into a sentence; the raw text is only the `title`. A new kind of failure gets a line there. An action on a machine that does not answer (`proxyToNode`: `unreachable`) is worded by the same function, in `api`.

**i18n.** The English text is the key: `t("…")` in `app.js`, `data-i18n` in `index.html`, translations in `zh` in
`i18n.js`. Where one English word needs two translations, the second use has its own key, and `en` holds the English to show for it. Texts the server writes itself use `tr()` and the `ZH` table in `server.ts`; `test/i18n.test.ts` fails on a key written twice and on a `tr()` text without Chinese.

**Service worker** (`sw.js`). Shows pushes, opens the session on a tap, and serves the page's own files from a copy while
fetching the current ones (`isShell` lists which). So a device shows the previous version once after an update, then offers a reload. `/api/` and `/ws/` are never cached.

## What it relies on that is not a public interface

This is what breaks when Claude Code or Codex updates. Paths under `~/.claude` apply to each profile's directory. After an
update run `scripts/selfcheck.ts` and `scripts/pjcheck.ts`.

### Claude Code: files

| What | Fields or shape | Used in |
|---|---|---|
| `jobs/<id>/state.json` | `sessionId`, `resumeSessionId`, `name`, `intent`, `state`, `tempo`, `detail`, `needs`, `output`, `cwd`, `originCwd`, `createdAt`, `updatedAt`, `worktreePath`, `worktreeBranch`, `inFlight` (`tasks`, `queued`) | `scanJobs`, `jobSessionId`, `targetCommand`, `actRm` |
| same | `respawnFlags` (`--model`, `--permission-mode`) | `handoffTick` |
| `~/.claude.json` (or in the profile's directory) | `projects[<folder>].hasTrustDialogAccepted` | `trustedDirs` |
| `projects/<folder>/<session>.jsonl` | One JSON object per line; the file moves when the session changes folder | `findSessionFile`, `Tail`, `lib/stats.ts` |
| `projects/<folder>/memory/MEMORY.md` | Folder name = path with every other character than letters and digits as `-` | `memoryLayers` |
| `<session>/subagents/agent-*.jsonl` and `.meta.json` | `toolUseId`, `description`, `agentType`, `model`, `requestShape` | `/api/subagent`, `lib/stats.ts` |
| `<tmp>/claude-<uid>/<folder>/<session>/tasks/<task>.output` | Output of a background shell | `/api/bgout` |

### Claude Code: transcript lines

| Line | Used for | Where |
|---|---|---|
| Any | `timestamp`, `uuid`, `cwd`, `isMeta`, `isSidechain` | `parseLine`, `transcriptInfo` |
| `ai-title`, `custom-title`, `last-prompt` | Title and last message in the lists | `transcriptInfo` |
| `assistant` | `message.content` (`text`, `tool_use`), `stop_reason` (is the turn over), `usage`, `model`, `id` | `parseLine`, `lib/phase.ts`, `lib/context.ts`, `lib/stats.ts` |
| Tool names | `AskUserQuestion`; `Edit`, `Write`, `MultiEdit`, `NotebookEdit`; `TaskCreate`, `TaskUpdate`; `Agent`, `Task`, `Bash` | `lib/phase.ts`; `EDIT_TOOLS`; `toolSummary`, `lib/notes.ts`; `addEvent` |
| `user` with `tool_result` | `toolUseResult.backgroundTaskId`, `.agentId`, `.task`; the text "Async agent launched" | `parseLine`, `lib/notes.ts`, `addEvent` |
| `user` text wrappers | `<task-notification>`, `<system-reminder>`, `<command-name>`, `<command-message>`, `<local-command-…>`, `<bash-input>`, `<bash-stdout>`, `<bash-stderr>`, `<pasted_content>`, `[Image #n]`, `[Image: source: …]`, `[Request interrupted by user` | `parseLine`, `lib/usertext.ts`, `lib/tasknote.ts`, `lib/notes.ts`, `lib/phase.ts` |
| `user` with `isCompactSummary` | A compaction, not a new turn | `lib/phase.ts` |
| `attachment` | `queued_command` (`prompt`, `origin`, `humanTurn`, `<cross-session-message>`), `task_reminder` | `lib/usertext.ts`, `lib/tasknote.ts`, `lib/notes.ts` |
| `system` | `turn_duration`, `away_summary`, `compact_boundary` (`compactMetadata`), `informational` | `lib/phase.ts`, `lib/notes.ts`, `lib/context.ts`; `compactionsOf` greps the literal text |

A question's tool call is written only after the answer. `pendingQuestion` works around that by comparing the times of `state.json` and transcript.

### Claude Code: command line and behaviour

| What | Where |
|---|---|
| `claude --bg` with `-n`, `--permission-mode`, `--model`, `--resume`, `--`; the 8-digit hex id in its output | `actNew`, `actResume`, `parseBgId` |
| `claude attach`, `stop`, `rm`, `update`, `--version`; `agents --json --all` (`id`, `pid`) | `targetCommand`, `actStop`, `actRm`, `actClaudeUpdate`, `agentsCache`, `lib/machine.ts` |
| `claude auth status` as JSON: `loggedIn`, `email`, `planTier`, `loginExpiresAt` | `accounts` |
| `CLAUDE_CONFIG_DIR` separates logins and sessions | `profileEnv` |
| Background sessions need the exact folder trusted; `attach` on a session just removed brings it back | `bgTrustError`; `beingRemoved` |
| A background session works in a git worktree on its own branch | `landInfo`, thread texts in `lib/projects.ts` |
| Messages between sessions: a mod's `$.session.send`, `-p` with a mod's command, `--plugin-dir`, `--tools`, `--setting-sources`, `--strict-mcp-config`; `origin.kind` = `peer` and `queue-operation` lines in the receiver's transcript | `peerSend`, `reportIn`, `lib/notes.ts` |
| Hook JSON: `hook_event_name`, `message` | `agentNotify` |

### Claude Code: the terminal screen and keys

| Pattern | Where |
|---|---|
| Menus: numbered options, `❯`, `[ ]` / `[✔]`, rules of `─`, footer "Enter to select", "Esc to cancel", "←/→ to switch", "ctrl+g to edit", "Type something", the row of question names, "Submit" | `menu.ts` |
| A reply being written: `⏺ `, `⎿`, "esc to interrupt", spinner line, "Running 1 shell command", box-drawn tables, line wrapping at the terminal's width | `lib/livetext.ts` |
| The input box: between the last two rules, first line begins with `❯` | `inputBox`, for `actSend` |
| Footer hint "← N agents" | `opensOverview` |
| Keys: digit = choose, Tab / Shift-Tab = next / previous question, Enter = submit, Ctrl+U = clear, bracketed paste | `renderPrompt`, `actSend`, `threadAsksTick` |
| The slash command `/rename` | `pjCommand`, `rename` |

### Codex

| What | Where |
|---|---|
| `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | `codexScan` |
| First line `session_meta`: `id` or `session_id`, `cwd`, `originator`, `source`, `thread_source`, `cli_version` | `codexMeta` |
| `response_item` payloads: `message`, `custom_tool_call`, `function_call`, `local_shell_call` and their `…_output`; `compacted`; the `exec_command({cmd: …})` script; output with `chunk_id` and `exit_code` | `codexEvents` |
| `task_started`, `task_complete`, `turn_aborted`; `token_count` with `total_token_usage` | `codexMark`, `codexTurn`; `codexTokens` |
| Questions on the screen, anywhere on it: "Would you like to run the following command?", "Press enter to confirm or esc to cancel", "Trust this folder?", "Do you trust the …", "Allow Codex to …" | `codexAsks`, in `cxAskTick`; `scripts/selfcheck.ts` looks for "Trust this folder" |
| `codex resume <id>`, `-c notify=…`, `-a never`, `--`, `--version`; a `notify` line in `~/.codex/config.toml` | `actCodexStart`, `codexRefresh` |
| The JSON given to the notify program: `type`, `last-assistant-message` | `agentNotify` |
| Install locations of npm and Homebrew packages | `codexInstall` |

Also read, but steadier: `tailscale whois|status --json`, `tailscale ip -4`, tmux format strings, `df`, `nvidia-smi`, git.

## Where to start for common changes

Before anything else read `.claude/skills/verify/SKILL.md`: how to run a private test server and what to check. In tests of the projects code `QUARTERDECK_TEST_SPEED` runs its timers faster by one factor (`paced`).

**A new endpoint.** Add it in `handle` (`server.ts`, *server*). GET routes stand in a row by path; POST routes with a JSON
body go into the block after `req.json()`; a raw body has to be handled before that block. Auth, origin check, compression and `/n/<id>/` forwarding are
already there. Call it with `api(nb(node) + "/api/…")` so that it reaches the right machine. If it may only be called on the
machine itself, check `auth.who === "local"`. If a hub would break with a node that lacks it, raise `PROTOCOL`.

**A new thread state.** Start with `ThreadState` and `threadState` in `lib/projects.ts`. Then `pjTick` (is it worth a
report?), `reportText` (`lib/reports.ts`) and, if the text is new, `parseReport` in `public/pjtext.js`; `pjCommand` (what may be done in that state). On the page: `TSTATE`, the
groups in `coordBlock`, and the places that filter by state (`threadBarHtml`, `peerThread`, `renderSide`, `renderPjStrip`);
colours in `style.css`. Finished is not such a state: it is `thread.done`, shown as `"done"` by `pjView`. Tests: `test/projects.test.ts`, `test/pjtext.test.ts`.

**A new string on the page.** Write it in English in `t("…")`, or as `data-i18n` in `index.html`, and add the Chinese under the
same key in `public/i18n.js`. Search for the key first: a second entry silently replaces the first (the tests catch it). A text sent by the server goes through `tr()` and `ZH`.

**A new setting of a project.**

1. The field in `Project` (`lib/projects.ts`), optional, with a default for old records.
2. `pjAct` in `server.ts`: read and limit it in **both** `create` and `update`.
3. `pjView`, so that the page gets it, and wherever it takes effect (`pjTick`, `pjCommand`, `pjBudget`).
4. The input in the `pjDlg` dialog of `index.html`; fill it in `openPjDlg` and send it in the dialog's `close` handler.
5. The Chinese texts, the README, a test if there is a rule to pin down.

**A Claude Code or Codex release broke something.** Run the self-check to see what. For screens record a new case with
`scripts/record-screens.ts`, replace private values, add a failing test, then change the parser. Keep the old shape working: the machines of a fleet are rarely on the same version.

**A colour or a rule of the page.** Soft is the default look, laid over classic. Classic is `style.css`; `scripts/demo/pagecheck.py look` holds it to `scripts/demo/classic-look.json` (after a wanted change:
`pagecheck.py look --record`). The Soft look, `look-soft.css`, has no colours of its own but the red ground (`test/look.test.ts`). Which sign a state gets there — a filled card or a dot, always with a word or glyph — is decided by `sessionTone`, `threadTone`, `coordinatorTone` and `projectTone` in `home.js`; `app.js` writes it (`toneAttr` …) only in that look. Text there has no state's colour but amber where the user is asked. The switches for sounds and notifications are drawn there by `lineIcon`. In it, mind that an id inside `:is(…)` or
`:not(…)` gives the whole rule the weight of an id (use `:where`).

**A new file for the page.** Put it in `public/` and add it to `isShell` in `sw.js`, otherwise it is fetched over the network at every start.
