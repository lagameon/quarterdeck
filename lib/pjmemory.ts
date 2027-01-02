// The memory of a coordinated project: what a later thread needs to know, written by the threads and the coordinator with `qd note`.
// It is part of the project's record (projects.json). No server here, so that every rule can be tested; server.ts ("coordinated
// projects") saves it, and lib/projects.ts puts it into the text a thread is started with.
//
// Nothing is cut or dropped without a word: an entry that is too long and one too many are refused, and a starting text that cannot
// hold all of it says how many are missing and how to read them.
export type Entry = { n: number; text: string; by: string; who?: string; at: number; pinned?: true };   // by: the thread's name, "" = the coordinator, only to be shown · who: the thread itself (Author.id) · at: written or replaced, 0 = not known
/** The thread that speaks; null = the coordinator. A name can be given again when a project is created anew, the id is this one thread's. `added`: how many entries it has added since its last report. */
export type Author = { name: string; id: string; added?: number } | null;
export type Memory = { top: number; rev: number; list: Entry[];                             // top: the last number given out, none is used twice · rev: goes up with every change
  tidied?: number; told?: number };                                                          // top when the coordinator last tidied (absent = never) · when it was last reminded to

export const ENTRY_MAX = 2000, ENTRIES_MAX = 300;
/** Characters of entries in a starting text. Pinned ones are always there, so they may take half of it at most. */
export const START_MAX = 12_000, PINNED_MAX = START_MAX / 2;
/** So many entries can a thread add between two of its reports. Replacing and removing are not limited, and neither is the coordinator. */
export const THREAD_ADDS = 3;
/** The coordinator is reminded to tidy after so many new entries, once in this time at most; and, when not all fit into a starting text, with every report until they do. */
export const TIDY_AFTER = 10, TIDY_EVERY = 24 * 3600_000;
/** What a thread may do with the memory. Pinning is the coordinator's. */
export const THREAD_COMMANDS = ["note", "notes", "replace", "forget"], MEMORY_COMMANDS = [...THREAD_COMMANDS, "pin", "unpin"];

/** The project's memory. Up to 0.5.0 a project had `notes`, lines without author or date; only the coordinator could write them. They become entries, word for word. */
export function memoryOf(p: { notes: string[]; memory?: Memory }): Memory {
  const m = (p.memory ||= { top: 0, rev: 0, list: [] });
  if (p.notes?.length) { for (const text of p.notes) m.list.push({ n: ++m.top, text: String(text), by: "", at: 0 }); m.rev++; p.notes = []; }
  return m;
}

const clean = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").trim();
const day = (at: number) => (at ? new Date(at).toLocaleDateString("sv") : "date not known");
export const newestFirst = (l: Entry[]) => [...l].sort((a, b) => b.at - a.at || b.n - a.n);
/** An entry as a list item. Its further lines are indented, so that none of them can pass for a line of the text around it. */
const line = (e: Entry) => `- #${e.n} (${e.by ? `thread ${e.by}` : "coordinator"}, ${day(e.at)}${e.pinned ? ", pinned" : ""}): ${e.text.replace(/\n/g, "\n  ")}`;
const size = (l: Entry[]) => l.reduce((s, e) => s + line(e).length + 1, 0);

export type Done = { text: string; changed: boolean; added?: number };
/** One command. `argv` as it was typed: an entry may contain what elsewhere is a flag. When the coordinator replaces, forgets or pins an entry it
 *  has been through the memory (`tidied`); the user, who may do what it may (`user`), and a thread that corrects its own have not. */
