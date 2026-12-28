#!/usr/bin/env bun
// Quarterdeck self-check: walks the paths that break when Claude Code or Codex change their screens or files —
// a question as buttons, answering it, sending a message, the conversation stream, closing a session, and (optional)
// a Codex session — against the Quarterdeck running on THIS machine, with throw-away sessions it removes again.
//
//   bun scripts/selfcheck.ts --cwd <folder> [--url http://127.0.0.1:7690] [--codex] [--json]
//
// <folder>: an empty folder you have trusted in Claude Code (run `claude` there once) — and, for --codex, in Codex.
// Costs one short Haiku conversation (and one short Codex turn). Exit code 0 = everything passed.
// The server can run this weekly and push when something fails: "selfCheck" in the config (see README).
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { SELF_NAME } from "../lib/selfname";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const URL0 = (arg("--url") || "http://127.0.0.1:7690").replace(/\/$/, ""), CWD = arg("--cwd") || "", JSON_OUT = process.argv.includes("--json"), CODEX = process.argv.includes("--codex");
const HOME = homedir();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Res = { name: string; ok: boolean; detail: string; ms: number; skipped?: boolean };
const results: Res[] = [];
const log = (s: string) => { if (!JSON_OUT) console.log(s); };

async function api(path: string, body?: unknown): Promise<any> {
  const r = await fetch(URL0 + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || d.out || `${r.status} ${r.statusText}`);
  return d;
}
async function until<T>(what: string, secs: number, f: () => Promise<T | null | undefined | false>): Promise<T> {
  const end = Date.now() + secs * 1000; let last = "";
  while (Date.now() < end) { try { const v = await f(); if (v) return v; } catch (e: any) { last = e?.message || String(e); } await sleep(1000); }
  throw new Error(`${what}: not within ${secs} s${last ? ` (${last})` : ""}`);
}
async function step(name: string, f: () => Promise<string | void>): Promise<boolean> {
  const t0 = Date.now();
  try { const d = (await f()) || ""; results.push({ name, ok: true, detail: d, ms: Date.now() - t0 }); log(`  ✓ ${name}${d ? " — " + d : ""}`); return true; }
  catch (e: any) { results.push({ name, ok: false, detail: String(e?.message || e).slice(0, 300), ms: Date.now() - t0 }); log(`  ✗ ${name} — ${e?.message || e}`); return false; }
}
const skip = (name: string, why: string) => { results.push({ name, ok: true, skipped: true, detail: why, ms: 0 }); log(`  – ${name} — skipped: ${why}`); };

// The conversation stream of a session: every event it has delivered so far.
function tail(query: string) {
  const evs: any[] = []; const ws = new WebSocket(URL0.replace(/^http/, "ws") + "/ws/tail?" + query);
  ws.onmessage = (m) => { try { const d = JSON.parse(String(m.data)); if (d.t === "events") evs.push(...d.evs); } catch {} };
  return { evs, close: () => { try { ws.close(); } catch {} }, has: (k: string, text: string) => evs.some((e) => e.k === k && String(e.text || "").toLowerCase().includes(text.toLowerCase())) };
}
const jobOf = async (id: string) => (await api("/api/sessions")).jobs.find((j: any) => j.id === id);

