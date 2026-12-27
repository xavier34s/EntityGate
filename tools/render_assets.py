"""Render every picture in the README from the live site code. Needs Playwright, Chrome and Pillow.

    node tools/serve.mjs 8095      (in a second terminal)
    python tools/render_assets.py [banner flow price anatomy stills phone]

The parts do not depend on each other and render at the same time.
"""
import base64, io, subprocess, sys
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:8095"
PARTS = ["banner", "flow", "price", "anatomy", "stills", "phone"]
DOCS = Path(__file__).resolve().parents[1] / "docs"; OUT = DOCS / "readme"

def frame(pg, p):
    data = pg.evaluate("p => { draw(p); return document.querySelector('#c').toDataURL('image/png') }", p)
    return Image.open(io.BytesIO(base64.b64decode(data.split(",")[1]))).convert("RGB")

def animate(b, name, seconds, fps, quality):
    pg = b.new_page(); pg.on("pageerror", lambda e: sys.exit(f"{name}: {e}"))
    pg.goto(f"{URL}/readme/scene.html?s={name}", wait_until="networkidle"); pg.wait_for_function("window.ready")
    n = seconds * fps
    frames = [frame(pg, i / n) for i in range(n)]
    out = OUT / f"{name}.webp"
    frames[0].save(out, save_all=True, append_images=frames[1:], duration=1000 // fps, loop=0, quality=quality, method=4)
    print(name, n, "frames", out.stat().st_size // 1024, "KB")

def banner(b): animate(b, "banner", 6, 16, 38)
def flow(b): animate(b, "flow", 10, 16, 62)
def price(b): animate(b, "price", 10, 16, 60)
def anatomy(b): animate(b, "anatomy", 8, 14, 48)

def stills(b):
    pg = b.new_page()
    pg.goto(f"{URL}/readme/scene.html?s=banner", wait_until="networkidle"); pg.wait_for_function("window.ready")
    frame(pg, .3).resize((1200, 675), Image.LANCZOS).save(DOCS / "og.png")
    icon = pg.evaluate("""async () => { const { drawCoin } = await import('../seal.js'), index = await (await fetch('../index.json')).json();
        const c = document.createElement('canvas'); c.width = c.height = 1024; drawCoin(c.getContext('2d'), index, { x: 512, y: 512, size: 1000, p: .06, tilt: 0 }); return c.toDataURL() }""")
    im = Image.open(io.BytesIO(base64.b64decode(icon.split(",")[1])))
    im.save(DOCS / "coin.png")
    icon = pg.evaluate("""async () => { const { drawCoin } = await import('../seal.js'), index = await (await fetch('../index.json')).json();
        const c = document.createElement('canvas'); c.width = c.height = 192; drawCoin(c.getContext('2d'), index, { x: 96, y: 96, size: 190, p: .06, tilt: 0, only: 'token' }); return c.toDataURL() }""")
    pg = b.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=1.5)
    errors = watch(pg)
    pg.goto(URL + "/", wait_until="networkidle"); pg.wait_for_timeout(900)
    pg.screenshot(path=OUT / "site.png")
    pg.locator("#prices").screenshot(path=OUT / "prices.png")
    for i in range(5): pg.click(f"[data-step='{i}']"); pg.wait_for_timeout(400)
    assert "Caught" in pg.inner_text("#verdict"), pg.inner_text("#verdict")
    pg.locator("#pay").screenshot(path=OUT / "payment.png")
    pg.fill("#find", "no such model"); assert "No model matches" in pg.inner_text("#count")
    pg.fill("#find", "claude"); assert pg.locator(".dot").count() > 5
    pg.fill("#in", "0"); pg.fill("#out", "0")
    assert not errors, errors

def phone(b):
    pg = b.new_page(viewport={"width": 390, "height": 844}); errors = watch(pg)
    pg.goto(URL + "/", wait_until="networkidle"); pg.wait_for_timeout(700)
    assert pg.evaluate("document.documentElement.scrollWidth") <= 390, "phone layout scrolls sideways"
    (DOCS.parent / ".frames").mkdir(exist_ok=True)
    pg.screenshot(path=DOCS.parent / ".frames" / "mobile.png", clip={"x": 0, "y": 0, "width": 390, "height": 1700}, full_page=True)
    assert not errors, errors

def watch(pg):
    errors = []
    pg.on("console", lambda m: m.type == "error" and errors.append(m.text)); pg.on("pageerror", lambda e: errors.append(str(e)))
    return errors

parts = sys.argv[1:] or PARTS
if len(parts) > 1:
    jobs = [subprocess.Popen([sys.executable, __file__, x]) for x in parts]
    sys.exit(max(j.wait() for j in jobs))
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome")
    {"banner": banner, "flow": flow, "price": price, "anatomy": anatomy, "stills": stills, "phone": phone}[parts[0]](b)
    b.close()
