import functools
import http.server
import os
import socketserver
import threading
from playwright.sync_api import sync_playwright

WEB_DIR = "/workspace/projects/blind-throne/web"
SHOTS_DIR = "/workspace/projects/blind-throne/shots"
os.makedirs(SHOTS_DIR, exist_ok=True)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=WEB_DIR)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


HUMAN_STEP = """() => {
  const vis = (el) => el && !el.disabled && el.offsetParent !== null;
  const play = document.getElementById('btn-play-cards');
  if (vis(play) && play.textContent.trim() !== 'Play Selected' && !play.disabled) { play.click(); return 'play-selected'; }
  const blind = document.querySelector('.slot-card.face-down.blind-ready:not([disabled])');
  if (blind) { blind.click(); return 'blind'; }
  const card = document.querySelector('.hand-card-btn:not([disabled]):not(.unplayable)') ||
               document.querySelector('.slot-card.face-up:not([disabled])');
  if (card) { card.click(); return 'select'; }
  const pick = document.getElementById('btn-pickup');
  if (vis(pick)) { pick.click(); return 'pickup'; }
  return 'wait';
}"""


def main():
    httpd, port = start_server()
    url = f"http://127.0.0.1:{port}/index.html"
    console_errors, page_errors, http_errors = [], [], []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path="/usr/bin/google-chrome")
            context = browser.new_context(viewport={"width": 412, "height": 915}, device_scale_factor=2, has_touch=True, is_mobile=True)
            page = context.new_page()
            page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on("response", lambda resp: http_errors.append(f"{resp.status} {resp.url}") if resp.status >= 400 else None)

            page.goto(url, wait_until="domcontentloaded")
            intro_bg = page.evaluate("getComputedStyle(document.getElementById('intro-overlay')).backgroundColor")
            print("Intro overlay bg:", intro_bg)
            assert intro_bg == "rgb(0, 0, 0)"
            page.wait_for_function("document.getElementById('intro-overlay').classList.contains('hidden')", timeout=11000)
            print("Intro flowed straight into menu with zero tap gate: OK")
            print("window.__btApp exposed in normal play:", page.evaluate("typeof window.__btApp !== 'undefined'"))
            assert page.evaluate("typeof window.__btApp === 'undefined'"), "__btApp must not be exposed"

            page.fill("#player-name-input", "Jeremy")
            page.wait_for_timeout(150)
            label = page.text_content("#menu-version-label")
            print("Menu version label:", label)
            page.screenshot(path=os.path.join(SHOTS_DIR, "menu.png"))
            print("Saved shots/menu.png")

            page.click("#btn-play")
            page.wait_for_selector("#setup-modal:not(.hidden)", timeout=4000)
            page.click("#btn-setup-auto")
            page.click("#btn-setup-confirm")
            page.wait_for_selector("#setup-modal", state="hidden", timeout=3000)
            page.wait_for_timeout(1600)
            page.screenshot(path=os.path.join(SHOTS_DIR, "table-midgame.png"))
            print("Saved shots/table-midgame.png")

            # Play a REAL game through the UI until it ends. Capture the first blind-flip banner.
            blind_shot = False
            stats_done = False
            for step in range(4000):
                if page.evaluate("document.getElementById('screen-stats').classList.contains('active')"):
                    stats_done = True
                    break
                if not blind_shot and page.evaluate("!document.getElementById('blind-banner').classList.contains('hidden')"):
                    page.screenshot(path=os.path.join(SHOTS_DIR, "blind-flip.png"))
                    blind_shot = True
                    print("Saved shots/blind-flip.png:", page.text_content("#blind-banner").strip().replace("\n", " "))
                page.evaluate(HUMAN_STEP)
                if not blind_shot:
                    page.wait_for_timeout(120)
                else:
                    page.wait_for_timeout(250)
            assert stats_done, "real game did not reach stats screen"
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(SHOTS_DIR, "stats.png"))
            print("Saved shots/stats.png (real game)")
            print("Stats header:", page.text_content("#stats-winner-title").strip(), "|", page.text_content("#stats-match-meta").strip())
            print("Hoarding:", " / ".join(t.strip() for t in page.locator("#stats-hoarding li").all_text_contents()))
            print("Outplays:", " / ".join(t.strip() for t in page.locator("#stats-outplays li").all_text_contents()))
            print("Blind flip banner captured:", blind_shot)
            browser.close()
    finally:
        httpd.shutdown()

    print(f"Console errors: {len(console_errors)}")
    for e in console_errors: print("  CONSOLE ERR:", e)
    print(f"Page errors: {len(page_errors)}")
    for e in page_errors: print("  PAGE ERR:", e)
    print(f"HTTP errors: {len(http_errors)}")
    for e in http_errors: print("  HTTP ERR:", e)
    assert not console_errors and not page_errors and not http_errors
    print("LAUNCH CHECK PASSED: 0 errors!")


if __name__ == "__main__":
    main()
