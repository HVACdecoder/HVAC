#!/usr/bin/env python3
"""Favorite manufacturers (app/favorites.js): favorite brands lead every manufacturer list and dropdown — the Codes
brand list and its manufacturer filter, Decode's brand dropdown, Manuals' brand dropdown, Tools → Find a supply
house and Tools → Where to get parts — survive a reload, and are removed / cleared in About → Settings.

    python3 scripts/build_site.py && python3 site/test_favorites.py
"""
import json, os, shutil, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8802
BASE = f'http://localhost:{PORT}/'
A, B, C = 'Bryant', 'Rheem', 'Lennox'   # two favorited from list stars, one from a dropdown star
results = []


def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


FAV_OPTS = """s => { const g = document.querySelector(s + ' optgroup[label="★ Favorites"]');
  const all = [...document.querySelectorAll(s + ' option')].filter(o => o.value);
  return { fav: g ? [...g.querySelectorAll('option')].map(o => o.dataset.name) : [], firstGroup: !!g && g === document.querySelector(s + ' optgroup'),
           firstReal: all.length ? all[0].dataset.name : null, n: all.length } }"""


def opts(page, sel):
    return page.evaluate(FAV_OPTS.replace('s =>', '(s) =>'), sel)


def codes_tab(page):
    page.click('nav button[data-v=codes]'); page.wait_for_selector('#cf-brand', timeout=20000)


def tool(page, tid):
    page.click('nav button[data-v=tools]'); page.wait_for_selector(f'button[data-tool="{tid}"]', timeout=20000)
    page.click(f'button[data-tool="{tid}"]')


