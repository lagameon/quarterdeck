// The one list (public/home.js): what surfaces where, in which order, and that nothing is listed twice.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseReview } from "../lib/reports";
import { byProject, coordinatorTone, counts, flat, laterTimes, lastReview, listRows, listState as stateNow, EARLIER_MS, longSilent, closedAt, dealtWith, waitsInWords, machineTrouble, seenStamp, stillHandled, successorOf, offlineWhy, projectTone, reportOf, reportTone, sessionTone, threadTone } from "../public/home.js";

const T = Date.parse("2027-01-12T10:00:00"), min = (n: number) => T - n * 60_000;
const job = (id: string, state: string, mins: number, o: any = {}) => ({ id, name: id, state, detail: `${id} detail`, needs: state === "blocked" ? `${id}?` : null, updatedAt: min(mins), ...o });
const thread = (name: string, state: string, o: any = {}) => ({ name, agent: "claude", id: `j-${name}`, node: "", state, note: `${name} note`, at: min(60), ...o });
const project = (id: string, threads: any[], o: any = {}) => ({ id, name: `P${id}`, home: "", roots: [{ node: "", cwd: "/x" }], paused: "", coordinator: { id: `c-${id}`, state: "done", last: "All is well." }, threads, ...o });
const land = (ahead: number, head = "aaa") => ({ ahead, head, stat: "" });
const rows = (d: any, aside: (key: string, about: string, s: any) => string = () => "") => listRows({ jobs: [], codex: [], tmux: [], projects: [], ...d }, {
  jobs: d.jobs || [], jobState: (j: any) => j.state, cxState: (c: any) => c.state, cxTmux: () => null, tmuxNeeds: (s: any) => s.asks, cxLinked: (s: any) => !!s.linked, needsText: (n: any) => n || "", outText: () => "", aside, now: T });
const stateOf = (state: string, x: any, o: any = {}) => stateNow(state, x, { now: T, ...o });
const names = (xs: any[]) => xs.map((r) => (r.who === "thread" ? `${r.p.name}/${r.name}` : r.name));
const where = (g: any, name: string) => Object.entries(g).filter(([, xs]: any) => names(xs).includes(name)).map(([k]) => k);

test("a decision asked by a thread stays in the list when its machine goes offline", () => {
  const report = { n: 1, at: min(5), result: "ok", needs: ["Which blue?"], unverified: [] }; for (const st of ["idle", "offline"]) expect(where(rows({ projects: [project("1", [thread("a", st, { report })])] }), "P1/a")).toEqual(["needs"]);
  expect(where(rows({ projects: [project("1", [thread("a", "done", { report })])] }), "P1/a")).toEqual([]);
});
describe("sessions of no project", () => {
  test("each goes by its state; the longest waiting comes first", () => {
    const g = rows({ jobs: [job("new", "blocked", 2), job("run", "working", 1), job("old", "blocked", 50), job("done", "done", 5)] });
    expect(names(g.needs)).toEqual(["old", "new"]); expect(names(g.working)).toEqual(["run"]); expect(names(g.quiet)).toEqual(["done"]);
    expect(g.needs[0].text).toBe("old?");                                       // the question itself, not a status word
  });
  test("handled: a finished one leaves the list, one that asks is only out of the way", () => {
    const g = rows({ jobs: [job("done", "done", 5), job("asks", "blocked", 5)] }, () => "handled");
    expect(names(flat(g))).toEqual(["asks"]); expect(names(g.quiet)).toEqual(["asks"]);
  });
  test("later: out of the way, not gone; just answered: at work", () => {
    expect(where(rows({ jobs: [job("a", "blocked", 5)] }, () => "later"), "a")).toEqual(["quiet"]);
    expect(where(rows({ jobs: [job("a", "blocked", 5)] }, () => "sent"), "a")).toEqual(["working"]);
  });
  test("a terminal is a row only while it asks, and not when it is shown as its Codex session", () => {
    const g = rows({ tmux: [{ name: "asks", asks: true, activity: min(1) }, { name: "plain", activity: min(1) }, { name: "linked", asks: true, linked: true, activity: min(1) }] });
    expect(names(flat(g))).toEqual(["asks"]);
  });
});

