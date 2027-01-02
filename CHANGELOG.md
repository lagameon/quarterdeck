# Changelog

What changed for someone who uses Quarterdeck, newest first. Written from the commit history; the commit messages have the details.

## Unreleased (0.5.0)

Changes since 0.4.0, up to 2026-12-28.

### Home page

- ✓ *handled* in the sidebar: every row under *Needs you* that waits in words has it — with a mouse when you point at the row or reach it with the keyboard, on a touch screen always. A row with a question open on its screen has none: it can only be answered.
- After a ✓ on a card or a sidebar row, *Handled · Undo* stands at the bottom of the page for six seconds.
- What has waited in words for more than 48 hours without a further message moves into *Earlier · N*, folded at the end of *Needs you*. It is not counted in the tab's title, on a project's card or beside *Needs you*, and raises no notification; it comes back when it says something new. A question open on a screen never goes there.
- The home page and the sidebar are now one list: every session and project in exactly one row, grouped by *Needs you*, *To review*, *Working* and *Quiet*, or by project (`G`). Beside it — on a phone in a sheet — is the selected row, with the question, its choices or a reply box, the work to merge, and the conversation as it goes on.
- After an answer the next one that waits is selected. An answer goes out after four seconds, or at once when you move on; until then *Undo* takes it back. If the question has changed by then, the answer is not sent and the new question is shown. Closing the page sends it, too. *Handled* and *later* can be undone too. Merging still asks first, and merges only the commit that was shown.
- *Later* puts a row off for an hour, until this evening or until tomorrow morning, the same on every device. A new question comes back at once.
- Keys for all of it on a wide screen, swipes on a phone.
- Statistics, accounts, machines, language and quiet hours have a page of their own, *Usage*. A red dot beside it means a machine needs a look. The previous home page is still there: the switch is at the bottom of that page.
- Interactive sessions to resume and terminals are no longer listed; they turn up in the filter and with `⌘K`.

- After the update the usage figures are counted once more from the transcripts (a few seconds for some gigabytes); a day whose transcripts have been deleted since can show a little less than before.
- The default home page beside the sidebar (from 900 px wide): project cards are larger and come first, with up to three lines of the coordinator's last words as plain text, every open thread as a link with a dot in the colour of its state (at most two rows, then `+N`), up to four cards in a row and every row filled, and the tokens of the day and the number of finished threads. Statistics are a map of the last 14 days, a row per day and a column per hour, shaded by the tokens written, with each day's total; under it are today compared with a usual day, one bar per account for its quota, and the five sessions that wrote most. The other numbers unfold as lines of text, and the device remembers that. On a narrow screen the same block takes the place of tiles and charts when the statistics are unfolded. The machines follow. The cards of sessions, which repeated the sidebar, are gone there: *handled* and *all handled* are on the project pages. Narrower screens keep their cards.

- A second look, *Soft*, now the default: a device that has never chosen a look gets it; one that has chosen keeps its choice. *Look: Classic · Soft* beside the language at the bottom of the home page switches, kept on the device. The same colours in rounder shapes: every session in the sidebar a small card, coloured as a whole only when it wants something of you — amber: it needs you or is paused; red: a problem (a failed session, a review with problems, a report that was not saved or not delivered), with the words that say what. Work is a blue dot before the name, finished or ready to merge a green one, quiet has none; the line at the left edge is gone, in a coordinator's conversation as well. Tags and buttons are capsules, with a little more air. In it a day of the activity map can be chosen (tap or Enter): its tokens, sessions and busiest sessions take the place of today's; a second tap leads back. The output of a finished session, and what a thread has to merge, is in ordinary text colours. The switches for sounds and notifications are line icons.

### Making a project

- *＋ New* has a second choice, *A project (with a coordinator)*, and a session's `⋯` has *Make this session a project*: that session becomes the coordinator. On a folder's page the button that was *Add a coordinator* is now *Make this a project*. A folder that has a project already is said when it is chosen, with a button to the project's page; a session in such a folder can coordinate a project in another folder and stays where it is.

