// Read a Claude Code selection menu off the visible screen: AskUserQuestion (one or several answers, several questions with a row
// of steps and a review page), permission questions, and other numbered lists with the same layout.
//
// An answer must never go to a question or an option that the user did not see. Three things see to that, none of them clever:
//  - `screen` is the dialog as it stands there, every line. It is what an answer is compared by (menuSig). Only three things in it are
//    replaced, where the layout is certain: the cursor mark, the check marks, the digits of the dialog's own countdown.
//  - `sure`: the screen has exactly the layout known below, line by line. Otherwise there are no options, only the text: no buttons.
//    A layout that is not known is not guessed at. Wrong buttons are the worst outcome, none is fine.
//  - an option says what it is (`text`, `kind`), and a key is only pressed when that is what stands there (keyRefused, lib/asked.ts).
export type MenuOption = {
  n: number; label: string; desc: string; selected: boolean; checked: boolean | null;
  text: string;                            // its lines as in `screen`: what a tap on it means
  kind: "option" | "field" | "filled";     // "field": the question's own text field. "filled": the same with somebody's text in it and the cursor elsewhere: not to be tapped
};
export type Menu = {
  sure: boolean; screen: string[];
  from: number;          // the first option's line in `screen`: above it stands what is asked
  title: string; tabs: string; options: MenuOption[]; footer: string;
  multiSelect: boolean;  // options are checkboxes: digits toggle, nothing is submitted until you move on
  hasTabs: boolean;      // several questions / a Submit page: Tab (→) and Shift-Tab (←) move between them
  input: number | null;  // the number of the text field
  field: string | null;  // what stands in it, without spaces and line ends (the window wraps it): "" = nothing, null = there is no such field
  plan?: string;         // plan approval: the plan's file, whole; the screen can hold a part of it only
  typing: boolean;       // the cursor is in it: every key is TEXT, digits pick nothing, Enter submits what was typed; ↑/↓ leave it
  onSubmit: boolean;     // the cursor is on the "Submit" / "Next" row under the list — Enter submits, or leads on
  auto: Auto | null;     // Claude Code settles it by itself when this time is over
};
export type Auto = { what: "block" | "continue"; left: string };

const indent = (l: string) => l.length - l.trimStart().length;
const LINE_RE = /^[─━]{10,}$/, FRAME_RE = /^╌{10,}$/;     // over a dialog, and around a command in it. In the first column; everything a dialog says is indented and cannot draw them
const NUMBERED_RE = /^\s*(?:[❯›>]\s*)?\d{1,2}[.)](?:\s|$)/, BOX_RE = /^\[[ ✔✓xX]\] /;
const FIELD_RE = /^Type something(?: else)?[.…]?$/;

// A question can carry a countdown: "⚠ Claude Code will automatically block this request in 1:45, to avoid holding up an
// unattended session" (2.1.358, wrapped on a narrow screen). The time changes every second: compared, every answer to it was refused.
// The same words can stand in a command, a question or an option. They are the dialog's own only in its own place: right above
// "Do you want to proceed?" and below the frame around the command, with nothing but the dialog's "│" lines between.
const BLOCK_RE = /^⚠ Claude Code will automatically block this request in (\d+:\d\d), to avoid holding up an unattended session$/;
function blockTimer(lines: string[], first: number): { from: number; to: number; left: string } | null {
  const up = (i: number) => { while (i >= 0 && !lines[i].trim()) i--; return i; };
  const q = up(first - 1); if (q < 0 || lines[q].trim() !== "Do you want to proceed?") return null;
  const to = up(q - 1); let from = to; while (from > to - 8 && from > 0 && lines[from].trim() && !/^ ⚠ /.test(lines[from])) from--;
  const m = lines.slice(from, to + 1).map((l) => l.trim()).join(" ").match(BLOCK_RE); if (!m) return null;
  let frame = from - 1; while (frame >= 0 && (!lines[frame].trim() || /^ │/.test(lines[frame]))) frame--;
  return frame >= 0 && FRAME_RE.test(lines[frame]) ? { from, to, left: m[1] } : null;
}

// Everything a footer is known to say. One that says anything else is not a footer that can be read.
const HINT_RE = /^(?:↑\/↓ to navigate|←\/→ to switch|tab\/arrow keys to navigate|enter to (?:select|submit|confirm)|space to toggle|tab to amend|ctrl\+g to edit in [\w .-]{1,30}|ctrl\+x r to report unwanted prompt|esc to cancel|auto-continue in \d+s|any key to stay)$/i;