describe("projects", () => {
  test("a coordinator is one row with its threads under it; its sessions are not rows of their own", () => {
    const d = { projects: [project("1", [thread("a", "working"), thread("b", "idle"), thread("x", "working", { agent: "codex", id: undefined, codexId: "cx1", tmux: "t1" })])], jobs: [job("c-1", "done", 3), job("j-a", "working", 1), job("j-b", "done", 9)], codex: [{ id: "cx1", state: "working", title: "x", mtime: min(1) }], tmux: [{ name: "t1", asks: true, activity: min(1) }] };
    const g = rows(d); expect(flat(g).length).toBe(4); expect(names(g.working)).toEqual(["P1"]); expect(g.working[0].kids.map((k: any) => k.name)).toEqual(["a", "b", "x"]);
    expect(counts(g)).toEqual({ needs: 0, review: 0, working: 2 });             // the threads at work, not the coordinator that waits for them
  });
  test("a thread that asks or has work to merge surfaces, and is then not under its coordinator", () => {
    const g = rows({ projects: [project("1", [thread("q", "asking"), thread("m", "idle", { land: land(2) }), thread("w", "working", { land: land(1) })])] });
    expect(names(g.needs)).toEqual(["P1/q"]); expect(names(g.review)).toEqual(["P1/m"]); expect(g.working[0].kids.map((k: any) => k.name)).toEqual(["w"]);
  });
  test("NEEDS YOU of a coordinator counts, but not while it is at work on the answer", () => {
    const last = "Two are done.\n\n**NEEDS YOU:** keep 72 hours?", of = (state: string) => rows({ projects: [project("1", [], { coordinator: { id: "c-1", state, last } })] });
    expect(of("done").needs[0].text).toBe("keep 72 hours?"); expect(of("working").needs).toEqual([]); expect(of("working").working[0].text).toBe("Two are done.");
  });
  test("a paused project waits for you, once, also when its coordinator asks", () => {
    expect(rows({ projects: [project("1", [], { paused: "budget" })] }).needs.map((r: any) => r.kind)).toEqual(["paused"]);
    expect(rows({ projects: [project("1", [], { paused: "budget", coordinator: { id: "c", state: "done", last: "NEEDS YOU: which?" } })] }).needs.map((r: any) => r.kind)).toEqual(["ask"]);
  });
  test("finished, closed and merged threads are gone; one that is at work again is not", () => {
    const g = rows({ projects: [project("1", [thread("done", "done"), thread("closed", "gone"), thread("merged", "idle", { land: land(0) }), thread("again", "working", { land: land(0) })])] });
    expect(flat(g).map((r: any) => r.name)).toEqual(["P1", "again"]);
  });
  test("put aside, a thread goes back under its coordinator", () => {
    const d = { projects: [project("1", [thread("m", "idle", { land: land(2) })])] };
    const g = rows(d, (k) => (k.startsWith("th:") ? "handled" : "")); expect(g.review).toEqual([]); expect(g.quiet[0].kids.map((k: any) => k.name)).toEqual(["m"]);
  });
  test("work to review is put aside for this state of the branch only", () => {
    const about = (head: string) => { let a = ""; rows({ projects: [project("1", [thread("m", "idle", { land: land(1, head) })])] }, (k, x) => { if (k.startsWith("th:")) a = x; return ""; }); return a; };
    expect(about("aaa")).not.toBe(about("bbb"));
  });
});

describe("as real sessions write it", () => {
  test("the question without the word Claude Code puts before it", () => {
    expect(rows({ jobs: [job("a", "blocked", 1, { needs: "answer: Pick a colour? (Red · Blue)" })] }).needs[0].text).toBe("Pick a colour? (Red · Blue)");
    expect(rows({ projects: [project("1", [thread("q", "asking", { note: "answer: Which?" })])] }).needs[0].text).toBe("Which?");
  });
  test("a coordinator that asks in words is also reported as blocked: it still gets the reply box; one at a menu does not", () => {
    const of = (last: string, phase: string) => { const r = rows({ projects: [project("1", [], { coordinator: { id: "c-1", state: "blocked", last } })], jobs: [job("c-1", "blocked", 1, { phase, needs: "answer: Red?" })] }).needs[0]; return [r.menuOnly, r.text]; };
    expect(of("Checked.\nNEEDS YOU: red or blue?", "idle")).toEqual([false, "red or blue?"]); expect(of("NEEDS YOU: old", "waiting")).toEqual([true, "Red?"]); expect(of("Checked.", "idle")).toEqual([true, "Red?"]);
  });
  test("a thread's session named after the project does not repeat its name", () => {
    const n = (title: string) => rows({ projects: [project("1", [thread("q", "asking", { title })])] }).needs[0].name;
    expect(n("P1 · checkout form")).toBe("checkout form"); expect(n("p1")).toBe("q"); expect(n("Other")).toBe("Other"); expect(n("")).toBe("q");
  });
});

