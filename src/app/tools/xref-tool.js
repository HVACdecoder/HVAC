/* Universal parts cross-reference: type an OEM part number (board, valve, igniter, module…) and see universal
   replacements from the parts makers' own cross-reference charts. Data: tools/xref.json (loaded when opened). */
(function () {
  let X = null, loading = null;
  const load = () => loading || (loading = fetch('tools/xref.json').then(r => r.json()).then(d => {
    for (const it of d.items) it._k = String(it.oem || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return (X = d);
  }));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // only link sources hosted by the parts makers themselves
  const MAKER = /(^|\.)(copeland\.com|emerson\.com|white-rodgers\.com|whiterodgers\.com|resideo\.com|honeywell\.com|icmcontrols\.com|rectorseal\.com|rectorseal\.bynder\.com|marsdelivers\.com|regalrexnord\.com|genteq\.com|nidec\.com|supco\.com|diversitech\.com)$/i;
  const src = u => { try { const h = new URL(u).hostname; return MAKER.test(h) ? `<a href="${esc(u)}" rel="noopener">source</a>` : '<span class="meta">source: maker chart (copy hosted elsewhere)</span>'; } catch (e) { return ''; } };

  function results(q) {
    const k = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (k.length < 3) return '<p class="meta">Type at least 3 characters of the OEM part number (e.g. HK42FZ, 50A55, B1809913, 1173810).</p>';
    const exact = [], starts = [], inside = [];
    for (const it of X.items) {
      if (it._k === k) exact.push(it); else if (it._k.startsWith(k)) starts.push(it); else if (it._k.includes(k)) inside.push(it);
      if (exact.length + starts.length + inside.length > 400) break;
    }
    const all = [...exact, ...starts, ...inside].slice(0, 60);
    if (!all.length) return '<p class="empty">No match in the cross-reference charts. Check the number on the part label, or try fewer characters.</p>';
    return `<p class="meta">${all.length}${all.length === 60 ? '+' : ''} match${all.length === 1 ? '' : 'es'}</p>` + all.map(it => `<div class="dec-card xr">
<b>${esc(it.oem)}</b> <span class="meta">${esc(it.oemBrand || '')} · ${esc(it.part || '')}</span>
<ul>${(it.universal || []).map(u => `<li><b>${esc(u.brand)} ${esc(u.part)}</b>${u.note ? ` <span class="meta">— ${esc(u.note)}</span>` : ''} ${src(u.source)}</li>`).join('')}</ul></div>`).join('');
  }

  (window.HVACTools = window.HVACTools || []).push({
    id: 'xref', title: 'Universal parts cross-reference', order: 41,
    summary: 'OEM part number → universal replacement (boards, valves, igniters, modules, defrost boards…)',
    render(el) {
      el.innerHTML = `<label class="off-lab">OEM part number<input id="xr-q" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. HK42FZ009"></label>
<div id="xr-out"><p class="meta">Loading the cross-reference…</p></div>
<details class="box"><summary><b>General replacement rules</b></summary><div id="xr-rules"></div></details>
<p class="meta">From the parts makers' own cross-reference charts (White-Rodgers/Copeland, Resideo/Honeywell, ICM, Mars/RectorSeal…). Always confirm voltage, ratings, wiring and fit against the original part and the universal part's instructions before installing.</p>`;
      const q = el.querySelector('#xr-q'), out = el.querySelector('#xr-out');
      load().then(() => {
        el.querySelector('#xr-rules').innerHTML = (X.rules || []).map(r => `<p><b>${esc(r.part)}:</b> ${esc(r.text)} ${src(r.source)}</p>`).join('');
        out.innerHTML = results(q.value || '');
        let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { out.innerHTML = results(q.value); }, 150); });
      }).catch(() => { out.innerHTML = '<p class="empty">Couldn’t load the cross-reference.</p>'; });
    }
  });
})();
