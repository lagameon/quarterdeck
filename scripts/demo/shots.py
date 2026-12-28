#!/usr/bin/env python3
"""Regenerate the README screenshots and the demo GIF.

    python3 scripts/demo/shots.py            (needs: bun, playwright for Python + Chrome, Pillow)
    python3 scripts/demo/shots.py --home     only the pictures of the new home page (docs/img/home-new-*.png)

Starts a throw-away Quarterdeck on a spare port with an empty config, opens it in a headless browser and answers
EVERY API call and live connection from scripts/demo/fixtures.py — the pictures can never contain a real session.
Output: docs/img/*.png and docs/img/demo.gif.
"""
import json, os, subprocess, sys, tempfile, time, io
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image
sys.path.insert(0, str(Path(__file__).parent))
import fixtures as F

ROOT = Path(__file__).resolve().parents[2]; OUT = ROOT / "docs" / "img"; OUT.mkdir(parents=True, exist_ok=True)
PORT = 7790; BASE = f"http://127.0.0.1:{PORT}"

def start_server():
    conf = Path(tempfile.mkdtemp(prefix="qd-demo-"))
    (conf / "config.json").write_text(json.dumps({"owner": "demo@example.com", "port": PORT, "bindTailscale": False, "nodeId": "desk", "nodeLabel": "Desk"}))
    env = {**os.environ, "QUARTERDECK_CONFIG_DIR": str(conf), "QUARTERDECK_DATA_DIR": str(conf)}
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
        if path == "/api/prompt": body = {"menu": state["prompts"].get((route.request.post_data_json or {}).get("target")) if "prompts" in state else F.MENU if state.get("menu") else None}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    page.route("**/api/**", api)
    def tail(ws):
        chat = F.COORD_CHAT if "c0de0001" in ws.url else F.CHAT          # the coordinator's conversation; any other session shows the webhook fix
        ws.send(json.dumps({"t": "events", "evs": chat if not state.get("short") else chat[:1], "initial": True, "truncated": False}))
        if state.get("menu") and "c0de0001" not in ws.url: ws.send(json.dumps({"t": "menu", "menu": F.MENU}))
        state["tail"] = ws
        ws.on_message(lambda m: None)
    page.route_web_socket("**/ws/tail**", tail)
    def pty(ws):
        ws.send(json.dumps({"t": "hello", "cols": 80, "rows": 24})); ws.send(F.TERMINAL.encode())
        ws.on_message(lambda m: None)
    page.route_web_socket("**/ws/pty**", pty)

def page_for(browser, w, h, scale, state, **kw):
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=scale, service_workers="block", **kw)
    pg = ctx.new_page(); wire(pg, state); return ctx, pg

def home_shots(b):
    busy = {"api": {"/api/sessions": F.HOME, "/api/fleet": F.HOME_FLEET, "/api/stats": F.HOME_STATS}, "prompts": F.HOME_PROMPTS}
    quiet = {"api": {"/api/sessions": F.QUIET, "/api/fleet": F.QUIET_FLEET, "/api/stats": F.HOME_STATS}, "prompts": {}}
    errors, open_ = [], []
    def load(name, w, h, scale, state, view="", scroll=False):
        ctx, pg = page_for(b, w, h, scale, state, has_touch=w < 900); pg.on("pageerror", lambda e: errors.append(f"{name}: {e}"))
        pg.goto(f"{BASE}/#/{view}" if view else BASE); open_.append((name, ctx, pg, scroll))
    load("desktop-waiting", 1440, 900, 2, busy); load("desktop-waiting-2", 1440, 900, 2, busy, scroll=True); load("phone-waiting-2", 390, 844, 3, busy, scroll=True)      # the rest of the list: paused, reviewed, to merge
    load("desktop-quiet", 1440, 900, 2, quiet); load("desktop-usage", 1440, 900, 2, busy, "usage")
    for name, view in (("waiting", ""), ("projects", "projects"), ("all", "all"), ("usage", "usage")): load(f"phone-{name}", 390, 844, 3, busy, view)
    open_[-1][2].wait_for_timeout(2500)                          # all pages settle together: one wait, not seven
    for name, ctx, pg, scroll in open_:
        if scroll: pg.evaluate("document.querySelector('.wrow.paused').scrollIntoView()"); pg.wait_for_timeout(200)
        if not pg.evaluate("document.querySelector('#dash')?.innerText.trim().length > 40"): raise SystemExit(f"{name}: the page is empty (did `bun install` run in this checkout?)")
        pg.screenshot(path=str(OUT / f"home-new-{name}.png")); ctx.close()
    if errors: raise SystemExit("page errors:\n" + "\n".join(errors))

def main():
    srv = start_server()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(channel="chrome")
            if "--home" in sys.argv: home_shots(b); b.close(); return
            # 1. dashboard, desktop
            ctx, pg = page_for(b, 1440, 900, 2, {}); pg.goto(BASE); pg.wait_for_timeout(2500)
            pg.screenshot(path=str(OUT / "dashboard-desktop.png")); ctx.close()
            # 2. dashboard, phone
            ctx, pg = page_for(b, 390, 844, 3, {}); pg.goto(BASE); pg.wait_for_timeout(2500)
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
            ctx, pg = page_for(b, 390, 844, 3, {}); pg.goto(BASE); pg.wait_for_timeout(1800); pg.click("#newBtn"); pg.wait_for_timeout(1500)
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
            ws.send(json.dumps({"t": "menu", "menu": F.MENU})); pg.wait_for_timeout(500); shot(10)
            pg.locator(".pc-opt").first.click(); pg.wait_for_timeout(200); shot(3)
            ws.send(json.dumps({"t": "menu", "menu": None})); ws.send(json.dumps({"t": "events", "evs": [F.ev("assistant", 100, 0, text="Done: 3 attempts with backoff (1 s, 10 s, 60 s). Tests pass.")]})); pg.wait_for_timeout(500); shot(14)
            frames[0].save(OUT / "demo.gif", save_all=True, append_images=frames[1:], duration=110, loop=0, optimize=True)
            ctx.close(); b.close()
    finally:
        srv.kill()
    for f in sorted(OUT.iterdir()): print(f"{f.name:28s} {f.stat().st_size / 1024:7.0f} KB")

if __name__ == "__main__":
    main()
