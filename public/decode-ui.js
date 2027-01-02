/* Decode tab: model / serial decoding, brand fallback, and rating-plate photo scan (on-device OCR). */
{
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ds = { model: '', serial: '', brand: '', img: null, status: '', ocrText: '', rot: 0, crops: {}, boxes: {}, alt: {}, busy: false };
let LIB = null, libLoading = null, worker = null, WARR = null;
fetch('tools/warranty.json').then(r => r.json()).then(d => { WARR = d; }).catch(() => {});

function loadLib() {
  if (LIB) return Promise.resolve(LIB);
  return libLoading ||= Promise.all([fetch('decoders.json').then(r => r.json()).then(d => (LIB = d)).catch(() => (LIB = { brands: [] })), loadKnown()]).then(() => LIB);
}
// Known model stems (app/models.txt): model-number beginnings from the manuals, wiring and startup lists and the
// ENERGY STAR certified-product lists. Used as evidence when picking a model read: a read that starts with a known
// stem of 7+ characters is far more often right than one that doesn't (on the job photos, offered-only models with
// such a stem were right 14 times in 23; without one, 5 in 96). Never used to invent characters.
let KNOWN = null, KNOWN_BY = null;
const LOOK = ['O0QD', 'I1L', 'S5', 'Z2', 'B8', 'G6', 'T7', 'A4'];
const lookKey = c => { for (const g of LOOK) if (g.includes(c)) return g[0]; return c; };
function loadKnown() {
  return fetch('models.txt').then(r => r.ok ? r.text() : '').then(t => {
    const set = new Set(), by = new Map();
    for (const l of t.split('\n')) { const v = l.trim(); if (!v || v[0] === '#') continue; set.add(v); const k = [...v.slice(0, 3)].map(lookKey).join(''); (by.get(k) || by.set(k, []).get(k)).push(v); }
    KNOWN = set; KNOWN_BY = by;
  }).catch(() => { KNOWN = new Set(); KNOWN_BY = new Map(); });
}
// length of the longest known stem the value starts with (0 = none of 5+ characters)
function knownStem(v) {
  if (!KNOWN || !v) return 0;
  for (let L = Math.min(v.length, 24); L >= 5; L--) if (KNOWN.has(v.slice(0, L))) return L;
  return 0;
}
// A read whose beginning differs from a known stem (7+ characters) only by look-alikes (6/G, 5/S, 0/O, 1/I, 8/B, 2/Z,
// 7/T, 4/A): the stem's spelling, with the rest of the read kept. Only when the read itself starts with no known stem
// of 6+ characters.
function snapStem(v) {
  if (!KNOWN_BY || !v || v.length < 7 || knownStem(v) >= 6) return null;
  const same = (a, b) => a === b || lookKey(a) === lookKey(b);
  let best = null;
  for (const k of KNOWN_BY.get([...v.slice(0, 3)].map(lookKey).join('')) || []) {
    if (k.length < 7 || k.length > v.length || (best && k.length <= best.length)) continue;
    let ok = true; for (let i = 0; i < k.length && ok; i++) ok = same(k[i], v[i]);
    if (ok) best = k;
  }
  if (!best || best === v.slice(0, best.length)) return null;
  let subs = 0; for (let i = 0; i < best.length; i++) if (best[i] !== v[i]) subs++;
  return { v: best + v.slice(best.length), subs };
}

const allNames = () => (LIB?.brands || []).flatMap(b => [[b.name, b.id], ...(b.aliases || []).map(a => [a, b.id])]);

// ---------- rating plate text -> brand / model / serial ----------
const GENERIC_BRAND_WORDS = /^(performance|performance plus|performance platinum|comfort|professional|champion|guardian|state|state select|american|century|miller|concord|fury|medal|premier plus|infinity|evolution|weathermaker|allied|mars|addison|pioneer|vanguard|marathon|richmond|defender|apollo|envirotemp|glascote|permaglas|proline|reliance|revolv|mammoth|broan|philco|gibson|kenmore|whirlpool|general electric|nutone|airquest|iq drive|multi f|art cool|windfree|climapure|runtru|superflue|defender safety system|ef series|corsaire|sure comfort|paloma)$/i;
function parsePlate(text) {
  const T = text.toUpperCase().replace(/[|]/g, 'I');
  const lines = T.split(/\n+/).map(l => l.trim()).filter(Boolean);
  const out = {};
  const grab = (labelRe) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(labelRe);
      if (!m) continue;
      const rest = lines[i].slice(m.index + m[0].length).replace(/^[\s:#.\-=]+/, '');
      const tok = rest.match(/^[A-Z0-9][A-Z0-9\-\/.]{4,}/);
      if (tok) return tok[0];
      const nxt = (lines[i + 1] || '').match(/^[A-Z0-9][A-Z0-9\-\/.]{4,}/);
      if (nxt) return nxt[0];
    }
    return '';
  };
  out.model = grab(/\b(MODEL\s*(NO\.?|NUMBER|#)?|MOD\.?\s*(NO\.?|#)|M\/N|M\.N\.?)/);
  out.serial = grab(/\b(SERIAL\s*(NO\.?|NUMBER|#)?|SER\.?\s*(NO\.?|#)|S\/N|S\.N\.?)/);
  // brand: longest name or alias found as a word
  let best = null;
  for (const [n, id] of allNames()) {
    // Ordinary words and 2–3 letter names ("Performance", "Comfort", "Professional", "State", "GE", "LG") turn up in
    // plate wording and in misread noise, and a wrong brand makes every right number "not fit": skip them.
    if (n.replace(/[^A-Za-z]/g, '').length <= 3 || GENERIC_BRAND_WORDS.test(n)) continue;
    const re = new RegExp('(^|[^A-Z])' + n.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^A-Z]|$)');
    if (re.test(T) && (!best || n.length > best[0].length)) best = [n, id];
  }
  if (best) out.brand = best[1];
  // Rinnai tankless plates: the name is small, worn or out of frame, but every plate prints Rinnai's design patent
  // ("US PAT. D533,928 S") and most the internal "REU-…" model code
  else if (RINNAI_MARK.test(T)) out.brand = 'rinnai';
  return out;
}
const RINNAI_MARK = /PAT\.?\s*D\s*[35]33[,.\s]?\s*928|\bREU-[A-Z]{1,3}\d{4}/;

// ---------- OCR ----------
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }
// One reader (Tesseract worker) is shared by all scans and kept loaded. A scan that is cancelled or replaced stops
// at its next step, so at most the one read already in progress finishes in the background (stopping the worker
// mid-job makes the library throw, and reloading it costs more than finishing that one read).
let progressFn = null;
function makeWorker(main) {
  return (async () => {
    if (!self.Tesseract) await loadScript('ocr/tesseract.min.js');
    const abs = p => new URL(p, location.href).href;
    const w = await Tesseract.createWorker('eng', 1, {
      workerPath: abs('ocr/worker-wrap.js'), workerBlobURL: false, corePath: abs('ocr/'), langPath: abs('ocr'), gzip: true, cacheMethod: 'none',
      logger: m => main && progressFn && m.progress != null && progressFn(m.status, m.progress)
    });
    // send the reader's own diagnostic chatter ("Estimating resolution…") to nowhere instead of the console
    try { await w.setParameters({ debug_file: '/dev/null' }); } catch (e) {}
    w.jobs = 0;
    return w;
  })();
}
let mainReady = false;
function getWorker() { return worker ||= makeWorker(true).then(w => { mainReady = true; return w; }, e => { worker = null; mainReady = false; throw e; }); }
// A second reader lets two small, independent reads (the model line and the serial line, the date…) run at the same
// time on phones with more than one core. It is only made once the first is ready, and only with enough memory.
let worker2 = null, worker2Ready = null;
// (each reader holds its own copy of the language model and working memory, roughly 40–80 MB)
const canSecond = () => (navigator.hardwareConcurrency || 2) >= 2 && (navigator.deviceMemory || 4) >= 3;
function warmSecond() {
  if (worker2 || !canSecond()) return;
  worker2 = makeWorker(false).then(w => (worker2Ready = w), e => { worker2 = null; worker2Ready = null; return null; });
}
// Load the reader before it's needed, so a scan starts reading at once: the first reader when the app has sat idle a
// moment after start, and both when the Decode tab is opened (the second only once the first is ready).
let warmed = false;
function warmReader(second) {
  const c = navigator.connection;
  if ((navigator.deviceMemory && navigator.deviceMemory < 2) || (c && c.saveData)) return;
  const idle = f => self.requestIdleCallback ? requestIdleCallback(f, { timeout: 4000 }) : setTimeout(f, 1500);
  if (!warmed) { warmed = true; loadLib(); }
  getWorker().then(() => { if (second) idle(() => warmSecond()); idle(() => { if (self.HVACPPOCR && HVACPPOCR.warm && !self.__hvacNoPP) HVACPPOCR.warm().catch(() => {}); }); }).catch(() => { warmed = false; });
}
setTimeout(() => { self.requestIdleCallback ? requestIdleCallback(() => warmReader(false), { timeout: 8000 }) : warmReader(false); }, 2500);
// Only used when the reader failed: throw it away (after any job it is running) so the next scan starts clean.
let inflight = null;
function stopWorker() {
  const p = worker, p2 = worker2, job = inflight; worker = null; worker2 = null; worker2Ready = null; inflight = null; warmed = false; mainReady = false;
  if (p) p.then(w => (job ? job.catch(() => {}) : null)).then(() => p).then(w => w.terminate()).catch(() => {});
  if (p2) p2.then(w => w && setTimeout(() => w.terminate(), 3000)).catch(() => {});
}
// The reader library turns a canvas into a PNG on this (main) thread and decodes it again inside the reader. A plain
// 8-bit gray PGM is ~6× cheaper both ways (and a quarter of the size to hand over). Gray is what every read wants anyway.
function pgmOf(canvas) {
  if (canvas && canvas.pgm) return canvas.pgm;
  if (!canvas || !canvas.getContext || !self.Blob) return canvas;
  const W = canvas.width, H = canvas.height, hdr = `P5\n${W} ${H}\n255\n`;
  let p;
  try { p = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data; } catch (e) { return canvas; }
  const out = new Uint8ClampedArray(hdr.length + W * H);
  for (let i = 0; i < hdr.length; i++) out[i] = hdr.charCodeAt(i);
  for (let i = 0, j = hdr.length; i < p.length; i += 4, j++) out[j] = (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10;
  return new Blob([out], { type: 'image/x-portable-graymap' });
}
const rec = (w, img, opts, out) => {
  const j = w.recognize(pgmOf(img), opts, out); inflight = j; w.jobs = (w.jobs || 0) + 1;
  const done = () => { w.jobs--; }; j.then(done, done); return j;
};
// Run independent reads on the free readers (one, or two when the second is loaded). Each task gets a reader and
// runs to the end on it; the first error (a cancelled scan) stops the rest from starting.
async function runAll(tasks) {
  const ws = [await getWorker()];
  if (worker2Ready && tasks.length > 1) ws.push(worker2Ready); else if (tasks.length > 1) warmSecond();
  const out = new Array(tasks.length); let i = 0, err = null;
  await Promise.all(ws.map(async w => {
    while (!err && i < tasks.length) { const k = i++; try { out[k] = await tasks[k](w); } catch (e) { err = err || e; } }
  }));
  if (err) throw err;
  return out;
}
// Every scan gets a number. Anything that starts a new scan, cancels or clears bumps it; a scan that finds
// its number is no longer current stops at its next step and never touches the form.
let scanId = 0;
const STALE = new Error('stale');
let bcAbort = null;
function cancelScan() {
  scanId++;
  if (bcAbort) { try { bcAbort.abort(); } catch (e) {} bcAbort = null; }
  ds.busy = false; ds.refining = false;
  progressFn = null;
}
async function decodeImage(file) {
  try { return await createImageBitmap(file); } catch (e) {}
  // Fallback: let the browser's own image loader try (handles some formats createImageBitmap rejects)
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.decoding = 'async'; img.src = url;
    await img.decode();
    return img;
  } catch (e) {
    const type = file.type || (file.name || '').split('.').pop() || 'unknown';
    const err = new Error('photo'); err.detail = type; err.heic = /hei[cf]/i.test((file.type || '') + ' ' + (file.name || '')); throw err;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 30000); }
}
async function prepImage(file, rot, tilt) {
  const bmp = await decodeImage(file);
  bmp.width = bmp.width || bmp.naturalWidth; bmp.height = bmp.height || bmp.naturalHeight;
  const ow = bmp.width, oh = bmp.height;
  const scale = Math.min(1, 4000 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const sw = rot % 180 ? h : w, sh = rot % 180 ? w : h;
  let color;
  // a decoded photo that needs no turning or shrinking is used as it is (no 12-megapixel copy); every later step only
  // draws parts of it
  if (!rot && scale === 1 && self.ImageBitmap && bmp instanceof ImageBitmap) color = bmp;
  else {
    color = document.createElement('canvas'); color.width = sw; color.height = sh;
    const x = color.getContext('2d');
    x.translate(sw / 2, sh / 2); x.rotate(rot * Math.PI / 180); x.drawImage(bmp, -w / 2, -h / 2, w, h);
    if (bmp.close) try { bmp.close(); } catch (e) {}
  }
  // a plate photographed at an angle: straighten it (see textTilt) — every later step reads the straightened copy
  const wp = tilt ? warpPlan(tilt, color.width, color.height) : null;
  if (wp) { const c2 = warpCanvas(color, wp); if (color.close) try { color.close(); } catch (e) {} color = c2; }
  const sw2 = color.width, sh2 = color.height;
  // The first read uses a ~2200 px copy. Grayscale + contrast stretch helps on faded or shiny plates; the darkest and
  // brightest spots of the small copy are never more extreme than the full photo's, so when the small copy already
  // spans (nearly) black to white the full photo does too, the stretch changes nothing, and no full-size gray copy
  // is made (the reader turns colour into the same gray itself). That saves two passes over a 12-megapixel photo.
  // Small photos (saved from a message or a cloud folder, often 600–1300 px) are enlarged for this read: their
  // letters are only ~8–14 px tall, far below the reader's sweet spot, and it then finds no labels at all.
  const f = Math.max(1 / 3, Math.max(sw2, sh2) / 2200);
  const small = document.createElement('canvas'); small.width = Math.round(sw2 / f); small.height = Math.round(sh2 / f);
  const gs = small.getContext('2d', { willReadFrequently: true }); gs.imageSmoothingQuality = 'high'; gs.drawImage(color, 0, 0, small.width, small.height);
  const id = gs.getImageData(0, 0, small.width, small.height), p = id.data;
  // the gray copy for the first read is made here too (as the PGM the reader is handed — see pgmOf)
  const hdr = `P5\n${small.width} ${small.height}\n255\n`, pg = new Uint8ClampedArray(hdr.length + small.width * small.height);
  for (let i = 0; i < hdr.length; i++) pg[i] = hdr.charCodeAt(i);
  let lo = 255, hi = 0;
  for (let i = 0, j = hdr.length; i < p.length; i += 4, j++) { const g = (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10; pg[j] = g; if (g < lo) lo = g; if (g > hi) hi = g; }
  const stretch = (hi - lo) < 236;
  if (stretch) {
    // faded photo: stretch the small copy, and the full-size copy too (only then)
    const k = 255 / Math.max(1, hi - lo);
    for (let i = 0, j = hdr.length; i < p.length; i += 4, j++) { const g = (pg[j] - lo) * k; pg[j] = g; p[i] = p[i + 1] = p[i + 2] = g; }
    gs.putImageData(id, 0, 0);
  }
  if (wp) flattenPGM(small, pg, hdr.length);
  if (self.Blob) small.pgm = new Blob([pg], { type: 'image/x-portable-graymap' });
  let gray = null;
  const getGray = () => {
    if (!stretch) return color;
    if (gray) return gray;
    gray = document.createElement('canvas'); gray.width = sw2; gray.height = sh2;
    const gx = gray.getContext('2d', { willReadFrequently: true }); gx.drawImage(color, 0, 0);
    const d = gx.getImageData(0, 0, sw2, sh2), q = d.data;
    let lo2 = 255, hi2 = 0;
    for (let i = 0; i < q.length; i += 4) { const g = (q[i] * 3 + q[i + 1] * 6 + q[i + 2]) / 10; q[i] = g; if (g < lo2) lo2 = g; if (g > hi2) hi2 = g; }
    const k2 = 255 / Math.max(1, hi2 - lo2);
    for (let i = 0; i < q.length; i += 4) { const g = (q[i] - lo2) * k2; q[i] = q[i + 1] = q[i + 2] = g; }
    gx.putImageData(d, 0, 0);
    return gray;
  };
  return { getGray, color, small, f, w, h, ow, oh, stretch, wp };
}
// Move a box between two quarter-turn rotations of the same photo (w × h = the unrotated, scaled size).
function rotPt(x, y, rot, w, h) { return rot === 90 ? [h - y, x] : rot === 180 ? [w - x, h - y] : rot === 270 ? [y, w - x] : [x, y]; }
function unrotPt(X, Y, rot, w, h) { return rot === 90 ? [Y, h - X] : rot === 180 ? [w - X, h - Y] : rot === 270 ? [w - Y, X] : [X, Y]; }
function rotBox(bb, from, to, w, h) {
  if (!bb || from === to) return bb;
  const pts = [[bb.x0, bb.y0], [bb.x1, bb.y1]].map(([x, y]) => rotPt(...unrotPt(x, y, from, w, h), to, w, h));
  return { x0: Math.min(pts[0][0], pts[1][0]), y0: Math.min(pts[0][1], pts[1][1]), x1: Math.max(pts[0][0], pts[1][0]), y1: Math.max(pts[0][1], pts[1][1]) };
}

// ---------- tilted plates and photos taken at an angle ----------
// Which way the lines of text run across the photo, without reading it: the photo is shrunk to ~1100 px, ink is
// whatever is clearly darker than its surroundings, and only letter-sized blobs are kept (pipes, vents, wires and
// plate edges are far too big or too long). The photo is cut into overlapping tiles; in each tile with enough letters
// the angle is found at which their centres pile up into the sharpest rows (a projection profile, -90…89°).
// A plate photographed from one side is keystoned: its lines all point at one vanishing point, so their angle changes
// across the plate (−17° at the top, +8° at the bottom on one real photo). That point is fitted to the tile angles, and
// the photo can then be straightened with one perspective warp that makes every line level — not just turned.
// ~20–40 ms on a laptop; it reads nothing.
function textTilt(src) {
  const L = 1100, s = Math.min(1, L / Math.max(src.width, src.height));
  const W = Math.max(8, Math.round(src.width * s)), H = Math.max(8, Math.round(src.height * s)), N = W * H;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, W, H);
  const P = letterBlobs(g.getImageData(0, 0, W, H).data, W, H, 40);
  // angle per tile
  const ts = Math.max(W, H) / 5, obs = [], sins = [], coss = [];
  for (let a = -90; a < 90; a++) { sins.push(Math.sin(a * Math.PI / 180)); coss.push(Math.cos(a * Math.PI / 180)); }
  for (let ty = 0; ty < H - ts / 3; ty += ts / 2) for (let tx = 0; tx < W - ts / 3; tx += ts / 2) {
    const Q = P.filter(q => q[0] >= tx && q[0] < tx + ts && q[1] >= ty && q[1] < ty + ts);
    if (Q.length < 25) continue;
    const hm = Q.map(q => q[2]).sort((a, b) => a - b)[Q.length >> 1], bin = hm * 0.5, nb = Math.ceil(ts * 3 / bin) + 2;
    const sc = new Float64Array(180), cnt = new Uint16Array(nb);
    for (let ai = 0; ai < 180; ai++) {
      cnt.fill(0); let ssq = 0;
      for (const q of Q) { const k = ((q[1] - ty - ts / 2) * coss[ai] - (q[0] - tx - ts / 2) * sins[ai] + ts * 1.5) / bin | 0; ssq += 2 * cnt[k] + 1; cnt[k]++; }
      sc[ai] = ssq / Q.length;
    }
    let bi = 0; for (let ai = 1; ai < 180; ai++) if (sc[ai] > sc[bi]) bi = ai;
    const med = Array.from(sc).sort((a, b) => a - b)[90];
    obs.push({ x: tx + ts / 2, y: ty + ts / 2, a: bi - 90, r: sc[bi] / med, n: Q.length });
  }
  const out = { W, H, n: P.length, tiles: obs.length, sig: false, sideways: false, ang: 0, d: Infinity, cx: W / 2, cy: H / 2, maxA: 0 };
  const strong = obs.filter(o => o.r >= 1.6);
  const wt = o => (o.r - 1) * Math.sqrt(o.n);
  const flat = strong.filter(o => Math.abs(o.a) <= 40), side = strong.filter(o => Math.abs(o.a) >= 50);
  if (side.reduce((t, o) => t + wt(o), 0) > flat.reduce((t, o) => t + wt(o), 0)) { out.sideways = true; return out; }
  if (flat.length < 3) return out;
  // vanishing point of the lines (homogeneous least squares, so "parallel" — a plain tilt — falls out as a point at
  // infinity); refitted once without tiles that disagree with it by more than 5°
  const sc0 = Math.max(W, H);
  const fit = os => {
    const cx = os.reduce((t, o) => t + o.x * o.n, 0) / os.reduce((t, o) => t + o.n, 0), cy = os.reduce((t, o) => t + o.y * o.n, 0) / os.reduce((t, o) => t + o.n, 0);
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const o of os) {
      const t = o.a * Math.PI / 180, nx = -Math.sin(t), ny = Math.cos(t), xn = (o.x - cx) / sc0, yn = (o.y - cy) / sc0, w = wt(o);
      const l = [nx, ny, -(nx * xn + ny * yn)];
      for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) M[i][k] += l[i] * l[k] * w * w;
    }
    const v = smallestEig3(M);
    let ang, d;
    if (Math.abs(v[2]) < 1e-9 * (Math.abs(v[0]) + Math.abs(v[1]))) { ang = Math.atan2(v[1], v[0]); d = Infinity; }
    else { const px = v[0] / v[2], py = v[1] / v[2]; ang = Math.atan2(py, px); d = Math.hypot(px, py) * sc0; }
    if (ang > Math.PI / 2) { ang -= Math.PI; d = -d; } else if (ang < -Math.PI / 2) { ang += Math.PI; d = -d; }
    const r = { cx, cy, ang, d };
    r.at = (x, y) => lineAngle(r, x, y);
    return r;
  };
  let f = fit(flat);
  const res = o => { let e = Math.abs(f.at(o.x, o.y) - o.a); return Math.min(e, 180 - e); };
  const keep = flat.filter(o => res(o) <= 5);
  if (keep.length >= 3 && keep.length < flat.length) f = fit(keep);
  const used = keep.length >= 3 ? keep : flat;
  // a vanishing point inside or right next to the text can't be right for a flat plate: keep the tilt, soften the
  // perspective to what a plate at a steep angle still looks like
  const ext = Math.hypot(Math.max(...used.map(o => o.x)) - Math.min(...used.map(o => o.x)) + ts, Math.max(...used.map(o => o.y)) - Math.min(...used.map(o => o.y)) + ts);
  if (Math.abs(f.d) < ext * 1.2) f.d = Math.sign(f.d) * ext * 1.2;
  const rms = Math.sqrt(used.reduce((t, o) => t + res(o) ** 2, 0) / used.length);
  const maxA = Math.max(...used.map(o => Math.abs(f.at(o.x, o.y))));
  Object.assign(out, { ang: f.ang, d: f.d, cx: f.cx, cy: f.cy, maxA, rms, used: used.length, ext });
  out.at = f.at;
  // worth straightening: some text runs 4° or more off level, and the fit agrees with the tiles
  out.sig = maxA >= 4 && rms <= 4.5 && used.length >= 3;
  return out;
}
// Letter-sized blobs of ink (clearly darker than the 31×31 surroundings) in RGBA pixels p of a W × H image:
// [centre x, centre y, height, width] each.
function letterBlobs(p, W, H, maxH) {
  const N = W * H, gray = new Uint8Array(N);
  for (let i = 0, j = 0; j < N; i += 4, j++) gray[j] = (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10;
  // local mean over 31×31 from an integral image; ink = 15 levels darker than that
  const W1 = W + 1, ii = new Uint32Array(W1 * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += gray[y * W + x]; ii[(y + 1) * W1 + x + 1] = ii[y * W1 + x + 1] + row; } }
  const R = 15, lab = new Int32Array(N), par = [0];
  const find = a => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let y = 0; y < H; y++) {
    const ya = Math.max(0, y - R), yb = Math.min(H, y + R + 1);
    for (let x = 0; x < W; x++) {
      const xa = Math.max(0, x - R), xb = Math.min(W, x + R + 1);
      const sum = ii[yb * W1 + xb] - ii[ya * W1 + xb] - ii[yb * W1 + xa] + ii[ya * W1 + xa];
      const j = y * W + x;
      if (gray[j] * (yb - ya) * (xb - xa) >= sum - 15 * (yb - ya) * (xb - xa)) continue;
      // connected blobs (8-neighbours), union-find
      const up = y ? lab[j - W] : 0, lf = x ? lab[j - 1] : 0, ul = x && y ? lab[j - W - 1] : 0, ur = y && x < W - 1 ? lab[j - W + 1] : 0;
      let l = up || lf || ul || ur;
      if (!l) { l = par.length; par.push(l); }
      else for (const o of [up, lf, ul, ur]) if (o && o !== l) { const a = find(o), b = find(l); if (a !== b) par[Math.max(a, b)] = Math.min(a, b); }
      lab[j] = l;
    }
  }
  const n = par.length, x0 = new Int32Array(n).fill(1e9), x1 = new Int32Array(n).fill(-1), y0 = new Int32Array(n).fill(1e9), y1 = new Int32Array(n).fill(-1), area = new Int32Array(n);
  const sx = new Float64Array(n), sy = new Float64Array(n);
  for (let j = 0; j < N; j++) {
    if (!lab[j]) continue;
    const r = find(lab[j]), x = j % W, y = (j - x) / W;
    area[r]++; sx[r] += x; sy[r] += y; if (x < x0[r]) x0[r] = x; if (x > x1[r]) x1[r] = x; if (y < y0[r]) y0[r] = y; if (y > y1[r]) y1[r] = y;
  }
  const P = [];
  for (let r = 1; r < n; r++) {
    if (!area[r]) continue;
    const hh = y1[r] - y0[r] + 1, ww = x1[r] - x0[r] + 1;
    if (hh < 4 || hh > maxH || ww > hh * 1.6 || area[r] < hh * 0.6) continue;
    P.push([sx[r] / area[r], sy[r] / area[r], hh, ww]);
  }
  return P;
}
// The angle (degrees, -90…90) of the line through (x, y) that points at the fitted vanishing point.
function lineAngle(f, x, y) {
  if (!isFinite(f.d)) return f.ang * 180 / Math.PI;
  const vx = f.cx + Math.cos(f.ang) * f.d, vy = f.cy + Math.sin(f.ang) * f.d;
  let a = Math.atan2(vy - y, vx - x) * 180 / Math.PI;
  if (a > 90) a -= 180; else if (a <= -90) a += 180;
  return a;
}
// Smallest eigenvector of a symmetric 3×3 matrix (Jacobi rotations).
function smallestEig3(A) {
  const a = A.map(r => r.slice()), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = 0; for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) off += a[i][j] * a[i][j];
    if (off < 1e-24) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(a[p][q]) < 1e-30) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
    }
  }
  let m = 0; for (let i = 1; i < 3; i++) if (a[i][i] < a[m][m]) m = i;
  return [v[0][m], v[1][m], v[2][m]];
}
// The straightening warp for a photo of size srcW × srcH, from a textTilt() made on a copy k times smaller: turn so the
// line through the middle of the text is level, then (for a keystoned plate) the perspective that levels the rest.
// Scale is unchanged at the middle of the text. The output is cut to the text with a margin, ≤ 4000 px.
function warpPlan(tf, srcW, srcH) {
  const k = srcW / tf.W, cx = tf.cx * k, cy = tf.cy * k, d = tf.d * k, co = Math.cos(tf.ang), si = Math.sin(tf.ang);
  const fwd0 = (x, y) => { const u = x - cx, v = y - cy, ru = co * u + si * v, rv = -si * u + co * v, den = isFinite(d) ? 1 - ru / d : 1; return [ru / den, rv / den, den]; };
  // the text area (the fitted tiles' spread) plus a quarter on each side, inside the photo
  const pts = [];
  const tx0 = Math.max(0, (tf.cx - tf.ext * 0.75) * k), tx1 = Math.min(srcW, (tf.cx + tf.ext * 0.75) * k), ty0 = Math.max(0, (tf.cy - tf.ext * 0.75) * k), ty1 = Math.min(srcH, (tf.cy + tf.ext * 0.75) * k);
  for (let i = 0; i <= 8; i++) for (const [x, y] of [[tx0 + (tx1 - tx0) * i / 8, ty0], [tx0 + (tx1 - tx0) * i / 8, ty1], [tx0, ty0 + (ty1 - ty0) * i / 8], [tx1, ty0 + (ty1 - ty0) * i / 8]]) {
    const q = fwd0(x, y); if (q[2] > 0.25) pts.push(q);
  }
  if (pts.length < 8) return null;
  let ox = Math.min(...pts.map(q => q[0])), oy = Math.min(...pts.map(q => q[1]));
  const X1 = Math.max(...pts.map(q => q[0])), Y1 = Math.max(...pts.map(q => q[1]));
  let s = Math.min(1, 4000 / Math.max(X1 - ox, Y1 - oy)); if ((X1 - ox) * (Y1 - oy) * s * s > 16e6) s = Math.sqrt(16e6 / ((X1 - ox) * (Y1 - oy)));
  const outW = Math.max(8, Math.round((X1 - ox) * s)), outH = Math.max(8, Math.round((Y1 - oy) * s));
  const fwd = (x, y) => { const q = fwd0(x, y); return [(q[0] - ox) * s, (q[1] - oy) * s]; };
  const inv = (X, Y) => { const Xr = X / s + ox, Yr = Y / s + oy, den = isFinite(d) ? 1 + Xr / d : 1, ru = Xr / den, rv = Yr / den; return [co * ru - si * rv + cx, si * ru + co * rv + cy]; };
  return { outW, outH, s, ox, oy, cx, cy, d, co, si, ang: tf.ang, fwd, inv };
}
// Draw the straightened photo. A turn is one canvas draw; the perspective part is drawn as thin vertical strips (in
// the turned photo every output column comes from one column, scaled by its own factor), so no pixel loop is needed.
function warpCanvas(src, wp) {
  const out = document.createElement('canvas'); out.width = wp.outW; out.height = wp.outH;
  const g = out.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, wp.outW, wp.outH); g.imageSmoothingQuality = 'high';
  const toR = (x, y) => { const u = x - wp.cx, v = y - wp.cy; return [wp.co * u + wp.si * v, -wp.si * u + wp.co * v]; };
  if (!isFinite(wp.d)) {
    g.scale(wp.s, wp.s); g.translate(-wp.ox, -wp.oy); g.rotate(-wp.ang); g.translate(-wp.cx, -wp.cy); g.drawImage(src, 0, 0);
    return out;
  }
  // the turned photo, only the part the output needs
  const cs = [[0, 0], [wp.outW, 0], [0, wp.outH], [wp.outW, wp.outH]].map(([X, Y]) => toR(...wp.inv(X, Y)));
  const rx0 = Math.floor(Math.min(...cs.map(q => q[0]))) - 2, ry0 = Math.floor(Math.min(...cs.map(q => q[1]))) - 2;
  const rx1 = Math.ceil(Math.max(...cs.map(q => q[0]))) + 2, ry1 = Math.ceil(Math.max(...cs.map(q => q[1]))) + 2;
  const k = Math.min(1, Math.sqrt(16e6 / Math.max(1, (rx1 - rx0) * (ry1 - ry0))));      // (memory cap for the middle copy)
  const mid = document.createElement('canvas'); mid.width = Math.max(1, Math.round((rx1 - rx0) * k)); mid.height = Math.max(1, Math.round((ry1 - ry0) * k));
  const gm = mid.getContext('2d'); gm.fillStyle = '#fff'; gm.fillRect(0, 0, mid.width, mid.height); gm.imageSmoothingQuality = 'high';
  gm.scale(k, k); gm.translate(-rx0, -ry0); gm.rotate(-wp.ang); gm.translate(-wp.cx, -wp.cy); gm.drawImage(src, 0, 0);
  const SW = 6;
  for (let X = 0; X < wp.outW; X += SW) {
    const xa = X / wp.s + wp.ox, xb = Math.min(wp.outW, X + SW) / wp.s + wp.ox, xm = (xa + xb) / 2;
    const ua = xa / (1 + xa / wp.d), ub = xb / (1 + xb / wp.d), dm = 1 + xm / wp.d;
    if (!(dm > 0.05)) continue;
    const va = wp.oy / dm, vb = (wp.outH / wp.s + wp.oy) / dm;
    const sx = (ua - rx0) * k, sw = (ub - ua) * k, sy = (va - ry0) * k, sh = (vb - va) * k;
    if (sw <= 0 || sh <= 0) continue;
    // clip the source rectangle to the middle copy (and the strip's destination with it)
    const cx0 = Math.max(0, sx), cy0 = Math.max(0, sy), cx1 = Math.min(mid.width, sx + sw), cy1 = Math.min(mid.height, sy + sh);
    if (cx1 <= cx0 || cy1 <= cy0) continue;
    const dw = Math.min(wp.outW, X + SW) - X;
    g.drawImage(mid, cx0, cy0, cx1 - cx0, cy1 - cy0, X + (cx0 - sx) / sw * dw, (cy0 - sy) / sh * wp.outH, (cx1 - cx0) / sw * dw, (cy1 - cy0) / sh * wp.outH);
  }
  return out;
}
function tiltSummary(t) {
  return { sig: !!t.sig, sideways: !!t.sideways, turn: +(t.ang * 180 / Math.PI).toFixed(1), vanish: isFinite(t.d) ? Math.round(t.d / t.W * 100) / 100 : null,
    maxOff: +(t.maxA || 0).toFixed(1), rms: t.rms != null ? +t.rms.toFixed(1) : null, tiles: t.tiles, used: t.used || 0, letters: t.n };
}
// Even out the lighting before a whole-photo read of a straightened photo: each pixel divided by a blurred copy of
// its surroundings, so a dark pipe or a shadow next to the plate doesn't decide what counts as ink for the whole page.
function flattenPGM(canvas, pg, off) {
  const W = canvas.width, H = canvas.height;
  const b = document.createElement('canvas'); b.width = Math.max(1, W >> 3); b.height = Math.max(1, H >> 3);
  const gb = b.getContext('2d'); if ('filter' in gb) gb.filter = 'blur(4px)'; gb.drawImage(canvas, 0, 0, b.width, b.height);
  const b2 = document.createElement('canvas'); b2.width = W; b2.height = H;
  const g2 = b2.getContext('2d', { willReadFrequently: true }); g2.imageSmoothingQuality = 'high'; g2.drawImage(b, 0, 0, W, H);
  const bp = g2.getImageData(0, 0, W, H).data;
  for (let i = 0, j = off; i < bp.length; i += 4, j++) { const bg = (bp[i] * 3 + bp[i + 1] * 6 + bp[i + 2]) / 10; pg[j] = Math.min(255, pg[j] / Math.max(8, bg) * 230); }
}

// ---------- where on the photo each number was read ----------
const normT = t => String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function linesOf(data) {
  const out = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) out.push({ t: l.text || '', n: normT(l.text), bb: l.bbox });
  return out;
}
function boxFor(lines, value, labelRe) {
  const v = normT(value); if (!v) return null;
  let i = lines.findIndex(l => l.n.includes(v));
  if (i < 0) i = lines.findIndex(l => v.length > 5 && l.n.includes(v.slice(0, Math.ceil(v.length * 0.7))));
  if (i < 0) return null;
  let bb = { ...lines[i].bb };
  // include the label line just above when the value sits on its own line
  if (i > 0 && labelRe.test(lines[i - 1].t.toUpperCase()) && !labelRe.test(lines[i].t.toUpperCase())) {
    const a = lines[i - 1].bb; bb = { x0: Math.min(a.x0, bb.x0), y0: a.y0, x1: Math.max(a.x1, bb.x1), y1: bb.y1 };
  }
  return bb;
}
// ---------- smarter plate reading: label position + format check ----------
// PaddleOCR lines -> the reader's block / line / word shape (word boxes split along the line by character count)
// PaddleOCR reads a bilingual label and its value as one run ("MODEL/MODELE:ABC123…", "ERIAL/SERIE:1234…", made-up,
// first letters sometimes cut off): put a space after the colon so the label and the value read as two words
// (otherwise the value is read with the label's last letters glued on: "EABC123…", "IE1234…")
const ppColon = t => t.replace(/^([^:]{0,30}?\/\s*(?:M[O0]DE[L1I]E?|M[O0]DEL[O0]|[S5]ER[I1L]A[L1I]|[S5]ER[I1L]E)\s*):(?=[A-Z0-9])/, '$1: ');
// (also Rinnai's design patent "US PAT. D533,928 S", printed on every Rinnai plate beside the serial)
const NOT_ID = /BTU(H|HR)?$|^\d+MBH$|^(ANSI?)?Z(21|83)\d{3}|^CSA\d{3}|^(US)?(PAT)?D[35]33928S?$/;
// A serial read with the build date glued on ("0805123456MAY2008", made-up — Rinnai prints the date right after it):
// the month and year are not part of the serial.
const MONTH_TAIL = /^([A-Z0-9]{6,}?)(?:JAN|FEB|MAR|APR|MAY|JUNE?|JULY?|AUG|SEPT?|[O0]?CT|NOV|DEC)(?:19|20)\d{2}$/;
// A Rinnai model read with the internal code glued on ("RUR160IN" + "REUN2934FFUS", made-up): the model printed first.
const RINNAI_GLUE = /^(R[A-Z]{0,3}\d{2,3}[A-Z]{1,3})(REU[A-Z0-9]{6,})$/;
// The glued date agrees with the serial's own year and month ("0805…" + "MAY2008"): the serial printed beside its date,
// read whole — it counts as better backed than a single plain read.
const MONTHS3 = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
function tailDateAgrees(raw, v) {
  const t = raw.slice(v.length), y = t.slice(-4), m = t.slice(0, -4).replace(/^0/, 'O').replace(/^CT$/, 'OCT').slice(0, 3);
  const mo = MONTHS3.indexOf(m) + 1;
  return mo > 0 && v.startsWith(y.slice(2) + String(mo).padStart(2, '0'));
}
function untail(k, v) {
  if (k === 'serial') { const m = MONTH_TAIL.exec(v); if (m && (m[1].match(/\d/g) || []).length >= 4) return m[1]; }
  if (k === 'model') { const m = RINNAI_GLUE.exec(v); if (m && fitsRule('model', m[1], 'rinnai') > 0) return m[1]; }
  // the next label word read onto the end of the model ("…NUMERO" from a bilingual MODEL NUMBER / NUMÉRO DE SÉRIE line)
  if (k === 'model') { const m = /^([A-Z0-9]{5,}?)(NUMERO|NUMBER|NUM|SERIE|SERIAL|SERIALNO|SERNO|SERIALNUMBER|MODELE|NO)$/.exec(v); if (m && /\d/.test(m[1]) && fieldsFit('model', m[1], '') > 0 && !(fieldsFit('model', v, '') > fieldsFit('model', m[1], ''))) return m[1]; }
  return v;
}
// Mitsubishi Electric plates print the MODEL line ("MSZ-AB12NA", made-up) and the service reference beside it — the same
// model plus "-U1" (".TH", ".MX" on some units; its QR code holds the service reference too). Job records, catalogues and
// the decoder use the MODEL line, so a model read that is a Mitsubishi model + one of those suffixes counts as that model.
const SVC_REF = /^((?:[MS][SEFLVUX][YZ]|P[KCLEVU][YZA]|MVZ)[A-Z0-9]*?\d[A-Z0-9]*?)(?:U[1I]|(?:R\d)?TH|MX)$/;
const svcRef0 = v => { const m = SVC_REF.exec(v || ''); return m && m[1].length >= 7 ? m[1] : v; };
// Mitsubishi plates also print a revision mark in angle brackets right after the MODEL line ("MSZ-AB12NA4 <G>", made-up).
// Read glued on, the mark looks like part of the model ("MSZAB12NA4G") — and the M-series format, which leaves the
// tail open, still accepts it. A Mitsubishi model ending in A + generation digit followed by G or H, or in NA/WA followed
// by G (no Mitsubishi model ends that way), counts as the model without the mark when the rest still fits the brand.
// ("…NAH" is left alone: H after NA is a real suffix on some outdoor units.)
const MITSU_MARK = /^((?:[MS][SEFLVUX][YZ]|P[KCLEVU][YZA]|MVZ)[A-Z0-9]*?\d{2}[A-Z0-9]*?)(?:(?<=A\d)[GH]|(?<=[NW]A)G)$/;
const unmark = v => { const m = MITSU_MARK.exec(v || ''); return m && m[1].length >= 8 && fitsRule('model', m[1], 'mitsubishi-electric') > 0 ? m[1] : v; };
const svcRef = v => unmark(svcRef0(v));
function ppToData(lines) {
  const ls = lines.map(L => {
    const t = ppColon(L.t.toUpperCase().trim()).replace(/([A-Z0-9]{5,})(V[O0]LTS?|V[O0]LTAGE|PHASE|HERTZ|AMPS?|REF|MFD)(?=\b|:)/g, '$1 $2'), parts = t.split(/\s+/).filter(Boolean), tot = t.length || 1, b = L.box, wd = b.x1 - b.x0;
    let pos = 0; const words = [];
    for (const p of parts) { const i = t.indexOf(p, pos); words.push({ text: p, confidence: L.s * 100, bbox: { x0: b.x0 + wd * i / tot, y0: b.y0, x1: b.x0 + wd * (i + p.length) / tot, y1: b.y1 } }); pos = i + p.length; }
    return { text: t, bbox: b, words };
  });
  return { text: ls.map(l => l.text).join('\n'), blocks: [{ paragraphs: [{ lines: ls }] }] };
}
function wordsOf(data) {
  const out = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const w of l.words || [])
    out.push({ t: (w.text || '').toUpperCase().replace(/^[^A-Z0-9#]+/, ''), n: normT(w.text), bb: w.bbox });
  return out;
}
const hasDigit = t => /\d/.test(t);
const LABEL_WORD = /^(NO|NUMBER|N0|#|:|\.|MOD|MODEL|SER|SERIAL|S\/N|M\/N)$/;
// Real plate labels only — "SERVICE FACTS", "SERIES", "MODULE" must never count as SERIAL/MODEL.
// The reader often drops or swaps a letter of the label itself ("SERALNO.", "SRALN0.", "[MOD"), so allow that.
const MODEL_LABEL = /^(M[O0]DE[L1I]|M[O0]D[.#:,]*$|M[O0]D[.,]?N[O0]|M[\/.]N)/, SERIAL_LABEL = /^([S5]E?R[I1L]?A[L1I]|SER[.#:,]*$|SER[.,]?N[O0]|S[\/.]N)/;
// Words to the right of word i on its line. The number is often printed larger than its label and sits a little
// lower, so a word counts when it overlaps the label's height enough, not only when their middles line up.
function rightOf(words, i) {
  const a = words[i].bb, h = a.y1 - a.y0, cy = (a.y0 + a.y1) / 2;
  return words.filter((w, j) => {
    if (j === i || w.bb.x0 < a.x1 - h * 0.3 || w.bb.x0 - a.x1 > h * 14) return false;
    const hw = w.bb.y1 - w.bb.y0, ov = Math.min(a.y1, w.bb.y1) - Math.max(a.y0, w.bb.y0);
    return Math.abs((w.bb.y0 + w.bb.y1) / 2 - cy) < h * 0.6 || (hw < h * 2.6 && ov > Math.min(h, hw) * 0.45);
  }).sort((x, y) => x.bb.x0 - y.bb.x0);
}
// A MODEL / SERIAL label that belongs to a part, not the unit: "Blower (Ventilateur) Model: 123456", "Motor model",
// "Coil model" — a part word just before it on the same line.
const PART_WORD = /^(BLOWER|VENTILATEUR|MOTOR|MOTEUR|COMPRESSOR|COMPRESSEUR|FAN|COIL|SERPENTIN|KIT|FILTER|FILTRE|IGNITER|IGNITOR|BURNER|BRULEUR|THERMOSTAT|INDUCER|EVAPORATOR|CONDENSER|CAPACITOR|VALVE|PUMP|POMPE|ELEMENT)$/;
function partLabel(words, lab) {
  if (!lab || !lab.bb) return false;
  const h = lab.bb.y1 - lab.bb.y0, cy = (lab.bb.y0 + lab.bb.y1) / 2;
  const left = words.filter(x => x !== lab && x.bb && x.bb.x1 <= lab.bb.x0 + h * 0.3 && lab.bb.x0 - x.bb.x1 < h * 9 && Math.abs((x.bb.y0 + x.bb.y1) / 2 - cy) < h * 0.6)
    .sort((a, b) => b.bb.x1 - a.bb.x1).slice(0, 3);
  return left.some(x => PART_WORD.test(x.n));
}
// The number that belongs to a label: the words right of it on its line, or — when nothing with a digit is there —
// the line just under it (plates that print "M/N" or "MODEL NUMBER" small, with the number below).
function valueWords(words, i) {
  const lab = words[i], h = lab.bb.y1 - lab.bb.y0;
  const run = (list, k0) => {
    const out = []; let last = null;
    for (let k = k0; k < list.length && out.length < 4; k++) {
      const x = list[k], hh = Math.max(h, x.bb.y1 - x.bb.y0);
      if (last && x.bb.x0 - last.bb.x1 > hh * 0.9) break;
      if (LABEL_WORD.test(x.n) || MODEL_LABEL.test(x.t) || SERIAL_LABEL.test(x.t)) break;
      out.push(x); last = x;
    }
    return out;
  };
  const right = rightOf(words, i).filter(x => !LABEL_WORD.test(x.n) && x.n.length >= 1);
  const k0 = right.findIndex(x => hasDigit(x.n) && x.n.length >= 2);
  if (k0 >= 0 && k0 <= 2) { const r = run(right, k0); if (r.map(x => x.n).join('').length >= 4) return { words: r, below: false }; }
  // (in a table the header is often centred over its value, which then starts well left of the label: a value
  // under the label that spans the label's middle counts too)
  const lmid = (lab.bb.x0 + lab.bb.x1) / 2;
  const under = words.filter(x => x !== lab && x.bb.y0 > lab.bb.y0 + h * 0.5 && x.bb.y0 < lab.bb.y1 + h * 2.2 &&
    ((x.bb.x0 > lab.bb.x0 - h * 1.5 && x.bb.x0 < lab.bb.x0 + h * 4) || (x.bb.x0 > lab.bb.x0 - h * 9 && x.bb.x0 < lmid && x.bb.x1 > lmid && x.n.length >= 6)) &&
    x.bb.y1 - x.bb.y0 < h * 2.6 && hasDigit(x.n) && x.n.length >= 3)
    .sort((p, q) => p.bb.y0 - q.bb.y0);
  if (under[0]) {
    const u = under[0], uh = u.bb.y1 - u.bb.y0, cy = (u.bb.y0 + u.bb.y1) / 2;
    const line = words.filter(x => x.bb.x0 >= u.bb.x0 && Math.abs((x.bb.y0 + x.bb.y1) / 2 - cy) < uh * 0.6).sort((p, q) => p.bb.x0 - q.bb.x0);
    const r = run(line, 0);
    if (r.map(x => x.n).join('').length >= 4) return { words: r, below: true };
  }
  return null;
}
// A MODEL / SERIAL label the reader garbled by one letter ("HOBEL NUMBER", "SER1AL NO"), accepted only when it is
// followed by NUMBER or NO., so ordinary words don't count.
function fuzzyLabel(words, kind) {
  const want = kind === 'model' ? 'MODEL' : 'SERIAL';
  for (let i = 0; i < words.length; i++) {
    const t = words[i].n; if (t.length < want.length - 1 || t.length > want.length + 1 || editDist(t, want) > 1) continue;
    const nx = rightOf(words, i)[0]; if (!nx) continue;
    if (editDist(nx.n.slice(0, 6), 'NUMBER') <= 2 || /^N[O0]$/.test(nx.n)) return words[i];
  }
  return null;
}
const unionBox = ws => ({ x0: Math.min(...ws.map(w => w.bb.x0)), y0: Math.min(...ws.map(w => w.bb.y0)), x1: Math.max(...ws.map(w => w.bb.x1)), y1: Math.max(...ws.map(w => w.bb.y1)) });
// The brands whose formats a value read on this brand's plate may fit: the brand itself and its sister brands
// ("related": a Daikin Comfort plate carries Goodman/Amana-style model and serial numbers, GC9C…/ASXS6… and the
// 10-digit year-month serial, and the reverse).
function brandPool(kind, brand) {
  if (!brand) return LIB.brands;
  const me = LIB.brands.find(b => b.id === brand), rel = me && me.related || [];
  return LIB.brands.filter(b => b.id === brand || rel.includes(b.id));
}
function fitsRule(kind, v, brand) {
  if (!LIB || !v) return 0;
  const bs = brandPool(kind, brand);
  let best = 0;
  for (const b of bs) for (const r of b[kind] || []) {
    const x = kind === 'model' ? HVACDecoder.applyModel(r, v) : HVACDecoder.applySerial(r, v);
    if (x) best = Math.max(best, kind === 'model' ? 1 + x.fields.length / 10 : 1 + (x.score || 0) / 10);
  }
  return best;
}
// Try fixing common reader mix-ups so the text fits one of the brand's real formats.
const CONF = { A: '4', O: '09', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6', T: '7', '4': 'A', '0': 'O9', '9': '0', '1': 'IL', '5': 'S', '8': 'B', '2': 'Z', '6': 'G', '7': 'T' };
function fieldsFit(kind, v, brand) {
  let best = 0;
  for (const b of brandPool(kind, brand)) for (const r of b[kind] || []) {
    const x = kind === 'model' ? HVACDecoder.applyModel(r, v) : HVACDecoder.applySerial(r, v);
    if (x) best = Math.max(best, kind === 'model' ? x.fields.length + r.re.length / 100 : 1 + (x.score || 0) / 10);
  }
  return best;
}
// Fits a format the library is reasonably sure of (not only a 'low' confidence one such as "any 7 digits").
function strongFit(kind, v, brand) {
  for (const b of brandPool(kind, brand)) for (const r of b[kind] || []) if (r.confidence !== 'low' && (kind === 'model' ? HVACDecoder.applyModel(r, v) : HVACDecoder.applySerial(r, v))) return true;
  return false;
}
// The value ends in a 3-digit design series that its (non-'low') format names "sn", and without those 3 digits it
// still fits a format — i.e. a read stopping before the series is this model cut short.
// Every look-alike swap that made the value fit turned a letter into a digit at a place where the brand's formats
// only allow a digit: put the letter back and nothing fits ("PROGS0…" can only be "PROG50…", made-up example). Such
// swaps are forced by the format itself, unlike swaps between letters the format would also take.
function forcedSwaps(kind, v, raw, brand) {
  if (!v || !raw || v.length !== raw.length || v === raw) return false;
  for (let i = 0; i < v.length; i++) {
    if (v[i] === raw[i]) continue;
    if (!/\d/.test(v[i]) || !/[A-Z]/.test(raw[i])) return false;
    if (fitsRule(kind, v.slice(0, i) + raw[i] + v.slice(i + 1), brand) > 0) return false;
  }
  return true;
}
function seriesCut(v, brand) {
  if (!LIB || !/\d{3}$/.test(v || '')) return false;
  let full = false;
  for (const b of brandPool('model', brand)) for (const r of b.model || []) if (r.confidence !== 'low' && r.decode && r.decode.sn && HVACDecoder.applyModel(r, v)) full = true;
  return full && fitsRule('model', v.slice(0, -3), brand) > 0;
}
// The brand families with a format this value fits.
function fitBrands(kind, v) {
  const out = new Set(); if (!LIB || !v) return out;
  for (const b of LIB.brands) for (const r of b[kind] || []) if (kind === 'model' ? HVACDecoder.applyModel(r, v) : HVACDecoder.applySerial(r, v)) { out.add(b.id); break; }
  return out;
}
// The words (of any reading pass) that hold exactly this value, or end with it.
function wordsHolding(passes, v) {
  const out = [];
  for (const words of passes) for (const w of words || []) if (w && w.bb && w.n && w.n.length >= 4 && (w.n === v || (v.endsWith(w.n) && w.n.length >= v.length - 4))) out.push({ w, words });
  return out;
}
// A digit at a spot where the same serial format also takes a letter followed only by digits — e.g. the optional
// letter after the month and year in a water-heater serial such as "GELN0915Z04321". Returns the letter reading, or ''.
const DIGIT_LETTER = { '2': 'Z', '5': 'S', '8': 'B', '0': 'O', '1': 'I', '6': 'G' };
function letterSlotDoubt(v, brand) {
  if (!LIB || !v) return '';
  for (const b of brandPool('serial', brand)) for (const r of b.serial || []) {
    if (!HVACDecoder.applySerial(r, v)) continue;
    for (let i = 2; i < v.length - 3; i++) {
      const L = DIGIT_LETTER[v[i]]; if (!L || !/^\d+$/.test(v.slice(i + 1)) || !/\d/.test(v[i - 1])) continue;
      const v2 = v.slice(0, i) + L + v.slice(i + 1);
      if (HVACDecoder.applySerial(r, v2)) return v2;
    }
  }
  return '';
}
// The value is printed beside (same line, to the right) or under another label — ITEM ID, PART NO., CODE, CAT. NO. … —
// and no SERIAL label is as close: returns that label, or ''.
const OTHER_LABEL = /^(ITEM|ID|PART|PN|P\/N|CAT|CATALOG|CODE|LOT|REF|STYLE|PRODUCT|ORDER|SKU|UPC|EAN|DWG|DRAWING|PATENTS?|PAT)$/;
function otherLabelNear(passes, v) {
  for (const { w, words } of wordsHolding(passes, v)) {
    const h = w.bb.y1 - w.bb.y0, cy = (w.bb.y0 + w.bb.y1) / 2;
    const dist = x => {
      const xc = (x.bb.y0 + x.bb.y1) / 2;
      // same line, to the left
      if (Math.abs(xc - cy) < h * 0.6 && x.bb.x1 <= w.bb.x0 + h * 0.3 && w.bb.x0 - x.bb.x1 < h * 10) return w.bb.x0 - x.bb.x1;
      // just above, over the value
      if (x.bb.y1 <= w.bb.y0 + h * 0.3 && w.bb.y0 - x.bb.y1 < h * 2 && x.bb.x1 > w.bb.x0 - h && x.bb.x0 < w.bb.x1 + h) return (w.bb.y0 - x.bb.y1) * 2 + h;
      return Infinity;
    };
    let dOther = Infinity, dSer = Infinity, lab = '';
    for (const x of words) {
      if (x === w || !x.bb) continue;
      const d = dist(x); if (d === Infinity) continue;
      if (SERIAL_LABEL.test(x.t) || /^S\/?N$/.test(x.n)) dSer = Math.min(dSer, d);
      else if (OTHER_LABEL.test(x.t.replace(/[.:#]+$/, ''))) { if (d < dOther) { dOther = d; lab = x.t; } }
    }
    if (dOther < dSer) return lab;
  }
  return '';
}
// A listing mark's own number: the value sits under or beside INTERTEK / ETL / "CONTROL NO." — returns the mark, or ''.
const LISTING_WORD = /^(INTERTEK|ETL|CETL|ETLUS|CONTROL|CTRL)$/;
function listingMark(passes, v) {
  // (also a word that reads as the value only after look-alike fixes: "S004994" for a value picked as 5004994)
  const held = wordsHolding(passes, v), cv = canon(v);
  for (const words of passes) for (const w of words || []) if (w && w.bb && w.n && w.n.length >= 5 && w.n !== v && canon(w.n) === cv) held.push({ w, words });
  for (const { w, words } of held) {
    const h = w.bb.y1 - w.bb.y0, cy = (w.bb.y0 + w.bb.y1) / 2;
    for (const x of words) {
      if (x === w || !x.bb || !LISTING_WORD.test(x.n)) continue;
      const xc = (x.bb.y0 + x.bb.y1) / 2;
      const left = Math.abs(xc - cy) < h * 0.7 && x.bb.x1 <= w.bb.x0 + h * 0.3 && w.bb.x0 - x.bb.x1 < h * 4;
      const above = x.bb.y1 <= w.bb.y0 + h * 0.4 && w.bb.y0 - x.bb.y1 < h * 1.6 && x.bb.x1 > w.bb.x0 - h && x.bb.x0 < w.bb.x1 + h;
      if (left || above) return x.n;
    }
  }
  return '';
}
// I → 1 and O → 0 where the serial still fits the brand's formats at least as well: the digit reading, or ''.
function ioDigit(v, brand) {
  if (!LIB || !v || !/[IO]/.test(v)) return '';
  const f0 = fitsRule('serial', v, brand); if (!(f0 > 0)) return '';
  const all = v.replace(/I/g, '1').replace(/O/g, '0');
  if (fitsRule('serial', all, brand) >= f0) return all;
  let best = '';
  for (let i = 0; i < v.length; i++) if (v[i] === 'I' || v[i] === 'O') {
    const v2 = v.slice(0, i) + (v[i] === 'I' ? '1' : '0') + v.slice(i + 1);
    if (fitsRule('serial', v2, brand) >= f0 && !best) best = v2;
  }
  return best;
}
// ---------- fix-it feedback (learn.js): the person's own corrections of photo reads ----------
// The slot class of position i of v in the brand's formats: 'D' only digits fit there, 'L' only letters, 'X' either
// (or v fits no format, so it can't be told).
function slotClass(kind, v, brand, i) {
  if (!LIB || !(fitsRule(kind, v, brand) > 0)) return 'X';
  const t = c => c === v[i] || fitsRule(kind, v.slice(0, i) + c + v.slice(i + 1), brand) > 0;
  const d = [...'0158'].some(t) || /\d/.test(v[i]), l = [...'ASBOE'].some(t) || /[A-Z]/.test(v[i]);
  return d && !l ? 'D' : l && !d ? 'L' : 'X';
}
// A learned look-alike swap for a read that isn't sure: taken when it fits the brand's formats better than the read,
// or at least as well when the person's fixes back it (or the general look-alike fix had already changed that
// character: the reader's own "8" shown as "B"). Never for a sure value (callers skip those), never more than "check".
function learnedSwap(kind, c, brand, pd) {
  if (!window.HVACLearn || !HVACLearn.count() || !c || !c.v) return null;
  const fit = x => { const f = fieldsFit(kind, x, brand); return f > 0 ? f + (kind === 'serial' ? dateFit(x, brand, pd) : 0) : 0; };
  const slot = (x, i) => slotClass(kind, x, brand, i), cur = fit(c.v);
  const raw = c.fixedFrom && c.fixedFrom !== c.v ? HVACDecoder.clean(c.fixedFrom) : '';
  const hit = HVACLearn.suggest(kind, c.v, brand || '', fit, slot);
  if (hit && hit.v !== c.v) {
    const generic = raw && raw.length === c.v.length && hit.swaps.every(s => raw[s.i] !== c.v[s.i]);
    // (a read that fits as well either way: the person's fixes decide when each swap was made at least once for this
    // brand family, and more often than the opposite fix)
    const backed = hit.swaps.every(s => s.w >= 0.75 && s.w > HVACLearn.weight(kind, brand || '', s.to, s.from, slot(c.v, s.i)));
    if (cur <= 0 ? hit.fit > 0 : hit.fit > cur + 0.3 || (hit.fit >= cur - 1e-9 && (generic || backed))) return hit;
  }
  if (raw) {
    const h2 = HVACLearn.suggest(kind, raw, brand || '', fit, slot);
    if (h2 && h2.v !== c.v && h2.fit > 0 && h2.fit >= cur - 1e-9) return h2;
  }
  return null;
}
const famLabel = id => { const b = LIB && id && LIB.brands.find(x => x.id === id); return b ? b.name.replace(/\s*\(.*?\)\s*/g, ' ').split('/')[0].trim() : ''; };
// A field filled in from a photo read was changed and then used (left the field, picked the next photo, Clear, left
// Decode): when the change looks like a misread of it, remember it. Editing the same field again replaces the earlier one.
function learnCommit(k) {
  const ro = ds.readOf && ds.readOf[k]; if (!ro || !window.HVACLearn) return;
  const v = HVACDecoder.clean(ds[k] || '');
  if (v === ro.lastV) return;
  ro.lastV = v;
  if (ro.entry) { HVACLearn.undo(ro.entry.id); ds.corrections = (ds.corrections || []).filter(x => x.id !== ro.entry.id); ro.entry = null; }
  // (only a change the person made: a field still holding an earlier unit's number after a read that wasn't filled in isn't one)
  if (!v || v === ro.read || !ro.touched) return;
  const d = HVACLearn.diff(ro.read, v); if (!d) return;
  let fam = ds.brand || ro.brand || '';
  if (!fam && k === 'serial' && ds.model) { const fb = fitBrands('model', HVACDecoder.clean(ds.model)); if (fb.size === 1) fam = [...fb][0]; }
  if (!fam) { const fb = fitBrands(k, v); if (fb.size === 1) fam = [...fb][0]; }
  // a learned swap the person put back: that pair counts one less
  for (const s of ro.learnedSwaps || []) if (v.length === ro.read.length && v[s.i] === s.from) HVACLearn.weaken(k, fam, s.from, s.to);
  const slots = d.pairs.map(p => slotClass(k, v, fam, p.i));
  const rawPairs = ro.raw && ro.raw.length === ro.read.length && d.kind === 'swap' ? d.pairs.filter(p => ro.raw[p.i] !== ro.read[p.i] && ro.raw[p.i] !== p.to).map((p, j) => ({ i: p.i, from: ro.raw[p.i], to: p.to, cls: slots[d.pairs.indexOf(p)] })) : [];
  const e = HVACLearn.record({ field: k, brandFamily: fam, read: ro.read, corrected: v, level: ro.level, ocrConfidence: ro.conf, how: ro.how, slots, rawPairs });
  if (!e) return;
  ro.entry = e; (ds.corrections ||= []).push(e);
  const where = (famLabel(fam) ? famLabel(fam) + ' ' : '') + k + 's';
  learnNote(e.pairs.length ? `Got it — will watch for ${e.pairs.map(p => `${p.from} vs ${p.to}`).join(' and ')} on ${where}.` : `Got it — noted the ${e.kind === 'missed' ? 'missed' : 'extra'} character in that ${k}.`);
}
function learnNote(text) {
  let el = document.getElementById('dec-learn-note');
  if (!el) { el = document.createElement('div'); el.id = 'dec-learn-note'; el.setAttribute('role', 'status'); el.className = 'dec-learn-note';
    el.style.cssText = 'position:fixed;left:50%;bottom:calc(84px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);width:max-content;max-width:min(92vw,460px);padding:10px 14px;border-radius:12px;background:#073F2C;color:#fff;font-size:14px;line-height:1.35;z-index:60;box-shadow:0 4px 14px rgba(0,0,0,.25);pointer-events:none';
    document.body.appendChild(el); }
  el.textContent = text; el.hidden = false;
  clearTimeout(learnNote.t); learnNote.t = setTimeout(() => { el.hidden = true; }, 5000);
}
// ---------- rule-guided correction ----------
// Rule-guided OCR correction: the cheapest string a decoder regex accepts, choosing each character from what was read
// or a look-alike (cost per swap). Regex subset: literals, [..] classes, \d, groups (named / non-capturing),
// alternation, ? * + {n} {n,m}; lookaheads are ignored; no $ = anything may follow.
const CONF_COST = (() => {
  const m = {};
  const add = (a, list, both = true) => { for (const [b, c] of list) { (m[a] ||= {})[b] = Math.min(c, (m[a] || {})[b] ?? 9); if (both) (m[b] ||= {})[a] = Math.min(c, (m[b] || {})[a] ?? 9); } };
  add('O', [['0', 0.4], ['D', 0.8], ['Q', 0.7], ['C', 1.2], ['U', 1.2]]); add('0', [['D', 0.8], ['Q', 0.8], ['U', 1.2], ['8', 1.4], ['6', 1.4], ['9', 1.4]]);
  add('I', [['1', 0.4], ['L', 0.8], ['T', 1.2], ['J', 1.2], ['9', 1.2], ['3', 1.2], ['7', 1.3]]); add('1', [['L', 0.7], ['T', 1.2], ['7', 1.2], ['J', 1.4]]);
  add('S', [['5', 0.5], ['6', 0.9], ['8', 1.1], ['9', 1.3], ['3', 1.3]]); add('5', [['6', 1.2], ['3', 1.3], ['8', 1.3]]);
  add('B', [['8', 0.6], ['3', 1.1], ['6', 1.3], ['R', 1.3], ['E', 1.3]]); add('8', [['6', 1.1], ['3', 1.2], ['9', 1.2]]);
  add('Z', [['2', 0.6], ['7', 1.2]]); add('2', [['7', 1.4]]);
  add('G', [['6', 0.7], ['C', 1.0], ['0', 1.2], ['9', 1.3]]); add('6', [['9', 1.3], ['b', 9]]);
  add('A', [['4', 0.7], ['R', 1.3], ['H', 1.4]]); add('T', [['7', 0.9], ['Y', 1.3]]); add('E', [['F', 1.0], ['3', 1.3], ['6', 1.4], ['L', 1.3]]);
  add('F', [['P', 1.2], ['7', 1.4]]); add('P', [['R', 1.2], ['D', 1.3]]); add('U', [['V', 1.0], ['W', 1.3]]); add('V', [['Y', 1.2], ['W', 1.2]]);
  add('M', [['N', 1.0], ['H', 1.2], ['W', 1.2]]); add('N', [['H', 1.1], ['W', 1.3]]); add('H', [['K', 1.2]]); add('K', [['X', 1.2], ['R', 1.3]]); add('X', [['Y', 1.2]]);
  add('C', [['L', 1.4]]); add('3', [['9', 1.3]]); add('9', [['4', 1.4]]); add('4', [['H', 1.4]]); add('J', [['3', 1.4]]);
  return m;
})();
const DIG = '0123456789', ALLCH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
function parseRe(src) {
  let i = 0, end = false;
  const cls = s => ({ t: 'c', s: new Set(s) });
  const rng = (a, b) => { let o = ''; for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) o += String.fromCharCode(c); return o; };
  function alt() { const a = [seq()]; while (src[i] === '|') { i++; a.push(seq()); } return a.length === 1 ? a[0] : { t: 'a', a }; }
  function seq() {
    const a = [];
    while (i < src.length && src[i] !== '|' && src[i] !== ')') {
      let x = atom(); if (x === null) continue;
      // quantifiers
      for (;;) {
        const q = src[i];
        if (q === '?' || q === '*' || q === '+') { i++; x = { t: 'r', x, min: q === '+' ? 1 : 0, max: q === '?' ? 1 : Infinity }; }
        else if (q === '{' && /^\{\d+(,\d*)?\}/.test(src.slice(i))) { const m = src.slice(i).match(/^\{(\d+)(,(\d*))?\}/); i += m[0].length; x = { t: 'r', x, min: +m[1], max: m[2] ? (m[3] === '' ? Infinity : +m[3]) : +m[1] }; }
        else break;
        if (src[i] === '?') i++;   // lazy
      }
      a.push(x);
    }
    return { t: 's', a };
  }
  function atom() {
    const c = src[i++];
    if (c === '^') return null;
    if (c === '$') { end = true; return null; }
    if (c === '(') {
      let look = false;
      if (src[i] === '?') {
        if (src[i + 1] === ':') i += 2;
        else if (src[i + 1] === '=' || src[i + 1] === '!') { i += 2; look = true; }
        else if (src[i + 1] === '<') { i = src.indexOf('>', i) + 1; }
      }
      const x = alt(); i++;   // ')'
      return look ? { t: 's', a: [] } : x;
    }
    if (c === '[') {
      let neg = false, set = '';
      if (src[i] === '^') { neg = true; i++; }
      while (src[i] !== ']') {
        let a = src[i++];
        if (a === '\\') { const e = src[i++]; a = e === 'd' ? null : e; if (a === null) { set += DIG; continue; } }
        if (src[i] === '-' && src[i + 1] !== ']') { const b = src[i + 1]; i += 2; set += rng(a, b); } else set += a;
      }
      i++;
      return cls(neg ? [...ALLCH].filter(x => !set.includes(x)).join('') : set);
    }
    if (c === '\\') { const e = src[i++]; return e === 'd' ? cls(DIG) : e === 'w' ? cls(ALLCH) : cls(e); }
    if (c === '.') return cls(ALLCH);
    return cls(c);
  }
  const ast = alt();
  return { ast, end };
}
function compile(src) {
  const { ast, end } = parseRe(src), S = [];
  const ns = () => (S.push({ e: [], c: null, n: -1 }), S.length - 1);
  function b(x) {
    if (x.t === 'c') { const s = ns(), e = ns(); S[s].c = x.s; S[s].n = e; return [s, e]; }
    if (x.t === 's') { if (!x.a.length) { const s = ns(); return [s, s]; } let [s, e] = b(x.a[0]); for (let k = 1; k < x.a.length; k++) { const [s2, e2] = b(x.a[k]); S[e].e.push(s2); e = e2; } return [s, e]; }
    if (x.t === 'a') { const s = ns(), e = ns(); for (const y of x.a) { const [s2, e2] = b(y); S[s].e.push(s2); S[e2].e.push(e); } return [s, e]; }
    if (x.t === 'r') {
      const s = ns(); let e = s;
      for (let k = 0; k < x.min; k++) { const [s2, e2] = b(x.x); S[e].e.push(s2); e = e2; }
      if (x.max === Infinity) { const [s2, e2] = b(x.x); S[e].e.push(s2); S[e2].e.push(s2); const f = ns(); S[e].e.push(f); S[e2].e.push(f); return [s, f]; }
      const f = ns();
      for (let k = x.min; k < x.max; k++) { S[e].e.push(f); const [s2, e2] = b(x.x); S[e].e.push(s2); e = e2; }
      S[e].e.push(f); return [s, f];
    }
  }
  const [s, e] = b(ast);
  return { S, s, e, end };
}
const NFA = new Map();
const nfaOf = src => { let n = NFA.get(src); if (!n) { n = compile(src); NFA.set(src, n); } return n; };
// cheapest accepted string: { v, cost, subs } or null
// (what the reader itself saw as each character's runner-up, when PaddleOCR read this value: see ppocr.js altsFor)
const seenAlts = v => { try { return self.HVACPPOCR && HVACPPOCR.altsFor && !self.__hvacNoSeenAlts ? HVACPPOCR.altsFor(v) : null; } catch (e) { return null; } };
function cheapest(src, v, maxCost) {
  const { S, s: st, e: acc, end } = nfaOf(src), N = S.length, L = v.length, seen = seenAlts(v);
  let cost = new Float64Array(N).fill(Infinity); cost[st] = 0;
  const closure = (c) => { const stack = []; for (let k = 0; k < N; k++) if (c[k] < Infinity) stack.push(k); while (stack.length) { const k = stack.pop(); for (const t of S[k].e) if (c[k] < c[t]) { c[t] = c[k]; stack.push(t); } } };
  closure(cost);
  const back = [];
  let best = null;
  for (let i = 0; i < L; i++) {
    const ch = v[i], alts = seen && seen[i] ? Object.assign({}, CONF_COST[ch] || {}, ...Object.entries(seen[i]).map(([a, c]) => ({ [a]: Math.min(c, (CONF_COST[ch] || {})[a] ?? 9) }))) : (CONF_COST[ch] || {}), nx = new Float64Array(N).fill(Infinity), bk = new Int32Array(N).fill(-1), bc = new Array(N);
    let any = false;
    for (let k = 0; k < N; k++) {
      const c0 = cost[k]; if (c0 > maxCost || !S[k].c) continue;
      const set = S[k].c, t = S[k].n;
      if (set.has(ch) && c0 < nx[t]) { nx[t] = c0; bk[t] = k; bc[t] = ch; any = true; }
      for (const a in alts) if (set.has(a)) { const c1 = c0 + alts[a]; if (c1 < nx[t] && c1 <= maxCost) { nx[t] = c1; bk[t] = k; bc[t] = a; any = true; } }
    }
    if (!any) break;
    // closure, keeping back pointers through epsilon moves
    const from = new Int32Array(N).fill(-1);
    { const stack = []; for (let k = 0; k < N; k++) if (nx[k] < Infinity) stack.push(k); while (stack.length) { const k = stack.pop(); for (const t of S[k].e) if (nx[k] < nx[t]) { nx[t] = nx[k]; from[t] = k; stack.push(t); } } }
    back.push({ bk, bc, from });
    cost = nx;
    // (a format that allows anything after it: the characters left over cost a little each, so a short prefix
    // format can't swallow a long number)
    const tc = cost[acc] + (L - i - 1) * 0.3;
    if (!end && tc <= maxCost && (!best || tc < best.c - 1e-9)) best = { i: i + 1, c: tc };
  }
  if (end) { if (back.length === L && cost[acc] <= maxCost) best = { i: L, c: cost[acc] }; else return null; }
  if (!best) return null;
  // walk back
  let k = acc, out = '';
  for (let i = best.i - 1; i >= 0; i--) {
    const { bk, bc, from } = back[i];
    while (bk[k] < 0 && from[k] >= 0) k = from[k];
    out = bc[k] + out; k = bk[k];
  }
  const vv = out + v.slice(best.i);
  let subs = 0; for (let i = 0; i < vv.length; i++) if (vv[i] !== v[i]) subs++;
  return { v: vv, cost: best.c, subs };
}

// The cheapest look-alike swaps that make a value fit one of the brand's formats (all brands when none is known).
function nfaFix(kind, v, brand, fitOnly) {
  if (v.length < 6 || v.length > 20) return null;
  const maxCost = Math.min(4.5, 0.3 * v.length + 0.5), out = [];
  for (const b of brandPool(kind, brand)) for (const r of b[kind] || []) {
    const x = cheapest(r.re, v, maxCost); if (x && x.subs) out.push(x);
  }
  out.sort((a, b) => a.cost - b.cost);
  for (const x of out) if (fitOnly(x.v) > 0) return x;
  return null;
}
const fixMemo = new Map();
function fixConfusions(kind, v, brand, hints, pd) {
  if (!LIB || !v || v.length > 22) return { v, fixed: false };
  hints = (hints || []).map(h => HVACDecoder.clean(typeof h === 'string' ? h : h && h.v)).filter(h => h && h !== v);
  const key = [kind, v, brand || '', pd ? pd.y : '', hints.join(',')].join('|');
  if (fixMemo.has(key)) return fixMemo.get(key);
  const agree = x => { let n = 0; for (const h of hints) for (let i = 0; i < Math.min(h.length, x.length); i++) if (h[i] === x[i] && v[i] !== x[i]) n++; return n * 0.6; };
  const fitOnly = x => fieldsFit(kind, x, brand) + (kind === 'serial' ? dateFit(x, brand, pd) : 0);
  const base = fitOnly(v);
  // A number that already fits a format is only changed for one that fits clearly better by itself — never just
  // because another (possibly worse) read of the same number agrees with the change.
  const ok = f => !(base > 0 && f <= base + 0.3);
  let best = { v, sc: base, n: 0 };
  // If the reader saw real zeros as '0' elsewhere in this number, a letter 'O' is a different glyph — more likely 9 or 6 than 0.
  const seen = seenAlts(v);
  const alts = i => { const base = (v[i] === 'O' && /0/.test(v) ? '960' : (CONF[v[i]] || '')).split(''); const sa = seen && seen[i] ? Object.keys(seen[i]) : []; return [...sa, ...base.filter(c => !sa.includes(c))]; };
  for (let i = 0; i < v.length; i++) for (const a of alts(i)) {
    const sb = (k, c) => seen && seen[k] && seen[k][c] != null ? 0.25 * (1.2 - seen[k][c]) : 0;   // the reader nearly read it this way
    const v1 = v.slice(0, i) + a + v.slice(i + 1), f1 = fitOnly(v1), s1 = f1 + agree(v1) - alts(i).indexOf(a) * 0.01 + sb(i, a);
    if (ok(f1) && s1 > best.sc + 0.3) best = { v: v1, sc: s1, n: 1 };
    for (let j = i + 1; j < v.length; j++) { const aj = [...(seen && seen[j] ? Object.keys(seen[j]) : []), ...(v1[j] === 'O' && /0/.test(v) ? '960' : (CONF[v1[j]] || '')).split('')].filter((c, k, A) => A.indexOf(c) === k); for (const b of aj) {
      const v2 = v1.slice(0, j) + b + v1.slice(j + 1), f2 = fitOnly(v2), s2 = f2 + agree(v2) - aj.indexOf(b) * 0.01 + sb(i, a) + sb(j, b);
      if (ok(f2) && s2 > best.sc + 0.3 && (best.n !== 1 || s2 > best.sc + 0.5)) best = { v: v2, sc: s2, n: 2 };
    } }
  }
  // nothing fits with one or two common swaps: let the formats themselves pick the cheapest look-alike reading
  // (low-resolution photos: "GRVTIS0S0IBNAB" for GRVT960603BNAB, every read alike — the pixels can't tell 6 from S)
  let cost = best.n * 0.6;
  // a model that fits nothing as read but does once its beginning is spelled like a known model stem
  if (kind === 'model' && !(fitOnly(best.v) > 0)) { const sn = snapStem(v); if (sn && sn.subs <= 3 && fitOnly(sn.v) > 0) { best = { v: sn.v, sc: fitOnly(sn.v), n: sn.subs }; cost = sn.subs * 0.5; } }
  if (!(fitOnly(best.v) > 0)) { const x = nfaFix(kind, v, brand, fitOnly); if (x) { best = { v: x.v, sc: fitOnly(x.v), n: x.subs }; cost = x.cost; } }
  const out = { v: best.v, fixed: best.v !== v, from: v, cost };
  if (fixMemo.size > 4000) fixMemo.clear();
  fixMemo.set(key, out);
  return out;
}
function plateRead(data, text) {
  const words = wordsOf(data), basic = parsePlate(text), out = { brand: basic.brand, boxes: {} };
  {
    const T = text.toUpperCase().replace(/\s+/g, ' ');
    const m = T.match(/(?:MFR|MFG|MANUFACTURED?|DATE OF MFR|MFD)[^0-9]{0,14}?(\b[01]?\d)\s*[\/\-.]\s*((?:19|20)?\d{2})\b/) || T.match(/\bDATE[:\s]+([01]?\d)\s*[\/\-]\s*((?:19|20)\d{2})\b/);
    const m2 = m || T.match(/(?:^|[^0-9\/.])([01]?\d)\s?\/\s?((?:19|20)\d{2})(?![0-9\/])/);
    if (m2) { const mo = +m2[1], y = m2[2].length === 2 ? 2000 + +m2[2] : +m2[2]; if (mo >= 1 && mo <= 12 && y > 1960 && y <= new Date().getFullYear() + 1) out.plateDate = { mo, y, loose: !m }; }
  }
  const dateFits = v => { if (!out.plateDate || !LIB) return 0; for (const b of LIB.brands.filter(b => !out.brand || b.id === out.brand)) for (const r of b.serial || []) { const x = HVACDecoder.applySerial(r, v); if (x && x.years && x.years.includes(out.plateDate.y)) return 6; } return 0; };
  for (const [kind, labelRe] of [['model', MODEL_LABEL], ['serial', SERIAL_LABEL]]) {
    const cands = [];
    // 1) the word to the right of the label on the same line
    words.forEach((w, i) => {
      if (!labelRe.test(w.t) || partLabel(words, w)) return;
      const right = rightOf(words, i).filter(x => !LABEL_WORD.test(x.n) && x.n.length >= 1);
      const k0 = right.findIndex(x => hasDigit(x.n) || x.n.length >= 4);
      if (k0 < 0) return;
      // join pieces of one number that the reader split ("22171" + "K1ABF")
      const h = w.bb.y1 - w.bb.y0; let joined = '', last = null;
      for (let k = k0; k < right.length && k < k0 + 4; k++) {
        const x = right[k];
        if (last && x.bb.x0 - last.bb.x1 > h * 0.9) break;
        joined += x.n; last = x;
        if (joined.length >= 4) cands.push({ v: joined, bb: { x0: w.bb.x0, y0: Math.min(w.bb.y0, x.bb.y0), x1: x.bb.x1, y1: Math.max(w.bb.y1, x.bb.y1) }, sc: hasDigit(joined) ? 5 + (k - k0) * 0.2 : 1 });
      }
    });
    // 1b) the line under the label, when nothing usable sits to its right
    words.forEach((w, i) => {
      if (!labelRe.test(w.t) || partLabel(words, w)) return;
      const vw = valueWords(words, i);
      if (vw && vw.below) { const v = vw.words.map(x => x.n).join(''); cands.push({ v, bb: unionBox(vw.words), sc: 4.5 }); }
    });
    // 2) the reading-order guess, if it has digits
    if (basic[kind] && hasDigit(basic[kind])) cands.push({ v: HVACDecoder.clean(basic[kind]), sc: 3 });
    // 3) any word on the plate that fits a known format for this brand
    // (also two or three neighboring words joined: the reader often splits a number, "EL 296 UH090XV48C")
    for (let i = 0; i < words.length; i++) {
      let v = '', ws = [];
      for (let j = i; j < words.length && j < i + 3; j++) {
        const x = words[j], p = ws[ws.length - 1];
        if (p) { const hh = Math.max(p.bb.y1 - p.bb.y0, x.bb.y1 - x.bb.y0); if (x.bb.x0 - p.bb.x1 > hh * 0.8 || x.bb.x0 < p.bb.x1 - hh || Math.abs((x.bb.y0 + x.bb.y1 - p.bb.y0 - p.bb.y1) / 2) > hh * 0.5) break; }
        v += x.n; ws.push(x);
        if (v.length < 6 || v.length > 20 || !hasDigit(v) || !/[A-Z]/.test(v + (kind === 'serial' ? 'A' : ''))) continue;
        const f = fitsRule(kind, v, out.brand);
        if (f) cands.push({ v, bb: unionBox(ws), sc: 1 + f - (ws.length - 1) * 0.3 });
      }
    }
    for (const c of cands) {
      let f = fitsRule(kind, c.v, out.brand);
      if (!f) for (const u of unglue(c.v)) { const fu = fitsRule(kind, u, out.brand); if (fu) { c.v = u; f = fu; break; } }
      if (!f && /O/.test(c.v)) { const alt = c.v.replace(/O/g, '0'); const f2 = fitsRule(kind, alt, out.brand); if (f2) { c.v = alt; f = f2; } }
      c.sc += f ? 4 + f : 0;
      if (kind === 'serial') c.sc += dateFits(c.v);
    }
    cands.sort((a, b) => b.sc - a.sc);
    if (cands[0]) { out[kind] = cands[0].v; out.boxes[kind] = cands[0].bb || null; }
  }
  // don't let the same text be both
  if (out.model && out.model === out.serial) out.serial = '';
  return out;
}
const MODEL_RE = /MODEL|M\/N|MOD\b/, SERIAL_RE = /SERIAL|S\/N|SER\b/;
// ---------- where exactly a number sits on the photo ----------
// Characters the reader mixes up count as the same when lining a value up with the words it read.
const CANON = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6', A: '4' };
const canon = s => s.replace(/[OQDILSBZGA]/g, c => CANON[c]);
function editDist(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function lcs(a, b) { // longest common substring → [length, start in a, start in b]
  let best = [0, 0, 0]; const row = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) { const t = row[j]; row[j] = a[i - 1] === b[j - 1] ? diag + 1 : 0; if (row[j] > best[0]) best = [row[j], i - row[j], j - row[j]]; diag = t; }
  }
  return best;
}
// Box around the value's own characters, built from the word boxes of any reading pass (best pass first).
// Words that hold only part of the value ("22171" + "K1ABF") are joined; a word that also holds the label
// ("NO.4TWL…") is trimmed to the value's share of its width.
function valueBox(passes, v) {
  const cv = canon(normT(v)); if (cv.length < 3) return null;
  let best = null; const all = [];
  passes.forEach((words, pi) => {
    const hits = [];
    for (const w of words || []) {
      if (!w || !w.n || !w.bb) continue;
      const cw = canon(w.n), [L, iw, iv] = lcs(cw, cv);
      if (L < 3 && !(L >= 2 && L === cv.length)) continue;
      const W = w.bb.x1 - w.bb.x0;
      // a word that is the whole number with a character or two misread, or one added or lost: its own box is exact
      // (a word two or more shorter is usually cut off, so it is lined up character by character below instead),
      // while slicing it by character count would cut off an end
      if (Math.abs(cw.length - cv.length) <= 1 && L >= cv.length * 0.6 && cv.length >= 6) { hits.push({ L: cv.length, iv: 0, x0: w.bb.x0, x1: w.bb.x1, y0: w.bb.y0, y1: w.bb.y1 }); continue; }
      hits.push({ L, iv, x0: w.bb.x0 + W * iw / cw.length, x1: w.bb.x0 + W * (iw + L) / cw.length, y0: w.bb.y0, y1: w.bb.y1 });
    }
    hits.sort((a, b) => b.L - a.L);
    for (const an of hits.slice(0, 4)) {
      const h = an.y1 - an.y0, cy = (an.y0 + an.y1) / 2, pitch = (an.x1 - an.x0) / an.L;
      const ok = hits.filter(x => {
        if (x === an) return true;
        if (Math.abs((x.y0 + x.y1) / 2 - cy) > h * 0.6) return false;
        if (x.iv >= an.iv + an.L) { const gap = x.x0 - an.x1, chars = x.iv - an.iv - an.L; return gap > -h * 0.5 && gap < pitch * (chars + 1.5) + h; }
        if (x.iv + x.L <= an.iv) { const gap = an.x0 - x.x1, chars = an.iv - x.iv - x.L; return gap > -h * 0.5 && gap < pitch * (chars + 1.5) + h; }
        return false;
      });
      const covered = new Set(); for (const x of ok) for (let i = x.iv; i < x.iv + x.L; i++) covered.add(i);
      if (covered.size < Math.min(cv.length, Math.max(3, Math.ceil(cv.length * 0.5)))) continue;
      const a = Math.min(...ok.map(x => x.iv)), b = Math.max(...ok.map(x => x.iv + x.L));
      // top/bottom from the middle piece, so one tall, noisy word box can't stretch the close-up over the next line
      const med = arr => arr.sort((p, q) => p - q)[arr.length >> 1];
      const bb = { x0: Math.min(...ok.map(x => x.x0)), x1: Math.max(...ok.map(x => x.x1)), y0: med(ok.map(x => x.y0)), y1: med(ok.map(x => x.y1)) };
      const cw = (bb.x1 - bb.x0) / Math.max(1, b - a);
      bb.x0 -= cw * a; bb.x1 += cw * (cv.length - b);       // stretch over characters no pass lined up
      // most characters lined up wins; on a tie the tighter (shorter) box, then the earlier pass
      const sc = covered.size / cv.length, hh = bb.y1 - bb.y0;
      all.push({ sc, hh, bb });
      if (!best || sc > best.sc + 1e-6 || (Math.abs(sc - best.sc) < 1e-6 && hh < best.hh * 0.92)) best = { sc, hh, bb };
    }
  });
  if (!best) return null;
  // One pass may box the number together with part of the next line (tall box). Keep the best box's ends, but take
  // its top and bottom from the tightest box of the same number that sits on the same spot.
  const b0 = best.bb, cy0 = (b0.y0 + b0.y1) / 2;
  const tight = all.filter(o => o.sc >= 0.5 && o.hh < best.hh * 0.85 && o.bb.y0 <= cy0 + best.hh * 0.3 && o.bb.y1 >= cy0 - best.hh * 0.3 &&
    Math.min(o.bb.x1, b0.x1) - Math.max(o.bb.x0, b0.x0) > (b0.x1 - b0.x0) * 0.5).sort((p, q) => p.hh - q.hh)[0];
  return tight ? { x0: b0.x0, x1: b0.x1, y0: tight.bb.y0, y1: tight.bb.y1 } : b0;
}
// A close-up is only worth showing if the box looks like a line of characters.
function goodBox(bb, W, H) {
  if (!bb) return false;
  const w = bb.x1 - bb.x0, h = bb.y1 - bb.y0;
  return h >= 6 && w >= h * 1.2 && h < H * 0.2 && w < W * 0.95 && bb.x1 > 0 && bb.y1 > 0 && bb.x0 < W && bb.y0 < H;
}
// Tight close-up: the value plus a little margin, enlarged so letters are at least ~56 px tall in the image
// (28 px on a 2× phone screen) instead of shrinking a wide strip to fit.
function cropURL(color, bb) {
  const h = Math.max(6, bb.y1 - bb.y0), padX = h * 0.35, padY = h * 0.4;
  const x0 = Math.max(0, bb.x0 - padX), y0 = Math.max(0, bb.y0 - padY), x1 = Math.min(color.width, bb.x1 + padX), y1 = Math.min(color.height, bb.y1 + padY);
  let sc = Math.min(4, Math.max(1, 56 / h));
  if ((x1 - x0) * sc > 2400) sc = Math.max(0.5, 2400 / (x1 - x0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((x1 - x0) * sc)); c.height = Math.max(1, Math.round((y1 - y0) * sc));
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(color, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height);
  // text height as a share of the crop, so the page can size it to stay readable
  return { url: c.toDataURL('image/jpeg', 0.9), aspect: c.width / c.height, textShare: h / (y1 - y0) };
}
let photoBlobURL = null;
async function photoURL(color) {
  if (!color.toBlob) { const c = document.createElement('canvas'); c.width = color.width; c.height = color.height; c.getContext('2d').drawImage(color, 0, 0); color = c; }
  const blob = await new Promise(r => { try { color.toBlob(r, 'image/jpeg', 0.88); } catch (e) { r(null); } });
  if (photoBlobURL) { const old = photoBlobURL; setTimeout(() => URL.revokeObjectURL(old), 60000); }
  photoBlobURL = blob ? URL.createObjectURL(blob) : color.toDataURL('image/jpeg', 0.88);
  return photoBlobURL;
}
// Outlines for the read numbers, drawn over the photo (percent of the photo, so they scale with any zoom).
function outlines() {
  if (!ds.photoW) return '';
  return ['model', 'serial'].map(k => {
    const bb = ds.boxes && ds.boxes[k]; if (!bb) return '';
    const p = 8;
    return `<i class="bx bx-${k}" style="left:${((bb.x0 - p) / ds.photoW * 100).toFixed(3)}%;top:${((bb.y0 - p) / ds.photoH * 100).toFixed(3)}%;width:${((bb.x1 - bb.x0 + 2 * p) / ds.photoW * 100).toFixed(3)}%;height:${((bb.y1 - bb.y0 + 2 * p) / ds.photoH * 100).toFixed(3)}%"></i>`;
  }).join('');
}

// ---------- full-photo zoom viewer ----------
// Normal mode: drag (one finger) moves, pinch zooms. "Point to Model / Serial" mode: one finger draws a box over the
// number (or taps it), two fingers still zoom and move. The app then reads just that spot.
let zv = null, pointSeq = 0;
const KIND_NAME = { model: 'model', serial: 'serial' };
const zvHint = () => zv.point ? `Drag a box over the ${KIND_NAME[zv.point]} number, or tap it. Two fingers zoom and move.` : 'Pinch or use + / − to zoom, drag to move';
function openZoom(focus, point) {
  if (!ds.photo) return;
  closeZoom();
  const o = document.createElement('div'); o.className = 'zv'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-label', 'Rating plate photo');
  o.innerHTML = `<div class="zv-bar"><button class="zv-b" data-zv="close" aria-label="Close">✕</button><span class="zv-hint" aria-live="polite"></span></div>
   <div class="zv-scroll"><div class="zv-pic"><img alt="Rating plate photo with the read numbers outlined" draggable="false">${outlines()}<i class="zv-sel" hidden></i></div></div>
   <div class="zv-sheet" hidden></div>
   <div class="zv-ctl"><button class="zv-b" data-zv="out" aria-label="Zoom out">−</button><button class="zv-b" data-zv="fit">Fit</button><button class="zv-b" data-zv="in" aria-label="Zoom in">+</button>
   ${ds.boxes.model ? '<button class="zv-b zv-m" data-zv="model">Model</button>' : ''}${ds.boxes.serial ? '<button class="zv-b zv-s" data-zv="serial">Serial</button>' : ''}</div>
   <div class="zv-ctl zv-ctl2">${ds.canvas ? '<button class="zv-b zv-pt zv-m" data-zv="pt-model" aria-pressed="false">Point to Model</button><button class="zv-b zv-pt zv-s" data-zv="pt-serial" aria-pressed="false">Point to Serial</button>' : ''}</div>`;
  document.body.appendChild(o);
  const sc = o.querySelector('.zv-scroll'), pic = o.querySelector('.zv-pic'), img = o.querySelector('img');
  zv = { o, sc, pic, img, z: 1, W: ds.photoW, H: ds.photoH, point: null, sel: o.querySelector('.zv-sel'), sheet: o.querySelector('.zv-sheet'), hint: o.querySelector('.zv-hint') };
  zv.hint.textContent = zvHint();
  img.onload = () => { if (zv && zv.img === img) { focus && ds.boxes[focus] ? zoomTo(ds.boxes[focus]) : setZoom(fitZ()); } };
  img.src = ds.photo;
  if (point) setPoint(point);
  const imgPt = (cx, cy) => { const r = pic.getBoundingClientRect(); return [(cx - r.left) / zv.z, (cy - r.top) / zv.z]; };
  // pinch (both modes) — the point under the fingers stays under them, so two fingers also move the photo
  let p0 = null, dr = null;
  sc.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      if (dr) { dr = null; if (!zv.reading) showSel(null); }
      const [a, b] = e.touches, cx = (a.clientX + b.clientX) / 2, cy = (a.clientY + b.clientY) / 2;
      p0 = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: zv.z, i: imgPt(cx, cy) };
    } else if (e.touches.length === 1 && zv.point && !zv.reading) {
      const t = e.touches[0]; dr = { sx: t.clientX, sy: t.clientY, a: imgPt(t.clientX, t.clientY) };
    }
  }, { passive: true });
  sc.addEventListener('touchmove', e => {
    if (p0 && e.touches.length === 2) {
      e.preventDefault();
      const [a, b] = e.touches, r = sc.getBoundingClientRect();
      zoomAt(p0.z * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / p0.d, p0.i[0], p0.i[1], (a.clientX + b.clientX) / 2 - r.left, (a.clientY + b.clientY) / 2 - r.top);
    } else if (dr && e.touches.length === 1) {
      e.preventDefault();
      const t = e.touches[0]; dr.ex = t.clientX; dr.ey = t.clientY; showSel(boxOf(dr.a, imgPt(t.clientX, t.clientY)));
    }
  }, { passive: false });
  const endDraw = (x, y) => {
    const d = dr; dr = null; if (!d || !zv) return;
    const moved = Math.hypot(x - d.sx, y - d.sy);
    const bb = moved < 12 ? tapBox(d.a[0], d.a[1]) : boxOf(d.a, imgPt(x, y));
    if (!bb || bb.x1 - bb.x0 < 6 || bb.y1 - bb.y0 < 4) { showSel(null); return; }
    showSel(bb); runPoint(zv.point, bb, moved < 12 ? d.a : null);
  };
  sc.addEventListener('touchend', e => {
    if (e.touches.length < 2) p0 = null;
    if (dr && e.touches.length === 0) { const t = e.changedTouches[0]; endDraw(t.clientX, t.clientY); }
  });
  sc.addEventListener('touchcancel', () => { p0 = null; dr = null; });
  // mouse: drag moves the photo, or draws the box in point mode
  let d0 = null;
  sc.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse') return;
    if (zv.point) { if (!zv.reading) { dr = { sx: e.clientX, sy: e.clientY, a: imgPt(e.clientX, e.clientY), mouse: true }; sc.setPointerCapture(e.pointerId); } return; }
    d0 = { x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop }; sc.setPointerCapture(e.pointerId);
  });
  sc.addEventListener('pointermove', e => {
    if (dr && dr.mouse) showSel(boxOf(dr.a, imgPt(e.clientX, e.clientY)));
    else if (d0) { sc.scrollLeft = d0.l - (e.clientX - d0.x); sc.scrollTop = d0.t - (e.clientY - d0.y); }
  });
  sc.addEventListener('pointerup', e => { d0 = null; if (dr && dr.mouse) endDraw(e.clientX, e.clientY); });
  sc.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); setZoom(zv.z * (e.deltaY < 0 ? 1.15 : 0.87), e.clientX, e.clientY); } }, { passive: false });
}
const fitZ = () => Math.min(zv.sc.clientWidth / zv.W, zv.sc.clientHeight / zv.H);
// zoom to z keeping photo point (ix, iy) at (ax, ay) inside the scroll area
function zoomAt(z, ix, iy, ax, ay) {
  const { sc, pic } = zv;
  z = Math.max(fitZ() * 0.5, Math.min(6, z));
  zv.z = z; pic.style.width = zv.W * z + 'px'; pic.style.height = zv.H * z + 'px';
  sc.scrollLeft = ix * z + pic.offsetLeft - ax; sc.scrollTop = iy * z + pic.offsetTop - ay;
}
function setZoom(z, cx, cy) {
  const { sc, pic } = zv, r = sc.getBoundingClientRect();
  const ax = (cx ?? r.left + r.width / 2) - r.left, ay = (cy ?? r.top + r.height / 2) - r.top;
  // photo point under the anchor (the picture may be centred with a margin when smaller than the screen)
  zoomAt(z, (sc.scrollLeft + ax - pic.offsetLeft) / zv.z, (sc.scrollTop + ay - pic.offsetTop) / zv.z, ax, ay);
}
// Zoom so the number fills the screen width (letters end up big enough to read), centred on it.
function zoomTo(bb) {
  // the number may run sideways on a rotated photo: pad its short side more than its long side
  const { sc } = zv, w = bb.x1 - bb.x0, h = bb.y1 - bb.y0, t = Math.min(w, h);
  const bw = w + (w >= h ? t * 1.6 : t * 4), bh = h + (h > w ? t * 1.6 : t * 4);
  setZoom(Math.min(sc.clientWidth / bw, sc.clientHeight / bh, 6));
  sc.scrollLeft = (bb.x0 + bb.x1) / 2 * zv.z + zv.pic.offsetLeft - sc.clientWidth / 2;
  sc.scrollTop = (bb.y0 + bb.y1) / 2 * zv.z + zv.pic.offsetTop - sc.clientHeight / 2;
}
function closeZoom() { if (zv) { pointSeq++; zv.o.remove(); zv = null; return true; } return false; }
window.closePlateZoom = closeZoom;
function setPoint(kind) {
  if (!zv) return;
  zv.point = kind || null;
  zv.o.classList.toggle('zv-pointing', !!kind);
  zv.o.querySelectorAll('[data-zv^="pt-"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.zv === 'pt-' + kind)));
  zv.hint.textContent = zvHint();
  if (!kind) { pointSeq++; zv.reading = false; showSel(null); sheet(''); }
}
const boxOf = (a, b) => ({ x0: Math.max(0, Math.min(a[0], b[0])), y0: Math.max(0, Math.min(a[1], b[1])), x1: Math.min(zv.W, Math.max(a[0], b[0])), y1: Math.min(zv.H, Math.max(a[1], b[1])) });
function showSel(bb) {
  if (!zv) return;
  const el = zv.sel; el.hidden = !bb; if (!bb) return;
  el.className = 'zv-sel zv-sel-' + (zv.point || 'model');
  Object.assign(el.style, { left: bb.x0 / zv.W * 100 + '%', top: bb.y0 / zv.H * 100 + '%', width: (bb.x1 - bb.x0) / zv.W * 100 + '%', height: (bb.y1 - bb.y0) / zv.H * 100 + '%' });
}
// after the result sheet opens (the photo area gets shorter), scroll so the picked box is still in view
function keepSelVisible() {
  if (!zv || zv.sel.hidden || !zv.res) return;
  const b = zv.res.bb, sc = zv.sc;
  sc.scrollTop = (b.y0 + b.y1) / 2 * zv.z + zv.pic.offsetTop - sc.clientHeight / 2;
  sc.scrollLeft = (b.x0 + b.x1) / 2 * zv.z + zv.pic.offsetLeft - sc.clientWidth / 2;
}
function sheet(html) { if (!zv) return; zv.sheet.hidden = !html; zv.sheet.innerHTML = html || ''; }
// A tap: grow it to the line of text around that spot, using where the reader found words during the scan.
function tapBox(x, y) {
  const ws = (ds.words || []).filter(w => w.bb && w.bb.y1 - w.bb.y0 > 4);
  let hit = null, bestD = Infinity;
  for (const w of ws) {
    const h = w.bb.y1 - w.bb.y0, dx = Math.max(0, w.bb.x0 - x, x - w.bb.x1), dy = Math.max(0, w.bb.y0 - y, y - w.bb.y1);
    const d = dx + dy * 2;
    if (dx < h * 1.5 && dy < h * 0.6 && d < bestD) { bestD = d; hit = w; }
  }
  if (!hit) {
    // nothing read there: a strip around the tap, sized to what's on screen
    const vw = zv.sc.clientWidth / zv.z, hh = Math.max(14, vw * 0.06);
    return { x0: Math.max(0, x - vw * 0.35), x1: Math.min(zv.W, x + vw * 0.35), y0: Math.max(0, y - hh / 2), y1: Math.min(zv.H, y + hh / 2) };
  }
  const h = hit.bb.y1 - hit.bb.y0, cy = (hit.bb.y0 + hit.bb.y1) / 2;
  const line = ws.filter(w => Math.abs((w.bb.y0 + w.bb.y1) / 2 - cy) < h * 0.6 && (w.bb.y1 - w.bb.y0) < h * 1.7 && (w.bb.y1 - w.bb.y0) > h * 0.5).sort((a, b) => a.bb.x0 - b.bb.x0);
  const isLabel = w => MODEL_LABEL.test(w.t) || SERIAL_LABEL.test(w.t) || /^(N[O0]\.?|#)$/.test(w.t);
  let bb = { ...hit.bb };
  // tapped the label: the number is to its right
  const grow = dir => {
    for (let moved = true; moved;) {
      moved = false;
      for (const w of line) {
        const gap = dir > 0 ? w.bb.x0 - bb.x1 : bb.x0 - w.bb.x1;
        if (gap < h * 1.1 && (dir > 0 ? w.bb.x1 > bb.x1 : w.bb.x0 < bb.x0) && !(dir < 0 && isLabel(w)) && !STOP_WORD.test(normT(w.t)) && (bb.x1 - bb.x0) < h * 24) {
          bb = { x0: Math.min(bb.x0, w.bb.x0), x1: Math.max(bb.x1, w.bb.x1), y0: Math.min(bb.y0, w.bb.y0), y1: Math.max(bb.y1, w.bb.y1) }; moved = true;
        }
      }
    }
  };
  if (isLabel(hit)) { bb = { x0: hit.bb.x1, x1: hit.bb.x1 + h * 0.5, y0: hit.bb.y0, y1: hit.bb.y1 }; grow(1); }
  else { grow(-1); grow(1); }
  return { x0: Math.max(0, bb.x0 - h * 0.2), x1: Math.min(zv.W, bb.x1 + h * 0.2), y0: Math.max(0, bb.y0 - h * 0.1), y1: Math.min(zv.H, bb.y1 + h * 0.1) };
}
// Focused read of a spot the person pointed to: three sizes, a black-and-white copy, and ±3° tilts.
const POINT_JOBS = [[56, 0, false], [80, 0, false], [110, 0, false], [72, 0, true], [80, -3, false], [80, 3, false]];
// Stronger settings for "Re-check it": more sizes and tilts, and a wider cut in case an end of the number was clipped.
const RECHECK_JOBS = [[48, 0, false], [64, 0, false], [80, 0, false], [110, 0, false], [140, 0, false], [64, 0, true], [96, 0, true], [80, -2, false], [80, 2, false], [80, -4, false], [80, 4, false]];
// The brand a pointed-to number is held to: the one on the plate (or picked), or — when no brand name was read — the
// one family whose model formats the model already in the box fits (the scan does the same for the serial), so a
// serial isn't "corrected" into some other brand's format.
function spotBrand(kind) {
  if (ds.brand || kind !== 'serial' || !ds.model || !LIB) return ds.brand || '';
  const fb = [...fitBrands('model', HVACDecoder.clean(ds.model))].filter(id => strongFit('model', HVACDecoder.clean(ds.model), id));
  return fb.length === 1 && LIB.brands.find(b => b.id === fb[0] && (b.serial || []).length) ? fb[0] : '';
}
function pickFromSpot(kind, rs, bb, more, closeUp) {
  const reads = [...(more || [])];
  for (const r of rs) { const vs = valuesIn(r.text, kind, spotBrand(kind), ds.plateDate); if (vs[0]) reads.push({ v: vs[0].raw, w: confW(r.conf), src: 'spot' }); }
  const ch = chooseValue(kind, reads, spotBrand(kind), ds.plateDate);
  const texts = rs.map(r => `${r.th}px${r.angle ? ' ' + r.angle + '°' : ''}${r.bw ? ' b/w' : ''}: ${r.text} (${r.conf})`);
  if (!ch) return { v: '', alts: [], texts, level: 'none', reads };
  // How sure: 'ok' = fits a format of this brand with no look-alike swaps and at least two reads of this spot saw
  // exactly it; 'check' = fits, with thinner backing; 'guess' = fits nothing, or needed 3+ swaps.
  const exact = rs.filter(r => { const v = valuesIn(r.text, kind, spotBrand(kind), ds.plateDate)[0]; return v && HVACDecoder.clean(v.raw) === ch.v; }).length;
  // (reads from earlier points at this spot don't count here, so tapping again doesn't change how sure a read is)
  const near = reads.filter(r => r.src !== 'earlier point').filter(r => { const v = HVACDecoder.clean(r.v); return v !== ch.v && Math.abs(v.length - ch.v.length) <= 1 && editDist(v, ch.v) <= 2; }).length;
  // (a letter changed by the loop check — 8 read, no closed loop seen — is never 'ok' on its own say-so)
  const loopFixed = rs.some(r => r.holeFix && (() => { const v = valuesIn(r.text, kind, spotBrand(kind), ds.plateDate)[0]; return v && HVACDecoder.clean(v.raw) === ch.v; })());
  // ('ok' also needs a format the library is sure of — not only a loose one such as "a letter and 10 digits" — and,
  // for a number of digits only, a known brand: with no brand, a digit misread still fits some brand's format)
  const level = ch.fit > 0 && exact >= 3 && !ch.swaps && !ch.fitFallback && !loopFixed && near * 2 <= exact && strongFit(kind, ch.v, spotBrand(kind)) && !(/^\d+$/.test(ch.v) && !spotBrand(kind)) ? 'ok' : ch.fit > 0 && ch.swaps < 3 && (exact >= 1 || ch.support >= 2) ? 'check' : 'guess';
  const box0 = closeUp ? null : valueBox([rs.flatMap(r => r.words), ds.words || []], ch.v);
  const box = box0 && goodBox(box0, ds.canvas.width, ds.canvas.height) ? box0 : bb;
  return { v: ch.v, alts: ch.alts, box, crop: closeUp || cropURL(ds.canvas, box), texts, fixedFrom: ch.fixedFrom, level, exact, swaps: ch.swaps, fit: ch.fit, reads };
}
// ----- pointing at a number on a tilted line -----
// The letters in one region of the photo, the angle their lines run at there, and those lines (centre, length,
// letter height), nearest to (px, py) first. Null when the region has too few letters to tell.
function localLines(src, R, px, py, clip) {
  const rw = R.x1 - R.x0, rh = R.y1 - R.y0; if (!(rw > 8 && rh > 8)) return null;
  const s = Math.min(2, 900 / Math.max(rw, rh)), W = Math.max(8, Math.round(rw * s)), H = Math.max(8, Math.round(rh * s));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src, R.x0, R.y0, rw, rh, 0, 0, W, H);
  const P = letterBlobs(g.getImageData(0, 0, W, H).data, W, H, 60).map(q => [R.x0 + q[0] / s, R.y0 + q[1] / s, q[2] / s, q[3] / s]);
  if (P.length < 5) return null;
  const hm = P.map(q => q[2]).sort((a, b) => a - b)[P.length >> 1], bin = hm * 0.5;
  let best = null; const scs = [];
  for (let a = -30; a <= 30; a += 0.5) {
    const t = a * Math.PI / 180, co = Math.cos(t), si = Math.sin(t), m = new Map(); let ssq = 0;
    for (const q of P) { const k = Math.floor((-q[0] * si + q[1] * co) / bin), n = m.get(k) || 0; ssq += 2 * n + 1; m.set(k, n + 1); }
    scs.push(ssq); if (!best || ssq > best.ssq) best = { a, ssq };
  }
  const ratio = best.ssq / scs.slice().sort((a, b) => a - b)[scs.length >> 1];
  const t = best.a * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
  // (a drawn box: only the letters inside it — the person may have left out a label or a neighbouring column on purpose)
  const Pc = clip ? P.filter(q => q[0] > clip.x0 - q[3] * 0.3 && q[0] < clip.x1 + q[3] * 0.3 && q[1] > clip.y0 && q[1] < clip.y1) : P;
  const L = Pc.map(q => ({ u: q[0] * co + q[1] * si, v: -q[0] * si + q[1] * co, h: q[2], w: q[3] })).sort((a, b) => a.v - b.v);
  const lines = [];
  for (let i = 0; i < L.length;) {
    let j = i + 1; while (j < L.length && L[j].v - L[j - 1].v < hm * 0.55) j++;
    const grp = L.slice(i, j).sort((a, b) => a.u - b.u); i = j;
    // split into runs where the gap is wider than ~3 letters (another column of the plate)
    for (let a = 0; a < grp.length;) {
      let b = a + 1; while (b < grp.length && grp[b].u - grp[b - 1].u < hm * 3) b++;
      const run = grp.slice(a, b); a = b;
      if (run.length < 3) continue;
      const h = run.map(x => x.h).sort((p, q) => p - q)[run.length >> 1], vc = run.map(x => x.v).sort((p, q) => p - q)[run.length >> 1];
      const u0 = Math.min(...run.map(x => x.u - x.w / 2)), u1 = Math.max(...run.map(x => x.u + x.w / 2)), uc = (u0 + u1) / 2;
      lines.push({ cx: uc * co - vc * si, cy: uc * si + vc * co, len: u1 - u0, h, ang: best.a, n: run.length, v: vc, u0, u1 });
    }
  }
  const pv = -px * si + py * co, pu = px * co + py * si;
  for (const l of lines) l.d = Math.abs(l.v - pv) / l.h + Math.max(0, l.u0 - pu, pu - l.u1) / (l.h * 6);
  lines.sort((a, b) => a.d - b.d);
  return { ang: best.a, ratio, h: hm, lines };
}
// One line of text cut out along its own direction (turned level), letters about th px tall, contrast stretched;
// "bin" = black and white. dAng tilts it a little more for a second opinion.
function cropLine(src, L, th, dAng, bin) {
  const s = Math.min(8, Math.max(0.25, th / L.h)), len = L.len + L.h * 1.4, hh = L.h * 2;
  let cw = Math.max(8, Math.round(len * s)), sc = s; if (cw > 4200) { sc = s * 4200 / cw; cw = 4200; }
  const ch = Math.max(8, Math.round(hh * sc));
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch); g.imageSmoothingQuality = 'high';
  g.translate(cw / 2, ch / 2); g.scale(sc, sc); g.rotate(-(L.ang + (dAng || 0)) * Math.PI / 180); g.translate(-L.cx, -L.cy); g.drawImage(src, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0);
  const id = g.getImageData(0, 0, cw, ch), p = id.data, n = cw * ch, hist = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 4) { const v = (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10 | 0; p[i] = v; hist[v]++; }
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 254 && (acc += hist[lo]) < n * 0.02; lo++);
  acc = 0; for (; hi > lo + 1 && (acc += hist[hi]) < n * 0.02; hi--);
  const k = 255 / Math.max(1, hi - lo), h2 = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, (p[i] - lo) * k)) | 0; p[i] = v; h2[v]++; }
  const t = bin ? otsu(h2, n) : -1;
  // rows outside the line's own band are painted with the background, so the lines above and below add nothing
  let bg = 255; { let a2 = 0; for (let v = 0; v < 256; v++) { a2 += h2[v]; if (a2 >= n / 2) { bg = v; break; } } }
  const top = Math.round(ch / 2 - L.h * 0.68 * sc), bot = Math.round(ch / 2 + L.h * 0.68 * sc);
  for (let y = 0, i = 0; y < ch; y++) for (let x = 0; x < cw; x++, i += 4) {
    let v = y < top || y >= bot ? bg : p[i]; if (t >= 0) v = v > t ? 255 : 0; p[i] = p[i + 1] = p[i + 2] = v;
  }
  g.putImageData(id, 0, 0);
  return c;
}
async function readLine(w, L, jobs, live) {
  const out = [];
  for (const [th, a, b] of jobs) {
    const c = cropLine(ds.canvas, L, th, a, b);
    const r = (await rec(w, c, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: SPOT_LIST }, { text: true, blocks: true })).data;
    live && live();
    const syms = [];
    for (const bl of r.blocks || []) for (const pp of bl.paragraphs || []) for (const l of pp.lines || []) for (const ww of l.words || []) for (const sy of ww.symbols || []) syms.push({ c: String(sy.text || '').toUpperCase(), conf: sy.confidence || 0, bb: sy.bbox });
    const sconf = syms.length ? syms.reduce((t, x) => t + x.conf, 0) / syms.length : 0;
    const text = (r.text || '').toUpperCase().trim(), hc = holeCheck(c, text, syms);
    out.push({ text: hc.text, conf: Math.round(r.confidence || sconf || 0), words: [], syms, th, angle: +(L.ang + a).toFixed(1), bw: b, holeFix: hc.fixes, raw: hc.fixes ? text : undefined });
  }
  return out;
}
// The reader's 8 / S mix-up on bold, narrow print: an 8 or a B has two closed loops, an S or a 5 none. Each 8, B, S
// and 5 it read is looked at in the close-up itself (dark ink, Otsu threshold inside the letter's box): an "8" with
// no closed loop is an S, an "S" with two loops is an 8. Only when the letter is big enough in the photo to tell.
// Returns the text with those letters changed and how many were.
function holeCheck(c, text, syms) {
  if (!syms.length || !/[8BS5]/.test(text)) return { text, fixes: 0 };
  const chars = [...text].filter(ch => !/\s/.test(ch));
  if (chars.length !== syms.length || chars.some((ch, i) => ch !== syms[i].c)) return { text, fixes: 0 };
  const g = c.getContext('2d', { willReadFrequently: true });
  // only inside words that look like a number (5+ characters, 2+ digits, no plate wording): "COMPRESSOR" stays as read
  const inVal = []; { let k = 0; for (const tok of text.split(/\s+/).filter(Boolean)) { const ok = tok.length >= 5 && (tok.match(/\d/g) || []).length >= 2 && !PLATE_WORD_IN.test(tok); for (let q = 0; q < tok.length; q++) inVal[k++] = ok; } }
  let fixes = 0; const rep = [];
  syms.forEach((sy, i) => {
    if (!/^[8BS5]$/.test(sy.c) || !sy.bb || !inVal[i]) return;
    const n = loopsIn(g, sy.bb, c.width, c.height); sy.loops = n;
    if (n === 0 && /[8B]/.test(sy.c)) { rep[i] = 'S'; fixes++; }
    else if (n === 2 && /[S5]/.test(sy.c)) { rep[i] = '8'; fixes++; }
  });
  if (!fixes) return { text, fixes: 0 };
  let k = 0; const t2 = [...text].map(ch => /\s/.test(ch) ? ch : (rep[k++] || ch)).join('');
  return { text: t2, fixes };
}
// Closed loops (holes) in one letter: background areas inside its box that don't reach the box's edge.
// -1 = can't tell: too small, or the letter isn't one solid stroke (dot-matrix print, broken or smudged ink: an 8 made
// of dots has no closed loop), or it is mostly ink (a blurred 8 whose loops have filled in).
function loopsIn(g, bb, W, H) {
  const x0 = Math.max(0, Math.floor(bb.x0) - 1), y0 = Math.max(0, Math.floor(bb.y0) - 1), x1 = Math.min(W, Math.ceil(bb.x1) + 1), y1 = Math.min(H, Math.ceil(bb.y1) + 1);
  const w = x1 - x0, h = y1 - y0; if (w < 8 || h < 16) return -1;
  const p = g.getImageData(x0, y0, w, h).data, n = w * h, v = new Uint8Array(n), hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < n; i += 4, j++) { v[j] = p[i]; hist[p[i]]++; }
  const t = otsu(hist, n), bgd = new Uint8Array(n), st = [];
  // the ink: one main stroke (pieces of a neighbouring letter at the box edge aside), not too dense
  { const seen = new Uint8Array(n); let ink = 0; const parts = [];
    for (let j0 = 0; j0 < n; j0++) {
      if (seen[j0] || v[j0] > t) continue;
      let a = 0, edge = false; st.push(j0);
      while (st.length) { const j = st.pop(); if (seen[j] || v[j] > t) continue; seen[j] = 1; a++; const x = j % w, y = (j - x) / w; if (!x || !y || x === w - 1 || y === h - 1) edge = true;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if ((dx || dy) && xx >= 0 && yy >= 0 && xx < w && yy < h) st.push(yy * w + xx); } }
      ink += a; parts.push({ a, edge });
    }
    parts.sort((p1, p2) => p2.a - p1.a);
    if (!parts.length || ink > n * 0.62) return -1;
    if (parts.slice(1).some(q => q.a >= parts[0].a * 0.08 && !(q.edge && q.a < parts[0].a * 0.3))) return -1; }
  // background reachable from the box edge
  for (let x = 0; x < w; x++) { st.push(x, (h - 1) * w + x); } for (let y = 0; y < h; y++) { st.push(y * w, y * w + w - 1); }
  while (st.length) { const j = st.pop(); if (bgd[j] || v[j] <= t) continue; bgd[j] = 1; const x = j % w; if (x > 0) st.push(j - 1); if (x < w - 1) st.push(j + 1); if (j >= w) st.push(j - w); if (j < n - w) st.push(j + w); }
  // what background is left: the loops (a speck of a few pixels doesn't count)
  let loops = 0; const min = Math.max(4, n * 0.012);
  for (let j0 = 0; j0 < n; j0++) {
    if (bgd[j0] || v[j0] <= t) continue;
    let a = 0; st.push(j0);
    while (st.length) { const j = st.pop(); if (bgd[j] || v[j] <= t) continue; bgd[j] = 1; a++; const x = j % w; if (x > 0) st.push(j - 1); if (x < w - 1) st.push(j + 1); if (j >= w) st.push(j - w); if (j < n - w) st.push(j + w); }
    if (a >= min) loops++;
  }
  return loops;
}
// the photo box around a level-turned line (for the outline on the photo)
function lineBoxOf(L) {
  const t = L.ang * Math.PI / 180, co = Math.cos(t), si = Math.sin(t), hl = (L.len + L.h) / 2, hv = L.h * 0.7;
  const pts = [[-hl, -hv], [hl, -hv], [-hl, hv], [hl, hv]].map(([u, v]) => [L.cx + u * co - v * si, L.cy + u * si + v * co]);
  return { x0: Math.max(0, Math.min(...pts.map(q => q[0]))), y0: Math.max(0, Math.min(...pts.map(q => q[1]))), x1: Math.min(ds.canvas.width, Math.max(...pts.map(q => q[0]))), y1: Math.min(ds.canvas.height, Math.max(...pts.map(q => q[1]))) };
}
function lineCloseUp(L) {
  const c = cropLine(ds.canvas, L, 56, 0, false);
  return { url: c.toDataURL('image/jpeg', 0.9), aspect: c.width / c.height, textShare: 0.5 };
}
// How a line in the box (or under the finger) runs. Null when it is level (±2°): the plain box reads are used then.
function tiltedSpot(bb, tap) {
  const cx = tap ? tap[0] : (bb.x0 + bb.x1) / 2, cy = tap ? tap[1] : (bb.y0 + bb.y1) / 2;
  // around a tap: a window about as wide as the screen shows; around a drawn box: the box and a margin
  let R;
  if (tap) { const vw = zv ? zv.sc.clientWidth / zv.z : 600, hw = Math.max(60, vw * 0.45); R = { x0: cx - hw, x1: cx + hw, y0: cy - hw * 0.5, y1: cy + hw * 0.5 }; }
  else { const mw = (bb.x1 - bb.x0) * 0.15, mh = (bb.y1 - bb.y0) * 0.15; R = { x0: bb.x0 - mw, x1: bb.x1 + mw, y0: bb.y0 - mh, y1: bb.y1 + mh }; }
  R = { x0: Math.max(0, R.x0), y0: Math.max(0, R.y0), x1: Math.min(ds.canvas.width, R.x1), y1: Math.min(ds.canvas.height, R.y1) };
  const ll = localLines(ds.canvas, R, cx, cy, tap ? null : bb);
  if (!ll || ll.ratio < 1.4 || !ll.lines.length) return null;
  // a drawn box: only lines whose middle is inside it
  if (!tap) ll.lines = ll.lines.filter(l => l.cx > bb.x0 && l.cx < bb.x1 && l.cy > bb.y0 - l.h && l.cy < bb.y1 + l.h);
  // (a drawn box: read along the lines from 2° off level. A tap: up to ~5° the plain reads of the line the scan's
  // words give, which try ±3° themselves, come first — steadier on busy photos — and the letters' own line is the fallback)
  ll.tilted = Math.abs(ll.ang) >= (tap ? 5 : 2);
  // (a tap that isn't on or right next to any line of letters found here: the plain reads only)
  if (tap && ll.lines.length && ll.lines[0].d > 1.5) return null;
  return ll.lines.length ? ll : null;
}
// Focused reads of a tilted line, then the same angle search a level line gets from its ±2–4° tilts.
const TILT_POINT_JOBS = [[56, 0, false], [80, 0, false], [110, 0, false], [72, 0, true], [80, -2, false], [80, 2, false]];
const MORE_POINT_JOBS = [[48, 0, false], [64, 0, true], [96, 0, true], [140, 0, false], [80, -4, false], [80, 4, false]];
// A box drawn by hand is loose and may take in part of the next line. Read the box as a block first, then keep
// the one line in it that holds the best-looking number (what the scan already read there counts too).
async function lineInBox(w, kind, bb) {
  const inside = (ds.words || []).filter(x => { const cx = (x.bb.x0 + x.bb.x1) / 2, cy = (x.bb.y0 + x.bb.y1) / 2; return cx > bb.x0 && cx < bb.x1 && cy > bb.y0 && cy < bb.y1 && x.bb.y1 - x.bb.y0 < (bb.y1 - bb.y0) * 1.1; });
  const hs = inside.map(x => x.bb.y1 - x.bb.y0).sort((a, b) => a - b);
  const th = hs.length ? hs[hs.length >> 1] : Math.min(bb.y1 - bb.y0, (bb.x1 - bb.x0) / 6);
  // block read of the whole box at ~48 px letters
  const s = Math.min(6, Math.max(0.25, 48 / Math.max(6, th))), x0 = bb.x0, y0 = bb.y0;
  const c = document.createElement('canvas'); c.width = Math.max(8, Math.round((bb.x1 - bb.x0) * s)); c.height = Math.max(8, Math.round((bb.y1 - bb.y0) * s));
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(ds.canvas, bb.x0, bb.y0, bb.x1 - bb.x0, bb.y1 - bb.y0, 0, 0, c.width, c.height);
  const r = (await rec(w, c, { tessedit_pageseg_mode: '6', tessedit_char_whitelist: SPOT_LIST + './# ' }, { text: true, blocks: true })).data;
  const lines = [];
  for (const b of r.blocks || []) for (const pp of b.paragraphs || []) for (const l of pp.lines || []) {
    const q = l.bbox; lines.push({ text: (l.text || '').toUpperCase().trim(), conf: l.confidence, bb: { x0: q.x0 / s + x0, y0: q.y0 / s + y0, x1: q.x1 / s + x0, y1: q.y1 / s + y0 } });
  }
  // lines from the scan's own word boxes too
  const byLine = [];
  for (const x of inside.sort((a, b) => a.bb.y0 - b.bb.y0)) {
    const cy = (x.bb.y0 + x.bb.y1) / 2, L = byLine.find(o => Math.abs(o.cy - cy) < th * 0.6);
    if (L) { L.t.push(x); } else byLine.push({ cy, t: [x] });
  }
  for (const L of byLine) { const t = L.t.sort((a, b) => a.bb.x0 - b.bb.x0); lines.push({ text: t.map(x => x.t).join(' '), conf: 50, bb: { x0: Math.min(...t.map(x => x.bb.x0)), x1: Math.max(...t.map(x => x.bb.x1)), y0: Math.min(...t.map(x => x.bb.y0)), y1: Math.max(...t.map(x => x.bb.y1)) } }); }
  let best = null;
  for (const L of lines) {
    const v = valuesIn(L.text, kind, spotBrand(kind), ds.plateDate)[0]; if (!v) continue;
    const sc = v.sc + Math.min(v.v.length, 14) / 10;
    if (!best || sc > best.sc) best = { sc, L, v };
  }
  if (!best) return { box: bb, reads: [] };
  const lb = best.L.bb, lh = lb.y1 - lb.y0;
  // keep the person's left and right ends (they may have cut off a label on purpose), the line's top and bottom
  const box = { x0: Math.max(bb.x0, lb.x0 - lh * 0.3), x1: Math.min(bb.x1, lb.x1 + lh * 0.3), y0: Math.max(bb.y0, lb.y0 - lh * 0.12), y1: Math.min(bb.y1, lb.y1 + lh * 0.12) };
  const reads = lines.map(L => valuesIn(L.text, kind, spotBrand(kind), ds.plateDate)[0]).filter(Boolean).filter(v => v.sc >= 10 || v === best.v).map(v => ({ v: v.raw, w: 0.6, src: 'block' }));
  return { box: box.x1 - box.x0 > 4 && box.y1 - box.y0 > 4 ? box : bb, reads };
}
async function runPoint(kind, bb, tap) {
  if (!zv || !kind) return;
  if (!ds.canvas) { sheet('<p class="zv-msg">This photo can’t be read again here — scan it again first.</p>'); return; }
  if (ds.busy) { sheet('<p class="zv-msg">Wait for the scan to finish, then try again.</p>'); return; }
  const my = ++pointSeq; zv.reading = true;
  if (self.__hvacDbg) self.__zvLines = [];
  const live = () => { if (!zv || my !== pointSeq) throw STALE; };
  sheet(`<p class="zv-msg" role="status">Reading the ${kind}…</p>`);
  try {
    const w = await getWorker();
    // Earlier points at the same spot count too (weaker), so tapping again settles on one answer instead of flipping.
    const overlap = (p, q) => Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0)) * Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0)) > 0.3 * Math.min((p.x1 - p.x0) * (p.y1 - p.y0), (q.x1 - q.x0) * (q.y1 - q.y0));
    const hist = ((zv.hist ||= {})[kind] ||= []);
    const earlier = () => hist.filter(h => overlap(h.bb, box)).flatMap(h => h.reads.map(r => ({ ...r, w: (r.w || 1) * 0.6, src: 'earlier point' })));
    let res, box = bb, rs;
    // The text there runs at an angle (a tilted plate, or one photographed from the side): read along the line itself.
    // A tap on a number an earlier point here already read in a known format: the same line again (so tapping twice
    // gives the same answer). After a read that fit nothing, a tap there picks its line afresh.
    const same = tap && hist.filter(h => h.fit && h.tap && Math.hypot(h.tap[0] - tap[0], h.tap[1] - tap[1]) < (h.bb.y1 - h.bb.y0) * 0.8 && tap[0] > h.bb.x0 && tap[0] < h.bb.x1).pop();
    if (same && !same.line) { bb = same.bb; box = bb; }
    const ll = same ? (same.line ? { lines: [same.line], tilted: true } : null) : tiltedSpot(bb, tap);
    let line = null;
    // read along the lines the letters themselves form: the line under the finger, or — in a drawn box — whichever
    // of its lines holds the best-looking number
    let blockReads = [];
    const byLetters = async () => {
      let best = null;
      // (a tap: the two nearest lines, and two more only when neither holds anything like a number — a tap on the
      // label of a value printed under it)
      for (const [i, L] of ll.lines.slice(0, 4).entries()) {
        if (tap && i >= 2 && best && best.sc >= 0) break;
        const [r] = await readLine(w, L, [[56, 0, false]], live);
        const v = valuesIn(r.text, kind, spotBrand(kind), ds.plateDate)[0], sc = v ? v.sc + Math.min(v.v.length, 14) / 10 : -1;
        if (self.__hvacDbg) (self.__zvLines ||= []).push([i, Math.round(L.d * 100) / 100, Math.round(L.cy), r.text, +sc.toFixed(1)]);
        if (!best || sc > best.sc) best = { sc, L, r };
      }
      line = best.L; box = lineBoxOf(line); showSel(box);
      rs = [best.r, ...await readLine(w, line, TILT_POINT_JOBS.slice(1), live)];
      res = pickFromSpot(kind, rs, box, earlier(), lineCloseUp(line));
    };
    if (ll && ll.tilted) await byLetters();
    else {
      const ln = await lineInBox(w, kind, bb); live();
      box = ln.box; showSel(box);
      rs = await readSpot(w, ds.canvas, box, { jobs: POINT_JOBS, live, holes: true });
      blockReads = ln.reads;
      res = pickFromSpot(kind, rs, box, [...blockReads, ...earlier()]);
      // nothing that fits from the word boxes the scan left (they can span two lines): the letters' own line
      // (judged on this point's own reads — earlier points at the spot mustn't stop it, or a second tap reads less)
      const rank = r => ({ ok: 3, check: 2, guess: 1 })[r.level] || 0;
      if (ll && rank(pickFromSpot(kind, rs, box, blockReads)) < 2) { const keep = { res, rs, box }; await byLetters(); if (rank(res) <= rank(keep.res) || !res.v) { ({ res, rs, box } = keep); line = null; showSel(box); } else blockReads = []; }
    }
    // Not settled yet: more sizes, black-and-white copies and wider tilts, all voted together.
    if (res.level !== 'ok') {
      sheet(`<p class="zv-msg" role="status">Reading the ${kind} again, more carefully…</p>`);
      rs = rs.concat(line ? await readLine(w, line, MORE_POINT_JOBS, live) : await readSpot(w, ds.canvas, box, { jobs: MORE_POINT_JOBS, live, holes: true }));
      res = pickFromSpot(kind, rs, box, [...blockReads, ...earlier()], line ? lineCloseUp(line) : null);
    }
    // Still nothing that fits: maybe the line is tilted and the box hid it — try the box's line at -20…20°.
    if (!line && (!res.v || res.level === 'guess')) {
      const h0 = (ds.words || []).filter(x => x.bb && x.bb.x0 < bb.x1 && x.bb.x1 > bb.x0 && x.bb.y0 < bb.y1 && x.bb.y1 > bb.y0).map(x => x.bb.y1 - x.bb.y0).sort((p, q) => p - q);
      const h = h0.length ? h0[h0.length >> 1] : Math.min(bb.y1 - bb.y0, (bb.x1 - bb.x0) / 8);
      const L0 = { cx: (bb.x0 + bb.x1) / 2, cy: (bb.y0 + bb.y1) / 2, len: bb.x1 - bb.x0, h, ang: 0 };
      let top = null;
      for (let a = -20; a <= 20; a += 4) {
        if (!a) continue;
        const [r] = await readLine(w, { ...L0, ang: a }, [[64, 0, false]], live);
        const v = valuesIn(r.text, kind, spotBrand(kind), ds.plateDate)[0], sc = v ? v.sc + (r.conf || 0) / 100 : -1;
        if (v && (!top || sc > top.sc)) top = { sc, a, r };
      }
      if (top && top.sc >= 10) {
        line = { ...L0, ang: top.a }; box = lineBoxOf(line); showSel(box);
        const more = await readLine(w, line, [[80, 0, false], [56, 0, false], [80, -2, false], [80, 2, false], [72, 0, true]], live);
        const r2 = pickFromSpot(kind, [top.r, ...more], box, earlier(), lineCloseUp(line));
        // (only when the plain reads found nothing in a known format — a format-fitting read at a steep angle can be
        // the wrong line)
        if (r2.v && (!res.v || (!(res.fit > 0) && (r2.fit > 0 || res.level === 'guess')))) res = r2;
      }
    }
    live();
    bb = box;
    // fix-it feedback: the person's learned look-alike swaps, for a point read that isn't sure ("check" at most)
    if (res.v && res.level !== 'ok') {
      const hit = learnedSwap(kind, res, spotBrand(kind), ds.plateDate);
      if (hit) res = { ...res, v: hit.v, fixedFrom: res.fixedFrom || res.v, fit: hit.fit, learned: hit, learnedFrom: res.v, level: res.level === 'check' || res.exact >= 1 ? 'check' : 'guess', alts: [res.v, ...res.alts.filter(a => a !== hit.v && a !== res.v)] };
    }
    zv.res = { kind, bb, tap: !!tap, ...res };
    if (self.__hvacDbg) self.__zvLast = { level: res.level, v: res.v, fixedFrom: res.fixedFrom, alts: res.alts, texts: res.texts, reads: res.reads.map(r => [r.v, +(r.w || 0).toFixed(2), r.src]), tilted: !!line, brand: ds.brand, crop: res.crop && res.crop.url, syms: (rs || []).map(r => (r.syms || []).map(x => x.c + Math.round(x.conf) + (x.loops != null ? "/" + x.loops : "")).join(" ")) };
    if (res.v) hist.push({ bb: box, reads: res.reads.filter(r => r.src === 'spot'), tap, line, fit: res.level === 'ok' || res.level === 'check' });
    if (!res.v) {
      sheet(`<p class="zv-msg"><b>Couldn’t read a number there.</b> Zoom in more and drag a box around just the ${kind} number.</p><div class="zv-row"><button class="zv-b" data-zv="again">Try again</button></div>`);
    } else {
      const note = res.level === 'ok' ? '' : res.level === 'check' ? `<p class="zv-msg"><b>Not sure of this read</b> — check it against the close-up before you use it.</p>`
        : `<p class="zv-msg"><b>Couldn’t read it clearly</b> — ${res.fit > 0 ? 'this is the closest number in a known format' : `it doesn’t fit a known ${kind} format`}. Check every character against the close-up, or zoom in and point again.</p>`;
      sheet(`<div class="zv-res"><img class="zv-res-img" src="${esc(res.crop.url)}" alt="Close-up of the spot you picked">
        <label class="zv-res-l">${kind === 'model' ? 'Model' : 'Serial'} read here<input id="zv-val" value="${esc(res.v)}" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
        ${note}${res.learned ? `<p class="zv-msg">Read as ${esc(res.learnedFrom)} — changed to fit your earlier fixes (${esc(res.learned.swaps.map(s => s.from + ' vs ' + s.to).join(', '))}).</p>` : res.fixedFrom ? `<p class="zv-msg">Read as ${esc(res.fixedFrom)} — corrected to fit a known ${kind} format.</p>` : ''}
        <div class="zv-row"><button class="zv-b zv-use" data-zv="use">Use this ${kind}</button><button class="zv-b" data-zv="again">Try again</button></div>
        ${res.alts.length ? `<div class="zv-alts"><span class="zv-msg">Other reads (tap to put in the box):</span>${res.alts.slice(0, 3).map(a => `<button class="zv-b zv-alt" data-zv-alt="${esc(a)}">${esc(a)}</button>`).join('')}</div>` : ''}</div>`);
      keepSelVisible();
    }
  } catch (e) {
    if (e === STALE) return;
    if (zv && my === pointSeq) sheet(`<p class="zv-msg">The reader couldn’t run (${esc(String(e && e.message || e).slice(0, 80))}). Type the number in instead.</p>`);
  } finally { if (zv && my === pointSeq) zv.reading = false; }
}
// Put a value the person confirmed into its field, with its close-up.
function setField(kind, v, box, crop, how, extra) {
  v = HVACDecoder.clean(v).slice(0, 30); if (!v) return;
  (ds.userFixes ||= []).push({ field: kind, how, from: ds[kind] || '', to: v, box: box ? roundBox(box) : null, time: new Date().toISOString(), ...(extra || {}) });
  ds[kind] = v; if (shareScan) shareScan.touched = true; if (ds.alt) delete ds.alt[kind]; if (ds.unsure) delete ds.unsure[kind]; if (ds.guess) delete ds.guess[kind];
  if (box && crop) { ds.boxes[kind] = box; ds.crops[kind] = crop; }
  ds.status = `${kind === 'model' ? 'Model' : 'Serial'} set to ${v} from ${how === 'point' ? 'the spot you pointed to' : 'the re-check'}. ` + String(ds.status || '').replace(/^(Model|Serial) set to .*?(re-check|pointed to)\. /, '');
  draw();
}
const roundBox = b => b && { x0: Math.round(b.x0), y0: Math.round(b.y0), x1: Math.round(b.x1), y1: Math.round(b.y1) };
document.addEventListener('click', e => {
  const alt = e.target.closest('[data-zv-alt]');
  if (alt && zv) { const i = zv.o.querySelector('#zv-val'); if (i) i.value = alt.dataset.zvAlt; return; }
  const b = e.target.closest('[data-zv]'); if (!b || !zv) return;
  const a = b.dataset.zv;
  if (a === 'close') closeZoom(); else if (a === 'in') setZoom(zv.z * 1.4); else if (a === 'out') setZoom(zv.z / 1.4); else if (a === 'fit') setZoom(fitZ());
  else if (a === 'pt-model' || a === 'pt-serial') { const k = a.slice(3); setPoint(zv.point === k ? null : k); }
  else if (a === 'again') { pointSeq++; zv.reading = false; showSel(null); sheet(''); }
  else if (a === 'use') {
    const r = zv.res, i = zv.o.querySelector('#zv-val'); if (!r) return;
    const v = i ? i.value : r.v, same = HVACDecoder.clean(v) === r.v;
    setField(r.kind, v, same ? r.box : r.bb, same ? r.crop : cropURL(ds.canvas, r.bb), 'point', { read: r.v, alts: r.alts, reads: r.texts, level: r.level });
    // fix-it feedback: this point read is now what the field was "read" as; an edit in the sheet before Use is a fix of it
    (ds.readOf ||= {})[r.kind] = { read: r.v, raw: r.fixedFrom ? HVACDecoder.clean(r.fixedFrom) : '', level: r.level, conf: r.exact || 0, how: r.tap ? 'tap' : 'box', brand: spotBrand(r.kind),
      learnedSwaps: r.learned && r.learnedFrom && r.learnedFrom.length === r.v.length ? r.learned.swaps : null, touched: !same };
    if (!same) learnCommit(r.kind);
    // a point read that wasn't sure stays marked for checking until it is edited (typing a different value counts)
    if (same && r.level && r.level !== 'ok') { (ds.unsure ||= {})[r.kind] = 'check'; draw(); }
    closeZoom();
  }
  else if (ds.boxes[a]) zoomTo(ds.boxes[a]);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && zv) { if (zv.point) setPoint(null); else closeZoom(); } });

// ---------- scan progress ----------
const STEP_LABEL = ['', 'reading the whole photo', 'reading the plate close up', 'checking the model and serial'];
function progText() {
  if (ds.loading) return `Step 1 of 3 · loading the reader${ds.pct ? ' ' + ds.pct + '%' : ''}${ds.firstLoad ? ' (first scan only)' : ''}`;
  return `Step ${ds.step} of 3 · ${STEP_LABEL[ds.step]} ${ds.pct || 0}%`;
}
let progT = 0;
function showProgress(status, p) {
  // the reader reports progress many times a second; the page is only updated every 150 ms
  const now = performance.now(); if (p > 0 && p < 1 && now - progT < 150 && status === 'recognizing text') return; progT = now;
  ds.loading = status !== 'recognizing text';
  const frac = !ds.loading && ds.step === 3 && ds.sub ? (ds.sub.i + p) / ds.sub.n : p;
  ds.pct = Math.round(frac * 100);
  // never moves backwards (steps can be skipped, and two reads can run at once)
  ds.overall = ds.loading ? Math.max(0.02, ds.overall || 0) : Math.max(ds.overall || 0, Math.min(1, (ds.step - 1 + frac) / 3));
  const el = document.getElementById('ocr-st'); if (el) el.textContent = progText();
  const bar = document.getElementById('ocr-bar'); if (bar) bar.value = ds.overall;
}
function setStep(n, sub) { ds.step = n; ds.sub = sub || null; ds.pct = 0; showProgress('recognizing text', 0); }

// How well a value fits this brand's formats (and, for a serial, the date printed on the plate).
function dateFit(v, brand, pd) {
  if (!pd || !LIB || !v) return 0;
  for (const b of brandPool('serial', brand)) for (const r of b.serial || []) { const x = HVACDecoder.applySerial(r, v); if (x && x.years && x.years.includes(pd.y)) return 6; }
  return 0;
}
// How much ordinary plate wording the reader made out: a sideways or upside-down read finds little of it.
const PLATE_WORDS = /\b(MODEL|MOD|SERIAL|VOLTS?|PHASE|PH|HZ|MINIMUM|CIRCUIT|AMPACITY|MAX|FUSE|BREAKER|REFRIGERANT|CHARGE|RLA|LRA|FLA|FACTORY|DESIGN|PRESSURE|PSIG|MOTOR|COMPRESSOR|FAN|OUTDOOR|AMPS?|HACR|LBS|OZ|USA|INPUT|OUTPUT|GAS|NATURAL|CAPACITY|VOLTAGE|SUPPLY|POWER|BTU|BTUH|GAL|ELECTRIC|ELECTRICAL|FURNACE|HEATER|WATER|INDOOR|UNIT|CERTIFIED|LISTED|MANUFACTURED|DATE|MFR|MFG)\b/g;
const readQuality = t => new Set(String(t || '').toUpperCase().match(PLATE_WORDS) || []).size;
const valueScore = (k, v, brand, pd) => v ? fitsRule(k, v, brand) + (k === 'serial' ? dateFit(v, brand, pd) : 0) : -1;

// ---------- charging info: refrigerant and target subcooling ----------
// Every pass's text is searched and the candidates are voted. A subcooling target looks like "10 °F SC (TXV)"; the
// reader turns the degree sign into a digit or letter ("10 3F SC", "10 7F SC", "100 °F SC", "10 FSC"), so the number
// is the one *before* that, and a candidate scores by how much of the pattern around it was read. Nothing is taken
// from "SCCR", "3.63 kg", amps or other numbers that aren't right before °F SC.
const SC_RE = /(^|[^0-9A-Z.,\/])([0-9][0-9OIL]{0,2}|[IL][0-9O])(?![0-9.,])(\s*)([°º*'"]|[0-9](?=\s*F)|[O](?=\s*F))?(\s*)(F)?(\s*)SC(?![A-Z])/g;
function scCands(text, w, src) {
  const out = [];
  for (const line of String(text || '').toUpperCase().split(/\n+/)) {
    SC_RE.lastIndex = 0;
    let m;
    while ((m = SC_RE.exec(line))) {
      let n = m[2].replace(/O/g, '0').replace(/[IL]/g, '1');
      const deg = m[4] || '', F = !!m[6];
      let sc = 1 + (F ? 2 : 0) + (/[°º*]/.test(deg) ? 1.5 : deg ? 0.7 : 0);
      if (!F && !deg) sc -= 0.8;                       // a bare "12 SC": weak
      // degree sign read as a trailing digit glued to the number ("100 °F", "107F SC")
      if (n.length === 3) { if (+n <= 25) continue; sc -= n.endsWith('0') ? 0.3 : 0.8; n = n.slice(0, 2); }
      const v = +n;
      if (!(v >= 3 && v <= 25)) continue;
      const after = line.slice(m.index + m[0].length, m.index + m[0].length + 30);
      if (/^\W{0,3}(\(?\s*T[XK]V|TXV)/.test(after)) sc += 3;            // (TXV) right after
      else if (/^\s{0,2}[([{]\s*[A-Z0-9]{1,3}\s*[)\]}]?/.test(after)) sc += 1.5;   // "(DV)", "(TN": the TXV in brackets, misread
      if (/OR\s*SEE|CHART|LITERATURE/.test(after)) sc += 1;
      sc += v >= 5 && v <= 20 ? 2 : 0;
      out.push({ v, sc: sc * (w || 1), src });
    }
  }
  return out;
}
const REF_RE = /(?:\b(HFC|HFO|HCFC|R)[\s\-–—:.]{0,4}|(REFRIGERANT|REFRIG\.?)[\s:]{0,3})(4[1IL][0O][A4R]?|4[5S][4A][B8]|32\b|22\b|407C|134A|404A|422D)(?![0-9])/g;
function refCands(text, w, src) {
  const out = [];
  for (const line of String(text || '').toUpperCase().split(/\n+/)) {
    REF_RE.lastIndex = 0; let m;
    while ((m = REF_RE.exec(line))) {
      let t = m[3];
      if (/^4[1IL][0O]/.test(t)) t = '410A'; else if (/^4[5S][4A][B8]$/.test(t)) t = '454B';
      let sc = (m[1] ? 2 : 1) + (m[3] === t ? 1 : 0) + (/REFRIG/.test(line) ? 0.5 : 0) + (m[1] === 'HFC' || m[1] === 'R' ? 0.5 : 0);
      out.push({ v: 'R-' + t, sc: sc * (w || 1), src });
    }
    // a bare 410A / 454B (no prefix read)
    for (const b of line.matchAll(/(?:^|[^0-9A-Z])(410A|454B)(?![0-9A-Z])/g)) out.push({ v: 'R-' + b[1], sc: 0.6 * (w || 1), src });
  }
  return out;
}
// texts: [{ t, w, src }] → best { refrig, scTarget }, with the candidates for the report
function chargeInfo(texts) {
  const vote = list => { const by = new Map(); for (const c of list) by.set(c.v, (by.get(c.v) || 0) + c.sc); return [...by.entries()].sort((a, b) => b[1] - a[1]); };
  const sc = [], rf = [];
  for (const x of texts) { sc.push(...scCands(x.t, x.w, x.src)); rf.push(...refCands(x.t, x.w, x.src)); }
  const sv = vote(sc), rv = vote(rf);
  // one weak read of a bare "N SC" alone isn't enough
  const scTarget = sv[0] && sv[0][1] >= 2.5 ? sv[0][0] : null;
  return { refrig: rv[0] ? rv[0][0] : null, scTarget, scCands: sc, refCands: rf };
}

// ---------- focused reads of one number ----------
// Crop a box from the photo, enlarge it so its letters are about `th` px tall (the reader's sweet spot), tilt it a
// little if asked, and stretch the contrast of just that patch (glare elsewhere on the plate doesn't flatten it).
function otsu(hist, n) {
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * hist[i];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > best) { best = v; thr = i; } }
  return thr;
}
function cropForRead(src, bb, th, angle, bin, clean) {
  const h = Math.max(6, bb.y1 - bb.y0), padX = h * 0.6, padY = h * 0.45;
  const x0 = Math.max(0, bb.x0 - padX), y0 = Math.max(0, bb.y0 - padY), x1 = Math.min(src.width, bb.x1 + padX), y1 = Math.min(src.height, bb.y1 + padY);
  let s = Math.min(8, Math.max(0.25, th / h));
  if ((x1 - x0) * s > 4200) s = 4200 / (x1 - x0);
  const cw = Math.max(8, Math.round((x1 - x0) * s)), ch = Math.max(8, Math.round((y1 - y0) * s));
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch); g.imageSmoothingQuality = 'high';
  if (angle) { g.translate(cw / 2, ch / 2); g.rotate(angle * Math.PI / 180); g.translate(-cw / 2, -ch / 2); }
  g.drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, cw, ch);
  g.setTransform(1, 0, 0, 1, 0, 0);
  const id = g.getImageData(0, 0, cw, ch), p = id.data, hist = new Uint32Array(256), n = cw * ch;
  for (let i = 0; i < p.length; i += 4) { const v = (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10 | 0; p[i] = v; hist[v]++; }
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 254 && (acc += hist[lo]) < n * 0.02; lo++);
  acc = 0; for (; hi > lo + 1 && (acc += hist[hi]) < n * 0.02; hi--);
  const k = 255 / Math.max(1, hi - lo), h2 = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, (p[i] - lo) * k)) | 0; p[i] = v; h2[v]++; }
  const t = bin ? otsu(h2, n) : -1;
  for (let i = 0; i < p.length; i += 4) { const v = t >= 0 ? (p[i] > t ? 255 : 0) : p[i]; p[i] = p[i + 1] = p[i + 2] = v; }
  // "clean": paint the margin above and below the line with the plate's own background, so slivers of the lines
  // above and below can't turn into extra characters (an "A" between K and 4)
  if (clean && !angle) {
    let acc2 = 0, bg = 255; for (let v = 0; v < 256; v++) { acc2 += (t >= 0 ? 0 : h2[v]); if (acc2 >= n / 2) { bg = v; break; } }
    if (t >= 0) { let dark = 0; for (let i = 0; i < p.length; i += 4) if (!p[i]) dark++; bg = dark > n / 2 ? 0 : 255; }
    const top = Math.max(0, Math.round((bb.y0 - h * 0.12 - y0) * s)), bot = Math.min(ch, Math.round((bb.y1 + h * 0.12 - y0) * s));
    for (let y = 0; y < ch; y++) if (y < top || y >= bot) for (let x = 0, i = y * cw * 4; x < cw; x++, i += 4) p[i] = p[i + 1] = p[i + 2] = bg;
  }
  g.putImageData(id, 0, 0);
  return { c, s, x0, y0 };
}
// Fit a box's top and bottom to the ink of its line: word boxes from big or single-line reads are often a little
// high or low (or take in a sliver of the next line), and the close reads are sensitive to that. The band of rows
// with ink that holds the box's middle row is kept; the ends of the box are left alone.
function tightenBox(src, bb) {
  const h = bb.y1 - bb.y0; if (!(h > 6)) return bb;
  const x0 = Math.max(0, Math.round(bb.x0)), x1 = Math.min(src.width, Math.round(bb.x1));
  const y0 = Math.max(0, Math.round(bb.y0 - h * 0.4)), y1 = Math.min(src.height, Math.round(bb.y1 + h * 0.4));
  const w = x1 - x0, hh = y1 - y0; if (w < 8 || hh < 8) return bb;
  const s = Math.min(1, 400 / w), cw = Math.max(4, Math.round(w * s)), ch = Math.max(4, Math.round(hh * s));
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, x0, y0, w, hh, 0, 0, cw, ch);
  const p = g.getImageData(0, 0, cw, ch).data, hist = new Uint32Array(256), gray = new Uint8Array(cw * ch);
  for (let i = 0, j = 0; i < p.length; i += 4, j++) { const v = (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10 | 0; gray[j] = v; hist[v]++; }
  const t = otsu(hist, cw * ch), rows = new Float32Array(ch);
  for (let y = 0; y < ch; y++) { let n = 0; for (let x = 0; x < cw; x++) if (gray[y * cw + x] <= t) n++; rows[y] = n / cw; }
  const peak = Math.max(...rows);
  if (!(peak > 0.04)) return bb;
  const on = y => rows[y] > Math.max(0.02, peak * 0.12);
  // the band of ink that holds the box's middle row, or failing that the nearest one (a box a little off its line)
  let mid = Math.round(((bb.y0 + bb.y1) / 2 - y0) * s);
  for (let d = 0; d < h * 0.5 * s && !on(mid); d++) { if (mid + d < ch && on(mid + d)) { mid += d; break; } if (mid - d >= 0 && on(mid - d)) { mid -= d; break; } }
  if (!on(mid)) return bb;
  let a = mid, b = mid;
  while (a > 0 && on(a - 1)) a--;
  while (b < ch - 1 && on(b + 1)) b++;
  const ny0 = y0 + a / s, ny1 = y0 + (b + 1) / s;
  // only accept a band of believable height (a merged run of two lines, or a thin rule, keeps the old box)
  return ny1 - ny0 > h * 0.55 && ny1 - ny0 < h * 1.35 ? { ...bb, y0: ny0, y1: ny1 } : bb;
}
// Sizes (letter height, px) × plain / black-and-white for the automatic close reads. Tested across 1600–4032 px
// photos: reads at 56–110 px tall letters agree far more often than smaller ones.
const CLOSE_JOBS = [[56, 0, false], [72, 0, false], [110, 0, false], [64, 0, true]];
// how much one read counts, from the reader's own confidence (0–100)
const confW = c => Math.max(0.3, Math.min(1.2, (c || 0) / 75));
const SPOT_LIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
// Read one box several ways (sizes × small tilts × plain/black-and-white). Word boxes of the untilted reads are
// mapped back onto the photo so close-ups can be cut from them.
async function readSpot(w, src, bb, { heights = [56], angles = [0], bin = [false], jobs = null, live, onStep, clean = false, holes = false } = {}) {
  const out = [];
  if (!jobs) { jobs = []; for (const th of heights) for (const a of angles) for (const b of bin) jobs.push([th, a, b]); }
  for (let ji = 0; ji < jobs.length; ji++) {
    const [th, a, b] = jobs[ji];
    onStep && onStep(ji, jobs.length);
    const { c, s, x0, y0 } = cropForRead(src, bb, th, a, b, clean);
    const r = (await rec(w, c, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: SPOT_LIST }, { text: true, blocks: true })).data;
    live && live();
    const words = [], syms = [];
    for (const bl of r.blocks || []) for (const pp of bl.paragraphs || []) for (const l of pp.lines || []) for (const ww of l.words || []) for (const sy of ww.symbols || []) syms.push({ c: String(sy.text || '').toUpperCase(), conf: sy.confidence || 0, bb: sy.bbox });
    if (!a) for (const bl of r.blocks || []) for (const pp of bl.paragraphs || []) for (const l of pp.lines || []) for (const ww of l.words || []) {
      const q = ww.bbox, wb = { x0: q.x0 / s + x0, y0: q.y0 / s + y0, x1: q.x1 / s + x0, y1: q.y1 / s + y0 };
      // a word box that also takes in a neighboring line would make a tall, blurry close-up: skip it
      if (wb.y1 - wb.y0 <= (bb.y1 - bb.y0) * 1.3) words.push({ t: (ww.text || '').toUpperCase(), n: normT(ww.text), bb: wb });
    }
    // the reader's overall confidence often comes back 0 for a clean single line: use its letters' average then
    const sconf = syms.length ? syms.reduce((t, x) => t + x.conf, 0) / syms.length : 0;
    const text = (r.text || '').toUpperCase().trim(), hc = holes ? holeCheck(c, text, syms) : { text, fixes: 0 };
    out.push({ text: hc.text, conf: Math.round(r.confidence || sconf || 0), words, syms, th, angle: a, bw: b, holeFix: hc.fixes, raw: hc.fixes ? text : undefined });
  }
  return out;
}
// One character too many (the reader saw "K4" as "KA4"): if the read fits no format but does with one character left
// out, leave out the character the reader itself was least sure of. Changes top in place.
function dropExtra(k, top, r, brand, pd) {
  if (!r.syms || valueScore(k, top.v, brand, pd) > 0) return;
  const all = r.syms.map(x => x.c).join(''), off = all.indexOf(top.raw);
  if (off < 0 || r.syms.length !== all.length) return;
  let best = null;
  for (let i = 0; i < top.raw.length; i++) {
    const v = top.raw.slice(0, i) + top.raw.slice(i + 1), cf = r.syms[off + i].conf;
    if (valueScore(k, v, brand, pd) > 0 && (!best || cf < best.cf)) best = { v, cf, c: top.raw[i] };
  }
  if (best) { top.dropped = `${best.c}@${best.cf.toFixed(0)} from ${top.raw}`; top.raw = top.v = best.v; }
}
// The likely model / serial values in a line of read text, best first. Label words are skipped, pieces the reader
// split apart ("22171 K1ABF") are tried joined, and reading stops at the next field (VOLTS, PH, HZ…).
const STOP_WORD = /^(V[O0]LTS?|V[O0]LTAGE|PH|PHASE|HZ|AMPS?|MFR|MFG|DATE|RLA|FLA|LRA)$/;
// A value printed straight after its label with no space ("Model No:XY250Q7Z", "SERIAL NO.AB1234567", "N°…") is read
// as one word: "NOXY250Q7Z", or "1N0XY250Q7Z" with the last letter of "Model". The part after the label, if any.
// (also the "O" / "0" a colon or the end of "NO" leaves in front of a tilted value — only when the rest fits a
// format the library is sure of)
// The reader may also turn the end of "Model" into junk ("J1N…"), so up to two characters may come before the N.
const GLUED1 = /^[O0](?=[A-Z0-9]{6,}$)/;
const unglue = v => { v = String(v || ''); const out = []; for (let k = 1; k <= 4 && v.length - k >= 5; k++) if (/^.{0,2}N[O0Q]?$|^#$/.test(v.slice(0, k))) out.push(v.slice(k)); return out; };
function valuesIn(text, kind, brand, pd) {
  let T = String(text || '').toUpperCase();
  // a model's revision suffix after a dash ("EL296UH090XV48C-06", read as "… — 06") belongs to the model
  if (kind === 'model') T = T.replace(/([A-Z0-9]{5,})\s*[-–—~]\s*([0-9]{1,2}[A-Z]?|[A-Z][0-9])(?![A-Z0-9])/g, '$1$2');
  let toks = T.split(/\s+/).map(normT).filter(Boolean);
  // drop everything up to the last label word; trim a label glued to the value ("SERIALNO22171K1ABF")
  let start = 0;
  // (a label with the value glued on, "SERIALNOFD…", is the value's own word: kept, with the label cut off below)
  const cutLabel = t => t.replace(/^(M[O0]DE[L1I]|[S5]E?R[I1L]?A[L1I])(N[O0]|NUMBER)?|^(M[O0]D|SER)N[O0]/, '');
  toks.forEach((t, i) => { if (MODEL_LABEL.test(t) || SERIAL_LABEL.test(t) || /^(N[O0]|NUMBER)$/.test(t)) { const u = cutLabel(t); start = u.length >= 5 && hasDigit(u) ? i : i + 1; } });
  toks = toks.slice(start).map(t => { const u = cutLabel(t); return u.length >= 4 ? u : t; });
  const stop = toks.findIndex(t => STOP_WORD.test(t));
  if (stop >= 0) toks = toks.slice(0, stop);
  const seen = new Map();
  for (let i = 0; i < toks.length && i < 6; i++) {
    let v = '';
    for (let j = i; j < toks.length && j < i + 3; j++) {
      v += toks[j];
      if (v.length < 5 || v.length > 22 || !hasDigit(v) || seen.has(v)) continue;
      const fx = fixConfusions(kind, v, brand, [], pd), f = valueScore(kind, fx.v, brand, pd);
      let c = { v: fx.v, raw: v, sc: (f > 0 ? 10 + f : 0) - i * 0.3 - (j - i) * 0.4 + Math.min(v.length, 14) / 40 };
      // the label glued to the front of the value: the rest counts when it fits a format and the whole doesn't — or
      // when the whole only fits after look-alike swaps and the rest fits exactly as read ("0FD…" for ":FD…")
      if (j === i) {
        const us = unglue(v).map(x => [x, false]); if (GLUED1.test(v)) us.push([v.slice(1), true]);
        // (every way of cutting the label off is weighed — "LNO123…" can be cut as "O123…" or "123…": the one that
        // fits as read wins over one that needs swaps, then the one with fewer swaps)
        let bu = null;
        for (const [x, one] of us) {
          const fu = fixConfusions(kind, x, brand, [], pd), su = valueScore(kind, fu.v, brand, pd);
          if (!(su > 0) || (one ? !strongFit(kind, fu.v, brand) : fu.cost > 1.2)) continue;
          if (!(!(f > 0) || (fx.v !== v && fu.v === x))) continue;
          const rk = (fu.v === x ? 2 : 0) - (fu.cost || 0) + (strongFit(kind, fu.v, brand) ? 0.5 : 0);
          if (!bu || rk > bu.rk) bu = { rk, x, fu, su };
        }
        if (bu) c = { v: bu.fu.v, raw: bu.x, sc: 10 + bu.su - i * 0.3 - 0.2 + Math.min(bu.x.length, 14) / 40, unglued: v };
      }
      seen.set(v, c);
    }
  }
  return [...seen.values()].sort((a, b) => b.sc - a.sc);
}
// Pick the value from every read of it. Reads that agree (allowing the usual O/0, A/4, S/5… mix-ups) back each
// other up; a value that fits the brand's format (and, for a serial, the printed date) wins; then each character
// is taken from the majority of the agreeing reads.
// plate wording inside a "number" ("4500 ABOVE" sea level, "SERIE", "VOLTS"): never a model or serial
const PLATE_WORD_IN = /DATE|ABOVE|BELOW|LEVEL|FEET|VOLT|PHASE|AMPS|MODEL|SERIAL|SERIE|NUMBER|CHARGE|INPUT|OUTPUT|PRESS|HERTZ|WATT|LISTED|ONLY|FURNACE|DESIGN|MOTOR|FUSE|BREAKER|CIRCUIT|REFRIG|MINIMUM|MAXIMUM/;
const upcLike = v => /^[0-9OIDSGBZQ]{12,13}$/.test(v) && (v.match(/\d/g) || []).length >= v.length - 2;
const SER_LEN = { rinnai: 10 };
// Trane / American Standard serials since 2010: year, week, day (5 digits), 3 time characters, the assembly line, the
// plant. On the Tyler (F) and Trenton (G) plates the line character (9th) is a digit or C/K/H/G/J/B — never A, S, T,
// L, I, Z, O, D or Q — and the time characters never hold I, O, Q or Z. A read with one of those letters there saw a
// digit ("…C4F" read as "…CAF", made-up): it counts as that digit (an L is left as read: it can as well be a C). The format
// itself allows any letter there, so the look-alike fixes could not tell.
const TRANE_LINE = { A: '4', S: '5', T: '7', I: '1', Z: '2', O: '0', D: '0', Q: '0' }, TRANE_TIME = { I: '1', O: '0', Q: '0', Z: '2' };
function traneSer(v) {
  if (!/^\d{5}[A-Z0-9]{4}[FG]$/.test(v)) return v;
  let s = v.slice(0, 5);
  for (let i = 5; i < 8; i++) s += TRANE_TIME[v[i]] || v[i];
  return s + (TRANE_LINE[v[8]] || v[8]) + v[9];
}
const oneInserted = (a, b) => { if (a.length < b.length) [a, b] = [b, a]; if (a.length !== b.length + 1) return false; for (let i = 0; i < a.length; i++) if (a.slice(0, i) + a.slice(i + 1) === b) return true; return false; };
function chooseValue(kind, reads, brand, pd, avoid) {
  const av = avoid ? canon(HVACDecoder.clean(avoid)) : null;
  const rs = reads.map(r => ({ ...r, v: HVACDecoder.clean(r.v || '') }))
    .filter(r => r.v.length >= 5 && r.v.length <= 22 && hasDigit(r.v) && canon(r.v) !== av && !PLATE_WORD_IN.test(r.v));
  // (a Trane serial read with a letter where only a digit is printed: the read counts as the digit — "sure" still
  // needs two reads that saw the digit itself)
  if (kind === 'serial' && brand === 'trane') for (const r of rs) { const t = traneSer(r.v); if (t !== r.v) { r.traneFrom = r.v; r.v = t; } }
  // A bare 12/13-digit number (a UPC / EAN or order number printed by the sticker's barcode, also with a look-alike
  // letter or two) is never the model when any other model read is there: blower and water-heater stickers print it
  // large and it is read several times, so it out-voted the real model, which then was only offered.
  if (kind === 'model') { const noUpc = rs.filter(r => !upcLike(r.v)); if (noUpc.length && noUpc.length < rs.length) rs.splice(0, rs.length, ...noUpc); }
  if (!rs.length) return null;
  const cands = new Map();
  for (const r of rs) {
    const fx = fixConfusions(kind, r.v, brand, rs.filter(x => x !== r).map(x => x.v), pd);
    if (kind === 'serial' && brand === 'trane') fx.v = traneSer(fx.v);
    for (const v of new Set([r.v, fx.v])) { const o = cands.get(v), cost = v !== r.v ? fx.cost || 0 : 0; if (!o) cands.set(v, { v, from: v !== r.v ? r.v : null, cost }); else o.cost = Math.min(o.cost, cost); }
  }
  const score = c => {
    const cc = canon(c.v);
    c.sup = rs.filter(r => r.v.length === c.v.length && canon(r.v) === cc);
    c.support = c.sup.reduce((s, r) => s + (r.w || 1), 0);
    c.exact = rs.filter(r => r.v === c.v).reduce((s, r) => s + (r.w || 1), 0);
    c.fit = fitsRule(kind, c.v, brand);
    c.stem = kind === 'model' ? knownStem(c.v) : 0;
    c.sc = (c.fit ? 4 + c.fit : 0) + (kind === 'serial' ? dateFit(c.v, brand, pd) : 0) + c.support * 0.8 + c.exact * 0.5 - (c.cost || 0) * 0.6 + (c.stem >= 7 ? 0.9 : 0);
    return c;
  };
  const list = [...cands.values()].map(score).sort((a, b) => b.sc - a.sc);
  // Serial reads one character apart in length (a digit dropped or doubled), both fitting the brand's format: the one
  // with the length the brand always prints wins (Rinnai: 10 characters, also on the older year-month serials whose
  // format allows 8-10).
  if (kind === 'serial' && SER_LEN[brand] && list.length > 1 && list[0].fit && list[0].v.length !== SER_LEN[brand]) {
    // (the shorter reads back it too — they saw the same number with a character missing — but it is never "sure")
    const b0 = list[0], alt = list.find(c => c !== b0 && c.fit && c.v.length === SER_LEN[brand] && oneInserted(c.v, b0.v) && c.support > 0);
    if (alt) { list.splice(list.indexOf(alt), 1); alt.support += b0.support; alt.lenSplit = true; list.unshift(alt); }
  }
  let best = list[0];
  // character vote among the reads that agree with the winner
  if (best.sup.length >= 2) {
    let voted = '';
    for (let i = 0; i < best.v.length; i++) {
      const tally = {};
      for (const r of best.sup) tally[r.v[i]] = (tally[r.v[i]] || 0) + (r.w || 1);
      tally[best.v[i]] = (tally[best.v[i]] || 0) + 0.01;
      voted += Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0];
    }
    if (kind === 'serial' && brand === 'trane') voted = traneSer(voted);
    if (voted !== best.v) {
      const vc = score({ v: voted, from: best.v });
      if (vc.fit >= best.fit && (kind !== 'serial' || dateFit(voted, brand, pd) >= dateFit(best.v, brand, pd))) { list.unshift(vc); best = vc; }
    }
  }
  // The winner fits none of the plate brand's formats (so it would only be offered, the field left blank) while another
  // number read exactly as it stands fits one of that brand's formats the library is reasonably sure of: a different
  // number printed near the label (a listing or part number, a label word glued on) out-voted the real one. The number
  // that fits is taken instead — never "sure" (fitFallback: see the scan's "how sure" step).
  let fitFallback = false;
  if (brand && !(best.fit > 0)) {
    // (not when the winner was read the same way by three or more different reads: the scan fills such a number in as
    // a format the library doesn't know yet)
    // (nor when the scan fills the winner in anyway: a model read by two different reads with strong backing, or one that
    // starts with a known model stem)
    const bSrc = new Set(rs.filter(r => r.v === best.v).map(r => r.src)).size;
    const fb = bSrc < 3 && !(kind === 'model' && ((bSrc >= 2 && best.support >= 4) || knownStem(best.v) >= 7)) &&
      list.filter(c => c !== best && c.fit > 0 && c.exact >= 1 && !c.from && strongFit(kind, c.v, brand)).sort((a, b) => b.sc - a.sc)[0];
    if (fb) { list.splice(list.indexOf(fb), 1); list.unshift(fb); best = fb; fitFallback = true; }
  }
  // alternatives: other values worth offering — when the winner fits a known format, only others that also fit
  const alts = [];
  for (const c of list) if (c.v !== best.v && !alts.includes(c.v) && alts.length < 4 && (!best.fit || c.fit)) alts.push(c.v);
  const exactRead = rs.some(r => r.v === best.v);
  // the most-backed raw read, for the "corrected from …" note
  const rawTop = !exactRead ? (best.sup.slice().sort((a, b) => (b.w || 1) - (a.w || 1))[0] || {}).v || best.from : null;
  return { v: best.v, alts, fixedFrom: exactRead ? null : rawTop, fit: best.fit, support: best.support, swaps: exactRead ? 0 : editDist(best.v, rawTop || best.v), ...(best.lenSplit ? { lenSplit: true } : {}), ...(fitFallback ? { fitFallback: true } : {}) };
}

// The printed date: dates read more than once and from the date area itself count most; one that agrees with the
// date coded in the serial (same year, month within one) breaks ties between misreads like 6 vs 8.
function pickDate(cands, ser) {
  if (!cands.length) return null;
  const sMonth = ser && (ser.month || (ser.week ? Math.min(12, Math.floor((ser.week - 1) / 4.35) + 1) : 0));
  const by = new Map();
  for (const c of cands) { const k = c.y * 100 + c.mo; const o = by.get(k) || { mo: c.mo, y: c.y, sc: 0, loose: true }; o.sc += c.pri; o.loose = o.loose && c.pri < 2; by.set(k, o); }
  for (const o of by.values()) if (ser && ser.years && ser.years.includes(o.y)) o.sc += 1 + (sMonth && Math.abs(sMonth - o.mo) <= 1 ? 2.5 : 0) + (sMonth === o.mo ? 0.5 : 0);
  const best = [...by.values()].sort((a, b) => b.sc - a.sc)[0];
  return { mo: best.mo, y: best.y, loose: best.loose };
}
// A big read (whole photo, plate close-up) asks the reader for its plain tab-separated word list instead of the full
// block tree (which carries every letter and its alternatives): far less to hand back to the page. The tree the rest
// of the code walks (blocks → paragraphs → lines → words, with boxes) is rebuilt from it.
function treeFromTSV(tsv) {
  const lines = [], byKey = new Map();
  for (const row of String(tsv || '').split('\n')) {
    const c = row.split('\t'); if (c.length < 12) continue;
    const lv = +c[0]; if (lv !== 4 && lv !== 5) continue;
    const key = c[2] + '.' + c[3] + '.' + c[4], x = +c[6], y = +c[7], bbox = { x0: x, y0: y, x1: x + +c[8], y1: y + +c[9] };
    if (lv === 4) { const l = { text: '', bbox, words: [] }; byKey.set(key, l); lines.push(l); }
    else { const l = byKey.get(key); const t = c.slice(11).join('\t'); if (l && t.trim()) l.words.push({ text: t, bbox, confidence: +c[10] }); }
  }
  for (const l of lines) l.text = l.words.map(w => w.text).join(' ') + '\n';
  return [{ paragraphs: [{ lines: lines.filter(l => l.words.length) }] }];
}
async function bigRead(w, img, opts) {
  const r = await rec(w, img, opts, { text: true, tsv: true });
  if (r.data.tsv == null) return r;      // (older reader: fall back to whatever came back)
  return { data: { text: r.data.text || '', blocks: treeFromTSV(r.data.tsv) } };
}
// A month/year printed on the plate agrees with the date coded in the serial (same year, month within one).
function dateAgrees(pd, ser) {
  if (!pd || !ser || !ser.years || !ser.years.includes(pd.y)) return false;
  const sMonth = ser.month || (ser.week ? Math.min(12, Math.floor((ser.week - 1) / 4.35) + 1) : 0);
  return !sMonth || Math.abs(sMonth - pd.mo) <= 1;
}
// The scan reads only as much as it needs, cheapest first:
//   1. the whole photo (small copy) → where the labels are, and a first read of everything;
//   2. if both labels were found: the model line, the serial line and the date area, enlarged (two at a time on
//      phones with a second reader). When two different reads agree exactly on numbers that fit the brand's formats
//      (and the serial agrees with the printed date) the result is shown right away;
//   3. otherwise the plate close-up, the lines again from its labels, and each number cut tight and read at up to
//      four sizes — stopping a number as soon as two of those close reads agree;
//   4. the subcooling target and a second date read (only when needed) finish in the background ("Checking details…")
//      and can update only the date and the charging info, never the model or serial.
// HEIC / HEIF photos (iPhone and many Android cameras): browsers other than Safari can't open them, so they're
// converted to JPEG on the phone first. The converter (heic/heic-to.js, ~3 MB) loads only the first time it's needed.
async function isHeicFile(file) {
  if (/hei[cf]/i.test((file.type || '') + ' ' + (file.name || ''))) return true;
  try {
    const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const tag = String.fromCharCode(...b.slice(4, 12));
    return /^ftyp(heic|heix|heim|heis|hevc|hevx|mif1|msf1|avci)/.test(tag);
  } catch (e) { return false; }
}
let heicLib = null;
function loadHeic() {
  return heicLib || (heicLib = new Promise((res, rej) => {
    if (window.HeicTo) return res(window.HeicTo);
    const sc = document.createElement('script'); sc.src = 'heic/heic-to.js';
    sc.onload = () => window.HeicTo ? res(window.HeicTo) : rej(new Error('heic'));
    sc.onerror = () => { heicLib = null; rej(new Error('heic')); };
    document.head.appendChild(sc);
  }));
}
async function photoFile(file) {
  if (!file || !(await isHeicFile(file))) return file;
  try { const bmp = await createImageBitmap(file); bmp.close && bmp.close(); return file; } catch (e) {}  // Safari opens HEIC itself
  ds.status = 'Converting HEIC photo…'; draw();
  try {
    const HeicTo = await loadHeic();
    const jpg = await HeicTo({ blob: file, type: 'image/jpeg', quality: 0.97 });
    ds.status = '';
    return new File([jpg], (file.name || 'photo').replace(/\.(heic|heif)$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified || Date.now() });
  } catch (e) {
    ds.status = navigator.onLine === false && !heicLib
      ? 'This HEIC photo needs the converter, which hasn’t been saved for offline use yet. Open the app once with signal, or take a new photo.'
      : 'Couldn’t convert that HEIC photo. Take a new photo, or set the camera to save JPEG (“Most Compatible” on iPhone).';
    heicLib = null; draw(); return null;
  }
}
async function scan(file, opts = {}) {
  if (!opts.rotate && !opts.autoRot && !opts.tilt) { shareFinish('new photo'); SH.justOn = false; ds.corrections = []; ds.readOf = {}; }
  cancelScan();                                   // a new photo or a rotation replaces any scan still running
  const my = scanId, live = () => { if (my !== scanId) throw STALE; };
  // Rotating re-reads the same photo: remember the current read so a worse rotated read can't replace it.
  const prev = opts.rotate && ds.photo ? { q: ds.readQ || 0, model: ds.model, serial: ds.serial, crops: { ...ds.crops }, boxes: ds.warped ? {} : { ...ds.boxes }, rot: ds.photoRot || 0,
    brand: ds.brandSrc === 'plate' ? ds.brand : '', plateDate: ds.plateDate, refrig: ds.refrig, scTarget: ds.scTarget,
    level: { model: ds.unsure && ds.unsure.model || 'ok', serial: ds.unsure && ds.unsure.serial || 'ok' } } : null;
  ds.file = file; ds.tstat = null; ds.tsText = ''; try { self.HVACPPOCR && HVACPPOCR.clearAlts && HVACPPOCR.clearAlts(); fixMemo.clear(); } catch (e) {} ds.busy = true; ds.refining = false; ds.alt = {}; ds.ocrText = ''; ds.status = ''; ds.firstLoad = !worker; ds.readAlts = {};
  ds.step = 1; ds.pct = 0; ds.overall = 0; ds.loading = !mainReady; ds.sub = null;
  if (!prev) { ds.crops = {}; ds.boxes = {}; ds.photo = null; ds.photoW = 0; ds.plateDate = null; ds.refrig = null; ds.scTarget = null; ds.canvas = null; ds.words = []; ds.trace = null; ds.userFixes = []; try { ds.img = URL.createObjectURL(file); } catch (e) { ds.img = null; } }
  progressFn = (s, p) => { if (my === scanId && ds.busy) showProgress(s, p); };
  // time spent in each step (ms), kept with the read for tuning and in error reports
  const t0 = performance.now(), perf = ds.perf = { steps: {}, reads: 0, path: '' };
  const T = async (name, p) => { const t = performance.now(); try { return await p; } finally { perf.steps[name] = (perf.steps[name] || 0) + Math.round(performance.now() - t); } };
  draw();
  try {
    const wP = getWorker(); wP.catch(() => {});      // loads (if it isn't already) while the photo is being prepared
    const { getGray, color, small, f: sf, w: W0, h: H0, ow, oh, stretch, wp } = await T('prepare photo', prepImage(file, ds.rot, opts.tilt)); live();
    ds.warped = !!wp; ds.warpFwd = wp ? wp.fwd : null;      // (fwd: photo → straightened photo, for diagnostics and tests)
    // Barcode / QR codes on the plate are read alongside, in their own worker (app/barcode.js). A code is used only
    // when it is clearly the model or serial — see the merge below.
    let bcP = Promise.resolve([]);
    if (self.HVACBarcode) {
      const ab = bcAbort = new AbortController(), bst = perf.barcode = {};
      const tb = performance.now();
      bcP = HVACBarcode.scan(color, { budgetMs: 1500, signal: ab.signal, stats: bst }).then(r => { bst.wallMs = Math.round(performance.now() - tb); return r || []; }, () => []);
    }
    // PaddleOCR (app/ocr/ppocr.js) reads the whole photo alongside, in its own worker: a second, stronger reader
    // whose lines count as one more read of each number (see "pp whole photo" below)
    let ppP = Promise.resolve(null);
    // labels first: once Tesseract has found the MODEL / SERIAL labels, PaddleOCR reads the lines around them before
    // the rest; when those already agree with Tesseract on both numbers the scan doesn't wait for the rest of the plate
    let labRes = null, ppFirstRes = null, ppEnough = false;
    const labP = new Promise(r => { labRes = r; }), ppFirstP = new Promise(r => { ppFirstRes = r; });
    const ppFirstOpts = self.__hvacNoPPFirst ? {} : {
      first: async boxes => {
        const lab = await Promise.race([labP, new Promise(r => setTimeout(() => r(null), 7000))]);
        if (!lab || !lab.length) { ppFirstRes(null); return null; }
        const pick = new Set();
        for (const L of lab) { const h = Math.max(8, L.y1 - L.y0);
          boxes.forEach((b, i) => { const cy = (b.y0 + b.y1) / 2;
            if (cy >= L.y0 - h * 0.7 && cy <= L.y1 + h * 4.5 && b.x1 >= L.x0 - h * 2 && b.x0 <= L.x1 + h * 40) pick.add(i); }); }
        if (!pick.size || pick.size > 40) { ppFirstRes(null); return null; }
        return [...pick];
      },
      onFirst: lines => ppFirstRes(lines)
    };
    if (self.HVACPPOCR && !self.__hvacNoPP) {
      const tp = performance.now();
      ppP = HVACPPOCR.read(color, { maxSide: 2048, stop: () => my !== scanId || ppEnough, ...ppFirstOpts }).then(r => { perf.steps['pp read'] = Math.round(performance.now() - tp); const L = HVACPPOCR.read.last; if (L) perf.pp = { det: Math.round(L.det), cls: Math.round(L.cls), rec: Math.round(L.rec), lines: L.lines, ep: L.ep }; return r; }, e => { perf.ppErr = String(e && e.message || e).slice(0, 120); return null; });
    }
    const w = await T('load reader', wP); live();
    const W = color.width, H = color.height;
    const trace = { image: { w: W, h: H, original: { w: ow, h: oh } }, rotation: ds.rot, passes: [], reads: null, perf };
    if (opts.tilt) trace.tilt = { ...tiltSummary(opts.tilt), straightened: !!wp, why: opts.carry && opts.carry.why || '' };
    setStep(1);
    const reuse = opts.first && opts.first.rot === ds.rot && opts.first.w === small.width && opts.first.h === small.height ? opts.first.data : null;
    let { data } = reuse ? { data: reuse } : await T('1 whole photo', bigRead(w, small, { tessedit_do_invert: '0' })); live(); if (!reuse) perf.reads++;
    // No whole MODEL / SERIAL label read: small print on a gray, shiny or unevenly lit plate is often lost to the
    // reader's single black/white cut for the whole photo. Read the same copy once more with a local (Sauvola) cut.
    // When that finds more labels, carry on with it; otherwise its model / serial still count as one more read.
    // (only on a photo's first read, before the tilt and sideways checks; a bare "SER" / "MOD" doesn't count as a label)
    let localCut = null, preTilt = null;
    // numbers found through one of the fallback reads below (local cut, label block): such a number is never "sure"
    // unless two other reads saw it too
    const fbV = { model: new Set((opts.carry && opts.carry.fbV && opts.carry.fbV.model) || []), serial: new Set((opts.carry && opts.carry.fbV && opts.carry.fbV.serial) || []) };
    const fbLine = { model: false, serial: false };
    // the plate's labels were found only by the local-cut read: a hard plate, so nothing on it is shown as sure
    let plateFb = !!(opts.carry && opts.carry.plateFb);
    // (a photo that will be straightened first gets this read on the straightened copy instead; a small, low-resolution
    // photo — under 1000 px on its long side — skips it: there the extra whole-photo read cost about a third more time
    // before the first result and seldom found the labels)
    if (!opts.rotate && !opts.autoRot && !reuse && !self.__hvacNoLocalCut && Math.max(ow || 0, oh || 0) >= 1000) {
      const FULL_LABEL = /^(M[O0]DE[L1I]|[S5]E?R[I1L]?A[L1I]|M[\/.]N|S[\/.]N|M[O0]D[.,]?N[O0]|SER[.,]?N[O0])/;
      const labsOf = d => { const ws = wordsOf(d); return ws.filter(x => FULL_LABEL.test(x.t)).length + (fuzzyLabel(ws, 'model') ? 1 : 0) + (fuzzyLabel(ws, 'serial') ? 1 : 0); };
      const n1 = labsOf(data);
      const willTilt = () => !opts.tilt && !self.__hvacNoTilt && (() => { const tt = performance.now(); preTilt = textTilt(small); perf.steps['1a tilt check'] = Math.round(performance.now() - tt); return preTilt.sig; })();
      if (!n1 && !willTilt()) {
        const d2 = (await T('1c local-cut read', bigRead(w, small, { tessedit_do_invert: '0', thresholding_method: '2' }))).data; live(); perf.reads++;
        const n2 = labsOf(d2);
        trace.localCut = { labels: n2, used: n2 > n1 };
        if (n2 > n1) { data = d2; plateFb = true; } else localCut = d2;
      }
    }
    // A plate at an angle (tilted, or photographed from one side so its lines fan out): when the whole-photo read found
    // no MODEL/SERIAL label and the text runs 4° or more off level, straighten the photo (textTilt / warpPlan) and
    // start again on that — one more whole-photo read. (Checked before the sideways test, which costs two reads.)
    let tilt = null;
    const tiltOk = !opts.tilt && !opts.rotate && !self.__hvacNoTilt;
    const tiltNow = () => { if (tilt) return tilt; if (preTilt) { tilt = preTilt; trace.tilt = tiltSummary(tilt); return tilt; } const tt = performance.now(); tilt = textTilt(small); perf.steps['1a tilt check'] = Math.round(performance.now() - tt); trace.tilt = tiltSummary(tilt); return tilt; };
    if (tiltOk) {
      const ws0 = wordsOf(data), labs0 = ws0.filter(x => MODEL_LABEL.test(x.t) || SERIAL_LABEL.test(x.t)).length || fuzzyLabel(ws0, 'model') || fuzzyLabel(ws0, 'serial');
      // (only measured when it can matter: here when no label was read, later when a number isn't sure — so a
      // straight photo that reads well never pays for it)
      if (!labs0) { tiltNow(); if (tilt.sig) return scan(file, { ...opts, first: null, tilt, carry: { why: 'no labels' } }); }
    }
    // Sideways photo? When the whole-photo read found no MODEL/SERIAL label and little plate wording, read the small
    // copy turned a quarter each way, and carry on with the way up that reads like a plate (no extra cost otherwise).
    if (!opts.rotate && !opts.autoRot && !opts.tilt && ds.rot === 0) {
      const sideScore = (d, t) => { const ws = wordsOf(d); return ws.filter(x => MODEL_LABEL.test(x.t) || SERIAL_LABEL.test(x.t)).length * 3 + readQuality(t); };
      const s0 = sideScore(data, data.text || '');
      if (s0 < 4) {
        let best = null;
        // (a half-size copy is enough to tell which way up reads like a plate, at a quarter of the cost)
        const hs = Math.min(1, 1300 / Math.max(small.width, small.height));
        // (upside down is tried last, only when neither quarter turn reads like a plate)
        for (const r of [90, 270, 180]) {
          if (r === 180 && best && best.sc >= s0 + 3 && best.sc >= 4) break;
          const c = document.createElement('canvas'); c.width = Math.round((r === 180 ? small.width : small.height) * hs); c.height = Math.round((r === 180 ? small.height : small.width) * hs);
          const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.translate(c.width / 2, c.height / 2); g.rotate(r * Math.PI / 180); g.drawImage(small, -small.width * hs / 2, -small.height * hs / 2, small.width * hs, small.height * hs);
          const d2 = (await T('1b sideways check', bigRead(w, c, { tessedit_do_invert: '0' }))).data; live(); perf.reads++;
          const sc = sideScore(d2, d2.text || '');
          (trace.sideways ||= { s0, tried: [] }).tried.push([r, sc]);
          if (!best || sc > best.sc) best = { r, sc, d2, cw: c.width, ch: c.height, hs };
        }
        // Upside down reads best but not clearly (small print turns to noise on the half-size copy): read the turned
        // copy once more at the full first-read size, and let that decide.
        if (best && best.r === 180 && hs < 1 && best.sc >= s0 + 2 && !(best.sc >= s0 + 3 && best.sc >= 4) && !self.__hvacNo180Big) {
          const c = document.createElement('canvas'); c.width = small.width; c.height = small.height;
          const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.translate(c.width / 2, c.height / 2); g.rotate(Math.PI); g.drawImage(small, -small.width / 2, -small.height / 2);
          const d2 = (await T('1b sideways check', bigRead(w, c, { tessedit_do_invert: '0' }))).data; live(); perf.reads++;
          const sc = sideScore(d2, d2.text || '');
          trace.sideways.tried.push(['180 full', sc]);
          if (sc > best.sc) best = { r: 180, sc, d2, cw: c.width, ch: c.height, hs: 1 };
        }
        if (best && best.sc >= s0 + 3 && best.sc >= 4) {
          ds.rot = best.r; ds.autoRot = best.r;
          // (the half-size read only chose the way up; the turned photo gets its own full first read)
          return scan(file, { autoRot: true, first: best.hs === 1 ? { rot: best.r, data: best.d2, w: best.cw, h: best.ch } : null });
        }
      }
    }
    // first pass ran on a smaller copy: put its word boxes back in full-size coordinates
    for (const b of data.blocks || []) for (const pp of b.paragraphs || []) for (const l of pp.lines || []) for (const ww of [l, ...(l.words || [])]) {
      const q = ww.bbox; ww.bbox = { x0: q.x0 * sf, y0: q.y0 * sf, x1: q.x1 * sf, y1: q.y1 * sf };
    }
    const words1 = wordsOf(data), text1 = data.text || '';
    // (label boxes for PaddleOCR's lines-first read, in the colour photo's pixels; not after a sideways re-read)
    if (labRes) { const k = color.width / small.width;
      if (self.__hvacDebugFirst) self.__ppLabsDbg = words1.filter(x => x.bb && (MODEL_LABEL.test(x.t) || SERIAL_LABEL.test(x.t))).map(x => [x.t, Math.round(x.bb.x0 * color.width / small.width), Math.round(x.bb.y0 * color.width / small.width), Math.round((x.bb.y1 - x.bb.y0) * color.width / small.width)]);
      perf.ppLabs = words1.filter(x => x.bb && (MODEL_LABEL.test(x.t) || SERIAL_LABEL.test(x.t))).length;
      labRes(perf.steps['1b sideways check'] ? null : words1.filter(x => x.bb && (MODEL_LABEL.test(x.t) || SERIAL_LABEL.test(x.t))).map(x => ({ x0: x.bb.x0 * k, y0: x.bb.y0 * k, x1: x.bb.x1 * k, y1: x.bb.y1 * k }))); }
    ds.ocrText = text1; ds.tsText = text1; ds.tstat = null;
    await loadLib(); live();
    let got = plateRead(data, ds.ocrText);
    const passLog = (name, r, extra) => trace.passes.push({ name, model: r.model || '', serial: r.serial || '', brand: r.brand || '', plateDate: r.plateDate || null, ...extra });
    passLog('whole photo', got, { scale: +(1 / sf).toFixed(3), text: text1 });
    // every read of each number, with how much to trust it; the final value is voted from these
    const reads = { model: [], serial: [] };
    // (never a model or serial: a heating capacity "80000 BTUH" and the safety standards printed on furnace plates,
    // "ANSI Z21.47-2016", "CSA 2.3-2016" — read beside the SERIAL label they otherwise win as the serial)
    const addRead = (k, v, wt, src) => { v = HVACDecoder.clean(v || ''); if (!v || NOT_ID.test(v)) return null; { const u = untail(k, v); if (u !== v && k === 'serial' && tailDateAgrees(v, u)) wt += 1.2; v = u; } if (k === 'model') v = svcRef(v); const r = { v, w: wt, src }; reads[k].push(r); return r; };
    addRead('model', got.model, 1, 'whole photo'); addRead('serial', got.serial, 1, 'whole photo');
    let all2 = [];
    const extraW = [], lineBox = {}, dateCands = [], texts = [{ t: text1, w: 1, src: 'whole photo' }];
    if (localCut) {
      // (the local-cut read found no label either: its numbers, if any fit a known format, are one more read)
      const gl = plateRead(localCut, localCut.text || '');
      for (const k of ['model', 'serial']) if (gl[k] && fieldsFit(k, HVACDecoder.clean(gl[k]), got.brand || gl.brand || '') > 0) { const r = addRead(k, gl[k], 1, 'whole photo (local cut)'); if (r) fbV[k].add(r.v); }
      texts.push({ t: localCut.text || '', w: 0.7, src: 'whole photo (local cut)' });
    }
    if (got.plateDate) dateCands.push({ ...got.plateDate, pri: got.plateDate.loose ? 1 : 2, src: 'whole photo' });
    // PaddleOCR's read of the whole photo: its lines as words (boxes split by character count), read for labels and
    // values the same way as the first read. All of it counts as one source.
    {
      let pp = null;
      // PaddleOCR's lines around the labels, if they came first and say exactly what Tesseract read for both numbers
      // (each in a known format): enough — the rest of the plate isn't waited for
      if (!self.__hvacNoPPFirst) {
        const first = await T('pp first', Promise.race([ppFirstP, ppP.then(() => null)])); live();
        if (!first) perf.ppFirstWhy = { none: true, labs: (perf.ppLabs || 0) };
        if (first && first.length) {
          // the lines beside the labels name a model and a serial, each in a known format by itself
          const gf = plateRead(ppToData(first), first.map(l => l.t.toUpperCase()).join('\n')), fb = gf.brand || got.brand || '';
          const m = HVACDecoder.clean(gf.model || ''), sr = HVACDecoder.clean(gf.serial || ''), flat = first.map(l => HVACDecoder.clean(l.t)).join('|');
          if (self.__hvacDebugFirst) self.__ppFirstDbg = { first: first.map(l => [l.t, Math.round(l.box.x0), Math.round(l.box.y0)]), m, sr, labs: self.__ppLabsDbg };
          perf.ppFirstWhy = { n: first.length, m: !!m, s: !!sr, fitM: !!m && strongFit('model', m, fb), fitS: !!sr && fieldsFit('serial', sr, fb) > 0 };
          // (and the brand is already known: a brand printed elsewhere on the plate decides which serial formats apply)
          if (fb && m.length >= 5 && sr.length >= 6 && strongFit('model', m, fb) && fieldsFit('serial', sr, fb) + dateFit(sr, fb, got.plateDate || gf.plateDate) > 0) {
            pp = first; ppEnough = true; perf.ppFirst = first.length;
          }
        }
      }
      if (!pp) pp = await T('pp wait', ppP); live();
      if (pp && pp.length) {
        const ppData = ppToData(pp), ppText = pp.map(l => l.t.toUpperCase()).join('\n');
        ds.tsText = ppText + '\n' + text1;
        const gp = plateRead(ppData, ppText);
        passLog('pp whole photo', gp, { text: ppText, lines: pp.length });
        // PaddleOCR runs a label into its value and a value into the next word ("MODELNO:ADD2B…", "…1000ACVOLTS"):
        // put the spaces back before reading the line's values
        const ppLine = t => ppColon(t.toUpperCase()).replace(/^(.{0,12}?(?:M[O0]DE[L1I]|M[O0]D|[S5]ER[I1L]A[L1I]|SER|[MS]\/N)(?:\s*(?:N[O0]|NUMBER|NMBER|#))?\.?[:#.]*)(?=[A-Z0-9])/, '$1 ')
          .replace(/([A-Z0-9]{5,})(V[O0]LTS?|V[O0]LTAGE|PHASE|HERTZ|AMPS?|REF|MFD)(?=\b|:)/g, '$1 $2');
        const brandPP = () => got.brand || gp.brand, pdPP = () => got.plateDate || gp.plateDate;
        const labRe = { model: /M[O0]DE[L1I]|(^|\W)M[O0]D(\W|N[O0])|M\/N/, serial: /[S5]ER[I1L]A[L1I]|[S5]ER[I1L]E:|(^|\W)SER(\W|N[O0])|S\/N/ };
        // the line under line i (its box overlaps i's across), or the one under that (n = 2)
        const below = (i, n = 1) => { const a = pp[i].box, h = a.y1 - a.y0; let best = null;
          for (const l of pp) { const q = l.box; if (l === pp[i] || q.y0 < a.y1 - h * 0.3 || q.y0 > a.y1 + h * 1.6 || Math.min(a.x1, q.x1) - Math.max(a.x0, q.x0) < Math.min(a.x1 - a.x0, q.x1 - q.x0) * 0.3) continue;
            if (!best || q.y0 < best.box.y0) best = l; }
          return n > 1 && best ? below(pp.indexOf(best), n - 1) : best; };
        for (const k of ['model', 'serial']) {
          const seen = new Set();
          // (a read PaddleOCR saw beside its label, in a known format, is backing enough to fill in as "check";
          // "sure" still needs a second reader to agree)
          const add = (v, wt) => { v = HVACDecoder.clean(v || ''); if (!v || v.length < 5 || seen.has(v)) return; seen.add(v); addRead(k, v, wt, 'pp whole photo'); };
          if (gp[k]) {
            let v0 = HVACDecoder.clean(gp[k]);
            // (the same: a word of the line that fits on its own, rather than it joined to the next one)
            const toks = pp.flatMap(l => ppLine(l.t).split(/\s+/).map(normT));
            const one = toks.find(x => x.length >= 5 && x !== v0 && v0.startsWith(x) && /\d/.test(x) && strongFit(k, HVACDecoder.clean(x), brandPP()));
            if (one && !toks.includes(v0)) v0 = one;
            add(v0, fieldsFit(k, HVACDecoder.clean(v0), brandPP()) > 0 ? 2.4 : 1.2);
          }
          pp.forEach((l, i) => {
            const T2 = ppLine(l.t), lab = labRe[k].test(T2), other = labRe[k === 'model' ? 'serial' : 'model'].test(T2);
            if (other && !lab) return;
            let v = valuesIn(T2, k, brandPP(), pdPP())[0];
            // (a value that fits a known format on its own wins over it joined to the next word — PaddleOCR often
            // reads the model and the serial printed after it as one line)
            if (v && v.sc >= 10 && lab) { const one = T2.split(/\s+/).map(normT).find(x => x.length >= 5 && /\d/.test(x) && x !== v.raw && v.raw.startsWith(x) && strongFit(k, HVACDecoder.clean(x), brandPP()));
              if (one) v = { ...v, raw: one, v: HVACDecoder.clean(one) }; }
            // a label alone on its line: the value is on the line under it
            // (or two lines under it — a label with a second-language label under it, "MODEL NO. / NO DE MODELE")
            if (lab && !(v && v.sc >= 10) && !/\d/.test(T2.replace(labRe[k], ''))) for (const n of [1, 2]) {
              const nb = below(i, n); if (!nb) break; const T3 = ppLine(nb.t);
              if (labRe[k === 'model' ? 'serial' : 'model'].test(T3)) break;
              const v2 = valuesIn(T3, k, brandPP(), pdPP())[0]; if (v2 && (v2.sc >= 10 || !v)) v = v2; if (v && v.sc >= 10) break;
            }
            // a number broken over two lines: the line's last word joined to the next line's first, when only the
            // joined value fits a known format
            if (lab && v && !(v.sc >= 10)) { const nb = below(i); if (nb) { const first = ppLine(nb.t).split(/\s+/).map(normT).find(Boolean);
              if (first && v.raw.length + first.length <= 22) { const j = valuesIn(v.raw + first, k, brandPP(), pdPP())[0]; if (j && j.sc >= 10 && strongFit(k, j.v, brandPP())) v = j; } } }
            if (!v) return;
            const fit = v.sc >= 10, strong = fit && strongFit(k, v.v, brandPP());
            if (lab && fit) add(v.raw, 2.4);
            else if (lab && v.raw.length >= 6 && /\d/.test(v.raw)) add(v.raw, 1.2);
            // an unlabelled line that is just one number in a format the library is sure of
            else if (!lab && strong && v.raw.length >= T2.replace(/[^A-Z0-9]/g, '').length - 2) add(v.raw, 1.2);
          });
        }
        // Closer reads of the lines that gave each number: the line cut from the full photo again and read as is,
        // contrast-stretched, sharpened and with a wider margin; every version's value is one more (same-source) read,
        // so the characters are voted. Up to two lines per number.
        if (self.HVACPPOCR && HVACPPOCR.reread && !self.__hvacNoPPClose) {
          const pick = [];
          for (const k of ['model', 'serial']) {
            const top = reads[k].filter(r => r.src === 'pp whole photo').sort((a, b) => b.w - a.w)[0];
            if (!top) continue;
            const idx = pp.map((l, i) => [i, normT(ppLine(l.t))]).filter(([, t]) => t.includes(top.v) || (top.v.length >= 6 && t.includes(top.v.slice(0, -2)))).map(([i]) => i).slice(0, 2);
            for (const i of idx) pick.push({ k, i, base: top.v });
          }
          if (pick.length) {
            const tq = performance.now();
            const rr = await HVACPPOCR.reread(color, pick.map(x => pp[x.i]), { stop: () => my !== scanId }); live();
            perf.steps['pp close'] = Math.round(performance.now() - tq);
            const seenClose = { model: new Set(), serial: new Set() };
            pick.forEach((x, j) => {
              for (const r of rr[j] || []) {
                const T2 = ppLine(r.t), v = valuesIn(T2, x.k, brandPP(), pdPP()).find(c => Math.abs(c.raw.length - x.base.length) <= 1 && editDist(c.raw, x.base) <= 3);
                const got3 = v ? v.raw : T2.split(/\s+/).map(normT).find(t => Math.abs(t.length - x.base.length) <= 1 && editDist(t, x.base) <= 2);
                if (got3) { const rd = addRead(x.k, got3, 0.8, 'pp whole photo'); if (rd) rd.how = 'pp close ' + r.how; seenClose[x.k].add(HVACDecoder.clean(got3)); }
                trace.passes.push({ name: x.k + ' pp close (' + r.how + ')', text: r.t, [x.k]: got3 || '' });
              }
            });
            // the closer reads of a line disagree among themselves: that number is never shown as sure
            for (const k of ['model', 'serial']) if (seenClose[k].size > 1) (trace.ppCloseSplit ||= {})[k] = [...seenClose[k]].length;
          }
        }
        if (!got.brand && gp.brand) got.brand = gp.brand;
        if (gp.plateDate) dateCands.push({ ...gp.plateDate, pri: gp.plateDate.loose ? 1 : 2, src: 'pp whole photo' });
        texts.push({ t: ppText, w: 1, src: 'pp whole photo' });
        extraW.push(...wordsOf(ppData));
      }
    }
    // straightened photo after a read of the photo as it was: that read's numbers, dates and text count too
    const carry = opts.carry && opts.carry.reads ? opts.carry : null;
    if (carry) {
      // (all of them count as one source: a look-alike the reader gets wrong on the photo as it was, it often gets
      // wrong on the straightened one too)
      for (const k of ['model', 'serial']) for (const r of carry.reads[k]) { const c = { v: r.v, w: r.w, src: 'straight photo' }; if (r.fixedTo) Object.defineProperty(c, 'fixedTo', { value: r.fixedTo }); reads[k].push(c); }
      dateCands.push(...carry.dateCands); texts.push(...carry.texts);
      got.brand = got.brand || carry.brand;
    }
    // progress through step 3 counts finished reads
    let done3 = 0, total3 = 1;
    const tick3 = () => { done3++; setStep(3, { i: Math.min(done3, total3 - 0.01), n: Math.max(total3, done3 + 1) }); };

    // --- one labelled line (model or serial), enlarged, letters and digits only ---
    const weakBox = {}; let lineOrd = 0;
    const lineJob = (k, lab, labeled) => { const ord = lineOrd++; return async wk => {
      const mine = [];
      let lh = lab.bb.y1 - lab.bb.y0;
      let bx0 = Math.max(0, lab.bb.x0 - lh), bx1 = Math.min(W, lab.bb.x1 + lh * 22);
      let by0 = Math.max(0, lab.bb.y0 - lh * 0.7), by1 = Math.min(H, lab.bb.y1 + lh * 0.7);
      // when the whole-photo read already saw the number's words, cut the strip around them (the number is often
      // printed larger and lower than its label, or on the line below it)
      const vb = lab.vw && unionBox(lab.vw.words);
      if (vb) {
        const vh = vb.y1 - vb.y0;
        if (lab.vw.below) { bx0 = Math.max(0, vb.x0 - vh * 1.2); by0 = Math.max(0, vb.y0 - vh * 0.35); by1 = Math.min(H, vb.y1 + vh * 0.35); lh = vh; }
        else { const hh = Math.max(lh, vh); by0 = Math.max(0, Math.min(lab.bb.y0, vb.y0) - hh * 0.35); by1 = Math.min(H, Math.max(lab.bb.y1, vb.y1) + hh * 0.35); lh = hh; }
        bx1 = Math.min(W, vb.x1 + vh * 8);   // (the whole-photo words may have cut the number short)
      }
      let s3 = Math.min(5, Math.max(0.4, 64 / Math.max(6, lh)));
      const line = document.createElement('canvas'); line.width = Math.round((bx1 - bx0) * s3); line.height = Math.round((by1 - by0) * s3);
      const g3 = line.getContext('2d'); g3.imageSmoothingQuality = 'high'; g3.drawImage(getGray(), bx0, by0, bx1 - bx0, by1 - by0, 0, 0, line.width, line.height);
      live();
      // single-line mode and a letters/digits whitelist for this read only (they don't stick to the reader)
      let r3 = (await rec(wk, line, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-./# :' }, { text: true, blocks: true })).data; live();
      perf.reads++; tick3();
      // Nothing that fits a format: dot-matrix and inkjet print reads far better with its dots run together, so
      // read the strip once more, slightly blurred (only on this miss — a clean read never pays for it).
      {
        const t0 = (r3.text || '').toUpperCase(), v0 = valuesIn(t0, k, got.brand, got.plateDate)[0];
        if (!(v0 && v0.sc >= 10) && 'filter' in g3) {
          const bl = document.createElement('canvas'); bl.width = line.width; bl.height = line.height;
          const gb = bl.getContext('2d'); gb.filter = `blur(${Math.max(1, Math.round(lh * s3 * 0.07))}px)`; gb.drawImage(line, 0, 0);
          const r4 = (await rec(wk, bl, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-./# :' }, { text: true, blocks: true })).data; live();
          perf.reads++;
          const v1 = valuesIn((r4.text || '').toUpperCase(), k, got.brand, got.plateDate)[0];
          trace.passes.push({ name: k + ' line (blurred for dot print)', text: (r4.text || '').trim(), [k]: v1 ? v1.v : '' });
          if (v1 && v1.sc >= 10 && (!v0 || v1.sc > v0.sc)) r3 = r4;
        }
      }
      // Still nothing that fits beside a label the reader did find (small print, a value under a centred table header,
      // a low-contrast sticker): read the block around the label — from a few letters left of it to well right of it,
      // down two lines — enlarged, contrast-stretched and with a local black/white cut, as a block of lines. A line of it
      // counts only when it holds a value that fits a known format.
      let blockLine = null;
      if (labeled && !self.__hvacNoLabelBlock) {
        const vBest = valuesIn((r3.text || '').toUpperCase(), k, got.brand, got.plateDate)[0];
        if (!(vBest && vBest.sc >= 10)) {
          const lh0 = lab.bb.y1 - lab.bb.y0;
          const qx0 = Math.max(0, lab.bb.x0 - lh0 * 6), qx1 = Math.min(W, lab.bb.x1 + lh0 * 24), qy0 = Math.max(0, lab.bb.y0 - lh0 * 0.5), qy1 = Math.min(H, lab.bb.y1 + lh0 * 3);
          let sq = Math.min(6, Math.max(0.5, 48 / Math.max(6, lh0)));
          if ((qx1 - qx0) * sq > 5000) sq = 5000 / (qx1 - qx0);
          const qc = document.createElement('canvas'); qc.width = Math.max(8, Math.round((qx1 - qx0) * sq)); qc.height = Math.max(8, Math.round((qy1 - qy0) * sq));
          const gq = qc.getContext('2d', { willReadFrequently: true }); gq.imageSmoothingQuality = 'high'; gq.drawImage(getGray(), qx0, qy0, qx1 - qx0, qy1 - qy0, 0, 0, qc.width, qc.height);
          // contrast stretch (2nd–98th percentile of gray)
          const qd = gq.getImageData(0, 0, qc.width, qc.height), qp = qd.data, qh = new Uint32Array(256), qn = qc.width * qc.height;
          for (let i = 0; i < qp.length; i += 4) { const v = (qp[i] * 3 + qp[i + 1] * 6 + qp[i + 2]) / 10 | 0; qp[i] = v; qh[v]++; }
          let lo = 0, hi = 255, acc = 0;
          for (; lo < 254 && (acc += qh[lo]) < qn * 0.02; lo++);
          acc = 0; for (; hi > lo + 1 && (acc += qh[hi]) < qn * 0.02; hi--);
          const kq = 255 / Math.max(1, hi - lo);
          for (let i = 0; i < qp.length; i += 4) { const v = Math.max(0, Math.min(255, (qp[i] - lo) * kq)) | 0; qp[i] = qp[i + 1] = qp[i + 2] = v; }
          gq.putImageData(qd, 0, 0);
          live();
          const r5 = (await rec(wk, qc, { tessedit_pageseg_mode: '6', thresholding_method: '2', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-./# :' }, { text: true, blocks: true })).data; live();
          perf.reads++;
          // the best line of the block (each line on its own, so a value is never glued to the line above or below)
          let bl5 = null;
          // (a line with the other number's label, and everything under it, belongs to that number)
          const otherRe = k === 'model' ? SERIAL_LABEL : MODEL_LABEL;
          // Only the label's own line and the lines under it count (the block starts a little above the label), and
          // only a value that fits as read or after at most two look-alike swaps (not one rebuilt from noise).
          const labMid = ((lab.bb.y0 + lab.bb.y1) / 2 - qy0) * sq, rows = [];
          for (const b of r5.blocks || []) for (const pp of b.paragraphs || []) for (const l of pp.lines || []) if (l.bbox && l.bbox.y1 > labMid) rows.push(l);
          rows.sort((a, b) => a.bbox.y0 - b.bbox.y0);
          for (const l of rows) {
            const ln = String(l.text || (l.words || []).map(x => x.text).join(' ')).toUpperCase();
            if (ln.split(/\s+/).some(t => otherRe.test(t))) break;
            const v = valuesIn(ln, k, got.brand, got.plateDate)[0];
            const near = v && v.v.length === v.raw.length && editDist(v.v, v.raw) <= 2;
            if (v && v.sc >= 10 && near && (!bl5 || v.sc > bl5.v.sc)) bl5 = { v, ln: ln.trim() };
          }
          trace.passes.push({ name: k + ' label block', text: (r5.text || '').trim(), [k]: bl5 ? bl5.v.v : '' });
          if (bl5) { r3 = r5; blockLine = bl5.ln; s3 = sq; bx0 = qx0; by0 = qy0; fbLine[k] = true; }
        }
      }
      for (const bl of r3.blocks || []) for (const pp of bl.paragraphs || []) for (const l of pp.lines || []) for (const ww of l.words || []) {
        const q = ww.bbox, wb = { x0: q.x0 / s3 + bx0, y0: q.y0 / s3 + by0, x1: q.x1 / s3 + bx0, y1: q.y1 / s3 + by0 };
        // A single-line read often boxes a word over the whole strip's height: its ends are right, but take its top and
        // bottom from the label's line then (a little taller, since the number may be printed larger than its label).
        if (!blockLine && wb.y1 - wb.y0 > lh * 1.4) { const rb = vb || lab.bb; wb.y0 = Math.max(wb.y0, Math.min(rb.y0, vb && !lab.vw.below ? lab.bb.y0 : rb.y0) - lh * 0.2); wb.y1 = Math.min(wb.y1, Math.max(rb.y1, vb && !lab.vw.below ? lab.bb.y1 : rb.y1) + lh * 0.2); }
        const xw = { t: (ww.text || '').toUpperCase(), n: normT(ww.text), bb: wb }; extraW.push(xw); mine.push(xw);
      }
      const t3 = blockLine || (r3.text || '').toUpperCase().trim();
      texts.push({ t: t3, w: 0.7, src: k + ' line' });
      ds.ocrText = `${k} line${labeled ? '' : ' (next to the ' + (k === 'model' ? 'serial' : 'model') + ' line)'}: ${t3}\n` + ds.ocrText;
      const vals = valuesIn(t3, k, got.brand, got.plateDate);
      const top = vals[0];
      trace.passes.push({ name: k + ' line' + (labeled ? '' : ' (neighbor)'), anchor: lab.t + ' ' + JSON.stringify(roundBox(lab.bb)), scale: +s3.toFixed(3), text: t3, [k]: top ? top.v : '', raw: top ? top.raw : '' });
      if (!top || (!labeled && top.sc < 10)) {
        // nothing that fits a format: still remember where the likeliest value sits, for the close reads
        const vw = top && top.raw.length >= 5 && mine.find(x => x.n.includes(top.raw.slice(0, 5)));
        // (the guess with the best-looking value wins, then the earlier-planned spot — not whichever read finished first)
        if (vw) { const c = { bb: { ...vw.bb }, sc: top.sc, ord }; const o = weakBox[k]; if (!o || c.sc > o.sc + 1e-9 || (Math.abs(c.sc - o.sc) < 1e-9 && c.ord < o.ord)) weakBox[k] = c; }
        return;
      }
      const rr = addRead(k, top.raw, 1, k + ' line');
      if (top.v !== top.raw) { addRead(k, top.v, 0.5, k + ' line (format fix)'); if (rr) Object.defineProperty(rr, 'fixedTo', { value: HVACDecoder.clean(top.v) }); }
      if (blockLine) { fbV[k].add(HVACDecoder.clean(top.raw)); fbV[k].add(HVACDecoder.clean(top.v)); }
      // (a value from the label block: its box is its own words on that line)
      const bw = blockLine ? mine.filter(x => x.n.length >= 2 && top.raw.includes(x.n)) : [];
      if (bw.length) lineBox[k] = unionBox(bw);
      else if (vb && normT(lab.vw.words.map(x => x.n).join('')).length >= top.raw.length * 0.6) lineBox[k] = { ...vb };
      else if (labeled) lineBox[k] = { x0: lab.bb.x1 + lh * 0.3, y0: lab.bb.y0, x1: Math.min(bx1, lab.bb.x1 + lh * (1 + top.v.length * 0.8)), y1: lab.bb.y1 };
      else lineBox[k] = lineBox[k] || { x0: lab.bb.x0, y0: lab.bb.y0, x1: Math.min(bx1, lab.bb.x0 + lh * (1 + top.v.length * 0.8)), y1: lab.bb.y1 };
    }; };
    // --- printed manufacture date: the area around "DATE"/"MFR"/"MFG"; every date seen is a candidate ---
    // the date label — or, when the label itself wasn't read, a date (even a cut-off one, "6/202") seen on the plate
    const dateWord = () => {
      const pool = [...extraW, ...all2, ...words1], dws = pool.filter(x => /^(DATE|MFR|MFG|MFD)/.test(x.t));
      return dws.find(x => /^DATE/.test(x.t)) || dws[0] || pool.find(x => /^[01]?\d\/(19|20)\d{0,2}$/.test(x.t));
    };
    const dateSizes = new Set();
    const parseDate = (td, src) => {
      // a full month/day/year ("03/14/2009"): the year is the last part, not the day
      const mdy = td.match(/(?:^|[^0-9])([01]?\d)\s*[\/\-.]\s*([0-3]?\d)\s*[\/\-.]\s*((?:19|20)\d{2})(?![0-9])/);
      const md = mdy ? [mdy[0], mdy[1], mdy[3]] : td.match(/(?:^|[^0-9])([01]?\d)\s*[\/\-.]\s*((?:19|20)\d{2}|\d{2})(?![0-9])/);
      if (!md) return null;
      const mo = +md[1], y = md[2].length === 2 ? 2000 + +md[2] : +md[2];
      if (!(y > 1960 && y <= new Date().getFullYear() + 1)) return null;
      // a month of "0" is a blurred 6, 8 or 9: offer those weakly and let the serial's own date choose
      if (md[1] === '0') { for (const m of [6, 8, 9]) dateCands.push({ mo: m, y, pri: 1, src: src + ' (0 read)' }); return { mo: 0, y }; }
      if (!(mo >= 1 && mo <= 12)) return null;
      const dd = { mo, y, pri: 3, src }; dateCands.push(dd); return dd;
    };
    const dateJob = (dw, tgt) => async wk => {
      dateSizes.add(tgt);
      // the label may span two lines ("MFR" over "DATE"), with the date beside either one
      const dh = dw.bb.y1 - dw.bb.y0, dx0 = Math.max(0, dw.bb.x0 - dh), dx1 = Math.min(W, dw.bb.x1 + dh * 9), dy0 = Math.max(0, dw.bb.y0 - dh * 1.8), dy1 = Math.min(H, dw.bb.y1 + dh * 2.2);
      const sd = Math.min(6, Math.max(0.4, tgt / Math.max(6, dh)));
      const dc = document.createElement('canvas'); dc.width = Math.round((dx1 - dx0) * sd); dc.height = Math.round((dy1 - dy0) * sd);
      const gd = dc.getContext('2d'); gd.imageSmoothingQuality = 'high'; gd.drawImage(getGray(), dx0, dy0, dx1 - dx0, dy1 - dy0, 0, 0, dc.width, dc.height);
      live();
      const td = ((await rec(wk, dc, { tessedit_pageseg_mode: '6', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/-. ' })).data.text || '').toUpperCase(); live();
      perf.reads++; if (ds.busy) tick3();
      const dd = parseDate(td, 'date area');
      texts.push({ t: td, w: 0.7, src: 'date area' });
      ds.ocrText = 'date area: ' + td.trim().replace(/\s+/g, ' ') + '\n' + ds.ocrText;
      trace.passes.push({ name: 'date area', size: tgt, text: td.trim(), plateDate: dd });
    };
    // --- is the read already solid? two different reads agree exactly, the value fits a known format, and the
    // serial agrees with the printed date when the plate has one ---
    const srcKey = s => String(s).replace(/ \(format fix\)$/, '');
    const agreeing = (k, v) => new Set(reads[k].filter(r => r.v === v).map(r => srcKey(r.src))).size;
    const current = () => {
      const pd = pickDate(dateCands, null), m = chooseValue('model', reads.model, got.brand, pd);
      return { pd, m, s: chooseValue('serial', reads.serial, got.brand, pd, m && m.v) };
    };
    // a number the read of the photo as it was was already sure of is kept as it was (only the others are read again)
    const locked = { model: carry && carry.level.model === 'ok' && carry.boxes.model ? carry.boxes.model.v : '', serial: carry && carry.level.serial === 'ok' && carry.boxes.serial ? carry.boxes.serial.v : '' };
    const solidK = (k, c, pd) => !!locked[k] || (!!c && c.fit > 0 && agreeing(k, c.v) >= 2 && (k !== 'serial' || !pd || dateFit(c.v, got.brand, pd) > 0));
    const isSolid = () => { const c = current(); return { model: solidK('model', c.m, c.pd), serial: solidK('serial', c.s, c.pd) }; };

    // a label the reader couldn't make out at all: the model and serial sit on neighboring lines on almost every
    // plate, so read the lines just above and below the label it did find and keep only a value that fits a format
    const neighbors = (lab, pool) => {
      if (!lab) return [];
      const lh = lab.bb.y1 - lab.bb.y0, out = [];
      for (const dir of [-1, 1]) {
        const near = pool.filter(x => x !== lab && Math.abs(x.bb.x0 - lab.bb.x0) < lh * 3 && x.bb.y1 - x.bb.y0 < lh * 1.8 && x.bb.y1 - x.bb.y0 > lh * 0.5)
          .map(x => ({ x, d: ((x.bb.y0 + x.bb.y1) / 2 - (lab.bb.y0 + lab.bb.y1) / 2) * dir })).filter(o => o.d > lh * 0.6 && o.d < lh * 3.2)
          .sort((a, b) => a.d - b.d);
        if (near[0]) out.push(near[0].x);
      }
      return out;
    };
    // the line reads for the numbers not yet settled, from one pass's labels; anchors already read are skipped
    const readAnchors = [];
    const sameSpot = (a, b) => { const h = a.bb.y1 - a.bb.y0; return Math.abs(a.bb.y0 - b.bb.y0) < h * 0.5 && Math.abs(a.bb.x0 - b.bb.x0) < h * 1.5; };
    const linePlan = (pool, skip, again) => {
      const labs = { model: pool.find(x => MODEL_LABEL.test(x.t) && !partLabel(pool, x)) || fuzzyLabel(pool, 'model'), serial: pool.find(x => SERIAL_LABEL.test(x.t) && !partLabel(pool, x)) || fuzzyLabel(pool, 'serial') }, jobs = [];
      // typical word height in this read: a label box twice that tall swallowed the line above or below it
      const hs = pool.filter(x => x.n.length >= 3).map(x => x.bb.y1 - x.bb.y0).sort((p, q) => p - q), typ = hs[hs.length >> 1] || 0;
      const add = (k, a, labeled) => {
        if (!again && readAnchors.some(o => o.k === k && sameSpot(o.a, a))) return;
        const h = a.bb.y1 - a.bb.y0;
        if (labeled && typ && h > typ * 1.45) {
          // read both halves as lines next to the label; only a value that fits a known format will count
          for (const [y0, y1] of [[a.bb.y0, a.bb.y0 + h / 2], [a.bb.y0 + h / 2, a.bb.y1]]) { const half = { ...a, vw: null, bb: { ...a.bb, y0, y1 } }; readAnchors.push({ k, a: half }); jobs.push(lineJob(k, half, false)); }
          return;
        }
        readAnchors.push({ k, a }); jobs.push(lineJob(k, a, labeled));
      };
      for (const k of ['model', 'serial']) {
        if (skip[k]) continue;
        if (labs[k]) {
          const L = labs[k], vw = valueWords(pool, pool.indexOf(L)); add(k, vw ? { ...L, vw } : L, true);
          // nothing readable beside or under the label (dot-matrix or faint print): read the line under it too
          if (!vw) { const h = L.bb.y1 - L.bb.y0; add(k, { t: L.t + ' (line below)', n: L.n, bb: { x0: L.bb.x0, x1: L.bb.x1, y0: L.bb.y1 + h * 0.15, y1: L.bb.y1 + h * 1.35 } }, false); }
        }
        else for (const nb of neighbors(labs[k === 'model' ? 'serial' : 'model'], pool)) add(k, nb, false);
      }
      return jobs;
    };
    // Second, closer read of the whole plate: crop to the plate (found from its labels), letters ~40 px tall.
    let p2done = false;
    const plateClose = async () => {
      if (p2done) return; p2done = true;
      const PLATE_LAB = /^(VOLTS|AMPACITY|MINIMUM|PHASE|PH|HZ|RLA|FLA|LRA|CIRCUIT|FUSE|BREAKER|REFRIGERANT|CHARGE|MFR|MFG|DATE)/;
      let ws = words1.filter(w => MODEL_LABEL.test(w.t) || SERIAL_LABEL.test(w.t) || PLATE_LAB.test(w.t));
      if (ws.length) {
        // letter size from the typical label (median — one tall, merged word box must not shrink the whole read)
        const med = a => a.slice().sort((p, q) => p - q)[a.length >> 1];
        const h = Math.max(8, med(ws.map(w => w.bb.y1 - w.bb.y0))), cyM = med(ws.map(w => (w.bb.y0 + w.bb.y1) / 2));
        ws = ws.filter(w => Math.abs((w.bb.y0 + w.bb.y1) / 2 - cyM) < h * 28);     // drop strays (e.g. on a warning sticker)
        const x0 = Math.max(0, Math.min(...ws.map(w => w.bb.x0)) - h * 6), x1 = Math.min(W, Math.max(...ws.map(w => w.bb.x1)) + h * 14);
        const y0 = Math.max(0, Math.min(...ws.map(w => w.bb.y0)) - h * 6), y1 = Math.min(H, Math.max(...ws.map(w => w.bb.y1)) + h * 4);
        let sc = Math.min(3, Math.max(0.3, 40 / h));
        if ((x1 - x0) * (y1 - y0) * sc * sc > 16e6) sc = Math.sqrt(16e6 / ((x1 - x0) * (y1 - y0)));
        const roi = document.createElement('canvas'); roi.width = Math.round((x1 - x0) * sc); roi.height = Math.round((y1 - y0) * sc);
        const g = roi.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(getGray(), x0, y0, x1 - x0, y1 - y0, 0, 0, roi.width, roi.height);
        if (ds.busy) setStep(2);
        const r2 = (await T(ds.busy ? '2 plate close-up' : '5 plate close-up (background)', bigRead(w, roi, { tessedit_do_invert: '0' }))).data; live(); perf.reads++;
        // map word boxes back to the full photo
        for (const b of r2.blocks || []) for (const pp of b.paragraphs || []) for (const l of pp.lines || []) for (const ww of [l, ...(l.words || [])]) {
          const q = ww.bbox; ww.bbox = { x0: q.x0 / sc + x0, y0: q.y0 / sc + y0, x1: q.x1 / sc + x0, y1: q.y1 / sc + y0 };
        }
        const got2 = plateRead(r2, r2.text || '');
        passLog('plate close-up', got2, { scale: +sc.toFixed(3), roi: { x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x1), y1: Math.round(y1) }, text: r2.text || '' });
        addRead('model', got2.model, 1, 'plate close-up'); addRead('serial', got2.serial, 1, 'plate close-up');
        got.brand = got.brand || got2.brand;
        if (got2.plateDate) dateCands.push({ ...got2.plateDate, pri: got2.plateDate.loose ? 1 : 2, src: 'plate close-up' });
        texts.push({ t: r2.text || '', w: 1, src: 'plate close-up' });
        ds.ocrText = (r2.text || '') + '\n— first pass —\n' + ds.ocrText;
        all2 = wordsOf(r2);
        data = { blocks: [...(r2.blocks || []), ...(data.blocks || [])] };
      }
    };
    perf.path = 'whole photo + lines';
    // Lines and date from the whole-photo read's labels
    // (a number the first read and PaddleOCR already agree on, in a known format, needs no line read)
    let solid = self.__hvacNoEarlySolid ? { model: false, serial: false } : isSolid();
    if (solid.model || solid.serial) trace.earlySolid = { ...solid };
    {
      const jobs = linePlan(words1, solid), dw = dateWord();
      if (dw) jobs.push(dateJob(dw, 64));
      total3 = jobs.length + 6;
      if (jobs.length) {
        setStep(3, { i: 0, n: total3 });
        try { await T('3 model + serial lines, date', runAll(jobs)); } catch (e) { if (e === STALE) throw e; }
        live();
      }
      solid = isSolid();
    }
    // Second, closer read of the whole plate — only when a number still has no read that fits a known format
    // (labels not found, or the lines didn't give one): crop to the plate (found from its labels), letters ~40 px tall.
    const cur0 = current();
    if (!(cur0.m && cur0.m.fit > 0) || !(cur0.s && cur0.s.fit > 0)) {
      perf.path = 'plate close-up';
      try {
        await plateClose();
        // the lines again, from the close-up's labels (only spots not read yet), and the date if it wasn't found
        solid = isSolid();
        const jobs = all2.length ? linePlan(all2, solid) : [];
        const dw = dateWord();
        if (dw && !dateSizes.size) jobs.push(dateJob(dw, 64));
        total3 = done3 + jobs.length + 6;
        if (jobs.length) { setStep(3, { i: done3, n: total3 }); await T('3 lines again, date', runAll(jobs)); }
      } catch (e2) { if (e2 === STALE) throw e2; /* otherwise keep what was read so far */ }
      live();
    }
    got.plateDate = pickDate(dateCands, null);
    // Fourth read, for a number not yet settled: cut tight from the photo and read at up to four sizes. It stops as
    // soon as two of its close reads agree on a value that fits a known format (and the printed date).
    solid = isSolid();
    if (!(solid.model && solid.serial)) {
      const brand0 = got.brand, pd0 = got.plateDate;
      const pre = { model: chooseValue('model', reads.model, brand0, pd0) };
      pre.serial = chooseValue('serial', reads.serial, brand0, pd0, pre.model && pre.model.v);
      const closeJob = (k, bb) => async wk => {
        const tops = [];
        for (const job of CLOSE_JOBS) {
          live();
          const [r] = await readSpot(wk, color, bb, { jobs: [job], live, clean: true });
          perf.reads++; tick3();
          extraW.push(...r.words);
          const top = valuesIn(r.text, k, brand0, pd0)[0];
          if (top) dropExtra(k, top, r, brand0, pd0);
          ds.ocrText = `${k} close read (${r.th}px): ${r.text}\n` + ds.ocrText;
          trace.passes.push({ name: k + ' close read', size: r.th, text: r.text, conf: r.conf, [k]: top ? top.v : '', raw: top ? top.raw : '', ...(top && top.dropped ? { dropped: top.dropped } : {}) });
          if (top) { const rr = addRead(k, top.raw, confW(r.conf), k + ' close read'); if (rr) rr.th = r.th; tops.push(top); }
          const c = chooseValue(k, reads[k], brand0, pd0, k === 'serial' && pre.model ? pre.model.v : null);
          if (c && c.fit > 0 && tops.filter(t => t.v === c.v || t.raw === c.v).length >= 2 && (k !== 'serial' || !pd0 || dateFit(c.v, brand0, pd0) > 0)) break;
        }
      };
      const jobs4 = [];
      for (const k of ['model', 'serial']) {
        // where to cut: the chosen value's own characters if it fits a known format; else the line read's spot; else
        // wherever the unfitting value (or a line read's best guess at it) was seen
        const vb = pre[k] && valueBox([all2, extraW, words1], pre[k].v);
        const bb0 = (pre[k] && pre[k].fit > 0 && vb) || lineBox[k] || vb || (weakBox[k] && weakBox[k].bb), bb = goodBox(bb0, W, H) ? tightenBox(color, bb0) : bb0;
        trace['box4' + k] = { bb: roundBox(bb), from: bb0 === vb ? 'value' : bb0 === lineBox[k] ? 'line' : 'line guess', v: pre[k] && pre[k].v };
        if (!solid[k] && goodBox(bb, W, H)) jobs4.push(closeJob(k, bb));
      }
      perf.path += jobs4.length ? ' + close reads' : '';
      try { if (jobs4.length) await T('4 close reads', runAll(jobs4)); } catch (e3) { if (e3 === STALE) throw e3; }
      live();
    }
    // Still split between look-alike characters (K1ABF vs KIABF read about equally often), or a number with no
    // read that fits? Then the whole-plate close-up gets a say before anything is shown.
    const contested = k => {
      const c = current()[k === 'model' ? 'm' : 's'];
      if (!c) return true;
      // reads that say the same number, and near-misses of it (a character or two different, added or dropped)
      // (counted, not weighted: the reader's own confidence is often 0 even for a clean read)
      let same = 0, other = 0;
      for (const r of reads[k]) { if (r.fixedTo === c.v) continue; if (r.v === c.v) same++; else if (Math.abs(r.v.length - c.v.length) <= 1 && editDist(r.v, c.v) <= 2) other++; }
      (trace.contest ||= {})[k] = [c.v, same, other];
      return !c.fit || other >= same * 0.5;
    };
    if (!p2done && (contested('model') || contested('serial'))) {
      perf.path += ' + plate close-up (split vote)';
      try {
        await plateClose(); live();
        // the lines again from the close-up's own labels (a slightly different cut reads differently), for split numbers
        const sk = { model: !contested('model'), serial: !contested('serial') };
        const jobs = all2.length ? linePlan(all2, sk, true) : [];
        if (jobs.length) await T('3 lines again, date', runAll(jobs));
      }
      catch (e4) { if (e4 === STALE) throw e4; }
      live();
    }
    // Every real model and serial number contains digits (chooseValue drops the rest: "FACTS", "SERIES"…).
    // ---- barcodes: a code's value counts only when it is clearly this plate's model or serial — it fits a decoder
    // format (of the plate's brand, when known) AND either agrees with the reader's own read of that number (a
    // character or two apart, or the same number with a short suffix such as "-U1" or a trailing "T") or sits right
    // next to that number's label. Part numbers, lot codes and web links never fill a field.
    const bcUsed = {}, bcLog = [];
    try {
      const codes = await Promise.race([bcP, new Promise(r => setTimeout(() => r(null), 400))]); live();
      if (codes && codes.length && self.HVACBarcode) {
        const close = (a, b) => a === b || (Math.abs(a.length - b.length) <= 2 && editDist(a, b) <= 2) || ((a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 3 && Math.min(a.length, b.length) >= 6);
        const labPool = [...all2, ...extraW, ...words1];
        const nearLabel = (k, bx) => {
          if (!bx) return false;
          const cx = bx.x + bx.w / 2, cy = bx.y + bx.h / 2, re = k === 'model' ? MODEL_LABEL : SERIAL_LABEL;
          return labPool.some(l => { if (!re.test(l.t)) return false; const h = l.bb.y1 - l.bb.y0; return cx > l.bb.x0 - h * 4 && cx < l.bb.x1 + h * 30 && cy > l.bb.y0 - h * 4 && cy < l.bb.y1 + h * 5; });
        };
        const brandNow = got.brand || '';
        for (let r of HVACBarcode.toReads(codes, { lib: LIB, brand: brandNow || null })) {
          const ks = r.kind === 'any' ? ['serial', 'model'] : [r.kind];
          for (const k of ks) {
            // a code that holds the model and the serial run together ("ABC12NA" + "1234567T", made-up): its model part, when
            // another read saw that model and the rest is a serial read of this plate
            if (k === 'model') {
              const head = reads.model.map(x => x.v).filter(v => v.length >= 5 && r.value.length > v.length + 4 && r.value.startsWith(v)).sort((a, b) => b.length - a.length)[0];
              const rest = head && r.value.slice(head.length);
              if (head && reads.serial.some(x => x.v.length >= 5 && (rest.startsWith(x.v) || x.v.startsWith(rest)))) r = { ...r, value: head, why: (r.why || '') + ' (model part of model+serial)' };
            }
            if (k === 'model' && svcRef(r.value) !== r.value) r = { ...r, value: svcRef(r.value), why: (r.why || '') + ' (service ref, model line kept)' };
            const fits = brandNow ? fieldsFit(k, r.value, brandNow) > 0 : fitBrands(k, r.value).size > 0;
            const agrees = reads[k].some(x => close(x.v, r.value)), near = nearLabel(k, r.box);
            // a code that itself tags the value as model / serial (ISO 15434 "P…"/"S…", "S/N:", a QR holding both)
            // counts too, but is only marked for checking unless the reader's own read agrees
            const tagged = r.kind !== 'any' && /labeled/.test(r.why || '');
            const ok = fits && (agrees || (near && r.kind !== 'any') || tagged);
            bcLog.push({ kind: k, format: r.format, value: r.value, why: r.why, fits, agrees, nearLabel: near, used: ok });
            if (!ok) continue;
            addRead(k, r.value, r.kind === 'any' ? 1.5 : 6, 'barcode (' + r.format + ')');
            bcUsed[k] = { ...r, agrees, near }; break;
          }
        }
      }
    } catch (e) { if (e === STALE) throw e; }
    trace.barcode = { stats: perf.barcode || null, codes: bcLog };
    const pick = { model: chooseValue('model', reads.model, got.brand, pickDate(dateCands, null)) };
    // The brand name read off the plate can be wrong ("TRANE" out of "Mitsubishi Electric Trane HVAC"): when the
    // model fits none of that brand's formats but well-backed reads fit another brand's, go with the model.
    let brandDoubt = false;
    if (got.brand && pick.model && !(pick.model.fit > 0)) {
      const alt = chooseValue('model', reads.model, '', pickDate(dateCands, null));
      if (alt && alt.fit > 0 && alt.support >= 1.5 && alt.swaps < 2) { const fb = fitBrands('model', alt.v); if (fb.size === 1) { pick.model = alt; got.brand = [...fb][0]; brandDoubt = true; } }
    }
    // No brand name read on the plate: a model that fits only one brand family's formats tells the brand, and the
    // serial is then held to that family's serial formats.
    const modelBrands = pick.model && pick.model.fit > 0 ? fitBrands('model', pick.model.v) : new Set();
    const serBrand = got.brand || (modelBrands.size === 1 && LIB.brands.find(b => b.id === [...modelBrands][0] && (b.serial || []).length) ? [...modelBrands][0] : '');
    pick.serial = chooseValue('serial', reads.serial, serBrand, pickDate(dateCands, null), pick.model && pick.model.v);
    // A number printed under or beside a listing mark (the Intertek / ETL control number, "Intertek 1234567") is never the
    // serial, however well it fits a plain all-digit format: its reads are dropped and the serial picked again.
    for (let tries = 0; tries < 2 && pick.serial && !locked.serial; tries++) {
      const bad = pick.serial.v, lm = listingMark([all2, extraW, words1], bad); if (!lm) break;
      (trace.dropped ||= []).push({ field: 'serial', why: lm });
      reads.serial = reads.serial.filter(r => HVACDecoder.clean(r.v) !== bad);
      pick.serial = chooseValue('serial', reads.serial, serBrand, pickDate(dateCands, null), pick.model && pick.model.v);
    }
    // A model code that holds only the base model (Goodman / Daikin QR codes leave off the trailing revision letters,
    // "…3010" for a plate printed "…3010AB"): two or more printed reads of the code plus 1–3 characters, in the same
    // format, are the full model.
    // (only those brands: other codes, such as Mitsubishi's QR, hold the whole model and more)
    const gd = id => id === 'goodman' || id === 'daikin';
    if (pick.model && !locked.model && bcUsed.model && pick.model.v === bcUsed.model.value && pick.model.fit > 0 && (!got.brand || gd(got.brand))) {
      const b = pick.model.v, longer = new Map();
      for (const r of reads.model) if (!/^barcode/.test(r.src || '') && r.v.length > b.length && r.v.length <= b.length + 3 && r.v.startsWith(b) && /^[A-Z0-9]+$/.test(r.v)) longer.set(r.v, (longer.get(r.v) || 0) + 1);
      const top = [...longer].sort((x, y) => y[1] - x[1])[0];
      if (top && top[1] >= 2 && [...fitBrands('model', b)].some(gd) && fitsRule('model', top[0], got.brand) >= pick.model.fit) {
        (trace.extended ||= {}).model = { from: b, to: top[0], why: 'code holds the base model', reads: top[1] };
        pick.model = { ...pick.model, v: top[0], alts: [b, ...pick.model.alts.filter(x => x !== top[0])].slice(0, 4) };
      }
    }
    // Carrier-family and Lennox plates print the model twice: the MODEL line, often with blanks shown as dashes
    // ("58XX4C070V17 —— 20", made-up), and the full PRODUCT number ("58XX4C070V171220"). The MODEL-line read (sometimes
    // with the number after its dashes glued on) can win the vote over the product number, which service records use.
    // A read that is the picked model with 1–6 more characters (at its end, or where the dashes were), in a format the
    // library is sure of for that brand, backed by a labelled PaddleOCR read or two reads, is taken instead. It is
    // "sure" only when two different reads saw it exactly (see prodLonger below).
    let prodLonger = null;
    if (pick.model && !locked.model && pick.model.fit > 0) {
      const P = pick.model.v, fam = ['carrier', 'lennox'].includes(got.brand) ? got.brand : !got.brand ? [...fitBrands('model', P)].find(b => b === 'carrier' || b === 'lennox') : null;
      if (fam) {
        const cP = canon(P), longer = new Map();
        for (const r of reads.model) {
          if (/^barcode/.test(r.src || '') || !/^[A-Z0-9]+$/.test(r.v)) continue;
          const d = r.v.length - P.length; if (d < 1 || d > 6) continue;
          const cE = canon(r.v);
          let hit = false;
          for (let i = P.length; i >= Math.min(P.length, 7) && !hit; i--) hit = cE.slice(0, i) === cP.slice(0, i) && cE.slice(r.v.length - (P.length - i)) === cP.slice(i);
          if (hit) longer.set(r.v, (longer.get(r.v) || 0) + (r.w || 1));
        }
        const top = [...longer].filter(([v]) => fitsRule('model', v, fam) > 0 && strongFit('model', v, fam)).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0];
        if (top && top[1] >= 2.4) {
          prodLonger = { from: P, to: top[0], w: +top[1].toFixed(2) };
          (trace.extended ||= {}).model = { from: P, to: top[0], why: 'longer read (product number)', w: prodLonger.w };
          pick.model = { ...pick.model, v: top[0], fit: fitsRule('model', top[0], fam), support: top[1], fixedFrom: null, swaps: 0, alts: [P, ...(pick.model.alts || []).filter(x => x !== top[0])].slice(0, 4) };
        }
      }
    }
    for (const k of ['model', 'serial']) if (locked[k]) pick[k] = { ...(chooseValue(k, reads[k].filter(r => r.v === locked[k]), k === 'serial' ? serBrand : got.brand, pickDate(dateCands, null)) || {}), v: locked[k], alts: [], fixedFrom: null };
    got.model = pick.model ? pick.model.v : ''; got.serial = pick.serial ? pick.serial.v : '';
    // How sure is each read? 'ok': it fits one of the brand's formats and at least two different reads saw exactly
    // that (and a serial agrees with the printed date, when there is one). 'check': it fits a format, but on thin
    // evidence — filled in, but marked for checking. 'guess': it fits no known format — offered, never filled in.
    const level = {};
    {
      const pdF = pickDate(dateCands, null);
      for (const k of ['model', 'serial']) {
        const c = pick[k]; if (!c) continue;
        const n = agreeing(k, c.v), br = k === 'serial' ? serBrand : got.brand;
        const dateOk = k !== 'serial' || !pdF || pdF.loose || dateFit(c.v, br, pdF) > 0;
        // a brand whose formats for this number aren't in the library: two matching reads make it worth filling in
        const noRules = br && !(LIB.brands.find(b => b.id === br) || {})[k]?.length;
        if (noRules) { level[k] = n >= 2 ? 'check' : 'guess'; continue; }
        // a serial with no brand to hold it to (none on the plate, and the model doesn't tell): many all-digit
        // formats fit almost anything, so it is only ever marked for checking
        let sure = c.fit > 0 && n >= 2 && dateOk && !contested(k) && strongFit(k, c.v, br);
        if (k === 'serial' && !br) {
          const sb = fitBrands('serial', c.v);
          sure = sure && modelBrands.size > 0 && [...sb].some(b => modelBrands.has(b));
        }
        // the serial's brand comes only from a model that a single read saw (no brand on the plate): the brand is a
        // guess, so the serial held to its formats is "check" at most
        if (k === 'serial' && !got.brand && br && pick.model && agreeing('model', pick.model.v) < 2 && (pick.model.support || 0) < 2.3) sure = false;
        // two or more look-alike swaps were needed to make it fit: never more than "check"
        if (c.swaps >= 2) sure = false;
        // a serial chosen over a one-character-shorter or -longer read by its usual length: never more than "check"
        if (c.lenSplit) sure = false;
        // a number taken over a winner that fits no format (chooseValue's fitFallback): never more than "check"
        if (c.fitFallback) sure = false;
        // filled in but marked: it fits a format and more than one read backs it (for a model, one clean read of a
        // well-known format is enough). Anything thinner is only offered, so a wrong number never sits in the field.
        const vb = valueBox([all2, extraW, words1], c.v), tall = vb ? vb.y1 - vb.y0 : 0;
        const strong = strongFit(k, c.v, br);
        // (a single read, however clean it looks, is only offered: on real plates those were wrong or cut short
        // about half the time)
        let backed = n >= 2 || (c.support || 0) >= 2.3;
        // two close reads at different sizes that saw exactly this, with no look-alike swaps, in a format the library
        // is sure of (their confidence is often low on monospace / typewriter print even when every letter is right)
        const closeSizes = new Set(reads[k].filter(r => r.v === c.v && r.th && /close read$/.test(r.src)).map(r => r.th)).size;
        if (closeSizes >= 2 && !c.swaps && strong) backed = true;
        // the fitFallback number: one exact read in a format of the plate's brand the library is sure of is enough to
        // fill it in as "check" (the number that out-voted it fits nothing and would only have been offered)
        if (c.fitFallback && strong && !c.swaps && (c.support || 0) >= 1.2) backed = true;
        // a model whose format ends in a 3-digit series printed apart ("GS6-40-BCT 300", made-up): reads that stopped
        // before the series back the full value too (the cut-short form only fits a 'low' format) — 'check' at most
        if (!backed && k === 'model' && strong && seriesCut(c.v, br) && n + agreeing(k, c.v.slice(0, -3)) >= 2) { backed = true; sure = false; }
        // a serial with no brand to hold it to, or one that only fits a loose format ("any 7 digits"), needs two reads
        if (k === 'serial' && (!br || !strong)) backed = n >= 2;
        if (brandDoubt && k === 'model') sure = false;
        // letters under ~14 px on the photo: 1/I, 0/O, 5/S, 2/Z can't be told apart, however many reads agree
        if (tall && tall < 14 && /[IOSZB]/.test(c.v)) sure = false;
        level[k] = sure ? 'ok' : c.fit > 0 && c.swaps < 3 && backed ? 'check' : 'guess';
        // a model that fits a format the library is sure of once 2-4 look-alike letters are read as digits, where every
        // one of those places can only hold a digit (condensed print reads 5 as S, 6 as G, 0 as D): filled in, marked
        // "check", never sure. On the job photos such models were right every time; serials are left out (their
        // all-digit formats force a digit almost anywhere, and those fixes were wrong).
        let forced = false;
        if (level[k] === 'guess' && k === 'model' && c.fit > 0 && c.swaps >= 2 && c.swaps <= 4 && strong && forcedSwaps(k, c.v, c.fixedFrom, br)) { level[k] = 'check'; forced = true; }
        // a model that starts with a known model stem of 7+ characters (models.txt), fits a format or is backed by more
        // than one read, and needed at most one look-alike swap: filled in, marked "check" (never sure)
        if (level[k] === 'guess' && k === 'model' && knownStem(c.v) >= 7 && (c.fit > 0 || (c.support || 0) >= 2) && (c.swaps || 0) <= 1) { level[k] = 'check'; (trace.knownStem ||= {}).model = knownStem(c.v); }
        // a model in a format the library doesn't know yet, read the same way again and again: filled in, marked
        if (level[k] === 'guess' && k === 'model' && !c.fit && (n >= 3 || (n >= 2 && (c.support || 0) >= 4)) && /[A-Z]/.test(c.v) && /\d/.test(c.v) && c.v.length >= 6 && (c.v.match(/[OISZQ]/g) || []).length < 3) level[k] = 'check';
        // the same for a serial: a number the brand's serial formats don't cover (new or unlisted formats), read exactly
        // the same way by three or more reads with strong backing, is filled in but marked — never "sure". (A lone or
        // twice-read number stays only offered: those were wrong far more often than right.)
        if (level[k] === 'guess' && k === 'serial' && !c.fit && n >= 3 && (c.support || 0) >= 4 && c.v.length >= 7 && c.v.length <= 16 &&
            (c.v.match(/\d/g) || []).length >= 5 && (c.v.match(/[OISZQ]/g) || []).length < 2 && !(pick.model && pick.model.v === c.v)) level[k] = 'check';
        // a code that passed the checks above is an exact digital read of this number
        // a serial PaddleOCR read beside its label, in a known format with no look-alike swaps, and its closer reads all
        // agreeing: filled in, marked "check" (on the job photos 10 such were right, 5 wrong)
        if (level[k] === 'guess' && k === 'serial' && c.fit > 0 && !c.swaps && (c.support || 0) >= 5 && !(trace.ppCloseSplit && trace.ppCloseSplit.serial) &&
            reads.serial.some(r => r.src === 'pp whole photo' && r.w >= 2.4 && r.v === c.v)) { level[k] = 'check'; (trace.ppOnly ||= {}).serial = true; }
        if (level[k] === 'ok' && trace.ppCloseSplit && trace.ppCloseSplit[k]) { level[k] = 'check'; ((trace.levelWhy ||= {})[k] ||= {}).ppCloseSplit = true; }
        if (bcUsed[k] && c.v === bcUsed[k].value && c.fit > 0) level[k] = bcUsed[k].agrees || bcUsed[k].near ? 'ok' : 'check';
        if (locked[k] && c.v === locked[k]) level[k] = 'ok';
        (trace.levelWhy ||= {})[k] = { n, tall: Math.round(tall), fit: +(c.fit || 0).toFixed(2), strong: strongFit(k, c.v, br), swaps: c.swaps, dateOk, contested: contested(k), br: br || '', support: +(c.support || 0).toFixed(2), ...(forced ? { forced: true } : {}) };
      }
      // Serial checks that need the words' places on the photo (the reads above only count agreeing values):
      if (pick.serial && level.serial && !locked.serial) {
        const c = pick.serial, br = serBrand, pool = [all2, extraW, words1], lw = (trace.levelWhy ||= {}).serial ||= {};
        const bcSer = bcUsed.serial && bcUsed.serial.value === c.v;
        // a digit sitting where the same format also takes a letter followed only by digits ("…0915Z04321" read as
        // "…0915204321"): 2/Z, 5/S, 8/B, 0/O, 1/I and 6/G there can't be told apart by the formats — never "sure"
        const ls = !bcSer && level.serial === 'ok' && letterSlotDoubt(c.v, br);
        if (ls) { lw.letterSlot = ls; level.serial = 'check'; }
        // a number printed beside or under another label (ITEM ID, PART NO., CODE…) rather than the serial's own: never "sure"
        const ol = level.serial === 'ok' && !bcUsed.serial && otherLabelNear(pool, got.serial);
        if (ol) { lw.otherLabel = ol; level.serial = 'check'; }
        // I / O where the brand's format also takes 1 / 0 (and a number not yet sure): the digit — serials hardly ever
        // use I or O, and the reader can't tell them apart from 1 and 0 in small print. Stays "check" at most.
        const io = !bcSer && level.serial !== 'ok' && ioDigit(got.serial, br);
        if (io) { lw.ioDigit = true; pick.serial = { ...pick.serial, v: io, fixedFrom: pick.serial.fixedFrom || got.serial }; got.serial = io; }
      }
      // a number that one of the fallback reads (local cut, label block) gave, and that fewer than two other reads saw:
      // never shown as sure (other fields on the plate keep their own level)
      for (const k of ['model', 'serial']) if (plateFb && level[k] === 'ok' && !locked[k]) { level[k] = 'check'; ((trace.levelWhy ||= {})[k] ||= {}).fallback = 'plate'; }
      // (reads carried over from the photo as it was count as fallback reads too when a fallback read gave that number)
      const fbCarried = { model: new Set((carry && carry.fbV && carry.fbV.model) || []), serial: new Set((carry && carry.fbV && carry.fbV.serial) || []) };
      for (const k of ['model', 'serial']) if (level[k] === 'ok' && !locked[k] && pick[k] && fbV[k].has(pick[k].v)) {
        const others = new Set(reads[k].filter(r => r.v === pick[k].v && r.src !== 'whole photo (local cut)' && !(fbLine[k] && srcKey(r.src) === k + ' line') && !(r.src === 'straight photo' && fbCarried[k].has(r.v))).map(r => srcKey(r.src))).size;
        if (others < 2) { level[k] = 'check'; ((trace.levelWhy ||= {})[k] ||= {}).fallback = true; }
      }
      // A model taken from a barcode that the printed reads see only without its last 1–3 characters (a QR code that holds
      // the service reference, e.g. the model + "-U1"): which of the two the records use differs, so "check" at most.
      if (level.model === 'ok' && !locked.model && pick.model && reads.model.some(r => /^barcode/.test(r.src) && r.v === pick.model.v)
        && !reads.model.some(r => !/^barcode/.test(r.src) && r.v === pick.model.v)
        && reads.model.some(r => !/^barcode/.test(r.src) && r.v.length >= 5 && pick.model.v.length - r.v.length >= 1 && pick.model.v.length - r.v.length <= 3 && pick.model.v.startsWith(r.v))) {
        level.model = 'check'; ((trace.levelWhy ||= {}).model ||= {}).codeLonger = true;
      }
      // Goodman / Daikin models end in revision letters ("…3610AA") that their formats leave optional: a model that a
      // printed read also shows with 1–3 more letters or digits after it may be that model cut short, so "check" at most.
      if (level.model === 'ok' && !locked.model && pick.model && gd(got.brand)
        && reads.model.some(r => !/^barcode/.test(r.src) && r.v.length > pick.model.v.length && r.v.length <= pick.model.v.length + 3 && r.v.startsWith(pick.model.v) && /^[A-Z0-9]+$/.test(r.v))) {
        level.model = 'check'; ((trace.levelWhy ||= {}).model ||= {}).cutShort = true;
      }
      // (the same when the model comes only from the plate's code: Goodman / Daikin codes leave the revision letters off)
      if (level.model === 'ok' && !locked.model && pick.model && gd(got.brand) && reads.model.some(r => /^barcode/.test(r.src) && r.v === pick.model.v)
        && !reads.model.some(r => !/^barcode/.test(r.src) && r.v === pick.model.v)) {
        level.model = 'check'; ((trace.levelWhy ||= {}).model ||= {}).codeOnly = true;
      }
      // a product number taken over the picked MODEL-line read: "sure" only when two different reads saw it exactly
      if (prodLonger && pick.model && pick.model.v === prodLonger.to && level.model === 'ok' && agreeing('model', prodLonger.to) < 2) {
        level.model = 'check'; ((trace.levelWhy ||= {}).model ||= {}).prodLonger = true;
      }
      trace.level = { ...level };
    }
    // Not sure of a number, and the text at its label runs 3° or more off level (the line reads cut a tilted line
    // short): read the straightened photo too, with everything read so far carried over and voted together.
    if (tiltOk && !(level.model === 'ok' && level.serial === 'ok') && tiltNow().at && tilt.rms <= 4.5) {
      const kk = tilt.W / W, mid = b => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
      const spots = [...all2, ...extraW, ...words1].filter(x => MODEL_LABEL.test(x.t) || SERIAL_LABEL.test(x.t)).map(x => mid(x.bb));
      for (const k of ['model', 'serial']) if (lineBox[k]) spots.push(mid(lineBox[k]));
      const aMax = spots.length ? Math.max(...spots.map(([x, y]) => Math.abs(tilt.at(x * kk, y * kk)))) : 0;
      trace.tilt.atLabels = +aMax.toFixed(1);
      if (aMax >= 3) {
        const sb = {};
        for (const k of ['model', 'serial']) if (pick[k]) { const b = valueBox([all2, extraW, words1], pick[k].v) || lineBox[k]; sb[k] = { v: pick[k].v, bb: goodBox(b, W, H) ? b : null }; }
        return scan(file, { ...opts, first: null, tilt, carry: { why: `not sure, text at the labels ${aMax.toFixed(0)}° off level`, reads, dateCands, texts, brand: got.brand, boxes: sb, level: { ...level }, fbV: { model: [...fbV.model], serial: [...fbV.serial] }, plateFb } });
      }
    }
    // Fix-it feedback: a number that isn't sure (or fits nothing) tries the person's own learned look-alike swaps,
    // most-backed first. Taken only when it fits the brand's formats better; it is "check" at most, never "sure".
    for (const k of ['model', 'serial']) {
      const c = pick[k]; if (!c || !c.v || level[k] === 'ok' || locked[k]) continue;
      const hit = learnedSwap(k, c, k === 'serial' ? serBrand : got.brand, pickDate(dateCands, null)); if (!hit) continue;
      const lw = (trace.levelWhy || {})[k] || {};
      (trace.learned ||= {})[k] = { from: c.v, to: hit.v, swaps: hit.swaps, levelBefore: level[k] };
      pick[k] = { ...c, v: hit.v, fixedFrom: c.fixedFrom || c.v, fit: hit.fit, learned: hit, learnedFrom: c.v };
      got[k] = hit.v;
      level[k] = level[k] === 'check' || lw.n >= 2 || lw.support >= 2.3 ? 'check' : 'guess';
    }
    // Carrier-family plates print the model twice: "MODEL 58XX4C070V17" and "PRODUCT 58XX4C070V171310" (made-up) — the product
    // number is the full one (the model plus its series / revision), and it is what service records use. When a
    // PRODUCT line starts with the picked model (within two look-alike or dropped characters) and carries 1–4 more
    // characters that still fit the same format, those are added. Seen on one read only, it is "check" at most.
    if (pick.model && got.model && !locked.model && level.model && (got.brand === 'carrier' || fitBrands('model', got.model).has('carrier'))) {
      const m = got.model, tails = new Map();
      for (const x of texts) for (const line of String(x.t || '').toUpperCase().split('\n')) {
        const at = line.search(/PR[O0]DU(CT|IT)/); if (at < 0) continue;
        // the product number up to the first dash (a "-A" / "-8B" after it is left off), as whole words: the reader
        // often splits it ("58XX4C070V1 71310")
        const rest = line.slice(at).replace(/^\S*PR[O0]DU(CT|IT)\S*/, '').split(/[-—–~]/)[0];
        const toks = rest.split(/\s+/).map(normT).filter(Boolean);
        let pv = '', tail = null;
        for (const t of toks.slice(0, 3)) {
          pv += t;
          // the PRODUCT line holds just the model: nothing to add (and the next word is something else)
          if (pv.length === m.length && editDist(canon(pv), canon(m)) <= 2) break;
          if (pv.length <= m.length) continue;
          let best = null;
          for (const L of [m.length, m.length + 1, m.length - 1, m.length + 2, m.length - 2]) {
            if (L < 5 || L >= pv.length) continue;
            const d = editDist(canon(pv.slice(0, L)), canon(m)); if (d <= 2 && (!best || d < best.d)) best = { d, tail: pv.slice(L) };
          }
          if (best && best.tail.length <= 4) { if (best.tail.length <= 2 || /\d/.test(best.tail)) tail = best.tail; break; }
          if (pv.length > m.length + 4) break;
        }
        if (tail) tails.set(tail, (tails.get(tail) || 0) + 1);
      }
      const ranked = [...tails].sort((a, b) => b[1] - a[1]), top = ranked[0];
      if (top && !(ranked[1] && ranked[1][1] === top[1]) && fitsRule('model', m + top[0], 'carrier') >= fitsRule('model', m, 'carrier')) {
        (trace.extended ||= {}).model = { from: m, to: m + top[0], why: 'PRODUCT line', reads: top[1] };
        pick.model = { ...pick.model, v: m + top[0], alts: [m, ...(pick.model.alts || [])].slice(0, 4) };
        got.model = m + top[0];
        if (top[1] < 2 && level.model === 'ok') level.model = 'check';
      }
    }
    const serDec = got.serial && HVACDecoder.decode(LIB, { serial: got.serial, brand: got.brand || '' }).serials[0];
    got.plateDate = pickDate(dateCands, serDec);
    trace.dates = dateCands;
    let fixNote = '';
    const raw = {};
    for (const k of ['model', 'serial']) {
      const pk = pick[k]; raw[k] = pk && pk.fixedFrom || got[k];
      ds.readAlts[k] = pk ? pk.alts : [];
      if (pk && pk.learned) fixNote += `Changed the ${k} from ${pk.fixedFrom} to ${pk.v} — you’ve fixed ${pk.learned.swaps.map(s => s.from + ' vs ' + s.to).join(' and ')} before. `;
      else if (pk && pk.fixedFrom && pk.fixedFrom !== pk.v) fixNote += `Corrected the ${k} from ${pk.fixedFrom} to ${pk.v} to fit ${k === 'model' ? 'a known model format' : 'a known serial format'}. `;
    }
    trace.reads = reads; trace.fixNote = fixNote; trace.picked = { model: got.model, serial: got.serial, brand: got.brand || '', plateDate: got.plateDate || null };
    // Close-ups come from the value's own characters (closest read first), never from a guess.
    const passes = [all2, extraW, words1], lines = linesOf(data);
    const boxes = {}, crops = {};
    for (const [k, re] of [['model', MODEL_RE], ['serial', SERIAL_RE]]) {
      if (!got[k]) continue;
      const cands = [valueBox(passes, got[k]), raw[k] && raw[k] !== got[k] ? valueBox(passes, raw[k]) : null, lineBox[k], boxFor(lines, got[k], re)];
      // (a number only the read of the photo as it was saw: its box, moved onto the straightened photo)
      if (carry && wp && carry.boxes[k] && carry.boxes[k].bb && carry.boxes[k].v === got[k]) { const b = carry.boxes[k].bb, q = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(([x, y]) => wp.fwd(x, y)); cands.push({ x0: Math.min(...q.map(z => z[0])), y0: Math.min(...q.map(z => z[1])), x1: Math.max(...q.map(z => z[0])), y1: Math.max(...q.map(z => z[1])) }); }
      boxes[k] = cands.find(bb => goodBox(bb, W, H)) || null;
      // read from a barcode and no printed characters to show: the code itself is the close-up
      if (!boxes[k] && bcUsed[k] && bcUsed[k].box && got[k] === bcUsed[k].value) { const b = bcUsed[k].box; boxes[k] = { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h }; }
      if (boxes[k]) crops[k] = cropURL(color, boxes[k]);
    }
    let { refrig, scTarget } = chargeInfo(texts);
    let note = fixNote;
    // how much ordinary plate wording the whole-photo read made out (the same read every time, so rotations compare fairly)
    const q1 = readQuality(text1);
    // A rotated read only replaces a number when it fits the brand's formats (and the printed date) better.
    if (prev) {
      const brand = got.brand || prev.brand || ds.brand, pd = got.plateDate || prev.plateDate;
      const worseRead = q1 < prev.q * 0.8;
      const kept = [], changed = [];
      for (const k of ['model', 'serial']) {
        if (!prev[k]) continue;
        const oldBox = rotBox(prev.boxes[k], prev.rot, ds.rot, W0, H0);
        if (!got[k] || got[k] === prev[k]) { if (!got[k]) { got[k] = prev[k]; boxes[k] = oldBox; crops[k] = prev.crops[k]; } continue; }
        const sNew = valueScore(k, got[k], brand, pd), sOld = valueScore(k, prev[k], brand, pd);
        // replace only when the new number fits better and this way up didn't read the plate worse overall
        // (or the old number fit nothing at all)
        if ((sNew > sOld && (!worseRead || sOld <= 0)) || (sOld <= 0 && sNew === sOld && !worseRead)) { changed.push(k); continue; }
        ds.alt[k] = { v: got[k], box: boxes[k], crop: crops[k] };
        got[k] = prev[k]; boxes[k] = oldBox; crops[k] = prev.crops[k]; kept.push(k);
      }
      got.brand = got.brand || prev.brand; got.plateDate = got.plateDate || prev.plateDate;
      refrig = refrig || prev.refrig; scTarget = scTarget || prev.scTarget;
      note = (changed.length ? `The rotated read changed the ${changed.join(' and ')}. ` : '') +
        (kept.length ? `Kept the earlier read of the ${kept.join(' and ')} — it fits ${got.brand ? 'this brand’s' : 'a known'} format${got.plateDate ? ' and the printed date' : ''} at least as well, from a clearer read. ` : '') +
        (!changed.length && !kept.length && (prev.model || prev.serial) ? 'The rotated read found nothing better. ' : '') + (changed.length || !(prev.model || prev.serial) ? fixNote : '');
    }
    // the viewer shows the picked file itself when it wasn't turned (same picture and shape — the outlines are placed in
    // percent of the photo, so a shrunk read still lines up); only a rotated read is re-encoded
    const photo = !prev && !ds.rot && !wp && ds.img && /^image\/(jpeg|png|webp|gif|bmp)$/.test(file.type || '') ? ds.img : await T('photo for viewer', photoURL(color)); live();
    ds.boxes = boxes; ds.crops = crops; ds.plateDate = got.plateDate ? { mo: got.plateDate.mo, y: got.plateDate.y } : null; ds.refrig = refrig; ds.scTarget = scTarget;
    ds.readQ = prev ? Math.max(prev.q, q1) : q1;
    ds.photo = photo; ds.photoW = W; ds.photoH = H; ds.photoRot = ds.rot; ds.img = photo;
    // kept for focused re-reads (Point to it / Re-check) and for read-error reports
    ds.canvas = color; ds.words = [...all2, ...extraW, ...words1];
    trace.final = { model: got.model || '', serial: got.serial || '', brand: got.brand || '', plateDate: ds.plateDate, refrig, scTarget, note: note.trim(),
      src: { model: bcUsed.model && got.model === bcUsed.model.value ? 'barcode' : 'ocr', serial: bcUsed.serial && got.serial === bcUsed.serial.value ? 'barcode' : 'ocr' } };
    trace.boxes = boxes;
    if (prev && ds.trace) trace.earlier = ds.trace.earlier || { passes: ds.trace.passes, final: ds.trace.final, rotation: ds.trace.rotation };
    ds.trace = trace;   // the same object: the background step below adds to it
    ds.unsure = {}; ds.guess = {}; ds.guessFits = {}; ds.readOf = {};
    for (const k of ['model', 'serial']) {
      if (!got[k]) continue;
      const same = prev && got[k] === prev[k] && prev.level;
      const lv = same ? ((pick[k] && pick[k].v === got[k] && level[k] === 'ok') || prev.level[k] === 'ok' ? 'ok' : 'check') : level[k] || 'check';
      const lw = (trace.levelWhy || {})[k] || {}, pk = pick[k];
      // what the photo read put here, for fix-it feedback (learnCommit) when the person changes it
      ds.readOf[k] = { read: got[k], raw: pk && pk.fixedFrom ? HVACDecoder.clean(pk.fixedFrom) : '', level: lv, conf: +(lw.support || 0).toFixed(2), how: ds.capture ? 'camera' : 'auto',
        brand: (k === 'serial' ? serBrand : got.brand) || got.brand || '', learnedSwaps: pk && pk.learned && pk.v === got[k] && pk.learnedFrom && pk.learnedFrom.length === got[k].length ? pk.learned.swaps : null };
      if (lv === 'guess') { ds.guess[k] = got[k]; ds.guessFits[k] = !!(pick[k] && pick[k].fit > 0); continue; }
      ds[k] = got[k];
      if (lv === 'check') ds.unsure[k] = 'check';
      // a learned swap changed it: the read as the reader saw it stays one tap away
      if (pk && pk.learned && pk.v === got[k] && pk.learnedFrom && !ds.alt[k]) ds.alt[k] = { v: pk.learnedFrom, box: boxes[k], crop: crops[k], asRead: true };
    }
    ds.scanned = { model: ds.model, serial: ds.serial };
    if (got.brand) { ds.brand = got.brand; ds.brandSrc = 'plate'; ds.brandName = ''; }
    // ---- Background refinement: charging info (subcooling target, refrigerant) and, when the date area's first read
    // found nothing or disagrees with the serial's own date, a second, larger date read. Only the date and the
    // charging info can change from here on — never the model or serial.
    // Where a line is: an anchor word, and the words on the same line within `left`/`right` letter heights of it.
    const lineAt = (kinds) => {
      const pool = [...all2, ...words1, ...extraW].filter(x => x.bb && x.bb.y1 - x.bb.y0 > 4);
      const sameLine = (x, o) => { const h = x.bb.y1 - x.bb.y0; return Math.abs((o.bb.y0 + o.bb.y1) / 2 - (x.bb.y0 + x.bb.y1) / 2) < h * 0.6 && (o.bb.y1 - o.bb.y0) < h * 2.2; };
      for (const { re, left, right, needNum } of kinds) for (const x of pool) {
        if (!re.test(x.t)) continue;
        const h = x.bb.y1 - x.bb.y0;
        const near = pool.filter(o => sameLine(x, o) && o.bb.x0 > x.bb.x0 - h * left && o.bb.x1 < x.bb.x1 + h * right);
        if (needNum && !/\d/.test(x.t) && !near.some(o => o !== x && o.bb.x1 <= x.bb.x0 + h && /\d/.test(o.n))) continue;   // "SC" needs a number before it
        // top and bottom from the typical word (one box that swallowed the next line must not make it two lines tall)
        const med = arr => arr.sort((p, q) => p - q)[arr.length >> 1], ok = near.filter(o => (o.bb.y1 - o.bb.y0) < h * 1.5);
        const bb = { x0: Math.min(...near.map(o => o.bb.x0)) - h * 0.8, x1: Math.max(...near.map(o => o.bb.x1)) + h * 0.8, y0: med(ok.map(o => o.bb.y0)), y1: med(ok.map(o => o.bb.y1)) };
        return { x0: Math.max(0, bb.x0), x1: Math.min(W, bb.x1), y0: bb.y0, y1: bb.y1 };
      }
      return null;
    };
    const SC_AT = [{ re: /^\d{0,3}°?F?SC$/, left: 6, right: 8, needNum: true }, { re: /^T[XK]V\)?$/, left: 10, right: 3 }, { re: /^CHART|^LITERAT|TERATURE$/, left: 18, right: 1 }];
    const REF_AT = [{ re: /^(HFC|HCFC|HFO|REFRIG)|^R-?4[1IL][0O]|^4[1IL][0O]A$/, left: 3, right: 14 }];
    // A focused single-line read of one spot. Word boxes from the big reads often take in half of the next line, so
    // after the box itself, bands about half its height are read from its middle outwards, until one gives a clear answer.
    const lineRead = (name, bb, enough) => async wk => {
      (trace.lineBoxes ||= {})[name] = roundBox(bb);
      const h = bb.y1 - bb.y0;
      for (const [off, hh, th] of [[0, 1, 64], [0, 0.55, 40], [0.15, 0.55, 40], [-0.15, 0.55, 40], [0.3, 0.55, 40], [0.45, 0.55, 40], [-0.3, 0.55, 40]]) {
        const b2 = { x0: bb.x0, x1: bb.x1, y0: Math.max(0, bb.y0 + off * h), y1: Math.min(H, bb.y0 + (off + hh) * h) };
        const { c } = cropForRead(color, b2, th, 0, false); live();
        const r = (await rec(wk, c, { tessedit_pageseg_mode: '7' }, { text: true })).data; live(); perf.reads++;
        const t = (r.text || '').toUpperCase().trim();
        texts.push({ t, w: 1.5, src: name });
        ds.ocrText = `${name} (${off}/${hh}): ${t}\n` + ds.ocrText;
        trace.passes.push({ name, band: [off, hh], size: th, text: t });
        if (enough(t)) break;
      }
    };
    const strongSC = () => scCands(texts.map(x => x.t).join('\n'), 1, '').some(c => c.sc >= 8);
    const strongRef = () => refCands(texts.map(x => x.t).join('\n'), 1, '').some(c => c.sc >= 3);
    const dw = dateWord(), fromArea = dateCands.some(c => c.src === 'date area');
    const needDate = dw && !dateSizes.has(96) && (!fromArea || !dateAgrees(got.plateDate, serDec));
    const noDate = !dateCands.length && !dw;     // no date and no date label seen yet: the close-up may find one
    const background = async () => {
      let scB = strongSC() ? null : lineAt(SC_AT), refB = strongRef() ? null : lineAt(REF_AT);
      // the whole-plate close-up wasn't needed for the numbers, but its words help find (and read) these lines
      if (((!strongSC() && !scB) || (!strongRef() && !refB) || (needDate && !fromArea) || noDate) && !p2done) {
        await plateClose(); live();
        ds.words = [...all2, ...extraW, ...words1];
        if (!strongSC()) scB = lineAt(SC_AT);
        if (!strongRef()) refB = lineAt(REF_AT);
      }
      const jobs = [];
      if (scB && !strongSC()) jobs.push(lineRead('subcooling line', scB, t => scCands(t, 1, '').some(c => c.sc >= 8)));
      if (refB && !strongRef()) jobs.push(lineRead('refrigerant line', refB, t => refCands(t, 1, '').some(c => c.sc >= 3)));
      const dw2 = dateWord();
      if (needDate || (noDate && dw2)) {
        // the close-up may have found the "DATE" word itself (or found it somewhere else): read there first
        const d = dw2 && (!dw || !sameSpot(dw2, dw)) ? dw2 : dw;
        jobs.push(async wk => {
          if (d !== dw) { const n0 = dateCands.length; await dateJob(d, 64)(wk); if (dateCands.length > n0) return; }
          // the label's own line (and, for "MFR" over "DATE", the line below), read as single lines
          const dh = d.bb.y1 - d.bb.y0;
          for (const dy of /^DATE/.test(d.t) ? [0] : [0, 1.15]) {
            const bb = { x0: Math.max(0, d.bb.x0 - dh * 0.3), x1: Math.min(W, d.bb.x1 + dh * 6), y0: d.bb.y0 + dh * dy, y1: Math.min(H, d.bb.y1 + dh * dy) };
            let hit = null;
            await lineRead('date line', bb, t => !!(hit = parseDate(t, 'date line')))(wk);
            if (hit) break;
          }
        });
      }
      if (jobs.length) await runAll(jobs);
    };
    const refineNeeded = needDate || noDate || !strongSC() || !strongRef();
    ds.busy = false; ds.refining = refineNeeded; progressFn = null;
    if (wp) note = 'The plate was at an angle, so the photo was straightened to read it. ' + note;
    if (opts.autoRot) note = 'The photo was sideways, so it was turned to read it. ' + note;
    // the same photo may be a thermostat (back label, or on the wall): show its card with the installer steps
    if (window.HVACTstat) try {
      await HVACTstat.load();
      const f = HVACTstat.fromScan(ds.tsText || '', got.model && fieldsFit('model', HVACDecoder.clean(got.model), got.brand || '') > 0 ? got.model : '', got.model || '');
      if (f) { ds.tstat = f; trace.tstat = f.cands.slice(0, 3).map(c => c.t.id); }
    } catch (e) {}
    if (ds.tstat && !ds.tstat.byModel && !(got.model || got.serial)) { ds.status = 'This looks like a thermostat — pick yours below. For the exact model, photograph the label on the back (slide it off its wall plate).'; }
    else if (ds.tstat && ds.tstat.byModel && !got.serial) { ds.status = 'Thermostat found — its installer and test-mode steps are below.'; }
    else ds.status = got.model || got.serial ? note + 'Check the numbers below against the close-ups — the reader can confuse O/0, I/1, S/5, A/4 and B/8.'
      : 'Couldn\'t find MODEL or SERIAL labels. Try a closer, straighter photo, tap Rotate, use “Point to it” on the photo, or type the numbers in.';
    perf.toResult = Math.round(performance.now() - t0);
    shareStart();
    draw();
    // bring the filled-in numbers and their close-ups into view
    const mf = document.getElementById('dec-model'), tsh = document.getElementById('tstat-host');
    // a thermostat: bring its card into view, not the model/serial check (unless a rating-plate serial was read too)
    if (ds.tstat && tsh && !tsh.hidden && !(got.serial && fieldsFit('serial', HVACDecoder.clean(got.serial), got.brand || '') > 0)) { const r = tsh.getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight * 0.35) scrollBy({ top: r.top - 12, behavior: 'smooth' }); }
    else if (mf && (got.model || got.serial)) { const r = mf.closest('div').getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight * 0.5) scrollBy({ top: r.top - 12, behavior: 'smooth' }); }
    const finishCharge = () => {
      const ci = chargeInfo(texts);
      trace.charge = { sc: ci.scCands, refrig: ci.refCands };
      const pd = pickDate(dateCands, serDec);
      ds.plateDate = pd ? { mo: pd.mo, y: pd.y } : (prev && prev.plateDate) || null;
      ds.refrig = ci.refrig || (prev && prev.refrig) || null;
      ds.scTarget = ci.scTarget || (prev && prev.scTarget) || null;
      trace.final = { ...trace.final, plateDate: ds.plateDate, refrig: ds.refrig, scTarget: ds.scTarget };
      trace.dates = dateCands;
    };
    if (refineNeeded && (got.model || got.serial || dw)) {
      try { await T('5 details (background)', background()); live(); }
      catch (e) { if (e === STALE || my !== scanId) return; }
      if (my !== scanId) return;
      finishCharge();
      ds.refining = false; perf.total = Math.round(performance.now() - t0);
      draw();
    } else { finishCharge(); ds.refining = false; perf.total = perf.toResult; if (refineNeeded) draw(); }
  } catch (e) {
    if (e === STALE || my !== scanId) return;     // cancelled or replaced: leave the form alone
    ds.busy = false; ds.refining = false; progressFn = null;
    if (e && e.message === 'photo') ds.status = e.heic ? `Couldn’t open that photo (${e.detail}). HEIC/HEIF photos may not open here — take a new photo, or set the camera to save JPEG.`
      : 'This photo file looks damaged or isn’t a picture this phone can open — try another photo.';
    else { ds.status = 'The text reader couldn’t load, so you’ll need to type the numbers in. Details: ' + String(e && (e.message || e) || 'unknown').slice(0, 160); stopWorker(); }
    draw();
  }
}

// ---------- colour-coded segments ----------
// Clearly different hues by default — no two kinds share a colour family (user can still change them).
const DEF_COLORS = { year: '#e4002b', date: '#ff8a00', plant: '#8d6e63', brand: '#a0522d', type: '#1f6fff', series: '#d63384',
  capacity: '#1e9e48', efficiency: '#00a3a3', electrical: '#e0b000', refrigerant: '#7cb800', fuel: '#ff6f61', airflow: '#8e44ad',
  feature: '#5d6d7e', revision: '#9aa0a6', other: '#c0c4c8' };
function loadColors() { let c = {}; try { c = JSON.parse(localStorage.getItem('hvac-colors') || '{}'); } catch (e) {} return { ...DEF_COLORS, ...c }; }
function applyColors() { const c = loadColors(), r = document.documentElement.style; for (const k in c) r.setProperty('--c-' + k, c[k]); }
applyColors();
// Each run of characters carries its position (data-a … data-b, 0-based, end exclusive) so a table row can
// point at it. Neighbouring runs of the same kind get a gap and a different shade so they read as separate parts.
function segHTML(str, spans) {
  const cat = new Array(str.length).fill(null), grp = new Array(str.length).fill(null);
  for (const sp of [...(spans || [])].sort((a, b) => (b.end - b.start) - (a.end - a.start)))
    for (let i = sp.start; i < sp.end; i++) { cat[i] = sp.cat; grp[i] = sp.group; }
  let h = '', i = 0, prevCat = null, alt = false;
  while (i < str.length) {
    let j = i; while (j < str.length && cat[j] === cat[i] && grp[j] === grp[i]) j++;
    const t = esc(str.slice(i, j));
    if (cat[i]) { alt = cat[i] === prevCat ? !alt : false; h += `<span class="seg seg-${cat[i]}${alt ? ' seg-alt' : ''}" data-a="${i}" data-b="${j}">${t}</span>`; }
    else h += `<span class="seg-none">${t}</span>`;
    prevCat = cat[i]; i = j;
  }
  return `<div class="segs" aria-hidden="true">${h}</div>`;
}
const posText = sp => sp ? (sp.end - sp.start > 1 ? `chars ${sp.start + 1}–${sp.end}` : `char ${sp.start + 1}`) : '';
// sp = the characters this row was decoded from; tapping the row outlines them in the number above
const row = (label, value, cat, sp) => `<tr class="${cat ? 'r-' + cat : ''}"${sp ? ` data-a="${sp.start}" data-b="${sp.end}" tabindex="0"` : ''}><th><span class="dot"></span>${esc(label)}${sp ? `<span class="pos">${posText(sp)}</span>` : ''}</th><td>${esc(value)}</td></tr>`;
const spanOf = (spans, g) => (spans || []).find(x => x.group === g) || null;
function markSeg(el) {
  const card = el.closest('.dec-card'); if (!card) return;
  const was = el.classList.contains('on');
  card.querySelectorAll('.on').forEach(x => x.classList.remove('on'));
  if (was) return;
  const a = +el.dataset.a, b = +el.dataset.b;
  card.querySelectorAll('[data-a]').forEach(x => { if (+x.dataset.a < b && +x.dataset.b > a) x.classList.add('on'); });
}
function colorsPanel() {
  const c = loadColors(), names = Object.fromEntries(HVACDecoder.CATS);
  const p = document.createElement('div'); p.className = 'off-panel'; p.id = 'off-panel'; p.setAttribute('role', 'dialog');
  p.innerHTML = `<div class="off-card"><h3>Highlight colors</h3><p class="meta">Each kind of information keeps the same color for every brand and model.</p>
   <div class="col-grid">${Object.keys(DEF_COLORS).map(k => `<label class="col-row"><input type="color" data-col="${k}" value="${esc(c[k])}"><span class="seg seg-${k}">${esc(names[k] || k)}</span></label>`).join('')}</div>
   <button class="chip" id="col-reset">Reset to defaults</button> <button class="go" data-off-close="1">Done</button></div>`;
  document.body.appendChild(p);
  p.addEventListener('click', e => { if (e.target === p) p.remove(); });   // tap the dimmed backdrop to close
  p.addEventListener('input', e => { const k = e.target.dataset.col; if (!k) return; const cur = loadColors(); cur[k] = e.target.value; try { localStorage.setItem('hvac-colors', JSON.stringify(cur)); } catch (x) {} applyColors(); });
  p.querySelector('#col-reset').onclick = () => { try { localStorage.removeItem('hvac-colors'); } catch (x) {} applyColors(); p.querySelectorAll('[data-col]').forEach(i => { i.value = DEF_COLORS[i.dataset.col]; }); };
}

// ---------- "Report read error": re-check, point to it, or send a report ----------
const rp = { what: null, mode: null, recheck: null, sendState: '', json: '', queueN: 0, confirmDel: false, withPhoto: false };
const repCfg = () => { const c = window.HVAC_REPORT || {}; return { url: String(c.url || '').trim(), key: String(c.key || '') }; };
const getRepEmail = () => { try { return localStorage.getItem('hvac-report-email') || ''; } catch (e) { return ''; } };
const kindsOf = w => w === 'both' ? ['model', 'serial'] : w ? [w] : [];
function openReport() {
  Object.assign(rp, { what: null, mode: null, recheck: null, sendState: '', json: '', confirmDel: false });
  document.getElementById('off-panel')?.remove();
  const p = document.createElement('div'); p.className = 'off-panel'; p.id = 'off-panel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Report a read error');
  p.innerHTML = '<div class="off-card rep-card"></div>';
  document.body.appendChild(p);
  p.addEventListener('click', e => { if (e.target === p) p.remove(); });
  repDraw(); refreshQueueCount();
}
function repDraw() {
  const card = document.querySelector('#off-panel .rep-card'); if (!card) return;
  const ks = kindsOf(rp.what), cfg = repCfg(), native = !!(window.HVACNative && HVACNative.shareReport) || !!(navigator.share && navigator.canShare);
  const pick = ['model', 'serial', 'both'].map(k => `<button class="chip" data-rep-what="${k}" aria-pressed="${rp.what === k}">${k === 'both' ? 'Both' : k === 'model' ? 'Model' : 'Serial'}</button>`).join('');
  let body = '';
  if (rp.what) {
    const opt = (m, t, d, dis) => `<button class="rep-opt" data-rep-mode="${m}" aria-pressed="${rp.mode === m}"${dis ? ' disabled' : ''}><b>${t}</b><span>${d}</span></button>`;
    body += `<div class="rep-opts">
      ${opt('recheck', 'Re-check it', ds.canvas ? 'Read it again more carefully and pick the right one' : 'Needs a scanned photo', !ds.canvas)}
      ${opt('point', 'Point to it on the photo', ds.canvas ? 'Zoom in and drag a box over the number' : 'Needs a scanned photo', !ds.canvas)}
      ${opt('send', 'Send a report', 'Sends the photo and what the app read, so the reader can be fixed')}</div>`;
  }
  if (rp.what && rp.mode === 'recheck') body += recheckHTML(ks);
  if (rp.what && rp.mode === 'send') {
    const corr = ks.map(k => `<label class="off-lab">Correct ${k}<input class="rep-in" data-rep-fix="${k}" value="${esc(ds[k] || '')}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Type the ${k} as printed"></label>`).join('');
    body += `<div class="rep-send"><p class="meta">First type the ${ks.join(' and ')} the way ${ks.length > 1 ? 'they are' : 'it is'} printed on the plate, so the report shows what the app should have read.</p>${corr}`;
    if (cfg.url) body += `<p class="rep-note">Sends the photo and readings to the app developer's Google Drive.</p>
      <button class="go" id="rep-submit"${rp.sendState === 'sending' ? ' disabled' : ''}>${rp.sendState === 'sending' ? 'Sending…' : 'Submit report'}</button>`;
    else body += '<p class="meta">In-app reports aren’t set up yet.</p>';
    if (rp.sendState && rp.sendState !== 'sending') body += `<p class="rep-msg" role="status">${esc(rp.sendState)}</p>`;
    body += `<div class="rep-other"><h4>${native ? (cfg.url ? 'Or send by email or another app' : 'Send by email or another app') : (cfg.url ? 'Or copy the report' : 'Copy the report')}</h4>
      ${native ? `<label class="off-lab">Send reports to<input type="email" id="rep-email" value="${esc(getRepEmail())}" placeholder="Email address (optional)" autocomplete="email" inputmode="email"></label>
      <p class="rep-note">The photo and readings are shared only with the app you pick.</p>` : '<p class="meta">Copy it, then paste it into an email or message. Nothing is sent from here.</p>'}
      ${native ? '<button class="chip rep-wide" id="rep-share">Send by email / other app</button>'
        : `<button class="chip rep-wide" id="rep-copyshow">Show report to copy</button>
           ${rp.json ? `<label class="rep-chk"><input type="checkbox" id="rep-withphoto"${rp.withPhoto ? ' checked' : ''}> Include the photo (makes it much longer)</label>
           <textarea class="rep-json" id="rep-json" readonly aria-label="Report text">${esc(rp.json)}</textarea><button class="chip rep-wide" id="rep-copy">Copy</button>` : ''}`}
      </div></div>`;
  }
  if (rp.queueN) body += `<div class="rep-queue"><span>${rp.queueN} report${rp.queueN === 1 ? '' : 's'} waiting to send</span>${rp.confirmDel
    ? `<button class="chip" id="rep-qdel-yes">Delete ${rp.queueN === 1 ? 'it' : 'them'}</button><button class="chip" id="rep-qdel-no">Keep</button>`
    : `${cfg.url ? '<button class="chip" id="rep-qsend">Send now</button>' : ''}<button class="chip" id="rep-qdel">Delete</button>`}</div>`;
  card.innerHTML = `<h3>Report a read error</h3><p class="rep-q">What was wrong?</p><div class="chips rep-pick" role="group" aria-label="What was wrong">${pick}</div>${body}
    <button class="go rep-done" data-off-close="1">Done</button>`;
}
function recheckHTML(ks) {
  const r = rp.recheck;
  if (!r) return '';
  return ks.map(k => {
    const x = r[k];
    if (!x) return '';
    if (x.busy) return `<div class="rep-rc"><p class="meta" role="status">Re-checking the ${k}…</p></div>`;
    if (x.err) return `<div class="rep-rc"><p><b>${k === 'model' ? 'Model' : 'Serial'}:</b> ${esc(x.err)}</p><button class="chip" data-rep-point="${k}">Point to it on the photo</button></div>`;
    const opts = [x.v, ...x.alts].filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 5);
    return `<div class="rep-rc"><p><b>${k === 'model' ? 'Model' : 'Serial'}</b> — pick the one that matches the plate:</p>
      ${x.crop ? `<img class="rep-crop" src="${esc(x.crop.url)}" alt="Close-up of the ${k} on the photo">` : ''}
      <div class="rep-alts">${opts.map(v => `<button class="rep-alt" data-rep-use="${k}" data-v="${esc(v)}" aria-pressed="${v === ds[k]}">${esc(v)}${v === ds[k] ? ' <span>(current)</span>' : ''}</button>`).join('')}</div>
      <p class="meta">None right? <button class="linkbtn" data-rep-point="${k}">Point to it on the photo</button> or type it in the field.</p></div>`;
  }).join('');
}
async function runRecheck(ks) {
  rp.recheck = {};
  for (const k of ks) rp.recheck[k] = { busy: true };
  repDraw();
  for (const k of ks) {
    const bb = ds.boxes && ds.boxes[k];
    if (!bb || !ds.canvas) { rp.recheck[k] = { err: 'the app didn’t find where this number is on the photo.' }; repDraw(); continue; }
    if (ds.busy) { rp.recheck[k] = { err: 'a scan is still running — try again when it’s done.' }; repDraw(); continue; }
    try {
      const w = await getWorker(), h = bb.y1 - bb.y0;
      const wide = { x0: Math.max(0, bb.x0 - h * 1.5), x1: Math.min(ds.canvas.width, bb.x1 + h * 1.5), y0: bb.y0, y1: bb.y1 };
      const rs = [...await readSpot(w, ds.canvas, bb, { jobs: RECHECK_JOBS, holes: true }), ...await readSpot(w, ds.canvas, wide, { jobs: RECHECK_JOBS.slice(1, 5), holes: true })];
      const res = pickFromSpot(k, rs, bb);
      // also offer what the original scan weighed up
      const alts = [...res.alts, ...((ds.readAlts && ds.readAlts[k]) || [])].filter(v => v !== res.v);
      rp.recheck[k] = res.v ? { ...res, alts, crop: res.crop || ds.crops[k] } : { err: 'couldn’t read a number at that spot.' };
      (ds.userFixes ||= []).push({ field: k, how: 'recheck-read', read: res.v, alts, reads: res.texts, time: new Date().toISOString() });
    } catch (e) { rp.recheck[k] = { err: 'the reader couldn’t run: ' + String(e && e.message || e).slice(0, 80) }; }
    repDraw();
  }
}
// ----- building the report -----
function jpegOf(canvas, max, q) {
  const s = Math.min(1, max / Math.max(canvas.width, canvas.height));
  const c = document.createElement('canvas'); c.width = Math.round(canvas.width * s); c.height = Math.round(canvas.height * s);
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q).replace(/^data:[^,]*,/, '');
}
const repId = () => { const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'; let r = ''; const n = new Uint8Array(12); (self.crypto || {}).getRandomValues ? crypto.getRandomValues(n) : n.forEach((_, i) => { n[i] = Math.random() * 256; }); n.forEach(x => { r += a[x & 63]; }); return Date.now().toString(36) + '-' + r; };
function buildReport(withPhoto) {
  const t = ds.trace || {}, fin = t.final || {}, MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const id = repId(), wrong = kindsOf(rp.what);
  const brand = LIB && LIB.brands.find(b => b.id === ds.brand);
  const read = { model: (ds.scanned && ds.scanned.model) || fin.model || '', serial: (ds.scanned && ds.scanned.serial) || fin.serial || '', brand: fin.brand || '', plateDate: fin.plateDate || null };
  const closeups = {};
  for (const k of ['model', 'serial']) if (ds.crops && ds.crops[k]) closeups[k] = { box: roundBox(ds.boxes[k]), jpegBase64: ds.crops[k].url.replace(/^data:[^,]*,/, '') };
  const rep = {
    id, type: 'plate-read-error', install: installId(), appVersion: window.HVAC_VERSION || 'dev', time: new Date().toISOString(),
    device: { userAgent: navigator.userAgent, screen: `${screen.width}x${screen.height}@${devicePixelRatio || 1}` },
    wrong, read, corrected: { model: ds.model || '', serial: ds.serial || '' }, brand: ds.brand || '', brandName: brand ? brand.name : '',
    brandSource: ds.brandSrc || '', plateDateShown: ds.plateDate ? `${MONTHS[ds.plateDate.mo - 1]} ${ds.plateDate.y}` : '',
    fixNote: t.fixNote || '', status: ds.status || '',
    image: t.image ? { ...t.image, rotation: ds.photoRot || 0 } : null, boxes: Object.fromEntries(Object.entries(ds.boxes || {}).map(([k, b]) => [k, roundBox(b)])),
    passes: t.passes || [], reads: t.reads || null, dateCandidates: t.dates || [], earlier: t.earlier || null,
    userFixes: ds.userFixes || [], corrections: ds.corrections || [], ocrText: ds.ocrText || '', closeups,
    // charging info as read (subcooling target / refrigerant candidates) and how long each step took
    charging: { refrigerant: ds.refrig || null, scTarget: ds.scTarget || null, candidates: t.charge || null }, timing: t.perf || null,
    // how the photo was taken with "Scan with camera" (checks at the moment of capture, size, takePhoto or video frame)
    capture: ds.capture || null
  };
  const jpeg = ds.canvas ? jpegOf(ds.canvas, 2000, 0.85) : '';
  const jsonText = JSON.stringify(rep, null, 1);
  const subject = `Plate read error (${wrong.join(' + ') || 'unspecified'}) — ${rep.brandName || 'unknown brand'} ${rep.corrected.model || read.model}`.trim();
  const bodyText = [`HVAC app read-error report ${id}`, `App ${rep.appVersion} · ${rep.time}`, `Wrong: ${wrong.join(', ')}`,
    `App read  — model: ${read.model || '(none)'}  serial: ${read.serial || '(none)'}`, `Should be — model: ${rep.corrected.model || '(blank)'}  serial: ${rep.corrected.serial || '(blank)'}`,
    `Brand: ${rep.brandName || '(none)'}  Plate date: ${rep.plateDateShown || '(none)'}`, ...(rep.fixNote ? [`Note: ${rep.fixNote}`] : []), '', jpeg ? 'Details are in the attached JSON; the plate photo is attached as a JPEG.' : 'Details are in the attached JSON.'].join('\n');
  return { id, rep, jsonText, jpeg, subject, bodyText, withPhoto: withPhoto ? JSON.stringify({ ...rep, photoJpegBase64: jpeg }, null, 1) : null };
}
// ----- delivery: in-app submit (native or fetch), with an offline queue in IndexedDB -----
const pendingNative = {};
const prevOnNative = window.onNativeReport;
window.onNativeReport = (id, ok, message) => {
  const f = pendingNative[id]; if (f) { delete pendingNative[id]; f({ ok: !!ok, msg: message || '' }); }
  else if (typeof prevOnNative === 'function') prevOnNative(id, ok, message);
};
function deliver(r) {
  const { url, key } = repCfg();
  if (!url) return Promise.resolve({ ok: false, msg: 'not set up' });
  if (window.HVACNative && HVACNative.postReport) {
    return new Promise(res => {
      pendingNative[r.id] = res;
      // If the phone never answers (app paused, network stack hung), treat it as not sent so it stays queued.
      setTimeout(() => { if (pendingNative[r.id] === res) { delete pendingNative[r.id]; res({ ok: false, msg: 'No answer — will retry' }); } }, 150000);
      try { HVACNative.postReport(url, key, r.id, r.json, r.jpeg || ''); } catch (e) { delete pendingNative[r.id]; res({ ok: false, msg: String(e && e.message || e) }); }
    });
  }
  if (navigator.onLine === false) return Promise.resolve({ ok: false, msg: 'offline' });
  return fetch(url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key, type: 'report', id: r.id, json: r.json, jpeg: r.jpeg || '' }) })
    .then(res => (res.type === 'opaque' || res.ok) ? { ok: true } : { ok: false, msg: 'HTTP ' + res.status }, e => ({ ok: false, msg: String(e && e.message || e) }));
}
let dbP = null;
function repDB() {
  return dbP ||= new Promise((res, rej) => {
    if (!self.indexedDB) return rej(new Error('no storage'));
    const q = indexedDB.open('hvac-reports', 1);
    q.onupgradeneeded = () => { if (!q.result.objectStoreNames.contains('queue')) q.result.createObjectStore('queue', { keyPath: 'id' }); };
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  }).catch(e => { dbP = null; throw e; });
}
const tx = (mode, fn) => repDB().then(db => new Promise((res, rej) => { const t = db.transaction('queue', mode), st = t.objectStore('queue'); const out = fn(st); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }));
const qAll = () => tx('readonly', st => st.getAll());
async function enqueue(r) {
  await tx('readwrite', st => st.put({ id: r.id, t: Date.now(), json: r.json, jpeg: r.jpeg || '' }));
  const all = (await qAll()).sort((a, b) => a.t - b.t);
  if (all.length > 20) await tx('readwrite', st => { for (const x of all.slice(0, all.length - 20)) st.delete(x.id); });
}
async function refreshQueueCount() {
  try { rp.queueN = (await qAll()).length; } catch (e) { rp.queueN = 0; }
  if (document.querySelector('#off-panel .rep-card')) repDraw();
}
let draining = false;
async function drainQueue() {
  if (draining || !repCfg().url) return;
  draining = true;
  try {
    for (;;) {
      const all = (await qAll()).sort((a, b) => a.t - b.t); if (!all.length) break;
      const r = all[0], res = await deliver(r);
      if (!res.ok) break;
      await tx('readwrite', st => st.delete(r.id));
    }
  } catch (e) {} finally { draining = false; refreshQueueCount(); }
}
addEventListener('online', () => drainQueue());
setTimeout(drainQueue, 4000);
async function submitReport() {
  const b = buildReport(false);
  rp.sendState = 'sending'; repDraw();
  const r = { id: b.id, json: b.jsonText, jpeg: b.jpeg };
  const res = await deliver(r);
  if (res.ok) { rp.sendState = 'Sent — thank you. This helps fix the reader.'; drainQueue(); }
  else {
    try { await enqueue(r); rp.sendState = 'Saved — will send when you’re online.'; }
    catch (e) { rp.sendState = 'Couldn’t send or save the report (' + (res.msg || 'no connection') + '). Try “Send by email / other app” instead.'; }
  }
  await refreshQueueCount(); repDraw();
}
document.addEventListener('click', e => {
  if (!e.target.closest('#off-panel .rep-card')) return;
  const t = e.target.closest('button,[data-rep-what]'); if (!t) return;
  if (t.dataset.repWhat) { rp.what = t.dataset.repWhat; rp.recheck = null; rp.json = ''; rp.sendState = ''; if (rp.mode === 'recheck') runRecheck(kindsOf(rp.what)); else repDraw(); return; }
  if (t.dataset.repMode) {
    rp.mode = t.dataset.repMode; rp.json = ''; rp.sendState = '';
    if (rp.mode === 'recheck') { runRecheck(kindsOf(rp.what)); return; }
    if (rp.mode === 'point') { document.getElementById('off-panel')?.remove(); openZoom(kindsOf(rp.what)[0], kindsOf(rp.what)[0]); return; }
    repDraw(); return;
  }
  if (t.dataset.repPoint) { document.getElementById('off-panel')?.remove(); openZoom(t.dataset.repPoint, t.dataset.repPoint); return; }
  if (t.dataset.repUse) {
    const k = t.dataset.repUse, x = rp.recheck && rp.recheck[k], v = t.dataset.v;
    const box = x && x.v === v ? x.box : ds.boxes[k], crop = x && x.v === v ? x.crop : ds.crops[k];
    setField(k, v, box, crop, 'recheck'); repDraw(); return;
  }
  if (t.id === 'rep-submit') { submitReport(); return; }
  if (t.id === 'rep-share') {
    const b = buildReport(false);
    if (window.HVACNative && HVACNative.shareReport) {
      try { HVACNative.shareReport(getRepEmail(), b.subject, b.bodyText, b.jsonText, b.jpeg); rp.sendState = 'Opened the share sheet — pick your email or another app to send it.'; }
      catch (err) { rp.sendState = 'Couldn’t open the share sheet: ' + String(err && err.message || err).slice(0, 80); }
      repDraw(); return;
    }
    // Website: system share sheet with the report file and plate photo
    const files = [new File([b.jsonText], 'read-error-report.json', { type: 'application/json' })];
    if (b.jpeg) { try { const bin = atob(String(b.jpeg).replace(/^data:[^,]*,/, '')), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); files.push(new File([u], 'plate.jpg', { type: 'image/jpeg' })); } catch (e) {} }
    const em = getRepEmail(), text = (em ? 'To: ' + em + '\n\n' : '') + b.bodyText;
    const data = navigator.canShare({ files }) ? { title: b.subject, text, files } : { title: b.subject, text: text + '\n\n' + b.jsonText };
    navigator.share(data).then(() => { rp.sendState = 'Shared.'; repDraw(); }, err => { if (err && err.name !== 'AbortError') { rp.sendState = 'Couldn’t open the share sheet — use Copy instead.'; repDraw(); } });
    return;
  }
  if (t.id === 'rep-copyshow') { const b = buildReport(rp.withPhoto); rp.json = b.withPhoto || b.jsonText; repDraw(); document.getElementById('rep-json')?.focus(); return; }
  if (t.id === 'rep-copy') {
    const ta = document.getElementById('rep-json'); if (!ta) return;
    const done = ok => { t.textContent = ok ? 'Copied' : 'Select the text and copy it'; setTimeout(() => { if (t.isConnected) t.textContent = 'Copy'; }, 2500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(() => done(true), () => { ta.select(); done(document.execCommand && document.execCommand('copy')); });
    else { ta.select(); done(document.execCommand && document.execCommand('copy')); }
    return;
  }
  if (t.id === 'rep-qsend') { drainQueue(); return; }
  if (t.id === 'rep-qdel') { rp.confirmDel = true; repDraw(); return; }
  if (t.id === 'rep-qdel-no') { rp.confirmDel = false; repDraw(); return; }
  if (t.id === 'rep-qdel-yes') { rp.confirmDel = false; tx('readwrite', st => st.clear()).catch(() => {}).then(refreshQueueCount); return; }
});
document.addEventListener('input', e => {
  if (e.target.id === 'rep-email') { try { localStorage.setItem('hvac-report-email', e.target.value.trim()); } catch (x) {} }
  if (e.target.dataset && e.target.dataset.repFix) {
    const k = e.target.dataset.repFix; ds[k] = e.target.value; rp.json = '';
    const f = document.getElementById('dec-' + k); if (f) f.value = ds[k];
    clearTimeout(ds.t); ds.t = setTimeout(draw, 250);
  }
});
document.addEventListener('change', e => {
  if (e.target.id === 'rep-withphoto') { rp.withPhoto = e.target.checked; const b = buildReport(rp.withPhoto); rp.json = b.withPhoto || b.jsonText; repDraw(); }
});

// ---------- results ----------
const manMemo = new Map();
function results() {
  if (!LIB) return '<p class="empty">Loading decoder…</p>';
  if (!ds.model && !ds.serial) return '<p class="meta">Brand is detected automatically; pick it above if it isn’t.</p>';
  let r = HVACDecoder.decode(LIB, ds);
  // OCR-friendly retry: swap common misreads if nothing matched
  if (!r.serials.length && ds.serial && /[OIL]/.test(HVACDecoder.clean(ds.serial))) {
    const alt = HVACDecoder.clean(ds.serial).replace(/O/g, '0').replace(/[IL]/g, '1');
    const r2 = HVACDecoder.decode(LIB, { ...ds, serial: alt });
    if (r2.serials.length) { r = { ...r, serials: r2.serials, ambiguous: r2.ambiguous, fixed: alt }; }
  }
  const h = [];
  const top = r.serials[0];
  const brandId = ds.brand || r.models[0]?.brand.id || (!r.ambiguous && top?.brand.id) || '';
  const brand = LIB.brands.find(b => b.id === brandId);
  if (brand) {
    const picked = ds.brand && ds.brandSrc === 'picked' && ds.brandName ? brandOptions().find(o => o.id === brand.id && o.name === ds.brandName) : null;
    if (picked) h.push(`<div class="dec-brand"><span class="meta">Brand (picked)</span><h2>${esc(picked.name)}</h2><p class="meta">${esc(picked.family)} family — decoded with ${esc(brand.name)} formats</p></div>`);
    else h.push(`<div class="dec-brand"><span class="meta">${ds.brand ? (ds.brandSrc === 'plate' ? 'Brand (read from plate)' : 'Brand (picked)') : 'Detected brand'}</span><h2>${esc(brand.name)}</h2>${brand.aliases?.length ? `<p class="meta">Also sold as ${esc(brand.aliases.join(', '))}</p>` : ''}</div>`);
  }
  if (r.fixed) h.push(`<div class="box">Read the serial as <b>${esc(r.fixed)}</b> (swapped O→0, I/L→1).</div>`);
  // serial / date
  if (ds.serial) {
    const ser = brandId ? r.serials.filter(s => s.brand.id === brandId) : r.serials;
    if (!ser.length && HVACDecoder.clean(ds.serial).length < 6) {
      h.push(`<div class="box"><b>This serial looks too short.</b> Enter all of its characters — most serial numbers are 8 to 13 long.</div>`);
    } else if (!ser.length) {
      h.push(`<div class="box"><b>No date found in this serial${brand ? ' for ' + esc(brand.name) : ''}.</b> ${brand ? 'This format isn\'t in the library yet, or this brand doesn\'t encode the date in the serial.' : 'Pick the brand above to narrow it down.'}</div>`);
    } else {
      if (!brandId && r.ambiguous) h.push(`<div class="box warn">This serial fits more than one brand's format. Pick the brand above to be sure — candidates are listed below.</div>`);
      const shown = brandId ? ser.slice(0, 3) : ser.slice(0, 6);
      for (const s of shown) {
        const age = s.years?.length === 1 ? new Date().getFullYear() - s.years[0] : null;
        h.push(`<div class="dec-card"><span class="meta">${brandId ? (shown.length > 1 && !shown.every(x => x.date === shown[0].date) ? 'If this is a ' + esc(s.rule.cat === 'water' ? 'water heater' : 'furnace / AC / heat pump') : 'Manufactured') : esc(s.brand.name) + ' format'}</span>
        <div class="dec-date">${esc(s.date || 'Date not encoded')}</div>
        ${segHTML(r.fixed || r.serial, s.spans)}
        <table class="dec-t">${s.years ? row('Year', s.years.join(' or '), 'year', spanOf(s.spans, 'year')) : ''}${s.month ? row('Month', ['January','February','March','April','May','June','July','August','September','October','November','December'][s.month - 1], 'date', spanOf(s.spans, 'month')) : ''}${s.week ? row('Week', String(s.week), 'date', spanOf(s.spans, 'week')) : ''}${s.day ? row('Day', String(s.day), 'date', spanOf(s.spans, 'day')) : ''}${s.fields.map(f => row(f.label, f.value, f.cat, spanOf(s.spans, f.group))).join('')}</table>
        ${ds.plateDate ? `<p class="meta">Plate’s printed date: <b>${['January','February','March','April','May','June','July','August','September','October','November','December'][ds.plateDate.mo - 1]} ${ds.plateDate.y}</b>${s.years && !s.years.includes(ds.plateDate.y) ? ' — <b>doesn’t match the serial; trust the plate</b>' : ' ✓ matches'}</p>` : ''}
        ${age != null ? `<p class="dec-age">About ${age} year${age === 1 ? '' : 's'} old</p>` : ''}
        ${s.years?.length > 1 ? '<p class="meta">The year repeats in this format — use the equipment\'s style or the model to pick the right decade.</p>' : ''}
        <p class="meta">Format: ${esc(s.rule.label || s.rule.id)}${s.rule.confidence === 'low' ? ' · less certain' : ''}</p>
        ${s.rule.notes ? `<p class="meta">${esc(s.rule.notes)}</p>` : ''}</div>`);
        if (brandId && (shown.length < 2 || shown.every(x => x.date === shown[0].date))) break;
      }
    }
  }
  // model
  if (ds.model) {
    const ms = brandId ? r.models.filter(m => m.brand.id === brandId) : r.models;
    if (!ms.length) h.push(`<div class="box"><b>Model number not recognised${brand ? ' for ' + esc(brand.name) : ''}.</b> The nomenclature for this line isn't in the library yet.</div>`);
    else {
      const m = ms[0];
      h.push(`<div class="dec-card"><span class="meta">Model number</span><h3>${esc(m.rule.type || m.rule.label)}</h3>
      ${segHTML(r.model, m.spans)}
      <table class="dec-t">${m.fields.map(f => row(f.label, f.value, f.cat, spanOf(m.spans, f.group))).join('')}</table>
      <p class="meta">${esc(m.rule.label)}</p>${m.rule.notes ? `<p class="meta">${esc(m.rule.notes)}</p>` : ''}</div>`);
    }
  }
  if (ds.model && window.findManuals) {
    // (searching the manual list takes a noticeable moment on a phone; the page is redrawn often while typing and scanning)
    const key = HVACDecoder.clean(ds.model);
    let mans = manMemo.get(key);
    if (!mans) { mans = window.findManuals(ds.model).slice(0, 12); if (!window.manualsLoaded || window.manualsLoaded()) { if (manMemo.size > 50) manMemo.clear(); manMemo.set(key, mans); } }
    if (mans.length) h.push(`<h3>Manuals for this model</h3>${window.OfflineDocs && window.OfflineDocs.packButton ? window.OfflineDocs.packButton(mans, HVACDecoder.clean(ds.model)) : ''}<div class="links">${mans.map(window.manLink).join('')}</div>`);
  }
  if (ds.refrig || ds.scTarget) {
    h.push(`<div class="dec-card"><span class="meta">Charging info on the plate</span><table class="dec-t">${ds.refrig ? row('Refrigerant', ds.refrig, 'refrigerant') : ''}${ds.scTarget ? row('Target subcooling', ds.scTarget + ' °F', 'efficiency') : ''}</table><button class="go" id="dec-charge">Open charging tool with these</button></div>`);
  }
  // Error codes + test / diagnostic modes for this exact unit
  if (window.HVACUnit && (ds.model || r.model)) {
    if (!ds.unitWait) { ds.unitWait = 1; window.HVACUnit.onReady(() => draw()); }
    try { h.push(window.HVACUnit.html({ brandId: brandId || brand?.id, model: ds.model || r.model })); } catch (e) {}
  }
  // Recall notices are shown by unitinfo.js; redraw once their data has loaded
  if (window.HVACRecalls && !window.HVACRecalls.ready && window.HVACRecalls.onReady && !ds.recWait) { ds.recWait = 1; window.HVACRecalls.onReady(() => draw()); }
  if (brand && WARR) {
    const fam = WARR.brands.filter(x => x.id === brand.id || x.family === brand.id || (brand.aliases || []).some(a => a.toLowerCase() === (x.name || '').toLowerCase()));
    const seen = new Set(), links = [];
    for (const wb of fam) {
      for (const [kind, label] of [['lookup', 'Check warranty'], ['register', 'Register'], ['policy', 'Warranty terms']]) {
        const o = wb[kind]; if (!o || !o.url || seen.has(o.url + kind)) continue; seen.add(o.url + kind);
        links.push(`<a href="${esc(o.url)}" rel="noopener">${label}: ${esc(wb.name)}${kind === 'lookup' && o.by ? ` <span class="meta">(by ${esc(o.by)})</span>` : ''}</a>${o.note ? `<span class="meta">${esc(o.note)}</span>` : ''}`);
      }
      if (wb.phone) links.push(`<span class="meta">${esc(wb.name)} warranty phone: ${esc(wb.phone)}</span>`);
    }
    if (links.length) h.push(`<div class="dec-links"><h3>Warranty</h3>${links.slice(0, 10).join('')}</div>`);
  }
  if (brand) {
    h.push(`<div class="dec-links">${window.hasBrand && window.hasBrand(brand.id) ? `<button class="go" data-codes="${esc(brand.id)}">${esc(brand.name)} error codes</button>` : ''}
    ${brand.link ? `<a href="${esc(brand.link)}" rel="noopener">Double-check on Building-Center.org</a>` : ''}</div>`);
  }
  h.push('<p class="meta">Dates come from published serial formats and can be wrong for rebuilt units or unusual plants. Confirm with the manufacturer when it matters (warranty, recalls).</p>');
  return h.join('');
}

function draw() {
  const v = document.getElementById('view');
  if (!v || !document.getElementById('dec-res')) return;
  drawTstat();
  document.getElementById('dec-res').innerHTML = ds.tstat && ds.tstat.byModel && !ds.serial && !plateDecodes() ? '' : results();
  if (window.HVACSections) try { window.HVACSections.apply(document.getElementById('dec-res')); } catch (e) {}
  const st = document.getElementById('dec-scan');
  const thumb = ds.img ? `<button class="dec-imgbtn" data-zoom="all" aria-label="View whole photo"${ds.photo ? '' : ' disabled'}><span class="dec-pic"><img src="${esc(ds.img)}" alt="Rating plate photo" class="dec-img">${ds.photo && ds.img === ds.photo ? outlines() : ''}</span></button>` : '';
  if (ds.busy) {
    st.innerHTML = `${thumb}<div class="dec-prog"><p id="ocr-st" class="meta" role="status">${esc(progText())}</p><progress id="ocr-bar" max="1" value="${ds.overall || 0}" aria-label="Scan progress"></progress><button class="chip" id="dec-cancel">Cancel</button></div>`;
  } else {
    const alts = Object.entries(ds.alt || {}).filter(([k]) => ds.alt[k] && ds.alt[k].v !== ds[k]);
    st.innerHTML = ds.status ? `${thumb}${ds.photo ? '<button class="chip" data-zoom="all">View whole photo · zoom</button> ' : ''}<p id="ocr-st" class="meta">${esc(ds.status)}</p>${ds.refining ? '<p class="meta dec-refine" role="status"><span class="dec-spin" aria-hidden="true"></span>Checking details… (date and charging info may still update)</p>' : ''}${alts.map(([k, a]) => `<button class="chip" data-use-alt="${k}">Use the ${a.asRead ? '' : 'rotated '}read of the ${k}${a.asRead ? ' as seen' : ''}: ${esc(a.v)}</button> `).join('')}${ds.file ? '<button class="chip" id="dec-rot">Rotate and read again</button>' : ''}${ds.ocrText ? `<details><summary class="meta">Text the reader saw</summary><pre class="dec-pre">${esc(ds.ocrText)}</pre></details>` : ''}` : '';
  }
  for (const k of ['model', 'serial']) {
    const el = document.getElementById('dec-' + k); if (el && document.activeElement !== el) el.value = ds[k];
    const un = ds.unsure && ds.unsure[k] && ds[k], gs = ds.guess && ds.guess[k] && !ds[k] ? ds.guess[k] : '';
    if (el) { el.classList.toggle('dec-unsure', !!(un || gs)); if (un || gs) el.setAttribute('aria-describedby', 'unsure-' + k); else el.removeAttribute('aria-describedby'); }
    const unNote = un ? `<p class="dec-unsure-note" id="unsure-${k}">Not sure of this read — check it against the close-up.</p>`
      : gs ? `<p class="dec-unsure-note" id="unsure-${k}">Possible ${k}: <button class="chip dec-guess" data-use-guess="${k}">${esc(gs)}</button> ${ds.guessFits && ds.guessFits[k] ? 'Only one clear read of it, so it wasn’t filled in.' : `It doesn’t fit a known ${k} format, so it wasn’t filled in.`} Check it against the close-up, then tap it to use it or type the number.</p>` : '';
    const cz = document.getElementById('crop-' + k);
    const c = ds.crops && ds.crops[k];
    // letters 26–46 px tall on screen (the crop image itself has them ≥ 56 px): a very long number gets a crop wider than the box (it scrolls sideways), a short one isn't blown up
    if (cz) cz.innerHTML = unNote + (c ? `<button class="dec-crop" data-zoom="${k}" aria-label="Zoom into the ${k} number on the photo"><span class="dec-crop-in"><img src="${esc(c.url)}" alt="Close-up of the ${k} number on the plate" style="width:clamp(${Math.round(26 / c.textShare * c.aspect)}px, 100%, ${Math.round(46 / c.textShare * c.aspect)}px)"></span><span class="dec-crop-tip">Tap to zoom</span></button>`
      : (ds.photo && !ds.busy && !ds.boxes?.[k] ? `<p class="meta">${ds[k] ? `Couldn’t find the ${k} on the photo.` : `No ${k} read.`} <button class="linkbtn" data-point="${k}">Point to it on the photo</button></p>` : ''));
  }
  drawShareLine();
  const rb = document.getElementById('dec-report'); if (rb) rb.hidden = !(ds.photo || ds.trace) || ds.busy;
  const sel = document.getElementById('dec-brand'); if (sel) { sel.value = brandSelectValue(); if (window.HVACFav) HVACFav.sync(sel.parentNode.parentNode); }
}

// ---------- opt-in: share plate photos to improve reading ----------
// Off unless the person turns it on (one-time card on Decode, or the Settings tab). After a scan's numbers are
// confirmed, a crop of just the plate (re-encoded, so no EXIF/GPS) and the confirmed model/serial go to the app
// owner's Google Drive through the same receiver as read-error reports. "Wi-Fi only" (on by default) holds photos
// until the phone says it is on Wi-Fi; phones that don't say (iPhone Safari) wait for "Send now".
const SH = { waiting: 0, bytes: 0, sending: false, timer: 0, holdUntil: 0 };
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const shareOn = () => lsGet('share.enabled', '0') === '1';
const wifiOnly = () => lsGet('share.wifiOnly', '1') !== '0';
function installId() {
  let id = lsGet('hvac-install', '');
  if (!id) { id = repId().split('-')[1] + repId().split('-')[1].slice(0, 6); lsSet('hvac-install', id); }
  return id;
}
// 'wifi' | 'cellular' | 'unknown' (and whether the phone asked to save data)
function netKind() {
  const c = navigator.connection;
  if (!c || !c.type) return { kind: 'unknown', saveData: !!(c && c.saveData) };
  return { kind: c.type === 'wifi' || c.type === 'ethernet' ? 'wifi' : c.type === 'cellular' ? 'cellular' : c.type === 'none' ? 'none' : 'unknown', saveData: !!c.saveData };
}
const autoSendOK = () => { if (navigator.onLine === false) return false; if (!wifiOnly()) return true; const n = netKind(); return n.kind === 'wifi' && !n.saveData; };
let shDbP = null;
function shareDB() {
  return shDbP ||= new Promise((res, rej) => {
    if (!self.indexedDB) return rej(new Error('no storage'));
    const q = indexedDB.open('hvac-share', 1);
    q.onupgradeneeded = () => { if (!q.result.objectStoreNames.contains('queue')) q.result.createObjectStore('queue', { keyPath: 'id' }); };
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  }).catch(e => { shDbP = null; throw e; });
}
const stx = (mode, fn) => shareDB().then(db => new Promise((res, rej) => { const t = db.transaction('queue', mode), st = t.objectStore('queue'); const out = fn(st); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }));
const SHARE_MAX_N = 50, SHARE_MAX_BYTES = 25 * 1024 * 1024;
async function shareCount() {
  try { const all = await stx('readonly', st => st.getAll()); SH.waiting = all.length; SH.bytes = all.reduce((t, x) => t + (x.bytes || 0), 0); }
  catch (e) { SH.waiting = 0; SH.bytes = 0; }
  drawShareLine();
  return SH;
}
async function shareEnqueue(item) {
  await stx('readwrite', st => st.put(item));
  // keep at most 50 photos / 25 MB: the oldest go first
  const all = (await stx('readonly', st => st.getAll())).sort((a, b) => a.t - b.t);
  let n = all.length, bytes = all.reduce((t, x) => t + (x.bytes || 0), 0); const drop = [];
  for (const x of all) { if (n <= SHARE_MAX_N && bytes <= SHARE_MAX_BYTES) break; drop.push(x.id); n--; bytes -= x.bytes || 0; }
  if (drop.length) await stx('readwrite', st => { for (const id of drop) st.delete(id); });
  await shareCount();
}
// The plate's area: around the model/serial boxes and the plate wording the reader found, with a margin; the middle
// 80 % of the photo when nothing was found. Longest side ≤ 1600 px, JPEG through a canvas (no EXIF, no GPS), ≤ ~500 KB.
function plateCrop() {
  const src = ds.canvas; if (!src) return null;
  const W = src.width, H = src.height, bs = Object.values(ds.boxes || {}).filter(Boolean);
  let bb = null;
  if (bs.length) {
    const u = { x0: Math.min(...bs.map(b => b.x0)), y0: Math.min(...bs.map(b => b.y0)), x1: Math.max(...bs.map(b => b.x1)), y1: Math.max(...bs.map(b => b.y1)) };
    const h = Math.max(...bs.map(b => b.y1 - b.y0));
    // plate wording near the numbers widens the crop to the plate itself
    const near = (ds.words || []).filter(w => w.bb && w.n && w.n.length >= 3 && Math.abs((w.bb.y0 + w.bb.y1) / 2 - (u.y0 + u.y1) / 2) < h * 18 && w.bb.x1 > u.x0 - h * 20 && w.bb.x0 < u.x1 + h * 20 && (w.bb.y1 - w.bb.y0) < h * 2.5);
    const all = [u, ...near.map(w => w.bb)];
    bb = { x0: Math.min(...all.map(b => b.x0)) - h * 2, y0: Math.min(...all.map(b => b.y0)) - h * 2, x1: Math.max(...all.map(b => b.x1)) + h * 2, y1: Math.max(...all.map(b => b.y1)) + h * 2 };
  }
  if (!bb) bb = { x0: W * 0.1, y0: H * 0.1, x1: W * 0.9, y1: H * 0.9 };
  bb = { x0: Math.max(0, bb.x0), y0: Math.max(0, bb.y0), x1: Math.min(W, bb.x1), y1: Math.min(H, bb.y1) };
  const cw = bb.x1 - bb.x0, ch = bb.y1 - bb.y0; if (cw < 16 || ch < 16) return null;
  for (const [max, q] of [[1600, 0.8], [1600, 0.7], [1280, 0.7], [1024, 0.65]]) {
    const s = Math.min(1, max / Math.max(cw, ch)), c = document.createElement('canvas');
    c.width = Math.round(cw * s); c.height = Math.round(ch * s);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, bb.x0, bb.y0, cw, ch, 0, 0, c.width, c.height);
    const b64 = c.toDataURL('image/jpeg', q).replace(/^data:[^,]*,/, '');
    if (b64.length * 0.75 <= 500 * 1024 || max === 1024) return { b64, w: c.width, h: c.height, box: roundBox(bb), bytes: Math.round(b64.length * 0.75) };
  }
  return null;
}
// A scan's numbers count as confirmed when the person edited a field, used an offered read, or left them alone
// for 20 s — and only then, when the next photo is picked, Clear is tapped or Decode is left, a sample is queued.
let shareScan = null;
function shareStart() {
  shareScan = ds.trace && (ds.model || ds.serial || ds.tstat) ? { at: Date.now(), touched: false, done: false, read: { model: (ds.scanned && ds.scanned.model) || '', serial: (ds.scanned && ds.scanned.serial) || '' }, guess: { ...(ds.guess || {}) } } : null;
}
function shareFinish(why) {
  learnCommit('model'); learnCommit('serial');
  const s = shareScan; if (!s || s.done || !shareOn() || !ds.canvas) return;
  if (!(ds.model || ds.serial || ds.tstat)) return;
  if (!s.touched && Date.now() - s.at < 20000) return;   // not confirmed yet
  s.done = true;
  const crop = plateCrop(); if (!crop) return;
  const t = ds.trace || {}, fin = t.final || {};
  const conf = { model: HVACDecoder.clean(ds.model || ''), serial: HVACDecoder.clean(ds.serial || '') };
  const data = {
    install: installId(), kind: 'training-sample', appVersion: window.HVAC_VERSION || 'dev', time: new Date().toISOString(),
    brand: ds.brand || fin.brand || '', read: { model: s.read.model || s.guess.model || '', serial: s.read.serial || s.guess.serial || '' }, confirmed: conf,
    edited: { model: conf.model !== HVACDecoder.clean(s.read.model || ''), serial: conf.serial !== HVACDecoder.clean(s.read.serial || '') },
    readSource: (fin.src) || { model: 'ocr', serial: 'ocr' }, level: t.level || null, trigger: why,
    thermostat: ds.tstat ? { matches: ds.tstat.cands.slice(0, 3).map(c => c.t.id), byModel: !!ds.tstat.byModel, dateCode: ds.tstat.date ? ds.tstat.date.code : '' } : undefined,
    // fix-it feedback: the person's changes to what the photo read, when they looked like misreads (learn.js)
    corrections: (ds.corrections || []).map(c => ({ field: c.field, brandFamily: c.brandFamily, read: c.read, corrected: c.corrected, kind: c.kind, pairs: c.pairs.map(p => p.from + '>' + p.to), level: c.level, ocrConfidence: c.ocrConfidence, how: c.how })),
    learnedSwaps: t.learned || null,
    conditions: { image: t.image || null, rotation: ds.photoRot || 0, autoRotated: !!ds.autoRot, crop: { w: crop.w, h: crop.h, box: crop.box }, path: t.perf && t.perf.path || '' },
    timing: t.perf ? { toResult: t.perf.toResult || 0, total: t.perf.total || 0, reads: t.perf.reads || 0 } : null,
    device: { platform: (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '', userAgent: navigator.userAgent, screen: `${screen.width}x${screen.height}@${devicePixelRatio || 1}` }
  };
  const json = JSON.stringify(data);
  shareEnqueue({ id: repId(), t: Date.now(), json, jpeg: crop.b64, bytes: crop.bytes + json.length, tries: 0, next: 0 }).then(() => shareDrain(false)).catch(() => {});
}
async function shareSend(item) {
  const { url, key } = repCfg(); if (!url) return { ok: false };
  const body = JSON.stringify({ key, type: 'sample', id: item.id, json: item.json, jpeg: item.jpeg });
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body });
    let j = null; try { j = await r.json(); } catch (e) {}
    if (j && j.retryLater) return { ok: false, later: true };
    if (j && j.ok === false) return { ok: false };
    return { ok: r.ok || (j && j.ok) };
  } catch (e) {
    // the receiver may not allow reading its answer from this page: send it blind then (an opaque answer counts)
    try { const r = await fetch(url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body }); return { ok: r.type === 'opaque' || r.ok }; }
    catch (e2) { return { ok: false }; }
  }
}
// Send what's waiting: on its own only when allowed (sharing on, and Wi-Fi when Wi-Fi only); "Send now" any network.
async function shareDrain(manual) {
  if (SH.sending || !shareOn() || navigator.onLine === false) return SH;
  if (!manual && (!autoSendOK() || Date.now() < SH.holdUntil)) return shareCount();
  SH.sending = true; drawShareLine();
  try {
    for (;;) {
      const all = (await stx('readonly', st => st.getAll())).sort((a, b) => a.t - b.t);
      const item = all.find(x => manual || !x.next || x.next <= Date.now()); if (!item) break;
      const r = await shareSend(item);
      if (r.ok) { await stx('readwrite', st => st.delete(item.id)); window.HVACMetrics && HVACMetrics.event && HVACMetrics.event('training-sample-sent', 'Plate photo shared'); continue; }
      if (r.later) { SH.holdUntil = Date.now() + 15 * 60000; break; }    // the receiver is rate-limiting: try much later
      item.tries = (item.tries || 0) + 1; item.next = Date.now() + Math.min(3600000, 30000 * 2 ** item.tries);
      await stx('readwrite', st => st.put(item));
      break;
    }
  } catch (e) {} finally { SH.sending = false; }
  clearTimeout(SH.timer); SH.timer = setTimeout(() => shareDrain(false), 60000);
  return shareCount();
}
// a short line on Decode when photos are waiting and can't go on their own
function drawShareLine() {
  const el = document.getElementById('dec-share'); if (!el) return;
  el.innerHTML = shareCardHTML();
}
function shareCardHTML() {
  if (!lsGet('share.asked', '') && !shareOn() && ds.photo && !ds.busy && (ds.model || ds.serial)) {
    return `<div class="dec-share-card" role="region" aria-label="Help improve plate reading"><b>Help improve plate reading?</b>
      <p class="meta">When you turn this on, after you confirm a model and serial the app sends a crop of just the rating plate (not the whole photo) and the numbers you confirmed. Location and photo details are removed, there’s no name or account — only an anonymous ID for this phone. Only the app’s developer can see them, and you can turn it off anytime in the Settings tab. Photos go on Wi-Fi only unless you change that.</p>
      <div class="dec-btns"><button class="chip dec-share-on" data-share="on">Turn on</button><button class="chip" data-share="no">No thanks</button></div></div>`;
  }
  if (SH.justOn) return `<p class="meta dec-share-note">Thanks — plate sharing is on${wifiOnly() ? ' (Wi-Fi only)' : ''}. <a href="#about" data-share="settings">Settings tab</a></p>`;
  if (shareOn() && SH.waiting && !autoSendOK()) return `<p class="meta dec-share-note">${SH.waiting} plate photo${SH.waiting === 1 ? '' : 's'} waiting (about ${(SH.bytes / 1048576).toFixed(1)} MB). <button class="chip" data-share="send"${SH.sending ? ' disabled' : ''}>${SH.sending ? 'Sending…' : 'Send now'}</button></p>`;
  return '';
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-share]'); if (!b) return;
  const a = b.dataset.share;
  if (a === 'on') { lsSet('share.enabled', '1'); lsSet('share.asked', 'yes'); SH.justOn = true; shareStart(); window.HVACMetrics && HVACMetrics.event && HVACMetrics.event('share-on', 'Photo sharing turned on'); drawShareLine(); }
  else if (a === 'no') { lsSet('share.asked', 'no'); drawShareLine(); }
  else if (a === 'send') { shareDrain(true); }
  else if (a === 'settings') { SH.justOn = false; }
});
// leaving Decode (another tab, or the app goes to the background) finishes the current scan's sample
document.addEventListener('click', e => { const nb = e.target.closest && e.target.closest('nav button'); if (nb && nb.dataset.v !== 'decode') shareFinish('left decode'); }, true);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') shareFinish('app hidden'); });
addEventListener('pagehide', () => shareFinish('app closed'));
addEventListener('online', () => shareDrain(false));
if (navigator.connection && navigator.connection.addEventListener) navigator.connection.addEventListener('change', () => shareDrain(false));
setTimeout(() => { if (shareOn()) shareDrain(false); else shareCount(); }, 5000);
window.HVACShare = {
  status: () => ({ waiting: SH.waiting, bytes: SH.bytes, enabled: shareOn(), wifiOnly: wifiOnly(), network: netKind().kind, autoSend: autoSendOK(), sending: SH.sending }),
  sendNow: () => shareDrain(true),
  refresh: () => { SH.holdUntil = 0; return shareOn() ? shareDrain(false) : shareCount(); },
  _finish: why => shareFinish(why || 'test')   // for tests
};

window.redrawDecode = () => draw();
window.__hvacDecodeState = () => ds;   // for tests and diagnostics
window.__hvacT = {   // internals for the test scripts
  getWorker, prepImage, rec, wordsOf, plateRead, textTilt, localLines, cropLine, readLine, warpPlan, warpCanvas, holeCheck, unglue, loadLib, MODEL_LABEL, SERIAL_LABEL, chargeInfo, readSpot, cropForRead, fixConfusions, cheapest, chooseValue, valuesIn, shareEnqueue: x => shareEnqueue(x), shareState: () => SH, slotClass, learnedSwap };
// Brand picker: one entry per brand name (Carrier, Bryant, Payne, Heil, Tempstar…), each selecting its decoder
// family. Names come from each family's name and aliases; company-name variants ("Rheem Manufacturing Company") and
// product lines ("Infinity", "Performance") are left out. A name in two families gets a short qualifier.
const BRAND_SKIP = /\b(corporation|corp|company|manufacturing|industries|technologies|technology|international|inc|group|electronics|air conditioning|climate solutions|commercial|thermotechnology|home comfort|hvac|water heating|water heaters|unitary products|enterprises|built|wall-mount|ids|global|signature)\b|^(i-tec|q-tec|ge|bdp|jci|gmc|fhp|oem)$/i;
let BRAND_OPTS = null;
function brandOptions() {
  if (BRAND_OPTS || !LIB) return BRAND_OPTS || [];
  const key = n => n.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
  const byKey = new Map();
  const famName = b => b.name.replace(/\s*\(.*?\)\s*/g, ' ').split('/')[0].trim();
  for (const b of LIB.brands) {
    const names = [];
    const paren = (b.name.match(/\(([^)]*)\)/) || [])[1] || '';
    b.name.replace(/\s*\(.*?\)\s*/g, ' ').split('/').forEach(n => names.push(n));
    if (paren.includes(',')) paren.split(',').forEach(n => names.push(n));
    for (const a of b.aliases || []) if (!/\(/.test(a)) a.split(/[\/,]/).forEach(n => names.push(n));
    for (let n of names) {
      n = n.trim(); if (!n || n.length < 2) continue;
      if (BRAND_SKIP.test(n) || GENERIC_BRAND_WORDS.test(n) || (n.length <= 3 && n !== 'LG' && n !== 'ICP' && n !== 'GSW')) continue;
      const k = key(n), o = byKey.get(k) || { name: n, ids: [] };
      if (!o.ids.includes(b.id)) o.ids.push(b.id);
      byKey.set(k, o);
    }
  }
  // "Daikin AC", "Mitsubishi Electric", "Rheem-Ruud", "Toshiba Carrier": a longer form of a name already listed
  // for the same family is left out
  const all = [...byKey.entries()];
  for (const [k, o] of all) if (all.some(([k2, o2]) => k2 !== k && k.startsWith(k2) && o2.ids.some(i => o.ids.includes(i)))) byKey.delete(k);
  const out = [];
  for (const o of byKey.values()) for (const id of o.ids) {
    const b = LIB.brands.find(x => x.id === id);
    let label = o.name;
    if (o.ids.length > 1) label += ' (' + (/\(ducted\)/i.test(b.name) ? 'ducted' : id === 'daikin' ? 'ductless' : famName(b) + ' family') + ')';
    out.push({ value: id + '|' + o.name, id, name: o.name, label, family: famName(b) });
  }
  out.sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
  return (BRAND_OPTS = out);
}
// favorite manufacturers (favorites.js) first, in a "★ Favorites" group
function fillBrandSelect(sel) {
  const items = brandOptions().map(o => ({ value: o.value, label: o.label, name: o.name }));
  if (window.HVACFav) HVACFav.fillSelect(sel, items);
  else for (const o of items) sel.add(new Option(o.label, o.value));
}
if (window.HVACFav) HVACFav.onChange(() => { const sel = document.getElementById('dec-brand'); if (sel && sel.options.length > 1) { fillBrandSelect(sel); sel.value = brandSelectValue(); HVACFav.sync(); } });
// the option that shows a family when no single name was picked (brand read from the plate, or an old saved state)
const familyOption = id => { const b = LIB && LIB.brands.find(x => x.id === id); if (!b) return null; const f = b.name.replace(/\s*\(.*?\)\s*/g, ' ').split('/')[0].trim(); return brandOptions().find(o => o.id === id && o.name === f) || brandOptions().find(o => o.id === id); };
function brandSelectValue() {
  if (!ds.brand) return '';
  const o = ds.brandName && brandOptions().find(x => x.id === ds.brand && x.name === ds.brandName) || familyOption(ds.brand);
  return o ? o.value : '';
}
// Thermostats (app/thermostat.js) share the Decode photo buttons and model box: a thermostat read from the photo,
// or a thermostat model typed in the model box, shows its card (installer PIN, setup and test modes) above the results
function plateDecodes() { try { const r = HVACDecoder.decode(LIB, ds); return !!(r && ((r.models || []).length || (r.serials || []).length)); } catch (e) { return false; } }
let tsShown = '';
function drawTstat() {
  const host = document.getElementById('tstat-host'); if (!host || !window.HVACTstat) return;
  if (ds.tsNoWords) { if (tsShown !== 'nowords') { tsShown = 'nowords'; host.hidden = false; host._tsInner = false; HVACTstat.showNoWords(host); } return; }
  let f = ds.tstat;
  // typed model: only a thermostat model number (not words) and only when it isn't a rating-plate model
  if (!f && ds.model && !ds.file && HVACDecoder.clean(ds.model).length >= 4) {
    const c = HVACTstat.identify(HVACDecoder.clean(ds.model)).filter(x => /^model /.test(x.why[0] || ''));
    if (c.length && !plateDecodes()) f = { cands: c, date: null, byModel: true };
  }
  const key = f ? f.cands.map(c => c.t.id).join(',') + '|' + (f.date ? f.date.code : '') : '';
  if (key === tsShown) return;
  tsShown = key; host._tsInner = false;
  if (!f) { host.hidden = true; host.innerHTML = ''; return; }
  host.hidden = false;
  HVACTstat.showIn(host, f, ds.tsText || ds.model || ' ');
}
let tsT = 0; const drawTstatSoon = () => { clearTimeout(tsT); tsT = setTimeout(() => { tsShown = '~'; drawTstat(); }, 50); };
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#dec-tsnw'); if (!b) return;
  ds.tsNoWords = !ds.tsNoWords; tsShown = ''; b.setAttribute('aria-expanded', String(ds.tsNoWords));
  if (!ds.tsNoWords) { const h = document.getElementById('tstat-host'); if (h) { h.hidden = true; h.innerHTML = ''; } }
  drawTstat();
  if (ds.tsNoWords) document.getElementById('tstat-host').scrollIntoView({ block: 'start', behavior: 'smooth' });
});
window.renderDecode = function (view) {
  view.innerHTML = `<h2>Decode a unit</h2>
  <p class="meta">Scan a rating plate or thermostat, or type the numbers.</p>
  ${camOK() ? '<button type="button" class="dec-scanbtn dec-cam" id="dec-cam">Scan with camera</button>' : ''}
  <div class="dec-scanrow">
    <label class="dec-scanbtn"><input type="file" id="dec-file" accept="image/*" capture="environment" hidden>Take photo</label>
    <label class="dec-scanbtn dec-alt"><input type="file" id="dec-file2" accept="image/*" hidden>Choose saved photo</label>
  </div>
  <button type="button" class="linkbtn" id="dec-tsnw" aria-expanded="false">Thermostat with no words on it?</button>
  <div id="dec-scan"></div>
  <div id="tstat-host" hidden></div>
  <div id="dec-share"></div>
  <div class="dec-form">
    <div><label>Model number<input id="dec-model" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. 24ACC636A003"></label><div id="crop-model"></div></div>
    <div><label>Serial number<input id="dec-serial" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. 0512E12345"></label><div id="crop-serial"></div></div>
    <div class="fav-selrow"><label>Brand<select id="dec-brand"><option value="">Auto-detect</option></select></label>${window.HVACFav ? HVACFav.selectStar('dec-brand') : ''}</div>
    <div class="dec-btns"><button class="chip" id="dec-clear">Clear</button><button class="chip" id="dec-colors">Colors</button><button class="chip dec-rep" id="dec-report" hidden>Report read error</button></div>
  </div>
  <div id="dec-res" aria-live="polite"></div>`;
  if (window.HVACSections) HVACSections.onReset = draw;
  tsShown = '';
  if (window.HVACTstat) HVACTstat.load().then(() => { tsShown = '~'; drawTstat(); });
  loadLib().then(() => {
    const sel = document.getElementById('dec-brand');
    if (sel && sel.options.length === 1) fillBrandSelect(sel);
    draw();
  });
  draw();
  // get the reader ready while the photo is being taken
  setTimeout(() => warmReader(true), 300);
};

document.addEventListener('input', e => {
  if (e.target.id === 'dec-model' || e.target.id === 'dec-serial') { const k = e.target.id.slice(4); ds[k] = e.target.value; if (ds.readOf && ds.readOf[k]) ds.readOf[k].touched = true; if (ds.alt) delete ds.alt[k]; if (ds.unsure) delete ds.unsure[k]; if (ds.guess) delete ds.guess[k]; e.target.classList.remove('dec-unsure'); if (shareScan) shareScan.touched = true; clearTimeout(ds.t); ds.t = setTimeout(draw, 150); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'dec-model' || e.target.id === 'dec-serial') learnCommit(e.target.id.slice(4));
  if (e.target.id === 'dec-brand') { const [id, name] = String(e.target.value || '').split('|'); ds.brand = id || ''; ds.brandName = name || ''; ds.brandSrc = 'picked'; draw(); }
  if ((e.target.id === 'dec-file' || e.target.id === 'dec-file2') && e.target.files[0]) { const f0 = e.target.files[0]; e.target.value = ''; ds.capture = null; takeFile(f0); }
});
// a chosen photo and a camera capture take the same road into the read (HEIC check, scan, the opt-in sharing hook)
function takeFile(f0) { ds.rot = 0; ds.autoRot = 0; photoFile(f0).then(f => { if (f) scan(f); }); }
// "Scan with camera": the guided live camera (camera.js). Not offered in the Android app's web view, which has no
// camera permission (its "Take photo" opens the system camera app), or where the browser has no live camera at all.
function camOK() { return !!(window.HVACCamera && !(window.HVACNative && !HVACNative.liveCamera)); }
const CAM_FALLBACK = {
  insecure: 'The live camera needs a secure (https) page, so the regular camera opened instead.',
  unsupported: 'This browser has no live camera view, so the regular camera opened instead.'
};
function openCamera() {
  const pick = () => { const i = document.getElementById('dec-file'); if (i) i.click(); };
  if (!camOK()) return pick();
  window.HVACCamera.open({
    onPhoto: (file, info) => { ds.capture = info || null; takeFile(file); },
    // called during a tap, so the photo picker can still open
    onFallback: why => { if (CAM_FALLBACK[why]) { ds.status = CAM_FALLBACK[why]; draw(); } pick(); }
  });
}
document.addEventListener('click', e => {
  // tap a table row or a colored part of the number: outline the matching characters / rows
  const mk = e.target.closest('.dec-card [data-a]'); if (mk) { markSeg(mk); return; }
  const t = e.target.closest('button'); if (!t) return;
  if (t.id === 'dec-clear') { shareFinish('clear'); shareScan = null; cancelScan(); Object.assign(ds, { readOf: {}, corrections: [], refrig: null, scTarget: null, model: '', serial: '', brand: '', brandName: '', img: null, status: '', ocrText: '', file: null, photo: null, photoW: 0, crops: {}, boxes: {}, plateDate: null, alt: {}, busy: false, canvas: null, words: [], trace: null, scanned: null, userFixes: [], readAlts: {}, unsure: {}, guess: {}, autoRot: 0, tstat: null, tsText: '' }); draw(); }
  if (t.id === 'dec-cancel') { cancelScan(); ds.status = ds.photo ? 'Scan cancelled — kept the earlier read.' : 'Scan cancelled. Pick the photo again, or type the numbers in.'; if (!ds.photo) { ds.img = null; ds.ocrText = ''; } draw(); }
  if (t.id === 'dec-cam') openCamera();
  if (t.id === 'dec-colors') colorsPanel();
  if (t.id === 'dec-report') openReport();
  if (t.dataset.point && ds.photo) openZoom(t.dataset.point, t.dataset.point);
  if (t.id === 'dec-charge') {
    try { if (ds.refrig) localStorage.setItem('pt.ref', JSON.stringify(ds.refrig)); if (ds.scTarget) localStorage.setItem('pt.scTarget', JSON.stringify(ds.scTarget)); } catch (x) {}
    window.openTool && window.openTool('pt-chart');
  }
  if (t.dataset.zoom) openZoom(t.dataset.zoom === 'all' ? null : t.dataset.zoom);
  if (t.dataset.useAlt) { const k = t.dataset.useAlt, a = ds.alt && ds.alt[k]; if (a) { ds[k] = a.v; if (ds.readOf && ds.readOf[k]) ds.readOf[k].touched = true; ds.boxes[k] = a.box; ds.crops[k] = a.crop; delete ds.alt[k]; ds.status = `Using the ${a.asRead ? 'read of the ' + k + ' as seen' : 'rotated read of the ' + k}. ` + ds.status.replace(/^.*?(Check the numbers)/, '$1'); draw(); } }
  if (t.id === 'dec-rot' && ds.file && !ds.busy) { ds.rot = (ds.rot + 90) % 360; scan(ds.file, { rotate: true }); }
  if (t.dataset.useGuess) { const k = t.dataset.useGuess, g = ds.guess && ds.guess[k]; if (g) { ds[k] = g; delete ds.guess[k]; if (ds.unsure) delete ds.unsure[k]; (ds.userFixes ||= []).push({ field: k, how: 'guess', from: '', to: g, time: new Date().toISOString() }); if (shareScan) shareScan.touched = true; draw(); } }
  if (t.dataset.codes) window.openBrand && window.openBrand(t.dataset.codes);
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.dec-t tr[data-a]')) { e.preventDefault(); markSeg(e.target); }
});
}
