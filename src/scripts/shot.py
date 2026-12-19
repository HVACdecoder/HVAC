import sys, asyncio
from playwright.async_api import async_playwright
async def main(root, out):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome")
        pg = await b.new_page(viewport={"width":390,"height":844}, device_scale_factor=1)
        errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
        import http.server, threading, functools
        h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=root)
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8765), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
        await pg.goto("http://127.0.0.1:8765/index.html"); await pg.wait_for_timeout(1500)
        await pg.screenshot(path=f"{out}-home.png")
        await pg.fill("#q", "33"); await pg.wait_for_timeout(400); await pg.screenshot(path=f"{out}-search.png")
        await pg.click(".row"); await pg.wait_for_timeout(300); await pg.screenshot(path=f"{out}-code.png", full_page=True)
        await pg.fill("#q",""); await pg.click("nav button[data-v=troubleshoot]"); await pg.wait_for_timeout(300)
        await pg.click(".row"); await pg.wait_for_timeout(300); await pg.click(".no"); await pg.wait_for_timeout(300); await pg.screenshot(path=f"{out}-tree.png")
        await pg.emulate_media(color_scheme="dark"); await pg.click("nav button[data-v=codes]"); await pg.wait_for_timeout(300); await pg.screenshot(path=f"{out}-dark.png")
        print("errors:", errs); srv.shutdown(); await b.close()
asyncio.run(main(sys.argv[1], sys.argv[2]))
