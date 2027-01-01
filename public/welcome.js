/* First-run welcome: appearance, a location for "Where to get parts" (optional), and photo sharing (off unless
   turned on). Shown once per phone; everything stays changeable in Settings. Keys it sets are the same ones
   Settings uses: hvac-theme-v (via window.setTheme), parts.places / parts.placeIdx / parts.state (via HVACPlaces),
   share.enabled / share.wifiOnly / share.asked. */
(function () {
  const K = 'hvac-welcomed';
  const has = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  // ?welcome shows it again (for testing); automated test browsers don't get it unless asked
  if (!/[?&]welcome\b/.test(location.search) && (has(K) || /[?&]nowelcome\b/.test(location.search) || navigator.webdriver)) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let theme = (window.HVACStore && HVACStore.get('hvac-theme-v', 'auto')) || 'auto', place = null, share = false;

  function open() {
    const p = document.createElement('div');
    p.className = 'wel-back'; p.id = 'wel';
    p.innerHTML = `<div class="wel" role="dialog" aria-modal="true" aria-labelledby="wel-h">
      <h2 id="wel-h">Welcome to HVAC Tools</h2>
      <p class="meta">Three quick choices. You can change any of them later in Settings.</p>
      <section><h3>Appearance</h3>
        <div class="wel-seg" role="radiogroup" aria-label="Appearance">${['auto', 'light', 'dark'].map(t => `<button type="button" role="radio" data-wt="${t}" aria-checked="${t === theme}">${{ auto: 'Auto', light: 'Light', dark: 'Dark' }[t]}</button>`).join('')}</div>
        <p class="meta">Auto follows your phone's setting.</p></section>
      <section><h3>Your location <span class="meta">optional</span></h3>
        <p class="meta">Sorts supply houses by distance under "Where to get parts". Stays on this phone.</p>
        <div class="wel-loc"><input id="wel-where" placeholder="ZIP or City, ST" autocomplete="postal-code" enterkeyhint="done"><button type="button" class="chip" id="wel-gps">Use my location</button></div>
        <p class="meta" id="wel-loc-msg" aria-live="polite"></p></section>
      <section><h3>Help improve scanning</h3>
        <label class="wel-tg"><input type="checkbox" id="wel-share"><span><b>Share rating plate and thermostat photos</b><br>
        <span class="meta">After a scan, sends a crop of the photo and the numbers you confirmed, so the app gets better at reading them. No location, name or account. Waits for Wi-Fi.</span></span></label></section>
      <button type="button" class="go" id="wel-done">Get started</button>
      <button type="button" class="back wel-skip" id="wel-skip">Skip for now</button></div>`;
    document.body.appendChild(p);
    document.body.classList.add('wel-open');
    setTimeout(() => { const d = p.querySelector('.wel'); d.tabIndex = -1; d.focus({ preventScroll: true }); }, 50);
  }
  const msg = t => { const m = document.getElementById('wel-loc-msg'); if (m) m.textContent = t; };
  async function resolveTyped() {
    const v = (document.getElementById('wel-where') || {}).value || '';
    if (!v.trim()) return null;
    if (!window.HVACPlaces) return null;
    const r = await HVACPlaces.resolve(v);
    if (!r) { msg('Couldn\u2019t find that. Try a 5-digit ZIP or "City, ST".'); return false; }
    msg('Found: ' + r.name); return r;
  }
  function close(save) {
    if (save) {
      if (place && window.HVACPlaces) {
        HVACPlaces.add(place.name, place.lat, place.lon);
        const st = /,\s*([A-Z]{2})$/.exec(place.name); if (st && !has('parts.state')) put('parts.state', st[1]);
      }
      put('share.enabled', share ? '1' : '0'); put('share.asked', share ? 'yes' : 'no');
      if (share && has('share.wifiOnly') === null) put('share.wifiOnly', '1');
      window.HVACMetrics && HVACMetrics.event && HVACMetrics.event('welcome-done', 'Welcome finished' + (share ? ' (sharing on)' : '') + (place ? ' (location set)' : ''));
      try { window.HVACShare && HVACShare.refresh && HVACShare.refresh(); } catch (e) {}
    }
    put(K, new Date().toISOString().slice(0, 10));
    const p = document.getElementById('wel'); if (p) p.remove();
    document.body.classList.remove('wel-open');
    try { window.HVACRender && HVACRender(); } catch (e) {}
  }
  document.addEventListener('click', async e => {
    if (!e.target.closest || !e.target.closest('#wel')) return;
    const t = e.target.closest('[data-wt]');
    if (t) { theme = t.dataset.wt; window.setTheme && setTheme(theme); document.querySelectorAll('#wel [data-wt]').forEach(b => b.setAttribute('aria-checked', b === t)); return; }
    if (e.target.closest('#wel-gps')) {
      if (!window.HVACPlaces) return;
      msg('Finding you\u2026');
      try { place = await HVACPlaces.here(); place.name = 'Home area'; msg('Location set. Only used to sort supply houses by distance.'); }
      catch (err) { msg('Location not available. Type a ZIP instead, or skip.'); }
      return;
    }
    if (e.target.closest('#wel-done')) {
      share = !!(document.getElementById('wel-share') || {}).checked;
      const r = await resolveTyped();
      if (r === false) return;           // typed something that didn't resolve: let them fix it or clear it
      if (r) place = r;
      close(true); return;
    }
    if (e.target.closest('#wel-skip')) close(false);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.getElementById('wel')) close(false); if (e.key === 'Enter' && e.target.id === 'wel-where') resolveTyped().then(r => { if (r) place = r; }); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(open, 300)); else setTimeout(open, 300);
})();
