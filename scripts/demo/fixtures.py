import json
"""Fictional data for the README screenshots. Nothing here comes from a real machine or session."""
import time, datetime, os

# QD_DEMO_NOW=2027-01-02T09:30 (local time) moves the clock of the made-up data and of the page (page_for in shots.py) to that moment
SHIFT = int((datetime.datetime.fromisoformat(os.environ["QD_DEMO_NOW"]).timestamp() - time.time()) * 1000) if os.environ.get("QD_DEMO_NOW") else 0
NOW = int(time.time() * 1000) + SHIFT; CLOCK = datetime.datetime.fromtimestamp(NOW / 1000)
def iso(mins_ago): return datetime.datetime.utcfromtimestamp((NOW - mins_ago * 60_000) / 1000).strftime("%Y-%m-%dT%H:%M:%S.000Z")
H = "/Users/alex"

def job(id, name, state, detail, cwd, mins, needs=None, output=None, phase=None, tempo="idle", profile="default"):
    return {"kind": "job", "id": id, "sessionId": f"{id}-0000-4000-8000-000000000000", "name": name, "state": state, "tempo": tempo,
            "detail": detail, "needs": needs, "output": output, "intent": name, "cwd": cwd, "createdAt": iso(mins + 90), "updatedAt": iso(mins),
            "profile": profile, "phase": phase or ("working" if state == "working" else "idle"), "activityAt": NOW - mins * 60_000}
def transcript(id, title, prompt, cwd, mins):
    return {"kind": "transcript", "sessionId": f"{id}-0000-4000-8000-000000000000", "title": title, "cwd": cwd, "lastPrompt": prompt, "mtime": NOW - mins * 60_000, "size": 180000, "project": "p"}
def machine(node, label, disk, load, cpus, mem=None, gpu=None, claude="2.1.358"):
    return {"node": {"id": node, "label": label}, "codex": {"version": "0.180.0", "install": "npm", "latest": "0.180.0"}, "quarterdeck": {"version": "0.5.0", "build": "demo00000000", "protocol": 3, "startedAt": NOW - 86400_000},
            "health": {"at": NOW, "hostname": label, "platform": "x", "cpus": cpus, "load1": load, "uptimeS": 400000,
                       "disk": {"path": H, "freePct": disk, "freeGB": round(disk * 9.3, 1), "totalGB": 930, "low": disk < 10},
                       "mem": {"usedPct": mem if mem is not None else -1, "totalGB": 64}, "gpu": gpu or [], "claudeVersion": claude}}
ACCOUNTS = [{"id": "default", "dir": "~/.claude", "isDefault": True, "loggedIn": True, "email": "alex@example.com", "planTier": "max", "loginExpiresAt": "2027-01-18T10:00:00Z"},
            {"id": "work", "dir": "~/.claude-work", "isDefault": False, "loggedIn": True, "email": "alex@acme.example", "planTier": "team", "loginExpiresAt": "2027-01-09T10:00:00Z"}]

PAY = job("a41c07e2", "payments webhook retries", "blocked", "retry policy drafted; one decision open", f"{H}/code/shop-api", 3,
          needs="Stripe marks an event failed after 3 attempts. Keep 3 retries with backoff, or raise to 5?", phase="waiting", tempo="blocked", profile="work")
LOCAL_JOBS = [
    PAY,
    job("7be2190d", "flaky checkout test", "working", "bisecting: 6 of 9 commits checked", f"{H}/code/shop-web", 0, phase="working", tempo="active"),
    job("c0ffee12", "dependency upgrade plan", "done", "plan ready: 14 packages, 2 need code changes", f"{H}/code/shop-api", 42,
        output="Upgrade plan written to docs/upgrade-2027-01.md: 12 packages are drop-in, 2 (the ORM and the queue client) need small code changes."),
    job("d15ea5e0", "changelog for 3.8", "done", "changelog drafted from 61 merged PRs", f"{H}/code/shop-api", 190,
        output="CHANGELOG.md updated for 3.8: 9 features, 23 fixes, 2 breaking changes called out at the top."),
    job("0b5e55ed", "landing page copy", "done", "three headline options, hero rewritten", f"{H}/code/site", 300, output="Rewrote the hero and added three headline options."),
]
LAPTOP_JOBS = [job("51de0a11", "search indexing speedup", "working", "profiling the tokenizer; first fix gives 2.1× on the sample", f"{H}/code/search", 1, phase="working", tempo="active"),
               job("ab12cd34", "docs link check", "done", "4 dead links fixed", f"{H}/code/docs", 600, output="Fixed 4 dead links; 212 links checked.")]
GPU_JOBS = [job("9f00d1e5", "nightly eval sweep", "working", "run 37 of 120 · best so far 0.812", "/home/alex/eval", 0, phase="working", tempo="active"),
            job("e7a11ed0", "dataset dedup", "done", "removed 3.1% near-duplicates", "/home/alex/data", 800, output="Deduplicated: 3.1% near-duplicates removed, report in out/dedup.md.")]