describe("later is for one question", () => {
  const about = (d: any, start: string) => { let a: any; rows(d, (k, x) => { if (k.startsWith(start)) a = x; return ""; }); return a; };
  test("a Codex thread has no text for its question: the time of its record tells the next one apart (reviewer's case)", () => {
    const at = (mtime: any) => about({ projects: [project("1", [thread("x", "asking", { agent: "codex", id: undefined, codexId: "cx", note: "" })])], codex: [{ id: "cx", state: "blocked", mtime }] }, "th:");
    expect(at(min(9))).toBe(at(min(9))); expect(at(min(9))).not.toBe(at(min(2))); expect(at(undefined)).toBeNull();      // nothing to go by: it cannot be put off
  });
  test("two menus that read the same are two questions; so are two reports with the same decision", () => {
    const menu = (activityAt: number) => about({ jobs: [job("a", "blocked", 1, { needs: "Proceed?", phase: "waiting", activityAt })] }, "job:"); expect(menu(1000)).not.toBe(menu(2000)); expect(menu(1000)).toBe(menu(1000));
    const rep = (n: number) => about({ projects: [project("1", [thread("m", "idle", { report: { n, at: 5, needs: ["Which?"] } })])] }, "th:"); expect(rep(1)).not.toBe(rep(2));
    const rev = (when: number) => about({ projects: [project("1", [thread("m", "idle"), thread("r", "done", { report: { at: when, review: { of: "m", verdict: "PROBLEMS", first: "x" } } })])] }, "th:"); expect(rev(1)).not.toBe(rev(2));
  });
  test("a question in words stays put off although the record grows by a recap", () => {
    const words = (saidAt: number, activityAt: number) => about({ jobs: [job("a", "blocked", 1, { needs: "Which?", phase: "idle", activityAt, saidAt })] }, "job:"); expect(words(1000, 1000)).toBe(words(1000, 2000));
  });
  test("the same sentence asked again is another question, for a session and for a coordinator (reviewer's case)", () => {
    const words = (saidAt: number) => about({ jobs: [job("a", "blocked", 1, { needs: "May I go on?", phase: "idle", saidAt })] }, "job:"); expect(words(1000)).not.toBe(words(2000));
    const co = (saidAt: number) => about({ projects: [project("1", [], { coordinator: { id: "c-1", state: "done", last: "NEEDS YOU: go on?" } })], jobs: [job("c-1", "done", 1, { saidAt })] }, "co:"); expect(co(1000)).not.toBe(co(2000)); expect(co(1000)).toBe(co(1000));
  });
});
describe("reports", () => {
  const rev = (o: any = {}, when = 5) => thread("review-m", "done", { report: { at: min(when), result: "", needs: [], unverified: [], review: { verdict: "PROBLEMS", of: "m", first: "It rejects valid codes.", ...o } } });
  test("without a report, or with one that is not an object, everything goes by state", () => {
    for (const report of [undefined, null, "text", 3]) expect(where(rows({ projects: [project("1", [thread("m", "idle", { report, land: land(1) })])] }), "P1/m")).toEqual(["review"]);
    expect(reportOf({ report: { needs: "x", unverified: null, review: 7 } })).toEqual({ n: 0, at: 0, result: "", needs: [], unverified: [], verdict: "", of: "", finding: "" });
  });
  test("a thread with decisions for the user waits for the user, although its coordinator has said nothing", () => {
    const d = (o: any) => ({ projects: [project("1", [thread("m", "idle", { land: land(1), report: { needs: ["Redirect or keep?", "Which date?"] }, ...o })])] });
    const g = rows(d({})); expect(where(g, "P1/m")).toEqual(["needs"]); expect(g.needs[0].text).toBe("Redirect or keep? (+1)");
    expect(where(rows(d({ state: "working" })), "P1/m")).toEqual([]);          // already at work on the answer: under its coordinator
    expect(where(rows(d({ land: land(0) })), "P1/m")).toEqual(["needs"]);      // merged, but still with a question
    expect(where(rows(d({ report: { needs: ["nothing"] } })), "P1/m")).toEqual(["review"]);
  });
  test("a review with problems is a row to review, before work that is fine, also where nothing is to merge", () => {
    const g = rows({ projects: [project("1", [thread("fine", "idle", { land: land(1), at: min(500) }), thread("m", "idle"), rev()])] });
    expect(g.review.map((r: any) => [r.name, r.kind, r.text])).toEqual([["m", "problems", "It rejects valid codes."], ["fine", "merge", "fine note"]]);
  });
  test("a review holds for the work it looked at: not after a new report; the latest one counts", () => {
    const p = (m: any, ...r: any[]) => { const x = thread("m", "idle", m); return lastReview({ threads: [x, ...r] }, x)?.verdict; };
    expect(p({}, rev())).toBe("PROBLEMS"); expect(p({ report: { at: min(9) } }, rev())).toBe("PROBLEMS"); expect(p({ report: { at: min(1) } }, rev())).toBeUndefined();
    expect(p({}, rev({ verdict: "OK" }, 2), rev())).toBe("OK"); expect(p({}, rev({ verdict: "MAYBE" }))).toBeUndefined(); expect(p({}, rev({ of: "other" }))).toBeUndefined();
  });
  test("a Codex thread's row says its last line of output, where the listing has one", () => {
    const g = (c: any) => rows({ projects: [project("1", [thread("x", "working", { agent: "codex", id: undefined, codexId: "cx", note: "" })])], codex: [{ id: "cx", state: "working", mtime: min(1), ...c }] }).working[0].kids[0].text;
    expect(g({ last: "first\n14 of 22 cases\n" })).toBe("14 of 22 cases"); expect(g({})).toBe("");
  });
});