async function claudePart() {
  let id = "", sessionId = "", t: ReturnType<typeof tail> | null = null;
  const target = () => `job:${id}`;
  try {
    if (!(await step("start a session", async () => {
      const r = await api("/api/new", { cwd: CWD, name: SELF_NAME, model: "haiku", prompt:
        "This is an automated check. Use the AskUserQuestion tool right now to ask exactly one single-select question: header \"Colour\", question \"Pick a colour?\", options \"Red\" and \"Blue\". Do nothing else first. After the answer, reply with exactly: picked <the answer>" });
      if (!r.id) throw new Error("no session id in: " + String(r.out).slice(0, 120));
      id = r.id; return id;
    }))) return;
    await step("the session is listed with its transcript", async () => { sessionId = (await until("listed", 40, async () => (await jobOf(id))?.sessionId)) as string; });
    let menu: any = null;
    await step("a question arrives as buttons", async () => {
      menu = await until("menu", 90, async () => { const m = (await api("/api/prompt", { target: target() })).menu; return m && m.options?.length >= 2 ? m : null; });
      const labels = menu.options.map((o: any) => o.label);
      if (!labels.some((l: string) => /red/i.test(l)) || !labels.some((l: string) => /blue/i.test(l))) throw new Error("options read as: " + JSON.stringify(labels));
      if (menu.multiSelect) throw new Error("a single-select question was read as multi-select");
      return `${labels.length} options${menu.input ? ", text field at " + menu.input : ""}`;
    });
    await step("the session shows as waiting for you", async () => { await until("waiting", 30, async () => { const j = await jobOf(id); return j?.phase === "waiting" || (j?.phase === "idle" && j?.tempo === "blocked"); }); });
    if (sessionId) t = tail(`session=${sessionId}&target=${encodeURIComponent(target())}`);
    if (menu) await step("answering with a button reaches the session", async () => {
      const blue = menu.options.find((o: any) => /blue/i.test(o.label));
      await api("/api/keys", { target: target(), data: String(blue.n) });
      await until("reply", 90, async () => t?.has("assistant", "picked"));
      if (!t!.has("assistant", "blue")) throw new Error("the reply does not name the chosen option: " + JSON.stringify(t!.evs.filter((e) => e.k === "assistant").map((e) => e.text).slice(-1)));
      await until("menu gone", 20, async () => !(await api("/api/prompt", { target: target() })).menu);
    });
    await step("the turn is seen to end", async () => { await until("phase idle", 60, async () => (await jobOf(id))?.phase === "idle"); });
    await step("a question in the middle of a session also shows as waiting", async () => {
      await api("/api/send", { target: target(), text: "Use the AskUserQuestion tool again right now: header \"Size\", question \"Pick a size?\", options \"Small\" and \"Large\". Do nothing else first. After the answer, reply with exactly: size <the answer>" });
      const m = await until("second menu", 90, async () => { const x = (await api("/api/prompt", { target: target() })).menu; return x && x.options?.some((o: any) => /small/i.test(o.label)) ? x : null; });
      await until("waiting", 20, async () => (await jobOf(id))?.phase === "waiting");
      await api("/api/keys", { target: target(), data: String(m.options.find((o: any) => /small/i.test(o.label)).n) });
      await until("reply", 90, async () => t?.has("assistant", "size"));
      await until("phase idle", 60, async () => (await jobOf(id))?.phase === "idle");
    });
    await step("a sent message is delivered and answered", async () => {
      const r = await api("/api/send", { target: target(), text: "Reply with exactly: echo 7391" });
      if (r.stuck) throw new Error("the text stayed in the input box");
      await until("message in the conversation", 30, async () => t?.has("user", "echo 7391"));
      await until("answer", 90, async () => t?.has("assistant", "echo 7391"));
    });
  } finally {
    if (id) await step("closing a session that is open removes it", async () => {      // the stream is still open: that is the case that failed
      await api("/api/rm", { id }); await sleep(6000);
      if (await jobOf(id)) throw new Error("still listed 6 s after it was removed");
    });
    t?.close();
    if (sessionId) for (const root of readdirSync(HOME).filter((d) => /^\.claude(-|$)/.test(d))) {   // its transcript: not something to resume later
      const P = join(HOME, root, "projects"); let dirs: string[] = []; try { dirs = readdirSync(P); } catch {}
      for (const d of dirs) { const f = join(P, d, `${sessionId}.jsonl`); try { if (existsSync(f)) unlinkSync(f); } catch {} }
    }
  }
}

async function codexPart() {
  const info = (await api("/api/hello")).codex;
  if (!info) return skip("Codex", "no codex on this machine");
  let tmux = "", cid = "", t: ReturnType<typeof tail> | null = null;
  try {
    if (!(await step("Codex: start a session", async () => { tmux = (await api("/api/codex/start", { cwd: CWD, prompt: "Reply with the single word: ready", quiet: true })).tmux; return `${tmux}, codex ${info.version}`; }))) return;
    await step("Codex: the session is listed and its turn ends", async () => {
      let trusted = false;
      const c = await until("listed", 120, async () => {
        const s = await api("/api/sessions"); const hit = (s.codex || []).find((x: any) => x.tmux === tmux);
        if (!hit && !trusted) {   // a folder Codex has not seen: it asks once whether to trust it
          const scr = await api(`/api/screen?target=${encodeURIComponent("tmux:" + tmux)}`).catch(() => null);
          if (scr?.lines?.some((l: string) => /Trust this folder/i.test(l))) { trusted = true; await api("/api/keys", { target: "tmux:" + tmux, data: "\r" }); }
        }
        return hit && hit.state === "done" ? hit : null;
      });
      cid = c.id;
    });
    if (cid) await step("Codex: the conversation is readable", async () => {
      t = tail(`codex=${cid}`);
      await until("reply", 20, async () => t?.has("user", "ready") && t?.has("assistant", "ready"));
    });
  } finally {
    t?.close();
    if (tmux) Bun.spawnSync(["tmux", "kill-session", "-t", tmux]);
    if (cid) {   // its record: found by id under ~/.codex/sessions
      const root = join(HOME, ".codex", "sessions"); const walk = (d: string, depth: number) => { let ns: string[] = []; try { ns = readdirSync(d); } catch {} for (const n of ns) { const p = join(d, n); if (depth < 3) walk(p, depth + 1); else if (n.includes(cid) && n.endsWith(".jsonl")) { try { unlinkSync(p); } catch {} } } };
      walk(root, 0);
    }
  }
}

if (import.meta.main) {
  if (!CWD || !existsSync(CWD)) { console.error("usage: bun scripts/selfcheck.ts --cwd <an empty folder you have trusted in Claude Code> [--url …] [--codex] [--json]"); process.exit(2); }
  log(`Quarterdeck self-check against ${URL0}`);
  let version = "";
  if (await step("Quarterdeck answers", async () => { const h = await api("/api/hello"); version = `${h.quarterdeck?.version} · Claude Code ${h.health?.claudeVersion || "?"}`; return version; })) {
    await claudePart();
    if (CODEX) await codexPart();
  }
  const failed = results.filter((r) => !r.ok);
  if (JSON_OUT) console.log(JSON.stringify({ at: new Date().toISOString(), ok: !failed.length, version, failed: failed.map((r) => r.name), results }));
  else log(failed.length ? `\n${failed.length} of ${results.length} checks FAILED` : `\nall ${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
