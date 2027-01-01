/* Thermostat identification + installer/test modes (Decode tab → Thermostat).
   window.HVACTstat.render(host)        draws the panel (type a model or name, photo of the label or of it on the wall)
   window.HVACTstat.identify(text)      -> [{t, score, why}] best first (t = thermostat series from tools/tstat.json)
   window.HVACTstat.load()              -> Promise of the data
   Data: app/tools/tstat.json (scripts/merge_tstat.py from data/tstat_*.json). Photos are read with PaddleOCR
   (ocr/ppocr.js); the words printed on the face or shown on the screen, or the model on the back label, pick the
   series. A thermostat with no words on its face can be picked from a list instead. */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let D = null, loading = null;
  const GENERIC = new Set(['SMART', 'CONTROL', 'CONTROLS', 'THERMOSTAT', 'THERMOSTATS', 'SERIES', 'TOUCHSCREEN', 'PROGRAMMABLE', 'COMMUNICATING', 'WIRELESS', 'COLOR', 'DIGITAL', 'REMOTE', 'CONTROLLER', 'DELUXE', 'UNIVERSAL', 'PREMIER', 'SYSTEM', 'NONPROGRAMMABLE', 'HEATPUMP', 'WIRED', 'ZONING', 'HUMIDITY', 'CONVENTIONAL', 'VOICE', 'PREMIUM', 'ENHANCED', 'ESSENTIAL', 'MODELS']);
  function load() {
    return loading ||= fetch('tools/tstat.json').then(r => r.ok ? r.json() : { t: [], m: [], u: [] }).catch(() => ({ t: [], m: [], u: [] })).then(d => {
      const modes = (d.m || []).map(m => ({ name: m[0], purpose: m[1], steps: m[2], exit: m[3], warnings: m[4], codes: m[5], source: (d.u || [])[m[6]], page: m[7] }));
      const list = (d.t || []).map(r => ({ id: r[0], brand: r[1], bn: r[2], series: r[3], pre: r[4], face: r[5], look: r[6], label: r[7], notes: r[8], modes: r[9].map(i => modes[i]).filter(Boolean), pass: r[10] && r[10][0] ? { rule: r[10][0], where: r[10][1] } : null }));
      for (const t of list) {
        const bw = new Set(clean(t.bn).length >= 3 ? [clean(t.bn)] : []);
        for (const w of String(t.bn).split(/[\s/()&-]+/)) if (clean(w).length >= 3) bw.add(clean(w));
        t.brandWords = [...bw];
        // face words that tell the series apart (not just the brand name)
        t.seriesFace = t.face.filter(f => clean(f).length >= 3 && !bw.has(clean(f)));
        t.seriesWords = [...new Set(String(t.series).split(/[\s/(),+]+/).map(clean).filter(w => (w.length >= 4 && /\d/.test(w) && /[A-Z]/.test(w)) || (w.length >= 6 && !GENERIC.has(w) && !bw.has(w))))];
      }
      // how many series share each face phrase: a phrase on many thermostats ("PERMANENT HOLD") says little
      const df = new Map();
      for (const t of list) for (const f of new Set(t.seriesFace.map(clean))) df.set(f, (df.get(f) || 0) + 1);
      for (const t of list) t.faceW = t.seriesFace.map(f => 1 / Math.sqrt(df.get(clean(f)) || 1));
      return (D = { list, built: d.built });
    });
  }
  // A typed text or the text read from a photo -> ranked thermostat series
  function identify(text) {
    if (!D) return [];
    const up = String(text || '').toUpperCase(), flat = clean(up);
    const toks = up.split(/[^A-Z0-9-]+/).map(clean).filter(x => x.length >= 3);
    const joined = toks.slice(0, -1).map((x, i) => x + toks[i + 1]);
    const all = toks.concat(joined), tokSet = new Set(up.split(/[^A-Z0-9]+/).filter(Boolean));
    const out = [];
    const readBrands = new Set(); for (const t of D.list) if (t.brandWords.some(b => b.length >= 4 && flat.includes(b))) readBrands.add(t.bn);
    const otherBrand = t => readBrands.size > 0 && !readBrands.has(t.bn);
    for (const t of D.list) {
      let sc = 0; const why = [];
      for (const p of t.pre) {
        const hit = p.length >= 5 ? all.some(x => x.startsWith(p)) : all.includes(p);
        if (hit && 100 + p.length > sc) { sc = 100 + p.length; why[0] = 'model ' + p; }
      }
      // a face phrase counts when all its words were read (anywhere: screen labels come back as separate lines);
      // a one-word phrase also counts when it's run into other text ("PROSERIES", "CHRONOTHERMIII")
      let fs = 0;
      t.seriesFace.forEach((f, i) => {
        const ws = f.split(/\s+/).map(clean).filter(Boolean), cf = clean(f);
        const hit = ws.length > 1 ? ws.every(w => w.length >= 4 ? flat.includes(w) : tokSet.has(w)) : (cf.length >= 4 ? flat.includes(cf) : tokSet.has(cf));
        if (hit) { fs += (20 + Math.min(cf.length, 24)) * t.faceW[i]; why.push('"' + f + '"'); }
      });
      if (fs) sc += Math.round(fs);
      const brand = t.brandWords.some(b => flat.includes(b));
      if (brand && sc) sc += 15;
      // another maker's name was read and this one's wasn't: much less likely
      if (sc && !brand && otherBrand(t)) sc = Math.round(sc * 0.35);
      // the series name typed or read as it is ("FocusPRO", "XL824"), or a distinctive word of it
      const sn = clean(t.series);
      if (sn.length >= 4 && flat.includes(sn) && !why.some(w => w.includes(sn))) { sc += 25 + sn.length; why.push('"' + t.series + '"'); }
      else { const hitW = t.seriesWords.filter(w => tokSet.has(w) || (w.length >= 6 && flat.includes(w)));
        if (hitW.length) { sc += 30 + Math.min(12, hitW[0].length); why.push('"' + hitW[0] + '"'); } }
      if (sc) out.push({ t, score: sc, why, brand });
    }
    return out.sort((a, b) => b.score - a.score || a.t.series.localeCompare(b.t.series)).slice(0, 12);
  }
  // brands named in the text (for "Honeywell found — which one?")
  function brandsIn(text) {
    if (!D) return [];
    const flat = clean(text), seen = new Map();
    for (const t of D.list) if (t.brandWords.some(b => b.length >= 4 && flat.includes(b))) seen.set(t.bn, (seen.get(t.bn) || 0) + 1);
    return [...seen.keys()];
  }

  // ---- installer PIN from the date code on the back ----
  // the 4-digit date code is year + week (2227 = 2022 week 27); a labelled one ("DATE CODE 2227", "DC:2227") wins,
  // otherwise a lone year+week-looking number on the label, flagged so the tech checks it against the back
  function dateCodeIn(text) {
    const up = String(text || '').toUpperCase();
    const fix = v => v.replace(/O/g, '0').replace(/[IL]/g, '1');
    const yy = new Date().getFullYear() % 100;
    // plausible year+week: the last 25 years, week 01-53
    const okYW = v => { const y = +v.slice(0, 2), w = +v.slice(2); return /^\d{4}$/.test(v) && (y >= Math.max(5, yy - 25) && y <= yy + 1) && w >= 1 && w <= 53; };
    const lab = up.match(/(?<![A-Z])(?:DATE\s*C[O0]DE|DATEC[O0]DE|MFG\.?\s*DATE|D\s?\/\s?C|D\.?\s?C\.?|DATE)\s*[:#.\-]?\s*([0-9OIL]{2}\s?[0-9OIL]{2})(?![0-9])/);
    if (lab) { const v = fix(lab[1].replace(/\s/g, '')); if (okYW(v)) return { code: v, sure: true, alts: [] }; }
    // numbers that are something else: voltage, frequency, FCC/IC ids, part/lot numbers run into letters
    const c = [];
    const re = /(?<![0-9A-Z\-\/.])([0-9]{4})[A-Z]?(?![0-9\-\/.])/g; let m;
    while ((m = re.exec(up))) {
      const before = up.slice(Math.max(0, m.index - 6), m.index);
      if (/(VAC|VDC|HZ|FCC|IC:?|ID:?|NO\.?|P\/N|PN:?|#)\s*$/.test(before) || /^\s*(V|HZ|MA|W|MHZ)\b/.test(up.slice(m.index + 4, m.index + 8))) continue;
      if (okYW(m[1]) && !c.includes(m[1])) c.push(m[1]);
    }
    if (!c.length) return null;
    return { code: c[0], sure: false, alts: c.slice(1, 4) };
  }
  const pinFor = (rule, dc) => !/^\d{4}$/.test(dc || '') ? '' : rule === 'date+1234' ? String(+dc + 1234).padStart(4, '0') : dc;
  let dateRead = null;      // date code read from the last photo
  function passBox(t) {
    if (!t.pass) return '';
    const dc = dateRead ? dateRead.code : '', pin = pinFor(t.pass.rule, dc);
    return `<div class="box ts-pass" data-rule="${esc(t.pass.rule)}"><b>Installer PIN</b> — ${t.pass.rule === 'date+1234' ? 'date code + 1234' : 'the date code itself'}.<br>
      <span class="meta">${esc(t.pass.where)}</span><br>
      <label>Date code <input id="ts-dc" inputmode="numeric" maxlength="4" pattern="[0-9]*" value="${esc(dc)}" placeholder="4 digits" size="5"></label>
      <span id="ts-pin" class="ts-pinv">${pin ? `PIN: <b>${pin}</b>` : ''}</span>
      ${dateRead && !dateRead.sure ? `<br><span class="meta">Read from the photo — check it matches the date code on the back${(dateRead.alts || []).length ? '. Other numbers on the label that could be it:' : '.'}</span>${(dateRead.alts || []).map(a => ` <button class="chip" data-ts-dc="${esc(a)}">${esc(a)}</button>`).join('')}` : ''}</div>`;
  }
  // steps that ask for the PIN get the number written in
  const pinStep = (s, t, pin) => t.pass && pin && /PIN|date code|password|passcode|security code/i.test(s) && /enter|asks|password|PIN/i.test(s) ? esc(s) + ` → <b class="ts-pinin">${pin}</b>` : esc(s);

  // ---- drawing ----
  function modeHtml(m, open, t, pin) {
    const src = m.source ? `<p class="meta"><a href="${esc(m.source)}${m.page ? '#page=' + m.page : ''}" rel="noopener">Manufacturer's manual${m.page ? ', page ' + m.page : ''}</a></p>` : '';
    return `<details class="ts-mode"${open ? ' open' : ''}><summary><b>${esc(m.name)}</b>${m.purpose ? `<br><span class="meta">${esc(m.purpose)}</span>` : ''}</summary>
      <ol class="b">${m.steps.map(s => `<li>${t ? pinStep(s, t, pin) : esc(s)}</li>`).join('')}</ol>
      ${m.exit ? `<p><b>To leave:</b> ${esc(m.exit)}</p>` : ''}
      ${(m.warnings || []).length ? `<div class="box warn">${m.warnings.map(esc).join('<br>')}</div>` : ''}
      ${(m.codes || []).length ? `<table class="ts-codes"><tbody>${m.codes.map(c => `<tr><td>${esc(c[0])}</td><td>${esc(c[1])}</td></tr>`).join('')}</tbody></table>` : ''}
      ${src}</details>`;
  }
  function manualsFor(t) {
    const seen = new Set(), out = [];
    const add = ms => { for (const m of ms || []) if (m && m.u && !seen.has(m.u)) { seen.add(m.u); out.push(m); } };
    if (window.findManuals) for (const p of t.pre.slice(0, 6)) add(window.findManuals(p).filter(m => !m.t || m.t === 'thermostat' || m.t === 'ductless'));
    if (out.length < 3 && window.thermostatManuals) {
      const sn = clean(t.series);
      add(window.thermostatManuals().filter(m => sn.length >= 3 && clean(m.s + ' ' + m.ti).includes(sn) && (!t.brand || m.b === t.brand || clean(m.bn).includes(clean(t.bn).slice(0, 5)))));
    }
    const ord = { install: 0, owner: 1, wiring: 2, service: 3, product_data: 4, parts: 5, service_facts: 6 };
    return out.sort((a, b) => (ord[a.k] ?? 9) - (ord[b.k] ?? 9)).slice(0, 12);
  }
  function detailHtml(t) {
    const extra = [];
    // older per-model test modes (tools/testmodes.json) for these model numbers
    if (window.HVACUnit && HVACUnit.modesFor) for (const p of t.pre.slice(0, 4)) for (const m of HVACUnit.modesFor(p, []).modes || []) if (!t.modes.some(x => x.name === m.name) && !extra.some(x => x.name === m.name)) extra.push(m);
    const modes = t.modes.concat(extra);
    const mans = manualsFor(t);
    return `<div class="ts-card" data-id="${esc(t.id)}"><h3>${esc(title(t))}</h3>
      ${t.pre.length ? `<p class="meta">Models: ${esc(t.pre.slice(0, 10).join(', '))}${t.pre.length > 10 ? '…' : ''}</p>` : ''}
      ${passBox(t)}${modes.length ? `<h4>Installer setup &amp; test modes</h4>${modes.map((m, i) => modeHtml(m, i === 0, t, t.pass ? pinFor(t.pass.rule, dateRead && dateRead.code) : '')).join('')}` : '<p class="empty">No installer or test-mode steps on file for this one yet. The install manual below has them.</p>'}
      ${t.notes ? `<div class="box">${esc(t.notes)}</div>` : ''}
      ${t.label ? `<p class="meta"><b>Model number:</b> ${esc(t.label)}</p>` : ''}
      ${mans.length ? `<h4>Manuals</h4><div class="links">${mans.map(m => window.manLink ? window.manLink(m) : `<a href="${esc(m.u)}">${esc(m.ti)}</a>`).join('')}</div>` : ''}
      <button class="chip" data-ts-back="1">← Other matches</button></div>`;
  }
  // "Google Nest" + "Nest Learning Thermostat" -> "Google Nest Learning Thermostat"
  const title = t => { const bw = String(t.bn).split(/\s+/), sw = String(t.series).split(/\s+/); return (sw[0] && bw[bw.length - 1].toLowerCase() === sw[0].toLowerCase() ? [t.bn, ...sw.slice(1)] : [t.bn, ...sw]).join(' '); };
  function rowHtml(c) {
    return `<button class="row" data-ts="${esc(c.t.id)}"><span><span class="t">${esc(title(c.t))}</span><br><span class="s">${esc([c.t.look, c.why.length ? 'matched ' + c.why.slice(0, 3).join(', ') : ''].filter(Boolean).join(' — '))}</span></span></button>`;
  }

  let last = [], lastRead = '';
  function show(host, cands, read) {
    last = cands; lastRead = read || '';
    const res = host.querySelector('#ts-res');
    if (!cands.length) {
      const bs = read ? brandsIn(read) : [];
      res.innerHTML = read ? `<p class="empty">No thermostat series matched${bs.length ? ` — found ${esc(bs.join(', '))}` : ''}. Try the label on the back (pull the thermostat off its wall plate), type the model, or use “No words on it?”.</p>` +
        (bs.length ? `<div class="list">${D.list.filter(t => bs.includes(t.bn)).slice(0, 40).map(t => rowHtml({ t, why: [] })).join('')}</div>` : '') : '';
      return;
    }
    // one clear winner: open it straight away
    if (cands.length === 1 || cands[0].score >= 100 && cands[0].score > (cands[1] ? cands[1].score + 15 : 0)) { res.innerHTML = detailHtml(cands[0].t); return; }
    res.innerHTML = `<p class="meta">Pick yours:</p><div class="list">${cands.map(rowHtml).join('')}</div>`;
  }
  async function readPhoto(host, file) {
    const st = host.querySelector('#ts-status');
    st.textContent = 'Reading the photo…';
    try {
      const bm = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const s = Math.min(1, 2048 / Math.max(bm.width, bm.height)), c = document.createElement('canvas');
      c.width = Math.round(bm.width * s); c.height = Math.round(bm.height * s); c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
      await load();
      if (!window.HVACPPOCR) throw new Error('text reader not available');
      const lines = await HVACPPOCR.read(c, { maxSide: 2048 });
      const text = lines.map(l => l.t).join('\n');
      const cands = identify(text);
      dateRead = dateCodeIn(text);
      st.innerHTML = lines.length ? `<span class="meta">Read: ${esc(lines.map(l => l.t).filter(t => /[A-Za-z]{3}/.test(t)).slice(0, 8).join(' · ').slice(0, 160))}</span>` : 'No words found in the photo.';
      show(host, cands, text || ' ');
    } catch (e) { st.textContent = 'Could not read that photo: ' + (e && e.message || e); }
  }
  function noWords(host) {
    const res = host.querySelector('#ts-res');
    const groups = {};
    for (const t of D.list) if (!t.seriesFace.length && t.look) (groups[t.bn] ||= []).push(t);
    const names = Object.keys(groups).sort();
    res.innerHTML = `<p class="meta">Thermostats with no series name on the front, by brand. Tap the one that looks like yours.</p>` +
      names.map(b => `<h4>${esc(b)}</h4><div class="list">${groups[b].map(t => rowHtml({ t, why: [] })).join('')}</div>`).join('');
  }
  function render(host) {
    host.innerHTML = `<div class="ts-panel">
      <p class="meta">Type the model or the name on its face, or take a photo of the label on the back or of the thermostat on the wall.</p>
      <input id="ts-q" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. TH6220WF, FocusPRO, XL824">
      <div class="dec-scanrow">
        <label class="dec-scanbtn"><input type="file" id="ts-file" accept="image/*" capture="environment" hidden>Take photo</label>
        <label class="dec-scanbtn dec-alt"><input type="file" id="ts-file2" accept="image/*" hidden>Choose saved photo</label>
      </div>
      <button class="linkbtn" id="ts-noword" type="button">No words on it?</button>
      <div id="ts-status" aria-live="polite"></div><div id="ts-res" aria-live="polite"></div></div>`;
    load().then(() => { const q = host.querySelector('#ts-q'); if (q.value) show(host, identify(q.value), q.value); });
    bind(host);
  }
  function bind(host) {
    if (host._tsBound) return; host._tsBound = true;
    host.addEventListener('input', e => { if (e.target.id === 'ts-dc') {
        const card = e.target.closest('.ts-card'), t = card && D && D.list.find(x => x.id === card.dataset.id); if (!t || !t.pass) return;
        const v = e.target.value.replace(/\D/g, '').slice(0, 4); if (v !== e.target.value) e.target.value = v;
        dateRead = v.length === 4 ? { code: v, sure: true } : null;
        const pin = pinFor(t.pass.rule, v);
        card.querySelector('#ts-pin').innerHTML = pin ? `PIN: <b>${pin}</b>` : '';
        // redraw the step lists with the new PIN, keeping which sections are open
        const tmp = document.createElement('div'); tmp.innerHTML = detailHtml(t);
        card.querySelectorAll('details.ts-mode').forEach((d, i) => { const n = tmp.querySelectorAll('details.ts-mode')[i]; if (n) d.querySelector('ol').innerHTML = n.querySelector('ol').innerHTML; });
        return;
      }
      if (e.target.id === 'ts-q') { dateRead = null; const v = e.target.value; load().then(() => show(host, v.trim().length >= 2 ? identify(v) : [], v.trim().length >= 2 ? v : '')); } });
    host.addEventListener('change', e => { if ((e.target.id === 'ts-file' || e.target.id === 'ts-file2') && e.target.files[0]) { const f = e.target.files[0]; e.target.value = ''; readPhoto(host, f); } });
    host.addEventListener('click', e => {
      const dcb = e.target.closest('[data-ts-dc]'); if (dcb) { const inp = host.querySelector('#ts-dc'); if (inp) { inp.value = dcb.dataset.tsDc; inp.dispatchEvent(new Event('input', { bubbles: true })); } return; }
      const b = e.target.closest('[data-ts],[data-ts-back],#ts-noword'); if (!b) return;
      if (b.id === 'ts-noword') { load().then(() => noWords(host)); return; }
      if (b.dataset.tsBack) { if (last.length > 1) show(host, last, lastRead); else noWords(host); return; }
      const t = D && D.list.find(x => x.id === b.dataset.ts); if (t) { host.querySelector('#ts-res').innerHTML = detailHtml(t); host.querySelector('#ts-res').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    });
  }
  // ---- used by the Decode page: one photo button for rating plates and thermostats ----
  // is this text from a thermostat? a thermostat model number always; face/screen words or a series name only when
  // no rating-plate model was read (plates carry words like FAN, HEAT, MODE)
  function fromScan(text, plateModel, rawModel) {
    if (!D) return null;
    const c = identify(text);
    if (!c.length) return null;
    const pm = clean(plateModel || rawModel);
    if (pm) { const keep = c.filter(x => !(/^model /.test(x.why[0] || '') && pm.startsWith(x.why[0].slice(6)))); if (keep.length < c.length) { c.length = 0; c.push(...keep); } }
    if (!c.length) return null;
    const top = c[0], byModel = /^model /.test(top.why[0] || '');
    if (!(byModel || (!plateModel && top.score >= 40 && top.why.length))) return null;
    return { cands: c.filter(x => x.score >= Math.max(20, top.score * 0.6)), date: dateCodeIn(text), byModel };
  }
  // draw the match (card, or "Pick yours" list) into host; date = date code read from the same photo
  function showIn(host, found, read) {
    if (!host._tsInner) { host.innerHTML = '<div class="ts-panel ts-inline"><div id="ts-res" aria-live="polite"></div></div>'; host._tsInner = true; }
    bind(host);
    dateRead = found && found.date || null;
    show(host, found ? found.cands : [], read || ' ');
  }
  function showNoWords(host) {
    if (!host._tsInner) { host.innerHTML = '<div class="ts-panel ts-inline"><div id="ts-res" aria-live="polite"></div></div>'; host._tsInner = true; }
    bind(host);
    return load().then(() => noWords(host));
  }
  window.HVACTstat = { render, identify, load, brandsIn, dateCodeIn, pinFor, fromScan, showIn, showNoWords };
})();
