/* Settings tab (data-v "about"): a note from the developer, photo-sharing and other settings (incl. the fix-it corrections count and
   "Forget corrections", window.HVACLearn from learn.js), install & offline, and help.
   Photo-sharing settings live in localStorage ('share.enabled', default off; 'share.wifiOnly', default on).
   decode-ui.js reads the same keys and, when present, window.HVACShare provides { status(), sendNow(), refresh() }. */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v === '1'; } catch (e) { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch (e) {} };

  // Update log: general features only (not each fix, rename, data refresh or small tweak). Newest first. Add a line when a new feature ships.
  const UPDATES = [
    ['Jan 2, 2027', ['Faster, more accurate photo reading: a newer text reader, the lines beside MODEL/SERIAL read first, and the phone\u2019s graphics chip used where it\u2019s faster']],
    ['Jan 1, 2027', ['New look: tabs at the bottom, a slimmer header and smoother screens; a quick setup the first time the app opens (appearance, location, photo sharing)',
      'Blower & airflow settings, gas pressures (with LP kits) and flame sensor / igniter / limit readings after a plate scan',
      'Save all manuals for a scanned unit for offline use in one tap']],
    ['Dec 31, 2026', ['Sequence of operation after a plate scan: step by step for heating, cooling, defrost, fan and hot water, with the manual\u2019s timings, for furnaces, AC and heat pumps, air handlers, ductless, boilers and water heaters',
      'Customize the Decode results: put the sections in your own order and hide the ones you don\u2019t use',
      'Thermostats: photograph the back label or the thermostat on the wall with the same photo button as rating plates; installer setup, test mode, alert history and reset steps for 172 thermostat series',
      'Installer PIN worked out from the thermostat\u2019s date code (e.g. MHK2: date code + 1234) and written into the steps',
      'Manuals tab: equipment filter (thermostats, furnaces, AC & heat pumps, and more); about 2,500 more thermostat manuals']],
    ['Dec 27, 2026', ['Much better photo reading: a second text reader (PaddleOCR) and checks against known model numbers']],
    ['Dec 24, 2026', ['Decode results in collapsible sections that remember which ones you closed']],
    ['Dec 22, 2026', ['Startup and combustion targets from manufacturer manuals', 'Line set charge calculator', 'Favorite manufacturers at the top of every brand list; Codes exact-match toggle and manufacturer filter']],
    ['Dec 20, 2026', ['Recalls and safety notices on decoded units', 'Wiring diagram and control board chart links', 'Learns from numbers you correct after a scan']],
    ['Dec 19, 2026', ['First release: error codes, model and serial decoder, rating-plate photo scan, manuals and installable offline app',
      'Stored fault codes and test modes; fireplaces, boilers, generators, water heaters, unit heaters and thermostats',
      'Where to get parts: parts stores, distributors and nearby supply houses',
      'Guided camera with auto-capture']]
  ];
  const updatesHtml = () => `<details class="card abt-upd"><summary><b>What\u2019s new</b> <span class="meta">Last update ${esc(UPDATES[0][0])}</span></summary>${UPDATES.map(([d, items]) => `<p class="meta" style="margin:.7em 0 .2em"><b>${esc(d)}</b></p><ul style="margin:0 0 0 1.1em;padding:0">${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')}</details>`;
  const ASK = `Turning on photo sharing helps the app get better at reading model and serial numbers from photos.`;

  function css() {
    if (document.getElementById('abt-css')) return;
    const st = document.createElement('style'); st.id = 'abt-css';
    st.textContent = `.abt h3{margin:24px 0 8px}.abt .note{font-size:1.02rem;line-height:1.5}
.abt .card{border:1.5px solid var(--edge,#888);border-radius:14px;padding:14px 14px 10px;margin:12px 0}
.abt .tg{display:flex;align-items:flex-start;gap:12px;padding:10px 0;border-top:1px solid var(--line,#ddd)}
.abt .tg:first-of-type{border-top:0}.abt .tg input{width:22px;height:22px;flex:none;margin-top:2px;accent-color:#073F2C}
.abt .tg b{display:block}.abt .seg{display:inline-flex;border:1.5px solid var(--edge,#888);border-radius:10px;overflow:hidden}
.abt .seg button{border:0;padding:8px 14px;background:transparent;color:inherit;font:inherit}.abt .seg button[aria-pressed=true]{background:#073F2C;color:#fff}
.abt .wait{margin:6px 0 4px}
.abt-favl{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.abt-favl .meta{margin:0}
.abt-fav{display:inline-flex;align-items:center;gap:2px;border:2px solid var(--edge,#888);border-radius:999px;padding-inline-start:12px;font-weight:600}
.abt-fav-x{border:0;background:none;color:inherit;font-size:22px;line-height:1;min-width:44px;min-height:44px;border-radius:999px}`;
    document.head.appendChild(st);
  }

  function shareCard() {
    if (!window.HVACShare) return `<div class="card" id="abt-share"><p class="meta">Photo sharing couldn't load. Reload the app to try again.</p></div>`;
    const on = get('share.enabled', false), wifi = get('share.wifiOnly', true);
    const S = window.HVACShare, s = S && S.status ? S.status() : null;
    const waiting = s && s.waiting ? `<p class="wait">${s.waiting} photo${s.waiting === 1 ? '' : 's'} waiting (about ${(s.bytes / 1048576).toFixed(1)} MB)
      <button class="chip" id="abt-send">Send now</button></p>` : '';
    return `<div class="card" id="abt-share">
<label class="tg"><input type="checkbox" id="abt-share-on"${on ? ' checked' : ''}><span><b>Share plate photos to improve scanning</b>
<span class="meta">After you confirm a model and serial, the app sends a crop of just the rating plate and the confirmed numbers.
No location or photo details, no name or account — only an anonymous ID for this phone. Off unless you turn it on.</span></span></label>
<label class="tg"><input type="checkbox" id="abt-wifi"${wifi ? ' checked' : ''}${on ? '' : ' disabled'}><span><b>Wi-Fi only</b>
<span class="meta">Photos wait on this phone until it's on Wi-Fi. iPhones don't tell websites which network they're on, so with this on,
iPhone photos wait until you tap Send now. Each photo is roughly 200–500 KB.</span></span></label>
${waiting}</div>`;
  }

  // Fix-it feedback (learn.js): how many of the person's own read corrections this phone remembers
  function learnRow() {
    const L = window.HVACLearn; if (!L) return '';
    const n = L.count();
    return `<div class="tg" id="abt-learn" style="align-items:center"><span style="flex:1"><b>Reading fixes remembered</b>
<span class="meta" id="abt-learn-n">${n ? `${n} correction${n === 1 ? '' : 's'} remembered on this phone.` : 'No corrections remembered yet.'} When you fix a misread model or serial,
the scanner remembers the mix-up (like 8 vs S) for that brand and checks for it on later photos. Stays on this phone.</span></span>
<button class="chip" id="abt-learn-forget"${n ? '' : ' disabled'}>Forget corrections</button></div>`;
  }
  document.addEventListener('click', e => {
    if (!(e.target.closest && e.target.closest('#abt-learn-forget')) || !window.HVACLearn) return;
    window.HVACLearn.forget();
    const r = document.getElementById('abt-learn'); if (r) r.outerHTML = learnRow();
    const m = document.getElementById('abt-learn-n'); if (m) m.textContent = 'Forgotten — no corrections remembered now.';
  });

  // Favorite manufacturers (favorites.js): listed with a remove (×) button each, and Clear
  function favRow() {
    const F = window.HVACFav; if (!F) return '';
    const l = F.list();
    return `<div class="tg" id="abt-favs" style="flex-wrap:wrap;align-items:center"><span style="flex:1 1 60%"><b>Favorite manufacturers</b>
<span class="meta">Shown first in every manufacturer list and dropdown. Tap ☆ next to a brand to add it. Stays on this phone.</span></span>
<button class="chip" id="abt-fav-clear"${l.length ? '' : ' disabled'}>Clear</button>
<div class="abt-favl" style="flex:1 1 100%">${l.length ? l.map(f => `<span class="abt-fav">${esc(f.name)}<button type="button" class="abt-fav-x" data-fav-del="${esc(f.key)}" aria-label="Remove ${esc(f.name)} from favorites">×</button></span>`).join('') : '<p class="meta" id="abt-fav-none">No favorite manufacturers yet.</p>'}</div></div>`;
  }
  const redrawFavs = () => { const r = document.getElementById('abt-favs'); if (r) r.outerHTML = favRow(); };
  if (window.HVACFav) window.HVACFav.onChange(redrawFavs);
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-fav-del],#abt-fav-clear'); if (!b || !window.HVACFav) return;
    if (b.id === 'abt-fav-clear') { window.HVACFav.clear(); const c = document.getElementById('abt-fav-clear'); if (c) c.focus(); return; }
    const all = [...document.querySelectorAll('[data-fav-del]')], i = all.indexOf(b);
    window.HVACFav.remove(b.dataset.favDel);
    // keep the focus nearby: the next remove button, else Clear
    const left = document.querySelectorAll('[data-fav-del]'); const nx = left[Math.min(i, left.length - 1)] || document.getElementById('abt-fav-clear'); if (nx) nx.focus();
  });

  function drawPlaces() {
    const el = document.getElementById('abt-places'); if (!el || !window.HVACPlaces) return;
    const P = window.HVACPlaces, l = P.list(), a = P.active();
    el.innerHTML = `<p class="meta">Supply houses are sorted by distance from the place you pick. Saved on this phone only.</p>
${l.map((p, i) => `<div class="tg" style="align-items:center"><label style="flex:1;display:flex;gap:10px;align-items:center"><input type="radio" name="abt-pl" data-pl-use="${i}"${a && a === l[i] || (a && a.name === p.name && a.lat === p.lat) ? ' checked' : ''}> ${esc(p.name)}</label><button class="chip" data-pl-del="${i}">Remove</button></div>`).join('')}
<div class="tg" style="flex-wrap:wrap"><input id="abt-pl-q" placeholder="City, ST or ZIP (e.g. Tacoma, WA)" style="flex:1;min-width:160px;font:inherit;padding:8px;border-radius:10px;border:1.5px solid var(--edge,#888);background:transparent;color:inherit">
<button class="chip" id="abt-pl-add">Add</button><button class="chip" id="abt-pl-gps">Use my location</button></div>
<p class="meta" id="abt-pl-msg"></p>`;
  }

  window.renderAbout = function (view) {
    css();
    const theme = (() => { try { return localStorage.getItem('hvac-theme') || 'auto'; } catch (e) { return 'auto'; } })();
    view.innerHTML = `<div class="abt"><h2>Settings</h2>

<h3>Help improve scanning</h3>${shareCard()}
<h3>Preferences</h3>
<div class="card"><div class="tg" style="align-items:center"><span style="flex:1"><b>Appearance</b></span>
<span class="seg" role="group" aria-label="Appearance">${['auto', 'light', 'dark'].map(t => `<button data-abt-theme="${t}" aria-pressed="${t === theme}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</span></div>
<div class="tg" style="align-items:center"><span style="flex:1"><b>Your state</b><span class="meta">Shows nearby supply houses first under "Where to get parts". Stays on this phone.</span></span><select id="abt-state"><option value="">Not set</option>${['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'].map(x => `<option${x === (localStorage.getItem('parts.state') || '') ? ' selected' : ''}>${x}</option>`).join('')}</select></div>
${learnRow()}
${favRow()}
<div class="tg"><span><b>Number colors</b><span class="meta">Change the colors used for each part of a model or serial number from Decode → Colors.</span></span></div></div>
<h3>Saved places</h3><div class="card" id="abt-places"></div>
<h3>Install &amp; offline</h3><div id="abt-install"></div>
<h3>Updates</h3>${updatesHtml()}
<h3>What the app does</h3><div id="abt-help"></div></div>`;
    drawPlaces();
    const T = window.HVACTools || [], ctx = { esc, store: window.HVACStore || { get: (k, d) => d, set() {} } };
    for (const [id, host] of [['install', 'abt-install'], ['about', 'abt-help']]) {
      const t = T.find(x => x.id === id), el = document.getElementById(host);
      if (t && el) { try { t.render(el, ctx); } catch (e) { el.innerHTML = '<p class="meta">Couldn’t show this section.</p>'; } }
    }
  };

  document.addEventListener('change', e => {
    const id = e.target.id;
    if (id === 'abt-share-on') {
      set('share.enabled', e.target.checked);
      const w = document.getElementById('abt-wifi'); if (w) w.disabled = !e.target.checked;
      window.HVACMetrics && window.HVACMetrics.event(e.target.checked ? 'share-on' : 'share-off', e.target.checked ? 'Photo sharing turned on' : 'Photo sharing turned off');
      window.HVACShare && window.HVACShare.refresh && window.HVACShare.refresh();
    } else if (id === 'abt-state') {
      try { localStorage.setItem('parts.state', e.target.value); } catch (err) {}
    } else if (id === 'abt-wifi') {
      set('share.wifiOnly', e.target.checked);
      window.HVACShare && window.HVACShare.refresh && window.HVACShare.refresh();
    }
  });
  document.addEventListener('click', async e => {
    const pl = e.target.closest && e.target.closest('[data-pl-use],[data-pl-del],#abt-pl-add,#abt-pl-gps');
    if (pl && window.HVACPlaces) {
      const P = window.HVACPlaces, msg = document.getElementById('abt-pl-msg');
      if (pl.dataset.plUse) P.setActive(+pl.dataset.plUse);
      else if (pl.dataset.plDel) P.remove(+pl.dataset.plDel);
      else if (pl.id === 'abt-pl-add') {
        const q = document.getElementById('abt-pl-q').value, r = await P.resolve(q);
        if (!r) { if (msg) msg.textContent = 'Couldn’t find that place. Try a 5-digit ZIP or "City, ST".'; return; }
        P.add(r.name, r.lat, r.lon);
      } else if (pl.id === 'abt-pl-gps') {
        try { const r = await P.here(); const nm = prompt('Name this place', 'Home') || 'My location'; P.add(nm, r.lat, r.lon); }
        catch (err) { if (msg) msg.textContent = 'Location isn’t available. Allow location for this site, or type a city or ZIP.'; return; }
      }
      drawPlaces(); return;
    }
    const b = e.target.closest && e.target.closest('[data-abt-theme],#abt-send');
    if (!b) return;
    if (b.id === 'abt-send') {
      b.disabled = true; b.textContent = 'Sending…';
      Promise.resolve(window.HVACShare && window.HVACShare.sendNow && window.HVACShare.sendNow()).finally(() => {
        const c = document.getElementById('abt-share'); if (c) c.outerHTML = shareCard();
      });
      return;
    }
    if (window.setTheme) window.setTheme(b.dataset.abtTheme);
    document.querySelectorAll('[data-abt-theme]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  });
})();