/** The dialog in exactly the known layout, or null:
 *    ────────────            in the first column, whole
 *     what is asked          indented; only the frame ╌╌╌ stands in the first column
 *     ❯ 1. label             1 to N, two or more, all numbers in one column, no other numbered line anywhere;
 *          description       descriptions and wrapped labels under the label or further in; no empty line up to
 *       2. label             the "Submit" / "Next" row, which only a list with boxes has; one cursor
 *                            one empty line
 *     hint · hint            known hints only, two columns left of the numbers; wrapped: every line of it there
 *    ─────────── name ─      nothing below */
function certain(all: string[]): Menu | null {
  const squeeze = (l: string[]) => l.join("").replace(/\s+/g, "");
  const end = all.findLastIndex((l) => l); if (end < 0 || !/^[─━]{4,}/.test(all[end])) return null;
  let top = end - 1; while (top >= 0 && !LINE_RE.test(all[top])) top--;
  if (top < 0 || !all[top + 1]) return null;
  let last = end - 1; while (last > top && !all[last]) last--;
  const lines = all.slice(top + 1, last + 1); if (lines.some((l) => l && !/^\s/.test(l) && !FRAME_RE.test(l))) return null;
  // The footer: the last block.
  const gap = lines.findLastIndex((l) => !l), foot = lines.slice(gap + 1), base = indent(foot[0]); if (gap < 0 || foot.some((l) => indent(l) !== base)) return null;
  const footer = foot.map((l) => l.trim()).join(" "), hints = footer.split("·").map((h) => h.trim()), says = (re: RegExp) => hints.some((h) => re.test(h));
  if (!hints.every((h) => HINT_RE.test(h)) || !says(/^esc to cancel$/i)) return null;
  // The options: every numbered line there is.
  const col = base + 2, rows = lines.flatMap((l, i) => (NUMBERED_RE.test(l) ? [i] : [])), first = rows[0];
  const row = new RegExp(`^ {${base}}[❯ ] (\\d{1,2})\\. (\\S.*)$`), at = rows.map((i) => lines[i].match(row)); if (rows.length < 2 || !at.every((m, i) => m && +m[1] === i + 1)) return null;
  const writing = says(/^ctrl\+g/i) && lines[rows.at(-1)!].trimStart()[0] === "❯";       // then the last option is what somebody writes, which can have empty lines
  if (lines.slice(first, gap).some((l, i) => (!l ? !(writing && first + i > rows.at(-1)!) : !rows.includes(first + i) && indent(l) < col + 3 && l !== `${" ".repeat(base)}❯    Submit` && l !== `${" ".repeat(base)}❯    Next`))) return null;
  const boxed = at.every((m) => BOX_RE.test(m![2])), under = boxed ? lines[gap - 1].match(/^( +)(❯?)( +)(Submit|Next)$/) : null, leads = !!under && lines[gap - 1].search(/Submit|Next/) === col + 3;
  if (boxed && !leads) return null;                                               // labels that look like boxes: which of the two cannot be told
  const marks = lines.slice(first, gap).flatMap((l, i) => (l.trimStart()[0] === "❯" ? [first + i] : [])); if (marks.length !== 1 || indent(lines[marks[0]]) !== base) return null;
  const cursor = marks[0], onSubmit = leads && cursor === gap - 1; if (!onSubmit && !rows.includes(cursor)) return null;
  // What a digit does. Only a footer that says so lets digits choose. In a permission question "tab to amend" is gone while (and after)
  // somebody writes into an option, and then a digit is text: nothing else on the screen says it.
  const ask = /^\s+Ask(?: · |\s{2,}\S)/.test(lines[0]), review = ask && /\sSubmit$/.test(lines[0]) && at.length === 2 && at[0]![2] === "Submit answers" && at[1]![2] === "Cancel";
  const edits = says(/^ctrl\+g/i), typing = edits && ask && !review && cursor === rows.at(-1) && says(/^enter to (submit|confirm)$/i);
  if (edits ? !typing : !says(/^(enter to (select|confirm)|space to toggle|tab to amend)$/i)) return null;

  const timer = blockTimer(all, top + 1 + first), left = footer.match(/auto-continue in (\d+s)/i)?.[1], tabs = /^\s+Ask\s{2,}\S.*\sSubmit$/.test(lines[0]) ? lines[0].trim() : "";
  const screen = lines.map((l, i) => {
    if (i === cursor) l = l.replace("❯", " ");
    if (boxed && rows.includes(i)) l = l.replace(/\[.\]/, "[ ]");
    if (timer && top + 1 + i >= timer.from && top + 1 + i <= timer.to) l = l.replace(timer.left, "#:##");
    return left && i > gap ? l.replace(`auto-continue in ${left}`, "auto-continue in #s") : l;
  });
  let written: string | null = null;
  const options = rows.map((r, i): MenuOption => {
    const to = rows[i + 1] ?? (leads ? gap - 1 : gap), said = at[i]![2], more = lines.slice(r + 1, to).map((l) => l.trim()).filter(Boolean).join(" ");
    let label = boxed ? said.slice(4) : said;
    const lastOne = i === rows.length - 1, field = lastOne && (typing || (FIELD_RE.test(label) && !more));
    const own = field || (lastOne && ask && !review); if (own) { written = FIELD_RE.test(label) && !more ? "" : squeeze([label, more]); label = [label, more].filter(Boolean).join(" "); }
    return { n: i + 1, label, desc: own ? "" : more, selected: r === cursor, checked: boxed ? said[1] !== " " : null, text: screen.slice(r, to).join("\n"), kind: field ? "field" : lastOne && ask && !review ? "filled" : "option" };
  });
  const input = options.find((o) => o.kind === "field")?.n ?? null;
  const title = lines.slice(tabs ? 1 : 0, first).filter((l, i) => l && !(timer && top + 1 + (tabs ? 1 : 0) + i >= timer.from && top + 1 + (tabs ? 1 : 0) + i <= timer.to));
  return { sure: true, screen, from: first, title: show(title), tabs, options, footer, multiSelect: boxed, hasTabs: !!tabs, input, field: written, typing, onSubmit,
    auto: timer ? { what: "block", left: timer.left } : left ? { what: "continue", left } : null };
}

