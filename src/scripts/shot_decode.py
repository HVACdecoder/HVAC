import sys, asyncio, http.server, threading, functools
from playwright.async_api import async_playwright
async def main(root):
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=root)
    h.log_message=lambda *a:None
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8766), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome")
        pg = await b.new_page(viewport={"width":390,"height":844})
        errs=[]; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type=="error" and errs.append(m.text))
        await pg.goto("http://127.0.0.1:8766/index.html#decode"); await pg.wait_for_timeout(1200)
        await pg.fill("#dec-serial","0512E12345"); await pg.wait_for_timeout(500)
        await pg.screenshot(path=f"{root}/d1.png", full_page=True)
        await pg.click("#dec-clear"); await pg.wait_for_timeout(200)
        await pg.set_input_files("#dec-file", f"{root}/plate.jpg")
        for i in range(60):
            await pg.wait_for_timeout(1000)
            t = await pg.inner_text("#dec-scan")
            if "Check the numbers" in t or "Couldn" in t: break
        print("scan status:", t[:200])
        await pg.screenshot(path=f"{root}/d2.png", full_page=True)
        print("errors:", errs); await b.close(); srv.shutdown()
asyncio.run(main(sys.argv[1]))
