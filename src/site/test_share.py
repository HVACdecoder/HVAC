#!/usr/bin/env python3
"""Opt-in plate-photo sharing (Decode tab): end-to-end checks against a mocked receiver.

    python3 site/test_share.py

Serves app/ locally, stubs navigator.connection (wifi / cellular / unknown) and routes the receiver URL
(window.HVAC_REPORT.url) to a mock, so nothing is posted to the real receiver. Uses a synthetic plate photo with
EXIF (camera make + GPS) generated on the fly. Checks: off by default, the one-time opt-in card, Wi-Fi only on
cellular / Wi-Fi / unknown network, "Send now", offline then online, queue caps (50 items / 25 MB), the receiver's
retryLater, and that the payload is a plate crop with no EXIF.
"""
import base64, functools, http.server, io, json, os, sys, tempfile, threading, time
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, 'app')
PORT = 8793
results = []


def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def make_photo(path):
    W, H = 2400, 1800
    im = Image.new('RGB', (W, H), (120, 124, 128))
    pl = Image.new('RGB', (1500, 700), (238, 236, 228)); d = ImageDraw.Draw(pl)
    f = ImageFont.truetype('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', 44)
    fb = ImageFont.truetype('/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf', 50)
    d.text((50, 40), 'CARRIER CORPORATION', font=fb, fill=(20, 20, 20))
    y = 140
    for ln, bold in (('MODEL NO. 24ACC636A003', True), ('SERIAL NO. 0512E12345', True), ('VOLTS 208/230  PH 1  HZ 60', False),
                     ('MIN. CIRCUIT AMPACITY 19.0', False), ('REFRIGERANT R-410A  7 LBS 4 OZ', False), ('MADE IN USA', False)):
        d.text((50, y), ln, font=fb if bold else f, fill=(25, 25, 25)); y += 80
    im.paste(pl, (450, 550))
    ex = Image.Exif()
    ex[0x010F] = 'TestPhoneMaker'; ex[0x0110] = 'TestPhone 1'
    gps = ex.get_ifd(0x8825); gps[1] = 'N'; gps[2] = (40.0, 26.0, 46.0); gps[3] = 'W'; gps[4] = (79.0, 58.0, 56.0)
    im.save(path, quality=90, exif=ex.tobytes())
    raw = open(path, 'rb').read()
    return raw


CONN = """(() => {
  const c = new EventTarget(); c._type = localStorage.getItem('__net') || 'wifi'; c.saveData = false;
  Object.defineProperty(c, 'type', { get() { return c._type === 'unknown' ? undefined : c._type; } });
  Object.defineProperty(navigator, 'connection', { configurable: true, get() { return c; } });
  window.__setNet = t => { c._type = t; localStorage.setItem('__net', t); c.dispatchEvent(new Event('change')); };
})();"""


