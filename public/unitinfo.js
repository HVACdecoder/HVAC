/* Unit info for a decoded model: matching error-code set(s) and test / diagnostic modes.
   window.HVACUnit.html({brandId, model}) -> HTML string (empty if nothing known). */
(function () {
  let TM = null, D = null;
  const ready = [];
  let WIR = null;
  const wirP = fetch('wiring.json').then(r => r.json()).then(d => { WIR = d; }).catch(() => {});
  fetch('testmodes.json').then(r => r.json()).then(d => wirP.then(() => { TM = d; ready.splice(0).forEach(f => f()); })).catch(() => {});
  let DL = null; fetch('decoders.json').then(r => r.json()).then(d => { DL = d; }).catch(() => {});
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

  // Manufacture date: printed on the plate (preferred) or decoded from the serial. -> {y, mo, from, serial}
  function mfgDate(brandId, model) {
    const st = typeof window.__hvacDecodeState === 'function' ? window.__hvacDecodeState() : null;
    let y = null, mo = null, from = '';
    if (st && st.plateDate && st.plateDate.y) { y = st.plateDate.y; mo = st.plateDate.mo; from = 'printed on the plate'; }
    else if (DL && window.HVACDecoder && st && st.serial) {
      try {
        const r = window.HVACDecoder.decode(DL, { model: model || st.model || '', serial: st.serial });
        const top = (brandId ? r.serials.filter(x => x.brand.id === brandId) : r.serials)[0] || r.serials[0];
        if (top && top.years && top.years.length === 1) { y = top.years[0]; mo = top.month || null; from = 'decoded from the serial'; }
      } catch (e) {}
    }
    return { y, mo, from, serial: (st && st.serial) || '' };
  }

  // Recalls & safety notices (tools/recalls.js; data from CPSC, Health Canada, manufacturers)
  function recallHtml(brandId, model) {
    const R = window.HVACRecalls;
    if (!R) return '';
    if (!R.ready) return '<p class="meta" id="unit-recalls">Checking recall notices…</p>';
    const md = mfgDate(brandId, model);
    let hits = [];
    try { hits = R.check({ brand: brandId || null, model, serial: md.serial, year: md.y, month: md.mo }) || []; } catch (e) {}
    const src = r => r.source === 'Health Canada' ? 'Health Canada' : r.source === 'manufacturer' ? 'Manufacturer' : 'CPSC';
    if (!hits.length) {
      const n = R.count ? R.count() : (R.all ? R.all().length : 0), newest = R.newest ? R.newest() : '';
      return `<p class="meta" id="unit-recalls">No recalls found for this model (checked ${n} notices, CPSC + Health Canada${newest ? ', through ' + esc(newest) : ''}). Not a guarantee — older or unlisted notices may still apply.</p>`;
    }
    const range = r => {
      const s = r.serial || {}, bits = [];
      if (s.dates && (s.dates.from || s.dates.to)) bits.push(`made ${esc(s.dates.from || '…')} to ${esc(s.dates.to || '…')}`);
      if (s.soldTo) bits.push(`sold up to ${esc(s.soldTo)}`);
      if (s.text) bits.push(`serials: ${esc(s.text)}`);
      return bits.length ? `<p class="meta"><b>Affected range:</b> ${bits.join('; ')}</p>` : '';
    };
    const item = x => {
      const r = x.recall, likely = x.certainty === 'likely';
      const why = likely ? (/serial/.test(x.match) ? 'model and serial in range' : /date/.test(x.match) ? 'model and build date in range' : 'model listed in the notice')
        : (r.conditional ? 'model listed, but the notice has a condition the app cannot check' : /^brand/.test(x.match) ? 'brand-wide notice — check the serial/date range' : 'check the serial/date range');
      const links = [`<a href="${esc(r.url)}" rel="noopener" target="_blank">${src(r)} notice</a>`];
      if (r.urlCA && r.urlCA !== r.url) links.push(`<a href="${esc(r.urlCA)}" rel="noopener" target="_blank">Health Canada notice</a>`);
      if (r.modelSource) links.push(`<a href="${esc(r.modelSource)}" rel="noopener" target="_blank">Manufacturer model list</a>`);
      return `<div class="rc-item"><p><span class="rc-cert ${likely ? 'rc-likely' : 'rc-possible'}">${likely ? 'Likely' : 'Possible — check the serial/date range'}</span> <b>${esc(r.title)}</b><br><span class="meta">${esc(r.date)} · ${src(r)}${r.country === 'both' ? ' + Health Canada' : ''} · ${esc(why)}</span></p>
        <p><b>Hazard:</b> ${esc(r.hazard)}</p><p><b>Remedy:</b> ${esc(r.remedy)}</p>${range(r)}
        ${r.notes ? `<p class="meta">${esc(r.notes)}</p>` : ''}${r.contact ? `<p class="meta"><b>Contact:</b> ${esc(r.contact)}</p>` : ''}<p>${links.join(' · ')}</p></div>`;
    };
    const anyLikely = hits.some(x => x.certainty === 'likely');
    return `<div class="box ${anyLikely ? 'warn' : 'rc-maybe'}" id="unit-recalls"><b>${anyLikely ? 'This unit appears to be under a safety recall' : 'Possible recall — check the details'}</b>
      ${hits.slice(0, 6).map(item).join('')}${hits.length > 6 ? `<p class="meta">${hits.length - 6} more notice(s) — search the Recalls tool.</p>` : ''}
      <p class="meta">${md.y ? `Checked against a build date of ${md.mo ? md.mo + '/' : ''}${md.y} (${esc(md.from)}). ` : 'No build date known — add the serial to narrow this down. '}Confirm on the notice with the full model and serial before telling the customer.</p></div>`;
  }

  // Unit age from the printed manufacture date (preferred) or the decoded serial date
  function ageHtml(brandId, model) {
    const { y, mo, from } = mfgDate(brandId, model);
    if (!y) return '';
    const now = new Date(), months = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - (mo || 6));
    if (months < -2) return '';
    const yrs = Math.max(0, months / 12), age = yrs < 1 ? 'Less than a year old' : `About ${Math.floor(yrs)} year${Math.floor(yrs) === 1 ? '' : 's'} old`;
    const when = (mo ? new Date(y, mo - 1).toLocaleString('en-US', { month: 'long' }) + ' ' : '') + y;
    let w;
    if (yrs < 5) w = 'Inside the usual parts-warranty window for most current residential equipment (commonly 5 years, often 10 if registered).';
    else if (yrs < 10) w = 'Past a 5-year base parts warranty; may still be covered if it was registered for an extended (often 10-year) warranty.';
    else if (yrs < 12) w = 'Near or past the end of a typical 10-year registered parts warranty; some heat exchangers and water heater tanks carry longer terms.';
    else w = 'Likely past most standard parts warranties, except long-term heat exchanger, compressor or tank coverage on some models.';
    return `<div class="dec-card"><b>${age}</b> <span class="meta">(made ${when}, ${from})</span><p class="meta">${w} Check the exact coverage with the warranty lookup below — terms vary by brand, model, registration and install date.</p></div>`;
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

  // Wiring diagram and control-board chart (LED/flash codes, DIP switches) links, opened at the page found in the PDF
  function wiringHtml(brandId, model) {
    if (!WIR) return '';
    const rows = WIR.w;
    let hits = brandId ? best(rows.filter(r => r[0] === brandId), model, r => r[1]) : [];
    if (!hits.length) hits = best(rows, model, r => r[1]).filter(r => r[1].some(p => p.length >= 5 && model.startsWith(p)));
    if (!hits.length) return '';
    // rank: title naming more of this exact model first; kits, accessories and checklists last
    const lcp = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
    const score = r => { const toks = r[3].toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length >= 4); let m = 0; for (const t of toks) m = Math.max(m, lcp(model, t)); return m - (/\bkit\b|accessor|checklist|thermostat|field wiring|propane|lp\/|high altitude/i.test(r[3]) ? 20 : 0) + (r[5] ? 0 : 0.5); };
    hits = hits.map(r => [r, score(r)]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
    const pick = kinds => { const seen = new Set(); return hits.filter(r => kinds.includes(r[2])).filter(r => { const k = WIR.u[r[4]] + '#' + r[5], k2 = r[3].toUpperCase(); if (seen.has(k) || seen.has(k2)) return false; seen.add(k2); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3); };
    const wir = pick(['w', 'x']), brd = pick(['b', 'x']);
    const a = r => { const u = WIR.u[r[4]], pg = r[5]; return `<li><a href="${esc(u + (pg ? '#page=' + pg : ''))}" target="_blank" rel="noopener">${esc(r[3])}</a>${pg ? ` <span class="meta">— page ${pg}</span>` : ''}</li>`; };
    const h = [];
    if (wir.length) h.push(`<p><b>Wiring diagram</b></p><ul class="wir">${wir.map(a).join('')}</ul>`);
    const brdOnly = brd.filter(r => !wir.includes(r));
    if (brdOnly.length) h.push(`<p><b>Control board chart</b> <span class="meta">(LED / flash codes, DIP switches)</span></p><ul class="wir">${brdOnly.map(a).join('')}</ul>`);
    else if (brd.length) h.push('<p class="meta">The board codes are on the same page as the wiring diagram.</p>');
    h.push('<p class="meta">Links open the manufacturer\'s PDF at the page found automatically. If it isn\'t the diagram, look a page or two either side — the unit\'s own label is always the final word.</p>');
    return h.join('');
  }

  function html({ brandId, model }) {
    const mdl = clean(model);
    if (mdl.length < 4) return '';
    if (!TM || !data()) return '<p class="meta" id="unit-wait">Loading error codes and test modes…</p>';
    const sets = codeSets(mdl, brandId);
    const { modes, none } = modesFor(mdl, sets.map(x => x.e.id));
    const h = [];
    const rc = recallHtml(brandId, mdl); if (rc) h.push('<h3>Recalls &amp; safety notices</h3>' + rc);
    const ageBox = ageHtml(brandId, mdl); if (ageBox) h.push('<h3>Unit age</h3>' + ageBox);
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
    const wb = wiringHtml(brandId, mdl); if (wb) h.push('<h3>Wiring &amp; board chart</h3>' + wb);
    // Line set charge data for this outdoor unit (tools/lineset-tool.js; loads its data on first use)
    if (window.HVACLineset && window.HVACLineset.unitHtml) { try { const ls = window.HVACLineset.unitHtml(brandId, mdl); if (ls) h.push(ls); } catch (e) {} }
    if (window.HVACSpecs) { try { const us = window.HVACSpecs.html({ brandId, model: mdl }); if (us) h.push(us); } catch (e) {} }
    if (window.HVACSeqop) { try { const sq = window.HVACSeqop.html({ brandId, model: mdl }); if (sq) h.push(sq); } catch (e) {} }
    const su = startupHtml(brandId, mdl); if (su) h.push(su);
    if (window.HVACParts) {
      const ids = brandId ? [brandId] : [...new Set(sets.map(x => x.b.id))];
      for (const id of ids) h.push(window.HVACParts.html(id));
    }
    return h.join('');
  }

  // Startup & combustion targets from the unit's manual (tools/startup-tool.js); '' when that script isn't loaded
  function startupHtml(brandId, mdl) {
    try { return window.HVACStartup ? window.HVACStartup.html({ brandId, model: mdl }) : ''; } catch (e) { return ''; }
  }

  document.addEventListener('click', ev => {
    const b = ev.target.closest("[data-unit-eq]"); if (!b) return;
    const [brand, eq] = b.dataset.unitEq.split('|');
    if (window.openEq) window.openEq(brand, eq);
  });

  window.HVACUnit = { html, wiringHtml, codeSets, modesFor, recallHtml, mfgDate, onReady: f => (TM ? f() : ready.push(f)) };
})();
