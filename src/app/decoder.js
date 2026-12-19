/* Model / serial number decoding engine. Shared by the app (window.HVACDecoder) and the test harness (node).
   Rules live in decoders.json; see /home/claude/hvac/DECODER_SCHEMA.md. */
(function (root) {
  const clean = s => String(s || '').toUpperCase().replace(/[\s\-\/.]+/g, '');
  // One fixed category per kind of information, so colours mean the same thing for every brand.
  const CATS = [
    ['year', 'Year'], ['date', 'Month / week / day'], ['plant', 'Plant / factory'], ['capacity', 'Size / capacity'],
    ['efficiency', 'Efficiency'], ['electrical', 'Voltage / electrical'], ['brand', 'Brand'], ['type', 'Equipment type / configuration'],
    ['series', 'Series / product line'], ['refrigerant', 'Refrigerant'], ['fuel', 'Fuel / venting / NOx'], ['airflow', 'Blower / airflow / stages'],
    ['feature', 'Other features (warranty, height, finish, metering…)'], ['revision', 'Revision / design'], ['other', 'Other']
  ];
  function catOf(name, label) {
    const n = String(name || '').toLowerCase(), l = String(label || '').toLowerCase();
    if (n === 'year') return 'year';
    if (['month', 'week', 'day'].includes(n)) return 'date';
    const t = n + ' ' + l;
    if (/\b(month|week)\b/.test(l) && !/model/.test(l)) return 'date';
    if (/plant|factory (code|letter)|^factory$|origin/.test(t) && !/heat|option/.test(t)) return 'plant';
    if (/refrig|r-?410|r-?454|r-?32|r-?22/.test(t)) return 'refrigerant';
    if (/seer|afue|eer|hspf|efficien|uef|energy factor/.test(t)) return 'efficiency';
    if (/volt|phase|hz|electric|amp|power supply/.test(t) && !/heat|kw/.test(t)) return 'electrical';
    if (/ton|cap|btu|size|input|gal|kw|output|gpm|kbtu|mbh|heat kit|heater/.test(t)) return 'capacity';
    if (/fuel|gas|vent|nox|propane|natural/.test(t)) return 'fuel';
    if (/blower|motor|stage|airflow|cfm|speed|fan|ecm|psc|width|cabinet/.test(t)) return 'airflow';
    if (/rev|design|generation|gen\b|sequence|version|minor|engineering/.test(t)) return 'revision';
    if (/brand|manufacturer|make\b|label|trade ?name|oem/.test(t)) return 'brand';
    if (/series|family|tier|product line|\bline\b|platform|collection|level|grade/.test(t)) return 'series';
    if (/warranty|height|finish|insulation|metering|expansion|valve|coat|option|accessor|feature|kit|cabinet color|color|drain|tall|short|lowboy/.test(t)) return 'feature';
    if (/type|product|model|config|position|mount|style|unit|mode|indoor|outdoor|heat pump|cool|application|discharge|orientation/.test(t)) return 'type';
    return 'other';
  }
  function spansOf(m, rule) {
    const out = [], ix = m.indices && m.indices.groups, d = rule.decode || {};
    if (!ix) return out;
    for (const [g, r] of Object.entries(ix)) if (r && r[1] > r[0]) out.push({ start: r[0], end: r[1], group: g, cat: catOf(g, d[g] && d[g].label) });
    return out;
  }
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

  // Resolve a 1- or 2-digit year (or a mapped letter) to candidate 4-digit years inside the rule's range.
  function years(raw, spec, rule) {
    const from = rule.from || 1960, to = rule.to || new Date().getFullYear() + 1;
    let out = [];
    if (spec.map) {
      const v = spec.map[raw];
      if (v == null) return [];
      out = [].concat(v);
    } else if (spec.kind === 'yyyy') out = [+raw];
    else if (spec.kind === 'yy' || raw.length === 2) { const y = +raw; out = [1900 + y, 2000 + y]; }
    else if (spec.kind === 'y' || raw.length === 1) { const d = +raw; for (let y = 1960 + d; y <= to; y += 10) out.push(y); }
    else if (spec.kind === 'offset') out = [+raw + (spec.base || 0)];
    return out.filter(y => y >= from && y <= to);
  }

  function applySerial(rule, s) {
    const m = new RegExp(rule.re, 'd').exec(s);
    if (!m) return null;
    const g = m.groups || {}, d = rule.decode || {}, res = { rule, fields: [], spans: spansOf(m, rule), score: rule.confidence === 'high' ? 3 : rule.confidence === 'low' ? 1 : 2 };
    if (g.year != null) {
      const ys = years(g.year, d.year || {}, rule);
      if (!ys.length) return null;
      res.years = ys;
    }
    if (g.month != null) {
      const spec = d.month || {};
      const mo = spec.map ? spec.map[g.month] : +g.month;
      if (!(mo >= 1 && mo <= 12)) return null;
      res.month = mo;
    }
    if (g.week != null) {
      const w = +g.week + (d.week && d.week.offset || 0);
      if (!(w >= 1 && w <= 53)) return null;
      res.week = w;
    }
    if (g.day != null) { const dd = +g.day; if (!(dd >= 1 && dd <= 31)) return null; res.day = dd; }
    for (const [name, spec] of Object.entries(d)) {
      if (['year', 'month', 'week', 'day'].includes(name) || g[name] == null) continue;
      const v = spec.map ? spec.map[g[name]] : g[name];
      if (v != null) res.fields.push({ label: spec.label || name, value: String(v), group: name, cat: catOf(name, spec.label) });
    }
    if (res.years && res.years.length === 1) res.score += 1;
    if (res.week || res.month) res.score += 1;
    return res;
  }

  function dateText(r) {
    if (!r.years) return null;
    const ys = r.years.length > 1 ? r.years.join(' or ') : String(r.years[0]);
    if (r.month) return `${MONTHS[r.month - 1]}${r.day ? ' ' + r.day : ''} ${ys}`;
    if (r.week) return `Week ${r.week}, ${ys}`;
    return ys;
  }

  function applyModel(rule, s) {
    const m = new RegExp(rule.re, 'd').exec(s);
    if (!m) return null;
    const g = m.groups || {}, res = { rule, fields: [], spans: spansOf(m, rule) };
    for (const [name, spec] of Object.entries(rule.decode || {})) {
      const raw = g[name];
      if (raw == null || raw === '') continue;
      let v = null;
      if (spec.map) v = spec.map[raw] ?? spec.map['*'] ?? null;
      else if (spec.kind === 'tons') { const n = +raw * (spec.mult || 1); v = `${+(n / 12).toFixed(2)} ton (${(n * 1000).toLocaleString('en-US')} BTU/h)`; }
      else if (spec.kind === 'kbtu') { const n = +raw * (spec.mult || 1); v = `${(n * 1000).toLocaleString('en-US')} BTU/h`; }
      else if (spec.kind === 'number') v = String(+raw * (spec.mult || 1)) + (spec.unit ? ' ' + spec.unit : '');
      else v = raw;
      if (v == null) { if (spec.required) return null; continue; }
      res.fields.push({ label: spec.label || name, value: String(v), group: name, cat: catOf(name, spec.label) });
    }
    return res;
  }

  function decode(lib, input) {
    const serial = clean(input.serial), model = clean(input.model), want = input.brand || null;
    const brands = lib.brands.filter(b => !want || b.id === want);
    const models = [], serials = [];
    for (const b of brands) {
      if (model) for (const r of b.model || []) { const x = applyModel(r, model); if (x) models.push({ brand: b, ...x }); }
      if (serial) for (const r of b.serial || []) { const x = applySerial(r, serial); if (x) serials.push({ brand: b, ...x, date: dateText(x) }); }
    }
    // A model match tells us the brand: boost serial rules from the same brand
    // (slightly less for a sister brand listed in the brand's "related", e.g. Daikin <-> Goodman/Amana).
    const modelBrands = new Set(models.map(m => m.brand.id)), modelCats = new Set(models.map(m => m.rule.cat));
    const relBrands = new Set(models.flatMap(m => m.brand.related || []));
    for (const s of serials) {
      if (modelBrands.has(s.brand.id)) s.score += 5;
      else if (relBrands.has(s.brand.id)) s.score += 4;
      if (modelCats.size === 1 && modelCats.has(s.rule.cat)) s.score += 3;
    }
    serials.sort((a, b) => b.score - a.score);
    models.sort((a, b) => (b.rule.re.length - a.rule.re.length));
    const brandIds = [...new Set([...models.map(m => m.brand.id), ...serials.map(s => s.brand.id)])];
    return { serial, model, models, serials, brandIds, ambiguous: !want && new Set(serials.slice(0, 3).filter(s => s.score >= serials[0]?.score - 1).map(s => s.brand.id)).size > 1 && !modelBrands.size };
  }

  const api = { clean, decode, applySerial, applyModel, dateText, CATS, catOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.HVACDecoder = api;
})(typeof self !== 'undefined' ? self : this);
