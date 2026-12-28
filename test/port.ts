// Some tests start a server and need to listen on a local port. Where that is not allowed (a sandbox), they are skipped, and say so.
import { test } from "bun:test";
export const canListen = (() => { try { Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") }).stop(true); return true; } catch { return false; } })();
/** `test`, or a skipped one with the reason in its name. */
export function portTest(name: string, f: () => Promise<void>, ms?: number) { if (canListen) test(name, f, ms); else test.skip(`${name} — SKIPPED: listening on a local port is not allowed here`, f); }
portTest.concurrent = (name: string, f: () => Promise<void>, ms?: number) => { if (canListen) test.concurrent(name, f, ms); else portTest(name, f, ms); };
if (!canListen) console.warn("Listening on a local port is not allowed here: the tests that start a server are skipped.");
