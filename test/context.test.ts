// Context use and handing a session over (lib/context.ts).
import { expect, test } from "bun:test";
import { HANDOFF_ASK, ctxLimit, handoffPrompt, lastCompaction, looksLikeNote, usageOfLines } from "../lib/context";

const L = (o: unknown) => JSON.stringify(o);
const asst = (u: object, extra = {}) => L({ type: "assistant", message: { model: "claude-x", usage: u, content: [] }, ...extra });

test("context = what the last request of the main conversation sent", () => {
  const lines = [asst({ input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50, output_tokens: 99 }), L({ type: "user", message: { content: "hi" } }),
    asst({ input_tokens: 4, cache_read_input_tokens: 241996, cache_creation_input_tokens: 1075, output_tokens: 136 }), L({ type: "last-prompt" })];
  expect(usageOfLines(lines)).toEqual({ used: 243075, model: "claude-x" });
});
test("a sub-agent's requests are not the session's context", () => {
  expect(usageOfLines([asst({ input_tokens: 500 }), asst({ input_tokens: 90000 }, { isSidechain: true })])?.used).toBe(500);
  expect(usageOfLines(["not json", L({ type: "user" })])).toBeNull();
});
test("the newest compaction says how full the context was", () => {
  const t = [L({ type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto", preTokens: 300000, postTokens: 30000 } }), L({ type: "user" }),
    L({ type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto", preTokens: 367373, postTokens: 34959 } }), L({ type: "assistant" })].join("\n");
  expect(lastCompaction(t)).toEqual({ pre: 367373, post: 34959, trigger: "auto" });
  expect(lastCompaction("nothing here")).toBeNull();
});
test("the handoff: the old session is asked for a note, the new one starts from it", () => {
  expect(HANDOFF_ASK).toContain("Do not start or change any work");
  const p = handoffPrompt("firmware", "## Goal\nShip 1.6.1", "The earlier session worked on branch wt-a.");
  expect(p).toContain('earlier session ("firmware")'); expect(p).toContain("## Goal\nShip 1.6.1"); expect(p).toContain("branch wt-a"); expect(p).toContain("wait for their go-ahead"); expect(p).toContain("do not search outside it");
  expect(looksLikeNote("ok, written")).toBe(false); expect(looksLikeNote("x".repeat(400))).toBe(true);
});
test("the limit is where the session compacted last, unless it has grown past that", () => {
  expect(ctxLimit(352293, 363825)).toBe(363825);
  expect(ctxLimit(509422, 377724)).toBe(970000);     // past its old limit: a larger window now
  expect(ctxLimit(962305, undefined)).toBe(970000);
  expect(ctxLimit(120000, undefined)).toBeUndefined();
});
