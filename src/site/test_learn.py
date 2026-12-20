#!/usr/bin/env python3
"""Fix-it feedback (app/learn.js + decode-ui.js): the scanner learns from the person's own corrections.

    python3 site/test_learn.py

Serves app/ locally, makes made-up Carrier-style plate photos on the fly (no real photos or real numbers), and routes
the receiver URL to a mock, so nothing reaches the real receiver. Checks:
  - read -> edit the serial into a plausible misread fix -> leave the field: the correction is remembered (field, brand
    family, read, corrected, level, how), with a short "Got it — will watch for B vs S on Carrier serials." note
  - a wholesale replacement (a different number typed over it) is not learned; diff() rules (≤3 swaps, one add/drop)
  - a second, different plate whose read has the same mix-up: the learned swap is applied and shown as "check" (never
    sure), with the read as seen one tap away
  - a sure read is never changed by a learned swap
  - About -> Settings shows how many corrections are remembered; "Forget corrections" clears them
  - sharing on: the queued sample carries the correction; Wi-Fi only still holds it on cellular; sharing off: nothing sent
"""
import functools, http.server, json, os, sys, tempfile, threading, time
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, 'app')
PORT = 8796
results = []


def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def make_photo(path, model, serial):
    """A made-up plate: Carrier-style model and serial formats, invented numbers."""
    W, H = 2400, 1800
    im = Image.new('RGB', (W, H), (120, 124, 128))
    pl = Image.new('RGB', (1500, 700), (238, 236, 228)); d = ImageDraw.Draw(pl)
    f = ImageFont.truetype('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', 44)
    fb = ImageFont.truetype('/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf', 50)
    d.text((50, 40), 'CARRIER CORPORATION', font=fb, fill=(20, 20, 20))
    y = 140
    for ln, bold in ((f'MODEL NO. {model}', True), (f'SERIAL NO. {serial}', True), ('VOLTS 208/230  PH 1  HZ 60', False),
                     ('MIN. CIRCUIT AMPACITY 19.0', False), ('REFRIGERANT R-410A  7 LBS 4 OZ', False), ('MADE IN USA', False)):
        d.text((50, y), ln, font=fb if bold else f, fill=(25, 25, 25)); y += 80
    im.paste(pl, (450, 550))
    im.save(path, quality=90)


CONN = """(() => {
  const c = new EventTarget(); c._type = localStorage.getItem('__net') || 'wifi'; c.saveData = false;
  Object.defineProperty(c, 'type', { get() { return c._type === 'unknown' ? undefined : c._type; } });
  Object.defineProperty(navigator, 'connection', { configurable: true, get() { return c; } });
  window.__setNet = t => { c._type = t; localStorage.setItem('__net', t); c.dispatchEvent(new Event('change')); };
})();"""


