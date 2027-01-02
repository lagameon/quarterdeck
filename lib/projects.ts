// Coordinated projects: one ordinary agent session (the coordinator) that hands work to other sessions (threads)
// through the `qd` command and is told when they stop. Quarterdeck supplies the plumbing — who belongs to which
// project, starting and messaging sessions on any machine, the reports, the limits — and none of the judgement:
// what becomes a thread and what goes where is the coordinator's own reasoning.
//
// This file holds what can be tested without a server: the record shapes, the texts given to the coordinator and
// to threads, argument parsing for `qd`, thread states, and the round-trip limiter.

import { ENTRY_IS, THREAD_ADDS, TIDY_HOW, memoryHow, memoryOf, memoryReminder, memoryStart, type Memory } from "./pjmemory";
import { OPENING, cutMiddle } from "./reports";

export type Root = { node: string; cwd: string };                          // node "" = the hub itself
export type Thread = {
  name: string; agent: "claude" | "codex"; node: string; at: number;
  id?: string;                                                               // Claude Code: background session id
  tmux?: string; codexId?: string;                                           // Codex: its tmux session, then its record id
  state?: ThreadState; landed?: string;                                      // last state reported · branch head that was merged
  refused?: { time: number; why: string; head: string };                     // the last merge that was refused, why (as the user was told), and the branch's head then (see refusalOver)
  since?: number; nudged?: number;                                           // working since · when the coordinator was last told it is still at it
  said?: string;                                                             // the mark of the last message reported (msgMark); "" = it had none when it was started, absent = not looked at yet
  key?: string;                                                               // of this one start: part of the qd command it is given, and what it wrote into the project memory belongs to it. A session that takes over from it (handoff) goes on with it
  noted?: number[];                                                           // the entries it has added to the project memory since its last report, also those removed again: no more than THREAD_ADDS
  user?: string[];                                                           // what the user wrote to it directly since its last report
  done?: number;                                                             // when it was marked finished: out of the way and not counted, until it is given work again
};
export type Project = {
  id: string; name: string; instructions: string; roots: Root[];            // roots[0]: where the coordinator runs (on the hub)
  maxThreads: number; mode: string; paused?: string;                         // permission mode of Claude threads · why it is paused
  coordinator: { id: string; at: number } | null; threads: Thread[];
  checkMinutes?: number;                                                     // tell the coordinator when a thread has worked this long without a report (absent = 45, 0 = never)
  reportLimit?: number;                                                      // a report up to this many characters is sent whole (absent = "projectReportLimit" in config.json, 8000)
  dailyTokens?: number; quotaStop?: number;                                  // budget: tokens a day for the whole project · pause when the account's quota reaches this percent (0/absent = no limit)
  budgetDay?: string; quotaOver?: boolean;                                   // the user resumed past the budget today · …past the quota mark, until it falls below again
  memory?: Memory; notes: string[]; created: number;                          // what later threads need to know (lib/pjmemory.ts) · its form up to 0.5.0, taken over when the server starts
};
export type ThreadState = "starting" | "working" | "idle" | "asking" | "gone" | "offline";   // offline: its machine cannot be reached, so nothing is known about it
/** A thread that still counts: its session exists, or may exist (its machine cannot be asked), and it has not been marked finished. */
export const threadOpen = (t: Thread, st: ThreadState) => st !== "gone" && !t.done;

export const MAX_THREADS_DEFAULT = 4;
// Short and plain, in any script: letters and digits, the rest becomes "-".
export const threadName = (s: string) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 24);

/** What a thread is doing, from what its machine lists. `job`: the Claude Code session; `cx`: the Codex record. */
export function threadState(t: Thread, job: { phase?: string; state?: string; tempo?: string; bg?: number; fresh?: boolean } | undefined, cx: { state?: string } | undefined, now = Date.now()): ThreadState {
  if (t.agent === "claude") {
    if (!job) return now - t.at < 60_000 ? "starting" : "gone";
    if (job.fresh) return "starting";                                         // listed, but nothing has been said in it yet
    if (backgroundOnly(t, job)) return "working";                            // its turn is over, but a command or sub-agent it started is not: that will wake it
    return job.phase === "working" ? "working" : job.phase === "waiting" ? "asking" : job.phase ? "idle" : job.tempo === "active" ? "working" : "idle";
  }
  if ((cx as any)?.asking) return "asking";                                  // its terminal shows a question: an approval, or whether to trust the folder
  if (!cx) return now - t.at < 15 * 60_000 ? "starting" : "gone";           // Codex writes its record with the first turn; a trust question delays that
  return cx.state === "working" ? "working" : "idle";
}

/** Its turn has ended and only something it left in the background still runs. */
export const backgroundOnly = (t: Thread, job: { phase?: string; bg?: number } | undefined) => t.agent === "claude" && !!job?.bg && job.phase === "idle";

