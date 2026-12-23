/* "Where to get parts": official parts channels, distributors that list the brand, and distributor locators.
   Data: tools/parts-sources.json (checked against manufacturers' and distributors' own pages).
   window.HVACParts.html(brandId, opts) -> HTML ('' when nothing is known); also a Tools entry listing every brand. */
(function () {
  let P = null, R = null; const wait = [];
  fetch('tools/parts-regional.json').then(r => r.ok ? r.json() : null).then(d => { R = d; try { window.redrawDecode && window.redrawDecode(); } catch (e) {} }).catch(() => {});
  const myState = () => { try { return localStorage.getItem('parts.state') || ''; } catch (e) { return ''; } };
  // Regional / independent supply houses that list this brand; the user's state first
  function regional(b) {
    if (!R || !R.distributors) return '';
    const ids = new Set([b.id, ...(b.alsoIds || [])]);
    const list = R.distributors.filter(d => (d.brandIds || []).some(i => ids.has(i)));
    if (!list.length) return '';
    const st = myState();
    const near = st ? list.filter(d => (d.states || []).includes(st)) : [];
    const rest = list.filter(d => !near.includes(d));
    const li = d => `<li>${link(d.url, d.name)} <span class="meta">(${esc((d.states || []).join(', ') || d.region || 'regional')}${d.statesVerified === false && (d.states || []).length ? ', area approximate' : ''})</span></li>`;
    let h = '';
    if (near.length) h += `<p><b>Supply houses in ${esc(st)}:</b></p><ul>${near.map(li).join('')}</ul>`;
    if (rest.length) h += `<details><summary>${st ? 'Other regional supply houses' : 'Regional supply houses'} (${rest.length})${st ? '' : ' — set your state in About to see local ones first'}</summary><ul>${rest.map(li).join('')}</ul></details>`;
    return h;
  }
  fetch('tools/parts-sources.json').then(r => r.json()).then(d => { P = d; wait.splice(0).forEach(f => f()); try { window.redrawDecode && window.redrawDecode(); } catch (e) {} }).catch(() => {});
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const find = id => P && id ? P.brands.filter(b => b.id === id || (b.alsoIds || []).includes(id)) : [];
  const link = (u, t) => u ? `<a href="${esc(u)}" rel="noopener">${esc(t)}</a>` : esc(t);

  function one(b, compact) {
    const h = [];
    if (b.dealerOnly) h.push('<p class="meta"><b>Parts are sold through dealers / distributors only</b>, not directly to homeowners.</p>');
    if ((b.oemParts || []).length) h.push(`<p><b>Official parts:</b> ${b.oemParts.map(o => link(o.url, o.name) + (o.note ? ` <span class="meta">— ${esc(o.note)}</span>` : '')).join('; ')}</p>`);
    if (b.locator && b.locator.url) h.push(`<p>${link(b.locator.url, b.locator.name || 'Find a distributor')}</p>`);
    const ds = b.distributors || [];
    if (ds.length) {
      const items = ds.map(d => `<li>${link(d.url, d.name)}${d.scope ? ` <span class="meta">(${esc(d.scope)})</span>` : ''}</li>`).join('');
      h.push(compact ? `<details><summary>Distributors that list ${esc(b.names?.[0] || '')} (${ds.length})</summary><ul>${items}</ul></details>` : `<p><b>Distributors that list this brand:</b></p><ul>${items}</ul>`);
    }
    if (window.HVACPlaces) {
      const names = [...(b.oemParts || []).map(d => d.name), ...(b.distributors || []).map(d => d.name), ...((R && R.distributors) || []).filter(d => (d.brandIds || []).some(i => i === b.id || (b.alsoIds || []).includes(i))).map(d => d.name)];
      const near = window.HVACPlaces.nearest(names, 6); if (near.length) h.push(window.HVACPlaces.branchHtml(near));
    }
    const rg = regional(b); if (rg) h.push(rg);
    if (b.notes) h.push(`<p class="meta">${esc(b.notes)}</p>`);
    return h.join('');
  }

  function html(brandId, opts = {}) {
    if (!P) return '';
    const bs = find(brandId); if (!bs.length) return '';
    return `<div class="dec-links parts-src"><h3>Where to get parts</h3>${bs.map(b => (bs.length > 1 ? `<h4>${esc((b.names || [b.id]).join(' / '))}</h4>` : '') + one(b, opts.compact !== false)).join('')}
<p class="meta">Distributor lists show brands they carry (often parts, not always equipment); stock varies by branch — call ahead. Checked ${esc(P.checked || '')}.</p></div>`;
  }

  (window.HVACTools = window.HVACTools || []).push({
    id: 'parts-sources', title: 'Where to get parts', order: 40,
    summary: 'Official parts stores, distributors and locators for each brand',
    render(el) {
      const draw = () => {
        if (!P) { el.innerHTML = '<p class="empty">Loading…</p>'; return; }
        const bs = []; for (const b of P.brands) { const ns = SPLIT(b.names || [b.id]); for (const n of ns) bs.push({ b, n, g: n === ns[0] ? '' : ns[0] }); }
        const K = window.HVACNameKey || (x => x.toLowerCase()), cnt = {}; for (const x of bs) cnt[K(x.n)] = (cnt[K(x.n)] || 0) + 1;
        for (const x of bs) if (cnt[K(x.n)] < 2) x.g = '';
        bs.sort((x, y) => x.n.localeCompare(y.n));
        // favorite manufacturers (favorites.js) first, under "★ Favorites"
        const F = window.HVACFav, sp = F ? F.split(bs, x => x.n) : { favs: [], rest: bs };
        const item = (fav) => ({ b, n, g }) => `<details class="card ps-item${fav ? ' ps-fav' : ''}" data-q="${esc(n.toLowerCase())}" data-g="${esc((b.names || []).join(' | ').toLowerCase())}"><summary><b>${esc(n)}</b>${g ? ` <span class="meta">(${esc(g)})</span>` : ''}${F ? F.star(n) : ''}</summary>${one(b, false)}</details>`;
        el.innerHTML = `<input type="search" id="ps-q" class="ps-q" placeholder="Search brands or distributors…" aria-label="Search brands or distributors" autocomplete="off" enterkeyhint="search">
<p class="meta" id="ps-none" hidden>No brand or distributor matches that.</p>
<p class="meta">Tap a brand. Distributor stock varies by branch — call ahead.</p>` +
          (sp.favs.length ? `<h3 class="fav-h" id="ps-fav-h">★ Favorites</h3>${sp.favs.map(item(true)).join('')}<h3 id="ps-all-h">All brands</h3>` : '') +
          sp.rest.map(item(false)).join('') +
          `<h3 id="ps-nat">National distributors</h3>` + (P.national || []).map(n => `<details class="card ps-item ps-natl" data-q="${esc(n.name.toLowerCase())}"><summary><b>${esc(n.name)}</b></summary><p>${link(n.url, 'Website')}${n.brandsUrl ? ' · ' + link(n.brandsUrl, 'Brands they carry') : ''}</p>${(n.carries || []).length ? `<p class="meta">${esc(n.carries.join(', '))}</p>` : ''}</details>`).join('') +
          `<p class="meta">${esc(P.notes || '')} Checked ${esc(P.checked || '')}.</p>`;
      };
      // filter as you type; ignores spaces, dashes and accents (Jøtul = jotul, Day & Night = daynight)
      const norm = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/&|\band\b/g, ' ').replace(/[^a-z0-9]/g, '');
      el.addEventListener('input', e => {
        if (e.target.id !== 'ps-q') return;
        const q = norm(e.target.value), items = [...el.querySelectorAll('.ps-item')];
        // brand names first; only when no name matches, fall back to the brand's other names (e.g. a parent company)
        let hits = items.filter(it => norm(it.dataset.q).includes(q));
        if (q && !hits.length) hits = items.filter(it => (it.dataset.g || '').split(' | ').some(x => norm(x).includes(q)));
        for (const it of items) { it.hidden = !!q && !hits.includes(it); if (it.dataset.auto) { it.open = false; delete it.dataset.auto; } }
        const nat = el.querySelector('#ps-nat'); if (nat) nat.hidden = !!q && !el.querySelector('.ps-natl:not([hidden])');
        const fh = el.querySelector('#ps-fav-h'); if (fh) fh.hidden = !!q && !el.querySelector('.ps-fav:not([hidden])');
        const ah = el.querySelector('#ps-all-h'); if (ah) ah.hidden = !!q && !el.querySelector('.ps-item:not(.ps-fav):not(.ps-natl):not([hidden])');
        el.querySelector('#ps-none').hidden = !q || hits.length > 0;
        if (q && hits.length === 1 && !hits[0].open) { hits[0].open = true; hits[0].dataset.auto = '1'; }
      });
      draw(); if (!P) wait.push(draw);
      // a favorite changed: redraw in place, keeping the search text, open brands and scroll position
      if (window.HVACFav) {
        const off = window.HVACFav.onChange(() => {
          if (!el.isConnected) { off(); return; }
          if (!P) return;
          const qi = el.querySelector('#ps-q'), qv = qi ? qi.value : '', foc = document.activeElement === qi;
          const open = new Set([...el.querySelectorAll('.ps-item[open]:not([data-auto])')].map(d => d.dataset.q));
          window.HVACFav.keepScroll(() => {
            draw();
            const n = el.querySelector('#ps-q');
            if (n && qv) { n.value = qv; n.dispatchEvent(new Event('input', { bubbles: true })); }
            for (const d of el.querySelectorAll('.ps-item')) if (open.has(d.dataset.q)) d.open = true;
            if (n && foc) n.focus({ preventScroll: true });
          });
        });
      }
    }
  });
  // Find a supply house without a model/serial: equipment type -> manufacturer -> parts sources + nearest branches
  const TYPEL = { furnace: 'Furnaces (gas & oil)', ac_hp: 'AC & heat pumps', air_handler: 'Air handlers & coils', packaged: 'Package & rooftop units', ductless: 'Ductless mini-splits',
    water_heater: 'Water heaters (incl. heat pump)', tankless: 'Tankless water heaters', boiler: 'Boilers', fireplace: 'Gas fireplaces', heater: 'Unit & wall heaters',
    generator: 'Generators', thermostat: 'Thermostats & controls', parts: 'Universal parts & controls' };
  const UNIVERSAL = ['white-rodgers', 'honeywell', 'mars', 'supco', 'packard', 'genteq', 'fasco', 'us-motors', 'icm', 'beckett', 'copeland'];
  const SPLIT = l => (window.HVACSplitNames ? window.HVACSplitNames(l) : l);
  function brandsFor(type) {
    const D = window.HVAC_DATA, groups = new Map(), out = [];
    if (type === 'parts') { for (const b of P.brands) if (UNIVERSAL.includes(b.id) || (b.alsoIds || []).some(i => UNIVERSAL.includes(i))) groups.set(b.id, b.names || [b.id]); }
    else {
      if (D) for (const b of D.brands) if (b.equipment.some(e => e.type === type)) groups.set(b.id, [b.name, ...(b.family || [])]);
      for (const b of P.brands) if (!groups.has(b.id) && (b.types || []).includes(type)) groups.set(b.id, b.names || [b.id]);
    }
    // one entry per brand name; when two groups share a name, use the group that is named after it, else the first
    const by = new Map();
    for (const [id, names] of groups) { const ns = SPLIT(names); for (const n of ns) { const k = (window.HVACNameKey || (x => x.toLowerCase()))(n), prim = ns[0] === n; const cur = by.get(k); if (!cur || (prim && !cur.prim)) by.set(k, { value: id + '|' + n, id, name: n, label: n, prim }); } }
    out.push(...by.values());
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }
  (window.HVACTools = window.HVACTools || []).push({
    id: 'find-supply', title: 'Find a supply house', order: 39,
    summary: 'By equipment type and manufacturer — no model or serial needed. Nearest branches, favorites',
    render(el) {
      const draw = () => {
        if (!P || !window.HVAC_DATA) { el.innerHTML = '<p class="empty">Loading…</p>'; setTimeout(draw, 400); return; }
        let type = '', brand = '';
        try { type = localStorage.getItem('fs.type') || ''; brand = localStorage.getItem('fs.brand') || ''; } catch (e) {}
        const pl = window.HVACPlaces ? window.HVACPlaces.list() : [], act = window.HVACPlaces && window.HVACPlaces.active();
        const bm = type ? brandsFor(type) : [];
        if (brand && !bm.some(o => o.value === brand)) brand = '';
        const brandId = brand.split('|')[0];
        el.innerHTML = `<label class="man-brand">Equipment <select id="fs-type"><option value="">Choose…</option>${Object.entries(TYPEL).map(([k, v]) => `<option value="${k}"${k === type ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
<div class="fav-selrow"><label class="man-brand">Manufacturer <select id="fs-brand"${type ? '' : ' disabled'}><option value="">${type ? 'Choose…' : 'Pick equipment first'}</option>${window.HVACFav ? window.HVACFav.options(bm.map(o => ({ value: o.value, label: o.label, name: o.name, selected: o.value === brand }))) : bm.map(o => `<option value="${esc(o.value)}" data-name="${esc(o.name)}"${o.value === brand ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>${window.HVACFav ? window.HVACFav.selectStar('fs-brand') : ''}</div>
<label class="man-brand">Near <select id="fs-place">${pl.length ? pl.map((p, i) => `<option value="${i}"${act && act.name === p.name && act.lat === p.lat ? ' selected' : ''}>${esc(p.name)}</option>`).join('') : '<option value="">No saved places — add one in About</option>'}</select></label>
<div id="fs-out">${brand ? html(brandId, { compact: false }) || '<p class="empty">No parts sources on file for this manufacturer yet.</p>' : '<p class="meta">Pick the equipment type and manufacturer. Add saved places (home, shop, a city or ZIP) in About to sort branches by distance; tap ☆ to keep a branch at the top.</p>'}</div>`;
        if (window.HVACFav) window.HVACFav.sync(el);
      };
      el.addEventListener('change', e => {
        try {
          if (e.target.id === 'fs-type') { localStorage.setItem('fs.type', e.target.value); localStorage.setItem('fs.brand', ''); }
          if (e.target.id === 'fs-brand') localStorage.setItem('fs.brand', e.target.value);
          if (e.target.id === 'fs-place' && window.HVACPlaces && e.target.value !== '') window.HVACPlaces.setActive(+e.target.value);
        } catch (err) {}
        draw();
      });
      el.addEventListener('click', e => { if (e.target.closest('[data-fav]')) setTimeout(draw, 0); });
      draw();
      if (window.HVACFav) { const off = window.HVACFav.onChange(() => { if (!el.isConnected) { off(); return; } if (P && window.HVAC_DATA) window.HVACFav.keepScroll(draw); }); }
    }
  });
  window.HVACParts = { html, onReady: f => (P ? f() : wait.push(f)) };
})();
