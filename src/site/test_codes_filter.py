#!/usr/bin/env python3
"""Codes tab search filters (app/index.html): "Exact match" vs partial, the manufacturer filter (favorites first),
combined with the "Browse by equipment" type chips, remembered across a reload, and "Clear filters".
Uses real codes from app/data.json.

    python3 scripts/build_site.py && python3 site/test_codes_filter.py
"""
import json, os, re, shutil, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8801
BASE = f'http://localhost:{PORT}/'
results = []


def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def data_codes():
    with open(os.path.join(ROOT, 'app', 'data.json'), encoding='utf-8') as f:
        d = json.load(f)
    by = {}
    for b in d['brands']:
        for e in b['equipment']:
            for c in e.get('codes', []):
                by.setdefault(c['code'], []).append((b['id'], e['type'], e['name']))
    return d, by


def open_codes(page):
    page.click('nav button[data-v=codes]')
    page.wait_for_selector('#cf-brand', timeout=20000)


def search(page, text):
    page.fill('#q', text)
    page.wait_for_timeout(450)
    h2 = page.locator('#view h2').first.text_content() if page.locator('#view h2').count() else ''
    codes = page.eval_on_selector_all('#view .list .row .big', 'a => a.map(x => x.textContent)')
    subs = page.eval_on_selector_all('#view .list .row .s', 'a => a.map(x => x.textContent)')
    return h2, codes, subs


