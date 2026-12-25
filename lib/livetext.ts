// The reply Claude is writing right now, read off the terminal screen.
// The transcript only gets a message once it is complete, so the Chat view would show nothing and then everything at
// once. The TUI, however, prints the text as it arrives: "⏺ " starts a reply, its following lines are indented by
// two spaces, and while a turn runs the footer says "esc to interrupt". This turns that part of the screen back into
// text for a live preview; the finished message from the transcript replaces it. It is a preview: only what is on the
// screen (the tail of a long reply), re-joined from the terminal's line wrapping.
const RULE = /^[─━]{20,}/;
const SPINNER = /^\S\s+\S+…/;              // "✻ Sautéing… (12s · ↓ 1.2k tokens)"
const RIGHT_NOTE = /^\s{30,}\S|^\s{12,}\S.* · /;   // right-aligned status such as "◐ medium · /effort", or a centred hint "… · …"
// A collapsed tool call: "⏺ Running 1 shell command…", "  Ran 2 shell commands", "⏺ Reading 3 files… (ctrl+o to expand)".
// Its bullet BLINKS while the tool runs, so the same line is seen with "⏺ " and with two spaces. Read naively, that
// made the preview flip between "a new reply that says Running 1 shell command…" and "the previous reply plus that
// line" twice a second, and the page re-typed the whole previous reply on every flip.
// The shape is "<Verb> [for] <count> <noun>": the count comes right after the verb, which a sentence such as
// "Running the migration took 3 minutes" does not have.
const TOOL_LINE = /^(?:⏺ |  )[A-Z][a-z]*(?:ing|ed|an|ead|ote|ound|ent|ew|un)\s+(?:for\s+)?\d+\s+[a-z]/;
const wide = (ch: string) => /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch);
const width = (s: string) => [...s].reduce((n, c) => n + (wide(c) ? 2 : 1), 0);

// The TUI draws a Markdown table as a box (┌─┬─┐ │ a │ b │ ├─┼─┤ … └─┴─┘), with long cells wrapped over several
// "│" lines between two rules. Turn that back into a Markdown table, so the preview shows a table like the finished
// message does — instead of box characters glued into one paragraph by the un-wrapping below.
const TABLE_LINE = /^\s*[┌├└│]/;
function boxTable(run: string[]): string[] {
  const rows: string[][] = []; let cur: string[] | null = null;
  for (const raw of run) {
    const line = raw.trim();
    if (!line.startsWith("│")) { if (cur) rows.push(cur); cur = null; continue; }     // a rule: the row above is complete
    const cells = line.split("│").slice(1); if (line.endsWith("│")) cells.pop();
    if (!cur) { cur = cells.map((c) => c.trim()); continue; }
    cells.forEach((c, i) => {                                                         // a wrapped cell continues
      const add = c.trim(); if (!add) return; const had = cur![i] || "";
      cur![i] = !had ? add : had + (wide(had.slice(-1)) || wide(add[0]) ? "" : " ") + add;
    });
  }
  if (cur) rows.push(cur);
  if (!rows.length) return [];
  const n = Math.max(...rows.map((r) => r.length));
  const row = (r: string[]) => "| " + Array.from({ length: n }, (_, i) => (r[i] || "").replace(/\|/g, "\\|")).join(" | ") + " |";
  return ["", row(rows[0]), "|" + " --- |".repeat(n), ...rows.slice(1).map(row), ""];
}

