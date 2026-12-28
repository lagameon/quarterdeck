#!/usr/bin/env python3
"""Clicks through the list and the selected row in WebKit with touch, at tablet and phone size, on fictional data.

    python3 scripts/demo/pagecheck.py [desktop|reviewed|phone]      (needs: bun, playwright for Python with WebKit, Pillow)

Every API call and live connection is answered from fixtures.py (see shots.py), so nothing real is read or touched; what
the page sends is recorded and compared. Exit code 0 = everything passed. Without a part all of them run at once,
about 40 seconds. QD_DEMO_PORT changes the first port.
"""
import copy, json, os, subprocess, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import shots as S, fixtures as F
from playwright.sync_api import sync_playwright

failed = 0
def ok(name, cond):
    global failed; failed += not cond; print("  ✓" if cond else "  ✗ FAILED:", name, flush=True)

server_marks = lambda: {"pinned": {}, "handled": {}, "later": {}}
def open_page(b, w, h, marks=None, lang="en"):
    """A page with a small stand-in for the server: marks are kept (share `marks` between two pages = two devices)."""
    st = S.home_state(); d = st["api"]["/api/sessions"] = copy.deepcopy(F.HOME); d["marks"] = m = marks or server_marks(); st["api"]["/api/land"] = {"diff": "--- a/x\n+++ b/x\n+hello"}; st["api"]["/api/ui"] = {"lang": lang}
    ctx, pg = S.page_for(b, w, h, 1, st, has_touch=True); pg.st, pg.errs, pg.posts, pg.asked = st, [], [], []
    def on_marks(route):
        pg.posts.append(("/api/marks", route.request.post_data_json))
        for it in route.request.post_data_json["items"]:
            if "handled" in it: m["handled"].pop(it["key"], None) if not it["handled"] else m["handled"].__setitem__(it["key"], int(time.time() * 1000) + 5000)
            if "later" in it: m["later"].pop(it["key"], None) if it["later"] is None else m["later"].__setitem__(it["key"], it["later"])
        route.fulfill(status=200, content_type="application/json", body=json.dumps(m))
    pg.route("**/api/marks", on_marks)
    pg.on("pageerror", lambda e: pg.errs.append(str(e))); pg.yes = False; pg.on("dialog", lambda x: (pg.asked.append(x.message), x.accept() if pg.yes else x.dismiss()))
    pg.on("request", lambda r: pg.posts.append((r.url.split(str(S.PORT))[1], r.post_data_json)) if r.method == "POST" and "prompt" not in r.url and "marks" not in r.url else None)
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
    A.keyboard.press("2"); pause(A, 150); ok("a digit answers; the row leaves and the next is selected", "5 need you" in head(A) and sel(A) == API); ok("nothing is sent yet", not sent(A, "/api/keys"))
    A.keyboard.press("z"); pause(A, 150); ok("Z: it is back", sel(A) == PAY and "6 need you" in head(A))
    D.keyboard.press("1"); t0 = time.time()                                               # left alone: goes out after the four seconds
    C.st["prompts"]["job:5e010002"] = {**F.ASK_SYN, "title": "Another question"}; C.keyboard.press("1"); C.keyboard.press("j"); pause(C, 500); ok("a question that changed meanwhile is not answered", not sent(C, "/api/keys")); ok("…and its row is back", "6 need you" in head(C))
    ta = B.locator(".dreply textarea"); ta.fill("Leave them out"); pause(B, 1600)
    ok("four seconds: not before", time.time() - t0 < 3.8 and not sent(D, "/api/keys"))
    pause(D, max(0, int((4.6 - (time.time() - t0)) * 1000))); ok("…but then", sent(D, "/api/keys") == [{"target": "job:a41c07e2", "data": "1"}]); ok("an answer taken back is never sent", not sent(A, "/api/keys"))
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
    D.goto(S.BASE + "/#/usage"); pause(D, 400); ok("the usage page", D.locator(".tile").count() > 5); D.click('[data-home="old"]'); pause(D, 500); ok("the old home page and sidebar", D.locator(".pjc").count() == 4 and D.locator("#sideList .si").count() > 5 and D.is_hidden("#listHead") and D.is_visible("#newBtn"))
    D.reload(); pause(D, 900); ok("…and after a reload", D.locator(".pjc").count() == 4); D.keyboard.press("e"); D.locator('[data-home="new"]').first.click(); pause(D, 400); ok("back to the new one", D.locator("#sideList .lr").count() > 10)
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
    ok("options in another order: not sent", not sent(B, "/api/keys")); ok("…the new question is shown, and said to be new", sel(B) == PAY and B.locator(".dopts button").first.inner_text().split("\n")[1] == "Raise to 5" and "not sent" in B.inner_text("#toasts"))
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
    swipe(RANKING, 140); ok("to the right: handled", "handled" in sent(P, "/api/marks")[-1]["items"][0] and "2 to review" in head(P)); swipe(REL, -140); ok("to the left: later", "later" in sent(P, "/api/marks")[-1]["items"][0]); ok("no sheet comes up by itself", P.is_hidden("#sheet"))
    ok("nothing sticks out sideways", P.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    row(P, IMPORT).tap(); pause(P, 300); P.locator("#sheet .dsec a.btn").tap(); pause(P, 500); ok("Open closes the sheet", P.is_hidden("#sheet") and P.is_visible("#session")); P.tap("#back"); pause(P, 400); ok("…also after coming back", P.is_hidden("#sheet") and P.is_visible("#sideList"))
    P.goto(S.BASE + "/#/usage"); pause(P, 400); ok("usage, with a way back", P.is_visible("#back") and P.is_hidden("#side")); P.tap("#back"); pause(P, 300); ok("…to the list", P.is_visible("#sideList"))
    row(Z, FORM).tap(); pause(Z, 300); txt = Z.inner_text("#listHead") + Z.inner_text("#sheet"); ok("Chinese", "6 件等你" in txt and "审查有问题" in txt and "看审查" in txt and "没验证的" in txt and "Merge" not in txt)
    return [P, Z]

PARTS = {"desktop": desktop, "reviewed": reviewed, "phone": phone}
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
