#!/usr/bin/env python3
"""Guided camera capture ("Scan with camera", app/camera.js): end-to-end checks in Chrome with a fake camera.

    python3 site/test_camera.py [--shots DIR]

Serves app/ locally and feeds Chrome's fake camera (--use-file-for-fake-video-capture) a Y4M video made on the fly
from a made-up rating plate (PIL, no real photos). The video plays, in a loop: too dark → shaking → glare spot →
plate far away → out of focus → text at 28° → good. Checks: the button, the live view, the status line for each
problem, the auto-capture, the read of the captured photo (model and serial), the opt-in sharing hook for a camera
photo, every camera track stopped (capture, Close, Esc, Back, tab change, app hidden, page hide), manual shutter with
auto-capture off (kept in localStorage) and no ImageCapture (video-frame burst), permission denied → message → photo
picker, no secure context → photo picker. --shots DIR saves phone-sized screenshots of the camera screen.
"""
import functools, http.server, json, os, shutil, sys, tempfile, threading, time
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageEnhance
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, 'app')
MODEL, SERIAL = '24ACC636A003', '0512E12345'
VW, VH, FPS = 1080, 1440, 5
results = []
SHOTS = sys.argv[sys.argv.index('--shots') + 1] if '--shots' in sys.argv else None


def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def plate():
    f = ImageFont.truetype('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', 52)
    fb = ImageFont.truetype('/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf', 60)
    pl = Image.new('RGB', (1500, 780), (238, 236, 228)); d = ImageDraw.Draw(pl)
    d.rectangle((8, 8, 1491, 771), outline=(30, 30, 30), width=5)
    d.text((50, 36), 'CARRIER CORPORATION', font=fb, fill=(20, 20, 20))
    y = 140
    for ln, bold in ((f'MODEL NO. {MODEL}', True), (f'SERIAL NO. {SERIAL}', True), ('VOLTS 208/230  PH 1  HZ 60', False),
                     ('MIN. CIRCUIT AMPACITY 19.0', False), ('REFRIGERANT R-410A  7 LBS 4 OZ', False), ('MADE IN USA', False)):
        d.text((50, y), ln, font=fb if bold else f, fill=(25, 25, 25)); y += 96
    return pl


def scene(pl, scale=0.7, dx=0, dy=0, glare=False):
    im = Image.new('RGB', (VW, VH), (118, 122, 126)); d = ImageDraw.Draw(im)
    for y in range(0, VH, 18): d.line((0, y, VW, y), fill=(104, 108, 112), width=3)   # cabinet louvres
    p = pl.resize((int(pl.width * scale), int(pl.height * scale)), Image.LANCZOS)
    x0, y0 = (VW - p.width) // 2 + dx, int(VH * 0.44) - p.height // 2 + dy
    im.paste(p, (x0, y0))
    if glare:
        g = Image.new('L', (VW, VH), 0); ImageDraw.Draw(g).ellipse((x0 + 330, y0 + 90, x0 + 750, y0 + 330), fill=255)
        g = g.filter(ImageFilter.GaussianBlur(14))
        im = Image.composite(Image.new('RGB', (VW, VH), (255, 255, 255)), im, g)
    return im


