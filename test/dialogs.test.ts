// A <dialog> keeps its returnValue: opened a second time and left with Esc, it still says "ok" from the first. openDlg resets it, so
// it must be the only way in. What Esc does in each dialog is clicked through in scripts/demo/pagecheck.py dialogs.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const dir = join(import.meta.dir, "../public"), read = (f: string) => readFileSync(join(dir, f), "utf8");
test("every dialog is opened by openDlg, and only by it", () => {
  const js = readdirSync(dir).filter((f) => f.endsWith(".js")).map(read).join("\n"), ids = [...read("index.html").matchAll(/<dialog id="(\w+)"/g)].map((m) => m[1]);
  expect(ids.length).toBe(3); expect(js.match(/\.showModal\(/g)).toEqual([".showModal("]);
  for (const id of ids) expect(js).toContain(`openDlg($("#${id}"))`);
});
