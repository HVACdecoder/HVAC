/* HVAC recall check (offline).
 * Data: tools/recalls.json (US CPSC notices). Plain script, no dependencies.
 *
 * Browser:  window.HVACRecalls = { ready, onReady(cb), check(query), all(), error }
 *   check({brand, model, serial, year, month}) -> [{recall, match, certainty}]  (synchronous, [] until ready)
 *     brand  = app brand id ('goodman', 'trane', ...) or null
 *     model / serial = strings (cleaned here as well: uppercase, letters/digits only)
 *     year / month   = manufacture year / month from the serial decoder, or null
 *   match:     'model+serial' | 'model+date' | 'model' | 'brand+serial' | 'brand+date' | 'brand'
 *   certainty: 'likely' | 'possible'
 * Node:     module.exports = { matchRecalls(data, query), clean }
 */
(function (root) {
  'use strict';

  // Brand ids the app uses (decoders.json). A recall that lists one of these is only
  // shown for those brands; a recall naming only other makers is checked on model alone.
  var APP_BRANDS = ['carrier', 'icp', 'mitsubishi-electric', 'daikin', 'fujitsu', 'lg', 'samsung', 'gree', 'midea',
    'panasonic', 'toshiba', 'lennox', 'allied', 'york', 'rheem', 'nordyne', 'bosch', 'heat-controller', 'bard',
    'aosmith', 'bradford-white', 'john-wood', 'rinnai', 'navien', 'noritz', 'takagi', 'trane', 'goodman'];

  function clean(s) {
    return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  // prefix match where '?' in the pattern matches any one character
  function startsWithPat(str, pat) {
    if (pat.length > str.length) return false;
    for (var i = 0; i < pat.length; i++) {
      if (pat.charAt(i) !== '?' && pat.charAt(i) !== str.charAt(i)) return false;
    }
    return true;
  }

  function modelHit(r, model) {
    var m = r.models || {};
    var ex = m.exact || [], pre = m.prefixes || [];
    for (var i = 0; i < ex.length; i++) if (ex[i] === model) return ex[i];
    var best = null;
    for (var j = 0; j < pre.length; j++) {
      if (startsWithPat(model, pre[j]) && (!best || pre[j].length > best.length)) best = pre[j];
    }
    return best;
  }

  function rekey(s, key) {
    if (!key) return s;
    var used = {}, out = '';
    for (var i = 0; i < key.length; i++) { out += s.charAt(key[i]); used[key[i]] = 1; }
    for (var k = 0; k < s.length; k++) if (!used[k]) out += s.charAt(k);
    return out;
  }

  // true = inside, false = outside, null = cannot compare (lengths)
  function inRange(serial, rg) {
    var from = rg.from, to = rg.to, n = from.length;
    if (!n || to.length !== n || serial.length < n) return null;
    var head = serial.slice(0, n).split('');
    for (var i = 0; i < n; i++) if (from.charAt(i) === '?') head[i] = '?';
    head = head.join('');
    var h = rekey(head, rg.key), f = rekey(from, rg.key), t = rekey(to, rg.key);
    return h >= f && h <= t;
  }

  // 'in' | 'out' | 'unknown'
  function serialState(r, model, serial) {
    var ranges = r.serial && r.serial.ranges;
    if (!ranges || !ranges.length || !serial) return 'unknown';
    // ranges tied to models: use the longest model key that matches
    var bestKey = null;
    ranges.forEach(function (rg) {
      (rg.models || []).forEach(function (mk) {
        if (model && startsWithPat(model, mk) && (!bestKey || mk.length > bestKey.length)) bestKey = mk;
      });
    });
    var applicable = ranges.filter(function (rg) {
      return !rg.models || (bestKey && rg.models.indexOf(bestKey) >= 0);
    });
    if (!applicable.length) return 'unknown';
    var sawFalse = false;
    for (var i = 0; i < applicable.length; i++) {
      var v = inRange(serial, applicable[i]);
      if (v === true) return 'in';
      if (v === false) sawFalse = true;
    }
    if (sawFalse && !r.serial.incomplete) return 'out';
    return 'unknown';
  }

  function ym(str) { // 'YYYY-MM' -> months
    if (!str) return null;
    var p = String(str).split('-');
    return (+p[0]) * 12 + ((+p[1] || 1) - 1);
  }

  // 'in' | 'out' | 'unknown'
  function dateState(dates, year, month) {
    if (!dates || year == null || year === '' || isNaN(+year)) return 'unknown';
    year = +year;
    var f = ym(dates.from), t = ym(dates.to);
    if (month != null && month !== '' && +month >= 1 && +month <= 12) {
      var v = year * 12 + (+month - 1);
      if (f != null && v < f) return 'out';
      if (t != null && v > t) return 'out';
      return 'in';
    }
    var y0 = year * 12, y1 = year * 12 + 11;
    if ((f != null && y1 < f) || (t != null && y0 > t)) return 'out';
    if ((f == null || y0 >= f) && (t == null || y1 <= t)) return 'in';
    return 'unknown'; // year only partly inside the range and no month
  }

  function builtAfterNotice(r, year, month) {
    if (year == null || year === '' || isNaN(+year) || !r.date) return false;
    var ry = +r.date.slice(0, 4), rm = +r.date.slice(5, 7);
    if (month != null && month !== '' && +month >= 1 && +month <= 12) return (+year * 12 + +month) > (ry * 12 + rm);
    return +year > ry;
  }

  function matchOne(r, q) {
    var brand = q.brand ? String(q.brand).toLowerCase() : '';
    var model = clean(q.model), serial = clean(q.serial);
    var brands = r.brands || [];
    var listed = brand && brands.indexOf(brand) >= 0;
    if (r.requireBrand || r.allModels) {
      if (!listed) return null;
    } else if (brand && !listed) {
      var appListed = brands.some(function (b) { return APP_BRANDS.indexOf(b) >= 0; });
      if (appListed) return null;
    }

    var via = null;
    if (!r.allModels) {
      if (!model) return null;
      via = modelHit(r, model);
      if (!via) return null;
    }
    if (builtAfterNotice(r, q.year, q.month)) return null;

    var base = r.allModels ? 'brand' : 'model';
    var hasRanges = !!(r.serial && r.serial.ranges && r.serial.ranges.length);
    var dates = r.serial && r.serial.dates;
    var match, certainty;

    var s = hasRanges ? serialState(r, model, serial) : 'unknown';
    if (s === 'out') return null;
    if (s === 'in') {
      match = base + '+serial'; certainty = 'likely';
    } else {
      var d = dates ? dateState(dates, q.year, q.month) : 'unknown';
      if (d === 'out') return null;
      if (d === 'in') { match = base + '+date'; certainty = 'likely'; }
      else if (r.allModels && (hasRanges || dates)) return null; // brand-wide notice: needs serial or date evidence
      else if (hasRanges || dates) { match = base; certainty = 'possible'; }
      else { match = base; certainty = 'likely'; }
    }
    if (r.conditional) certainty = 'possible';
    if (via && r.conditionalModels && r.conditionalModels.some(function (c) { return startsWithPat(via, c); })) certainty = 'possible';
    return { recall: r, match: match, certainty: certainty };
  }

  function matchRecalls(data, query) {
    var list = (data && data.recalls) || [];
    var q = query || {};
    if (!clean(q.model) && !q.brand) return [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var hit = matchOne(list[i], q);
      if (hit) out.push(hit);
    }
    out.sort(function (a, b) {
      if (a.certainty !== b.certainty) return a.certainty === 'likely' ? -1 : 1;
      return a.recall.date < b.recall.date ? 1 : a.recall.date > b.recall.date ? -1 : 0;
    });
    return out;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { matchRecalls: matchRecalls, clean: clean, APP_BRANDS: APP_BRANDS };
  }

  if (typeof window === 'undefined') return;

  var data = null, waiting = [];
  var api = {
    ready: false,
    error: null,
    onReady: function (cb) {
      if (typeof cb !== 'function') return;
      if (api.ready) { try { cb(); } catch (e) { setTimeout(function () { throw e; }); } }
      else waiting.push(cb);
    },
    check: function (query) { return api.ready ? matchRecalls(data, query) : []; },
    all: function () { return data ? data.recalls.slice() : []; },
    matchRecalls: matchRecalls,
    clean: clean
  };
  root.HVACRecalls = api;

  var url = 'tools/recalls.json';
  try {
    var cs = document.currentScript;
    if (cs && cs.src) url = new URL('recalls.json', cs.src).href;
  } catch (e) { /* keep default */ }

  function finish(json) {
    data = json && json.recalls ? json : { recalls: [] };
    api.ready = true;
    var cbs = waiting; waiting = [];
    cbs.forEach(function (cb) { try { cb(); } catch (e) { setTimeout(function () { throw e; }); } });
  }

  if (typeof fetch === 'function') {
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(finish).catch(function (e) { api.error = String(e && e.message || e); finish(null); });
  } else {
    api.error = 'fetch unavailable';
    finish(null);
  }
})(typeof window !== 'undefined' ? window : this);