def write_y4m(path):
    pl = plate(); frames = []
    good = scene(pl)
    frames += [ImageEnhance.Brightness(good).enhance(0.12)] * 8                                   # too dark
    frames += [scene(pl, dx=(70 if i % 2 else -70), dy=(i % 3 - 1) * 40) for i in range(8)]       # shaking
    frames += [scene(pl, glare=True)] * 8                                                          # glare spot
    frames += [scene(pl, scale=0.22)] * 8                                                          # far away
    frames += [good.filter(ImageFilter.GaussianBlur(6))] * 8                                       # out of focus
    frames += [good.rotate(28, resample=Image.BICUBIC, fillcolor=(118, 122, 126))] * 8            # text far off level
    frames += [good] * 40                                                                          # good
    with open(path, 'wb') as f:
        f.write(f'YUV4MPEG2 W{VW} H{VH} F{FPS}:1 Ip A1:1 C420jpeg\n'.encode())
        cache = {}
        for im in frames:
            k = id(im)
            if k not in cache:
                # Y4M is read as video range (Y 16–235, Cb/Cr 16–240); PIL's YCbCr is full range
                y, u, v = im.convert('YCbCr').split()
                y = y.point(lambda t: 16 + t * 219 // 255)
                u, v = (c.resize((VW // 2, VH // 2), Image.BILINEAR).point(lambda t: 16 + t * 224 // 255) for c in (u, v))
                cache[k] = y.tobytes() + u.tobytes() + v.tobytes()
            f.write(b'FRAME\n'); f.write(cache[k])
    return len(frames)


# keep every camera stream the page opens, to check that each track gets stopped
STREAMS = """(() => {
  window.__camStreams = [];
  const md = navigator.mediaDevices; if (!md || !md.getUserMedia) return;
  const g = md.getUserMedia.bind(md);
  md.getUserMedia = c => g(c).then(s => { window.__camStreams.push(s); return s; });
  window.__liveTracks = () => window.__camStreams.reduce((n, s) => n + s.getTracks().filter(t => t.readyState === 'live').length, 0);
  // the status keys the camera screen showed, in order
  window.__camKeys = [];
  setInterval(() => { const s = window.HVACCamera && HVACCamera.state(); if (s && s.open && s.key && __camKeys[__camKeys.length - 1] !== s.key) __camKeys.push(s.key); }, 50);
  const c = new EventTarget(); Object.defineProperty(c, 'type', { get: () => 'wifi' }); c.saveData = false;
  Object.defineProperty(navigator, 'connection', { configurable: true, get() { return c; } });
})();"""

HIDE = """h => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => h ? 'hidden' : 'visible' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }"""


def main():
    tmp = tempfile.mkdtemp(prefix='hvac-cam-')
    vid = os.path.join(tmp, 'plate.y4m'); n = write_y4m(vid)
    check('fake camera video written', os.path.getsize(vid) > 1e6, f'{n} frames, {VW}x{VH}')
    H = http.server.SimpleHTTPRequestHandler
    H.extensions_map.update({'.js': 'text/javascript', '.wasm': 'application/wasm'})
    class Q(H):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=APP))   # any free port
    PORT = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{PORT}/index.html#decode'
    posts = []
    fake = ['--use-fake-device-for-media-stream', f'--use-file-for-fake-video-capture={vid}']
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=fake + ['--use-fake-ui-for-media-stream'])

        def new_page(scheme='light', extra=None):
            ctx = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, device_scale_factor=2, color_scheme=scheme)
            ctx.add_init_script(STREAMS)
            if extra: ctx.add_init_script(extra)
            def recv(route):
                if route.request.method == 'POST': posts.append(json.loads(route.request.post_data))
                route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{"ok":true}')
            ctx.route('https://script.google.com/**', recv)
            pg = ctx.new_page(); pg.errs = []
            pg.on('pageerror', lambda e: pg.errs.append(str(e)))
            pg.goto(url); pg.wait_for_selector('#dec-file2', state='attached')
            return ctx, pg

        def open_cam(pg):
            pg.click('#dec-cam')
            pg.wait_for_function('() => HVACCamera.state().live && HVACCamera.state().stats.ticks > 2', timeout=20000)

        # ---- 1. auto-capture end to end, with plate sharing turned on
        ctx, pg = new_page(extra="localStorage.setItem('share.enabled','1');localStorage.setItem('share.asked','yes');")
        btn = pg.query_selector('#dec-cam')
        check('"Scan with camera" button shown; photo buttons kept', btn is not None and pg.query_selector('#dec-file') and pg.query_selector('#dec-file2') and 'Scan with camera' in btn.inner_text())
        t0 = time.time(); open_cam(pg)
        st = pg.evaluate('() => HVACCamera.state()')
        check('camera opens full screen with a live track', st['live'] and pg.evaluate("() => { const r = document.querySelector('.cam').getBoundingClientRect(); return r.width === innerWidth && r.height === innerHeight }"), f"video {st['stats'].get('video')} track {st['stats'].get('track')}")
        check('video element is playsinline + muted', pg.evaluate("() => { const v = document.querySelector('.cam-video'); return v.muted && v.hasAttribute('playsinline') && v.autoplay }"))
        check('auto-capture on by default', st['auto'] is True and pg.get_attribute('[data-cam="auto"]', 'aria-pressed') == 'true')
        ms = []
        for _ in range(8): ms.append(pg.evaluate('() => HVACCamera.state().stats.ms')); pg.wait_for_timeout(210)
        ms.sort()
        check('checks run fast (median check < 40 ms)', ms[len(ms) // 2] < 40, f'{ms} ms')
        pg.wait_for_function('() => !HVACCamera.isOpen()', timeout=40000)
        took = time.time() - t0
        keys = pg.evaluate('() => __camKeys')
        print('  statuses shown:', ' → '.join(keys))
        for k, label in (('dark', 'Too dark'), ('move', 'Hold steady'), ('glare', 'Glare'), ('closer', 'Move closer'), ('blur', 'focusing'), ('level', 'Turn the phone to line up the text'), ('good', 'Looks good')):
            check(f'status "{label}" shown for that part of the video', k in keys)
        ds = pg.evaluate('() => { const d = __hvacDecodeState(); return { capture: d.capture, file: d.file && { name: d.file.name, type: d.file.type, size: d.file.size } } }')
        cap = ds['capture'] or {}
        check('auto-capture fired after the good frames', cap.get('auto') is True and cap.get('checks', {}).get('key') == 'good', f"{took:.1f}s after open, source {cap.get('source')} {cap.get('w')}x{cap.get('h')}")
        check('photo is full camera resolution', (cap.get('w'), cap.get('h')) in ((VW, VH), (VH, VW)) or (cap.get('w') or 0) * (cap.get('h') or 0) >= VW * VH, f"{cap.get('w')}x{cap.get('h')}")
        check('every camera track stopped after capture', pg.evaluate('() => __liveTracks()') == 0 and pg.query_selector('.cam') is None)
        check('focus back on the page', pg.evaluate("() => document.activeElement && document.activeElement.id") == 'dec-cam')
        pg.wait_for_function("() => { const d = __hvacDecodeState(); return d.file && !d.busy && !d.refining }", timeout=180000)
        check('captured photo goes through the normal read', pg.input_value('#dec-model') == MODEL and pg.input_value('#dec-serial') == SERIAL, pg.input_value('#dec-model') + ' / ' + pg.input_value('#dec-serial'))
        check('photo shown like an uploaded one', pg.query_selector('.dec-img') is not None)
        # sharing hook: confirm and clear → one training sample, same as for a chosen photo
        pg.fill('#dec-model', MODEL); pg.click('#dec-clear')
        for _ in range(60):
            samples = [x for x in posts if x.get('type') == 'sample']
            if samples: break
            pg.wait_for_timeout(250)
        sd = json.loads(samples[0]['json']) if samples else {}
        check('opt-in sharing hook works for a camera photo', len(samples) == 1 and sd.get('confirmed') == {'model': MODEL, 'serial': SERIAL}, json.dumps(sd.get('confirmed')))
        check('no page errors (auto run)', not pg.errs, '; '.join(pg.errs)[:200])
        ctx.close()

        # ---- 1b. takePhoto comes back turned 90° (some Android phones): turned back before the read
        ROT = """(() => { if (!window.ImageCapture) return; const tp = ImageCapture.prototype.takePhoto;
          ImageCapture.prototype.takePhoto = async function (s) { const b = await tp.call(this, s), i = await createImageBitmap(b), c = document.createElement('canvas');
            c.width = i.height; c.height = i.width; const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(Math.PI / 2); x.drawImage(i, -i.width / 2, -i.height / 2);
            return new Promise(r => c.toBlob(r, 'image/jpeg', 0.95)); }; })();"""
        ctx, pg = new_page(extra=ROT)
        open_cam(pg); pg.wait_for_function('() => !HVACCamera.isOpen()', timeout=40000)
        cap = pg.evaluate('() => __hvacDecodeState().capture') or {}
        check('sideways takePhoto result is turned back to match the live view', cap.get('source') == 'takePhoto' and cap.get('turned') == 270 and (cap.get('w'), cap.get('h')) == (VW, VH), json.dumps({k: cap.get(k) for k in ('source', 'turned', 'w', 'h')}))
        pg.wait_for_function("() => { const d = __hvacDecodeState(); return d.file && !d.busy && !d.refining }", timeout=180000)
        check('…and reads', pg.input_value('#dec-model') == MODEL and pg.input_value('#dec-serial') == SERIAL, pg.input_value('#dec-model') + ' / ' + pg.input_value('#dec-serial'))
        ctx.close()

        # ---- 2. auto-capture off + no ImageCapture: manual shutter, video-frame burst; close paths
        ctx, pg = new_page(scheme='dark', extra="delete window.ImageCapture;")
        open_cam(pg)
        pg.click('[data-cam="auto"]')
        check('auto-capture off is kept in localStorage', pg.evaluate("() => localStorage.getItem('hvac-cam-auto')") == '0' and pg.get_attribute('[data-cam="auto"]', 'aria-pressed') == 'false')
        pg.wait_for_function("() => HVACCamera.state().key === 'good'", timeout=30000); time.sleep(1.5)
        check('no auto-capture while it is off', pg.evaluate('() => HVACCamera.isOpen()') and 'tap the button' in pg.inner_text('.cam-status'), pg.inner_text('.cam-status'))
        if SHOTS: pg.screenshot(path=os.path.join(SHOTS, 'camera_dark.png'))
        pg.click('[data-cam="shoot"]')
        pg.wait_for_function('() => !HVACCamera.isOpen()', timeout=15000)
        cap = pg.evaluate('() => __hvacDecodeState().capture') or {}
        check('manual shutter without ImageCapture: sharpest video frame', cap.get('how') == 'manual' and cap.get('source') == 'video' and cap.get('w') == VW and cap.get('h') == VH, json.dumps({k: cap.get(k) for k in ('how', 'source', 'w', 'h', 'sharp')}))
        check('tracks stopped after manual capture', pg.evaluate('() => __liveTracks()') == 0)
        pg.wait_for_function("() => { const d = __hvacDecodeState(); return d.file && !d.busy && !d.refining }", timeout=180000)
        check('manual capture read', pg.input_value('#dec-model') == MODEL and pg.input_value('#dec-serial') == SERIAL, pg.input_value('#dec-model') + ' / ' + pg.input_value('#dec-serial'))
        # close paths
        open_cam(pg); pg.click('[data-cam="close"]'); time.sleep(0.3)
        check('Close stops the camera', not pg.evaluate('() => HVACCamera.isOpen()') and pg.evaluate('() => __liveTracks()') == 0)
        open_cam(pg); pg.keyboard.press('Escape'); time.sleep(0.3)
        check('Esc stops the camera', not pg.evaluate('() => HVACCamera.isOpen()') and pg.evaluate('() => __liveTracks()') == 0)
        open_cam(pg); pg.go_back(); time.sleep(0.6)
        check('Back button stops the camera and stays on Decode', not pg.evaluate('() => HVACCamera.isOpen()') and pg.evaluate('() => __liveTracks()') == 0 and pg.url.endswith('#decode'), pg.url)
        open_cam(pg); pg.evaluate(HIDE, True); time.sleep(0.3)
        check('app hidden: camera paused, tracks stopped', pg.evaluate('() => HVACCamera.isOpen()') and pg.evaluate('() => __liveTracks()') == 0, pg.evaluate('() => HVACCamera.state().status'))
        pg.evaluate(HIDE, False)
        pg.wait_for_function('() => HVACCamera.state().live', timeout=15000)
        check('app visible again: camera restarts', pg.evaluate('() => __liveTracks()') == 1)
        pg.evaluate("() => { location.hash = '#codes' }"); time.sleep(0.6)
        check('tab change stops the camera', not pg.evaluate('() => HVACCamera.isOpen()') and pg.evaluate('() => __liveTracks()') == 0)
        pg.evaluate("() => { location.hash = '#decode' }"); pg.wait_for_selector('#dec-cam'); open_cam(pg)
        pg.evaluate("() => dispatchEvent(new PageTransitionEvent('pagehide'))"); time.sleep(0.3)
        check('page hide stops the camera', not pg.evaluate('() => HVACCamera.isOpen()') and pg.evaluate('() => __liveTracks()') == 0)
        check('no page errors (manual run)', not pg.errs, '; '.join(pg.errs)[:200])
        ctx.close()

        # ---- 3. screenshot, light theme
        if SHOTS:
            ctx, pg = new_page(extra="localStorage.setItem('hvac-cam-auto','0');")
            open_cam(pg); pg.wait_for_function("() => HVACCamera.state().key === 'good'", timeout=30000); time.sleep(0.5)
            pg.screenshot(path=os.path.join(SHOTS, 'camera_light.png'))
            pg.wait_for_function("() => HVACCamera.state().key === 'glare' || HVACCamera.state().key === 'dark'", timeout=30000)
            pg.wait_for_function("() => HVACCamera.state().key === 'glare'", timeout=30000); time.sleep(0.3)
            pg.screenshot(path=os.path.join(SHOTS, 'camera_glare.png'))
            pg.click('[data-cam="close"]')
            pg.screenshot(path=os.path.join(SHOTS, 'decode_tab.png'))
            ctx.close()

        # ---- 4. no secure context → the regular photo picker opens straight away
        ctx, pg = new_page(extra="Object.defineProperty(window, 'isSecureContext', { value: false });")
        with pg.expect_file_chooser(timeout=5000) as fc:
            pg.click('#dec-cam')
        check('no secure context: photo picker opens instead', fc.value is not None and not pg.evaluate('() => HVACCamera.isOpen()'))
        check('…with a short note why', 'secure' in pg.inner_text('#dec-res') + pg.inner_text('#dec-scan'), (pg.inner_text('#dec-scan') + pg.inner_text('#dec-res'))[:120])
        ctx.close()
        b.close()

        # ---- 5. camera permission denied → friendly message → photo picker
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=fake + ['--deny-permission-prompts'])
        ctx, pg = new_page()
        pg.click('#dec-cam')
        pg.wait_for_selector('.cam-msg:not([hidden])', timeout=10000)
        msg = pg.inner_text('.cam-msg')
        check('permission denied: friendly message', 'Camera access is off' in msg, msg.replace('\n', ' ')[:100])
        if SHOTS: pg.screenshot(path=os.path.join(SHOTS, 'camera_denied.png'))
        with pg.expect_file_chooser(timeout=5000) as fc:
            pg.click('[data-cam="picker"]')
        check('permission denied: "Take photo instead" opens the photo picker', fc.value is not None and not pg.evaluate('() => HVACCamera.isOpen()'))
        check('no page errors (denied)', not pg.errs, '; '.join(pg.errs)[:200])
        ctx.close(); b.close()
    srv.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)
    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
