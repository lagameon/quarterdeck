// The checks' own sessions are kept out of notifications by their name — the threads their coordinator starts included.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSelfCheck } from "../lib/selfname";

test("every name the checks use is recognised, and no name of the user's", () => {
  for (const n of ["qd self-check", "qd self-check 3f2a · alpha", "qd self-check 3f2a · review-alpha", "qd self-check 3f2a renamed"]) expect(isSelfCheck(n)).toBe(true);
  for (const n of ["qd self-checks", "Fix the qd self-check", "alpha", "", undefined]) expect(isSelfCheck(n)).toBe(false);
});
// The page has no build step and no module to import, so the two pieces are taken out of its source and run with stand-ins.
const app = readFileSync(join(import.meta.dir, "..", "public", "app.js"), "utf8");
const from = app.indexOf("const ofSelfCheck ="), code = app.slice(from, app.indexOf("\n}\n", app.indexOf("function notifyTransitions()", from)) + 3);
function page() {
  const heard: string[] = [], data: any = { jobs: [], projects: [] };
  const tick = new Function("data", "heard", `let prevJobState = null, prevAsking = null; const jobState = (j) => j.state, t = (x) => x, needsText = String, outText = String, hrefOf = () => "#x", location = { hash: "" }, multiHost = () => false, hostLabel = String, navigator = {};
    const toast = (x) => heard.push("toast " + x.split(" — ")[0]), chime = (k) => heard.push("chime " + k); ${code}; return notifyTransitions;`)(data, heard) as () => void;
  return { heard, data, tick };
}
test("the page: no toast and no sound for a session of the checks, both for the user's", () => {
  const p = page(), set = (state: string) => { p.data.jobs = ["qd self-check", "qd self-check 3f2a · alpha", "Fix the qd self-check"].map((name, i) => ({ node: "", id: String(i), name, state })); p.tick(); };
  set("working"); set("done"); expect(p.heard).toEqual(["toast Fix the qd self-check", "chime done"]);
});
test("the page: no sound when a thread of the check's project starts to ask, one for the user's", () => {
  const p = page(), set = (name: string, state: string) => { p.data.projects = [{ home: "", id: "a", name, threads: [{ name: "gamma", agent: "codex", state }] }]; p.tick(); };
  set("qd self-check 3f2a", "working"); set("qd self-check 3f2a", "asking"); expect(p.heard).toEqual([]);
  set("Garden", "working"); set("Garden", "asking"); expect(p.heard).toEqual(["chime ask"]);
});
