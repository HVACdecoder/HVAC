#!/usr/bin/env python3
"""Decode tab shows the "Recalls & safety notices" section (app/unitinfo.js + tools/recalls.js).

    python3 scripts/build_site.py && python3 site/test_recalls_ui.py
"""
import os, shutil, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8793
BASE = f'http://localhost:{PORT}/'
results = []


def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def decode(page, model, serial=''):
    page.evaluate("() => { const e = document.getElementById('unit-recalls'); if (e) e.remove(); }")
    page.fill('#dec-model', model); page.press('#dec-model', 'Tab')
    page.fill('#dec-serial', serial); page.press('#dec-serial', 'Tab')
    try:
        page.wait_for_function("() => { const e = document.getElementById('unit-recalls'); return e && !/Checking/.test(e.textContent) }", timeout=20000)
    except Exception:
        v = page.text_content('#view') or ''
        print('  (no #unit-recalls; view tail: ' + v[-400:].replace('\n', ' ') + ')')
        return ''
    return page.text_content('#unit-recalls') or ''


def main():
    tmp = tempfile.mkdtemp(prefix='hvac-rc-')
    site = os.path.join(tmp, 'site')
    shutil.copytree(os.path.join(ROOT, 'dist', 'site'), site)
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), site], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    time.sleep(1.0)
    try:
        with sync_playwright() as p:
            br = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
            page = br.new_page(viewport={'width': 412, 'height': 900})
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(BASE)
            page.wait_for_function("window.HVACRecalls && window.HVACRecalls.ready && window.HVACUnit", timeout=30000)
            page.click('nav button[data-v=decode]'); page.wait_for_timeout(500)
            # Goodman packaged unit from CPSC 24-260 (model list from goodmanmfg.com/package-recall)
            t = decode(page, 'GPHM53641AB', '2401123456')
            check('recall section shown for GPHM53641AB', 'wrong electrical ratings' in t and 'Likely' in t, t[:120])
            check('section heading present', 'Recalls & safety notices' in (page.text_content('#view') or ''))
            check('notice link present', page.locator('#unit-recalls a[href*="cpsc.gov/Recalls/2024"]').count() >= 1)
            # possible: Napoleon GDI44 notice covers propane units only (condition the app cannot check)
            t = decode(page, 'GDI44', '')
            check('possible label for conditional GDI44 (propane only)', 'Possible — check' in t and 'GDI44' in t, t[:120])
            # negative
            t = decode(page, 'GSX140361', '2301123456')
            check('quiet no-recall line', t.startswith('No recalls found for this model') and 'CPSC + Health Canada' in t, t[:140])
            check('no page errors', not errors, '; '.join(errors)[:200])
            br.close()
    finally:
        srv.terminate()
        shutil.rmtree(tmp, ignore_errors=True)
    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
