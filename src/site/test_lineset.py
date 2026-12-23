#!/usr/bin/env python3
"""Line set charge tool (app/tools/lineset-tool.js + tools/lineset.json) and the Decode-page "Line set" section.

    python3 scripts/build_site.py && python3 site/test_lineset.py

Needs <script src="tools/lineset-tool.js"></script> in index.html (the test adds it to its temporary copy
when it is missing). Inputs are made up; the data entries used come from tools/lineset.json.
"""
import os, re, shutil, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8796
BASE = f'http://localhost:{PORT}/'
results = []


def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def calc(page, src, inp, guides=None):
    return page.evaluate("([s, i, g]) => HVACLineset.calc(s, i, g || {})", [src, inp, guides])


def open_tool(page):
    page.click('nav button[data-v=tools]'); page.wait_for_timeout(300)
    if page.locator('#tool-host').count():
        page.click('button[data-back=tool]'); page.wait_for_timeout(200)
    page.click('button[data-tool=lineset]')
    page.wait_for_selector('#ls-model', timeout=10000)
    page.wait_for_function("window.HVACLineset && HVACLineset.ready", timeout=20000)


def setv(page, k, v):
    page.fill(f'#tool-host [data-k="{k}"]', str(v)); page.wait_for_timeout(80)


def result(page):
    return (page.text_content('#ls-out') or '').replace('\xa0', ' ')


