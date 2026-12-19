#!/usr/bin/env python3
"""Synthetic rating-plate photos with barcodes, for testing app/barcode.js (see BARCODE.md).

    pip install --break-system-packages python-barcode qrcode pdf417gen ppf-datamatrix opencv-python-headless pillow numpy
    python3 scripts/barcode_synth.py OUT_DIR [--quick]

Writes OUT_DIR/*.jpg|png and OUT_DIR/manifest.json: [{file, cond, fmt, expect:[text...], negative?}].
Encoders are independent of the reader under test (python-barcode, qrcode, pdf417gen, ppf.datamatrix).
"""
import json, math, os, random, sys
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import barcode, qrcode, pdf417gen
from ppf.datamatrix import DataMatrix

FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
FONT_R = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
rnd = random.Random(7)


def code39_ext(s):
    """Code 39 full-ASCII: lowercase letters become +A..+Z."""
    return ''.join('+' + c.upper() if 'a' <= c <= 'z' else c for c in s)


def matrix(fmt, text):
    """Symbol as a 2-D uint8 array, 1 = dark, one cell per module (1D codes: one row)."""
    if fmt in ('code128', 'code39', 'itf'):
        if fmt == 'code128':
            b = barcode.get_barcode_class('code128')(text)
        elif fmt == 'code39':
            b = barcode.get_barcode_class('code39')(code39_ext(text), add_checksum=False)
        else:
            b = barcode.get_barcode_class('itf')(text)
        row = b.build()[0]
        return np.array([[1 if c == '1' else 0 for c in row]], np.uint8)
    if fmt == 'qr':
        q = qrcode.QRCode(border=0, error_correction=qrcode.constants.ERROR_CORRECT_M); q.add_data(text); q.make()
        return np.array(q.get_matrix(), np.uint8)
    if fmt == 'datamatrix':
        return np.array(DataMatrix(text).matrix, np.uint8)
    if fmt == 'pdf417':
        codes = pdf417gen.encode(text, columns=4, security_level=2)
        im = pdf417gen.render_image(codes, scale=1, ratio=1, padding=0).convert('L')
        return (np.array(im) < 128).astype(np.uint8)
    raise ValueError(fmt)


def render_symbol(fmt, text, module, bar_h_ratio=0.22):
    """Grayscale PIL image (white bg, quiet zone) with `module` px per module (may be fractional)."""
    m = matrix(fmt, text)
    linear = m.shape[0] == 1
    over = 4  # oversample then area-downscale for fractional module sizes
    if linear:
        w = m.shape[1]
        h = max(8, int(round(w * bar_h_ratio)))
        m = np.repeat(m, h, axis=0)
        quiet = 10
    elif fmt == 'pdf417':
        m = np.repeat(m, 3, axis=0)  # rows are 3 modules tall
        quiet = 2
    else:
        quiet = 2 if fmt == 'datamatrix' else 4
    m = np.pad(m, ((quiet, quiet), (quiet, quiet)))
    big = np.kron(m, np.ones((over, over), np.uint8))
    img = Image.fromarray(np.where(big > 0, 20, 245).astype(np.uint8), 'L')
    W = max(1, int(round(m.shape[1] * module))); H = max(1, int(round(m.shape[0] * module)))
    return img.resize((W, H), Image.BOX)


