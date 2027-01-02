#!/usr/bin/env python3
"""Clicks through the list and the selected row in WebKit with touch, at tablet and phone size, on fictional data.

    python3 scripts/demo/pagecheck.py [desktop|reviewed|leaving|conversation|phone|dash|look|threads|traces|voice|dictate|memory|newproject|newcases|stale|dialogs|closed|seen|needs|viewer|shelf|dots]      (needs: bun, playwright for Python with WebKit, Pillow)

Every API call and live connection is answered from fixtures.py (see shots.py), so nothing real is read or touched; what
the page sends is recorded and compared. Exit code 0 = everything passed. Without a part all of them run at once,
about 40 seconds. QD_DEMO_PORT changes the first port.
"""
import copy, datetime, json, os, subprocess, sys, time
from urllib.parse import parse_qs, urlparse
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0, str(Path(__file__).parent))
import shots as S, fixtures as F
from playwright.sync_api import sync_playwright

failed = 0
def ok(name, cond):
    global failed; failed += not cond; print("  ✓" if cond else "  ✗ FAILED:", name, flush=True)

def sig(m, inp=None):
    """menuSig of public/home.js"""
    m = F.signed(m); return json.dumps([2, m["sure"], m["screen"], *([m["plan"]] if "plan" in m else [])], separators=(",", ":"), ensure_ascii=False) if m else ""
def fits(m, key, pick, confirm=None):
    """keyRefused of lib/asked.ts"""
    m = F.signed(m); at = next((o for o in m["options"] if o["selected"]), None); same = lambda o, kind=None: pick == {"n": o["n"], "text": o["text"], "kind": kind or o["kind"]}
    if not m["sure"]: return False
    if key.isdigit(): o = next((o for o in m["options"] if str(o["n"]) == key), None); return not m.get("typing") and bool(o) and o["kind"] != "filled" and same(o)
    if key == "\r" and confirm != {"field": m["field"], "ticked": [o["n"] for o in m["options"] if o.get("checked")]}: return False
    if key == "\r": return same(at) if at else bool(m.get("onSubmit")) and pick == {"n": 0, "text": "", "kind": "submit"}
    if key == "\x15" or key.startswith("\x1b[200~"): return bool(m.get("typing")) and same(at, "field")
    return True
def types(pg, target, submits=None, rest=()):
    """The session does what Claude Code does with the keys of a typed answer: the number (or the arrows) leads into the field, text appears in it, Enter leads on."""
    more = list(rest)
    def after(body):
        m = copy.deepcopy(pg.st["prompts"][target]); k = body.get("data", ""); n = m["input"]; f = m["options"][n - 1] if n else None
        def cur(x): [o.update(selected=o["n"] == x) for o in m["options"]]; m.update(typing=x == n, onSubmit=x == 0)
        if k.isdigit() and m["multiSelect"]: o = m["options"][int(k) - 1]; o["checked"] = not o["checked"]
        elif k == str(n): cur(n)
        elif k.startswith("\x1b[B") or k == "\x1b[A": cur(min(n, (next((o["n"] for o in m["options"] if o["selected"]), 0) + k.count("B"))) if "B" in k else n)
        elif k == "\x15": f["label"] = "Type something else" if not more else more.pop()
        elif k.startswith("\x1b[200~"): f["label"] = k[6:-6]
        elif k == "\t" or (k == "\r" and m["multiSelect"] and not m.get("onSubmit")): cur(0)
        elif k == "\r": m = submits
        pg.st["prompts"][target] = m
    pg.after = after
server_marks = lambda: {"pinned": {}, "handled": {}, "later": {}}
def open_page(b, w, h, marks=None, lang="en"):
    """A page with a small stand-in for the server: marks are kept (share `marks` between two pages = two devices)."""
    st = S.home_state(); d = st["api"]["/api/sessions"] = copy.deepcopy(F.HOME); d["marks"] = m = marks or server_marks(); st["api"]["/api/land"] = {"diff": "--- a/x\n+++ b/x\n+hello"}; st["api"]["/api/ui"] = {"lang": lang}
    ctx, pg = S.page_for(b, w, h, 1, st, has_touch=True); pg.st, pg.errs, pg.posts, pg.asked = st, [], [], []
    def on_marks(route):
        pg.posts.append(("/api/marks", route.request.post_data_json))
        for it in route.request.post_data_json["items"]:
            if "handled" in it: m["handled"].pop(it["key"], None) if not it["handled"] else m["handled"].__setitem__(it["key"], it["upTo"])
            if "later" in it: m["later"].pop(it["key"], None) if it["later"] is None else m["later"].__setitem__(it["key"], it["later"])
        route.fulfill(status=200, content_type="application/json", body=json.dumps(m))
    pg.route("**/api/marks", on_marks)
    pg.refused, pg.slow = [], {}
    def on_answer(route):                                        # as the server does: what the answer says it is for is compared with what is asked
        path, body = route.request.url.split(str(S.PORT))[1], route.request.post_data_json; shown = body.pop("shown", None); pg.shown = shown
        menu = st["prompts"].get(body["target"]); jb = next((j for j in d["jobs"] if body["target"] == "job:" + j["id"]), {})
        other = shown and shown.get("act") and body["target"] in pg.last and time.time() - pg.last[body["target"]][0] < 4 and pg.last[body["target"]][1] != shown.get("token")
        if shown and (other or sig(menu) != shown["menu"] or (path.endswith("/api/keys") and not fits(menu, body["data"], shown.get("pick"), shown.get("confirm"))) or (menu and shown.get("act") and jb.get("activityAt") and shown["act"] != jb["activityAt"])): pg.refused.append((path, body)); return route.fulfill(status=409, content_type="application/json", body='{"error": "the question has changed", "changed": true}')
        pg.last[body["target"]] = (time.time(), (shown or {}).get("token")); pg.posts.append((path, body)); (pg.after or (lambda b: None))(body); route.fulfill(status=200, content_type="application/json", body='{"ok": true}')
    pg.after, pg.last = None, {}; pg.route("**/api/keys", on_answer); pg.route("**/api/send", on_answer)
    pg.on("pageerror", lambda e: pg.errs.append(str(e))); pg.yes = False; pg.on("dialog", lambda x: (pg.asked.append(x.message), x.accept() if pg.yes else x.dismiss()))
    pg.on("request", lambda r: pg.posts.append((r.url.split(str(S.PORT))[1], r.post_data_json)) if r.method == "POST" and not any(x in r.url for x in ("prompt", "marks", "/api/keys", "/api/send", "/api/upload")) else None)
    pg.goto(S.BASE); return pg

IMPORT, PAY, SYN, REL, STORE, API = "job:/1a9047c3", "job:/a41c07e2", "th:/5ea2c4/synonyms", "co:/5e1ec7", "co:/570123", "th:/d0c5d0/api-pages"
FORM, RANKING, WEBHOOKS = "th:/570123/checkout-form", "th:/5ea2c4/ranking", "th:/5e1ec7/webhooks"
keys = lambda pg: pg.evaluate("[...document.querySelectorAll('#sideList .lr[data-k]')].map(e => e.dataset.k)")
sel = lambda pg: pg.evaluate("document.querySelector('#sideList .lr.sel')?.dataset.k || ''")
row = lambda pg, k: pg.locator(f'#sideList [data-k="{k}"]')
head = lambda pg: pg.inner_text("#listHead")
sent = lambda pg, path: [x for u, x in pg.posts if u.endswith(path)]
def pause(pg, ms): pg.wait_for_timeout(ms)

def desktop(b):
    A, B, C, D = (open_page(b, 1180, 820) for _ in range(4)); pause(D, 1500)
    print("the list")
    ok("needs you, the longest waiting first", keys(A)[:6] == [API, STORE, IMPORT, SYN, PAY, REL]); ok("the first one is selected by itself", sel(A) == API)
    ok("a thread with a decision in its report is there, under its project's name", "Docs site › api-pages" in row(A, API).inner_text() and "Redirect them" in row(A, API).inner_text())
    ok("a review with problems is a red row to review", "bad" in row(A, FORM).get_attribute("class") and "review: problems" in row(A, FORM).inner_text())
    ok("the counts", "6 need you · 3 to review · 10 working" in head(A))
    A.keyboard.press("j"); ok("J goes down", sel(A) == STORE); A.keyboard.press("ArrowDown"); A.keyboard.press("k"); ok("arrow and K", sel(A) == STORE)
    while A.locator("#sideList [data-kids]", has_text="+").count(): A.locator("#sideList [data-kids]", has_text="+").first.click()
    A.click('[data-fold="quiet"]'); ks = keys(A); ok(f"everything unfolded: {len(ks)} rows, none twice", len(ks) == len(set(ks)) > 25)
    A.keyboard.press("g"); A.click('[data-fold="solo"]'); k2 = keys(A); ok("G: the same rows by project", sorted(k2) == sorted(ks) and k2 != ks); A.keyboard.press("g")
    A.fill("#sideFilter", "ranking"); pause(A, 150); ok("the filter", keys(A)[:1] == [RANKING] and PAY not in keys(A)); A.fill("#sideFilter", "")
    print("answering")
    for pg, k in ((A, PAY), (B, IMPORT), (C, SYN), (D, PAY)): row(pg, k).click()
    pause(D, 900)
    ok("the conversation is shown under the question", A.locator("#paneChat .mc.assistant").count() > 0 and A.evaluate("document.querySelector('#paneChat').offsetHeight") > 150)
    A.keyboard.press("2"); pause(A, 150); ok("a digit answers; the row leaves and the next is selected", "5 need you" in head(A) and sel(A) == API); ok("nothing is sent yet", not sent(A, "/api/keys")); bar = A.inner_text("#undoBar"); ok("…and the page does not say so", "Sending in a moment: Raise to 5" in bar and "Sent" not in A.inner_text("#toasts") and "sending your answer" in row(A, PAY).inner_text())
    A.keyboard.press("z"); pause(A, 150); ok("Z: it is back", sel(A) == PAY and "6 need you" in head(A))
    D.keyboard.press("1"); t0 = time.time()                                               # left alone: goes out after the four seconds
    C.st["prompts"]["job:5e010002"] = {**F.ASK_SYN, "title": "Another question"}; C.keyboard.press("1"); C.keyboard.press("j"); pause(C, 500); ok("a question that changed meanwhile is not answered", not sent(C, "/api/keys")); ok("…and its row is back", "6 need you" in head(C))
    ta = B.locator(".dreply textarea"); ta.fill("Leave them out"); pause(B, 1600)
    ok("four seconds: not before", time.time() - t0 < 3.8 and not sent(D, "/api/keys"))
    pause(D, max(0, int((4.6 - (time.time() - t0)) * 1000))); ok("…but then", sent(D, "/api/keys") == [{"target": "job:a41c07e2", "data": "1"}]); ok("now it is called sent", "Sent to payments webhook retries" in D.inner_text("#toasts")); ok("an answer taken back is never sent", not sent(A, "/api/keys"))
    ok("a half-typed reply outlives the refreshes", ta.input_value() == "Leave them out")
    B.st["prompts"]["job:1a9047c3"] = {**F.MENU, "multiSelect": True}; ta.press("Enter"); B.keyboard.press("j"); pause(B, 600); ok("a reply is not pasted into a menu that has come up", not sent(B, "/api/send"))
    row(B, IMPORT).click(); pause(B, 500); ok("a menu that cannot be shown here is answered in the conversation", B.locator(".dnote a").count() == 1 and B.locator(".dopts, .dreply").count() == 0)
    del B.st["prompts"]["job:1a9047c3"]; row(B, PAY).click(); row(B, IMPORT).click(); pause(B, 700); ok("the refused reply is still in the box", ta.input_value() == "Leave them out")
    B.click(".dreply button"); ok("moving on sends at once…", not sent(B, "/api/send")); B.keyboard.press("j"); pause(B, 300); ok("…to that session", sent(B, "/api/send") == [{"target": "job:1a9047c3", "text": "Leave them out"}]); ok("and there is nothing left to undo", B.is_hidden("#undoBar"))
    row(B, REL).click(); pause(B, 300); B.locator(".dreply textarea").fill("72"); B.click(".dreply button"); B.keyboard.press("e"); pause(B, 300); ok("E sends what is held, too; a coordinator is answered in its conversation", sent(B, "/api/send")[-1] == {"target": "job:c0de0001", "text": "72"})
    row(C, API).click(); pause(C, 250); C.locator(".dreply textarea").fill("Redirect"); C.click(".dreply button"); C.keyboard.press("j"); pause(C, 300); ok("a decision from a report is answered to its thread", sent(C, "/api/send") == [{"target": "job:d0010001", "text": "Redirect"}])
    print("handled, later, merging")
    row(D, RANKING).click(); D.keyboard.press("e"); pause(D, 300); ok("E: handled, and the next", "2 to review" in head(D) and sel(D) != RANKING); D.keyboard.press("z"); pause(D, 400); ok("Z", "3 to review" in head(D) and sel(D) == RANKING)
    row(D, REL).click(); D.keyboard.press("h"); ok("H offers times", D.locator("[data-until]").count() >= 2); D.keyboard.press("1"); pause(D, 300); m = sent(D, "/api/marks")[-1]["items"][0]
    ok("later is kept by the server, with the time and the question", m["key"] == ":c0de0001" and 3_500_000 < m["later"]["until"] - time.time() * 1000 < 3_700_000 and "idempotency" in m["later"]["about"])
    n = head(D); other = open_page(b, 1180, 820, D.st["api"]["/api/sessions"]["marks"]); pause(other, 1200); ok("another device shows the same", REL not in keys(other)[:6] and head(other).split("·")[0] == n.split("·")[0].replace("4 ", "5 "))
    D.keyboard.press("z"); pause(D, 400); ok("Z takes later back", REL in keys(D)[:6])
    D.keyboard.press("h"); D.keyboard.press("1"); pause(D, 200); next(p for p in D.st["api"]["/api/sessions"]["projects"] if p["id"] == "5e1ec7")["coordinator"]["last"] = "NEEDS YOU: something else?"; pause(D, 4300); ok("a new question does not wait until then", REL in keys(D)[:6])
    row(D, FORM).click(); pause(D, 300); D.click("#paneTop [data-diff]"); pause(D, 400); ok("Changes", "hello" in D.inner_text(".tdiff"))
    D.click("#paneTop [data-land]"); pause(D, 200); ok("Merge asks first, and no is no", len(D.asked) == 1 and not sent(D, "/api/project"))
    D.click("#paneTop [data-review]"); pause(D, 200); ok("Review goes to the right project and thread", sent(D, "/api/project")[-1] == {"op": "review", "id": "570123", "thread": "checkout-form", "session": "5f010001"})
    row(D, STORE).click(); D.click("[data-resume]"); pause(D, 200); ok("Resume", sent(D, "/api/project")[-1] == {"op": "resume", "id": "570123"})
    print("other places")
    row(D, PAY).click(); D.keyboard.press("Enter"); pause(D, 600); ok("Enter opens the conversation, the list stays", "/job/a41c07e2" in D.url and D.is_visible("#sideList") and sel(D) == PAY)
    row(D, "job:/7be2190d").click(); pause(D, 400); ok("there a row opens the next conversation", "/job/7be2190d" in D.url); D.click("#home"); pause(D, 300); ok("the name leads back", D.is_visible("#homeA"))
    D.goto(S.BASE + "/#/proj/%2FUsers%2Falex%2Fcode%2Fsearch"); pause(D, 500); ok("the project page", D.locator(".coord [data-land]").count() > 0)
    D.goto(S.BASE + "/#/usage"); pause(D, 400); ok("the usage page", D.locator(".tile").count() > 5); D.click('[data-home="old"]'); pause(D, 500); ok("the old home page and sidebar", D.locator(".pjcard").count() == 4 and D.locator("#sideList .si").count() > 5 and D.is_hidden("#listHead") and D.is_visible("#newBtn"))
    D.reload(); pause(D, 900); ok("…and after a reload", D.locator(".pjcard").count() == 4); D.keyboard.press("e"); D.locator('[data-home="new"]').first.click(); pause(D, 400); ok("back to the new one", D.locator("#sideList .lr").count() > 10)
    return [A, B, C, D, other]

def reviewed(b):
    """Cases a reviewer reproduced: an action must act on what was shown, and an answer must reach the question it was given to."""
    print("what was shown is what is acted on"); data = lambda pg: pg.st["api"]["/api/sessions"]; job = lambda pg, i: next(j for j in data(pg)["jobs"] if j["id"] == i); proj = lambda pg, i: next(p for p in data(pg)["projects"] if p["id"] == i)
    A, B, C, D, E, G, H, I = (open_page(b, 1180, 820) for _ in range(8)); pause(I, 1500)
    # 1. the same thread name in two projects: open the row of one, visit the other, come back
    next(t for t in proj(A, "5e1ec7")["threads"] if t["name"] == "webhooks")["name"] = "ranking"; pause(A, 4200); row(A, RANKING).click(); pause(A, 200)
    A.evaluate("location.hash = '#/proj/' + encodeURIComponent('/Users/alex/code/shop-api')"); pause(A, 400); ok("(the other project has a Merge button of that name)", A.locator('.coord .trow', has_text="ranking").locator("[data-land]").count() == 1)
    A.evaluate("location.hash = ''"); pause(A, 400); A.yes = True; A.click("#paneTop [data-review]"); pause(A, 300); A.click("#paneTop [data-land]"); pause(A, 300)
    ok("Review and Merge go to the row's own project", [(x["op"], x["id"], x["thread"]) for x in sent(A, "/api/project")] == [("review", "5ea2c4", "ranking"), ("land", "5ea2c4", "ranking")])
    ok("…with its session and the commit that was shown", sent(A, "/api/project") == [{"op": "review", "id": "5ea2c4", "thread": "ranking", "session": "5e010001"}, {"op": "land", "id": "5ea2c4", "thread": "ranking", "session": "5e010001", "head": "77ab10c"}])
    ok("the question names the project", A.asked and "Search rewrite › ranking" in A.asked[-1])
    # 2. the question changes while the answer is held
    for pg, k in ((B, PAY), (C, PAY), (D, IMPORT), (E, REL), (G, REL), (H, IMPORT)): row(pg, k).click()
    pause(H, 800); m = copy.deepcopy(F.MENU); m["options"][0]["label"], m["options"][1]["label"] = m["options"][1]["label"], m["options"][0]["label"]; m["options"][0]["desc"], m["options"][1]["desc"] = m["options"][1]["desc"], m["options"][0]["desc"]
    for pg in (B, C): pg.keyboard.press("1")
    for pg in (D, E, G, H): pg.locator(".dreply textarea").fill("72"); pg.click(".dreply button")
    B.st["prompts"]["job:a41c07e2"] = m                                                                                   # the same options in another order
    job(C, "a41c07e2")["activityAt"] += 1000                                                                              # a menu that reads the same, but the session has gone on
    job(D, "1a9047c3")["needs"] = "May I delete the old customers?"                                                       # another question in words
    proj(E, "5e1ec7")["coordinator"]["last"] = "NEEDS YOU: drop the cache instead?"
    job(G, "c0de0001")["activityAt"] += 1000; G.st["chats"] = {**F.HOME_CHATS, "c0de0001": [F.ev("assistant", 990, 0, text=F.COORD_CHAT[-1]["text"])]}      # the same words again, in a new message
    H.st["chats"] = {**F.HOME_CHATS, "1a9047c3": [F.ev("assistant", 991, 30, text="The dry run is clean.")]}; job(H, "1a9047c3")["activityAt"] += 1000                                                                              # the record grew, but nothing new was said
    for pg in (B, C, D, E, G, H): pg.keyboard.press("j")
    pause(H, 1200)
    ok("options in another order: not sent", not sent(B, "/api/keys")); ok("…the new question is shown, and said to be new", sel(B) == PAY and B.locator(".dopts button").first.inner_text().split("\n")[1] == "Raise to 5" and "not sent" in B.inner_text("#toasts") and "Sent to" not in B.inner_text("#toasts"))
    ok("the same menu a second time: not sent", not sent(C, "/api/keys")); ok("another question in words: not sent", not sent(D, "/api/send") and "delete the old customers" in D.inner_text(".dq")); ok("…the text is still there", D.locator(".dreply textarea").input_value() == "72")
    ok("another NEEDS YOU: not sent", not sent(E, "/api/send") and "drop the cache" in E.inner_text(".dq")); ok("the same words in a new message: not sent", not sent(G, "/api/send")); ok("the same question, only a longer record: sent", len(sent(H, "/api/send")) == 1)
    E.locator(".dreply textarea").fill("72"); E.click(".dreply button"); proj(E, "5e1ec7")["coordinator"]["last"] = "All settled, thank you."; pause(E, 5200); n = len(sent(E, "/api/send"))
    ok("it no longer asks: not sent, and the text is still in sight", n == 0 and sel(E) == REL and E.locator(".dreply textarea").count() == 1 and E.locator(".dreply textarea").input_value() == "72" and "no longer asks" in E.inner_text("#paneTop")); E.click(".dreply button"); E.keyboard.press("j"); pause(E, 500); ok("…and can be sent all the same", len(sent(E, "/api/send")) == 1)
    # 4. put off, then something new from a Codex thread, which has no text of its own
    tests = next(t for t in proj(I, "5e1ec7")["threads"] if t["name"] == "tests"); tests["state"] = "asking"; cx = data(I)["codex"][0]; pause(I, 4200); T = "th:/5e1ec7/tests"; row(I, T).click(); I.keyboard.press("h"); I.keyboard.press("1"); pause(I, 300); ok("a Codex question can be put off", T not in keys(I)[:7])
    pause(I, 4200); ok("…and stays so", T not in keys(I)[:7]); cx["mtime"] += 60_000; pause(I, 4300); ok("its next question does not", T in keys(I)[:7])
    I.locator("#sideList .sel").count(); row(I, T).click(); I.keyboard.press("h"); I.keyboard.press("1"); tests["state"] = "working"; pause(I, 4300); ok("seen at work: later is over", data(I)["marks"]["later"] == {})
    # 5. one item left: E still sends what is held
    L = open_page(b, 1180, 820); d = data(L); d["projects"] = []; d["codex"] = []; d["tmux"] = []; d["jobs"] = [j for j in d["jobs"] if j["id"] == "a41c07e2"]; L.st["api"]["/api/fleet"] = {"self": {"id": "desk", "label": "Desk"}, "nodes": []}; L.reload(); pause(L, 1500)
    L.keyboard.press("1"); pause(L, 150); ok("(nothing else is waiting)", sel(L) == "" and not sent(L, "/api/keys")); L.keyboard.press("e"); pause(L, 400); ok("E sends the last answer, too", len(sent(L, "/api/keys")) == 1)
    # the strip above the message box in a conversation: two projects with an asking thread of the same name and the same question
    S2 = open_page(b, 1180, 820); q = {**F.ASK_SYN}; S2.st["prompts"]["job:5f010002"] = q; x = next(t for t in proj(S2, "570123")["threads"] if t["name"] == "product-page"); x.update(name="synonyms", state="asking"); S2.goto(S.BASE + "/#/job/c0de0002"); pause(S2, 4200)
    S2.evaluate("window._b = document.querySelector('#threadAsks .ta-opt')"); ok("(the strip shows the question)", S2.evaluate("!!window._b")); S2.evaluate("location.hash = '#/job/c0de0003'; setTimeout(() => document.querySelector('#threadAsks').contains(window._b) && window._b.click(), 60)"); pause(S2, 700); ok("the other project's thread is not answered from it", not [k for k in sent(S2, "/api/keys") if k["target"] == "job:5f010002"])
    S2.wait_for_selector("#threadAsks .ta-opt", timeout=6000); S2.click("#threadAsks .ta-opt"); pause(S2, 400); ok("the strip answers its own thread", sent(S2, "/api/keys") == [{"target": "job:5f010002", "data": "1"}])
    return [A, B, C, D, E, G, H, I, L, S2]

def leaving(b):
    """An answer that is still held when the page goes, and "handled" for what was on the screen."""
    print("leaving the page"); data = lambda pg: pg.st["api"]["/api/sessions"]; job = lambda pg, i: next(j for j in data(pg)["jobs"] if j["id"] == i)
    A, B, C, D, E, G, H, I = (open_page(b, 1180, 820) for _ in range(8)); pause(I, 1500)
    for pg in (A, B, C, G): row(pg, PAY).click()
    row(D, IMPORT).click(); row(H, IMPORT).click(); pause(D, 700)
    A.keyboard.press("2"); pause(A, 100); A.evaluate("Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))"); pause(A, 250)
    ok("hidden: a held answer goes out at once, and says what it is for", sent(A, "/api/keys") == [{"target": "job:a41c07e2", "data": "2"}] and A.shown["menu"] == sig(F.MENU) and A.shown["act"] == job(A, "a41c07e2")["activityAt"])
    B.keyboard.press("2"); pause(B, 100); B.goto("about:blank"); pause(B, 300); ok("closed: it goes out, too", len(sent(B, "/api/keys")) == 1)
    C.keyboard.press("2"); m = copy.deepcopy(F.MENU); m["options"].reverse(); C.st["prompts"]["job:a41c07e2"] = m; C.goto("about:blank"); pause(C, 300); ok("closed with another question there: the server refuses it", not sent(C, "/api/keys") and len(C.refused) == 1)
    # closed while the page is still comparing: the comparison hangs, the answer goes out all the same, once
    G.route("**/api/fleet", lambda r: None); G.keyboard.press("2"); G.keyboard.press("j"); pause(G, 150); ok("(still comparing)", not sent(G, "/api/keys")); G.goto("about:blank"); pause(G, 300); ok("closed while it is being checked: sent, once", len(sent(G, "/api/keys")) == 1)
    # a reply whose arrival the page never saw is there again, marked as doubtful
    D.route("**/api/send", lambda r: None); D.locator(".dreply textarea").fill("Leave them out"); D.click(".dreply button"); pause(D, 100); D.goto("about:blank"); D.goto(S.BASE); closed = time.time()
    # an older server does not compare: nothing is held there
    for x in (data(H), *[n["data"] for n in H.st["api"]["/api/fleet"]["nodes"]]): x["machine"] = {**x["machine"], "quarterdeck": {**x["machine"]["quarterdeck"], "protocol": 2}}
    pause(H, 4300); H.locator(".dreply textarea").fill("72"); H.click(".dreply button"); pause(H, 600); ok("with an older server nothing is held: sent at once, no Undo", len(sent(H, "/api/send")) == 1 and H.is_hidden("#undoBar"))
    print("handled is for what was shown")
    row(E, PAY).click(); pause(E, 500); j = job(E, "a41c07e2"); j["activityAt"] += 1000; j["needs"] = "And may I delete the queue?"; E.keyboard.press("e"); pause(E, 4500); ok("a question with buttons cannot be marked handled, and the page says why", not sent(E, "/api/marks") and PAY in keys(E)[:6] and "delete the queue" in row(E, PAY).inner_text())
    row(E, IMPORT).click(); E.keyboard.press("e"); pause(E, 4500); ok("…the one that was shown is gone", IMPORT not in keys(E)[:6] and "5 need you" in head(E))
    c = job(E, "c0de0001"); c["saidAt"] = c["activityAt"]; pause(E, 4300); row(E, REL).click(); E.keyboard.press("e"); pause(E, 600); gone = REL not in keys(E)[:6]; c["saidAt"] = c["activityAt"] = c["activityAt"] + 1000; pause(E, 4300); ok("the same sentence asked again, never seen at work in between, is there", gone and REL in keys(E)[:6])
    K = "job:/c0ffee12"; row(I, K).click(); pause(I, 300); job(I, "c0ffee12")["activityAt"] += 60_000; I.keyboard.press("e"); pause(I, 700); ok("a session at rest that has gone on since is not marked", not sent(I, "/api/marks") and sel(I) == K and "gone on since" in I.inner_text("#toasts"))
    pause(I, 4300); I.keyboard.press("e"); pause(I, 500); ok("…then it is", sent(I, "/api/marks")[-1]["items"] == [{"key": ":c0ffee12", "handled": True, "upTo": job(I, "c0ffee12")["activityAt"]}])
    pause(D, max(0, int((11.5 - (time.time() - closed)) * 1000))); row(D, IMPORT).click(); pause(D, 700)
    ok("a reply that may not have arrived is in the box again, and says so", D.locator(".dreply textarea").input_value() == "Leave them out" and "See whether it has arrived" in D.inner_text("#paneTop"))
    return [A, B, C, D, E, G, H, I]

