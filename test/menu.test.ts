// AskUserQuestion menus as Claude Code 2.1.339 draws them (copied from real screens).
// The last option is a text field: this pins down how it is recognised, with and without the cursor in it.
import { expect, test, describe } from "bun:test";
import { parseMenu } from "../menu";
import { menuSig } from "../public/home.js";
import { askedElse } from "../lib/asked";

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
  test("text typed, cursor moved away: an ordinary-looking row (the page remembers which one it was)", () => {
    const m = parseMenu([...head, "    1. Red", "       A warm, bold red.", "  ❯ 2. Blue", "       A cool, calm blue.", "    3. xy", "",
      "  ↑/↓ to navigate · enter to select · esc to cancel", RULE])!;
    expect(m).toMatchObject({ input: null, typing: false });
    expect(m.options[1].selected).toBe(true);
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
      "  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel"])!;
    expect(m).toMatchObject({ hasTabs: true, multiSelect: false, tabs: "Ask  Size   Toppings   Submit", title: "Which size?" });
  });
  test("first one answered", () => {
    const m = parseMenu([RULE, "  Ask  Size ✔   Toppings   Submit", "", "  Which toppings?", "", "  ❯ 1. [ ] Cheese", "    2. [ ] Ham", "    3. [ ] Type something else", "       Submit", "",
      "  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel"])!;
    expect(m).toMatchObject({ hasTabs: true, multiSelect: true, onSubmit: false, tabs: "Ask  Size ✔   Toppings   Submit" });
  });
  test("the older header with boxes still works", () => {
    const m = parseMenu([RULE, "←  ☒ Size  ☐ Toppings  ✔ Submit  →", "", "Which toppings?", "", "❯ 1. [ ] Cheese", "  2. [ ] Ham", "", "Enter to select · Tab/Arrow keys to navigate · Esc to cancel"])!;
    expect(m).toMatchObject({ hasTabs: true, multiSelect: true });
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
      const a = parseMenu(q(10))!, b = parseMenu(q(50))!; expect([where, a?.options.length, a?.auto]).toEqual([where, 2, null]);
      expect([where, askedElse({ menu: menuSig(a), act: 1 }, { menu: b, act: 2, tail: () => "" })]).toEqual([where, "menu"]);
    }
  });
  test("auto-continue (known from the program's texts only)", () => {
    const m = (s: number) => parseMenu([...head, "  ❯ 1. Red", "    2. Blue", "", `  ↑/↓ to navigate · enter to select · esc to cancel · auto-continue in ${s}s · any key to stay`, RULE])!;
    expect(m(9).auto).toEqual({ what: "continue", left: "9s" }); expect({ ...m(9), auto: null }).toEqual({ ...m(8), auto: null });
  });
});
