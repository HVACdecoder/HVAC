/* Sequence of operation for a decoded unit (tools/seqop.json, built from data/seqop_*.json by scripts/merge_seqop.py):
   what the equipment does, step by step, in each mode (heating, cooling, defrost, fan, DHW...), with the timings printed
   in the manufacturer's manual and a link to the page.
   - window.HVACSeqop.html({brandId, model}) -> Decode-page section ('' when nothing on file) */
(function () {
  let S = null;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  fetch('tools/seqop.json').then(r => r.ok ? r.json() : null).then(d => {
    if (!d) return;
    const M = (d.m || []).map(m => ({ name: m[0], steps: m[1], timings: m[2], notes: m[3], source: (d.u || [])[m[4]], page: m[5] }));
    S = (d.e || []).map(r => ({ id: r[0], brands: r[1], bn: r[2], series: r[3], type: r[4], kind: r[5], pre: r[6], modes: r[7].map(i => M[i]).filter(Boolean) }));
    document.querySelectorAll('[data-sq-wait]').forEach(el => { const [b, m] = el.dataset.sqWait.split('|'); el.outerHTML = html({ brandId: b, model: m }); });
  }).catch(() => {});

  // longest prefix wins; with a brand only that brand's entries (prefixes 3+), without one prefixes of 4+
  function match(brandId, model) {
    const m = clean(model); if (!S || m.length < 3) return [];
    let len = 0, out = [];
    for (const e of S) {
      if (brandId && e.brands.length && !e.brands.includes(brandId)) continue;
      for (const p of e.pre) {
        if (p.length < (brandId ? 3 : 4) || !m.startsWith(p)) continue;
        if (p.length > len) { len = p.length; out = [e]; } else if (p.length === len && !out.includes(e)) out.push(e);
      }
    }
    return out;
  }
  function modeHtml(m, open) {
    return `<details class="sq-mode"${open ? ' open' : ''}><summary><b>${esc(m.name)}</b></summary>
      <ol class="b">${m.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
      ${m.timings.length ? `<p class="meta"><b>Timings:</b> ${m.timings.map(esc).join(' · ')}</p>` : ''}
      ${m.notes ? `<p class="meta">${esc(m.notes)}</p>` : ''}
      ${m.source ? `<p class="meta"><a href="${esc(m.source)}${m.page ? '#page=' + m.page : ''}" target="_blank" rel="noopener">Manufacturer's manual${m.page ? ', page ' + m.page : ''}</a></p>` : ''}</details>`;
  }
  function html({ brandId, model }) {
    const m = clean(model);
    if (m.length < 3) return '';
    if (!S) return `<p class="meta" data-sq-wait="${esc(brandId || '')}|${esc(m)}">Loading sequence of operation…</p>`;
    const hits = match(brandId || '', m);
    if (!hits.length) return '';
    return `<div id="unit-seqop"><h3>Sequence of operation</h3>
      ${hits.map(e => `<div class="box"><p><b>${esc(e.bn)} ${esc(e.series)}</b>${e.kind ? ` <span class="meta">— ${esc(e.kind)}</span>` : ''}</p>${e.modes.map((x, i) => modeHtml(x, hits.length === 1 && i === 0)).join('')}</div>`).join('')}
      ${hits.length > 1 ? '<p class="meta">More than one series fits this model number — use the one that matches the rating plate.</p>' : ''}
      <p class="meta">From the manufacturer's manual (linked). Control board revisions can change timings — the manual for this exact model governs.</p></div>`;
  }
  window.HVACSeqop = { html, match, get ready() { return !!S; } };
})();
