/* Anonymous usage counts for the owner's GoatCounter dashboard (hvactools.goatcounter.com).
   Counts screens and actions only: no cookies, no model or serial numbers, no photos, no personal data.
   Runs only on the live site; events made offline wait on the phone and are sent when there's signal. */
(function () {
  const HOST = 'hvacdecoder.github.io';
  const END = 'https://hvactools.goatcounter.com/count';
  if (location.hostname !== HOST) { window.HVACMetrics = { event() {}, view() {} }; return; }
  const KEY = 'metrics.queue', MAX = 300;
  const bot = navigator.webdriver ? 153 : 0;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const scr = `${screen.width},${screen.height},${devicePixelRatio || 1}`;

  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } };
  const save = q => { try { localStorage.setItem(KEY, JSON.stringify(q.slice(-MAX))); } catch (e) {} };

  function url(h) {
    const u = new URLSearchParams({ p: h.p, t: h.t || h.p, s: scr, rnd: Math.random().toString(36).slice(2, 9) });
    if (h.e) u.set('e', 'true');
    if (h.r) u.set('r', h.r);
    if (bot) u.set('b', String(bot));
    return END + '?' + u;
  }
  let flushing = false;
  async function flush() {
    if (flushing || navigator.onLine === false) return;
    flushing = true;
    try {
      for (let h; (h = load()[0]);) {
        try { await fetch(url(h), { mode: 'no-cors', credentials: 'omit', keepalive: true, cache: 'no-store' }); }
        catch (e) { break; }                          // no connection: keep the rest for later
        save(load().filter(x => x.id !== h.id));      // re-read: more may have been added while sending
      }
    } finally { flushing = false; }
  }
  function push(h) { h.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7); const q = load(); q.push(h); save(q); flush(); }

  const view = (path, title) => push({ p: path, t: title || path, r: views++ ? '' : document.referrer });
  const event = (name, title) => push({ p: name, t: title || name, e: 1 });
  let views = 0;

  // Screens: one view per tab visit, plus how the app was opened
  const tab = () => (location.hash.slice(1) || 'decode').split(/[?&]/)[0];
  view('/' + tab(), 'HVAC Tools — ' + tab());
  event(standalone ? 'open-installed' : 'open-browser', standalone ? 'Opened: installed app' : 'Opened: in browser');
  // tabs switch with history.replaceState (no hashchange event), so count taps on the tab bar too
  let lastTab = tab();
  const tabView = t => { if (t && t !== lastTab) { lastTab = t; view('/' + t, 'HVAC Tools — ' + t); } };
  addEventListener('hashchange', () => tabView(tab()));
  addEventListener('click', e => { const b = e.target.closest && e.target.closest('nav button[data-v]'); if (b) tabView(b.dataset.v); }, true);

  // Actions
  addEventListener('change', e => {
    const id = e.target && e.target.id;
    if (id === 'dec-file' && e.target.files && e.target.files[0]) event('scan-camera', 'Scan: camera photo');
    if (id === 'dec-file2' && e.target.files && e.target.files[0]) event('scan-saved', 'Scan: saved photo');
  }, true);
  addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('a,button');
    if (!t) return;
    if (t.hasAttribute('data-tool')) event('tool-' + t.getAttribute('data-tool'), 'Tool: ' + t.getAttribute('data-tool'));
    else if (t.matches('.man-row a')) event('manual-open', 'Manual opened');
    else if (t.hasAttribute('data-off-save')) event('manual-save', 'Manual saved offline');
    else if (t.hasAttribute('data-off-open')) event('manual-open-offline', 'Saved manual opened');
    else if (t.hasAttribute('data-unit-eq')) event('decode-codes', 'Decode: opened unit error codes');
    else if (t.id === 'dec-charge') event('decode-charging', 'Decode: opened charging tool');
    else if (t.id === 'rep-submit' || t.id === 'rep-share') event('read-error-report', 'Read-error report sent');
  }, true);
  // Decode results opened from typing (counted once per model shown, no numbers recorded)
  // (counted once the numbers have stopped changing for a few seconds, so typing doesn't count every keystroke)
  let lastDecode = '', seen = '';
  setInterval(() => {
    const s = typeof window.__hvacDecodeState === 'function' ? window.__hvacDecodeState() : window.__hvacDecodeState; if (!s) return;
    const k = (s.model || '') + '|' + (s.serial || '');
    const stable = k === seen; seen = k;
    if (stable && k !== lastDecode && !s.busy && (s.model || s.serial) && document.querySelector('#dec-res .dec-card')) {
      lastDecode = k;
      const brand = (document.querySelector('#dec-res .dec-brand h2') || {}).textContent || '';
      event('decode', 'Decoded a unit');
      if (brand) event('brand-' + brand.split('/')[0].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'), 'Decoded brand: ' + brand.split('/')[0].trim());
    }
  }, 4000);
  const wrap = (name, ev, title) => { const f = window[name]; if (typeof f === 'function') window[name] = function () { event(ev, title); return f.apply(this, arguments); }; };
  setTimeout(() => {
    wrap('openEq', 'codes-equipment', 'Codes: opened a code set');
  }, 0);
  addEventListener('appinstalled', () => event('installed', 'App installed'));

  addEventListener('online', flush);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) flush(); });
  window.HVACMetrics = { event, view };
})();
