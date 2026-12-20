/* Fix-it feedback: learns from the person's own corrections of photo reads, on this phone only.
   When a model or serial filled in from a photo is edited into something that looks like a misread of it (same length
   with 1–3 characters changed, or one character added or dropped), the changed characters are remembered as confusion
   pairs ("read 8, was S") per brand family, field (model/serial) and slot class (a slot the brand's format wants a
   letter in 'L', a digit 'D', either or unknown 'X'). decode-ui.js asks suggest() for a learned look-alike swap when a
   later read isn't sure or doesn't fit the brand's formats; a learned swap only ever makes a read "check", never "sure".
   Storage: localStorage 'learn.v1' = { list: last 300 corrections, counts: { 'fam|field|cls|from>to': n } }.
   Nothing here sends anything anywhere. */
(function () {
  const KEY = 'learn.v1', MAX_LIST = 300, MAX_KEYS = 3000;
  let S = null;
  function load() {
    if (S) return S;
    try { S = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { S = null; }
    if (!S || !Array.isArray(S.list) || typeof S.counts !== 'object' || !S.counts) S = { list: [], counts: {} };
    return S;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }
  const clean = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const isDigit = c => c >= '0' && c <= '9';

  // How the corrected value differs from the read: substitutions (same length, 1–3 changes) or one insertion/deletion.
  // null for anything else (a different unit typed over it, an unchanged value, or too short to tell).
  function diff(read, corr) {
    const a = clean(read), b = clean(corr);
    if (!a || !b || a === b || Math.min(a.length, b.length) < 4) return null;
    if (a.length === b.length) {
      const pairs = [];
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) pairs.push({ i, from: a[i], to: b[i] });
      // (a change in more than 3 places, or in more than a third of a short number, isn't a misread)
      return pairs.length && pairs.length <= 3 && pairs.length * 3 <= a.length ? { kind: 'swap', pairs } : null;
    }
    if (Math.abs(a.length - b.length) !== 1) return null;
    const [s, l] = a.length < b.length ? [a, b] : [b, a];
    let i = 0; while (i < s.length && s[i] === l[i]) i++;
    if (s.slice(i) !== l.slice(i + 1)) return null;
    return { kind: a.length < b.length ? 'missed' : 'extra', at: i, ch: l[i], pairs: [] };
  }
  const famOf = f => String(f || '').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'any';
  const ckey = (fam, field, cls, from, to) => `${famOf(fam)}|${field}|${cls}|${from}>${to}`;

  // c: { field, brandFamily, read, corrected, level, ocrConfidence, how, slots?: ['L'|'D'|'X' per changed char] }
  function record(c) {
    const d = diff(c.read, c.corrected); if (!d) return null;
    const st = load();
    const entry = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), t: new Date().toISOString(), field: c.field,
      brandFamily: c.brandFamily || '', read: clean(c.read), corrected: clean(c.corrected), level: c.level || '', ocrConfidence: c.ocrConfidence ?? null,
      how: c.how || 'auto', kind: d.kind, pairs: d.pairs.map((p, j) => ({ ...p, cls: (c.slots && c.slots[j]) || (isDigit(p.to) ? 'D?' : 'L?') })) };
    // a slot class guessed from the corrected character alone ('D?'/'L?') is stored as 'X' (unknown)
    for (const p of entry.pairs) if (p.cls.endsWith('?')) p.cls = 'X';
    // (what the reader itself saw at a changed spot, when the app's general look-alike fix changed it before showing it:
    // "8" read, shown as "B", corrected to "S" also teaches 8 → S)
    entry.rawPairs = (c.rawPairs || []).filter(p => p.from !== p.to).map(p => ({ i: p.i, from: p.from, to: p.to, cls: p.cls || 'X' }));
    for (const p of [...entry.pairs, ...entry.rawPairs]) { const k = ckey(entry.brandFamily, entry.field, p.cls, p.from, p.to); st.counts[k] = (st.counts[k] || 0) + 1; }
    st.list.push(entry);
    if (st.list.length > MAX_LIST) st.list.splice(0, st.list.length - MAX_LIST);
    const ks = Object.keys(st.counts);
    if (ks.length > MAX_KEYS) ks.sort((x, y) => st.counts[x] - st.counts[y]).slice(0, ks.length - MAX_KEYS).forEach(k => delete st.counts[k]);
    save();
    return entry;
  }
  // take back one correction (the same field edited again before the photo was finished with)
  function undo(id) {
    const st = load(), i = st.list.findIndex(x => x.id === id); if (i < 0) return;
    const e = st.list[i]; st.list.splice(i, 1);
    for (const p of [...e.pairs, ...(e.rawPairs || [])]) { const k = ckey(e.brandFamily, e.field, p.cls, p.from, p.to); if (st.counts[k] > 1) st.counts[k]--; else delete st.counts[k]; }
    save();
  }
  // How much the person's fixes back reading `from` as `to` here: same family and slot class counts fully, the same
  // family in another (or unknown) slot class half, other families a quarter.
  function weight(field, fam, from, to, cls) {
    const st = load(), f = famOf(fam); let w = 0;
    for (const k in st.counts) {
      const [kf, kfield, kcls, pair] = k.split('|');
      if (kfield !== field || pair !== from + '>' + to) continue;
      const n = st.counts[k];
      w += kf === f ? (cls && kcls !== 'X' && kcls === cls ? n : kcls === 'X' || !cls ? n * 0.75 : n * 0.5) : n * 0.25;
    }
    return w;
  }
  // { from: { to: weight } } for one field (and family), ignoring slot class: what to try first
  function table(field, fam) {
    const st = load(), f = famOf(fam), t = {};
    for (const k in st.counts) {
      const [kf, kfield, , pair] = k.split('|'); if (kfield !== field) continue;
      const [from, to] = pair.split('>'), n = st.counts[k] * (kf === f ? 1 : 0.25);
      (t[from] ||= {})[to] = (t[from][to] || 0) + n;
    }
    return t;
  }
  // A learned look-alike swap (1 or 2 characters) that makes v fit: fit(x) > 0 means x fits the brand's formats (higher
  // is better); slotOf(x, i) gives the slot class of position i of x. Bounded: the 8 best-backed single swaps and their
  // pairs, so at most 36 candidates are tried. Fewer swaps first, then a better fit, then more backing.
  function suggest(field, v, fam, fit, slotOf) {
    v = clean(v); if (!v || v.length < 4) return null;
    const t = table(field, fam), opts = [];
    for (let i = 0; i < v.length; i++) for (const to in t[v[i]] || {}) if (t[v[i]][to] > 0) opts.push({ i, from: v[i], to, w: t[v[i]][to] });
    if (!opts.length) return null;
    opts.sort((a, b) => b.w - a.w);
    const top = opts.slice(0, 8), cands = [];
    for (const o of top) cands.push([o]);
    for (let a = 0; a < top.length; a++) for (let b = a + 1; b < top.length; b++) if (top[a].i !== top[b].i) cands.push([top[a], top[b]]);
    let best = null;
    for (const sw of cands) {
      const ch = v.split(''); for (const o of sw) ch[o.i] = o.to;
      const x = ch.join(''), f = fit(x); if (!(f > 0)) continue;
      const ws = sw.map(o => weight(field, fam, o.from, o.to, slotOf ? slotOf(x, o.i) : ''));
      const w = Math.min(...ws);
      if (!(w >= 0.5)) continue;   // a pair only another brand family's fixes back, once: not enough
      const sc = [-sw.length, f, w];
      if (!best || sc[0] > best.sc[0] || (sc[0] === best.sc[0] && (sc[1] > best.sc[1] + 1e-9 || (Math.abs(sc[1] - best.sc[1]) < 1e-9 && sc[2] > best.sc[2])))) best = { v: x, fit: f, w, swaps: sw.map((o, j) => ({ i: o.i, from: o.from, to: o.to, w: +ws[j].toFixed(2) })), sc };
    }
    if (best) delete best.sc;
    return best;
  }
  // a learned swap the person undid (put the original character back): it counts one less for that family and field
  function weaken(field, fam, from, to) {
    const st = load(), pre = famOf(fam) + '|' + field + '|';
    for (const k of Object.keys(st.counts)) if (k.startsWith(pre) && k.endsWith('|' + from + '>' + to)) { if (st.counts[k] > 1) st.counts[k]--; else delete st.counts[k]; }
    save();
  }
  function count() { return load().list.length; }
  function forget() { S = { list: [], counts: {} }; try { localStorage.removeItem(KEY); } catch (e) {} }
  window.HVACLearn = { diff, record, undo, weaken, suggest, weight, count, forget, list: () => load().list.slice(), counts: () => ({ ...load().counts }), _reset: () => { S = null; } };
})();