export function memoryCommand(m: Memory, who: Author, argv: string[], now = Date.now(), user = false): Done {
  const r = carryOut(m, who, argv, now); if (r.changed && !who && !user && ["replace", "forget", "pin"].includes(argv[0])) m.tidied = m.top; return r;
}
function carryOut(m: Memory, who: Author, argv: string[], now: number): Done {
  const [cmd = "", ...rest] = argv, no = (text: string): Done => ({ text, changed: false });
  if (cmd === "notes") return no(m.list.length ? newestFirst(m.list).map(line).join("\n") : "(the project memory is empty)");
  const writes = cmd === "note" || cmd === "replace", usage = no(writes ? `NOT saved. usage: ${cmd === "note" ? "note" : "replace <number>"} 'text'` : `Nothing was changed. usage: ${cmd} <number> — see: notes`);
  let e: Entry | undefined;
  if (cmd !== "note") {
    const n = /^#?(\d+)$/.exec(rest.shift() || "")?.[1]; if (!n || (!writes && rest.length)) return usage;
    e = m.list.find((x) => x.n === Number(n)); if (!e) return no(`Nothing was changed: there is no entry #${n} — see: notes`);
    if (who && e.who !== who.id) return no(`Nothing was changed: #${n} was written by ${e.by ? `${e.by === who.name ? "an earlier thread" : "thread"} ${e.by}` : "the coordinator"}. You can change only your own entries; if it is wrong, say so in your report.`);
  }
  const full = () => no(`Nothing was changed: the pinned entries may have ${PINNED_MAX} characters together, as every new thread is given them whole. Unpin one, or make them shorter.`);
  const mine = { by: who?.name || "", ...(who ? { who: who.id } : {}) };
  const pinnedWith = (x: Entry) => size([...m.list.filter((y) => y.pinned && y.n !== x.n), x]);
  if (writes) {
    const text = clean(rest.join(" ")); if (!text) return usage;
    if (text.length > ENTRY_MAX) return no(`NOT saved: the entry has ${text.length} characters, ${ENTRY_MAX} are allowed. Say it shorter, or make several entries of it.`);
    const same = m.list.find((x) => x.text === text); if (same) return no(`Nothing was added: #${same.n} says exactly this already.`);
    if (e) {
      const next: Entry = { n: e.n, text, ...mine, at: now, ...(e.pinned ? { pinned: true } : {}) }; if (e.pinned && pinnedWith(next) > PINNED_MAX) return full();
      m.list[m.list.indexOf(e)] = next; m.rev++; return { text: `replaced #${e.n}. It now says: ${text}`, changed: true };
    }
    if (who && (who.added || 0) >= THREAD_ADDS) return no(`NOT saved: you have added ${THREAD_ADDS} entries since your last report, and more are not possible before your next one. Replace one of your own instead, or merge two of them into one: replace <number> 'text' — see: notes`);
    if (m.list.length >= ENTRIES_MAX) return no(`NOT saved: the project memory is full (${ENTRIES_MAX} entries). The coordinator can make room: forget <number>.`);
    m.list.push({ n: ++m.top, text, ...mine, at: now }); m.rev++; return { text: `noted as #${m.top}: ${text}`, changed: true, added: m.top };
  }
  if (cmd === "forget") { m.list = m.list.filter((x) => x !== e); m.rev++; return { text: `removed #${e!.n}: ${e!.text}`, changed: true }; }
  if (cmd === "pin") { if (pinnedWith({ ...e!, pinned: true }) > PINNED_MAX) return full(); e!.pinned = true; m.rev++; return { text: `pinned #${e!.n}: every new thread is given it`, changed: true }; }
  if (cmd === "unpin") { delete e!.pinned; m.rev++; return { text: `unpinned #${e!.n}`, changed: true }; }
  return usage;
}

/** What a starting text holds of it, and how many entries do not fit. */
function fitting(m: Memory): { shown: Entry[]; left: number } {
  const l = newestFirst(m.list), shown = l.filter((e) => e.pinned), rest = l.filter((e) => !e.pinned); let room = START_MAX - size(shown), i = 0;
  for (; i < rest.length && size([rest[i]]) <= room; i++) room -= size([rest[i]]);
  return { shown: [...shown, ...rest.slice(0, i)], left: rest.length - i };
}
const leftOut = new WeakMap<Memory, { rev: number; left: number }>();
/** Does it want tidying? `fresh`: entries added since the coordinator last did (those that are gone again do not count), `left`: entries left out of starting texts. null = no. Asked with every listing, so `left` is worked out once per change. */
export function untidy(m: Memory): { fresh: number; left: number } | null {
  const fresh = m.list.filter((e) => e.n > (m.tidied || 0)).length; let c = leftOut.get(m); if (c?.rev !== m.rev) leftOut.set(m, (c = { rev: m.rev, left: fitting(m).left })); const { left } = c; return fresh >= TIDY_AFTER || left ? { fresh, left } : null;
}
/** By how many characters the memory is larger than what fits into a starting text; 0 or less = all of it fits, and then no entry is left out. */
export const overBy = (m: Memory) => size(m.list) - START_MAX;
/** What the project page says of it: only what is a reason to tidy, so never "0 new". */
export function tidyShown(m: Memory): { notesNew?: number; notesLeft?: number } {
  const u = untidy(m); return { ...(u && u.fresh >= TIDY_AFTER ? { notesNew: u.fresh } : {}), ...(u?.left ? { notesLeft: u.left } : {}) };
}
/** The line that goes with a report or notice to the coordinator when it is time, else "". It has to be enough for one that has never heard of these commands. `qd`: its command.
 *  `report`: it would go with a report. While the memory is too large for a starting text, every one of them has it; a notice, and any message once it fits, only when the last reminder is TIDY_EVERY ago. */