def main():
    tmp = tempfile.mkdtemp(prefix='hvac-fav-'); site = os.path.join(tmp, 'site')
    shutil.copytree(os.path.join(ROOT, 'dist', 'site'), site)
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), site], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    try:
        with sync_playwright() as p:
            br = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
            page = br.new_context(viewport={'width': 412, 'height': 900}, service_workers='block').new_page(); errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(BASE)
            page.wait_for_function("window.HVAC_DATA && window.HVAC_DATA.brands.length && window.HVACFav", timeout=30000)
            codes_tab(page)
            check('no favorites heading at first', page.locator('#codes-fav-h').count() == 0)

            # ---- favorite two brands from the Codes list stars ----
            star = page.locator(f'#codes-brands [data-favb="{B}"]').first
            check('star has a 44px+ tap target', (lambda bb: bb['width'] >= 44 and bb['height'] >= 44)(star.bounding_box()), str(star.bounding_box()))
            check('star label and state', star.get_attribute('aria-label') == f'Favorite {B}' and star.get_attribute('aria-pressed') == 'false')
            star.scroll_into_view_if_needed(); page.evaluate('scrollBy(0, 120)'); page.wait_for_timeout(100)
            y0 = page.evaluate('scrollY')
            star.click(); page.wait_for_timeout(300)
            check('tapping the star does not open the brand', page.locator('button[data-back=brand]').count() == 0 and page.locator('#codes-brands').count() == 1)
            y1 = page.evaluate('scrollY')
            check('list redraws in place (no jump to top)', y0 > 300 and abs(y1 - y0) < 80, f'{y0} -> {y1}')  # the new favorite row above may shift it by about one row
            page.locator(f'#codes-brands [data-favb="{A}"]').first.click(); page.wait_for_timeout(300)
            favrows = page.eval_on_selector_all('#codes-favs .row .t', 'a => a.map(x => x.textContent)')
            check('Codes list: the two favorites lead, under ★ Favorites', page.locator('#codes-fav-h').count() == 1 and set(favrows) == {A, B}
                  and page.evaluate("document.querySelector('#codes-fav-h').compareDocumentPosition(document.querySelector('#codes-brands')) & 4"), str(favrows))
            check('favorites leave the rest of the list', page.locator(f'#codes-brands [data-favb="{A}"]').count() == 0)
            check('stars in the favorites group are pressed', all(x == 'true' for x in page.eval_on_selector_all('#codes-favs .fav-star', 'a => a.map(x => x.getAttribute("aria-pressed"))')))
            st = page.evaluate("JSON.parse(localStorage.getItem('fav.brands'))")
            check('stored as name keys in fav.brands', sorted(st) == sorted([A.lower(), B.lower()]), str(st))
            page.locator('#codes-favs .row').first.click(); page.wait_for_timeout(300)
            check('tapping a favorite row still opens the brand', page.locator('button[data-back=brand]').count() == 1)
            page.click('button[data-back=brand]'); page.wait_for_timeout(300)

            o = opts(page, '#cf-brand')
            check('Codes manufacturer filter: favorites optgroup first', o['firstGroup'] and set(o['fav']) == {A, B}, str(o))

            # ---- Decode dropdown ----
            page.click('nav button[data-v=decode]')
            page.wait_for_function("document.querySelectorAll('#dec-brand option').length > 5", timeout=20000)
            o = opts(page, '#dec-brand')
            check('Decode brand dropdown: favorites first', o['firstGroup'] and set(o['fav']) >= {A, B} and o['firstReal'] in (A, B), str(o)[:200])
            check('Decode: star next to the dropdown is off with Auto-detect', page.get_attribute('[data-favsel="dec-brand"]', 'disabled') is not None)
            val = page.evaluate("[...document.querySelectorAll('#dec-brand option')].find(o => o.dataset.name === 'Rheem').value")
            page.select_option('#dec-brand', val); page.wait_for_timeout(300)
            s = page.locator('[data-favsel="dec-brand"]')
            check('Decode: star shows the picked brand is a favorite', s.get_attribute('aria-pressed') == 'true' and s.get_attribute('aria-label') == 'Favorite Rheem', s.get_attribute('aria-label'))
            page.select_option('#dec-brand', ''); page.wait_for_timeout(200)

            # ---- Manuals dropdown (+ favorite a third brand with the dropdown star) ----
            page.click('nav button[data-v=manuals]')
            page.wait_for_selector('#man-brand', timeout=20000)
            page.wait_for_function("document.querySelectorAll('#man-brand option').length > 5", timeout=60000)
            o = opts(page, '#man-brand')
            check('Manuals brand dropdown: favorites first', o['firstGroup'] and set(o['fav']) == {A, B}, str(o)[:200])
            page.select_option('#man-brand', C); page.wait_for_timeout(400)
            s = page.locator('[data-favsel="man-brand"]')
            check('Manuals: dropdown star names the brand', s.get_attribute('aria-label') == f'Favorite {C}' and s.get_attribute('aria-pressed') == 'false')
            s.click(); page.wait_for_timeout(400)
            o = opts(page, '#man-brand')
            check('Manuals: dropdown star adds the selected brand', set(o['fav']) == {A, B, C} and page.eval_on_selector('#man-brand', 's => s.value') == C, str(o['fav']))
            check('Manuals: star now pressed', page.get_attribute('[data-favsel="man-brand"]', 'aria-pressed') == 'true')
            page.locator('[data-favsel="man-brand"]').click(); page.wait_for_timeout(300)
            check('Manuals: tapping again removes it', set(opts(page, '#man-brand')['fav']) == {A, B})
            page.select_option('#man-brand', ''); page.wait_for_timeout(200)

            # ---- Tools → Find a supply house ----
            tool(page, 'find-supply'); page.wait_for_selector('#fs-type', timeout=20000)
            page.select_option('#fs-type', 'furnace'); page.wait_for_timeout(300)
            o = opts(page, '#fs-brand')
            check('Find a supply house: favorites first', o['firstGroup'] and set(o['fav']) == {A, B}, str(o)[:200])
            page.click('button[data-back=tool]')

            # ---- Tools → Where to get parts ----
            tool(page, 'parts-sources'); page.wait_for_selector('#ps-q', timeout=20000)
            first = page.eval_on_selector_all('.ps-item', 'a => a.slice(0, 2).map(x => x.querySelector("summary b").textContent)')
            check('Where to get parts: favorites lead under ★ Favorites', page.locator('#ps-fav-h').count() == 1 and set(first) == {A, B}, str(first))
            st0 = page.locator(f'.ps-fav summary [data-favb="{A}"]')
            check('parts list star present in favorites', st0.count() == 1 and st0.get_attribute('aria-pressed') == 'true')
            page.fill('#ps-q', 'rhe'); page.wait_for_timeout(200)
            vis = page.eval_on_selector_all('.ps-item:not([hidden])', 'a => a.map(x => x.querySelector("summary b").textContent)')
            check('#ps-q search still filters', B in vis and A not in vis and page.is_visible('#ps-fav-h'), str(vis[:5]))
            # a star tap toggles without opening the details, keeps the search
            star = page.locator('.ps-item:not([hidden]) [data-favb]').first
            nm = star.get_attribute('data-favb')
            star.click(); page.wait_for_timeout(300)
            check('parts star tap keeps the search text', page.input_value('#ps-q') == 'rhe')
            opened = page.eval_on_selector_all('.ps-item[open]', 'a => a.map(x => x.querySelector("summary b").textContent)')
            check('parts star tap does not open the brand', nm not in opened or len(page.eval_on_selector_all('.ps-item:not([hidden])', 'a => a')) == 1, str(opened))
            page.locator(f'[data-favb="{nm}"]').first.click(); page.wait_for_timeout(300)   # put it back
            page.fill('#ps-q', 'zzzz'); page.wait_for_timeout(200)
            check('#ps-q: favorites heading hides when nothing matches', page.is_hidden('#ps-fav-h') and page.is_visible('#ps-none'))
            page.fill('#ps-q', ''); page.wait_for_timeout(100)
            check('still two favorites', sorted(x['name'] for x in page.evaluate('HVACFav.list()')) == sorted([A, B]), str(page.evaluate('HVACFav.list()')))
            page.click('button[data-back=tool]')

            # recall lookup has no brand picker; check it still loads
            tool(page, 'recalls'); page.wait_for_selector('#rc-q', timeout=20000)
            page.click('button[data-back=tool]')

            # ---- reload ----
            page.reload(); page.wait_for_function("window.HVAC_DATA && window.HVAC_DATA.brands.length && window.HVACFav", timeout=30000)
            codes_tab(page)
            favrows = page.eval_on_selector_all('#codes-favs .row .t', 'a => a.map(x => x.textContent)')
            check('favorites survive a reload', set(favrows) == {A, B}, str(favrows))

            # ---- About: remove one, then clear ----
            page.click('nav button[data-v=about]'); page.wait_for_selector('#abt-favs', timeout=20000)
            names = page.eval_on_selector_all('#abt-favs .abt-fav', 'a => a.map(x => x.firstChild.textContent)')
            check('About lists the favorites', sorted(names) == sorted([A, B]), str(names))
            page.click(f'#abt-favs [aria-label="Remove {A} from favorites"]'); page.wait_for_timeout(200)
            names = page.eval_on_selector_all('#abt-favs .abt-fav', 'a => a.map(x => x.firstChild.textContent)')
            check('About × removes one', names == [B], str(names))
            codes_tab(page)
            favrows = page.eval_on_selector_all('#codes-favs .row .t', 'a => a.map(x => x.textContent)')
            check('Codes list follows the removal', set(favrows) == {B}, str(favrows))
            page.click('nav button[data-v=about]'); page.wait_for_selector('#abt-fav-clear')
            page.click('#abt-fav-clear'); page.wait_for_timeout(200)
            check('About Clear empties the list (empty-state text)', page.locator('#abt-fav-none').count() == 1 and page.is_disabled('#abt-fav-clear'))
            check('fav.brands cleared', page.evaluate("localStorage.getItem('fav.brands')") == '[]')
            codes_tab(page)
            check('Codes list back to no favorites group', page.locator('#codes-fav-h').count() == 0 and opts(page, '#cf-brand')['fav'] == [])
            check('no page errors', not errors, '; '.join(errors[:2]))
            br.close()
    finally:
        srv.kill(); shutil.rmtree(tmp, ignore_errors=True)
    print(f'\n{sum(results)}/{len(results)} checks passed'); sys.exit(0 if all(results) else 1)


main()
