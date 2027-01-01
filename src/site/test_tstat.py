"""Decode tab Thermostat panel: opens, a typed model opens its card with installer/test-mode steps first, a series
name lists candidates, screen words read from a wall photo pick the right family (identify on text), "No words on
it?" lists look-alike entries, panel stays open after switching tabs."""
import subprocess, sys, time, os
from playwright.sync_api import sync_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'dist', 'site')
PORT = 8872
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
        pg.goto(f'http://127.0.0.1:{PORT}/index.html'); pg.wait_for_selector('#dec-tstat')
        check('panel hidden at start', pg.is_hidden('#tstat-host'))
        pg.click('#dec-tstat'); pg.wait_for_selector('#ts-q')
        check('panel opens', pg.is_visible('#ts-q'))
        pg.wait_for_function('() => window.HVACTstat')
        n = pg.evaluate('() => HVACTstat.load().then(d => d.list.length)')
        check('data loaded (100+ series)', n >= 100)
        pg.fill('#ts-q', 'TH8320U1008'); pg.wait_for_timeout(500)
        t = pg.inner_text('#ts-res')
        check('typed model opens card', 'VisionPRO' in t and 'Installer setup' in t)
        check('first mode expanded with steps', pg.evaluate("() => { const d = document.querySelector('#ts-res details'); return !!d && d.open && d.querySelectorAll('li').length > 0 }"))
        check('manuals listed', 'Manuals' in t)
        pg.fill('#ts-q', 'XL824'); pg.wait_for_timeout(500)
        check('series name finds Trane XL824', 'XL824' in pg.inner_text('#ts-res'))
        top = pg.evaluate("() => HVACTstat.identify('Heat to\\n74\\nSystem Status\\nHolding Permanently\\nPermanent Hold\\nFan Mode\\nSystem Mode\\nMenu').slice(0,2).map(x => x.t.series).join('|')")
        check('screen words pick Trane XL family', 'XL8' in top)
        top2 = pg.evaluate("() => HVACTstat.identify('Honeywell\\nHeat\\nFan Auto\\nMode\\nMenu\\nFan\\nProSeries').slice(0,2).map(x => x.t.series).join('|')")
        check('ProSeries picks T-series', 'T6 Pro' in top2 or 'T4 Pro' in top2)
        # installer PIN from the date code (made-up codes)
        pg.fill('#ts-q', 'MHK2'); pg.wait_for_timeout(500)
        check('MHK2 card has PIN box', pg.is_visible('#ts-dc') and '1234' in pg.inner_text('.ts-pass'))
        pg.fill('#ts-dc', '1632'); pg.wait_for_timeout(200)
        check('PIN = date code + 1234', '2866' in pg.inner_text('#ts-pin'))
        check('PIN written into the steps', '2866' in pg.inner_text('#ts-res details[open]'))
        pg.fill('#ts-q', 'TH8321R'); pg.wait_for_timeout(500)
        pg.fill('#ts-dc', '1945'); pg.wait_for_timeout(200)
        check('RedLINK PIN = date code', '1945' in pg.inner_text('#ts-pin') and '3179' not in pg.inner_text('#ts-pin'))
        dc = pg.evaluate("() => [HVACTstat.dateCodeIn('MHK2\\nDATE CODE 2227'), HVACTstat.dateCodeIn('MODEL MHK2\\n2318\\nMade in Mexico'), HVACTstat.dateCodeIn('24 VAC 60 Hz TH8320U1008'), HVACTstat.dateCodeIn('24VDC 9999')]")
        check('date code read with label', dc[0] and dc[0]['code'] == '2227' and dc[0]['sure'])
        check('lone date code read, flagged', dc[1] and dc[1]['code'] == '2318' and not dc[1]['sure'])
        check('no date code from model/voltage', dc[2] is None and dc[3] is None)
        pg.fill('#ts-q', ''); pg.click('#ts-noword'); pg.wait_for_timeout(300)
        check('no-words list shows Nest', 'Nest' in pg.inner_text('#ts-res'))
        pg.click('nav button[data-v="codes"]'); pg.wait_for_timeout(300); pg.click('nav button[data-v="decode"]'); pg.wait_for_timeout(500)
        check('panel stays open after tab switch', pg.is_visible('#ts-q'))
        check('no page errors', not errs)
        b.close()
finally:
    srv.terminate()
print(f'{ok}/{ok + fails} checks passed')
sys.exit(1 if fails else 0)
