#!/usr/bin/env python3
"""Detection rate and timing of app/barcode.js on synthetic rating-plate photos, in Chrome via Playwright.

    python3 scripts/build_site.py                              # barcode.js + barcode/ are copied into dist/site
    python3 scripts/barcode_synth.py /tmp/bc_test              # ~240 test images + manifest.json (once)
    python3 site/test_barcode.py /tmp/bc_test [--engine wasm|auto|mock|main|both|wasm,mock] [--budget 1500] [--unlimited] [--only plate] [--json out.json]

Serves dist/site with site/serve_local.mjs, opens a blank page on that origin that loads barcode.js, and scans every
image (fetched as a Blob, so JPEG decoding is part of the time, as in the app). --engine wasm hides BarcodeDetector
(forces the WASM path); auto uses BarcodeDetector when the browser has it; mock installs a stand-in
BarcodeDetector (zxing, one read of the whole image) to exercise the native path and its WASM fallback;
main hides OffscreenCanvas too (no worker: the WASM path runs on the page, as on Safari < 16.4). Prints a table per set/condition.
"""
import argparse, collections, json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8793
BASE = f'http://localhost:{PORT}/'
# A stand-in BarcodeDetector (single read of the whole image with zxing) to exercise the native code path,
# its box mapping and its WASM fallback: headless Linux Chrome has no BarcodeDetector.
MOCK = r'''
window.BarcodeDetector = class {
  static async getSupportedFormats() { return ['code_128','code_39','itf','data_matrix','qr_code','pdf417','ean_13']; }
  constructor(o) { this.f = o && o.formats; }
  async detect(src) {
    if (!window.__zx) window.__zx = (async () => {
      if (!window.ZXingWASM) await new Promise((r, j) => { const s = document.createElement('script'); s.src = 'barcode/zxing-reader.js'; s.onload = r; s.onerror = j; document.head.appendChild(s); });
      const b = await (await fetch('barcode/zxing_reader.wasm')).arrayBuffer();
      await ZXingWASM.prepareZXingModule({ overrides: { wasmBinary: b }, fireImmediately: true }); return ZXingWASM; })();
    const zx = await window.__zx, w = src.width, h = src.height, c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.drawImage(src, 0, 0);
    const rs = await zx.readBarcodes(g.getImageData(0, 0, w, h), { formats: ['Code128','Code39','ITF','DataMatrix','QRCode','PDF417'], tryHarder: true });
    const map = { Code128:'code_128', Code39:'code_39', Code39Ext:'code_39', Code39Std:'code_39', ITF:'itf', DataMatrix:'data_matrix', QRCode:'qr_code', PDF417:'pdf417' };
    return rs.filter(r => r.isValid).map(r => { const p = r.position, pts = [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft], xs = pts.map(q => q.x), ys = pts.map(q => q.y);
      return { rawValue: r.text, format: map[r.format] || 'unknown', cornerPoints: pts, boundingBox: { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) } }; });
  }
};
'''
PAGE = '<!doctype html><meta charset="utf-8"><title>barcode test</title><script src="barcode.js"></script>'


def run_engine(pw, args, man, engine):
    browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = browser.new_context()
    if engine == 'mock':
        ctx.add_init_script(MOCK)
    if engine == 'main':   # old Safari: no OffscreenCanvas -> no worker, WASM runs on the page between passes
        ctx.add_init_script('delete window.BarcodeDetector; delete window.OffscreenCanvas;')
    if engine == 'wasm':
        ctx.add_init_script('try{delete window.BarcodeDetector}catch(e){}; window.BarcodeDetector=undefined; delete window.BarcodeDetector;')
    page = ctx.new_page()
    page.route(BASE + '__bctest.html', lambda r: r.fulfill(status=200, content_type='text/html', body=PAGE))
    def img_route(route):
        name = route.request.url.split('/__bcimg/', 1)[1]
        p = os.path.join(args.dir, os.path.basename(name))
        route.fulfill(status=200, content_type='image/jpeg' if p.endswith('.jpg') else 'image/png', body=open(p, 'rb').read())
    page.route(BASE + '__bcimg/*', img_route)
    page.goto(BASE + '__bctest.html')
    native = page.evaluate("'BarcodeDetector' in window ? BarcodeDetector.getSupportedFormats().then(f=>f.join(',')) : 'none'")
    t = time.time()
    info = page.evaluate("HVACBarcode.ready(%s).then(r=>r)" % ('{engine:"wasm"}' if engine in ('wasm', 'main') else '{}'))
    print(f'[{engine}] BarcodeDetector: {native}; ready -> {info} ({(time.time()-t)*1000:.0f} ms incl. page)', flush=True)
    rows = []
    budget = 1e9 if args.unlimited else args.budget
    for i, m in enumerate(man):
        r = page.evaluate("""async ([f, budget, engine]) => {
            const b = await (await fetch('__bcimg/' + f)).blob();
            const t0 = performance.now();
            const bmp = await createImageBitmap(b); const tDec = performance.now() - t0; bmp.close();
            const stats = {};
            const t1 = performance.now();
            const res = await HVACBarcode.scan(b, {budgetMs: budget, stats, engine: (engine === 'wasm' || engine === 'main') ? 'wasm' : 'auto'});
            return {ms: performance.now() - t1, dec: tDec, res: res.map(x => ({text: x.text, format: x.format, kind: x.kind, parsed: x.parsed, box: x.box, pass: x.pass})), stats};
        }""", [m['file'], budget, engine])
        got = [x['text'] for x in r['res']]
        hit = [e for e in m['expect'] if e in got]
        extra = [g for g in got if g not in m['expect']]
        badbox = []
        for e, bx in zip(m['expect'], m.get('boxes') or []):
            for x in r['res']:
                if x['text'] == e:
                    cx, cy = x['box']['x'] + x['box']['w'] / 2, x['box']['y'] + x['box']['h'] / 2
                    if not (bx[0] - 20 <= cx <= bx[0] + bx[2] + 20 and bx[1] - 20 <= cy <= bx[1] + bx[3] + 20): badbox.append((e, x['box'], bx))
        if badbox: print('  BOX MISMATCH', m['file'], badbox, flush=True)
        rows.append({**m, 'engine': engine, 'ms': r['ms'], 'dec': r['dec'], 'hit': len(hit), 'n': len(m['expect']), 'extra': extra, 'badbox': len(badbox), 'boxed': len([1 for e, _ in zip(m['expect'], m.get('boxes') or []) if e in got]), 'res': r['res'], 'stats': r['stats']})
        if args.verbose or (len(hit) < len(m['expect'])) or extra:
            print(f"  {m['file']:40s} {len(hit)}/{len(m['expect'])} {r['ms']:6.0f}ms  got={got} extra={extra} passes={[p['name'] for p in r['stats'].get('passes', [])]}", flush=True)
    browser.close()
    return rows


