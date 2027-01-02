/* Offline cache for the HVAC Tools website.
 *
 * - Precaches the whole app (shell, data, OCR, PDF viewer) into a cache named after VERSION, file by file,
 *   reporting progress to open pages ({type:'precache-progress'}) so they can show "Saving the app for offline use… 63%".
 *   Files whose content hash didn't change since the previous version are copied from the old cache, not downloaded.
 * - Serving: cache-first for app files, stale-while-revalidate for the data JSON, network for anything else.
 * - Cloudflare Access: a redirect to the sign-in page (*.cloudflareaccess.com), an opaque redirect, a 401/403, or an HTML
 *   page where JSON/JS was expected is never cached or served in place of an app file — the cached copy is used instead,
 *   and pages are told ({type:'auth-expired'}) so they can offer "Sign in again".
 * - A new version waits until the page asks for it ({type:'SKIP_WAITING'} from the "Update available — Reload" toast).
 *
 * VERSION and PRECACHE are written by scripts/build_site.py (content hashes). The values below are the unbuilt
 * defaults so the app folder still works when served as-is during development.
 */
// @@BUILD-START@@
const VERSION = "cc57c29a0ebc";
const PRECACHE = [
  ["./", "435210d2c411d0ff", 75212],
  ["./about-tab.js", "34a20f23be1128fd", 15139],
  ["./apple-touch-icon.png", "ca03c9d6317f2735", 5067],
  ["./barcode.js", "5a16b3f925abad25", 31903],
  ["./barcode/LICENSE-zxing-cpp.txt", "ff2caf147ba5d1ec", 11696],
  ["./barcode/LICENSE-zxing-wasm.txt", "8eec0f8ef302d4df", 1249],
  ["./barcode/zxing-reader.js", "456a27a109cfc601", 44273],
  ["./barcode/zxing_reader.wasm", "98354cd653ca45dd", 958792],
  ["./camera.js", "811252094f521cad", 39366],
  ["./data.json", "2a6bcfc48ef3da36", 1817215],
  ["./decode-ui.js", "f5aae693d8c919d5", 307265],
  ["./decoder.js", "c4d55bd37441c2bd", 8185],
  ["./decoders.json", "fd92a53796ffc613", 310817],
  ["./favorites.js", "4a7b413c29538ef6", 6858],
  ["./fonts/OFL-Archivo.txt", "c3c8402eec0e31dc", 4503],
  ["./fonts/archivo.woff2", "e3a28eade21a900c", 90104],
  ["./heic/LICENSE-heic-to.txt", "dbd7222d8026e5d6", 8177],
  ["./heic/heic-to.js", "99e4d1226915db5a", 3228942],
  ["./icon-192.png", "73d75423962b71eb", 8553],
  ["./icon-512.png", "7f6b4eb360fac7c8", 24751],
  ["./icon-maskable-192.png", "1a434d06acd7ca56", 5435],
  ["./icon-maskable-512.png", "ebc0bc76e2679541", 15440],
  ["./icon.svg", "375c8c57a94a35f4", 405],
  ["./learn.js", "9637edfbc4d3df8d", 8317],
  ["./manifest.webmanifest", "2c56bbc25bdac9c5", 1371],
  ["./manuals.json", "a1a15467aca2c5d6", 13126269],
  ["./metrics.js", "4b2a96c8bdcd4009", 5506],
  ["./models.txt", "61debbc9073f8961", 733514],
  ["./names.js", "e30ff6073d27c494", 1575],
  ["./ocr/LICENSE-ppocr.txt", "9d4f22f556035a3d", 1571],
  ["./ocr/LICENSE-tesseract.js.txt", "b40930bbcf80744c", 11357],
  ["./ocr/eng-traineddata.js", "12c77fc6690dea2d", 3937274],
  ["./ocr/models/cls.onnx", "e47acedf663230f8", 585532],
  ["./ocr/models/det.onnx", "3439588c030faea3", 2432880],
  ["./ocr/models/keys_ascii.txt", "a66a59696ace2e49", 145],
  ["./ocr/models/rec_ascii.onnx", "18de289205b57cc1", 12096640],
  ["./ocr/ort/ort-wasm-simd-threaded.mjs", "30ed0b5cd1182ede", 24738],
  ["./ocr/ort/ort-wasm-simd-threaded.wasm", "4b884c203b0fa48d", 14848852],
  ["./ocr/ort/ort.wasm.min.js", "b8a78c408c40da65", 53796],
  ["./ocr/ppocr.js", "64065598dec9f888", 24917],
  ["./ocr/tesseract-core-lstm.wasm.js", "eef5f8b2f8e20e15", 3896484],
  ["./ocr/tesseract-core-relaxedsimd-lstm.wasm.js", "861a536cf9ef8e63", 3905767],
  ["./ocr/tesseract-core-simd-lstm.wasm.js", "c58b46a4c796c0b8", 3899472],
  ["./ocr/tesseract.min.js", "000c27d9cd0def65", 62961],
  ["./ocr/worker-wrap.js", "389b1c4bca4bf4bf", 566],
  ["./ocr/worker.min.js", "576b7df7e3393e13", 111307],
  ["./offline.js", "aa2566251875fc78", 18487],
  ["./parts-ui.js", "033d18636c366a0a", 14038],
  ["./pdfjs/LICENSE-pdfjs.txt", "0d542e0c8804e39a", 10174],
  ["./pdfjs/pdf.min.mjs", "44ec6f011027ee77", 398237],
  ["./pdfjs/pdf.worker.min.mjs", "bd88805178a26c72", 1417586],
  ["./pdfview.js", "cca8dd688fa3f8f8", 29881],
  ["./places.js", "305dcd37270c8f3b", 5347],
  ["./pwa.js", "c0a8d4834a7d4dc8", 18753],
  ["./sections.js", "999417d79212f934", 10741],
  ["./testmodes.json", "acc702d2160b0f9b", 391677],
  ["./thermostat.js", "17aa39a38796a782", 19910],
  ["./tools/about.js", "f83f7660e2c69103", 7137],
  ["./tools/calcs.js", "7025dd17ed986ab0", 61895],
  ["./tools/geo-us.json", "eeef93e994f8825f", 1879032],
  ["./tools/lineset-tool.js", "030eeeb143cfea1e", 30117],
  ["./tools/lineset.json", "2faf518739d1c80d", 318233],
  ["./tools/parts-branches.json", "81ee31737ca5fa34", 1405792],
  ["./tools/parts-regional.json", "b9590d3ff3521b47", 51951],
  ["./tools/parts-sources.json", "1ea38ff85341e403", 125856],
  ["./tools/pt-data.json", "5bf00616a3be2a8a", 42090],
  ["./tools/pt.js", "ea1e69ff724ce1cf", 36261],
  ["./tools/recall-tool.js", "b701431b2c29d82c", 3147],
  ["./tools/recalls.js", "76ecf3386ef5dec9", 10088],
  ["./tools/recalls.json", "cc7fb00d95196be8", 303526],
  ["./tools/seqop-tool.js", "5a70214dac8417ae", 3387],
  ["./tools/seqop.json", "fe9cdd53ffee1194", 541348],
  ["./tools/startup-tool.js", "74208b69928f6c9c", 9886],
  ["./tools/startup.json", "6efefe4c9bfd3fc3", 1115784],
  ["./tools/tstat.json", "29568b009a62083e", 239969],
  ["./tools/unitspecs-tool.js", "e019af67482b9f87", 5157],
  ["./tools/unitspecs.json", "b40099b188a7ea8f", 309846],
  ["./tools/warranty.json", "54c75c191bcd9417", 21579],
  ["./tools/xref-tool.js", "c1fdeb8bd8b88ef6", 3839],
  ["./tools/xref.json", "4bdd4afe299add25", 3315121],
  ["./unitinfo.js", "12d617c3d0c963c9", 17158],
  ["./welcome.js", "8e96a5722d859759", 5849],
  ["./wiring.json", "6c17ed838de407af", 1797636]
];
// @@BUILD-END@@

