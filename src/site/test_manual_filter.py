"""Manuals tab equipment filter: Thermostats chip lists only thermostat documents, brand list follows the filter,
a brand with no documents of that type is cleared, All equipment goes back to the start text."""
import subprocess, sys, time, os
from playwright.sync_api import sync_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'dist', 'site')
PORT = 8871
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
ok = fails = 0
def check(name, cond):
    global ok, fails
    if cond: ok += 1
    else: fails += 1; print('FAIL', name)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
        pg = b.new_page(viewport={'width': 390, 'height': 844}, service_workers='block')
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(f'http://127.0.0.1:{PORT}/index.html'); pg.click('nav button[data-v="manuals"]')
        pg.wait_for_function("() => document.querySelectorAll('#man-brand option').length > 5", timeout=30000)
        check('equipment chips shown', pg.query_selector('button[data-mt="thermostat"]') is not None)
        pg.click('button[data-mt="thermostat"]'); pg.wait_for_timeout(500)
        txt = pg.inner_text('#view')
        check('thermostat documents listed', ' documents' in txt and 'Type a model number above (e.g.' not in txt)
        names = pg.eval_on_selector_all('#man-brand option', 'els => els.map(e => e.textContent)')
        check('brand list follows filter (no Generac)', not any('Generac' in n for n in names))
        check('thermostat brands present', any('Honeywell' in n for n in names) and any('ecobee' in n for n in names))
        heads = pg.eval_on_selector_all('#view h3', 'els => els.map(e => e.textContent)')
        check('no furnace groups under Thermostats', not any('furnace' in h.lower() for h in heads))
        pg.click('button[data-mt="furnace"]'); pg.wait_for_timeout(300)
        names2 = pg.eval_on_selector_all('#man-brand option', 'els => els.map(e => e.textContent)')
        check('furnace brand list differs', names2 != names)
        pg.click('button[data-mt=""]'); pg.wait_for_timeout(300)
        check('All equipment returns to start text', 'Type a model number above (e.g.' in pg.inner_text('#view'))
        check('no page errors', not errs)
        b.close()
finally:
    srv.terminate()
print(f'{ok}/{ok + fails} checks passed')
sys.exit(1 if fails else 0)
