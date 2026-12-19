/* Field calculators for the offline HVAC app (Tools tab).
 * Registers: cap-check (20), temp-rise (22), gas-clock (24), static (26), electrical (28), convert (30).
 * The math lives in the pure functions in `Calc` below (no DOM); they are exported for node tests
 * (scripts/test_calcs.js). Everything works offline; no network calls.
 *
 * Formula sources (well-established, see comments at each function):
 *  - Capacitive reactance Xc = 1/(2·π·f·C)  ->  C[µF] = I·10^6/(2·π·60·V) = 2652·I/V at 60 Hz.
 *  - Sensible heat of standard air: Q = 1.08 × CFM × ΔT (1.08 = 60 min/h × 0.075 lb/ft³ × 0.24 BTU/lb·°F;
 *    ASHRAE Handbook—Fundamentals, air-side sensible heat equation).
 *  - 1 W = 3.412 BTU/h (NIST); the electric-heat formula uses the traditional field value 3.413.
 *  - Gas meter clocking: ft³/h = dial ft³ × 3600 ÷ seconds per revolution; BTU/h = ft³/h × heating value
 *    (National Fuel Gas Code ANSI Z223.1/NFPA 54 Annex "checking the input"; manufacturer IOMs).
 *  - MCA/MOP: NEC Article 440 (440.33 conductor sizing: 125% of largest motor-compressor + others;
 *    440.22(A) branch-circuit protection up to 225%); UL 1995 / UL 60335-2-40 nameplate method.
 *    Standard OCPD sizes: NEC 240.6(A).
 *  - Conductor ampacity: NEC Table 310.16, copper, 75 °C column (THHN/THWN-2 at 75 °C termination).
 *  - Voltage drop: VD = 2·K·I·L/CM (1-phase), √3·K·I·L/CM (3-phase), K = 12.9 Ω·cmil/ft copper;
 *    circular mils from NEC Chapter 9 Table 8. 3% branch target from NEC 210.19(A) Informational Note.
 *  - Conversions: NIST SP 811 factors.
 */