export function liveText(lines: string[], cols: number): { text: string; partial: boolean; settled?: boolean } | null {
  const L = lines.map((l) => l.replace(/\s+$/, ""));
  if (!L.slice(-4).some((l) => l.includes("esc to interrupt"))) return null;   // no turn in progress
  // The input box: a rule, the "❯" line(s), a rule. Everything above its upper rule is conversation.
  let box = -1;
  for (let i = L.length - 1; i > 0; i--) if (/^\s*❯/.test(L[i]) && RULE.test(L[i - 1])) { box = i - 1; break; }
  if (box < 0) return null;
  let end = box;                                                               // exclusive
  while (end > 0 && (!L[end - 1] || RIGHT_NOTE.test(L[end - 1]) || SPINNER.test(L[end - 1]))) end--;
  // A tool that is running sits under the text as a block of its own, after a blank line:
  //     ⏺ Running 1 shell command…            (the bullet blinks: "⏺ " / "  ")
  //       ⎿  $ sleep 14 (7s)                   (appears a moment later)
  //          (ctrl+b to run in background)
  // Claude Code (2.1.35x) writes the text above it to the transcript only when the tool has finished, so the text is
  // still the preview — and it must not depend on the blink or on whether the "⎿" line is there yet: read with those
  // in mind, it vanished and came back several times a second for as long as the tool ran. Peel the tool block off;
  // what is above it is complete ("settled").
  let peeled = false;
  { let k = end - 1; while (k > 0 && (/^\s+⎿/.test(L[k]) || /^ {4,}\S/.test(L[k]))) k--;
    if (k > 0 && TOOL_LINE.test(L[k]) && !L[k - 1]) { end = k; while (end > 0 && !L[end - 1]) end--; peeled = true; } }
  // Start of the last block: a line beginning at column 0 ("⏺ reply", "⏺ Tool(…)", "❯ prompt", banner …).
  let start = -1;
  // The bullet in front of a running tool's line blinks ("⏺ Running 1 shell command…" / "  Running 1 shell command…").
  // Directly under the text it belongs to (Claude Code 2.1.35x leaves no blank line there) it is not the start of a
  // block of its own — read as one, the text above vanished from the preview on every blink and came back on the next.
  const underText = (i: number) => i > 0 && !!L[i - 1] && L[i].startsWith("⏺ ") && TOOL_LINE.test(L[i]);
  for (let i = end - 1; i >= 0; i--) if (L[i] && !L[i].startsWith(" ") && !underText(i)) { start = i; break; }
  // A tool line under the text (after a blank line, or as a block of its own): the text above is a finished message —
  // the transcript has it — and what runs now is a tool. Nothing to preview.
  const partial = start < 0;                                                   // its first line has scrolled off the top
  const block = L.slice(partial ? 0 : start, end);
  if (!block.length) return null;
  // A tool under the text ("  Running 1 shell command · 6s…" / "  ⎿  $ cmd (7s · 4 lines)"): the tool's lines are not
  // reply text — glued to its end they made the preview flicker. The text above them is complete ("settled"): it is
  // still handed out, because the transcript gets it only once the tool call has been written too, a few seconds
  // later; the page shows it unless it already has that message.
  const toolAt = block.findIndex((l, k) => /^\s+⎿/.test(l) || (k > 0 && TOOL_LINE.test(l) && (k === block.length - 1 || /^\s+⎿/.test(block[k + 1] || ""))));
  let settled = peeled;
  if (peeled && TOOL_LINE.test(block[0])) return null;                         // another tool call above it, not prose
  if (toolAt >= 0) {
    if (toolAt <= 1 && (partial || TOOL_LINE.test(block[0]) || /^\s+⎿/.test(block[toolAt]) && toolAt === 0)) return null;   // the block IS a tool call
    const cut = /^\s+⎿/.test(block[toolAt]) && toolAt > 0 && TOOL_LINE.test(block[toolAt - 1]) ? toolAt - 1 : toolAt;
    if (cut < 1) return null;
    block.length = cut; settled = true;
    while (block.length && !block[block.length - 1].trim()) block.pop();
    if (!block.length) return null;
  }
  if (!partial) {
    if (!block[0].startsWith("⏺ ")) return null;                               // a prompt echo, the banner …: nothing being written yet
    if (/^⏺ [\w.:-]+\(/.test(block[0]) || /^\s+⎿/.test(block[1] || "")) return null; // a tool call, not prose
    block[0] = "  " + block[0].slice(2);
  } else if (block.some((l) => /^\s+⎿/.test(l))) return null;
  // Undo the terminal's wrapping: a line that fills the width continues on the next one.
  const out: string[] = []; let cur = "", prevFull = false;
  for (let bi = 0; bi < block.length; bi++) {
    const raw = block[bi];
    if (TABLE_LINE.test(raw)) {                                                // a drawn table: rebuild it, never re-join it
      let bj = bi; while (bj + 1 < block.length && TABLE_LINE.test(block[bj + 1])) bj++;
      if (cur) out.push(cur); cur = ""; prevFull = false;
      out.push(...boxTable(block.slice(bi, bj + 1))); bi = bj; continue;
    }
    const line = raw.startsWith("  ") ? raw.slice(2) : raw;
    if (!line.trim()) { if (cur) out.push(cur); out.push(""); cur = ""; prevFull = false; continue; }
    if (cur && prevFull) {
      const add = line.replace(/^\s+/, ""); const a = cur.slice(-1), b = add[0] || "";
      cur += (wide(a) || wide(b) || /[\s\-/]/.test(a) ? "" : " ") + add;
    } else { if (cur) out.push(cur); cur = line; }
    prevFull = width(raw) >= cols - 10;
  }
  if (cur) out.push(cur);
  const text = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return text ? { text: text.slice(-8000), partial, ...(settled ? { settled } : {}) } : null;
}

// A long reply scrolls: the screen then holds only its tail (`partial`). The tail overlaps what was seen before, so the
// text is kept from its beginning and only the new part is added. The first visible line may be cut in the middle of
// a wrapped paragraph and re-joined differently than before, so the overlap is searched from the start of each of the
// first few lines, not only from the very first character. When no overlap is found the earlier text is kept as it is
// (the next screen usually fits again) — unless the screen shows something unrelated, which is a new reply.
export function liveMerge(prev: string, live: { text: string; partial: boolean }): string {
  if (!live.partial || !prev) return live.text;
  let t = live.text; let pos = 0;
  // The screen starts inside a table: its first visible row was made the header (a rule follows it). In the text seen
  // so far that row is an ordinary row — drop the made-up rule; a row cut in half by the top edge is dropped too.
  if (t.startsWith("|")) {
    const ls = t.split("\n");
    if (ls.length > 1 && /^\|(?: --- \|)+$/.test(ls[1])) {
      const at = prev.lastIndexOf(ls[0]);
      if (at < 0) t = ls.slice(2).join("\n");
      else if (!prev.startsWith("\n| ---", at + ls[0].length)) { ls.splice(1, 1); t = ls.join("\n"); }
    }
    if (!t) return prev;
  }
  for (let k = 0; k < 6 && pos < t.length; k++) {
    const nl = t.indexOf("\n", pos);
    const head = (nl < 0 ? t.slice(pos) : t.slice(pos, nl)).slice(0, 40);      // within one line: a line break may sit elsewhere in `prev`
    if (head.trim().length >= 12 && !head.startsWith("| ---")) {
      const at = prev.lastIndexOf(head);
      if (at >= 0) return prev.slice(0, at) + t.slice(pos);
    }
    if (nl < 0) break; pos = nl + 1;
  }
  if (prev.endsWith(t)) return prev;
  const mid = t.slice(Math.floor(t.length / 2), Math.floor(t.length / 2) + 24);
  return mid.trim().length >= 12 && prev.includes(mid) ? prev : t;
}

// A shell command running in the foreground. The TUI does not show its output while it runs (it is collapsed), only
//   ⏺ Running 1 shell command · 6s…
//     ⎿  $ <command> (7s · 4 lines)
// so that is what can be told: for how long it has been running and how many lines it has printed so far.
export function liveTool(lines: string[]): { secs: string; lines: number | null } | null {
  const L = lines.map((l) => l.replace(/\s+$/, ""));
  if (!L.slice(-4).some((l) => l.includes("esc to interrupt"))) return null;
  let at = -1;
  for (let i = L.length - 1; i >= 0 && i >= L.length - 40; i--) if (/^(?:⏺ |  )Running \d+ shell commands?\b/.test(L[i])) { at = i; break; }
  if (at < 0) return null;
  for (let i = at + 1; i < L.length && !RULE.test(L[i]); i++) if (L[i] && !L[i].startsWith(" ") && !SPINNER.test(L[i])) return null;   // something newer below it (above the input box): that run is over
  const tail = L.slice(at, at + 8).join(" ");
  const m = tail.match(/\((\d+(?:m \d+)?s) · (\d+) lines?/) || tail.match(/\((\d+(?:m \d+)?s)\)/) || L[at].match(/· (\d+(?:m \d+)?s)…/);
  return m ? { secs: m[1], lines: m[2] ? +m[2] : null } : null;
}
