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
const VERSION = 'dev';
const PRECACHE = [['./', '', 0], ['./data.json', '', 0], ['./decoders.json', '', 0], ['./manuals.json', '', 0], ['./manifest.webmanifest', '', 0], ['./icon.svg', '', 0], ['./icon-192.png', '', 0], ['./icon-512.png', '', 0], ['./decoder.js', '', 0], ['./decode-ui.js', '', 0], ['./offline.js', '', 0], ['./pwa.js', '', 0], ['./pdfview.js', '', 0], ['./fonts/archivo.woff2', '', 0], ['./tools/pt.js', '', 0], ['./tools/about.js', '', 0], ['./tools/pt-data.json', '', 0], ['./tools/calcs.js', '', 0], ['./tools/recalls.js', '', 0], ['./tools/recall-tool.js', '', 0], ['./tools/recalls.json', '', 0], ['./tools/warranty.json', '', 0], ['./pdfjs/pdf.min.mjs', '', 0], ['./pdfjs/pdf.worker.min.mjs', '', 0], ['./ocr/tesseract.min.js', '', 0], ['./ocr/worker.min.js', '', 0], ['./ocr/worker-wrap.js', '', 0], ['./ocr/eng-traineddata.js', '', 0], ['./ocr/tesseract-core-relaxedsimd-lstm.wasm.js', '', 0], ['./ocr/tesseract-core-simd-lstm.wasm.js', '', 0], ['./ocr/tesseract-core-lstm.wasm.js', '', 0]];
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
