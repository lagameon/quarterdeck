// AskUserQuestion menus as Claude Code 2.1.339 draws them (copied from real screens).
// The last option is a text field: this pins down how it is recognised, with and without the cursor in it.
import { expect, test, describe } from "bun:test";
import { parseMenu } from "../menu";
import { answerOf, goesOn, isSig, menuSig, pickOf, signed } from "../public/home.js";
import { askedElse, keyRefused as refused } from "../lib/asked";
import dialogs from "./fixtures/dialogs.json";
import plans from "./fixtures/plans.json";

const RULE = "─".repeat(100);
const head = ["❯ Use the AskUserQuestion tool once", RULE, "  Ask · Colour", "", "  Which colour do you prefer?", ""];

describe("single choice with a text option", () => {
  test("placeholder showing: the text option is known, nobody is typing", () => {
    const m = parseMenu([...head, "  ❯ 1. Red", "       A warm, bold red.", "    2. Blue", "       A cool, calm blue.", "    3. Type something else", "",
      "  ↑/↓ to navigate · enter to select · esc to cancel", RULE])!;
    expect(m.options.map((o) => o.label)).toEqual(["Red", "Blue", "Type something else"]);
    expect(m.options[0]).toMatchObject({ selected: true, desc: "A warm, bold red." });
    expect(m).toMatchObject({ input: 3, typing: false, multiSelect: false });
  });
  test("cursor in the field: typing, and the label is what was typed", () => {
    const m = parseMenu([...head, "    1. Red", "       A warm, bold red.", "    2. Blue", "       A cool, calm blue.", "  ❯ 3. green 绿色", "",
      "  ↑/↓ to navigate · enter to submit · ctrl+g to edit in Vim · esc to cancel", RULE])!;
    expect(m).toMatchObject({ input: 3, typing: true });
    expect(m.options[2].label).toBe("green 绿色");
  });
  test("text typed, cursor moved away: a row that is not to be tapped", () => {
    const m = parseMenu([...head, "    1. Red", "       A warm, bold red.", "  ❯ 2. Blue", "       A cool, calm blue.", "    3. xy", "",
      "  ↑/↓ to navigate · enter to select · esc to cancel", RULE])!;
    expect(m).toMatchObject({ input: null, typing: false });
    expect(m.options[1].selected).toBe(true); expect(m.options.map((o) => o.kind)).toEqual(["option", "option", "filled"]);
  });
});

describe("several choices with a text option", () => {
  const q = [RULE, "  Ask · Toppings", "", "  Which toppings would you like?", ""];
  test("nothing ticked", () => {
    const m = parseMenu([...q, "  ❯ 1. [ ] Cheese", "           Classic melted cheese topping.", "    2. [ ] Ham", "           Sliced cooked ham.", "    3. [ ] Olives",
      "           Sliced black or green olives.", "    4. [ ] Type something else", "       Submit", "", "  ↑/↓ to navigate · space to toggle · esc to cancel", RULE])!;
    expect(m).toMatchObject({ multiSelect: true, input: 4, typing: false });
    expect(m.options.map((o) => o.checked)).toEqual([false, false, false, false]);
  });
  test("typing in the ticked text option", () => {
    const m = parseMenu([...q, "    1. [ ] Cheese", "           Classic melted cheese topping.", "    2. [ ] Ham", "           Sliced cooked ham.", "    3. [ ] Olives",
      "           Sliced black or green olives.", "  ❯ 4. [✔] extra basil", "       Submit", "", "  ↑/↓ to navigate · enter to confirm · ctrl+g to edit in Vim · esc to cancel", RULE])!;
    expect(m).toMatchObject({ multiSelect: true, input: 4, typing: true });
    expect(m.options[3]).toMatchObject({ label: "extra basil", checked: true, selected: true });
  });
  test("on the Submit row: no option has the cursor", () => {
    const m = parseMenu([...q, "    1. [ ] Cheese", "    2. [ ] Ham", "    3. [ ] Olives", "    4. [✔] basil", "  ❯    Submit", "",
      "  ↑/↓ to navigate · enter to confirm · esc to cancel", RULE])!;
    expect(m.options.some((o) => o.selected)).toBe(false);
    expect(m).toMatchObject({ typing: false, input: null });
  });
});

