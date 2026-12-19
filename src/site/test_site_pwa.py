#!/usr/bin/env python3
"""End-to-end check of the built website (dist/site) as an installable offline app.

    python3 scripts/build_site.py && python3 site/test_site_pwa.py

Runs dist/site/_worker.js under Node (site/serve_local.mjs) and drives Chrome with Playwright:
service worker install + progress, offline reload (Codes, Decode, Manuals, Tools, OCR + PDF files), expired
Cloudflare Access sign-in, a new version -> "Update available — Reload", and the iPhone install sheet.
Works on a temporary copy of dist/site, so the build output is left untouched.
"""
import json, os, re, shutil, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8791
BASE = f'http://localhost:{PORT}/'
results = []


def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def main():
    tmp = tempfile.mkdtemp(prefix='hvac-site-')
    site = os.path.join(tmp, 'site')
    shutil.copytree(os.path.join(ROOT, 'dist', 'site'), site)
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), site], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    time.sleep(1.0)
    try:
        run(site)
    finally:
        srv.terminate()
        shutil.rmtree(tmp, ignore_errors=True)
    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    sys.exit(1 if bad else 0)


INIT = """
window.__sw = [];
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', e => window.__sw.push(e.data));
"""


def run(site):
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        ctx = br.new_context(viewport={'width': 412, 'height': 900})
        ctx.add_init_script(INIT)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))

        # ---- 1. first visit: SW installs, progress reported and shown ----
        seen_strip = []
        page.goto(BASE)
        t0 = time.time()
        while time.time() - t0 < 60:
            txt = page.evaluate("(document.getElementById('pwa-save')||{}).textContent||''")
            if txt and txt not in seen_strip:
                seen_strip.append(txt)
            if page.evaluate("!!navigator.serviceWorker.controller && window.__sw.some(m=>m.type==='precache-done')"):
                break
            time.sleep(0.05)
        msgs = page.evaluate('window.__sw')
        prog = [m for m in msgs if m.get('type') == 'precache-progress']
        pcts = sorted({m['pct'] for m in prog})
        check('service worker installed and controls the page', page.evaluate('!!navigator.serviceWorker.controller'))
        check('progress messages sent (0 → 100%)', len(prog) >= 3 and pcts[0] < 100 and pcts[-1] == 100, f'{len(prog)} msgs, pct {pcts[:3]}…{pcts[-1:]}')
        check('progress strip shown ("Saving the app for offline use… N%")', any(re.search(r'Saving the app for offline use… \d+%', s) for s in seen_strip), ' | '.join(s[:60] for s in seen_strip[:4]))
        done = [m for m in msgs if m.get('type') == 'precache-done']
        check('"Saved for offline use" confirmation', done and 'Saved for offline use' in (page.text_content('#pwa-save') or ''))
        version = done[0]['version'] if done else ''
        n_cached = page.evaluate("caches.open('hvac-'+%s).then(c=>c.keys()).then(k=>k.length)" % json.dumps(version))
        with open(os.path.join(site, 'sw.js')) as f:
            n_pre = len(re.findall(r'^\s+\["\./', f.read(), re.M))
        check('every precache file cached', n_cached == n_pre + 1, f'{n_cached} entries for {n_pre} files + manifest')
        check('manifest link uses credentials', page.evaluate("document.querySelector('link[rel=manifest]').crossOrigin") == 'use-credentials')
        check('apple-touch-icon present', page.evaluate("!!document.querySelector('link[rel=apple-touch-icon]')"))
        man = page.evaluate("fetch('manifest.webmanifest').then(r=>r.json())")
        check('manifest: start_url/scope "./", standalone, maskable icon', man['start_url'] in ('./', './#decode') and man['scope'] == './' and man['display'] == 'standalone' and any(i.get('purpose') == 'maskable' for i in man['icons']))

        # ---- 2. offline reload ----
        ctx.set_offline(True)
        page.reload()
        page.wait_for_function("document.getElementById('stats') && /codes ·/.test(document.getElementById('stats').textContent)", timeout=15000)
        check('offline: app shell + code library load', True, page.text_content('#stats'))
        check('offline strip shown', 'Offline — everything except opening manufacturer links still works' in (page.text_content('#pwa-net') or ''))
        page.click('nav button[data-v=codes]'); page.fill('#q', '33')
        page.wait_for_timeout(400)
        check('offline: Codes search shows results', page.evaluate("document.getElementById('view').textContent.length") > 200)
        page.fill('#q', '')
        page.click('nav button[data-v=decode]')
        page.wait_for_timeout(800)
        dv = page.text_content('#view') or ''
        check('offline: Decode tab renders', len(dv) > 50 and 'couldn' not in dv.lower(), dv[:80].strip())
        page.click('nav button[data-v=manuals]')
        page.fill('#q', 'goodman')
        page.wait_for_timeout(1200)
        mv = page.text_content('#view') or ''
        check('offline: Manuals search finds manuals (manuals.json from cache)', page.evaluate("document.querySelectorAll('#view a[href^=http]').length") > 0, mv[:80].strip())
        page.fill('#q', '')
        page.click('nav button[data-v=tools]')
        page.wait_for_timeout(400)
        tv = page.text_content('#view') or ''
        check('offline: Tools list (install/about moved to the About tab)', 'PT chart' in tv and 'Install & offline' not in tv)
        page.click('nav button[data-v=about]')
        page.wait_for_timeout(600)
        iv = page.text_content('#view') or ''
        check('About tab: install & offline section shows ready + version', 'Ready — works with no signal' in iv and version in iv, iv[:160].strip())
        page.click('nav button[data-v=tools]')
        page.wait_for_timeout(400)
        rows = page.query_selector_all('button[data-tool]')
        ids = [r.get_attribute('data-tool') for r in rows]
        opened = 0
        for tid in ids:
            page.click(f'button[data-tool="{tid}"]')
            page.wait_for_timeout(300)
            t = page.text_content('#tool-host') or ''
            if t.strip() and 'hit a problem' not in t:
                opened += 1
            page.click('button[data-back=tool]')
        check('offline: every tool opens', opened == len(ids), f'{opened}/{len(ids)}: {", ".join(ids)}')
        heavy = page.evaluate("""Promise.all(['ocr/tesseract.min.js','ocr/worker-wrap.js','ocr/eng-traineddata.js','ocr/tesseract-core-simd-lstm.wasm.js','pdfjs/pdf.min.mjs','pdfjs/pdf.worker.min.mjs','tools/recalls.json']
          .map(u=>fetch(u).then(r=>r.ok?r.blob().then(b=>b.size):0).catch(()=>0)))""")
        check("offline: OCR and PDF viewer files served from cache", all(s > 500 for s in heavy), str(heavy))
        pdfjs_ok = page.evaluate("import(new URL('pdfjs/pdf.min.mjs',location.href).href).then(m=>!!m.getDocument).catch(e=>String(e))")
        check('offline: pdf.js module imports', pdfjs_ok is True, str(pdfjs_ok))
        ocr_ok = page.evaluate("""(async()=>{ const s=document.createElement('script'); s.src='ocr/tesseract.min.js'; document.head.appendChild(s);
            await new Promise((r,j)=>{s.onload=r;s.onerror=j});
            const w = await Tesseract.createWorker('eng',1,{workerPath:new URL('ocr/worker-wrap.js',location.href).href,workerBlobURL:false,corePath:new URL('ocr/',location.href).href,langPath:new URL('ocr',location.href).href,gzip:true,cacheMethod:'none'});
            const c=document.createElement('canvas');c.width=300;c.height=80;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,300,80);g.fillStyle='#000';g.font='bold 40px sans-serif';g.fillText('GSX130361',10,55);
            const r=await w.recognize(c); await w.terminate(); return r.data.text.trim(); })().catch(e=>'ERR '+e)""")
        check('offline: OCR reader starts and reads text', 'GSX' in str(ocr_ok) or '130361' in str(ocr_ok), str(ocr_ok))

        # ---- 3. expired Cloudflare Access session (online, every request -> 302 to *.cloudflareaccess.com) ----
        ctx.set_offline(False)
        page.request.get(BASE + '__access?on=1')
        page.goto(BASE)
        page.wait_for_function("/codes ·/.test(document.getElementById('stats').textContent)", timeout=15000)
        check('signed out: app still opens from cache', True)
        page.wait_for_selector('#pwa-auth', timeout=12000)
        check('signed out: "Sign in again" offered', 'sign in again' in (page.text_content('#pwa-auth') or '').lower())
        page.click('nav button[data-v=manuals]'); page.fill('#q', 'lennox'); page.wait_for_timeout(1500)
        data_ok = page.evaluate("""Promise.all(['data.json','manuals.json','decoders.json'].map(u=>caches.match(u).then(r=>r.text()).then(t=>{JSON.parse(t);return true}).catch(()=>false)))""")
        check('signed out: cached data never replaced by the sign-in page', all(data_ok), str(data_ok))
        sign_href = page.evaluate("new URL('./?signin=1',location.href).href")
        r = page.request.get(sign_href, max_redirects=0)
        check('"Sign in" link reaches Access (not swallowed by SW)', r.status == 302 and 'cloudflareaccess.com' in r.headers.get('location', ''))
        page.request.get(BASE + '__access?on=0')
        page.fill('#q', '')

        # ---- 4. new version -> "Update available — Reload" ----
        swp = os.path.join(site, 'sw.js')
        with open(swp) as f:
            sw = f.read()
        with open(os.path.join(site, 'decoder.js'), 'a') as f:
            f.write('\n/* test update */\n')
        newv = 'test' + version[4:]
        sw = sw.replace(f'const VERSION = "{version}"', f'const VERSION = "{newv}"')
        sw = re.sub(r'(\["\./decoder\.js", ")[0-9a-f]+(", )(\d+)', lambda m: m.group(1) + 'ffffffffffffffff' + m.group(2) + str(int(m.group(3)) + 19), sw)
        with open(swp, 'w') as f:
            f.write(sw)
        page.goto(BASE + '#tools')
        page.evaluate('window.__sw=[]')
        page.evaluate("navigator.serviceWorker.getRegistration().then(r=>r.update())")
        page.wait_for_selector('#pwa-update', timeout=30000)
        check('update toast appears', 'Update available' in page.text_content('#pwa-update'))
        msgs = page.evaluate('window.__sw')
        d2 = [m for m in msgs if m.get('type') == 'precache-done']
        check('update re-uses unchanged files (downloads only what changed)', d2 and d2[0].get('files') == 1 and d2[0].get('reused', 0) >= n_pre - 1, json.dumps(d2[:1]))
        check('no forced reload: still the old version until Reload', page.evaluate("window.__sw.every(m=>m.type!=='activated')"))
        with page.expect_navigation(timeout=15000):
            page.click('#pwa-update button[data-pwa=reload]')
        page.wait_for_function("/codes ·/.test(document.getElementById('stats').textContent)", timeout=15000)
        keys = page.evaluate("caches.keys()")
        check('after Reload: new version active, old cache removed', keys == ['hvac-' + newv], str(keys))
        new_dec = page.evaluate("fetch('decoder.js').then(r=>r.text()).then(t=>t.includes('test update'))")
        check('after Reload: new file served', new_dec is True)
        check('no page errors', not errors, '; '.join(errors[:3]))
        ctx.close()

        # ---- 5. iPhone: Add to Home Screen sheet ----
        ios = br.new_context(viewport={'width': 390, 'height': 844}, user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', is_mobile=True, has_touch=True)
        ip = ios.new_page()
        ip.goto(BASE)
        ip.wait_for_selector('#pwa-install', timeout=10000)
        ip.click('#pwa-install button[data-pwa=install]')
        ip.wait_for_selector('#pwa-sheet')
        st = ip.text_content('#pwa-sheet')
        check('iPhone: install banner -> "Add to Home Screen" steps', 'Share' in st and 'Add to Home Screen' in st)
        ip.screenshot(path='/tmp/pwa-ios-sheet.png')
        ip.click('#pwa-sheet button[data-pwa=close-sheet]')
        ip.click('#pwa-install button[data-pwa=dismiss]')
        ip.reload(); ip.wait_for_timeout(800)
        check('iPhone: "Not now" remembered', ip.query_selector('#pwa-install') is None)
        ios.close()

        # standalone (installed): no install UI
        sa = br.new_context(viewport={'width': 390, 'height': 844}, user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')
        sa.add_init_script("Object.defineProperty(navigator,'standalone',{get:()=>true})")
        sp = sa.new_page(); sp.goto(BASE); sp.wait_for_timeout(1000)
        check('installed: no install banner', sp.query_selector('#pwa-install') is None)
        sa.close()
        br.close()


if __name__ == '__main__':
    main()