/** Plan approval in exactly its layout (Claude Code 2.1.358, 44 to 120 columns), or null:
 *    ▔▔▔▔▔▔▔▔▔▔▔▔▔          in the first column
 *       Ready to code?       the plan between two frames ╌╌╌ two columns in; of a long one a part, with ↑ or ↓ at the right edge, scrolled in place
 *      ─────────────         two columns in; the plan's own text is three columns in and cannot draw it
 *       Would you like to proceed?
 *                            one empty line
 *       ❯ 1. label           1 to N, as everywhere; the last one is a text field, and under it, always:
 *            shift+tab to approve with this feedback
 *
 *       ctrl+g to edit in Vim · …end of the plan's file name.md · esc to cancel
 *  In a low window (24 rows) it is closer: no "Here is Claude's plan:" with its empty line, and none under the question. Both or neither.
 *  Here "ctrl+g" stands in the footer always: somebody is writing when the cursor is on the last option.
 *  Of a part nobody can judge: then the plan's file must be there and say what the screen says, and the page shows all of it. */
function certainPlan(all: string[], file: (nameEnd: string) => string | null): Menu | null {
  const end = all.findLastIndex((l) => l); if (end < 0 || !/^[─━]{4,}/.test(all[end])) return null;
  let top = end - 1; while (top >= 0 && !/^\S/.test(all[top])) top--;
  if (top < 0 || !/^▔{4,}(?: ctrl\+y to paste deleted text ▔+)?$/.test(all[top])) return null;
  let last = end - 1; while (last > top && !all[last]) last--;
  const lines = all.slice(top + 1, last + 1), gap = lines.findLastIndex((l) => !l), foot = lines.slice(gap + 1); if (gap < 0 || foot.some((l) => indent(l) !== 3)) return null;
  const footer = foot.map((l) => l.trim()).join(" "), hints = footer.split("·").map((h) => h.trim());
  if (hints.length !== 3 || !/^ctrl\+g to edit in [\w .-]{1,30}$/.test(hints[0]) || !/^[^\s]{8,}\.md$/.test(hints[1]) || hints[2] !== "esc to cancel") return null;
  const rule = lines.findLastIndex((l) => /^  ─{10,}$/.test(l)), low = lines[rule + 2] !== "", first = rule + (low ? 2 : 3); if (rule < 0 || lines[rule + 1] !== "   Would you like to proceed?") return null;
  // The options.
  const rows = lines.flatMap((l, i) => (i >= first && i < gap && NUMBERED_RE.test(l) ? [i] : [])), at = rows.map((i) => lines[i].match(/^   [❯ ] (\d{1,2})\. (\S.*)$/));
  if (rows.length < 2 || rows[0] !== first || !at.every((m, i) => m && +m[1] === i + 1)) return null;
  const marks = lines.flatMap((l, i) => (i >= first && i < gap && l.trimStart()[0] === "❯" ? [i] : [])), lastRow = rows.at(-1)!, cursor = marks[0]; if (marks.length !== 1 || !rows.includes(cursor)) return null;
  const typing = cursor === lastRow; if (lines.slice(first, gap).some((l, i) => (!l ? !(typing && first + i > lastRow) : !rows.includes(first + i) && indent(l) < 8))) return null;
  const under = lines.slice(lastRow + 1, gap).map((l) => l.trim()); let hint = under.length - 1; while (hint >= 0 && under.slice(hint).join(" ").length < PLAN_HINT.length) hint--;
  if (hint < 0 || under.slice(hint).join(" ") !== PLAN_HINT) return null;
  const words = [at.at(-1)![2], ...under.slice(0, hint)].filter(Boolean), empty = words.length === 1 && words[0] === "Tell Claude what to change";
  // The plan.
  const body = lines.slice(0, rule), frames = body.flatMap((l, i) => (/^  ╌{10,}$/.test(l) ? [i] : [])); if (body.some((l, i) => l && indent(l) < 3 && !frames.includes(i))) return null;
  const header = low ? ["   Ready to code?"] : ["   Ready to code?", "   Here is Claude's plan:", ""], headed = header.every((l, i) => body[i] === l) && frames[0] === header.length, cutAbove = / ↑$/.test(body[0]), cutBelow = / ↓$/.test(body.at(-1)!);
  const closed = frames.length === (headed ? 2 : 1) && body.slice(frames.at(-1)! + 1).every((l) => !l), whole = headed && closed && !cutAbove && !cutBelow;
  if (!whole && (headed === cutAbove || closed === cutBelow || (!closed && frames.length !== (headed ? 1 : 0)))) return null;
  const shown = body.slice(headed ? header.length + 1 : 0, closed ? frames.at(-1) : undefined).map((l) => l.replace(/ +[↑↓]$/, "")), text = file(hints[1].replace(/^.*[…/]/, "")), plan = text !== null && saysSo(shown, text) ? text : undefined;
  if (!whole && plan === undefined) return null;
  const screen = lines.map((l, i) => (i === cursor ? l.replace("❯", " ") : l));
  const options = rows.map((r, i): MenuOption => {
    const own = r === lastRow, to = rows[i + 1] ?? gap;
    return { n: i + 1, label: own ? words.join(" ") : at[i]![2], desc: own ? "" : lines.slice(r + 1, to).map((l) => l.trim()).join(" "), selected: r === cursor, checked: null, text: screen.slice(r, to).join("\n"), kind: !own ? "option" : typing || empty ? "field" : "filled" };
  });
  return { sure: true, screen, from: first, title: plan === undefined ? show(lines.slice(0, first).filter((l, i) => l && i !== rule && !frames.includes(i))) : `Ready to code?\n\n${plan.trim()}\n\nWould you like to proceed?`, tabs: "", options, footer, multiSelect: false, hasTabs: false,
    input: typing || empty ? rows.length : null, field: empty ? "" : words.join("").replace(/\s+/g, ""), typing, onSubmit: false, auto: null, ...(plan === undefined ? {} : { plan }) };
}
const PLAN_HINT = "shift+tab to approve with this feedback";
/** Is everything the screen shows of a plan in this file, which the page shows whole? The screen has its Markdown drawn: compared are letters
 *  and digits, row by row, in a table cell by cell; not in what order (tables are wrapped within their cells), the screen itself is signed.
 *  A narrow window has a table as "column: value": the column has to be a cell of a table in the file. */