const CACHE = 'hvac-' + VERSION;
const PREFIX = 'hvac-';
const MANIFEST_KEY = './__precache-manifest.json';   // path -> hash of what this cache holds
const SCOPE = new URL('./', self.location).href;
const abs = p => new URL(p, SCOPE).href;
const PRE = new Map(PRECACHE.map(([p, h, s]) => [abs(p), { p, h, s }]));
const INDEX = abs('./');
const DATA_RE = /\.json$/i;                            // stale-while-revalidate
const PASS_THROUGH = [abs('./relay'), abs('./sw.js')];  // never handled here

// ---------- helpers ----------
const post = async msg => {
  try { for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage(msg); } catch (e) {}
};
let authNoticeAt = 0;
const authExpired = () => { const t = Date.now(); if (t - authNoticeAt > 60000) { authNoticeAt = t; post({ type: 'auth-expired' }); } };

const isAccessUrl = u => { try { return /(^|\.)cloudflareaccess\.com$/i.test(new URL(u).hostname); } catch (e) { return false; } };

// What a good response for this URL looks like. Returns true when the response may be cached / served as the app file.
function good(resp, url) {
  if (!resp) return false;
  if (resp.type === 'opaqueredirect' || resp.type === 'opaque' || resp.type === 'error') return false;
  if (resp.status === 401 || resp.status === 403) { authExpired(); return false; }
  if (!resp.ok) return false;
  if (resp.redirected && (isAccessUrl(resp.url) || new URL(resp.url).origin !== self.location.origin)) { authExpired(); return false; }
  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  const path = new URL(url).pathname;
  const wantsHtml = url === INDEX || /\/$|\.html?$/i.test(path);
  if (!wantsHtml && ct.includes('text/html')) { authExpired(); return false; }   // sign-in page instead of JSON/JS
  return true;
}

