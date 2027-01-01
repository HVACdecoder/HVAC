/* Saved-for-offline manuals: downloads a manufacturer PDF on request and keeps it in this phone's storage (IndexedDB).
   Nothing is bundled with the app. Download routes, in order:
   1. direct from the manufacturer (works only where the site allows it),
   2. website only: through the site's download helper (same-origin ./relay?url=…, see site/_worker.js),
   3. otherwise the user opens the PDF, lets the phone download it, and adds the file here. */
{
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DB = 'hvac-offline', STORE = 'docs', META = 'meta';
let dbp = null;
const saved = new Map();          // url -> metadata (no blob)
const busy = new Set();
const N = window.HVACNative && window.HVACNative.isNative && window.HVACNative.isNative() ? window.HVACNative : null;
// Stable short id for a URL (used as the native file name).
const idFor = u => { let a = 0x811c9dc5, b = 0x9747b28c; for (let i = 0; i < u.length; i++) { const c = u.charCodeAt(i); a = Math.imul(a ^ c, 16777619) >>> 0; b = Math.imul(b ^ c, 2246822519) >>> 0; } return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0'); };
const pending = new Map();       // native id -> meta while downloading

function db() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE); r.result.createObjectStore(META); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const tx = async (stores, mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(stores, mode); const out = fn(t); t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); };
const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function loadIndex() {
  try {
    const d = await db();
    const all = await reqP(d.transaction(META).objectStore(META).getAll());
    saved.clear(); for (const m of all) saved.set(m.u, m);
    if (N) { const have = new Set(JSON.parse(N.listSaved() || '[]').map(x => x.id)); for (const m of [...saved.values()]) if (m.native && !have.has(m.id)) { saved.delete(m.u); tx([META], 'readwrite', t => t.objectStore(META).delete(m.u)); } }
  } catch (e) { /* storage unavailable: buttons still offer the open-link route */ }
  refresh();
}
const refresh = () => { window.rerender && window.rerender(); };

async function putMeta(m) {
  await tx([META], 'readwrite', t => { t.objectStore(META).put(m, m.u); });
  saved.set(m.u, m);
}
async function put(meta, blob) {
  const m = { ...meta, size: blob.size, savedAt: new Date().toISOString() };
  await tx([STORE, META], 'readwrite', t => { t.objectStore(STORE).put(blob, m.u); t.objectStore(META).put(m, m.u); });
  saved.set(m.u, m);
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
}
async function getBlob(u) { const d = await db(); return reqP(d.transaction(STORE).objectStore(STORE).get(u)); }
async function remove(u) { const m = saved.get(u); if (N && m && m.native) { try { N.deleteManual(m.id); } catch (e) {} } await tx([STORE, META], 'readwrite', t => { t.objectStore(STORE).delete(u); t.objectStore(META).delete(u); }); saved.delete(u); refresh(); }

const isPdf = async blob => { const h = new Uint8Array(await blob.slice(0, 1024).arrayBuffer()); for (let i = 0; i < h.length - 4; i++) if (h[i] === 37 && h[i + 1] === 80 && h[i + 2] === 68 && h[i + 3] === 70) return true; return false; };

async function tryFetch(url) {
  const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const b = await r.blob();
  if (!(await isPdf(b))) throw new Error('not a PDF');
  return b;
}

// Website only: the site's own download helper (/relay on the same Cloudflare Pages site) fetches the PDF from the
// manufacturer for us, because most manufacturer sites don't allow direct downloads from another website.
const canRelay = () => !N && /^https?:$/.test(location.protocol) && /^https?:/i.test(location.href);
async function tryRelay(url) {
  const r = await fetch(new URL('relay?url=' + encodeURIComponent(url), location.href).href, { credentials: 'same-origin', cache: 'no-store' });
  if (!r.ok) throw new Error('relay ' + r.status);
  if (/text\/html/i.test(r.headers.get('content-type') || '')) throw new Error('signed out');   // Access sign-in page
  let blob;
  const total = +r.headers.get('content-length') || 0;
  if (r.body && r.body.getReader) {
    const rd = r.body.getReader(), parts = []; let got = 0, last = 0;
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      parts.push(value); got += value.length;
      const t = Date.now(); if (t - last > 400) { last = t; toast(`Saving… ${(got / 1048576).toFixed(1)}${total ? ' of ' + (total / 1048576).toFixed(1) : ''} MB`); }
    }
    blob = new Blob(parts, { type: 'application/pdf' });
  } else blob = await r.blob();
  if (!(await isPdf(blob))) throw new Error('not a PDF');
  return blob;
}

