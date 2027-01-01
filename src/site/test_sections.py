#!/usr/bin/env python3
"""Decode results: each section collapses, and closed sections stay closed for the next unit and after reload.
    python3 scripts/build_site.py && python3 site/test_sections.py"""
import os, subprocess, sys, time
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); PORT = 8809; res = []
def check(n, c, d=''): res.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n + (f'  [{d}]' if d else ''))
srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), os.path.join(ROOT, 'dist', 'site')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = b.new_context(service_workers='block', viewport={'width': 400, 'height': 850}).new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(f'http://localhost:{PORT}/#decode'); pg.wait_for_timeout(2500)
        def dec(m, s):
            pg.fill('#dec-model', m); pg.press('#dec-model', 'Tab'); pg.fill('#dec-serial', s); pg.press('#dec-serial', 'Tab'); pg.wait_for_timeout(2500)
            return dict(pg.evaluate("[...document.querySelectorAll('#dec-res details.dsec')].map(d=>[d.dataset.k,d.open])"))
        a = dec('GSX140361', '1508123456')
        check('sections built', {'serial', 'model', 'manuals', 'parts'} <= set(a), str(a))
        check('all open by default', all(a.values()))
        pg.click('details.dsec[data-k=manuals]>summary'); pg.wait_for_timeout(200)
        b2 = dec('4TWL9036A1000BA', '22171K1ABF')
        check('closed section stays closed for the next unit', b2.get('manuals') is False and b2.get('model') is True, str(b2))
        pg.reload(); pg.wait_for_timeout(2500); c = dec('GSX140361', '1508123456')
        check('remembered after reload', c.get('manuals') is False, str(c))
        pg.click('[data-dsec=close]'); pg.wait_for_timeout(200); d = dec('58SC0B080E17--12', '2314A12345')
        check('collapse all carries to the next unit', not any(d.values()), str(d))
        pg.click('[data-dsec=open]'); pg.wait_for_timeout(200); e = dec('GSX140361', '1508123456')
        check('expand all', all(e.values()), str(e))
        # customize: order and hide, kept for the next unit and after reload
        pg.click('[data-dsec=cust]'); pg.wait_for_timeout(200)
        check('customize panel opens', pg.is_visible('.dsec-cust'))
        for _ in range(3): pg.click('[data-dsec-mv=manuals][data-d="-1"]'); pg.wait_for_timeout(150)
        pg.uncheck('[data-dsec-show=parts]'); pg.wait_for_timeout(200)
        vis = pg.evaluate("[...document.querySelectorAll('#dec-res details.dsec:not([hidden])')].map(d=>d.dataset.k)")
        check('manuals moved to the top', vis[:1] == ['manuals'], str(vis))
        check('parts hidden', 'parts' not in vis and pg.is_visible('.dsec-nh'), str(vis))
        pg.click('[data-dsec=done]'); pg.reload(); pg.wait_for_timeout(2500); dec('4TWL9036A1000BA', '22171K1ABF')
        vis = pg.evaluate("[...document.querySelectorAll('#dec-res details.dsec:not([hidden])')].map(d=>d.dataset.k)")
        check('order and hidden kept after reload', vis[:1] == ['manuals'] and 'parts' not in vis, str(vis))
        pg.click('[data-dsec=cust]'); pg.click('[data-dsec=reset]'); pg.wait_for_timeout(600)
        vis = pg.evaluate("[...document.querySelectorAll('#dec-res details.dsec:not([hidden])')].map(d=>d.dataset.k)")
        check('reset puts parts back and default order', 'parts' in vis and vis[0] != 'manuals', str(vis))
        # sequence of operation section (made-up serial; real model prefix)
        so = dec('59SC5B080E17--14', '2314A12345')
        check('sequence of operation section shown', 'seqop' in so, str(list(so)))
        check('seqop has steps and manual link', 'Thermostat' in pg.inner_text('#unit-seqop') and pg.query_selector('#unit-seqop a[href*="#page="]') is not None)
        # a recall box (mentions serial/date ranges) stays under Recalls, not Serial & date (made-up serial)
        rc = dec('GCVC960603BNBA', '1902012345')
        inrec = pg.evaluate("(() => { const d = document.querySelector('#dec-res details.dsec[data-k=recalls]'); return d ? d.innerText : '' })()")
        inser = pg.evaluate("[...document.querySelectorAll('#dec-res details.dsec[data-k=serial]')].map(d => d.innerText).join(' ')")
        check('recall notice stays in the Recalls section', 'recall' in inrec.lower() and 'Possible recall' not in inser and 'under a safety recall' not in inser, inrec[:80])
        # blower/gas/readings (made-up serial)
        us = dec('GCVC960603BNBA', '1902012345')
        check('gas pressure section shown', 'gas' in us and '3.5' in pg.inner_text('#unit-gas'), str(list(us)))
        check('airflow section shown', 'airflow' in us)
        check('no page errors', not errs, '; '.join(errs[:2])); b.close()
finally: srv.kill()
print(f'{sum(res)}/{len(res)} checks passed'); sys.exit(0 if all(res) else 1)
