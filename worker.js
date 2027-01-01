/* Cloudflare Pages "advanced mode" worker for the HVAC field codes website.
 *
 * - Every request except GET /relay is answered from the uploaded files (env.ASSETS), with the cache headers below.
 * - GET /relay?url=<encoded manufacturer PDF link> downloads a manual for the app's "Save offline" button, because most
 *   manufacturer sites don't let another website download their PDFs directly. It only fetches from hosts that appear
 *   in the app's manuals list (allowlist written by scripts/build_site.py), re-checks the host on every redirect
 *   (max 5), only passes through real PDFs (starts with %PDF) up to 100 MB, and never caches anything.
 * - The whole site sits behind Cloudflare Access, which signs the owner in before this code runs.
 *
 * Source: site/_worker.js. scripts/build_site.py fills in the allowlist between the BUILD markers.
 */

// @@BUILD-START@@
const ALLOW_HOSTS = ["aircon.cis.panasonic.com", "alembic-api.mrcool.dev", "americanhearth.com", "apps.goodmanmfg.com", "archgard.com", "assets.americanwaterheater.com", "assets.aosmith.com", "assets.ctfassets.net", "assets.hotwater.com", "assets.lochinvar.com", "assets.regency-fire.com", "assets.reliancewaterheaters.com", "assets.reznorhvac.com", "assets.schluter.com", "assets.statewaterheaters.com", "bradfordwhitecorp.s3.amazonaws.com", "braeburnonline.com", "brandportal.carrier.com", "briggs.widen.net", "bsintek.basco.com", "cdn.daikincloud.io", "cdn.globalimageserver.com", "cdn.shopify.com", "cdn.triangletube.com", "championpowerequipment.com", "channelone.cummins.com", "cielowigle.com", "customer.resideo.com", "daikinac.com", "daikincomfort.com", "digitalassets.resideo.com", "docs.bradfordwhite.com", "docs.fujitsugeneral.com", "docs.johnsoncontrols.com", "docs.kumocloud.com", "docs.mylinkdrive.com", "documents.jotulgroup.com", "downloads.ctfassets.net", "downloads.hearthnhome.com", "doxrepo.mrcool.com", "dunkirk.com", "elibrary.tranetechnologies.com", "empirezoneheat.com", "enviro.com", "files.hvacnavigator.com", "files.myrheem.com", "files.rheem.com", "files.venstar.com", "fujitsu-general.com", "gscs-b2c.lge.com", "hearthstonetech.com", "help.noritz.com", "help.senville.com", "iaq.na.panasonic.com", "ihp.us.com", "images.samsung.com", "kingsmanind.com", "legacy.ioncomfort.com", "legacy.lghvac.com", "lennox.com", "library.mitsubishielectric.co.uk", "literature.nordyne.com", "live-trane-headless-cms.pantheonsite.io", "lochinvar.com", "manfilemode-generacsoa.generac.com", "media.copeland.com", "media.rheem.com", "media.rinnai.us", "media.ruud.com", "media.us.lg.com", "mendotahearth.com", "mitsubishi-electric.co.nz", "mobile.goodmanmfg.com", "modine.worksmartsuite.com", "mrcool.com", "na.panasonic.ca", "na.panasonic.com", "nest.com", "noritz.com", "ocedev-fgai2020.ocecdn.oraclecloud.com", "oqrikssliotecpjtjeuf.supabase.co", "productmanuals.generac.com", "products-salsify.geappliances.com", "pts.rheem.com", "resources.kohler.com", "rinnai.us", "s3-us-west-2.amazonaws.com", "s3.amazonaws.com", "s7d2.scene7.com", "s7d9.scene7.com", "samsung-files.s3.us-east-1.amazonaws.com", "senville.com", "services.google.com", "sierraflame.com", "slantfin.com", "stiebel-eltron-usa.com", "storage.googleapis.com", "stwebdocsp01.blob.core.windows.net", "support-embed.noritz.com", "support.cielowigle.com", "support.mrcool.com", "support.sinopetech.com", "support.tranehome.com", "support.wyze.com", "tahoeweb.daikinapplied.com", "townandcountryfireplaces.com", "trane-assets-grd.s3.amazonaws.com", "us.olsenhvac.com", "uticaboilers.com", "valorfireplaces.com", "williamscomfort.com", "www.amana-hac.com", "www.aosmithatlowes.com", "www.beckettcorp.com", "www.bosch-homecomfort.com", "www.caleffi.com", "www.championpowerequipment.com", "www.crownboiler.com", "www.daikinac.com", "www.daikincomfort.com", "www.empireinsider.com", "www.friedrich.com", "www.goodmanmfg.com", "www.greecomfort.com", "www.greecommercial.com", "www.hotwater.com", "www.htproducts.com", "www.kozyheat.com", "www.laars.com", "www.lennox.com", "www.lg.com", "www.lghvac.com", "www.literature.mestek.com", "www.midea.com", "www.mitsubishi-electric.co.nz", "www.montigo.com", "www.mrcool.com", "www.mylinkdrive.com", "www.napoleon.com", "www.navieninc.com", "www.ntiboilers.com", "www.nuheat.com", "www.panasonic.com", "www.peerlessboilers.com", "www.resideo.com", "www.rheem.com", "www.rinnai.us", "www.shareddocs.com", "www.sierraflame.com", "www.tacocomfort.com", "www.takagi.com", "www.trane.com", "www.tranetechnologies.com", "www.travisindustries.com", "www.usboiler.net", "www.valorfireplaces.com", "www.velocityboilerworks.com", "www.viessmann-us.com", "www.viessmann.ca", "www.watts.com", "www.weil-mclain.com", "www.williamson-thermoflo.com", "www.yorknow.com"];
const ALLOW_SUFFIXES = ["amana-hac.com", "americanhearth.com", "americanwaterheater.com", "aosmith.com", "aosmithatlowes.com", "archgard.com", "basco.com", "beckettcorp.com", "bosch-homecomfort.com", "bradfordwhite.com", "braeburnonline.com", "caleffi.com", "carrier.com", "championpowerequipment.com", "cielowigle.com", "copeland.com", "crownboiler.com", "ctfassets.net", "cummins.com", "daikinac.com", "daikinapplied.com", "daikincloud.io", "daikincomfort.com", "dunkirk.com", "empireinsider.com", "empirezoneheat.com", "enviro.com", "friedrich.com", "fujitsu-general.com", "fujitsugeneral.com", "geappliances.com", "generac.com", "goodmanmfg.com", "google.com", "googleapis.com", "greecomfort.com", "greecommercial.com", "hearthnhome.com", "hearthstonetech.com", "hotwater.com", "htproducts.com", "hvacnavigator.com", "ioncomfort.com", "johnsoncontrols.com", "jotulgroup.com", "kingsmanind.com", "kohler.com", "kozyheat.com", "kumocloud.com", "laars.com", "lennox.com", "lg.com", "lge.com", "lghvac.com", "lochinvar.com", "mendotahearth.com", "mestek.com", "midea.com", "mitsubishi-electric.co.nz", "mitsubishielectric.co.uk", "montigo.com", "mrcool.com", "mrcool.dev", "mylinkdrive.com", "myrheem.com", "napoleon.com", "navieninc.com", "nest.com", "nordyne.com", "noritz.com", "ntiboilers.com", "nuheat.com", "olsenhvac.com", "panasonic.ca", "panasonic.com", "pantheonsite.io", "peerlessboilers.com", "regency-fire.com", "reliancewaterheaters.com", "resideo.com", "reznorhvac.com", "rheem.com", "rinnai.us", "ruud.com", "samsung.com", "schluter.com", "senville.com", "shopify.com", "sierraflame.com", "sinopetech.com", "slantfin.com", "statewaterheaters.com", "stiebel-eltron-usa.com", "supabase.co", "tacocomfort.com", "takagi.com", "townandcountryfireplaces.com", "trane.com", "tranehome.com", "tranetechnologies.com", "travisindustries.com", "triangletube.com", "us.com", "usboiler.net", "uticaboilers.com", "valorfireplaces.com", "velocityboilerworks.com", "venstar.com", "viessmann-us.com", "viessmann.ca", "watts.com", "weil-mclain.com", "widen.net", "williamscomfort.com", "williamson-thermoflo.com", "worksmartsuite.com", "wyze.com", "yorknow.com"];
const HTTP_HOSTS = ["cdn.globalimageserver.com"];
const VERSION = "c544e9f35b75";
// @@BUILD-END@@

