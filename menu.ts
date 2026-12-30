// Parse a Claude Code selection menu from the visible screen: AskUserQuestion (single, multi-select,
// several questions with a tab bar and a "Review your answers" page), permission prompts, and any other
// numbered "1. … 2. …" list Claude is waiting on.
export type MenuOption = { n: number; label: string; desc: string; selected: boolean; checked: boolean | null; text: string };   // `text`: its rows as they stand on the screen, for the comparison
/** What the dialog says beside its options, as it stands on the screen: the rows above them and those between them and the footer. */
export type Asked = { above: string[]; below: string[] };
export type Menu = {
  title: string; tabs: string; options: MenuOption[]; footer: string;
  multiSelect: boolean;  // options are checkboxes: digits toggle, nothing is submitted until you move on
  hasTabs: boolean;      // several questions / a Submit page: Tab (→) and Shift-Tab (←) move between them
  // AskUserQuestion's last option is a text field ("Type something else"). While the cursor is on it, every key is
  // TEXT — digits no longer pick options — and Enter submits what was typed; ↑/↓ leave the field.
  input: number | null;  // the number of that option, when it can be told (its placeholder is showing, or it has the cursor)
  typing: boolean;       // the cursor is in the text field right now
  onSubmit: boolean;     // multi-select: the cursor is on the "Submit" row under the list (no option has it) — Enter submits
  auto: Auto | null;     // Claude Code settles it by itself when this time is over
  asked: Asked;          // with the options' `text`: what menuSig (public/home.js) compares. `title`, `label` and `desc` are for showing only
};
export type Auto = { what: "block" | "continue"; left: string };

const OPT_RE = /^\s*(?:[❯›>]\s*)?(\d{1,2})[.)]\s+(.+?)\s*$/;
// The line above and below a dialog starts in the first column. Everything a dialog says is indented, so a row of rule characters in a
// command, a question or a description is text: never trim a row before asking this.
const SEP_RE = /^[─━]{10,}/;
const indent = (l: string) => l.length - l.trimStart().length;
const FOOTER_RE = /Enter to (select|confirm)|to navigate|Esc to (cancel|exit)/i;
const CHECK_RE = /^\[( |✔|✓|x|X)\]\s*(.*)$/;

// A question can carry a countdown: "⚠ Claude Code will automatically block this request in 1:45, to avoid holding up an
// unattended session" (2.1.358, wrapped on a narrow screen). It changes every second and is no part of the question: left in the
// title, the same question was "another one" a second later, and every answer to it was refused. But the same words can stand in a
// command, a question or an option, and there they make it another question. So the sentence is the dialog's own only in the dialog's
// own place: right above "Do you want to proceed?" and below the frame around the command, with nothing but the dialog's "│" lines
// between. The frame starts in the first column; a command is indented and cannot draw it. Anything else stays in the question:
// a refused answer is better than one that goes to another question.
const BLOCK_RE = /^⚠ Claude Code will automatically block this request in (\d+:\d\d), to avoid holding up an unattended session$/;
function blockTimer(lines: string[], first: number): { from: number; to: number; left: string } | null {
  const up = (i: number) => { while (i >= 0 && !lines[i].trim()) i--; return i; };
  const q = up(first - 1); if (q < 0 || lines[q].trim() !== "Do you want to proceed?") return null;
  const to = up(q - 1); let from = to; while (from > to - 8 && from > 0 && lines[from].trim() && !/^ ⚠ /.test(lines[from])) from--;
  const m = lines.slice(from, to + 1).map((l) => l.trim()).join(" ").match(BLOCK_RE); if (!m) return null;
  let frame = from - 1; while (frame >= 0 && (!lines[frame].trim() || /^ │/.test(lines[frame]))) frame--;
  return frame >= 0 && FRAME_RE.test(lines[frame].trimEnd()) ? { from, to, left: m[1] } : null;
}
// "auto-continue in 20s · any key to stay": only at the end of the footer, which is not compared. (Known from the program's texts only.)
const CONTINUE_RE = /\s*·\s*auto-continue in (\d+s)(?:\s*·\s*any key to stay)?$/;

// The text field's placeholder, whole: an option that only begins like it ("Type something nice") is an option.
const FIELD_RE = /^Type something(?: else)?[.…]?$/i;