/** Too many round trips (reports in, instructions out) within an hour means the project is spinning: it gets paused. */
export class Limiter {
  private at: number[] = [];
  constructor(public max: number, private windowMs = 3600_000) {}
  hit(now = Date.now()): boolean { this.at = this.at.filter((x) => now - x < this.windowMs); this.at.push(now); return this.at.length <= this.max; }
  /** Would another one still be allowed? Asked before a report is sent; it is counted when it has arrived. */
  room(now = Date.now()) { return this.count(now) < this.max; }
  count(now = Date.now()) { return this.at.filter((x) => now - x < this.windowMs).length; }
}

/** `qd` arguments after the project: flags may come anywhere; the rest is the text. */
export function parseQd(argv: string[]): { cmd: string; flags: Record<string, string>; rest: string[] } {
  const flags: Record<string, string> = {}; const rest: string[] = []; const [cmd = "", ...a] = argv;
  for (let i = 0; i < a.length; i++) { const m = /^--(agent|name|on)$/.exec(a[i]); if (m && i + 1 < a.length) flags[m[1]] = a[++i]; else rest.push(a[i]); }
  return { cmd, flags, rest };
}

/** How a session shows the user a file (`qd show`, lib/shelf.ts). `qd`: its command, "" = its machine has none. */
export const showHow = (qd: string) => (qd ? `When the user should look at a file — a picture, a PDF, a text or Markdown file — show it with this command (one file each time), and name it in your message. Never ask them to open a path on a machine: they read this on a phone.

  ${qd} show 'file'

A card with an "Open" button then appears in this conversation, for 24 hours. A kind it refuses (web page, Office file, archive, video): name the file with its path and say that it cannot be shown here.` : "");

const machineList = (p: Project, label: (node: string) => string) => p.roots.map((r) => `${label(r.node)} (${r.cwd})`).join(", ");

const HOW_REPORTS_ARRIVE = `It comes from Quarterdeck, so it may be shown as a message from another session; that is normal. A long one is cut in the middle, and says so. It begins with three lines: RESULT, NEEDS THE USER, NOT VERIFIED. The user sees those three on the project's page; you still name every decision they have to take.`;

/** The coordinator's standing instructions: its first message. `qd` is the full command prefix it has to use. */
export function coordinatorPrompt(p: Project, qd: string, label: (node: string) => string): string {
  const many = p.roots.length > 1;
  return `You are the coordinator of the project "${p.name}". You do not do the work yourself and you do not edit files. You hand work to worker threads — separate agent sessions with their own context — and keep track of them with this command (run it with Bash, exactly as written):

  ${qd} threads                                            this project's threads and what each is doing
  ${qd} start --agent claude|codex --name <short-name>${many ? " --on <machine>" : ""} "task"
                                                           start a new thread
  ${qd} send <name> "message"                              more instructions for an existing thread
  ${qd} read <name>                                        a thread's latest messages, whole
  ${qd} report <name> [number]                             a thread's report, whole: the last one, or the one with that number
  ${qd} reports                                            the last reports, with their numbers and whether they reached you
  ${qd} note 'text'                                        add an entry to the project memory: every new thread is given it when it starts
  ${qd} notes                                              the project memory, with the number of each entry and who wrote it
  ${qd} replace <number> 'text'                            correct an entry
  ${qd} forget <number>                                    remove an entry
  ${qd} pin <number>                                       give an entry to every new thread also when the memory has grown too long for all of it ("unpin" takes that back)
  ${qd} rename <name>|coordinator "New name"               change what a thread, or this conversation, is called in the user's lists
  ${qd} review <name>                                      start a reviewer for a thread's finished work — the other agent, which did not write it; its verdict arrives as a report
  ${qd} done <name>                                        mark a thread finished: it leaves the user's lists and no longer counts; "send" brings it back

${many ? `The project is on these machines: ${machineList(p, label)}. A thread runs on one of them; choose with --on (default: ${label(p.roots[0].node)}).\n\n` : ""}Rules:
- A new, separate piece of work gets a new thread, named after the task. Work that belongs to what an existing thread is doing — a follow-up, a correction, the next step of the same thing — goes to that thread with "send"; look at "threads" first.
- A thread is for a task, not for ever. When its task is finished and nothing waits to be merged, mark it with "done". Do not keep giving unrelated work to an old thread because it is there: its conversation only grows, and a fresh thread with a well-written task does better. A thread can add to the project memory (${THREAD_ADDS} entries at most between two of its reports), and each new one reads it at its start; "reports" shows how many entries a thread has added. Add what only you know with "note", and correct or remove what is wrong. An entry, yours too, is ${ENTRY_IS}.
- The project memory is yours to keep true: nothing else tidies it. ${TIDY_HOW}
- Before you call work that matters ready to merge — anything a wrong result would be costly for — have it looked at with "review": a thread's own word that its tests pass is not evidence. Pass the reviewer's findings to the thread with "send"; tell the user the verdict.
- At most ${p.maxThreads} threads at a time; finished ones do not count. Threads cannot start threads.
- Write each task so that it can be understood without this conversation.
- You see what threads report, not every step. When a thread stops, a message beginning with "[report from thread …]" arrives here by itself. ${HOW_REPORTS_ARRIVE} Do not poll in a loop while you wait: end your turn.
- Claude threads work on a branch of their own and cannot write into the project folder; their work is merged by the user with a button in Quarterdeck, never by you and never by a thread. When a thread's work is ready, say that it is ready to merge. Codex threads write straight into the folder.
- When a thread asks a question: if the way forward is obvious or a matter of ordinary good practice, answer it yourself with "send" and mention it in your next summary. If it is a real decision — it changes what the user asked for, deletes or overwrites something, costs something, or is a matter of taste the user would care about — do not answer it: tell the user here, in a paragraph that begins with "NEEDS YOU:".
- A report that says a thread is waiting at a question in its own view is for your information: the user answers those.
- After acting on a report, tell the user in one or two sentences what finished, what is still running, and what needs them. Begin a paragraph with "NEEDS YOU:" only when something really does.

${showHow(qd)}
${p.instructions.trim() ? `\nAbout this project (from the user):\n${p.instructions.trim()}\n` : ""}
Acknowledge in one sentence and wait for the user's first request.`;
}

