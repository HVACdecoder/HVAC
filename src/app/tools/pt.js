/* PT chart & charging tool — offline.
 * Data: tools/pt-data.json, made by scripts/gen_pt.py (CoolProp; checked against published
 * Arkema, Chemours/DuPont and Daikin PT charts). Pressures in the data are psig at sea level
 * (14.696 psia); temps are °F. Blends carry bubble (liquid) and dew (vapor) columns.
 */
(function () {
  'use strict';
  var ID = 'pt-chart';
  var ATM = 14.696;           // psia, sea level
  var KPA = 6.894757293168;   // kPa per psi

  /* Fixed-orifice (piston / capillary) target superheat.
   * Source: California Energy Commission, 2022 Title 24 Reference Appendices, RA3.2.2.6.1,
   * Table RA3.2-2 "Target Superheat (Suction Line Temperature − Evaporator Saturation Temperature)"
   * (indoor return-air wet bulb 50–76 °F across, outdoor condenser-entering dry bulb 55–115 °F down).
   * This is the same industry chart Carrier/Bryant/Payne print as the "Superheat Charging Table"
   * for fixed-metering units. A dash ("-") means the target is below 5 °F: a valid superheat charge
   * check can't be done at those conditions. (Rough formula often quoted for this chart:
   * target SH ≈ (3·IWB − 80 − ODB) / 2 — we use the table itself, interpolated.)
   * One cell in the source (ODB 66, IWB 51) is blank; it lies in the dash region and is treated as "-".
   */
  var SH_WB0 = 50, SH_DB0 = 55;
  var SH_ROWS = [
    '8.8 10.1 11.5 12.8 14.2 15.6 17.1 18.5 20.0 21.5 23.1 24.6 26.2 27.8 29.4 31.0 32.4 33.8 35.1 36.4 37.7 39.0 40.2 41.5 42.7 43.9 45.0',
    '8.6 9.9 11.2 12.6 14.0 15.4 16.8 18.2 19.7 21.2 22.7 24.2 25.7 27.3 28.9 30.5 31.8 33.2 34.6 35.9 37.2 38.5 39.7 41.0 42.2 43.4 44.6',
    '8.3 9.6 11.0 12.3 13.7 15.1 16.5 17.9 19.4 20.8 22.3 23.8 25.3 26.8 28.3 29.9 31.3 32.6 34.0 35.3 36.7 38.0 39.2 40.5 41.7 43.0 44.2',
    '7.9 9.3 10.6 12.0 13.4 14.8 16.2 17.6 19.0 20.4 21.9 23.3 24.8 26.3 27.8 29.3 30.7 32.1 33.5 34.8 36.1 37.5 38.7 40.0 41.3 42.5 43.7',
    '7.5 8.9 10.2 11.6 13.0 14.4 15.8 17.2 18.6 20.0 21.4 22.9 24.3 25.7 27.2 28.7 30.1 31.5 32.9 34.3 35.6 36.9 38.3 39.5 40.8 42.1 43.3',
    '7.0 8.4 9.8 11.2 12.6 14.0 15.4 16.8 18.2 19.6 21.0 22.4 23.8 25.2 26.6 28.1 29.6 31.0 32.4 33.7 35.1 36.4 37.8 39.1 40.4 41.6 42.9',
    '6.5 7.9 9.3 10.7 12.1 13.5 14.9 16.3 17.7 19.1 20.5 21.9 23.3 24.7 26.1 27.5 29.0 30.4 31.8 33.2 34.6 35.9 37.3 38.6 39.9 41.2 42.4',
    '6.0 7.4 8.8 10.2 11.7 13.1 14.5 15.9 17.3 18.7 20.1 21.4 22.8 24.2 25.5 27.0 28.4 29.9 31.3 32.7 34.1 35.4 36.8 38.1 39.4 40.7 42.0',
    '5.3 6.8 8.3 9.7 11.1 12.6 14.0 15.4 16.8 18.2 19.6 20.9 22.3 23.6 25.0 26.4 27.8 29.3 30.7 32.2 33.6 34.9 36.3 37.7 39.0 40.3 41.6',
    '- 6.1 7.6 9.1 10.6 12.0 13.5 14.9 16.3 17.7 19.0 20.4 21.7 23.1 24.4 25.8 27.3 28.7 30.2 31.6 33.0 34.4 35.8 37.2 38.5 39.9 41.2',
    '- 5.4 7.0 8.5 10.0 11.5 12.9 14.3 15.8 17.1 18.5 19.9 21.2 22.5 23.8 25.2 26.7 28.2 29.7 31.1 32.5 33.9 35.3 36.7 38.1 39.4 40.8',
    '- - 6.3 7.8 9.3 10.8 12.3 13.8 15.2 16.6 18.0 19.3 20.7 22.0 23.2 24.6 26.1 27.6 29.1 30.6 32.0 33.4 34.9 36.3 37.6 39.0 40.4',
    '- - 5.5 7.1 8.7 10.2 11.7 13.2 14.6 16.0 17.4 18.8 20.1 21.4 22.7 24.1 25.6 27.1 28.6 30.1 31.5 33.0 34.4 35.8 37.2 38.6 39.9',
    '- - - 6.3 8.0 9.5 11.1 12.6 14.0 15.5 16.8 18.2 19.5 20.8 22.1 23.5 25.0 26.5 28.0 29.5 31.0 32.5 33.9 35.3 36.8 38.1 39.5',
    '- - - 5.5 7.2 8.8 10.4 11.9 13.4 14.8 16.3 17.6 19.0 20.3 21.5 22.9 24.4 26.0 27.5 29.0 30.5 32.0 33.4 34.9 36.3 37.7 39.1',
    '- - - - 6.4 8.1 9.7 11.2 12.7 14.2 15.7 17.0 18.4 19.7 20.9 22.3 23.9 25.4 27.0 28.5 30.0 31.5 33.0 34.4 35.9 37.3 38.7',
    '- - - - 5.6 7.3 8.9 10.5 12.1 13.6 15.0 16.4 17.8 19.1 20.3 21.7 23.3 24.9 26.4 28.0 29.5 31.0 32.5 34.0 35.4 36.9 38.3',
    '- - - - - 6.4 8.1 9.8 11.4 12.9 14.4 15.8 17.2 18.5 19.7 21.2 22.8 24.3 25.9 27.4 29.0 30.5 32.0 33.5 35.0 36.5 37.9',
    '- - - - - 5.6 7.3 9.0 10.7 12.2 13.7 15.2 16.6 17.9 19.2 20.6 22.2 23.8 25.4 26.9 28.5 30.0 31.5 33.1 34.6 36.0 37.5',
    '- - - - - - 6.5 8.2 9.9 11.5 13.1 14.5 15.9 17.3 18.6 20.0 21.6 23.2 24.8 26.4 28.0 29.5 31.1 32.6 34.1 35.6 37.1',
    '- - - - - - 5.6 7.4 9.2 10.8 12.4 13.9 15.3 16.7 18.0 19.4 21.1 22.7 24.3 25.9 27.5 29.1 30.6 32.2 33.7 35.2 36.7',
    '- - - - - - - 6.6 8.4 10.1 11.7 13.2 14.7 16.1 17.4 18.9 20.5 22.1 23.8 25.4 27.0 28.6 30.1 31.7 33.3 34.8 36.3',
    '- - - - - - - 5.7 7.5 9.3 11.0 12.5 14.0 15.4 16.8 18.3 20.0 21.6 23.2 24.9 26.5 28.1 29.7 31.3 32.8 34.4 36.0',
    '- - - - - - - - 6.7 8.5 10.2 11.8 13.4 14.8 16.2 17.7 19.4 21.1 22.7 24.4 26.0 27.6 29.2 30.8 32.4 34.0 35.6',
    '- - - - - - - - 5.9 7.7 9.5 11.1 12.7 14.2 15.6 17.1 18.8 20.5 22.2 23.8 25.5 27.1 28.8 30.4 32.0 33.6 35.2',
    '- - - - - - - - - 6.9 8.7 10.4 12.0 13.5 15.0 16.6 18.3 20.0 21.7 23.3 25.0 26.7 28.3 29.9 31.6 33.2 34.8',
    '- - - - - - - - - 6.0 7.9 9.7 11.3 12.9 14.3 16.0 17.7 19.4 21.1 22.8 24.5 26.2 27.9 29.5 31.2 32.8 34.4',
    '- - - - - - - - - 5.2 7.1 8.9 10.6 12.2 13.7 15.4 17.2 18.9 20.6 22.3 24.0 25.7 27.4 29.1 30.7 32.4 34.0',
    '- - - - - - - - - - 6.3 8.2 9.9 11.6 13.1 14.9 16.6 18.4 20.1 21.8 23.5 25.2 26.9 28.6 30.3 32.0 33.7',
    '- - - - - - - - - - 5.5 7.4 9.2 10.9 12.5 14.3 16.1 17.8 19.6 21.3 23.0 24.8 26.5 28.2 29.9 31.6 33.3',
    '- - - - - - - - - - - 6.6 8.5 10.3 11.9 13.7 15.5 17.3 19.0 20.8 22.6 24.3 26.0 27.8 29.5 31.2 32.9',
    '- - - - - - - - - - - 5.8 7.8 9.6 11.3 13.2 15.0 16.7 18.5 20.3 22.1 23.8 25.6 27.3 29.1 30.8 32.6',
    '- - - - - - - - - - - 5.0 7.0 8.9 10.6 12.6 14.4 16.2 18.0 19.8 21.6 23.4 25.1 26.9 28.7 30.4 32.2',
    '- - - - - - - - - - - - 6.3 8.2 10.0 12.0 13.9 15.7 17.5 19.3 21.1 22.9 24.7 26.5 28.3 30.1 31.8',
    '- - - - - - - - - - - - 5.5 7.5 9.4 11.5 13.3 15.1 17.0 18.8 20.6 22.4 24.3 26.1 27.9 29.7 31.5',
    '- - - - - - - - - - - - - 6.8 8.8 10.9 12.8 14.6 16.5 18.3 20.1 22.0 23.8 25.6 27.5 29.3 31.1',
    '- - - - - - - - - - - - - 6.1 8.1 10.3 12.2 14.1 15.9 17.8 19.7 21.5 23.4 25.2 27.1 28.9 30.8',
    '- - - - - - - - - - - - - 5.4 7.5 9.8 11.7 13.5 15.4 17.3 19.2 21.1 22.9 24.8 26.7 28.5 30.4',
    '- - - - - - - - - - - - - - 6.8 9.2 11.1 13.0 14.9 16.8 18.7 20.6 22.5 24.4 26.3 28.2 30.1',
    '- - - - - - - - - - - - - - 6.2 8.7 10.6 12.5 14.4 16.3 18.2 20.2 22.1 24.0 25.9 27.8 29.7',
    '- - - - - - - - - - - - - - 5.6 8.1 10.0 12.0 13.9 15.8 17.8 19.7 21.6 23.6 25.5 27.4 29.4',
    '- - - - - - - - - - - - - - - 7.5 9.5 11.4 13.4 15.3 17.3 19.2 21.2 23.2 25.1 27.1 29.0',
    '- - - - - - - - - - - - - - - 7.0 8.9 10.9 12.9 14.9 16.8 18.8 20.8 22.7 24.7 26.7 28.7',
    '- - - - - - - - - - - - - - - 6.4 8.4 10.4 12.4 14.4 16.4 18.3 20.3 22.3 24.3 26.3 28.3',
    '- - - - - - - - - - - - - - - 5.8 7.9 9.9 11.9 13.9 15.9 17.9 19.9 21.9 24.0 26.0 28.0',
    '- - - - - - - - - - - - - - - 5.3 7.3 9.3 11.4 13.4 15.4 17.5 19.5 21.5 23.6 25.6 27.7',
    '- - - - - - - - - - - - - - - - 6.8 8.8 10.9 12.9 15.0 17.0 19.1 21.1 23.2 25.3 27.3',
    '- - - - - - - - - - - - - - - - 6.2 8.3 10.4 12.4 14.5 16.6 18.6 20.7 22.8 24.9 27.0',
    '- - - - - - - - - - - - - - - - 5.7 7.8 9.9 11.9 14.0 16.1 18.2 20.3 22.4 24.5 26.7',
    '- - - - - - - - - - - - - - - - 5.2 7.2 9.3 11.5 13.6 15.7 17.8 19.9 22.1 24.2 26.3',
    '- - - - - - - - - - - - - - - - - 6.7 8.8 11.0 13.1 15.2 17.4 19.5 21.7 23.8 26.0',
    '- - - - - - - - - - - - - - - - - 6.2 8.3 10.5 12.6 14.8 17.0 19.1 21.3 23.5 25.7',
    '- - - - - - - - - - - - - - - - - 5.7 7.9 10.0 12.2 14.4 16.6 18.7 21.0 23.2 25.4',
    '- - - - - - - - - - - - - - - - - 5.2 7.4 9.5 11.7 13.9 16.1 18.4 20.6 22.8 25.1',
    '- - - - - - - - - - - - - - - - - - 6.9 9.1 11.3 13.5 15.7 18.0 20.2 22.5 24.7',
    '- - - - - - - - - - - - - - - - - - 6.4 8.6 10.8 13.1 15.3 17.6 19.9 22.1 24.4',
    '- - - - - - - - - - - - - - - - - - 5.9 8.1 10.4 12.6 14.9 17.2 19.5 21.8 24.1',
    '- - - - - - - - - - - - - - - - - - 5.4 7.6 9.9 12.2 14.5 16.8 19.1 21.5 23.8',
    '- - - - - - - - - - - - - - - - - - - 7.2 9.5 11.8 14.1 16.4 18.8 21.1 23.5',
    '- - - - - - - - - - - - - - - - - - - 6.7 9.0 11.4 13.7 16.1 18.4 20.8 23.2',
    '- - - - - - - - - - - - - - - - - - - 6.2 8.6 10.9 13.3 15.7 18.1 20.5 22.9'
  ];
  var SH_GRID = SH_ROWS.map(function (r) {
    return r.split(' ').map(function (v) { return v === '-' ? null : parseFloat(v); });
  });

  /** Target superheat for a fixed metering device.
   *  Returns {ok:true, sh} or {ok:false, reason:'range'|'low'} ('low' = chart dash, target < 5 °F). */
  function targetSuperheat(iwb, odb) {
    var wb1 = SH_WB0 + SH_GRID[0].length - 1, db1 = SH_DB0 + SH_GRID.length - 1;
    if (!(iwb >= SH_WB0 && iwb <= wb1 && odb >= SH_DB0 && odb <= db1)) return { ok: false, reason: 'range' };
    var x = iwb - SH_WB0, y = odb - SH_DB0;
    var x0 = Math.min(Math.floor(x), SH_GRID[0].length - 2), y0 = Math.min(Math.floor(y), SH_GRID.length - 2);
    var fx = x - x0, fy = y - y0;
    var c = [[SH_GRID[y0][x0], SH_GRID[y0][x0 + 1]], [SH_GRID[y0 + 1][x0], SH_GRID[y0 + 1][x0 + 1]]];
    // corners that carry no weight don't matter (exact grid points / edges)
    var w = [[(1 - fx) * (1 - fy), fx * (1 - fy)], [(1 - fx) * fy, fx * fy]];
    var s = 0;
    for (var i = 0; i < 2; i++) for (var j = 0; j < 2; j++) {
      if (w[i][j] > 1e-9) { if (c[i][j] === null) return { ok: false, reason: 'low' }; s += w[i][j] * c[i][j]; }
    }
    if (s < 5) return { ok: false, reason: 'low' };
    return { ok: true, sh: s };
  }

  // ---------- data ----------
  var dataPromise = null;
  function loadData() {
    if (!dataPromise) {
      dataPromise = fetch('tools/pt-data.json').then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
      dataPromise.catch(function () { dataPromise = null; });
    }
    return dataPromise;
  }

  // interpolate saturation temp (°F) at sea-level psig in a 1-psig column
  function tAt(col, psig) {
    if (!(psig >= 0) || psig > col.length - 1) return null;
    var i = Math.min(Math.floor(psig), col.length - 2), f = psig - i;
    return col[i] + (col[i + 1] - col[i]) * f;
  }
  // inverse: sea-level psig at a saturation temp (°F)
  function pAt(col, t) {
    if (!(t >= col[0]) || t > col[col.length - 1]) return null;
    var lo = 0, hi = col.length - 1;
    while (hi - lo > 1) { var m = (lo + hi) >> 1; if (col[m] <= t) lo = m; else hi = m; }
    return lo + (t - col[lo]) / (col[hi] - col[lo]);
  }
  // standard-atmosphere pressure (psia) at elevation (ft)
  function atmAt(ft) { return ATM * Math.pow(1 - 6.8754e-6 * ft, 5.2559); }

  function num(v) {
    if (v == null) return NaN;
    v = String(v).trim().replace(',', '.').replace(/[−–]/g, '-');
    if (v === '' || v === '-' || v === '.') return NaN;
    return /^-?\d*\.?\d*$/.test(v) ? parseFloat(v) : NaN;
  }

  var CSS = '' +
    '.ptc{display:grid;gap:14px;padding-bottom:24px}' +
    '.ptc-card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}' +
    '.ptc-card h3{margin:0 0 8px;font-size:18px}' +
    '.ptc-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}' +
    '.ptc label{display:grid;gap:4px;font-weight:700;font-size:14px;color:var(--ink);min-width:0}' +
    '.ptc label.ptc-f{grid-template-rows:1fr auto;align-items:end}' +
    '.ptc-u{font-weight:600;color:var(--mute);white-space:nowrap}' +
    '.ptc .ptc-in{display:flex;gap:6px;min-width:0}' +
    '.ptc input[type=text],.ptc select{font:inherit;font-size:17px;padding:10px;border-radius:10px;border:2px solid var(--line);background:var(--bg);color:var(--ink);min-height:48px;width:100%;min-width:0;box-sizing:border-box}' +
    '.ptc input[type=text]:focus,.ptc select:focus{outline:none;border-color:var(--blue2)}' +
    '.ptc-neg{flex:none;width:44px;min-height:48px;border-radius:10px;border:2px solid var(--line);background:var(--bg);color:var(--ink);font:inherit;font-weight:800;font-size:18px}' +
    '.ptc-seg{display:flex;gap:8px;flex-wrap:wrap}' +
    '.ptc-seg button{min-height:44px;padding:8px 14px;border-radius:999px;border:2px solid var(--line);background:var(--bg);color:var(--ink);font:inherit;font-weight:700;font-size:15px}' +
    '.ptc-seg button[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}' +
    '.ptc-meta{color:var(--mute);font-size:14px;margin:6px 0 0}' +
    '.ptc-out{margin-top:10px;display:grid;gap:8px}' +
    '.ptc-res{border-radius:10px;background:var(--bg);border:1px solid var(--line);padding:10px 12px}' +
    '.ptc-res .k{font-size:13px;font-weight:700;color:var(--mute);text-transform:uppercase;letter-spacing:.03em}' +
    '.ptc-res .v{font-size:26px;font-weight:800;color:var(--blue2);line-height:1.2;font-variant-numeric:tabular-nums}' +
    '.ptc-res .h{font-size:14px;color:var(--ink)}' +
    '.ptc-two{display:grid;grid-template-columns:1fr 1fr;gap:8px}' +
    '.ptc-hint{border-radius:10px;padding:10px 12px;font-weight:600;font-size:15px;border:2px solid var(--line);background:var(--bg)}' +
    '.ptc-hint.ok{border-color:var(--blue2)}' +
    '.ptc-hint.warn{border-color:var(--amber);color:var(--ink)}' +
    '.ptc-hint.bad{border-color:var(--red2)}' +
    '.ptc-hint b{color:var(--ink)}' +
    '.ptc-tag{display:inline-block;font-size:12px;font-weight:800;border-radius:5px;padding:1px 6px;background:var(--line);color:var(--ink);vertical-align:2px;margin-inline-start:4px}' +
    '.ptc label.ptc-check{display:flex;align-items:center;gap:10px;min-height:44px;font-weight:700}' +
    '.ptc-check input{width:24px;height:24px;accent-color:var(--blue2)}' +
    '.ptc-tbl{position:relative;max-height:320px;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--bg);overscroll-behavior:contain}' +
    '.ptc-tbl table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:15px}' +
    '.ptc-tbl th{position:sticky;top:0;background:var(--card);text-align:end;padding:8px 10px;font-size:13px;color:var(--mute);border-bottom:1px solid var(--line)}' +
    '.ptc-tbl td{text-align:end;padding:6px 10px;border-bottom:1px solid var(--line)}' +
    '.ptc-tbl th:first-child,.ptc-tbl td:first-child{text-align:start;font-weight:700}' +
    '.ptc-tbl tr.hi td{background:var(--blue2);color:var(--bg);font-weight:800}' +
    '.ptc-note{border-inline-start:4px solid var(--amber);padding:8px 12px;background:var(--card);border-radius:8px;font-size:15px}' +
    '.ptc-err{color:var(--red2);font-weight:700}';

  function injectCss() {
    if (document.getElementById(ID + '-css')) return;
    var s = document.createElement('style');
    s.id = ID + '-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function render(el, ctx) {
    injectCss();
    var esc = ctx && ctx.esc ? ctx.esc : function (s) {
      return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
    };
    var store = (ctx && ctx.store) || { get: function (k, d) { return d; }, set: function () {} };
    function sget(k, d) { try { var v = store.get(k, d); return v == null ? d : v; } catch (e) { return d; } }
    function sset(k, v) { try { store.set(k, v); } catch (e) {} }

    el.innerHTML = '<div class="ptc"><p class="ptc-meta">Loading PT data…</p></div>';
    loadData().then(function (data) { build(data); }, function (e) {
      el.innerHTML = '<div class="ptc"><p class="ptc-err">Couldn’t load the PT data (' + esc(e && e.message || 'error') + ').</p></div>';
    });

    function build(data) {
      var refs = data.refrigerants;
      var st = {
        ref: sget('pt.ref', 'R-410A'),
        units: sget('pt.units', 'us'),
        altOn: !!sget('pt.altOn', false),
        altFt: sget('pt.altFt', 0),
        scTargetF: sget('pt.scTarget', 10),
        lastSrc: null  // which field was typed in last ('lp','lt','shp','scp'), for the table highlight
      };
      if (!refs.some(function (r) { return r.id === st.ref; })) st.ref = refs[0].id;
      function R() { for (var i = 0; i < refs.length; i++) if (refs[i].id === st.ref) return refs[i]; return refs[0]; }
      var si = function () { return st.units === 'si'; };

      // ---- unit helpers (internal: °F, psig) ----
      var uT = function () { return si() ? '°C' : '°F'; };
      var uP = function () { return si() ? 'kPa(g)' : 'psig'; };
      var uD = function () { return si() ? 'K' : '°F'; };   // temperature difference
      function tIn(v) { return si() ? v * 9 / 5 + 32 : v; }
      function tOut(f) { return si() ? (f - 32) * 5 / 9 : f; }
      function dOut(df) { return si() ? df * 5 / 9 : df; }
      function dIn(v) { return si() ? v * 9 / 5 : v; }
      function pIn(v) { return si() ? v / KPA : v; }
      function pOut(p) { return si() ? p * KPA : p; }
      function fT(f) { return f == null ? '—' : tOut(f).toFixed(1) + ' ' + uT(); }
      function fD(df) { return dOut(df).toFixed(1) + ' ' + uD(); }
      function fP(p) { return p == null ? '—' : (si() ? Math.round(pOut(p)) : pOut(p).toFixed(1)) + ' ' + uP(); }

      // gauge reading here -> table (sea-level) psig and back
      function atmHere() { return st.altOn ? atmAt(+st.altFt || 0) : ATM; }
      function gaugeToTable(g) { return g + atmHere() - ATM; }
      function tableToGauge(p) { return p - (atmHere() - ATM); }

      function satAtGauge(g, which) { // which: 'dew' | 'bub' | undefined
        var r = R(), p = gaugeToTable(g);
        if (!r.blend) return tAt(r.t, p);
        return tAt(which === 'bub' ? r.bub : r.dew, p);
      }
      function rangeMsg(g) {
        var r = R(), p = gaugeToTable(g);
        if (p < 0) return 'Below the chart (it starts at 0 psig at sea level; readings in vacuum aren’t covered).';
        if (p > r.max_psig) return 'Above the chart for ' + r.label + ' (max ' + fP(tableToGauge(r.max_psig)) + ').';
        return null;
      }

      function field(id, label, unitFn, val, opts) {
        opts = opts || {};
        return '<label class="ptc-f" for="ptc-' + id + '"><span>' + esc(label) + ' <span class="ptc-u" data-u="' + unitFn + '"></span></span>' +
          '<span class="ptc-in"><input type="text" inputmode="decimal" autocomplete="off" id="ptc-' + id + '" data-f="' + id + '" value="' + esc(val == null ? '' : val) + '"' + (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '') + '>' +
          (opts.neg ? '<button type="button" class="ptc-neg" data-neg="' + id + '" aria-label="Make ' + esc(label) + ' negative or positive">±</button>' : '') +
          '</span></label>';
      }

      el.innerHTML = '<div class="ptc">' +
        '<div class="ptc-card">' +
          '<label for="ptc-ref">Refrigerant</label>' +
          '<select id="ptc-ref">' + refs.map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.label) + (r.blend ? ' (blend: bubble & dew)' : '') + '</option>'; }).join('') + '</select>' +
          '<p class="ptc-meta" id="ptc-refnote"></p>' +
          '<div class="ptc-seg" style="margin-top:10px" role="group" aria-label="Units">' +
            '<button type="button" data-units="us">°F · psig</button><button type="button" data-units="si">°C · kPa</button>' +
          '</div>' +
          '<label class="ptc-check" style="margin-top:6px"><input type="checkbox" id="ptc-alt"> Altitude correction</label>' +
          '<div id="ptc-altbox" hidden>' +
            field('altft', 'Elevation', 'elev', '', { ph: '0' }) +
            '<p class="ptc-meta" id="ptc-altnote"></p>' +
          '</div>' +
        '</div>' +

        '<div class="ptc-card"><h3>PT lookup</h3>' +
          '<div class="ptc-row">' + field('lp', 'Pressure', 'p', '') + field('lt', 'Temperature', 't', '', { neg: true }) + '</div>' +
          '<p class="ptc-meta">Type either one.</p>' +
          '<div class="ptc-out" id="ptc-lout"></div>' +
        '</div>' +

        '<div class="ptc-card"><h3>Superheat</h3>' +
          '<div class="ptc-row">' + field('shp', 'Suction pressure', 'p', '') + field('sht', 'Suction line temp', 't', '', { neg: true }) + '</div>' +
          '<div class="ptc-out" id="ptc-shout"></div>' +
        '</div>' +

        '<div class="ptc-card"><h3>Fixed-orifice target superheat</h3>' +
          '<p class="ptc-meta" style="margin:0 0 8px">For piston / cap-tube systems only. TXV and EEV systems charge by subcooling.</p>' +
          '<div class="ptc-row">' + field('iwb', 'Indoor wet bulb', 't', '') + field('odb', 'Outdoor dry bulb', 't', '') + '</div>' +
          '<div class="ptc-out" id="ptc-tsout"></div>' +
        '</div>' +

        '<div class="ptc-card"><h3>Subcooling</h3>' +
          '<div class="ptc-row">' + field('scp', 'Liquid pressure', 'p', '') + field('sct', 'Liquid line temp', 't', '', { neg: true }) + '</div>' +
          '<div class="ptc-row" style="margin-top:10px">' + field('sctg', 'Target subcooling', 'd', '') + '<span></span></div>' +
          '<p class="ptc-meta">The target is printed on the unit’s rating plate or charging label, e.g. “10 °F SC (TXV)”.</p>' +
          '<div class="ptc-out" id="ptc-scout"></div>' +
        '</div>' +

        '<div class="ptc-card"><h3 id="ptc-tbltitle">PT table</h3>' +
          '<div class="ptc-tbl" id="ptc-tbl"></div>' +
          '<p class="ptc-meta" id="ptc-tblnote"></p>' +
        '</div>' +

        '<p class="ptc-note"><b>Always follow the manufacturer’s charging procedure and chart for the unit.</b> These numbers are a field aid: check airflow, clean coils and stable conditions (15 minutes running) before adjusting charge, and verify against the charging chart on the unit.</p>' +
        '<p class="ptc-meta">PT data: computed with CoolProp (NIST-REFPROP-equivalent equations of state) and checked against published Arkema, Chemours/DuPont and Daikin PT charts. Target superheat: CEC Title 24 Reference Appendix RA3.2, Table RA3.2-2 (the industry fixed-orifice superheat chart).</p>' +
      '</div>';

      var $ = function (s) { return el.querySelector(s); };
      var inp = function (id) { return $('#ptc-' + id); };
      var val = function (id) { return num(inp(id).value); };

      function setUnitsLabels() {
        el.querySelectorAll('.ptc-u').forEach(function (s) {
          var u = s.getAttribute('data-u');
          s.textContent = '(' + (u === 'p' ? uP() : u === 't' ? uT() : u === 'd' ? uD() : (si() ? 'm' : 'ft')) + ')';
        });
        el.querySelectorAll('[data-units]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-units') === st.units)); });
      }
      function fillDefaults() {
        inp('sctg').value = +dOut(st.scTargetF).toFixed(1);
        var ft = +st.altFt || 0;
        inp('altft').value = ft ? (si() ? Math.round(ft * 0.3048) : Math.round(ft)) : '';
        $('#ptc-alt').checked = st.altOn;
        $('#ptc-altbox').hidden = !st.altOn;
      }

      function refNote() {
        var r = R();
        $('#ptc-refnote').innerHTML = esc(r.note) + (r.blend ? ' Use <b>dew</b> (vapor) for superheat and <b>bubble</b> (liquid) for subcooling.' : '');
      }
      function altNote() {
        if (!st.altOn) return;
        var a = atmHere();
        $('#ptc-altnote').textContent = 'Local air pressure ≈ ' + (si() ? (a * KPA).toFixed(1) + ' kPa' : a.toFixed(2) + ' psia') +
          '. Gauges here read about ' + (si() ? ((ATM - a) * KPA).toFixed(1) + ' kPa' : (ATM - a).toFixed(1) + ' psi') +
          ' higher than at sea level for the same refrigerant temperature; enter your gauge reading as-is and it is corrected. (Digital gauges that already compensate for altitude: leave this off.)';
      }

      function res(k, v, h) { return '<div class="ptc-res"><div class="k">' + k + '</div><div class="v">' + v + '</div>' + (h ? '<div class="h">' + h + '</div>' : '') + '</div>'; }
      function hint(cls, html) { return '<div class="ptc-hint ' + cls + '">' + html + '</div>'; }

      // ---- PT lookup ----
      var lookMode = null; // 'p' or 't'
      function doLookup() {
        var out = $('#ptc-lout'), r = R(), h = '';
        if (lookMode === 'p') {
          var g = pIn(val('lp'));
          if (isNaN(g)) { out.innerHTML = ''; return; }
          var m = rangeMsg(g);
          if (m) { out.innerHTML = hint('warn', esc(m)); return; }
          if (r.blend) {
            var d = satAtGauge(g, 'dew'), b = satAtGauge(g, 'bub');
            h = '<div class="ptc-two">' + res('Dew (vapor)', fT(d), 'Use for <b>superheat</b> (suction side)') +
              res('Bubble (liquid)', fT(b), 'Use for <b>subcooling</b> (liquid line)') + '</div>' +
              '<p class="ptc-meta">Glide at this pressure: ' + fD(d - b) + '.</p>';
          } else {
            h = res('Saturation temperature', fT(satAtGauge(g)), '');
          }
        } else if (lookMode === 't') {
          var tF = tIn(val('lt'));
          if (isNaN(tF)) { out.innerHTML = ''; return; }
          var cols = r.blend ? [['Vapor (dew) pressure', r.dew, 'Pressure where vapor at this temp starts to condense — compare with suction readings'], ['Liquid (bubble) pressure', r.bub, 'Compare with liquid-line readings']] : [['Saturation pressure', r.t, '']];
          var parts = cols.map(function (c) {
            var p = pAt(c[1], tF);
            var gauge = p == null ? null : tableToGauge(p);
            return { k: c[0], p: p, g: gauge, h: c[2] };
          });
          if (parts.every(function (x) { return x.p == null; })) {
            out.innerHTML = hint('warn', 'Outside the chart for ' + esc(r.label) + ' (' + fT(cols[0][1][0]) + ' to ' + fT(cols[0][1][cols[0][1].length - 1]) + ').');
            return;
          }
          var cells = parts.map(function (x) { return res(x.k, fP(x.g), x.h); }).join('');
          h = r.blend ? '<div class="ptc-two">' + cells + '</div>' : cells;
        } else { out.innerHTML = ''; return; }
        out.innerHTML = h;
      }

      // ---- superheat ----
      var lastSH = null;
      function doSH() {
        var out = $('#ptc-shout'), g = pIn(val('shp')), tl = tIn(val('sht'));
        lastSH = null;
        if (isNaN(g)) { out.innerHTML = ''; return; }
        var m = rangeMsg(g);
        if (m) { out.innerHTML = hint('warn', esc(m)); return; }
        var sat = satAtGauge(g, 'dew');
        var h = res(R().blend ? 'Saturation (dew)' : 'Saturation', fT(sat), R().blend ? 'Dew point is used for superheat on blends.' : '');
        if (!isNaN(tl)) {
          var sh = tl - sat;
          lastSH = sh;
          h += res('Superheat', fD(sh), 'Suction line temp − saturation temp');
          if (sh < 0) h += hint('bad', '<b>Negative superheat:</b> check the readings and clamp placement. A real negative value means liquid is reaching the compressor (floodback) — don’t keep running that way.');
          else if (sh < 3) h += hint('warn', '<b>Very low superheat:</b> risk of liquid floodback. Check indoor airflow, metering device and charge.');
        }
        out.innerHTML = h;
        doTarget();
      }

      // ---- target superheat (fixed orifice) ----
      function doTarget() {
        var out = $('#ptc-tsout'), wb = tIn(val('iwb')), db = tIn(val('odb'));
        if (isNaN(wb) || isNaN(db)) { out.innerHTML = ''; return; }
        var t = targetSuperheat(wb, db), h = '';
        if (!t.ok && t.reason === 'range') {
          out.innerHTML = hint('warn', 'The chart covers indoor wet bulb ' + fT(50) + '–' + fT(76) + ' and outdoor dry bulb ' + fT(55) + '–' + fT(115) + '. Outside that, use the manufacturer’s chart or weigh in the charge.');
          return;
        }
        if (!t.ok) {
          out.innerHTML = hint('bad', '<b>Not recommended to charge by superheat now:</b> the chart’s target is under ' + fD(5) + ' at these conditions (too hot outside for how cool it is inside). Raise the indoor load (run the heat or open windows) and retest later, or weigh in the charge per the nameplate.');
          return;
        }
        h = res('Target superheat', fD(t.sh), 'At the suction line near the outdoor unit');
        if (lastSH != null) {
          var d = lastSH - t.sh;
          var tol = 5; // Title 24 RA3.2 installer tolerance for fixed-metering superheat (±5 °F)
          var txt = 'Actual ' + fD(lastSH) + ' vs target ' + fD(t.sh) + ' (' + (d >= 0 ? '+' : '−') + fD(Math.abs(d)) + '). ';
          if (Math.abs(d) <= tol) h += hint('ok', txt + '<b>Within ±' + fD(tol) + ' of target.</b>');
          else if (d > 0) h += hint('warn', txt + '<b>Superheat high:</b> possibly undercharged — check indoor airflow and filter first, then add refrigerant slowly and let it settle.');
          else h += hint('warn', txt + '<b>Superheat low:</b> possibly overcharged — or low indoor airflow / dirty evaporator. Check airflow before removing refrigerant.');
        } else {
          h += '<p class="ptc-meta">Enter suction pressure and line temp above to compare.</p>';
        }
        out.innerHTML = h;
      }

      // ---- subcooling ----
      function doSC() {
        var out = $('#ptc-scout'), g = pIn(val('scp')), tl = tIn(val('sct'));
        var tgt = st.scTargetF;
        if (isNaN(g)) { out.innerHTML = ''; return; }
        var m = rangeMsg(g);
        if (m) { out.innerHTML = hint('warn', esc(m)); return; }
        var sat = satAtGauge(g, 'bub');
        var h = res(R().blend ? 'Saturation (bubble)' : 'Saturation', fT(sat), R().blend ? 'Bubble point is used for subcooling on blends.' : '');
        if (!isNaN(tl)) {
          var sc = sat - tl, d = sc - tgt;
          h += '<div class="ptc-two">' + res('Subcooling', fD(sc), 'Saturation − liquid line') + res('Target', fD(tgt), (d >= 0 ? '+' : '−') + fD(Math.abs(d)) + ' vs target') + '</div>';
          if (sc < 0) h += hint('bad', '<b>Negative subcooling:</b> there’s no solid liquid at the measuring point. Re-check the readings; if they’re right the system is very short of charge or the liquid is flashing.');
          else if (Math.abs(d) <= 3) h += hint('ok', '<b>On target</b> (within ±' + fD(3) + ', a typical manufacturer tolerance).');
          else if (d < 0) h += hint('warn', '<b>Below target:</b> possibly undercharged — check airflow first (filter, blower speed, coils), then add refrigerant in small amounts and let it settle 10–15 minutes.');
          else h += hint('warn', '<b>Above target:</b> possibly overcharged — or a liquid-line restriction or poor outdoor airflow (dirty condenser, fan). Rule those out before recovering refrigerant.');
        }
        out.innerHTML = h;
      }

      // ---- PT table ----
      function doTable() {
        var r = R(), box = $('#ptc-tbl');
        var stepG = si() ? 25 / KPA : 5;            // gauge steps: 5 psig or 25 kPa
        var off = atmHere() - ATM;                     // table = gauge + off
        var gMax = r.max_psig - off;
        var rows = [], hiIdx = -1, best = Infinity;
        var lastP = highlightP(), hiG = lastP == null ? null : lastP - off;
        for (var i = 0, g = 0; g <= gMax + 1e-9; i++, g = i * stepG) {
          var p = g + off;
          if (p < 0) continue;
          var a = r.blend ? tAt(r.bub, p) : tAt(r.t, p), b = r.blend ? tAt(r.dew, p) : null;
          if (hiG != null && Math.abs(g - hiG) < best && Math.abs(g - hiG) <= stepG / 2 + 1e-9) { best = Math.abs(g - hiG); hiIdx = rows.length; }
          rows.push([g, a, b]);
        }
        var fmt = function (f) { return f == null ? '—' : tOut(f).toFixed(1); };
        var head = r.blend ? '<tr><th>' + uP() + '</th><th>Bubble ' + uT() + '<br>(liquid)</th><th>Dew ' + uT() + '<br>(vapor)</th></tr>' : '<tr><th>' + uP() + '</th><th>Sat. ' + uT() + '</th></tr>';
        box.innerHTML = '<table><thead>' + head + '</thead><tbody>' + rows.map(function (x, k) {
          return '<tr' + (k === hiIdx ? ' class="hi" aria-current="true"' : '') + '><td>' + (si() ? Math.round(pOut(x[0])) : Math.round(x[0])) + '</td><td>' + fmt(x[1]) + '</td>' + (r.blend ? '<td>' + fmt(x[2]) + '</td>' : '') + '</tr>';
        }).join('') + '</tbody></table>';
        $('#ptc-tbltitle').textContent = 'PT table — ' + r.label;
        $('#ptc-tblnote').textContent = (st.altOn ? 'Gauge pressure at ' + (si() ? Math.round((+st.altFt || 0) * 0.3048) + ' m' : Math.round(+st.altFt || 0) + ' ft') + '. ' : 'Gauge pressure at sea level. ') +
          'Highlighted row: the reading you entered last. ' + r.verified + '.';
        if (hiIdx >= 0) {
          var tr = box.querySelectorAll('tbody tr')[hiIdx], th = box.querySelector('thead');
          if (tr) box.scrollTop = Math.max(0, tr.offsetTop - (th ? th.offsetHeight : 0) - box.clientHeight / 2 + tr.offsetHeight);
        }
      }

      // sea-level psig of the reading typed last (null if none / out of range)
      function highlightP() {
        var r = R(), k = st.lastSrc;
        if (!k) return null;
        var v = val(k);
        if (isNaN(v)) return null;
        if (k === 'lt') return pAt(r.blend ? r.dew : r.t, tIn(v));
        return gaugeToTable(pIn(v));
      }

      function all() { refNote(); altNote(); doLookup(); doSH(); doSC(); doTable(); }

      // ---- events (all bound on el) ----
      el.addEventListener('input', function (e) {
        var f = e.target.getAttribute && e.target.getAttribute('data-f');
        if (!f) return;
        if (f === 'lp' || f === 'lt' || f === 'shp' || f === 'sht' || f === 'scp' || f === 'sct') st.lastSrc = { sht: 'shp', sct: 'scp' }[f] || f;
        if (f === 'lp') { lookMode = 'p'; inp('lt').value = ''; doLookup(); }
        else if (f === 'lt') { lookMode = 't'; inp('lp').value = ''; doLookup(); }
        else if (f === 'shp' || f === 'sht') doSH();
        else if (f === 'iwb' || f === 'odb') { doTarget(); return; }
        else if (f === 'sctg') {
          var tv = val('sctg');
          st.scTargetF = isNaN(tv) ? 10 : dIn(tv);
          if (!isNaN(tv)) sset('pt.scTarget', +st.scTargetF.toFixed(2));
          doSC();
        }
        else if (f === 'scp' || f === 'sct') doSC();
        else if (f === 'altft') {
          var v = num(inp('altft').value);
          st.altFt = isNaN(v) ? 0 : Math.max(-1000, Math.min(15000, si() ? v / 0.3048 : v));
          sset('pt.altFt', Math.round(st.altFt));
          all(); return;
        }
        doTable();
      });
      el.addEventListener('change', function (e) {
        if (e.target.id === 'ptc-ref') { st.ref = e.target.value; sset('pt.ref', st.ref); all(); }
        else if (e.target.id === 'ptc-alt') { st.altOn = e.target.checked; sset('pt.altOn', st.altOn); $('#ptc-altbox').hidden = !st.altOn; all(); }
      });
      el.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('button');
        if (!b || !el.contains(b)) return;
        var u = b.getAttribute('data-units');
        if (u && u !== st.units) {
          // convert what's typed so readings aren't lost
          var conv = { lp: 'p', shp: 'p', scp: 'p', lt: 't', sht: 't', sct: 't', iwb: 't', odb: 't' };
          var vals = {};
          Object.keys(conv).forEach(function (k) { var v = val(k); vals[k] = isNaN(v) ? null : (conv[k] === 'p' ? pIn(v) : tIn(v)); });
          st.units = u; sset('pt.units', u);
          Object.keys(conv).forEach(function (k) {
            if (vals[k] == null) return;
            var o = conv[k] === 'p' ? pOut(vals[k]) : tOut(vals[k]);
            inp(k).value = +o.toFixed(conv[k] === 'p' && si() ? 0 : 1);
          });
          setUnitsLabels(); fillDefaults(); all(); doTarget();
          return;
        }
        var n = b.getAttribute('data-neg');
        if (n) {
          var i = inp(n), s = i.value.trim();
          i.value = s.charAt(0) === '-' ? s.slice(1) : '-' + s;
          i.dispatchEvent(new Event('input', { bubbles: true }));
          i.focus();
        }
      });

      $('#ptc-ref').value = st.ref;
      setUnitsLabels(); fillDefaults(); all();
    }
  }

  var tool = {
    id: ID,
    title: 'PT chart & charging',
    summary: 'Saturation temps, superheat, subcooling and fixed-orifice target superheat — R-410A, R-454B, R-32, R-22 and more',
    order: 10,
    render: render,
    // exposed for tests
    _targetSuperheat: targetSuperheat,
    _tAt: tAt, _pAt: pAt, _atmAt: atmAt
  };
  var list = (window.HVACTools = window.HVACTools || []);
  for (var i = list.length - 1; i >= 0; i--) if (list[i] && list[i].id === ID) list.splice(i, 1);
  list.push(tool);
})();