// Menus without a footer line (e.g. AskUserQuestion's "Review your answers" page): the last numbered block,
// right above a separator, with no empty input prompt after it — the normal screen always ends in "❯ ".
function footerlessEnd(lines: string[]): number {
  let last = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (OPT_RE.test(lines[i])) { last = i; break; }
  if (last < 0) return -1;
  const after = lines.slice(last + 1);
  if (after.some((l) => /^\s*❯\s*$/.test(l))) return -1;
  const sepAt = after.findIndex((l) => SEP_RE.test(l));
  if (sepAt < 0 || after.slice(0, sepAt).some((l) => l.trim() && !/^\s{2,}\S/.test(l))) return -1;
  return last + 1 + sepAt;
}

/** The rows of the options 1 to N above row `end`, or null. A row whose number starts right of `most` belongs to a description. */
function optionRows(lines: string[], end: number, most: number): { rows: number[]; col: number } | null {
  let rows: number[] = [], gap = 0, expect = Infinity;
  for (let i = end - 1; i >= 0 && i >= end - 60; i--) {
    const m = lines[i].match(OPT_RE);
    if (m && lines[i].search(/\d/) <= most) {
      if (+m[1] >= expect) break; // numbering restarted: an older list above the menu
      rows.unshift(i); expect = +m[1]; gap = 0;
      if (expect === 1) break;
      continue;
    }
    if (rows.length && ++gap > 14) break;
  }
  return expect === 1 && rows.length >= 2 ? { rows, col: lines[rows[0]].search(/\d/) } : null; // else: no complete 1..N menu
}
/** The frame around a command, drawn in the first column: as long as the window is wide, which is no part of the question. */
const FRAME_RE = /^╌{10,}$/, short = (l: string) => l.replace(FRAME_RE, "╌".repeat(10));
const trimRows = (l: string[]) => { let a = 0, b = l.length; while (a < b && !l[a].trim()) a++; while (b > a && !l[b - 1].trim()) b--; return l.slice(a, b); };