function saysSo(rows: string[], file: string): boolean {
  const bare = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, ""), parts = rows.flatMap((l) => (/^ +│.*│$/.test(l) ? l.split("│") : [l.replace(/^\s*(?:\d+|[a-z]{1,4})\. /, "")])).filter(bare);
  const cells = new Set(file.split("\n").filter((l) => /\|.*\|/.test(l)).flatMap((l) => l.split("|").map(bare)).filter(Boolean));
  return parts.length > 0 && [file, file.replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")].some((f) => { const all = bare(f); return parts.every((p) => { const at = p.indexOf(": "); return all.includes(bare(p)) || (at > 0 && cells.has(bare(p.slice(0, at))) && all.includes(bare(p.slice(at)))); }); });
}
/** To be read: without the common margin; the frame is as long as the window is wide. */
function show(rows: string[]): string {
  const margin = Math.min(...rows.filter((l) => l && !FRAME_RE.test(l)).map(indent));
  return rows.map((l) => (FRAME_RE.test(l) ? "╌".repeat(10) : l.slice(margin))).join("\n");
}

/** What the session asks, or null when it asks nothing that is known as a question. `file`: a plan by the end of its file's name. */
export function parseMenu(screen: string[], file: (nameEnd: string) => string | null = () => null): Menu | null {
  const lines = screen.map((l) => l.trimEnd()), menu = certain(lines) || certainPlan(lines, file); if (menu) return menu;
  const at = asks(lines); if (at < 0) return null;
  // Its text as it is: from the line over it, or from the top of the screen (also where it is not indented: then any line can be text).
  let top = /^\s/.test(lines[at]) ? at : -1; while (top >= 0 && !/^[─━▔]{10,}$/.test(lines[top])) top--;
  let a = top + 1, b = lines.length; while (a < at && !lines[a]) a++; while (b > at && (!lines[b - 1] || /^[─━]{4,}/.test(lines[b - 1]))) b--;
  const said = lines.slice(a, b);
  return { sure: false, screen: lines, from: 0, title: show(said).replace(/\n{3,}/g, "\n\n"), tabs: "", options: [], footer: "", multiSelect: false, hasTabs: false, input: null, field: null, typing: false, onSubmit: false, auto: null };
}
/** Is there a question at all, in whatever layout? The line of an option of it, or -1. It decides that nothing is typed into the session
 *  and that the page shows a card, never what a button does: so this may guess. */
