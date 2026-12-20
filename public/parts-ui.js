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
        const bs = P.brands.slice().sort((a, b) => (a.names?.[0] || a.id).localeCompare(b.names?.[0] || b.id));
        el.innerHTML = `<p class="meta">Tap a brand. Distributor stock varies by branch — call ahead.</p>` +
          bs.map(b => `<details class="card"><summary><b>${esc((b.names || [b.id]).join(' / '))}</b></summary>${one(b, false)}</details>`).join('') +
          `<h3>National distributors</h3>` + (P.national || []).map(n => `<details class="card"><summary><b>${esc(n.name)}</b></summary><p>${link(n.url, 'Website')}${n.brandsUrl ? ' · ' + link(n.brandsUrl, 'Brands they carry') : ''}</p>${(n.carries || []).length ? `<p class="meta">${esc(n.carries.join(', '))}</p>` : ''}</details>`).join('') +
          `<p class="meta">${esc(P.notes || '')} Checked ${esc(P.checked || '')}.</p>`;
      };
      draw(); if (!P) wait.push(draw);
    }
  });
  window.HVACParts = { html, onReady: f => (P ? f() : wait.push(f)) };
})();