def conversation(b):
    """The conversation page: a message and an answer belong to the conversation and the question they were started in."""
    print("in a conversation"); W, OTHER = "#/job/a41c07e2", "#/job/7be2190d"; went = "location.hash = '%s'"
    A, B, C, D, E, G, H, I = (open_page(b, 1180, 820) for _ in range(8))
    for pg in (A, B, C): pg.goto(S.BASE + "/" + "#/job/1a9047c3")
    for pg in (D, E, G, H, I): pg.goto(S.BASE + "/" + W)
    one = {**F.MENU}; multi = {**copy.deepcopy(F.MENU), "multiSelect": True}; [o.update(checked=False) for o in multi["options"]]
    for pg in (H, I): pg.st["prompts"]["job:a41c07e2"] = multi
    for pg in (A, B, C, D, E, G, H, I): pg.reload(); pg.st["prompts"]["job:7be2190d"] = pg.st["prompts"].get("job:a41c07e2")     # the other conversation shows the very same question
    pause(I, 2200)
    # attachments
    file = {"name": "a.txt", "mimeType": "text/plain", "buffer": b"hello"}; ups = {}
    def upload(pg, status=200):
        def h(route): ups.setdefault(pg, []).append(route)
        pg.route("**/api/upload**", h); pg.set_input_files("#file", file); pg.fill("#input", "look at this"); pg.click("#send"); pause(pg, 400)
    done = lambda pg, status=200: ups[pg][0].fulfill(status=status, content_type="application/json", body='{"path": "/x/a.txt", "inProject": true}' if status == 200 else '{"error": "disk full"}')
    upload(A); A.evaluate(went % OTHER); pause(A, 300); ok("its text and files are not left in the next conversation's box", A.input_value("#input") == "" and A.is_hidden("#attachRow")); A.fill("#input", "something else"); done(A); pause(A, 500)
    ok("…and the request says there was no question on the screen", (A.shown or {}).get("menu") == ""); ok("a message with files goes where it was written", [x["target"] for x in sent(A, "/api/send")] == ["job:1a9047c3"] and "a.txt" in sent(A, "/api/send")[0]["text"]); ok("…and that is said", "Sent to customer import" in A.inner_text("#toasts")); ok("what was typed meanwhile stays", A.input_value("#input") == "something else")
    upload(B); B.evaluate(went % OTHER); pause(B, 300); done(B, 500); pause(B, 400); ok("not sent: said, and nothing went to the other one", not sent(B, "/api/send") and "was not sent" in B.inner_text("#toasts")); B.evaluate(went % "#/job/1a9047c3"); pause(B, 400); ok("…text and files wait there", B.input_value("#input") == "look at this" and "a.txt" in B.inner_text("#attachRow"))
    upload(C); C.st["prompts"]["job:1a9047c3"] = one; done(C); pause(C, 600); ok("a question came up during the upload: not pasted into it", not sent(C, "/api/send") and C.input_value("#input") == "look at this")
    # the reviewer's cases: J writes the next message while files are on their way, looks elsewhere and comes back; L waits for the failure, then writes to another one
    J, L = open_page(b, 1180, 820), open_page(b, 1180, 820); X = "#/job/1a9047c3"; other = {**file, "name": "b.txt"}
    for pg in (J, L): pg.goto(S.BASE + "/" + X)
    pause(L, 1500); upload(J); J.fill("#input", "the next one"); J.set_input_files("#file", other); pause(J, 200); J.evaluate(went % OTHER); pause(J, 300); empty = J.input_value("#input") == "" and J.is_hidden("#attachRow"); J.evaluate(went % X); pause(J, 300)
    draft = lambda pg: (pg.input_value("#input"), "a.txt" in pg.inner_text("#attachRow"), "b.txt" in pg.inner_text("#attachRow")); ok("a draft written during an upload survives a look elsewhere", empty and draft(J) == ("the next one", False, True))
    done(J); pause(J, 500); ok("…and the upload's end", draft(J) == ("the next one", False, True) and len(sent(J, "/api/send")) == 1 and sent(J, "/api/send")[0]["text"].startswith("look at this"))
    upload(L); done(L, 500); pause(L, 400); back = draft(L); L.evaluate(went % OTHER); pause(L, 300); clean = draft(L); L.fill("#input", "for the other one"); L.click("#send"); pause(L, 400)
    ok("a failed message's files go back into its own box", back == ("look at this", True, False)); ok("…and not out with a message to another conversation", clean == ("", False, False) and sent(L, "/api/send") == [{"target": "job:7be2190d", "text": "for the other one"}] and len(ups[L]) == 1)
    # the choice card's buttons
    ok("(the cards are there)", all(pg.locator("#promptCard .pc-opt").count() == 4 for pg in (D, E, G, H, I)))
    m = copy.deepcopy(one); m["options"][0]["label"], m["options"][1]["label"] = m["options"][1]["label"], m["options"][0]["label"]; D.st["prompts"]["job:a41c07e2"] = m; D.locator('#promptCard button.pc-opt[data-n="1"]').click(); pause(D, 400)
    ok("a button of the card: options changed places, not sent", not sent(D, "/api/keys") and len(D.refused) == 1 and "not sent" in D.inner_text("#toasts")); pause(D, 600); ok("…the new one is shown and can be answered", "Raise to 5" in D.locator('#promptCard button.pc-opt[data-n="1"]').inner_text())
    D.locator('#promptCard button.pc-opt[data-n="1"]').click(); pause(D, 300); ok("…is answered", sent(D, "/api/keys") == [{"target": "job:a41c07e2", "data": "1"}])
    # a typed answer: several key presses
    types(E, "job:a41c07e2"); E.fill(".pc-text", "four"); E.click(".pc-send"); pause(E, 1600); ks = [x["data"] for x in sent(E, "/api/keys")]; ok(f"a typed answer: {ks}", ks == ["4", "\x1b[200~four\x1b[201~", "\r"] and not E.refused)
    types(G, "job:a41c07e2"); G.fill(".pc-text", "four"); G.click(".pc-send"); pause(G, 120); G.evaluate(went % OTHER); pause(G, 1500)
    ok("left halfway: it stops, and nothing goes into the other conversation", 1 <= len(sent(G, "/api/keys")) < 4 and {x["target"] for x in sent(G, "/api/keys")} == {"job:a41c07e2"}); ok("…and says so", "stopped halfway" in G.inner_text("#toasts") and "payments webhook retries" in G.inner_text("#toasts"))
    # several answers, then Submit
    H.after = lambda body: H.st["prompts"].__setitem__("job:a41c07e2", one); H.click("#promptCard [data-submit]"); pause(H, 2200); ok("the question changes after the first key: no Enter into the next one", [x["data"] for x in sent(H, "/api/keys")] == ["\t"] and "stopped halfway" in H.inner_text("#toasts"))
    types(I, "job:a41c07e2"); I.locator('#promptCard .pc-opt[data-n="1"]').click(); pause(I, 700); ok("(ticked)", "☑" in I.locator('#promptCard .pc-opt[data-n="1"]').inner_text()); I.locator('#promptCard .pc-opt[data-n="3"]').click(); pause(I, 700)
    I.click("#promptCard [data-submit]"); pause(I, 900); ok("two ticks and Submit belong together", [x["data"] for x in sent(I, "/api/keys")] == ["1", "3", "\t", "\r"] and not I.refused)
    N = open_page(b, 1180, 820); N.st["prompts"]["job:a41c07e2"] = multi; N.goto(S.BASE + "/" + W); N.reload(); pause(N, 1800); types(N, "job:a41c07e2"); N.fill(".pc-text", "six"); N.click(".pc-send"); pause(N, 2200)
    ok(f"a typed answer among several: ticked, the arrows lead there, Enter leads on to Submit: {[x['data'] for x in sent(N, '/api/keys')]}", [x["data"] for x in sent(N, "/api/keys")] == ["4", "\x1b[B\x1b[B\x1b[B", "\x1b[200~six\x1b[201~", "\r"] and N.st["prompts"]["job:a41c07e2"]["onSubmit"] and not N.refused)
    K = open_page(b, 1180, 820); K.goto(S.BASE + "/" + W); pause(K, 1500); types(K, "job:a41c07e2"); lead = K.after      # the text field was replaced while the answer was on its way into it
    def swap(body): lead(body); body["data"] == "4" and K.st["prompts"].__setitem__("job:a41c07e2", {**one, "input": None, "options": [*one["options"][:3], {**one["options"][3], "label": "Delete all", "selected": True}]})
    K.after = swap; K.fill(".pc-text", "four"); K.click(".pc-send"); pause(K, 2500); ok("the text field is an option by then: no text, no Enter", [x["data"] for x in sent(K, "/api/keys")] == ["4"] and "stopped halfway" in K.inner_text("#toasts"))
    # what is handed in is what was confirmed (the reviewer's cases): something changes just before the last key
    def late(menu, key, change, **kw):
        pg = open_page(b, 1180, 820); pg.st["prompts"]["job:a41c07e2"] = copy.deepcopy(menu); pg.goto(S.BASE + "/" + W); pg.reload(); pause(pg, 1800); types(pg, "job:a41c07e2", **kw); lead = pg.after
        def after(body):
            lead(body)
            if body["data"].startswith(key): m = copy.deepcopy(pg.st["prompts"]["job:a41c07e2"]); change(m); pg.st["prompts"]["job:a41c07e2"] = m
        pg.after = after; return pg
    data = lambda pg: [x["data"] for x in sent(pg, "/api/keys")]; relabel = lambda n, s: lambda m: m["options"][n - 1].update(label=s)
    T1 = late(one, "\x1b[200~", relabel(4, "green and red")); T1.fill(".pc-text", "green"); T1.click(".pc-send"); pause(T1, 2800); ok("another text in the field by the time of Enter: not handed in", data(T1) == ["4", "\x1b[200~green\x1b[201~"] and "stopped halfway" in T1.inner_text("#toasts") and T1.input_value("#promptCard .pc-text") == "green" and "In the field there now: green and red" in T1.inner_text("#promptCard"))
    some = copy.deepcopy(multi); some["options"][3].update(label="basil", checked=True, kind="filled"); some["input"] = None
    for what, change in (("another text", relabel(4, "oregano")), ("one more tick", lambda m: m["options"][1].update(checked=True)), ("another question, the cursor on Submit all the same", lambda m: m.update(title="Which ones to delete?"))):
        U1 = late(some, "\t", change); U1.click("#promptCard [data-submit]"); pause(U1, 2600); ok(f"{what} between the two keys of Submit: no Enter", data(U1) == ["\t"] and U1.st["prompts"]["job:a41c07e2"]["onSubmit"] and "stopped halfway" in U1.inner_text("#toasts") and not U1.errs)
    U2 = late(some, "\t", lambda m: None); U2.click("#promptCard [data-submit]"); pause(U2, 1500); ok("(nothing changed: handed in)", data(U2) == ["\t", "\r"] and not U2.refused)
    left = copy.deepcopy(one); left["options"][3].update(label="somebody's line", selected=True); left["options"][0]["selected"] = False; left["typing"] = True
    R1 = late(left, "none", lambda m: None, rest=["the line before"]); R1.fill(".pc-text", "mine"); R1.click(".pc-send"); pause(R1, 3000); ok(f"text of two lines in the field: cleared line by line, then written: {data(R1)}", data(R1) == ["\x15", "\x15", "\x1b[200~mine\x1b[201~", "\r"])
    R2 = late(left, "none", lambda m: None, rest=["x"] * 12); R2.fill(".pc-text", "mine"); R2.click(".pc-send"); pause(R2, 5500); ok("…one that cannot be cleared: nothing is added to it", set(data(R2)) == {"\x15"} and "stopped halfway" in R2.inner_text("#toasts"))
    # a plan
    text = "# Rename the column\n\n" + "\n".join(f"{i}. Step number {i}" for i in range(1, 61)) + "\n\n**Then** look again."; plan = {**one, "title": f"Ready to code?\n\n{text}\n\nWould you like to proceed?", "plan": text, "options": [{**o, "desc": "", "label": l} for o, l in zip(one["options"], ("Yes, and use auto mode", "Yes, manually approve edits", "Type something else"))], "input": 3}
    for w, h in ((1180, 820), (390, 844)):
        Z1 = open_page(b, w, h); Z1.st["prompts"]["job:a41c07e2"] = plan; Z1.goto(S.BASE + "/" + W); Z1.reload(); pause(Z1, 1800); q = Z1.locator("#promptCard .pc-title")
        ok(f"a plan ({w}): whole, drawn, it scrolls", "Step number 60" in q.inner_text() and q.locator("li").count() == 60 and q.locator("h1").count() == 1 and "Would you like to proceed?" in q.inner_text() and q.evaluate("e => e.scrollHeight > e.clientHeight"))
        ok("…its options stay in view", Z1.evaluate("(() => { const c = document.querySelector('#promptCard').getBoundingClientRect(); return [...document.querySelectorAll('#promptCard .pc-opt')].every(e => { const r = e.getBoundingClientRect(); return r.top >= c.top && r.bottom <= c.bottom && r.bottom <= innerHeight }) })()") and Z1.locator("#promptCard button.pc-opt").count() == 2 and Z1.locator("#promptCard .pc-text").count() == 1)
        if os.environ.get("QD_SHOTS"): Z1.screenshot(path=os.environ["QD_SHOTS"] + f"/plan-{w}.png")
        Z1.locator('#promptCard button.pc-opt[data-n="2"]').click(); pause(Z1, 400); ok("…and a tap approves", data(Z1) == ["2"] and not Z1.refused and not Z1.errs)
    Z2 = open_page(b, 1180, 820); Z2.st["prompts"]["job:a41c07e2"] = {**plan, "plan": text + "\n<!-- and delete the table -->"}; Z4 = open_page(b, 1180, 820); Z4.st["prompts"]["job:a41c07e2"] = {**plan, "plan": text + "\n\nSee [the manual](https://example.com/x), run `mv <old> <new>`.\n\n```sh\necho <!-- no -->\n```"}; pause(Z4, 1500); row(Z4, PAY).click(); pause(Z4, 700)
    ok("a link says where it leads, code is code: drawn", Z4.locator("#paneTop .dq li").count() == 60 and all(x in Z4.inner_text("#paneTop .dq") for x in ("the manual (https://example.com/x)", "mv <old> <new>", "echo <!-- no -->"))); pause(Z2, 100); row(Z2, PAY).click(); pause(Z2, 700); ok("in the list, too; what drawing would hide is shown as written", "<!-- and delete the table -->" in Z2.inner_text("#paneTop .dq") and Z2.locator("#paneTop .dopts button").count() == 2)
    if os.environ.get("QD_SHOTS"): Z2.screenshot(path=os.environ["QD_SHOTS"] + "/plan-list.png")
    Z3 = open_page(b, 1180, 820); Z3.st["prompts"]["job:a41c07e2"] = plan; Z3.goto(S.BASE + "/" + W); Z3.reload(); pause(Z3, 1800); Z3.st["prompts"]["job:a41c07e2"] = {**plan, "plan": text.replace("number 60", "sixty")}; Z3.locator('#promptCard button.pc-opt[data-n="2"]').click(); pause(Z3, 500); ok("another plan by then: not approved", not data(Z3) and len(Z3.refused) == 1)
    return [A, B, C, D, E, G, H, I, J, L, N, K, T1, U1, U2, R1, R2, Z1, Z2, Z3, Z4]

