---
name: verify
description: How to check a change to Quarterdeck before calling it done — unit tests, a private test server, the page in WebKit with touch at tablet and phone size, the self-check against real throw-away sessions, cleanup, and the privacy scan before a push. Use after changing server.ts, menu.ts, lib/ or public/.
---

# Verifying a Quarterdeck change

Quarterdeck reads other programs' screens and files, and it is used mostly from an iPad and an iPhone. A change that
passes its unit tests can still be broken where it matters. Do all of the steps that apply; say plainly which you skipped.

## 1. Unit tests

```sh
bun test
```

Parsing rules (menus, live text, transcript notes, turn phase, Codex records) live in `lib/` and `menu.ts` with tests
and fixtures in `test/`. A new rule gets a test built from a real screen or record, with private values replaced.

## 2. A test server of your own

Never test against the server people are using. Start a second one on another port with its own config and data folder:

```sh
mkdir -p /tmp/qd-test && cp config.example.json /tmp/qd-test/config.json   # set "owner"; loopback needs no login
QUARTERDECK_PORT=7696 QUARTERDECK_CONFIG_DIR=/tmp/qd-test QUARTERDECK_DATA_DIR=/tmp/qd-test bun server.ts
```

It lists the same Claude Code and Codex sessions as the real one (they belong to the machine, not to the server).
Treat those as read-only: look, never send keys or messages to a session you did not start for the test.

## 3. The page, the way it is used

Drive the page with Playwright **WebKit** and touch — Chromium's device emulation has passed things that failed on a
real iPhone (touch scrolling, a card that resized the terminal three times a second).

```python
ctx = playwright.webkit.launch().new_context(viewport={"width": 1180, "height": 820}, has_touch=True)  # iPad, landscape
ctx = playwright.webkit.launch().new_context(viewport={"width": 390, "height": 844}, has_touch=True)   # iPhone
```

`python3 scripts/demo/pagecheck.py` does this for the list, the selected row and the default home page (`dash`), on fictional data (about 40 seconds):
run it after a change to `public/app.js`, `public/home.js` or `public/style.css`, and add to it what it does not cover.

Check at both sizes: no page errors, the thing you changed, and what sits next to it (composer, option card, key bar).
Look at a screenshot before believing a layout. Anything about feel — dragging, the on-screen keyboard, momentum
scrolling — cannot be settled here: say so and ask for a check on the device.

## 4. Real sessions, thrown away afterwards

For anything that touches sending, questions, session state or closing, run the self-check against the test server:

```sh
bun scripts/selfcheck.ts --url http://127.0.0.1:7696 --cwd <an empty folder trusted in Claude Code> [--codex]
```

It starts a Haiku session, has it ask a question, answers by button, sends a message, closes the session while its
stream is open, and removes what it created. For a case it does not cover, start your own session the same way
(`claude --bg --model haiku …` in that folder), and remove it (`claude rm <id>`) and its transcript when done.
A Codex test leaves a record under `~/.codex/sessions` and may add a trust entry for the folder to
`~/.codex/config.toml`: remove both.

## 5. The projects code

After a change to coordinated projects — `lib/projects.ts`, the "coordinated projects" part of `server.ts`,
`scripts/qd` — or to what they rest on (sending, session phase, Codex records), run:

```sh
bun scripts/pjcheck.ts --cwd <an empty folder trusted in Claude Code> [--no-codex]
```

It brings its own server, port, config and sessions, and ends exactly those; no test server is needed. It must end with
"nothing failed". A step that is reported as skipped was not checked: say so (the Codex steps need a folder Codex trusts). It does not
cover branches and merging: those have `test/land*.test.ts`. After a run that was killed, the next one lists what to remove by hand.

## 6. Before pushing

- Stop the test server; check no test session, tmux session or temp folder is left.
- This repository is public. Scan what you are about to push for names, addresses, host names and paths of the
  machine you work on — binaries included (`git grep -a … HEAD`), and look at `git status` before adding files.
- Report what was verified and how, what was not, and anything you changed outside the repository.