def main():
    d, by = data_codes()
    # sanity: the codes used below really are in the library
    for c in ['E1', 'E10', 'E11', '3 flashes', '33']:
        assert c in by, c
    nest = [x for x in by['E1'] if x[0] == 'google-nest']
    # brands sold under the Goodman name (Goodman's own family, and Daikin's, which lists Goodman)
    goodman_fam = {b['name'] for b in d['brands'] if any(n.strip() == 'Goodman' for n in [b['name'], *(b.get('family') or [])])}
    assert nest, 'Google Nest E1'
    tmp = tempfile.mkdtemp(prefix='hvac-cf-'); site = os.path.join(tmp, 'site')
    shutil.copytree(os.path.join(ROOT, 'dist', 'site'), site)
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), site], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    try:
        with sync_playwright() as p:
            br = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
            ctx = br.new_context(viewport={'width': 412, 'height': 900})
            page = ctx.new_page(); errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(BASE)
            page.wait_for_function("window.HVAC_DATA && window.HVAC_DATA.brands.length && window.HVACFav", timeout=30000)
            open_codes(page)
            check('exact match is off by default', not page.is_checked('#cf-exact'))
            check('no Clear filters with no filter on', page.locator('#cf-clear').count() == 0)

            # ---- partial (default) vs exact ----
            h2, codes, _ = search(page, 'nest e1')
            check('partial: "nest e1" finds E1 and E10/E11', 'E1' in codes and 'E10' in codes and 'E11' in codes, str(codes[:8]))
            page.click('#cf-exact'); page.wait_for_timeout(300)
            h2, codes, _ = search(page, 'nest e1')
            check('exact: "nest e1" finds only E1', codes and set(codes) == {'E1'}, str(codes[:8]))
            check('exact: Clear filters shown', page.locator('#cf-clear').count() == 1)
            check('exact: results heading shows a match count', 'match' in h2, h2)
            _, c2, _ = search(page, 'nest e-1')
            check('exact: "E-1" is the same as "E1"', set(c2) == {'E1'}, str(c2[:5]))
            _, c3, _ = search(page, 'E1')
            norm = lambda s: re.sub(r'[\s\-_.]+', '', s.lower())
            check('exact: "E1" never matches E10/E11/1E1', c3 and all(norm(x) != 'e10' and norm(x) != 'e11' and norm(x) != '1e1' for x in c3), str(c3[:10]))
            _, f1, s1 = search(page, '3 flash')
            _, f2, s2 = search(page, '3 flashes')
            check('exact: "3 flash" and "3 flashes" give the same results', f1 and sorted(zip(f1, s1)) == sorted(zip(f2, s2)), f'{len(f1)} vs {len(f2)}')
            check('exact: "3 flashes" finds the 3-flash codes', '3 flashes' in f2, str(f2[:6]))
            check('exact: "3 flashes" does not find 33 or 13', not any(norm(x) in ('33', '13', '31', '3-3') for x in f2), str([x for x in f2 if norm(x) in ('33', '13', '31')][:4]))
            _, w1, _ = search(page, 'pressure')
            _, w2, _ = search(page, 'pressur')
            check('exact: description words must be whole words', w1 and not w2, f'{len(w1)} / {len(w2)}')
            page.click('#cf-exact'); page.wait_for_timeout(300)
            _, w3, _ = search(page, 'pressur')
            check('partial: part of a word still matches', len(w3) > 0, str(len(w3)))
            _, c4, _ = search(page, 'E1')
            check('partial: "E1" still matches E10/E11 (unchanged)', any(norm(x) in ('e10', 'e11') for x in c4), str(c4[:8]))

            # ---- manufacturer filter + type chips ----
            opts = page.eval_on_selector_all('#cf-brand option', 'a => a.map(o => o.textContent)')
            check('manufacturer filter lists individual names', 'All manufacturers' in opts and 'Bryant' in opts and 'Carrier' in opts and not any('/' in o for o in opts), str(opts[:6]))
            page.select_option('#cf-brand', label='Goodman'); page.wait_for_timeout(300)
            h2, codes, subs = search(page, 'E1')
            check('manufacturer filter: only brands sold as Goodman', subs and {s.split(' · ')[0] for s in subs} <= goodman_fam, str(set(s.split(' · ')[0] for s in subs)))
            # type chip together with the manufacturer
            page.click('#view .chips button[data-type=furnace]'); page.wait_for_timeout(300)
            h2, codes, subs = search(page, '')  # browse view
            rows = page.eval_on_selector_all('#view .frow .row .t', 'a => a.map(x => x.textContent)')
            check('browse with manufacturer: brand list narrowed to Goodman', rows == ['Goodman'], str(rows))
            page.fill('#q', 'pressure'); page.wait_for_timeout(450)
            subs = page.eval_on_selector_all('#view .list .row .s', 'a => a.map(x => x.textContent)')
            goodman_furn = {e for (bid, t, e) in sum(by.values(), []) if bid == 'goodman' and t == 'furnace'}
            check('manufacturer + furnace type: only Goodman furnaces',
                  subs and all(s.startswith('Goodman · ') and s.split(' · ', 1)[1] in goodman_furn for s in subs), str(subs[:3]))
            check('filters-on line names both filters', 'Goodman' in (page.text_content('#cf-on') or '') and 'Gas furnaces' in (page.text_content('#cf-on') or ''))
            # no results says which filters are on
            page.click('#cf-exact'); page.wait_for_timeout(300)
            page.fill('#q', 'zzqx'); page.wait_for_timeout(450)
            none = page.text_content('#cf-none') or ''
            check('no-results message names the filters', 'Exact match' in none and 'Goodman' in none and 'Gas furnaces' in none, none[:140])

            # ---- persistence ----
            page.fill('#q', ''); page.wait_for_timeout(300)
            page.reload(); page.wait_for_function("window.HVAC_DATA && window.HVAC_DATA.brands.length", timeout=30000)
            open_codes(page)
            sel = page.eval_on_selector('#cf-brand', 's => s.options[s.selectedIndex].textContent')
            check('manufacturer filter remembered after reload', sel == 'Goodman', sel)
            check('exact match remembered after reload', page.is_checked('#cf-exact'))
            _, codes, subs = search(page, 'E1')
            check('after reload: filters still applied', subs and {s.split(' · ')[0] for s in subs} <= goodman_fam and all(norm(x) == 'e1' for x in codes), str(codes[:5]))

            # ---- clear filters ----
            page.click('#cf-clear'); page.wait_for_timeout(300)
            check('Clear filters: exact off', not page.is_checked('#cf-exact'))
            check('Clear filters: all manufacturers', page.eval_on_selector('#cf-brand', 's => s.value') == '')
            check('Clear filters: button gone', page.locator('#cf-clear').count() == 0)
            _, codes, subs = search(page, 'E1')
            check('after clear: results from several brands again', len({s.split(' · ')[0] for s in subs}) > 2, str(len(subs)))
            st = page.evaluate("[localStorage.getItem('codes.exact'), localStorage.getItem('codes.brand')]")
            check('cleared filters stored', st[0] == 'false' and st[1] in ('""', None), str(st))
            check('no page errors', not errors, '; '.join(errors[:2]))
            br.close()
    finally:
        srv.kill(); shutil.rmtree(tmp, ignore_errors=True)
    print(f'\n{sum(results)}/{len(results)} checks passed'); sys.exit(0 if all(results) else 1)


main()
