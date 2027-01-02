// Coordinated projects: the parts that need no server (lib/projects.ts).
import { expect, test } from "bun:test";
import { Limiter, adoptPrompt, coordinatorPrompt, needsUser, parseQd, reviewTask, stillWorkingText, showHow, threadBrief, threadName, threadOpen, threadState, type Project, type Thread } from "../lib/projects";

const p: Project = { id: "ab12cd", name: "Word counter", instructions: "Python 3.11, no dependencies.", roots: [{ node: "", cwd: "/home/me/wc" }], maxThreads: 4, mode: "auto", coordinator: null, threads: [], notes: ["tests use unittest"], created: 0 };
const label = (n: string) => (n ? n.toUpperCase() : "Desk");

test("qd arguments: flags anywhere, the rest is the text", () => {
  expect(parseQd(["start", "--agent", "codex", "--name", "tests", "write", "the tests"])).toEqual({ cmd: "start", flags: { agent: "codex", name: "tests" }, rest: ["write", "the tests"] });
  expect(parseQd(["start", "do it", "--name", "x", "--on", "gpu"]).flags).toEqual({ name: "x", on: "gpu" });
  expect(parseQd(["send", "tests", "use --name in the message"]).rest).toEqual(["tests", "use --name in the message"]);
  expect(parseQd([]).cmd).toBe("");
});
test("thread names are short and plain", () => {
  expect(threadName("Fix Words!")).toBe("fix-words");
  expect(threadName("  ../../etc ")).toBe("etc");
  expect(threadName("x".repeat(60)).length).toBe(24);
  expect(threadName("盒子 1 固件")).toBe("盒子-1-固件");                          // any script, not only Latin
});
test("a Claude thread's state follows its session", () => {
  const t: Thread = { name: "a", agent: "claude", node: "", at: 1000, id: "abc123" };
  expect(threadState(t, { phase: "working" }, undefined)).toBe("working");
  expect(threadState(t, { phase: "waiting" }, undefined)).toBe("asking");
  expect(threadState(t, { phase: "idle" }, undefined)).toBe("idle");
  expect(threadState(t, undefined, undefined, 20_000)).toBe("starting");     // not listed yet
  expect(threadState(t, undefined, undefined, 200_000)).toBe("gone");
});
test("a Codex thread is 'starting' until Codex has written its record", () => {
  const t: Thread = { name: "b", agent: "codex", node: "", at: 0, tmux: "cx-1" };
  expect(threadState(t, undefined, undefined, 60_000)).toBe("starting");
  expect(threadState(t, undefined, { state: "working" })).toBe("working");
  expect(threadState(t, undefined, { state: "done" })).toBe("idle");
  expect(threadState(t, undefined, undefined, 20 * 60_000)).toBe("gone");
});
test("the limiter allows a number of round trips per hour and then refuses", () => {
  const l = new Limiter(3, 1000);
  expect([l.hit(0), l.hit(10), l.hit(20), l.hit(30)]).toEqual([true, true, true, false]);
  expect(l.hit(2000)).toBe(true);                                             // the window has moved on
});
test("the coordinator is told its command, its limits and who answers what", () => {
  const s = coordinatorPrompt(p, "QD -p ab12cd", label);
  expect(s).toContain("QD -p ab12cd start --agent claude|codex --name <short-name> \"task\"");
  expect(s).toContain("At most 4 threads");
  expect(s).toContain("NEEDS YOU:");
  expect(s).toContain("merged by the user");
  expect(s).toContain("Python 3.11, no dependencies.");
  expect(s).not.toContain("--on <machine>");                                  // one machine: nothing to choose
  const two = coordinatorPrompt({ ...p, roots: [...p.roots, { node: "gpu", cwd: "/srv/wc" }] }, "QD", label);
  expect(two).toContain("--on <machine>"); expect(two).toContain("Desk (/home/me/wc), GPU (/srv/wc)");
});
test("a thread gets the project's instructions, its notes and its task", () => {
  const s = threadBrief(p, "tests", "Write tests for count_words.");
  expect(s).toContain('worker thread "tests"'); expect(s).toContain("- #1 (coordinator, date not known): tests use unittest"); expect(s).toContain("Your task:\nWrite tests for count_words.");
  expect(s).toContain("do not use a question tool");
});
test("only a message that asks for the user is worth a push", () => {
  expect(needsUser("Both threads finished.\n\nNEEDS YOU: should top() be fixed?")).toBe(true);
  expect(needsUser("**NEEDS YOU:** run the merge")).toBe(true);
  expect(needsUser("Nothing needs you right now.")).toBe(false);
  expect(needsUser("")).toBe(false);
});

