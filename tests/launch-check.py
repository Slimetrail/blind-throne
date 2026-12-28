import functools
import http.server
import os
import socketserver
import threading
import time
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


def main():
    httpd, port = start_server()
    url = f"http://127.0.0.1:{port}/index.html"
    console_errors = []
    page_errors = []
    http_errors = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path="/usr/bin/google-chrome")
            context = browser.new_context(
                viewport={"width": 412, "height": 915},
                device_scale_factor=2,
                has_touch=True,
                is_mobile=True,
            )
            page = context.new_page()
            page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "response",
                lambda resp: http_errors.append(f"{resp.status} {resp.url}") if resp.status >= 400 else None,
            )

            page.goto(url, wait_until="domcontentloaded")

            # Verify intro overlay is present on #000000 and flows straight to menu with NO tap gate
            intro_bg = page.evaluate(
                "getComputedStyle(document.getElementById('intro-overlay')).backgroundColor"
            )
            print("Intro overlay bg:", intro_bg)
            assert intro_bg == "rgb(0, 0, 0)", f"Expected #000000 intro bg, got {intro_bg}"

            # Wait up to 11s for intro to auto-finish into menu (zero taps!)
            page.wait_for_function(
                "document.getElementById('intro-overlay').classList.contains('hidden')",
                timeout=11000,
            )
            print("Intro flowed straight into menu with zero tap gate: OK")

            # Fill player name & take menu screenshot
            page.fill("#player-name-input", "Jeremy")
            page.wait_for_timeout(150)
            page.screenshot(path=os.path.join(SHOTS_DIR, "menu.png"))
            print("Saved shots/menu.png")

            # Start match -> animated shuffle -> setup modal -> auto-pick -> confirm
            page.click("#btn-play")
            page.wait_for_selector("#setup-modal:not(.hidden)", timeout=4000)
            page.click("#btn-setup-auto")
            page.click("#btn-setup-confirm")
            page.wait_for_selector("#setup-modal", state="hidden", timeout=3000)

            # Let bots take a couple turns if dealer wasn't 3, until table has active play
            page.wait_for_timeout(1600)
            page.screenshot(path=os.path.join(SHOTS_DIR, "table-midgame.png"))
            print("Saved shots/table-midgame.png")

            # Set up a live blind-flip turn for the human player, then tap the real face-down card!
            page.evaluate("""() => {
              const app = window.__btApp;
              app.clearTimers();
              const st = app.state;
              st.drawPile = [];
              st.currentPlayer = 0;
              st.pile = [
                { id: '5H', rank: 5, suit: 'H', isJoker: false },
                { id: '7D', rank: 7, suit: 'D', isJoker: false },
              ];
              st.players[0].hand = [];
              st.players[0].faceUp = [];
              st.players[0].faceDown = [
                { id: 'QS', rank: 12, suit: 'S', isJoker: false },
                { id: 'AD', rank: 14, suit: 'D', isJoker: false },
              ];
              // Seed one realistic hoarding moment for stats screen richness
              st.stats.pickups = [1, 2, 1, 2];
              st.stats.strategicPickups = [1, 0, 1, 1];
              st.stats.cardsPickedUp = [3, 6, 4, 5];
              st.stats.hoardingMoments.push({
                turn: 11,
                playerIndex: 3,
                playerName: st.players[3].name,
                pileSize: 2,
                highCardsGained: ['A♠'],
                heldPowerCount: 2,
                text: st.players[3].name + ' intentionally scooped 2 cards (gaining A♠) to hoard power',
              });
              app.renderTable();
            }""")
            page.wait_for_timeout(200)
            # Tap the glowing face-down card to trigger a REAL blind flip via UI click!
            page.click(".slot-card.face-down.blind-ready")
            page.wait_for_selector("#blind-banner:not(.hidden)", timeout=2000)
            page.wait_for_timeout(150)
            page.screenshot(path=os.path.join(SHOTS_DIR, "blind-flip.png"))
            print("Saved shots/blind-flip.png")

            # Finish the match on the final blind card to trigger the real Stats Screen!
            page.evaluate("""() => {
              const app = window.__btApp;
              app.clearTimers();
              app.state.currentPlayer = 0;
              app.renderTable();
            }""")
            page.click(".slot-card.face-down.blind-ready")
            page.wait_for_selector("#screen-stats.active", timeout=3000)
            page.wait_for_timeout(200)
            page.screenshot(path=os.path.join(SHOTS_DIR, "stats.png"))
            print("Saved shots/stats.png")

            browser.close()
    finally:
        httpd.shutdown()

    print(f"Console errors: {len(console_errors)}")
    for e in console_errors:
        print("  CONSOLE ERR:", e)
    print(f"Page errors: {len(page_errors)}")
    for e in page_errors:
        print("  PAGE ERR:", e)
    print(f"HTTP errors: {len(http_errors)}")
    for e in http_errors:
        print("  HTTP ERR:", e)

    assert len(console_errors) == 0, f"Console errors: {console_errors}"
    assert len(page_errors) == 0, f"Page errors: {page_errors}"
    assert len(http_errors) == 0, f"HTTP errors: {http_errors}"
    print("LAUNCH CHECK PASSED: 0 errors!")


if __name__ == "__main__":
    main()
