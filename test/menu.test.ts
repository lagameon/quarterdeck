// AskUserQuestion menus as Claude Code 2.1.339 draws them (copied from real screens).
// The last option is a text field: this pins down how it is recognised, with and without the cursor in it.
import { expect, test, describe } from "bun:test";
import { parseMenu } from "../menu";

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
