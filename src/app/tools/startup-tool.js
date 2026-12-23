/* Startup & combustion targets: gas / manifold pressures, temperature rise, CO2 / CO, oil burner and refrigerant-charge
   targets copied from the unit's own manufacturer literature (tools/startup.json, built from data/startup.json).
   - window.HVACStartup.html({brandId, model}) -> Decode-page section for a decoded unit ('' when nothing on file)
   - Tools -> "Startup & combustion targets": by equipment type, optional brand / model, plus typical values per type,
     each with its own citation. */
(function () {
  let S = null;
  const waiters = [];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const GROUPS = ['Gas pressure', 'Manifold pressure', 'Combustion', 'Burner settings', 'Temperature rise', 'Airflow & static', 'Refrigerant charge', 'Temperature', 'Altitude & conversion'];
  const RULE = 'Follow the rating plate and the installation manual.';

  fetch('tools/startup.json').then(r => r.json()).then(d => {
    S = d;
    waiters.splice(0).forEach(f => { try { f(); } catch (e) {} });
    // fill a Decode-page placeholder drawn before the data arrived
    document.querySelectorAll('[data-su-wait]').forEach(el => {
      const [b, m] = el.dataset.suWait.split('|');
      el.outerHTML = html({ brandId: b, model: m });
    });
  }).catch(() => {});

  function css() {
    if (document.getElementById('su-css')) return;
    const st = document.createElement('style'); st.id = 'su-css';
    st.textContent = `.su-t{width:100%;border-collapse:collapse;margin:4px 0 8px;font-size:15px}.su-t th,.su-t td{text-align:left;vertical-align:top;padding:6px 4px;border-bottom:1px solid var(--line)}
.su-t th{font-weight:600;width:42%}.su-t a{white-space:nowrap;font-size:13px}.su-src a{overflow-wrap:anywhere}.su-g{margin:10px 0 2px;font-weight:700}
.su-x{overflow-x:auto}.su-x table{border-collapse:collapse;font-size:14px;margin:4px 0}.su-x th,.su-x td{border:1px solid var(--line);padding:4px 6px;text-align:left;white-space:nowrap}
.su-gen{border-left:4px solid var(--line)}.su-tag{display:inline-block;font-size:12px;font-weight:700;border-radius:6px;padding:1px 7px;background:var(--line)}
.su-f label{display:block;margin:8px 0}.su-f select,.su-f input{width:100%;font:inherit;font-size:17px;padding:10px;border-radius:10px;border:2px solid var(--line);background:var(--bg);color:var(--ink);min-height:48px}`;
    document.head.appendChild(st);
  }

  const src = (s, p, who) => {
    const d = S.docs[s]; if (!d) return '';
    return `<a href="${esc(d.u + (p ? '#page=' + p : ''))}" target="_blank" rel="noopener" title="${esc(d.t)}">${who ? esc(who) + ' ' : ''}${p ? 'p. ' + p : 'source'}</a>`;
  };

  // Longest prefix wins. With a brand: only that brand's entries. Without one: prefixes of 4+ characters only.
  function match(brandId, model, type) {
    if (!S) return [];
    const m = clean(model); if (m.length < 3) return [];
    let len = 0, out = [];
    for (const e of S.entries) {
      if (type && e.type !== type) continue;
      if (brandId && !e.brands.includes(brandId)) continue;
      if (!brandId && e.brandOnly) continue;  // short numeric prefixes only count with the brand
      for (const p of e.prefixes) {
        if (p.length < (brandId ? 3 : 4) || !m.startsWith(p)) continue;
        if (p.length > len) { len = p.length; out = [e]; } else if (p.length === len && !out.includes(e)) out.push(e);
      }
    }
    return out;
  }

  function entryHtml(e, open) {
    const used = new Set();
    const rows = g => e.values.filter(v => v.g === g).map(v => { used.add(v.s); return `<tr><th>${esc(v.l)}</th><td>${esc(v.v)} ${src(v.s, v.p)}</td></tr>`; }).join('');
    const tab = t => { used.add(t.s); return `<p class="su-g">${esc(t.t)} ${src(t.s, t.p)}</p><div class="su-x"><table><tr>${t.cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr>${t.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>${t.note ? `<p class="meta">${esc(t.note)}</p>` : ''}`; };
    const groups = [...GROUPS, ...new Set(e.values.map(v => v.g).filter(g => !GROUPS.includes(g)))];
    const body = groups.map(g => {
      const r = rows(g), t = (e.tables || []).filter(x => x.g === g).map(tab).join('');
      return r || t ? `<p class="su-g">${esc(g)}</p>${r ? `<table class="su-t">${r}</table>` : ''}${t}` : '';
    }).join('');
    const notes = (e.notes || []).map(n => { used.add(n.s); return `<p class="meta">${esc(n.v)} ${src(n.s, n.p)}</p>`; }).join('');
    const docs = [...used].map(s => `<li><a href="${esc(S.docs[s].u)}" target="_blank" rel="noopener">${esc(S.docs[s].t)}</a></li>`).join('');
    return `<details class="box su-e" data-su-id="${esc(e.id)}"${open ? ' open' : ''}><summary><b>${esc(e.brandName)} ${esc(e.series)}</b> <span class="meta">— ${esc(e.kind)}</span></summary>
      ${body}${notes}<p class="meta su-src"><b>Source:</b></p><ul class="meta su-src">${docs}</ul>
      <p class="meta">Checked ${esc(e.checked || S.checked)}. Values are copied from the document above — confirm it matches this unit's exact model and revision. ${RULE}</p></details>`;
  }

  function genericHtml(type) {
    const g = S && S.generic[type]; if (!g) return '';
    return `<div class="box su-gen" data-su-generic="${esc(type)}"><p><span class="su-tag">Typical — the unit's manual governs</span> <b>${esc(g.title)}</b></p>
      <table class="su-t">${g.values.map(v => `<tr><th>${esc(v.l)}</th><td>${esc(v.v)} ${v.r.map(([s, p, who]) => src(s, p, who)).join(' · ')}</td></tr>`).join('')}</table>
      <p class="meta">Published examples from manufacturer and official documents (linked). They are not settings for any particular unit. ${RULE}</p></div>`;
  }

  // Decode-page section
  function html({ brandId, model }) {
    const m = clean(model);
    if (m.length < 3) return '';
    if (!S) return `<p class="meta" data-su-wait="${esc(brandId || '')}|${esc(m)}">Loading startup targets…</p>`;
    const hits = match(brandId || '', m);
    if (!hits.length) return '';
    css();
    return `<div id="unit-startup"><h3>Startup targets</h3><div class="box warn"><b>${RULE}</b> These numbers drive safety-related adjustments — set gas pressure and combustion only with calibrated instruments.</div>
      ${hits.map(e => entryHtml(e, hits.length === 1)).join('')}
      ${hits.length > 1 ? '<p class="meta">More than one document fits this model number — use the one that matches the rating plate.</p>' : ''}
      <p class="meta">Typical values by equipment type: Tools → Startup &amp; combustion targets.</p></div>`;
  }

  window.HVACStartup = { html, match, entryHtml, genericHtml, get ready() { return !!S; }, onReady: f => (S ? f() : waiters.push(f)), data: () => S };

  (window.HVACTools = window.HVACTools || []).push({
    id: 'startup', title: 'Startup & combustion targets', order: 33,
    summary: 'Gas & manifold pressure, temperature rise, CO2/CO, oil burner and charging targets from the manufacturer manuals',
    render(el) {
      css();
      el.innerHTML = '<p class="meta">Loading startup targets…</p>';
      const draw = () => {
        const T = S.types || {};
        el.innerHTML = `<div class="su-f"><p class="meta">From the manufacturers' own installation / service manuals, with page links. ${RULE}</p>
          <label>Equipment type<select id="su-type">${Object.entries(T).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select></label>
          <label>Brand (optional)<select id="su-brand"></select></label>
          <label>Model number (optional)<input id="su-model" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. GMVC960804CN"></label></div>
          <div id="su-out" aria-live="polite"></div>`;
        const ty = el.querySelector('#su-type'), br = el.querySelector('#su-brand'), mo = el.querySelector('#su-model'), out = el.querySelector('#su-out');
        const brands = () => {
          const names = [...new Set(S.entries.filter(e => e.type === ty.value).map(e => e.brandName))].sort();
          br.innerHTML = '<option value="">Any brand</option>' + names.map(n => `<option>${esc(n)}</option>`).join('');
        };
        const show = () => {
          const t = ty.value, b = br.value, m = clean(mo.value);
          let list = S.entries.filter(e => e.type === t && (!b || e.brandName === b));
          const h = [];
          if (m.length >= 3) {
            let len = 0, hit = [];
            for (const e of list) for (const p of e.prefixes) if (p.length >= 3 && m.startsWith(p)) {
              if (p.length > len) { len = p.length; hit = [e]; } else if (p.length === len && !hit.includes(e)) hit.push(e);
            }
            if (hit.length) h.push(`<h3>Targets for ${esc(mo.value.trim())}</h3>` + hit.map(e => entryHtml(e, true)).join(''));
            else h.push(`<p class="empty" id="su-none">No unit-specific targets on file for “${esc(mo.value.trim())}”${b ? ' (' + esc(b) + ')' : ''}. Use the unit's own rating plate and installation manual — typical values below.</p>`);
          } else if (list.length) {
            h.push(`<h3>${b ? esc(b) + ' — ' : ''}${list.length} document${list.length === 1 ? '' : 's'} on file</h3>` + list.map(e => entryHtml(e, list.length === 1)).join(''));
          }
          h.push('<h3>Typical values</h3>' + (genericHtml(t) || '<p class="meta">No published typical values on file for this type.</p>'));
          out.innerHTML = h.join('');
        };
        ty.addEventListener('change', () => { brands(); show(); });
        br.addEventListener('change', show);
        mo.addEventListener('input', show);
        brands(); show();
      };
      if (S) draw(); else waiters.push(() => { if (el.isConnected) draw(); });
    }
  });
})();