test("whatever the mix: every session once, and the same rows by project as by state", () => {
  const states = ["asking", "working", "idle", "starting", "done", "gone"]; let n = 7; const rnd = (k: number) => (n = (n * 1103515245 + 12345) % 2147483648) % k;
  for (let round = 0; round < 200; round++) {
    const projects = [0, 1, 2].map((i) => project(String(i), [...Array(rnd(6))].map((_, k) => thread(`t${i}${k}`, states[rnd(6)], { land: rnd(2) ? land(rnd(3)) : null, report: rnd(3) ? null : { at: min(rnd(90)), needs: rnd(2) ? ["?"] : [], ...(rnd(2) ? { review: { verdict: "PROBLEMS", of: `t${i}${rnd(6)}`, first: "x" } } : {}) } })), { paused: rnd(4) ? "" : "why", coordinator: { id: `c-${i}`, state: ["done", "working", "blocked", "gone"][rnd(4)], last: rnd(2) ? "NEEDS YOU: x" : "ok" } }));
    const jobs = [...projects.flatMap((p) => [job(p.coordinator.id, "done", rnd(99)), ...p.threads.map((x: any) => job(x.id, ["blocked", "working", "done"][rnd(3)], rnd(99)))]), ...[...Array(rnd(5))].map((_, k) => job(`s${k}`, ["blocked", "working", "done"][rnd(3)], rnd(99)))];
    const g = rows({ projects, jobs }, () => ["", "", "handled", "later", "sent"][rnd(5)]), all = flat(g), keys = all.map((r: any) => r.key), ids = all.map((r: any) => r.id);
    expect(new Set(keys).size).toBe(keys.length); expect(new Set(ids).size).toBe(ids.length);
    for (const p of projects) expect(ids).toContain(p.coordinator.id);         // a project never disappears
    expect(byProject(g).flatMap((x: any) => x.rows.map((r: any) => r.key)).sort()).toEqual([...keys].sort());
  }
});
test("by project: its coordinator first; projects that need you before the others; sessions of no project last", () => {
  const g = rows({ projects: [project("quiet", []), project("run", [thread("r", "working")]), project("asks", [thread("q", "asking")]), project("merge", [thread("m", "idle", { land: land(1) })])], jobs: [job("solo", "blocked", 1)] });
  expect(byProject(g).map((x: any) => x.p?.id || "-")).toEqual(["asks", "merge", "run", "quiet", "-"]); 
  const first = (paused: string) => byProject(rows({ projects: [project("1", [thread("q", "asking"), thread("w", "working")], { paused })] }))[0].rows[0].who; expect(first("")).toBe("coordinator"); expect(first("budget")).toBe("coordinator");
});
test("later: an hour, this evening while it is still ahead, tomorrow at eight", () => {
  const at = (s: string) => laterTimes(Date.parse(s)).map(([k, x]: any) => `${k} ${new Date(x).getDate()} ${new Date(x).getHours()}`);
  expect(at("2027-01-12T10:00:00")).toEqual(["1 hour 12 11", "this evening 12 18", "tomorrow morning 13 8"]); expect(at("2027-01-31T19:30:00")).toEqual(["1 hour 31 20", "tomorrow morning 1 8"]);
});
test("a machine needs a look: offline, disk nearly full, a login gone", () => {
  const ok = { online: true, machine: { health: { disk: { low: false } } }, accounts: [{ loggedIn: true, loginExpiresAt: "2027-02-01" }] };
  expect(machineTrouble(ok, T)).toBe(false); expect(machineTrouble({ ...ok, online: false }, T)).toBe(true); expect(machineTrouble({ ...ok, machine: { health: { disk: { low: true } } } }, T)).toBe(true);
  expect(machineTrouble({ ...ok, accounts: [{ loggedIn: false }] }, T)).toBe(true); expect(machineTrouble({ ...ok, accounts: [{ loggedIn: true, loginExpiresAt: "2027-01-01" }] }, T)).toBe(true);
});

