#!/usr/bin/env python3
"""Regenerate the README screenshots and the demo GIF.

    python3 scripts/demo/shots.py            (needs: bun, playwright for Python + Chrome, Pillow)
    python3 scripts/demo/shots.py --home DIR   only the list and the selected row, in every state, into DIR

Starts a throw-away Quarterdeck on a spare port with an empty config, opens it in a headless browser and answers
EVERY API call and live connection from scripts/demo/fixtures.py — the pictures can never contain a real session.
Output: docs/img/*.png and docs/img/demo.gif.
"""
import atexit, json, os, shutil, subprocess, sys, tempfile, time, io
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image
sys.path.insert(0, str(Path(__file__).parent))
import fixtures as F

ROOT = Path(__file__).resolve().parents[2]; OUT = ROOT / "docs" / "img"; OUT.mkdir(parents=True, exist_ok=True)
PORT = int(os.environ.get("QD_DEMO_PORT", "7790")); BASE = f"http://127.0.0.1:{PORT}"

def start_server():
    conf = Path(tempfile.mkdtemp(prefix="qd-demo-")); atexit.register(shutil.rmtree, conf, ignore_errors=True)      # this one folder, when the script ends
    (conf / "config.json").write_text(json.dumps({"owner": "demo@example.com", "port": PORT, "bindTailscale": False, "nodeId": "desk", "nodeLabel": "Desk"}))
    env = {**os.environ, "QUARTERDECK_CONFIG_DIR": str(conf), "QUARTERDECK_DATA_DIR": str(conf), "QUARTERDECK_BOX": str(conf / "box")}
    p = subprocess.Popen(["bun", "server.ts"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            import urllib.request; urllib.request.urlopen(BASE + "/manifest.webmanifest", timeout=1); return p
        except Exception: time.sleep(0.2)
    p.kill(); raise SystemExit("demo server did not start")

API = {"/api/sessions": F.SESSIONS, "/api/fleet": F.FLEET, "/api/stats": F.STATS, "/api/ui": {"lang": "en"}, "/api/plugins": [],
       "/api/changes": F.CHANGES, "/api/projects": F.PROJECTS, "/api/memory": F.MEMORY, "/api/prompt": {"menu": None}, "/api/push/key": {"publicKey": "", "devices": [], "telegram": False}}

def wire(page, state):
    def api(route):
        path = route.request.url.split("?")[0].split(str(PORT))[1]
        for pre in ("/n/laptop", "/n/gpu"):
            if path.startswith(pre): path = path[len(pre):]
        body = {**API, **state.get("api", {})}.get(path, {})                                  # anything not listed gets an empty answer, never real data
        if path == "/api/prompt": body = {"menu": state.get("read", F.signed)(state["prompts"].get((route.request.post_data_json or {}).get("target")) if "prompts" in state else F.MENU if state.get("menu") else None)}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    page.route("**/api/**", api)
    def tail(ws):
        chat = F.COORD_CHAT if "c0de0001" in ws.url else F.CHAT          # the coordinator's conversation; any other session shows the webhook fix
        if "chats" in state: chat = next((c for k, c in state["chats"].items() if k in ws.url), F.COORD_CHAT if "c0de0001" in ws.url else [])
        ws.send(json.dumps({"t": "events", "evs": chat if not state.get("short") else chat[:1], "initial": True, "truncated": False}))
        if state.get("shelf"): ws.send(json.dumps({"t": "shelf", "items": state["shelf"]}))
        if state.get("menu") and "c0de0001" not in ws.url: ws.send(json.dumps({"t": "menu", "menu": F.signed(F.MENU)}))
        state["tail"] = ws
        ws.on_message(lambda m: None)
    page.route_web_socket("**/ws/tail**", tail)
    def pty(ws):
        ws.send(json.dumps({"t": "hello", "cols": 80, "rows": 24})); ws.send(F.TERMINAL.encode())
        ws.on_message(lambda m: None)
    page.route_web_socket("**/ws/pty**", pty)

def page_for(browser, w, h, scale, state, **kw):
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=scale, service_workers="block", **kw)
    ctx.add_init_script("try { if (!localStorage.getItem('home')) localStorage.setItem('home', 'new') } catch (e) {}")   # the pictures and checks are of the new page, which is opt-in
    if F.SHIFT: ctx.add_init_script(f"{{ const D = Date; window.Date = class extends D {{ constructor(...a) {{ a.length ? super(...a) : super(D.now() + {F.SHIFT}) }} static now() {{ return D.now() + {F.SHIFT} }} }} }}")
    pg = ctx.new_page(); wire(pg, state); return ctx, pg

def home_state(quiet=False):
    d, f = (F.QUIET, F.QUIET_FLEET) if quiet else (F.HOME, F.HOME_FLEET)
    return {"api": {"/api/sessions": d, "/api/fleet": f, "/api/stats": F.HOME_STATS}, "prompts": {} if quiet else dict(F.HOME_PROMPTS), "chats": F.HOME_CHATS}

def home_shots(b, out):
    row = lambda key: lambda pg: pg.locator(f'#sideList [data-k="{key}"]').click()
    pay, bad = row("job:/a41c07e2"), row("th:/570123/checkout-form")
    plan = [("desktop-needs", True, False, pay), ("desktop-review", True, False, bad), ("desktop-quiet", True, True, None), ("desktop-by-project", True, False, lambda pg: (pay(pg), pg.keyboard.press("g"))),
            ("phone-list", False, False, None), ("phone-question", False, False, pay), ("phone-review", False, False, bad), ("phone-quiet", False, True, None)]
    errors, open_ = [], []
    for name, desk, quiet, act in plan:
        ctx, pg = page_for(b, 1440 if desk else 390, 900 if desk else 844, 2 if desk else 3, home_state(quiet), has_touch=not desk); pg.on("pageerror", lambda e, n=name: errors.append(f"{n}: {e}"))
        pg.goto(BASE); open_.append((name, ctx, pg, act))
    open_[-1][2].wait_for_timeout(1800)                          # all pages settle together: one wait, not eight
    for name, ctx, pg, act in open_:
        if not pg.locator("#sideList .lr").count(): raise SystemExit(f"{name}: the list is empty (did `bun install` run in this checkout?) {errors}")
        if act: act(pg)
    open_[-1][2].wait_for_timeout(1200)
    for name, ctx, pg, act in open_: pg.screenshot(path=str(out / f"{name}.png")); ctx.close()
    if errors: raise SystemExit("page errors:\n" + "\n".join(errors))

def main():
    srv = start_server()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(channel="chrome")
            if "--home" in sys.argv: out = Path(sys.argv[sys.argv.index("--home") + 1]); out.mkdir(parents=True, exist_ok=True); home_shots(b, out); b.close(); return
            # 1. the list with a question selected, desktop · 2. the list on a phone
            ctx, pg = page_for(b, 1440, 900, 2, home_state()); pg.goto(BASE); pg.wait_for_timeout(1800); pg.locator('#sideList [data-k="job:/a41c07e2"]').click(); pg.wait_for_timeout(1500)
            pg.screenshot(path=str(OUT / "dashboard-desktop.png")); ctx.close()
            ctx, pg = page_for(b, 390, 844, 3, home_state()); pg.goto(BASE); pg.wait_for_timeout(2500)
            pg.screenshot(path=str(OUT / "dashboard-phone.png")); ctx.close()
            # 3. chat with a question as buttons, phone
            st = {"menu": True}; ctx, pg = page_for(b, 390, 844, 3, st); pg.goto(BASE + "/#/job/a41c07e2"); pg.wait_for_timeout(1500)
            pg.click('#tabs .tab[data-tab=chat]'); pg.wait_for_timeout(1800)
            pg.screenshot(path=str(OUT / "chat-phone.png")); ctx.close()
            # 4. split view (chat beside the live terminal), desktop
            st = {"menu": True}; ctx, pg = page_for(b, 1440, 900, 2, st); pg.goto(BASE + "/#/job/a41c07e2"); pg.wait_for_timeout(1500)
            pg.click('#tabs .tab[data-tab=split]'); pg.wait_for_timeout(2500)
            pg.screenshot(path=str(OUT / "split-desktop.png"))
            # 5. changes
            pg.click('#tabs .tab[data-tab=changes]'); pg.wait_for_timeout(1200)
            pg.locator("details.file summary").first.click(); pg.wait_for_timeout(400)
            pg.screenshot(path=str(OUT / "changes-desktop.png")); ctx.close()
            # 6. new session: project picker + the memory the session will load, phone
            ctx, pg = page_for(b, 390, 844, 3, {}); pg.goto(BASE); pg.wait_for_timeout(1800); pg.click("#listHead [data-new]"); pg.wait_for_timeout(1500)
            pg.screenshot(path=str(OUT / "new-session-phone.png")); ctx.close()
            # 6b. a coordinated project: the coordinator with one of its threads beside it (desktop), and its conversation on a phone
            ctx, pg = page_for(b, 1440, 900, 2, {}); pg.goto(BASE); pg.wait_for_timeout(1500); pg.goto(BASE + "/#/job/c0de0001"); pg.wait_for_timeout(3000)
            pg.screenshot(path=str(OUT / "project-desktop.png")); ctx.close()
            ctx, pg = page_for(b, 390, 844, 3, {}); pg.goto(BASE); pg.wait_for_timeout(1500); pg.goto(BASE + "/#/job/c0de0001"); pg.wait_for_timeout(2500)
            pg.evaluate("document.getElementById('chat').scrollTop = 0"); pg.evaluate("document.querySelector('.ev.report')?.scrollIntoView({block: 'center'})"); pg.wait_for_timeout(400)
            pg.screenshot(path=str(OUT / "project-phone.png")); ctx.close()
            # 7. GIF: a reply being typed out in the chat, then a question answered with one tap
            st = {}; ctx, pg = page_for(b, 390, 780, 1, st); pg.goto(BASE + "/#/job/a41c07e2"); pg.wait_for_timeout(1500)
            pg.click('#tabs .tab[data-tab=chat]'); pg.wait_for_timeout(1500)
            frames = []; shot = lambda n=1: [frames.append(Image.open(io.BytesIO(pg.screenshot())).convert("RGB")) for _ in range(n)]
            shot(6); ws = st["tail"]; text = F.LIVE_TEXT
            for i in range(0, len(text) + 1, 14):
                ws.send(json.dumps({"t": "live", "text": text[:i]})); pg.wait_for_timeout(140); shot()
            ws.send(json.dumps({"t": "events", "evs": [F.ev("assistant", 99, 0, text=text)]})); pg.wait_for_timeout(300); shot(5)
            ws.send(json.dumps({"t": "menu", "menu": F.signed(F.MENU)})); pg.wait_for_timeout(500); shot(10)
            pg.locator(".pc-opt").first.click(); pg.wait_for_timeout(200); shot(3)
            ws.send(json.dumps({"t": "menu", "menu": None})); ws.send(json.dumps({"t": "events", "evs": [F.ev("assistant", 100, 0, text="Done: 3 attempts with backoff (1 s, 10 s, 60 s). Tests pass.")]})); pg.wait_for_timeout(500); shot(14)
            frames[0].save(OUT / "demo.gif", save_all=True, append_images=frames[1:], duration=110, loop=0, optimize=True)
            ctx.close(); b.close()
    finally:
        srv.kill()
    for f in sorted(OUT.iterdir()): print(f"{f.name:28s} {f.stat().st_size / 1024:7.0f} KB")

if __name__ == "__main__":
    main()