export function tidyLine(m: Memory, qd: string, now = Date.now(), report = false): string {
  const u = untidy(m), all = m.list.length, over = overBy(m); if (!u || (now - (m.told || 0) < TIDY_EVERY && !(report && over > 0))) return "";
  const head = `[from Quarterdeck] The project memory, which every new thread is given when it starts, wants tidying: it has ${all} ${all === 1 ? "entry" : "entries"}, ${u.fresh} of them new since ${m.tidied === undefined ? "the project began (no tidying is on record)" : "you last tidied it"}; `;
  const cmds = `Do it when what you are at allows, with Bash, exactly as written:  ${qd} notes  shows all entries with their numbers;  ${qd} replace <number> 'text'  corrects one;  ${qd} forget <number>  removes one;  `;
  if (over <= 0) return `${head}all of them still fit into the starting text of a new thread. ${cmds}${qd} pin <number>  makes sure every new thread is given it. ${TIDY_HOW}`;
  const pinned = size(m.list.filter((e) => e.pinned)), heavy = pinned > START_MAX / 2;
  return `${head}it is ${over} ${over === 1 ? "character" : "characters"} over the ${START_MAX} that fit into the starting text of a new thread, and ${u.left} ${u.left === 1 ? "entry is" : "entries are"} NOT seen by a new thread. ${heavy ? `The pinned entries alone take ${pinned} of the ${START_MAX} characters, more than half. ` : ""}The way back is merging and removing, not pinning: that only changes which entries are left out. Until all of them fit, this line comes with every report. ${cmds}${heavy ? `${qd} unpin <number>  takes back that every new thread is given one;  ` : ""}${MERGE}. ${CARE}`;
}
/** Does a message, as it stands in the coordinator's conversation, end with that line? One that quotes it further up does not have it. */
export const hasTidyLine = (text: string) => /(?:^|\n)\[from Quarterdeck\] The project memory, which every new thread is given when it starts, wants tidying: [^\n]*$/.test(text.replace(/\r\n?/g, "\n").replace(/\s*<\/(?:cross-session-message|pasted_content)\b[\s\S]*$/, "").trim());
/** The memory as a new thread is given it: the pinned entries and the newest, each in full, and a line about those that did not fit. `qd`: the thread's command, "" = it has none. */
export function memoryStart(m: Memory, qd: string): string {
  const l = m.list, { shown, left: more } = fitting(m);
  if (!l.length) return "Project memory: empty so far.";
  return `Project memory — what the coordinator and earlier threads left for you (${l.length} ${l.length === 1 ? "entry" : "entries"}, ${shown.some((e) => e.pinned) ? "pinned ones first, then " : ""}newest first). Read it before you begin; it can be out of date, so check what your work depends on:
${shown.map(line).join("\n")}${more ? `\n[${more} older ${more === 1 ? "entry is" : "entries are"} not shown here. ${qd ? `To read all of them, run:  ${qd} notes` : "The coordinator can read them to you."}]` : ""}`;
}

/** What an entry is. Said to threads and to the coordinator in the same words. */
export const ENTRY_IS = "only what a later thread would get wrong or lose hours over without it: a decision of the user with its reason, a trap that was actually hit, a place or a command that cannot be found by looking. Not what was done, not what the code or the docs say, not the state of the work (that is the report)";
const MERGE = "Merge entries that say the same (replace one, forget the other), forget what no longer holds", CARE = "Never change what an entry means unless you know it is so, and never remove what the user decided on a thread's word alone.";
/** How the coordinator keeps the memory: in its instructions, and in the line that reminds it. */
export const TIDY_HOW = `${MERGE}, pin the few that every thread must read. ${CARE}`;
/** How a thread writes into the memory: part of its starting text. */
export const memoryHow = (qd: string) => (qd ? `To leave something in the project memory (run it exactly as written, the text in single quotes):

  ${qd} note 'text'
  ${qd} notes                      all entries, with their numbers
  ${qd} replace <number> 'text'    correct an entry of your own
  ${qd} forget <number>            remove an entry of your own

An entry is ${ENTRY_IS}. Nothing to add is the normal case. One entry for one thing, understandable without this conversation, no passwords or keys. Between two of your reports you can add ${THREAD_ADDS} at most; replacing and removing your own is not limited.`
  : `You cannot write into the project memory from this machine; the coordinator does it for you, from your final message. An entry is ${ENTRY_IS}. Nothing to add is the normal case.`);
/** …and what it is reminded of, once: the last thing in its starting text. Messages from the coordinator do not repeat it. */
export const memoryReminder = (qd: string) => `[from Quarterdeck] Before your final report: is there something a later thread would get wrong or lose hours over without it, and that belongs into the project memory as described above? ${qd ? `Then add it:  ${qd} note 'text'` : "Then put it into your final message, under the heading PROJECT MEMORY."}   Nothing to add is the normal case.`;
