# Tests

```sh
bun test
```

No Claude Code, no network and no running Quarterdeck needed; it takes about a minute, nearly all of it in the files that start a server and in the two `land` files, which work in
throw-away git repositories (git 2.38 or newer).

Some tests start a server and have to listen on a local port. Where that is not allowed — a sandbox — they are skipped, and their
names say why (`portTest` in `port.ts`).

## Why these tests

Quarterdeck reads things Claude Code never promised to keep stable: its transcript files and what its terminal
shows. Most bugs so far were of that kind — a second way a finished background task is recorded, a tool line whose
bullet blinks, a table drawn as a box. Each of those is now a test built on what Claude Code really produced.

| File | What it pins down |
|---|---|
| `livetext.test.ts` | The reply shown while it is being written: recorded screens are replayed and the text must only grow — no jumping back, no repeated lines, tables as Markdown tables, nothing during a tool call. |
| `tasknote.test.ts` | Both ways a "background task finished" notification appears in a transcript. |
| `stats.test.ts` | Usage numbers: each message once, also when a transcript moves to another folder, across accounts. |
| `land.test.ts` | Merging a thread's branch: whatever the user has in the folder survives, and only what is really merged is reported as merged. |
| `land-server.test.ts` | The same through a server of its own, with an invented home folder and a stand-in for `claude`: when a thread is marked as merged and the coordinator is told. |

| `codex-server.test.ts`, `keys-server.test.ts` | Which Codex record belongs to which terminal, how the text it is started with gets there, notifications, `projectThreadModel`; the first keys to a terminal nobody had opened. Through a server of its own, with stand-ins for `claude`, `codex` and `tmux`. |
| `reportfile.test.ts`, `reportfile-server.test.ts` | Opening a file that a report names: kinds, links, places outside the list, other sites, another machine; and which sessions have files to look at |
| `reports.test.ts`, `reports-server.test.ts` | Reports of a project's threads: what is cut and how it says so, the three opening lines, when a thread counts as finished, holding, sending again, restart, pictures. The second through a server of its own, with a stand-in for `claude` that shows menus and takes messages. |
| `pjmemory.test.ts`, `memory-server.test.ts` | The project memory: who may change what, what a new thread is given of it, two that write at once, a full disk, a sandbox without network, a thread on another machine. The second through two servers of its own. |
| `home.test.ts` | The one list: what surfaces where, in which order, nothing twice, and how reports and reviews change it. |
| `asked.test.ts` | An answer reaches only the question it was given to: the rule, and through a real server that writes into a terminal. |
| `voice.test.ts` | Voice mode: what is read and in which order, refusals, and when a dictated message may go out by itself. |
| `closed-server.test.ts` | Which waiting sessions raise a notification: not a finished thread's last words, but a dialog on its screen does. A hub and a node of its own. |
| `marks.test.ts` | What a page may store as pinned, handled and later. |
| `marks-server.test.ts` | Marks on another machine's sessions, and what a handover leaves behind, through a hub and a node of its own. |
| `shelf.test.ts`, `shelf-server.test.ts` | Files that a session shows: what is refused, with what headers they are sent, who may read them, limits for two at once, a full disk, expiry, a crash, another machine, a sandbox without network. The second through servers of its own. |
| `pjcheck.test.ts` | What `scripts/pjcheck.ts` may remove when it cleans up, and above all what it must leave alone. |

`fixtures/` holds screens recorded from real, throw-away sessions (Claude Code 2.1.332), with the banner and status
line made anonymous.

## After a Claude Code update, or when the preview misbehaves

1. Start a throw-away session in an empty folder, inside tmux: `tmux new -s demo`, then `claude`.
2. `bun scripts/record-screens.ts tmux:demo 60 test/fixtures/<case>.json`, and make Claude Code do the thing.
3. **Read the file** — a screen contains whatever was on it. Replace paths, host names and account details.
4. Add a `describe` block for it in `livetext.test.ts` (copy one of the recorded ones) and run `bun test`.

Not covered here: the page itself. `python3 scripts/demo/pagecheck.py` clicks through the list and the selected row, the default home page (`dash`) and voice mode (`voice`, `dictate`; the device's voice is a stand-in), in WebKit; typewriter, scrolling and touch are checked by hand.