### In a conversation

- *Files to look at · N* above the message box: what a session shows you and can still be opened, in one line that unfolds into the cards. The session's row in the sidebar and its card carry a small sheet with the number, a project's card that of its coordinator and threads; on another machine as well, while it can be reached.
- *Show me the files* beside the message box (🗂️): one tap asks the session to put the files it wants you to look at where you can open them. Its title says what is sent. It is refused while something unsent stands in the session's terminal. Coordinators and threads are told when they start to show a file instead of naming a path.
- The files of a report can be tapped: pictures (PNG, JPEG, WebP), PDF and any plain text, source code included, open in the layer over the conversation, as they are now. Web pages, SVG, archives and Office files cannot be shown and say so, and so does a file on another machine than the project's.
- A message is not typed into a Codex terminal that asks for approval or trust, also when the page has not noticed the question yet.
- A small picture under a report no longer shows an older one of the same name from the project folder when the thread has deleted its own.
- A session can show you a file for some hours: `qd show <file>` puts a card with *Open* into its conversation, for pictures (PNG, JPEG, WebP), PDF, plain text and Markdown, on every machine and also from a Codex sandbox without network. It is a copy of that moment; it expires after 24 hours (at most 7 days), or when you take it back on the card. Nothing is kept when the disk is nearly full.
- A picture or a file opens in a layer over the conversation, with *← Back*, instead of as a page of its own that had no way back when Quarterdeck was opened from a home-screen icon: the pictures of a report (next and previous by swipe, arrow key or button), pictures in a message, and links to files of this server. Pinch, double tap, wheel or double click zoom. Back, ✕, Esc and the browser's Back return to the same place. On an iPhone or iPad opened from the icon it offers *Copy link* and *Save or share…*, elsewhere *Open in the browser* and *Download*.
- A message with files goes to the conversation it was written in, also when another one is open by the time the files are there; the page then says so. One that could not be sent waits there with its files. A half-written message stays with its conversation when you look at another one.
- A question with a countdown (Claude Code blocks a command it cannot read safely by itself after two minutes) can be answered: the time counted as part of the question, so that almost every answer was refused as meant for another one. The time left is shown at the question.
- An answer goes only to the question that reads the same in every line, and to the option that was tapped: before, two long commands that differed in the file they write, or two questions that differed in a description, could count as one. A question is shown whole; a long command scrolls above its buttons.
- Buttons are offered only for a question that can be read with certainty. Any other is shown as text, with a button to the terminal: Codex's questions, one that is not whole on the terminal's screen (a long command, a low window), an option whose description has numbered lines, a permission question that somebody has begun to write into. While the cursor is in a question's text field its options are no buttons, because a number would become part of the text.
- Approving a plan: the plan stands whole over its options, drawn like the conversation, also when the terminal shows a part of it only; the last option takes what should be changed.
- What is handed in is what you confirmed: if the text in the field or the ticks have changed by the time of Enter, it is not pressed. While a question is open that cannot be read, a message is not typed into it but refused, with the reason.
- While machines are on different versions, answers from the page are refused, with the reason: load the page again after an update, and update the other machine.
- A refresh that fails late no longer hides a newer question.
- After an answer that was refused the page shows what is asked now: the card of a question that is gone goes away at once, another question takes its place, and a line says which. After the connection was lost, the device slept or the server was restarted, a question is read again before it is shown, and a connection that died unnoticed is replaced.
- In the list, buttons stand only under the question they answer: after a reply that was refused because a menu had come up, its buttons were shown under the question of the report.
- *Esc* in *New* and in the project settings does nothing, also after the same dialog was answered with OK before; it used to start a session, or save.
- The choice card's buttons, typed answers and *Submit* stop, and say so, when the question changes or you leave the conversation halfway.
- *Voice mode*, off by default, under `⋯` of a session (in a Codex or earlier conversation: in its header), kept on the device: new messages of the open conversation, and a question with its options, are read aloud as they arrive. Writing, *Stop reading*, another conversation or a hidden page end it at once. Of several messages that arrive during one, only the newest is read; the bar above the message box says how many were skipped. Code is not read. If the browser does not let the page speak, the bar says so, with a button to start it.
- In voice mode a line names the device's own dictation key, until you dismiss it. *Send after a pause*, off by default: a dictated message goes out 2.5 s after the last word and a 3 s countdown; any key, any tap or *Cancel* stops it. Typed or pasted text and answers to a question are never sent that way.
- Threads view: a project without an open thread shows its conversation over the full width, and the bar above says *no open threads* with the number of finished ones. The pane comes back with the next thread.