// ── the signs of a state in the Soft look ──
const TH = (o: object = {}) => ({ name: "m", state: "idle", land: null, ...o }), PJ = (o: any = {}, ...threads: any[]) => ({ name: "P", coordinator: { id: "c", state: "done", last: "All quiet." }, threads, ...o });
const REVIEW = TH({ name: "r", state: "done", report: { at: 9, review: { of: "m", verdict: "PROBLEMS", first: "It rejects valid codes." } } }), sign = (m: any) => m && `${m.tone}: ${m.word} ${m.mark}`;
test("only what the user has to act on fills a card: a question, a pause, a problem", () => {
  expect(["blocked", "working", "failed", "error", "done", "stopped"].map((s) => sign(sessionTone(s, false)))).toEqual(["needs: needs you ⚑", "work: working ▶", "problem: failed ✕", "problem: error ✕", "ready: finished ✓", null]);
  expect(["blocked", "working", "failed", "done"].map((s) => sign(sessionTone(s, true)))).toEqual(["needs: needs you ⚑", "work: working ▶", null, null]);      // put away: quiet
  const of = (x: any, p: any = {}, st = "") => sign(threadTone(PJ(p, x), x, st));
  expect([of(TH({ state: "asking" })), of(TH({ state: "working" })), of(TH({ state: "starting" })), of(TH({ land: { ahead: 2 } })), of(TH({ land: { ahead: 0 } })), of(TH()), of(TH({ state: "offline" })), of(TH({ state: "done", land: { ahead: 2 } }))]).toEqual(["needs: needs you ⚑", "work: working ▶", "work: working ▶", "ready: Ready to merge ↑", null, null, null, null]);
});
test("a thread's problems: a review, a report that was not saved or not delivered, a failed session — and what does not count", () => {
  const m = TH({ land: { ahead: 1 } }), r = threadTone(PJ({}, m, REVIEW), m); expect([sign(r), r!.more]).toEqual(["problem: review: problems ✕", "It rejects valid codes."]);
  const busy = TH({ state: "working" }), asks = TH({ state: "asking" }), later = TH({ report: { at: 12 } }), good = { ...REVIEW, report: { at: 9, review: { of: "m", verdict: "OK" } } };
  expect([sign(threadTone(PJ({}, busy, REVIEW), busy)), sign(threadTone(PJ({}, asks, REVIEW), asks)), threadTone(PJ({}, later, REVIEW), later), threadTone(PJ({}, TH(), good), TH())]).toEqual(["work: working ▶", "needs: needs you ⚑", null, null]);
  const lost = threadTone(PJ({ unwritten: [{ thread: "m", why: "disk full" }] }, m), m); expect([sign(lost), lost!.more]).toEqual(["problem: report not saved ✕", "disk full"]); expect(sign(threadTone(PJ({ unwritten: [{ thread: "other", why: "x" }] }, m), m))).toBe("ready: Ready to merge ↑");
  for (const [d, want] of [["failed", "problem: report not delivered ✕"], ["waiting", null], ["delivered", null]] as const) { const x = TH({ report: { at: 1, delivery: d } }); expect(sign(threadTone(PJ({}, x), x))).toBe(want); }
  expect(sign(threadTone(PJ({}, TH()), TH(), "failed"))).toBe("problem: failed ✕");
});
test("a coordinator, and a project as its most urgent part", () => {
  const c = (o: any) => sign(coordinatorTone(PJ(o))), co = (state: string, last = "") => ({ coordinator: { id: "c", state, last } });
  expect([c(co("blocked")), c(co("done", "x\nNEEDS YOU: which?")), c({ paused: "budget" }), c({ undelivered: 1 }), c(co("working")), c(co("failed")), c({})]).toEqual(["needs: needs you ⚑", "needs: needs you ⚑", "needs: paused ⏸", "problem: report not delivered ✕", "work: working ▶", "problem: failed ✕", null]);
  const merge = TH({ name: "a", land: { ahead: 1 } }), run = TH({ name: "b", state: "working" }), ask = TH({ name: "d", state: "asking" }), bad = TH({ land: { ahead: 1 } }), of = (...x: any[]) => projectTone(PJ({}, ...x))?.tone;
  expect([of(merge), of(merge, run), of(merge, run, bad, REVIEW), of(merge, run, bad, REVIEW, ask), of(TH())]).toEqual(["ready", "work", "problem", "needs", undefined]); expect(projectTone(PJ({}, TH()), () => "failed")!.tone).toBe("problem");
});
test("every word of a sign has a Chinese entry", () => { const zh = readFileSync(join(import.meta.dir, "../public/i18n.js"), "utf8"); for (const w of ["needs you", "paused", "working", "finished", "failed", "error", "review: problems", "report not saved", "report not delivered", "Ready to merge"]) expect(zh).toContain(`"${w}": "`); });
test("a report in the conversation: red only for a reviewer's PROBLEMS, read as the server reads it", () => {
  const of = (k: string, t = "") => reportTone(k, t)?.tone; expect([of("stopped"), of("asking"), of("closed"), of("stopped", "REVIEW of m: OK"), of("stopped", "No PROBLEMS left.")]).toEqual(["ready", "asked", undefined, "ready", "ready"]);
  for (const t of ["REVIEW of m: PROBLEMS\n1. x", "Done.\n**REVIEW of a-b: PROBLEMS**", "REVIEW of m：PROBLEMS", "REVIEW of m: **PROBLEMS**", "REVIEW of m: OK", "REVIEW of m: PROBLEMSX", "x".repeat(2100) + "REVIEW of m: PROBLEMS"]) expect([t.slice(0, 30), of("stopped", t) === "problem"]).toEqual([t.slice(0, 30), parseReview(t)?.verdict === "PROBLEMS"]);
});

