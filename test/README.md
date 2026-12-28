# Tests

```sh
bun test
```

No Claude Code, no network and no running Quarterdeck needed; it takes about ten seconds, nearly all of it in the two `land` files, which work in
throw-away git repositories (git 2.38 or newer).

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

`fixtures/` holds screens recorded from real, throw-away sessions (Claude Code 2.1.332), with the banner and status
line made anonymous.

## After a Claude Code update, or when the preview misbehaves

1. Start a throw-away session in an empty folder, inside tmux: `tmux new -s demo`, then `claude`.
2. `bun scripts/record-screens.ts tmux:demo 60 test/fixtures/<case>.json`, and make Claude Code do the thing.
3. **Read the file** — a screen contains whatever was on it. Replace paths, host names and account details.
4. Add a `describe` block for it in `livetext.test.ts` (copy one of the recorded ones) and run `bun test`.

Not covered: the page itself (typewriter, scrolling, touch) — that is checked by hand and with a browser.