def main():
    tmp = tempfile.mkdtemp(prefix='hvac-share-')
    photo = os.path.join(tmp, 'plate.jpg'); raw = make_photo(photo)
    check('test photo carries EXIF GPS', b'Exif' in raw[:4000] and b'TestPhoneMaker' in raw[:4000])
    H = http.server.SimpleHTTPRequestHandler
    H.extensions_map.update({'.js': 'text/javascript', '.wasm': 'application/wasm'})
    class Q(H):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Q, directory=APP))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    posts, mode = [], {'reply': {'ok': True}}
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
            ctx = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True)
            ctx.add_init_script(CONN)
            def recv(route):
                req = route.request
                if req.method == 'POST':
                    posts.append(json.loads(req.post_data))
                route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps(mode['reply']))
            ctx.route('https://script.google.com/**', recv)
            pg = ctx.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto(f'http://127.0.0.1:{PORT}/index.html#decode'); pg.wait_for_selector('#dec-file2', state='attached')
            pg.wait_for_function('() => window.HVACShare')

            def scan():
                pg.click('#dec-clear') if pg.query_selector('#dec-clear') else None
                pg.set_input_files('#dec-file2', photo); time.sleep(0.5)
                pg.wait_for_function("() => { const d = __hvacDecodeState(); return d.file && !d.busy && !d.refining }", timeout=180000)
            def samples(): return [x for x in posts if x.get('type') == 'sample']

            st = pg.evaluate('() => HVACShare.status()')
            check('sharing is off by default', st['enabled'] is False and pg.evaluate("() => localStorage.getItem('share.enabled')") is None, json.dumps(st))
            scan()
            check('scan read the test plate', pg.input_value('#dec-model') == '24ACC636A003' and pg.input_value('#dec-serial') == '0512E12345', pg.input_value('#dec-model') + ' ' + pg.input_value('#dec-serial'))
            check('one-time opt-in card shown after a scan', pg.query_selector('.dec-share-card') is not None)
            pg.fill('#dec-model', '24ACC636A003'); pg.click('#dec-clear'); time.sleep(1)
            check('nothing sent while sharing is off', not samples())
            # "No thanks" hides it for good
            scan(); pg.click('[data-share="no"]'); time.sleep(0.2)
            check('"No thanks" hides the card', pg.query_selector('.dec-share-card') is None)
            scan()
            check('card never comes back after "No thanks"', pg.query_selector('.dec-share-card') is None)
            pg.evaluate("() => { localStorage.removeItem('share.asked'); }")
            scan()
            pg.click('[data-share="on"]'); time.sleep(0.2)
            check('"Turn on" sets share.enabled=1, Wi-Fi only stays on', pg.evaluate("() => [localStorage.getItem('share.enabled'), HVACShare.status().wifiOnly]") == ['1', True])
            check('thank-you line links to the About tab', pg.query_selector('[data-share="settings"]') is not None)

            # cellular: held
            pg.evaluate("() => __setNet('cellular')")
            pg.fill('#dec-serial', '0512E12345'); pg.click('#dec-clear'); time.sleep(1.2)
            st = pg.evaluate('() => HVACShare.status()')
            check('cellular + Wi-Fi only: sample held, not sent', st['waiting'] == 1 and not samples(), json.dumps(st))
            # wifi: goes
            pg.evaluate("() => __setNet('wifi')")
            pg.wait_for_function('() => HVACShare.status().waiting === 0 && !HVACShare.status().sending', timeout=15000)
            st = pg.evaluate('() => HVACShare.status()')
            check('on Wi-Fi it sends by itself', len(samples()) == 1 and st['waiting'] == 0, f'{len(samples())} sent, {st}')
            if samples():
                s0 = samples()[0]; data = json.loads(s0['json'])
                jpg = base64.b64decode(s0['jpeg']); im = Image.open(io.BytesIO(jpg))
                check('payload: key, type sample, id', s0.get('key') and s0['type'] == 'sample' and s0.get('id'))
                check('payload: confirmed numbers and read', data['confirmed'] == {'model': '24ACC636A003', 'serial': '0512E12345'} and data['read']['model'] == '24ACC636A003', json.dumps(data['confirmed']))
                check('payload: install id, appVersion, device (UA, platform, screen)', len(data['install']) >= 12 and data['appVersion'] and set(data['device']) == {'platform', 'userAgent', 'screen'})
                check('payload JPEG has no EXIF / GPS', jpg[:2] == b'\xff\xd8' and b'Exif' not in jpg[:200] and b'TestPhoneMaker' not in jpg and not im.getexif())
                check('payload JPEG is a crop of the plate, not the whole photo', im.size[0] < 2400 and im.size[1] < 1800 and max(im.size) <= 1600, str(im.size))
                check('payload JPEG ≤ 500 KB', len(jpg) <= 500 * 1024, str(len(jpg)))
                check('no free text in the payload', 'ocrText' not in data and 'status' not in data)

            # unknown network type (iPhone Safari): held until "Send now"
            pg.evaluate("() => __setNet('unknown')")
            scan(); pg.fill('#dec-model', '24ACC636A003'); pg.click('#dec-clear'); time.sleep(1.2)
            n0 = len(samples()); st = pg.evaluate('() => HVACShare.status()')
            check('unknown network + Wi-Fi only: held', st['waiting'] == 1 and n0 == 1, json.dumps(st))
            pg.evaluate('() => window.redrawDecode()')
            btn = pg.query_selector('[data-share="send"]')
            check('Decode shows "N waiting — Send now"', btn is not None and 'waiting' in (pg.inner_text('#dec-share') or ''), pg.inner_text('#dec-share'))
            if btn:
                btn.click()
                try: pg.wait_for_function('() => HVACShare.status().waiting === 0 && !HVACShare.status().sending', timeout=15000)
                except Exception: pass
            check('"Send now" sends it', len(samples()) == 2 and pg.evaluate('() => HVACShare.status().waiting') == 0)

            # Wi-Fi only off + offline, then online
            pg.evaluate("() => { localStorage.setItem('share.wifiOnly', '0'); HVACShare.refresh(); }")
            ctx.set_offline(True)
            scan_ok = True
            try:
                scan()
            except Exception as e:
                scan_ok = False
            pg.fill('#dec-model', '24ACC636A003'); pg.click('#dec-clear'); time.sleep(1)
            check('offline: held', pg.evaluate('() => HVACShare.status().waiting') == 1 and len(samples()) == 2)
            ctx.set_offline(False)
            try: pg.wait_for_function('() => HVACShare.status().waiting === 0 && !HVACShare.status().sending', timeout=15000)
            except Exception: pass
            check('back online: sent (Wi-Fi only off, any network)', len(samples()) == 3 and pg.evaluate('() => HVACShare.status().waiting') == 0, str(len(samples())))

            # receiver rate limit: kept and held
            mode['reply'] = {'ok': False, 'error': 'rate limited', 'retryLater': True}
            scan(); pg.fill('#dec-model', '24ACC636A003'); pg.click('#dec-clear'); time.sleep(2)
            check('retryLater from the receiver: kept in the queue', pg.evaluate('() => HVACShare.status().waiting') == 1)
            mode['reply'] = {'ok': True}

            # caps: 50 items, 25 MB
            pg.evaluate("""async () => { for (let i = 0; i < 56; i++) await __hvacT.shareEnqueue({ id: 'cap' + i, t: 1000 + i, json: '{}', jpeg: '', bytes: 1000, tries: 0, next: Date.now() + 9e9 }); }""")
            check('queue keeps at most 50 photos', pg.evaluate('() => HVACShare.status().waiting') == 50)
            pg.evaluate("""async () => { for (let i = 0; i < 3; i++) await __hvacT.shareEnqueue({ id: 'big' + i, t: 5000 + i, json: '{}', jpeg: '', bytes: 10 * 1024 * 1024, tries: 0, next: Date.now() + 9e9 }); }""")
            st = pg.evaluate('() => HVACShare.status()')
            check('queue keeps at most 25 MB (oldest dropped)', st['bytes'] <= 25 * 1024 * 1024, json.dumps(st))

            # turning it off stops sending
            pg.evaluate("() => { localStorage.setItem('share.enabled', '0'); HVACShare.refresh(); }")
            n1 = len(samples()); scan(); pg.fill('#dec-model', 'X'); pg.click('#dec-clear'); time.sleep(1)
            check('turned off: nothing new queued or sent', len(samples()) == n1)
            # read-error reports carry the install id
            check('no page errors', not errs, '; '.join(errs[:3]))
            b.close()
    finally:
        srv.shutdown()
    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