### Sessions

- A machine that is offline says why in a plain sentence, in English or Chinese; the technical text is in the tooltip. An action on a machine that does not answer says it the same way.
- A session that was continued in a new one no longer stays under *Needs you* with its old question: it is marked handled, which can be undone, and carries the tag *replaced*, which leads to the new session. Also when it runs on another machine.
- A thread that was marked finished no longer needs you because of what it wrote last: not in the lists, the counts or the tab's number, and it sends no notification. It does while a question is open on its screen. *Open again*, or new work, makes it an ordinary thread again.
- ✓ works on a session that asks you something in its message: it is among the handled until it says something new. A question with buttons cannot be marked handled, on either home page; it stays until it is answered.
- *Handled* covers what you saw when you tapped, and nothing that came since: a new answer or question that the page did not show yet stays to be looked at.
- `qd done` and *Mark finished* refuse, and say why, while a thread's sub-agent still runs and the session waits: it may have a question open for you.
- A question that has been open for more than 20 minutes is still known as one; its thread used to count as stopped.
- *Handled* on a session of another machine also holds when that machine's clock is ahead.
- A merge that was refused stays visible, with the time and the reason, on the project page, at the thread and in `qd threads`, until it succeeds or the branch moves. In the Soft look it counts as a problem.
- Each project (a folder on a machine) has a page of its own: its sessions by state, the memory a session there loads, *New session here* and a button to stop the running ones.
- Mark a finished session as *handled*: it leaves the pile to look at until it does something again.
- Pin a session to the top of the lists. Marks are kept on the server, the same on every device.
- New sessions can be started in `auto` permission mode.

### Chat view

- Shows more of what the terminal shows: the task list, the recap after you have been away, "conversation compacted", notices, messages from other sessions, and your own `!` commands with their output.
- Turn dots: a thin column with one dot per message of yours, to jump back to where a turn began.
- A button beside the message box reads the latest reply aloud with the device's own voice, without code and tables.

### Machines

- `allowedDevices` in the config narrows access to the Tailscale devices you name. A malformed list stops the server instead of opening it.
- A weekly self-check (`selfCheck` in the config) tests questions, answers, sending and closing with a throw-away session and notifies you when something fails; `scripts/selfcheck.ts` runs it by hand.

### Notifications

- Sounds, switched on in the header: one chime when a session finishes, a lower one when something waits for you.

### Codex and other agents

- Your Codex sessions are listed and shown as a conversation, with each command and its output. Runs of `codex exec` and sub-agent threads are left out.
- Start a Codex session from *New*, or resume one by typing a message. It runs in tmux, so Terminal and Split work, and "finished" is pushed without changing your Codex config.
- Codex and Claude Code sessions share the same lists; a chip says which agent a session belongs to.
- The machines line shows the Codex version, with an update button for npm and Homebrew installs.
- Codex conversations not touched for 100 days leave the list (`codexMaxAgeDays`); the files stay.
- A Codex terminal that waits at an approval or at the folder-trust question counts as needing you.
- Two identical notices from one terminal within seconds count as one.

### Projects