def main():
    tmp = tempfile.mkdtemp(prefix='hvac-learn-')
    # A: the plant letter printed as an "8" (reads as B, which also fits; the person fixes it to S)
    # B: another made-up unit with the same mix-up; C: a clean plate that reads "sure"
    A, B, C = (os.path.join(tmp, n) for n in ('a.jpg', 'b.jpg', 'c.jpg'))
    make_photo(A, '24ACC636A003', '0512812345')
    make_photo(B, '24ACC636A003', '4518876543')
    make_photo(C, '24ACC636A003', '0512E12345')
    H = http.server.SimpleHTTPRequestHandler
    H.extensions_map.update({'.js': 'text/javascript', '.wasm': 'application/wasm'})
    class Q(H):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Q, directory=APP))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    posts = []
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
            ctx = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True)
            ctx.add_init_script(CONN)
            def recv(route):
                if route.request.method == 'POST':
                    posts.append(json.loads(route.request.post_data))
                route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{"ok":true}')
            ctx.route('https://script.google.com/**', recv)
            pg = ctx.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto(f'http://127.0.0.1:{PORT}/index.html#decode'); pg.wait_for_selector('#dec-file2', state='attached')
            pg.wait_for_function('() => window.HVACShare && window.HVACLearn')
            # (no opt-in card in the way)
            pg.evaluate("() => localStorage.setItem('share.asked', 'no')")

            def scan(path):
                if pg.query_selector('#dec-clear'): pg.click('#dec-clear')
                pg.set_input_files('#dec-file2', path); time.sleep(0.5)
                pg.wait_for_function("() => { const d = __hvacDecodeState(); return d.file && !d.busy && !d.refining }", timeout=180000)
            def state():
                return pg.evaluate("""() => { const d = __hvacDecodeState(); return { model: d.model, serial: d.serial, unsure: d.unsure || {}, guess: d.guess || {},
                    readOf: d.readOf || {}, learned: d.trace && d.trace.learned || null, level: d.trace && d.trace.level, status: d.status, alt: Object.keys(d.alt || {}) } }""")
            def edit(field, value):
                pg.fill('#dec-' + field, value); pg.press('#dec-' + field, 'Tab'); time.sleep(0.2)
            def samples(): return [x for x in posts if x.get('type') == 'sample']
            learn = lambda: pg.evaluate('() => HVACLearn.list()')

            # ---- diff rules (pure)
            dd = pg.evaluate("""() => ({ swap: HVACLearn.diff('0512B12345', '0512S12345'), three: HVACLearn.diff('AB12C34D56', 'A812C3AD5G'),
                four: HVACLearn.diff('AB12C34D56', '8812C3AD5G'), other: HVACLearn.diff('0512B12345', '9876A54321'), missed: HVACLearn.diff('051212345', '0512S12345'),
                extra: HVACLearn.diff('0512SS12345', '0512S12345'), two: HVACLearn.diff('0512B1234', '0512S12345'), same: HVACLearn.diff('0512S12345', '0512s-12345') })""")
            check('diff: one swap is a misread', dd['swap'] and dd['swap']['kind'] == 'swap' and dd['swap']['pairs'] == [{'i': 4, 'from': 'B', 'to': 'S'}], json.dumps(dd['swap']))
            check('diff: three swaps still count, four do not', dd['three'] and len(dd['three']['pairs']) == 3 and dd['four'] is None)
            check('diff: a different number typed over it is not a misread', dd['other'] is None)
            check('diff: one character missed / one extra count; add + change does not', dd['missed'] and dd['missed']['kind'] == 'missed' and dd['extra'] and dd['extra']['kind'] == 'extra' and dd['two'] is None)
            check('diff: same value (case, dashes) is no correction', dd['same'] is None)

            # ---- read -> edit -> use: learned
            scan(A)
            s = state(); r0 = s['readOf'].get('serial', {})
            check('plate A: serial read with the 8/B in the plant slot, not sure', r0.get('read', '')[:4] == '0512' and r0.get('read', '')[4:5] in ('B', '8') and r0.get('level') != 'ok', json.dumps(r0))
            check('nothing learned before an edit', learn() == [])
            edit('serial', '0512S12345')
            L = learn()
            e = L[0] if L else {}
            check('editing the serial and leaving the field records one correction', len(L) == 1, json.dumps(L))
            check('correction: field, brand family, read, corrected, level, confidence, how',
                  e.get('field') == 'serial' and e.get('brandFamily') == 'carrier' and e.get('read') == r0.get('read') and e.get('corrected') == '0512S12345'
                  and e.get('level') == r0.get('level') and isinstance(e.get('ocrConfidence'), (int, float)) and e.get('how') == 'auto', json.dumps(e))
            check('correction: the confusion pair, in a letter slot of the format', e.get('pairs') and e['pairs'][0]['to'] == 'S' and e['pairs'][0]['cls'] == 'L', json.dumps(e.get('pairs')))
            note = pg.evaluate("() => { const n = document.getElementById('dec-learn-note'); return n && !n.hidden ? n.textContent : '' }")
            check('a short note says what will be watched for', note.startswith('Got it — will watch for') and ' vs S' in note and 'Carrier serials' in note, note)
            # editing the same field again replaces it (no double count); a wholesale replacement is not learned
            edit('serial', '0512S12345')
            check('leaving the field again with the same value adds nothing', len(learn()) == 1)
            edit('model', '58STA090')
            check('a different model typed over the read is not learned', len(learn()) == 1 and all(x['field'] == 'serial' for x in learn()))
            edit('model', '24ACC636A003')

            # ---- a second, different plate with the same mix-up: learned swap applied, "check" only
            scan(B)
            s = state()
            check('plate B: learned swap applied (B/8 -> S in the plant slot)', s['serial'] == '4518S76543' and s['learned'] and s['learned'].get('serial', {}).get('to') == '4518S76543', json.dumps({k: s[k] for k in ('serial', 'learned', 'level')}))
            check('plate B: shown as "check", never sure', s['unsure'].get('serial') == 'check' and s['level'].get('serial') != 'ok')
            check('plate B: the status says why', 'you’ve fixed' in (s['status'] or ''), s['status'])
            pg.evaluate('() => window.redrawDecode()')
            chip = pg.query_selector('[data-use-alt="serial"]')
            check('plate B: the read as seen is one tap away', chip is not None and 'as seen' in chip.inner_text(), chip.inner_text() if chip else '')
            check('plate B: the field is marked "not sure"', pg.eval_on_selector('#dec-serial', 'e => e.classList.contains("dec-unsure")'))

            # ---- a sure read is never changed
            pg.evaluate("""() => { for (let i = 0; i < 3; i++) HVACLearn.record({ field: 'serial', brandFamily: 'carrier', read: '0512E12345', corrected: '0512F12345', slots: ['L'], level: 'check', how: 'auto' }); }""")
            n_before = len(learn())
            scan(C)
            s = state()
            check('a sure read is never changed by a learned swap', s['serial'] == '0512E12345' and not s['unsure'].get('serial') and not (s['learned'] or {}).get('serial') and s['level'].get('serial') == 'ok', json.dumps({k: s[k] for k in ('serial', 'learned', 'level')}))
            check('an untouched read records nothing', len(learn()) == n_before)

            # ---- About -> Settings: count and Forget
            pg.click('nav button[data-v="about"]'); pg.wait_for_selector('#abt-learn')
            txt = pg.inner_text('#abt-learn')
            check('About shows how many corrections are remembered', f'{n_before} corrections remembered' in txt, txt)
            pg.click('#abt-learn-forget'); time.sleep(0.2)
            txt = pg.inner_text('#abt-learn')
            check('"Forget corrections" clears them', pg.evaluate('() => HVACLearn.count()') == 0 and pg.evaluate("() => localStorage.getItem('learn.v1')") is None and 'no corrections remembered' in txt.lower(), txt)
            check('Forget button is disabled when there is nothing to forget', pg.eval_on_selector('#abt-learn-forget', 'e => e.disabled'))
            pg.click('nav button[data-v="decode"]'); pg.wait_for_selector('#dec-file2', state='attached')
            # after forgetting, plate B is read as before (no learned swap)
            scan(B)
            s = state()
            check('after forgetting, no learned swap is applied', not (s['learned'] or {}).get('serial') and 'S' not in s['readOf'].get('serial', {}).get('read', '')[4:5], json.dumps(s['readOf'].get('serial')))

            # ---- sharing on: the sample carries the correction; Wi-Fi only still holds it on cellular
            check('nothing was sent while sharing was off', not samples())
            pg.evaluate("() => { localStorage.setItem('share.enabled', '1'); __setNet('cellular'); }")
            scan(A)
            ra = state()['readOf'].get('serial', {})
            edit('serial', '0512S12345')
            pg.click('#dec-clear'); time.sleep(1.2)
            st = pg.evaluate('() => HVACShare.status()')
            check('sharing on + Wi-Fi only + cellular: sample held, nothing sent', st['waiting'] == 1 and not samples(), json.dumps(st))
            pg.evaluate("() => __setNet('wifi')")
            pg.wait_for_function('() => HVACShare.status().waiting === 0 && !HVACShare.status().sending', timeout=15000)
            sm = samples()
            check('on Wi-Fi the sample goes', len(sm) == 1, str(len(sm)))
            if sm:
                data = json.loads(sm[0]['json'])
                cs = data.get('corrections') or []
                c0 = cs[0] if cs else {}
                check('sample JSON carries the correction (read vs corrected, field, level, how)',
                      len(cs) == 1 and c0.get('field') == 'serial' and c0.get('read') == ra.get('read') and c0.get('corrected') == '0512S12345'
                      and c0.get('level') == ra.get('level') and c0.get('how') == 'auto' and 'brandFamily' in c0 and 'ocrConfidence' in c0, json.dumps(cs))
                check('sample JSON still has the confirmed numbers', data['confirmed']['serial'] == '0512S12345')
            # sharing off: learned locally, nothing sent
            n_sent = len(samples())
            pg.evaluate("() => { localStorage.setItem('share.enabled', '0'); HVACShare.refresh(); }")
            pg.evaluate('() => HVACLearn.forget()')
            scan(A); edit('serial', '0512S12345'); pg.click('#dec-clear'); time.sleep(1.2)
            check('sharing off: the correction is still remembered on the phone', len(learn()) == 1)
            check('sharing off: nothing queued or sent', len(samples()) == n_sent and pg.evaluate('() => HVACShare.status().waiting') == 0)
            check('no page errors', not errs, '; '.join(errs[:3]))
            b.close()
    finally:
        srv.shutdown()
    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
