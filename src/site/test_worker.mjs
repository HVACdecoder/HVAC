// node site/test_worker.mjs [path/to/_worker.js]   (default: dist/site/_worker.js, the built copy with the real allowlist)
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const file = path.resolve(process.argv[2] || new URL('../dist/site/_worker.js', import.meta.url).pathname);
const W = await import(pathToFileURL(file).href);
const worker = W.default;

const PDF = new TextEncoder().encode('%PDF-1.7\n' + 'x'.repeat(5000) + '\n%%EOF');
const routes = new Map();       // url -> () => Response
let calls = [];
globalThis.fetch = async (url, init) => {
  calls.push(String(url));
  assert.equal(init.redirect, 'manual', 'relay must not follow redirects blindly');
  const f = routes.get(String(url));
  if (!f) throw new TypeError('network error (unmocked ' + url + ')');
  return f();
};
const pdf = (extra = {}) => new Response(PDF, { status: 200, headers: { 'content-type': 'application/pdf', ...extra } });
const redirect = to => new Response(null, { status: 302, headers: { location: to } });

const assetsCalls = [];
const env = { ASSETS: { fetch: async req => { assetsCalls.push(new URL(req.url).pathname); return new Response('static:' + new URL(req.url).pathname, { status: 200, headers: { 'content-type': 'application/octet-stream' } }); } } };
const req = (p, h = {}) => new Request('https://hvac.pages.dev' + p, { headers: { 'sec-fetch-site': 'same-origin', ...h } });
const relay = (u, h) => worker.fetch(req('/relay?url=' + encodeURIComponent(u), h), env);

let n = 0;
const test = async (name, fn) => { calls = []; await fn(); n++; console.log('ok  ' + name); };

await test('allowed host PDF -> 200, streamed, no-store', async () => {
  routes.set('https://literature.nordyne.com/a.pdf', () => pdf());
  const r = await relay('https://literature.nordyne.com/a.pdf');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  const b = new Uint8Array(await r.arrayBuffer());
  assert.equal(b.length, PDF.length);
  assert.deepEqual(b.slice(0, 5), PDF.slice(0, 5));
});

await test('disallowed host -> 403 and no outgoing request', async () => {
  const r = await relay('https://evil.example.com/a.pdf');
  assert.equal(r.status, 403); assert.equal(calls.length, 0);
});

await test('redirect to disallowed host -> 403', async () => {
  routes.set('https://www.lennox.com/r.pdf', () => redirect('https://evil.example.net/x.pdf'));
  const r = await relay('https://www.lennox.com/r.pdf');
  assert.equal(r.status, 403); assert.deepEqual(calls, ['https://www.lennox.com/r.pdf']);
});

await test('redirect to a subdomain of a manufacturer domain -> followed', async () => {
  routes.set('https://www.lennox.com/s.pdf', () => redirect('/docs/s2.pdf'));
  routes.set('https://www.lennox.com/docs/s2.pdf', () => redirect('https://cdn.lennox.com/s3.pdf'));
  routes.set('https://cdn.lennox.com/s3.pdf', () => pdf());
  const r = await relay('https://www.lennox.com/s.pdf');
  assert.equal(r.status, 200); assert.equal(calls.length, 3);
});

await test('more than 5 redirects -> 508', async () => {
  for (let i = 0; i < 8; i++) routes.set(`https://www.lennox.com/loop${i}`, () => redirect(`https://www.lennox.com/loop${i + 1}`));
  const r = await relay('https://www.lennox.com/loop0');
  assert.equal(r.status, 508); assert.equal(calls.length, 6);
});

await test('non-PDF (HTML page) -> 415', async () => {
  routes.set('https://www.lennox.com/page', () => new Response('<!doctype html><title>Login</title>', { headers: { 'content-type': 'text/html' } }));
  const r = await relay('https://www.lennox.com/page');
  assert.equal(r.status, 415);
});

await test('content-type says PDF but bytes are not -> 415', async () => {
  routes.set('https://www.lennox.com/fake.pdf', () => new Response('not really', { headers: { 'content-type': 'application/pdf' } }));
  assert.equal((await relay('https://www.lennox.com/fake.pdf')).status, 415);
});

await test('over 100 MB by content-length -> 413', async () => {
  routes.set('https://www.lennox.com/huge.pdf', () => pdf({ 'content-length': String(200 * 1024 * 1024) }));
  assert.equal((await relay('https://www.lennox.com/huge.pdf')).status, 413);
});

await test('plain http only for listed hosts', async () => {
  assert.equal((await relay('http://www.lennox.com/a.pdf')).status, 403);
  routes.set('http://cdn.globalimageserver.com/a.pdf', () => pdf());
  assert.equal((await relay('http://cdn.globalimageserver.com/a.pdf')).status, 200);
});

await test('shared CDN domain: only exact host, not other subdomains', async () => {
  assert.equal((await relay('https://attacker.s3.amazonaws.com/a.pdf')).status, 403);
  assert.equal((await relay('https://other.scene7.com/a.pdf')).status, 403);
});

await test('bad schemes, credentials, ports, IPs -> 403; missing url -> 400', async () => {
  for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'https://user:pw@www.lennox.com/a.pdf', 'https://www.lennox.com:8443/a.pdf', 'https://127.0.0.1/a.pdf'])
    assert.equal((await relay(u)).status, 403, u);
  assert.equal((await worker.fetch(req('/relay'), env)).status, 400);
  assert.equal(calls.length, 0);
});

await test('cross-site caller -> 403', async () => {
  assert.equal((await relay('https://literature.nordyne.com/a.pdf', { 'sec-fetch-site': 'cross-site' })).status, 403);
});

await test('upstream error -> 502', async () => {
  routes.set('https://www.lennox.com/404.pdf', () => new Response('nope', { status: 404 }));
  assert.equal((await relay('https://www.lennox.com/404.pdf')).status, 502);
});

await test('static path -> ASSETS with cache + MIME headers', async () => {
  const r = await worker.fetch(req('/pdfjs/pdf.min.mjs'), env);
  assert.equal(await r.text(), 'static:/pdfjs/pdf.min.mjs');
  assert.equal(r.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(r.headers.get('cache-control'), /max-age=604800/);
  const m = await worker.fetch(req('/manifest.webmanifest'), env);
  assert.equal(m.headers.get('content-type'), 'application/manifest+json');
  assert.equal(m.headers.get('cache-control'), 'no-cache');
  const i = await worker.fetch(req('/'), env);
  assert.equal(i.headers.get('cache-control'), 'no-cache');
  const s = await worker.fetch(req('/sw.js'), env);
  assert.equal(s.headers.get('cache-control'), 'no-cache');
  assert.deepEqual(assetsCalls, ['/pdfjs/pdf.min.mjs', '/manifest.webmanifest', '/', '/sw.js']);
  assert.ok(!calls.length, 'static requests never reach the network');
});

console.log(`\n${n} tests passed`);
