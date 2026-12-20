/* Recall lookup: search the bundled recall list (CPSC + Health Canada) by brand, model or keyword. */
(window.HVACTools = window.HVACTools || []).push({
  id: 'recalls',
  title: 'Recall lookup',
  summary: 'Search CPSC and Health Canada recalls for HVAC, water heaters, boilers, fireplaces and generators',
  order: 35,
  render(el, ctx) {
    const esc = ctx.esc;
    if (!document.getElementById('recalls-css')) {
      const st = document.createElement('style'); st.id = 'recalls-css';
      st.textContent = `.rc input{width:100%;font:inherit;font-size:17px;padding:12px;border-radius:10px;border:2px solid var(--line);background:var(--bg);color:var(--ink);min-height:48px}
.rc-item{background:var(--card);border-radius:12px;padding:12px 14px;margin:10px 0}.rc-item a{font-weight:700}.rc-item p{margin:4px 0}
.rc-tag{display:inline-block;font-size:12px;font-weight:700;border-radius:6px;padding:1px 7px;background:var(--line);margin-inline-end:4px}`;
      document.head.appendChild(st);
    }
    el.innerHTML = `<div class="rc"><p class="meta">Official U.S. CPSC and Health Canada recall notices bundled with the app. Search by brand, model number or product (e.g. "goodman", "AWUF", "boiler", "water heater"). Decoded units are checked automatically on the Decode tab.</p>
      <input id="rc-q" type="search" placeholder="Brand, model or product" autocomplete="off" aria-label="Search recalls"><div id="rc-out" aria-live="polite"></div></div>`;
    const out = el.querySelector('#rc-out'), q = el.querySelector('#rc-q');
    const draw = () => {
      const R = window.HVACRecalls;
      if (!R || !R.ready) { out.innerHTML = '<p class="empty">Loading recalls…</p>'; return; }
      const all = (R.all && R.all()) || [];
      const t = q.value.trim().toLowerCase(), tc = t.toUpperCase().replace(/[\s\-\/.]+/g, '');
      const hits = all.filter(r => !t || [r.title, r.product, r.hazard, (r.brandNames || []).join(' '), (r.brands || []).join(' ')].join(' ').toLowerCase().includes(t)
        || (tc.length >= 3 && r.models && [...(r.models.prefixes || []), ...(r.models.exact || [])].some(p => tc.startsWith(p) || p.startsWith(tc))))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
      out.innerHTML = `<p class="meta">${hits.length} recall${hits.length === 1 ? '' : 's'}${t ? '' : ' (newest first)'}</p>` + hits.slice(0, 80).map(r => `<div class="rc-item">
        <a href="${esc(r.url)}" rel="noopener">${esc(r.title)}</a>
        <p class="meta"><span class="rc-tag">${esc(r.date)}</span>${(r.brandNames || []).slice(0, 4).map(b => `<span class="rc-tag">${esc(b)}</span>`).join('')}</p>
        ${r.hazard ? `<p>${esc(r.hazard)}</p>` : ''}${r.remedy ? `<p class="meta">Remedy: ${esc(r.remedy)}</p>` : ''}
        ${r.models && (r.models.prefixes || []).length ? `<p class="meta">Models starting: ${esc(r.models.prefixes.slice(0, 12).join(', '))}${r.models.prefixes.length > 12 ? '…' : ''}</p>` : ''}</div>`).join('');
    };
    q.addEventListener('input', draw);
    if (window.HVACRecalls && !window.HVACRecalls.ready && window.HVACRecalls.onReady) window.HVACRecalls.onReady(draw);
    draw();
  }
});