- A project can have a coordinator: a Claude Code session that hands work to Claude Code and Codex threads on any of your machines, is told when they stop, and comes to you with a summary or a *NEEDS YOU:*.
- A Claude thread works on a branch of its own; you see what it would merge and merge it with a button. Conflicts are found before anything in the folder is touched, and the message names the files. While a merge, rebase or cherry-pick of your own is open there, or when the merge would replace a file of yours that is not in git (ignored files included), or when the folder is on no branch, the button refuses. "Merged" is reported only when the work is really in the folder's branch, whatever your git settings are. Quarterdeck never aborts a merge in your folder. Needs git 2.38 or newer on the machine that has the folder.
- A project can be built around existing sessions, and can live on any machine.
- Threads finish: a finished thread leaves the lists and no longer counts towards the limit; giving it work again brings it back. The project page lists threads by what they need from you.
- A bar across the top switches between the coordinator and its threads. On wide screens the *Threads* view shows one thread beside the coordinator, with three widths and a fold; on a phone a swipe from the edge moves between them.
- Reports, instructions and *NEEDS YOU:* paragraphs are shown as such in the coordinator's conversation; a report can open the thread's conversation in place.
- A thread's question appears above the message box in any conversation of the project, with its choices as buttons.
- The home page shows each coordinated project as a card, and the sidebar lists each one as a group.
- Review: *Changes* opens a thread's diff, a warning appears when two threads touch the same files, and a reviewer (by default the other agent) can check the work and report a verdict.
- Usage per project and thread, today and over seven days; an optional daily token budget and an account-quota mark at which the project pauses.
- A working thread shows for how long, and "quiet for …" when nothing new has been recorded; the coordinator is told after 45 minutes without a report (a setting).
- Choose the permission mode of a project's Claude threads: `auto` or `bypassPermissions`. In bypass mode Codex threads do not stop to ask either; their sandbox stays on.
- The hourly limit on round trips, which pauses a project that spins, grows with the number of threads. *Pause* stops a project at any time.
- A thread shows its session's current name, and the coordinator can rename threads and itself.
- The project notes are now the *project memory*: Claude and Codex threads, on any machine, and the coordinator write down what a later thread needs to know, with author and date; every new thread is given it at its start and is asked to add to it before it reports. Entries can be corrected and removed, and the coordinator can pin one. `reports` shows how many entries a thread has added. The project page has them folded under *Project memory*, where you can delete one. Your notes are kept as entries; a text that is too long is now refused instead of cut.
- The coordinator is asked to keep the project memory tidy: after ten new entries, or when some no longer fit into a new thread's starting text, the next report or notice it gets ends with a line that says so and names the commands, once in 24 hours at most. The project page shows *N new since last tidy*, *N left out of starting texts* or both until it has. Nothing is merged or removed by the program.
- The project memory grows more slowly: a thread is reminded of it once, in its starting text, and no longer with every message of the coordinator; it is told more strictly what an entry is, and that nothing to add is the normal case; and it can add three entries at most between two of its reports (replacing and removing its own is not limited). While the memory is larger than what a new thread is given, the reminder to tidy comes with every report, and says by how many characters and how many entries a new thread does not see.
- A project in a folder below a trusted one can start threads.
- A thread's report is kept in full and arrives whole up to 8000 characters (`projectReportLimit` in the config, `reportLimit` per project). A longer one keeps its beginning and its end, with a line that says what is missing and how to read it; before, everything after 1200 characters was cut without a word. `qd report` prints any report in full, `qd reports` lists them.
- Reports no longer answer a question the coordinator has open: they wait until it is closed, and until nothing half-written stands in its input box if they have to be typed. Where Claude Code supports it they arrive as a message from another session.
- A report counts as delivered only when it is seen in the coordinator's conversation; otherwise it is sent again, survives a restart, and in the end is shown as not delivered.
- A thread on a machine that cannot be reached is shown as *machine offline*, not as closed.
- "It has stopped" is no longer reported while a background command or sub-agent of a thread runs, in the middle of a long Codex turn, or for a thread that has not said anything yet.
- Every thread begins its final message with three lines: the result, what only you can decide, and what it did not verify. The report's card shows them apart, with the whole text, the files and the pictures the thread made.
- A reviewer that needs a decision from you stays in the list instead of being marked finished, and a thread's decisions stay there while its machine is offline.
- Two messages sent to one session at the same moment no longer run into one.
- `send` of a coordinator to a thread that waits at a question says that you have to answer it.
- What you write to a thread directly is passed on to the coordinator with that thread's next report.
- The terminal of a Codex reviewer closes when its verdict has arrived, and a branch you merged by hand is no longer shown as ready to merge.
- `projectThreadModel` in the config sets the model of the Claude threads a coordinator starts, reviewers included.
- `scripts/pjcheck.ts` checks this end to end with a server and throw-away sessions of its own (about a minute; merging excepted).
- `scripts/pjcheck.ts` runs its Codex steps without a trust entry for its folder, and no longer fails when a thread adds a sentence after the text it was asked for.

