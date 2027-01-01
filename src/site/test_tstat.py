"""Decode tab thermostats (same photo buttons and model box as rating plates): opens, a typed model opens its card with installer/test-mode steps first, a series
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
        pg.goto(f'http://127.0.0.1:{PORT}/index.html'); pg.wait_for_selector('#dec-model')
        pg.wait_for_function('() => window.HVACTstat')
        check('no separate thermostat toggle', pg.locator('#dec-tstat').count() == 0)
        check('thermostat area hidden at start', pg.is_hidden('#tstat-host'))
        n = pg.evaluate('() => HVACTstat.load().then(d => d.list.length)')
        check('data loaded (100+ series)', n >= 100)
        # a thermostat model typed in the Decode model box opens its card
        pg.fill('#dec-model', 'TH8320U1008'); pg.wait_for_timeout(600)
        check('typed thermostat model shows card', pg.is_visible('#tstat-host'))
        t = pg.inner_text('#tstat-host')
        check('card has VisionPRO + installer steps', 'VisionPRO' in t and 'Installer setup' in t)
        check('first mode expanded with steps', pg.evaluate("() => { const d = document.querySelector('#tstat-host details'); return !!d && d.open && d.querySelectorAll('li').length > 0 }"))
        check('manuals listed', 'Manuals' in t)
        # a rating-plate model does not
        pg.fill('#dec-model', '24ACC636A003'); pg.wait_for_timeout(600)
        check('plate model hides thermostat card', pg.is_hidden('#tstat-host'))
        # MHK2 PIN
        pg.fill('#dec-model', 'MHK2'); pg.wait_for_timeout(600)
        check('MHK2 card has PIN box', pg.is_visible('#ts-dc') and '1234' in pg.inner_text('.ts-pass'))
        pg.fill('#ts-dc', '1632'); pg.wait_for_timeout(200)
        check('PIN = date code + 1234', '2866' in pg.inner_text('#ts-pin'))
        check('PIN written into the steps', '2866' in pg.inner_text('#tstat-host details[open]'))
        pg.fill('#dec-model', 'TH8321R'); pg.wait_for_timeout(600)
        pg.fill('#ts-dc', '1945'); pg.wait_for_timeout(200)
        check('RedLINK PIN = date code', '1945' in pg.inner_text('#ts-pin'))
        # what a photo's text decides (made-up text)
        top = pg.evaluate("() => (HVACTstat.fromScan('Heat to\\n74\\nSystem Status\\nHolding Permanently\\nPermanent Hold\\nFan Mode\\nSystem Mode\\nMenu', '') || {cands: []}).cands.slice(0,2).map(x => x.t.series).join('|')")
        check('wall-photo words pick Trane XL family', 'XL8' in top)
        fm = pg.evaluate("() => { const f = HVACTstat.fromScan('MODEL MHK2\\nDATE CODE 2227', ''); return f && [f.byModel, f.date && f.date.code, f.cands[0].t.id] }")
        check('back label: model + date code', fm and fm[0] and fm[1] == '2227' and 'mhk2' in fm[2])
        plate = pg.evaluate("() => HVACTstat.fromScan('MODEL NO 24ACC636A003\\nSERIAL NO 0512E12345\\nFAN MOTOR 1/4 HP\\nHEAT COOL\\nVOLTS 208/230', '24ACC636A003')")
        check('plate text is not a thermostat', plate is None)
        dc = pg.evaluate("() => [HVACTstat.dateCodeIn('MHK2\\nDATE CODE 2227'), HVACTstat.dateCodeIn('MODEL MHK2\\n2318\\nMade in Mexico'), HVACTstat.dateCodeIn('24 VAC 60 Hz TH8320U1008'), HVACTstat.dateCodeIn('24VDC 9999')]")
        check('date code read with label', dc[0] and dc[0]['code'] == '2227' and dc[0]['sure'])
        check('lone date code read, flagged', dc[1] and dc[1]['code'] == '2318' and not dc[1]['sure'])
        check('no date code from model/voltage', dc[2] is None and dc[3] is None)
        dc2 = pg.evaluate("() => [HVACTstat.dateCodeIn('MHK2\\nD/C 2227'), HVACTstat.dateCodeIn('RESIDEO\\nMHK2\\n2227A\\n24 VAC'), HVACTstat.dateCodeIn('MHK2\\n1905\\n2227')]")
        check('D/C and trailing-letter date codes', dc2[0]['code'] == '2227' and dc2[1]['code'] == '2227')
        check('several candidates offered', dc2[2]['code'] in ('1905', '2227') and len(dc2[2]['alts']) == 1)
        mini = pg.evaluate("() => HVACTstat.fromScan('MITSUBISHI ELECTRIC\\nMODEL MSZGL09NA\\nSERIAL 12A00345', 'MSZGL09NA')")
        check('mini-split plate is not a thermostat', mini is None)
        # no-words list
        pg.click('#dec-clear'); pg.click('#dec-tsnw'); pg.wait_for_timeout(500)
        check('no-words list shows Nest', 'Nest' in pg.inner_text('#tstat-host'))
        pg.click('#dec-tsnw'); pg.wait_for_timeout(200)
        check('no-words list closes', pg.is_hidden('#tstat-host'))
        check('no page errors', not errs)
        b.close()
finally:
    srv.terminate()
print(f'{ok}/{ok + fails} checks passed')
sys.exit(1 if fails else 0)