describe("why a machine is offline", () => {
  const read = (f: string) => readFileSync(join(import.meta.dir, "../public", f), "utf8"), OTHER = "It could not be reached.";
  // what Bun 1.x and the systems below it write
  const said: [RegExp, string[]][] = [
    [/in time/, ["The operation timed out.", "connect ETIMEDOUT 192.0.2.1:7690"]], [/refuses/, ["connect ECONNREFUSED 192.0.2.1:7690", "Connection refused"]],
    [/may not be running there, or its name/, ["Unable to connect. Is the computer able to access the url?"]], [/name was not found on/, ["getaddrinfo ENOTFOUND box.example", "getaddrinfo EAI_AGAIN box.example", "DNS lookup failed"]],
    [/no way to it/, ["Was there a typo in the url or port?", "connect EHOSTUNREACH 192.0.2.1:7690", "No route to host", "Network is unreachable"]], [/broken off/, ["The operation was aborted.", "AbortError"]],
    [/does not accept this machine/, ["HTTP 403 (the node does not accept this machine: check its owner / Tailscale login)"]]];
  test("each common failure has a sentence of its own", () => { for (const [want, raws] of said) for (const raw of raws) expect([raw, offlineWhy(raw)]).toEqual([raw, expect.stringMatching(want)]); });
  test("anything else could not be reached, and none of its words are shown", () => { for (const raw of ["HTTP 500", "HTTP 4031", "The socket connection was closed unexpectedly.", "Failed to parse JSON", "x", "", null, undefined]) expect(offlineWhy(raw as any)).toBe(OTHER); });
  test("every sentence has a Chinese one", () => { for (const k of [...said.map(([, r]) => offlineWhy(r[0])), OTHER]) expect(read("i18n.js")).toContain(`"${k}": "`); });
  test("the page shows the sentence, the raw text only as the title", () => {
    const line = /^const offlineHints = .*$/m.exec(read("app.js"))![0], f = (nodes: any[]) => new Function("fleet", "t", "esc", "ago", "offlineWhy", line + "; return offlineHints()")({ nodes }, (k: string, v: any = {}) => k.replace(/\{(\w+)\}/g, (_, x) => v[x]), (x: string) => x.replace(/"/g, "&quot;"), () => "5m", offlineWhy);
    const html = f([{ label: "Laptop", online: false, lastOk: 1, error: 'odd "thing" happened' }]); expect(html).toContain('<small title="odd &quot;thing&quot; happened">It could not be reached.</small>'); expect(html.replace(/title="[^"]*"/g, "")).not.toContain("odd"); expect(f([{ label: "Laptop", online: true, error: "x" }])).toBe("");
  });
});

describe("a session that was continued in a new one", () => {
  const x = { id: "a", phase: "idle", updatedAt: new Date(T + 60_000).toISOString(), activityAt: T + 60_000, saidAt: T - 5000 };
  const listState = (state: string, s: any, mark: number | undefined, replaced: boolean) => stateOf(state, s, { marks: { handled: mark ? { ":a": mark } : {}, replaced: replaced ? { ":a": { by: "b" } } : {} } });
  test("handled holds although its old question is written down again, until something new is said", () => {
    expect(listState("blocked", x, T, true)).toBe("done"); expect(listState("blocked", { ...x, saidAt: T + 30_000 }, T, true)).toBe("blocked");
    expect(listState("blocked", x, undefined, true)).toBe("blocked");                 // the user took the mark back
    expect(listState("blocked", x, T + 90_000, false)).toBe("blocked");               // any other session: a question is not hidden by the mark
    expect(["working", "done", "failed"].map((s) => listState(s, x, T, true))).toEqual(["working", "done", "failed"]);
    expect([stillHandled(x, T, true), stillHandled(x, T, false), stillHandled(x, T + 60_000, false)]).toEqual([true, false, true]);
  });
  test("a dialog is not hidden by it", () => { for (const o of [{ phase: "waiting" }, { subagent: true }]) expect(listState("blocked", { ...x, ...o }, T, true)).toBe("blocked"); });
  test("what a list shows is no newer than the session's state (reviewer's case): the result there is the one before its last message", () => {
    const y = { updatedAt: new Date(T).toISOString(), saidAt: T - 10, activityAt: T + 5 }; expect(seenStamp(y)).toBe(T + 5); expect(seenStamp({ ...y, saidAt: T + 4 })).toBe(T); expect(stillHandled({ ...y, saidAt: T + 4 }, T)).toBe(false); expect(stillHandled(y, seenStamp(y))).toBe(true); expect(stillHandled({ ...y, activityAt: T + 6 }, seenStamp(y))).toBe(false);
  });
  test("its successor: on the same machine, and the next one when that was continued and closed, too", () => {
    const r = { ":a": { by: "b" }, ":b": { by: "c" }, "box:a": { by: "z" }, ":l": { by: "m" }, ":m": { by: "l" } }, to = (id: string, there: string[], node = "") => successorOf(r, node, id, (y: string) => there.includes(y));
    expect([to("a", ["b", "c"]), to("a", ["c"]), to("a", []), to("a", ["b", "z"], "box"), to("c", ["a"]), to("l", [])]).toEqual(["b", "c", "", "z", "", ""]); expect(successorOf(undefined, "", "a", () => true)).toBe("");
  });
});
describe("something that waits and is dealt with no longer needs the user", () => {
  const words = (o: any = {}) => ({ kind: "job", id: "a1", node: "", phase: "idle", saidAt: T - 5000, activityAt: T + 9000, updatedAt: new Date(T + 9000).toISOString(), ...o }), term = (o: any = {}) => ({ kind: "tmux", name: "cx-1", node: "", agent: { event: "needs", at: T - 5000 }, ...o });
  const pj = (o: any, more: any = {}) => ({ id: "p", home: "", coordinator: null, threads: [{ name: "x", agent: "claude", node: "", id: "a1", ...o }], ...more }), cxPj = (o: any) => pj({ agent: "codex", id: undefined, tmux: "cx-1", ...o }), now = (x: any, ...projects: any[]) => stateOf("blocked", x, { projects });
  test("a finished thread's last words, Claude and Codex, here and on another machine", () => {
    expect(now(words(), pj({ done: T }))).toBe("done"); expect(now(term(), cxPj({ done: T }))).toBe("done");
    expect(now(words({ node: "box" }), pj({ done: T, node: "box" }))).toBe("done"); expect(now(term({ node: "box" }), cxPj({ done: T, node: "box" }))).toBe("done");
    expect(now(words({ saidAt: undefined }), pj({ done: T }))).toBe("done");              // so long ago that the end of its record does not have it
  });
  test("…not an open thread's, not another session's with the same id, not one that is open or a coordinator in another project", () => {
    expect([now(words(), pj({})), now(words(), pj({ done: 0 })), now(words()), now(term(), cxPj({}))]).toEqual(["blocked", "blocked", "blocked", "blocked"]);
    expect([now(words({ node: "box" }), pj({ done: T })), now(words({ id: "a2" }), pj({ done: T })), now(term({ name: "cx-2" }), cxPj({ done: T }))]).toEqual(["blocked", "blocked", "blocked"]);
    expect(now(words(), pj({ done: T }), pj({}))).toBe("blocked"); expect(now(words(), pj({ done: T }), pj({ id: "other" }, { coordinator: { id: "a1" } }))).toBe("blocked");
  });
  test("…not while a dialog is open, or may be", () => {
    for (const o of [{ phase: "waiting" }, { phase: undefined }, { subagent: true }]) expect(now(words(o), pj({ done: T }))).toBe("blocked");
    expect(now(term({ ask: true }), cxPj({ done: T }))).toBe("blocked"); expect(waitsInWords(term({ name: "build" }))).toBe(false);      // nobody reads the screen of that one
  });
  test("…and not what it wrote after it was finished", () => { expect(now(words({ saidAt: T + 1 }), pj({ done: T }))).toBe("blocked"); expect(now(term({ agent: { event: "needs", at: T + 1 } }), cxPj({ done: T }))).toBe("blocked"); });
  test("words the user has handled, until it says something new; never a dialog; put off is not handled", () => {
    const by = (x: any, later: any, codex?: any) => stateOf("blocked", x, { marks: { later: { [codex ? ":cx:c1" : ":a1"]: later } }, codex }), m = { until: T * 2, about: "", done: true, said: T - 5000 };
    expect(by(words(), m)).toBe("done"); expect(by(words({ saidAt: T - 4999 }), m)).toBe("blocked"); expect(by(words({ phase: "waiting" }), m)).toBe("blocked");
    expect(by(words(), { ...m, done: undefined })).toBe("blocked"); expect(by(words(), { ...m, said: undefined })).toBe("blocked"); expect(by(words({ node: "box" }), m)).toBe("blocked"); expect(dealtWith(words({ saidAt: undefined }), m)).toBe(false);
    expect(by(term(), m, { kind: "codex", id: "c1", node: "" })).toBe("done"); expect(by(term({ ask: true }), m, { kind: "codex", id: "c1", node: "" })).toBe("blocked");
  });
  // a row as the list draws it, with the time of the words it shows
  const S = (o: any = {}) => ({ kind: "job", name: "a", state: "blocked", needs: "A?", phase: "idle", updatedAt: new Date(T).toISOString(), saidAt: T - 5000, activityAt: T, ...o }), one = (g: any, key: string) => flat(g).find((r: any) => r.key.startsWith(key));
  test("a row knows when the words it shows were said, not what was said since (reviewer's cases)", () => {
    const B = T + 60_000, newer = { saidAt: B, activityAt: B };
    const rep = rows({ projects: [project("1", [thread("x", "idle", { id: "s1", report: { n: 1, at: T, said: T - 5000, needs: ["A?"] } })])], jobs: [S({ id: "s1", ...newer })] }); expect(one(rep, "th:").said).toBe(T - 5000);
    const co = rows({ projects: [project("1", [], { coordinator: { id: "c-1", state: "blocked", last: "NEEDS YOU: A?", said: T - 5000 } })], jobs: [S({ id: "c-1", ...newer })] }); expect(one(co, "co:").said).toBe(T - 5000); expect(one(co, "co:").about).toBe(`${T - 5000}|A?`);
    expect(one(rows({ jobs: [S({ id: "s1" })] }), "job:").said).toBe(T - 5000); const late = one(rows({ jobs: [S({ id: "s1", ...newer })] }), "job:"); expect([late.said, late.about]).toEqual([0, `${T}|A?`]);      // its state still has the words before
  });
  test("a dialog is marked as one, words are not: only words can be handled", () => {
    const w = (d: any, key: string) => one(rows(d), key).wait, t = (st: string, s: any, o: any = {}) => ({ projects: [project("1", [thread("x", st, { id: "s1", ...o })])], jobs: [S({ id: "s1", ...s })] });
    expect([w({ jobs: [S({ id: "a" })] }, "job:"), w({ jobs: [S({ id: "a", phase: "waiting" })] }, "job:"), w({ jobs: [S({ id: "a", subagent: true })] }, "job:")]).toEqual(["words", "dialog", "dialog"]);
    expect([w(t("asking", { phase: "waiting" }), "th:"), w(t("idle", {}, { report: { n: 1, needs: ["A?"] } }), "th:")]).toEqual(["dialog", "words"]);
    const c = (phase: string, last: string) => w({ projects: [project("1", [], { coordinator: { id: "c-1", state: "blocked", last } })], jobs: [S({ id: "c-1", phase })] }, "co:"); expect([c("waiting", "x"), c("idle", "NEEDS YOU: A?"), c("idle", "x")]).toEqual(["dialog", "words", "words"]);
  });
  test("a thread whose sub-agent may ask is listed, at work or finished: as on the other home page (reviewer's case)", () => {
    for (const st of ["working", "done"]) { const d = { projects: [project("1", [thread("x", st, { id: "s1", done: st === "done" ? T : 0 })])], jobs: [S({ id: "s1", subagent: true })] }; expect(where(rows(d), "P1/x")).toEqual(["needs"]); expect(stateOf("blocked", { ...d.jobs[0], node: "" }, { projects: d.projects })).toBe("blocked"); }
    expect(where(rows({ projects: [project("1", [thread("x", "done", { id: "s1" })])], jobs: [S({ id: "s1", state: "done" })] }), "P1/x")).toEqual([]);
  });
  test("only what waits is touched", () => { for (const s of ["working", "done", "failed"]) expect(stateOf(s, words(), { projects: [pj({ done: T })] })).toBe(s); expect(closedAt([pj({ done: T })], words())).toBe(T); });
});
test("a refused merge is a problem, with the reason; a question or work comes first, a finished thread shows nothing", () => {
  const refused = { time: T, why: "conflicts in a.txt", head: "aaa" }, of = (st: string, o: any = {}) => threadTone(project("1", []), thread("a", st, { land: land(1), refused, ...o }));
  expect(of("idle")).toEqual({ tone: "problem", word: "merge refused", mark: "✕", more: "conflicts in a.txt" }); expect(of("idle", { refused: null })?.tone).toBe("ready");
  expect([of("asking")?.tone, of("working")?.tone, of("done"), of("gone")]).toEqual(["needs", "work", null, null]);
  expect(projectTone(project("1", [thread("a", "idle", { land: land(1), refused })]))?.word).toBe("merge refused");
});
describe("old words are folded away under “Earlier”", () => {
  const H = 3600_000, OLD = T - 48 * H - 1, w = (o: any = {}) => ({ kind: "job", id: "a1", name: "a", node: "", state: "blocked", needs: "A?", phase: "idle", saidAt: OLD, activityAt: OLD, updatedAt: new Date(OLD).toISOString(), ...o }), st = (o: any = {}, more: any = {}) => stateOf("blocked", w(o), more);
  test("after 48 hours, not before; it comes back with new words", () => { expect(EARLIER_MS).toBe(48 * H); expect([st(), st({ saidAt: OLD + 1 }), st({ saidAt: T })]).toEqual(["earlier", "blocked", "blocked"]); });
  test("never a dialog, or what may be one, however old", () => { for (const o of [{ phase: "waiting" }, { phase: undefined }, { subagent: true }]) expect(st({ saidAt: T - 999 * H, ...o })).toBe("blocked"); expect(stateOf("blocked", { kind: "tmux", name: "build", agent: { event: "needs", at: OLD } })).toBe("blocked"); });
  test("something it started still runs: not silent. Its record written again without a message: silent all the same", () => { expect(st({ bg: 1 })).toBe("blocked"); expect(st({ activityAt: T, updatedAt: new Date(T).toISOString() })).toBe("earlier"); });
  test("where the time of its words is not known, the record's counts; with none at all it stays", () => { expect([st({ saidAt: undefined }), st({ saidAt: undefined, activityAt: T }), st({ saidAt: undefined, activityAt: 0, updatedAt: null })]).toEqual(["earlier", "blocked", "blocked"]); });
  test("handled stays handled, and only what waits is touched", () => { expect(st({}, { marks: { later: { ":a1": { done: true, said: OLD, until: T * 2 } } } })).toBe("done"); for (const s of ["working", "done", "failed"]) expect(stateOf(s, w())).toBe(s); });
  test("a Codex terminal's words, and a Codex session by its record", () => { expect(stateOf("blocked", { kind: "tmux", name: "cx-1", activity: T, agent: { event: "needs", at: OLD } })).toBe("earlier"); expect([longSilent({ kind: "codex", mtime: OLD }, T), longSilent({ kind: "codex", mtime: T }, T)]).toEqual([true, false]); });
  const list = (d: any) => { const g = listRows({ jobs: [], codex: [], tmux: [], projects: [], ...d }, { jobs: d.jobs || [], jobState: (j: any) => stateOf(j.state, j), cxState: (c: any) => c.state, cxTmux: () => null, tmuxNeeds: () => false, cxLinked: () => false, needsText: (n: any) => n || "", outText: () => "", aside: () => "", now: T }); return g; };
  test("the one list: in `earlier`, once, and not counted", () => { const g = list({ jobs: [w(), w({ id: "a2", name: "b", saidAt: T - H }), w({ id: "a3", name: "c", phase: "waiting" })] }); expect([names(g.earlier), names(g.needs).sort(), counts(g).needs, names(flat(g)).length]).toEqual([["a"], ["b", "c"], 2, 3]); });
  test("…a decision asked for in a report", () => {
    const of = (said: number, s: any = {}, o: any = {}) => { const g = list({ projects: [project("1", [thread("x", "idle", { id: "s1", report: { n: 1, at: said, said, needs: ["A?"] }, ...o })])], jobs: s && [w({ id: "s1", state: "done", saidAt: said, ...s })] }); return where(g, "P1/x")[0]; };
    expect([of(OLD), of(T - H), of(OLD, { saidAt: T }), of(OLD, null), of(T - H, null), of(OLD, { phase: "waiting" }, { state: "asking" })]).toEqual(["earlier", "needs", "needs", "earlier", "needs", "needs"]);
  });
  test("…a coordinator: a thread at work does not disappear with it", () => {
    const of = (o: any) => list({ projects: [project("1", [thread("run", "working"), thread("rest", "idle")], { coordinator: { id: "c-1", state: "done", last: "NEEDS YOU: A?", said: OLD } })], jobs: [w({ id: "c-1", state: "done", ...o })] });
    const g = of({}); expect([names(g.earlier), names(g.earlier[0].kids), names(g.working), g.working[0].alone, counts(g).needs, names(flat(g)).length]).toEqual([["P1"], ["P1/rest"], ["P1/run"], true, 0, 3]); expect(names(of({ saidAt: T }).needs)).toEqual(["P1"]);
  });
});