// A followed same-origin redirect (Pages sends /index.html -> /) can't be served for a navigation; rebuild it.
async function clean(resp) {
  if (!resp.redirected) return resp;
  const body = await resp.blob();
  return new Response(body, { status: resp.status, statusText: resp.statusText, headers: resp.headers });
}

async function net(url, cacheMode) {
  // redirect:'follow' so same-origin redirects work; good() rejects anything that ended up somewhere else.
  return fetch(new Request(url, { cache: cacheMode || 'default', credentials: 'same-origin', redirect: 'follow' }));
}

// ---------- install: progressive precache ----------
async function readManifest(cache) {
  try { const r = await cache.match(MANIFEST_KEY); return r ? await r.json() : {}; } catch (e) { return {}; }
}

async function precache() {
  const cache = await caches.open(CACHE);
  const have = await readManifest(cache);           // resuming an interrupted install
  // previous versions, newest first
  const olds = [];
  for (const k of (await caches.keys()).filter(k => k.startsWith(PREFIX) && k !== CACHE).reverse()) {
    const c = await caches.open(k); olds.push({ c, m: await readManifest(c) });
  }
  const todo = [];
  let reused = 0;
  for (const [url, { p, h, s }] of PRE) {
    if (h && have[p] === h && await cache.match(url)) continue;
    let copied = false;
    if (h) for (const o of olds) {
      if (o.m[p] !== h) continue;
      const r = await o.c.match(url);
      if (r) { await cache.put(url, r); have[p] = h; copied = true; reused++; break; }
    }
    if (!copied) todo.push({ url, p, h, s: s || 1 });
  }
  const total = todo.reduce((a, f) => a + f.s, 0);
  let done = 0, files = 0, lastPost = 0;
  const update = !!(await self.registration.active);
  const report = force => {
    const t = Date.now(); if (!force && t - lastPost < 150) return; lastPost = t;
    post({ type: 'precache-progress', version: VERSION, update, done, total, files, count: todo.length, pct: total ? Math.min(100, Math.round(done / total * 100)) : 100 });
  };
  report(true);
  const saveManifest = () => cache.put(MANIFEST_KEY, new Response(JSON.stringify(have), { headers: { 'content-type': 'application/json' } }));

  const one = async f => {
    let err;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await net(f.url, 'reload');
        if (!good(r, f.url)) throw new Error('bad response ' + r.status + ' for ' + f.p);
        await cache.put(f.url, await clean(r));
        if (f.h) have[f.p] = f.h;
        done += f.s; files++; report(false);
        return;
      } catch (e) { err = e; await new Promise(res => setTimeout(res, 800 * (attempt + 1))); }
    }
    throw err;
  };
  // biggest first so the bar moves steadily; 4 at a time
  const queue = todo.slice().sort((a, b) => b.s - a.s);
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => { while (queue.length) await one(queue.shift()); });
  try { await Promise.all(workers); }
  catch (e) { await saveManifest(); post({ type: 'precache-failed', version: VERSION, message: String(e && e.message || e) }); throw e; }
  await saveManifest();
  done = total; report(true);
  post({ type: 'precache-done', version: VERSION, update, reused, files });
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    await precache();
    // First install: take over at once. Updates wait for the page's "Reload" (or for every tab to close).
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
    post({ type: 'activated', version: VERSION });
  })());
});

