import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildId } from "../lib/machine";

const d = mkdtempSync(join(tmpdir(), "qd-build-")); afterAll(() => rmSync(d, { recursive: true, force: true }));
test("the build id covers the scripts every machine runs, not the development ones", () => {
  mkdirSync(join(d, "scripts")); writeFileSync(join(d, "server.ts"), "1"); let last = buildId(d);
  for (const f of ["scripts/qd", "scripts/qd-notify"]) for (const text of ["a", "b"]) { writeFileSync(join(d, f), text); const id = buildId(d); expect(id).not.toBe(last); last = id; }
  writeFileSync(join(d, "scripts", "selfcheck.ts"), "x"); expect(buildId(d)).toBe(last);
});
