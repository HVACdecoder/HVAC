/* Unit info for a decoded model: matching error-code set(s) and test / diagnostic modes.
   window.HVACUnit.html({brandId, model}) -> HTML string (empty if nothing known). */
(function () {
  let TM = null, D = null;
  const ready = [];
  fetch('testmodes.json').then(r => r.json()).then(d => { TM = d; ready.splice(0).forEach(f => f()); }).catch(() => {});
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  function data() {
    if (D) return D;
    const lib = window.HVAC_DATA || window.D || null;
    if (!lib || !lib.brands) return null;
    const eq = {};
    for (const b of lib.brands) for (const e of b.equipment) eq[e.id] = { b, e };
    return (D = { eq });
  }

  // Longest matching prefix wins; ties keep every entry of that length.
  function best(list, model, getPre) {
    let len = 0, out = [];
    for (const it of list) for (const p of getPre(it)) {
      if (p.length >= 3 && model.startsWith(p)) {
        if (p.length > len) { len = p.length; out = [it]; }
        else if (p.length === len && !out.includes(it)) out.push(it);
      }
    }
    return out;
  }

  function codeSets(model, brandId) {
    const d = data(); if (!d || !TM) return [];
    const cands = [];
    for (const m of TM.match) if (d.eq[m.e]) cands.push({ id: m.e, p: m.p });
    // equipment "models" lists in the code library also count as prefixes
    for (const [id, x] of Object.entries(d.eq)) {
      const p = (x.e.models || []).map(clean).filter(s => s.length >= 3);
      if (p.length) cands.push({ id, p });
    }
    let hit = best(cands, model, c => c.p);
    if (brandId) {
      const same = hit.filter(c => d.eq[c.id].b.id === brandId || d.eq[c.id].b.family === brandId);
      if (same.length) hit = same;
    }
    return [...new Set(hit.map(c => c.id))].map(id => d.eq[id]);
  }

  function modesFor(model, eqIds) {
    if (!TM) return { modes: [], none: [] };
    const pick = list => {
      const byPre = best(list.filter(m => m.prefixes.length), model, m => m.prefixes);
      const byEq = list.filter(m => !m.prefixes.length && m.equipmentIds.some(i => eqIds.includes(i)));
      // a prefix-specific mode for this exact model family outranks generic ones for the code set
      const both = list.filter(m => m.prefixes.length && m.prefixes.some(p => model.startsWith(p)) && m.equipmentIds.some(i => eqIds.includes(i)));
      return [...new Set([...byPre, ...both, ...byEq])];
    };
    return { modes: pick(TM.modes), none: pick(TM.none) };
  }

  function storedFor(model, eqIds) {
    if (!TM || !TM.stored) return [];
    const byPre = best(TM.stored.filter(m => m.prefixes.length), model, m => m.prefixes).filter(m => m.equipmentIds.some(i => eqIds.includes(i)));
    const byEq = TM.stored.filter(m => !m.prefixes.length && m.equipmentIds.some(i => eqIds.includes(i)));
    return [...new Set([...byPre, ...byEq])];
  }

  function modeHtml(m) {
    const src = /https?:\/\//.test(m.source)
      ? `<a href="${esc(m.source.match(/https?:\/\/\S+/)[0].replace(/[),.]+$/, ''))}" rel="noopener">Source</a> <span class="meta">${esc(m.source.replace(/https?:\/\/\S+/, '').trim())}</span>`
      : `<span class="meta">Source: ${esc(m.source)}</span>`;
    return `<details class="box tm"><summary><b>${esc(m.name)}</b>${m.purpose ? ` <span class="meta">— ${esc(m.purpose)}</span>` : ''}</summary>
      ${(m.warnings || []).length ? `<div class="box warn">${m.warnings.map(w => `<p>⚠ ${esc(w)}</p>`).join('')}</div>` : ''}
      <ol>${(m.steps || []).map(s => `<li>${esc(s)}</li>`).join('')}</ol>
      ${m.exit ? `<p><b>Exit:</b> ${esc(m.exit)}</p>` : ''}
      <p>${src}</p></details>`;
  }

  function html({ brandId, model }) {
    const mdl = clean(model);
    if (mdl.length < 4) return '';
    if (!TM || !data()) return '<p class="meta" id="unit-wait">Loading error codes and test modes…</p>';
    const sets = codeSets(mdl, brandId);
    const { modes, none } = modesFor(mdl, sets.map(x => x.e.id));
    const h = [];
    if (sets.length) {
      h.push(`<h3>Error codes for this unit</h3>`);
      for (const { b, e } of sets) {
        const top = (e.codes || []).slice(0, 6).map(c => `<li><b>${esc(c.code)}</b> ${esc(c.title || c.meaning || '')}</li>`).join('');
        h.push(`<div class="dec-card"><b>${esc(b.name)}: ${esc(e.name)}</b><br><span class="meta">${esc(e.codeDisplay || '')}</span>
          <ul class="tm-codes">${top}</ul>
          <button class="go" data-unit-eq="${esc(b.id)}|${esc(e.id)}">All ${(e.codes || []).length} codes</button></div>`);
      }
      if (sets.length > 1) h.push('<p class="meta">More than one board fits this model number. Check the label inside the door to tell which one this unit has.</p>');
    }
    if (modes.length) {
      h.push(`<h3>Test &amp; diagnostic modes</h3>`);
      h.push(modes.map(modeHtml).join(''));
      h.push('<p class="meta">Steps are summarised from the manufacturer\'s literature. Follow the unit\'s own label or manual if they differ.</p>');
    } else if (none.length) {
      h.push(`<h3>Test &amp; diagnostic modes</h3><p>No test mode on this unit. ${esc(none[0].note || '')}</p>`);
    } else if (sets.length) {
      h.push(`<h3>Test &amp; diagnostic modes</h3><p class="meta">No test-mode procedure on file for this unit.</p>`);
    }
    // Stored / history codes: shown for every matched code set; "Unverified" when no documented procedure
    if (sets.length) {
      const st = storedFor(mdl, sets.map(x => x.e.id));
      const LBL = { 'full-history': 'Keeps a full fault history', 'last-n': 'Keeps recent faults', 'current-only': 'Shows the current fault only — no history kept', 'none': 'No fault codes stored or shown' };
      h.push('<h3>Stored fault codes</h3>');
      if (!st.length) h.push('<div class="box"><b>Unverified</b><p class="meta">No manufacturer-documented way to view stored codes is on file for this unit yet. It may keep a history — check the control board label or service literature.</p></div>');
      for (const m of st) {
        const head = (LBL[m.status] || m.status) + (m.count ? ` (last ${m.count})` : '') + (m.where ? ` — ${m.where}` : '');
        const src = /https?:\/\//.test(m.source || '') ? `<a href="${esc((m.source.match(/https?:\/\/\S+/) || [''])[0].replace(/[),.]+$/, ''))}" rel="noopener">Source</a>` : `<span class="meta">${esc(m.source || '')}</span>`;
        const body = (m.how || []).length ? `<ol>${m.how.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : '';
        const clr = (m.clear || []).length ? `<p><b>Clear history:</b> ${m.clear.map(esc).join(' ')}</p>` : '';
        h.push(`<details class="box tm"${st.length === 1 ? ' open' : ''}><summary><b>${esc(head)}</b></summary>${body}${clr}${m.notes ? `<p class="meta">${esc(m.notes)}</p>` : ''}<p>${src}</p></details>`);
      }
    }
    if (window.HVACParts) {
      const ids = brandId ? [brandId] : [...new Set(sets.map(x => x.b.id))];
      for (const id of ids) h.push(window.HVACParts.html(id));
    }
    return h.join('');
  }

  document.addEventListener('click', ev => {
    const b = ev.target.closest("[data-unit-eq]"); if (!b) return;
    const [brand, eq] = b.dataset.unitEq.split('|');
    if (window.openEq) window.openEq(brand, eq);
  });

  window.HVACUnit = { html, codeSets, modesFor, onReady: f => (TM ? f() : ready.push(f)) };
})();
