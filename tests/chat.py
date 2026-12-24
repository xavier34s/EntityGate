"""Browser test of the chat. Needs `npm run site`, Playwright and Chrome. Model answers are simulated; the last case asks the real OpenRouter with a wrong key."""
import json
from playwright.sync_api import sync_playwright
seen = []
def fake(route):
    q = route.request; body = json.loads(q.post_data or "{}"); seen.append((q.headers.get("authorization"), body))
    route.fulfill(status=200, headers={"access-control-allow-origin": "*"}, content_type="application/json", body=json.dumps({"choices": [{"message": {"content": "<img src=x onerror=alert(1)> hi"}}], "usage": {"prompt_tokens": 10, "completion_tokens": 20}}))
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome"); pg = b.new_page(viewport={"width": 1280, "height": 900}); pg.set_default_timeout(8000); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto("http://127.0.0.1:8095/", wait_until="networkidle"); last = lambda: pg.locator("#chat-log .msg").last.inner_text()
    def ask(t, n):
        pg.fill("#chat-prompt", t); pg.click("#chat-send"); pg.wait_for_selector("#chat-send:not([disabled])"); return last()
    assert "key first" in ask("hi", 1)
    pg.route("https://openrouter.ai/**", fake); pg.fill("#chat-key", "sk-or-test")
    a = ask("hello", 2); assert "<img" in a and "30 tokens" in a, a
    pg.select_option("#chat-model", index=0); ask("again", 3)
    assert seen[0][0] == "Bearer sk-or-test" and len(seen[1][1]["messages"]) == 3 and seen[0][1]["model"] != seen[1][1]["model"]
    left = pg.inner_text("#chat-left"); pg.locator("#chat").screenshot(path=".frames/chat.png")
    pg.fill("#chat-max", "900000000"); assert "more than your budget" in ask("big", 4); assert pg.inner_text("#chat-left") == left
    pg.fill("#chat-max", "50"); pg.unroute("https://openrouter.ai/**")
    a = ask("hi", 5); assert "did not accept this key" in a, a; assert pg.inner_text("#chat-left") == left
    assert "sk-or-test" not in pg.evaluate("JSON.stringify([localStorage, sessionStorage]) + document.documentElement.outerHTML")
    pg.set_viewport_size({"width": 390, "height": 844}); assert pg.evaluate("document.documentElement.scrollWidth") <= 390
    pg.locator("#chat").screenshot(path=".frames/chat-m.png"); assert not errors, errors; print("chat ok:", left); b.close()