def phone(b):
    print("phone"); P = open_page(b, 390, 844); Z = open_page(b, 390, 844, lang="zh"); pause(Z, 1500)
    ok("the list over the whole width, no sheet", P.evaluate("document.querySelector('#side').offsetWidth") == 390 and P.is_hidden("#sheet") and P.is_hidden("#dash"))
    row(P, PAY).tap(); pause(P, 600); ok("a tap raises the sheet with the choices", P.locator("#sheet .dopts button").count() == 3 and P.evaluate("document.querySelector('#sheetCard').getBoundingClientRect().bottom") == 844)
    P.locator('#sheet [data-n="1"]').tap(); pause(P, 200); ok("then it shows the next", "api-pages" in P.inner_text("#sheet .dh"))
    ok("Undo can be reached above the sheet", P.evaluate("(() => { const r = document.querySelector('#undoBar button').getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest('#undoBar') })()"))
    P.tap("#sheetX"); ok("× closes it", P.is_hidden("#sheet")); row(P, FORM).tap(); pause(P, 300)
    shown = P.locator("#sheet .dact > *").all_inner_texts(); ok(f"to review: {shown}", shown == ["Read the review", "Merge", "Changes", "More"]); P.tap("[data-more-acts]"); ok("More", P.locator("#sheet [data-review], #sheet [data-e], #sheet [data-h]").count() == 3); P.tap("#sheetX")
    def swipe(k, dx): P.evaluate("""([k, dx]) => { const el = document.querySelector(`#sideList [data-k="${k}"]`); const f = (t, x) => { const e = new Event(t, { bubbles: true, cancelable: true }), p = [{ clientX: x, clientY: 300 }]; e.touches = t === "touchend" ? [] : p; e.changedTouches = p; el.dispatchEvent(e) }; f("touchstart", 200); f("touchmove", 200 + dx / 2); f("touchmove", 200 + dx); f("touchend", 200 + dx) }""", [k, dx]); pause(P, 300)
    n = len(sent(P, "/api/marks")); swipe(IMPORT, 40); ok("a short swipe does nothing", len(sent(P, "/api/marks")) == n)
    swipe(RANKING, 140); ok("to the right: handled", sent(P, "/api/marks")[-1]["items"][0]["later"]["done"] is True and "2 to review" in head(P)); swipe(REL, -140); ok("to the left: later", "later" in sent(P, "/api/marks")[-1]["items"][0]); ok("no sheet comes up by itself", P.is_hidden("#sheet"))
    ok("nothing sticks out sideways", P.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    row(P, IMPORT).tap(); pause(P, 300); P.locator("#sheet .dsec a.btn").tap(); pause(P, 500); ok("Open closes the sheet", P.is_hidden("#sheet") and P.is_visible("#session")); P.tap("#back"); pause(P, 400); ok("…also after coming back", P.is_hidden("#sheet") and P.is_visible("#sideList"))
    P.goto(S.BASE + "/#/usage"); pause(P, 400); ok("usage, with a way back", P.is_visible("#back") and P.is_hidden("#side")); P.tap("#back"); pause(P, 300); ok("…to the list", P.is_visible("#sideList"))
    row(Z, FORM).tap(); pause(Z, 300); txt = Z.inner_text("#listHead") + Z.inner_text("#sheet"); ok("Chinese", "6 件等你" in txt and "审查有问题" in txt and "看审查" in txt and "没验证的" in txt and "Merge" not in txt)
    return [P, Z]

def dash(b):
    """The default home page (not the one list): project cards and the folded statistics beside the sidebar, the old page without it."""
    def old(w, h, lang="en", ready=True):
        st = S.home_state(); st["api"].update({"/api/sessions": copy.deepcopy(F.DASH), "/api/stats": F.DASH_STATS if ready else {"ready": False}, "/api/ui": {"lang": lang}})
        ctx, pg = S.page_for(b, w, h, 1, st, has_touch=True); ctx.add_init_script("localStorage.setItem('home', 'old')"); pg.st, pg.errs = st, []; pg.on("pageerror", lambda e: pg.errs.append(str(e))); pg.goto(S.BASE); return pg
    W, T, N, Z, U = old(1440, 900), old(1180, 820), old(390, 844), old(1440, 900, "zh"), old(1180, 820, ready=False); pause(U, 1800)
    card = lambda pg, i: pg.locator("#dash .pjcard").nth(i); groups = lambda pg, i: pg.evaluate("i => [...document.querySelectorAll('#dash .pjcard')[i].querySelectorAll('.pjcard-th')].map(e => [e.querySelector('span').textContent, e.classList[1]])", i)
    print("project cards beside the sidebar")
    ok("each state its own dot, what needs you first", groups(W, 1) == [["synonyms", "ask"], ["ranking", "merge"], ["indexer", "run"]])
    ok("four states, four looks", len(set(W.evaluate("['ask', 'merge', 'run', 'rest'].map(g => getComputedStyle(document.querySelector(`#dash .pjcard-th.${g} i`)).backgroundColor)"))) == 4 and W.evaluate("getComputedStyle(document.querySelector('#dash .pjcard-th.run i')).animationName") != "none" and W.evaluate("getComputedStyle(document.querySelector('#dash .pjcard-th.rest i')).animationName") == "none")
    r = card(W, 0).inner_text(); ok("Codex and the other machine are named, this machine is not", "Codex" in r and "GPU box" in r and "Desk" not in r and "Claude" not in r)
    ok("finished threads are only counted", "changelog" not in r and "today 8.4M · 3 finished" in r and "round trips" not in r)
    ok("NEEDS YOU: only that part, and the mark", card(W, 0).locator(".pjcard-said").inner_text().startswith("the fix changes") and "needs you" in r and "needs you" not in card(W, 3).inner_text() and "⏸" in card(W, 2).inner_text())
    said = card(W, 3).locator(".pjcard-said").text_content(); ok(f"a message that starts with a table: {said[:40]}…", said.startswith("Where things stand: The size table") and not any(x in said for x in ("|", "#", "```", "**", "](")))
    names = [n for n, _ in groups(W, 2)]; ok("a renamed thread by its title; closed ones are not there", "Product list & filters" in names and "page-1" not in names and "gone-one" not in names)
    lay = """() => { const el = document.querySelector('#pjStrip').getBoundingClientRect(), m = new Map(); for (const e of document.querySelectorAll('#dash .pjcard')) { const r = e.getBoundingClientRect(), k = Math.round(r.top); m.set(k, [...(m.get(k) || []), [r.left - el.left, r.right - el.left, r.bottom, e.querySelector('.pjcard-foot').getBoundingClientRect().bottom]]) }
        return [...m.values()].map(r => ({ n: r.length, filled: Math.abs(r[0][0]) < 1 && Math.abs(r.at(-1)[1] - el.width) < 1, even: [2, 3].every(k => Math.max(...r.map(x => x[k])) - Math.min(...r.map(x => x[k])) < 1) })) }"""
    for pg, want in ((W, [4]), (T, [2, 2])):
        rows = pg.evaluate(lay); ok(f"four projects: rows of {want}, filled, equally tall, the last line at the bottom", [r["n"] for r in rows] == want and all(r["filled"] and r["even"] for r in rows))
        seen = pg.evaluate("""() => { const b = document.querySelectorAll('#dash .pjcard')[2].querySelector('.pjcard-ths'), v = [...b.children].filter(x => !x.hidden); return { rows: new Set(v.map(x => x.offsetTop)).size, n: v.length - 1, all: b.children.length - 1, more: v.at(-1).textContent, first: v[0].textContent } }""")
        ok(f"many threads: two rows and {seen['more']}, the one that asks is there", seen["rows"] == 2 and seen["all"] == 16 and seen["n"] < 16 and seen["more"] == f"+{16 - seen['n']}" and seen["first"] == "asks-last")
    feet = """[...document.querySelectorAll('.pjcard-foot')].map(e => { const r = document.createRange(); r.selectNodeContents(e); return [r.getClientRects().length, Math.round(e.offsetHeight), Math.round(e.getBoundingClientRect().bottom), e.scrollWidth <= e.clientWidth] })"""
    f4 = W.evaluate(feet); W.evaluate("document.querySelectorAll('.pjcard-foot')[1].textContent += ' and a great many more words than fit on it'"); long = W.evaluate(feet); ok("the last line is one line on every card, on one height, also when it is too long", len({(x[1], x[2]) for x in f4}) == 1 and all(x[3] for x in f4) and [x[1:3] for x in long] == [x[1:3] for x in f4] and not long[1][3]); W.reload(); pause(W, 1000)
    ok("few threads: no +N", W.locator("#dash .pjcard-more:visible").count() == 1)
    before = T.locator("#dash .pjcard-th:visible").count(); T.set_viewport_size({"width": 1340, "height": 820}); pause(T, 200); ok("a wider window shows more of them at once", T.locator("#dash .pjcard-th:visible").count() > before); T.set_viewport_size({"width": 1180, "height": 820})
    print("where a tap leads")
    card(W, 1).locator(".pjcard-th", has_text="ranking").tap(); pause(W, 200); ok("a thread", W.url.endswith("#/job/5e010001")); W.goto(S.BASE + "/#"); pause(W, 300)
    card(W, 0).locator(".pjcard-th", has_text="load-test").tap(); pause(W, 200); ok("a thread on another machine", W.url.endswith("#/job/9a1d0002/gpu")); W.goto(S.BASE + "/#"); pause(W, 300)
    W.locator("#dash .pjcard-more:visible").tap(); pause(W, 300); ok("+N: the project", "#/proj/" in W.url and "shop-web" in W.url); ok("a project page keeps its cards", W.locator("#dash .cols .card").count() > 0 and W.locator("#dash .pjcard").count() == 0); W.goto(S.BASE + "/#"); pause(W, 300)
    q = card(W, 1).locator(".pjcard-foot").bounding_box(); W.mouse.click(q["x"] + 20, q["y"] + 5); pause(W, 300); ok("anywhere else on the card: the project", "#/proj/" in W.url and W.url.endswith("search")); W.goto(S.BASE + "/#"); pause(W, 300)
    print("statistics and the rest")
    side = W.inner_text("#overview"); done = W.evaluate("QD.jobs().filter(j => j.state === 'done' && new Date(j.updatedAt).toDateString() === new Date().toDateString()).length"); days = F.DASH_STATS["days"]; left = sum(v is None for v in days[-1]["hours"])
    cells = W.evaluate("[...document.querySelectorAll('.actm-row')].map(r => r.querySelectorAll('.actm-cells i').length)"); ok(f"14 days of 24 hours; those to come today are not drawn: {cells[-1]}", cells == [24] * 13 + [24 - left])
    box = W.evaluate("""(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), c = [...document.querySelectorAll('.actm-row')[0].querySelectorAll('.actm-cells i')].map(e => e.getBoundingClientRect()); return { left: r('.actm-left').width, right: r('.actm-right').width, side: r('.actm-right').left > r('.actm-left').right, w: c.map(x => x.width), h: c[0].height, marks: [...document.querySelectorAll('.actm-hours span')].map(e => { const x = e.getBoundingClientRect(); return x.left + x.width / 2 }), edges: [0, 6, 12, 18].map(i => c[i].left).concat(c[23].right) } })()""")
    g3 = "[...document.querySelectorAll('.actm-right section')].map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.width)] })"
    for pg, w in ((W, "1440"), (T, "1180")): x = pg.evaluate(g3); ok(f"{w}: three groups in equal columns on one line, under the map", len(x) == 3 and len({a[0] for a in x}) == 1 and max(a[1] for a in x) - min(a[1] for a in x) <= 1 and pg.evaluate("document.querySelector('.actm-right').getBoundingClientRect().top > document.querySelector('.actm-left').getBoundingClientRect().bottom && document.querySelector('.actm-left').offsetWidth === document.querySelector('#overview').offsetWidth"))
    ok("columns equally wide, the hour labels at their edges", max(box["w"]) - min(box["w"]) < 0.1 and box["h"] == 18 and 34 < box["w"][0] < 40 and all(abs(a - b) < 1 for a, b in zip(box["marks"], box["edges"])))
    names = W.locator(".actm-day").all_inner_texts(); ok(f"today is named, weekends are dimmer: {names[0]!r} … {names[-1]!r}", names[-1] == "today" and names[0].startswith(str(int(days[0]["date"][8:]))) and W.locator(".actm-row.we").count() == 4)
    x = W.locator(".actm-row").nth(9).locator("i").nth(23 + 1); d9 = datetime.date.fromisoformat(days[9]["date"]); x.hover(); tip = W.inner_text("#tip"); ok(f"a cell says day, hours, amount: {tip}", tip == f"{d9:%a} {d9.day} {d9:%b}, 23–24: 140k tokens" and x.get_attribute("class") == "s5")
    W.mouse.move(700, 40); pause(W, 50); W.locator(".actm-total").nth(9).tap(); tip = W.inner_text("#tip"); ok(f"a day's total says its figures: {tip}", f"{round(days[9]['out'] / 1000)}k output tokens" in tip and "active sessions" in tip and "turns" in tip)
    today = W.locator(".actm-right section").nth(0).inner_text(); avg = sum(d["out"] for d in days[:-1]) / 13; r = days[-1]["out"] / avg; than = f"about {r:.1f}× a usual day" if r >= 1.25 else "a quiet day so far" if r < 0.75 else "about a usual day"; ok(f"today: {today!r}", than in today and f"{done} finished" in today and "27 messages" in today)
    q = W.locator(".actm-q").all_inner_texts(); css = lambda s, k: W.evaluate("([s, k]) => getComputedStyle(document.querySelector(s))[k]", [s, k])
    ok(f"quota: {q}", "91%" in q[0] and "high" in q[0] and q[1].split() == ["work", "signed", "out"] and "41%" in q[2] and "high" not in q[2] and "snapshot is 30 hours old" in q[2]); ok("the state's colour on bar and figure, a second track for the five hours", css(".actm-meter i.high", "backgroundColor") == css(".actm-pct.high", "color") == "rgb(229, 180, 90)" and W.locator(".actm-meter .five").count() == 1)
    tr = W.evaluate("[...document.querySelectorAll('.actm-meter')].map(e => Math.round(e.getBoundingClientRect().width))"); ok("the tracks are equally long", len(set(tr)) == 1)
    tops = W.evaluate("[...document.querySelectorAll('.actm-top')].map(e => [e.getAttribute('href'), e.querySelector('.actm-bar i').getBoundingClientRect().width / e.querySelector('.actm-bar').getBoundingClientRect().width, e.innerText])"); ok("top today: five links, the machine named when it is another, bars by amount", len(tops) == 5 and tops[0][0] == "#/job/9f00d1e5/gpu" and "GPU box" in tops[0][2] and "GPU box" not in tops[1][2] and abs(tops[0][1] - 1) < 0.01 and abs(tops[1][1] - 22 / 38) < 0.01); num = lambda x: float(x[:-1]) * {"k": 1e3, "M": 1e6}[x[-1]] if x[-1] in "kM" else float(x); ok("…by what they wrote: together no more than the day", sum(num(x[2].split()[-1]) for x in tops) <= num(today.split()[1]) * 1.01 and "1.2M" not in "".join(x[2] for x in tops))
    ok("a long name is cut, the amount is not", W.evaluate("(() => { const n = document.querySelector('.actm-top .actm-name'), a = document.querySelector('.actm-top .actm-n'); return n.scrollWidth > n.clientWidth && a.scrollWidth <= a.clientWidth })()"))
    ok("nothing moves; no tiles, no bar charts; the rest is folded", W.evaluate("[...document.querySelectorAll('.actm *')].every(e => getComputedStyle(e).animationName === 'none')") and W.locator("#overview .tile, #overview .chart").count() == 0 and "tool calls" not in side)
    ok("a machine that needs a look shows with the statistics folded, under them", W.locator("#dashBody .hint.warn", has_text="disk almost full").is_visible() and W.evaluate("document.querySelector('#dashBody .hint.warn').getBoundingClientRect().top > document.querySelector('#overview').getBoundingClientRect().bottom"))
    ok("cards, plug-ins, statistics, in this order", W.evaluate("['pjStrip', 'pluginTop', 'overview', 'dashBody'].map(i => [...document.querySelector('#dash').children].indexOf(document.getElementById(i))).every((x, i, a) => !i || x > a[i - 1])") and not W.evaluate("document.querySelector('#pluginTop').hidden"))
    W.click("#ovToggle"); ok("unfolded: the other numbers in words", all(k in W.inner_text(".actm-words") for k in ("Laptop", "195 turns", "tool calls", "from cache", "Models", "Accounts"))); W.reload(); pause(W, 1200); ok("remembered", W.locator(".actm-words").count() == 1); W.click("#ovToggle"); W.reload(); pause(W, 1200); ok("folded again, remembered", W.locator(".actm-words").count() == 0 and W.locator(".actm-row").count() == 14)
    ok("no session cards beside the sidebar; the settings stay", W.is_visible("#side") and W.locator("#dash .card").count() == 0 and W.locator("#shellBtn, [data-quiet], [data-lang], [data-home]").count() >= 6)
    ok("numbers not there yet", "building usage stats" in U.inner_text("#overview") and U.locator("#dash .pjcard").count() == 4)
    zh = Z.inner_text("#dash"); ok("Chinese", all(x in zh for x in ("今天 8.4M", "已完成 3 条", "全部统计", "每小时输出的 tokens", "额度（7 天）", "30 小时前", "今天最多", "已退出登录", "偏高")) and not any(x in zh for x in ("today", "round trips", "All statistics")))
    M = old(1180, 820); st = M.st["api"]["/api/stats"] = copy.deepcopy(F.DASH_STATS); st["machines"][1]["hours"] = False; Q = old(1180, 820); s2 = Q.st["api"]["/api/stats"] = copy.deepcopy(F.DASH_STATS)
    for d in s2["days"]: d["hours"] = None
    M.reload(); Q.reload(); pause(Q, 1500); ok("a machine without hourly figures is named; none at all: said, not drawn as zero", "without Laptop" in M.inner_text(".actm-legend") and "all machines" in side and "without" not in side and "being worked out" in Q.inner_text(".actm-legend") and Q.locator(".actm-cells i").count() == 0 and Q.locator(".actm-total").count() == 14)
    R = old(1440, 900); s3 = R.st["api"]["/api/stats"] = copy.deepcopy(F.DASH_STATS); s3["quota"]["bars"][0].update({"w": 97, "h": 88}); R.reload(); pause(R, 1200); ok("from 95 %: red, and said; the five hours too", "very high" in R.locator(".actm-q").first.inner_text() and "88%, high" in R.locator(".actm-q").first.inner_text() and R.evaluate("getComputedStyle(document.querySelector('.actm-pct')).color") == "rgb(226, 98, 107)")
    V = old(1920, 1080); K = old(1440, 900); K.st["api"]["/api/sessions"]["projects"] = K.st["api"]["/api/sessions"]["projects"][:1]; X = old(1440, 900); ps = X.st["api"]["/api/sessions"]["projects"]; ps.append({**copy.deepcopy(ps[3]), "id": "ffff01", "name": "Fifth"}); K.reload(); X.reload(); pause(X, 1300)
    b1 = V.evaluate("(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return [r('.actm').width, r('.actm').left - r('#pjStrip').left, r('#pjStrip').width] })()"); ok(f"on a very wide screen the block stops at 1200 px, in line with the cards: {b1}", b1[0] == 1200 and b1[1] == 0 and b1[2] == 1400)
    rows = X.evaluate(lay); ok("five projects: three and two, both rows filled", [r["n"] for r in rows] == [3, 2] and all(r["filled"] for r in rows)); ok("a single one stands alone, and is no banner", K.evaluate(lay)[0]["n"] == 1 and K.evaluate("document.querySelector('.pjcard').offsetWidth / document.querySelector('#pjStrip').offsetWidth") < 0.55)
    print("without the sidebar")
    ok("the phone keeps its cards and its strip", N.is_hidden("#side") and N.locator("#dash .card").count() > 20 and N.locator("#pjStrip .pjc").count() == 4 and N.locator("#dash .pjcard").count() == 0 and N.locator(".actm").count() == 0 and N.locator(".ov-line").count() == 1); N.click("#ovToggle"); ok("unfolded there: the same map over the width, the total of today in a line, and it fits", N.locator(".actm-cells i").count() == 336 - left and N.is_visible(".actm-now") and not N.locator(".actm-total").first.is_visible() and N.evaluate("document.querySelector('.actm-cells').offsetWidth") > 300 and N.evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('#dash').scrollWidth <= document.querySelector('#dash').clientWidth"))
    T.set_viewport_size({"width": 820, "height": 1180}); pause(T, 150); ok("a tablet turned upright: the cards are there at once", T.locator("#dash .card").count() > 20 and T.locator("#pjStrip .pjc").count() == 4); T.set_viewport_size({"width": 1180, "height": 820}); pause(T, 150); ok("…and turned back", T.locator("#dash .card").count() == 0 and T.locator("#dash .pjcard").count() == 4)
    return [W, T, N, Z, U, M, Q, R, V, K, X]

def threads(b):
    """The Threads view: a pane only while a thread is open. Both looks."""
    def coord(edit=None, look_="classic", lang="en", w=1180, tab="pj"):
        st = S.home_state(); d = copy.deepcopy(F.DASH); (edit or (lambda p: None))(d["projects"][0]); st["api"].update({"/api/sessions": d, "/api/ui": {"lang": lang}}); st.pop("chats")
        ctx, pg = S.page_for(b, w, 820, 1, st, has_touch=True); ctx.add_init_script(f"localStorage.setItem('home', 'old'); localStorage.setItem('look', '{look_}'); localStorage.setItem('lang', '{lang}'); if (!localStorage.getItem('tab:coord')) localStorage.setItem('tab:coord', '{tab}')")
        pg.errs, pg.p = [], d["projects"][0]; pg.on("pageerror", lambda e: pg.errs.append(str(e))); pg.goto(S.BASE + "/#/job/c0de0001"); return pg
    def states(*st): return lambda p: [x.update({"state": s}) for x, s in zip(p["threads"], st)]
    NONE = states("done", "gone", "done")                        # the project's other three are finished from the start
    size = lambda pg: pg.evaluate("(() => { const w = s => Math.round(document.querySelector(s).getBoundingClientRect().width); return { peer: w('#peer'), chat: w('#chat'), box: w('#composer'), all: w('#panes'), edge: getComputedStyle(document.querySelector('#chat')).borderRightWidth } })()"); bar = lambda pg: pg.inner_text("#threadBar"); full = lambda s: s["peer"] == 0 and s["chat"] == s["all"] == s["box"] and s["edge"] == "0px"
    N, NS, NC, O, G, Z, D, V = coord(NONE), coord(NONE, "soft"), coord(NONE, tab="chat"), coord(), coord(states("gone", "gone", "gone")), coord(NONE, lang="zh"), coord(), coord(lambda p: p.update(threads=[x for x in p["threads"] if x["state"] != "done"])); pause(V, 2500)
    print("the Threads view"); s = size(O); ok(f"an open thread: beside the coordinator, half the width each {s}", s["peer"] == s["chat"] == s["all"] // 2 and "no open threads" not in bar(O) and "✓ 3" in bar(O))
    for n, pg in (("classic", N), ("soft", NS)): ok(f"{n}: none open: no pane, the conversation as wide as in the Chat view {size(pg)}", pg.locator("#tabs .tab.on").inner_text() == "Threads" and full(size(pg)) and size(pg) == size(NC))
    ok(f"the bar says so: {bar(N)!r}", "no open threads · 5 finished" in " ".join(bar(N).split()) and "✓" not in bar(N) and N.get_attribute("#threadBar .tbdone", "href") == "#/proj/%2FUsers%2Falex%2Fcode%2Fshop-api"); ok("nowhere “no threads yet”", "no threads yet" not in N.inner_text("body")); ok("the Chat view's bar as before", "✓ 5" in bar(NC) and "no open" not in bar(NC)); ok("Chinese", "没有进行中的对话串 · 已完成 5 条" in " ".join(bar(Z).split()))
    G.p["threads"] = G.p["threads"][:3]; V.p["threads"] = []; pause(V, 4600); ok("closed ones are not called finished", "no open threads" in bar(G) and "finished" not in bar(G) and full(size(G))); ok("a project without any: “no threads yet”, and no pane either", "this project has no threads yet" in bar(V) and full(size(V)))
    N.locator("[data-peek]").first.tap(); pause(N, 300); ok("Look inside a finished one's report: in the conversation, as in the Chat view", N.locator(".rpeek:not([hidden]) .mc-ev").count() == 1 and full(size(N))); N.locator("[data-peek]").first.tap()
    D.fill("#peerBody textarea", "one more thing"); states("done", "done", "done")(D.p); end = lambda pg: pg.evaluate("(() => { const c = document.querySelector('#chat'); return c.scrollHeight - c.scrollTop - c.clientHeight })()"); states("done", "done", "working")(N.p); states("done", "done", "done")(O.p); O.evaluate("localStorage.setItem('peer:5e1ec7', 'webhooks')"); pause(D, 4600)
    s = size(N); ok(f"a thread opens: the pane is back, and the text still at its end {s}", s["peer"] == s["chat"] == s["all"] // 2 and "no open threads" not in bar(N) and N.locator("#peerBody textarea").count() == 1 and end(N) < 3); ok("the last one finishes: the pane goes, also if that thread had been chosen", full(size(O)) and O.locator("#peerBody > *").count() == 0 and end(O) < 3)
    ok("…but not while a message to it is being written", size(D)["peer"] > 0 and D.input_value("#peerBody textarea") == "one more thing" and "no open threads" not in bar(D)); D.fill("#peerBody textarea", ""); pause(D, 4600); ok("…only then", full(size(D)) and "no open threads" in bar(D))
    return [N, NS, NC, O, G, Z, D, V]

LOOK_FILE = Path(__file__).parent / "classic-look.json"
LOOK_PROPS = "color backgroundColor backgroundImage backdropFilter borderTopWidth borderTopColor borderTopStyle borderLeftWidth borderLeftColor borderLeftStyle borderTopLeftRadius borderBottomRightRadius boxShadow opacity paddingTop paddingLeft marginTop marginBottom fontSize fontWeight letterSpacing textTransform lineHeight display position animationName transitionProperty content".split()
# What the classic look is held to, view by view: each entry the first element of that kind (visible or not), "::before" = what is drawn in front of it.
LOOK_KEYS = {
    "home": "html;body;#top;.brand;#findBtn;#newBtn;#side;#sideFilter;.sg;.sg .sgc;.si;.si::before;.si::after;.si.blocked;.si.working;.si .n;.si .n::before;.si .n b;.si .n i;.si .d;.si .hn;.si .hn.ag.codex;.si .hn.ag.claude;.sgrp;.sgrp > summary;.sgrp > summary::before;.sgrp .si;.sgrp.spj;.sgrp > summary .hn;#dash;.pjcard;.pjcard-top::before;.pjcard.blocked;.pjcard-name;.pjcard-said;.pjcard-said.need;.pjcard-top .chip.blocked;.pjcard-th;.pjcard-th i;.pjcard-foot;.actm;.actm h3;.actm-day;.actm .s0;.actm .s1;.actm .s3;.actm .s5;.actm-big;.actm-meter span;.actm-meter i;.actm-meter i.high;.actm-bar i;.actm .chip.host;#ovToggle;.hint;.hint.warn;.machines;.mrow;.mrow b;.langrow;.langrow a;#shellBtn",
    "phone": "#top;#dash;#dash h2;#dash h2 .count;.pjc;.pjc1::before;.pjc2;.card;.card.blocked;.card.working;.card .l1;.card .l1::before;.card .name;.card .age;.card .l2;.card .needs;.card .x;.chip.agent.claude;.chip.agent.codex;.chip.host;.ov-line;.grp > summary;.grp .gcount;.langrow",
    "project": ".projhead h1;.pback;#projNew;.coord;.coord .chead .chip;.coord .btnlink.primary;.coord button.mini;.clast2;.tgh;.trow;.trow .tname;.trow .tstate;.trow .chip.agent;#dash .card;#dash .cols;.pstop button",
    "conversation": "#session;#meta;#meta .chip;#meta button;.tab;.tab.on;#threadBar;#threadBar .tb;#threadBar .tb.on;#threadBar .tb i;#chat;.ev.user;.ev.assistant;.ev.report;#composer;#input;#send;#attach;#keys;#keys button;#term;#peer;#peerHead",
    "session": ".tab.on;#meta .chip;.ev.user;.ev.assistant;.ev.assistant code;.ev.assistant pre;details.tool;details.tool .tn;details.tool .ts;#send;#term",
    "dialog": "#newDlg;#newDlg h3;#newDlg label;#newDlg input;#newDlg textarea;#newDlg select;#newProjWrap;.pj;.pj.on;.pj b;#newDlg .row button;#newDlg .row .primary",
    "list": "#top;#side;#listHead;.ln;#sideFilter;#grpBtn;.lg;.lr;.lr.sel;.ld;.lr b;.dp;.dh;.dp > .dq;.dact button;#paneChat",
}
LOOK_READ = """([keys, props]) => Object.fromEntries(keys.map(k => { const [s, p] = k.split("::"), e = document.querySelector(s); if (!e) return [k, null];
    const c = getComputedStyle(e, p ? "::" + p : null); return [k, p && c.content === "none" ? "none" : props.map(x => c[x] ?? "").join(" | ")] }))"""
LOOK_ALL = """() => [...document.querySelectorAll('*')].map(e => ['', '::before', '::after'].map(p => { const c = getComputedStyle(e, p || null); return ['color', 'backgroundColor', 'backgroundImage', 'borderTopWidth', 'borderTopColor', 'borderLeftWidth', 'borderRadius', 'boxShadow', 'padding', 'margin', 'fontSize', 'fontWeight', 'letterSpacing', 'textTransform', 'display', 'position', 'width', 'height', 'transitionProperty', 'content', 'backdropFilter'].map(k => c[k]).concat(c.animationName === 'none' ? c.opacity : []).join('|') }).join('#'))"""
# Every visible text against what lies behind it, translucent layers and opacity counted in: 4.5:1, large text 3:1. Not: what is switched off, drawings, the terminal.
LOOK_TEXT = """(within) => { const rgb = (s) => { const m = s.match(/[\\d.]+/g).map(Number); return m.length < 4 ? [...m, 1] : m }, over = (f, b) => [0, 1, 2].map(i => f[i] * f[3] + b[i] * (1 - f[3])), L = (c) => c.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0), bad = [];
    for (const e of document.querySelectorAll('body *')) { if (within && !e.closest(within)) continue; if (!e.getClientRects().length || e.closest('#xterm, svg, option, :disabled, [hidden]') || ![...e.childNodes].some(n => n.nodeType === 3 && /[\\p{L}\\p{N}]/u.test(n.data))) continue; if (document.querySelector('dialog[open]') && !e.closest('dialog')) continue;
      let o = 1; const chain = []; for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); chain.unshift([rgb(c.backgroundColor), +c.opacity, x.matches('#sideList .si.on') ? null : null]); o *= +c.opacity }
      let bg = [15, 17, 21]; for (const [c, op, fill] of chain) { bg = over([c[0], c[1], c[2], c[3] * op], bg); if (fill) bg = over(fill, bg) } const s = getComputedStyle(e), f = rgb(s.color), px = parseFloat(s.fontSize), a = L(over([f[0], f[1], f[2], f[3] * o], bg)), b = L(bg), r = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      if (r < (px >= 24 || (px >= 18.6 && +s.fontWeight >= 600) ? 3 : 4.5)) bad.push(`${e.tagName}#${e.id}.${e.className} ${e.textContent.trim().slice(0, 18)} ${r.toFixed(2)}`) } return [...new Set(bad)] }"""
def troubled(d):
    """The list with one of every kind of problem the page knows: a failed session, a review with problems, a report not delivered, one not saved."""
    d["jobs"].append(F._more("ab030001", "nightly export", "the disk of the target is full", "ops", 15, "failed")); p = d["projects"]
    next(x for x in p[0]["threads"] if x["name"] == "load-test")["report"] = {"at": F.NOW, "result": "", "needs": [], "unverified": [], "delivery": "failed"}; p[1]["unwritten"] = [{"thread": "indexer", "why": "no space left"}]
    q = copy.deepcopy(p[3]); q.update({"id": "ffff02", "name": "Exports", "undelivered": 1, "threads": []}); q["roots"] = [{**q["roots"][0], "cwd": q["roots"][0]["cwd"] + "-x"}]; q["coordinator"] = {"id": "c0de0009", "state": "done", "last": "All sent."}; p.append(q)
    for i, (name, th) in enumerate((("Reports", F._th("weekly", "", "working", "adding up", 3)), ("Icons", F._th("icon-set", "", "idle", "24 icons", 30, land=F._wt("icon-set", "icons", 1, "1 file changed", "abc1234", []))))): x = copy.deepcopy(q); x.update({"id": f"ffff1{i}", "name": name, "undelivered": 0, "threads": [th]}); x["roots"][0]["cwd"] += str(i); x["coordinator"]["id"] = f"c0de001{i}"; p.append(x)
    return d
def look(b):
    """The two looks. Classic (the default) is held to recorded values (--record writes them anew: only after a wanted change of the classic look)."""
    def at(w, h, hash_="", look_=None, home="old", touch=True):
        st = S.home_state(); st["api"].update({"/api/sessions": copy.deepcopy(F.DASH), "/api/stats": F.DASH_STATS})
        if hash_.startswith("#/job"): st.pop("chats")
        ctx, pg = S.page_for(b, w, h, 1, st, has_touch=touch); ctx.add_init_script(f"localStorage.setItem('home', '{home}')" + (f"; if (!localStorage.getItem('look')) localStorage.setItem('look', '{look_}')" if look_ else "")); pg.st, pg.errs = st, []; pg.on("pageerror", lambda e: pg.errs.append(str(e))); pg.goto(S.BASE + "/" + hash_); return pg
    PROJ = "#/proj/%2FUsers%2Falex%2Fcode%2Fsearch"
    views = lambda lk=None: {"home": at(1440, 900, look_=lk), "phone": at(390, 844, look_=lk), "project": at(1440, 900, PROJ, lk), "conversation": at(1440, 900, "#/job/c0de0001", lk), "session": at(1440, 900, "#/job/a41c07e2", lk), "dialog": at(1440, 900, look_=lk), "list": at(1180, 820, look_=lk, home="new")}
    print("the classic look"); V = views(); pause(V["list"], 2500); V["dialog"].click("#newBtn"); pause(V["dialog"], 500)
    got = {v: pg.evaluate(LOOK_READ, [LOOK_KEYS[v].split(";"), LOOK_PROPS]) for v, pg in V.items()}
    if "--record" in sys.argv: LOOK_FILE.write_text(json.dumps(got, indent=1, ensure_ascii=False) + "\n"); print("recorded; not there:", [(v, k) for v in got for k, x in got[v].items() if x is None]); return list(V.values())
    was = json.loads(LOOK_FILE.read_text())
    for v in V:
        diff = [f"{k}: {p} {a!r} → {c!r}" for k in was[v] if was[v][k] != got[v].get(k) for p, a, c in zip(LOOK_PROPS, (was[v][k] or "gone").split(" | "), (got[v].get(k) or "gone").split(" | ")) if a != c]
        ok(f"{v}: {len(was[v])} elements as recorded {diff[:4] or ''}", was[v].keys() == got[v].keys() and was[v] == got[v])
    off = V["home"].evaluate(LOOK_ALL); V["home"].evaluate("[...document.styleSheets].find(x => (x.href || '').includes('look-soft')).disabled = true"); same = V["home"].evaluate(LOOK_ALL)
    ok(f"no element of the classic page is touched by the second stylesheet ({len(off)} elements)", len(off) > 1000 and off == same); ok("…and the page says nothing about a look", all(pg.evaluate("!document.documentElement.hasAttribute('data-look')") for pg in V.values()))
    print("switching"); W = V["home"]; W.evaluate("document.querySelector('[data-setlook=soft]').click()"); W.wait_for_load_state(); pause(W, 1500); at_ = "document.documentElement.dataset.look"; cs = lambda pg, s, k, p=None: pg.evaluate("([s, k, p]) => getComputedStyle(document.querySelector(s), p)[k]", [s, k, p])
    ok("Soft: at once, and after a reload", W.evaluate(at_) == "soft" and (W.reload(), pause(W, 1200), W.evaluate(at_))[2] == "soft"); ok("the row names both, the chosen one is not a link", "Look: Classic · Soft" in W.inner_text("#dashBody") and W.locator("[data-setlook]").count() == 1)
    links = "(said) => [...document.querySelectorAll('#body a, #body button')].map(e => { const c = e.cloneNode(true); c.querySelectorAll('.look-mark, .look-word, .look-dot, .look-chip').forEach(x => x.remove()); const f = said.includes(e.getAttribute('href')); return [e.getAttribute('href'), e.id, f && e.matches('.si') ? e.querySelector('b').textContent : c.textContent.replace(/\\s+/g, '').toLowerCase()] }).filter(x => !/look|classic|soft/.test(x[2]))"
    A = views("soft"); pause(A["list"], 2500); A["dialog"].click("#newBtn"); pause(A["dialog"], 500); C0 = at(1440, 900); pause(C0, 1500)
    print("the Soft look"); H = A["home"]; ref = {**V, "home": C0}
    
    for v in A: said = A[v].evaluate("[...document.querySelectorAll('.si[data-tone=needs], .si[data-tone=problem]')].map(e => e.getAttribute('href'))"); x, y = A[v].evaluate(links, said), ref[v].evaluate(links, said); ok(f"{v}: the same links and buttons in the same order {[q for q in zip(x, y) if q[0] != q[1]][:3] or ''}", x == y)
    bare = lambda xs: {x.rsplit(" ", 1)[0] for x in xs}
    for v, pg in A.items(): worse = bare(pg.evaluate(LOOK_TEXT)) - bare(ref[v].evaluate(LOOK_TEXT)); ok(f"{v}: no text is harder to read than in classic {sorted(worse)[:5] or ''}", not worse)
    same = ["body", "#top", "#side", ".pjcard-said.need", "#newBtn", ".chip.blocked", ".actm .s1", ".actm .s5", ".actm-meter i.high"]; col = lambda pg: [[cs(pg, x, k) for k in ("color", "backgroundColor", "borderLeftColor", "borderLeftWidth")] for x in same]; ok("the classic colours", col(H) == col(C0))
    J = A["session"]; on_ = [cs(J, "#sideList .si.on", k) for k in ("backgroundColor", "borderLeftColor")]; J.evaluate("location.hash = '#/job/7be2190d'"); pause(J, 500); on2 = [cs(J, "#sideList .si.on", k) for k in ("backgroundColor", "borderLeftColor")]; ok(f"the selected row has a blue outline; its ground is blue, or amber where it needs you: {on_} {on2}", on_ == ["rgb(61, 49, 24)", "rgb(106, 169, 255)"] and on2 == ["rgb(34, 48, 74)", "rgb(106, 169, 255)"])
    AMBER, RED = ["rgb(36, 31, 18)", "rgb(90, 74, 34)"], ["rgb(43, 21, 24)", "rgb(110, 50, 55)"]; G = troubled(copy.deepcopy(F.DASH))
    def signs(w, h, ln="en"): x = at(w, h, look_="soft"); x.st["api"]["/api/sessions"] = G; x.st["api"]["/api/ui"] = {"lang": ln}; x.evaluate(f"localStorage.setItem('lang', '{ln}'); for (const g of ['handled', 'done']) localStorage.setItem('grp:' + g, '1')"); x.reload(); return x
    SW, SN, SZ = signs(1440, 900), signs(390, 844), signs(1440, 900, "zh"); pause(SZ, 1600)
    look_at = """s => [...document.querySelectorAll(s)].filter(e => e.dataset.tone !== undefined || !e.matches('.pjcard-th')).map(e => { const c = getComputedStyle(e), d = e.querySelector('.look-dot'), dc = d && getComputedStyle(d), k = e.querySelector('.look-mark'), w = e.querySelector('.look-word, .chip.blocked, .chip.look-problem, .needs');
        return { name: (e.querySelector('b, .name, .pjcard-name') || e).textContent.trim(), tone: e.dataset.tone || '', on: e.matches('.on'), bg: c.backgroundColor, edge: ['Top', 'Right', 'Bottom', 'Left'].map(x => c[`border${x}Width`] + c[`border${x}Color`]), dot: d ? [dc.backgroundColor, dc.width, dc.animationName] : null, before: !d || d.getBoundingClientRect().right <= (e.querySelector('b, .name, .pjcard-name')).getBoundingClientRect().left + 1, sign: (k?.textContent || '') + (w?.textContent || '') + [...e.querySelectorAll('.pjc1 .chip')].map(x => x.textContent).join('') } })"""
    for x, sel_, plain in ((SW, "#sideList .si", "rgb(30, 34, 43)"), (SW, "#dash .pjcard", "rgb(23, 26, 33)"), (SN, "#dash .card", "rgb(23, 26, 33)"), (SN, "#dash .pjc", "rgb(23, 26, 33)")):
        es = x.evaluate(look_at, sel_); by = {k: [e for e in es if e["tone"] == k] for k in ("needs", "problem", "work", "ready", "")}; want = {"needs": AMBER, "problem": RED}
        ok(f"{sel_}: {({k or 'quiet': len(v) for k, v in by.items()})}", sum(map(len, by.values())) == len(es) and by["needs"] and by["problem"] and by["work"] and by["ready"] and by[""])
        ok("…needs you and a problem fill the card, with the same thin outline all round", all(e["bg"] == want[k][0] and set(e["edge"]) == {"1px" + want[k][1]} and not e["dot"] for k in want for e in by[k])); ok("…every other card is neutral", all(e["bg"] == plain and set(e["edge"]) == {"1pxrgb(42, 47, 58)"} for k in ("work", "ready", "") for e in by[k]))
        ok("…working: a blue dot before the name, pulsing; ready: a green one, still; quiet: none", all(e["dot"] == ["rgb(106, 169, 255)", "8px", "af-pulse2"] and e["before"] for e in by["work"]) and all(e["dot"] == ["rgb(79, 191, 127)", "8px", "none"] and e["before"] for e in by["ready"]) and not any(e["dot"] for e in by[""]))
        silent = [e["name"] for e in es if e["tone"] and not e["sign"].strip() and "↑" not in e["name"]]; ok(f"…and none is told by its colour alone {silent or ''}", not silent)
    ok("a tag on a card is one line and nothing beside it is cut off; the ▶ is there also beside a long name", SN.evaluate("[...document.querySelectorAll('#dash .look-chip')].every(e => e.offsetHeight < 24) && [...document.querySelectorAll('#dash .card .l2.lm')].every(e => e.scrollWidth <= e.clientWidth && getComputedStyle(e).display === 'block') && [...document.querySelectorAll('#dash .card[data-tone=work]')].every(e => { const m = e.querySelector('.look-mark').getBoundingClientRect(), a = e.querySelector('.age').getBoundingClientRect(); return m.width > 3 && m.right <= a.left })"))
    row_of = lambda pg, name: pg.locator("#sideList .si", has=pg.locator("b", has_text=name)).first; words = {n: row_of(SW, n).inner_text() for n in ("checkout-form", "nightly export", "load-test", "indexer", "Storefront redesign · coordinator")}
    ok(f"the words say what: {words}", "review: problems" in words["checkout-form"] and "postcode check" in words["checkout-form"] and "failed" in words["nightly export"] and "report not delivered" in words["load-test"] and "report not saved" in words["indexer"] and "paused" in words["Storefront redesign · coordinator"])
    z = SZ.inner_text("#sideList"); ok("…in Chinese, too", all(k in z for k in ("审查有问题", "失败", "汇报没送达", "汇报没存下来", "已暂停")))
    dots = SW.evaluate("Object.fromEntries(['run', 'merge', 'ask'].map(k => [k, getComputedStyle(document.querySelector(`#dash .pjcard-th.${k}:not([data-tone=problem]) i`)).backgroundColor]))"); ok(f"the dots on a project's card are the same colours: {dots}", dots == {"run": "rgb(106, 169, 255)", "merge": "rgb(79, 191, 127)", "ask": "rgb(229, 180, 90)"} and SW.evaluate("[...document.querySelectorAll('#dash .pjcard-th:not([hidden])')].every(e => e.matches('.rest') ? !e.querySelector('i').offsetWidth || e.dataset.tone : e.querySelector('.look-mark').textContent)"))
    for x in (SW, SN): bad_ = x.evaluate(LOOK_TEXT, ":is(#side, #dash) :is([data-tone=needs], [data-tone=problem])"); ok(f"every text on an amber or red card is readable {bad_[:4] or ''}", not bad_)
    SW.emulate_media(reduced_motion="reduce"); ok("still, where the system asks for less motion", SW.evaluate("[...document.querySelectorAll('.look-dot, .pjcard-th i')].every(e => getComputedStyle(e).animationName === 'none')"))
    ok("the classic page has none of these signs", C0.locator("[data-tone], .look-dot, .look-mark, .look-word").count() == 0)
    say = "[report from thread {} ({})] {}"; talk = F.COORD_CHAT + [F.ev("user", 990, 3, text=say.format("review-webhooks", "codex", "It has stopped. Its last message:\nREVIEW of webhooks: PROBLEMS\n1. The mark is lost on a restart.")), F.ev("user", 991, 2, text=say.format("tests", "codex", "It is waiting for the user")), F.ev("user", 992, 1, text=say.format("old-one", "claude", "Its session has been closed"))]
    def talks(lk): x = at(1440, 900, "#/job/c0de0001", lk); x.st["chats"] = {"c0de0001": talk}; x.reload(); return x
    TS, TC = talks("soft"), talks("classic"); pause(TC, 2000); edges = """[...document.querySelectorAll('#events .ev.report, #events p.needsyou')].map(e => { const c = getComputedStyle(e), d = e.querySelector('.look-dot'); return { need: e.matches('.needsyou'), w: ['Left', 'Top', 'Right', 'Bottom'].map(k => c[`border${k}Width`]), col: new Set(['Left', 'Top', 'Right', 'Bottom'].map(k => c[`border${k}Color`])).size, bg: c.backgroundColor, dot: d && getComputedStyle(d).backgroundColor, head: (e.querySelector('.rh') || e).innerText } })"""
    es, cl = TS.evaluate(edges), TC.evaluate(edges); reps = [e for e in es if not e["need"]]
    ok("a report card and a NEEDS YOU paragraph: the left border as thin as the others", len(reps) == 4 and len(es) > 4 and all(set(e["w"]) == {"1px"} and e["col"] == 1 for e in es)); ok("…NEEDS YOU on amber, a review with problems on red, with its words", all(e["bg"] == AMBER[0] for e in es if e["need"]) and reps[1]["bg"] == RED[0] and "review: problems" in reps[1]["head"])
    ok("…other reports neutral: a green dot (stopped), an amber one (asked), none (closed)", [e["dot"] for e in reps] == ["rgb(79, 191, 127)", None, "rgb(229, 180, 90)", None] and all(e["bg"] == "rgb(23, 26, 33)" for e in (reps[0], reps[2], reps[3]))); ok("…readable", not TS.evaluate(LOOK_TEXT, "#events :is(.ev.report[data-tone=problem], .needsyou)"))
    ok("…and in classic as before: the line, no sign", len(cl) == len(es) and all(e["w"][0] == "3px" and not e["dot"] for e in cl) and TC.locator("#events .look-chip, #events [data-tone]").count() == 0)
    ok("nothing is drawn in front of or behind a row", H.evaluate("[...document.querySelectorAll('#sideList .si')].every(e => ['::before', '::after'].every(p => getComputedStyle(e, p).content === 'none'))"))
    # text in the colour of a state (or a tag on its ground): only amber, where the user is asked. Not states: which agent, links, a warning about context, overlap or a limit.
    tinted = """() => [...document.querySelectorAll('#dash :is(.card, .pjc, .pjcard, .coord), #dash :is(.card, .pjc, .pjcard, .coord) *')].filter(e => !e.matches('.look-dot, i, .chip.agent, .pjcard-more, #projStop') && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())).filter(e => ['rgb(79, 191, 127)', 'rgb(106, 169, 255)', 'rgb(226, 98, 107)'].includes(getComputedStyle(e).color) || ['rgb(24, 51, 36)', 'rgb(29, 49, 80)'].includes(getComputedStyle(e).backgroundColor)).map(e => `${e.className}: ${e.textContent.trim().slice(0, 30)}`)"""
    def proj(lk, w=1440): x = at(w, 900, "#/proj/%2FUsers%2Falex%2Fcode%2Fshop-api", lk); x.evaluate("localStorage.setItem('grp:done', '1')"); x.st["api"]["/api/sessions"]["tmux"].append({"kind": "tmux", "name": "ag", "windows": 1, "attached": 0, "activity": F.NOW, "path": f"{F.H}/code/shop-api", "command": "zsh", "agent": {"name": "aider", "event": "done", "message": "tidied up", "at": F.NOW}}); x.st["api"]["/api/sessions"]["projects"][0]["coordinator"].update({"state": "working", "last": "On it."}); x.reload(); return x
    PS, PN, PC = proj("soft"), proj("soft", 390), proj("classic"); pause(PC, 1800)
    for n, x in (("the project page", PS), ("the project page on a phone", PN), ("the home page", SW), ("the home page on a phone", SN)): t_ = x.evaluate(tinted); ok(f"{n}: no text in a state's colour {t_[:5] or ''}", x.locator("#dash :is(.card, .pjc, .pjcard, .coord)").count() > 3 and not t_)
    ok(f"(classic has them: {len(PC.evaluate(tinted))})", len(PC.evaluate(tinted)) > 8); res = PS.evaluate("[...document.querySelectorAll('#dash .card:has(.result)')].filter(e => e.offsetHeight).map(e => [getComputedStyle(e.querySelector('.result')).color, getComputedStyle(e.querySelector('.name')).color, !!e.querySelector('.l1 > .look-dot.ready:first-child'), getComputedStyle(e).backgroundColor])")
    ok(f"a finished session: its output in the colour of its name, a green dot before the name, a neutral card ({len(res)})", len(res) > 2 and all(r[0] == r[1] and r[2] and r[3] == "rgb(23, 26, 33)" for r in res))
    rows_ = PS.evaluate("[...document.querySelectorAll('.trow:not(.done), .chead')].map(e => [e.querySelector('.tname, b').textContent, [...(e.querySelector('.look-dot')?.classList || [])][1] || '', !e.querySelector('.look-dot') || e.firstElementChild.matches('.look-dot')])"); ok(f"the threads and the coordinator: a dot before the name instead {rows_}", rows_ == [["Coordinator", "work", True], ["webhooks", "ready", True], ["tests", "work", True], ["load-test", "work", True]])
    print("sounds and notifications"); emo = lambda pg: [pg.inner_text("#soundBtn"), pg.inner_text("#notif")]; ok(f"classic keeps the emoji {emo(PC)}", emo(PC) == ["🔇", "🔕"] and PC.locator("#top svg").count() == 0)
    icon = """s => { const e = document.querySelector(s), v = e.querySelector('svg'), r = x => { const q = x.getBoundingClientRect(); return [q.height, q.top + q.height / 2] }, c = v && getComputedStyle(v); return { text: e.textContent.trim(), svg: v && [v.dataset.icon, v.dataset.on, r(v)[0], c.strokeWidth, c.stroke === getComputedStyle(e).color, v.querySelectorAll('.look-slash').length], box: r(e), k: r(document.querySelector('#findBtn')), title: e.title } }"""
    for x in (PS, PN):
        for s_, n in (("#soundBtn", "sound"), ("#notif", "bell")): i = x.evaluate(icon, s_); ok(f"{n}, off: a line icon with a slash, as high as ⌘K and level with it {i}", i["text"] == "" and i["svg"] == [n, "0", 18, "1.5px", True, 1] and abs(i["box"][0] - i["k"][0]) <= 1 and abs(i["box"][1] - i["k"][1]) <= 0.6 and i["title"] == PC.get_attribute(s_, "title"))
        ok("…a finger has 44 px to hit", x.evaluate("['#soundBtn', '#notif'].every(s => { const r = document.querySelector(s).getBoundingClientRect(), y = r.top + r.height / 2; return [-21, 0, 21].every(d => document.elementFromPoint(r.left + r.width / 2, y + d)?.closest(s)) })"))
    PS.click("#soundBtn"); i = PS.evaluate(icon, "#soundBtn"); ok(f"sounds on: no slash {i['svg']}", i["svg"][:2] == ["sound", "1"] and i["svg"][5] == 0 and "Sounds" in i["title"]); PS.click("#soundBtn"); ok("…and off again", PS.evaluate(icon, "#soundBtn")["svg"][5] == 1)
    BL = at(1180, 820, look_="soft"); BL.context.add_init_script("const reg = { pushManager: { getSubscription: async () => ({ endpoint: 'x', toJSON: () => ({}) }) } }; Object.defineProperty(navigator, 'serviceWorker', { value: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg), addEventListener() {} } }); window.PushManager = window.PushManager || function () {}"); BL.reload(); pause(BL, 1500); i = BL.evaluate(icon, "#notif"); ok(f"notifications on: no slash {i['svg']}", i["svg"][:2] == ["bell", "1"] and i["svg"][5] == 0 and "are on" in i["title"])
    T = at(1180, 820, look_="soft"); pause(T, 1500); low = T.evaluate("[...document.querySelectorAll('#sideList .si, #sideList summary')].filter(e => e.offsetHeight).map(e => e.offsetHeight)"); ok(f"for a finger every row is at least 44 px: {min(low)}", len(low) > 20 and min(low) >= 44)
    fit = "(() => { const r = [...document.querySelectorAll('#sideList .si')].map(e => e.getBoundingClientRect()); return [Math.max(...r.map(x => x.height)), r.filter(x => x.bottom <= innerHeight).length, matchMedia('(hover: hover) and (pointer: fine)').matches] })()"
    M1, M2 = at(1440, 900, touch=False), at(1440, 900, look_="soft", touch=False); pause(M2, 1500); f1, f2 = M1.evaluate(fit), M2.evaluate(fit); ok(f"with a mouse: rows of at most 46 px, and at least 14 of them in 900 px (classic {f1[1]}): {f2}", f1[2] and f2[2] and f2[0] <= 46 and f2[1] >= 14); worse = bare(M2.evaluate(LOOK_TEXT)) - bare(M1.evaluate(LOOK_TEXT)); ok(f"…and as readable as before {sorted(worse)[:4] or ''}", not worse)
    P = A["phone"]; ok("phone: nothing sticks out, fields keep the 16 px that stop iOS from zooming", P.evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('#dash').scrollWidth <= innerWidth && ['#input', '#newPrompt', '#findInput', '#sideFilter'].every(s => parseFloat(getComputedStyle(document.querySelector(s)).fontSize) >= 16)"))
    ok("phone: every project card still shows a name, no shorter than in classic by more than a letter", all(a > 12 and a >= c - 9 for a, c in zip(*(x.evaluate("[...document.querySelectorAll('.pjc1 b')].map(e => e.offsetWidth)") for x in (P, ref["phone"]))))); ok("a tag is one line", H.evaluate("[...document.querySelectorAll('#side .hn')].every(e => e.offsetHeight < 22)"))
    print("a day of the activity map"); days = F.DASH_STATS["days"]; sec = lambda pg, i: pg.locator(".actm-right section").nth(i).inner_text(); fmt = lambda n: f"{n / 1e6:.1f}M" if n >= 1e6 else f"{int(n / 1000 + .5)}k"; row_ = lambda pg, i: pg.locator(".actm-row").nth(i)
    before = [sec(T, i) for i in range(3)]; row_(T, 9).locator(".actm-cells").tap(); pause(T, 100); d9 = datetime.date.fromisoformat(days[9]["date"]); one, two, three = (sec(T, i) for i in range(3))
    ok(f"a tap: its figures instead of today's: {one!r}", f"{d9:%a} {d9.day} {d9:%b}" in one and fmt(days[9]["out"]) in one and f"{days[9]['prompts']} messages" in one and "finished" not in one and "usual day" not in one); ok("the quota stays what it is now", two == before[1])
    ok(f"…and its busiest sessions: {three!r}", "Top that day" in three and [x["name"] for x in days[9]["topOut"]] == T.locator(".actm-top .actm-name").all_inner_texts() and [fmt(x["tokens"]) for x in days[9]["topOut"]] == T.locator(".actm-n").all_inner_texts() and T.locator(".actm-top").first.get_attribute("href") == days[9]["topOut"][0]["href"])
    ok("the row is marked, and only it", T.evaluate("[...document.querySelectorAll('.actm-row')].map((r, i) => r.matches('.sel') && r.getAttribute('aria-pressed') === 'true' ? i : -1).filter(i => i >= 0)") == [9])
    pause(T, 4300); ok("it stays through the refreshes", row_(T, 9).get_attribute("aria-pressed") == "true"); row_(T, 9).locator(".actm-cells").tap(); pause(T, 100); ok("a second tap: today again", [sec(T, i) for i in range(3)] == before and T.locator(".actm-row.sel").count() == 0)
    row_(T, 3).locator(".actm-cells").tap(); pause(T, 100); T.locator(".actm-back").tap(); pause(T, 100); ok("so does “back to today”", [sec(T, i) for i in range(3)] == before); row_(T, 3).locator(".actm-cells").tap(); pause(T, 100); row_(T, 13).locator(".actm-cells").tap(); pause(T, 100); ok("and today's own row", [sec(T, i) for i in range(3)] == before)
    row_(H, 5).focus(); H.keyboard.press("Enter"); pause(H, 100); ok("Enter does it, too, and the row keeps the focus", row_(H, 5).get_attribute("aria-pressed") == "true" and H.evaluate("document.activeElement.dataset.day") == days[5]["date"]); H.keyboard.press("Enter")
    s4 = T.st["api"]["/api/stats"] = copy.deepcopy(F.DASH_STATS); s4["updatedAt"] = "x"; s4["machines"][1]["dayTops"] = False; s4["days"][4]["topOut"] = None; s4["days"][5].update({"topOut": [], "out": 0}); s4["days"][6]["topOut"][0]["href"] = ""; T.reload(); pause(T, 1300)
    row_(T, 6).locator(".actm-cells").tap(); pause(T, 100); ok("a machine without such lists is named; a session whose record is gone is no link", "without Laptop" in sec(T, 2) and T.locator(".actm-top").first.get_attribute("href") is None and T.locator(".actm-top[href]").count() == 4); row_(T, 4).locator(".actm-cells").tap(); pause(T, 100); ok("no list and nothing written are two different things", "no list for this day" in sec(T, 2)); row_(T, 5).locator(".actm-cells").tap(); pause(T, 100); ok("…", "nothing written that day" in sec(T, 2) and "no list" not in sec(T, 2))
    row_(C0, 9).locator(".actm-cells").tap(); pause(C0, 100); ok("in the classic look a tap changes nothing", C0.locator(".actm-row.sel, [data-day], .actm-back").count() == 0 and "Top today" in sec(C0, 2))
    Zp = at(1440, 900, look_="soft"); Zp.st["api"]["/api/ui"] = {"lang": "zh"}; Zp.evaluate("localStorage.setItem('lang', 'zh')"); Zp.reload(); pause(Zp, 1200); row_(Zp, 9).locator(".actm-cells").tap(); pause(Zp, 100); ok("Chinese", "外观: 经典 · 柔和" in Zp.inner_text("#dashBody") and "回到今天" in sec(Zp, 0) and "当天最多" in sec(Zp, 2))
    W.evaluate("document.querySelector('[data-setlook=classic]').click()"); W.wait_for_load_state(); pause(W, 1500); ok("back to classic: as recorded again", W.evaluate(LOOK_READ, [LOOK_KEYS["home"].split(";"), LOOK_PROPS]) == was["home"])
    return [*V.values(), *A.values(), T, Zp, C0, M1, M2, SW, SN, SZ, TS, TC, PS, PN, PC, BL]

def traces(b):
    """What stays visible: a session that was continued in a new one, a refused merge, a machine that does not answer. Both looks, both languages, both home pages."""
    WHY = "/Users/alex/code/search has changes that are not committed: src/query/score.ts. Nothing was merged."; PROJ = "#/proj/%2FUsers%2Falex%2Fcode%2Fsearch"
    def at(look_="classic", lang="en", w=1180, h=820, hash_="", home="old"):
        st = S.home_state(); d = copy.deepcopy(F.HOME); fl = copy.deepcopy(F.HOME_FLEET); st["api"].update({"/api/sessions": d, "/api/fleet": fl, "/api/ui": {"lang": lang}}); st.pop("chats")
        old = lambda: F.job("0a1d0001", "Shop release · coordinator", "blocked", "waits for your word", f"{F.H}/code/search", 3, needs="Keep 72 hours?", tempo="blocked", phase="idle") | {"saidAt": F.NOW - 181_000}; new = lambda: F.job("0b2e0002", "Shop release · coordinator", "done", "carries on from the note", f"{F.H}/code/search", 1)
        d["jobs"] += [old(), new()]; fl["nodes"][0]["data"]["jobs"] += [old(), new()]; m = d["marks"]; m["replaced"] = {k + "0a1d0001": {"by": "0b2e0002", "at": F.NOW} for k in (":", "laptop:")}; m["handled"].update({k: F.NOW + 5000 for k in m["replaced"]})
        d["jobs"].append(F.job("0c3f0003", "price list", "blocked", "waits", f"{F.H}/code/search", 4, needs="Net or gross?", tempo="blocked", phase="idle")); m["handled"][":0c3f0003"] = F.NOW + 5000      # handled, but not replaced: its question stands
        next(x for x in d["projects"][1]["threads"] if x["name"] == "ranking")["refused"] = {"time": F.NOW, "why": WHY, "head": "77ab10c"}
        ctx, pg = S.page_for(b, w, h, 1, st, has_touch=True); ctx.add_init_script(f"localStorage.setItem('home', '{home}'); localStorage.setItem('look', '{look_}'); localStorage.setItem('grp:handled', '1')")
        pg.errs, pg.d, pg.fl = [], d, fl; pg.on("pageerror", lambda e: pg.errs.append(str(e)))
        def on_marks(route):
            for it in route.request.post_data_json["items"]:
                if "later" in it: m["later"].pop(it["key"], None) if it["later"] is None else m["later"].__setitem__(it["key"], it["later"])
                if "handled" in it: m["handled"].pop(it["key"], None) if not it["handled"] else m["handled"].__setitem__(it["key"], it["upTo"])
            route.fulfill(status=200, content_type="application/json", body=json.dumps(m))
        pg.route("**/api/marks", on_marks); pg.route("**/n/laptop/api/stop", lambda r: r.fulfill(status=502, content_type="application/json", body=json.dumps({"error": "Laptop is unreachable (The operation timed out.)", "unreachable": {"label": "Laptop", "raw": "The operation timed out."}})))
        pg.goto(S.BASE + "/" + hash_); return pg
    C, SO, Z, PR, PS, PH, LI, OF, OZ = at(), at("soft"), at("soft", "zh"), at(hash_=PROJ, h=2000), at("soft", hash_=PROJ, h=2000), at("soft", "zh", 390, 844, hash_=PROJ), at(home="new"), at(hash_="#/job/0a1d0001/laptop"), at("soft", "zh", hash_="#/job/0a1d0001/laptop"); pause(OZ, 2500)
    groups = lambda pg: pg.evaluate("""() => { const out = {}; let g = ''; for (const e of document.querySelectorAll('#sideList .sg, #sideList .si, #sideList summary')) { if (e.matches('.sg')) g = e.firstChild.data; else if (e.matches('summary')) { if (e.parentElement.dataset.g === 'handled') g = 'Handled'; } else (out[g] ||= []).push(e.querySelector('b').textContent + (e.querySelector('.replaced') ? ' [' + e.querySelector('.replaced').textContent + ']' : '')) } return out }""")
    print("continued in a new session"); OLD, NAME = "Shop release · coordinator [replaced]", "Shop release · coordinator"
    for n, pg in (("classic", C), ("soft", SO)): g = groups(pg); ok(f"{n}: both old ones, here and on the laptop, are among the handled, with the tag", g["Handled"].count(OLD) == 2 and OLD not in g.get("Needs you", [])); ok(f"{n}: the new ones carry none; another handled session's question still stands", sum(x == NAME for xs in g.values() for x in xs) == 2 and "price list" in g["Needs you"])
    ok("Chinese", "Shop release · coordinator [已被接替]" in groups(Z)["Handled"]); C.locator("#sideList [data-successor$='/laptop']").first.tap(); pause(C, 400); ok("the tag leads to the successor, on its own machine", C.url.endswith("#/job/0b2e0002/laptop")); OF.locator("#meta [data-successor]").tap(); pause(OF, 300); ok("…also from the old conversation", OF.url.endswith("#/job/0b2e0002/laptop")); OF.go_back(); pause(OF, 500)
    C.keyboard.press("Control+k"); C.fill("#findInput", "shop release"); C.locator("#findList [data-successor$='0002']").first.tap(); pause(C, 300); ok("…and from the switcher, which closes", C.url.endswith("#/job/0b2e0002") and not C.evaluate("document.querySelector('#findDlg').open"))
    card = lambda pg: pg.locator("#dash .card", has=pg.locator(".replaced")).first; PR.locator("#dash [data-mark=':0a1d0001']").tap(); pause(PR, 500); ok("the project page: ↩ brings it back to “Needs you”, with the tag", "Needs you" in card(PR).evaluate("e => e.parentElement.querySelector('h2')?.textContent || ''") and "Keep 72 hours?" in card(PR).inner_text() and groups(PR)["Needs you"].count(OLD) == 1)
    pause(PR, 4300); ok("…without a notice: a mark is no news", PR.locator("#toasts .toast").count() == 0)
    PR.locator("#dash [data-mark=':0a1d0001']").tap(); pause(PR, 500); ok("…and ✓ takes it away again", OLD not in groups(PR)["Needs you"])
    ok("the one list: neither is there", not LI.locator("#sideList .lr", has_text="Shop release").locator(".replaced").count()); LI.fill("#sideFilter", "shop release"); pause(LI, 300); ok("…but searching finds them, with the tag", LI.locator("#sideList .lr .replaced").count() == 2); LI.fill("#sideFilter", "")
    print("a refused merge"); row = lambda pg: pg.locator(".trow", has_text="ranking").first
    for n, pg in (("classic", PR), ("soft", PS)): ok(f"{n}: the project page has the time and the reason, and still the button", "Merge refused at" in row(pg).inner_text() and WHY in row(pg).inner_text() and row(pg).locator("[data-land]").count() == 1); ok(f"{n}: the session's card, too", WHY in pg.locator("#dash .card", has_text="Search rewrite · ranking").inner_text())
    ok("Chinese, on a phone, nothing sticks out", "合并被拒绝：" in row(PH).inner_text() and PH.evaluate("document.querySelector('#dash').scrollWidth <= document.querySelector('#dash').clientWidth"))
    si = lambda pg: pg.locator("#sideList .si[href='#/job/5e010001']"); ok("classic sidebar: in words, no colour", "Merge refused at" in si(C).inner_text() and si(C).get_attribute("data-tone") is None); ok("soft: a red card with its words", si(SO).get_attribute("data-tone") == "problem" and "✕ merge refused" in si(SO).inner_text() and WHY in si(SO).inner_text()); ok("soft: the project's card says it", SO.locator(".pjcard-th[data-tone=problem]", has_text="ranking").count() == 1)
    ok("the one list: a red row with the reason", "bad" in row_(LI).get_attribute("class") and "Merge refused at" in row_(LI).inner_text()); row_(LI).click(); pause(LI, 400); ok("…and beside it", WHY in LI.inner_text("#paneTop"))
    for pg in (PR, SO): next(x for x in pg.d["projects"][1]["threads"] if x["name"] == "ranking")["refused"] = None
    pause(SO, 4600); ok("gone when the server no longer has it", "merge refused" not in PR.inner_text("body").lower() and "merge refused" not in SO.inner_text("body").lower() and si(SO).get_attribute("data-tone") == "ready")
    print("a machine that does not answer")
    for pg, says in ((OF, "Laptop cannot be reached. It did not answer in time."), (OZ, "连不上 Laptop。它没有及时回应。")):
        pg.on("dialog", lambda x: x.accept()); j = next(j for j in pg.fl["nodes"][0]["data"]["jobs"] if j["id"] == "0a1d0001"); j.update({"phase": "working"}); pause(pg, 4300); pg.click("#stopBtn"); pause(pg, 500); x = pg.locator(".toast.raw"); ok(f"{says}", x.count() == 1 and x.inner_text().strip() == says and x.get_attribute("title") == "The operation timed out.")
    return [C, SO, Z, PR, PS, PH, LI, OF, OZ]
row_ = lambda pg: row(pg, RANKING)

# The device's voice, held by the test: a text begins at once (unless SP.mode says otherwise) and ends when the test says so.
SPEECH = """(() => { const SP = window.SP = { said: [], q: [], cancels: 0, mode: '' }; let on = false;
  class U { constructor(t) { this.text = t; } }
  const next = () => { if (on || !SP.q.length) return; on = true; const u = SP.q[0]; SP.said.push(u.text); u.onstart?.({}); };
  const synth = { get speaking() { return on; }, get pending() { return SP.q.length > (on ? 1 : 0); }, speak(u) { if (SP.mode === 'silent') return; if (SP.mode) return setTimeout(() => u.onerror?.({ error: SP.mode })); SP.q.push(u); setTimeout(next); }, cancel() { SP.cancels++; const q = SP.q; SP.q = []; on = false; q.forEach(u => setTimeout(() => u.onerror?.({ error: 'canceled' }))); } };
  SP.end = () => { while (SP.q.length) { if (!on) next(); const u = SP.q.shift(); on = false; u.onend?.({}); if (u === SP.stopAt) break; } };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true }); Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: U, configurable: true, writable: true });
  SP.show = v => { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }; })()"""
def voice_kit(b):
    """Pages in voice mode with a stand-in for the device's voice."""
    JOB, OTHER = "#/job/1a9047c3", "#/job/7be2190d"; seq = [900]
    def at(w=1180, h=820, on=True, look_="classic", lang="en", ua=None, extra=None, chats=None):
        pg = open_page(b, w, h, lang=lang); pg.set_default_timeout(5000); pg.context.add_init_script(SPEECH); pg.st["prompts"].pop("job:1a9047c3", None); pg.st["prompts"].pop("job:7be2190d", None)
        pg.st["chats"] = chats if chats is not None else {"1a9047c3": [F.ev("user", 1, 9, text="hello"), F.ev("assistant", 2, 8, text="An old message.")], "7be2190d": [F.ev("assistant", 3, 8, text="Old, elsewhere.")]}
        if ua: pg.context.add_init_script(f"for (const [k, v] of Object.entries({json.dumps(ua)})) Object.defineProperty(navigator, k, {{ value: v, configurable: true }})")
        set_ = {"look": look_, "lang": lang, "tab:job:w": "chat", "tab:job:n": "chat", **({"voice": "1"} if on else {}), **(extra or {})}
        pg.evaluate("o => { for (const [k, v] of Object.entries(o)) localStorage.setItem(k, v) }", set_); pg.goto(S.BASE + "/" + JOB); pg.reload(); pause(pg, 1300); return pg
    tell = lambda pg, *evs: (pg.st["tail"].send(json.dumps({"t": "events", "evs": list(evs)})), pause(pg, 150))
    def msg(text, k="assistant", **kw): seq[0] += 1; return F.ev(k, seq[0], 0, text=text, **kw)
    said = lambda pg: " ".join(pg.evaluate("SP.said")); clear = lambda pg: pg.evaluate("SP.said.length = 0"); end = lambda pg: (pg.evaluate("SP.end()"), pause(pg, 80))
    quiet = lambda pg: (pg.evaluate("SP.end(); SP.end(); SP.end()"), pause(pg, 60), clear(pg)); talking = lambda pg: pg.evaluate("speechSynthesis.speaking"); bar = lambda pg: pg.inner_text("#voiceBar") if pg.is_visible("#voiceBar") else ""
    menu = lambda pg, m: (pg.st["prompts"].__setitem__("job:1a9047c3", m), pg.st["tail"].send(json.dumps({"t": "menu", "menu": F.signed(m)})), pause(pg, 150))
    return SimpleNamespace(**locals())
def voice(b):
    """What is read and what is not, and what stops it."""
    print("voice mode")
    v = voice_kit(b); JOB, OTHER, at, tell, msg, said, clear, end, quiet, talking, bar, menu = (getattr(v, n) for n in "JOB OTHER at tell msg said clear end quiet talking bar menu".split())
    A = at(on=False); tell(A, msg("Nobody asked for this.")); ok("off by default: no bar, nothing read", not bar(A) and said(A) == "")
    A.click("#speak"); pause(A, 100); ok("…the button beside the box still reads the latest reply", "Nobody asked" in said(A) and A.inner_text("#speak") == "■"); A.click("#speak"); ok("…and stops", not talking(A) and A.inner_text("#speak") == "🔊"); clear(A)
    A.click("#moreBtn"); A.click('#meta [data-voice="1"]'); pause(A, 100); ok("switched on: said aloud within the tap, the bar is there, nothing old is read", said(A) == "Voice mode is on" and "Send after a pause" in bar(A)); quiet(A)
    A.reload(); pause(A, 1300); ok("kept on this device; opening a conversation reads nothing old", "Voice mode is on" in bar(A) and said(A) == "")
    print("what is read"); tell(A, msg("The build is green."), F.ev("tool", 700, 0, name="Bash", summary="ls", input="ls -la secret", toolId="v1"), F.ev("result", 701, 0, toolId="v1", text="total 48 output lines", isError=False), msg("a word of my own", "user"))
    was_ = bar(A); end(A); end(A); end(A)
    ok(f"a new message, but no tool, no output, not your own words: {said(A)!r}", said(A) == "The build is green." and "Reading" in was_); quiet(A)
    tell(A, msg("Run `bun test`:\n\n```\nrm -rf build\n```\n\nand\n\n```\nmake all\n```\n\nthen look.")); end(A); ok(f"code blocks: one word, once: {said(A)!r}", said(A).count("code") == 1 and "bun test" in said(A) and "rm -rf" not in said(A) and "make" not in said(A) and "then look" in said(A)); quiet(A)
    tell(A, msg("先运行：\n\n```\nrm -rf build\n```\n\n然后再看一下结果。")); end(A); ok(f"…in Chinese for a Chinese text: {said(A)!r}", "代码" in said(A) and "rm" not in said(A) and "code" not in said(A)); quiet(A)
    tell(A, msg("First.")); tell(A, msg("Second.")); tell(A, msg("Third.")); tell(A, msg("Fourth.")); ok("while one is read the others wait", said(A) == "First."); end(A); ok(f"then the newest, and the number of the others on the screen, not aloud: {bar(A).splitlines()[:1]}", said(A).startswith("First. Fourth.") and "2 earlier skipped" in bar(A) and "skipped" not in said(A)); quiet(A)
    print("what stops it"); tell(A, msg("A long story.")); A.click('#voiceBar [data-vb="stop"]'); ok("the stop control", not talking(A) and "Reading" not in bar(A)); clear(A); tell(A, msg("Another.")); tell(A, msg("And one waiting.")); A.click("#speak"); pause(A, 200); ok("the button beside the box, too, with what was to follow", said(A) == "Another." and not talking(A)); clear(A)
    tell(A, msg("Being read.")); on_ = talking(A); A.focus("#input"); A.keyboard.press("Shift"); still = talking(A); A.keyboard.press("h"); ok("the first letter typed (Shift alone does not)", on_ and still and not talking(A)); clear(A)
    tell(A, msg("Came while writing.")); tell(A, msg("Came later.")); ok("what comes while you write waits, and the bar says so", said(A) == "" and "finished writing" in bar(A)); A.click("#send"); pause(A, 200); ok("…until it is sent", said(A) == "Came later." and "1 earlier skipped" in bar(A)); quiet(A)
    A.evaluate("document.activeElement.blur()"); tell(A, msg("Read in the first one.")); on_ = talking(A); A.evaluate(f"location.hash = '{OTHER}'"); pause(A, 500); ok("another conversation is opened: silent, and nothing old is read there", on_ and not talking(A) and "elsewhere" not in said(A)); A.evaluate(f"location.hash = '{JOB}'"); pause(A, 500); clear(A)
    tell(A, msg("Being read.")); on_ = talking(A); A.evaluate("SP.show('hidden')"); ok("the page is hidden: silent", on_ and not talking(A)); clear(A); tell(A, msg("Arrived unseen.")); A.evaluate("SP.show('visible')"); pause(A, 100); ok("…what comes then is not read, not afterwards either", said(A) == ""); tell(A, msg("Seen again.")); ok("…the next one is", said(A) == "Seen again."); quiet(A)
    A.click('#tabs .tab[data-tab="split"]'); pause(A, 500); tell(A, msg("Beside the terminal.")); on_ = talking(A); A.focus(".xterm-helper-textarea"); A.keyboard.press("l"); ok("split view: typing into the terminal stops it, too", on_ and not talking(A)); clear(A)
    A.evaluate("document.activeElement.blur()"); tell(A, msg("Being read.")); on_ = talking(A); A.click('#tabs .tab[data-tab="term"]'); pause(A, 200); ok("the conversation is put away for the terminal: silent", on_ and not talking(A)); clear(A); tell(A, msg("Behind the terminal.")); ok("the conversation is not in front (Terminal): not read", said(A) == ""); A.click('#tabs .tab[data-tab="chat"]'); pause(A, 200)
    seen_ = msg("Before the line broke."); tell(A, seen_); quiet(A); A.st["chats"]["1a9047c3"] += [seen_, msg("Written while it was broken.")]; A.st["tail"].close(); pause(A, 2700); ok(f"the connection broke and came back: only what is new: {said(A)!r}", said(A) == "Written while it was broken."); quiet(A)
    tell(A, msg("Being read.")); A.click('#voiceBar [data-vb="off"]'); ok("switched off: silent, the bar is gone", not talking(A) and not bar(A) and A.evaluate("localStorage.getItem('voice')") == "0"); clear(A); tell(A, msg("Not this one.")); ok("…and nothing more is read", said(A) == "")
    d_ = A.st["api"]["/api/sessions"]; links = [f"#/t/{d_['transcripts'][0]['sessionId']}", f"#/cx/{next(c for c in d_['codex'] if not c.get('node'))['id']}"]; have = []
    for l in links: A.evaluate("l => location.hash = l", l); pause(A, 400); A.click('#meta [data-voice="1"]'); pause(A, 100); have.append((bool(bar(A)), said(A))); A.click('#voiceBar [data-vb="off"]'); clear(A)
    ok(f"the switch is there in an earlier conversation and in a Codex one, too: {have}", have == [(True, "Voice mode is on")] * 2)
    print("a question"); B = at(); tell(B, msg("Look at this.")); menu(B, F.ASK_SYN); tell(B, msg("Said meanwhile.")); end(B); end(B); end(B); q = said(B); ok(f"read with its options, after the messages: {q!r}", q.startswith("Look at this. Said meanwhile. The synonym list") and "Option 1: Build our own" in q and "Option 2: Use WordNet" in q and "your own answer" in q)
    clear(B); menu(B, {**F.ASK_SYN, "options": [{**o, "selected": o["n"] == 2} for o in F.ASK_SYN["options"]]}); ok("the cursor moves in it: not read again", said(B) == ""); menu(B, {**F.ASK_SYN, "title": "And the second one?"}); ok("the next question is", "And the second one?" in said(B)); menu(B, None); pause(B, 1000); ok("answered: not read on", not talking(B))
    B.evaluate("SP.show('hidden')"); clear(B); menu(B, F.ASK_SYN); hid = said(B); B.evaluate("SP.show('visible')"); pause(B, 100); ok("one that came while the page was hidden is read when you are back: it still waits", hid == "" and "synonym list" in said(B)); quiet(B)
    print("a browser that does not let the page speak")
    for mode, w in (("not-allowed", 200), ("silent", 4900)):
        clear(B); B.evaluate("m => SP.mode = m", mode); tell(B, msg("Refused at first.")); before = bar(B); pause(B, w); ok(f"{mode}: a line says so, and how to start it", "did not let the page speak" in bar(B) and "Read it now" in bar(B) and "Reading" not in before + bar(B)); B.evaluate("SP.mode = ''"); B.click('#voiceBar [data-vb="read"]'); pause(B, 100); ok("…a tap reads it, and the line is gone", said(B) == "Refused at first." and "did not let" not in bar(B)); quiet(B)
    B.evaluate("SP.mode = 'synthesis-failed'"); tell(B, msg("Broken.")); pause(B, 100); ok("another failure is named", "synthesis-failed" in bar(B)); B.evaluate("SP.mode = ''")

    return [A, B]
def dictate(b):
    """Voice mode, writing: the hint at the system's dictation, and when a dictated message goes out by itself."""
    v = voice_kit(b); JOB, OTHER, at, tell, msg, said, clear, end, quiet, talking, bar, menu = (getattr(v, n) for n in "JOB OTHER at tell msg said clear end quiet talking bar menu".split())
    print("the device's own dictation"); mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"
    pages = {n: at(ua={"userAgent": u, "maxTouchPoints": tp}) for n, u, tp in (("Fn", mac, 0), ("microphone on the keyboard", mac, 5), ("Win + H", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0), ("", "Mozilla/5.0 (X11; Linux x86_64)", 0))}
    ok("Mac, iPad and Windows get their own line, another device none", all(n in bar(pg) and bar(pg).count("To dictate") == (1 if n else 0) for n, pg in pages.items())); M = pages["Fn"]; M.click('#voiceBar [data-vb="hint"]'); gone = "To dictate" not in bar(M); M.reload(); pause(M, 1200); ok("dismissed: for good", gone and bar(M) and "To dictate" not in bar(M))
    I = pages["microphone on the keyboard"]; I.click('#voiceBar [data-vb="off"]'); I.click("#moreBtn"); I.click('#meta [data-voice="1"]'); pause(I, 100); ok("an iPhone or iPad: the silent mode is mentioned, the page cannot see it", "silent mode" in I.inner_text("#toasts"))

    print("send after a pause"); say_ = lambda pg, text: (pg.focus("#input"), pg.keyboard.insert_text(text)); count = lambda pg: "Sending in" in bar(pg); msgs = lambda pg: [x["text"] for x in sent(pg, "/api/send")]; SEND = {"voiceSend": "1"}
    N, D, K, X, T, C, Q, P, R, H, Y = at(), *(at(extra=SEND) for _ in range(10)); V = at(on=False, extra=SEND)
    ok("off by default inside voice mode", "☐ Send after a pause" in bar(N) and "☑ Send after a pause" in bar(D))
    menu(Q, F.ASK_SYN); quiet(Q); Q.focus(".pc-text"); Q.keyboard.insert_text("an answer")
    say_(P, "dictated "); P.evaluate("""() => { const i = document.querySelector('#input'); i.value += 'pasted'; i.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true })) }""")
    R.fill("#input", ""); say_(R, "a draft"); R.evaluate(f"location.hash = '{OTHER}'"); pause(R, 300); R.evaluate(f"location.hash = '{JOB}'"); pause(R, 300); say_(R, " and more")
    tell(H, msg("The page reads this aloud.")); say_(H, "the page reads this")
    for pg in (N, V, X, T, C, Y): say_(pg, "hello there")
    K.focus("#input"); K.keyboard.type("typed by hand"); say_(Q, "in the box")
    for pg in (X, T, C, Y): pg.wait_for_function("document.querySelector('.vb-count')", timeout=4000)
    X.keyboard.press("Shift"); T.mouse.click(600, 300); C.click('#voiceBar [data-vb="cancel"]'); menu(Y, F.ASK_SYN); after = [count(pg) for pg in (X, T, C)]
    say_(D, "hello"); pause(D, 1500); D.keyboard.insert_text(" there"); t0 = time.time(); pause(D, 1500); early = count(D); D.wait_for_function("document.querySelector('.vb-count')", timeout=4000); shown_ = time.time() - t0; nothing = msgs(D) == []
    D.wait_for_function("!document.querySelector('#input').value", timeout=6000); took = time.time() - t0; pause(D, 200)
    ok(f"dictated: a countdown {shown_:.1f} s after the last change, not after the first", not early and nothing and 2.3 < shown_ < 3.6); ok(f"…then it is sent, once, as Send does: {msgs(D)}, {took:.1f} s", msgs(D) == ["hello there"] and 5.2 < took < 7.2 and (D.shown or {}).get("menu") == "" and D.locator(".ev.user.pending").count() == 1); pause(Y, 4000)
    ok("any key, a tap anywhere, Cancel: the countdown is gone at once, and nothing is sent later", not any(after) and not any(msgs(pg) for pg in (X, T, C)) and X.input_value("#input") == "hello there")
    ok("never what was typed by keys", not msgs(K) and not count(K)); ok("never without the option, nor without voice mode", not msgs(N) and not msgs(V)); ok("never something pasted, nor a draft brought back", not msgs(P) and not msgs(R) and R.input_value("#input") == "a draft and more")
    ok("never while a question waits, neither the box nor the answer field; one that comes ends the countdown", not msgs(Q) and not sent(Q, "/api/keys") and not msgs(Y) and not count(Y) and Y.input_value("#input") == "hello there"); ok("never what may be the page's own voice", not msgs(H) and not talking(H))
    say_(C, "!"); pause(C, 300); C.fill("#input", ""); say_(C, "a new one"); C.wait_for_function("document.querySelector('.vb-count')", timeout=4000); C.evaluate("SP.show('hidden')"); gone = not count(C); ok("the page is hidden during the countdown: ended", gone and not msgs(C))

    # the reviewer's cases: an answer whose question has gone meanwhile; words that arrive behind a hidden page; an input method that starts composing during the countdown
    AN, TM, HI, CO = (at(extra=SEND) for _ in range(4)); CX = at(extra={**SEND, "tab:codex:w": "chat"}); d_ = CX.st["api"]["/api/sessions"]; c_ = next(c for c in d_["codex"] if not c.get("node")); c_["tmux"] = "cxterm"; term_ = {"kind": "tmux", "name": "cxterm", "attached": 0, "activity": 0, "ask": {"title": "Run it?"}}; d_["tmux"] = [term_]; CX.evaluate("l => location.hash = l", f"#/cx/{c_['id']}"); pause(CX, 4300); quiet(CX)
    menu(AN, F.ASK_SYN); quiet(AN); TM.click('#tabs .tab[data-tab="term"]'); menu(TM, F.ASK_SYN); HI.evaluate("SP.show('hidden')"); pause(AN, 1200)      # longer than what may still be the page's own voice
    for pg in (TM, HI, CO, CX, AN): say_(pg, "yes, do it")
    pause(AN, 500); menu(AN, None); menu(TM, None); term_["ask"] = None; CO.wait_for_function("document.querySelector('.vb-count')", timeout=4000); CO.evaluate("document.querySelector('#input').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))"); off_ = not count(CO)
    pause(CO, 7000); there = lambda pg: pg.input_value("#input") == "yes, do it"
    ok("an answer whose question has gone meanwhile (answered elsewhere) is not sent as a message", not msgs(AN) and not count(AN) and there(AN)); say_(AN, " and more"); ok("…nor where the page does not see questions: behind the terminal, in a Codex conversation", not msgs(TM) and there(TM) and not msgs(CX) and there(CX))
    ok("words that arrive behind a hidden page: neither counted down nor sent", not msgs(HI) and not count(HI) and there(HI)); HI.evaluate("SP.show('visible')"); t0 = time.time(); HI.wait_for_function("document.querySelector('.vb-count')", timeout=4000); back_ = time.time() - t0; ok(f"…back in front the pause starts anew ({back_:.1f} s)", 2.3 < back_ < 3.6)
    ok("composing starts during the countdown: put off, nothing unfinished is sent", off_ and not count(CO) and not msgs(CO) and there(CO)); CO.evaluate("document.querySelector('#input').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))"); CO.wait_for_function("!document.querySelector('#input').value", timeout=8000); HI.wait_for_function("!document.querySelector('#input').value", timeout=8000); pause(CO, 200)
    ok("…and both go out then, once; the answer still does not, with more words either", msgs(CO) == msgs(HI) == ["yes, do it"] and not msgs(AN) and not count(AN) and AN.input_value("#input") == "yes, do it and more")

    print("both looks, phone, Chinese"); looks = [(lk, at(390, 844, look_=lk, lang=ln, extra=SEND, ua={"userAgent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", "maxTouchPoints": 5})) for lk, ln in (("classic", "en"), ("soft", "zh"))]; old_ = at(390, 844, on=False)
    for lk, pg in looks:
        pg.evaluate("SP.mode = 'not-allowed'"); tell(pg, msg("Hello.")); calm = bar(pg); say_(pg, "hello"); pause(pg, 2700)
        fits = pg.evaluate("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#voiceBar button')].every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 40 && r.width >= 40 })"); ok(f"phone, {lk}: everything fits, and a finger can hit it", fits and pg.evaluate("(e => e && e.offsetHeight < 30)(document.querySelector('.vb-count'))") and pg.locator(".vb-refused").count() == 1)
        if os.environ.get("QD_SHOTS"): pg.screenshot(path=f"{os.environ['QD_SHOTS']}/voice-phone-{lk}.png")
    Z = looks[1][1]; ok(f"Chinese: {bar(Z)!r}", "秒后发送" in bar(Z) and "停顿后发送" in calm and "需要你点一下" in bar(Z) and "口述" in bar(Z) and not any(w in bar(Z) or w in calm for w in ("Send", "Voice", "Read", "Cancel")))
    if os.environ.get("QD_SHOTS"): B = at(look_="soft"); tell(B, msg("One.")); tell(B, msg("Two.")); tell(B, msg("Three.")); end(B); pause(B, 100); B.screenshot(path=f"{os.environ['QD_SHOTS']}/voice-desktop.png")
    ok("off: the page is as it was, no bar and no place kept for it", old_.evaluate("(() => { const b = document.querySelector('#voiceBar'); return b.offsetHeight === 0 && !b.innerHTML })()"))
    return [AN, TM, HI, CO, CX, *pages.values(), N, D, K, X, T, C, Q, P, R, H, Y, V, old_, *(pg for _, pg in looks)]

def memory(b):
    """The project memory on a project's page: folded, newest first, plain text, removed only after a question; in both looks, English and Chinese, tablet and phone."""
    print("project memory"); day = 86_400_000; T0 = 1766700000000
    entries = [{"n": 3, "text": "The port is 8123.\n<img src=x onerror=\"window.hit = 1\"> <b>not bold</b>", "by": "ranking", "at": T0 + 2 * day}, {"n": 2, "text": "Run the tests with TZ=UTC: two of them compare dates. " + "x" * 300, "by": "", "at": T0, "pinned": True}, {"n": 1, "text": "from an older version", "by": "", "at": 0}]
    def at(w, h, look_="classic", lang="en", shown=True):
        pg = open_page(b, w, h, lang=lang); pg.evaluate("([k, l]) => { localStorage.setItem('look', k); localStorage.setItem('lang', l) }", [look_, lang]); pg.p = next(p for p in pg.st["api"]["/api/sessions"]["projects"] if p["name"] == "Search rewrite")
        if shown: pg.p.update({"notes": 3, "notesRev": 7})
        pg.st["api"]["/api/project-memory"] = {"rev": 7, "list": copy.deepcopy(entries)}; pg.asks = []; pg.on("request", lambda r: pg.asks.append(r.url) if "project-memory" in r.url else None)
        pg.goto(S.BASE + "/#/proj/%2FUsers%2Falex%2Fcode%2Fsearch"); pg.reload(); return pg
    W, N, SW, SN, Z, O, ON, OS = at(1180, 820), at(390, 844), at(1180, 820, "soft"), at(390, 844, "soft"), at(1180, 820, "soft", "zh"), at(1180, 820, shown=False), at(390, 844, shown=False), at(1180, 820, "soft", shown=False); pause(OS, 1500)
    places = "[...document.querySelectorAll('#dash .projhead > .prow, #dash .coord > .chead, #dash .coord > .clast2, #dash .trow, #dash .tgh')].map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })"
    for name, pg, bare in (("tablet", W, O), ("phone", N, ON), ("Soft", SW, OS)): x = pg.evaluate(places); ok(f"{name}: nothing above it has moved ({len(x)} places)", len(x) > 5 and x == bare.evaluate(places))
    ok("a machine whose Quarterdeck has no memory shows nothing", O.locator(".pjmem").count() == 0)
    for name, pg in (("tablet", W), ("phone", N), ("Soft, tablet", SW), ("Soft, phone", SN)):
        box = pg.locator("#dash .pjmem"); ok(f"{name}: folded, with the number, and not fetched yet", box.count() == 1 and box.inner_text().strip().endswith("Project memory · 3") and not pg.asks and not pg.locator(".pjmem-e").first.is_visible())
        box.locator("summary").tap(); pause(pg, 300); got = pg.locator(".pjmem-e").all_inner_texts(); ok(f"{name}: newest first, with author and date", len(got) == 3 and "ranking" in got[0] and "Dec 27, 2025" in got[0] and "Coordinator" in got[1] and "Pinned" in got[1] and "date not known" in got[2])
        ok(f"{name}: plain text, never markup", '<img src=x onerror="window.hit = 1"> <b>not bold</b>' in got[0] and pg.locator(".pjmem-t *").count() == 0 and pg.evaluate("window.hit") is None); ok(f"{name}: nothing sticks out", pg.evaluate("(() => { const c = document.querySelector('.coord').getBoundingClientRect(); return [...document.querySelectorAll('.pjmem *')].every(e => e.getBoundingClientRect().right <= c.right + .5) && document.documentElement.scrollWidth <= innerWidth })()"))
    pg = at(390, 844); before = pg.evaluate(places); head = lambda: pg.inner_text(".pjmem summary").strip(); ok("nothing is said about tidying when it is not time", head().endswith("Project memory · 3")); pg.p.update({"notesNew": 12}); pause(pg, 4300)
    ok("when it is: how many are new, in the same line, still folded, and nothing else has moved", head().endswith("Project memory · 3 · 12 new since last tidy") and not pg.locator(".pjmem-e").first.is_visible() and pg.evaluate(places) == before and pg.evaluate("(e => e.offsetHeight < 30)(document.querySelector('.pjmem summary'))"))
    if os.environ.get("QD_SHOTS"): pg.locator("#dash .coord").screenshot(path=f"{os.environ['QD_SHOTS']}/memory-tidy.png")
    pg.p.update({"notesLeft": 3}); pause(pg, 4300); ok("both reasons: both are said", head().endswith("Project memory · 3 · 12 new since last tidy · 3 left out of starting texts"))
    pg.p.pop("notesNew"); pause(pg, 4300); ok("only because some do not fit: that, and nothing about new ones", head().endswith("Project memory · 3 · 3 left out of starting texts") and pg.evaluate(places) == before and pg.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    pg.p.pop("notesLeft"); pause(pg, 4300); ok("tidied: it is gone", head().endswith("Project memory · 3")); Z.p.update({"notesNew": 12, "notesLeft": 3}); pause(Z, 4300); T = pg
    if os.environ.get("QD_SHOTS"):
        for name, pg in (("w", W), ("n", N), ("sw", SW), ("sn", SN)): pg.locator("#dash .coord").screenshot(path=f"{os.environ['QD_SHOTS']}/memory-{name}.png")
    pause(W, 4300); ok("it stays open through the refreshes, without fetching again", W.locator(".pjmem-e").first.is_visible() and len(W.asks) == 1)
    W.locator("[data-memdel]").nth(1).tap(); pause(W, 200); ok("deleting asks first, and names the entry", W.asked and "TZ=UTC" in W.asked[-1] and not sent(W, "/api/project"))
    W.yes = True; W.st["api"]["/api/project-memory"] = {"rev": 8, "list": [entries[0], entries[2]]}; W.p.update({"notes": 2, "notesRev": 8}); W.locator("[data-memdel]").nth(1).tap(); pause(W, 700)
    ok("confirmed: that entry, in the form that was shown", sent(W, "/api/project") == [{"op": "forget", "id": "5ea2c4", "n": 2, "at": T0, "by": "", "text": entries[1]["text"], "pinned": True}]); ok("the number and the list follow", "Project memory · 2" in W.inner_text(".pjmem") and W.locator(".pjmem-e").count() == 2 and "TZ=UTC" not in W.inner_text(".pjmem"))
    Z.locator(".pjmem summary").tap(); pause(Z, 300); zh = Z.inner_text(".pjmem"); ok("Chinese", all(x in zh for x in ("项目记忆 · 3 · 上次整理后新增 12 条 · 3 条放不进开场文字", "协调者", "日期不详", "置顶", "删除")) and not any(x in zh for x in ("Project memory", "Delete", "Pinned", "new since", "left out")))
    return [T, W, N, SW, SN, Z, O, ON, OS]

def newproject_kit(b):
    """Three ways to a coordinated project, one dialog: "New", a session's menu, the folder's page. A folder that has a project is said before the form."""
    H = F.H
    def at(w, h, look_="classic", lang="en", hash_="", edit=None):
        pg = open_page(b, w, h, lang=lang); pg.evaluate("([k, l]) => { localStorage.setItem('look', k); localStorage.setItem('lang', l); localStorage.setItem('home', 'old') }", [look_, lang]); pg.set_default_timeout(6000); pg.d = pg.st["api"]["/api/sessions"]
        if edit: edit(pg)
        def memory(route):                                       # as the server does: only a folder that exists has an answer
            q = parse_qs(urlparse(route.request.url).query); d = q["dir"][0]; pg.looked.append((route.request.url.split(str(S.PORT))[1].split("?")[0], d, q["profile"][0]))
            if pg.hold is not None: pg.hold.append(route); return
            if "typo" in d: return route.fulfill(status=400, content_type="application/json", body='{"error": "not a folder under your home folder"}')
            route.fulfill(status=200, content_type="application/json", body=json.dumps({**F.MEMORY, "dir": d, "trust": "parent" if "legacy" in d else "no" if "stranger" in d else "yes"}))
        pg.looked, pg.hold = [], None; pg.route("**/api/memory**", memory); pg.goto(S.BASE + "/" + hash_); pg.reload(); return pg
    is_open = lambda pg, i: pg.evaluate(f"document.querySelector('{i}').open"); ops = lambda pg: [x for u, x in pg.posts if u.endswith("/api/project")]
    fits = lambda pg, i: pg.evaluate(f"(() => {{ const d = document.querySelector('{i}'), c = d.getBoundingClientRect(); return c.left >= 0 && c.right <= innerWidth && d.scrollWidth <= d.clientWidth && [...d.querySelectorAll('button, .flabel, #newWhy, #newTaken')].every(e => !e.offsetHeight || e.getBoundingClientRect().right <= c.right) }})()")
    fields = lambda pg: pg.evaluate("[...document.querySelectorAll('#newForm > *')].filter(e => e.offsetHeight).map(e => e.id || e.querySelector('[id]')?.id || e.className)")
    def shot(pg, name):
        if os.environ.get("QD_SHOTS"): pg.screenshot(path=f"{os.environ['QD_SHOTS']}/newproject-{name}.png")
    def new(pg):
        if pg.is_hidden("#newBtn"): pg.goto(S.BASE + "/#"); pause(pg, 300)         # on a phone it is not there in a conversation
        pg.click("#newBtn"); pause(pg, 300)
    def folder(pg, d): pg.fill("#newCwd", d); pause(pg, 550)
    def menu(pg, id, node=""): pg.goto(S.BASE + f"/#/job/{id}" + (f"/{node}" if node else "")); pause(pg, 500); pg.click("#moreBtn"); pause(pg, 100); return pg.locator("#mkPjBtn")
    return SimpleNamespace(**locals())

def newproject(b):
    print("making a project"); k = newproject_kit(b); H, at, is_open, ops, fits, fields, shot, new, menu = k.H, k.at, k.is_open, k.ops, k.fits, k.fields, k.shot, k.new, k.menu; HINT = "One conversation that hands work"
    W, N, SW, SN = at(1180, 820), at(390, 844), at(1180, 820, "soft"), at(390, 844, "soft"); pause(SN, 1500)
    for name, pg in (("tablet", W), ("phone", N), ("Soft, tablet", SW), ("Soft, phone", SN)):
        new(pg); kinds = pg.locator("#newKind button"); ok(f"{name}: New offers a session, chosen, and a project, in plain sight", kinds.all_inner_texts() == ["A session", "A project (with a coordinator)"] and kinds.nth(1).is_visible() and kinds.nth(0).get_attribute("aria-pressed") == "true")
        ok(f"{name}: a session asks for what it asked for before", fields(pg) == ["newTitle", "newKind", "newHostRow", "newAgentRow", "newProfileRow", "flabel", "newProjWrap", "newCwd", "newMem", "newNameRow", "newPromptRow", "newModeRow", "newOk"] and pg.inner_text("#newOk") == "Start" and pg.inner_text("#newTitle") == "New background session")
        kinds.nth(1).tap(); pause(pg, 300); ok(f"{name}: a project asks for machine and folder only", fields(pg) == ["newTitle", "newKind", "newWhy", "newHostRow", "flabel", "newProjWrap", "newCwd"] + (["newTaken"] if pg.locator("#newTaken").is_visible() else []) + ["newMem", "newOk"] and HINT in pg.inner_text("#newWhy"))
        pg.locator(f'#newProjList [data-p="{H}/code/search"]').tap(); pause(pg, 200); ok(f"{name}: a folder with a project: said in that place, and no way on to the form", "has a project already: Search rewrite" in pg.inner_text("#newTaken") and pg.is_disabled("#newOk") and fits(pg, "#newDlg")); shot(pg, "taken-" + name.replace(", ", "-"))
        pg.locator("#newTaken button").tap(); pause(pg, 400); ok(f"{name}: …its page instead", "/proj/%2FUsers%2Falex%2Fcode%2Fsearch" in pg.url and not is_open(pg, "#newDlg") and pg.locator(".coord .chead").count() == 1)
        new(pg); ok(f"{name}: the next New is about a session again", pg.inner_text("#newOk") == "Start" and pg.is_visible("#newPrompt") and pg.is_enabled("#newOk")); pg.locator("#newKind button").nth(1).tap()
        pg.locator(f'#newProjList [data-p="{H}/code/site"]').tap(); pause(pg, 200); ok(f"{name}: a folder without one", pg.is_hidden("#newTaken") and pg.is_enabled("#newOk")); shot(pg, "new-" + name.replace(", ", "-")); pg.click("#newOk"); pause(pg, 400)
        ok(f"{name}: on to the project dialog, for that folder, with a new coordinator", is_open(pg, "#pjDlg") and not is_open(pg, "#newDlg") and pg.inner_text("#pjDlgTitle") == "Make this a project" and pg.input_value("#pjName") == "site" and pg.input_value("#pjCoordPick") == "" and fits(pg, "#pjDlg")); shot(pg, "form-" + name.replace(", ", "-"))
        pg.click("#pjOk"); pause(pg, 400); got = ops(pg); ok(f"{name}: created there, and no session started beside it", len(got) == 1 and got[0]["op"] == "create" and got[0]["cwd"] == f"{H}/code/site" and got[0]["coordinatorId"] == "" and not sent(pg, "/api/new"))
        m = menu(pg, "0b5e55ed"); ok(f"{name}: a session's menu has it", m.is_visible() and m.inner_text() == "Make this session a project" and pg.evaluate("document.querySelector('#meta').scrollWidth <= innerWidth && document.querySelector('#mkPjBtn').getBoundingClientRect().right <= innerWidth")); shot(pg, "menu-" + name.replace(", ", "-"))
        m.tap(); pause(pg, 300); ok(f"{name}: …the project dialog, with that session as the coordinator", is_open(pg, "#pjDlg") and not is_open(pg, "#newDlg") and pg.input_value("#pjCoordPick") == "0b5e55ed" and "landing page copy" not in pg.inner_text("#pjThreadPick") and "cookie banner" in pg.inner_text("#pjThreadPick"))
        pg.click("#pjOk"); pause(pg, 400); ok(f"{name}: …created in its folder", len(ops(pg)) == 2 and ops(pg)[1]["cwd"] == f"{H}/code/site" and ops(pg)[1]["coordinatorId"] == "0b5e55ed")
        menu(pg, "c0ffee12").tap(); pause(pg, 400); why = pg.inner_text("#newWhy"); ok(f"{name}: its folder has a project: a different folder is asked for first, and it says why", is_open(pg, "#newDlg") and not is_open(pg, "#pjDlg") and "~/code/shop-api has a project already (Release 3.9)" in why and "“dependency upgrade plan” stays where it is" in why and pg.is_disabled("#newOk") and pg.is_hidden("#newKind") and pg.is_disabled("#newHost") and fits(pg, "#newDlg")); shot(pg, "other-" + name.replace(", ", "-"))
        ok(f"{name}: …with the folders below it in the picker", pg.locator("#newProjList .pj").all_inner_texts() != [] and all("shop-api/" in x for x in pg.locator("#newProjList .pj").all_inner_texts())); pg.locator(f'#newProjList [data-p="{H}/code/shop-api/legacy"]').tap(); pause(pg, 300); pg.click("#newOk"); pause(pg, 400)
        ok(f"{name}: …then the project dialog, that session still the coordinator", is_open(pg, "#pjDlg") and pg.input_value("#pjName") == "legacy" and pg.input_value("#pjCoordPick") == "c0ffee12"); pg.click("#pjOk"); pause(pg, 400); ok(f"{name}: …created in the other folder", ops(pg)[2]["cwd"] == f"{H}/code/shop-api/legacy" and ops(pg)[2]["coordinatorId"] == "c0ffee12" and len(ops(pg)) == 3)
        new(pg); ok(f"{name}: nothing of it is left in New", pg.input_value("#newProjFilter") == "" and pg.input_value("#newCwd") == f"{H}/code/site" and pg.is_enabled("#newHost") and pg.is_visible("#newKind") and pg.inner_text("#newOk") == "Start"); pg.keyboard.press("Escape")
    return [W, N, SW, SN]

def newcases(b):
    print("making a project: the cases beside it"); k = newproject_kit(b); H, at, is_open, ops, shot, new, folder, menu = k.H, k.at, k.is_open, k.ops, k.shot, k.new, k.folder, k.menu
    pg, Z = at(1180, 820), at(1180, 820, "soft", "zh"); W = pg; pause(Z, 1500)
    m = menu(pg, "0b5e55ed"); m.tap(); pause(pg, 200); pg.click("#pjOk"); pause(pg, 300); ok("a first project, made", len(ops(pg)) == 1)
    for i, node, what in (("c0de0002", "", "a coordinator"), ("5e010001", "", "a thread"), ("9a1d0002", "gpu", "a thread on another machine")):
        ok(f"not in the menu of {what}", menu(pg, i, node).count() == 0 and pg.is_visible("#rmBtn"))
    same_id = lambda pg: pg.st["api"]["/api/fleet"]["nodes"][0]["data"]["jobs"][0].update({"id": "c0de0002"}); X = at(1180, 820, edit=same_id); pause(X, 700); ok("…but in that of another machine's session with the same id", menu(X, "c0de0002", "laptop").count() == 1)
    m = menu(pg, "51de0a11", "laptop"); m.tap(); pause(pg, 300); ok("a folder of the same path on another machine is another folder", is_open(pg, "#pjDlg") and pg.input_value("#pjCoordPick") == "51de0a11"); n = len(pg.posts); pg.click("#pjOk"); pause(pg, 300); ok("…and its machine is asked", [(u, x["coordinatorId"]) for u, x in pg.posts[n:] if u.endswith("/api/project")] == [("/n/laptop/api/project", "51de0a11")])
    new(pg); pg.locator("#newKind button").nth(1).tap(); pg.select_option("#newHost", "laptop"); pause(pg, 400); folder(pg, f"{H}/code/search"); ok("New: also there", pg.is_hidden("#newTaken") and pg.is_enabled("#newOk")); pg.select_option("#newHost", ""); pause(pg, 400); folder(pg, f"{H}/code/search/"); ok("…and here it has one, with a slash at the end too", pg.is_visible("#newTaken") and pg.is_disabled("#newOk"))
    folder(pg, f"{H}/code/typo"); pg.click("#newOk"); pause(pg, 300); ok("a folder that is not there: said, and no form", is_open(pg, "#newDlg") and not is_open(pg, "#pjDlg") and "not a folder" in pg.inner_text("#newMem"))
    folder(pg, ""); ok("no folder, no way on", pg.is_disabled("#newOk")); folder(pg, f"{H}/code/stranger"); ok("a folder that nothing trusts is warned about", pg.locator("#newMem .mtrust").count() == 1); folder(pg, f"{H}/code/legacy"); ok("…not one below a trusted folder: a project's sessions can start in that", pg.locator("#newMem .mtrust").count() == 0)
    pg.locator("#newKind button").nth(0).tap(); pause(pg, 400); ok("…while a session cannot", pg.locator("#newMem .mtrust").count() == 1 and pg.is_visible("#newPrompt")); pg.locator("#newKind button").nth(1).tap(); pause(pg, 300)
    pg.hold = []; pg.click("#newOk"); pg.d["projects"][1]["roots"][0]["cwd"] = f"{H}/code/legacy"; pause(pg, 4300); held, pg.hold = pg.hold, None
    for x in held: x.fulfill(status=200, content_type="application/json", body=json.dumps(F.MEMORY))
    pause(pg, 300); ok("a project made there on another device while the folder was looked up: no form", len(held) == 1 and is_open(pg, "#newDlg") and not is_open(pg, "#pjDlg") and pg.is_visible("#newTaken"))
    pg.click("#newOk", force=True); pause(pg, 300); ok("a project made there on another device meanwhile", is_open(pg, "#newDlg") and not is_open(pg, "#pjDlg") and pg.is_visible("#newTaken")); pg.keyboard.press("Escape"); pg.d["projects"][1]["roots"][0]["cwd"] = f"{H}/code/search"; pause(pg, 4300)
    n = len(ops(pg)); m = menu(pg, "0b5e55ed"); m.tap(); pause(pg, 200); pg.keyboard.press("Escape"); pause(pg, 300); ok("Esc in the project dialog creates nothing, also after one was created", not is_open(pg, "#pjDlg") and len(ops(pg)) == n)
    m = menu(pg, "c0ffee12"); m.tap(); pause(pg, 200); pg.keyboard.press("Escape"); pause(pg, 200); new(pg); pg.fill("#newPrompt", "look at it"); pg.click("#newOk"); pause(pg, 300); ok("New still starts a session, in the folder that stood there", [x["cwd"] + "|" + x["prompt"] for x in sent(pg, "/api/new")] == [f"{H}/code/legacy|look at it"] and len(ops(pg)) == n)
    new(pg); pg.locator("#newKind button").nth(1).tap(); pause(pg, 200); pg.keyboard.press("Escape"); pause(pg, 300); ok("Esc in New with a project chosen starts no session, also after one was started", not is_open(pg, "#newDlg") and len(sent(pg, "/api/new")) == 1)
    new(pg); pg.select_option("#newProfile", "work"); pause(pg, 300); was = pg.looked[-1][2]; pg.locator("#newKind button").nth(1).tap(); pause(pg, 300); ok("a project is looked up for the account its coordinator starts under", was == "work" and pg.looked[-1][2] == "default"); pg.keyboard.press("Escape")
    held = []; pg.route("**/api/projects**", lambda route: route.fallback() if "/n/" in route.request.url else held.append(route)); new(pg); pg.locator("#newKind button").nth(1).tap(); pg.st["api"]["/api/projects"] = {"projects": [{**F.PROJECTS["projects"][0], "path": f"{H}/there", "name": "there"}]}; pg.select_option("#newHost", "laptop"); pause(pg, 300)
    for x in held: x.fulfill(status=200, content_type="application/json", body=json.dumps(F.PROJECTS))
    pause(pg, 300); ok("a late list of the machine chosen before does not replace that of the chosen one", len(held) >= 1 and pg.locator("#newProjList .pj b").all_inner_texts() == ["there"] and pg.input_value("#newCwd") == f"{H}/there"); pg.keyboard.press("Escape")
    X.evaluate("localStorage.setItem('home', 'new')"); X.goto(S.BASE + "/#"); X.reload(); pause(X, 900); X.click("#listHead [data-new]"); pause(X, 300); ok("the ＋ of the one list opens the same dialog", X.locator("#newKind button").nth(1).is_visible())
    pg.goto(S.BASE + "/#/proj/%2FUsers%2Falex%2Fcode%2Fops"); pause(pg, 500); ok("the folder's page: the same name", pg.inner_text("#pjCreate").strip() == "＋ Make this a project"); pg.click("#pjCreate"); pause(pg, 200); ok("…and the same dialog", is_open(pg, "#pjDlg") and pg.inner_text("#pjDlgTitle") == "Make this a project" and pg.input_value("#pjName") == "ops")
    pg = Z; new(pg); ok("Chinese: New", pg.locator("#newKind button").all_inner_texts() == ["一个会话", "建成项目（带协调者）"]); pg.locator("#newKind button").nth(1).tap(); pg.locator(f'#newProjList [data-p="{H}/code/search"]').tap(); pause(pg, 200); ok("…a folder with a project", "这个文件夹已经有项目了：Search rewrite" in pg.inner_text("#newTaken") and pg.inner_text("#newOk") == "继续"); shot(pg, "zh-new"); pg.keyboard.press("Escape")
    m = menu(pg, "c0ffee12"); ok("…the menu", m.inner_text() == "把这个会话建成项目"); m.tap(); pause(pg, 300); ok("…another folder", "已经有项目了（Release 3.9）" in pg.inner_text("#newWhy")); shot(pg, "zh-other"); pg.keyboard.press("Escape"); pg.goto(S.BASE + "/#/proj/%2FUsers%2Falex%2Fcode%2Fops"); pause(pg, 500); ok("…the folder's page", pg.inner_text("#pjCreate").strip() == "＋ 建成项目"); pg.click("#pjCreate"); pause(pg, 200); ok("…the dialog", pg.inner_text("#pjDlgTitle") == "建成项目")
    return [W, Z, X]

def stale(b):
    """A question on the screen is the one that is asked now: a countdown in it, a refusal, a connection that was lost, another server."""
    print("a question card is true"); W, T = "/#/job/a41c07e2", "job:a41c07e2"; ONE = {**F.MENU, "auto": None}; OTHER = {**copy.deepcopy(ONE), "title": "Deploy it now?"}
    def at(lang="en", menu=ONE, w=1180, h=820):
        pg = open_page(b, w, h, lang=lang); pg.st["prompts"][T] = menu; pg.tails, pg.deaf = [], False
        def tail(ws):
            i = len(pg.tails); pg.tails.append(ws); ws.send(json.dumps({"t": "events", "evs": F.CHAT, "initial": True, "truncated": False})); ws.send(json.dumps({"t": "menu", "menu": pg.st.get("read", F.signed)(pg.st["prompts"].get(T))}))
            ws.on_message(lambda m: None if pg.deaf and i == 0 else ws.send('{"t": "alive"}'))      # deaf: the first connection leads nowhere, and the browser does not know
        pg.route_web_socket("**/ws/tail**", tail); pg.evaluate("l => localStorage.setItem('lang', l)", lang); pg.goto(S.BASE + W); pause(pg, 200); pg.tails.clear(); pg.reload(); return pg
    card, title = lambda pg: pg.is_visible("#promptCard"), lambda pg: pg.inner_text("#promptCard .pc-title"); frame = lambda pg, m: pg.tails[-1].send(json.dumps({"t": "menu", "menu": F.signed(m)})); press = lambda pg, n: pg.locator(f'#promptCard button.pc-opt[data-n="{n}"]').click()
    left = lambda s: {**ONE, "auto": {"what": "block", "left": s}}; toast = lambda pg: pg.inner_text("#toasts")
    A, B, C, D, E, G, H, Z, L = at(menu=left("1:45")), at(), at(), at(), at(), at(), at(), at("zh", left("1:45")), open_page(b, 1180, 820); pause(L, 2200)
    ok("(the cards are there, one stream each)", all(card(x) and len(x.tails) == 1 for x in (A, B, C, D, E, G, H, Z)))
    # a countdown
    ok("a question that Claude Code settles by itself says when", "blocks this in 1:45" in A.inner_text("#promptCard")); ok("…in Chinese", "1:45 后自动拦下" in Z.inner_text("#promptCard"))
    A.evaluate("document.querySelector('#promptCard .pc-opt').same = 1"); A.st["prompts"][T] = left("1:44"); frame(A, left("1:44")); pause(A, 200); ok("a second later the time is another one, the buttons are the same", "1:44" in A.inner_text("#promptCard") and A.evaluate("document.querySelector('#promptCard .pc-opt').same") == 1)
    A.st["prompts"][T] = left("1:41"); press(A, 2); pause(A, 400); ok("…and an answer goes to it", sent(A, "/api/keys") == [{"target": T, "data": "2"}] and not A.refused)
    L.st["prompts"][T] = left("1:45"); row(L, PAY).click(); pause(L, 700); ok("the list shows the time, too", "blocks this in 1:45" in L.inner_text("#paneTop")); L.st["prompts"][T] = left("1:41"); L.keyboard.press("2"); L.keyboard.press("j"); pause(L, 500); ok("…and its answer goes out", sent(L, "/api/keys") == [{"target": T, "data": "2"}])
    # refused
    for pg in (B, Z): pg.st["prompts"].pop(T); press(pg, 1); pause(pg, 500)
    ok("the question is gone, its stream said nothing: the card goes at once", not card(B) and len(B.refused) == 1); ok("…and one line says so", "That question is no longer open" in toast(B) and "not sent" in toast(B)); ok("…in Chinese", "那个问题已经不在了" in toast(Z)); pause(B, 1200); ok("…and does not come back", not card(B))
    C.st["prompts"][T] = OTHER; press(C, 1); pause(C, 500); ok("another question is open: that one is shown, and said", card(C) and title(C) == "Deploy it now?" and "another one is open now" in toast(C)); press(C, 1); pause(C, 300); ok("…and can be answered", len(sent(C, "/api/keys")) == 1 and len(C.refused) == 1)
    # contact lost and found again
    cut = lambda pg: pg.route("**/api/sessions", lambda r: r.abort()); mend = lambda pg: pg.unroute("**/api/sessions")
    D.deaf = True; D.st["prompts"].pop(T); D.evaluate("Date.now = (f => () => f() + 60000)(Date.now.bind(Date))")      # the device slept for a minute; its stream is dead
    E.st["prompts"][T] = OTHER; E.st["api"]["/api/sessions"]["machine"]["quarterdeck"]["build"] = "another00000"                                   # another build answers
    cut(G); cut(H); G.st["prompts"].pop(T); pause(H, 4400); ok("(no contact: nothing is known, the card stays)", card(G)); mend(G); mend(H); pause(H, 4500)
    ok("after sleep: a question that is gone is not shown any more, untouched", not card(D)); ok("after a restart with another build: what is asked now", card(E) and title(E) == "Deploy it now?")
    ok("after polls that failed: gone, too", not card(G)); ok("…and one that is still open is there again", card(H) and title(H) == ONE["title"])
    pause(D, 4200); ok("a dead stream is replaced", len(D.tails) == 2); D.tails[-1].send(json.dumps({"t": "events", "evs": [F.ev("assistant", 990, 0, text="It went on meanwhile.")]})); pause(D, 200); ok("…and the conversation goes on", "It went on meanwhile." in D.inner_text("#events")); ok("one that answers is kept", len(H.tails) == 1 and len(G.tails) == 1)
    # another view and back
    for pg, m in ((H, ONE), (E, None)): pg.click("#tabs .tab[data-tab=changes]"); pause(pg, 100); pg.st["prompts"][T] = m; frame(pg, m); pg.click("#tabs .tab[data-tab=chat]"); pause(pg, 500)
    ok("back from another view: a question that is open is there", card(H)); ok("…one that is gone is not, also after the next answer to a poll", not card(E))
    # a report's question, and a menu that has come up since (a reviewer's case): the words belong to the buttons
    R, Q = open_page(b, 1180, 820), open_page(b, 1180, 820); LIVE = {**ONE, "title": "Deploy to production?", "input": None, "options": [{"n": 1, "label": "Yes", "desc": "", "selected": True, "checked": None}, {"n": 2, "label": "No", "desc": "", "selected": False, "checked": None}]}; pause(Q, 1500)
    for pg, m in ((R, LIVE), (Q, {**LIVE, "title": ""})):
        row(pg, API).click(); pause(pg, 300); pg.st["prompts"]["job:d0010001"] = m; pg.locator(".dreply textarea").fill("Redirect"); pg.click(".dreply button"); pg.keyboard.press("j"); pause(pg, 700)
    dq = lambda pg: pg.inner_text("#paneTop .dq"); buttons = lambda pg: pg.locator("#paneTop .dopts button").count()
    ok("a reply refused by a menu: its buttons stand under its own question", sel(R) == API and not sent(R, "/api/send") and buttons(R) == 2 and dq(R) == "Deploy to production?")
    ok("a menu whose question cannot be read has no buttons", sel(Q) == API and buttons(Q) == 0 and Q.locator(".dnote a").count() == 1); Q.keyboard.press("1"); Q.keyboard.press("j"); pause(Q, 400); ok("…and no digit answers it", not sent(Q, "/api/keys"))
    R.st["prompts"].pop("job:d0010001"); pause(R, 4500); ok("…when it is gone, the report's question and the reply are back", "Redirect" in dq(R) and buttons(R) == 0 and R.locator(".dreply textarea").input_value() == "Redirect")
    # late answers to a refresh
    M, N = at(), at(); pause(N, 2000); THIRD = {**copy.deepcopy(ONE), "title": "Third question?"}
    def hold(pg):
        pg.held = []
        def h(route): pg.held.append((route, pg.st["prompts"].get(route.request.post_data_json["target"]))) if pg.held is not None else route.fallback()
        pg.route("**/api/prompt", h)
    def let_go(pg, how):
        held, pg.held = pg.held, None
        for r, m in held: r.abort() if how == "fail" else r.fulfill(status=200, content_type="application/json", body=json.dumps({"menu": F.signed(m)}))
        return len(held)
    for pg in (M, N): hold(pg); pg.st["prompts"][T] = OTHER; press(pg, 1); pause(pg, 300)
    M.st["prompts"][T] = THIRD; frame(M, THIRD); pause(M, 200); n = let_go(M, "late"); pause(M, 400); ok("a late answer to a refresh does not put an older question back", n > 0 and card(M) and title(M) == "Third question?")
    N.evaluate("location.hash = '#/job/7be2190d'"); pause(N, 700); there = card(N); n = let_go(N, "fail"); pause(N, 300); ok("…nor does one that fails take away another conversation's card", n > 0 and there and card(N))
    # the same, in the conversation of the newer question: a refresh that fails late leaves it alone, whether it came during the refresh or just before it
    V, Y = at(), at(); hold(V); V.st["prompts"][T] = OTHER; press(V, 1); pause(V, 300); V.st["prompts"][T] = THIRD; frame(V, THIRD); pause(V, 200); n = let_go(V, "fail"); pause(V, 400)
    ok("a refresh that fails late does not hide a newer question of the same session", n > 0 and card(V) and title(V) == "Third question?"); press(V, 1); pause(V, 300); ok("…which can be answered", len(sent(V, "/api/keys")) == 1)
    slow = []; Y.route("**/api/keys", lambda r: slow.append(r)); hold(Y); press(Y, 1); pause(Y, 200); Y.st["prompts"][T] = THIRD; frame(Y, THIRD); pause(Y, 200); slow[0].fulfill(status=409, content_type="application/json", body='{"error": "the question has changed", "changed": true}'); pause(Y, 300); n = let_go(Y, "fail"); pause(Y, 300)
    ok("…nor one that came while the answer was being refused", n > 0 and card(Y) and title(Y) == "Third question?")
    U = at(); hold(U); U.st["prompts"][T] = OTHER; press(U, 1); pause(U, 300); let_go(U, "fail"); pause(U, 300); ok("(the refused question itself is not left standing)", not card(U)); pause(U, 3300); ok("…and what is asked now comes with the next look", card(U) and title(U) == "Deploy it now?")
    # a menu's own question, whole, over its buttons: a report that asks "Deploy?" and a menu that asks "Cancel Deploy?" (a reviewer's case)
    long = "Bash command\n│ cat > a.txt <<EOF\n" + "│ hello *\n" * 20 + "│ EOF\nDo you want to proceed?"; YN = [{"n": 1, "label": "Yes", "desc": "", "selected": True, "checked": None}, {"n": 2, "label": "No", "desc": "", "selected": False, "checked": None}]
    P = open_page(b, 1180, 820); PH = open_page(b, 390, 844)
    for pg in (P, PH): next(j for j in pg.st["api"]["/api/sessions"]["jobs"] if j["id"] == "a41c07e2")["needs"] = "answer: Deploy?"; pg.st["prompts"][T] = {**ONE, "title": "Ask · Release\nCancel Deploy?", "input": None, "options": YN}
    pause(P, 2200); row(P, PAY).click(); pause(P, 700); ok("over the buttons stands the menu's own question, not a report's that ends alike", dq(P) == "Ask · Release\nCancel Deploy?" and buttons(P) == 2)
    for pg in (P, PH): pg.st["prompts"][T] = {**ONE, "title": long, "input": None, "options": YN}
    pause(P, 4500); ok("…a long one to its first line, as on the screen", dq(P) == long and P.evaluate("(e => e.scrollHeight > e.clientHeight && getComputedStyle(e).overflowY)(document.querySelector('#paneTop .dq'))") == "auto" and (lambda x, e: x["y"] + x["height"] <= e["y"] + e["height"])(P.locator("#paneTop .dopts button").last.bounding_box(), P.locator("#paneTop").bounding_box())); os.environ.get("QD_SHOTS") and P.screenshot(path=os.environ["QD_SHOTS"] + "/long-question-list.png")
    PH.goto(S.BASE + W); PH.reload(); pause(PH, 900); ok("…and in the conversation on a phone", title(PH) == long and PH.evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('#promptCard .pc-opts').lastElementChild.getBoundingClientRect().bottom <= document.querySelector('#promptCard').getBoundingClientRect().bottom")); os.environ.get("QD_SHOTS") and PH.screenshot(path=os.environ["QD_SHOTS"] + "/long-question-phone.png")
    # the text field: known for this very question, not for the next one with the same title; what is being typed stays when the window's width wraps the question elsewhere
    I = at(); fld = F.MENU["input"]; I.fill("#promptCard .pc-text", "half an ans"); wrapped = {**ONE, "title": ONE["title"].replace(" ", "\n", 1)}; I.st["prompts"][T] = wrapped; frame(I, wrapped); pause(I, 200); ok("a half-typed answer stays when its question is wrapped elsewhere", I.input_value("#promptCard .pc-text") == "half an ans" and "\n" in title(I))
    typed = copy.deepcopy(wrapped); typed["input"] = None; typed["options"][fld - 1].update(label="typed there", kind="filled"); I.st["prompts"][T] = typed; frame(I, typed); pause(I, 200); count = lambda pg, q: pg.locator("#promptCard " + q).count()
    ok("text in the field, the cursor elsewhere: a row without a button", count(I, ".pc-text") == 0 and count(I, "button.pc-opt") == 3 and "typed there" in I.inner_text("#promptCard .pc-still"))
    nxt = copy.deepcopy(typed); nxt["options"][fld - 1].update(label="Delete them all", desc="every one", kind="option"); I.st["prompts"][T] = nxt; frame(I, nxt); pause(I, 200)
    ok("another question with the same title: its option there is an option", I.locator("#promptCard .pc-text").count() == 0 and "Delete them all" in I.locator(f'#promptCard button.pc-opt[data-n="{fld}"]').inner_text())
    # …the reviewer's case: only the field has become an option, the page does not know yet, and the answer is sent
    X = at(); X.fill("#promptCard .pc-text", "my own words"); X.st["prompts"][T] = {**nxt, "title": ONE["title"]}; X.click(".pc-send"); pause(X, 500); ok("the text field has become an option: the typed answer is refused, the option is shown", not sent(X, "/api/keys") and len(X.refused) == 1 and count(X, ".pc-text") == 0 and "Delete them all" in X.inner_text("#promptCard"))
    # somebody types in the terminal: a number would be text (the reviewer's case)
    busy = copy.deepcopy(ONE); busy["typing"] = True; [o.update(selected=o["n"] == fld) for o in busy["options"]]; busy["options"][fld - 1]["label"] = "half a"
    F1 = at(); F1.st["prompts"][T] = busy; press(F1, 1); pause(F1, 500); ok("the cursor has gone into the text field: a tap on an option is refused", not sent(F1, "/api/keys") and len(F1.refused) == 1 and "not sent" in toast(F1))
    ok("…and then no option is a button, with the reason", count(F1, "button.pc-opt") == 0 and count(F1, ".pc-still") == 3 and count(F1, ".pc-text") == 1 and "in the text field there" in F1.inner_text("#promptCard"))
    F2, F3 = open_page(b, 1180, 820), open_page(b, 1180, 820); F3.st["prompts"][T] = busy; pause(F3, 2200)
    row(F3, PAY).click(); pause(F3, 700); ok("in the list: no buttons, with the reason", buttons(F3) == 0 and "in the text field there" in F3.inner_text("#paneTop")); F3.keyboard.press("1"); F3.keyboard.press("j"); pause(F3, 400); ok("…and no digit answers it", not sent(F3, "/api/keys"))
    row(F2, PAY).click(); pause(F2, 700); F2.st["prompts"][T] = busy; F2.keyboard.press("1"); F2.keyboard.press("j"); pause(F2, 700); ok("…typed into after the buttons were drawn: not sent, and not said to be", not sent(F2, "/api/keys") and "Sent to" not in toast(F2) and "not sent" in toast(F2))
    # a dialog that cannot be read with certainty
    odd = {"sure": False, "title": "Ask · Step\n\nWhat next?\n❯ 1. Keep\n  2. Delete\n     1. Backup\n     2. Remove\n  3. Type something else 1:45"}
    for pg, l in ((at(menu=odd), "en"), (at("zh", odd, 390, 844), "zh")):
        ok(f"not read with certainty ({l}): its text, no button that answers", card(pg) and title(pg) == odd["title"] and pg.locator("#promptCard button").count() == 1 and ("cannot be read with certainty" if l == "en" else "没有把握") in pg.inner_text("#promptCard"))
        if os.environ.get("QD_SHOTS"): pg.screenshot(path=os.environ["QD_SHOTS"] + f"/not-certain-{l}.png")
        pg.evaluate("document.querySelector('#promptCard .pc-title').same = 1"); frame(pg, {**odd, "title": odd["title"].replace("1:45", "1:44")}); pause(pg, 200); ok("…a time in it goes on without drawing it anew", "1:44" in title(pg) and pg.evaluate("document.querySelector('#promptCard .pc-title').same") == 1)
        pg.click("#promptCard [data-term]"); pause(pg, 300); ok("…and the button leads to the terminal", pg.evaluate("document.querySelector('#tabs .tab.on')?.dataset.tab || document.querySelector('#tabs .tab.active')?.dataset.tab") == "term" and not pg.errs and not sent(pg, "/api/keys"))
    F4 = open_page(b, 1180, 820); F4.st["prompts"][T] = odd; pause(F4, 2200); row(F4, PAY).click(); pause(F4, 700); ok("…in the list: no buttons", buttons(F4) == 0 and F4.locator(".dnote a").count() == 1)
    # a machine that is not updated yet sends a menu without what an answer is compared by
    O, OH = open_page(b, 1180, 820), open_page(b, 1180, 820)
    for pg in (O, OH): pg.st["read"] = lambda m: m
    pause(OH, 2200); row(OH, PAY).click(); pause(OH, 700); ok("a machine with an older version: no buttons in the list", buttons(OH) == 0 and "answered in the conversation" in OH.inner_text("#paneTop"))
    O.st["prompts"][T] = ONE; O.goto(S.BASE + W); O.reload(); pause(O, 2600); press(O, 1); pause(O, 300); ok("…and an answer there is not sent, with the reason", card(O) and "older Quarterdeck" in toast(O) and not sent(O, "/api/keys") and not O.refused)
    return [A, B, C, D, E, G, H, Z, L, R, Q, M, N, V, Y, U, P, PH, I, X, F1, F2, F3, F4, O, OH]

def dialogs(b):
    """Esc and Cancel in a dialog do nothing, also after the same dialog has been answered with OK."""
    print("leaving a dialog"); k = newproject_kit(b); pg = k.at(1180, 820); pause(pg, 1500); esc = lambda: (pg.keyboard.press("Escape"), pause(pg, 300)); is_open = k.is_open
    k.new(pg); pg.fill("#newPrompt", "first"); pg.click("#newOk"); pause(pg, 400); ok("New: OK starts a session", len(sent(pg, "/api/new")) == 1)
    k.new(pg); pg.fill("#newPrompt", "second thoughts"); esc(); ok("…then Esc starts none", not is_open(pg, "#newDlg") and len(sent(pg, "/api/new")) == 1)
    k.new(pg); pg.locator('#newDlg button[value="cancel"]').click(); pause(pg, 300); ok("…nor does Cancel", len(sent(pg, "/api/new")) == 1); k.new(pg); pg.fill("#newPrompt", "second"); pg.click("#newOk"); pause(pg, 400); ok("…and OK still does", len(sent(pg, "/api/new")) == 2)
    settings = lambda: (pg.click("#pjEdit"), pause(pg, 200)); pg.goto(S.BASE + "/#/proj/%2FUsers%2Falex%2Fcode%2Fsearch"); pause(pg, 500)      # not loaded again in between: that would forget the OK
    settings(); pg.click("#pjOk"); pause(pg, 400); ok("project settings: OK saves", [x["op"] for x in k.ops(pg)] == ["update"])
    settings(); pg.fill("#pjName", "a slip"); esc(); ok("…then Esc does not", not is_open(pg, "#pjDlg") and len(k.ops(pg)) == 1)
    k.menu(pg, "0b5e55ed").tap(); pause(pg, 200); ok("(a new project: the same dialog)", is_open(pg, "#pjDlg")); esc(); ok("…and makes no project", len(k.ops(pg)) == 1)
    was = pg.url; pg.keyboard.press("Meta+k"); pause(pg, 200); ok("(find)", is_open(pg, "#findDlg")); esc(); ok("find: Esc goes nowhere", not is_open(pg, "#findDlg") and pg.url == was)
    return [pg]

def closed(b):
    """What waits and is dealt with no longer needs the user, wherever that is said: a finished thread's last words, and words the user has handled."""
    CX = "01a2b3c4-0000-7000-8000-0000000000ff"; FIN = ["thread here", "thread there", "thread codex"]; PROJ = "#/proj/%2FUsers%2Falex%2Fcode%2Fsearch"
    def at(finished=True, w=1180, h=820, look_="classic", lang="en", home="old", hash_="", marks=None):
        st = S.home_state(); d = copy.deepcopy(F.HOME); fl = copy.deepcopy(F.HOME_FLEET); st["api"].update({"/api/sessions": d, "/api/fleet": fl, "/api/ui": {"lang": lang}}); st.pop("chats"); d["marks"] = m = marks or server_marks()
        words = lambda id, name, **k: {**F.job(id, name, "blocked", "waits for a word", f"{F.H}/code/search", 3, needs=f"Agree, {name}?", tempo="blocked", phase="idle"), "saidAt": F.NOW - 181_000, **k}
        d["jobs"] += [words("dd010987", FIN[0]), words("0c3f0003", "price list")]; fl["nodes"][0]["data"]["jobs"].append(words("dd030888", FIN[1]))
        d["codex"].append({**copy.deepcopy(d["codex"][0]), "id": CX, "title": FIN[2], "state": "done", "tmux": "cx-ff01", "cwd": f"{F.H}/code/search"}); d["tmux"].append({"kind": "tmux", "name": "cx-ff01", "windows": 1, "attached": 0, "activity": F.NOW, "path": F.H, "command": "codex", "agent": {"name": "codex", "event": "needs", "at": F.NOW - 180_000, "message": "Agree, thread codex?"}})
        T = {x["name"]: x for x in d["projects"][1]["threads"]}; T["api-draft"]["node"] = "laptop"; T["query-parser"].update({"agent": "codex", "id": None, "tmux": "cx-ff01", "codexId": CX})
        for n in ("tokenizer", "api-draft", "query-parser"): T[n].update({"state": "done", "done": F.NOW} if finished else {"state": "idle", "done": 0})
        for j in d["jobs"]: j.setdefault("saidAt", j["activityAt"] - 1000)
        for p in d["projects"]: p["coordinator"]["said"] = next(j for j in d["jobs"] if j["id"] == p["coordinator"]["id"])["saidAt"]
        ctx, pg = S.page_for(b, w, h, 1, st, has_touch=True); ctx.add_init_script(f"localStorage.setItem('home', '{home}'); localStorage.setItem('look', '{look_}'); localStorage.setItem('lang', '{lang}'); localStorage.setItem('grp:handled', '1')")
        pg.errs, pg.d, pg.fl, pg.T, pg.m = [], d, fl, T, m; pg.on("pageerror", lambda e: pg.errs.append(str(e)))
        def on_marks(route):
            for it in route.request.post_data_json["items"]:
                if "handled" in it: m["handled"].pop(it["key"], None) if not it["handled"] else m["handled"].__setitem__(it["key"], it["upTo"])
                if "later" in it: m["later"].pop(it["key"], None) if it["later"] is None else m["later"].__setitem__(it["key"], it["later"])
            route.fulfill(status=200, content_type="application/json", body=json.dumps(m))
        pg.route("**/api/marks", on_marks); pg.goto(S.BASE + "/" + hash_); return pg
    side = lambda pg, g: pg.evaluate("""(want) => { const out = []; let g = ''; for (const e of document.querySelectorAll('#sideList .sg, #sideList .si, #sideList summary')) { if (e.matches('.sg')) g = e.textContent; else if (e.matches('summary')) g = e.parentElement.dataset.g === 'handled' ? 'Handled' : g; else if (g.startsWith(want)) out.push(e.querySelector('b').textContent) } return out }""", g)
    cards = lambda pg: pg.evaluate("[...document.querySelectorAll('#dash h2')].filter(h => h.textContent.startsWith('Needs you')).flatMap(h => [...h.parentElement.querySelectorAll('.card .name')].map(x => x.textContent))")
    title = lambda pg: int((pg.title().split(")")[0][1:] or 0) if pg.title().startswith("(") else 0); has = lambda xs: [n for n in FIN if n in xs]; badge = lambda pg: pg.inner_text("#swBtn")
    card = lambda pg, n: pg.locator("#dash .card", has=pg.locator(".name", has_text=n)).first; mark = lambda pg, n: card(pg, n).locator("[data-mark]")
    O, C, SO, PH, PO, PR, SP, LI = at(False), at(), at(look_="soft"), at(w=390, h=844), at(False, w=390, h=844), at(hash_=PROJ, h=2600), at(look_="soft", hash_=PROJ, h=2600), at(home="new"); pause(LI, 2500)
    print("a finished thread's last words"); ok("(open, the three do need you: sidebar, title, phone)", has(side(O, "Needs you")) == FIN and has(cards(PO)) == FIN)
    ok("sidebar: finished, they do not", has(side(C, "Needs you")) == [] and "price list" in side(C, "Needs you")); ok("the tab's number: three less", title(O) - title(C) == 3 and title(C) == len(side(C, "Needs you")))
    ok("the phone's home page, its number", has(cards(PH)) == [] and "price list" in cards(PH) and title(PO) - title(PH) == 3 and badge(PH) == f"⚑ {title(PH)}"); ok("the project page", has(cards(PR)) == [] and "price list" in cards(PR))
    ok("Soft: none of them is amber, on either page", all(pg.locator("[data-tone=needs]", has_text=n).count() == 0 for pg in (SO, SP) for n in FIN) and SP.locator(".card[data-tone=needs]", has_text="price list").count() == 1)
    rows = lambda pg: pg.evaluate("[...document.querySelectorAll('#sideList .lr.needs')].map(e => e.textContent)"); ok("the one list", not any(n in x for n in FIN for x in rows(LI)) and any("price list" in x for x in rows(LI)) and title(LI) == len(rows(LI)))
    print("…a dialog on its screen"); t = C.T["tokenizer"]; j = next(j for j in C.d["jobs"] if j["id"] == "dd010987"); n = title(C); j.update({"phase": "waiting", "needs": "answer: Delete it?"}); pause(C, 4600)
    ok("counts at once, also before the server has opened the thread again; no ✓ for it", FIN[0] in side(C, "Needs you") and title(C) == n + 1); next(j for j in PR.d["jobs"] if j["id"] == "dd010987").update({"phase": "waiting", "needs": "answer: Delete it?"}); PR.T["tokenizer"].update({"state": "asking", "done": 0, "note": "Delete it?"}); pause(PR, 4600)
    ok("the project page says so: under “Waiting for your answer”, and on the card", PR.locator(".tgrp.ask .trow", has_text="tokenizer").count() == 1 and "Delete it?" in card(PR, FIN[0]).inner_text() and mark(PR, FIN[0]).count() == 0)
    print("…late, and new words"); lj = next(j for j in SO.d["jobs"] if j["id"] == "dd010987"); lj.update({"state": "done", "tempo": "idle"}); pause(SO, 4600); lj.update({"state": "blocked", "tempo": "blocked"}); pause(SO, 4600); ok("written down late: no notice on the page", SO.locator("#toasts .toast").count() == 0)
    lj.update({"phase": "working"}); pause(SO, 4600); lj.update({"phase": "idle", "saidAt": F.NOW + 1000}); pause(SO, 4600); ok("something new: it needs you, with a notice", FIN[0] in side(SO, "Needs you") and SO.locator("#toasts .toast", has_text=FIN[0]).count() == 1)
    print("✓ on what asks in words"); n = title(PR); ok("it says until when", mark(PR, "price list").get_attribute("title") == "Handled — it comes back when it says something new"); mark(PR, "price list").tap(); pause(PR, 600)
    ok("it is among the handled, everywhere, and not counted", "price list" not in cards(PR) and "price list" not in side(PR, "Needs you") and "price list" in side(PR, "Handled") and title(PR) == n - 1)
    pause(PR, 4600); ok("…and stays there", "price list" in side(PR, "Handled")); pj = next(j for j in PR.d["jobs"] if j["id"] == "0c3f0003"); pj["updatedAt"] = F.iso(-5); pj["activityAt"] = F.NOW + 300_000; pause(PR, 4600); ok("…also when the same question is written down again", "price list" in side(PR, "Handled"))
    mark(PR, "price list").tap(); pause(PR, 600); ok("↩ brings it back", "price list" in cards(PR) and title(PR) == n and not PR.m["later"] and not PR.m["handled"]); mark(PR, "price list").tap(); pause(PR, 600); pj["saidAt"] = F.NOW + 1000; pause(PR, 4600); ok("something new does, too", "price list" in cards(PR) and title(PR) == n)
    ok("no ✓ for a dialog", mark(PR, "synonyms").count() == 0)
    print("✓ for a Codex session and a coordinator"); n = title(PO); mark(PO, FIN[2]).tap(); pause(PO, 600); ok("Codex", FIN[2] not in cards(PO) and title(PO) == n - 1 and PO.m["later"].get(":cx:" + CX, {}).get("said") == F.NOW - 180_000)
    strip = lambda pg: pg.locator("#pjStrip a", has_text="Release 3.9").first.inner_text(); was = strip(PO); PO.evaluate("document.querySelectorAll('#dash details').forEach(e => e.open = true)"); mark(PO, "Release 3.9 · coordinator").tap(); pause(PO, 600); ok("a coordinator: its project's card no longer says “needs you”", "needs you" in was.lower() and "needs you" not in strip(PO).lower() and "The webhooks fix is ready to merge" in strip(PO))
    print("both home pages know the same marks"); L2 = at(home="new", marks=PR.m); m2 = server_marks(); m2["later"][":0c3f0003"] = {"until": F.NOW + 10**9, "about": "x|", "done": True, "said": F.NOW - 180_000}; m2["later"][":dd010987"] = dict(m2["later"][":0c3f0003"]); L3 = at(False, home="new", marks=m2); pause(L3, 5200); ok("handled on a card: not in the one list's “Needs you”, and the mark is kept", not any("price list" in x for x in rows(L3)) and ":0c3f0003" in m2["later"]); ok("…so is that of an open thread, which is a quiet row here", ":dd010987" in m2["later"]); ok("(…with words said since, it is)", any("price list" in x for x in rows(L2)) == (":0c3f0003" not in PR.m["later"]))
    row(LI, "job:/0c3f0003").click(); LI.keyboard.press("e"); pause(LI, 600); C2 = at(marks=LI.m); pause(C2, 2000); ok("handled in the one list: handled on the other page", "price list" not in side(C2, "Needs you") and "price list" in side(C2, "Handled"))
    Z = at(lang="zh", hash_=PROJ, h=2600); pause(Z, 2000); ok("Chinese", mark(Z, "price list").get_attribute("title") == "已处理：它说了新的话才会再出现")
    return [O, C, SO, PH, PO, PR, SP, LI, L2, L3, C2, Z]

def seen(b):
    """A mark says what was seen: what has come since, and the page does not show yet, stays; and a dialog cannot be marked handled at all."""
    CX = "01a2b3c4-0000-7000-8000-0000000000ee"; A, B = (F.NOW - 180_000) // 1000 * 1000, F.NOW - 5000; W = f"{F.H}/code/search"
    words = lambda id, name, **k: {**F.job(id, name, "blocked", "waits for a word", W, 3, needs="Question A?", tempo="blocked", phase="idle"), "saidAt": A, "activityAt": A, **k}
    def kit(home="old", w=1180, h=820, hash_="", marks=None):
        m = marks or server_marks(); pg = open_page(b, w, h, marks=m); d = pg.st["api"]["/api/sessions"]; pg.d, pg.m = d, m
        d["jobs"] += [words("0c3f0003", "price list"), {**F.job("0c3f0004", "tax table", "done", "answer A", W, 3, phase="idle"), "saidAt": A, "activityAt": F.NOW - 170_000}, words("0c3f0005", "Search rewrite · reporter"), words("0c3f0006", "Search rewrite · helped", subagent=True, bg=1), words("0c3f0007", "delete it", phase="waiting", needs="answer: Delete it?")]
        P = d["projects"][1]; P["threads"] += [{**copy.deepcopy(P["threads"][0]), "name": n, "id": i, "state": st, "land": None, "note": "Question A?", **more} for n, i, st, more in (("reporter", "0c3f0005", "idle", {"report": {"n": 41, "at": A, "said": A, "result": "A", "needs": ["Question A?"], "unverified": [], "delivery": "delivered"}}), ("helped", "0c3f0006", "done", {"done": F.NOW}))]
        d["codex"].append({**copy.deepcopy(d["codex"][0]), "id": CX, "title": "codex asks", "state": "done", "tmux": "cx-ee01", "cwd": W, "mtime": A}); d["tmux"].append({"kind": "tmux", "name": "cx-ee01", "windows": 1, "attached": 0, "activity": F.NOW, "path": F.H, "command": "codex", "agent": {"name": "codex", "event": "needs", "at": A, "message": "Question A?"}})
        c = next(j for j in d["jobs"] if j["id"] == "c0de0001"); c.update({"saidAt": A, "activityAt": A, "updatedAt": F.iso(3), "state": "blocked", "tempo": "blocked", "needs": "Question A?"}); d["projects"][0]["coordinator"].update({"state": "blocked", "last": "NEEDS YOU: Question A?", "said": A})
        pg.evaluate(f"localStorage.setItem('home', '{home}'); localStorage.setItem('grp:handled', '1')"); pg.goto("about:blank"); pg.goto(S.BASE + "/" + hash_); return pg
    jb = lambda pg, i: next(j for j in pg.d["jobs"] if j["id"] == i); PROJ = "#/proj/%2FUsers%2Falex%2Fcode%2Fsearch"
    cards = lambda pg: pg.evaluate("[...document.querySelectorAll('#dash h2')].filter(h => h.textContent.startsWith('Needs you')).flatMap(h => [...h.parentElement.querySelectorAll('.card .name')].map(x => x.textContent))"); handled = lambda pg: pg.evaluate("[...document.querySelectorAll('#dash .grp.handled .name')].map(x => x.textContent)"); tick = lambda pg, i: pg.locator(f"#dash [data-mark=':{i}']").evaluate("e => e.click()")
    needs = lambda pg: pg.evaluate("[...document.querySelectorAll('#sideList .lr.needs')].map(e => e.dataset.k)"); JOB, REP, HLP = "job:/0c3f0003", "th:/5ea2c4/reporter", "th:/5ea2c4/helped"
    CO, CT, L, PH = kit(hash_=PROJ, h=2600), kit(hash_=PROJ, h=2600), kit("new"), kit("new", 390, 844); pause(PH, 1500)
    print("an old card's ✓"); jb(CO, "0c3f0003").update({"state": "done", "tempo": "idle", "needs": None, "detail": "answer B", "saidAt": B, "activityAt": B, "updatedAt": F.iso(0)}); jb(CO, "0c3f0004").update({"detail": "answer B", "saidAt": B, "activityAt": B, "updatedAt": F.iso(0)})
    shown = CO.inner_text("#dash"); tick(CO, "0c3f0003"); tick(CO, "0c3f0004"); pause(CO, 5000); ok("a new answer from another device is not put away with the old question", "Question A?" in shown and "price list" not in handled(CO) and "answer B" in CO.locator("#dash .card", has_text="price list").inner_text())
    ok("…nor with the old answer", "tax table" not in handled(CO) and CO.locator("#dash .card", has_text="tax table").count() == 1); tick(CO, "0c3f0004"); pause(CO, 600); ok("(once seen, it can be)", "tax table" in handled(CO))
    jb(CT, "0c3f0003").update({"needs": "Question B?", "saidAt": B, "activityAt": B, "updatedAt": F.iso(0)}); tick(CT, "0c3f0003"); pause(CT, 5000); ok("nor a new question", "price list" in cards(CT) and "Question B?" in CT.inner_text("#dash"))
    print("E on an old report, while the session has said something new"); jb(L, "0c3f0005").update({"needs": "Question B?", "saidAt": B, "activityAt": B, "updatedAt": F.iso(0)}); row(L, REP).click(); pause(L, 4600); ok("(the report shown is still the old one)", "Question A?" in L.inner_text("#paneTop") and REP in needs(L)); L.keyboard.press("e"); pause(L, 600); ok("it is gone", REP not in needs(L))
    C2 = kit(hash_=PROJ, h=2600, marks=L.m); jb(C2, "0c3f0005").update({"needs": "Question B?", "saidAt": B, "activityAt": B, "updatedAt": F.iso(0)}); pause(C2, 4600); ok("the new question stands on the other home page", "Search rewrite · reporter" in cards(C2)); next(x for x in L.d["projects"][1]["threads"] if x["name"] == "reporter")["report"].update({"n": 42, "at": B, "said": B, "needs": ["Question A?"]}); pause(L, 4600); ok("…and here, once its report is in, though it reads the same", REP in needs(L))
    j = jb(L, "c0de0001"); j.update({"saidAt": B, "activityAt": B, "updatedAt": F.iso(0)}); row(L, REL).click(); pause(L, 4600); L.keyboard.press("e"); pause(L, 600); gone = REL not in needs(L); L.d["projects"][0]["coordinator"].update({"said": B}); pause(L, 4600); ok("a coordinator: the same", gone and REL in needs(L) and L.m["later"][":c0de0001"]["said"] == A)
    print("a swipe during which another question comes"); K = f"cx:/{CX}"; touch = lambda t, x: PH.evaluate("""([k, t, x]) => { const el = window._row ||= document.querySelector(`#sideList [data-k="${k}"]`), e = new Event(t, { bubbles: true, cancelable: true }), p = [{ clientX: x, clientY: 300 }]; e.touches = t === "touchend" ? [] : p; e.changedTouches = p; (el.isConnected ? el : document.querySelector("#sideList")).dispatchEvent(e) }""", [K, t, x])
    ok("(it is listed)", K in needs(PH)); touch("touchstart", 100); touch("touchmove", 160); tm = next(x for x in PH.d["tmux"] if x["name"] == "cx-ee01"); tm["agent"].update({"at": B, "message": "Question B?"}); next(c for c in PH.d["codex"] if c["id"] == CX)["mtime"] = B; pause(PH, 4600); touch("touchmove", 260); touch("touchend", 260); pause(PH, 5000)
    mk = PH.m["later"].get(":cx:" + CX, {}); ok("Codex: the new one stays", K in needs(PH) and "Question B?" in row(PH, K).inner_text() and mk.get("said") in (None, A))
    print("a dialog, any way"); D1, D2, D3 = kit("new"), kit("new", 390, 844), kit(w=390, h=844); pause(D3, 1500); K = "job:/0c3f0007"; row(D1, K).click(); pause(D1, 500); D1.keyboard.press("e"); pause(D1, 700)
    ok("E: nothing is stored, and it says why", not sent(D1, "/api/marks") and K in needs(D1) and "stays until it is answered" in D1.inner_text("#toasts")); ok("no button for it", D1.locator("#paneTop [data-e]").count() == 0 and D1.locator("#paneTop [data-h]").count() == 1)
    D2.evaluate("""(k) => { const el = document.querySelector(`#sideList [data-k="${k}"]`), f = (t, x) => { const e = new Event(t, { bubbles: true, cancelable: true }), p = [{ clientX: x, clientY: 300 }]; e.touches = t === "touchend" ? [] : p; el.dispatchEvent(e) }; f("touchstart", 60); f("touchmove", 150); f("touchmove", 380); f("touchend", 380) }""", K); pause(D2, 500); ok("a swipe", not sent(D2, "/api/marks") and K in needs(D2)); ok("a card", "delete it" in cards(D3) and D3.locator("#dash [data-mark=':0c3f0007']").count() == 0)
    print("a finished thread whose sub-agent may ask"); ok("both home pages list it, neither lets it be handled", HLP in needs(D1) and "Search rewrite · helped" in cards(D3) and D3.locator("#dash [data-mark=':0c3f0006']").count() == 0); row(D1, HLP).click(); pause(D1, 400); ok("…", D1.locator("#paneTop [data-e]").count() == 0)
    Z = open_page(b, 1180, 820, lang="zh"); Z.evaluate("localStorage.setItem('lang', 'zh')"); Z.reload(); pause(Z, 1200); row(Z, PAY).click(); pause(Z, 400); Z.keyboard.press("e"); pause(Z, 300); ok("Chinese", "这个问题要回答后才会消失" in Z.inner_text("#toasts"))
    return [CO, CT, L, PH, C2, D1, D2, D3, Z]

def needs_you(b):
    """The sidebar's "Needs you" beside the classic home page: ✓ on what waits in words, and "Earlier" for what has waited for more than two days. With QD_SHOTS=<folder> it leaves pictures there."""
    HR, W, SEARCH = 3600_000, f"{F.H}/code/crm-tools", "#/proj/%2FUsers%2Falex%2Fcode%2Fsearch"; A, OLD, AGED = (F.NOW - 180_000) // 1000 * 1000, F.NOW - 75 * HR, F.NOW - 47 * HR
    def words(id, name, at, **k): return {**F.job(id, name, "blocked", "waits for a word", W, (F.NOW - at) // 60_000, needs=f"Shall I go on with {name}?", tempo="blocked", phase="idle"), "saidAt": at - 1000, "activityAt": at, **k}
    def kit(w=1440, h=900, look_="classic", lang="en", home="old", touch=False, hash_="", edit=None, **keep):
        st = S.home_state(); d = copy.deepcopy(F.HOME); d["marks"] = m = server_marks(); fl = copy.deepcopy(F.HOME_FLEET); st["api"].update({"/api/sessions": d, "/api/fleet": fl, "/api/ui": {"lang": lang}})
        for j in d["jobs"]: j.setdefault("saidAt", j["activityAt"] - 1000)
        d["jobs"] += [words("0c3f0003", "price list", A), words("0c3f0004", "address book", AGED), words("0c3f0005", "font choice", OLD), words("0c3f0006", "old export", OLD, updatedAt=F.iso(20), activityAt=F.NOW - 20 * 60_000), words("0c3f0007", "delete it", OLD, phase="waiting", needs="answer: Delete it?")]
        P = d["projects"][1]; P["threads"].append({**copy.deepcopy(P["threads"][0]), "name": "stemming", "title": "stemming", "id": "0c3f0008", "state": "idle", "land": None, "note": ""}); d["jobs"].append(words("0c3f0008", "stemming", OLD, cwd=f"{F.H}/code/search"))
        for p in d["projects"]: p["coordinator"]["said"] = next(j for j in d["jobs"] if j["id"] == p["coordinator"]["id"])["saidAt"]
        (edit or (lambda d: 0))(d); ctx, pg = S.page_for(b, w, h, 1, st, has_touch=touch); init = {"home": home, "look": look_, "lang": lang, **{k.replace("_", ":"): v for k, v in keep.items()}}
        ctx.add_init_script(f"for (const [k, v] of Object.entries({json.dumps(init)})) if (localStorage.getItem(k) === null || k === 'home') localStorage.setItem(k, v)"); pg.errs, pg.d, pg.m, pg.sent = [], d, m, []; pg.on("pageerror", lambda e: pg.errs.append(str(e)))
        def on_marks(route):
            for it in route.request.post_data_json["items"]:
                pg.sent.append(it)
                if "handled" in it: m["handled"].pop(it["key"], None) if not it["handled"] else m["handled"].__setitem__(it["key"], it["upTo"])
                if "later" in it: m["later"].pop(it["key"], None) if it["later"] is None else m["later"].__setitem__(it["key"], it["later"])
            route.fulfill(status=200, content_type="application/json", body=json.dumps(m))
        pg.route("**/api/marks", on_marks); pg.goto(S.BASE + "/" + hash_); return pg
    def side(pg): return pg.evaluate("""() => { const o = { needs: [], earlier: [], open: null, head: '' }, d = document.querySelector('#sideList [data-g=earlier]'); let on = false; for (const e of document.querySelector('#sideList').children) { if (e.matches('.sg')) on = ['Needs you', '等你处理'].includes(e.textContent); else if (on && e.matches('.si')) o.needs.push(e.querySelector('b').textContent); } if (d) { o.earlier = [...d.querySelectorAll('.si b')].map((x) => x.textContent); o.open = d.open; o.head = d.querySelector('summary').textContent; o.at = d.previousElementSibling?.matches('.si, .sg') && !d.nextElementSibling?.matches('.si'); } return o }""")
    row_ = lambda pg, n: pg.locator("#sideList > .si, #sideList [data-g=earlier] .si", has=pg.locator("b", has_text=n)).first; mk = lambda pg, n: row_(pg, n).locator(".mk"); seen_ = lambda pg, n: float(mk(pg, n).evaluate("e => getComputedStyle(e).opacity"))
    count = lambda pg: int(pg.title()[1:].split(")")[0]) if pg.title().startswith("(") else 0; job = lambda pg, i: next(j for j in pg.d["jobs"] if j["id"] == i); EARLY = ["font choice", "old export", "stemming"]
    out = os.environ.get("QD_SHOTS"); shot = lambda pg, n: out and pg.screenshot(path=f"{out}/{n}.png", clip={"x": 0, "y": 0, "width": 300 if pg.viewport_size["width"] > 899 else pg.viewport_size["width"], "height": min(860, pg.viewport_size["height"])})
    def old_coord(d): c = d["projects"][0]["coordinator"]; c.update({"state": "done", "last": "All merged.\n\nNEEDS YOU: Which name?", "said": OLD}); next(j for j in d["jobs"] if j["id"] == c["id"]).update({"state": "done", "tempo": "idle", "needs": None, "phase": "idle", "saidAt": OLD, "activityAt": OLD, "updatedAt": F.iso(75 * 60)})
    M, MS, T, TS, IP = kit(), kit(look_="soft"), kit(1180, 820, touch=True), kit(1180, 820, "soft", touch=True), kit(820, 1180, "soft", touch=True); PH, PR, NEW, ZH, CO = kit(390, 844, touch=True), kit(hash_=SEARCH, h=2600), kit(home="new"), kit(lang="zh", look_="soft"), kit(edit=old_coord); pause(CO, 2200)
    for name, pg in (("classic", M), ("Soft", MS)):
        print(f"with a mouse, {name}"); s = side(pg); pg.mouse.move(900, 600); r = row_(pg, "price list"); ok("only what is young, or a dialog, under “Needs you”; the rest folded at its end", {"price list", "address book", "delete it"} <= set(s["needs"]) and not set(EARLY) & set(s["needs"]) and sorted(s["earlier"]) == EARLY and s["open"] is False and s["at"] and s["head"] == "Earlier · 3")
        size = lambda: r.evaluate("e => [e.offsetHeight, e.querySelector('b').clientWidth, e.querySelector('.d').clientWidth]"); was = size(); plain_ = row_(pg, "delete it").evaluate("e => [e.offsetHeight, e.querySelector('.d').clientWidth]"); ok("✓ is there, not seen, and takes no room: row and text as in a row without one", seen_(pg, "price list") == 0 and [was[0], was[2]] == plain_)
        shot(pg, f"{name.lower()}-folded"); r.hover(); pause(pg, 250); ok("pointed at: seen, nothing moves", seen_(pg, "price list") == 1 and size() == was); shot(pg, f"{name.lower()}-hover")
        pg.mouse.move(900, 600); mk(pg, "price list").focus(); pg.keyboard.press("Shift+Tab"); pg.keyboard.press("Tab"); pause(pg, 100); ok("with the keyboard: seen", pg.evaluate("document.activeElement.className") == "x mk" and seen_(pg, "price list") == 1)
        ok("a dialog has none, and says why", mk(pg, "delete it").count() == 0 and "only be answered" in row_(pg, "delete it").get_attribute("title")); ok("the title says until when", mk(pg, "price list").get_attribute("title") == "Handled — it comes back when it says something new" and r.get_attribute("title") is None)
        n = count(pg); ok("the tab counts what stands there", n == len(s["needs"])); here = pg.evaluate("location.hash"); mk(pg, "price list").focus(); pg.keyboard.press("Enter"); pause(pg, 500)
        ok("✓: this mark, for the words shown; gone, one less, and no conversation opened", [(x["key"], x["later"]["said"]) for x in pg.sent] == [(":0c3f0003", A - 1000)] and "price list" not in side(pg)["needs"] and count(pg) == n - 1 and pg.evaluate("location.hash") == here)
        pg.locator("#sideList [data-g=earlier] summary").click(); pause(pg, 300); row_(pg, "font choice").hover(); pause(pg, 200); ok("opened: the question, and ✓", "Shall I go on with font choice?" in row_(pg, "font choice").inner_text() and seen_(pg, "font choice") == 1); shot(pg, f"{name.lower()}-open")
        left = lambda n: row_(pg, n).evaluate("e => { const r = document.createRange(); r.selectNodeContents(e.querySelector('.d')); return [...r.getClientRects()].pop().left - e.getBoundingClientRect().left }"); ok("…drawn as any other row, with the age of its words", row_(pg, "font choice").evaluate("e => e.offsetHeight") == was[0] and left("old export") < 40 and row_(pg, "old export").locator("i").inner_text() == "3d")
        job(pg, "0c3f0003").update({"saidAt": F.NOW, "activityAt": F.NOW, "updatedAt": F.iso(-1)}); job(pg, "0c3f0006").update({"saidAt": F.NOW, "activityAt": F.NOW, "updatedAt": F.iso(-1)}); mk(pg, "font choice").click()
    pause(MS, 4600)
    for pg in (M, MS): s = side(pg); ok("something new: both are back in the group itself; the one marked in “Earlier” is handled", {"price list", "old export"} <= set(s["needs"]) and s["earlier"] == ["stemming"] and ":0c3f0005" in pg.m["later"])
    M.reload(); pause(M, 1200); ok("open or folded is remembered", side(M)["open"] is True)
    print("with a finger")
    for name, pg in (("classic", T), ("Soft", TS), ("Soft, tablet upright", IP)):
        bx = mk(pg, "price list").bounding_box(); cut = row_(pg, "price list").evaluate("e => e.querySelector('.d').getBoundingClientRect().right <= e.querySelector('.mk').getBoundingClientRect().left + 1"); ok(f"{name}: always seen, 44 px, beside the text", seen_(pg, "price list") == 1 and bx["width"] >= 44 and bx["height"] >= 43.9 and cut and mk(pg, "delete it").count() == 0); shot(pg, f"touch-{name.split(',')[0].lower()}{'-upright' if ',' in name else ''}")
    mk(T, "price list").tap(); pause(T, 500); ok("a tap", [x["key"] for x in T.sent] == [":0c3f0003"] and "price list" not in side(T)["needs"])
    print("cards: the phone's home page, a project's page"); sec = lambda pg: pg.locator("#dash div", has=pg.locator(":scope > h2", has_text="Needs you")).last; top_ = lambda pg: sec(pg).locator(":scope > .card .name").all_inner_texts(); low = lambda pg: pg.locator("#dash [data-g=earlier]")
    ok("phone: folded at the end, not counted", not set(EARLY) & set(top_(PH)) and low(PH).get_attribute("open") is None and low(PH).locator("summary").inner_text().strip().endswith("Earlier · 3") and sec(PH).locator("h2 .count").inner_text() == str(len(top_(PH))) == str(count(PH)))
    low(PH).locator("summary").tap(); pause(PH, 300); ok("opened: cards with ✓, and nowhere else on the page", low(PH).locator(".card [data-mark]").count() == 3 and PH.locator("#dash .card .name", has_text="font choice").count() == 1); low(PH).locator("[data-mark]").first.tap(); pause(PH, 500); ok("…which works", len(PH.m["later"]) == 1 and low(PH).locator(".card").count() == 2)
    ok("project page", low(PR).locator(".card .name").all_text_contents() == ["stemming"] and "stemming" not in top_(PR))
    print("a coordinator's old NEEDS YOU, its project's card"); pc = lambda pg: pg.locator("#pjStrip .pjcard, #pjStrip .pjc").first.inner_text().lower(); ok("does not say “needs you”; the session is in “Earlier”, with ✓", "needs you" in pc(M) and "needs you" not in pc(CO) and "which name?" in pc(CO) and any("coordinator" in x for x in side(CO)["earlier"]))
    c = CO.locator("#sideList [data-g=earlier] .si", has_text="coordinator"); CO.locator("#sideList [data-g=earlier] summary").click(); pause(CO, 200); c.hover(); c.locator(".mk").click(); pause(CO, 500); ok("…which marks those words", [x["later"]["said"] for x in CO.sent] == [OLD] and not any("coordinator" in x for x in side(CO)["earlier"]))
    print("the one list"); ks = lambda: " ".join(keys(NEW)); ok("folded, not counted", "0c3f0005" not in ks() and "0c3f0003" in ks() and count(NEW) == NEW.locator("#sideList .lr.needs").count()); NEW.locator("[data-earlier]").click(); pause(NEW, 200); ok("opened", all(x in ks() for x in ("0c3f0005", "0c3f0006")) and NEW.locator("#sideList .lr.quiet", has_text="font choice").count() == 1)
    ok("Chinese", side(ZH)["head"] == "更早 · 3" and "只能回答" in row_(ZH, "delete it").get_attribute("title") and mk(ZH, "price list").get_attribute("title") == "已处理：它说了新的话才会再出现"); shot(ZH, "soft-chinese")
    print("Undo after ✓"); U, UP, UK, UZ = kit(grp_earlier="1"), kit(390, 844, "soft", touch=True, grp_earlier="1"), kit(grp_earlier="1", look_="soft"), kit(lang="zh"); pause(UZ, 1500); line = lambda pg: pg.locator("#undoBar"); rows_ = lambda pg: pg.evaluate("document.querySelector('#sideList').innerText")
    U.m["pinned"][":a41c07e2"] = 5; U.m["later"][":0c3f0005"] = {"until": F.NOW + HR, "about": "put off"}; pause(U, 4600); was, m0, n = rows_(U), copy.deepcopy(U.m), count(U); press = lambda pg, n: (row_(pg, n).hover(), mk(pg, n).click())
    for what in ("price list", "font choice"):
        press(U, what); pause(U, 400); there = line(U).is_visible(); gone = what not in rows_(U); there and line(U).locator("button").click(); pause(U, 500); ok(f"{what}: it says so, and Undo puts the row back where it was, every mark as before", there and gone and rows_(U) == was and U.m == m0 and count(U) == n and line(U).is_hidden())
    press(U, "price list"); pause(U, 1500); press(U, "address book"); pause(U, 400); one = line(U).count() == 1 and line(U).is_visible(); one and line(U).locator("button").click(); pause(U, 500); s = side(U)["needs"]; ok("a second ✓ has the line: its Undo brings back the second only", one and "address book" in s and "price list" not in s and ":0c3f0003" in U.m["later"] and ":0c3f0004" not in U.m["later"] and line(U).is_hidden())
    press(UK, "price list"); pause(UK, 3000); press(UK, "address book"); pause(UK, 4700); still = line(UK).is_visible(); pause(UK, 1900); ok("six seconds from the last ✓, then it is gone and both marks stay", still and line(UK).is_hidden() and {":0c3f0003", ":0c3f0004"} <= set(UK.m["later"]) and not {"price list", "address book"} & set(side(UK)["needs"]))
    mk(UK, "customer import").focus(); UK.keyboard.press("Enter"); pause(UK, 400); at_ = UK.evaluate("document.activeElement.closest('#undoBar') !== null"); UK.keyboard.press("Enter"); pause(UK, 500); ok("with the keyboard: Undo is next, and leads back to the row's ✓", at_ and "customer import" in side(UK)["needs"] and UK.evaluate("document.activeElement.dataset.mark") == ":1a9047c3")
    ok("announced: a status region that is there beforehand", UZ.evaluate("document.querySelector('#undoBar').parentElement.getAttribute('role') === 'status' && getComputedStyle(document.querySelector('#undoBar').parentElement).display !== 'none'"))
    UZ.route("**/api/marks", lambda r: r.fulfill(status=500, content_type="application/json", body='{"error": "disk full"}')); press(UZ, "price list"); pause(UZ, 500); ok("a mark that was not stored: no such line", line(UZ).is_hidden() and "price list" in side(UZ)["needs"] and "disk full" in UZ.inner_text("#toasts")); UZ.unroute("**/api/marks"); UZ.route("**/api/marks", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(UZ.m))); press(UZ, "price list"); pause(UZ, 500); ok("Chinese", line(UZ).is_visible() and " ".join(line(UZ).inner_text().split()) == "已处理 · 撤销"); shot(UZ, "undo-zh")
    print("…on a phone"); card_ = lambda n: UP.locator("#dash .card", has=UP.locator(".name", has_text=n)).first.locator("[data-mark]"); card_("price list").tap(); pause(UP, 400); bx = line(UP).locator("button").bounding_box() if line(UP).is_visible() else None; ok("after a card's ✓, to be hit with a finger", bx and bx["height"] >= 44 and bx["width"] >= 44 and bx["y"] + bx["height"] <= 844 and bx["x"] + bx["width"] <= 390); out and UP.screenshot(path=f"{out}/undo-phone-home.png")
    UP.evaluate("location.hash = '#/job/a41c07e2'"); pause(UP, 1500); free = UP.evaluate("""() => { const u = document.querySelector('#undoBar').getBoundingClientRect(); return u.height > 0 && u.top >= 0 && ['#input', '#send', '#composer', '#keys', '#promptCard'].map((q) => document.querySelector(q).getBoundingClientRect()).every((r) => !r.height || u.bottom <= r.top || u.top >= r.bottom) }"""); ok("in a conversation opened meanwhile it covers neither the message box nor Send, nor a question's buttons", free); out and UP.screenshot(path=f"{out}/undo-phone-chat.png")
    pause(UP, 5000); ok("(gone there, too)", line(UP).is_hidden()); UP.goto(S.BASE + "/#"); pause(UP, 900); card_("address book").tap(); pause(UP, 400); line(UP).is_visible() and line(UP).locator("button").tap(); pause(UP, 500); ok("Undo by a tap: the card is back", card_("address book").count() == 1 and ":0c3f0004" not in UP.m["later"] and len(UP.sent) == 3)
    return [M, MS, T, TS, IP, PH, PR, NEW, ZH, CO, U, UP, UK, UZ]

def viewer(b):
    """A picture or a file of this server opens in a layer with a way back, never as a page. With QD_SHOTS=<folder> it leaves pictures there."""
    import base64, io; from PIL import Image, ImageDraw
    def png(w, h, title, kind):
        im = Image.new("RGB", (w, h), "#f7f8fa"); d = ImageDraw.Draw(im); d.text((40, 30), title, fill="#222", font_size=34); top, n = 110, 12
        for i in range(6): y = top + i * (h - top - 70) / 5; d.line((70, y, w - 40, y), fill="#d5d9e0", width=2)
        vals = [(i * 37 % 11 + 4) / 16 for i in range(n)]; X = lambda i: 110 + i * (w - 190) / (n - 1); Y = lambda v_: h - 70 - v_ * (h - top - 70)
        if kind == "bar": [d.rectangle((X(i) - 24, Y(v_), X(i) + 24, h - 70), fill="#4f7fd6") for i, v_ in enumerate(vals)]
        else: d.line([(X(i), Y(v_)) for i, v_ in enumerate(vals)], fill="#c8593a", width=7)
        o = io.BytesIO(); im.save(o, "PNG"); return o.getvalue()
    PICS = [png(1400, 900, "Duplicate events per hour", "bar"), png(700, 1500, "p95 latency, phone layout", "line"), None, b'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><circle cx="200" cy="150" r="90" fill="#4fbf7f"/></svg>', png(900, 900, "Queue depth", "line")]
    FILES = ["docs/load/duplicates per hour.png", "docs/load/latency-phone.png", "docs/load/gone.png", "docs/load/flow.svg", "docs/load/queue.png"]
    INLINE = lambda i: "data:image/png;base64," + base64.b64encode(png(420, 260, f"Inline {i}", "bar")).decode(); out = os.environ.get("QD_SHOTS")
    ways = f"[this server](/api/files/notes.txt) · [a table](/api/files/table.pdf) · [an archive](/api/files/load.zip) · [no such file](docs/missing.md) · [another machine](/n/gpu/api/files/gpu.txt) · [a view](/#/usage) · [outside](https://example.com/report.png)"
    REP = F.ev("user", 901, 7, text="[report from thread webhooks (claude)] It has stopped. Its last message: (report #7, project 5e1ec7)\nReplayed 40,000 events: no duplicates."); INL = F.ev("assistant", 902, 6, text=f"Two pictures in the text:\n\n![first/one]({INLINE(1)})\n\n![second]({INLINE(2)})\n\n{ways}"); FILL = [F.ev("assistant", 800 + i, 50, text=f"Step {i}: replayed another batch.\n\nNothing unusual.") for i in range(25)]; TAILS = [F.ev("assistant", 950 + i, 5, text=f"Afterwards {i}.\n\nStill quiet.") for i in range(25)]
    IPHONE, IPAD = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)"
    def at(w=1180, h=820, look_="classic", lang="en", touch=True, app=False, ua=None, points=None, insets=None, share=True, go=True, scale=1):
        st = S.home_state(); st["api"].update({"/api/ui": {"lang": lang}, "/api/report": {"text": "Replayed 40,000 events: no duplicates.", "files": FILES, "pictures": [0, 1, 2, 3, 4], "delivery": "delivered"}}); st["chats"] = {"c0de0001": [*FILL, REP, INL, *TAILS]}
        ctx, pg = S.page_for(b, w, h, scale, st, has_touch=touch, accept_downloads=True, **({"user_agent": ua} if ua else {})); pg.errs, pg.opened, pg.pics = [], [], list(PICS); pg.on("pageerror", lambda e: pg.errs.append(str(e))); ctx.on("page", lambda p_: pg.opened.append(p_))
        ctx.add_init_script(f"for (const [k, v] of Object.entries({json.dumps({'look': look_, 'lang': lang})})) localStorage.setItem(k, v); window.shared = []; document.addEventListener('click', () => (window.topThen = document.querySelector('#chat').scrollTop), true); window.copied = []; Object.defineProperty(navigator, 'clipboard', {{ value: {{ writeText: async (x) => window.copied.push(x) }} }});")
        if app: ctx.add_init_script("const mm = window.matchMedia.bind(window); window.matchMedia = (q) => q === '(display-mode: standalone)' ? { matches: true, media: q, addEventListener() {} } : mm(q);")
        if points is not None: ctx.add_init_script(f"Object.defineProperty(navigator, 'maxTouchPoints', {{ get: () => {points} }})")
        if share: ctx.add_init_script("navigator.canShare = () => true; navigator.share = async (x) => { window.shared.push([x.files[0].name, x.files[0].type, x.files[0].size]) };")
        else: ctx.add_init_script("navigator.canShare = () => false")
        def pic(route):
            i = int(parse_qs(urlparse(route.request.url).query)["file"][0]); data = pg.pics[i]
            route.fulfill(status=404, content_type="application/json", body='{"error": "no such picture"}') if data is None else route.fulfill(status=200, content_type="image/svg+xml" if i == 3 else "image/png", body=data)
        def file(route):
            u = route.request.url; n = u.rsplit("/", 1)[1]
            route.fulfill(status=200, content_type={"txt": "text/plain; charset=utf-8", "pdf": "application/pdf", "zip": "application/zip"}[n[-3:]], body=b"%PDF-1.4\n%%EOF" if n.endswith("pdf") else b"P" * 2048 if n.endswith("zip") else ("on the GPU box" if "/n/gpu/" in u else "<b>plain</b> notes").encode())
        pg.route("**/api/report-picture**", pic); pg.route("**/api/files/**", file)
        if insets: css = (S.ROOT / "public/style.css").read_text(); [css := css.replace(f"env(safe-area-inset-{k})", f"{v_}px") for k, v_ in insets.items()]; pg.route("**/style.css", lambda r: r.fulfill(status=200, content_type="text/css", body=css))
        pg.goto(S.BASE + "/#/usage"); pause(pg, 500)
        if go: pg.evaluate("location.hash = '#/job/c0de0001'"); pg.locator("#chat .rpics a").first.wait_for(timeout=8000); pause(pg, 700); pg.evaluate("document.querySelector('#chat .rpics').scrollIntoView({ block: 'end' })"); pause(pg, 300)
        pg.h0 = pg.evaluate("location.href"); return pg
    up = lambda pg: pg.evaluate("document.querySelector('#viewer').open"); text = lambda pg, q: pg.inner_text(q).strip(); top = lambda pg: pg.evaluate("document.querySelector('#chat').scrollTop"); shot = lambda pg, n: out and pg.screenshot(path=f"{out}/{n}.png")
    thumb = lambda pg, i=0: pg.locator("#chat .rpics a").nth(i); pages = []
    def press(pg, loc): (loc.tap if pg.touch else loc.click)(); pause(pg, 450)
    box = lambda pg, q: pg.evaluate("(q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] }", q); seen_ = lambda pg, q: pg.locator(q).is_visible(); scale_ = lambda pg: pg.evaluate("new DOMMatrix(getComputedStyle(document.querySelector('#vwBody img')).transform).a")
    # Playwright scrolls before it taps: where the page stood is taken at the click itself (topThen)
    def fingers(pg, *steps):
        """Pointer events by hand: [(type, id, x, y), …]"""
        pg.evaluate("(xs) => { for (const [k, id, x, y] of xs) (document.elementFromPoint(x, y)?.closest('#vwStage') || document.querySelector('#vwStage')).dispatchEvent(new PointerEvent('pointer' + k, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y, bubbles: true, cancelable: true })) }", list(steps))
    def same(pg, was): return not up(pg) and pg.evaluate("location.href") == pg.h0 and top(pg) == was and not pg.opened and pg.evaluate("history.state") is None
    def leave(pg, q):
        if q == "Esc": pg.keyboard.press("Escape")
        elif q == "history": pg.evaluate("history.back()")
        else: (pg.locator(q).tap if pg.touch else pg.locator(q).click)()
        pause(pg, 450)
    for name, kw in (("tablet, classic", {}), ("phone, Soft, Chinese", dict(w=390, h=844, look_="soft", lang="zh")), ("desktop with a mouse, Soft", dict(w=1440, h=900, look_="soft", touch=False))):
        print(name); pg = at(**kw); pg.touch = kw.get("touch", True); pages.append(pg); n0 = pg.evaluate("history.length")
        for way in ("#vwBack", "#vwX", "Esc", "history"):
            pg.evaluate("document.querySelector('#chat .rpics').scrollIntoView({ block: 'center' })"); pg.evaluate("document.querySelector('#chat').scrollTop -= 60"); pause(pg, 100); press(pg, thumb(pg)); was = pg.evaluate('topThen'); opened = up(pg) and pg.evaluate("location.href") == pg.h0 and not pg.opened and pg.evaluate("history.length") == n0 + 1 and scale_(pg) == 1
            if way == "#vwBack": shot(pg, f"{name.split(',')[0].split(' ')[0]}-open")
            leave(pg, way); ok(f"a tap opens the layer, no page, no window; {way} closes it, scrolled as before", opened and was > 0 and same(pg, was))
        pg.evaluate("history.back()"); pause(pg, 600); ok("one more Back leaves the conversation, as it always did", pg.evaluate("location.hash") == "#/usage" and not up(pg)); pg.evaluate("history.forward()"); pause(pg, 900); ok("(Forward: the conversation)", pg.evaluate("location.href") == pg.h0 and not up(pg))
        pg.evaluate("history.forward()"); pause(pg, 500); ok("Forward onto the entry of a closed viewer: nothing opens, and the entry is left again", not up(pg) and pg.evaluate("history.state") is None and pg.evaluate("location.href") == pg.h0)
    T, P, M = pages[:3]
    for pg in (T, P, M): pg.evaluate("document.querySelector('#chat .rpics').scrollIntoView({ block: 'end' })"); pause(pg, 200)
    print("several pictures"); press(T, thumb(T)); ok("name and place", text(T, "#vwName") == "duplicates per hour.png" and text(T, "#vwCount") == "1 / 5" and T.locator("#vwPrev").is_disabled()); T.locator("#vwNext").tap(); pause(T, 300); ok("›", text(T, "#vwCount") == "2 / 5" and text(T, "#vwName") == "latency-phone.png")
    T.keyboard.press("ArrowRight"); pause(T, 300); said = text(T, "#vwStage"); ok("arrow key; one that is gone says so, by name, with “Open in the browser” and no “Download”", not seen_(T, "#vwSave") and text(T, "#vwCount") == "3 / 5" and "gone.png" in said and "not there" in said and seen_(T, "#vwOpen") and seen_(T, "#vwNext")); shot(T, "tablet-gone")
    T.pics[2] = PICS[0]; T.locator(".vwSay button").tap(); pause(T, 400); ok("…Try again loads it", T.locator("#vwBody img").count() == 1)
    fingers(T, ("down", 1, 800, 400), ("move", 1, 700, 405), ("move", 1, 600, 405), ("up", 1, 600, 405)); pause(T, 300); ok("a swipe to the left: the next", text(T, "#vwCount") == "4 / 5"); fingers(T, ("down", 1, 500, 400), ("move", 1, 700, 405), ("up", 1, 700, 405)); pause(T, 300); ok("…to the right: back", text(T, "#vwCount") == "3 / 5")
    fingers(T, ("down", 1, 600, 300), ("move", 1, 610, 500), ("up", 1, 610, 500)); fingers(T, ("down", 1, 600, 300), ("move", 1, 640, 300), ("up", 1, 640, 300)); pause(T, 200); ok("up and down, or a little sideways: stays", text(T, "#vwCount") == "3 / 5" and T.evaluate("document.querySelector('#vwBody img').style.transform").startswith("translate(0px"))
    for _ in range(3): T.keyboard.press("ArrowRight")
    pause(T, 300); ok("the last one is the end", text(T, "#vwCount") == "5 / 5" and T.locator("#vwNext").is_disabled()); leave(T, "#vwBack")
    print("zoom"); press(T, thumb(T)); a, st_ = box(T, "#vwBody img"), box(T, "#vwStage"); ok("fitted: whole, below the bar", a[0] >= st_[0] and a[1] >= st_[1] == box(T, "#vwBar")[3] and a[2] <= st_[2] and a[3] <= st_[3] and a[2] - a[0] > 900)
    at_ = lambda x_, y_: (lambda r: [(x_ - r[0]) / (r[2] - r[0]), (y_ - r[1]) / (r[3] - r[1])])(box(T, "#vwBody img")); near = lambda p_, q_: all(abs(m - n) < .01 for m, n in zip(p_, q_)); spot = at_(700, 450)
    fingers(T, ("down", 1, 650, 450), ("down", 2, 750, 450), ("move", 1, 550, 450), ("move", 2, 850, 450)); ok("two fingers: three times as large, what is between them stays there", abs(scale_(T) - 3) < .01 and near(spot, at_(700, 450))); ok("the bar is not covered", T.evaluate("['#vwBack', '#vwX', '#vwName'].every((q) => { const r = document.querySelector(q).getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(q) })")); shot(T, "tablet-zoomed")
    fingers(T, ("up", 2, 850, 450), ("up", 1, 550, 450)); ok("lifting them turns no page", text(T, "#vwCount") == "1 / 5"); x0 = box(T, "#vwBody img")[0]; fingers(T, ("down", 1, 600, 400), ("move", 1, 500, 400), ("up", 1, 500, 400)); ok("one finger moves it, and turns no page", abs(box(T, "#vwBody img")[0] - x0 + 100) < 1 and text(T, "#vwCount") == "1 / 5")
    fingers(T, ("down", 1, 100, 400), ("move", 1, 9000, 400), ("up", 1, 9000, 400)); ok("not past its edge", box(T, "#vwBody img")[0] <= st_[0] + 1); two_taps = lambda x_, y_: fingers(T, *[(k, 1, x_, y_) for k in ("down", "up", "down", "up")]); two_taps(600, 400); pause(T, 300); ok("two taps: fitted again", scale_(T) == 1); two_taps(600, 400); pause(T, 300); ok("two taps: larger", scale_(T) >= 2.5)
    T.keyboard.press("ArrowRight"); pause(T, 300); ok("the next one starts fitted", scale_(T) == 1); leave(T, "Esc")
    press(M, thumb(M)); M.mouse.move(700, 450); M.mouse.wheel(0, -120); pause(M, 200); one_ = scale_(M); M.mouse.dblclick(700, 450); pause(M, 300); back_ = scale_(M); M.mouse.dblclick(700, 450); pause(M, 300); ok("mouse: wheel, double click back and forth", one_ > 1.1 and back_ == 1 and scale_(M) >= 2.5)
    M.keyboard.press("j"); M.keyboard.press("/"); M.keyboard.press("Meta+k"); pause(M, 200); ok("keys do not reach the page below", up(M) and not M.evaluate("document.querySelector('#findDlg').open"))
    with M.expect_download() as dl: M.locator("#vwSave").click()
    ok("Download: the file, under its name", dl.value.suggested_filename == "duplicates per hour.png" and Path(dl.value.path()).read_bytes() == PICS[0]); M.locator("#vwOpen").click(); pause(M, 600); ok("in a browser: “Open in the browser” is a tab of its own; the viewer stays", len(M.opened) == 1 and "/api/report-picture" in M.opened[0].url and up(M) and M.evaluate("location.href") == M.h0); [p_.close() for p_ in M.opened]; M.opened.clear(); leave(M, "Esc")
    print("pictures in a message, files, links"); link = lambda pg, n: pg.locator("#chat a", has_text=n).first; pic = T.locator("#chat .ev.assistant img.pic").nth(1); pic.scroll_into_view_if_needed(); pause(T, 200); was = top(T); press(T, pic); ok("a picture in a message opens, with those of its message", text(T, "#vwCount") == "2 / 2" and text(T, "#vwName") == "second" and T.locator("#vwBody img").count() == 1)
    ok("…it has no address: no “Open in the browser”, no “Copy link”", not seen_(T, "#vwOpen") and not seen_(T, "#vwCopy") and T.get_attribute("#vwSave", "download") == "second.png"); leave(T, "#vwBack"); ok("…and back", same(T, was))
    M.locator("#chat .ev.assistant img.pic").first.focus(); M.keyboard.press("Enter"); pause(M, 400); ok("…with the keyboard, too; its description is its name", up(M) and text(M, "#vwName") == "first/one" and text(M, "#vwCount") == "1 / 2"); leave(M, "Esc")
    for n, want, q in (("this server", "<b>plain</b> notes", "#vwBody pre"), ("another machine", "on the GPU box", "#vwBody pre")): press(T, link(T, n)); ok(f"{n}: a text, as it is written", up(T) and T.locator(q).count() == 1 and text(T, q) == want and not T.opened); leave(T, "#vwBack")
    press(T, link(T, "a table")); ok("a PDF has its frame", T.locator("#vwBody iframe").count() == 1 and text(T, "#vwName") == "table.pdf"); leave(T, "history"); ok("…closed by one Back", not up(T) and T.evaluate("location.href") == T.h0)
    press(T, link(T, "an archive")); said = text(T, "#vwStage"); ok("a file it cannot show: name, size, both buttons", "load.zip" in said and "2 kB" in said and "cannot be shown" in said and seen_(T, "#vwOpen") and seen_(T, "#vwSave")); shot(T, "tablet-file"); leave(T, "#vwX")
    press(T, link(T, "no such file")); ok("an address the server does not know: said, not a second copy of the app", "not there" in text(T, "#vwStage") and not T.opened and T.locator("#vwBody iframe").count() == 0 and not seen_(T, "#vwSave")); leave(T, "#vwX")
    T.context.route("https://example.com/**", lambda r: r.fulfill(status=200, body="outside"))
    for n, want in (("outside", "https://example.com/report.png"), ("a view", "/#/usage")): press(T, link(T, n)); pause(T, 500); ok(f"{n}: not in the viewer, a window of its own as before", not up(T) and len(T.opened) == 1 and T.opened[0].url.endswith(want) and T.evaluate("location.href") == T.h0); [p_.close() for p_ in T.opened]; T.opened.clear()
    press(T, thumb(T)); T.evaluate("location.hash = '#/usage'"); pause(T, 600); ok("the page goes elsewhere (a notification): the viewer is gone", not up(T)); T.evaluate("history.back()"); pause(T, 900); ok("…and Back leads to the conversation itself", T.evaluate("location.href") == T.h0 and T.evaluate("history.state") is None and not up(T)); T.evaluate("history.back()"); pause(T, 600); ok("…the next one before it", T.evaluate("location.hash") == "#/usage")
    press(P, thumb(P)); P.reload(); pause(P, 1800); ok("loaded anew with the viewer open: the conversation, no dead entry", not up(P) and P.evaluate("location.href") == P.h0 and P.evaluate("history.state") is None)
    print("a link in the terminal"); F.TERMINAL, kept = f"see {S.BASE}/api/files/notes.txt here\r\n", F.TERMINAL; X = at(1180, 820, touch=False); pages.append(X); X.locator('#tabs .tab[data-tab="term"]').click(); pause(X, 1200); F.TERMINAL = kept
    r_ = X.evaluate("(() => { const r = document.querySelector('.xterm-screen').getBoundingClientRect(), n = document.querySelector('.xterm-rows > div')?.getBoundingClientRect(); return [n?.left ?? r.left, n?.top ?? r.top, n?.height || 16] })()"); X.mouse.move(r_[0] + 100, r_[1] + r_[2] / 2); pause(X, 300); X.mouse.move(r_[0] + 120, r_[1] + r_[2] / 2); pause(X, 300); X.mouse.click(r_[0] + 120, r_[1] + r_[2] / 2); pause(X, 500); ok("to a file of this server: in the viewer", up(X) and "plain" in text(X, "#vwBody") and not X.opened)
    print("from the home-screen icon"); IP = at(390, 844, app=True, ua=IPHONE, insets={"top": 59, "bottom": 34, "left": 0, "right": 0}, scale=2); TB = at(1180, 820, "soft", app=True, ua=IPAD, points=5); DK = at(1440, 900, app=True, touch=False, ua=IPAD, points=0); SF = at(390, 844, ua=IPHONE); NS = at(390, 844, app=True, ua=IPHONE, share=False); IP.touch = TB.touch = SF.touch = NS.touch = True; DK.touch = False; pages.extend((IP, TB, DK, SF, NS))
    for n, pg in (("iPhone", IP), ("iPad", TB)):
        press(pg, thumb(pg)); ok(f"{n}: no button that stays inside the app; “Copy link” and the share sheet", not seen_(pg, "#vwOpen") and not seen_(pg, "#vwSave") and seen_(pg, "#vwCopy") and seen_(pg, "#vwShare")); pg.locator("#vwCopy").tap(); pg.locator("#vwShare").tap(); pause(pg, 200)
        ok("…which do it", pg.evaluate("copied").__len__() == 1 and pg.evaluate("copied")[0].startswith(S.BASE + "/api/report-picture?") and text(pg, "#vwCopy") == "Link copied" and pg.evaluate("shared") == [["duplicates per hour.png", "image/png", len(PICS[0])]])
    for n, pg in (("a Mac's own app window", DK), ("an iPhone's Safari", SF)): press(pg, thumb(pg)); ok(f"{n}: “Open in the browser” and “Download”", seen_(pg, "#vwOpen") and seen_(pg, "#vwSave") and not seen_(pg, "#vwCopy") and not seen_(pg, "#vwShare"))
    press(NS, thumb(NS)); ok("an iPhone that cannot share files: no download that leaves no way back", not seen_(NS, "#vwShare") and not seen_(NS, "#vwSave") and seen_(NS, "#vwCopy"))
    bar, st_ = box(IP, "#vwBar"), box(IP, "#vwStage"); btns = IP.evaluate("[...document.querySelectorAll('#vwBar :is(a, button)')].filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })"); ok("390×844: the whole bar below the notch and inside the screen, every button 44 px", bar[1] >= 59 and len(btns) == 4 and all(r[0] >= 0 and r[1] >= 59 and r[2] <= 390 and r[2] - r[0] >= 43.9 and r[3] - r[1] >= 43.9 and r[3] <= st_[1] for r in btns))
    p_ = box(IP, "#vwBody img"); ok("…the picture below the bar and above the home indicator", p_[1] >= bar[3] and p_[3] <= 844 - 34); shot(IP, "iphone-app"); shot(TB, "ipad-app"); IP.locator("#vwNext").tap(); pause(IP, 400); p_ = box(IP, "#vwBody img"); ok("…a tall one, too", p_[1] >= bar[3] and p_[3] <= 844 - 34 and p_[3] - p_[1] > 400); press(P, thumb(P)); ok("Chinese", text(P, "#vwBack") == "← 返回" and text(P, "#vwOpen") == "在浏览器中打开" and text(P, "#vwSave") == "下载"); shot(P, "phone-soft-zh")
    return pages

def shelf(b):
    """A file that a session shows for some hours: its card in that session's conversation, and the viewer behind it. With QD_SHOTS=<folder> it leaves pictures there."""
    import io; from PIL import Image
    o = io.BytesIO(); Image.new("RGB", (900, 600), "#4f7fd6").save(o, "PNG"); PNG, H, out = o.getvalue(), 3600_000, os.environ.get("QD_SHOTS"); jobs = {j["id"]: j["sessionId"] for d in [F.HOME, *[n.get("data") or {} for n in F.HOME_FLEET["nodes"]]] for j in d.get("jobs", [])}
    node = next(n for n in F.HOME_FLEET["nodes"] if n["online"] and (n.get("data") or {}).get("jobs")); HERE, THERE = "a41c07e2", node["data"]["jobs"][0]["id"]; ID = lambda c: c * 32; EVIL = '<img src=x onerror="window.ran=1">.md'
    def at(job=HERE, on="", w=1180, h=820, look_="classic", lang="en", app=False, evs=None):
        st = S.home_state(); st["api"]["/api/ui"] = {"lang": lang}; said = lambda i, n: f"Shown: {n}, until 2027-01-02 18:40. …\nLink: /api/shelf/{ID(i)}\nTo take it back before that: qd unshow {ID(i)}"
        st["chats"] = {jobs[job]: evs or [F.ev("user", 1, 9, text="Show me the chart."), *[x for k, (i, n) in enumerate((("a", "chart.png"), ("b", EVIL), ("c", "old.pdf"), ("d", "back.txt"), ("e", "of another session.txt"))) for x in (F.ev("tool", 10 + k, 8, name="Bash", summary=f"qd show {n}", input="{}", toolId=f"t{k}"), F.ev("result", 20 + k, 8, toolId=f"t{k}", text=said(i, n), isError=False))],
            F.ev("assistant", 40, 7, text=f"The chart is above: [chart](/api/shelf/{ID('a')}). From a sub-agent: {S.BASE}/api/shelf/{ID('f')}, and [the handbook](https://docs.example.com/api/shelf/usage)")]}
        st["shelf"] = [{"id": ID("g"), "at": F.NOW - 7.5 * 60_000}, {"id": ID("a"), "at": F.NOW - 7.9 * 60_000}]      # the server's record: "g" came after a long output, so no text here names it
        ctx, pg = S.page_for(b, w, h, 1, st, has_touch=True, accept_downloads=True); pg.errs, pg.opened, pg.asked, pg.st = [], [], [], st; pg.on("pageerror", lambda e: pg.errs.append(str(e))); ctx.on("page", lambda p_: pg.opened.append(p_))
        ctx.add_init_script(f"for (const [k, v] of Object.entries({json.dumps({'look': look_, 'lang': lang})})) localStorage.setItem(k, v); window.shared = []; navigator.canShare = () => true; navigator.share = async (x) => {{ window.shared.push([x.files[0].name, x.files[0].type]) }};")
        if app: ctx.add_init_script("const mm = window.matchMedia.bind(window); window.matchMedia = (q) => q === '(display-mode: standalone)' ? { matches: true, media: q, addEventListener() {} } : mm(q); Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 })")
        mine = jobs[job]; pg.files = {"a": [mine, "chart.png", "image/png", PNG, 5.5 * H], "b": [mine, EVIL, "text/plain; charset=utf-8", b"<script>window.ran=1</script> **plain**", 50 * H], "c": [mine, "", "", b"", "expired"], "d": [mine, "", "", b"", "taken back"], "e": ["somebody-else", "x.txt", "text/plain", b"x", H], "g": [mine, "after a long build.txt", "text/plain; charset=utf-8", b"from the record", 3 * H], "f": [mine, "log.txt", "text/plain; charset=utf-8", b"from a sub-agent", 20 * 60_000]}; pg.down = False
        def file(route):                                          # as the server does (lib/shelf.ts): the machine, the session, what is over
            u = urlparse(route.request.url); pg.asked.append(u.path); pre, rest = u.path.split("/api/shelf/"); i, info = rest[0], rest.endswith("/info"); x = pg.files.get(i) if pre == (f"/n/{on}" if on else "") else None; say = lambda s_, d: route.fulfill(status=s_, content_type="application/json", body=json.dumps(d))
            if u.path.endswith("/back") and pg.files.get(i): ok("(the page says whose it is, and from where it asks)", route.request.method == "POST" and parse_qs(u.query).get("session") == [mine] and route.request.headers.get("origin") == S.BASE); pg.files[i][4] = "taken back"; return say(200, {"text": "x"})
            if pg.down: return say(502, {"error": "x", "unreachable": {"label": node["label"], "raw": "Unable to connect. ECONNREFUSED"}})
            if not x or (info and parse_qs(u.query).get("session") != [x[0]]): return say(404, {"error": "no such file"})
            if isinstance(x[4], str): return say(200, {"gone": x[4], "size": 1200}) if info else say(410, {"error": x[4], "gone": x[4]})
            say(200, {"name": x[1], "kind": "text", "size": len(x[3]), "left": x[4]}) if info else route.fulfill(status=200, content_type=x[2], body=x[3], headers={"content-disposition": 'inline; filename="wrong name"'})
        pg.route("**/api/shelf/**", file); pg.goto(S.BASE + "/#/usage"); pause(pg, 400); pg.evaluate(f"location.hash = '#/job/{job}{'/' + on if on else ''}'"); pg.locator(".ev.shelf").first.wait_for(timeout=8000); pause(pg, 900); pg.h0 = pg.evaluate("location.href"); return pg
    card = lambda pg, i: pg.locator(f'.ev.shelf[data-shelf="{ID(i)}"]'); words = lambda pg, i: card(pg, i).inner_text().replace("\n", " ").split(); text = lambda pg, i: " ".join(words(pg, i)); btn = lambda pg, i: card(pg, i).locator("button").last; up = lambda pg: pg.evaluate("document.querySelector('#viewer').open"); shot = lambda pg, n: out and pg.screenshot(path=f"{out}/shelf-{n}.png")
    def tap(pg, loc): loc.tap(); pause(pg, 600)
    print("the card"); T = at(); ok("name, size, how long, Open; right below the command that showed it", text(T, "a").startswith("chart.png ") and "expires in 5 h" in text(T, "a") and text(T, "a").endswith("Open") and T.evaluate(f"document.querySelector('[data-shelf=\"{ID('a')}\"]').previousElementSibling.textContent.includes('chart.png')"))
    ok("one card a file, also when the answer names it again; none for a file of another session", T.locator(".ev.shelf").count() == 6 and card(T, "a").count() == 1 and card(T, "e").count() == 0); ok("a name is text", EVIL in card(T, "b").inner_text() and T.evaluate("window.ran") is None and card(T, "b").locator("img").count() == 0)
    ok("expired, taken back: it says so, and there is nothing to open", "expired" in text(T, "c") and "taken back" in text(T, "d") and btn(T, "c").is_hidden() and btn(T, "d").is_hidden()); ok("named in the answer only: a card below the answer", "log.txt" in text(T, "f") and "20 min" in text(T, "f") or "19 min" in text(T, "f")); ok("the address in a message is no link: it would lead to the wrong machine", T.locator("#events a[href*='api/shelf']:not([href*='docs.example.com'])").count() == 0 and "chart" in T.inner_text("#events"))
    ok("a link of another site stays a link, whatever its path", T.locator("#events a[href='https://docs.example.com/api/shelf/usage']").count() == 1)
    ok("on the server's record only (the output was cut): its card stands where it was shown, before what was said afterwards", text(T, "g").startswith("after a long build.txt ") and T.evaluate(f"(() => {{ const c = document.querySelector('[data-shelf=\"{ID('g')}\"]'); return [...document.querySelectorAll('#events .ev.assistant')].at(-1).compareDocumentPosition(c) === 2 && [...document.querySelectorAll('#events .ev.tool')].at(-1).compareDocumentPosition(c) === 4 }})()"))
    T.st["tail"].send(json.dumps({"t": "shelf", "items": [*T.st["shelf"], {"id": ID("h"), "at": F.NOW}]})); T.files["h"] = [*T.files["g"]]; T.files["h"][1] = "just now.txt"; pause(T, 700); ok("shown while the conversation is open: a card at its end", T.evaluate("document.querySelector('#events').lastElementChild.dataset.shelf") == ID("h") and T.locator(".ev.shelf").count() == 7)
    b2 = card(T, "h").locator("button", has_text="ake back"); tap(T, b2); ok("Take back asks once more", b2.inner_text() == "Really take back?" and T.files["h"][4] == 3 * H); pause(T, 4200); ok("…and forgets it after four seconds", b2.inner_text() == "Take back"); tap(T, b2); tap(T, b2); ok("the second tap does it; the card says so", "taken back" in text(T, "h") and T.files["h"][4] == "taken back" and card(T, "h").locator("button:visible").count() == 0)
    shot(T, "tablet"); tap(T, btn(T, "a")); ok("Open: in the viewer, under its name, no page and no window", up(T) and T.inner_text("#vwName") == "chart.png" and T.locator("#vwBody img").count() == 1 and T.evaluate("location.href") == T.h0 and not T.opened); tap(T, T.locator("#vwBack")); ok("← Back: the conversation", not up(T) and T.evaluate("location.href") == T.h0)
    tap(T, btn(T, "b")); ok("Markdown as plain text; what is in it does not run", T.inner_text("#vwBody pre") == "<script>window.ran=1</script> **plain**" and T.evaluate("window.ran") is None); tap(T, T.locator("#vwBack"))
    print("it changes while it is on the screen"); T.files["a"][4] = "taken back"; n = len(T.asked); tap(T, btn(T, "a")); ok("taken back meanwhile: nothing opens, the card says so and keeps its name", not up(T) and "chart.png" in text(T, "a") and "taken back" in text(T, "a") and btn(T, "a").is_hidden() and not any(x.endswith(ID("a")) for x in T.asked[n:]))
    T.files["b"][4] = 2000; tap(T, btn(T, "b")); tap(T, T.locator("#vwBack")); pause(T, 10_500); ok("its time is over: the card says so by itself", "expired" in text(T, "b") and btn(T, "b").is_hidden())
    print("on another machine"); N = at(job=THERE, on=node["id"]); ok("asked of that machine only", text(N, "a").startswith("chart.png") and all(x.startswith(f"/n/{node['id']}/") for x in N.asked)); tap(N, btn(N, "a")); ok("…opened from there", up(N) and N.asked[-1] == f"/n/{node['id']}/api/shelf/{ID('a')}"); tap(N, N.locator("#vwBack"))
    N.down = True; tap(N, btn(N, "a")); ok("it cannot be reached: said so, with the machine's name; nothing opens", not up(N) and node["label"] in text(N, "a") and "cannot be reached" in text(N, "a") and text(N, "a").endswith("Try again")); N.down = False; tap(N, btn(N, "a")); ok("Try again: the card is back", not up(N) and text(N, "a").endswith("Open"))
    tail = N.evaluate("""(id) => new Promise((done) => { const a = document.createElement('a'); a.href = id; a.textContent = 'x'; document.querySelector('#events').append(a); a.click(); setTimeout(() => done(document.querySelector('#vwBody').innerText), 500) })""", f"/n/{node['id']}/api/shelf/{ID('c')}"); ok("the viewer itself: an expired file is expired, not missing", "This file has expired." in tail and "Try again" not in tail)
    print("iPhone, opened from the icon, Chinese"); P = at(w=390, h=844, look_="soft", lang="zh", app=True); ok("Chinese", "后过期" in text(P, "a") and "已过期" in text(P, "c") and "已撤回" in text(P, "d") and btn(P, "a").inner_text() == "打开"); r = btn(P, "a").bounding_box(); ok("…the way back, too", card(P, "a").locator("button").first.inner_text() == "撤回"); ok("a button for a finger, inside the screen; nothing to scroll sideways", r["height"] >= 44 and r["x"] + r["width"] <= 390 and P.evaluate("document.querySelector('#chat').scrollWidth <= document.querySelector('#chat').clientWidth"))
    shot(P, "phone"); tap(P, btn(P, "a")); P.locator("#vwShare").tap(); pause(P, 200); ok("the viewer as always there: Back, and Save or share with the file's own name", up(P) and P.locator("#vwBack").is_visible() and P.locator("#vwShare").is_visible() and not P.locator("#vwOpen").is_visible() and P.evaluate("window.shared") == [["chart.png", "image/png"]]); tap(P, P.locator("#vwBack")); ok("…and back", not up(P) and P.evaluate("location.href") == P.h0)
    return [T, N, P]

def dots(b):
    """The turn dots: unchanged for a mouse; for a finger a strip to slide on and, with a tap, the contents. With QD_SHOTS=<folder> it leaves pictures there."""
    out = os.environ.get("QD_SHOTS"); Q = ["Why does the webhook handler process some events twice?", "Keep the change small, and show me the numbers before and after. The cache has 4 GB, so a longer window is fine as long as it stays below half of that.", "Use Codex for the tests.", "What does the load test say about p95 latency?", "Then merge it when the review is through."]
    def talk(n0, n1):
        """Turns n0 … n1-1: a message of the user, an answer, every third turn a report, one compaction. Ids count by turn, so an earlier part fits before a later one."""
        o = []
        for k in range(n0, n1):
            i, m = 1000 + k * 10, (40 - k) * 7; o += [F.ev("user", i, m, text=f"[{k}] {Q[k % 5]}"), F.ev("assistant", i + 1, m, text="\n\n".join(f"Turn {k}, paragraph {j}. " + "The handler marks an event first and keeps the mark for 72 hours. " * 5 for j in range(4)))]
            if k % 3 == 0: o.append(F.ev("user", i + 2, m - 1, text=f"[report from thread {['webhooks', 'tests', 'load-test'][k // 3 % 3]} (claude)] It has stopped. Its last message: (report #{k}, project 5e1ec7)\nRESULT: [r{k}] The duplicate is gone in every run\nNEEDS THE USER: nothing\nNOT VERIFIED: nothing"))
            if k == 34: o.append({**F.ev("note", i + 3, m - 2, text="Conversation compacted (310k → 42k tokens)"), "kind": "compact"})
        return o
    def at(w=390, h=844, touch=True, look_="classic", lang="en", tab="chat", cut=True, insets=None, first=28, scale=1):
        st = S.home_state(); st["api"]["/api/ui"] = {"lang": lang}; ctx, pg = S.page_for(b, w, h, scale, st, has_touch=touch); pg.errs, pg.st, pg.late = [], st, 0; pg.on("pageerror", lambda e: pg.errs.append(str(e)))
        def tail(ws): more = "limit=150&" not in ws.url; pg.ws = ws; ws.on_message(lambda m: None); ws.send(json.dumps({"t": "events", "evs": talk(8 if more else first, 40) if "c0de0001" in ws.url else [], "initial": True, "truncated": cut and not more}))
        pg.route_web_socket("**/ws/tail**", tail)
        def report(route):                                       # comes late, and is much longer than what the conversation has
            n = parse_qs(urlparse(route.request.url).query)["n"][0]; text = f"RESULT: [r{n}] The duplicate is gone in every run\n\n" + "A paragraph of the whole report. " * 40; time.sleep(pg.late); route.fulfill(status=200, content_type="application/json", body=json.dumps({"text": text, "details": text.index("\n"), "block": {"result": f"[r{n}] The duplicate is gone in every run", "needs": [], "unverified": []}, "files": ["docs/run.md"]}))
        pg.route("**/api/report?**", report); ctx.add_init_script(f"for (const [k, v] of Object.entries({json.dumps({'look': look_, 'lang': lang, 'tab:coord': tab})})) localStorage.setItem(k, v)")
        if insets: css = (S.ROOT / "public/style.css").read_text(); [css := css.replace(f"env(safe-area-inset-{k})", f"{v_}px") for k, v_ in insets.items()]; pg.route("**/style.css", lambda r: r.fulfill(status=200, content_type="text/css", body=css))
        pg.goto(S.BASE + "/#/usage"); pause(pg, 250); pg.evaluate("location.hash = '#/job/c0de0001'"); pg.locator("#chat .ev.report").first.wait_for(timeout=8000); pause(pg, 900); pg.h0, pg.n0 = pg.evaluate("location.href"), pg.evaluate("history.length"); pages.append(pg); return pg
    pages = []; shot = lambda pg, n: out and pg.screenshot(path=f"{out}/dots-{n}.png"); box = lambda pg, q: pg.evaluate("(q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] }", q)
    top = lambda pg: pg.evaluate("document.querySelector('#chat').scrollTop"); to = lambda pg, y: (pg.evaluate("(y) => { document.querySelector('#chat').scrollTop = y }", y), pause(pg, 120)); up = lambda pg: pg.evaluate("document.querySelector('#turnList').open"); tip = lambda pg: "" if pg.is_hidden("#turnTip") else pg.inner_text("#turnTip")
    ds = lambda pg: pg.evaluate("[...document.querySelectorAll('#turnNav i')].map((d) => { const r = d.getBoundingClientRect(); return r.top + r.height / 2 })"); kinds = lambda pg: pg.evaluate("[...document.querySelectorAll('#turnNav i')].map((d) => d.className.split(' ')[0])")
    def finger(pg, *steps, id=1, kind="touch"): pg.evaluate("([xs, id, kind]) => { for (const [k, x, y] of xs) document.querySelector('#turnNav').dispatchEvent(new PointerEvent('pointer' + k, { pointerId: id, pointerType: kind, clientX: x, clientY: y, bubbles: true, cancelable: true })) }", [list(steps), id, kind])
    # how far the message with these words is from the top of the conversation
    away_ = lambda pg, w: pg.evaluate("(w) => { const c = document.querySelector('#chat'), e = [...document.querySelectorAll('#events > :is(.user, .report)')].find((x) => x.textContent.includes(w)); return e.getBoundingClientRect().top - c.getBoundingClientRect().top }", w)
    there = lambda pg, w: abs(away_(pg, w) - 8) < 1.5; clean = lambda pg: not up(pg) and pg.evaluate("history.state") is None and pg.evaluate("location.href") == pg.h0 and pg.evaluate("history.length") <= pg.n0 + 1
    num = lambda s: s[s.index("["):s.index("]") + 1]
    def tap(pg, x=None, y=None): r = box(pg, "#turnNav"); pg.touchscreen.tap(x or r[2] - 10, y or (r[1] + r[3]) / 2); pause(pg, 350)

    print("a mouse: as recorded before the finger had a strip of its own")
    for w, h, rec in ((1440, 900, {"cls": "", "left": 0, "width": 12, "tipX": 8}), (390, 844, {"cls": "right", "left": 366, "width": 24, "tipX": -8})):
        M = at(w, h, touch=False, cut=False); n, c, d = box(M, "#turnNav"), box(M, "#chat"), ds(M); ok(f"{w}: place, width, dots 13 px apart, in the middle", M.get_attribute("#turnNav", "class") in (rec["cls"], None) and n[0] - c[0] == rec["left"] and n[2] - n[0] == rec["width"] and abs(d[1] - d[0] - 13) < .1 and abs((n[1] + n[3] - c[1] - c[3]) / 2) < 1)
        M.mouse.move((n[0] + n[2]) / 2, d[2]); pause(M, 150); q = box(M, "#turnTip"); ok("…pointing at a dot: the label beside it, nothing moves", tip(M).startswith("↩ tests" if kinds(M)[2] == "report" else "[") and (q[0] - n[2] if rec["tipX"] > 0 else q[2] - n[0]) == rec["tipX"] and abs(q[1] - max(60, d[2] - 6.5 - 8)) < 1 and top(M) > 1000 and M.evaluate("getComputedStyle(document.querySelector('#turnTip')).fontSize") == "13px")
        w_ = num(tip(M)); M.mouse.down(); M.mouse.up(); pause(M, 200); ok("…a click goes there; no list, no entry in the history", there(M, w_) and not up(M) and M.evaluate("history.state") is None and M.evaluate("history.length") == M.n0)

    print("a finger: where the strip is"); P, T, L = at(), at(1180, 820), at(844, 390, insets={"top": 0, "right": 59, "bottom": 21, "left": 59})
    hit = lambda pg, x, y: pg.evaluate("([x, y]) => !!document.elementFromPoint(x, y)?.closest('#turnNav')", [x, y])
    for name, pg, edge in (("phone", P, 390), ("tablet", T, 1180), ("phone, landscape", L, 844 - 59)):
        n, c = box(pg, "#turnNav"), box(pg, "#chat"); y = (n[1] + n[3]) / 2; ok(f"{name}: 44 px that answer, at the right edge, clear of the notch, inside the conversation", n[2] == edge and hit(pg, edge - 1, y) and hit(pg, edge - 43, y) and not hit(pg, edge - 46, y) and n[1] >= c[1] and n[3] <= c[3])
        ok("…the dots as small as with a mouse", pg.evaluate("[...document.querySelectorAll('#turnNav i:not(.more)')].every((d) => { const s = getComputedStyle(d, '::after'); return s.width === '5px' && new DOMMatrix(s.transform).a === 1 })"))

    print("press and slide")
    for name, pg in (("phone", P), ("tablet", T)):
        to(pg, 1500); was, rest, ks = top(pg), ds(pg), kinds(pg); x = box(pg, "#turnNav")[2] - 12; u, r_, cp = [i for i, k in enumerate(ks) if k == "user"][3], ks.index("report", 4), ks.index("compact"); calm = rest[u + 1] - rest[u]
        finger(pg, ("down", x, rest[u])); pause(pg, 290); q = box(pg, "#turnTip"); now = ds(pg); ok(f"{name}: a finger down: the label, nothing moves yet", tip(pg).lower().startswith("you · ") and top(pg) == was)
        ok("…up and to the left of the finger, not under it", q[2] <= x - 36 and q[3] <= rest[u] - 10 and q[0] >= 0); ok("…larger type, two lines at most", pg.evaluate("(() => { const s = document.querySelector('#turnTip span'), c = getComputedStyle(s); return parseFloat(c.fontSize) >= 16 && s.offsetHeight <= 2 * parseFloat(c.lineHeight) + 1 })()"))
        size = lambda i: pg.evaluate("(i) => new DOMMatrix(getComputedStyle(document.querySelectorAll('#turnNav i')[i], '::after').transform).a", i); ok("…the dots near it make room and grow, the far ones do not grow", abs(now[u] - rest[u]) < 2 and now[u + 1] - now[u] > 1.8 * calm and size(u) > 2 and size(len(ks) - 1) < 1.05)
        pause(pg, 250); w_ = num(tip(pg)); ok("…held: the conversation is there", there(pg, w_)); now = ds(pg)
        seen_ = []
        for i in (u + 1, r_, cp): y = ds(pg)[i]; finger(pg, ("move", x, y)); pause(pg, 110); finger(pg, ("move", x, ds(pg)[i])); pause(pg, 110); seen_.append((tip(pg), top(pg)))
        ok("sliding: a report is its thread's, a compaction is called that; each with its time", any(seen_[1][0].startswith(s + " · ") for s in ("webhooks", "tests", "load-test")) and "The duplicate is gone" in seen_[1][0] and "RESULT" not in seen_[1][0] and seen_[2][0].startswith("compacted · ") and len({s[1] for s in seen_}) == 3)
        finger(pg, ("move", x, ds(pg)[r_])); pause(pg, 110); w_ = num(tip(pg)); ok("…the conversation follows while the finger is down", there(pg, w_)); shot(pg, f"{name}-slide"); pos = top(pg)
        finger(pg, ("move", x, ds(pg)[-1])); pause(pg, 110); finger(pg, ("move", x, ds(pg)[-1])); pause(pg, 150); last = top(pg); pg.ws.send(json.dumps({"t": "events", "evs": [F.ev("assistant", 9000 + len(pages), 0, text="New text meanwhile. " * 60)]})); pause(pg, 200); ok("…at the end of the conversation new text does not pull it away from under the finger", last > pos and top(pg) == last)
        for _ in range(3): finger(pg, ("move", x, ds(pg)[r_])); pause(pg, 110)
        ok("(back)", top(pg) == pos)
        finger(pg, ("up", x, ds(pg)[r_])); pause(pg, 400); ok("lifting: it stays there; the strip is as before, no list", top(pg) == pos and there(pg, w_) and tip(pg) == "" and not up(pg) and [round(v) for v in ds(pg)] == [round(v) for v in rest])
        to(pg, 1237); was = top(pg); finger(pg, ("down", x, rest[u]), ("move", x, rest[r_])); pause(pg, 150); ok("(moved)", top(pg) != was); finger(pg, ("move", x - 80, rest[r_])); ok("a little to the side is still sliding", "Cancel" not in tip(pg)); finger(pg, ("move", x - 130, rest[r_])); pause(pg, 150); ok("away from the strip: the label says what lifting does", tip(pg) == "Cancel\nLift: back to where you were"); q = box(pg, "#turnTip"); ok("…beside the finger there, too", q[2] <= x - 130 - 36 or q[3] <= rest[r_] - 10); shot(pg, f"{name}-cancel")
        finger(pg, ("move", x, rest[r_])); pause(pg, 100); ok("…back on it: sliding again", top(pg) != was and "Cancel" not in tip(pg)); finger(pg, ("move", x - 130, rest[r_]), ("up", x - 130, rest[r_])); pause(pg, 200); ok("lifted out there: exactly where it was", top(pg) == was and tip(pg) == "" and not up(pg))
        finger(pg, ("down", x, rest[u]), ("move", x, rest[r_]), ("cancel", x, rest[r_])); pause(pg, 200); ok("the system takes the finger: back, too", top(pg) == was); finger(pg, ("down", x, rest[u]), ("move", x, rest[r_])); pos = top(pg); finger(pg, ("down", x, rest[1]), ("move", x, rest[1]), ("up", x, rest[1]), id=2); ok("a second finger changes nothing", top(pg) == pos and tip(pg) != ""); finger(pg, ("up", x - 200, rest[r_])); pause(pg, 150)
        to(pg, 10**6); end = top(pg); finger(pg, ("down", x, rest[u]), ("move", x, rest[u + 1])); pg.ws.send(json.dumps({"t": "events", "evs": [F.ev("assistant", 9100 + len(pages), 0, text="And more. " * 90)]})); pause(pg, 200); finger(pg, ("up", x - 200, rest[u])); pause(pg, 200); ok("cancelled at the end of the conversation: at its end, also when that has moved", top(pg) > end and pg.evaluate("(() => { const c = document.querySelector('#chat'); return c.scrollHeight - c.scrollTop - c.clientHeight < 2 })()"))

    print("the other way round"); V = at(820, 1180)
    for name, pg, lo, hi in (("phone, landscape", L, 59, 844 - 59), ("tablet, portrait", V, 0, 820)):
        n, c, rest = box(pg, "#turnNav"), box(pg, "#chat"), ds(pg); ok(f"{name}: the strip at the right edge, all dots inside the conversation", n[2] == hi and n[2] - n[0] == 44 and rest[0] > c[1] and rest[-1] < c[3]); to(pg, 1500); was = top(pg); x = hi - 12; i = kinds(pg).index("user", 6)
        finger(pg, ("down", x, rest[1]), ("move", x, rest[i])); pause(pg, 120); finger(pg, ("move", x, ds(pg)[i])); pause(pg, 120); q = box(pg, "#turnTip"); ok("…sliding: the conversation follows, the label is beside the finger and on the screen", there(pg, num(tip(pg))) and top(pg) != was and q[2] <= x - 36 and q[0] >= lo and q[1] >= c[1] and q[3] <= c[3]); shot(pg, f"{name.replace(', ', '-')}-slide")
        finger(pg, ("up", x - 200, rest[i])); pause(pg, 200); ok("…cancelled: exactly where it was", top(pg) == was); tap(pg, hi - 10); d_, bd, xb = box(pg, "#turnList"), box(pg, "#tlBody"), box(pg, "#tlX"); ok("…the list: inside the screen, room for rows, room outside to tap, ✕ in reach", up(pg) and d_[0] >= lo and d_[2] <= hi and d_[1] >= 30 and abs(d_[3] - pg.viewport_size["height"]) < 1 and bd[3] - bd[1] > 200 and xb[2] - xb[0] >= 44 and xb[3] - xb[1] >= 44); shot(pg, f"{name.replace(', ', '-')}-list"); pg.locator("#tlX").tap(); pause(pg, 400); ok("…and closed", clean(pg) and top(pg) == was)

    print("earlier messages, by sliding"); E = at(1180, 820); E.late = .25; x, rest = box(E, "#turnNav")[2] - 12, ds(E); to(E, 1400); was = away_(E, "[31]"); n = len(E.query_selector_all("#events > .user"))
    finger(E, ("down", x, rest[0] + 9), ("move", x, rest[0])); pause(E, 150); ok("the top one says so, the conversation stays", tip(E).startswith("Earlier messages") and kinds(E)[0] == "more" and abs(away_(E, "[31]") - was) < 1); q = box(E, "#turnTip"); ok("the label of the topmost one is beside the finger, too, and inside the conversation", q[2] <= x - 36 and q[1] >= box(E, "#chat")[1]); finger(E, ("up", x, rest[0])); pause(E, 500); early = away_(E, "[31]"); pause(E, 3200)
    ok("lifting loads more; what was being read has not moved, nor when the long reports above are filled in", len(E.query_selector_all("#events > .user")) > n and E.locator("#events .rblock").count() > 6 and abs(early - was) < 2 and abs(away_(E, "[31]") - was) < 2); ok("…more dots", len(ds(E)) > len(rest))

    print("a tap: the contents"); wanted = lambda pg: pg.evaluate("[...document.querySelectorAll('#events > :is(.user, .report)')].map((e) => /\\[r?\\d+\\]/.exec(e.textContent)[0])"); rows = lambda pg: pg.evaluate("[...document.querySelectorAll('.tlRow')].map((e) => /\\[r?\\d+\\]/.exec(e.textContent)[0])"); on = lambda pg: pg.evaluate("[...document.querySelectorAll('.tlRow.on')].map((e) => /\\[r?\\d+\\]/.exec(e.textContent)[0])")
    for name, pg in (("phone", P), ("tablet", T)):
        ids = wanted(pg); pg.evaluate("(w) => { const c = document.querySelector('#chat'), e = [...document.querySelectorAll('#events > .user')].find((x) => x.textContent.includes(w)); c.scrollTop += e.getBoundingClientRect().top - c.getBoundingClientRect().top + 90 }", "[33]"); pause(pg, 120); was = top(pg); pg.focus("#input"); pg.h0 = pg.evaluate("location.href"); tap(pg)
        ok(f"{name}: it opens, the conversation does not move, one entry in the history", up(pg) and top(pg) == was and pg.evaluate("history.state") == {"turns": True} and pg.evaluate("history.length") == pg.n0 + 1 and pg.evaluate("location.href") == pg.h0); ok("…the message box has lost the focus", pg.evaluate("document.activeElement?.id") != "input")
        ok("every message and every report, in their order", rows(pg) == ids and len(ids) > 14); ok("whose and when", pg.evaluate("[...document.querySelectorAll('.tlRow')].every((e) => e.classList.contains('report') ? /^(webhooks|tests|load-test) · .*\\d\\d:\\d\\d$/.test(e.firstChild.textContent) : /^you · .*\\d\\d:\\d\\d$/.test(e.firstChild.textContent))"))
        o, bd = box(pg, ".tlRow.on"), box(pg, "#tlBody"); ok("the one in view is marked, and in sight", on(pg) in (["[33]"], ["[r33]"]) and bd[1] <= o[1] and o[3] <= bd[3]); d_ = box(pg, "#turnList"); ok("…from the bottom, inside the screen; rows for a finger, two lines at most", abs(d_[3] - pg.viewport_size["height"]) < 1 and d_[0] >= 0 and d_[1] > 100 and pg.evaluate("[...document.querySelectorAll('.tlRow')].every((e) => e.offsetHeight >= 44 && e.lastChild.offsetHeight <= 2 * parseFloat(getComputedStyle(e.lastChild).lineHeight) + 1)")); shot(pg, f"{name}-list")
        pg.keyboard.press("Escape"); pause(pg, 400); to(pg, 10**6); tap(pg); o, bd = box(pg, ".tlRow.on"), box(pg, "#tlBody"); ok("at the end of the conversation the last one is marked, and the list is scrolled to it", on(pg) == ids[-1:] and pg.evaluate("document.querySelector('#tlBody').scrollTop") > 100 and bd[1] <= o[1] and o[3] <= bd[3] + 1)
        pg.locator(".tlRow", has_text="[30]").tap(); pause(pg, 400); ok("a row: closed, and its message is there", there(pg, "[30]") and clean(pg)); tap(pg); ok("…opened again, that row is the marked one", on(pg) == ["[30]"]); pg.locator(".tlRow", has_text="[r30]").tap(); pause(pg, 400); ok("…a report, too", there(pg, "[r30]") and clean(pg))
        def swipe(pg, q, dy): pg.evaluate("""([q, dy]) => { const el = document.querySelector(q), r = el.getBoundingClientRect(), x = r.left + 60, y = r.top + 10; for (const [k, d] of [['start', 0], ['move', dy / 2], ['move', dy], ['end', dy]]) { const e = new Event('touch' + k, { bubbles: true, cancelable: true }), p = [{ clientX: x, clientY: y + d }]; Object.defineProperty(e, 'touches', { value: k === 'end' ? [] : p }); Object.defineProperty(e, 'changedTouches', { value: p }); el.dispatchEvent(e) } }""", [q, dy]); pause(pg, 400)
        for way, do in (("✕", lambda: pg.locator("#tlX").tap()), ("a tap outside", lambda: pg.touchscreen.tap(pg.viewport_size["width"] / 2, 40)), ("a swipe down", lambda: swipe(pg, "#tlHead", 140)), ("Esc", lambda: pg.keyboard.press("Escape")), ("the system's back", lambda: pg.evaluate("history.back()"))):
            to(pg, 1111); was = top(pg); tap(pg); opened = up(pg); do(); pause(pg, 400); ok(f"closed by {way}; scrolled as before, no entry left, the box without focus", opened and clean(pg) and top(pg) == was and pg.evaluate("document.activeElement?.id") != "input")
        tap(pg); swipe(pg, "#tlHead", 30); ok("a short pull is no swipe", up(pg) and pg.evaluate("document.querySelector('#turnList').style.transform") == ""); pg.evaluate("document.querySelector('#tlBody').scrollTop = 200"); swipe(pg, "#tlBody", 140); ok("…nor is scrolling the list", up(pg)); pg.keyboard.press("j"); pg.keyboard.press("Meta+k"); pause(pg, 100); ok("no key reaches the page below", not pg.evaluate("document.querySelector('#findDlg').open")); pg.keyboard.press("Escape"); pause(pg, 400)
        pg.evaluate("history.forward()"); pause(pg, 500); ok("Forward onto the entry of a closed list: nothing, and it is left again", clean(pg)); pg.evaluate("history.back()"); pause(pg, 600); ok("one Back leaves the conversation, as always", pg.evaluate("location.hash") == "#/usage"); pg.evaluate("history.forward()"); pause(pg, 1200)
    tap(T); T.evaluate("location.hash = '#/usage'"); pause(T, 600); ok("the page goes elsewhere: the list is gone", not up(T)); T.evaluate("history.back()"); pause(T, 1200); T.n0 = T.evaluate("history.length"); ok("…and Back leads to the conversation itself", clean(T)); tap(T); T.reload(); pause(T, 1800); ok("loaded anew with the list open: no dead entry", clean(T))

    print("earlier messages, in the list"); G = at(1180, 820); G.late = .25; to(G, 1400); was = away_(G, "[31]"); tap(G); G.evaluate("document.querySelector('#tlBody').scrollTop = 0"); y = box(G, ".tlRow")[1]; ok("the button says that it loads", G.evaluate("(() => { document.querySelector('#tlMore').click(); const b = document.querySelector('#tlMore'); return [b.textContent, b.disabled] })()") == ["loading…", True]); pause(G, 3600); ids = wanted(G)
    ok("more rows, the list stays open and where it was, the conversation too", up(G) and rows(G) == ids and "[8]" in ids and G.locator("#tlMore").count() == 0 and abs(G.evaluate("[...document.querySelectorAll('.tlRow')].find((e) => e.textContent.includes('[28]')).getBoundingClientRect().top") - y) < 2 and abs(away_(G, "[31]") - was) < 2); G.locator(".tlRow", has_text="[10]").tap(); pause(G, 400); ok("…an early one is found", there(G, "[10]") and clean(G)); ok("more rows than dots: the list has all of them", len(ids) > len(ds(G)) - 1)

    print("what is beside and above it"); to(P, 900); r = box(P, "#turnNav"); y = (r[1] + r[3]) / 2; P.evaluate("([x, y]) => { const b = document.createElement('button'); b.id = 'probe'; b.style.cssText = `position:fixed;left:${x}px;top:${y - 20}px;width:60px;height:40px`; b.onclick = () => { window.probed = (window.probed || 0) + 1 }; document.querySelector('#events').append(b) }", [r[2] - 60, y]); tap(P, r[2] - 38, y); ok("a button under the added part of the strip is still that button's", P.evaluate("window.probed") == 1 and not up(P)); tap(P, r[2] - 10, y); ok("…on the dots it is the strip", P.evaluate("window.probed") == 1 and up(P)); P.keyboard.press("Escape"); pause(P, 400); P.evaluate("document.querySelector('#probe').remove()")
    P.ws.send(json.dumps({"t": "menu", "menu": F.signed(F.MENU)})); pause(P, 500); n, q, c = box(P, "#turnNav"), box(P, "#promptCard"), box(P, "#chat"); ok("a question card: the strip stays in what is left of the conversation", q[3] - q[1] > 100 and n[3] <= q[1] and abs(n[1] + n[3] - c[1] - c[3]) < 2); P.evaluate("document.querySelector('#input').style.height = '170px'"); pause(P, 120); n, k = box(P, "#turnNav"), box(P, "#chat"); ok("…so it does when only the message box grows", k[3] < c[3] - 60 and abs(n[1] + n[3] - k[1] - k[3]) < 2); P.evaluate("document.querySelector('#input').style.height = ''")
    Z = at(1180, 820, tab="pj"); n, c, q = box(Z, "#turnNav"), box(Z, "#chat"), box(Z, "#peer"); ok("a thread beside it: the strip is at the conversation's edge, not on the thread", q[2] - q[0] > 200 and n[2] == c[2] <= q[0] + 1); tap(Z); ok("…a tap opens the list", up(Z)); Z.keyboard.press("Escape"); pause(Z, 400)
    Z.evaluate("document.querySelector('#viewer').showModal()"); n = box(Z, "#turnNav"); ok("the viewer covers the strip", not hit(Z, n[2] - 10, (n[1] + n[3]) / 2)); Z.evaluate("document.querySelector('#viewer').close()"); pause(Z, 300)
    to(Z, 1000); d = ds(Z); finger(Z, ("move", n[2] - 10, d[4]), kind="mouse"); pause(Z, 80); ok("a trackpad on the tablet: pointing shows the small label", tip(Z) != "" and "touch" not in (Z.get_attribute("#turnTip", "class") or "") and top(Z) == 1000); w_ = num(tip(Z)); finger(Z, ("down", n[2] - 10, d[4]), ("up", n[2] - 10, d[4]), kind="mouse"); pause(Z, 150); ok("…a click goes there", there(Z, w_) and not up(Z))

    print("Soft, Chinese"); C = at(look_="soft", lang="zh"); x, d = box(C, "#turnNav")[2] - 12, ds(C); to(C, 1200); u = kinds(C).index("user", 5); finger(C, ("down", x, d[u])); pause(C, 200); ok("the label", tip(C).startswith("你 · ")); finger(C, ("move", x, d[kinds(C).index("compact")])); pause(C, 100); finger(C, ("move", x, ds(C)[kinds(C).index("compact")])); ok("a compaction", tip(C).startswith("已压缩 · ")); finger(C, ("move", x - 150, d[u])); ok("cancel", tip(C) == "取消\n松手：回到原来的位置"); finger(C, ("up", x - 150, d[u])); pause(C, 200)
    tap(C); ok("the list", C.inner_text("#tlName") == "这个对话里" and C.inner_text("#tlMore") == "更早的消息" and C.locator(".tlRow small").first.inner_text().startswith("你 · ")); shot(C, "phone-list-soft-zh"); return pages

PARTS = {"traces": traces, "dash": dash, "look": look, "threads": threads, "desktop": desktop, "reviewed": reviewed, "leaving": leaving, "conversation": conversation, "phone": phone, "voice": voice, "dictate": dictate, "memory": memory, "newproject": newproject, "newcases": newcases, "stale": stale, "dialogs": dialogs, "closed": closed, "seen": seen, "needs": needs_you, "viewer": viewer, "shelf": shelf, "dots": dots}
def main():
    if len(sys.argv) < 2:                                        # all parts at once, each with its own server and browser
        runs = [subprocess.Popen([sys.executable, __file__, part], env={**os.environ, "QD_DEMO_PORT": str(S.PORT + i)}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) for i, part in enumerate(PARTS)]
        out = [r.communicate()[0] for r in runs]; print("".join(out)); bad = [part for part, r in zip(PARTS, runs) if r.returncode]
        print(f"FAILED in: {', '.join(bad)}" if bad else "all passed"); sys.exit(bool(bad))
    srv = S.start_server()
    try:
        with sync_playwright() as p:
            # "due to access control checks" is how WebKit words a request cut off by a reload
            b = p.webkit.launch(); pages = PARTS[sys.argv[1]](b); errs = [e for pg in pages for e in pg.errs if "due to access control checks" not in e]; ok(f"no page errors {errs or ''}", not errs)
            for pg in pages: pg.unroute_all(behavior="ignoreErrors")
            b.close()
    finally: srv.kill()
    sys.exit(bool(failed))

if __name__ == "__main__": main()