export function parseMenu(lines: string[]): Menu | null {
  lines = lines.map((l) => l.trimEnd());
  // The footer stands two columns left of the options' numbers (Codex: right under them); a description that says "Esc to cancel" stands
  // under the label, three columns further in than the numbers.
  let end = lines.findLastIndex((l) => FOOTER_RE.test(l)), foot = end, opts: ReturnType<typeof optionRows> = null;
  if (end >= 0) { opts = optionRows(lines, end, indent(lines[end]) + 2) || optionRows(lines, end, Infinity); if (opts && indent(lines[end]) >= opts.col + 3) opts = null; }
  if (!opts) { end = -1; foot = footerlessEnd(lines); if (foot < 0 || !(opts = optionRows(lines, foot, Infinity))) return null; }
  // On a narrow window the footer is wrapped, at worst inside "esc to cancel": the whole block, with an empty row above it and "·" in all rows but the last.
  let footer = ""; const { rows, col } = opts, first = rows[0], own = (i: number) => i > rows.at(-1)! && !!lines[i]?.trim() && indent(lines[i]) < col + 3 && !SEP_RE.test(lines[i]);
  let a = end < 0 ? foot - 1 : end, b = a; while (own(b + 1)) b++; while (own(a - 1) && lines[a - 1].includes("·")) a--;
  const block = () => lines.slice(a, b + 1).map((l) => l.trim()).join(" ");
  if (a - 1 > rows.at(-1)! && lines[a - 1].trim()) a = b = end;                    // a note right above it: only the row itself
  if (end >= 0 || (a >= 0 && own(a) && a < b && FOOTER_RE.test(block()))) { foot = a; footer = block(); }
  const go = footer.match(CONTINUE_RE); if (go) footer = footer.slice(0, go.index);
  const body = rows.map((r, i) => lines.slice(r, rows[i + 1] ?? foot));

  // Below the last option: the row that submits or leads on ("Submit", "Next"; it can have the cursor), in the column of the labels.
  // Only under boxes: without them a description stands in that column.
  const tail = body.at(-1)!, lastRow = tail.findLastIndex((l) => l.trim()), leads = lastRow > 0 && CHECK_RE.test(lines[first].match(OPT_RE)![2]) && /^\s*(?:[❯›>]\s*)?(?:Submit|Next)$/.test(tail[lastRow]) && tail[lastRow].search(/Submit|Next/) === col + 3;
  if (leads) tail.splice(lastRow);
  // What follows the last option after an empty row is the dialog's, not the option's.
  const blank = tail.findIndex((l) => !l.trim()), below = blank < 0 ? [] : trimRows(tail.splice(blank));

  // Above the options: everything down from the line over the dialog. Is that line out of view, everything there is. A dialog that does not
  // indent its options (an old Claude Code) may not indent its text either: then no line can be told from text, and nothing is left out.
  let top = first - 1; while (top >= 0 && !SEP_RE.test(lines[top])) top--;
  const timer = blockTimer(lines, first), rowsFrom = (from: number) => lines.slice(from, first).filter((_, i) => !(timer && from + i >= timer.from && from + i <= timer.to));
  const bare = !/^\s/.test(lines[first]); let head = trimRows(rowsFrom(top + 1)); const above = !bare ? head.map(short) : trimRows(rowsFrom(0));
  // The row of questions above the first one. Older Claude Code: "← ☐ Size  ☐ Toppings  ✔ Submit →". Since 2.1.33x:
  // "Ask  Size   Toppings   Submit", a ✔ AFTER a name once it is answered — no boxes, so until the first answer nothing
  // but its shape (and the footer's "←/→ to switch") says that there are several questions. It is the first row of its dialog; with
  // that out of view a row that looks like it can be part of a command, and stays in the text.
  const isTabs = (l: string) => (/[☐☑☒✔✓]/.test(l) && /(←|→|Submit)/.test(l)) || /^\s*[☐☑☒]/.test(l) || /^\s*Ask\s{2,}\S.*\s{2,}Submit$/.test(l);
  const framed = top >= 0, tabs = ((framed ? head.slice(0, 1) : head).find(isTabs) || "").trim();
  if (framed && tabs) {                                                          // which steps are done is no part of the question
    head = trimRows(head.slice(1)); const at = above.findIndex((l) => l.trim() === tabs);
    above[at] = tabs.replace(/[☐☑☒✔✓←→]/g, " ").replace(/\s+/g, " ").trim();
  }
  // Boxes are the dialog's own where it says so; elsewhere "[x]" is what a label says, and is compared.
  const boxes = leads || /to toggle/.test(footer) || !!tabs;
  const options: MenuOption[] = rows.map((r, i) => {
    const m = lines[r].match(OPT_RE)!, cb = m[2].match(CHECK_RE), rest = lines[r].replace(/^\s*(?:[❯›>]\s*)?\d{1,2}[.)]/, "");
    const more = [...body[i].slice(1), ...(i === rows.length - 1 ? below : [])].filter((l) => l && !SEP_RE.test(l)).map((l) => l.trim());
    return { n: +m[1], label: cb ? cb[2] : m[2], desc: more.join(" "), selected: /^\s*[❯›>]/.test(lines[r]), checked: cb ? cb[1] !== " " : null,
      text: [boxes && cb ? rest.replace(/\[.\]/, "[ ]") : rest, ...trimRows(body[i].slice(1))].join("\n") };
  });
  // The text field is the last of the question's own options (an old Claude Code draws a line and "Chat about this" after it).
  const line = body.findIndex((b) => b.some((l) => SEP_RE.test(l))), field = options[line < 0 ? options.length - 1 : line];
  const typing = /ctrl\+g to edit/i.test(footer);                               // only the text field offers the editor
  const input = typing ? options.find((o) => o.selected)?.n ?? null : FIELD_RE.test(field.label) && !(line < 0 && body.at(-1)!.length > 1) ? field.n : null;
  // To be read: without the common margin. Is its beginning out of view, "…" says so; of a program without such a line (Codex) only the
  // end, not a screenful of conversation.
  const said = head.filter((l) => l.trim()), cut = framed || (bare ? said.length <= 12 : !lines[0]) ? said : ["…", ...(bare ? said.slice(-12) : said)], margin = Math.min(...cut.filter((l) => l !== "…" && !FRAME_RE.test(l)).map(indent));
  return {
    title: cut.map((l) => (l === "…" ? l : FRAME_RE.test(l) ? short(l) : l.slice(margin))).join("\n"), tabs, options, footer,
    multiSelect: options.some((o) => o.checked !== null), hasTabs: /(←|→|Submit)/.test(tabs) || /←\/→ to switch/.test(footer),
    input, typing: typing && input !== null,
    onSubmit: options.some((o) => o.checked !== null) && !options.some((o) => o.selected),
    auto: timer ? { what: "block", left: timer.left } : go ? { what: "continue", left: go[1] } : null, asked: { above, below },
  };
}
