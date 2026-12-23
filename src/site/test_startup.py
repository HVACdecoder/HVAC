#!/usr/bin/env python3
"""Startup & combustion targets: Decode-page section (app/unitinfo.js + app/tools/startup-tool.js) and the Tools page.

    python3 site/test_startup.py

Builds the site into a temporary folder (app/ copied, with the startup-tool.js <script> tag added to index.html if it is
not there yet), serves it with site/serve_local.mjs and drives Chrome with Playwright. dist/ is left untouched.
"""
import os, re, shutil, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8802
results = []
TAG = '<script src="tools/startup-tool.js"></script>'


def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def build(tmp):
    """Copy app/ + scripts/build_site.py + site/ into tmp, add the script tag if needed, build tmp/dist/site."""
    shutil.copytree(os.path.join(ROOT, 'app'), os.path.join(tmp, 'app'))
    shutil.copytree(os.path.join(ROOT, 'site'), os.path.join(tmp, 'site'))
    os.makedirs(os.path.join(tmp, 'scripts'))
    shutil.copy2(os.path.join(ROOT, 'scripts', 'build_site.py'), os.path.join(tmp, 'scripts'))
    idx = os.path.join(tmp, 'app', 'index.html')
    h = open(idx, encoding='utf-8').read()
    if 'tools/startup-tool.js' not in h:
        h = h.replace('<script src="unitinfo.js"></script>', TAG + '\n<script src="unitinfo.js"></script>', 1)
        assert TAG in h, 'could not inject the script tag'
        open(idx, 'w', encoding='utf-8').write(h)
    subprocess.run([sys.executable, os.path.join(tmp, 'scripts', 'build_site.py')], check=True, stdout=subprocess.DEVNULL)
    return os.path.join(tmp, 'dist', 'site')


def decode(page, model):
    page.evaluate("() => { const e = document.getElementById('unit-startup'); if (e) e.remove(); }")
    page.fill('#dec-model', model); page.press('#dec-model', 'Tab'); page.fill('#dec-serial', ''); page.press('#dec-serial', 'Tab')
    try:
        page.wait_for_selector('#unit-startup', timeout=6000)
    except Exception:
        page.wait_for_timeout(1500)
    el = page.query_selector('#unit-startup')
    return (el.text_content() if el else ''), (page.eval_on_selector_all('#unit-startup a', 'a => a.map(x => x.href)') if el else [])


def main():
    tmp = tempfile.mkdtemp(prefix='hvac-su-')
    try:
        site = build(tmp)
        srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), site], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1.0)
        try:
            run()
        finally:
            srv.kill()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f'{sum(results)}/{len(results)} checks passed'); sys.exit(0 if all(results) else 1)