# A coordinated project: one conversation (the coordinator) that hands work to threads — Claude Code and Codex, on two machines.
COORD = job("c0de0001", "Release 3.9 · coordinator", "done", "webhooks fix ready to merge; tests thread running; load test on the GPU box", f"{H}/code/shop-api", 1, phase="idle")
COORD["ctx"] = {"used": 118000, "limit": 367000, "compactions": 1}
T_WEB = job("7e5d0001", "Release 3.9 · webhooks", "done", "duplicate delivery fixed; 3 tests pass; committed on its branch", f"{H}/code/shop-api", 6, phase="idle",
            output="The duplicate is fixed and covered by three tests. Committed as 4c1e9aa on worktree-webhooks.")
T_WEB["wt"] = {"path": f"{H}/code/shop-api/.claude/worktrees/webhooks", "branch": "worktree-webhooks", "origin": f"{H}/code/shop-api"}; T_WEB["ctx"] = {"used": 301000, "limit": 367000, "compactions": 2}
T_LOAD = job("9a1d0002", "Release 3.9 · load-test", "working", "replaying 40k recorded events against the new handler", "/home/alex/shop-api", 0, phase="working", tempo="active")
LOCAL_JOBS += [COORD, T_WEB]; GPU_JOBS.insert(0, T_LOAD)
CODEX = [{"kind": "codex", "last": "suite written; running it against the fix: 14 of 22 cases", "id": "01a2b3c4-0000-7000-8000-00000000c0de", "title": "Write regression tests for the webhook handler", "cwd": f"{H}/code/shop-api", "mtime": NOW - 40_000, "state": "working", "version": "0.180.0", "tmux": "cx-7f3a"}]
PROJECT = {"id": "5e1ec7", "name": "Release 3.9", "instructions": "Node 22, TypeScript. Tests with vitest. Nothing ships on a Friday.", "roots": [{"node": "", "cwd": f"{H}/code/shop-api"}, {"node": "gpu", "cwd": "/home/alex/shop-api"}],
           "maxThreads": 4, "paused": "", "notes": 2, "trips": 7, "tripsMax": 40,
           "coordinator": {"id": "c0de0001", "state": "done", "last": "The webhooks fix is **ready to merge**: the duplicate delivery is gone and three tests cover it. `tests` (Codex) is writing the regression suite, and `load-test` is replaying 40k recorded events on the GPU box.\n\nNEEDS YOU: the fix changes the idempotency window from 60 seconds to 72 hours, which means about 2 GB more in the cache. Keep 72 hours, or use 24?"},
           "threads": [{"name": "webhooks", "agent": "claude", "node": "", "id": "7e5d0001", "state": "idle", "note": "duplicate delivery fixed; 3 tests pass; committed on its branch", "at": NOW - 3600_000,
                        "land": {"branch": "worktree-webhooks", "root": f"{H}/code/shop-api", "ahead": 2, "stat": "3 files changed, 41 insertions(+), 9 deletions(-)", "uncommitted": 0, "head": "4c1e9aa"}},
                       {"name": "tests", "agent": "codex", "node": "", "tmux": "cx-7f3a", "codexId": "01a2b3c4-0000-7000-8000-00000000c0de", "state": "working", "note": "", "at": NOW - 900_000, "land": None},
                       {"name": "load-test", "agent": "claude", "node": "gpu", "id": "9a1d0002", "state": "working", "note": "replaying 40k recorded events against the new handler", "at": NOW - 600_000, "land": None}]}
SESSIONS = {"codex": CODEX, "projects": [PROJECT], "marks": {"pinned": {}, "handled": {":c0ffee12": NOW + 1, ":d15ea5e0": NOW + 1, ":0b5e55ed": NOW + 1}}, "handoffs": {}, "jobs": LOCAL_JOBS, "transcripts": [transcript("11aa22bb", "release checklist", "walk me through the release checklist", f"{H}/code/shop-api", 75),
                                               transcript("33cc44dd", "why is CI slow", "why did CI go from 6 to 14 minutes?", f"{H}/code/shop-web", 400)],
            "tmux": [{"kind": "tmux", "name": "dev", "windows": 3, "attached": 1, "activity": NOW - 240_000, "path": f"{H}/code/shop-web", "command": "zsh"}],
            "cwds": [f"{H}/code/shop-api", f"{H}/code/shop-web"], "ptys": [], "accounts": ACCOUNTS, "machine": machine("desk", "Desk", 41.5, 2.3, 12),
            "push": {"devices": 2, "lost": None}, "who": "alex@example.com", "now": NOW}
FLEET = {"self": {"id": "desk", "label": "Desk"}, "nodes": [
    {"id": "laptop", "label": "Laptop", "online": True, "lastOk": NOW, "error": "", "data": {"jobs": LAPTOP_JOBS, "transcripts": [], "tmux": [], "cwds": [], "ptys": [], "accounts": ACCOUNTS[:1], "machine": machine("laptop", "Laptop", 22.8, 1.1, 10)}},
    {"id": "gpu", "label": "GPU box", "online": True, "lastOk": NOW, "error": "", "data": {"jobs": GPU_JOBS, "transcripts": [], "tmux": [], "cwds": [], "ptys": [], "accounts": ACCOUNTS[:1],
        "machine": machine("gpu", "GPU box", 63.0, 7.4, 64, mem=38, gpu=[{"name": "RTX", "utilPct": 96, "memUsedGB": 21.4, "memTotalGB": 24}])}}]}