### Long sessions

- A session shows how full its context is, the size at which it compacted last, and how often it has compacted.
- *Continue in a fresh session* asks for a handoff note and starts a new session from it, with the same folder, name, model and permission mode.

### Known limits

- An answer to a menu is checked against the menu on the screen, not against the session's record: if the very same menu (same title, same options) is asked again in the seconds between showing and answering, the answer goes to that one.

Of the reports a project's threads send to their coordinator:

- When a report cannot be written to disk and the thread answers again before the disk recovers, only the later report is kept.
- If you paste the heading line of a report that has not arrived yet into the coordinator's conversation yourself, that report counts as delivered.
- Where a report has to be typed into the coordinator's terminal, a draft you paste there in the quarter of a second between Quarterdeck's paste and its Enter is sent along with it.
- The page does not show yet that a report could not be saved; `qd reports` and the API do.

### Fixes

- A question asked in the middle of a session counts as *needs you* again with newer Claude Code versions.
- A message is no longer reported as sent while it sits unsent in the terminal's input box, and a sent message no longer shows twice.
- The "working" bubble stops when everything has ended, and Codex conversations have one too.
- The preview of a reply no longer flickers while a tool runs.
- Chat keeps up when a session enters a git worktree.
- Closing a session works while its page is open.
- For a session in an untrusted folder below a trusted one, the error names the folder where it can start.
- The example config no longer contains an `allowedDevices` line that locked you out when copied.
- The *minutes without a report* set while creating a project is kept; before, only a later change of the settings was.
- A coordinator's message passed to `qd` without quotes arrives whole; words after the twelfth were dropped.
- A Codex terminal that waits at a question is noticed wherever the question stands on its screen; the folder-trust question of a new Codex was missed.
- A Codex session keeps its terminal in the lists when tmux once gives no answer or a stale one.
- A Codex session, thread or review starts with a long text, too (up to 120,000 bytes; before, about 16,000 ended in "command too long", which a grown project memory was enough for). A longer one is refused with a sentence that says so.
- Two Codex sessions started together in one folder can no longer be shown, or reported, as each other.
- The first key or button press sent to a terminal that was not open yet is no longer lost.
- The throw-away sessions of both checks never notify you: no push, no chime.
- Chinese: the notification about a project paused for too many round trips is translated, and a stopped session reads 已停止 again.
- After an update the page no longer mixes an old and a new version of its own files because one of them was not kept with the others.
- A machine with an old copy of `scripts/qd` or `scripts/qd-notify` is noticed as running a different build.
- An open project page with a working thread no longer downloads the whole session list at every refresh.

## 0.4.0 (2026-12-12)

### Chat view

- Attach pictures and files (paperclip, paste or drop), also for sessions on other machines. Large photos are made smaller and HEIC becomes JPEG.
- The "type your own answer" option of a question is a real text field.
- A running shell command shows for how long it has run and how many lines it has printed.
- A single multi-select question has one *Submit* button.