def table(rows):
    g = collections.OrderedDict()
    for r in rows:
        g.setdefault((r['engine'], r['set'], r['cond']), []).append(r)
    print(f"\n{'engine':6s} {'set':8s} {'condition':14s} {'images':>6s} {'codes found':>12s} {'rate':>6s} {'false+':>6s} {'median ms':>9s} {'max ms':>7s}")
    tot = collections.defaultdict(lambda: [0, 0, 0, []])
    for (eng, st, cond), rs in g.items():
        n = sum(r['n'] for r in rs); h = sum(r['hit'] for r in rs); fp = sum(len(r['extra']) for r in rs)
        ms = sorted(r['ms'] for r in rs)
        rate = f'{100*h/n:.0f}%' if n else '-'
        print(f'{eng:6s} {st:8s} {cond:14s} {len(rs):6d} {h:>5d}/{n:<6d} {rate:>6s} {fp:6d} {ms[len(ms)//2]:9.0f} {ms[-1]:7.0f}')
        t = tot[(eng, st)]; t[0] += n; t[1] += h; t[2] += fp; t[3] += ms
    print()
    for (eng, st), (n, h, fp, ms) in tot.items():
        ms.sort()
        print(f"TOTAL {eng:6s} {st:8s}: {h}/{n} codes ({100*h/max(1,n):.0f}%), false+ {fp}, median {ms[len(ms)//2]:.0f} ms, p90 {ms[int(len(ms)*0.9)]:.0f} ms, max {ms[-1]:.0f} ms")
    fmt = collections.defaultdict(lambda: [0, 0])
    for r in rows:
        for f, e in zip(r['fmt'].split('+'), r['expect']):
            k = (r['engine'], r['set'], f); fmt[k][0] += 1; fmt[k][1] += e in [x['text'] for x in r['res']]
    print(f"\nbox check (untransformed plates): {sum(r['boxed'] for r in rows) - sum(r['badbox'] for r in rows)}/{sum(r['boxed'] for r in rows)} found codes have their box centre inside the pasted symbol")
    print('\nper format:')
    for (eng, st, f), (n, h) in sorted(fmt.items()):
        print(f'  {eng:6s} {st:6s} {f:11s} {h}/{n}')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('dir'); ap.add_argument('--engine', default='both'); ap.add_argument('--budget', type=float, default=1500)
    ap.add_argument('--unlimited', action='store_true'); ap.add_argument('--only'); ap.add_argument('--json'); ap.add_argument('-v', '--verbose', action='store_true')
    ap.add_argument('--limit', type=int)
    args = ap.parse_args()
    man = json.load(open(os.path.join(args.dir, 'manifest.json')))
    if args.only: man = [m for m in man if m['set'] == args.only or args.only in m['file']]
    if args.limit: man = man[:args.limit]
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), os.path.join(ROOT, 'dist', 'site')], stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    time.sleep(1.0)
    rows = []
    try:
        with sync_playwright() as pw:
            for eng in (['wasm', 'auto'] if args.engine == 'both' else args.engine.split(',')):
                rows += run_engine(pw, args, man, eng)
    finally:
        srv.terminate()
    table(rows)
    if args.json:
        json.dump(rows, open(args.json, 'w'), indent=1)


if __name__ == '__main__':
    main()