def plate(symbols, size=(3024, 4032), model='GSX140361KD', serial='1602393269', plate_frac=0.72, text=True):
    """A metal rating plate on a darker cabinet, with text lines and the given (symbol image, line) pairs pasted in."""
    W, H = size
    bg = np.full((H, W), 90, np.uint8) + np.random.default_rng(1).integers(0, 18, (H, W), dtype=np.uint8)
    img = Image.fromarray(bg, 'L')
    d = ImageDraw.Draw(img)
    pw = int(W * plate_frac); ph = int(pw * 1.25)
    px = (W - pw) // 2; py = (H - ph) // 2
    d.rectangle([px, py, px + pw, py + ph], fill=222)
    fs = max(14, pw // 34)
    f = ImageFont.truetype(FONT, fs); fr = ImageFont.truetype(FONT_R, int(fs * 0.8))
    y = py + fs
    slots = []
    lines = [('ACME HEATING & COOLING', f), ('OUTDOOR SPLIT-SYSTEM HEAT PUMP', fr), (f'MODEL NO. {model}', f), ('#BAR', None),
             (f'SERIAL NO. {serial}', f), ('#BAR', None), ('VOLTS 208/230  PH 1  HZ 60', fr), ('MIN CIRCUIT AMPS 25.6', fr),
             ('MAX FUSE/BKR AMPS 40', fr), ('COMPRESSOR RLA 17.9  LRA 112', fr), ('FAN MOTOR FLA 1.2  HP 1/4', fr),
             ('REFRIGERANT R-410A  CHARGE 7 LB 4 OZ', fr), ('DESIGN PRESSURE HI 650 PSIG LO 250 PSIG', fr),
             ('#BAR', None), ('MANUFACTURED 06/2023  MADE IN USA', fr), ('UL LISTED 4N61 ENCLOSURE TYPE 3R', fr)]
    for t, ff in lines:
        if t == '#BAR':
            slots.append(y); y += int(fs * 4.2)
        elif text:
            d.text((px + fs, y), t, fill=25, font=ff); y += int(fs * 1.6)
        else:
            y += int(fs * 1.6)
    boxes = []
    for (sym, slot) in symbols:
        sy = slots[min(slot, len(slots) - 1)]
        sx = px + fs + (rnd.randint(0, max(0, pw // 3)) if sym.width < pw // 2 else 0)
        img.paste(sym, (sx, sy)); boxes.append([sx, sy, sym.width, sym.height])
    img.boxes = boxes
    return img


def to_np(img): return np.array(img)


def rotate(a, deg):
    h, w = a.shape[:2]
    M = cv2.getRotationMatrix2D((w / 2, h / 2), deg, 1.0)
    return cv2.warpAffine(a, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def perspective(a, k=0.08):
    h, w = a.shape[:2]
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = np.float32([[w * k, h * k * 0.5], [w * (1 - k * 0.3), 0], [w, h], [0, h * (1 - k * 0.4)]])
    return cv2.warpPerspective(a, cv2.getPerspectiveTransform(src, dst), (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def blur(a, sigma): return cv2.GaussianBlur(a, (0, 0), sigma)


def glare(a, n=3, strength=0.75, rng=None):
    rng = rng or np.random.default_rng(3)
    h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    out = a.astype(np.float32)
    for _ in range(n):
        cx, cy = rng.uniform(0.2, 0.8) * w, rng.uniform(0.2, 0.8) * h
        r = rng.uniform(0.08, 0.2) * max(h, w)
        g = np.exp(-(((xx - cx) ** 2 + (yy - cy) ** 2) / (2 * r * r)))
        out = out + (255 - out) * g * strength
    return np.clip(out, 0, 255).astype(np.uint8)


def noise(a, s=6):
    return np.clip(a.astype(np.int16) + np.random.default_rng(5).normal(0, s, a.shape).astype(np.int16), 0, 255).astype(np.uint8)


def save(out, name, a, q=None):
    rgb = cv2.cvtColor(a, cv2.COLOR_GRAY2BGR) if a.ndim == 2 else a
    if q:
        cv2.imwrite(os.path.join(out, name + '.jpg'), rgb, [cv2.IMWRITE_JPEG_QUALITY, q]); return name + '.jpg'
    cv2.imwrite(os.path.join(out, name + '.png'), rgb); return name + '.png'


# fmt, text, what the reader must return
SYMS = [
    ('code128', '22171K1ABF'), ('code128', '1602393269'), ('code128', '0512E12345'), ('code128', 'GSX140361KD'),
    ('code128', '24ACC636A003'), ('code128', 'SN4000123T'), ('code39', 'RU199iN'), ('code39', 'MSZ-GL12NA'),
    ('code39', '22171K1ABF'), ('itf', '1602393269'), ('itf', '0512312345'),
    ('datamatrix', 'M:GSX140361KD S:1602393269'), ('datamatrix', '4000123T'),
    ('qr', 'MODEL=MSZ-GL12NA;SERIAL=4000123T'), ('qr', 'https://example.com/p?model=24ACC636A003&sn=22171K1ABF'),
    ('pdf417', 'M:RU199iN S:0512E12345'), ('pdf417', 'S:0512E12345'),
]


def module_for(fmt, mpx):
    return mpx if fmt in ('code128', 'code39', 'itf') else mpx * (2.2 if fmt in ('qr', 'datamatrix') else 1.0)


def main():
    out = sys.argv[1]; quick = '--quick' in sys.argv
    os.makedirs(out, exist_ok=True)
    man = []
    syms = SYMS[::3] if quick else SYMS
    # A. symbol alone on a small white card, standard degradations
    conds = [('clean', {}), ('rot+8', {'rot': 8}), ('rot-8', {'rot': -8}), ('rot90', {'rot': 90}), ('rot180', {'rot': 180}),
             ('persp', {'persp': 0.1}), ('blur1.2', {'blur': 1.2}), ('jpeg60', {'q': 60}), ('glare', {'glare': 1})]
    for i, (fmt, txt) in enumerate(syms):
        sym = render_symbol(fmt, txt, module_for(fmt, 3))
        card = Image.new('L', (sym.width + 160, sym.height + 160), 235); card.paste(sym, (80, 80))
        base = to_np(card)
        for cname, c in conds:
            a = base
            if 'rot' in c:
                a = np.ascontiguousarray(np.rot90(a, c['rot'] // 90 * -1)) if c['rot'] % 90 == 0 else rotate(a, c['rot'])
            if 'persp' in c: a = perspective(a, c['persp'])
            if 'blur' in c: a = blur(a, c['blur'])
            if 'glare' in c: a = glare(a, 2, 0.6)
            a = noise(a, 4)
            f = save(out, f'card_{i:02d}_{fmt}_{cname}', a, c.get('q', 85))
            man.append({'file': f, 'set': 'card', 'cond': cname, 'fmt': fmt, 'expect': [txt]})
    # B. full 3024x4032 plate photos: barcode small (module px), with text, rotation, blur, JPEG, glare
    pconds = [('m3', 3, {}), ('m2', 2, {}), ('m1.5', 1.5, {}), ('m2_rot+6', 2, {'rot': 6}), ('m2_rot-8', 2, {'rot': -8}),
              ('m3_rot90', 3, {'rot90': 1}), ('m2.5_persp', 2.5, {'persp': 0.08}), ('m2.5_blur', 2.5, {'blur': 1.0}),
              ('m2.5_jpeg60', 2.5, {'q': 60}), ('m2.5_glare', 2.5, {'glare': 1}),
              ('m2.5_all', 2.5, {'rot': 4, 'persp': 0.05, 'blur': 0.8, 'glare': 1, 'q': 60})]
    if quick: pconds = pconds[::2]
    # plates carry one or two codes; a 2D code that holds both numbers stands alone (the reader may stop there)
    complete = lambda t: bool(__import__('re').search(r'(M:|MODEL=|model=).*(S:|SERIAL=|sn=)', t))
    singles = [x for x in syms if x[0] in ('qr', 'datamatrix', 'pdf417') and complete(x[1])]
    rest = [x for x in syms if x not in singles]
    pairs = [rest[i:i + 2] for i in range(0, len(rest), 2)] + [[x] for x in singles]
    for pi, pair in enumerate(pairs):
        for cname, mpx, c in pconds:
            parts = [(render_symbol(fmt, txt, module_for(fmt, mpx)), slot) for slot, (fmt, txt) in enumerate(pair)]
            pim = plate(parts); a = to_np(pim)
            if c.get('rot90'): a = np.ascontiguousarray(np.rot90(a))
            if 'rot' in c: a = rotate(a, c['rot'])
            if 'persp' in c: a = perspective(a, c['persp'])
            if 'blur' in c: a = blur(a, c['blur'])
            if 'glare' in c: a = glare(a, 3, 0.55)
            a = noise(a, 5)
            name = f'plate_{pi:02d}_{cname}'
            f = save(out, name, a, c.get('q', 88))
            e = {'file': f, 'set': 'plate', 'cond': cname, 'fmt': '+'.join(p[0] for p in pair), 'expect': [p[1] for p in pair]}
            if not any(k in c for k in ('rot', 'rot90', 'persp')): e['boxes'] = pim.boxes  # symbol boxes incl. quiet zone, photo px
            man.append(e)
    # C. negatives: plates with text only (false positives?)
    for k in range(2 if quick else 4):
        a = to_np(plate([], model=['GSX140361KD', '24ACC636A003', 'RU199IN', 'MSZ-GL12NA'][k], serial=['1602393269', '22171K1ABF', '0512E12345', '4000123T'][k]))
        if k % 2: a = rotate(a, 5)
        a = noise(a, 5)
        f = save(out, f'neg_{k}', a, 85)
        man.append({'file': f, 'set': 'negative', 'cond': 'text only', 'fmt': '-', 'expect': [], 'negative': True})
    with open(os.path.join(out, 'manifest.json'), 'w') as fh:
        json.dump(man, fh, indent=1)
    print(len(man), 'images ->', out)


if __name__ == '__main__':
    main()
