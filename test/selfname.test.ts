// The checks' own sessions are kept out of notifications by their name — the threads their coordinator starts included.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSelfCheck } from "../lib/selfname";

test("every name the checks use is recognised, and no name of the user's", () => {
  for (const n of ["qd self-check", "qd self-check 3f2a · alpha", "qd self-check 3f2a · review-alpha", "qd self-check 3f2a renamed"]) expect(isSelfCheck(n)).toBe(true);
  for (const n of ["qd self-checks", "Fix the qd self-check", "alpha", "", undefined]) expect(isSelfCheck(n)).toBe(false);
});
test("the page uses the same name (it has no build step to share the constant)", () => {
  const re = /if \(\/(\^qd self-check.*?)\/\.test\(j\.name\)\) continue/.exec(readFileSync(join(import.meta.dir, "..", "public", "app.js"), "utf8")); expect(re).not.toBeNull();
  for (const n of ["qd self-check", "qd self-check 3f2a · alpha", "qd self-checks", "my qd self-check"]) expect(new RegExp(re![1]).test(n)).toBe(isSelfCheck(n));
});