const MAX_BYTES = 100 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const HOSTS = new Set(ALLOW_HOSTS.map(h => h.toLowerCase()));
const HTTP = new Set(HTTP_HOSTS.map(h => h.toLowerCase()));
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

export function hostAllowed(host) {
  host = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!host || /^[\d.]+$/.test(host) || host.includes(':')) return false;   // no bare IPs
  if (HOSTS.has(host)) return true;
  return ALLOW_SUFFIXES.some(s => host === s || host.endsWith('.' + s));
}

export function urlAllowed(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if (u.username || u.password) return null;
  if (u.port && !((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80'))) return null;
  if (u.protocol === 'https:') return hostAllowed(u.hostname) ? u : null;
  if (u.protocol === 'http:') return HTTP.has(u.hostname.toLowerCase()) ? u : null;
  return null;
}

const text = (status, msg) => new Response(msg + '\n', {
  status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
});

// Read until we have at least `n` bytes (or the end), returning the chunks read so far.
async function peek(reader, n) {
  const chunks = []; let len = 0;
  while (len < n) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); len += value.byteLength;
  }
  const head = new Uint8Array(len); let o = 0;
  for (const c of chunks) { head.set(c, o); o += c.byteLength; }
  return head;
}
const hasPdfMagic = b => { for (let i = 0; i + 3 < Math.min(b.length, 1024); i++) if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46) return true; return false; };

