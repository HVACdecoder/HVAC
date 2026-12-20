/* Offline barcode reader for rating-plate photos. See /BARCODE.md for the API and how the Decode tab uses it.
     window.HVACBarcode.ready()               -> Promise<{engine:'native'|'wasm', worker:boolean, ms}>
     window.HVACBarcode.scan(source, opts)    -> Promise<Array<{text, format, box:{x,y,w,h}, kind, ...}>>
     window.HVACBarcode.classify(text, fmt)   -> {kind, value, model?, serial?, part?, candidates:[...] }
     window.HVACBarcode.fit(value, hint)      -> {serial:[brandId..], model:[brandId..]} using app/decoder.js rules
   Engines: the browser's own BarcodeDetector when it reads the plate formats (Android Chrome), else zxing-cpp compiled
   to WebAssembly (app/barcode/zxing-reader.js + zxing_reader.wasm, zxing-wasm 3.1.9, MIT / Apache-2.0), run in a Web
   Worker (this same file) when the browser has OffscreenCanvas, otherwise on the page between frames. All files are
   same-origin and precached by the service worker, so it works offline. The WASM is fetched only on first use. */
(function () {
  'use strict';
  const IN_WORKER = typeof document === 'undefined' && typeof importScripts === 'function';
  const IN_NODE = typeof document === 'undefined' && !IN_WORKER;   // tests: require('app/barcode.js') -> {classify, fit}
  const BASE = IN_WORKER ? new URL('.', self.location.href).href
    : IN_NODE ? '' : new URL('.', (document.currentScript && document.currentScript.src) || location.href).href;
  const ZX_JS = 'barcode/zxing-reader.js', ZX_WASM = 'barcode/zxing_reader.wasm';
  // Plate formats. zxing names; 'Code39' covers standard and full-ASCII (extended).
  const FORMATS = ['Code128', 'Code39', 'ITF', 'DataMatrix', 'QRCode', 'PDF417'];
  const NATIVE = { code_128: 'Code128', code_39: 'Code39', itf: 'ITF', data_matrix: 'DataMatrix', qr_code: 'QRCode', pdf417: 'PDF417' };
  const now = () => (self.performance ? performance.now() : Date.now());

  // ------------------------------------------------------------------ classify ------------------------------------------
  const KEY_MODEL = /^(MODEL(?:[\s_\-]?(?:NO|NUM|NUMBER|#))?\.?|MOD|MDL|MOD\.?NO|M\/N|MN|M|MODELNO)$/i;
  const KEY_SERIAL = /^(SERIAL(?:[\s_\-]?(?:NO|NUM|NUMBER|#))?\.?|SER|SERNO|S\/N|SN|SNO|S|SERIALNO)$/i;
  const KEY_PART = /^(P\/N|PN|PART(?:[\s_\-]?(?:NO|NUMBER|#))?|ITEM)$/i;
  const looks = v => /^[A-Z0-9][A-Z0-9\-]{4,19}$/.test(v) && /\d/.test(v) && v.replace(/-/g, '').length >= 6;
  const tidy = v => String(v || '').toUpperCase().replace(/^[\s"'(\[]+|[\s"')\];,.]+$/g, '');
  function keyKind(k) {
    k = String(k || '').trim().replace(/[\s.]+$/, '');
    return KEY_MODEL.test(k) ? 'model' : KEY_SERIAL.test(k) ? 'serial' : KEY_PART.test(k) ? 'part' : null;
  }
  function finish(o, raw, hint) {
    const kinds = ['model', 'serial'].filter(k => o[k]);
    o.kind = kinds.length === 2 ? 'model+serial' : kinds[0] || (o.part ? 'part' : o.kind || 'unknown');
    o.raw = raw;
    if (!o.candidates) o.candidates = [o.serial, o.model, o.part, o.value].filter(Boolean);
    if (!o.value) o.value = o.serial || o.model || o.part || '';
    // with decoder rules at hand, an untagged value that fits exactly one kind of rule is named by the rule
    if (o.kind === 'unknown' && hint && hint.lib) {
      o.byRule = {};
      for (const v of o.candidates) {
        const f = fit(v, hint), sk = f.serial.length > 0, mk = f.model.length > 0;
        if (sk && mk) { o.fitsBoth = true; continue; }
        const k = sk ? 'serial' : mk ? 'model' : null;
        if (k && !o[k]) { o[k] = v; o.byRule[k] = f[k]; }
      }
      const ks = ['model', 'serial'].filter(k => o[k]);
      if (ks.length) o.kind = ks.length === 2 ? 'model+serial' : ks[0]; else delete o.byRule;
    }
    return o;
  }
  function classify(text, format, hint) {
    const raw = String(text == null ? '' : text);
    // zxing's HRI text shows control codes as symbols (␝ GS, ␞ RS, ␄ EOT): back to the codes
    const t0 = raw.replace(/\u241D/g, '\u001d').replace(/\u241E/g, '\u001e').replace(/\u2404/g, '\u0004');
    const o = {};
    // ISO/IEC 15434 / ANSI MH10.8.2 envelope ("[)>RS06GS P<model> GS S<serial> ..."), e.g. Trane DataMatrix:
    // data identifiers P / 1P = part (item) number, which these plates use for the model; S = serial number
    if (/^\[\)>\u001e/.test(t0)) {
      o.kind = 'unknown'; o.iso15434 = true;
      for (const f of t0.split(/[\u001d\u001e\u0004]+/)) {
        const m = /^(\d{0,3})([A-Z])(.+)$/.exec(f.trim());
        if (!m || f === '[)>' || /^\d\d$/.test(f)) continue;
        const di = m[1] + m[2], v = tidy(m[3]);
        if ((di === 'P' || di === '1P') && !o.model && looks(v)) o.model = v;
        else if (di === 'S' && !o.serial && looks(v)) o.serial = v;
      }
      if (o.model || o.serial) return finish(o, raw, hint);
    }
    const t = t0.replace(/\u001d/g, '\n').trim();
    // JSON {"model": "...", "serial": "..."}
    if (/^\s*\{/.test(t)) {
      try {
        const j = JSON.parse(t);
        for (const [k, v] of Object.entries(j)) { const kk = keyKind(k.replace(/[_\s]?(number|no)$/i, '')) || keyKind(k); if (kk && typeof v !== 'object' && !o[kk]) o[kk] = tidy(v); }
        if (o.model || o.serial) return finish(o, raw, hint);
      } catch (e) {}
    }
    // URL: look in query string and fragment for model / serial parameters
    if (/^(https?:\/\/|www\.)/i.test(t)) {
      o.kind = 'url'; o.url = t;
      try {
        const u = new URL(/^www\./i.test(t) ? 'https://' + t : t);
        const ps = new URLSearchParams(u.search + '&' + u.hash.replace(/^#/, ''));
        for (const [k, v] of ps) { const kk = keyKind(k.replace(/[_\s]?(number|no)$/i, '')) || keyKind(k); if (kk && v && !o[kk]) o[kk] = tidy(v); }
      } catch (e) {}
      o.candidates = [o.serial, o.model].filter(Boolean);
      return finish(o, raw, hint);
    }
    // GS1 element strings in HRI form: (21) serial, (240)/(241) product / part id
    if (/^\(\d{2,4}\)/.test(t)) {
      const ai = {}; t.replace(/\((\d{2,4})\)([^(]*)/g, (_, a, v) => { ai[a] = v.trim(); return ''; });
      if (ai['21']) o.serial = tidy(ai['21']);
      if (ai['240'] || ai['241']) o.model = tidy(ai['240'] || ai['241']);
      if (o.model || o.serial) return finish(o, raw, hint);
    }
    // key / value fields: "M:GSX140361KD S:1602393269", "MODEL=..;SERIAL=..", "MODEL NO: ...\nSERIAL NO: ..."
    const re = /(?:^|[\s;,|&\n])["']?(MODEL(?:[\s_\-]?(?:NO|NUM|NUMBER|#))?\.?|MOD|MDL|M\/N|MN|M|SERIAL(?:[\s_\-]?(?:NO|NUM|NUMBER|#))?\.?|SER|S\/N|SN|SNO|S|P\/N|PN|PART(?:[\s_\-]?(?:NO|NUMBER|#))?)["']?\s*([:=#])\s*["']?([A-Za-z0-9][A-Za-z0-9\-\/.]*)/gi;
    let m, hits = 0;
    while ((m = re.exec(t))) { const kk = keyKind(m[1]); if (kk && !o[kk]) { o[kk] = tidy(m[3]); hits++; } }
    if (hits) return finish(o, raw, hint);
    // A single value. Plate codes may hold part numbers, plant/lot codes, AHRI refs... so a bare value is never
    // called a model or serial here: kind 'unknown' (or 'other' when it doesn't even look like one). Only an
    // explicit tag counts: "SN 1602393269", "S/N:...", "MN-...", "P/N 1172413". A tag glued to the value
    // ("SN4000123T", "S1602393269") is only a guess: kind stays 'unknown' and both readings go into candidates;
    // a decoder rule decides (classify(text, fmt, {lib}) or toReads()).
    const v = tidy(t).replace(/\s+/g, ' ');
    const p = /^(S\/N|SN|SER|S|M\/N|MN|MOD|M|P\/N|PN)([\s:#.\-]*)([A-Z0-9][A-Z0-9\-]*)$/.exec(v);
    if (p && looks(p[3])) {
      const kk = keyKind(p[1]), rest = p[3], whole = v.replace(/\s+/g, '');
      if (p[2] && (p[1].length > 1 || /[:#]/.test(p[2]))) { o[kk] = rest; o.tagged = true; o.candidates = [rest]; return finish(o, raw, hint); }
      o.value = whole; o.kind = 'unknown'; o.untaggedPrefix = kk;
      o.candidates = p[1].length > 1 ? [rest, whole] : [whole, rest];
      return finish(o, raw, hint);
    }
    // several values side by side with no tags (Mitsubishi QR: model, padding, serial): each is a candidate
    const toks = t.split(/\s{2,}|[\n\r\t;|,]+/).map(tidy).filter(looks);
    if (toks.length > 1) { o.value = toks.join(' '); o.kind = 'unknown'; o.candidates = toks; return finish(o, raw, hint); }
    o.value = v.replace(/\s+/g, '');
    o.kind = looks(o.value) ? 'unknown' : 'other';
    o.candidates = o.kind === 'unknown' ? [o.value] : [];
    return finish(o, raw, hint);
  }

  // Which decoder rules (app/decoder.js + decoders.json) a value fits. hint = {lib, brand?}
  function fit(value, hint) {
    const D = (hint && hint.decoder) || (typeof self !== 'undefined' && self.HVACDecoder), lib = hint && hint.lib, out = { serial: [], model: [] };
    if (!D || !lib || !lib.brands || !value) return out;
    const v = D.clean(value);
    for (const b of lib.brands) {
      if (hint.brand && b.id !== hint.brand) continue;
      if ((b.serial || []).some(r => { try { return D.applySerial(r, v); } catch (e) { return false; } })) out.serial.push(b.id);
      if ((b.model || []).some(r => { try { return D.applyModel(r, v); } catch (e) { return false; } })) out.model.push(b.id);
    }
    return out;
  }

  /* toReads(results, {lib, brand?, decoder?}) -> [{kind:'serial'|'model'|'any', value, weight, why, format}]
     The merge policy for the Decode tab, as reads it can push into its vote (addRead(kind, value, weight, 'barcode')):
       fits a serial/model rule of the plate's brand ......... 6 (+2 when the code also labels it, e.g. "S:" / SERIAL=)
       fits a rule of another brand only ..................... 3 (+2 labeled)
       labeled by the code but fits no rule ................... 3
       unlabeled, fits no rule .......... kind 'any', weight 1: use only to correct an OCR read it is close to */
  function toReads(results, hint) {
    hint = hint || {};
    const out = [], seen = new Set();
    const push = (kind, value, weight, why, r) => {
      const v = String(value || '').toUpperCase().replace(/[\s\-\/.]+/g, '');
      if (!v || v.length < 5 || !/\d/.test(v) || seen.has(kind + v)) return;
      seen.add(kind + v); out.push({ kind, value: v, weight, why, format: r.format, text: r.text, box: r.box });
    };
    for (const r of results || []) {
      const c = classify(r.text, r.format);   // tags only; rules are applied below
      for (const kind of ['serial', 'model']) {
        const labeled = c[kind];
        const vals = labeled ? [labeled] : (c.kind === 'unknown' ? c.candidates : []);   // a tagged part number is never a model
        let any = false;
        for (const v of vals) {
          const own = fit(v, hint)[kind].length > 0;
          const other = !own && hint.brand ? fit(v, { ...hint, brand: null })[kind].length > 0 : false;
          if (own || other) { push(kind, v, (own ? 6 : 3) + (labeled ? 2 : 0), (own ? 'fits ' : 'fits other-brand ') + kind + ' rule' + (labeled ? ', labeled' : ''), r); any = true; break; }
        }
        if (!any && labeled) push(kind, labeled, 3, 'labeled ' + kind + ', no rule fits', r);
      }
      if (!c.model && !c.serial && c.kind === 'unknown' && !out.some(o => o.text === r.text)) for (const v of c.candidates) push('any', v, 1, 'unlabeled, no rule fits', r);
    }
    return out;
  }

  // ------------------------------------------------------------------ zxing (WASM) ---------------------------------------
  let zxP = null;
  function loadScript(src) {
    if (IN_WORKER) { importScripts(src); return Promise.resolve(); }
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('barcode: could not load ' + src)); document.head.appendChild(s); });
  }
  function zxReady() {
    return zxP || (zxP = (async () => {
      if (!self.ZXingWASM) await loadScript(BASE + ZX_JS);
      const r = await fetch(BASE + ZX_WASM);
      if (!r.ok) throw new Error('barcode: wasm ' + r.status);
      const wasmBinary = await r.arrayBuffer();   // no instantiateStreaming: works whatever MIME type the host sends
      await self.ZXingWASM.prepareZXingModule({
        overrides: { wasmBinary, locateFile: (p, pre) => (/\.wasm$/.test(p) ? BASE + ZX_WASM : pre + p) },
        fireImmediately: true
      });
      return self.ZXingWASM;
    })().catch(e => { zxP = null; throw e; }));
  }

  // One pass = draw (part of) the image scaled and turned, read it; boxes map back to source pixels.
  // Why tiles: zxing thresholds a 1D scan row with one value for the whole row, and with tryHarder scans ~256 rows
  // per image. On a full plate photo a small barcode gets few rows, and glare or a dark label edge in the same row
  // spoils the threshold. Narrow tiles give local thresholds and more rows per barcode; squashing y (bars are
  // vertical) keeps the bar widths and cuts the pixels. Linear-only formats there: 2D codes are found in the whole passes.
  const LINEAR = ['Code128', 'Code39', 'ITF'], MATRIX = ['DataMatrix', 'QRCode', 'PDF417'];
  function grid(W, H, tw, th, ov) {
    const nx = Math.max(1, Math.ceil((W / tw - ov) / (1 - ov))), ny = Math.max(1, Math.ceil((H / th - ov) / (1 - ov)));
    const w = W / (nx - (nx - 1) * ov), h = H / (ny - (ny - 1) * ov), out = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = Math.round(i * w * (1 - ov)), y = Math.round(j * h * (1 - ov));
      out.push({ i, j, nx, ny, crop: { x, y, w: Math.min(Math.round(w), W - x), h: Math.min(Math.round(h), H - y) } });
    }
    // middle first: the plate is usually in the middle of the photo
    const cx = (nx - 1) / 2, cy = (ny - 1) / 2;
    return out.sort((a, b) => (Math.abs(a.i - cx) / nx + Math.abs(a.j - cy) / ny) - (Math.abs(b.i - cx) / nx + Math.abs(b.j - cy) / ny));
  }
  function planPasses(W, H, o) {
    const M = Math.max(W, H), full = { x: 0, y: 0, w: W, h: H };
    const fm = o.formats || FORMATS, lin = fm.filter(f => LINEAR.includes(f)), mat = fm.filter(f => MATRIX.includes(f));
    const lo = Math.min(1, (o.loSide || 1400) / M), hi = Math.min(1, (o.hiSide || 2400) / M);
    const ps = [{ name: 'whole', crop: full, scale: lo, angle: 0 }];
    // a small picture (a shared / downsized copy): read it enlarged too
    if (M < 1600) ps.push({ name: 'whole-up', crop: full, scale: Math.min(3, 2000 / M), angle: 0 });
    const tsx = o.tileScale || 1.25, tsy = tsx * 0.4;
    if (lin.length) {
      // upright bars: tiles about 1000 x 1700 source px, x enlarged 1.25, y squashed to half
      for (const t of grid(W, H, 1000, 1700, 0.3)) ps.push({ name: `lin${t.i}${t.j}`, group: 'lin', crop: t.crop, scale: tsx, sy: tsy, angle: 0, reader: { formats: lin, tryRotate: false, minLineCount: 1 } });
    }
    if (lin.length) {
      // photo turned 90° (bars horizontal): same tiles transposed
      for (const t of grid(W, H, 1700, 1000, 0.3)) ps.push({ name: `linT${t.i}${t.j}`, group: 'linT', crop: t.crop, scale: tsy, sy: tsx, angle: 0, reader: { formats: lin, tryRotate: true, minLineCount: 1 } });
    }
    if (mat.length && hi > lo * 1.2) ps.push({ name: 'whole-hi', crop: full, scale: hi, angle: 0, reader: { formats: mat } });
    if (lin.length) {
      // tilted a few degrees (one row must cross every bar of a long, short code)
      const ts = Math.min(1, (o.tiltSide || 2000) / M);
      const tf = lin.concat(fm.includes('PDF417') ? ['PDF417'] : []);  // PDF417 rows are as touchy about tilt
      for (const a of o.angles || [7, -7]) ps.push({ name: 'tilt' + (a > 0 ? '+' : '') + a, crop: full, scale: ts, angle: a, reader: { formats: tf, tryRotate: false } });
    }
    // small 2D codes (PDF417 rows are only 3 modules tall): full-resolution tiles
    if (mat.length && hi < 0.9) for (const t of grid(W, H, 1700, 2300, 0.2)) ps.push({ name: `mat${t.i}${t.j}`, group: 'mat', crop: t.crop, scale: 1, angle: 0, reader: { formats: mat } });
    return ps;
  }

  function makeCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }

  // draw the pass; returns {img, map(x,y)->[sx,sy]}
  function render(bmp, p) {
    // p.scale: x scale; p.sy: y scale (default = scale). Squashing y keeps 1D bar widths while cutting pixels.
    const { crop, scale: s, angle } = p, sy = p.sy || s, th = angle * Math.PI / 180, cs = Math.abs(Math.cos(th)), sn = Math.abs(Math.sin(th));
    const cw = crop.w * s, ch = crop.h * sy;
    const W = Math.max(1, Math.round(cw * cs + ch * sn)), H = Math.max(1, Math.round(cw * sn + ch * cs));
    const cv = makeCanvas(W, H), g = cv.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = Math.min(s, sy) < 0.6 ? 'medium' : 'low';
    const cx = crop.x + crop.w / 2, cy = crop.y + crop.h / 2;
    g.translate(W / 2, H / 2); if (angle) g.rotate(th); g.scale(s, sy); g.translate(-cx, -cy);
    if (!angle) g.drawImage(bmp, crop.x, crop.y, crop.w, crop.h, crop.x, crop.y, crop.w, crop.h);
    else g.drawImage(bmp, 0, 0);
    const img = g.getImageData(0, 0, W, H);
    const co = Math.cos(-th), si = Math.sin(-th);
    const map = (x, y) => { const dx = x - W / 2, dy = y - H / 2; return [cx + (dx * co - dy * si) / s, cy + (dx * si + dy * co) / sy]; };
    if (cv.width) { cv.width = 1; cv.height = 1; }  // let the memory go now
    return { img, map, px: W * H };
  }

  function boxOf(pts) {
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.max(...xs) - x), h: Math.round(Math.max(...ys) - y) };
  }

  // Code 39 and ITF have no compulsory check digit: a single scan row (or a short ITF) is too easy to misread.
  function plausible(r) {
    const f = r.format;
    if (/^ITF/.test(f) && r.text.length < 6) return false;
    // rating-plate codes hold printable text; a PDF417 read with stray control codes is a misread
    if (/^PDF417/.test(f) && /[\x00-\x09\x0b\x0c\x0e-\x1c\x7f`]/.test(r.text)) return false;
    if (r.lineCount != null && r.lineCount < 2 && !/^Code128/.test(f) && /^(ITF|Code39)/.test(f)) return false;
    return true;
  }
  const base = f => String(f).replace(/(Std|Ext)$/, '');
  function addResult(found, r) {
    const key = base(r.format) + '|' + r.text;
    if (found.some(f => f.key === key)) return false;
    // a 1D read that is part of a longer read of the same format (a row that caught only part of the code)
    const lin = /^(Code39|Code128|ITF)/.test(r.format);
    if (lin && found.some(f => base(f.format) === base(r.format) && f.text.length > r.text.length && f.text.includes(r.text))) return false;
    if (lin) for (let i = found.length - 1; i >= 0; i--) if (base(found[i].format) === base(r.format) && r.text.length > found[i].text.length && r.text.includes(found[i].text)) found.splice(i, 1);
    // two different texts from the same spot and format: one is a misread; keep the one that makes more sense
    const ov = found.findIndex(f => base(f.format) === base(r.format) && iou(f.box, r.box) > 0.3);
    if (ov >= 0) { if (rank(r.text) <= rank(found[ov].text)) return false; found.splice(ov, 1); }
    found.push({ key, ...r }); return true;
  }
  function iou(a, b) {
    const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const i = x * y, u = a.w * a.h + b.w * b.h - i; return u > 0 ? i / u : 0;
  }
  function rank(t) {
    const k = classify(t).kind, odd = (String(t).match(/[^A-Za-z0-9 :=;,.\/\-#&?_\n\r\u001d]/g) || []).length;
    return ({ 'model+serial': 5, model: 4, serial: 4, url: 3, part: 3, unknown: 2, other: 0 }[k] || 0) - odd * 0.2;
  }
  // enough: two codes (plates carry one or two), or one 2D code that holds both numbers
  function enough(found, o) {
    if (found.length >= (o.stopAfter || 2)) return true;
    return found.some(f => /Matrix|QR|PDF/.test(f.format) && classify(f.text).kind === 'model+serial');
  }

  async function wasmScan(bmp, o, t0, found, stats, isAborted) {
    const zx = await zxReady();
    const W = bmp.width, H = bmp.height, budget0 = o.budgetMs == null ? 1500 : o.budgetMs;
    const ropts = { formats: o.formats || FORMATS, tryHarder: true, tryRotate: true, tryInvert: !!o.tryInvert, tryDownscale: true, maxNumberOfSymbols: 4, textMode: 'HRI', ...(o.reader || {}) };
    let rate = null; // ms per megapixel, measured
    for (const p of o.passes || planPasses(W, H, o)) {
      if (isAborted()) { stats.aborted = true; break; }
      // bars upright (box wider than tall) or turned (taller than wide): skip the tiles made for the other way
      const lins = found.filter(f => /^(Code39|Code128|ITF)/.test(f.format));
      if (p.group === 'lin' && lins.length && lins.every(f => f.box.h > f.box.w)) { stats.skipped.push(p.name); continue; }
      if (p.group === 'linT' && lins.some(f => f.box.w >= f.box.h)) { stats.skipped.push(p.name); continue; }
      const el = now() - t0;
      // once something is read, don't spend the whole budget hunting for a second code
      const budget = found.length ? Math.min(budget0, o.budgetAfterHitMs == null ? budget0 * 0.6 : o.budgetAfterHitMs) : budget0;
      const mp = p.crop.w * p.crop.h * p.scale * (p.sy || p.scale) / 1e6 * (p.angle ? 1.25 : 1);
      if (stats.passes.length && (el + (rate ? rate * mp : 0) > budget)) { stats.skipped.push(p.name); continue; }
      const ts = now();
      const { img, map } = render(bmp, p);
      const rs = await zx.readBarcodes(img, p.reader ? { ...ropts, ...p.reader } : ropts);
      const dt = now() - ts; rate = rate == null ? dt / mp : Math.max(rate * 0.5, (rate + dt / mp) / 2);
      let n = 0;
      for (const r of rs) {
        if (!r.isValid || !r.text || !plausible(r)) continue;
        const q = r.position;
        const pts = [q.topLeft, q.topRight, q.bottomRight, q.bottomLeft].map(pt => map(pt.x, pt.y));
        if (addResult(found, { text: r.text, format: r.format, box: boxOf(pts), engine: 'wasm', pass: p.name, lines: r.lineCount })) n++;
      }
      stats.passes.push({ name: p.name, ms: Math.round(dt), mp: +mp.toFixed(2), found: n });
      if (enough(found, o)) break;
    }
  }

  if (IN_NODE) { if (typeof module !== 'undefined') module.exports = { classify, fit, toReads, planPasses }; return; }

  // ------------------------------------------------------------------ worker side ----------------------------------------
  if (IN_WORKER) {
    const aborted = new Set();
    self.onmessage = async e => {
      const m = e.data || {};
      if (m.cmd === 'abort') { aborted.add(m.id); return; }
      try {
        if (m.cmd === 'init') {
          const ok = typeof OffscreenCanvas !== 'undefined' && !!new OffscreenCanvas(1, 1).getContext('2d');
          if (!ok) { self.postMessage({ id: m.id, ok: false, error: 'no-offscreen' }); return; }
          const t = now(); await zxReady(); self.postMessage({ id: m.id, ok: true, ms: Math.round(now() - t) }); return;
        }
        if (m.cmd === 'scan') {
          const t0 = now(), found = [], stats = { passes: [], skipped: [] };
          await wasmScan(m.bitmap, m.opts || {}, t0 - (m.opts && m.opts.spentMs || 0), found, stats, () => aborted.has(m.id));
          try { m.bitmap.close(); } catch (er) {}
          aborted.delete(m.id);
          self.postMessage({ id: m.id, ok: true, found, stats });
        }
      } catch (er) { self.postMessage({ id: m.id, ok: false, error: String(er && er.message || er) }); }
    };
    return;
  }

  // ------------------------------------------------------------------ page side ------------------------------------------
  let worker = null, workerP = null, seq = 0;
  const pending = new Map();
  function call(msg, transfer) {
    return new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); worker.postMessage({ ...msg, id }, transfer || []); msg.__id = id; });
  }
  function startWorker() {
    return workerP || (workerP = (async () => {
      if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return false;
      try {
        worker = new Worker(BASE + 'barcode.js');
        worker.onmessage = e => { const m = e.data, p = pending.get(m.id); if (!p) return; pending.delete(m.id); m.ok ? p.res(m) : p.rej(new Error(m.error)); };
        // a dead worker (out of memory on a big photo...) is started again on the next scan
        const w = worker;
        w.onerror = () => { for (const p of pending.values()) p.rej(new Error('barcode worker failed')); pending.clear(); try { w.terminate(); } catch (e) {} if (worker === w) { worker = null; workerP = null; } };
        await call({ cmd: 'init' });
        return true;
      } catch (e) {
        if (worker) worker.terminate(); worker = null; return false;
      }
    })());
  }

  let nativeP = null;
  function nativeDetector() {
    return nativeP || (nativeP = (async () => {
      if (!('BarcodeDetector' in self)) return null;
      try {
        const sup = await self.BarcodeDetector.getSupportedFormats();
        const want = Object.keys(NATIVE).filter(f => sup.includes(f));
        // only worth it when it reads the common 1D plate codes
        if (!want.includes('code_128') || !want.includes('code_39')) return null;
        return { det: new self.BarcodeDetector({ formats: want }), formats: want };
      } catch (e) { return null; }
    })());
  }

  let readyP = null;
  function ready(opts) {
    opts = opts || {};
    if (opts.engine === 'wasm') return startWorker().then(w => (w ? null : zxReady())).then(() => ({ engine: 'wasm', worker: !!worker }));
    return readyP || (readyP = (async () => {
      const t = now();
      const nat = await nativeDetector();
      if (nat) return { engine: 'native', worker: false, formats: nat.formats, ms: Math.round(now() - t) };
      const w = await startWorker();
      if (!w) await zxReady();
      return { engine: 'wasm', worker: w, ms: Math.round(now() - t) };
    })().catch(e => { readyP = null; throw e; }));
  }

  async function toBitmap(src) {
    if (self.ImageBitmap && src instanceof ImageBitmap) return createImageBitmap(src);  // a copy: the caller keeps theirs
    if (self.HTMLImageElement && src instanceof HTMLImageElement && !src.complete) await src.decode();
    return createImageBitmap(src);  // Blob / File / canvas / img (EXIF orientation applied for blobs)
  }

  async function nativeScan(nat, bmp, o, t0, found, stats) {
    const budget = o.budgetMs == null ? 1500 : o.budgetMs, W = bmp.width, H = bmp.height;
    const take = (rs, dx, dy, s, name) => {
      let n = 0;
      for (const r of rs) {
        const fmt = NATIVE[r.format]; if (!fmt || !r.rawValue) continue;
        const pts = (r.cornerPoints && r.cornerPoints.length ? r.cornerPoints : [{ x: r.boundingBox.x, y: r.boundingBox.y }, { x: r.boundingBox.x + r.boundingBox.width, y: r.boundingBox.y + r.boundingBox.height }])
          .map(p => [dx + p.x / s, dy + p.y / s]);
        if (addResult(found, { text: r.rawValue, format: fmt, box: boxOf(pts), engine: 'native', pass: name })) n++;
      }
      return n;
    };
    let ts = now();
    const n0 = take(await nat.det.detect(bmp), 0, 0, 1, 'native-whole');
    stats.passes.push({ name: 'native-whole', ms: Math.round(now() - ts), found: n0 });
    if (enough(found, o)) return;
    // small codes: full-resolution 2x2 tiles
    const n = 2, ov = 0.2, tw = Math.round(W / (n - ov)), th = Math.round(H / (n - ov));
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (now() - t0 > budget * 0.6) { stats.skipped.push(`native-tile${i}${j}`); continue; }
      ts = now();
      const x = Math.round(i * tw * (1 - ov)), y = Math.round(j * th * (1 - ov)), w = Math.min(tw, W - x), h = Math.min(th, H - y);
      const c = makeCanvas(w, h); c.getContext('2d').drawImage(bmp, x, y, w, h, 0, 0, w, h);
      const k = take(await nat.det.detect(c), x, y, 1, `native-tile${i}${j}`);
      stats.passes.push({ name: `native-tile${i}${j}`, ms: Math.round(now() - ts), found: k });
      if (enough(found, o)) return;
    }
  }

  /* scan(source, opts)
     opts.budgetMs   time budget in ms (default 1500); passes that would run past it are skipped
     opts.engine     'auto' (default) | 'wasm' (never native) | 'native' (no WASM fallback)
     opts.hint       {lib: decoders.json object, brand?: id} -> every result gets .fits {serial:[ids], model:[ids]}
     opts.signal     AbortSignal: stop after the current pass
     opts.stopAfter  stop once this many different codes are found (default 2)
     opts.budgetAfterHitMs  budget once one code is found (default 0.6 x budgetMs)
     opts.formats    zxing format names (default the six plate formats)
     opts.tryInvert  also read light-on-dark codes (slower; default false)
     opts.stats      an object that receives {engine, ms, passes:[{name, ms, mp, found}], skipped:[...]} */
  async function scan(source, opts) {
    const o = { ...(opts || {}) }, t0 = now();
    const stats = { passes: [], skipped: [], engine: null };
    const found = [];
    const info = await ready(o.engine === 'wasm' ? { engine: 'wasm' } : {});
    const bmp = await toBitmap(source);
    stats.size = { w: bmp.width, h: bmp.height };
    const aborted = () => !!(o.signal && o.signal.aborted);
    if (aborted()) { try { bmp.close(); } catch (e) {} return out(); }
    try {
      if (info.engine === 'native' && o.engine !== 'wasm') {
        stats.engine = 'native';
        await nativeScan(await nativeDetector(), bmp, o, t0, found, stats);
        if (!found.length && o.engine !== 'native' && now() - t0 < (o.budgetMs == null ? 1500 : o.budgetMs) * 0.7 && !aborted()) {
          stats.engine = 'native+wasm';
          await runWasm(bmp, o, t0, found, stats, aborted); return out();
        }
      } else {
        stats.engine = 'wasm';
        await runWasm(bmp, o, t0, found, stats, aborted); return out();
      }
    } finally { try { bmp.close(); } catch (e) {} }
    return out();
    function out() {
      stats.ms = Math.round(now() - t0);
      if (o.stats) Object.assign(o.stats, stats);
      return found.map(f => {
        const c = classify(f.text, f.format, o.hint);
        const r = { text: f.text, format: f.format, box: f.box, kind: c.kind, parsed: c, engine: f.engine, pass: f.pass };
        if (o.hint && o.hint.lib) {
          r.fits = { serial: [], model: [] };
          for (const v of new Set([c.serial, c.model, ...c.candidates].filter(Boolean))) {
            const ft = fit(v, o.hint);
            if (ft.serial.length && !r.fits.serialValue) { r.fits.serial = ft.serial; r.fits.serialValue = v; }
            if (ft.model.length && !r.fits.modelValue) { r.fits.model = ft.model; r.fits.modelValue = v; }
          }
        }
        return r;
      });
    }
  }

  async function runWasm(bmp, o, t0, found, stats, aborted) {
    const passOpts = { ...o }; delete passOpts.signal; delete passOpts.hint; delete passOpts.stats;
    if (worker || (await startWorker())) {
      // hand our own copy over (transferred, not copied); scan() closes nothing it doesn't own
      const msg = { cmd: 'scan', bitmap: bmp, opts: { ...passOpts, spentMs: now() - t0, have: found.length } };
      const onAbort = () => msg.__id && worker.postMessage({ cmd: 'abort', id: msg.__id });
      if (o.signal) o.signal.addEventListener('abort', onAbort, { once: true });
      try {
        const r = await call(msg, [bmp]);
        for (const f of r.found) addResult(found, f);
        stats.passes.push(...r.stats.passes); stats.skipped.push(...r.stats.skipped); stats.worker = true;
      } finally { if (o.signal) o.signal.removeEventListener('abort', onAbort); }
    } else {
      stats.worker = false;
      await wasmScan(bmp, o, t0, found, stats, aborted);
    }
  }

  self.HVACBarcode = { ready, scan, classify, fit, toReads, FORMATS, _planPasses: planPasses };
})();
