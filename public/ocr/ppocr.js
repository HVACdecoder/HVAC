/* PP-OCR (PaddleOCR v3 detection + recognition, Apache-2.0) run offline with onnxruntime-web (MIT).
   window.HVACPPOCR.ready()                 -> Promise (loads ort + both models once; files are same-origin, precached)
   window.HVACPPOCR.read(canvas, opts)      -> Promise<[{t, s, box:{x0,y0,x1,y1}, quad:[[x,y]x4], angle}]>  lines, top to bottom
     opts.maxSide (default 1600)   longest side the detector sees
     opts.minScore (default 0.5)   lines below this recognition score are dropped
   The recognizer's output layer was cut down to digits, letters and - / . : # ( ) & , + (models/rec_ascii.onnx), so it
   can only answer with characters that appear on rating plates. */
(function () {
  'use strict';
  const BASE = new URL('.', (document.currentScript && document.currentScript.src) || location.href).href;
  let st = null;
  function loadScript(src) {
    return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('load ' + src)); document.head.appendChild(s); });
  }
  function ready() {
    return st ||= (async () => {
      if (!window.ort) await loadScript(BASE + 'ort/ort.wasm.min.js');
      const ort = window.ort;
      ort.env.wasm.wasmPaths = BASE + 'ort/';
      ort.env.wasm.numThreads = self.__hvacPPThreads || (self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1);
      // (run in ort's own worker, so the page stays responsive while it reads)
      ort.env.wasm.proxy = !self.__hvacPPNoProxy;
      const opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
      const [det, rec, keys, cls] = await Promise.all([
        ort.InferenceSession.create(BASE + 'models/det.onnx', opt),
        ort.InferenceSession.create(BASE + 'models/rec_ascii.onnx', opt),
        fetch(BASE + 'models/keys_ascii.txt').then(r => r.text()),
        ort.InferenceSession.create(BASE + 'models/cls.onnx', opt),
      ]);
      return { ort, det, rec, cls, keys: ['', ...keys.split('\n')] };
    })();
  }
  // ---- detection ----
  async function detect(S, src, maxSide) {
    const W = src.width, H = src.height, sc = Math.min(1, maxSide / Math.max(W, H));
    let w = Math.max(32, Math.round(W * sc / 32) * 32), h = Math.max(32, Math.round(H * sc / 32) * 32);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data, n = w * h, x = new Float32Array(3 * n);
    // BGR order, ImageNet mean/std (as the Paddle model was trained)
    const M = [0.406, 0.456, 0.485], SD = [0.225, 0.224, 0.229];
    for (let i = 0; i < n; i++) { const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2];
      x[i] = (b / 255 - M[0]) / SD[0]; x[n + i] = (gg / 255 - M[1]) / SD[1]; x[2 * n + i] = (r / 255 - M[2]) / SD[2]; }
    const out = await S.det.run({ [S.det.inputNames[0]]: new S.ort.Tensor('float32', x, [1, 3, h, w]) });
    const prob = out[S.det.outputNames[0]].data;
    return { prob, w, h, sx: W / w, sy: H / h };
  }
  // connected components of prob > thr (4-connected), each -> min-area rectangle of its convex hull, scored by mean prob
  function boxes(prob, w, h, { thr = 0.3, boxThr = 0.5, unclip = 1.6 } = {}) {
    const lab = new Int32Array(w * h), out = [], stack = new Int32Array(w * h);
    let id = 0;
    for (let s = 0; s < w * h; s++) {
      if (lab[s] || prob[s] <= thr) continue;
      id++; let sp = 0, sum = 0, cnt = 0; stack[sp++] = s; lab[s] = id;
      const pts = [];
      let minX = w, maxX = 0, minY = h, maxY = 0;
      while (sp) {
        const p = stack[--sp], px = p % w, py = (p - px) / w; sum += prob[p]; cnt++;
        // only edge pixels matter for the hull
        if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py;
        const edge = px === 0 || py === 0 || px === w - 1 || py === h - 1 || prob[p - 1] <= thr || prob[p + 1] <= thr || prob[p - w] <= thr || prob[p + w] <= thr;
        if (edge) pts.push([px, py], [px + 1, py], [px, py + 1], [px + 1, py + 1]);
        if (px > 0 && !lab[p - 1] && prob[p - 1] > thr) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (px < w - 1 && !lab[p + 1] && prob[p + 1] > thr) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (py > 0 && !lab[p - w] && prob[p - w] > thr) { lab[p - w] = id; stack[sp++] = p - w; }
        if (py < h - 1 && !lab[p + w] && prob[p + w] > thr) { lab[p + w] = id; stack[sp++] = p + w; }
      }
      if (cnt < 6 || maxY - minY < 3 || sum / cnt < boxThr) continue;
      const r = minRect(hull(pts));
      if (!r || Math.min(r.w, r.h) < 3) continue;
      const A = r.w * r.h, L = 2 * (r.w + r.h), d = A * unclip / L;
      out.push({ cx: r.cx, cy: r.cy, w: r.w + 2 * d, h: r.h + 2 * d, a: r.a, score: sum / cnt });
    }
    return out;
  }
  function hull(P) {
    P.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    lo.pop(); up.pop(); return lo.concat(up);
  }
  // smallest-area enclosing rectangle (rotating calipers over hull edges); w = along the long side
  function minRect(H) {
    if (H.length < 3) return null;
    let best = null;
    for (let i = 0; i < H.length; i++) {
      const p = H[i], q = H[(i + 1) % H.length], ex = q[0] - p[0], ey = q[1] - p[1], L = Math.hypot(ex, ey); if (!L) continue;
      const ux = ex / L, uy = ey / L;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const r of H) { const a = r[0] * ux + r[1] * uy, b = -r[0] * uy + r[1] * ux; if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b; }
      const area = (a1 - a0) * (b1 - b0);
      if (!best || area < best.area) best = { area, ux, uy, a0, a1, b0, b1 };
    }
    let { ux, uy, a0, a1, b0, b1 } = best;
    const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
    let w = a1 - a0, h = b1 - b0, ang = Math.atan2(uy, ux);
    if (h > w) { [w, h] = [h, w]; ang += Math.PI / 2; }
    // keep the angle within ±90° so text reads left to right
    while (ang > Math.PI / 2) ang -= Math.PI; while (ang <= -Math.PI / 2) ang += Math.PI;
    return { cx: ca * ux - cb * uy, cy: ca * uy + cb * ux, w, h, a: ang };
  }
  // ---- recognition ----
  const RH = 48;
  function cropLine(src, b, sx, sy) {
    const w = b.w * sx, h = b.h * sy, cx = b.cx * sx, cy = b.cy * sy;
    const ow = Math.max(8, Math.min(1600, Math.ceil(w * RH / h))), c = document.createElement('canvas'); c.width = ow; c.height = RH;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, ow, RH); g.imageSmoothingQuality = 'high';
    g.setTransform(ow / w, 0, 0, RH / h, 0, 0);
    g.translate(w / 2, h / 2); g.rotate(-b.a); g.translate(-cx, -cy);
    g.drawImage(src, 0, 0);
    return c;
  }
  // recognize several line crops in one run: padded on the right to the widest (and at least 320 px, as the model
  // was trained), zeros after normalizing
  async function recogBatch(S, cs) {
    const w = Math.max(S.minW ?? 320, ...cs.map(c => c.width)), n = w * RH, B = cs.length, x = new Float32Array(B * 3 * n);
    cs.forEach((c, k) => {
      const cw = c.width, px = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cw, RH).data, o = k * 3 * n;
      for (let y = 0; y < RH; y++) for (let xx = 0; xx < cw; xx++) { const i = o + y * w + xx, q = (y * cw + xx) * 4;
        x[i] = (px[q + 2] / 255 - 0.5) / 0.5; x[n + i] = (px[q + 1] / 255 - 0.5) / 0.5; x[2 * n + i] = (px[q] / 255 - 0.5) / 0.5; }
    });
    const out = await S.rec.run({ [S.rec.inputNames[0]]: new S.ort.Tensor('float32', x, [B, 3, RH, w]) });
    const o = out[S.rec.outputNames[0]], [, T, C] = o.dims, d = o.data, res = [];
    for (let k = 0; k < B; k++) {
      let t = '', last = 0, ps = 0, pn = 0;
      for (let i = 0; i < T; i++) {
        const base = (k * T + i) * C; let bi = 0, bv = -1; for (let j = 0; j < C; j++) { const v = d[base + j]; if (v > bv) { bv = v; bi = j; } }
        if (bi && bi !== last) { t += S.keys[bi] || ''; ps += bv; pn++; }
        last = bi;
      }
      res.push({ t: t.trim(), s: pn ? ps / pn : 0 });
    }
    return res;
  }
  // upside-down line? (PaddleOCR's 0°/180° line classifier, 48×192 input)
  async function flipped(S, c) {
    const W = 192, cw = Math.min(W, Math.ceil(c.width * 48 / c.height)), t = document.createElement('canvas'); t.width = cw; t.height = 48;
    t.getContext('2d').drawImage(c, 0, 0, cw, 48);
    const px = t.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cw, 48).data, n = W * 48, x = new Float32Array(3 * n);
    for (let y = 0; y < 48; y++) for (let xx = 0; xx < cw; xx++) { const i = y * W + xx, q = (y * cw + xx) * 4;
      x[i] = (px[q + 2] / 255 - 0.5) / 0.5; x[n + i] = (px[q + 1] / 255 - 0.5) / 0.5; x[2 * n + i] = (px[q] / 255 - 0.5) / 0.5; }
    const o = (await S.cls.run({ [S.cls.inputNames[0]]: new S.ort.Tensor('float32', x, [1, 3, 48, W]) }))[S.cls.outputNames[0]].data;
    return o[1] > o[0] && o[1] > 0.9;
  }
  function turn180(c) { const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; const g = t.getContext('2d'); g.translate(c.width, c.height); g.rotate(Math.PI); g.drawImage(c, 0, 0); return t; }
  async function read(src, opts = {}) {
    const S = await ready();
    const t0 = performance.now(), tm = { det: 0, cls: 0, rec: 0, lines: 0 };
    const { prob, w, h, sx, sy } = await detect(S, src, opts.maxSide || 2048);
    tm.det = performance.now() - t0;
    const bs = boxes(prob, w, h, opts);
    const out = [], items = [];
    let ta = performance.now();
    S.minW = opts.minW ?? 320;
    for (const b of bs) {
      if (opts.stop && opts.stop()) return [];
      // a line far longer than any model or serial with its label (a sentence of warning text) is skipped
      if (opts.maxRatio && b.w / b.h > opts.maxRatio) continue;
      let c = cropLine(src, b, sx, sy);
      let flip = false;
      if (await flipped(S, c)) { c = turn180(c); flip = true; }
      items.push({ b, c, flip });
    }
    tm.cls = performance.now() - ta; ta = performance.now();
    // similar widths together, so little of each batch is padding
    items.sort((p, q) => p.c.width - q.c.width);
    for (let i = 0; i < items.length;) {
      if (opts.stop && opts.stop()) return [];
      const batch = [items[i++]];
      while (i < items.length && batch.length < (opts.batch || 8) && items[i].c.width <= Math.max(320, batch[0].c.width) * 1.5) batch.push(items[i++]);
      const rs = await recogBatch(S, batch.map(x => x.c));
      batch.forEach((it, k) => { it.r = rs[k]; });
    }
    tm.rec = performance.now() - ta; tm.lines = items.length;
    for (const { b, r, flip } of items) {
      if (!r.t || r.s < (opts.minScore ?? 0.5)) continue;
      const cos = Math.cos(b.a), sin = Math.sin(b.a), hw = b.w / 2, hh = b.h / 2;
      const quad = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => [(b.cx + u * cos - v * sin) * sx, (b.cy + u * sin + v * cos) * sy]);
      const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
      out.push({ t: r.t, s: +r.s.toFixed(3), box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }, quad, angle: +(b.a * 180 / Math.PI).toFixed(1), flip });
    }
    out.sort((a, b) => (a.box.y0 + a.box.y1) - (b.box.y0 + b.box.y1));
    read.last = tm;
    return out;
  }
  // Read given lines again, closer: each line (a quad from read()) cut from the full photo with a little more margin and
  // read in several versions — as is, contrast-stretched, sharpened, and with a wider margin. Returns, per line, the
  // texts of every version that read with a score of at least 0.5.
  function variant(c, kind) {
    const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
    const g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0);
    if (kind === 'plain') return t;
    const id = g.getImageData(0, 0, t.width, t.height), p = id.data, n = t.width * t.height;
    if (kind === 'stretch') {
      const h = new Uint32Array(256); for (let i = 0; i < p.length; i += 4) h[(p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10 | 0]++;
      let lo = 0, hi = 255, a = 0; for (; lo < 254 && (a += h[lo]) < n * 0.03; lo++); a = 0; for (; hi > lo + 1 && (a += h[hi]) < n * 0.03; hi--);
      const k = 255 / Math.max(1, hi - lo);
      for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, (((p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10) - lo) * k)) | 0; p[i] = p[i + 1] = p[i + 2] = v; }
    } else if (kind === 'sharp') {
      const w = t.width, src = new Uint8ClampedArray(p);
      for (let y = 1; y < t.height - 1; y++) for (let x = 1; x < w - 1; x++) for (let ch = 0; ch < 3; ch++) {
        const i = (y * w + x) * 4 + ch;
        p[i] = 5 * src[i] - src[i - 4] - src[i + 4] - src[i - w * 4] - src[i + w * 4];
      }
    }
    g.putImageData(id, 0, 0); return t;
  }
  async function reread(src, lines, opts = {}) {
    const S = await ready(), out = [];
    for (const L of lines) {
      const q = L.quad, cx = (q[0][0] + q[2][0]) / 2, cy = (q[0][1] + q[2][1]) / 2;
      const w = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), h = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]), a = (L.angle || 0) * Math.PI / 180;
      const res = [];
      for (const [pad, kinds] of [[1, ['plain', 'stretch', 'sharp']], [1.25, ['plain']]]) {
        if (opts.stop && opts.stop()) return out;
        let c = cropLine(src, { cx, cy, w: w + h * (pad - 1) * 2, h: h * pad, a }, 1, 1);
        if (L.flip) c = turn180(c);
        const cs = kinds.map(k => variant(c, k));
        const rs = await recogBatch(S, cs);
        rs.forEach((r, i) => { if (r.t && r.s >= 0.5) res.push({ t: r.t, s: +r.s.toFixed(3), how: kinds[i] + (pad > 1 ? '+margin' : '') }); });
      }
      out.push(res);
    }
    return out;
  }
  window.HVACPPOCR = { ready, read, reread };
})();