export async function relay(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return text(405, 'Only GET');
  // Same-origin only: the app's own pages may call this, other websites may not.
  const sfs = request.headers.get('sec-fetch-site');
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return text(403, 'Not allowed from another site');
  const raw = new URL(request.url).searchParams.get('url');
  if (!raw) return text(400, 'Missing url');
  let target = urlAllowed(raw);
  if (!target) return text(403, 'That site is not on the manuals list');

  let resp;
  for (let hop = 0; ; hop++) {
    try {
      resp = await fetch(target.href, { method: 'GET', redirect: 'manual', headers: { 'user-agent': UA, accept: 'application/pdf,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' } });
    } catch (e) { return text(502, 'Could not reach the manufacturer site'); }
    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const loc = resp.headers.get('location');
      if (!loc) return text(502, 'Redirect without a location');
      if (hop >= MAX_REDIRECTS) return text(508, 'Too many redirects');
      let next;
      try { next = new URL(loc, target); } catch (e) { return text(502, 'Bad redirect'); }
      const ok = urlAllowed(next.href);
      if (!ok) return text(403, 'The link redirects to a site that is not on the manuals list');
      try { resp.body && resp.body.cancel(); } catch (e) {}
      target = ok;
      continue;
    }
    break;
  }
  if (!resp.ok) return text(502, 'The manufacturer site answered ' + resp.status);
  const len = +resp.headers.get('content-length') || 0;
  if (len > MAX_BYTES) { try { resp.body.cancel(); } catch (e) {} return text(413, 'File is larger than 100 MB'); }
  if (!resp.body) return text(415, 'Not a PDF');

  const reader = resp.body.getReader();
  const head = await peek(reader, 1024);
  if (!hasPdfMagic(head)) { try { reader.cancel(); } catch (e) {} return text(415, 'Not a PDF'); }

  let sent = head.byteLength;
  const body = new ReadableStream({
    start(c) { if (head.byteLength) c.enqueue(head); },
    async pull(c) {
      const { done, value } = await reader.read();
      if (done) { c.close(); return; }
      sent += value.byteLength;
      if (sent > MAX_BYTES) { try { reader.cancel(); } catch (e) {} c.error(new Error('too large')); return; }
      c.enqueue(value);
    },
    cancel() { try { reader.cancel(); } catch (e) {} }
  });
  const headers = { 'content-type': 'application/pdf', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline' };
  if (len) headers['content-length'] = String(len);
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers });
}

// ---------- static files ----------
const MIME = { '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
export function cacheControl(path) {
  if (path === '/' || /\/index\.html$/.test(path) || path === '/sw.js' || path.endsWith('.webmanifest')) return 'no-cache';
  // big vendor files that only change with a library upgrade
  if (/^\/(ocr|pdfjs|fonts)\//.test(path) || /\/(icon[\w-]*|apple-touch-icon)\.(png|svg)$/.test(path)) return 'private, max-age=604800';
  return 'private, no-cache';   // app code and data: revalidated (cheap 304s); the offline copy comes from the service worker
}

export async function assets(request, env) {
  const resp = await env.ASSETS.fetch(request);
  if (resp.status >= 300 && resp.status !== 304) return resp;
  const path = new URL(request.url).pathname;
  const out = new Response(resp.body, resp);
  out.headers.set('cache-control', cacheControl(path));
  out.headers.set('x-content-type-options', 'nosniff');
  const ext = (path.match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase();
  if (MIME[ext] && resp.status === 200) out.headers.set('content-type', MIME[ext]);
  if (path === '/sw.js') out.headers.set('service-worker-allowed', '/');
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/relay') return relay(request);
    return assets(request, env);
  }
};