test("an existing conversation that is made the coordinator is told its threads and not to start anything", () => {
  const s = adoptPrompt({ ...p, threads: [{ name: "固件", agent: "claude", node: "", at: 0, id: "a1b2c3" }, { name: "server", agent: "claude", node: "", at: 0, id: "d4e5f6" }] }, "QD -p ab12cd", label);
  expect(s.startsWith("[from Quarterdeck]")).toBe(true);
  expect(s).toContain("These existing sessions are its threads: 固件, server.");
  expect(s).toContain("QD -p ab12cd send <name>"); expect(s).toContain("NEEDS YOU:");
  expect(s).toContain("do not start anything because of this message");
});

test("a finished thread does not count; a closed one neither", () => {
  const t: any = { name: "a", agent: "claude", node: "", at: 0 };
  expect(threadOpen(t, "idle")).toBe(true);
  expect(threadOpen({ ...t, done: 1 }, "idle")).toBe(false);
  expect(threadOpen(t, "gone")).toBe(false);
});
test("both prompts teach task-shaped threads and the done command", () => {
  const p: any = { id: "x", name: "P", instructions: "", roots: [{ node: "", cwd: "/p" }], maxThreads: 4, mode: "auto", coordinator: null, threads: [], notes: [], created: 0 };
  for (const text of [coordinatorPrompt(p, "qd", () => "here"), adoptPrompt(p, "qd", () => "here")]) {
    expect(text).toContain("qd done <name>");
    expect(text).toContain("A thread is for a task, not for ever");
  }
});

test("a Codex thread whose terminal shows a question is asking, with or without a record", () => {
  const t: any = { name: "r", agent: "codex", node: "", at: Date.now(), tmux: "cx-1" };
  expect(threadState(t, undefined, { asking: true } as any)).toBe("asking");
  expect(threadState(t, undefined, { state: "working", asking: true } as any)).toBe("asking");
  expect(threadState(t, undefined, { state: "working" })).toBe("working");
});
test("a reviewer is told to look at a copy and never to write into the repository", () => {
  const text = reviewTask("mul", "/p", "worktree-mul", 2, "did things");
  expect(text).toContain("git -C \"/p\" archive refs/heads/worktree-mul");
  expect(text).toContain("REVIEW of mul: OK");
  expect(reviewTask("cx", "/p", "", 0, "")).toContain("git -C \"/p\" status --short");
});

test("the note about a thread that is long at work names the thread and how to look", () => {
  const text = stillWorkingText("loco", 50, 20, "training epoch 3");
  expect(text).toContain("Thread loco has been working for 50 minutes");
  expect(text).toContain("20 minutes old");
  expect(text).toContain('read loco');
  expect(stillWorkingText("a", 45, null, "")).not.toContain("old");
});

test("every starting text says once how a file is shown to the user, with the session's own command, and not where there is no command", () => {
  const p = { id: "ab12cd", name: "Word count", instructions: "", roots: [{ node: "", cwd: "/x" }], maxThreads: 4, mode: "auto", coordinator: null, threads: [], notes: [], created: 1 } as unknown as Project, times = (s: string, x: string) => s.split(x).length - 1, here = () => "here";
  const QD = '"/opt/bun" "/opt/qd" --port 7690 --box "/tmp/b" -p ab12cd --as tests.k1'; for (const s of [threadBrief(p, "tests", "Count.", QD), threadBrief(p, "tests", "Count.", QD).split("\nYour task:")[0]!, coordinatorPrompt(p, QD, here), adoptPrompt(p, QD, here)]) { expect(times(s, `  ${QD} show 'file'\n`)).toBe(1); for (const x of ["a picture, a PDF, a text or Markdown file", "name it in your message", "Never ask them to open a path on a machine", "one file each time", "(web page, Office file, archive, video): name the file with its path and say that it cannot be shown here"]) expect([x, times(s, x)]).toEqual([x, 1]); }      // the second is what a handed-over thread gets
  expect(showHow("")).toBe(""); expect(threadBrief(p, "tests", "Count.")).not.toContain("show 'file'"); expect(showHow(QD).split("\n").length).toBeLessThan(7);
});