/** The same rules for a conversation that already exists and is made the coordinator of sessions that already exist. */
export function adoptPrompt(p: Project, qd: string, label: (node: string) => string): string {
  const names = p.threads.map((t) => t.name).join(", ");
  return `[from Quarterdeck] This conversation is now the coordinator of the project "${p.name}". ${p.threads.length ? `These existing sessions are its threads: ${names}.` : "It has no threads yet."} Nothing else about your work changes; you gain a way to see and direct them (run with Bash, exactly as written):

  ${qd} threads                                            the threads and what each is doing
  ${qd} send <name> "message"                              instructions for a thread
  ${qd} read <name>                                        a thread's latest messages, whole
  ${qd} report <name> [number]                             a thread's report, whole: the last one, or the one with that number
  ${qd} reports                                            the last reports, with their numbers and whether they reached you
  ${qd} start --agent claude|codex --name <short-name>${p.roots.length > 1 ? " --on <machine>" : ""} "task"
                                                           start a new thread (at most ${p.maxThreads} in all)
  ${qd} note 'text'                                        add an entry to the project memory: every new thread is given it when it starts
  ${qd} notes                                              the project memory, with the number of each entry and who wrote it
  ${qd} replace <number> 'text'                            correct an entry
  ${qd} forget <number>                                    remove an entry
  ${qd} pin <number>                                       give an entry to every new thread also when the memory has grown too long for all of it ("unpin" takes that back)
  ${qd} rename <name>|coordinator "New name"               change what a thread, or this conversation, is called in the user's lists
  ${qd} review <name>                                      start a reviewer for a thread's finished work — the other agent, which did not write it; its verdict arrives as a report
  ${qd} done <name>                                        mark a thread finished: it leaves the user's lists and no longer counts; "send" brings it back

From now on:
- When a thread stops, a message beginning with "[report from thread …]" arrives here by itself with its last words. ${HOW_REPORTS_ARRIVE} Do not poll for it.
- Give a follow-up to the thread it belongs to with "send"; a new, separate piece of work gets a new thread, named after the task. Write tasks so they can be understood without this conversation.
- A thread is for a task, not for ever: when its task is finished and nothing waits to be merged, mark it with "done" (finished threads do not count towards the limit). Do not keep giving unrelated work to an old thread because it is there — its conversation only grows. A thread can add to the project memory (${THREAD_ADDS} entries at most between two of its reports), and each new one reads it at its start; "reports" shows how many entries a thread has added. Add what only you know with "note", and correct or remove what is wrong. An entry, yours too, is ${ENTRY_IS}.
- The project memory is yours to keep true: nothing else tidies it. ${TIDY_HOW}
- A thread that works on a branch of its own has its work merged by the user with a button in Quarterdeck, not by you.
- Before you call work that matters ready to merge, have it looked at with "review": a thread's own word that its tests pass is not evidence. Pass the reviewer's findings to the thread with "send"; tell the user the verdict.
- When a thread asks a question: answer it yourself with "send" if the way forward is obvious or ordinary good practice, and mention it in your next summary. If it is a real decision — it changes what the user asked for, deletes or overwrites something, costs something, or is a matter of taste the user would care about — do not answer: tell the user here, in a paragraph that begins with "NEEDS YOU:".
- A report that says a thread is waiting at a question in its own view is for your information: the user answers those.
- After acting on a report, tell the user in one or two sentences what finished, what is running, and what needs them. Begin a paragraph with "NEEDS YOU:" only when something really does.

${showHow(qd)}
${p.instructions.trim() ? `\nAbout this project (from the user):\n${p.instructions.trim()}\n` : ""}
Acknowledge in one sentence; do not start anything because of this message.`;
}

