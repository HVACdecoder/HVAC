/* Website install + offline support (does nothing inside the Android app's WebView).
 * - registers sw.js and shows "Saving the app for offline use… 63%" while it caches everything
 * - "Install" (Chrome / Edge / Samsung Internet on Android and desktop) and "Add to Home Screen" steps on iPhone / iPad
 * - offline strip, "Update available — Reload" toast, "Sign in again" when the Cloudflare Access sign-in has expired
 * - Tools → "Install & offline" page with the same controls and the cache status
 */
(() => {
  if (window.HVACNative) return;
  const LS = { dismiss: 'hvac-install-dismissed', ver: 'hvac-sw-version' };
  const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = s => document.querySelector(s);

  const standalone = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || matchMedia('(display-mode: minimal-ui)').matches || navigator.standalone === true;
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const iosSafari = isIOS && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
  const swOK = 'serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname));

  let deferred = null;             // beforeinstallprompt event
  let reg = null;
  let waiting = null;              // SW waiting to take over
  let reloading = false;
  let wantReload = false;
  const st = { pct: null, saving: false, update: false, ready: false, failed: '', version: get(LS.ver) || '', auth: false };

  // ---------- styles ----------
  const css = document.createElement('style');
  css.textContent = `
#pwa-net{background:#3b3f47;color:#fff;font-weight:700;font-size:14px;text-align:center;padding:8px 12px;line-height:1.3}
#pwa-net::before{content:'';display:inline-block;width:9px;height:9px;border-radius:50%;background:#ffb547;margin-right:8px;vertical-align:1px}
.pwa-strip{background:var(--card);border-bottom:1px solid var(--line);font-size:15px}
.pwa-strip .wrap{display:flex;align-items:center;gap:10px;padding-top:10px;padding-bottom:10px;flex-wrap:wrap}
.pwa-strip .pwa-msg{flex:1 1 220px}
.pwa-strip button,.pwa-sheet button,.pwa-toast button,.pwa-tool button{border-radius:999px;font-weight:800;min-height:44px;padding:8px 16px;border:2px solid var(--blue2);background:var(--bg);color:var(--blue2)}
.pwa-strip button.pri,.pwa-sheet button.pri,.pwa-toast button.pri,.pwa-tool button.pri{background:var(--blue);border-color:var(--blue);color:#fff}
.pwa-strip button.x{border-color:transparent;background:none;color:var(--mute)}
.pwa-bar{height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin-top:6px}
.pwa-bar i{display:block;height:100%;background:var(--blue2);width:0;transition:width .2s}
.pwa-toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:var(--ink);color:var(--bg);padding:10px 10px 10px 16px;border-radius:14px;font-weight:700;z-index:58;display:flex;align-items:center;gap:12px;max-width:94vw;box-shadow:0 6px 24px rgb(0 0 0/.25)}
.pwa-toast button.pri{border-color:var(--bg)}
.pwa-sheet{position:fixed;inset:0;background:rgb(0 0 0/.5);display:grid;place-items:end center;z-index:70;padding:12px}
.pwa-sheet .card{background:var(--bg);color:var(--ink);border:1px solid var(--edge);border-radius:16px;padding:18px;max-width:520px;width:100%}
.pwa-sheet h3{margin:0 0 10px}.pwa-sheet ol{padding-inline-start:22px;margin:8px 0 14px}.pwa-sheet li{margin:10px 0}
.pwa-ico{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:7px;background:var(--card);border:1px solid var(--line);vertical-align:middle;margin:0 2px}
.pwa-tool .box2{background:var(--card);border-radius:12px;padding:14px;margin:10px 0}
.pwa-tool .row2{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px}
.pwa-tool dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:0}.pwa-tool dt{color:var(--mute)}.pwa-tool dd{margin:0;font-weight:700}
`;
  document.head.appendChild(css);

  const header = () => document.querySelector('header');
  function strip(id, html) {
    let el = document.getElementById(id);
    if (!html) { el && el.remove(); return null; }
    if (!el) {
      el = document.createElement('div'); el.id = id; el.className = 'pwa-strip'; el.setAttribute('role', 'status');
      const h = header(); h ? h.after(el) : document.body.prepend(el);
    }
    el.innerHTML = `<div class="wrap">${html}</div>`;
    return el;
  }

  // ---------- offline indicator ----------
  function net() {
    let el = document.getElementById('pwa-net');
    if (navigator.onLine) { el && el.remove(); }
    else if (!el) {
      el = document.createElement('div'); el.id = 'pwa-net'; el.setAttribute('role', 'status');
      el.textContent = 'Offline — everything except opening manufacturer links still works';
      document.body.prepend(el);
    }
    refreshTool();
  }
  addEventListener('online', () => { net(); checkUpdate(); });
  addEventListener('offline', net);

  // ---------- saving for offline (progress) ----------
  function showProgress() {
    if (st.saving && st.pct != null) {
      const what = st.update ? 'Downloading the update' : 'Saving the app for offline use';
      strip('pwa-save', `<div class="pwa-msg"><b>${what}… ${st.pct}%</b><div class="pwa-bar" aria-hidden="true"><i style="width:${st.pct}%"></i></div></div>`);
    } else if (st.failed) {
      strip('pwa-save', `<div class="pwa-msg">Couldn’t finish saving the app for offline use (${navigator.onLine ? 'connection dropped' : 'offline'}). It will try again next time it’s opened with signal.</div><button class="x" data-pwa="hide-save">Hide</button>`);
    } else strip('pwa-save', '');
    refreshTool();
  }
  let doneTimer;
  function onSW(e) {
    const d = e.data || {};
    if (d.type === 'precache-progress') {
      st.update = !!d.update; st.failed = '';
      // tiny updates (a few small files) finish too fast to be worth a bar
      if (!d.update || d.total > 300000) { st.saving = d.pct < 100; st.pct = d.pct; showProgress(); }
    } else if (d.type === 'precache-done') {
      st.saving = false; st.pct = 100; st.version = d.version; st.ready = true;
      if (!d.update) {
        set(LS.ver, d.version);
        strip('pwa-save', `<div class="pwa-msg"><b>Saved for offline use.</b> Codes, Decode, Manuals search and Tools now work with no signal.</div><button class="x" data-pwa="hide-save">OK</button>`);
        clearTimeout(doneTimer); doneTimer = setTimeout(() => strip('pwa-save', ''), 8000);
      } else strip('pwa-save', '');
      refreshTool();
    } else if (d.type === 'precache-failed') {
      st.saving = false; st.failed = d.message || 'failed'; showProgress();
    } else if (d.type === 'activated') {
      st.version = d.version; st.ready = true; set(LS.ver, d.version); refreshTool();
    } else if (d.type === 'version') {
      st.version = d.version; st.ready = true; set(LS.ver, d.version); refreshTool();
    } else if (d.type === 'auth-expired') {
      if (navigator.onLine) signedOut();
    }
  }

  // ---------- updates ----------
  const formBusy = () => {
    if (document.querySelector('.off-panel, .pwa-sheet, dialog[open], [role=dialog]:not([hidden])')) return true;
    const a = document.activeElement;
    return !!(a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'search' && a.value)) && a.closest('form'));
  };
  function updateToast() {
    if (!waiting || document.getElementById('pwa-update')) return;
    const t = document.createElement('div'); t.id = 'pwa-update'; t.className = 'pwa-toast'; t.setAttribute('role', 'status');
    t.innerHTML = `<span>Update available</span><button class="pri" data-pwa="reload">Reload</button><button data-pwa="later" aria-label="Later">Later</button>`;
    document.body.appendChild(t);
    refreshTool();
  }
  function applyUpdate() {
    if (!waiting) return;
    if (formBusy() && !confirm('Reload now? Anything typed into the open form will be lost.')) return;
    wantReload = true;
    waiting.postMessage({ type: 'SKIP_WAITING' });
    setTimeout(() => { if (wantReload && !reloading) { reloading = true; location.reload(); } }, 4000);
  }
  function track(w) {
    if (!w) return;
    const ready = () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { waiting = w; updateToast(); } };
    ready(); w.addEventListener('statechange', ready);
  }
  let lastCheck = 0;
  async function checkUpdate(force) {
    if (!reg || !navigator.onLine) return;
    const t = Date.now(); if (!force && t - lastCheck < 30 * 60 * 1000) return; lastCheck = t;
    try { await reg.update(); st.auth = false; strip('pwa-auth', ''); }
    catch (e) { probeAuth(); }
    refreshTool();
  }
  // reg.update() fails quietly when Cloudflare Access sends its sign-in page instead of sw.js; find out if that's why.
  async function probeAuth() {
    if (!navigator.onLine) return;
    try {
      const r = await fetch('sw.js', { cache: 'no-store', redirect: 'manual', credentials: 'same-origin' });
      if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403 || /text\/html/.test(r.headers.get('content-type') || '')) signedOut();
    } catch (e) { /* network trouble, not sign-in */ }
  }
  function signedOut() {
    st.auth = true;
    strip('pwa-auth', `<div class="pwa-msg">Your sign-in has expired. The app still works offline; sign in again to get updates and save manuals.</div><button class="pri" data-pwa="signin">Sign in</button><button class="x" data-pwa="hide-auth">Later</button>`);
    refreshTool();
  }
  const signIn = () => { location.href = new URL('./?signin=1', location.href).href; };

  // ---------- install ----------
  const dismissed = () => get(LS.dismiss) === '1';
  const canInstall = () => !standalone() && (!!deferred || isIOS);
  function installBanner() {
    if (!canInstall() || dismissed()) { strip('pwa-install', ''); return; }
    const msg = isIOS ? 'Add this app to your Home Screen: it opens full screen and works with no signal.' : 'Install this app on this device: it opens like an app and works with no signal.';
    strip('pwa-install', `<div class="pwa-msg">${msg}</div><button class="pri" data-pwa="install">${isIOS ? 'Show me how' : 'Install'}</button><button class="x" data-pwa="dismiss">Not now</button>`);
  }
  async function install() {
    if (deferred) {
      const ev = deferred; deferred = null;
      try { ev.prompt(); const r = await ev.userChoice; if (r && r.outcome === 'dismissed') set(LS.dismiss, '1'); } catch (e) {}
      installBanner(); refreshTool(); return;
    }
    if (isIOS) iosSheet();
  }
  function iosSheet() {
    closeSheet();
    const share = `<span class="pwa-ico" aria-hidden="true"><svg width="16" height="18" viewBox="0 0 16 18"><path d="M8 1v11M4 5l4-4 4 4M2 9v8h12V9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
    const plus = `<span class="pwa-ico" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16"><rect x="1" y="1" width="14" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.5v7M4.5 8h7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></span>`;
    const p = document.createElement('div'); p.className = 'pwa-sheet'; p.id = 'pwa-sheet'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Add to Home Screen');
    p.innerHTML = `<div class="card"><h3>Add to Home Screen</h3>
      ${iosSafari ? '' : '<p class="meta">Easiest in <b>Safari</b>. In other browsers the Share button may be in the ⋯ menu.</p>'}
      <ol><li>Tap the <b>Share</b> button ${share} ${/iPad/.test(ua) || navigator.maxTouchPoints > 1 && !/iPhone/.test(ua) ? 'at the top of the screen' : 'at the bottom of the screen (or in the ⋯ menu)'}.</li>
      <li>Scroll down and tap <b>Add to Home Screen</b> ${plus}.</li>
      <li>Make sure <b>Open as Web App</b> is on (if shown), then tap <b>Add</b>.</li></ol>
      <p class="meta">Open it from the new Home Screen icon. Sign in once, keep it open until “Saved for offline use” shows, and it works with no signal after that.</p>
      <button class="pri" data-pwa="close-sheet">OK</button></div>`;
    p.addEventListener('click', e => { if (e.target === p) closeSheet(); });
    document.body.appendChild(p);
    p.querySelector('button').focus();
  }
  const closeSheet = () => { const s = document.getElementById('pwa-sheet'); if (s) { s.remove(); return true; } return false; };

  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; installBanner(); refreshTool(); });
  addEventListener('appinstalled', () => { deferred = null; strip('pwa-install', ''); refreshTool(); });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', () => { installBanner(); refreshTool(); });

  // Back button / Escape closes the instructions sheet first.
  const prevBack = window.HVACBack;
  window.HVACBack = () => closeSheet() || (prevBack ? prevBack() : false);
  addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-pwa]'); if (!b) return;
    const a = b.dataset.pwa;
    if (a === 'install') install();
    else if (a === 'dismiss') { set(LS.dismiss, '1'); strip('pwa-install', ''); }
    else if (a === 'reload') applyUpdate();
    else if (a === 'later') { document.getElementById('pwa-update')?.remove(); }
    else if (a === 'signin') signIn();
    else if (a === 'hide-auth') strip('pwa-auth', '');
    else if (a === 'hide-save') { st.failed = ''; strip('pwa-save', ''); }
    else if (a === 'close-sheet') closeSheet();
    else if (a === 'check') { b.disabled = true; b.textContent = 'Checking…'; checkUpdate(true).then(() => { b.disabled = false; b.textContent = 'Check for updates'; if (!waiting && !st.auth && b.isConnected) b.insertAdjacentHTML('afterend', '<span class="meta" style="align-self:center">You have the latest version.</span>'); }); }
  });

  // ---------- Tools → Install & offline ----------
  let toolEl = null;
  async function drawTool() {
    if (!toolEl || !toolEl.isConnected) { toolEl = null; return; }
    let est = null; try { est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch (e) {}
    let persisted = null; try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch (e) {}
    const mb = n => (n / 1048576).toFixed(n > 1e8 ? 0 : 1) + ' MB';
    const installed = standalone();
    const offline = navigator.serviceWorker && navigator.serviceWorker.controller ? (st.saving ? `Saving… ${st.pct}%` : 'Ready — works with no signal') : (swOK ? (st.saving ? `Saving… ${st.pct ?? 0}%` : 'Not saved yet') : 'Not available here (needs https)');
    let inst;
    if (installed) inst = '<p>Installed — you are using the app version.</p>';
    else if (deferred) inst = '<p>Install it to open it from the Home Screen like an app.</p><div class="row2"><button class="pri" data-pwa="install">Install</button></div>';
    else if (isIOS) inst = '<p>Add it to the Home Screen to open it like an app.</p><div class="row2"><button class="pri" data-pwa="install">Show me how</button></div>';
    else inst = '<p>Use your browser menu (⋮) → <b>Install app</b> or <b>Add to Home screen</b>. If it isn’t there, open this site in Chrome or Edge.</p>';
    toolEl.innerHTML = `<div class="pwa-tool">
      <div class="box2"><h3>Install</h3>${inst}</div>
      <div class="box2"><h3>Offline</h3><dl>
        <dt>Status</dt><dd>${esc(offline)}</dd>
        <dt>Connection</dt><dd>${navigator.onLine ? 'Online' : 'Offline'}</dd>
        <dt>Version</dt><dd>${esc(st.version || '—')}</dd>
        ${est ? `<dt>Stored on this device</dt><dd>${mb(est.usage || 0)}</dd>` : ''}
        ${persisted != null ? `<dt>Protected from clean-up</dt><dd>${persisted ? 'Yes' : 'No (the browser may clear it if storage runs low)'}</dd>` : ''}
      </dl>
      <div class="row2">${waiting ? '<button class="pri" data-pwa="reload">Update now</button>' : `<button data-pwa="check"${navigator.onLine && reg ? '' : ' disabled'}>Check for updates</button>`}${st.auth ? '<button class="pri" data-pwa="signin">Sign in again</button>' : ''}</div></div>
      <p class="meta">Saved manuals (Manuals → Save offline) are kept separately and stay when the app updates.</p></div>`;
  }
  function refreshTool() { if (toolEl) drawTool(); }
  (window.HVACTools = window.HVACTools || []).push({
    id: 'install', title: 'Install & offline', summary: 'Put the app on your Home Screen, offline status, updates', order: 98,
    render(el) { toolEl = el; drawTool(); }
  });

  // ---------- start ----------
  function start() {
    net();
    installBanner();
    // back from "Sign in again": drop ?signin from the address
    if (/[?&]signin=/.test(location.search)) { const u = new URL(location.href); u.searchParams.delete('signin'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
    if (!swOK) return;
    navigator.serviceWorker.addEventListener('message', onSW);
    navigator.serviceWorker.startMessages && navigator.serviceWorker.startMessages();
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (wantReload && !reloading) { reloading = true; location.reload(); }
      navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage({ type: 'GET_VERSION' });
    });
    navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }).then(r => {
      reg = r;
      if (r.waiting && navigator.serviceWorker.controller) { waiting = r.waiting; updateToast(); }
      track(r.installing);
      r.addEventListener('updatefound', () => track(r.installing));
      if (navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'GET_VERSION' });
      setTimeout(() => checkUpdate(true), 5000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
      try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
    }).catch(() => probeAuth());
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