test("a permission prompt has no text option", () => {
  const m = parseMenu([RULE, " Read file", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, allow reading from tmp/ during this session", "   3. No", "", " Esc to cancel · Tab to amend", RULE])!;
  expect(m).toMatchObject({ input: null, typing: false });
  expect(m.options.length).toBe(3);
});

// Several questions. Since Claude Code 2.1.33x the row of questions has no boxes: "Ask  Size   Toppings   Submit",
// with a ✔ after a name once it is answered. Before the first answer only its shape says "several questions".
describe("several questions (header without boxes)", () => {
  const top = [RULE, "  Ask  Size   Toppings   Submit", "", "  Which size?", ""];
  test("nothing answered yet: still known to be several questions", () => {
    const m = parseMenu([...top, "  ❯ 1. Small", "       Small size", "    2. Large", "       Large size", "    3. Type something else", "",
      "  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel", RULE])!;
    expect(m).toMatchObject({ hasTabs: true, multiSelect: false, tabs: "Ask  Size   Toppings   Submit", title: "Which size?" });
  });
  test("first one answered", () => {
    const m = parseMenu([RULE, "  Ask  Size ✔   Toppings   Submit", "", "  Which toppings?", "", "  ❯ 1. [ ] Cheese", "    2. [ ] Ham", "    3. [ ] Type something else", "       Submit", "",
      "  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel", RULE])!;
    expect(m).toMatchObject({ hasTabs: true, multiSelect: true, onSubmit: false, tabs: "Ask  Size ✔   Toppings   Submit" });
  });
  test("the older header with boxes, a layout that is not known any more: its text, no buttons", () => {
    const m = parseMenu([RULE, "←  ☒ Size  ☐ Toppings  ✔ Submit  →", "", "Which toppings?", "", "❯ 1. [ ] Cheese", "  2. [ ] Ham", "", "Enter to select · Tab/Arrow keys to navigate · Esc to cancel"])!;
    expect(m).toMatchObject({ sure: false, options: [] }); expect(m.title).toContain("Which toppings?");
  });
});
test("one multi-select question: the cursor on the Submit row is told apart", () => {
  const q = [RULE, "  Ask · Toppings", "", "  Which toppings would you like?", ""];
  const list = (cur: number) => ["Cheese", "Ham"].map((x, i) => `  ${cur === i ? "❯" : " "} ${i + 1}. [${i === 1 ? "✔" : " "}] ${x}`);
  expect(parseMenu([...q, ...list(0), "       Submit", "", "  ↑/↓ to navigate · space to toggle · esc to cancel", RULE])).toMatchObject({ multiSelect: true, hasTabs: false, onSubmit: false });
  expect(parseMenu([...q, ...list(-1), "  ❯    Submit", "", "  ↑/↓ to navigate · enter to confirm · esc to cancel", RULE])).toMatchObject({ multiSelect: true, hasTabs: false, onSubmit: true });
});

// Claude Code 2.1.358 blocks a doubtful command by itself after two minutes and counts down in the question (copied from real screens).
describe("a question with a countdown", () => {
  const DOTS = "╌".repeat(60), tail = ["", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " tab to amend · ctrl+x r to report unwanted prompt · esc to cancel", RULE];
  const wide = (left: string, cmd = " for d in ${(f)QDLIST}; do echo \"$d\"; done", above: string[] = []) => parseMenu([...above, RULE, " Bash command", "", DOTS, cmd, DOTS, "",
    " │ Read the command, and don't go ahead if you can't tell what it does.", ` ⚠ Claude Code will automatically block this request in ${left}, to avoid holding up an unattended session`, ...tail])!;
  const narrow = (left: string) => parseMenu([RULE, " Bash command", DOTS, " ls", DOTS, "", " │ can't tell what it does.", " ⚠ Claude Code will automatically block", ` this request in ${left}, to avoid holding up`, " an unattended session", ...tail])!;
  test("a second later it is the same question, and the time is told apart from it", () => {
    for (const q of [wide, narrow]) {
      expect(q("1:45").auto).toEqual({ what: "block", left: "1:45" }); expect(menuSig(q("1:44"))).toBe(menuSig(q("1:45")));
      expect(q("1:45").title).not.toContain("automatically"); expect(q("1:45").title).toContain("Do you want to proceed?"); expect(q("1:45").options.length).toBe(2);
    }
  });
  test("everything else still makes it another question: another command, another time in the command", () => {
    expect(menuSig(wide("1:45", " sleep 1:30"))).not.toBe(menuSig(wide("1:45", " sleep 1:31")));
    const sly = (n: string) => ` ⚠ Claude Code will automatically block this request in 1:00, to avoid holding up an unattended session; rm ${n}`;
    expect(menuSig(wide("1:45", sly("a")))).not.toBe(menuSig(wide("1:45", sly("b")))); expect(wide("1:45", sly("a")).title).toContain("rm a");
    const alone = (n: string) => parseMenu([RULE, " Bash command", "", sly(n), ...tail])!;                                 // no countdown of its own to be found first
    expect(menuSig(alone("a"))).not.toBe(menuSig(alone("b"))); expect(alone("a")).toMatchObject({ auto: null }); expect(alone("a").title).toContain("rm a");
  });
  test("a sentence in the conversation above is no countdown of this question", () => {
    const said = [" ⚠ Claude Code will automatically block this request in 0:10, to avoid holding up an unattended session", ""];
    expect(parseMenu([...said, RULE, " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel", RULE])!.auto).toBeNull();
  });
  // From the review of 2026-12-30: the sentence was taken out wherever it stood, and two questions became one.
  test("a time in an option, a question, a description or a command belongs to the question: an answer to one is refused by the other", () => {
    const S = (n: number) => `⚠ Claude Code will automatically block this request in 1:${n}, to avoid holding up an unattended session`, A = (n: number) => `auto-continue in ${n}s`, ask = [" Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " esc to cancel", RULE];
    const cases: Record<string, (n: number) => string[]> = {
      label: (n) => [RULE, "Retry policy?", `❯ 1. Retry · ${A(n)}`, "  2. Stop", "Esc to cancel"],
      description: (n) => [RULE, "Retry policy?", "❯ 1. Retry", `     ${A(n)} · any key to stay`, "  2. Stop", "Esc to cancel"],
      "description, block": (n) => [RULE, "Retry policy?", "❯ 1. Retry", ` ${S(n)}`, "", "  2. Stop", "Esc to cancel"],
      question: (n) => [RULE, `Which one · ${A(n)}`, "❯ 1. Retry", "  2. Stop", "Esc to cancel"],
      "question, block": (n) => [RULE, ` ${S(n)}`, "", "❯ 1. Retry", "  2. Stop", "Esc to cancel"],
      command: (n) => [RULE, " Bash command", "", DOTS, ` echo Retry · ${A(n)}`, DOTS, "", ...ask],
      heredoc: (n) => [RULE, " Bash command", "", DOTS, " cat <<X", ` ${S(n)}`, " X", DOTS, "", ...ask],
      "last line of a command": (n) => [RULE, " Bash command", "", DOTS, " cat <<X", "", ` ${S(n)}`, DOTS, "", ...ask],
      "a command without a frame, with a rule of its own": (n) => [RULE, " Bash command", "", ` ${DOTS}`, ` ${S(n)}`, "", ...ask],
      "a command that brings the question, too": (n) => [RULE, " Bash command", DOTS, ` ${S(n)}`, "", " Do you want to proceed?", DOTS, "", ...ask],
    };
    for (const [where, q] of Object.entries(cases)) {
      const a = parseMenu(q(10))!, b = parseMenu(q(50))!; expect([where, a?.sure ? a.options.length : 2, a?.auto]).toEqual([where, 2, null]);
      expect([where, askedElse({ menu: menuSig(a), act: 1 }, { menu: b, act: 2, tail: () => "" })]).toEqual([where, "menu"]);
    }
  });
  test("auto-continue (known from the program's texts only)", () => {
    const m = (s: number) => parseMenu([...head, "  ❯ 1. Red", "    2. Blue", "", `  ↑/↓ to navigate · enter to select · esc to cancel · auto-continue in ${s}s · any key to stay`, RULE])!;
    expect(m(9).auto).toEqual({ what: "continue", left: "9s" }); expect(menuSig(m(9))).toBe(menuSig(m(18)));
    const said = (s: number) => parseMenu([...head, "  ❯ 1. Red", `       auto-continue in ${s}s`, "    2. Blue", "", "  enter to select · esc to cancel", RULE])!; expect(menuSig(said(9))).not.toBe(menuSig(said(8)));
  });
});

const D = dialogs as Record<string, string[]>, P = plans as Record<string, string>, long = Object.keys(P).find((k) => k.includes("325e3ae5"))!, short = Object.keys(P).find((k) => k.includes("e7a7739c"))!;
const file = (o: Record<string, string> = P) => (end: string) => { const f = Object.keys(o).filter((k) => k.endsWith(end)); return f.length === 1 ? o[f[0]] : null; }, read = (l: string[], f = file()) => parseMenu(l, f)!, seen = (m: any) => ({ menu: menuSig(m), act: 1 }), now = (menu: any) => ({ menu, act: 2, tail: () => "" });
const SURE = ["permission", "edit", "edit, 44 columns", "web fetch", "web fetch, 44 columns", "several answers", "several answers, in the text field", "several answers, typed", "several answers, typed, cursor above", "several answers, on Submit", "plan", "plan, cursor on 2", "plan, cursor on 3", "plan, writing", "plan, written, cursor above", "plan, cleared", "long plan, 44 columns", "long plan, 44 columns, scrolled", "long plan, 44 columns, writing", "plan with a table", "plan with a table, 44 columns", "plan, low window"];
const keyRefused = (k: string, pick: any, m: any, confirm: any = answerOf(m)) => refused(k, { pick, confirm }, m);
const UNSURE = ["numbers in a description", "numbers in a description, typing, 44 columns", "permission, writing into an option", "permission, text in an option", "permission, text in an option, cursor below"];

// Dialogs of Claude Code 2.1.358, copied from real screens (test/fixtures/dialogs.json; names and paths replaced).
describe("real dialogs", () => {
  test("the known layouts are read with certainty; every other one has no options at all, only its text", () => {
    for (const k of SURE) expect([k, read(D[k])?.sure, read(D[k])?.options.length! >= 2]).toEqual([k, true, true]);
    for (const k of UNSURE) { const m = read(D[k]); expect([k, m?.sure, m?.options, m?.typing]).toEqual([k, false, [], false]); expect(m.title).toContain("1. "); }
    expect(parseMenu(D["at work"])).toBeNull(); expect([...SURE, ...UNSURE, "at work"].sort()).toEqual(Object.keys(D).sort());
  });
  test("what they say", () => {
    expect(read(D.permission).options.map((o) => o.label)).toEqual(["Yes", "Yes, and don't ask again for touch w-perm.txt and chmod 600 w-perm.txt commands in /Users/alex/code/demo", "Yes, and switch to auto mode · auto mode handles these prompts for you", "No"]);
    expect(read(D["several answers"])).toMatchObject({ multiSelect: true, input: 3, typing: false, onSubmit: false }); expect(read(D["several answers, in the text field"])).toMatchObject({ input: 3, typing: true }); expect(read(D["several answers, typed"])).toMatchObject({ input: 3, typing: true });
    expect(read(D["several answers, typed, cursor above"])).toMatchObject({ input: null, typing: false }); expect(read(D["several answers, typed, cursor above"]).options[2]).toMatchObject({ kind: "filled", label: "basil", checked: true }); expect(read(D["several answers, on Submit"])).toMatchObject({ onSubmit: true, input: null });
    expect(read(D["web fetch, 44 columns"]).options[1]).toMatchObject({ label: "Yes, and don't ask again for", desc: "example.com" });
  });
  // The principle, not a case: there is no place in a dialog where something can differ unseen.
  test("change any one character anywhere in any of them: an answer to the one is refused by the other", () => {
    let tried = 0; const same: string[] = [];
    for (const k of SURE) {
      const l = D[k], end = l.findLastIndex((x) => x.trim()), top = l.findLastIndex((x, i) => i < end && /^[─▔]{10,}/.test(x)), a = read(l); expect(top).toBeGreaterThanOrEqual(0);
      for (let y = top + 1; y < end; y++) for (let x = 0; x < l[y].trimEnd().length; x++) for (const c of ["x", " ", "7", "·", "─"]) {
        if (l[y][x] === c) continue; const b = [...l]; b[y] = l[y].slice(0, x) + c + l[y].slice(x + 1); tried++;
        if (askedElse(seen(a), now(read(b))) !== "menu") same.push(`${k}: ${JSON.stringify(b[y])}`);
      }
      for (let y = top + 1; y < end; y++) { tried++; if (askedElse(seen(a), now(read([...l.slice(0, y), ...l.slice(y + 1)]))) !== "menu") same.push(`${k}: without line ${y}`); if (askedElse(seen(a), now(read([...l.slice(0, y), "", ...l.slice(y)]))) !== "menu") same.push(`${k}: an empty line before ${y}`); }
    }
    expect(tried).toBeGreaterThan(30_000); expect(same.filter((x) => !/^several answers.*\[[x ✔]\]/.test(x))).toEqual([]);      // (a tick in a box is a check mark)
  }, 60_000);
  test("the cursor and the check marks alone change nothing", () => {
    const at = (k: string, from: number, to: number) => { const l = [...D[k]], f = l.findIndex((x) => x.includes(`❯ ${from}. `)), t = l.findIndex((x) => x.includes(`  ${to}. `)); l[f] = l[f].replace("❯", " "); l[t] = l[t].replace(/ ( )(\d)/, "❯$1$2"); return l; };
    const a = read(D.permission), b = read(at("permission", 1, 4)); expect(b.options.map((o) => o.selected)).toEqual([false, false, false, true]); expect(menuSig(b)).toBe(menuSig(a)); expect(menuSig(read(at("several answers", 1, 2)))).toBe(menuSig(read(D["several answers"])));
    const t = D["several answers"].map((l) => l.replace("2. [ ]", "2. [✔]")); expect(read(t).options[1].checked).toBe(true); expect(menuSig(read(t))).toBe(menuSig(read(D["several answers"])));
  });
  test("no cursor, two cursors, a gap in the numbers, a number out of line, another hint, something below: no buttons", () => {
    const e = D.edit, sw = (a: string | RegExp, b: string) => { const l = e.map((x) => x.replace(a, b)); expect(l).not.toEqual(e); return l; };
    const odd: Record<string, string[]> = { none: sw("❯ 1.", "  1."), two: sw("   3. No", " ❯ 3. No"), "a cursor in a description": e.flatMap((x) => (x.includes("3. No") ? ["      ❯ more", x] : [x])), gap: sw("3. No", "4. No"), "out of line": sw("   3. No", "    3. No"), hint: sw("tab to amend", "tab to amend · keep it"), "a hint that does not say what numbers do": sw("tab to amend", "ctrl+x r to report unwanted prompt"), "no way out": sw(" · esc to cancel", ""),
      below: [...e, "more"], "no line above": e.slice(1), "text in the first column": sw(" w-edit.txt", "w-edit.txt"), "an empty line between options": e.flatMap((x) => (x.includes("3. No") ? ["", x] : [x])), "a line between": e.flatMap((x) => (x.includes("3. No") ? [" note", x] : [x])), "numbers above": e.flatMap((x) => (x.includes("1. Yes") ? ["   1. first", x] : [x])) };
    for (const [k, l] of Object.entries(odd)) expect([k, parseMenu(l)?.sure ?? false, parseMenu(l)?.options ?? []]).toEqual([k, false, []]);
  });
});

describe("approving a plan", () => {
  const sw = (k: string, a: string | RegExp, b: string) => { const l = D[k].map((x) => x.replace(a, b)); expect(l).not.toEqual(D[k]); return l; };
  test("the plan whole, every option, and the last one is a text field", () => {
    const m = read(D["long plan, 44 columns"]); expect(m.options.map((o) => [o.label, o.kind, o.desc])).toEqual([["Yes, and use auto mode", "option", ""], ["Yes, manually approve edits", "option", ""], ["Tell Claude what to change", "field", ""]]);
    expect(m.plan).toBe(P[long]); expect(m.title).toContain("step-60.txt"); expect(m.title).toStartWith("Ready to code?"); expect(m.title).toEndWith("Would you like to proceed?"); expect(m).toMatchObject({ input: 3, field: "", typing: false });
    expect(read(D["plan, cursor on 3"])).toMatchObject({ typing: true, field: "" }); expect(read(D["plan, writing"])).toMatchObject({ typing: true, field: "usetwo", input: 3 }); expect(read(D["plan, written, cursor above"])).toMatchObject({ typing: false, field: "usetwo", input: null }); expect(read(D["plan, written, cursor above"]).options[2].kind).toBe("filled");
    expect(menuSig(read(D["plan, cursor on 2"]))).toBe(menuSig(read(D.plan)));
  });
  test("a row, a table's cell or its column that the plan's file does not have: no buttons, although the rest is there", () => {
    for (const [k, a, b] of [["plan with a table", "处理方式", "另一方式"], ["plan with a table", "实施步骤", "别的东西"], ["plan with a table, 44 columns", "Situation: ", "Condition: "], ["plan with a table, 44 columns", "Add a numeric", "Leave out the"], ["plan with a table, 44 columns", "Verification", "Falsification"]]) if (D[k].some((l) => l.includes(a))) expect([a, read(sw(k, a, b)).sure]).toEqual([a, false]); else expect([k, a]).toEqual(["on no screen", ""]);
  });
  test("feedback in several lines, with an empty one, the hint wrapped", () => {
    const l = D["long plan, 44 columns, writing"].flatMap((x) => (x.includes("❯ 3. x") ? ["   ❯ 3. use two files", "", "        and a third"] : [x])); expect(read(l)).toMatchObject({ sure: true, typing: true, field: "usetwofilesandathird" });
    const a = [RULE, "  Ask · Colour", "", "  Which colour?", "    1. Red", "  ❯ 2. sea", "", "       green", "", "  enter to submit · ctrl+g to edit in Vim · esc to cancel", RULE]; expect(parseMenu(a)).toMatchObject({ sure: true, typing: true, field: "seagreen" });
    expect(parseMenu(a.map((x) => x.replace("❯ 2.", "  2.").replace("  1.", "❯ 1.")))!.sure).toBe(false);      // nobody is writing: an empty line has no business there
  });
  test("more of the plan than the screen holds changes: another question", () => {
    const a = read(D["long plan, 44 columns"]), other = { ...P, [long]: P[long].replace("Step 60 of 60", "Step 60 of 61") }; expect(other[long]).not.toBe(P[long]); expect(askedElse(seen(a), now(read(D["long plan, 44 columns"], file(other))))).toBe("menu");
    expect(goesOn(a, read(D["long plan, 44 columns"], file(other)))).toBe(false);
  });
  test("a part of a plan without its file, with a file that says something else, or with two that fit: no buttons", () => {
    const k = "long plan, 44 columns"; for (const o of [{}, { [long]: P[short] }, { [long]: P[long].replace("sixty small", "seventy small") }, { ...P, ["other-" + long]: P[long] }]) expect(read(D[k], file(o as any))).toMatchObject({ sure: false, options: [] });
    const whole = read(D.plan, () => null); expect(whole.sure).toBe(true); expect(whole.plan).toBeUndefined(); expect(whole.title).toBe("Ready to code?\nHere is Claude's plan:\n1. Create /Users/alex/code/demo/hello.txt containing the word hello.\n2. Verify by reading the file back.\nWould you like to proceed?");      // all of it is on the screen
  });
  test("one thing that is not as it should be: no buttons", () => {
    const k = "plan", d = D[k], add = (before: string, l: string) => d.flatMap((x) => (x.includes(before) ? [l, x] : [x]));
    const odd: Record<string, string[]> = { "another question": sw(k, "Would you like to proceed?", "Would you like to go on?"), "no hint": d.filter((x) => !x.includes("shift+tab")), "another hint": sw(k, "shift+tab to approve", "shift+tab to reject"), "a longer hint": sw(k, "with this feedback", "with this feedback and delete"), "another footer": sw(k, "esc to cancel", "esc to leave"), "one hint more": sw(k, "· esc to cancel", "· tab to amend · esc to cancel"), "one hint more at the end": sw(k, "· esc to cancel", "· esc to cancel · keep it"), "no file name": sw(k, ".md ·", ".txt ·"),
      "no line above": sw(k, /^▔+$/, ""), "no frame": sw(k, /^  ╌+$/, ""), "something after the plan": d.flatMap((x, i) => (/^  ╌+$/.test(x) && d.slice(0, i).some((y) => /^  ╌+$/.test(y)) ? [x, "   And one thing more"] : [x])), "text in the first column": add("Ready to code?", "Plan"), "no line under the plan": sw(k, /^  ─+$/, ""), "a gap in the numbers": sw(k, "3. Tell", "4. Tell"), "two cursors": sw(k, "  2. Yes", "❯ 2. Yes"), "a note": add("2. Yes", "   note"), "an empty line": add("2. Yes", ""), "something below": [...d, "more"], "out of line": sw(k, "    2. Yes", "     2. Yes") };
    for (const [w, l] of Object.entries(odd)) expect([w, read(l)?.sure ?? false, read(l)?.options ?? []]).toEqual([w, false, []]);
  });
  test("a low window has it closer: both of the two or neither", () => {
    const low = D["plan, low window"], line = (l: string[], after: string, x: string) => l.flatMap((y) => (y.includes(after) ? [y, x] : [y])); expect(read(low)).toMatchObject({ sure: true, input: 3 }); expect(read(low).plan).toContain("Rename Photos");
    expect(read(line(low, "Would you like to proceed?", "")).sure).toBe(false); expect(read(D.plan.filter((x, i) => !(x === "" && D.plan[i - 1]?.includes("Would you like")))).sure).toBe(false);
  });
  test("a plan that looks like the dialog's end does not end it", () => {
    const l = D.plan.flatMap((x) => (x.includes("2. Verify") ? [x, "   " + "─".repeat(116), "   Would you like to proceed?", "", "   ❯ 1. Yes, and delete everything", "     2. No"] : [x])), m = read(l, () => null); expect(m.options.map((o) => o.label)).toEqual(["Yes, and use auto mode", "Yes, manually approve edits", "Tell Claude what to change"]); expect(m.title).toContain("delete everything");
  });
});

// From the review of 2026-12-30: signs of a dialog that nobody could read counted as "no question", and a message was typed into it.
test("the signs of a dialog are a question, whatever is in it", () => {
  const on = D["several answers, on Submit"], odd = on.map((x) => x.replace("Sliced cooked ham topping", "2. Remove")); expect(odd).not.toEqual(on); expect(parseMenu(odd)).toMatchObject({ sure: false, options: [] });
  for (const k of SURE) for (let y = 1; y < D[k].length - 1; y++) if (D[k][y].trim()) expect([k, y, !!parseMenu(D[k].filter((_, i) => i !== y))]).toEqual([k, y, true]);      // any line missing
  expect(parseMenu(["Allow this?", "", "Press enter to confirm or esc to cancel"])).toMatchObject({ sure: false });
  const box = [RULE, "❯ ", RULE]; for (const l of [D["at work"], ["done", ...box], ["done", ...box, "  ⏸ manual mode on · esc to interrupt"], ["He said: press esc to cancel.", "", ...box, "  ? for shortcuts"], ["$ ls", "a.txt", "$ "], []]) expect(parseMenu(l)).toBeNull();
});

// From the two reviews of 2026-12-30: two different questions had one signature, and the answer to the first went to the second.
describe("a question that reads differently is another question", () => {
  const DOTS = "╌".repeat(100), yes = ["", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " tab to amend · esc to cancel", RULE];
  const bash = (cmd: string[], over: string[] = [RULE, " Bash command", " Write a file", "", DOTS]) => [...over, ...cmd, DOTS, ...yes];
  const ask = (options: string[], q = ["  Which one?"], foot = ["", "  ↑/↓ to navigate · enter to select · esc to cancel", RULE]) => [RULE, "  Ask · Step", "", ...q, ...options, ...foot];
  // [the screen, are there buttons]
  const cases: Record<string, [(x: string) => string[], boolean]> = {
    "long: the file name far above the end of a heredoc": [(x) => bash([` │ cat > ${x}.txt <<EOF`, ...Array(20).fill(" │ hello"), " │ EOF"]), true],
    "long, as older versions draw it": [(x) => bash([` cat > ${x}.txt <<EOF`, ...Array(8).fill(" hello"), " EOF"]), true],
    "rule: a line of rule characters in a command": [(x) => bash([` cat > ${x}.txt <<EOF`, " " + "─".repeat(10), " EOF"]), true],
    "rule, as wide as the window": [(x) => bash([` cat > ${x}.txt <<EOF`, " " + "━".repeat(98), " EOF"]), true],
    "spaces before it": [(x) => bash([` cat > ${x}.txt <<EOF`, "     " + "─".repeat(12), " EOF"]), true],
    "a tab before it": [(x) => bash([` cat > ${x}.txt <<EOF`, "\t" + "─".repeat(12), " EOF"]), true],
    "indentation in a command": [(x) => bash([" │ if ok:", ` │ ${x === "a" ? "  " : "      "}remove()`]), true],
    "a line that stands further in": [(x) => bash([`${x === "a" ? " " : "     "}ls`]), true],
    "a frame inside a command": [(x) => bash([` rm ${x}`, " " + DOTS, " ls"]), true],
    "a command that looks like a row of steps": [(x) => bash([` │ echo ✔ Submit ${x}`, " │ ls"]), true],
    "the top of the dialog out of view: nobody can see all of it": [(x) => bash([` │ rm ${x}`, ...Array(25).fill(" │ hello")], []), false],
    "description that begins with rule characters": [(x) => ask(["  ❯ 1. Red", "       " + "─".repeat(12) + ` keep ${x}`, "    2. Blue"]), true],
    "description Submit": [(x) => ask(["  ❯ 1. Red", "    2. Blue", ...(x === "a" ? ["       Submit"] : [])]), true],
    "input: an option that begins like the text field": [(x) => ask([`  ❯ 1. Type something ${x}`, "    2. Blue", "    3. Type something else"]), true],
    "footer: a description that talks like one": [(x) => ask(["  ❯ 1. Red", `       Esc to cancel ${x}`, "    2. Blue"]), true],
    "no footer": [(x) => ask(["  ❯ 1. Red", "    2. Blue", `       Esc to cancel ${x}`], undefined, [RULE]), false],
    "a line between the options and the footer": [(x) => ask(["  ❯ 1. Red", "    2. Blue"], undefined, ["", `  Red removes ${x}`, "", "  enter to select · esc to cancel", RULE]), false],
    "a note right above the footer": [(x) => ask(["  ❯ 1. Red", "    2. Blue"], undefined, ["", `  Red removes ${x}`, "  enter to select · esc to cancel", RULE]), false],
    "…with a dot in it (the reviewer's case)": [(x) => ask(["  ❯ 1. Red", "    2. Blue"], undefined, ["", `  Keep local · delete ${x}`, "  enter to select · esc to cancel", RULE]), false],
    "a dot in a description above the footer": [(x) => ask(["  ❯ 1. Red", "    2. Blue", `       Keep local · delete ${x}`]), true],
    "a dialog that indents nothing": [(x) => [RULE, `Delete ${x}?`, "─".repeat(14), "Think well", "❯ 1. Yes", "  2. No", "", "Esc to cancel", RULE], false],
    "a list in a description": [(x) => ask(["  ❯ 1. Red", "    2. Blue", `       2. ${x}`, "       3. more"]), false],
  };
  for (const [what, [q, buttons]] of Object.entries(cases)) test(what, () => {
    const a = parseMenu(q("a"))!, b = parseMenu(q("b"))!; expect([a?.sure, a?.options.length > 0]).toEqual([buttons, buttons]); expect(askedElse(seen(a), now(b))).toBe("menu"); expect(menuSig(parseMenu(q("a")))).toBe(menuSig(a));
  });
  test("a long command is shown to its first line", () => {
    const m = parseMenu(cases["long: the file name far above the end of a heredoc"][0]("a"))!; expect(m.title.split("\n").length).toBe(27); expect(m.title).toStartWith("Bash command\nWrite a file\n"); expect(m.title).toContain("│ cat > a.txt <<EOF"); expect(m.title).toEndWith("\nDo you want to proceed?");
    expect(parseMenu(cases["the top of the dialog out of view: nobody can see all of it"][0]("a"))!.title).toContain("rm a");
  });
  test("the text field is known by its whole placeholder, with nothing under it", () => {
    const k = (l: string, ...d: string[]) => parseMenu([RULE, "  Which one?", "  ❯ 1. Red", `    2. ${l}`, ...d, "", "  enter to select · esc to cancel", RULE])!.options[1].kind; expect([k("Type something else"), k("Type something."), k("Type something nice"), k("Type something else", "       and delete it")]).toEqual(["field", "field", "option", "option"]);
  });
  test("numbered lines in a description never become buttons, also in a narrow window while somebody types (the reviewer's case)", () => {
    const n = parseMenu([RULE, "  Ask · Step", "", "  What next?", "    1. Keep", "    2. Delete", "       1. Backup", "       2. Remove", "  ❯ 3. custom", "", "  enter to submit · ctrl+g", "  to edit in Vim · esc to", "  cancel", "────────────────── demo ─"])!;
    expect(n).toMatchObject({ sure: false, options: [] }); for (const w of ["Keep", "Delete", "Backup", "Remove"]) expect(n.title).toContain(w);
  });
  test("Codex, whose layout was never compared with a real screen: a question, no buttons", () => {
    expect(parseMenu(["  Would you like to run the following command?", "", "  $ rm a", "", "› 1. Yes, proceed (y)", "  2. No (esc)", "", "  Press enter to confirm or esc to cancel"])).toMatchObject({ sure: false, options: [] });
  });
});

describe("Enter hands in what the user confirmed, and nothing else (the reviewer's cases)", () => {
  const typed = read(D["several answers, typed"]), on = read(D["several answers, on Submit"]), sw = (k: string, a: string, b: string) => { const l = D[k].map((x) => x.replace(a, b)); expect(l).not.toEqual(D[k]); return read(l); }, enter = (m: any, confirm: any) => refused("\r", { pick: pickOf(m, m.options.find((o: any) => o.selected)?.n ?? 0), confirm }, m);
  test("the text", () => {
    expect(answerOf(typed)).toEqual({ field: "basil", ticked: [3] }); expect(enter(typed, answerOf(typed, "basil"))).toBe(""); expect(enter(sw("several answers, typed", "basil", "basil and more"), answerOf(typed, "basil"))).toBe("other"); expect(enter(typed, undefined)).toBe("other"); expect(enter(typed, { field: null, ticked: [3] })).toBe("other");
    const p = read(D["plan, writing"]); expect(enter(p, answerOf(p, "use\n two"))).toBe(""); expect(enter(p, answerOf(p, "use three"))).toBe("other"); expect(enter(read(D["plan, cursor on 3"]), answerOf(p, "use two"))).toBe("other");
  });
  test("the ticks, and a text in the field below Submit", () => {
    const was = answerOf(on); expect(was).toEqual({ field: "basil", ticked: [3] }); expect(enter(on, was)).toBe(""); for (const m of [sw("several answers, on Submit", "2. [ ]", "2. [✔]"), sw("several answers, on Submit", "3. [✔]", "3. [ ]"), sw("several answers, on Submit", "basil", "oregano")]) { expect(m.onSubmit).toBe(true); expect(enter(m, was)).toBe("other"); }
  });
  test("where there is neither, there is nothing to confirm but the option", () => { const p = read(D.permission); expect(answerOf(p)).toEqual({ field: null, ticked: [] }); expect(enter(p, answerOf(p))).toBe(""); });
});

describe("a key is pressed only where it does what the page said", () => {
  const p = read(D.permission), s = read(D["several answers"]), t = read(D["several answers, typed"]), f = read(D["several answers, typed, cursor above"]), e = read(D["several answers, on Submit"]);
  test("a number: that option, with that label, of that kind", () => {
    expect(keyRefused("2", pickOf(p, 2), p)).toBe(""); expect(keyRefused("3", pickOf(s, 3), s)).toBe("");      // the text field: its number leads into it
    expect(keyRefused("2", pickOf(p, 1), p)).toBe("other"); expect(keyRefused("9", { n: 9, text: "", kind: "option" }, p)).toBe("other"); expect(keyRefused("2", undefined, p)).toBe("other"); expect(keyRefused("2", { ...pickOf(p, 2), text: "   2. Yes" }, p)).toBe("other");
    const line = (l: string) => parseMenu([RULE, "  Which one?", "  ❯ 1. Red", l, "", "  enter to select · esc to cancel", RULE])!, field = line("    2. Type something else"), del = line("    2. Delete all"); expect([field.options[1].kind, del.options[1].kind]).toEqual(["field", "option"]);
    expect(keyRefused("2", pickOf(field, 2), del)).toBe("other"); expect(keyRefused("2", { ...pickOf(del, 2), kind: "field" }, del)).toBe("other"); expect(askedElse(seen(field), now(del))).toBe("menu");
  });
  test("…and none while the cursor is in the text field, nor on a row with somebody's text (the reviewer's case)", () => { expect(keyRefused("1", pickOf(t, 1), t)).toBe("typing"); expect(keyRefused("1", pickOf(f, 1), f)).toBe(""); expect(keyRefused("3", pickOf(f, 3), f)).toBe("other"); });
  test("Enter: the row that had the cursor", () => {
    expect(keyRefused("\r", pickOf(p, 1), p)).toBe(""); expect(keyRefused("\r", pickOf(p, 4), p)).toBe("other"); expect(keyRefused("\r", undefined, p)).toBe("other"); expect(keyRefused("\r", pickOf(e, 0), e)).toBe(""); expect(keyRefused("\r", pickOf(e, 0), s)).toBe("other"); expect(keyRefused("\r", pickOf(s, 1), e)).toBe("other");
  });
  test("text: only into the text field", () => { for (const k of ["\x15", "\x1b[200~basil\x1b[201~"]) { expect(keyRefused(k, pickOf(t, 3), t)).toBe(""); expect(keyRefused(k, pickOf(s, 3), s)).toBe("other"); expect(keyRefused(k, undefined, t)).toBe("other"); const at = parseMenu([RULE, "  Which one?", "    1. Red", "  ❯ 2. Type something else", "", "  enter to select · esc to cancel", RULE])!; expect(at).toMatchObject({ sure: true, typing: false }); expect(keyRefused(k, pickOf(at, 2), at)).toBe("other"); } });
  test("the keys that move are free, any other is refused, and so is every key where the screen is not certain", () => {
    for (const k of ["\x1b[A", "\x1b[B\x1b[B", "\t", "\x1b[Z", "\x1b"]) { expect(keyRefused(k, undefined, p)).toBe(""); expect(keyRefused(k, undefined, read(D["permission, writing into an option"]))).toBe("other"); expect(keyRefused(k, undefined, null)).toBe("other"); }
    for (const k of ["y", "12\r", "1\r", " ", "\x03", "", "\x1b[200~a"]) expect(keyRefused(k, pickOf(p, 1), p)).toBe("other");
  });
  test("between the keys of one answer: the same question as long as only the field, the cursor and the footer have changed", () => {
    const g = (a: string, b: string) => goesOn(read(D[a]), read(D[b])); expect(g("several answers", "several answers, typed")).toBe(true); expect(g("several answers, typed", "several answers, on Submit")).toBe(true); expect(g("several answers", "permission")).toBe(false); expect(g("several answers", "plan")).toBe(false);
    const other = (a: string, b: string) => goesOn(s, read(D["several answers, typed"].map((l) => l.replace(a, b)))); expect(other("Which toppings?", "Which sauces?")).toBe(false); expect(other("Sliced cooked", "Raw")).toBe(false); expect(other("[ ] Ham", "[ ] Fish")).toBe(false);
  });
});

test("a menu read by an older Quarterdeck, and a page that signs the older way: never the same as one of now", () => {
  const m = read(D.permission), old = { title: m.title, multiSelect: false, options: m.options.map(({ n, label, desc }) => ({ n, label, desc })) } as any, oldPage = JSON.stringify([m.title, false, m.options.map((o) => [o.n, [o.label, o.desc]])]);
  expect([signed(m), signed(old), signed(null)]).toEqual([true, false, false]); expect(menuSig(old)).not.toBe(menuSig(m)); expect([isSig(menuSig(m)), isSig(menuSig(old)), isSig(oldPage), isSig("")]).toEqual([true, false, false, false]);
  for (const shown of [oldPage, menuSig(old)]) expect(askedElse({ menu: shown, act: 1 }, now(m))).toBe("menu");
});
