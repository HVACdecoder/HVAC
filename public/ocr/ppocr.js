/* PP-OCR (PaddleOCR v3 detection + v6 small recognition, Apache-2.0) run offline with onnxruntime-web (MIT).
   window.HVACPPOCR.ready()                 -> Promise (loads ort + both models once; files are same-origin, precached)
   window.HVACPPOCR.read(canvas, opts)      -> Promise<[{t, s, box:{x0,y0,x1,y1}, quad:[[x,y]x4], angle}]>  lines, top to bottom
   window.HVACPPOCR.warm()                  -> loads everything and runs a tiny read so the first real scan starts fast;
                                               the first time on a phone it also times text detection on the graphics chip
                                               (WebGPU, ocr/gpu/) against the regular engine and keeps the faster one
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
      const S = { ort, det, rec, cls, keys: ['', ...keys.split('\n')] };
      const ep = epGet();
      S.useGPU = !!(ep && ep.ep === 'gpu' && await gpuUsable());
      return S;
    })();
  }
  // Load everything and run a tiny read, so the first real scan doesn't wait for compiling. The first time on a phone
  // with a graphics chip: time detection both ways on a photo-sized blank canvas and keep the faster one.
  let warming = null;
  function warm() {
    return warming ||= (async () => {
      const S = await ready();
      const blank = document.createElement('canvas'); blank.width = 160; blank.height = 48;
      const g = blank.getContext('2d'); g.fillStyle = '#ddd'; g.fillRect(0, 0, 160, 48); g.fillStyle = '#111'; g.font = 'bold 30px monospace'; g.fillText('AB12', 10, 36);
      await recogBatch(S, [blank]);
      const ep = epGet();
      if (ep && ep.v === 2) return S;
      const big = document.createElement('canvas'); big.width = 1536; big.height = 2048;
      big.getContext('2d').fillStyle = '#888'; big.getContext('2d').fillRect(0, 0, 1536, 2048);
      const time = async f => { const t = performance.now(); await f(); return performance.now() - t; };
      const cpu = async () => { const d = detInput(big, 2048, false); await S.det.run({ [S.det.inputNames[0]]: new S.ort.Tensor('float32', d.x, [1, 3, d.h, d.w]) }); };
      await cpu(); const c = await time(cpu);
      let gms = null;
      if (await gpuUsable()) {
        let G = null;
        try { G = await gpuStart(); const run = async () => { const d = detInput(big, 2048, true); await G.run(d.x, d.w, d.h); };
          // (a graphics chip far slower than the processor gives up at once instead of tying the phone up)
          const capped = () => Promise.race([time(run), new Promise((_, no) => setTimeout(() => no(new Error('slow')), c * 3 + 3000))]);
          await capped(); gms = Math.min(await capped(), await capped()); } catch (e) { gms = null; }
        if (gms == null || gms >= c * 0.8) try { G && G.kill(); } catch (e) {}
      }
      const useGPU = gms != null && gms < c * 0.8;
      epSet({ v: 2, ep: useGPU ? 'gpu' : 'cpu', cpu: Math.round(c), gpu: gms == null ? null : Math.round(gms), at: Date.now() });
      S.useGPU = useGPU;
      return S;
    })().catch(e => { warming = null; throw e; });
  }
  // ---- graphics chip (WebGPU) detection, in ocr/gpu/det-worker.js ----
  const EPKEY = 'pp.ep.v1';
  const epGet = () => { try { return JSON.parse(localStorage.getItem(EPKEY) || 'null'); } catch (e) { return null; } };
  const epSet = v => { try { localStorage.setItem(EPKEY, JSON.stringify(v)); } catch (e) {} };
  let gpu = null;           // Promise<{run(x,w,h)}> once started
  async function gpuUsable() {
    if (self.__hvacPPNoGPU || !navigator.gpu || typeof Worker === 'undefined') return false;
    try {
      const a = await navigator.gpu.requestAdapter();
      if (!a) return false;
      const info = a.info || (a.requestAdapterInfo ? await a.requestAdapterInfo() : {}) || {};
      // a software stand-in for a graphics chip is never faster
      if (/swiftshader|llvmpipe|software/i.test((info.architecture || '') + ' ' + (info.description || '') + ' ' + (info.vendor || '')) && !self.__hvacPPForceGPU) return false;
      return true;
    } catch (e) { return false; }
  }
  function gpuStart() {
    return gpu ||= new Promise((ok, no) => {
      const w = new Worker(BASE + 'gpu/det-worker.js'), pend = new Map(); let id = 0;
      const to = setTimeout(() => { w.terminate(); no(new Error('gpu init timeout')); }, 45000);
      w.onmessage = e => {
        const m = e.data;
        if (m.ok) { clearTimeout(to); ok({ kill: () => { w.terminate(); gpu = null; }, run: (x, ww, hh) => new Promise((res, rej) => { const k = ++id; pend.set(k, { res, rej }); w.postMessage({ run: 1, id: k, x, w: ww, h: hh }, [x.buffer]); }) }); return; }
        if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.err ? p.rej(new Error(m.err)) : p.res(m.prob); return; }
        if (m.err) { clearTimeout(to); w.terminate(); no(new Error(m.err)); }
      };
      w.onerror = e => { clearTimeout(to); no(new Error('gpu worker: ' + (e.message || 'error'))); };
      w.postMessage({ init: 1, base: BASE + 'gpu/', model: BASE + 'models/det.onnx' });
    }).catch(e => { gpu = null; throw e; });
  }
  // ---- detection ----
  // On the graphics chip every new input size means compiling again, so the photo goes on a fixed-size canvas
  // (2048×1536 or 1536×2048 at the usual size); the extra area is neutral grey and reads as nothing.
  function detInput(src, maxSide, fixed) {
    const W = src.width, H = src.height, sc = Math.min(1, maxSide / Math.max(W, H));
    let w = Math.max(32, Math.round(W * sc / 32) * 32), h = Math.max(32, Math.round(H * sc / 32) * 32);
    let cw = w, ch = h;
    if (fixed) { const L = Math.ceil(maxSide / 32) * 32, S2 = Math.ceil(maxSide * 0.75 / 32) * 32;
      const [fw, fh] = W >= H ? [L, S2] : [S2, L]; if (w <= fw && h <= fh) { cw = fw; ch = fh; } }
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data, n = cw * ch, x = new Float32Array(3 * n);
    // BGR order, ImageNet mean/std (as the Paddle model was trained); padding stays 0 (= the mean colour)
    const M = [0.406, 0.456, 0.485], SD = [0.225, 0.224, 0.229];
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) { const q = (yy * w + xx) * 4, i = yy * cw + xx, r = px[q], gg = px[q + 1], b = px[q + 2];
      x[i] = (b / 255 - M[0]) / SD[0]; x[n + i] = (gg / 255 - M[1]) / SD[1]; x[2 * n + i] = (r / 255 - M[2]) / SD[2]; }
    return { x, w: cw, h: ch, sx: W / w, sy: H / h };
  }
  async function detect(S, src, maxSide) {
    if (S.useGPU) {
      const d = detInput(src, maxSide, true);
      try { const g = await gpuStart(); const prob = await g.run(d.x, d.w, d.h); S.lastEP = 'gpu'; return { prob, w: d.w, h: d.h, sx: d.sx, sy: d.sy }; }
      catch (e) { S.useGPU = false; epSet({ ep: 'cpu', err: String(e.message || e).slice(0, 80), at: Date.now() }); }
    }
    const d = detInput(src, maxSide, false);
    const out = await S.det.run({ [S.det.inputNames[0]]: new S.ort.Tensor('float32', d.x, [1, 3, d.h, d.w]) });
    S.lastEP = 'cpu';
    return { prob: out[S.det.outputNames[0]].data, w: d.w, h: d.h, sx: d.sx, sy: d.sy };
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
      // besides the best reading, keep each character's runner-up (when it came within reach): the scan uses those to
      // choose between look-alikes (5/S, 0/O, 8/B) by what the reader actually saw, not by a fixed table
      const ch = [], al = []; let last = 0, ps = 0, pn = 0;
      for (let i = 0; i < T; i++) {
        const base = (k * T + i) * C; let bi = 0, bv = -1, b2 = 0, v2 = -1;
        for (let j = 0; j < C; j++) { const v = d[base + j]; if (v > bv) { b2 = bi; v2 = bv; bv = v; bi = j; } else if (v > v2) { v2 = v; b2 = j; } }
        if (bi && bi !== last) { ch.push(S.keys[bi] || ''); al.push(b2 && v2 >= 0.04 && bv < 0.985 ? [S.keys[b2] || '', +(v2 / Math.max(bv, 1e-6)).toFixed(3)] : null); ps += bv; pn++; }
        else if (bi && bi === last && al.length && b2 && v2 >= 0.04) {   // the same character held over several steps: keep its strongest runner-up
          const r = +(v2 / Math.max(bv, 1e-6)).toFixed(3), cur = al[al.length - 1]; if (!cur || r > cur[1]) al[al.length - 1] = [S.keys[b2] || '', r];
        }
        last = bi;
      }
      let a = 0, z = ch.length; while (a < z && ch[a] === ' ') a++; while (z > a && ch[z - 1] === ' ') z--;
      res.push({ t: ch.slice(a, z).join(''), s: pn ? ps / pn : 0, alt: al.slice(a, z) });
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
  // the same check for many lines in one run (it was one run per line: 50-150 runs a photo)
  async function flippedBatch(S, cs) {
    const W = 192, n = W * 48, out = [];
    for (let s0 = 0; s0 < cs.length; s0 += 32) {
      const part = cs.slice(s0, s0 + 32), B = part.length, x = new Float32Array(B * 3 * n);
      part.forEach((c, k) => {
        const cw = Math.min(W, Math.ceil(c.width * 48 / c.height)), t = document.createElement('canvas'); t.width = cw; t.height = 48;
        t.getContext('2d').drawImage(c, 0, 0, cw, 48);
        const px = t.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cw, 48).data, o = k * 3 * n;
        for (let y = 0; y < 48; y++) for (let xx = 0; xx < cw; xx++) { const i = o + y * W + xx, q = (y * cw + xx) * 4;
          x[i] = (px[q + 2] / 255 - 0.5) / 0.5; x[n + i] = (px[q + 1] / 255 - 0.5) / 0.5; x[2 * n + i] = (px[q] / 255 - 0.5) / 0.5; }
      });
      const o = (await S.cls.run({ [S.cls.inputNames[0]]: new S.ort.Tensor('float32', x, [B, 3, 48, W]) }))[S.cls.outputNames[0]].data;
      for (let k = 0; k < B; k++) out.push(o[k * 2 + 1] > o[k * 2] && o[k * 2 + 1] > 0.9);
    }
    return out;
  }
  function turn180(c) { const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; const g = t.getContext('2d'); g.translate(c.width, c.height); g.rotate(Math.PI); g.drawImage(c, 0, 0); return t; }
  async function read(src, opts = {}) {
    const S = await ready();
    const t0 = performance.now(), tm = { det: 0, cls: 0, rec: 0, lines: 0 };
    const { prob, w, h, sx, sy } = await detect(S, src, opts.maxSide || 2048);
    tm.det = performance.now() - t0; tm.ep = S.lastEP;
    const bs = boxes(prob, w, h, opts);
    const items = [];
    let ta = performance.now();
    S.minW = opts.minW ?? 320;
    for (const b of bs) {
      if (opts.stop && opts.stop()) return [];
      // a line far longer than any model or serial with its label (a sentence of warning text) is skipped
      if (opts.maxRatio && b.w / b.h > opts.maxRatio) continue;
      items.push({ b, c: cropLine(src, b, sx, sy), flip: false, sx, sy, minScore: opts.minScore ?? 0.5 });
    }
    if (self.__hvacPPClsOne) { for (const it of items) if (await flipped(S, it.c)) { it.c = turn180(it.c); it.flip = true; } }
    else { const fl = await flippedBatch(S, items.map(it => it.c)); items.forEach((it, k) => { if (fl[k]) { it.c = turn180(it.c); it.flip = true; } }); }
    tm.cls = performance.now() - ta; ta = performance.now();
    const recAll = async list => {
      // similar widths together, so little of each batch is padding
      list.sort((p, q) => p.c.width - q.c.width);
      for (let i = 0; i < list.length;) {
        if (opts.stop && opts.stop()) return false;
        const batch = [list[i++]];
        while (i < list.length && batch.length < (opts.batch || 16) && list[i].c.width <= Math.max(320, batch[0].c.width) * 1.5) batch.push(list[i++]);
        const rs = await recogBatch(S, batch.map(x => x.c));
        batch.forEach((it, k) => { it.r = rs[k]; });
      }
      return true;
    };
    // Lines first (opts.first: the ones beside the MODEL / SERIAL labels another reader found): read those, hand them to
    // opts.onFirst, then the rest — which the scan stops (opts.stop) when the first ones already settled the numbers.
    if (opts.first && opts.onFirst) {
      let pick = null;
      try { pick = await opts.first(items.map(({ b }) => { const hw = b.w / 2, hh = b.h / 2, c = Math.abs(Math.cos(b.a)), sn = Math.abs(Math.sin(b.a)), ex = hw * c + hh * sn, ey = hw * sn + hh * c;
        return { x0: (b.cx - ex) * sx, y0: (b.cy - ey) * sy, x1: (b.cx + ex) * sx, y1: (b.cy + ey) * sy }; })); } catch (e) { pick = null; }
      if (pick && pick.length) {
        const firstItems = pick.map(i => items[i]).filter(Boolean);
        if (!(await recAll(firstItems))) return [];
        tm.first = performance.now() - ta; tm.firstLines = firstItems.length;
        try { opts.onFirst(toLines(firstItems)); } catch (e) {}
      }
    }
    if (!(await recAll(items.filter(it => !it.r)))) return [];
    tm.rec = performance.now() - ta; tm.lines = items.length;
    const out = toLines(items);
    read.last = tm;
    return out;
  }
  function toLines(items) {
    const out = [];
    for (const { b, r, flip, sx, sy, minScore } of items) {
      if (!r) continue;
      if (!r.t || r.s < minScore) continue;
      if (r.alt && r.alt.some(Boolean)) noteAlt(r.t, r.alt);
      const cos = Math.cos(b.a), sin = Math.sin(b.a), hw = b.w / 2, hh = b.h / 2;
      const quad = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => [(b.cx + u * cos - v * sin) * sx, (b.cy + u * sin + v * cos) * sy]);
      const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
      out.push({ t: r.t, s: +r.s.toFixed(3), box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }, quad, angle: +(b.a * 180 / Math.PI).toFixed(1), flip });
    }
    out.sort((a, b) => (a.box.y0 + a.box.y1) - (b.box.y0 + b.box.y1));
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
        rs.forEach((r, i) => { if (r.t && r.s >= 0.5) { res.push({ t: r.t, s: +r.s.toFixed(3), how: kinds[i] + (pad > 1 ? '+margin' : '') }); if (r.alt && r.alt.some(Boolean)) noteAlt(r.t, r.alt); } });
      }
      out.push(res);
    }
    return out;
  }
  // runner-up characters of recent reads, by text (the scan looks a value up here; cleared per scan with clearAlts)
  const ALT = new Map();
  function noteAlt(t, alt) { if (ALT.size > 400) ALT.clear(); if (!ALT.has(t)) ALT.set(t, alt); }
  // runner-ups for value v (cleaned A-Z0-9) if a read line contains it: [{ch: cost}] per position, or null
  function altsFor(v) {
    for (const [t, alt] of ALT) {
      let clean = '', idx = [];
      for (let i = 0; i < t.length; i++) { const c = t[i].toUpperCase(); if (/[A-Z0-9]/.test(c)) { clean += c; idx.push(i); } }
      const at = clean.indexOf(v); if (at < 0) continue;
      const out = []; let any = false;
      for (let i = 0; i < v.length; i++) { const a = alt[idx[at + i]]; if (a && /^[A-Z0-9]$/.test(a[0].toUpperCase()) && a[0].toUpperCase() !== v[i]) {
        // cost of swapping to the runner-up: small when it came close (ratio 1 = tie), larger when it barely registered
        out.push({ [a[0].toUpperCase()]: Math.max(0.08, Math.min(1.2, 0.1 - 0.45 * Math.log(a[1]))) }); any = true; } else out.push(null); }
      return any ? out : null;
    }
    return null;
  }
  reread.noteAlt = noteAlt;
  window.HVACPPOCR = { ready, read, reread, warm, engine: () => epGet(), altsFor, clearAlts: () => ALT.clear() };
})();