def _days():
    out = []; vals = [310, 120, 540, 60, 480, 910, 150, 270, 90, 330, 420, 760, 280, 390]
    for i, v in enumerate(vals):
        d = CLOCK.date() - datetime.timedelta(days=13 - i)
        out.append({"date": d.isoformat(), "out": v * 1000, "inp": v * 40_000, "cr": v * 180_000, "turns": v // 2, "prompts": v // 14, "tools": v, "sessions": 3 + (v % 9), "models": {"opus": v * 800, "haiku": v * 200}})
    return out
STATS = {"ready": True, "updatedAt": NOW - 120_000, "days": _days(), "quota": None,
         "top": [{"name": "nightly eval sweep", "href": "#/job/9f00d1e5/gpu", "tokens": 1_240_000}, {"name": "flaky checkout test", "href": "#/job/7be2190d", "tokens": 610_000},
                 {"name": "payments webhook retries", "href": "#/job/a41c07e2", "tokens": 388_000}, {"name": "dependency upgrade plan", "href": "#/job/c0ffee12", "tokens": 212_000}]}

def ev(k, i, mins, **kw): return {"k": k, "id": f"e{i}", "ts": iso(mins), **kw}
CHAT = [
    ev("user", 1, 14, text="Our Stripe webhook handler sometimes processes the same event twice. Find out why and fix it, then look at the retry policy."),
    ev("assistant", 2, 14, text="I'll look at the handler and the delivery log first."),
    ev("tool", 3, 13, name="Bash", summary="grep -rn \"event.id\" src/webhooks/", input="{\n  \"command\": \"grep -rn \\\"event.id\\\" src/webhooks/\"\n}", toolId="t1"),
    ev("result", 4, 13, toolId="t1", text="src/webhooks/stripe.ts:41:  const seen = await cache.get(event.id)\nsrc/webhooks/stripe.ts:58:  await cache.set(event.id, 1, { ttl: 60 })", isError=False),
    ev("tool", 5, 12, name="Read", summary="src/webhooks/stripe.ts", input="{\n  \"file_path\": \"src/webhooks/stripe.ts\"\n}", toolId="t2"),
    ev("result", 6, 12, toolId="t2", text="(92 lines)", isError=False),
    ev("assistant", 7, 11, text="Found it. The handler marks an event as seen **after** it has done the work, and only for 60 seconds:\n\n| | Before | After |\n|---|---|---|\n| When it is marked | after processing | before processing |\n| How long | 60 s | 72 h (Stripe's retry window) |\n| Two deliveries at once | both run | the second one stops |\n\nSo a slow run plus Stripe's own retry gave two full runs."),
    ev("tool", 8, 9, name="Edit", summary="src/webhooks/stripe.ts", input="{\n  \"file_path\": \"src/webhooks/stripe.ts\"\n}", toolId="t3"),
    ev("result", 9, 9, toolId="t3", text="The file src/webhooks/stripe.ts has been updated.", isError=False),
    ev("tool", 10, 7, name="Bash", summary="npm test -- webhooks", input="{\n  \"command\": \"npm test -- webhooks\"\n}", toolId="t4"),
    ev("result", 11, 7, toolId="t4", text="PASS  test/webhooks/stripe.test.ts\n  ✓ processes an event once (31 ms)\n  ✓ second delivery of the same event is ignored (12 ms)\n  ✓ two deliveries at the same time: one runs (44 ms)\n\nTests: 3 passed, 3 total", isError=False),
    ev("assistant", 12, 4, text="The duplicate is fixed and covered by three tests.\n\nOne decision is yours: the retry policy. Stripe gives up on an event after its own schedule, but **our** worker marks a job failed after 3 attempts."),
]
def signed(m):
    """A menu as a machine sends it (menu.ts): with the dialog's lines, and what each option is. The checks change title, labels and the state only."""
    if not m or m.get("sure") is False: return m and {"field": None, "screen": m["title"].split("\n"), "from": 0, "options": [], "multiSelect": False, "hasTabs": False, **m}
    inp = m.get("input"); box = "[ ] " if m.get("multiSelect") else ""; opts = [{"kind": "field" if o["n"] == inp else "option", **o, "text": f'    {o["n"]}. {box}{o["label"]}' + ("\n       " + o["desc"] if o.get("desc") else "")} for o in m["options"]]
    head = m["title"].split("\n"); foot = "enter to submit · ctrl+g to edit in Vim · esc to cancel" if m.get("typing") else "enter to confirm · esc to cancel" if m.get("onSubmit") else "enter to select · esc to cancel"
    own = next((o for o in opts if o["kind"] != "option"), None); said = None if not own else "" if own["label"].startswith("Type something") else "".join(own["label"].split())
    return {**m, "field": said, "sure": True, "from": len(head), "options": opts, "screen": [*head, *[l for o in opts for l in o["text"].split("\n")], "", "  " + foot]}
MENU = {"title": "How many retries should the worker make before it marks a webhook job failed?", "tabs": "", "footer": "", "multiSelect": False, "hasTabs": False,
        "options": [{"n": 1, "label": "Keep 3, add backoff (recommended)", "desc": "1 s, 10 s, 60 s — covers short outages", "selected": True, "checked": None},
                    {"n": 2, "label": "Raise to 5", "desc": "adds 5 min and 30 min — covers a deploy", "selected": False, "checked": None},
                    {"n": 3, "label": "Leave as it is", "desc": "3 attempts, no backoff", "selected": False, "checked": None},
                    {"n": 4, "label": "Type something else", "desc": "", "selected": False, "checked": None}],
        "input": 4, "typing": False, "onSubmit": False}
LIVE_TEXT = ("With backoff in place, a short outage on our side no longer turns into a failed job.\n\nWhat changes:\n\n"
             "1. Attempt 1 runs at once, as before.\n2. Attempt 2 waits 1 second, attempt 3 waits 10 seconds.\n3. After the third failure the job is parked and you get a notification.\n\n"
             "Nothing changes for events that succeed the first time, which is 99.4% of them in last month's log.")
CHANGES = {"files": [{"path": f"{H}/code/shop-api/src/webhooks/stripe.ts", "rel": "src/webhooks/stripe.ts", "repo": "shop-api", "last": iso(9), "tool": "Edit", "n": 2, "status": "M", "add": 9, "del": 4,
    "diff": "diff --git a/src/webhooks/stripe.ts b/src/webhooks/stripe.ts\n--- a/src/webhooks/stripe.ts\n+++ b/src/webhooks/stripe.ts\n@@ -38,12 +38,17 @@ export async function handle(event: Stripe.Event) {\n-  const seen = await cache.get(event.id)\n-  if (seen) return\n+  // Claim the event before doing any work: a second delivery (Stripe's retry, or two workers at once)\n+  // must stop here, not after the order has been touched.\n+  const claimed = await cache.setIfAbsent(event.id, 1, { ttl: RETRY_WINDOW })\n+  if (!claimed) return\n \n   await applyToOrder(event)\n-  await cache.set(event.id, 1, { ttl: 60 })\n+  metrics.count(\"webhook.processed\", { type: event.type })\n }\n"},
    {"path": f"{H}/code/shop-api/test/webhooks/stripe.test.ts", "rel": "test/webhooks/stripe.test.ts", "repo": "shop-api", "last": iso(8), "tool": "Write", "n": 1, "status": "new", "add": 41, "del": 0,
     "diff": "+import { handle } from \"../../src/webhooks/stripe\"\n+\n+test(\"second delivery of the same event is ignored\", async () => {\n+  await handle(event)\n+  await handle(event)\n+  expect(orders.updates).toBe(1)\n+})"}]}
PROJECTS = {"home": H, "projects": [
    {"path": f"{H}/code/shop-api", "name": "shop-api", "src": "recent", "git": True, "claudeMd": True, "trust": "yes"},
    {"path": f"{H}/code/shop-web", "name": "shop-web", "src": "recent", "git": True, "claudeMd": True, "trust": "yes"},
    {"path": f"{H}/code/search", "name": "search", "src": "root", "git": True, "claudeMd": False, "trust": "yes"},
    {"path": f"{H}/code/site", "name": "site", "src": "root", "git": True, "claudeMd": False, "trust": "yes"},
    {"path": f"{H}/code/experiments", "name": "experiments", "src": "root", "git": True, "claudeMd": False, "trust": "parent"},
    {"path": f"{H}/code/shop-api/legacy", "name": "legacy", "src": "trusted", "git": False, "claudeMd": False, "trust": "yes"}]}
MEMORY = {"dir": f"{H}/code/shop-api", "trust": "yes", "layers": [
    {"label": "global", "path": "~/.claude/CLAUDE.md", "bytes": 6200},
    {"label": "parent", "path": "~/code/CLAUDE.md", "bytes": 3100},
    {"label": "this folder", "path": "~/code/shop-api/CLAUDE.md", "bytes": 9400},
    {"label": "this folder rules", "path": "~/code/shop-api/.claude/rules/", "bytes": 12800, "note": "6 rule files (some load only for matching paths)"},
    {"label": "auto-memory", "path": "~/.claude/projects/-Users-alex-code-shop-api/memory/MEMORY.md", "bytes": 1400, "note": "11 index lines · 9 topic files"}]}
TERMINAL = ("\x1b[2J\x1b[H\x1b[38;5;208m●\x1b[0m The duplicate is fixed and covered by three tests.\r\n\r\n"
            "  One decision is yours: the retry policy.\r\n\r\n"
            "\x1b[2m────────────────────────────────────────────────────────────────────────\x1b[0m\r\n"
            " \x1b[1mHow many retries should the worker make before it marks a webhook job failed?\x1b[0m\r\n\r\n"
            " \x1b[36m❯ 1. Keep 3, add backoff (recommended)\x1b[0m\r\n      1 s, 10 s, 60 s — covers short outages\r\n"
            "   2. Raise to 5\r\n      adds 5 min and 30 min — covers a deploy\r\n"
            "   3. Leave as it is\r\n      3 attempts, no backoff\r\n\r\n"
            "\x1b[2m Enter to select · ↑/↓ to navigate · Esc to cancel\x1b[0m\r\n")

# The coordinator's conversation: a request, threads started and instructed with qd, a report, what needs the user.
QD = '"/usr/local/bin/bun" "/Users/alex/quarterdeck/scripts/qd" --port 7690 -p 5e1ec7'
def qd(cmd): return json.dumps({"command": QD + " " + cmd}, indent=1)
COORD_CHAT = [
    ev("user", 201, 62, text="Release 3.9 has one blocker: the Stripe webhook handler sometimes processes an event twice. Get it fixed and covered by tests, and check the fix under load before we ship. Use Codex for the tests."),
    ev("tool", 202, 61, name="Bash", summary="qd start webhooks", input=qd('start --agent claude --name webhooks "Find out why the Stripe webhook handler processes some events twice and fix it. Keep the change small; add the tests that prove it."'), toolId="q1"),
    ev("result", 203, 61, toolId="q1", text="started webhooks [claude on Desk]. A report arrives here when it stops.", isError=False),
    ev("tool", 204, 61, name="Bash", summary="qd start tests", input=qd('start --agent codex --name tests "Write a regression suite for the webhook handler: one delivery, a repeated delivery, two at the same time, a delivery after a restart."'), toolId="q2"),
    ev("result", 205, 61, toolId="q2", text="started tests [codex on Desk]. A report arrives here when it stops.", isError=False),
    ev("assistant", 206, 60, text="Two threads are on it: `webhooks` (Claude) is finding and fixing the duplicate, `tests` (Codex) is writing the regression suite. I'll start the load test once there is a fix to test."),
    ev("user", 207, 9, text="[report from thread webhooks (claude)] It has stopped. Its last message:\nThe duplicate is fixed and covered by three tests.\n\nThe handler marked an event as seen **after** doing the work, and only for 60 seconds, so a second delivery during a slow run went through. It now marks first and keeps the mark for 72 hours. Committed as `4c1e9aa` on `worktree-webhooks`; nothing is merged."),
    ev("tool", 208, 8, name="Bash", summary="qd start load-test", input=qd('start --agent claude --name load-test --on "GPU box" "Replay the 40k recorded webhook events against the handler on branch worktree-webhooks and report duplicates, errors and p95 latency."'), toolId="q3"),
    ev("result", 209, 8, toolId="q3", text="started load-test [claude on GPU box]. A report arrives here when it stops.", isError=False),
    ev("tool", 210, 8, name="Bash", summary="qd send tests", input=qd('send tests "The fix is on branch worktree-webhooks (4c1e9aa): events are now marked before processing and for 72 hours. Run your suite against that branch."'), toolId="q4"),
    ev("result", 211, 8, toolId="q4", text="sent to tests", isError=False),
    ev("assistant", 212, 7, text="The webhooks fix is **ready to merge**: the duplicate delivery is gone and three tests cover it. `tests` (Codex) is writing the regression suite, and `load-test` is replaying 40k recorded events on the GPU box.\n\nNEEDS YOU: the fix changes the idempotency window from 60 seconds to 72 hours, which means about 2 GB more in the cache. Keep 72 hours, or use 24?"),
]

# ── The home page: every state it has to show (HOME_*), and a day on which nothing waits (QUIET_*) ──
# All of it invented, like the rest. Four projects on two machines, two sessions of the user's own that ask, three that run.
import copy
def _wt(name, repo, ahead, stat, head, files): return {"branch": f"worktree-{name}", "root": f"{H}/code/{repo}", "ahead": ahead, "stat": stat, "uncommitted": 0, "head": head, "files": files}
def _th(name, id, state, note, mins, agent="claude", node="", land=None, **kw):
    return {"name": name, "title": "", "agent": agent, "node": node, "id": id, "state": state, "note": note, "at": NOW - mins * 60_000, "since": NOW - mins * 60_000 if state == "working" else 0, "quiet": None, "use": None, "overlap": [], "land": land, **kw}
def _done(*names): return [_th(n, f"dd{i:02d}{sum(map(ord, n)):04d}", "done", "", 3000) for i, n in enumerate(names)]
def _pj(id, name, cwd, coord, last, threads, tokens, state="done", **kw):
    return {"id": id, "name": name, "instructions": "", "roots": [{"node": "", "cwd": cwd}], "maxThreads": 4, "paused": "", "notes": 3, "trips": 5, "tripsMax": 40, "use": {"d": tokens, "w": tokens * 5}, "dailyTokens": 0, "quotaStop": 0, "quota": 62,
            "coordinator": {"id": coord, "state": state, "last": last}, "threads": threads, **kw}
IMPORT = job("1a9047c3", "customer import", "blocked", "import script ready; dry run is clean", f"{H}/code/crm-tools", 21, tempo="blocked", phase="idle",
             needs="The old system has 214 customers without a country. Which country should I assume for them, or should they be left out of the import?")
ASK_SYN = {"title": "The synonym list has no licence. How should I go on?", "tabs": "", "footer": "", "multiSelect": False, "hasTabs": False, "input": 3, "typing": False, "onSubmit": False,
           "options": [{"n": 1, "label": "Build our own from the query log", "desc": "about two hours, no licence question", "selected": True, "checked": None},
                       {"n": 2, "label": "Use WordNet", "desc": "free licence, English only", "selected": False, "checked": None}, {"n": 3, "label": "Type something.", "desc": "", "selected": False, "checked": None}]}
_release = {**copy.deepcopy(PROJECT), "use": {"d": 8_400_000, "w": 31_000_000}, "quota": 62}
_release["coordinator"]["last"] = COORD_CHAT[-1]["text"]
for _t, _f in zip(_release["threads"], ({"overlap": []}, {}, {"since": NOW - 25 * 60_000})): _t.update({"title": "", **_f})
_release["threads"] += _done("reproduce", "changelog", "queue-client")
SEARCH = _pj("5ea2c4", "Search rewrite", f"{H}/code/search", "c0de0002", "`ranking` is ready to merge. `synonyms` waits at a question about the word list's licence; `indexer` is still rebuilding the index with the new tokenizer.", [
    _th("ranking", "5e010001", "idle", "ranking by freshness and exact match; 18 tests pass", 48, land=_wt("ranking", "search", 4, "6 files changed, 212 insertions(+), 38 deletions(-)", "77ab10c", []),
        overlap=[{"with": "indexer", "n": 2, "files": ["src/query/score.ts", "src/query/types.ts"]}]),
    _th("synonyms", "5e010002", "asking", "The synonym list has no licence. How should I go on?", 7),
    _th("indexer", "5e010003", "working", "rebuilding the index: 61%", 34, land=_wt("indexer", "search", 1, "3 files changed, 64 insertions(+), 12 deletions(-)", "19fe002", []))] + _done("benchmarks", "tokenizer", "stop-words", "api-draft", "query-parser"), 12_700_000)
STORE = _pj("570123", "Storefront redesign", f"{H}/code/shop-web", "c0de0003", "The review of `checkout-form` found two problems; I will pass them on as soon as the project runs again. `product-page` finishes the step it is in and then waits.", [
    _th("checkout-form", "5f010001", "idle", "The address form is split into three steps", 95, overlap=[{"with": "product-page", "n": 2, "files": ["src/components/Field.tsx", "src/styles/forms.css"]}], land=_wt("checkout-form", "shop-web", 3, "9 files changed, 340 insertions(+), 121 deletions(-)", "e02b7d1", []),
        report={"at": NOW - 95 * 60_000, "result": "The address form is split into three steps", "needs": [], "unverified": ["how it behaves with a screen reader"]}),
    _th("product-page", "5f010002", "working", "size table: finishing the step it is in", 26, land=_wt("product-page", "shop-web", 2, "4 files changed, 96 insertions(+), 20 deletions(-)", "b1180fe", [])),
    _th("review-checkout-form", "", "done", "", 80, agent="codex", codexId="01a2b3c4-0000-7000-8000-00000000ec4e",
        report={"at": NOW - 80 * 60_000, "result": "REVIEW of checkout-form: PROBLEMS", "needs": [], "unverified": [], "review": {"of": "checkout-form", "verdict": "PROBLEMS", "first": "The postcode check rejects valid Irish codes, and the test for it asserts nothing."}})] + _done("colours", "header"), 20_100_000, paused="today's budget is used up (20.1M of 20.0M tokens)", dailyTokens=20_000_000)
DOCS = _pj("d0c5d0", "Docs site", f"{H}/code/docs", "c0de0004", "Everything asked for is merged: the new navigation, the search box and the API pages. Nothing is running.", [_th("api-pages", "d0010001", "idle", "42 pages generated; merged", 900, land={**_wt("api-pages", "docs", 0, "", "aa31f09", [])}, report={"at": NOW - 900 * 60_000, "result": "42 API pages generated and merged", "needs": ["The old API pages still get 300 visits a day. Redirect them to the new ones, or keep both for a while?"], "unverified": []})] + _done("navigation", "search-box", "dead-links", "dark-mode"), 0)
def _members(ps, st):
    out = []
    for p in ps:
        c = p["coordinator"]
        if c["id"] != "c0de0001": out.append(job(c["id"], f"{p['name']} · coordinator", "done", plain_last(c["last"]), p["roots"][0]["cwd"], st.get(c["id"], 40), phase="idle"))
        for t in p["threads"]:
            if t["agent"] != "claude" or t["state"] == "done" or t["id"] in ("7e5d0001", "9a1d0002"): continue
            s = {"asking": "blocked", "working": "working"}.get(t["state"], "done")
            out.append(job(t["id"], f"{p['name']} · {t['name']}", s, t["note"], p["roots"][0]["cwd"], (NOW - t["at"]) // 60_000 if s != "working" else 0, phase={"blocked": "waiting", "working": "working"}.get(s, "idle"), needs=t["note"] if s == "blocked" else None))
    return out
def plain_last(s): return s.replace("`", "").replace("*", "")[:120]
QUOTA = {"ok": True, "ageHours": 0, "err": "", "bars": [{"id": "default", "label": "default", "h": 34, "w": 62, "state": "ok", "ageHours": 0}, {"id": "work", "label": "work", "h": 12, "w": 28, "state": "ok", "ageHours": 0}, {"id": "codex", "label": "Codex", "codex": True, "h": None, "w": 41, "state": "ok", "ageHours": 0}]}
HOME_STATS = {**STATS, "quota": QUOTA}
HOME = copy.deepcopy(SESSIONS)
HOME["projects"] = [_release, SEARCH, STORE, DOCS]
HOME["jobs"] += [IMPORT] + _members(HOME["projects"], {"c0de0002": 7, "c0de0003": 70, "c0de0004": 900})
next(j for j in HOME["jobs"] if j["id"] == "a41c07e2")["needs"] = MENU["title"]
def _more(id, name, detail, repo, mins, state="done"): return job(id, name, state, detail, f"{H}/code/{repo}", mins, phase="working" if state == "working" else "idle", tempo="active" if state == "working" else "idle", output=detail if state == "done" else None)
HOME["jobs"] += [_more("ab010001", "invoice template", "comparing the PDF with last month's", "crm-tools", 4, "working"), _more("ab010002", "image sizes", "converting 1,140 of 2,300 product photos", "shop-web", 2, "working"), _more("ab010003", "log rotation", "testing on a copy of last week's logs", "ops", 11, "working"),
    _more("ab020001", "newsletter archive", "all 64 issues have a page now", "site", 55), _more("ab020002", "price rounding", "rounding now happens once, at the end; 7 tests", "shop-api", 130), _more("ab020003", "cookie banner", "text and both buttons replaced", "site", 200), _more("ab020004", "backup check", "last night's backup restores cleanly", "ops", 260),
    _more("ab020005", "translate FAQ", "German and French drafts are in docs/faq", "docs", 380), _more("ab020006", "font licence", "the licence covers web use; note in LICENSES.md", "site", 500), _more("ab020007", "slow report", "one missing index; the report takes 2 s instead of 40", "crm-tools", 700), _more("ab020008", "old branches", "31 merged branches listed, none deleted", "shop-api", 1100)]
# what each session said last (the page reads it from the conversation's stream); any other session has nothing to show
def _said_last(text): return [ev("assistant", 900, 3, text=text)]
HOME_CHATS = {
    "a41c07e2": CHAT[:-1] + _said_last("The duplicate is fixed and covered by three tests.\n\nOne decision is yours: the retry policy. Stripe gives up on an event after its own schedule, but **our** worker marks a job failed after 3 attempts, one second apart. Twice last month that was shorter than a deploy, and 11 paid orders had to be repaired by hand."),
    "1a9047c3": _said_last("The import script is ready and the dry run is clean: 8,412 customers, 214 of them without a country. 190 of those have a German phone number, the rest have none."),
    "5e010002": _said_last("The word list I was going to use comes without a licence, so we should not ship it. The query log of the last year has about 5,200 terms people actually type, which is enough to build a list of our own."),
    "5f010001": [ev("user", 901, 140, text="Split the address form of the checkout into steps. Keep what was typed when somebody goes back."), ev("tool", 902, 131, name="Edit", summary="src/components/Field.tsx", input="{}", toolId="u1"), ev("result", 903, 131, toolId="u1", text="updated", isError=False), ev("tool", 904, 120, name="Bash", summary="npm test -- checkout", input="{}", toolId="u2"), ev("result", 905, 120, toolId="u2", text="9 passed", isError=False)] + _said_last("The address form is split into three steps: address, delivery, payment. Each step checks its own fields, and going back keeps what was typed. Nine tests pass."),
    "5e010001": _said_last("Results are now ranked by exact match first, then by freshness. 18 tests pass."),
    "7e5d0001": _said_last("The duplicate is fixed and covered by three tests. Committed as 4c1e9aa on worktree-webhooks."),
}
HOME["marks"].update({"handled": {":0b5e55ed": NOW + 1}, "later": {}})
HOME_FLEET = copy.deepcopy(FLEET)
HOME_FLEET["nodes"][0]["data"]["machine"]["health"]["disk"].update({"freePct": 6.1, "freeGB": 56.7, "low": True})
HOME_PROMPTS = {"job:a41c07e2": MENU, "job:5e010002": ASK_SYN}                       # what each asking session shows on its screen; the others show no menu

# The home page with the sidebar: a coordinator's message that starts with a table, a project with more threads than fit on its card, an account near its limit
DASH = copy.deepcopy(HOME)
DASH["projects"][3]["coordinator"]["last"] = (__import__("pathlib").Path(__file__).resolve().parents[2] / "test/fixtures/coordinator-table.md").read_text()
DASH["projects"][2]["threads"] = [_th(f"page-{n}", f"ee{n:06d}", "idle", "", 200) for n in range(1, 13)] + [_th("starting-one", "ee000090", "starting", "", 0), _th("gone-one", "ee000091", "gone", "", 90)] + DASH["projects"][2]["threads"] + [_th("asks-last", "ee000099", "asking", "Which size first?", 2)]
DASH["projects"][2]["threads"][0]["title"] = "Product list & filters"
def _hours(now=CLOCK):
    """14 days by the hour: working days with a dip at lunch, a weekend with an hour or two, one long run through a night, today so far."""
    day = [0, 0, 0, 0, 0, 0, 0, 3, 14, 31, 42, 36, 9, 24, 45, 52, 38, 21, 8, 2, 11, 17, 6, 0]; hour, out = now.hour, []
    for i in range(14):
        d = now.date() - datetime.timedelta(days=13 - i); f = 0.6 + ((i * 37) % 11) / 10; rough = lambda h: ((i * 31 + h * 17) % 13) / 8
        hs = [int(v * f * rough(h) * 1000) for h, v in enumerate(day)] if d.weekday() < 5 else [int(9000 * rough(h)) if h in (10, 11, 20) else 0 for h in range(24)]
        if i == 9: hs[21:] = [88_000, 131_000, 140_000]
        if i == 10: hs[:6] = [152_000, 149_000, 160_000, 138_000, 91_000, 22_000]
        if i == 13 and (hour < 9 or not any(hs[:hour + 1])): hs[0] = 24_000                  # so that today has something at any hour the demo runs
        out.append([None if i == 13 and h > hour else v for h, v in enumerate(hs)])
    return out
DASH_STATS = copy.deepcopy(HOME_STATS)
for _d, _h in zip(DASH_STATS["days"], _hours()): _d.update({"hours": _h, "out": sum(v or 0 for v in _h)}); _d["models"] = {"opus": _d["out"] * 4 // 5, "haiku": _d["out"] // 5}
DASH_STATS["top"] = [{"name": "nightly eval sweep over all checkpoints of the spring release", "href": "#/job/9f00d1e5/gpu", "tokens": 1_240_000, "node": "GPU box"}] + DASH_STATS["top"][1:] + [{"name": "log rotation", "href": "#/job/ab010003", "tokens": 96_000}]
DASH_STATS["topOut"] = [{**x, "tokens": DASH_STATS["days"][-1]["out"] * p // 100} for x, p in zip(DASH_STATS["top"], (38, 22, 14, 10, 5))]
for _i, _d in enumerate(DASH_STATS["days"]): _d["topOut"] = [{**x, "tokens": _d["out"] * p // 100} for x, p in zip(DASH_STATS["top"][_i % 3:] + DASH_STATS["top"][:_i % 3], (41, 25, 12, 8, 4))]      # another order on other days
DASH_STATS["machines"] = [{"id": i, "label": l, "ok": True, "hours": True, "dayTops": True, "out": DASH_STATS["days"][-1]["out"] * p // 10, "inp": 9_000_000 * p} for i, l, p in (("desk", "Desk", 6), ("laptop", "Laptop", 3), ("gpu", "GPU box", 1))]
DASH_STATS["quota"]["bars"][0]["w"] = 91; DASH_STATS["quota"]["bars"][1].update({"state": "auth", "w": 28})
DASH_STATS["quota"]["bars"][2].update({"state": "stale", "ageHours": 30})

# The same machine later in the day: everything answered and merged, some work still running.
QUIET = copy.deepcopy(HOME)
QUIET["jobs"] = [j for j in QUIET["jobs"] if j["id"] not in ("a41c07e2", "1a9047c3")]
_said = {"5e1ec7": "`webhooks` is merged. `tests` (Codex) is finishing the regression suite and `load-test` is replaying 40k recorded events; I will report when both are through.",
         "5ea2c4": "`ranking` is merged. `synonyms` builds our own word list from the query log, `indexer` is rebuilding the index with it.",
         "570123": "Both problems the review found are fixed and `checkout-form` is merged. `product-page` is working on the size table."}
for _p in QUIET["projects"]:
    _p["paused"] = ""; _p["dailyTokens"] = 0; _p["coordinator"]["last"] = _said.get(_p["id"], _p["coordinator"]["last"])
    for _t in _p["threads"]:
        _t["overlap"] = []; _t.pop("report", None)
        if _t["name"] in ("webhooks", "ranking", "checkout-form"): _t["state"] = "done"; _t["land"] = None
        elif _t["state"] == "asking" or _t["name"] == "product-page": _t["state"] = "working"; _t["note"] = {"synonyms": "building the word list: 1,900 of 5,200 terms", "product-page": "size table: layout done, wiring the data"}[_t["name"]]
_st = {t.get("id"): t for p in QUIET["projects"] for t in p["threads"]}
for _j in QUIET["jobs"]:
    _t = _st.get(_j["id"])
    if _t and _t["state"] == "working": _j.update({"detail": _t["note"], "state": "working", "phase": "working", "needs": None, "tempo": "active"})
QUIET_FLEET = copy.deepcopy(FLEET)