async function save(meta) {
  if (busy.has(meta.u)) return;
  if (!N && navigator.onLine === false) { toast('No signal. Saving a manual needs a connection.'); return; }
  busy.add(meta.u); toast(`Saving “${meta.ti}”…`); refresh();
  if (N) { const id = idFor(meta.u); pending.set(id, meta); N.saveManual(meta.u, id); return; }
  let blob = null;
  try { blob = await tryFetch(meta.u); } catch (e) {}
  if (!blob && canRelay()) { try { blob = await tryRelay(meta.u); } catch (e) {} }
  busy.delete(meta.u);
  if (blob) {
    try { await put(meta, blob); toast(`Saved for offline · ${(blob.size / 1048576).toFixed(1)} MB`); }
    catch (e) { toast('This phone’s storage is full or blocked for this app. Free some space and try again.'); }
    refresh(); return;
  }
  refresh(); manualPanel(meta);
}

// Offline pack: every downloadable manual for one unit, one after another. Sites that don't allow direct downloads
// are collected and listed at the end (open each, download it, add it) instead of interrupting after each one.
const canSave = m => /\.pdf($|[?#])|\/dA\/|shareddocs\.com|\/documents?\/|download/i.test(m.u);
let packBusy = false;
async function saveAll(metas, label) {
  if (packBusy) return;
  const todo = metas.filter(m => canSave(m) && !saved.has(m.u));
  if (!todo.length) { toast('All manuals for this unit are already saved on this phone.'); return; }
  if (!N && navigator.onLine === false) { toast('No signal. Saving manuals needs a connection.'); return; }
  packBusy = true; refresh();
  const failed = []; let ok = 0, bytes = 0;
  for (let i = 0; i < todo.length; i++) {
    const meta = todo[i];
    toast(`Saving ${i + 1} of ${todo.length}: “${meta.ti}”…`);
    if (N) {   // the Android app downloads natively and reports back through onNativeSave
      await new Promise(res => { const id = idFor(meta.u); pending.set(id, { ...meta, _done: res, _quiet: true }); busy.add(meta.u); N.saveManual(meta.u, id); });
      if (saved.has(meta.u)) { ok++; bytes += saved.get(meta.u).size || 0; } else failed.push(meta);
      continue;
    }
    busy.add(meta.u); refresh();
    let blob = null;
    try { blob = await tryFetch(meta.u); } catch (e) {}
    if (!blob && canRelay()) { try { blob = await tryRelay(meta.u); } catch (e) {} }
    busy.delete(meta.u);
    if (blob) { try { await put(meta, blob); ok++; bytes += blob.size; } catch (e) { failed.push(meta); toast('This phone’s storage is full or blocked for this app.'); break; } }
    else failed.push(meta);
    refresh();
  }
  packBusy = false; refresh();
  toast(`Saved ${ok} of ${todo.length} for offline${bytes ? ' · ' + (bytes / 1048576).toFixed(1) + ' MB' : ''}.`);
  if (failed.length) packPanel(failed, label);
}
function packPanel(list, label) {
  closePanel();
  const p = document.createElement('div');
  p.className = 'off-panel'; p.id = 'off-panel'; p.dataset.pack = '1'; p.setAttribute('role', 'dialog');
  p.innerHTML = `<div class="off-card"><h3>${list.length === 1 ? 'One manual' : list.length + ' manuals'} need a browser</h3>
   <p class="meta">${label ? 'For ' + esc(label) + ': these' : 'These'} manufacturer sites don’t let apps download directly. For each: open it, use your browser’s download button, then come back and add the file.</p>
   <div class="links">${list.map(m => `<div class="off-row"><span><span class="kind kind-${esc(m.k || '')}">${esc(m.kl || 'PDF')}</span> ${esc(m.ti)}</span>
     <span><a class="chip" href="${esc(m.u)}" target="_blank" rel="noopener">Open</a> <label class="chip off-pick">Add file<input type="file" accept="application/pdf,.pdf" hidden data-for="${esc(m.u)}"></label></span></div>`).join('')}</div>
   <button class="back" data-off-close="1">Close</button></div>`;
  const t = document.getElementById('off-toast'); if (t) t.hidden = true;
  document.body.appendChild(p);
  p.addEventListener('click', e => { if (e.target === p) closePanel(); });
}

// Progress reports from the Android app's downloader.
window.onNativeSave = async (id, status, bytes, msg) => {
  const meta = pending.get(id); if (!meta) return;
  if (status === 'progress') { toast(`Saving… ${(bytes / 1048576).toFixed(1)} MB`); return; }
  pending.delete(id); busy.delete(meta.u);
  if (meta._done) {   // part of an offline pack: no per-manual panel
    const { _done, _quiet, ...m } = meta;
    if (status === 'done') { try { await putMeta({ ...m, native: true, id, size: bytes, savedAt: new Date().toISOString() }); } catch (e) {} }
    _done(); return;
  }
  if (status === 'done') {
    try { await putMeta({ ...meta, native: true, id, size: bytes, savedAt: new Date().toISOString() }); toast(`Saved for offline · ${(bytes / 1048576).toFixed(1)} MB`); }
    catch (e) { toast('Saved, but the list couldn’t be updated.'); }
    refresh();
  } else { refresh(); toast(msg || 'Download failed'); manualPanel(meta, msg); }
};

// Tag a PDF the user adds themselves (e.g. a Service Facts sheet from the unit) so model searches find it.
function importPanel(file) {
  closePanel();
  const p = document.createElement('div');
  p.className = 'off-panel'; p.id = 'off-panel'; p.setAttribute('role', 'dialog');
  p.innerHTML = `<form class="off-card" id="imp-form"><h3>Add your PDF</h3>
   <p class="meta">${esc(file.name)} · ${(file.size / 1048576).toFixed(1)} MB. It stays on this phone.</p>
   <label class="off-lab">Title<input id="imp-title" value="${esc(file.name.replace(/\.pdf$/i, ''))}"></label>
   <label class="off-lab">Model numbers or series it covers<input id="imp-models" placeholder="e.g. 4TWL9036A1000BA, 4TWL9" autocapitalize="characters" autocomplete="off"></label>
   <label class="off-lab">Kind<select id="imp-kind"><option value="service_facts">Service facts</option><option value="service">Service manual</option><option value="install">Install</option><option value="parts">Parts</option><option value="wiring">Wiring</option><option value="product_data">Product data</option><option value="owner">Owner</option></select></label>
   <button class="go" type="submit">Save to this phone</button> <button class="back" type="button" data-off-close="1">Cancel</button></form>`;
  document.body.appendChild(p);
  p.querySelector('form').addEventListener('submit', async ev => {
    ev.preventDefault();
    const k = p.querySelector('#imp-kind').value;
    const meta = { u: 'local:' + Date.now() + ':' + file.name, ti: p.querySelector('#imp-title').value.trim() || file.name, k, kl: { service_facts: 'Service facts', service: 'Service', install: 'Install', parts: 'Parts', wiring: 'Wiring', product_data: 'Product data', owner: 'Owner' }[k], mine: true,
      p: p.querySelector('#imp-models').value.toUpperCase().split(/[,;\s]+/).map(x => x.replace(/[\-\/.]/g, '')).filter(x => x.length >= 2) };
    try { await put(meta, file); closePanel(); toast('Saved to this phone'); refresh(); } catch (err) { toast('This phone’s storage is full or blocked for this app.'); }
  });
}

// Fallback: user downloads the PDF in the browser, then adds the file.
function manualPanel(meta, why) {
  closePanel();
  const p = document.createElement('div');
  p.className = 'off-panel'; p.id = 'off-panel'; p.setAttribute('role', 'dialog');
  p.innerHTML = `<div class="off-card"><h3>Save this manual by hand</h3>
   <p><b>${esc(meta.ti)}</b></p>
   <p class="meta">${N ? 'The download didn’t work' + (why ? ' (' + esc(why) + ')' : '') + '. The link may have moved, or the site needs a browser.' : 'The manufacturer’s site doesn’t let apps download its files directly.'} Two quick steps:</p>
   <ol><li>Open the PDF and use your browser’s download button to save it to the phone.
     <a class="go off-open-pdf" href="${esc(meta.u)}" rel="noopener" target="_blank">Open the PDF</a></li>
   <li>Come back here and pick the downloaded file:</li></ol>
   <label class="go off-pick">Add the downloaded PDF<input type="file" accept="application/pdf,.pdf" hidden data-for="${esc(meta.u)}"></label>
   <button class="back" data-off-close="1">Cancel</button></div>`;
  p._meta = meta;
  const t = document.getElementById('off-toast'); if (t) t.hidden = true;   // don't cover the steps
  document.body.appendChild(p);
  p.addEventListener('click', e => { if (e.target === p) closePanel(); });   // tap the dimmed backdrop to close
}
const closePanel = () => document.getElementById('off-panel')?.remove();

let tt;
function toast(msg) {
  let t = document.getElementById('off-toast');
  if (!t) { t = document.createElement('div'); t.id = 'off-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 4000);
}

async function open(u) {
  const m = saved.get(u);
  try {
    let blob;
    if (m && m.native && N) { const url = N.savedUrl(m.id); if (url) blob = await (await fetch(url)).blob(); }
    else blob = await getBlob(u);
    if (!blob) throw 0;
    if (window.PDFView) window.PDFView.open(blob, { title: m?.ti || 'Manual' });
    else toast('The viewer is still loading. Try again in a moment.');
  } catch (e) { toast('Couldn’t open the saved copy. Delete it and save it again.'); }
}

// Buttons rendered next to every manual link (see manLink in index.html).
window.OfflineDocs = {
  isSaved: u => saved.has(u),
  mine: () => [...saved.values()].filter(m => m.mine),
  isBusy: u => busy.has(u),
  packBusy: () => packBusy,
  saveAll,
  // "Save all for offline" button for a unit's manuals ('' when there is nothing downloadable)
  packButton(metas, label) {
    const d = metas.filter(canSave), left = d.filter(m => !saved.has(m.u));
    if (!d.length) return '';
    if (!left.length) return `<p class="meta off-pack">All ${d.length} downloadable manuals for this unit are saved on this phone.</p>`;
    return `<p class="off-pack"><button class="chip" data-off-all="${esc(d.map(m => m.u).join('\n'))}" data-label="${esc(label || '')}"${packBusy ? ' disabled' : ''}>${packBusy ? 'Saving…' : `Save all ${left.length === d.length ? d.length : left.length + ' remaining'} for offline`}</button> <span class="meta">for jobs with no signal</span></p>`;
  },
  list: () => [...saved.values()].sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || '')),
  totalBytes: () => [...saved.values()].reduce((s, m) => s + (m.size || 0), 0),
  button: m => !saved.has(m.u) && !/\.pdf($|[?#])|\/dA\/|shareddocs\.com|\/documents?\/|download/i.test(m.u) ? '' : saved.has(m.u)
    ? `<button class="off-btn off-saved" data-off-open="${esc(m.u)}">Open offline</button>`
    : `<button class="off-btn" data-off-save="${esc(m.u)}"${busy.has(m.u) ? ' disabled' : ''}>${busy.has(m.u) ? 'Saving…' : 'Save offline'}</button>`,
  savedSection() {
    const L = this.list();
    const imp = `<label class="chip off-import">Add a PDF from this phone<input type="file" accept="application/pdf,.pdf" hidden data-for="__import__"></label>`;
    if (!L.length) return `<div class="box"><b>Saved on this phone:</b> none yet. Tap “Save offline” on any manual to keep it for jobs with no signal. ${imp}</div>`;
    return `<h3>Saved on this phone · ${L.length} · ${(this.totalBytes() / 1048576).toFixed(1)} MB</h3>
    <div class="links">${L.map(m => `<div class="off-row"><button class="off-open" data-off-open="${esc(m.u)}"><span class="kind kind-${esc(m.k || '')}">${esc(m.kl || 'PDF')}</span> ${esc(m.ti)}<br><span class="meta">${esc([m.bn, m.s].filter(Boolean).join(' · '))}</span></button><button class="off-del" data-off-del="${esc(m.u)}" aria-label="Delete saved copy">Delete</button></div>`).join('')}</div>${imp}`;
  }
};
const metaFor = u => (window.manualByUrl && window.manualByUrl(u)) || { u, ti: 'Manual' };

document.addEventListener('click', e => {
  const pk = e.target.closest('[data-off-all]');
  if (pk) { e.preventDefault(); saveAll(pk.dataset.offAll.split('\n').filter(Boolean).map(metaFor), pk.dataset.label); return; }
  const b = e.target.closest('[data-off-save],[data-off-open],[data-off-del],[data-off-close]'); if (!b) return;
  e.preventDefault();
  if (b.dataset.offSave) save(metaFor(b.dataset.offSave));
  else if (b.dataset.offOpen) open(b.dataset.offOpen);
  else if (b.dataset.offDel) {
    if (b.dataset.confirm) remove(b.dataset.offDel);
    else { b.dataset.confirm = '1'; b.textContent = 'Tap again to delete'; setTimeout(() => { if (b.isConnected) { delete b.dataset.confirm; b.textContent = 'Delete'; } }, 3000); }
  }
  else if (b.dataset.offClose) closePanel();
});
document.addEventListener('change', async e => {
  const inp = e.target; if (!inp.dataset || !inp.dataset.for || !inp.files?.[0]) return;
  const f = inp.files[0]; inp.value = '';
  if (!(await isPdf(f))) { toast('That file isn’t a PDF.'); return; }
  if (inp.dataset.for === '__import__') { importPanel(f); return; }
  const meta = metaFor(inp.dataset.for);
  const packRow = inp.closest('#off-panel[data-pack] .off-row');
  try {
    await put(meta, f); toast('Saved for offline'); refresh();
    if (packRow) { packRow.innerHTML = `<span>${esc(meta.ti)}</span><span class="meta">Saved ✓</span>`; if (!packRow.parentNode.querySelector('input[type=file]')) closePanel(); }
    else closePanel();
  }
  catch (err) { toast('This phone’s storage is full or blocked for this app.'); }
});

loadIndex();
}
