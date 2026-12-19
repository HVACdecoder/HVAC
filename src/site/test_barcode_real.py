#!/usr/bin/env python3
"""What do the barcodes on real rating plates hold? Runs app/barcode.js on a labelled set of real plate photos.

    python3 scripts/build_site.py
    python3 site/test_barcode_real.py TRUTH.json IMG_DIR [UP2_DIR] [--json out.json] [--all]

TRUTH.json: [{file, model, serial, barcode: "yes"|"no", ...}] (the private real-world set; images are read from
IMG_DIR and never copied). Each plate is scanned: 1x with the default budget (as the app would), 1x with no time
limit + light-on-dark, 2x (UP2_DIR copies, if given) and 3x (upscaled in the page), no time limit.
Every code found is compared with the labelled model / serial. Prints counts only by default (the per-plate
values are private: pass --detail to print them to the terminal).
"""
import argparse, collections, json, os, re, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8795
BASE = f'http://localhost:{PORT}/'
PAGE = '<!doctype html><meta charset="utf-8"><script src="decoder.js"></script><script src="barcode.js"></script>'
norm = lambda s: re.sub(r'[\s\-/.]+', '', str(s or '').upper())


def category(text, model, serial):
    t = norm(text)
    if model and t == norm(model): return 'model'
    if serial and t == norm(serial): return 'serial'
    if re.match(r'^(HTTPS?://|WWW\.)', text.strip(), re.I): return 'url'
    if (model and len(norm(model)) >= 5 and norm(model) in t) or (serial and len(norm(serial)) >= 5 and norm(serial) in t): return 'contains model/serial'
    # close to the label (OCR-ish confusion in the label, or a revision suffix)
    for k, v in (('model', model), ('serial', serial)):
        if v and len(norm(v)) >= 6 and (norm(v)[:-2] == t[:len(norm(v)) - 2] and abs(len(t) - len(norm(v))) <= 3): return 'near ' + k
    return 'other'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('truth'); ap.add_argument('img'); ap.add_argument('up2', nargs='?')
    ap.add_argument('--json'); ap.add_argument('--all', action='store_true', help='also plates labelled barcode=no')
    ap.add_argument('--detail', action='store_true')
    a = ap.parse_args()
    truth = [t for t in json.load(open(a.truth)) if a.all or t.get('barcode') == 'yes']
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'site', 'serve_local.mjs'), str(PORT), os.path.join(ROOT, 'dist', 'site')], stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    time.sleep(1.0)
    rows = []
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            ctx = b.new_context(); ctx.add_init_script('delete window.BarcodeDetector;')
            pg = ctx.new_page()
            pg.route(BASE + '__t.html', lambda r: r.fulfill(status=200, content_type='text/html', body=PAGE))
            def img(route):
                d, f = route.request.url.split('/__img/', 1)[1].split('/', 1)
                route.fulfill(status=200, content_type='image/jpeg', body=open(os.path.join(a.img if d == '1' else a.up2, os.path.basename(f)), 'rb').read())
            pg.route(BASE + '__img/**', img)
            pg.goto(BASE + '__t.html')
            pg.evaluate("HVACBarcode.ready({engine:'wasm'})")
            lib = pg.evaluate("fetch('decoders.json').then(r=>r.json()).then(j=>{window.LIB=j; return j.brands.length})")
            for t in truth:
                modes = [('1x', '1', 1, False), ('1x-max', '1', 1, True)] + ([('2x', '2', 1, True)] if a.up2 else []) + [('3x', '1', 3, True)]
                per = {}
                for name, d, up, maxed in modes:
                    r = pg.evaluate("""async ([d, f, up, maxed]) => {
                        const bl = await (await fetch('__img/' + d + '/' + f)).blob();
                        let src = bl;
                        if (up > 1) { const bm = await createImageBitmap(bl); src = await createImageBitmap(bm, {resizeWidth: bm.width * up, resizeHeight: bm.height * up, resizeQuality: 'high'}); bm.close(); }
                        const stats = {}, t0 = performance.now();
                        const res = await HVACBarcode.scan(src, maxed ? {engine: 'wasm', budgetMs: 1e9, stopAfter: 9, tryInvert: true, stats} : {engine: 'wasm', stats});
                        const reads = HVACBarcode.toReads(res, {lib: LIB});
                        return {ms: performance.now() - t0, size: stats.size, res: res.map(x => ({text: x.text, format: x.format, kind: HVACBarcode.classify(x.text, x.format, {lib: LIB}).kind})), reads};
                    }""", [d, t['file'], up, maxed])
                    per[name] = r
                found = collections.OrderedDict()
                for name, r in per.items():
                    for x in r['res']:
                        found.setdefault((x['format'], x['text']), {'modes': [], 'kind': x['kind']})['modes'].append(name)
                codes = [{'format': f, 'text': tx, 'modes': v['modes'], 'kind': v['kind'], 'cat': category(tx, t.get('model'), t.get('serial'))} for (f, tx), v in found.items()]
                rows.append({'file': t['file'], 'brand': t.get('brand'), 'unit': t.get('unit'), 'size': per['1x']['size'], 'codes': codes,
                             'ms1x': per['1x']['ms'], 'reads1x': per['1x']['reads']})
                line = f"{t['file']:24s} {t.get('brand') or '':14s} {per['1x']['size']['w']}x{per['1x']['size']['h']} 1x {per['1x']['ms']:5.0f} ms  codes: " + \
                       (', '.join(f"{c['format']}[{c['cat']}; {c['kind']}; {'/'.join(c['modes'])}]" + (f" {c['text']!r}" if a.detail else '') for c in codes) or 'none')
                print(line, flush=True)
            b.close()
    finally:
        srv.terminate()
    # summary
    print(f"\nplates with a barcode/QR labelled: {len(rows)}")
    any_code = [r for r in rows if r['codes']]
    print(f"plates where any code decoded (any mode): {len(any_code)}")
    for mode in ('1x', '1x-max', '2x', '3x'):
        print(f"  decoded in {mode:6s}: {sum(1 for r in rows if any(mode in c['modes'] for c in r['codes']))} plates")
    cats = collections.Counter(c['cat'] for r in rows for c in r['codes'])
    print('codes by content:', dict(cats))
    fm = collections.Counter(c['format'] for r in rows for c in r['codes'])
    print('codes by format:', dict(fm))
    kinds = collections.Counter(c['kind'] for r in rows for c in r['codes'])
    print('classify(text, fmt, {lib}) kinds:', dict(kinds))
    print('plates where barcode gives the labelled model:', sum(1 for r in rows if any(c['cat'] in ('model', 'contains model/serial') and 'model' in c['cat'] or c['cat'] == 'model' for c in r['codes'])),
          ' serial:', sum(1 for r in rows if any(c['cat'] == 'serial' for c in r['codes'])))
    wrong = [(r['file'], x) for r in rows for x in r['reads1x'] if x['weight'] >= 3]
    print(f"toReads (1x) reads with weight >= 3: {len(wrong)}")
    if a.json:
        json.dump(rows, open(a.json, 'w'), indent=1)


if __name__ == '__main__':
    main()