def main():
    tmp = tempfile.mkdtemp(prefix='hvac-ls-')
    site = os.path.join(tmp, 'site')
    shutil.copytree(os.path.join(ROOT, 'dist', 'site'), site)
    idx = os.path.join(site, 'index.html')
    h = open(idx).read()
    if 'tools/lineset-tool.js' not in h:
        h = h.replace('<script src="tools/xref-tool.js"></script>', '<script src="tools/xref-tool.js"></script>\n<script src="tools/lineset-tool.js"></script>')
        open(idx, 'w').write(h)
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), site], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    time.sleep(1.0)
    try:
        with sync_playwright() as p:
            br = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
            ctx = br.new_context(viewport={'width': 412, 'height': 900}, service_workers='block')
            page = ctx.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(BASE)
            page.wait_for_function("window.HVACLineset && window.HVACUnit", timeout=30000)
            page.evaluate("HVACLineset.load()")
            page.wait_for_function("HVACLineset.ready", timeout=20000)

            # ---------- pure math ----------
            both = {'t': 'split', 'm': 'both', 'fc': 15, 'fcSize': '3/8', 'add': {'3/8': 0.6}}
            r = calc(page, both, {'len': 45, 'liq': '3/8'})
            check('add/remove method: 45 ft → +18 oz', r['kind'] == 'add' and r['oz'] == 18, r)
            r = calc(page, both, {'len': 10, 'liq': '3/8'})
            check('add/remove method: 10 ft → remove 3 oz', r['kind'] == 'remove' and r['oz'] == -3, r)
            r = calc(page, both, {'len': 15, 'liq': '3/8'})
            check('exactly the factory length → no adjustment', r['kind'] == 'none' and r['oz'] == 0, r)
            r = calc(page, both, {'len': 45, 'liq': '1/4'})
            check('liquid size with no stored rate asks for the manual value', r['oz'] is None and 'no oz/ft' in r['need'], r)
            tot = {'t': 'split', 'm': 'total', 'fc': 15, 'fcSize': '3/8', 'fcOz': 9, 'add': {'1/4': 0.27, '5/16': 0.4, '3/8': 0.6}}
            r = calc(page, tot, {'len': 45, 'liq': '5/16'})
            check('total method: 0.40 × 45 − 9 = +9 oz', r['kind'] == 'add' and r['oz'] == 9, r)
            r = calc(page, tot, {'len': 20, 'liq': '1/4'})
            check('total method: 0.27 × 20 − 9 = −3.6 oz (remove)', r['kind'] == 'remove' and r['oz'] == -3.6, r)
            r32 = {'t': 'split', 'm': 'beyond', 'fc': 15, 'addS': {'1/4': {'5/8': 0.23}, '3/8': {'5/8': 0.53, '3/4': 0.55, '7/8': 0.58, '1-1/8': 0.64}}}
            r = calc(page, r32, {'len': 40, 'liq': '3/8', 'suct': '7/8'})
            check('rate by liquid + suction: 25 ft × 0.58 = 14.5 oz', r['oz'] == 14.5, r)
            r = calc(page, r32, {'len': 40, 'liq': '3/8'})
            check('missing suction size is asked for', r['oz'] is None and 'suction' in r['need'], r)
            r = calc(page, r32, {'len': 10, 'liq': '3/8', 'suct': '3/4'})
            check('"beyond" method below factory length warns that no removal amount is given', r['kind'] == 'remove' and any('only gives an amount to ADD' in i for i in r['info']), r)
            r = calc(page, both, {'len': 30, 'liq': '3/8', 'fc': 10, 'ozft': 0.5})
            check('typed manual values override stored ones: (30−10)×0.5 = 10 oz', r['oz'] == 10, r)
            check('lb+oz formatting', page.evaluate("HVACLineset.lbOz(21)") == '1 lb 5 oz' and page.evaluate("HVACLineset.lbOz(-35.5)") == '2 lb 3.5 oz')
            # ductless: no-charge length, never remove
            dl = {'t': 'ductless', 'm': 'nocharge', 'nc': 25, 'add': {'*': 0.216}, 'max': 100, 'vert': 50, 'min': 10}
            r = calc(page, dl, {'len': 50, 'liq': '1/4'})
            check('ductless: (50−25) × 0.216 = 5.4 oz', r['kind'] == 'add' and r['oz'] == 5.4, r)
            r = calc(page, dl, {'len': 20, 'liq': '1/4'})
            check('ductless under the no-charge length: no adjustment, do not remove', r['kind'] == 'none' and any('do not remove' in i for i in r['info']), r)
            r = calc(page, dl, {'len': 8, 'liq': '1/4'})
            check('ductless under minimum length warns', any('minimum' in w for w in r['warn']), r)
            r = calc(page, dl, {'len': 120, 'liq': '1/4', 'rise': 60, 'pos': 'above'})
            check('ductless over max length and height warns', any('maximum line length' in w for w in r['warn']) and any('60 ft > 50 ft' in w for w in r['warn']), r['warn'])
            capd = dict(dl, caps={'9': {'max': 65, 'vert': 40}, '18': {'max': 100, 'vert': 50}})
            r = calc(page, capd, {'len': 70, 'liq': '1/4', 'cap': '9', 'rise': 45, 'pos': 'below'})
            check('per-capacity limits (9k: 65 ft / 40 ft)', any('70 ft > 65 ft' in w for w in r['warn']) and any('45 ft > 40 ft' in w for w in r['warn']), r['warn'])
            # warnings: long line + guide accessories, crankcase heater, lift/drop, liquid size limit
            g = {'GX': {'doc': 'Test guide', 'u': 'https://example.invalid/x.pdf', 'req': [{'len': 80, 'pg': 4, 't': 'Crankcase heater and hard start'}, {'below': 1, 'len': 80, 'pg': 6, 't': 'Inverted trap'}], 'vAbove': 200, 'vBelowByTons': {'4': 70}}}
            ll = dict(both, ll=80, llV=20, guide='GX', max=200, cch=80, liqMax='3/8')
            r = calc(page, ll, {'len': 120, 'liq': '3/8', 'rise': 75, 'pos': 'below', 'cap': '4'}, g)
            w = ' | '.join(r['warn']) + ' | ' + ' | '.join(calc(page, ll, {'len': 30, 'liq': '1/2'}, g)['warn'])
            check('long line flagged with the guide\'s accessories', 'Long line application' in w and 'Crankcase heater and hard start' in w and 'Inverted trap' in w, w)
            check('lift over the tonnage limit (outdoor below)', '75 ft > 70 ft' in w, w)
            check('crankcase heater threshold', 'Crankcase heater required' in w, w)
            check('liquid line over the size limit', 'larger than the 3/8" maximum' in w, w)
            r = calc(page, ll, {'len': 210, 'liq': '3/8'}, g)
            check('over max length', any('210 ft > 200 ft' in x for x in r['warn']), r['warn'])
            r = calc(page, dict(both, ref='R-454B'), {'len': 30, 'liq': '3/8', 'ref': 'R-410A'})
            check('refrigerant mismatch warning', any('not R-410A' in x for x in r['warn']), r['warn'])
            r = calc(page, {'t': 'split', 'm': 'ctrl', 'fc': 15}, {'len': 40, 'liq': '3/8'})
            check('control-calculated systems say so', r['kind'] == 'ctrl' and r['oz'] is None, r)
            # second-pass data: York tech-guide adders, Fujitsu, OCR'd Mitsubishi, Nordyne, R-32 typical rule
            def mcalc(brand, model, inp):
                return page.evaluate("""([b, m, i]) => HVACLineset.load().then(d => { const e = HVACLineset.match(d, b, m)[0]; return e ? {s: e.s, r: HVACLineset.calc(e, i, d.guides)} : null; })""", [brand, model, inp])
            r = mcalc('york', 'RC424E2S11', {'len': 35, 'liq': '3/8'})
            check('York RC424: tech-guide 0.57 oz/ft → (35−15)×0.57 = 11.4 oz', r and r['r']['oz'] == 11.4, r)
            r = mcalc('york', 'YC2D60B21S', {'len': 11, 'liq': '3/8'})
            check('York YC2D60: 0.75 oz/ft, (11−15)×0.75 = remove 3 oz', r and r['r']['oz'] == -3, r)
            r = mcalc('fujitsu', 'AOUH36LUAS1', {'len': 100, 'liq': '3/8'})
            check('Fujitsu AOUH36LUAS1: (100−66)×0.43 = 14.6 oz', r and r['r']['oz'] == 14.6, r)
            r = mcalc('mitsubishi-electric', 'MUZ-FH12NA', {'len': 45, 'liq': '1/4', 'cap': '12'})
            check('Mitsubishi FH12 (OCR\'d manual): (45−25)×0.324 = 6.5 oz', r and r['r']['oz'] == 6.5, r)
            r = mcalc('nordyne', 'FT4BI036', {'len': 40, 'liq': '3/8'})  # FT4BG removed in the accuracy review (its Table 4 contradicts 0.52 oz/ft)
            check('Nordyne iQ Drive: (40−15)×0.52 = 13 oz', r and r['r']['oz'] == 13, r)
            r = mcalc('samsung', 'AC030JXADCHAA', {'len': 75, 'liq': '3/8'})
            check('Samsung AC030JXADCH: (75−25)×0.237 = 11.9 oz', r and r['r']['oz'] == 11.9, r)
            r = page.evaluate("""() => HVACLineset.load().then(d => { const hits = HVACLineset.match(d, 'rheem', 'WA1436AJ1NA'); const e = hits.find(x => x.add && x.add['3/8'] === 0.5); return {n: hits.length, oz: e ? HVACLineset.calc(e, {len: 35, liq: '3/8'}, d.guides).oz : null}; })""")
            check('Rheem WA14: both manuals offered; older one 0.5 oz/ft → (35−15)×0.5 = 10 oz', r['n'] >= 2 and r['oz'] == 10, r)
            r = mcalc('midea', 'SENA12HFIGG', {'len': 45, 'liq': '1/4'})
            check('Senville Aura R-454B: (45−25)×0.16 = 3.2 oz', r and r['r']['oz'] == 3.2, r)
            rr = page.evaluate("HVACLineset.load().then(d => HVACLineset.rulesFor(d, 'goodman', 'R-32', 'split').length)")
            check('Goodman/Daikin R-32 typical rule (TP-110) present', rr == 1, rr)
            # data file sanity: every entry has a source page, prefixes and a known method
            bad = page.evaluate("""() => fetch('tools/lineset.json').then(r => r.json()).then(d => d.e.filter(e => !e.u || !(e.pg > 0) || !e.p.length || !/^(beyond|both|total|nocharge|ctrl|manual)$/.test(e.m)).length)""")
            check('every data entry has source + page + prefixes + method', bad == 0, bad)

            # ---------- UI: manual values ----------
            open_tool(page)
            setv(page, 'model', '')
            page.select_option('#ls-brand', '')
            setv(page, 'fc', 15); setv(page, 'ozft', 0.6); setv(page, 'len', 50)
            t = result(page)
            check('UI: manual values 50 ft → ADD 21 oz (1 lb 5 oz)', 'ADD 21 oz' in t and '1 lb 5 oz' in t, t[:160])
            check('UI: weigh-in / verify reminder shown', 'verify by subcooling / superheat per the manual' in t)
            setv(page, 'len', 10)
            t = result(page)
            check('UI: 10 ft → REMOVE 3 oz', 'REMOVE 3 oz' in t, t[:120])
            setv(page, 'fc', ''); setv(page, 'ozft', '')
            # typical brand rule (no model): Goodman R-410A general statement from TP-107M
            page.click('#tool-host input[name="ls-ref"][value="R-410A"] + span')
            page.click('#tool-host input[name="ls-type"][value="split"] + span')
            page.select_option('#ls-brand', 'goodman')
            setv(page, 'len', 35)
            m = page.text_content('#ls-match') or ''
            t = result(page)
            check('UI: typical brand rule is labelled and cited', 'TYPICAL' in m and 'TP-107' in m, m[:160])
            check('UI: typical rule math (35−15)×0.6 = 12 oz', 'ADD 12 oz' in t, t[:120])
            # model match + warnings (Goodman R-410A condenser prefix, made-up full model)
            setv(page, 'model', 'GSXN403010')
            setv(page, 'len', 95); setv(page, 'rise', 10)
            m = page.text_content('#ls-match') or ''; t = result(page)
            check('UI: model matched to its manual with page link', 'GSXN' in m and page.locator('#ls-match a[href*="#page="]').count() >= 1, m[:160])
            check('UI: (95−15)×0.6 = 48 oz = 3 lb 0 oz', 'ADD 48 oz' in t and '3 lb 0 oz' in t, t[:160])
            check('UI: long-line warning past 79 ft with TP-107 accessories', 'Long line application' in t and 'crankcase heater' in t.lower(), t[:400])
            # ductless in the UI
            page.click('#tool-host input[name="ls-type"][value="ductless"] + span')
            page.select_option('#ls-brand', 'mitsubishi-electric')
            setv(page, 'model', 'MUZ-GS30NA'); setv(page, 'len', 50); setv(page, 'rise', 60)
            page.click('#tool-host input[name="ls-pos"][value="above"] + span')
            m = page.text_content('#ls-match') or ''; t = result(page)
            check('UI ductless: matched Mitsubishi GS manual', 'GS' in m and 'ductless' in m, m[:160])
            check('UI ductless: (50−25)×0.216 = 5.4 oz', 'ADD 5.4 oz' in t, t[:160])
            check('UI ductless: height over 50 ft warned', '60 ft > 50 ft' in t, t[:400])
            setv(page, 'len', 20)
            check('UI ductless: 20 ft → no adjustment', 'No adjustment' in result(page))

            # ---------- Decode page: section + pre-filled calculator ----------
            page.click('nav button[data-v=decode]'); page.wait_for_timeout(400)
            page.fill('#dec-model', 'GSXN403010'); page.press('#dec-model', 'Tab')
            try:
                page.wait_for_selector('#unit-lineset', timeout=20000)
                sec = page.text_content('#unit-lineset') or ''
            except Exception:
                sec = ''
                print('  (view tail: ' + (page.text_content('#view') or '')[-300:].replace('\n', ' ') + ')')
            check('Decode: Line set section shown for a matched model', 'Factory charge covers' in sec and '15 ft' in sec and '0.6 oz/ft' in sec, sec[:200])
            check('Decode: source link opens the PDF at the page', page.locator('#unit-lineset a[href*="#page="]').count() == 1)
            page.click('#unit-lineset button[data-lineset]')
            page.wait_for_selector('#ls-model', timeout=10000)
            page.wait_for_function("document.getElementById('ls-model') && document.getElementById('ls-model').value === 'GSXN403010'", timeout=10000)
            page.wait_for_function("(document.getElementById('ls-match')||{}).textContent && /GSXN/.test(document.getElementById('ls-match').textContent)", timeout=10000)
            check('Decode → calculator pre-filled with the model and brand', page.input_value('#ls-model') == 'GSXN403010' and page.input_value('#ls-brand') == 'goodman')
            check('Decode → split system selected', page.is_checked('#tool-host input[name="ls-type"][value="split"]'))
            setv(page, 'len', 25)
            check('Decode → calculator works after pre-fill: (25−15)×0.6 = 6 oz', 'ADD 6 oz' in result(page), result(page)[:100])
            # a decoded model with no line set data shows no section
            page.click('nav button[data-v=decode]'); page.wait_for_timeout(300)
            page.fill('#dec-model', 'ZZQ12345'); page.press('#dec-model', 'Tab'); page.wait_for_timeout(1500)
            check('Decode: no section for an unknown model', page.locator('#unit-lineset').count() == 0)
            check('no page errors', not errors, '; '.join(errors)[:300])
            br.close()
    finally:
        srv.terminate()
        shutil.rmtree(tmp, ignore_errors=True)
    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