def run():
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        page = br.new_page(viewport={'width': 412, 'height': 900}); errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://localhost:{PORT}/')
        page.wait_for_function("window.HVACStartup && window.HVACStartup.ready && window.HVACUnit && window.HVACUnit.html({brandId:'',model:'GMVC960804CN'}).indexOf('Loading')<0", timeout=30000)
        page.click('nav button[data-v=decode]'); page.wait_for_timeout(500)

        # gas furnace (Goodman two-stage condensing)
        t, links = decode(page, 'GMVC960804CN')
        check('furnace: section shown for GMVC960804CN', 'Startup targets' in t and 'GMVC96' in t, t[:100])
        check('furnace: manifold range from the manual', '3.2–3.8 in. w.c.' in t and '9.7–10.3 in. w.c.' in t)
        check('furnace: rating-plate note', 'Follow the rating plate and the installation manual' in t)
        check('furnace: source link opens at a page', any('goodmanmfg.com' in h and '#page=39' in h for h in links), str(links[:3]))

        # condensing boiler (Navien combi) and tankless (Navien NPE-2)
        t, links = decode(page, 'NCB-240E')
        check('boiler: NCB-240E shows CO2 targets', 'NCB-E' in t and '8.9' in t and 'CO2' in t, t[:120])
        check('boiler: source link', any('navieninc.com' in h and '#page=' in h for h in links), str(links[:2]))
        t, links = decode(page, 'NPE-240A2')
        check('tankless: NPE-240A2 shows inlet pressure + CO2 table', '3.5–10.5' in t and '10.5' in t and 'CO2 values' in t, t[:120])

        # heat pump (Goodman GSZ14)
        t, links = decode(page, 'GSZ140361')
        check('heat pump: GSZ140361 shows subcooling target', 'heat pump' in t.lower() and '8 °F ± 1 °F' in t and 'Heating cycle' in t, t[:120])
        check('heat pump: source link', any('IOG-4002F' in h and '#page=' in h for h in links), str(links[:2]))

        # unknown model -> no section
        t, links = decode(page, 'ZZQ12345')
        check('unknown model: no startup section', t == '')

        # Tools page
        page.click('nav button[data-v=tools]'); page.wait_for_timeout(400)
        page.click('[data-tool=startup]'); page.wait_for_selector('#su-type', timeout=5000)
        page.select_option('#su-type', 'boiler'); page.wait_for_timeout(200)
        out = page.text_content('#su-out') or ''
        check('tool: boiler type lists documents', 'documents on file' in out and page.locator('#su-out details.su-e').count() >= 5, out[:80])
        check('tool: generic section labelled typical', "Typical — the unit's manual governs" in out and page.locator('#su-out [data-su-generic=boiler] a[href*="#page="]').count() >= 3)
        page.select_option('#su-brand', 'Weil-McLain'); page.wait_for_timeout(200)
        out = page.text_content('#su-out') or ''
        check('tool: brand filter', 'Weil-McLain' in out and 'Navien' not in out.split('Typical values')[0], out[:80])
        page.select_option('#su-brand', ''); page.select_option('#su-type', 'furnace')
        page.fill('#su-model', 'S9V2B080U4VSAC'); page.wait_for_timeout(200)
        out = page.text_content('#su-out') or ''
        check('tool: model search (Trane S9V2)', 'Targets for S9V2B080U4VSAC' in out and '3.0 – max 3.7' in out, out[:100])
        page.fill('#su-model', 'XYZ99999'); page.wait_for_timeout(200)
        out = page.text_content('#su-out') or ''
        check('tool: unknown model shows only the generic section', page.locator('#su-none').count() == 1 and page.locator('#su-out details.su-e').count() == 0 and page.locator('#su-out [data-su-generic=furnace]').count() == 1)
        # second-batch entries (filled gaps)
        for typ, model, want in (('furnace', 'BGH96M080B3C', 'BGH96M080B3C'), ('furnace', 'EL296UH070XV36B', 'CO2 % (Table 20)'),
                                 ('boiler', 'WHB155', 'Low fire O2 target'), ('tankless', 'RX199IN', '8.0–13.5'),
                                 ('oil', 'V8H4WE', '1.10 x 60B'), ('ac_hp', 'DX14SA0361', '8 °F ± 1 °F'),
                                 ('boiler', 'KBX0500N', '8.4–9.4'), ('ac_hp', '4TTX8036', 'Subcooling'), ('furnace', 'TM9V080B12MP12C', '40–70')):
            page.select_option('#su-type', typ); page.fill('#su-model', model); page.wait_for_timeout(200)
            out = page.text_content('#su-out') or ''
            check(f'tool: {typ} {model} shows its entry', f'Targets for {model}' in out and want in out, out[:90])
        page.select_option('#su-type', 'oil'); page.fill('#su-model', ''); page.wait_for_timeout(200)
        out = page.text_content('#su-out') or ''
        check('tool: oil generic cites Beckett', 'beckettcorp.com' in ' '.join(page.eval_on_selector_all('#su-out [data-su-generic] a', 'a => a.map(x => x.href)')) and '−0.01 or −0.02' in out)
        check('no page errors', not errors, '; '.join(errors[:2]))
        br.close()


if __name__ == '__main__':
    main()
