/* Line set charge adjuster (Tools → "Line set charge").
 * Refrigerant to ADD or REMOVE for the actual line set vs the length the outdoor unit is factory-charged for,
 * plus length / lift / long-line warnings. Data: tools/lineset.json (built from data/lineset.json by
 * scripts/merge_lineset.py) — every value comes from the manufacturer's installation manual, cited with a page.
 * window.HVACLineset = { calc, match, load, ready, unitHtml, open }  (calc/match are pure; used by tests)
 */
(function () {
  'use strict';
  var D = null, loading = null, waiters = [];
  var BRANDS = {
    goodman: 'Goodman / Amana', daikin: 'Daikin', carrier: 'Carrier / Bryant / Payne', icp: 'ICP (Heil, Tempstar, Comfortmaker, Arcoaire, KeepRite)',
    trane: 'Trane / American Standard', lennox: 'Lennox', allied: 'Allied (Armstrong, AirEase, Ducane, Concord)', rheem: 'Rheem / Ruud',
    york: 'York / Luxaire / Coleman', bosch: 'Bosch', 'mitsubishi-electric': 'Mitsubishi Electric', fujitsu: 'Fujitsu', lg: 'LG', samsung: 'Samsung',
    gree: 'Gree', midea: 'Midea / MRCOOL / Senville', panasonic: 'Panasonic', nordyne: 'Nordyne (Maytag, Frigidaire, Westinghouse…)'
  };
  var RELATED = { goodman: ['daikin'], daikin: ['goodman'] };
  var REFS = ['R-410A', 'R-454B', 'R-32', 'R-22', 'R-407C'];
  var LIQ = ['1/4', '5/16', '3/8', '1/2'];
  var SUCT = ['1/2', '5/8', '3/4', '7/8', '1-1/8'];
  var TONS = ['1.5', '2', '2.5', '3', '3.5', '4', '5'];
  var KBTU = ['6', '9', '12', '15', '18', '24', '30', '36', '42', '48'];
  var VERIFY = 'Weigh it in — then verify by subcooling / superheat per the manual.';

  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var clean = function (s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  var ok = function (n) { return typeof n === 'number' && isFinite(n); };
  function r1(n) { return Math.round(n * 10) / 10; }
  function lbOz(oz) {
    var a = Math.abs(oz), lb = Math.floor(a / 16), rest = r1(a - lb * 16);
    if (rest >= 16) { lb += 1; rest = 0; }
    return (lb ? lb + ' lb ' : '') + rest + ' oz';
  }

  function load() {
    if (D) return Promise.resolve(D);
    return loading || (loading = fetch('tools/lineset.json').then(function (r) { return r.json(); }).then(function (d) {
      D = d; api.ready = true; waiters.splice(0).forEach(function (f) { try { f(); } catch (e) { } }); return d;
    }).catch(function (e) { loading = null; throw e; }));
  }

  /* -------- model match: longest model prefix wins (same brand family; 5+ characters without a brand) -------- */
  function match(data, brandId, model) {
    var m = clean(model); if (!data || m.length < 3) return [];
    var fam = brandId ? [brandId].concat(RELATED[brandId] || []) : null, best = 0, out = [];
    data.e.forEach(function (e) {
      if (fam && fam.indexOf(e.b) < 0) return;
      e.p.forEach(function (p) {
        if (p.length < (fam ? 3 : 5) || m.indexOf(p) !== 0) return;
        if (p.length > best) { best = p.length; out = [e]; } else if (p.length === best && out.indexOf(e) < 0) out.push(e);
      });
    });
    // newest refrigerant / most complete data first
    return out.sort(function (a, b) { return (b.add || b.addS ? 1 : 0) - (a.add || a.addS ? 1 : 0); });
  }
  function rulesFor(data, brandId, ref, type) {
    return ((data && data.rules) || []).filter(function (r) { return r.b.indexOf(brandId) >= 0 && r.ref === ref && (r.t || 'split') === type; });
  }

  /* -------- the math --------
   * src: entry from lineset.json (or a rule, or {}), inp: {len, liq, suct, rise, pos:'below'|'same'|'above', cap, fc, ozft}
   * Manual overrides (inp.fc / inp.ozft) replace the stored values. Returns {kind, oz, how, warn[], info[], need} */
  function calc(src, inp, guides) {
    src = src || {}; guides = guides || {};
    var res = { kind: 'need', oz: null, how: '', warn: [], info: [], need: '' };
    var L = inp.len, cap = src.caps && inp.cap ? src.caps[inp.cap] : null;
    var duct = src.t === 'ductless' || inp.type === 'ductless';
    var m = src.m || (duct ? 'nocharge' : 'both');
    var fc = ok(inp.fc) ? inp.fc : (cap && ok(cap.nc) ? cap.nc : (ok(src.nc) ? src.nc : src.fc));
    if (m === 'nocharge' && !ok(src.nc) && !(cap && ok(cap.nc)) && ok(src.fc)) fc = src.fc;
    var rate = null, rateWhy = '';
    if (ok(inp.ozft)) { rate = inp.ozft; rateWhy = 'entered'; }
    else if (src.addS && src.addS[inp.liq]) {
      var bySu = src.addS[inp.liq], keys = Object.keys(bySu);
      if (inp.suct && ok(bySu[inp.suct])) rate = bySu[inp.suct];
      else if (keys.length === 1) rate = bySu[keys[0]];
      else if (!inp.suct) res.need = 'Pick the suction line size — this manual gives oz/ft by liquid and suction size.';
      else res.need = 'This manual has no oz/ft for a ' + inp.liq + '" liquid with a ' + inp.suct + '" suction line.';
    }
    else if (src.add && ok(src.add[inp.liq])) rate = src.add[inp.liq];
    else if (cap && ok(cap.add)) rate = cap.add;
    else if (src.add && ok(src.add['*'])) rate = src.add['*'];
    else if (src.add || src.addS) res.need = 'This manual gives no oz/ft for a ' + (inp.liq || '?') + '" liquid line (listed: ' + Object.keys(src.add || src.addS).join(', ') + '"). Enter the oz/ft from the manual.';
    if (m === 'ctrl' && !ok(inp.ozft)) { res.kind = 'ctrl'; res.need = 'The system control calculates the charge adjustment from the line set length and sizes you enter during setup — use that value.'; }
    else if (m === 'manual' && rate === null) res.need = res.need || 'This manual puts the line-set adder on the model\'s spec/tabular data sheet. Enter its oz/ft.';
    else if (rate === null && !res.need) res.need = 'Enter the oz/ft from this unit\'s installation manual.';
    if (!ok(fc) && !res.need && res.kind !== 'ctrl') res.need = 'Enter the factory-charged line length from the manual.';
    // Values that change with unit size: never fall back to one size's numbers when no size is picked
    if (!res.need && res.kind !== 'ctrl' && src.caps && !cap && !ok(inp.ozft) && !ok(inp.fc)) {
      var sig = {}; Object.keys(src.caps).forEach(function (k) { var c = src.caps[k] || {}; sig[JSON.stringify([c.add, c.nc, c.fc])] = 1; });
      if (Object.keys(sig).length > 1) res.need = 'Pick the unit size — this manual gives different charge values for different sizes.';
    }

    if (ok(L) && L > 0 && rate !== null && ok(fc) && res.kind !== 'ctrl') {
      var oz;
      if (m === 'total' && !ok(inp.fc) && !ok(inp.ozft)) {
        var fcOz = ok(src.fcOz) ? src.fcOz : (src.add && ok(src.add[src.fcSize || '3/8']) ? src.add[src.fcSize || '3/8'] * fc : rate * fc);
        oz = rate * L - fcOz;
        res.how = '(' + rate + ' oz/ft × ' + L + ' ft) − ' + r1(fcOz) + ' oz factory line-set charge (' + fc + ' ft of ' + (src.fcSize || '3/8') + '")';
      } else if (m === 'nocharge') {
        oz = L > fc ? (L - fc) * rate : 0;
        res.how = L > fc ? '(' + L + ' − ' + fc + ') ft × ' + rate + ' oz/ft' : 'Factory charge covers up to ' + fc + ' ft — no adjustment.';
        if (L < fc) res.info.push('Shorter than the no-charge length: do not remove refrigerant.');
      } else {
        oz = (L - fc) * rate;
        res.how = '(' + L + ' − ' + fc + ') ft × ' + rate + ' oz/ft';
        if (oz < 0 && m === 'beyond') res.info.push('This manual only gives an amount to ADD past ' + fc + ' ft. On a shorter line, start from the factory charge and remove only what subcooling / superheat says — the figure shown is the most it should take.');
      }
      if (src.fcSize && inp.liq && inp.liq !== src.fcSize && m !== 'total' && m !== 'nocharge' && !ok(inp.ozft) && !(src.add && src.add['*']))
        res.info.push('The factory charge assumes ' + fc + ' ft of ' + src.fcSize + '" liquid line.');
      if (ok(src.rmMax) && oz < -src.rmMax && !ok(inp.fc) && !ok(inp.ozft)) { oz = -src.rmMax; res.info.push('The manual caps removal at ' + src.rmMax + ' oz for short line sets.'); }
      oz = r1(oz);
      res.oz = oz; res.kind = oz > 0.04 ? 'add' : oz < -0.04 ? 'remove' : 'none';
    }
    // ---- limits & warnings ----
    var g = src.guide ? guides[src.guide] : null, rise = ok(inp.rise) ? Math.abs(inp.rise) : 0, pos = inp.pos || 'same';
    var max = cap && ok(cap.max) ? cap.max : src.max;
    if (ok(L) && ok(src.min) && L < src.min) res.warn.push('Under the minimum line length of ' + src.min + ' ft.');
    if (ok(L) && ok(max) && L > max) res.warn.push('Over the maximum ' + (src.multi ? 'total piping' : 'line') + ' length: ' + L + ' ft > ' + max + ' ft.');
    if (ok(src.maxPer)) { if (src.multi) res.info.push('Max ' + src.maxPer + ' ft of piping to any one indoor unit.'); else if (ok(L) && L > src.maxPer) res.warn.push('Over ' + src.maxPer + ' ft to one indoor unit.'); }
    if (ok(L) && !ok(max) && ok(src.maxEq) && L > src.maxEq) res.warn.push('Over the maximum equivalent length of ' + src.maxEq + ' ft (fittings add more).');
    else if (ok(src.maxEq)) res.info.push('Max equivalent length ' + src.maxEq + ' ft — count elbows and fittings.');
    if (g && ok(g.maxEq) && ok(L) && L > g.maxEq) res.warn.push('Over the ' + g.maxEq + ' ft maximum total equivalent length in the long-line guide.');
    // vertical
    var vlim = null, vwhat = '';
    if (rise > 0) {
      if (pos === 'below') {
        if (cap && ok(cap.vert)) vlim = cap.vert; else if (ok(src.vBelow)) vlim = src.vBelow;
        else if (g && g.vBelowByTons && inp.cap && ok(g.vBelowByTons[inp.cap]) && (inp.liq === '3/8' || !inp.liq)) vlim = g.vBelowByTons[inp.cap];
        else if (ok(src.lift)) { vlim = src.lift; vwhat = ' (max liquid lift)'; } else if (ok(src.vert)) vlim = src.vert;
      } else if (pos === 'above') {
        if (cap && ok(cap.vert)) vlim = cap.vert; else if (ok(src.vAbove)) vlim = src.vAbove;
        else if (g && ok(g.vAbove) && (inp.liq === '3/8' || !inp.liq)) vlim = g.vAbove;
        else if (ok(src.riser)) { vlim = src.riser; vwhat = ' (max vapor riser)'; } else if (ok(src.vert)) vlim = src.vert;
      } else if (ok(src.vert)) vlim = src.vert;
      if (ok(vlim) && rise > vlim) res.warn.push('Over the maximum ' + (pos === 'below' ? 'lift (outdoor unit below the indoor unit)' : pos === 'above' ? 'drop (outdoor unit above the indoor unit)' : 'height difference') + vwhat + ': ' + rise + ' ft > ' + vlim + ' ft.');
      if (ok(src.vertEq) && rise > src.vertEq) res.warn.push('Over the ' + src.vertEq + ' ft maximum vertical equivalent length.');
      if (!ok(vlim) && !ok(src.vertEq)) res.info.push('No height limit stored for this unit — check the manual.');
      if (ok(src.llAbove) && pos === 'above' && rise > src.llAbove) res.warn.push('Outdoor unit more than ' + src.llAbove + ' ft above the indoor coil: follow the Long Line Applications Guideline.');
    }
    // long line
    var longLen = ok(L) && ok(src.ll) && L > src.ll, longV = rise > 0 && ok(src.llV) && rise > src.llV && (src.guide !== 'LLG-R454B' || pos === 'below');
    if (longLen || longV) {
      res.warn.push('Long line application (' + (longLen ? 'over ' + src.ll + ' ft' : '') + (longLen && longV ? ', ' : '') + (longV ? 'over ' + src.llV + ' ft vertical' : '') + ')' +
        (src.llDoc && !g ? ' — follow ' + src.llDoc + '.' : '.'));
      if (g) (g.req || []).forEach(function (q) {
        if ((q.below && pos !== 'below') || (q.above && pos !== 'above')) return;
        res.warn.push(q.t + ' [' + g.doc + ', p. ' + q.pg + ']');
      });
    }
    (src.req || []).forEach(function (q) {
      if ((ok(q.len) && ok(L) && L > q.len) || (ok(q.vert) && rise > q.vert)) res.warn.push(q.t);
    });
    if (ok(src.cch) && ok(L) && L > src.cch) res.warn.push('Crankcase heater required: line set over ' + src.cch + ' ft.');
    if (src.liqMax && inp.liq && LIQ.indexOf(inp.liq) > LIQ.indexOf(src.liqMax)) res.warn.push('Liquid line larger than the ' + src.liqMax + '" maximum for this unit.');
    if (g && g.small && g.small[inp.liq]) {
      var sm = g.small[inp.liq], lim = inp.cap ? sm.eq[inp.cap] : null;
      res.warn.push(inp.liq + '" liquid line: AC only, indoor TXV only' + (inp.cap ? (ok(lim) ? '; max ' + lim + ' ft equivalent at ' + inp.cap + ' tons (units on the same level)' : '; not allowed at ' + inp.cap + ' tons') : '; limits depend on tonnage') + ' [' + g.doc + ', p. ' + g.pgSmall + ']');
    }
    if (src.sizes && inp.cap && src.sizes.rows[inp.cap] && ok(L)) {
      var col = L < 25 ? 0 : L < 50 ? 1 : 2, rec = src.sizes.rows[inp.cap][col];
      if (L <= 79) {
        res.info.push('Recommended for ' + inp.cap + ' tons, ' + src.sizes.cols[col] + ' ft: ' + rec[0] + '" suction / ' + rec[1] + '" liquid (manual p. ' + src.sizes.pg + ').');
        if (inp.liq && inp.liq !== rec[1]) res.warn.push('Liquid line ' + inp.liq + '" differs from the recommended ' + rec[1] + '" for this length.');
      }
    }
    if (src.multi) res.info.push('Multi-zone: use the TOTAL piping length of all branches for the charge.');
    if (inp.ref && src.ref && inp.ref !== src.ref) res.warn.push('This unit\'s manual is for ' + src.ref + ', not ' + inp.ref + '. Check the refrigerant on the rating plate.');
    if (src.note) res.info.push(src.note);
    return res;
  }

  /* -------- UI -------- */
  var CSS = '.ls .row2{display:flex;gap:10px;flex-wrap:wrap}.ls .row2>label{flex:1 1 140px}' +
    '.ls label.f{display:block;margin:8px 0;font-weight:700;font-size:14px;color:var(--mute)}' +
    '.ls label.f input,.ls label.f select{display:block;width:100%;margin-top:4px;font:inherit;font-size:17px;padding:10px;border-radius:10px;border:2px solid var(--line);background:var(--bg);color:var(--ink);min-height:48px;box-sizing:border-box}' +
    '.ls .seg{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 10px}.ls .seg label{position:relative;flex:1 1 auto;display:flex}' +
    '.ls .seg input{position:absolute;opacity:0;inset:0;margin:0;pointer-events:none}' +
    '.ls .seg span{flex:1;display:flex;align-items:center;justify-content:center;text-align:center;min-height:44px;padding:6px 10px;border-radius:10px;border:2px solid var(--line);background:var(--card);font-weight:700;font-size:15px;cursor:pointer}' +
    '.ls .seg input:checked+span{background:var(--blue);border-color:var(--blue);color:#fff}.ls .seg input:focus-visible+span{outline:3px solid var(--red);outline-offset:2px}' +
    '.ls .res{background:var(--card);border-radius:12px;padding:12px 14px;margin:12px 0}.ls .big{font-size:30px;font-weight:800;line-height:1.15}' +
    '.ls .big.add{color:var(--blue)}.ls .big.remove{color:var(--red)}.ls .ls-w{list-style:none;padding:0;margin:8px 0}.ls .ls-w li{margin:6px 0;padding-left:22px;text-indent:-22px}' +
    '.ls .ls-src{font-size:14px}.ls .typ{display:inline-block;font-size:12px;font-weight:800;border-radius:6px;padding:1px 7px;background:#f3b33d;color:#222}' +
    '.ls .segl{font-weight:700;font-size:14px;color:var(--mute);margin-top:8px}';
  function seg(name, opts, cur, label) {
    return '<div class="segl">' + label + '</div><div class="seg" role="radiogroup" aria-label="' + esc(label) + '">' + opts.map(function (o) {
      return '<label><input type="radio" name="' + name + '" value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? ' checked' : '') + '><span>' + esc(o[1]) + '</span></label>';
    }).join('') + '</div>';
  }
  function sel(id, label, opts, cur) {
    return '<label class="f">' + label + '<select id="' + id + '">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>';
  }
  function num(k, label, ph) { return '<label class="f">' + label + '<input data-k="' + k + '" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done"' + (ph ? ' placeholder="' + esc(ph) + '"' : '') + '></label>'; }
  function srcLink(x, pg) { return x && x.u ? '<a href="' + esc(x.u + '#page=' + (pg || x.pg)) + '" target="_blank" rel="noopener">' + esc(x.doc || 'Manufacturer manual') + '</a> — page ' + (pg || x.pg) : ''; }

  function render(el, ctx) {
    if (!document.getElementById('ls-css')) { var st = document.createElement('style'); st.id = 'ls-css'; st.textContent = CSS; document.head.appendChild(st); }
    var store = (ctx && ctx.store) || { get: function (k, d) { return d; }, set: function () { } };
    var S = { ref: store.get('ls.ref', 'R-410A'), type: store.get('ls.type', 'split'), pos: 'same', brand: store.get('ls.brand', ''), liq: store.get('ls.liq', '3/8'), suct: '', cap: '', pick: 0 };
    var pre = api._pending; api._pending = null;
    if (pre) { if (pre.brand !== undefined) S.brand = pre.brand || ''; if (pre.ref) S.ref = pre.ref; if (pre.type) S.type = pre.type; }
    var brandOpts = [['', 'Any / not sure']].concat(Object.keys(BRANDS).map(function (k) { return [k, BRANDS[k]]; }));
    el.innerHTML = '<div class="ls">' +
      '<p class="meta">Refrigerant to add or remove for the line set, from the outdoor unit\'s installation manual. Weigh it in, then verify the charge.</p>' +
      seg('ls-ref', REFS.map(function (r) { return [r, r]; }), S.ref, 'Refrigerant') +
      seg('ls-type', [['split', 'Split system (ducted)'], ['ductless', 'Ductless / mini-split']], S.type, 'System') +
      sel('ls-brand', 'Outdoor unit brand (optional)', brandOpts, S.brand) +
      '<label class="f">Outdoor unit model (optional)<input id="ls-model" data-k="model" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. GSXN403010"></label>' +
      '<div id="ls-dec"></div><div id="ls-match" aria-live="polite"></div>' +
      '<div class="row2">' + sel('ls-liq', 'Liquid line OD', LIQ.map(function (s) { return [s, s + '"']; }), S.liq) +
      sel('ls-suct', 'Suction line OD', [['', 'Not needed / unknown']].concat(SUCT.map(function (s) { return [s, s + '"']; })), S.suct) + '</div>' +
      '<div class="row2"><span id="ls-capw" style="flex:1 1 140px"></span></div>' +
      '<div class="row2">' + num('len', 'Actual line length (ft)', 'e.g. 45') + num('rise', 'Vertical rise / drop (ft)', '0') + '</div>' +
      seg('ls-pos', [['below', 'Outdoor BELOW indoor'], ['same', 'Same level'], ['above', 'Outdoor ABOVE indoor']], S.pos, 'Where is the outdoor unit?') +
      '<details class="box" id="ls-ovr"><summary><b>Use numbers from the manual instead</b></summary>' +
      '<div class="row2">' + num('fc', 'Factory-charged length (ft)', '') + num('ozft', 'Adder (oz per ft)', '') + '</div>' +
      '<p class="meta">Leave blank to use the stored values. Typed values always win.</p></details>' +
      '<div id="ls-out" aria-live="polite"></div></div>';
    var q = function (s) { return el.querySelector(s); };
    var data = null, entries = [];
    function capSel() {
      var duct = S.type === 'ductless', list = duct ? KBTU : TONS;
      q('#ls-capw').innerHTML = sel('ls-cap', duct ? 'Capacity (kBtu/h, optional)' : 'Size (tons, optional)', [['', 'Not sure']].concat(list.map(function (c) { return [c, duct ? c + 'k' : c + ' ton']; })), S.cap);
    }
    function n(k) { var i = q('[data-k="' + k + '"]'); var v = i ? String(i.value).trim().replace(/,/g, '') : ''; return v === '' || isNaN(Number(v)) ? NaN : Number(v); }
    function decLine() {
      var st = typeof window.__hvacDecodeState === 'function' ? window.__hvacDecodeState() : null;
      q('#ls-dec').innerHTML = st && st.model ? '<button class="go" type="button" id="ls-usedec">Use last decoded unit: ' + esc(st.model) + '</button>' : '';
    }
    function current() {
      var model = q('#ls-model').value;
      entries = data ? match(data, S.brand, model) : [];
      if (entries.length && S.type) { var same = entries.filter(function (e) { return e.t === S.type; }); if (same.length) entries = same; }
      var e = entries[Math.min(S.pick, entries.length - 1)] || null, typical = false;
      if (!e && data && S.brand) { var r = rulesFor(data, S.brand, S.ref, S.type)[0]; if (r) { e = r; typical = true; } }
      return { e: e, typical: typical };
    }
    function draw() {
      var c = current(), e = c.e, h = [];
      if (!data) { q('#ls-out').innerHTML = '<p class="meta">Loading line set data…</p>'; return; }
      var model = clean(q('#ls-model').value);
      if (e && !c.typical) {
        h.push('<div class="res"><b>' + esc((BRANDS[e.b] || e.b) + ': ' + e.s) + '</b> <span class="meta">(' + esc(e.ref) + ', ' + (e.t === 'ductless' ? 'ductless' : 'split') + ')</span>' +
          (entries.length > 1 ? sel('ls-pick', 'More than one manual matches — pick the one for this unit', entries.map(function (x, i) { return [i, x.s + ' — ' + x.doc]; }), S.pick) : '') +
          '<p class="ls-src">Source: ' + srcLink(e) + (e.pgAdd && e.pgAdd !== e.pg ? ' (charge table p. ' + e.pgAdd + ')' : '') + '</p></div>');
        if (e.t !== S.type) { S.type = e.t; var ti = el.querySelector('input[name="ls-type"][value="' + e.t + '"]'); if (ti) ti.checked = true; capSel(); }
      } else if (c.typical) {
        h.push('<div class="res"><span class="typ">TYPICAL — verify with this unit\'s manual</span><p>' + esc(e.text) + '</p><p class="ls-src">Source: ' + srcLink(e) + '</p></div>');
      } else if (model.length >= 3) {
        h.push('<div class="res"><b>No line set data for this model yet.</b><p class="meta">Enter the factory-charged length and oz/ft from the installation manual below.</p></div>');
        q('#ls-ovr').open = true;
      } else if (!S.brand) {
        h.push('<p class="meta">Type the outdoor model (or pick the brand) to use the manufacturer\'s numbers — or enter them below.</p>');
        q('#ls-ovr').open = true;
      } else {
        h.push('<div class="res"><b>No general rule on file for ' + esc(BRANDS[S.brand] || S.brand) + ' ' + esc(S.ref) + '.</b><p class="meta">Enter the factory-charged length and oz/ft from the unit\'s installation manual below.</p></div>');
        q('#ls-ovr').open = true;
      }
      q('#ls-match').innerHTML = h.join('');
      q('[data-k="fc"]').placeholder = e ? String(e.nc != null ? e.nc : (e.fc != null ? e.fc : '')) : 'from the manual';
      var showRate = e && e.add ? (e.add[S.liq] != null ? e.add[S.liq] : e.add['*']) : null;
      q('[data-k="ozft"]').placeholder = showRate != null ? String(showRate) : 'from the manual';
      var inp = { len: n('len'), rise: n('rise'), pos: S.pos, liq: S.liq, suct: S.suct, cap: S.cap, fc: n('fc'), ozft: n('ozft'), ref: S.ref, type: S.type };
      var r = calc(e || { t: S.type }, inp, data.guides), o = [];
      o.push('<div class="res" id="ls-result">');
      if (!ok(inp.len)) o.push('<p class="meta">Enter the actual line length.</p>');
      else if (r.kind === 'ctrl') o.push('<p><b>' + esc(r.need) + '</b></p>');
      else if (r.oz === null) o.push('<p><b>' + esc(r.need || 'Enter the manual values.') + '</b></p>');
      else {
        var big = r.kind === 'add' ? 'ADD ' + r1(r.oz) + ' oz' : r.kind === 'remove' ? 'REMOVE ' + r1(-r.oz) + ' oz' : 'No adjustment';
        o.push('<div class="big ' + r.kind + '" id="ls-big">' + big + '</div>' + (r.kind !== 'none' ? '<p><b>' + lbOz(r.oz) + '</b> of ' + esc((e && e.ref) || S.ref) + '</p>' : '') +
          '<p class="meta" id="ls-how">' + esc(r.how) + (c.typical ? ' — typical value' : '') + '</p>');
      }
      if (r.warn.length) o.push('<ul class="ls-w" id="ls-warn">' + r.warn.map(function (w) { return '<li>⚠ ' + esc(w) + '</li>'; }).join('') + '</ul>');
      if (r.info.length) o.push('<ul class="ls-w meta" id="ls-info">' + r.info.map(function (w) { return '<li>• ' + esc(w) + '</li>'; }).join('') + '</ul>');
      if (e && e.guide && data.guides[e.guide]) o.push('<p class="ls-src">Long-line guide: ' + srcLink(data.guides[e.guide], (data.guides[e.guide].req[0] || {}).pg || 1) + '</p>');
      o.push('<p><b>' + VERIFY + '</b></p><p class="meta">Rating-plate factory charge plus this adjustment is the starting point. Matched indoor coils can need their own adder (see the manual / spec sheet).</p></div>');
      q('#ls-out').innerHTML = o.join('');
    }
    el.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.name === 'ls-ref') { S.ref = t.value; store.set('ls.ref', S.ref); }
      else if (t.name === 'ls-type') { S.type = t.value; store.set('ls.type', S.type); S.cap = ''; capSel(); }
      else if (t.name === 'ls-pos') S.pos = t.value;
      else if (t.id === 'ls-brand') { S.brand = t.value; S.pick = 0; store.set('ls.brand', S.brand); }
      else if (t.id === 'ls-liq') { S.liq = t.value; store.set('ls.liq', S.liq); }
      else if (t.id === 'ls-suct') S.suct = t.value;
      else if (t.id === 'ls-cap') S.cap = t.value;
      else if (t.id === 'ls-pick') S.pick = Number(t.value) || 0;
      draw();
    });
    el.addEventListener('input', function (ev) { if (ev.target.id === 'ls-model') S.pick = 0; draw(); });
    el.addEventListener('click', function (ev) {
      if (ev.target.id !== 'ls-usedec') return;
      var st = window.__hvacDecodeState && window.__hvacDecodeState();
      if (st && st.model) applyPrefill({ model: st.model, brand: st.brand || '', ref: refFrom(st.refrig) });
    });
    function applyPrefill(p) {
      if (p.brand !== undefined) { S.brand = p.brand || ''; q('#ls-brand').value = S.brand; }
      if (p.ref && REFS.indexOf(p.ref) >= 0) { S.ref = p.ref; var ri = el.querySelector('input[name="ls-ref"][value="' + p.ref + '"]'); if (ri) ri.checked = true; }
      if (p.type) { S.type = p.type; var ti = el.querySelector('input[name="ls-type"][value="' + p.type + '"]'); if (ti) ti.checked = true; capSel(); }
      if (p.model != null) { var mi = q('#ls-model'); mi.value = p.model; mi.dispatchEvent(new Event('input', { bubbles: true })); }
      S.pick = 0; draw();
    }
    capSel(); decLine(); draw();
    load().then(function (d) {
      data = d;
      if (pre) setTimeout(function () { applyPrefill(pre); }, 0); // after the app restores saved inputs
      draw();
    }).catch(function () { q('#ls-out').innerHTML = '<p class="empty">Couldn’t load the line set data. Enter the manual values below.</p>'; data = { e: [], rules: [], guides: {} }; draw(); });
  }
  function refFrom(s) {
    var t = String(s || '').toUpperCase().replace(/\s/g, '');
    if (/454B/.test(t)) return 'R-454B'; if (/410A/.test(t)) return 'R-410A'; if (/R-?32\b|^32$/.test(t)) return 'R-32'; if (/407C/.test(t)) return 'R-407C'; if (/R-?22\b/.test(t)) return 'R-22';
    return '';
  }

  /* -------- Decode page section (called from unitinfo.js) -------- */
  function unitHtml(brandId, model) {
    if (!D) { load().then(function () { if (window.redrawDecode) window.redrawDecode(); }).catch(function () { }); return ''; }
    var hits = match(D, brandId, model); if (!hits.length) return '';
    var e = hits[0], rate = e.add ? Object.keys(e.add).map(function (k) { return (k === '*' ? '' : k + '": ') + e.add[k] + ' oz/ft'; }).join(', ') : '';
    if (e.addS) rate = '3/8": ' + Object.values(e.addS['3/8'] || {}).join('–') + ' oz/ft by suction size' + (e.addS['1/4'] ? '; 1/4": ' + Object.values(e.addS['1/4']).join(', ') + ' oz/ft' : '');
    var rows = [];
    rows.push(['Refrigerant', e.ref]);
    if (e.t === 'ductless' && e.nc != null) rows.push(['No extra charge up to', e.nc + ' ft']);
    else if (e.fc != null) rows.push(['Factory charge covers', e.fc + ' ft of line set']);
    rows.push(['Line set adder', rate || (e.m === 'ctrl' ? 'calculated by the system control' : 'see the model\'s spec sheet')]);
    var lim = [];
    if (e.max != null) lim.push('max ' + e.max + ' ft'); if (e.maxEq != null) lim.push(e.maxEq + ' ft equivalent');
    if (e.caps) { var cm = Object.keys(e.caps).map(function (k) { return e.caps[k].max; }).filter(ok); if (cm.length && e.max == null) lim.push('max ' + Math.min.apply(null, cm) + '–' + Math.max.apply(null, cm) + ' ft by size'); }
    if (e.ll != null) lim.push('long line past ' + e.ll + ' ft' + (e.llV != null ? ' or ' + e.llV + ' ft vertical' : ''));
    if (lim.length) rows.push(['Length', lim.join(', ')]);
    var v = [];
    if (e.vert != null) v.push(e.vert + ' ft'); if (e.vBelow != null) v.push('outdoor below: ' + e.vBelow + ' ft'); if (e.vAbove != null) v.push('outdoor above: ' + e.vAbove + ' ft');
    if (e.lift != null) v.push('liquid lift ' + e.lift + ' ft'); if (e.caps && e.vert == null) { var cv = Object.keys(e.caps).map(function (k) { return e.caps[k].vert; }).filter(ok); if (cv.length) v.push(Math.min.apply(null, cv) + '–' + Math.max.apply(null, cv) + ' ft by size'); }
    if (v.length) rows.push(['Max height', v.join(', ')]);
    return '<h3>Line set</h3><div class="dec-card" id="unit-lineset"><b>' + esc(e.s) + '</b><table class="dec-t">' + rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>' +
      '<p class="meta">Source: ' + srcLink(e) + '</p>' +
      '<button class="go" type="button" data-lineset="' + esc(e.id) + '" data-ls-model="' + esc(model) + '" data-ls-brand="' + esc(brandId || e.b) + '" data-ls-ref="' + esc(e.ref) + '" data-ls-type="' + esc(e.t) + '">Open line set calculator</button></div>';
  }
  function open(p) { api._pending = p || {}; if (window.openTool) window.openTool('lineset'); }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-lineset]'); if (!b) return;
    open({ model: b.getAttribute('data-ls-model'), brand: b.getAttribute('data-ls-brand'), ref: b.getAttribute('data-ls-ref'), type: b.getAttribute('data-ls-type') });
  });

  var api = window.HVACLineset = { calc: calc, match: match, rulesFor: rulesFor, load: load, ready: false, unitHtml: unitHtml, open: open, lbOz: lbOz, _pending: null,
    onReady: function (f) { if (D) f(); else waiters.push(f); } };
  (window.HVACTools = window.HVACTools || []).push({
    id: 'lineset', title: 'Line set charge', order: 23,
    summary: 'Refrigerant to add or remove for the line length, with max length / lift and long-line warnings (split & ductless)',
    render: render
  });
})();