function asks(lines: string[]): number {
  // A cursor on a numbered line, and a dialog's lower line as the last thing on the screen (with an input box, its status stands there).
  const end = lines.findLastIndex((l) => l), mark = lines.findLastIndex((l) => /^\s*[❯›]\s*\d{1,2}[.)]\s/.test(l)); if (mark >= 0 && /^[─━]{4,}/.test(lines[end]) && !lines.slice(mark + 1).some((l) => /^❯\s*$/.test(l))) return mark;
  // The signs of a dialog, whatever is in it: its line above and below with nothing after it and no input box in between, or "esc to
  // cancel" in the last block. What cannot be read is still a question: text and an Enter would answer it.
  if (end >= 0) {
    const low = /^[─━]{4,}/.test(lines[end]), over = low ? lines.findLastIndex((l, i) => i < end && /^[─━▔]{4,}/.test(l)) : -1; if (over >= 0 && lines.slice(over + 1, end).some((l) => l) && !lines.slice(over + 1, end).some((l) => /^❯/.test(l))) return end - 1;
    let b = low ? end - 1 : end; while (b > 0 && !lines[b]) b--; let a = b; while (a > 0 && lines[a - 1] && !/^[─━]{4,}/.test(lines[a - 1])) a--;
    if (/(?:^|· |or )esc to (?:cancel|exit)(?: ·|$)/i.test(lines.slice(a, b + 1).map((l) => l.trim()).join(" "))) return b;
  }
  // A numbered list 1 to N right above a footer, or above a line with no input box after it.
  const footer = lines.findLastIndex((l) => /Enter to (select|confirm)|to navigate|Esc to (cancel|exit)/i.test(l)); let from = footer;
  if (footer < 0) {
    const last = lines.findLastIndex((l) => NUMBERED_RE.test(l)); if (last < 0) return -1;
    const after = lines.slice(last + 1), line = after.findIndex((l) => /^\s*[─━]{10,}/.test(l));
    if (after.some((l) => /^\s*❯$/.test(l)) || line < 0 || after.slice(0, line).some((l) => l && !/^\s{2,}\S/.test(l))) return -1;
    from = last + 1 + line;
  }
  let expect = Infinity, gap = 0, count = 0;
  for (let i = from - 1; i >= 0 && i >= from - 60; i--) {
    const m = lines[i].match(/^\s*(?:[❯›>]\s*)?(\d{1,2})[.)]\s+\S/);
    if (!m) { if (count && ++gap > 14) return -1; continue; }
    if (+m[1] >= expect) return -1;                                               // numbering restarted: an older list above
    expect = +m[1]; count++; gap = 0; if (expect === 1) return count > 1 ? i : -1;
  }
  return -1;
}