(function () {
  'use strict';

  /* ======================= PURE MATH (exported) ======================= */
  var CAP_K60 = 2652;   // 10^6 / (2π·60) = 2652.58, field-rounded to 2652
  var SENS = 1.08;      // BTU/h per CFM per °F, standard air
  var W_BTU = 3.413;    // BTU/h per watt
  var BREAKERS = [15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600];
  // NEC Table 310.16 copper 75 °C ampacity; NEC Ch.9 Table 8 area in circular mils
  var WIRE = [
    { awg: '14', amps: 20, cm: 4110 },
    { awg: '12', amps: 25, cm: 6530 },
    { awg: '10', amps: 35, cm: 10380 },
    { awg: '8', amps: 50, cm: 16510 },
    { awg: '6', amps: 65, cm: 26240 },
    { awg: '4', amps: 85, cm: 41740 },
    { awg: '3', amps: 100, cm: 52620 },
    { awg: '2', amps: 115, cm: 66360 }
  ];
  var K_CU = 12.9;

  function ok(n) { return typeof n === 'number' && isFinite(n); }

  /** Run-capacitor microfarads from running current through the cap leg and voltage across the cap (60 Hz). */
  function capUF(amps, volts) { return amps * CAP_K60 / volts; }

  /** Compare measured µF to the rating with a ± tolerance (percent). */
  function capCheck(amps, volts, ratedUF, tolPct) {
    var uf = capUF(amps, volts), t = tolPct / 100;
    var lo = ratedUF * (1 - t), hi = ratedUF * (1 + t);
    return { uf: uf, lo: lo, hi: hi, devPct: (uf - ratedUF) / ratedUF * 100, pass: uf >= lo && uf <= hi, low: uf < lo, high: uf > hi };
  }

  /** Parse a run-cap label as printed or typed: "45+5", "45/5", "45 + 5 µF", "40+7.5 MFD 440VAC", "35".
   *  Returns { herm, fan, volts } (fan null for a single value; volts null unless a voltage was in the text),
   *  or null if it isn't a usable rating. HERM is the first (larger, compressor) number by label convention. */
  function parseCapLabel(s) {
    if (s === null || s === undefined) return null;
    var t = String(s).toLowerCase().replace(/[µμ]/g, 'u'), volts = null;
    // voltage rating(s), e.g. "370v", "440 vac", "370/440 vac" -> keep the highest
    t = t.replace(/(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?)\s*)?v(?:ac)?\b/g, function (m, a, b) {
      volts = Math.max(Number(a), b ? Number(b) : 0); return ' ';
    });
    t = t.replace(/(?:±|\+\/-)?\s*\d+(?:\.\d+)?\s*%/g, ' ');          // tolerance "±6%"
    t = t.replace(/microfarads?|mfd|uf|mf/g, ' ').replace(/\s+/g, '');
    var m = t.match(/^(\d+(?:\.\d+)?|\.\d+)(?:[+\/&](\d+(?:\.\d+)?|\.\d+)?)?$/);
    if (!m) return null;
    var h = Number(m[1]), f = m[2] !== undefined ? Number(m[2]) : null;
    if (!(h > 0 && h <= 200)) return null;
    if (f !== null && !(f > 0 && f <= 200)) return null;
    return { herm: h, fan: f, volts: volts };
  }

  /** Voltage rating text ("440", "370/440", "440 VAC") -> highest number, or null. */
  function parseVoltRating(s) {
    var n = String(s === null || s === undefined ? '' : s).match(/\d+(?:\.\d+)?/g);
    if (!n) return null;
    var v = Math.max.apply(null, n.map(Number));
    return v > 0 ? v : null;
  }

  /** One side of a cap: null until amps & volts are in; uf only (noRating) until the rating is in. */
  function capSide(s, tolPct) {
    if (!s || !(s.amps > 0 && s.volts > 0)) return null;
    if (!(s.rated > 0)) return { uf: capUF(s.amps, s.volts), noRating: true };
    return capCheck(s.amps, s.volts, s.rated, tolPct);
  }

  /** Dual run cap: check HERM (C–HERM) and FAN (C–FAN) and give one verdict for the part.
   *  status: 'ok' (both pass) | 'replace' (any side out of tolerance — it's one part, replace it) |
   *  'partial' (one side passes, other not checked) | 'incomplete'. */
  function capDual(herm, fan, tolPct) {
    var H = capSide(herm, tolPct), F = capSide(fan, tolPct);
    var sides = [['HERM', H], ['FAN', F]], bad = [], good = [];
    sides.forEach(function (p) {
      var r = p[1]; if (!r || r.noRating) return;
      if (r.pass) good.push(p[0]); else bad.push({ side: p[0], dir: r.low ? 'low' : 'high' });
    });
    var status, text;
    if (bad.length === 2) {
      status = 'replace';
      text = bad[0].dir === bad[1].dir ? 'Replace — both sides ' + bad[0].dir : 'Replace — HERM ' + bad[0].dir + ', FAN ' + bad[1].dir;
    } else if (bad.length === 1) {
      status = 'replace'; text = 'Replace — ' + bad[0].side + ' side ' + bad[0].dir;
    } else if (good.length === 2) {
      status = 'ok'; text = 'Capacitor OK';
    } else if (good.length === 1) {
      status = 'partial'; text = good[0] + ' side OK — ' + (good[0] === 'HERM' ? 'FAN' : 'HERM') + ' side not checked';
    } else {
      status = 'incomplete'; text = 'Enter rated µF, amps and volts for each side';
    }
    return { herm: H, fan: F, status: status, text: text, failed: bad };
  }

  /** Furnace airflow from temperature rise: CFM = input × AFUE ÷ (1.08 × ΔT). */
  function furnaceCFM(inputBtuh, afuePct, dT) {
    var out = inputBtuh * afuePct / 100;
    return { outputBtuh: out, cfm: out / (SENS * dT) };
  }

  /** Where ΔT sits in the furnace's rated rise range. */
  function riseStatus(dT, min, max) {
    if (ok(min) && dT < min) return 'low';
    if (ok(max) && dT > max) return 'high';
    return 'ok';
  }

  /** Electric heat airflow: CFM = V × A × 3.413 ÷ (1.08 × ΔT). */
  function elecHeatCFM(volts, amps, dT) {
    var w = volts * amps, btu = w * W_BTU;
    return { watts: w, btuh: btu, cfm: btu / (SENS * dT) };
  }

  /** Sensible capacity (BTU/h) of an airstream: 1.08 × CFM × ΔT. */
  function sensibleBtuh(cfm, dT) { return SENS * cfm * dT; }

  /** Cooling split: return − supply, and where it sits in the typical 16–22 °F band. */
  function coolSplit(retF, supF, lo, hi) {
    lo = ok(lo) ? lo : 16; hi = ok(hi) ? hi : 22;
    var d = retF - supF;
    return { dT: d, status: d < lo ? 'low' : d > hi ? 'high' : 'ok' };
  }

  /** Gas meter clocking: ft³/h and BTU/h from dial size and seconds per revolution. */
  function gasClock(dialFt3, secPerRev, heatValue, ratedBtuh) {
    var cfh = dialFt3 * 3600 / secPerRev, btuh = cfh * heatValue;
    var r = { cfh: cfh, btuh: btuh };
    if (ok(ratedBtuh) && ratedBtuh > 0) r.pct = btuh / ratedBtuh * 100;
    return r;
  }

  /** Seconds for one revolution of a dial at a given firing rate. */
  function gasSecondsPerRev(dialFt3, heatValue, ratedBtuh) { return dialFt3 * 3600 * heatValue / ratedBtuh; }

  /** Total external static = |supply| + |return| (in. w.c.); status vs the rated max. */
  function staticCheck(supply, ret, ratedMax) {
    var tesp = Math.abs(supply) + Math.abs(ret);
    var pct = tesp / ratedMax * 100;
    return { tesp: tesp, pct: pct, status: pct <= 100 ? 'ok' : pct <= 120 ? 'high' : 'veryhigh' };
  }

  function breakerDown(a) { var r = null; for (var i = 0; i < BREAKERS.length; i++) if (BREAKERS[i] <= a + 1e-9) r = BREAKERS[i]; return r; }
  function breakerUp(a) { for (var i = 0; i < BREAKERS.length; i++) if (BREAKERS[i] >= a - 1e-9) return BREAKERS[i]; return null; }

  /** MCA = 1.25 × largest motor load + sum of the rest. MOP = 2.25 × largest + rest, rounded DOWN to a
   *  standard size; if that falls below MCA, the next standard size at or above MCA is used. */
  function mcaMop(loads) {
    var L = loads.filter(function (x) { return ok(x) && x > 0; });
    if (!L.length) return null;
    var big = Math.max.apply(null, L), sum = L.reduce(function (a, b) { return a + b; }, 0), rest = sum - big;
    var mca = 1.25 * big + rest, mopRaw = 2.25 * big + rest;
    var mop = breakerDown(mopRaw);
    if (mop === null || mop < mca) mop = breakerUp(mca);
    return { largest: big, others: rest, mca: mca, mopRaw: mopRaw, mop: mop };
  }

  /** Smallest copper 75 °C conductor (14–2 AWG) whose ampacity ≥ amps; null if over 2 AWG. */
  function wireForAmps(amps) { for (var i = 0; i < WIRE.length; i++) if (WIRE[i].amps >= amps) return WIRE[i]; return null; }
  function wireByAwg(awg) { for (var i = 0; i < WIRE.length; i++) if (WIRE[i].awg === String(awg)) return WIRE[i]; return null; }

  /** Voltage drop (copper) for a one-way run length. phase = 1 or 3. */
  function voltDrop(amps, lengthFt, volts, phase, awg) {
    var w = wireByAwg(awg); if (!w) return null;
    var m = phase === 3 ? Math.sqrt(3) : 2;
    var vd = m * K_CU * amps * lengthFt / w.cm;
    return { vd: vd, pct: vd / volts * 100 };
  }

  /** Wire suggestion: smallest by ampacity, then upsized until VD ≤ maxPct (if a run is given). */
  function wireSuggest(amps, lengthFt, volts, phase, maxPct) {
    maxPct = ok(maxPct) ? maxPct : 3;
    var base = wireForAmps(amps); if (!base) return null;
    var res = { byAmpacity: base, pick: base, vdBase: null, vdPick: null };
    if (!(ok(lengthFt) && lengthFt > 0 && ok(volts) && volts > 0)) return res;
    res.vdBase = voltDrop(amps, lengthFt, volts, phase, base.awg);
    for (var i = WIRE.indexOf(base); i < WIRE.length; i++) {
      var v = voltDrop(amps, lengthFt, volts, phase, WIRE[i].awg);
      res.pick = WIRE[i]; res.vdPick = v;
      if (v.pct <= maxPct) { res.meets = true; return res; }
    }
    res.meets = false; return res;
  }

  /** Ohm's law / power: give any two of v, i, r, w (keys); returns all four. Resistive (PF = 1) only. */
  function ohms(k) {
    var v = k.v, i = k.i, r = k.r, w = k.w, has = function (x) { return ok(x); };
    if (has(v) && has(i)) { r = v / i; w = v * i; }
    else if (has(v) && has(r)) { i = v / r; w = v * i; }
    else if (has(v) && has(w)) { i = w / v; r = v / i; }
    else if (has(i) && has(r)) { v = i * r; w = v * i; }
    else if (has(i) && has(w)) { v = w / i; r = v / i; }
    else if (has(r) && has(w)) { i = Math.sqrt(w / r); v = i * r; }
    else return null;
    return { v: v, i: i, r: r, w: w };
  }

  // ---- unit conversions (NIST SP 811) ----
  var UNITS = {
    temp: { label: 'Temperature', units: { F: '°F', C: '°C' } },
    dtemp: { label: 'Temp difference (Δ)', units: { dF: 'Δ°F', dC: 'Δ°C' }, f: { dF: 1, dC: 1.8 } },
    press: { label: 'Pressure (gauge)', units: { psi: 'psig', kPa: 'kPa', bar: 'bar' }, f: { psi: 6.894757, kPa: 1, bar: 100 } },
    low: { label: 'Air pressure', units: { inwc: 'in. w.c.', Pa: 'Pa' }, f: { inwc: 249.0889, Pa: 1 } },
    cap: { label: 'Capacity', units: { btuh: 'BTU/h', kW: 'kW', ton: 'tons' }, f: { btuh: 1 / 3412.142, kW: 1, ton: 12000 / 3412.142 } },
    air: { label: 'Airflow', units: { cfm: 'CFM', Ls: 'L/s', m3h: 'm³/h' }, f: { cfm: 0.4719474, Ls: 1, m3h: 1 / 3.6 } },
    vol: { label: 'Volume', units: { gal: 'US gal', L: 'L' }, f: { gal: 3.785411784, L: 1 } }
  };
  function fToC(f) { return (f - 32) / 1.8; }
  function cToF(c) { return c * 1.8 + 32; }
  /** Convert value in `from` unit of category `cat` to every unit of that category. */
  function convertAll(cat, value, from) {
    var c = UNITS[cat], out = {};
    if (cat === 'temp') { var C = from === 'F' ? fToC(value) : value; out.C = C; out.F = cToF(C); return out; }
    var base = value * c.f[from];
    for (var u in c.units) out[u] = base / c.f[u];
    return out;
  }
  function convert(cat, value, from, to) { return convertAll(cat, value, from)[to]; }

  var Calc = {
    CAP_K60: CAP_K60, SENS: SENS, W_BTU: W_BTU, BREAKERS: BREAKERS, WIRE: WIRE, K_CU: K_CU, UNITS: UNITS,
    capUF: capUF, capCheck: capCheck, parseCapLabel: parseCapLabel, parseVoltRating: parseVoltRating, capDual: capDual,
    furnaceCFM: furnaceCFM, riseStatus: riseStatus, elecHeatCFM: elecHeatCFM,
    sensibleBtuh: sensibleBtuh, coolSplit: coolSplit, gasClock: gasClock, gasSecondsPerRev: gasSecondsPerRev,
    staticCheck: staticCheck, breakerDown: breakerDown, breakerUp: breakerUp, mcaMop: mcaMop,
    wireForAmps: wireForAmps, voltDrop: voltDrop, wireSuggest: wireSuggest, ohms: ohms,
    fToC: fToC, cToF: cToF, convertAll: convertAll, convert: convert
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Calc;
  if (typeof window === 'undefined') return;

  /* ======================= UI ======================= */
  var CSS = '' +
    '.calc{padding-bottom:24px}' +
    '.calc .cf{display:block;margin:10px 0}' +
    '.calc .cf>span:first-child{display:block;font-size:14px;font-weight:700;color:var(--mute);margin-bottom:4px}' +
    '.calc .iw{display:flex;align-items:stretch;border:2px solid var(--line);border-radius:10px;background:var(--bg);overflow:hidden}' +
    '.calc .iw:focus-within{border-color:var(--blue2)}' +
    '.calc .iw input{flex:1 1 auto;width:100%;font-size:18px;padding:8px 12px;min-height:44px;border:0;background:transparent;color:var(--ink);outline:none}' +
    '.calc .u{flex:none;padding:0 12px;display:flex;align-items:center;color:var(--mute);font-size:15px;background:var(--card);border-inline-start:1px solid var(--line);white-space:nowrap}' +
    '.calc .pm{flex:none;min-width:44px;border:0;border-inline-start:1px solid var(--line);background:var(--card);color:var(--ink);font-weight:800;font-size:18px}' +
    '.calc .g2{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}' +
    '.calc .seg{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}' +
    '.calc .seg label{position:relative;flex:1 1 auto;display:flex}' +
    '.calc .seg input{position:absolute;opacity:0;inset:0;margin:0;pointer-events:none}' +
    '.calc .seg span{flex:1;display:flex;align-items:center;justify-content:center;text-align:center;min-height:44px;padding:6px 12px;border-radius:10px;border:2px solid var(--line);background:var(--card);font-weight:700;font-size:15px;cursor:pointer;line-height:1.15}' +
    '.calc .seg input:checked+span{background:var(--blue);border-color:var(--blue);color:#fff}' +
    '.calc .seg input:focus-visible+span{outline:3px solid var(--red);outline-offset:2px}' +
    '.calc .segl{font-size:14px;font-weight:700;color:var(--mute);margin:12px 0 -4px}' +
    '.calc .res{border:2px solid var(--line);border-radius:12px;padding:12px 14px;margin:14px 0;background:var(--card)}' +
    '.calc .res.ok{border-color:var(--blue2)}.calc .res.warn{border-color:var(--amber)}.calc .res.bad{border-color:var(--red2)}' +
    '.calc .big{font-size:30px;font-weight:800;line-height:1.1;font-stretch:108%}' +
    '.calc .big small{font-size:16px;font-weight:700;color:var(--mute);margin-inline-start:4px}' +
    '.calc .pill{display:inline-block;font-size:13px;font-weight:800;border-radius:999px;padding:2px 10px;margin:6px 6px 2px 0;color:#fff;vertical-align:2px}' +
    '.calc .pill.ok{background:var(--blue)}.calc .pill.warn{background:var(--amber);color:var(--bg)}.calc .pill.bad{background:var(--red)}' +
    '.calc .kv{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin-top:8px;font-size:15px}' +
    '.calc .kv b{font-weight:700;text-align:end}.calc .kv span{color:var(--mute)}' +
    '.calc .wait{color:var(--mute)}' +
    '.calc .fx{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;color:var(--mute);margin:8px 0 0;overflow-wrap:anywhere}' +
    '.calc .note{font-size:14px;color:var(--mute);border-inline-start:3px solid var(--amber);padding:2px 0 2px 10px;margin:12px 0}' +
    '.calc .note b{color:var(--ink)}' +
    '.calc .bar{position:relative;height:10px;border-radius:6px;background:var(--line);margin:10px 0 2px;overflow:hidden}.calc .bar::after{content:"";position:absolute;left:66.67%;top:0;bottom:0;width:2px;background:var(--ink)}' +
    '.calc .bar i{display:block;height:100%;background:var(--blue2)}.calc .res.warn .bar i{background:var(--amber)}.calc .res.bad .bar i{background:var(--red2)}' +
    '.calc table{width:100%;border-collapse:collapse;font-size:15px;margin:8px 0}' +
    '.calc th,.calc td{padding:7px 6px;border-bottom:1px solid var(--line);text-align:end}' +
    '.calc th:first-child,.calc td:first-child{text-align:start}' +
    '.calc th{font-size:13px;color:var(--mute)}' +
    '.calc tr.hl td{font-weight:800;color:var(--blue2)}' +
    '.calc .btn{min-height:44px;padding:8px 14px;border-radius:10px;border:2px solid var(--blue2);background:transparent;color:var(--blue2);font-weight:700;font-size:15px}' +
    '.calc h3{font-size:18px;margin:18px 0 4px}' +
    '.calc .conv-out .cf input{font-weight:700}' +
    '.cap [hidden]{display:none!important}' +
    '.cap .capmode .seg{margin:4px 0 6px}.cap .capmode .seg span{font-size:16px;min-height:48px}' +
    '.cap .tolrow{display:flex;align-items:center;gap:10px}.cap .tolrow>span{font-size:14px;font-weight:700;color:var(--mute)}.cap .tolrow .seg{flex:1;margin:4px 0}' +
    '.cap .tolrow .seg span{padding:4px 10px}' +
    '.cap .cf{margin:6px 0}.cap .cf>span:first-child{font-size:13px;margin-bottom:2px}' +
    '.cap .capcols,.cap .capres{display:grid;grid-template-columns:1fr 1fr;gap:8px}' +
    '.cap .capside{border:2px solid var(--line);border-radius:12px;padding:6px 8px 2px;min-width:0}' +
    '.cap .caph{font-size:15px;line-height:1.2}.cap .caph i,.cap .caprh i{font-style:normal;font-size:12px;color:var(--mute);font-weight:600}' +
    '.cap .capside .u{padding:0 7px;font-size:14px}.cap .capside .iw input{padding:6px 7px;min-width:0}' +
    '.cap .capside .cf{display:flex;align-items:center;gap:6px;margin:5px 0}.cap .capside .cf>span:first-child{flex:none;width:40px;margin:0;font-size:13px}.cap .capside .iw{flex:1 1 auto;min-width:0}' +
    '.cap .capres .res{margin:8px 0 0;padding:8px 10px;min-width:0}' +
    '.cap .caprh{display:flex;justify-content:space-between;align-items:center;gap:4px;min-height:26px}.cap .caprh .pill{margin:0}' +
    '.cap .capres .big{font-size:26px}.cap .capres .kv{font-size:14px;gap:0 8px;margin-top:4px}' +
    '.cap .capw{color:var(--red2);font-weight:700;font-size:13px;margin:4px 0 0}' +
    '.cap .capv{margin:8px 0;padding:8px 12px;border-radius:10px;border:2px solid var(--line);font-weight:800;font-size:18px;min-height:44px;display:flex;align-items:center}' +
    '.cap .capv:not(.ok):not(.bad):not(.warn){font-size:15px;font-weight:600;color:var(--mute)}' +
    '.cap .capv.ok{border-color:var(--blue2);color:var(--blue2)}.cap .capv.bad{border-color:var(--red2);color:var(--red2)}.cap .capv.warn{border-color:var(--amber);color:var(--amber)}' +
    '.cap .capsum{border:2px solid var(--edge);border-radius:12px;padding:8px 10px;margin:10px 0 6px;background:var(--card);font-variant-numeric:tabular-nums}' +
    '.cap .sumh{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:15px}.cap .sumh span{color:var(--mute);font-size:13px;font-weight:600}' +
    '.cap .sumr{font-size:14px;font-weight:700;margin-top:2px}' +
    '.cap .sumt{margin:4px 0;font-size:14px;letter-spacing:-.01em}.cap .sumt th,.cap .sumt td{padding:4px 2px;white-space:nowrap}.cap .sumt th{font-size:12px}.cap .sumt td:last-child{padding-inline-end:0}.cap .sumt .pill{margin:0;font-size:11px;padding:1px 6px}' +
    '@media(max-width:380px){.cap .sumt{font-size:13px}.cap .capsum{padding:8px 7px}}' +
    '.cap .sumv{font-weight:800;font-size:16px}.cap .sumv.ok{color:var(--blue2)}.cap .sumv.bad{color:var(--red2)}' +
    '.cap .capcopy{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.cap .capcopy .wait{font-size:14px}';

  function injectCSS() {
    if (document.getElementById('calcs-css')) return;
    var s = document.createElement('style'); s.id = 'calcs-css'; s.textContent = CSS; document.head.appendChild(s);
  }
  var uidN = 0;
  function safeStore(ctx) {
    var st = ctx && ctx.store;
    return {
      get: function (k, d) { try { var v = st ? st.get(k, d) : d; return v === undefined || v === null ? d : v; } catch (e) { return d; } },
      set: function (k, v) { try { if (st) st.set(k, v); } catch (e) { } }
    };
  }
  function fmt(n, d) {
    if (!ok(n)) return '—';
    return n.toLocaleString('en-US', { maximumFractionDigits: d === undefined ? 1 : d, minimumFractionDigits: 0 });
  }
  function fmtF(n, d) { return ok(n) ? n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—'; }
  function field(k, label, unit, o) {
    o = o || {};
    return '<label class="cf"><span>' + label + '</span><span class="iw"><input data-k="' + k + '" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done"' +
      (o.val !== undefined && o.val !== '' ? ' value="' + o.val + '"' : '') + (o.ph ? ' placeholder="' + o.ph + '"' : '') +
      (o.dim ? ' data-dim="' + o.dim + '"' : '') + (o.ro ? ' readonly' : '') + '>' +
      (o.neg ? '<button type="button" class="pm" data-pm="' + k + '" aria-label="Change sign">±</button>' : '') +
      (unit !== '' && unit !== undefined ? '<span class="u" data-u="' + k + '">' + unit + '</span>' : '') + '</span></label>';
  }
  function seg(name, opts, cur, label) {
    return (label ? '<div class="segl">' + label + '</div>' : '') + '<div class="seg" role="radiogroup"' + (label ? ' aria-label="' + label + '"' : '') + '>' +
      opts.map(function (o) {
        return '<label><input type="radio" name="' + name + '" value="' + o[0] + '"' + (String(o[0]) === String(cur) ? ' checked' : '') + '><span>' + o[1] + '</span></label>';
      }).join('') + '</div>';
  }
  function pill(cls, t) { return '<span class="pill ' + cls + '">' + t + '</span>'; }
  function kv(rows) { return '<div class="kv">' + rows.map(function (r) { return '<span>' + r[0] + '</span><b>' + r[1] + '</b>'; }).join('') + '</div>'; }

  /** Common wiring: returns helpers bound to el. */
  function mount(el, ctx, html, calc) {
    injectCSS();
    var id = 'c' + (++uidN);
    el.innerHTML = '<div class="calc">' + html(id) + '</div>';
    var H = {
      id: id,
      n: function (k) {
        var i = el.querySelector('[data-k="' + k + '"]'); if (!i) return NaN;
        var v = String(i.value).trim().replace(/,/g, '').replace(/^\+/, '');
        return v === '' || v === '-' || v === '.' ? NaN : Number(v);
      },
      setv: function (k, v) { var i = el.querySelector('[data-k="' + k + '"]'); if (i) i.value = v; },
      r: function (name) { var i = el.querySelector('input[name="' + id + name + '"]:checked'); return i ? i.value : null; },
      out: function (k, h, cls) {
        var o = el.querySelector('[data-out="' + k + '"]'); if (!o) return;
        o.innerHTML = h; o.className = 'res' + (cls ? ' ' + cls : '');
      },
      q: function (s) { return el.querySelector(s); },
      qa: function (s) { return Array.prototype.slice.call(el.querySelectorAll(s)); }
    };
    function run() { try { calc(H); } catch (e) { /* keep the tool usable */ } }
    el.addEventListener('input', run);
    el.addEventListener('change', run);
    el.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-pm]');
      if (b) {
        var i = el.querySelector('[data-k="' + b.getAttribute('data-pm') + '"]');
        if (i) { var v = String(i.value).trim(); i.value = v.charAt(0) === '-' ? v.slice(1) : '-' + v; run(); }
      }
    });
    H.run = run;
    return H;
  }
  function W(t) { return '<span class="wait">' + t + '</span>'; }

  var reg = function (t) { (window.HVACTools = window.HVACTools || []).push(t); };

  /* ---------- 1. Capacitor check (single or dual run) ---------- */
  function capNum(n) { return fmt(n, n < 10 ? 2 : 1); }
  function capPct(n) { return ok(n) ? (n >= 0 ? '+' : '−') + fmt(Math.abs(n), 1) + '%' : '—'; }
  function capWhen() {
    try { return new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return new Date().toString(); }
  }
  /** One labelled result card (HERM / FAN / single). r from capCheck / capSide, or null. */
  function capCard(name, sub, r, rated, tol, vOver) {
    var head = '<div class="caprh"><span><b>' + name + '</b>' + (sub ? ' <i>' + sub + '</i>' : '') + '</span>' +
      (r && !r.noRating ? (r.pass ? pill('ok', 'PASS') : pill('bad', 'FAIL')) : '') + '</div>';
    if (!r) return { cls: '', html: head + W('Enter amps and volts.') };
    var big = '<div class="big">' + capNum(r.uf) + '<small>µF</small></div>';
    var warn = vOver ? '<p class="capw">Volts above the cap’s rating</p>' : '';
    if (r.noRating) return { cls: '', html: head + big + W('Enter the rated µF.') + warn };
    return {
      cls: r.pass ? 'ok' : 'bad',
      html: head + big + kv([['Rated', capNum(rated) + ' µF'], ['Allowed', capNum(r.lo) + '–' + capNum(r.hi)], ['Off', capPct(r.devPct)]]) +
        warn
    };
  }
  function capBadge(r) { return !r ? '—' : r.noRating ? '?' : r.pass ? pill('ok', 'PASS') : pill('bad', 'FAIL'); }

  reg({
    id: 'cap-check', title: 'Capacitor check', order: 20,
    summary: 'Single or dual run cap µF under load from amps and volts, pass/fail vs rating',
    render: function (el, ctx) {
      var S = safeStore(ctx), tol = S.get('calc-cap-tol', '6'), mode = S.get('calc-cap-mode', 'dual');
      if (mode !== 'single' && mode !== 'dual') mode = 'dual';
      var lastText = '';
      var H = mount(el, ctx, function (id) {
        return '<div class="cap">' +
          '<div class="capmode">' + seg(id + 'mode', [['single', 'Single capacitor'], ['dual', 'Dual run capacitor']], mode) + '</div>' +
          '<div class="tolrow"><span>Tolerance</span>' + seg(id + 'tol', [['6', '±6%'], ['10', '±10%']], tol) + '</div>' +
          // single
          '<div data-p="single">' +
          '<div class="g2">' + field('a', 'Cap leg amps', 'A', { ph: 'e.g. 5.2' }) + field('v', 'Volts across cap', 'V', { ph: 'e.g. 370' }) + '</div>' +
          '<div class="g2">' + field('r', 'Rated µF', 'µF', { ph: 'e.g. 45' }) + field('svr', 'Volt rating (opt.)', 'VAC', { ph: '440' }) + '</div>' +
          '<div data-out="o" class="res"></div>' +
          '</div>' +
          // dual
          '<div data-p="dual">' +
          '<div class="g2 caplab">' + field('lab', 'Label µF (HERM+FAN)', '', { ph: 'e.g. 45+5' }) + field('vr', 'Volt rating (opt.)', 'VAC', { ph: '440' }) + '</div>' +
          '<div class="capcols">' +
          '<div class="capside"><div class="caph"><b>HERM</b> <i>C–HERM</i></div>' +
          field('hr', 'Rated', 'µF') + field('ha', 'Amps', 'A') + field('hv', 'Volts', 'V') + '</div>' +
          '<div class="capside"><div class="caph"><b>FAN</b> <i>C–FAN</i></div>' +
          field('fr', 'Rated', 'µF') + field('fa', 'Amps', 'A') + field('fv', 'Volts', 'V') + '</div>' +
          '</div>' +
          '<div class="capres"><div data-out="h" class="res"></div><div data-out="f" class="res"></div></div>' +
          '<div class="capv" data-verdict></div>' +
          '</div>' +
          // summary (screenshot block)
          '<div class="capsum" data-sum aria-live="polite"></div>' +
          '<div class="capcopy"><button type="button" class="btn" data-copy>Copy summary as text</button><span class="wait" data-copied></span></div>' +
          '<p class="fx">µF = amps × 2652 ÷ volts across the cap (60 Hz; from Xc = 1 ÷ 2πfC)</p>' +
          '<p class="note" data-p="dual"><b>Dual run cap:</b> clamp the single wire on the HERM terminal and read volts C–HERM, then the wire on the FAN terminal and volts C–FAN. Each side is compared to its own rating (45+5 → HERM 45, FAN 5). If either side fails, replace the whole cap.</p>' +
          '<p class="note"><b>Safety:</b> measure under load with the unit running at steady state, meter leads only. Before handling or disconnecting the cap, turn the power off and discharge it with a bleed resistor/discharge tool — never short the terminals together. A cap inside tolerance can still be failing (bulged top, leaking oil) — replace those.</p>' +
          '</div>';
      }, function (H) {
        var m = H.r('mode') || 'dual', t = H.r('tol') || '6', T = Number(t);
        S.set('calc-cap-tol', t); S.set('calc-cap-mode', m);
        H.qa('[data-p]').forEach(function (p) { p.hidden = p.getAttribute('data-p') !== m; });
        var when = capWhen(), sum, txt;
        if (m === 'single') {
          var a = H.n('a'), v = H.n('v'), r = H.n('r'), svr = parseVoltRating(H.q('[data-k="svr"]').value);
          var sr = capSide({ amps: a, volts: v, rated: r }, T), sOver = !!(sr && svr && v > svr);
          var c1 = capCard('Capacitor', '', sr, r, t, sOver);
          if (!sr) H.out('o', W('Enter amps and volts to see the measured µF.'));
          else H.out('o', c1.html, c1.cls);
          var sv = !sr ? null : sr.noRating ? null : sr.pass ? 'ok' : 'bad';
          var sText = !sr ? 'Enter readings' : sr.noRating ? 'Enter the rated µF' : sr.pass ? 'Capacitor OK' : 'Replace — µF ' + (sr.low ? 'low' : 'high');
          sum = '<div class="sumh"><b>Run cap check</b><span>' + when + '</span></div>' +
            '<div class="sumr">Rated ' + (r > 0 ? fmt(r, 2) + ' µF' : '—') + ' · ±' + t + '%' + (svr ? ' · ' + fmt(svr, 0) + ' VAC' : '') + '</div>' +
            '<table class="sumt"><tr><th>Amps</th><th>Volts</th><th>µF</th><th>Allowed</th><th>Off</th><th></th></tr>' +
            '<tr><td>' + fmt(a, 2) + '</td><td>' + fmt(v, 0) + '</td><td><b>' + (sr ? capNum(sr.uf) : '—') + '</b></td><td>' +
            (sr && !sr.noRating ? capNum(sr.lo) + '–' + capNum(sr.hi) : '—') + '</td><td>' + (sr && !sr.noRating ? capPct(sr.devPct) : '—') + '</td><td>' + capBadge(sr) + '</td></tr></table>' +
            '<div class="sumv ' + (sv || '') + '">' + (sv === 'ok' ? '✓ ' : sv === 'bad' ? '✕ ' : '') + sText + '</div>';
          txt = 'Run capacitor check — ' + when + '\nRated ' + (r > 0 ? fmt(r, 2) + ' µF' : '—') + ' ±' + t + '%' + (svr ? ', ' + fmt(svr, 0) + ' VAC' : '') +
            '\nMeasured: ' + (sr ? capNum(sr.uf) + ' µF (' + fmt(a, 2) + ' A, ' + fmt(v, 0) + ' V)' : '—') +
            (sr && !sr.noRating ? '\nAllowed ' + capNum(sr.lo) + '–' + capNum(sr.hi) + ' µF, ' + capPct(sr.devPct) + ' — ' + (sr.pass ? 'PASS' : 'FAIL') : '') +
            '\nVerdict: ' + sText + (sOver ? '\nNote: volts across cap above its rating' : '');
        } else {
          var hs = { rated: H.n('hr'), amps: H.n('ha'), volts: H.n('hv') }, fs = { rated: H.n('fr'), amps: H.n('fa'), volts: H.n('fv') };
          var vr = parseVoltRating(H.q('[data-k="vr"]').value), d = capDual(hs, fs, T);
          var hOver = !!(d.herm && vr && hs.volts > vr), fOver = !!(d.fan && vr && fs.volts > vr);
          var ch = capCard('HERM', '', d.herm, hs.rated, t, hOver), cf = capCard('FAN', '', d.fan, fs.rated, t, fOver);
          H.out('h', ch.html, ch.cls); H.out('f', cf.html, cf.cls);
          var vc = d.status === 'ok' ? 'ok' : d.status === 'replace' ? 'bad' : d.status === 'partial' ? 'warn' : '';
          var vIcon = vc === 'ok' ? '✓ ' : vc === 'bad' ? '✕ ' : '';
          var vEl = H.q('[data-verdict]'); vEl.className = 'capv ' + vc; vEl.textContent = vIcon + d.text;
          var rating = (hs.rated > 0 ? fmt(hs.rated, 2) : '—') + '+' + (fs.rated > 0 ? fmt(fs.rated, 2) : '—') + ' µF';
          var row = function (n, s, r) {
            return '<tr><td><b>' + n + '</b></td><td>' + fmt(s.amps, 2) + '</td><td>' + fmt(s.volts, 0) + '</td><td><b>' + (r ? capNum(r.uf) : '—') + '</b></td><td>' +
              (r && !r.noRating ? capNum(r.lo) + '–' + capNum(r.hi) : '—') + '</td><td>' + (r && !r.noRating ? capPct(r.devPct) : '—') + '</td><td>' + capBadge(r) + '</td></tr>';
          };
          sum = '<div class="sumh"><b>Dual run cap check</b><span>' + when + '</span></div>' +
            '<div class="sumr">Rated ' + rating + ' · ±' + t + '%' + (vr ? ' · ' + fmt(vr, 0) + ' VAC' : '') + '</div>' +
            '<table class="sumt"><tr><th></th><th>Amps</th><th>Volts</th><th>µF</th><th>Allowed</th><th>Off</th><th></th></tr>' +
            row('HERM', hs, d.herm) + row('FAN', fs, d.fan) + '</table>' +
            ((hOver || fOver) ? '<div class="capw">Volts across ' + (hOver && fOver ? 'both sides' : hOver ? 'HERM' : 'FAN') + ' above the cap’s ' + fmt(vr, 0) + ' V rating</div>' : '') +
            '<div class="sumv ' + vc + '">' + vIcon + d.text + '</div>';
          var line = function (n, s, r) {
            return n + ': ' + (r ? capNum(r.uf) + ' µF (' + fmt(s.amps, 2) + ' A, ' + fmt(s.volts, 0) + ' V)' : 'not measured') +
              (r && !r.noRating ? ' — allowed ' + capNum(r.lo) + '–' + capNum(r.hi) + ', ' + capPct(r.devPct) + ' — ' + (r.pass ? 'PASS' : 'FAIL') : '');
          };
          txt = 'Dual run capacitor check — ' + when + '\nRated ' + rating + ' ±' + t + '%' + (vr ? ', ' + fmt(vr, 0) + ' VAC' : '') +
            '\n' + line('HERM', hs, d.herm) + '\n' + line('FAN', fs, d.fan) + '\nVerdict: ' + d.text;
        }
        H.q('[data-sum]').innerHTML = sum;
        lastText = txt;
        var cp = H.q('[data-copied]'); if (cp) cp.textContent = '';
      });
      // Label <-> HERM/FAN rated fields. Capture phase: runs before mount's recalculation.
      var lab = H.q('[data-k="lab"]');
      if (lab) { lab.setAttribute('inputmode', 'text'); lab.setAttribute('autocapitalize', 'off'); lab.setAttribute('spellcheck', 'false'); }
      el.addEventListener('input', function (e) {
        var k = e.target && e.target.getAttribute && e.target.getAttribute('data-k');
        if (k === 'lab') {
          var p = parseCapLabel(e.target.value);
          if (p) { H.setv('hr', String(p.herm)); H.setv('fr', p.fan === null ? '' : String(p.fan)); if (p.volts) H.setv('vr', String(p.volts)); }
        } else if (k === 'hr' || k === 'fr') {
          var h = H.n('hr'), f = H.n('fr');
          H.setv('lab', (h > 0 ? String(h) : '') + (f > 0 ? '+' + f : ''));
        }
      }, true);
      el.addEventListener('click', function (e) {
        if (!(e.target.closest && e.target.closest('[data-copy]'))) return;
        var cp = H.q('[data-copied]'), done = function (okk) { if (cp) cp.textContent = okk ? 'Copied' : 'Copy not available — take a screenshot'; };
        var fallback = function () {
          try {
            var ta = document.createElement('textarea'); ta.value = lastText; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
            el.appendChild(ta); ta.select(); var r = document.execCommand('copy'); el.removeChild(ta); done(r);
          } catch (x) { done(false); }
        };
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(lastText).then(function () { done(true); }, fallback);
          else fallback();
        } catch (x) { fallback(); }
      });
      H.run();
    }
  });

  /* ---------- 2. Temperature rise & airflow ---------- */
  reg({
    id: 'temp-rise', title: 'Temp rise & airflow', order: 22,
    summary: 'Furnace and electric-heat CFM from ΔT, rise-range check, cooling split',
    render: function (el, ctx) {
      var S = safeStore(ctx), mode = S.get('calc-rise-mode', 'gas'), units = S.get('calc-units', 'us');
      var tu = function () { return units === 'si' ? '°C' : '°F'; };
      var H = mount(el, ctx, function (id) {
        return seg(id + 'mode', [['gas', 'Gas furnace'], ['elec', 'Electric heat'], ['cool', 'Cooling ΔT']], mode) +
          seg(id + 'un', [['us', '°F'], ['si', '°C']], units, 'Temperature units') +
          '<div data-p="gas">' +
          '<div class="g2">' + field('in', 'Input (plate)', 'BTU/h', { ph: '80000' }) + field('af', 'Efficiency', '%', { val: '80' }) + '</div>' +
          '</div>' +
          '<div data-p="elec">' +
          '<div class="g2">' + field('ev', 'Volts at heater', 'V', { ph: '240' }) + field('ea', 'Heater amps (total)', 'A', { ph: '41.7' }) + '</div>' +
          '</div>' +
          '<div class="g2">' + field('rt', 'Return air', '<span class="tu">' + tu() + '</span>', { dim: 'temp', neg: false, ph: '' }) + field('st', 'Supply air', '<span class="tu">' + tu() + '</span>', { dim: 'temp' }) + '</div>' +
          '<div data-p="gas"><div class="g2">' + field('mn', 'Rated rise min', '<span class="tu">Δ' + tu() + '</span>', { dim: 'dtemp', ph: '35' }) + field('mx', 'Rated rise max', '<span class="tu">Δ' + tu() + '</span>', { dim: 'dtemp', ph: '65' }) + '</div></div>' +
          '<div data-p="cool">' + field('cc', 'Airflow (optional)', 'CFM', { ph: '1200' }) + '</div>' +
          '<div data-out="o" class="res"></div>' +
          '<p class="fx" data-fx></p>' +
          '<p class="note" data-note></p>';
      }, function (H) {
        var m = H.r('mode'); S.set('calc-rise-mode', m);
        H.qa('[data-p]').forEach(function (p) { p.hidden = p.getAttribute('data-p') !== m; });
        var nu = H.r('un');
        if (nu !== units) { // convert entered temps in place
          H.qa('[data-dim]').forEach(function (i) {
            var v = Number(String(i.value).replace(/,/g, '')); if (String(i.value).trim() === '' || !ok(v)) return;
            var d = i.getAttribute('data-dim');
            var nv = d === 'temp' ? (nu === 'si' ? fToC(v) : cToF(v)) : (nu === 'si' ? v / 1.8 : v * 1.8);
            i.value = String(Math.round(nv * 10) / 10);
          });
          units = nu; S.set('calc-units', units);
          H.qa('.tu').forEach(function (s) { s.textContent = (s.textContent.charAt(0) === 'Δ' ? 'Δ' : '') + tu(); });
        }
        var si = units === 'si';
        var toF = function (x) { return si ? cToF(x) : x; }, dToF = function (x) { return si ? x * 1.8 : x; }, dOut = function (xF) { return si ? xF / 1.8 : xF; };
        var rt = H.n('rt'), st = H.n('st'), fx = H.q('[data-fx]'), note = H.q('[data-note]');
        var dT = (ok(rt) && ok(st)) ? (m === 'cool' ? toF(rt) - toF(st) : toF(st) - toF(rt)) : NaN;
        var dTs = fmt(dOut(dT), 1) + ' Δ' + tu();
        if (m === 'gas') {
          fx.textContent = 'CFM = input × efficiency ÷ (1.08 × ΔT) · ΔT = supply − return';
          note.innerHTML = 'Clock the gas meter first so you know the real input. Use the furnace\'s steady-state efficiency if you know it (≈80% for an 80% furnace). Read supply temp out of the coil\'s radiant line of sight. <b>The rise must be inside the range on the furnace plate.</b>';
          var inp = H.n('in'), af = H.n('af'), mn = dToF(H.n('mn')), mx = dToF(H.n('mx'));
          if (!(ok(dT))) return H.out('o', W('Enter return and supply temperatures.'));
          if (dT <= 0) return H.out('o', W('Supply should be warmer than return in heat mode.'), 'warn');
          var rs = riseStatus(dT, mn, mx), hasR = ok(mn) || ok(mx);
          var st1 = !hasR ? '' : rs === 'ok' ? pill('ok', 'Rise in range') : rs === 'low' ? pill('warn', 'Rise below range — airflow high or input low') : pill('bad', 'Rise above range — low airflow or overfired');
          var h = '<div class="big">' + dTs + '<small>rise</small></div>' + st1;
          if (inp > 0 && af > 0) {
            var f = furnaceCFM(inp, af, dT);
            h += kv([['Airflow', fmt(f.cfm, 0) + ' CFM (' + fmt(f.cfm * 0.4719474, 0) + ' L/s)'], ['Output', fmt(f.outputBtuh, 0) + ' BTU/h'], ['Rated rise', hasR ? fmt(dOut(mn), 0) + ' – ' + fmt(dOut(mx), 0) + ' Δ' + tu() : 'enter from plate']]);
          } else h += W('<br>Enter input and efficiency for CFM.');
          return H.out('o', h, !hasR ? '' : rs === 'ok' ? 'ok' : rs === 'low' ? 'warn' : 'bad');
        }
        if (m === 'elec') {
          fx.textContent = 'CFM = volts × amps × 3.413 ÷ (1.08 × ΔT)';
          note.innerHTML = 'Clamp only the heater circuit (not the blower) with all stages on, and read volts at the heater while it runs. Let temps settle 5+ minutes. Check the air handler\'s data for minimum airflow per kW.';
          var v = H.n('ev'), a = H.n('ea');
          if (!(v > 0 && a > 0)) return H.out('o', W('Enter heater volts and amps.'));
          var e = elecHeatCFM(v, a, ok(dT) && dT > 0 ? dT : NaN);
          var h2 = kv([['Heat', fmt(e.watts / 1000, 2) + ' kW = ' + fmt(e.btuh, 0) + ' BTU/h']]);
          if (!(ok(dT) && dT > 0)) return H.out('o', h2 + W('Enter return and supply temperatures for CFM.'));
          return H.out('o', '<div class="big">' + fmt(e.cfm, 0) + '<small>CFM</small></div>' + kv([['ΔT', dTs], ['Heat', fmt(e.watts / 1000, 2) + ' kW = ' + fmt(e.btuh, 0) + ' BTU/h'], ['L/s', fmt(e.cfm * 0.4719474, 0)]]), 'ok');
        }
        // cooling
        fx.textContent = 'ΔT = return − supply · sensible BTU/h = 1.08 × CFM × ΔT';
        note.innerHTML = 'Typical split is about 16–22 °F (9–12 °C) at ~400 CFM/ton; humid air gives a lower split, dry air a higher one. <b>Charge by the manufacturer\'s method (superheat/subcooling), not by ΔT.</b>';
        if (!ok(dT)) return H.out('o', W('Enter return and supply temperatures.'));
        var c = coolSplit(dT, 0), cfm = H.n('cc');
        var st2 = c.status === 'ok' ? pill('ok', 'Typical range') : c.status === 'low' ? pill('warn', 'Low split — check airflow high, charge, humidity, metering') : pill('warn', 'High split — check low airflow, dirty filter/coil');
        H.out('o', '<div class="big">' + dTs + '<small>split</small></div>' + st2 +
          (cfm > 0 ? kv([['Sensible', fmt(sensibleBtuh(cfm, dT), 0) + ' BTU/h (' + fmt(sensibleBtuh(cfm, dT) / 12000, 2) + ' tons)']]) : ''),
          c.status === 'ok' ? 'ok' : 'warn');
      });
      H.run();
    }
  });

  /* ---------- 3. Gas meter clocking ---------- */
  reg({
    id: 'gas-clock', title: 'Gas meter clocking', order: 24,
    summary: 'Clock the meter: CFH and BTU/h input vs the rating, seconds-per-rev table',
    render: function (el, ctx) {
      var S = safeStore(ctx), dial = S.get('calc-gas-dial', '1'), fuel = S.get('calc-gas-fuel', 'ng'), mode = S.get('calc-gas-mode', 'clock'), tol = S.get('calc-gas-tol', '5');
      var hv = S.get('calc-gas-hv', fuel === 'lp' ? '2500' : '1000');
      var H = mount(el, ctx, function (id) {
        return seg(id + 'mode', [['clock', 'Clock input'], ['table', 'Seconds table']], mode) +
          seg(id + 'fuel', [['ng', 'Natural gas'], ['lp', 'Propane']], fuel, 'Fuel') +
          field('hv', 'Heating value (from the utility)', 'BTU/ft³', { val: hv }) +
          field('rt', 'Rated input (plate)', 'BTU/h', { ph: '80000' }) +
          '<div data-p="clock">' +
          seg(id + 'dial', [['0.5', '½ ft³'], ['1', '1 ft³'], ['2', '2 ft³'], ['5', '5 ft³']], dial, 'Test dial size') +
          '<div class="g2">' + field('s', 'Seconds per rev', 's', { ph: '45' }) + field('rv', 'Revolutions timed', 'rev', { val: '1' }) + '</div>' +
          seg(id + 'tol', [['2', '±2%'], ['5', '±5%'], ['10', '±10%']], tol, 'Acceptable band (use the maker\'s spec)') +
          '<div data-out="o" class="res"></div>' +
          '<p class="fx">ft³/h = dial ft³ × revs × 3600 ÷ seconds · BTU/h = ft³/h × heating value</p>' +
          '</div>' +
          '<div data-p="table"><div data-out="t" class="res"></div>' +
          '<p class="fx">seconds per rev = dial ft³ × 3600 × heating value ÷ rated BTU/h</p></div>' +
          '<p class="note">Turn every other gas appliance off (water heater, range, dryer) and time with the burner at full fire. On small dials, time 2+ revs. Get the heating value from the gas utility; high altitude and propane need the manufacturer\'s orifice/derate tables. <b>Set input by manifold pressure within the maker\'s limits — never overfire.</b></p>';
      }, function (H) {
        var m = H.r('mode'); S.set('calc-gas-mode', m);
        H.qa('[data-p]').forEach(function (p) { p.hidden = p.getAttribute('data-p') !== m; });
        var f = H.r('fuel');
        if (f !== fuel) { fuel = f; S.set('calc-gas-fuel', f); H.setv('hv', f === 'lp' ? '2500' : '1000'); }
        var hvN = H.n('hv'); if (hvN > 0) S.set('calc-gas-hv', String(hvN));
        var d = H.r('dial'); S.set('calc-gas-dial', d);
        var t = H.r('tol'); S.set('calc-gas-tol', t);
        var rated = H.n('rt');
        if (m === 'table') {
          if (!(hvN > 0)) return H.out('t', W('Enter the heating value.'));
          var dials = [0.5, 1, 2, 5], h = '';
          if (rated > 0) {
            h += '<b>At ' + fmt(rated, 0) + ' BTU/h, one revolution should take:</b><table><tr><th>Dial</th><th>Seconds / rev</th><th>2 revs</th></tr>' +
              dials.map(function (dd) { var s = gasSecondsPerRev(dd, hvN, rated); return '<tr' + (String(dd) === d ? ' class="hl"' : '') + '><td>' + (dd === 0.5 ? '½' : dd) + ' ft³</td><td>' + fmt(s, 1) + '</td><td>' + fmt(2 * s, 1) + '</td></tr>'; }).join('') + '</table>';
          } else h += W('Enter a rated input for that row; common sizes below.');
          var inputs = [40000, 60000, 80000, 100000, 120000, 140000];
          h += '<h3>Seconds per rev at ' + fmt(hvN, 0) + ' BTU/ft³</h3><table><tr><th>Input BTU/h</th><th>½ ft³</th><th>1 ft³</th><th>2 ft³</th></tr>' +
            inputs.map(function (ii) { return '<tr><td>' + fmt(ii, 0) + '</td>' + [0.5, 1, 2].map(function (dd) { return '<td>' + fmt(gasSecondsPerRev(dd, hvN, ii), 1) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
          return H.out('t', h);
        }
        var s = H.n('s'), rv = H.n('rv'); if (!(rv > 0)) rv = 1;
        if (!(s > 0 && hvN > 0)) return H.out('o', W('Enter the seconds you timed.'));
        var g = gasClock(Number(d) * rv, s, hvN, rated);
        var h2 = '<div class="big">' + fmt(g.btuh, 0) + '<small>BTU/h input</small></div>';
        var cls = '';
        if (ok(g.pct)) {
          var dev = g.pct - 100, within = Math.abs(dev) <= Number(t);
          cls = within ? 'ok' : dev > 0 ? 'bad' : 'warn';
          h2 += within ? pill('ok', fmt(g.pct, 1) + '% of rating — within ±' + t + '%') : dev > 0 ? pill('bad', fmt(g.pct, 1) + '% — OVERFIRED') : pill('warn', fmt(g.pct, 1) + '% — underfired');
          h2 += kv([['Gas flow', fmt(g.cfh, 1) + ' ft³/h'], ['Rated', fmt(rated, 0) + ' BTU/h'], ['Target time', fmt(gasSecondsPerRev(Number(d) * rv, hvN, rated), 1) + ' s for ' + fmt(rv, 0) + ' rev']]);
        } else h2 += kv([['Gas flow', fmt(g.cfh, 1) + ' ft³/h']]) + W('Enter the rated input to compare.');
        H.out('o', h2, cls);
      });
      H.run();
    }
  });

  /* ---------- 4. Static pressure ---------- */
  reg({
    id: 'static', title: 'Static pressure', order: 26,
    summary: 'Total external static vs rated max, filter/coil drops, CFM per ton',
    render: function (el, ctx) {
      var S = safeStore(ctx), units = S.get('calc-sp-units', 'us');
      var su = function () { return units === 'si' ? 'Pa' : 'in. w.c.'; };
      var ratedDef = units === 'si' ? '125' : '0.5';
      var H = mount(el, ctx, function (id) {
        return seg(id + 'un', [['us', 'in. w.c.'], ['si', 'Pa']], units, 'Units') +
          '<div class="g2">' + field('s', 'Supply static (+)', '<span class="su">' + su() + '</span>', { dim: 'sp', ph: units === 'si' ? '75' : '0.30' }) +
          field('r', 'Return static (−)', '<span class="su">' + su() + '</span>', { dim: 'sp', ph: units === 'si' ? '-62' : '-0.25' }) + '</div>' +
          field('m', 'Rated max external static (plate)', '<span class="su">' + su() + '</span>', { dim: 'sp', val: S.get('calc-sp-rated-' + units, ratedDef) }) +
          '<div data-out="o" class="res"></div>' +
          '<p class="fx">TESP = |supply| + |return| (at the blower cabinet; bar mark = rated max)</p>' +
          '<h3>Optional: component drops</h3>' +
          '<div class="g2">' + field('fd', 'Filter drop', '<span class="su">' + su() + '</span>', { dim: 'sp' }) + field('cd', 'Coil drop', '<span class="su">' + su() + '</span>', { dim: 'sp' }) + '</div>' +
          '<div data-out="d" class="res"></div>' +
          '<h3>Optional: blower table</h3><p class="fx">Read CFM off the maker\'s blower table at this TESP and speed tap.</p>' +
          '<div class="g2">' + field('cfm', 'Blower-table CFM', 'CFM') + field('tn', 'System size', 'tons') + '</div>' +
          '<div data-out="b" class="res"></div>' +
          '<p class="note">Supply is usually positive and return negative; the tool adds their sizes. If the filter or coil sits outside the cabinet, its drop is part of the external static. Read the blower table at the actual speed tap/setting. <b>Plate and the maker\'s blower data govern.</b></p>';
      }, function (H) {
        var nu = H.r('un');
        if (nu !== units) {
          H.qa('[data-dim="sp"]').forEach(function (i) {
            var v = Number(String(i.value).replace(/,/g, '')); if (String(i.value).trim() === '' || !ok(v)) return;
            var nv = nu === 'si' ? v * 249.0889 : v / 249.0889;
            i.value = String(nu === 'si' ? Math.round(nv) : Math.round(nv * 100) / 100);
          });
          units = nu; S.set('calc-sp-units', units);
          H.qa('.su').forEach(function (s) { s.textContent = su(); });
        }
        var si = units === 'si', toIn = function (x) { return si ? x / 249.0889 : x; }, show = function (xIn) { return si ? fmt(xIn * 249.0889, 0) + ' Pa' : fmtF(xIn, 2) + ' in. w.c.'; };
        var sp = H.n('s'), rp = H.n('r'), mx = H.n('m');
        if (mx > 0) S.set('calc-sp-rated-' + units, String(mx));
        if (!(ok(sp) && ok(rp))) H.out('o', W('Enter supply and return static.'));
        else if (!(mx > 0)) H.out('o', W('Enter the rated max (often 0.5 in. w.c. / 125 Pa).'));
        else {
          var c = staticCheck(toIn(sp), toIn(rp), toIn(mx));
          var cls = c.status === 'ok' ? 'ok' : c.status === 'high' ? 'warn' : 'bad';
          var lab = c.status === 'ok' ? 'Within rated max' : c.status === 'high' ? 'Over rated max' : 'Well over rated max — airflow likely low';
          H.out('o', '<div class="big">' + show(c.tesp) + '<small>TESP</small></div>' + pill(cls, lab) +
            '<div class="bar" role="img" aria-label="' + fmt(c.pct, 0) + '% of rated"><i style="width:' + Math.min(100, c.pct / 1.5) + '%"></i></div>' +
            kv([['% of rated', fmt(c.pct, 0) + '%'], ['Rated max', show(toIn(mx))], ['Supply / return', show(Math.abs(toIn(sp))) + ' / ' + show(Math.abs(toIn(rp)))]]), cls);
          H.tesp = c.tesp;
        }
        var fd = H.n('fd'), cd = H.n('cd');
        if (!(ok(fd) || ok(cd))) H.out('d', W('Enter filter and/or coil drop to see their share.'));
        else {
          var rows = [], tot = (ok(sp) && ok(rp)) ? Math.abs(toIn(sp)) + Math.abs(toIn(rp)) : NaN;
          if (ok(fd)) rows.push(['Filter', show(Math.abs(toIn(fd))) + (ok(tot) && tot > 0 ? ' (' + fmt(Math.abs(toIn(fd)) / tot * 100, 0) + '% of TESP)' : '')]);
          if (ok(cd)) rows.push(['Coil', show(Math.abs(toIn(cd))) + (ok(tot) && tot > 0 ? ' (' + fmt(Math.abs(toIn(cd)) / tot * 100, 0) + '% of TESP)' : '')]);
          if (ok(tot)) rows.push(['Ducts & rest', show(Math.max(0, tot - (ok(fd) ? Math.abs(toIn(fd)) : 0) - (ok(cd) ? Math.abs(toIn(cd)) : 0)))]);
          H.out('d', kv(rows) + '<p class="fx">Compare the filter drop with the filter maker\'s rated resistance at this airflow.</p>');
        }
        var cfm = H.n('cfm'), tn = H.n('tn');
        if (!(cfm > 0)) H.out('b', W('Enter the CFM read from the blower table.'));
        else if (!(tn > 0)) H.out('b', kv([['Airflow', fmt(cfm, 0) + ' CFM']]) + W('Add tons for CFM per ton.'));
        else {
          var cpt = cfm / tn, bc = cpt >= 350 && cpt <= 450 ? 'ok' : 'warn';
          H.out('b', '<div class="big">' + fmt(cpt, 0) + '<small>CFM/ton</small></div>' + pill(bc, bc === 'ok' ? 'Typical 350–450' : (cpt < 350 ? 'Below' : 'Above') + ' typical 350–450') +
            kv([['Airflow', fmt(cfm, 0) + ' CFM']]), bc);
        }
      });
      H.run();
    }
  });

  /* ---------- 5. Electrical ---------- */
  reg({
    id: 'electrical', title: 'Electrical', order: 28,
    summary: 'MCA/MOP check, wire size & voltage drop guide, Ohm\'s law',
    render: function (el, ctx) {
      var S = safeStore(ctx), mode = S.get('calc-el-mode', 'mca'), ph = S.get('calc-el-ph', '1');
      var last = []; // Ohm's law: most recently edited fields
      var H = mount(el, ctx, function (id) {
        return seg(id + 'mode', [['mca', 'MCA / MOP'], ['wire', 'Wire & V-drop'], ['ohm', 'Ohm\'s law']], mode) +
          '<div data-p="mca">' +
          '<div class="g2">' + field('c', 'Compressor RLA', 'A', { ph: '16.0' }) + field('f', 'Fan motor FLA', 'A', { ph: '1.2' }) + '</div>' +
          '<div class="g2">' + field('o1', 'Other load (optional)', 'A') + field('o2', 'Other load (optional)', 'A') + '</div>' +
          '<div data-out="m" class="res"></div>' +
          '<p class="fx">MCA = 1.25 × largest motor + all others · MOP = 2.25 × largest + others, rounded down to a standard breaker (NEC 440.33 / 440.22, 240.6)</p>' +
          '<p class="note"><b>The nameplate MCA and MAX FUSE/BREAKER govern.</b> Use this to sanity-check a plate or a replacement, not to override it. HACR breaker or time-delay fuse as the plate says.</p>' +
          '</div>' +
          '<div data-p="wire">' +
          '<div class="g2">' + field('wa', 'Circuit amps (MCA)', 'A', { ph: '21.2' }) + field('wl', 'One-way length', 'ft', { ph: '60' }) + '</div>' +
          field('wv', 'Supply voltage', 'V', { val: '240' }) +
          seg(id + 'ph', [['1', 'Single phase'], ['3', 'Three phase']], ph) +
          '<button type="button" class="btn" data-usemca>Use MCA from MCA/MOP</button>' +
          '<div data-out="w" class="res"></div>' +
          '<p class="fx">Ampacity: NEC 310.16 copper 75 °C. · VD = 2 (1φ) or 1.732 (3φ) × 12.9 × A × ft ÷ circular mils; aim ≤ 3%</p>' +
          '<p class="note"><b>Guide only — not a code determination.</b> Check terminal temperature ratings (60 °C terminals need the 60 °C column), ambient/rooftop temperature and bundling derates, conduit fill, and your local code. Breaker size comes from the plate MOP.</p>' +
          '</div>' +
          '<div data-p="ohm">' +
          '<div class="g2">' + field('ov', 'Volts', 'V') + field('oi', 'Amps', 'A') + '</div>' +
          '<div class="g2">' + field('or', 'Resistance', 'Ω') + field('ow', 'Watts', 'W') + '</div>' +
          '<div data-out="h" class="res"></div>' +
          '<p class="fx">V = I × R · W = V × I · (enter any two; the last two you typed are used)</p>' +
          '<p class="note">For resistive loads (heat strips, crankcase heaters). Motors have a power factor, so W ≠ V × A for them. Measure resistance with power off.</p>' +
          '</div>';
      }, function (H) {
        var m = H.r('mode'); S.set('calc-el-mode', m);
        H.qa('[data-p]').forEach(function (p) { p.hidden = p.getAttribute('data-p') !== m; });
        // MCA/MOP
        var mm = mcaMop([H.n('c'), H.n('f'), H.n('o1'), H.n('o2')]);
        H.mca = mm ? mm.mca : NaN;
        if (!mm) H.out('m', W('Enter the compressor RLA and fan FLA from the plate.'));
        else H.out('m', '<div class="big">' + fmt(mm.mca, 1) + '<small>A MCA</small></div>' +
          kv([['Largest motor', fmt(mm.largest, 1) + ' A × 1.25 = ' + fmt(1.25 * mm.largest, 2)], ['Other loads', fmt(mm.others, 1) + ' A'], ['MOP calc', fmt(mm.mopRaw, 1) + ' A'], ['Max breaker/fuse', mm.mop ? mm.mop + ' A (HACR / time-delay)' : 'over 600 A']]), 'ok');
        // wire
        var p = H.r('ph'); S.set('calc-el-ph', p);
        var wa = H.n('wa'), wl = H.n('wl'), wv = H.n('wv');
        if (!(wa > 0)) H.out('w', W('Enter the circuit amps (use the MCA).'));
        else {
          var ws = wireSuggest(wa, wl, wv, Number(p), 3);
          if (!ws) H.out('w', W('Over 115 A — beyond this 14–2 AWG guide.'), 'warn');
          else {
            var h = '<div class="big">' + ws.pick.awg + ' AWG<small>Cu THHN, 75 °C</small></div>';
            var rows = [['By ampacity', ws.byAmpacity.awg + ' AWG (' + ws.byAmpacity.amps + ' A)']];
            if (ws.vdBase) {
              rows.push(['V-drop at ' + ws.byAmpacity.awg + ' AWG', fmt(ws.vdBase.vd, 2) + ' V = ' + fmt(ws.vdBase.pct, 2) + '%']);
              if (ws.pick !== ws.byAmpacity) rows.push(['V-drop at ' + ws.pick.awg + ' AWG', fmt(ws.vdPick.vd, 2) + ' V = ' + fmt(ws.vdPick.pct, 2) + '%']);
              h += ws.meets ? (ws.pick === ws.byAmpacity ? pill('ok', 'Drop ≤ 3%') : pill('warn', 'Upsized for voltage drop')) : pill('bad', 'Still over 3% at 2 AWG');
            } else h += W('Add length and voltage for a voltage-drop check.<br>');
            H.out('w', h + kv(rows), !ws.vdBase ? '' : ws.meets ? (ws.pick === ws.byAmpacity ? 'ok' : 'warn') : 'bad');
          }
        }
        // ohm
        var keys = ['ov', 'oi', 'or', 'ow'];
        var ae = document.activeElement, ak = ae && el.contains(ae) ? ae.getAttribute('data-k') : null;
        if (ak && keys.indexOf(ak) >= 0) { last = last.filter(function (k) { return k !== ak; }); if (ok(H.n(ak))) last.push(ak); }
        last = last.filter(function (k) { return ok(H.n(k)); });
        keys.forEach(function (k) { if (ok(H.n(k)) && last.indexOf(k) < 0) last.unshift(k); });
        var use = last.slice(-2);
        if (use.length < 2) H.out('h', W('Enter any two values.'));
        else {
          var arg = {}; use.forEach(function (k) { arg[{ ov: 'v', oi: 'i', or: 'r', ow: 'w' }[k]] = H.n(k); });
          var o = ohms(arg);
          if (!o || !ok(o.v) || !ok(o.i) || !ok(o.r) || !ok(o.w)) H.out('h', W('Those values can\'t be combined (check for zero).'), 'warn');
          else H.out('h', kv([['Volts', fmt(o.v, 2) + ' V'], ['Amps', fmt(o.i, 2) + ' A'], ['Resistance', fmt(o.r, 2) + ' Ω'], ['Watts', fmt(o.w, 0) + ' W (' + fmt(o.w * W_BTU, 0) + ' BTU/h)']]) +
            '<p class="fx">Using ' + use.map(function (k) { return { ov: 'volts', oi: 'amps', or: 'ohms', ow: 'watts' }[k]; }).join(' + ') + '</p>', 'ok');
        }
      });
      el.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('[data-usemca]') && ok(H.mca)) { H.setv('wa', String(Math.round(H.mca * 10) / 10)); H.run(); }
      });
      H.run();
    }
  });

  /* ---------- 6. Unit conversions ---------- */
  reg({
    id: 'convert', title: 'Unit conversions', order: 30,
    summary: '°F/°C, psig/kPa/bar, in. w.c./Pa, BTU/h/kW/tons, CFM/L/s, gal/L',
    render: function (el, ctx) {
      var S = safeStore(ctx), cat = S.get('calc-conv-cat', 'temp');
      if (!UNITS[cat]) cat = 'temp';
      var dec = { F: 1, C: 1, dF: 1, dC: 1, psi: 1, kPa: 1, bar: 3, inwc: 3, Pa: 1, btuh: 0, kW: 3, ton: 3, cfm: 0, Ls: 1, m3h: 0, gal: 2, L: 2 };
      var H = mount(el, ctx, function (id) {
        return seg(id + 'cat', Object.keys(UNITS).map(function (k) { return [k, UNITS[k].label]; }), cat) +
          '<div data-fields></div>' +
          '<p class="fx" data-fx></p>' +
          '<p class="note">Type in any box; the others update. Pressures stay gauge (psia = psig + 14.7). 1 ton = 12,000 BTU/h.</p>';
      }, function (H) { });
      var fx = {
        temp: '°C = (°F − 32) ÷ 1.8 · °F = °C × 1.8 + 32',
        dtemp: 'Δ°F = Δ°C × 1.8 (no 32 offset for differences)',
        press: '1 psi = 6.8948 kPa · 1 bar = 100 kPa = 14.504 psi',
        low: '1 in. w.c. = 249.09 Pa',
        cap: '1 kW = 3,412 BTU/h · 1 ton = 12,000 BTU/h = 3.517 kW',
        air: '1 CFM = 0.4719 L/s = 1.699 m³/h',
        vol: '1 US gal = 3.7854 L'
      };
      function draw() {
        var u = UNITS[cat].units;
        H.q('[data-fields]').innerHTML = Object.keys(u).map(function (k) {
          return field('u_' + k, u[k], u[k], { neg: cat === 'temp' || cat === 'dtemp' });
        }).join('');
        H.q('[data-fx]').textContent = fx[cat];
        var first = Object.keys(u)[0], dflt = { temp: '70', dtemp: '20', press: '118', low: '0.5', cap: '36000', air: '400', vol: '1' }[cat];
        H.setv('u_' + first, dflt); update(first);
      }
      function update(from) {
        var v = H.n('u_' + from);
        Object.keys(UNITS[cat].units).forEach(function (k) {
          if (k === from) return;
          H.setv('u_' + k, ok(v) ? String(Math.round(convert(cat, v, from, k) * Math.pow(10, dec[k])) / Math.pow(10, dec[k])) : '');
        });
      }
      el.addEventListener('input', function (e) {
        var k = e.target.getAttribute && e.target.getAttribute('data-k');
        if (k && k.indexOf('u_') === 0) update(k.slice(2));
      });
      el.addEventListener('click', function (e) { // ± button already toggled the sign; propagate
        var b = e.target.closest && e.target.closest('[data-pm]');
        if (b) update(b.getAttribute('data-pm').slice(2));
      });
      el.addEventListener('change', function (e) {
        if (e.target.name === H.id + 'cat') { cat = e.target.value; S.set('calc-conv-cat', cat); draw(); }
      });
      draw();
    }
  });
})();
