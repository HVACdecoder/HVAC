// Local stand-in for Cloudflare Pages: runs the built _worker.js under Node with a static ASSETS binding.
//   node site/serve_local.mjs [port=8788] [dir=dist/site]
// Test hooks (local only): GET /__access?on=1 makes every request answer like an expired Cloudflare Access
// session (302 to a *.cloudflareaccess.com sign-in page); /__access?on=0 turns it off.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const port = +(process.argv[2] || 8788);
const dir = path.resolve(process.argv[3] || new URL('../dist/site', import.meta.url).pathname);
const worker = (await import(pathToFileURL(path.join(dir, '_worker.js')).href + '?t=' + Date.now())).default;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };
let accessExpired = false;

const ASSETS = {
  async fetch(req) {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(dir, p);
    if (!f.startsWith(dir) || /\/_(worker\.js|headers|routes\.json)$/.test(p) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return new Response('Not found', { status: 404 });
    const buf = fs.readFileSync(f);
    const etag = '"' + crypto.createHash('sha1').update(buf).digest('hex') + '"';
    if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } });
    return new Response(buf, { headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', etag } });
  }
};

http.createServer(async (inq, out) => {
  const url = new URL(inq.url, `http://localhost:${port}`);
  if (url.pathname === '/__access') { accessExpired = url.searchParams.get('on') === '1'; out.end('access expired: ' + accessExpired); return; }
  if (accessExpired) {
    out.writeHead(302, { location: 'https://hvac-team.cloudflareaccess.com/cdn-cgi/access/login/localhost?redirect_url=' + encodeURIComponent(url.pathname) });
    out.end(); return;
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(inq.headers)) if (typeof v === 'string') headers.set(k, v);
  const req = new Request(url, { method: inq.method, headers });
  try {
    const r = await worker.fetch(req, { ASSETS });
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
    out.writeHead(r.status, h);
    if (r.body && inq.method !== 'HEAD') { for await (const chunk of r.body) out.write(chunk); }
    out.end();
  } catch (e) { out.writeHead(500); out.end(String(e)); }
}).listen(port, () => console.log(`serving ${dir} on http://localhost:${port}`));
