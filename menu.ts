// Parse a Claude Code selection menu from the visible screen: AskUserQuestion (single, multi-select,
// several questions with a tab bar and a "Review your answers" page), permission prompts, and any other
// numbered "1. … 2. …" list Claude is waiting on.
export type MenuOption = { n: number; label: string; desc: string; selected: boolean; checked: boolean | null };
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
};
export type Auto = { what: "block" | "continue"; left: string };

const OPT_RE = /^\s*(?:[❯›>]\s*)?(\d{1,2})[.)]\s+(.+?)\s*$/;
const SEP_RE = /^[─━]{10,}/;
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
  return frame >= 0 && /^╌{10,}$/.test(lines[frame].trimEnd()) ? { from, to, left: m[1] } : null;
}
// "auto-continue in 20s · any key to stay": only at the end of the footer, which is not compared. (Known from the program's texts only.)
const CONTINUE_RE = /\s*·\s*auto-continue in (\d+s)(?:\s*·\s*any key to stay)?$/;

// Menus without a footer line (e.g. AskUserQuestion's "Review your answers" page): the last numbered block,
// right above a separator, with no empty input prompt after it — the normal screen always ends in "❯ ".
function footerlessEnd(lines: string[]): number {
  let last = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (OPT_RE.test(lines[i])) { last = i; break; }
  if (last < 0) return -1;
  const after = lines.slice(last + 1);
  if (after.some((l) => /^\s*❯\s*$/.test(l))) return -1;
  const sepAt = after.findIndex((l) => SEP_RE.test(l.trim()));
  if (sepAt < 0 || after.slice(0, sepAt).some((l) => l.trim() && !/^\s{2,}\S/.test(l))) return -1;
  return last + 1 + sepAt;
}

export function parseMenu(lines: string[]): Menu | null {
  let fi = lines.findLastIndex((l) => FOOTER_RE.test(l));
  let footer = fi >= 0 ? lines[fi].trim() : "";
  const go = footer.match(CONTINUE_RE); if (go) footer = footer.slice(0, go.index);
  if (fi < 0) { fi = footerlessEnd(lines); if (fi < 0) return null; }
  // Walk up from the footer: menu numbers count down to 1, so the option numbered 1 is the top.
  let first = -1, gap = 0, expect = Infinity;
  for (let i = fi - 1; i >= 0 && i >= fi - 60; i--) {
    const m = lines[i].match(OPT_RE);
    if (m) {
      const n = +m[1];
      if (n >= expect) break; // numbering restarted: an older list above the menu
      first = i; expect = n; gap = 0;
      if (n === 1) break;
      continue;
    }
    if (first >= 0 && ++gap > 14) break;
  }
  if (first < 0 || expect !== 1) return null; // no complete 1..N menu
  const options: MenuOption[] = [];
  for (let i = first; i < fi; i++) {
    const m = lines[i].match(OPT_RE);
    if (m) {
      const cb = m[2].match(CHECK_RE);
      options.push({ n: +m[1], label: cb ? cb[2] : m[2], desc: "", selected: /^\s*[❯›>]/.test(lines[i]), checked: cb ? cb[1] !== " " : null });
      continue;
    }
    const t = lines[i].trim();
    if (!t || SEP_RE.test(t) || t === "Submit") continue; // "Submit" = the unnumbered row under a multi-select list
    if (options.length) options[options.length - 1].desc = (options[options.length - 1].desc + " " + t).trim();
  }
  if (options.length < 2) return null;
  // Title: non-empty lines between the previous separator and the first option.
  const timer = blockTimer(lines, first); let ti = first - 1; const head: string[] = [];
  while (ti >= 0 && !SEP_RE.test(lines[ti].trim()) && head.length < 12) { if (lines[ti].trim() && !(timer && ti >= timer.from && ti <= timer.to)) head.unshift(lines[ti].trim()); ti--; }
  // The row of questions above the first one. Older Claude Code: "← ☐ Size  ☐ Toppings  ✔ Submit →". Since 2.1.33x:
  // "Ask  Size   Toppings   Submit", a ✔ AFTER a name once it is answered — no boxes, so until the first answer nothing
  // but its shape (and the footer's "←/→ to switch") says that there are several questions.
  const tabs = head.find((l) => /[☐☑☒✔✓]/.test(l) && /(←|→|Submit)/.test(l)) || head.find((l) => /^[☐☑☒]/.test(l))
    || head.find((l) => /^Ask\s{2,}\S.*\s{2,}Submit$/.test(l)) || "";
  const typing = /ctrl\+g to edit/i.test(footer);                               // only the text field offers the editor
  const input = typing ? options.find((o) => o.selected)?.n ?? null : options.find((o) => /^Type something\b/i.test(o.label))?.n ?? null;
  return {
    title: head.filter((l) => l !== tabs).join("\n"), tabs, options, footer,
    multiSelect: options.some((o) => o.checked !== null), hasTabs: /(←|→|Submit)/.test(tabs) || /←\/→ to switch/.test(footer),
    input, typing: typing && input !== null,
    onSubmit: options.some((o) => o.checked !== null) && !options.some((o) => o.selected),
    auto: timer ? { what: "block", left: timer.left } : go ? { what: "continue", left: go[1] } : null,
  };
}
