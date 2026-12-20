#!/usr/bin/env python3
"""Decode tab shows "Wiring & board chart" links (app/unitinfo.js + app/wiring.json).

    python3 scripts/build_site.py && python3 site/test_wiring_ui.py
"""
import os, shutil, subprocess, tempfile, time, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8798
results = []


def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def decode(page, model):
    page.fill('#dec-model', model); page.press('#dec-model', 'Tab'); page.fill('#dec-serial', ''); page.press('#dec-serial', 'Tab')
    page.wait_for_timeout(1500)
    return page.text_content('#view') or ''


def main():
    tmp = tempfile.mkdtemp(prefix='hvac-wir-'); site = os.path.join(tmp, 'site')
    shutil.copytree(os.path.join(ROOT, 'dist', 'site'), site)
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), site], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    try:
        with sync_playwright() as p:
            br = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
            page = br.new_page(viewport={'width': 412, 'height': 900}); errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(f'http://localhost:{PORT}/')
            page.wait_for_function("window.HVACUnit && window.HVACUnit.wiringHtml && window.HVACUnit.wiringHtml('lennox','EL297UH070XV36B')", timeout=30000)
            page.click('nav button[data-v=decode]'); page.wait_for_timeout(500)
            t = decode(page, 'EL297UH070XV36B')
            check('Lennox EL297 shows a wiring diagram link', 'Wiring & board chart' in t and 'EL297UH' in t, t[t.find('Wiring &'):][:120])
            t = decode(page, 'PKA-A30KA8')
            href = page.eval_on_selector_all('.wir a', 'a => a.map(x => x.href)')
            check('Mitsubishi PKA board chart opens at a page', 'Control board chart' in t and any('#page=' in h for h in href), str(href[:2]))
            t = decode(page, 'ZZQ12345')
            check('unknown model shows no wiring section', 'Wiring & board chart' not in t)
            check('no page errors', not errors, '; '.join(errors[:2]))
            br.close()
    finally:
        srv.kill()
    print(f'{sum(results)}/{len(results)} checks passed'); sys.exit(0 if all(results) else 1)


main()