### Machines

- A Claude login whose date has passed is called expired; the warning names the profile and shows the command that fixes it.

### Fixes

- The option card no longer flickers away in split view while you type in it.
- *Back* and *Next* are there again on a set of questions with newer Claude Code versions.
- A message sent while Claude is working appears in the conversation.
- The text before a tool call appears as soon as it is on screen.
- A multi-line message no longer shows Claude Code's paste wrapper.
- Preview: finished tool lines are no longer shown as reply text, and replies ending in a table are joined correctly.

## 0.3.0 (2026-12-02)

### Chat view

- What still runs in the background sits above the message box, one chip per sub-agent or shell; tap to jump to it.
- A table in the reply being written shows as a table.
- You can scroll up while a reply is being written; following starts again at the end.

### Terminal

- Scrolls with a finger, with a short glide after a flick.

### Machines

- The usage overview adds up all machines and all accounts.
- A node counts as offline after three failed checks, not after one.

### Notifications

- Each session can be set to always, only when it needs me, or never.
- Quiet hours hold back "finished" at night; "needs you" still comes through.
- At most one "finished" push per session in 15 minutes (`doneGapMinutes`).

### Codex and other agents

- Any agent in tmux can report "needs you" and "finished" through its own hook with `scripts/qd-notify`. Set-ups for Codex, OpenCode, Antigravity CLI and an interactive Claude Code are in the README.

### Fixes

- The reply being written no longer types itself again and again.
- Typing no longer stutters every few seconds on a tablet.
- A background task that finished while the session was busy is shown as finished.
- Usage: a session whose transcript moved to another folder is counted once.

## 0.2.0 and earlier (2026-11-06 to 2026-11-27)

0.1.0 dates from 2026-11-06, the name Quarterdeck from 2026-11-09, and 0.2.0 from 2026-11-27. These versions have no tags.

### Sessions

- A web page for Claude Code background sessions over Tailscale: list, chat, terminal, start, resume, stop.
- Several Claude accounts side by side, each with its own login.
- *New session* has a project picker that shows the memory the session will load and whether the folder is trusted; *Open Claude here* answers the trust question.
- Finished sessions are grouped by project.

### Chat view

- The reply appears while it is being written, typed out smoothly.
- Sub-agents show their status and steps, background shells their output, live.
- Multi-select questions, several questions in a row and the review page can be answered with buttons.
- A "sending…" bubble, a "Claude is working" line with elapsed time, and a warning when the connection is lost.
- A "new since" divider and *Load earlier messages*.

### Terminal

- Left on an empty input no longer opens Claude Code's own session overview.

### Machines

- One page for several machines, with a machine picker and an offline banner.
- Per machine: disk, load, memory, GPU, Claude Code version and login expiry, with warnings for a full disk, an expiring login or an older Quarterdeck.
- Update Claude Code on another machine with a button.
- `scripts/deploy-node.sh` updates a node and checks that it runs the new build.

### Notifications

- The bell is a switch: one tap on, one tap off.
- The dashboard warns when no device can be reached any more, and a device that had push on subscribes again by itself.
- No "finished" push for a session you are looking at.

### Page

- A phone layout with *Needs you* and *Running* first, a session switcher, and a sidebar from iPad width up.
- English and Chinese (`lang`, or per device).
- Plug-ins for private features, without a fork.
- Fast on slow links: compression, empty answers when nothing changed, and the last known lists shown at once.

### Fixes

- A stuck command no longer freezes the server, and a hung server is restarted; a machine that slept is not mistaken for a hung one.
- Restarting Quarterdeck on Linux no longer kills running Claude sessions (`KillMode=process`).
- Chat works for resumed sessions.
- A failed Tailscale lookup no longer locks a device out for five minutes.
- Long lines of Chinese, Japanese or Korean text no longer run past the terminal's right edge.