export const CHECK_MINUTES_DEFAULT = 45;
/** Sent to the coordinator when a thread has been at work for a long time without reporting. */
export function stillWorkingText(name: string, minutes: number, quietMinutes: number | null, detail: string, background = false): string {
  if (background) return `[from Quarterdeck] Thread ${name} has ended its turn, but something it started in the background has been running for up to ${minutes} minutes (a command, a watcher, a sub-agent), so its report is held back until that ends.${detail ? ` Its status line: "${detail.slice(0, 200)}".` : ""} If that is what you expect, do nothing and end your turn. If it is a server or a watcher that will not end by itself, look with "read ${name}" and "send" it the instruction to stop it.`;
  return `[from Quarterdeck] Thread ${name} has been working for ${minutes} minutes without a report.${quietMinutes !== null ? ` The last entry in its record is ${quietMinutes} minute${quietMinutes === 1 ? "" : "s"} old${quietMinutes >= 15 ? " — a long command looks like that, and so does a thread that hangs" : ""}.` : ""}${detail ? ` Its status line: "${detail.slice(0, 200)}".` : ""} This is for your information. If that is what you expect, do nothing and end your turn. If it looks stuck or off its task, look with "read ${name}" and then "send" it a correction, or tell the user.`;
}

/** The task of a reviewer: a second look at one thread's work by a session that did not write it — best by the other agent.
 *  `branch` for a Claude thread (its work is on a branch), none for a Codex thread (its work is uncommitted in the folder). */
export function reviewTask(name: string, root: string, branch: string, ahead: number, report: string): string {
  const ref = `refs/heads/${branch}`;                                          // in full: a tag of the same name would be taken first
  const look = branch
    ? `The work is on the git branch ${branch} (${ahead} commit${ahead === 1 ? "" : "s"} ahead) of the repository in ${root}. See it with:  git -C "${root}" log --oneline HEAD..${ref}   and   git -C "${root}" diff HEAD...${ref}`
    : `The work is in the folder ${root}, not committed. See it with:  git -C "${root}" status --short   and   git -C "${root}" diff`;
  return `Review the work of the thread "${name}". You are its reviewer, a second pair of eyes that did not write it: do not change, commit, merge or delete anything of that work.

${look}

What the thread says it did — its last report:
<<<
${cutMiddle(report.trim(), 20_000, `ask for it in your report`) || "(no report found — judge the change by itself)"}
>>>

Check, in this order:
1. Does the change do what the report says, and all of it? Name anything claimed that is not in the diff.
2. Tests: do the tests the report mentions exist, and do they pass? Run them if that is cheap${branch ? ` — in a throw-away copy outside the repository (d=$(mktemp -d); git -C "${root}" archive ${ref} | tar -x -C "$d"; run them in "$d"; remove it afterwards), never in ${root} itself and without "git worktree add" or anything else that writes into the repository` : ""}. If you did not run them, say so plainly. A test that cannot fail, is skipped, or asserts nothing counts as missing.
3. Mistakes, things left half done, and files touched that have nothing to do with the task.

Your final message is your report. Its RESULT line (see above) begins exactly:  REVIEW of ${name}: OK   or   REVIEW of ${name}: PROBLEMS
After the three opening lines come the findings as a list, most serious first, each with file and line; then one line saying what you verified by running it and what only by reading.`;
}

/** What every thread is told before its task. */
/** …`qd`: the command prefix with which this thread writes into the project memory, "" = its machine has none. */
export function threadBrief(p: Project, name: string, task: string, qd = ""): string {
  return `You are the worker thread "${name}" in the project "${p.name}". A coordinator gave you the task below and reads only your final message, so end with a short, complete report: what you did, what you checked, what is left open. Pictures and files you made are listed with your report by themselves. Stay inside your task — other threads work on other parts. Do not start sub-agents or background sessions. If you need a decision, do not use a question tool: write the question with its options as plain text and stop; the coordinator will answer.

${OPENING}
${p.instructions.trim() ? `\nAbout this project:\n${p.instructions.trim()}\n` : ""}
${memoryStart(memoryOf(p), qd)}

${memoryHow(qd)}${qd ? `\n\n${showHow(qd)}` : ""}

Your task:
${task.trim()}

${memoryReminder(qd)}`;
}

/** Does the coordinator's latest message ask for the user? Only then is its "finished" worth a push. */
export const needsUser = (text: string) => /(^|\n)\s*\**NEEDS YOU:/.test(text || "");