self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'SKIP_WAITING') self.skipWaiting();
  else if (d.type === 'GET_VERSION' && e.source) e.source.postMessage({ type: 'version', version: VERSION, files: PRE.size, bytes: PRECACHE.reduce((a, x) => a + (x[2] || 0), 0) });
});

// ---------- fetch ----------
const lastCheck = new Map();          // url -> time of last background revalidation (this worker's lifetime)
const REVALIDATE_MS = 60 * 60 * 1000;

async function fromCache(url) {
  const c = await caches.open(CACHE);
  return (await c.match(url)) || (await c.match(url, { ignoreSearch: true })) || (await caches.match(url, { ignoreSearch: true }));
}

async function revalidate(url) {
  const t = Date.now();
  if (t - (lastCheck.get(url) || 0) < REVALIDATE_MS) return;
  lastCheck.set(url, t);
  try {
    const r = await net(url, 'no-cache');
    if (!good(r, url)) return;
    const body = await r.clone().text();
    JSON.parse(body);                      // only keep data that parses
    const c = await caches.open(CACHE);
    await c.put(url, await clean(r));
  } catch (e) { /* offline or signed out: keep the cached copy */ }
}

async function cacheFirst(url, req) {
  const hit = await fromCache(url);
  if (hit) return hit;
  try {
    const r = await fetch(req);
    if (good(r, url)) {
      const copy = await clean(r.clone());
      await (await caches.open(CACHE)).put(url, copy);
      return r;
    }
    return (await fromCache(url)) || r;
  } catch (e) { return (await fromCache(url)) || Response.error(); }
}

async function staleWhileRevalidate(url, req, event) {
  const hit = await fromCache(url);
  if (hit) { event.waitUntil(revalidate(url)); return hit; }
  return cacheFirst(url, req);
}

// Cross-origin isolation (COOP same-origin + COEP credentialless) on the app's own page and scripts: lets the
// on-device text reader (ocr/ppocr.js, onnxruntime-web) use several CPU threads. "credentialless" still loads
// cross-origin images and scripts (sent without cookies); browsers that don't know it ignore it and run single-threaded.
const ISO_RE = /(\/|\.html|\.js|\.mjs)$/;
function iso(r, path) {
  if (!r || !r.ok || r.type === 'opaque' || !ISO_RE.test(path)) return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
async function navigate(req, event) {
  // The app is one page: serve the precached shell (fast, and works signed-out or offline).
  const hit = await fromCache(INDEX);
  if (hit) return hit;
  try {
    const r = await fetch(req);
    if (good(r, INDEX)) { const copy = await clean(r.clone()); event.waitUntil(caches.open(CACHE).then(c => c.put(INDEX, copy))); }
    return r;
  } catch (e) { return new Response('<!doctype html><meta name=viewport content="width=device-width"><p style="font:18px system-ui;padding:24px">You are offline and the app hasn’t been saved on this device yet. Connect once and open it again.</p>', { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } }); }
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return;                 // manufacturer links etc.: browser handles them
  if (!u.href.startsWith(SCOPE)) return;
  const bare = u.origin + u.pathname;
  if (PASS_THROUGH.includes(bare)) return;                        // manual relay, SW script
  if (u.searchParams.has('signin')) return;                       // deliberate "Sign in again": let Access redirect
  if (req.mode === 'navigate') { event.respondWith(navigate(req, event).then(r => iso(r, '/index.html'))); return; }
  const key = /\/index\.html$/.test(u.pathname) ? INDEX : bare;
  if (PRE.has(key)) {
    event.respondWith((DATA_RE.test(u.pathname) ? staleWhileRevalidate(key, req, event) : cacheFirst(key, req)).then(r => iso(r, u.pathname)));
    return;
  }
  // Graphics-chip reader files (not in the offline download): cache on first use, in a cache that survives updates
  if (/\/ocr\/gpu\//.test(u.pathname)) {
    event.respondWith((async () => {
      const c = await caches.open('gpu-reader-v1');
      const hit = await c.match(req.url);
      if (hit) return iso(hit, u.pathname);
      const r = await fetch(req);
      if (r.ok && good(r, bare)) { try { await c.put(req.url, r.clone()); } catch (e) {} }
      return iso(r, u.pathname);
    })());
    return;
  }
  // Anything else on the site: network, cache as fallback (never cache bad responses).
  event.respondWith((async () => {
    try {
      const r = await fetch(req);
      if (!good(r, bare)) { const hit = await fromCache(bare); if (hit) return hit; }
      return r;
    } catch (e) { return (await fromCache(bare)) || Response.error(); }
  })());
});
