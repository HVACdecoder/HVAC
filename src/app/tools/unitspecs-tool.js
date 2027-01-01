/* Blower & airflow, Gas pressures and Readings for a decoded unit (tools/unitspecs.json, built from
   data/unitspecs_*.json by scripts/merge_unitspecs.py). Numbers as printed in the manufacturer's manual, with a link.
   - window.HVACSpecs.html({brandId, model}) -> up to three Decode-page sections ('' when nothing on file) */
(function () {
  let S = null, U = [];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  fetch('tools/unitspecs.json').then(r => r.ok ? r.json() : null).then(d => {
    if (!d) return;
    U = d.u || [];
    S = (d.e || []).map(r => ({ id: r[0], brands: r[1], bn: r[2], series: r[3], type: r[4], pre: r[5], airflow: r[6], gas: r[7], readings: r[8] }));
    document.querySelectorAll('[data-us-wait]').forEach(el => { const [b, m] = el.dataset.usWait.split('|'); el.outerHTML = html({ brandId: b, model: m }); });
  }).catch(() => {});

  function match(brandId, model) {
    const m = clean(model); if (!S || m.length < 4) return [];
    let len = 0, out = [];
    for (const e of S) {
      if (brandId && e.brands.length && !e.brands.includes(brandId)) continue;
      for (const p of e.pre) {
        if (!m.startsWith(p)) continue;
        if (p.length > len) { len = p.length; out = [e]; } else if (p.length === len && !out.includes(e)) out.push(e);
      }
    }
    return out;
  }
  const src = b => b && U[b.si] ? `<p class="meta"><a href="${esc(U[b.si])}${b.page ? '#page=' + b.page : ''}" target="_blank" rel="noopener">Manufacturer's manual${b.page ? ', page ' + b.page : ''}</a></p>` : '';
  const li = a => (a || []).filter(Boolean).map(x => `<li>${esc(x)}</li>`).join('');
  // a value that only points elsewhere ("see the spec sheet") isn't worth a row
  const row = (k, v) => v && !/^(see |as listed|refer to|not printed)/i.test(v) ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : '';
  const name = (e, many) => many ? `<p><b>${esc(e.bn)} ${esc(e.series)}</b></p>` : `<p class="meta">${esc(e.bn)} ${esc(e.series)}</p>`;
  const table = t => `<div class="us-tw"><table class="dec-t us-t">${t.title ? `<caption>${esc(t.title)}</caption>` : ''}
      ${t.head ? `<thead><tr>${t.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>` : ''}
      <tbody>${t.rows.map(r => `<tr>${(Array.isArray(r) ? r : [r]).map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

  function airflowHtml(hits) {
    const hs = hits.filter(e => e.airflow); if (!hs.length) return '';
    return `<div id="unit-airflow"><h3>Blower &amp; airflow</h3>${hs.map(e => { const a = e.airflow; return `<div class="box">${name(e, hs.length > 1)}
      ${a.method ? `<p><b>Set by:</b> ${esc(a.method)}</p>` : ''}${(a.tables || []).map(table).join('')}
      ${a.steps && a.steps.length ? `<ol class="b">${li(a.steps)}</ol>` : ''}${a.notes ? `<p class="meta">${esc(a.notes)}</p>` : ''}${src(a)}</div>`; }).join('')}
      <p class="meta">Cooling is usually set for 350–400 CFM per ton of the outdoor unit. Check static pressure; tables assume the rated external static.</p></div>`;
  }
  function gasHtml(hits) {
    const hs = hits.filter(e => e.gas); if (!hs.length) return '';
    return `<div id="unit-gas"><h3>Gas pressures</h3>${hs.map(e => { const g = e.gas, i = g.inlet || {}, m = g.manifold || {}; return `<div class="box">${name(e, hs.length > 1)}
      <table class="dec-t">${row('Inlet, natural gas', i.ng)}${row('Inlet, propane', i.lp)}${row('Manifold, natural gas', m.ng)}${row('Manifold, propane', m.lp)}
      ${row('LP conversion kit', (g.lpKit || []).join(', '))}${row('High altitude', g.altitude)}</table>
      <p class="meta">Inches of water column, as printed.</p>${g.notes ? `<p class="meta">${esc(g.notes)}</p>` : ''}${src(g)}</div>`; }).join('')}
      <p class="meta">Set manifold pressure with the burners firing and clock the meter to confirm input. The rating plate and manual for this exact model govern.</p></div>`;
  }
  function readingsHtml(hits) {
    const hs = hits.filter(e => e.readings); if (!hs.length) return '';
    return `<div id="unit-readings"><h3>Readings (flame sensor, igniter, limits)</h3>${hs.map(e => { const r = e.readings; return `<div class="box">${name(e, hs.length > 1)}
      <table class="dec-t">${row('Flame sensor', r.flameSensor)}${row('Igniter', r.igniter)}${row('Pressure switch', r.pressureSwitch)}</table>
      ${r.limits && r.limits.length ? `<p><b>Limits:</b></p><ul class="b">${li(r.limits)}</ul>` : ''}
      ${r.other && r.other.length ? `<ul class="b">${li(r.other)}</ul>` : ''}${src(r)}</div>`; }).join('')}</div>`;
  }
  function html({ brandId, model }) {
    const m = clean(model);
    if (m.length < 4) return '';
    if (!S) return `<p class="meta" data-us-wait="${esc(brandId || '')}|${esc(m)}">Loading blower, gas and readings…</p>`;
    const hits = match(brandId || '', m);
    if (!hits.length) return '';
    return airflowHtml(hits) + gasHtml(hits) + readingsHtml(hits);
  }
  window.HVACSpecs = { html, match, get ready() { return !!S; } };
})();
