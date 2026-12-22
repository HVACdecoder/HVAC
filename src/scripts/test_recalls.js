// Tests for app/tools/recalls.json + app/tools/recalls.js.  Usage: node scripts/test_recalls.js
// Cases are built from model/serial data printed in the CPSC / Health Canada notices (serials made up to fall in or out of range).
// app/tools/recalls.json is generated from data/recalls.json by scripts/merge.py.
const fs = require('fs'), path = require('path'), vm = require('vm');
const toolsDir = path.join(__dirname, '..', 'app', 'tools');
const R = require(path.join(toolsDir, 'recalls.js'));
const data = JSON.parse(fs.readFileSync(path.join(toolsDir, 'recalls.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL ' + msg); } };

// ---------- data checks
const ids = new Set();
for (const r of data.recalls) {
  const where = r.id || JSON.stringify(r).slice(0, 60);
  ok(/^(cpsc-\d{2}-\d{3}|hc-\d+)$/.test(r.id), `${where}: id format`);
  ok(!ids.has(r.id), `${where}: duplicate id`); ids.add(r.id);
  ok(/^\d{4}-\d{2}-\d{2}$/.test(r.date), `${where}: date`);
  ok(r.source === 'CPSC' ? /^https:\/\/(www\.)?cpsc\.gov\/Recalls\//i.test(r.url) : /^https:\/\/recalls-rappels\.canada\.ca\//.test(r.url), `${where}: url`);
  ok(['CPSC', 'Health Canada', 'manufacturer'].includes(r.source) && r.agency === r.source, `${where}: source`);
  ok(['US', 'CA', 'both'].includes(r.country) && (r.country !== 'both' || /canada\.ca/.test(r.urlCA)), `${where}: country`);
  ok(typeof r.contact === 'string' && r.contact.length > 3, `${where}: contact`);
  if (r.modelPattern) ok((() => { try { new RegExp(r.modelPattern); return true; } catch (e) { return false; } })(), `${where}: modelPattern`);
  for (const k of ['title', 'hazard', 'remedy', 'product']) ok(typeof r[k] === 'string' && r[k].length > 3, `${where}: ${k}`);
  ok(Array.isArray(r.brands) && r.brands.every(b => /^[a-z0-9-]+$/.test(b)), `${where}: brands slugs`);
  ok(Array.isArray(r.brandNames) && r.brandNames.length > 0, `${where}: brandNames`);
  const m = r.models || {};
  for (const p of [...(m.prefixes || []), ...(m.exact || [])]) ok(/^[A-Z0-9?]+$/.test(p), `${where}: model "${p}" not cleaned`);
  ok(r.allModels || r.manual || r.modelPattern || (m.prefixes || []).length + (m.exact || []).length > 0, `${where}: no models and not allModels`);
  for (const p of [...(m.prefixes || []), ...(m.exact || [])]) if (!r.brands.length && !r.allModels) ok(!(p.replace(/\?/g, '').length < 4 || /^\d{1,5}$/.test(p)), `${where}: generic model "${p}" with no brand gate`);
  if (!r.brands.length) ok(!r.requireBrand, `${where}: requireBrand with no brands can never match`);
  ok(r.serial && 'ranges' in r.serial && 'dates' in r.serial, `${where}: serial object`);
  for (const rg of (r.serial.ranges || [])) {
    ok(/^[A-Z0-9?]+$/.test(rg.from) && /^[A-Z0-9?]+$/.test(rg.to), `${where}: range chars ${rg.from}-${rg.to}`);
    ok(rg.from.length === rg.to.length, `${where}: range length ${rg.from}-${rg.to}`);
    const key = s => rg.key ? rg.key.map(i => s[i]).join('') + [...s].filter((_, i) => !rg.key.includes(i)).join('') : s;
    ok(key(rg.from) <= key(rg.to), `${where}: range order ${rg.from}-${rg.to}`);
  }
  const d = r.serial.dates;
  if (d) {
    ok((!d.from || /^\d{4}-\d{2}$/.test(d.from)) && (!d.to || /^\d{4}-\d{2}$/.test(d.to)), `${where}: dates format`);
    ok(!d.from || !d.to || d.from <= d.to, `${where}: dates order`);
  }
}

// ---------- matcher cases
const check = q => R.matchRecalls(data, q);
function expect(q, id, match, certainty, label) {
  const hit = check(q).find(h => h.recall.id === id);
  const tag = label || `${id} ${JSON.stringify(q)}`;
  if (!match) { ok(!hit, `${tag}: expected no match, got ${hit && hit.match + '/' + hit.certainty}`); return; }
  ok(hit, `${tag}: expected ${match}/${certainty}, got none`);
  if (hit) ok(hit.match === match && hit.certainty === certainty, `${tag}: expected ${match}/${certainty}, got ${hit.match}/${hit.certainty}`);
}

// Goodman AWUF/ACNF air handlers 2017 (17-103): serials beginning 1511, 1512, 1601-1610
expect({ brand: 'goodman', model: 'AWUF310816A', serial: '1601123456' }, 'cpsc-17-103', 'model+serial', 'likely');
expect({ brand: 'goodman', model: 'AWUF-37-16-1-6', serial: '1511987654' }, 'cpsc-17-103', 'model+serial', 'likely', 'AWUF dashes cleaned');
expect({ brand: 'goodman', model: 'ACNF486116', serial: '1610000001' }, 'cpsc-17-103', 'model+serial', 'likely');
expect({ brand: 'goodman', model: 'AWUF310816A', serial: '1611123456' }, 'cpsc-17-103', null);
expect({ brand: 'goodman', model: 'AWUF310816A', serial: '1504123456' }, 'cpsc-17-103', null);
expect({ brand: 'goodman', model: 'AWUF310816A', serial: '' }, 'cpsc-17-103', 'model', 'possible');
expect({ brand: 'goodman', model: 'AWUF310816A', year: 2016, month: 3 }, 'cpsc-17-103', 'model', 'possible', 'AWUF no serial, date only');
expect({ brand: 'trane', model: 'AWUF310816A', serial: '1601123456' }, 'cpsc-17-103', null, null, 'brand gate');
expect({ brand: null, model: 'AWUF310816A', serial: '1601123456' }, 'cpsc-17-103', 'model+serial', 'likely', 'no brand given');
// Goodman furnaces 2017 (17-145)
expect({ brand: 'goodman', model: 'GME80805BN', serial: '1610123456' }, 'cpsc-17-145', 'model+serial', 'likely');
expect({ brand: 'daikin', model: 'DM80HE0603BN', serial: '1612000000' }, 'cpsc-17-145', 'model+serial', 'likely');
expect({ brand: 'goodman', model: 'GME80805BN', serial: '1701123456' }, 'cpsc-17-145', null);
// Goodman PTAC 5 kW (08-602): PTxxx3x50xx with '?' pattern
expect({ brand: 'goodman', model: 'PTH153A50AXXX', serial: '0801000000' }, 'cpsc-08-602', 'model+serial', 'likely');
expect({ brand: 'goodman', model: 'PTH153A35AXXX', serial: '0801000000' }, 'cpsc-08-602', null, null, '3.5 kW is not 5 kW');
// Navien NPE propane conversion (19-057)
expect({ brand: 'navien', model: 'NPE-180A', serial: '7410A18815000123' }, 'cpsc-19-057', 'model+serial', 'possible');
expect({ brand: 'navien', model: 'NPE180A', serial: '7410B18709000001' }, 'cpsc-19-057', 'model+serial', 'possible', 'first day');
expect({ brand: 'navien', model: 'NPE180A', serial: '7410B18X14000001' }, 'cpsc-19-057', 'model+serial', 'possible', 'last day (X=Oct)');
expect({ brand: 'navien', model: 'NPE180A', serial: '7410B18X15000001' }, 'cpsc-19-057', null, null, 'day after window');
expect({ brand: 'navien', model: 'NPE180A', serial: '7410B18708000001' }, 'cpsc-19-057', null, null, 'day before window');
expect({ brand: 'navien', model: 'NCB180E', serial: '6608C189010001' }, 'cpsc-19-057', 'model+serial', 'possible');
expect({ brand: 'navien', model: 'NPE240A', serial: '7410A18815000123' }, 'cpsc-19-057', null);
// Navien CR/CC 2008 (12-074)
expect({ brand: 'navien', model: 'CR-240A', year: 2008, month: null }, 'cpsc-12-074', 'model+date', 'likely');
expect({ brand: 'navien', model: 'CR240A', year: 2009 }, 'cpsc-12-074', null);
expect({ brand: 'navien', model: 'CC180' }, 'cpsc-12-074', 'model', 'possible');
// Trane furnaces 2016 (17-709): serial beginning 16304-16324, exact model list
expect({ brand: 'trane', model: 'TUD1B080A9361BA', serial: '163141234L' }, 'cpsc-17-709', 'model+serial', 'likely');
expect({ brand: 'trane', model: 'M951P080BU42ABB', serial: '16324ABCDE' }, 'cpsc-17-709', 'model+serial', 'likely', 'Ameristar');
expect({ brand: 'trane', model: 'TUD1B080A9361BA', serial: '164011234L' }, 'cpsc-17-709', null);
expect({ brand: 'trane', model: 'TUD1B080A9361BB', serial: '163141234L' }, 'cpsc-17-709', null, null, 'model not on list');
// Trane XB300 / Silver SI (14-737): 15th digit not listed
expect({ brand: 'trane', model: '4TTM3036A1000AA' }, 'cpsc-14-737', 'model', 'likely');
expect({ brand: 'trane', model: '2TTM3042A1000AA' }, 'cpsc-14-737', 'model', 'likely');
expect({ brand: 'trane', model: '4TTB3036A1000AA' }, 'cpsc-14-737', null);
// Trane 4YCZ packaged 2025 (25-369)
expect({ brand: 'trane', model: '4YCZ5036F1090A', serial: '24200000FA' }, 'cpsc-25-369', 'model+serial', 'likely');
expect({ brand: 'trane', model: '4YCZ5036F1090A', serial: '24500000FA' }, 'cpsc-25-369', null);
// Trane YCP/YCY gas-electric (05-104): different serial windows per model family
expect({ brand: 'trane', model: 'YCP060A3H', serial: '4012ABC1D' }, 'cpsc-05-104', 'model+serial', 'likely');
expect({ brand: 'trane', model: 'YCY060A3H', serial: '4100ABC1D' }, 'cpsc-05-104', null, null, 'YCY starts at 4282');
expect({ brand: 'trane', model: 'YCY060A3H', serial: '4300ABC1D' }, 'cpsc-05-104', 'model+serial', 'likely');
// Trane heaters in TAM7/TAM8 (15-746)
expect({ brand: 'trane', model: 'BAYEVBC15BK1BAA', serial: '1450B2BX0X' }, 'cpsc-15-746', 'model+serial', 'likely');
expect({ brand: 'trane', model: 'BAYEVBC15BK1BAA', serial: '1520B2BX0X' }, 'cpsc-15-746', null);
expect({ brand: 'trane', model: 'TAM7A0B36H31SA', year: 2015, month: 1 }, 'cpsc-15-746', 'model+date', 'possible', 'air handler capped');
// York 2001 furnaces (01-523): per-model WFKM/WGKM ranges
expect({ brand: 'york', model: 'P4HUB16N06401', serial: 'WFKM010000' }, 'cpsc-01-523', 'model+serial', 'likely');
expect({ brand: 'york', model: 'P4HUB16N06401', serial: 'WFKM015000' }, 'cpsc-01-523', null);
expect({ brand: 'york', model: 'G8T08016UHB11A', serial: 'WFKM003100' }, 'cpsc-01-523', 'model+serial', 'likely', 'longest model key');
expect({ brand: 'york', model: 'G8T08016UHB11', serial: 'WGKM007700' }, 'cpsc-01-523', 'model', 'possible', 'unreadable range');
// ECR 2002 boilers (02-152): week-year serials compared year-first
expect({ model: 'PWB6', serial: '450100123S' }, 'cpsc-02-152', 'model+serial', 'likely', 'Dunkirk wk45 2001');
expect({ model: 'PWB6', serial: '450200123S' }, 'cpsc-02-152', null, null, 'Dunkirk wk45 2002 out');
expect({ model: 'PWB6', serial: '050200123S' }, 'cpsc-02-152', 'model+serial', 'likely', 'Dunkirk wk05 2002');
expect({ brand: 'lennox', model: 'GWB8-140E', serial: '400100500S' }, 'cpsc-02-152', 'model+serial', 'likely');
// Rheem Performance Platinum (16-177): letter + week + year
expect({ brand: 'rheem', model: 'XE50M12EC55U0', serial: 'Q2514123456' }, 'cpsc-16-177', 'model+serial', 'likely');
expect({ brand: 'rheem', model: 'XE50M12EC55U0', serial: 'A1215123456' }, 'cpsc-16-177', 'model+serial', 'likely');
expect({ brand: 'rheem', model: 'XE50M12EC55U0', serial: 'Q2515123456' }, 'cpsc-16-177', null);
expect({ brand: 'rheem', model: 'XE50T12EC55U0', serial: 'A1215123456' }, 'cpsc-16-177', null, null, '2015 window only for M models');
// A. O. Smith 75-gal LP 2004-2005 (06-002): dates
expect({ brand: 'aosmith', model: 'SBS7576PE', year: 2004, month: 5 }, 'cpsc-06-002', 'model+date', 'likely');
expect({ brand: 'aosmith', model: 'SBS7576PE', year: 2005, month: 9 }, 'cpsc-06-002', null);
// A. O. Smith ultra-low NOx (19-029): all models, brand + serial, conditional
expect({ brand: 'aosmith', model: 'GCR40', serial: '1412A123456' }, 'cpsc-19-029', 'brand+serial', 'possible');
expect({ brand: 'aosmith', model: 'GCR40', serial: '1702A123456' }, 'cpsc-19-029', null);
expect({ brand: 'rheem', model: 'GCR40', serial: '1412A123456' }, 'cpsc-19-029', null);
// ICP gas-packs (06-011): '?' wildcard on plant letter
expect({ brand: 'icp', model: 'PGC036K060A', serial: 'L004112345' }, 'cpsc-06-011', 'model+serial', 'possible');
expect({ brand: 'icp', model: 'PGC036K060A', serial: 'E032712345' }, 'cpsc-06-011', null);
// Lennox garage heaters (11-197): 5-character serial prefixes
expect({ brand: 'lennox', model: 'TUA100SNAF1', serial: '5608G12345' }, 'cpsc-11-197', 'model+serial', 'likely');
expect({ brand: 'lennox', model: 'TUA060SNAF1', serial: '5608G12345' }, 'cpsc-11-197', null);
// Lennox ductless (20-083)
expect({ brand: 'lennox', model: 'MPA048S4S-1P', serial: '6915A12345' }, 'cpsc-20-083', 'model+serial', 'likely');
// Allied Armstrong/AirEase (23-218)
expect({ brand: 'allied', model: 'A96UH1E070B12S' }, 'cpsc-23-218', 'model', 'likely');
expect({ brand: 'allied', model: 'A96UH1E070B12S', year: 2024, month: 2 }, 'cpsc-23-218', null, null, 'built after notice');
// Carrier ductless (20-009): conditional
expect({ brand: 'carrier', model: '38MGQC18---3' }, 'cpsc-20-009', 'model', 'possible');
// Carrier PTAC cords (17-094): generic prefixes need a brand
expect({ brand: null, model: '841A' }, 'cpsc-17-094', null);
expect({ brand: 'carrier', model: '841A' }, 'cpsc-17-094', 'model', 'possible');
// Weil-McLain GV (06-527), no app brand
expect({ brand: 'weil-mclain', model: 'GV-4', serial: 'CP5100000' }, 'cpsc-06-527', 'model+serial', 'likely');
expect({ brand: 'weil-mclain', model: 'GV-4', serial: 'CP5300000' }, 'cpsc-06-527', null);
expect({ model: 'GV-4', serial: 'CP5100000' }, 'cpsc-06-527', null, null, 'short code GV needs the brand');
// Viessmann Vitodens 200 (09-002): 8th digit 2-6
expect({ model: 'WB2 6-24C', serial: '7167063412345678' }, 'cpsc-09-002', 'model+serial', 'likely');
expect({ model: 'WB2 6-24C', serial: '7167063712345678' }, 'cpsc-09-002', null);
expect({ model: 'WB2 6-24', serial: '7167064212345678' }, 'cpsc-09-002', 'model+serial', 'likely');
// Goodman drain pans (22-021): brand-wide, coil serial
expect({ brand: 'goodman', model: 'CAPTA3626B3', serial: '2005123456' }, 'cpsc-22-021', 'brand+serial', 'possible');
expect({ brand: 'goodman', model: 'CAPTA3626B3', serial: '2201123456' }, 'cpsc-22-021', null);
// IBC CX combi (25-441): second serial format week-first
expect({ model: 'CX 199-NG', serial: 'I302400500' }, 'cpsc-25-441', 'model+serial', 'likely');
expect({ model: 'CX 199-NG', serial: 'ICGFSW1-0199-231000100' }, 'cpsc-25-441', 'model+serial', 'likely');
// Brand-wide notices need serial or date evidence (Robertshaw R110 valves, 05-274)
expect({ brand: 'rheem', model: 'RA1436AJ1NA' }, 'cpsc-05-274', null, null, 'brand-wide without evidence');
expect({ brand: 'rheem', model: 'XG40T06EC36U1', year: 2005, month: 8 }, 'cpsc-05-274', 'brand+date', 'possible');
expect({ brand: 'coaire', model: 'ANYTHING' }, 'cpsc-15-026', null, null, 'brand-wide notice for a maker the app has no id for');

// ---------- new data (data/recalls.json): Goodman packaged 24-260 list from the manufacturer page
expect({ brand: 'goodman', model: 'GPHM53641AB' }, 'cpsc-24-260', 'model', 'likely');
expect({ brand: 'daikin', model: 'DP5HM3641AB', year: 2024, month: 2 }, 'cpsc-24-260', 'model', 'likely', 'daikin alias');
expect({ brand: 'goodman', model: 'GPHM53641AB', year: 2025, month: 1 }, 'cpsc-24-260', null, null, 'built after notice');
expect({ brand: 'goodman', model: 'GPHM53641AA' }, 'cpsc-24-260', null, null, 'other revision');
// Olsen oil furnaces (Health Canada only)
expect({ brand: 'olsen', model: 'WML80CB2U' }, 'hc-22340', 'model', 'likely', 'listed model, no serial limits');
expect({ brand: 'ecr', model: 'WML80CB2U', year: 2012, month: 6 }, 'hc-22340', null, null, 'made after the sale window');
// Regency U39: generic code, needs brand; serial limits only as text -> possible
expect({ brand: 'regency', model: 'U39-NG', serial: '315000123' }, 'cpsc-18-156', 'model', 'possible');
expect({ model: 'U39-NG' }, 'cpsc-18-156', null, null, 'U39 without brand');
// Kozy Heat / American Flame modules 14-144: dates
expect({ brand: 'kozy-heat', model: 'CSK-31-IPI', year: 2011, month: 5 }, 'cpsc-14-144', 'model+date', 'likely');
expect({ brand: 'kozy-heat', model: 'CSK-31-IPI', year: 2014, month: 5 }, 'cpsc-14-144', null);
// modelPattern (Heat & Glo Gem)
expect({ brand: 'hht', model: 'GEM-36' }, 'cpsc-05-162', 'model', 'likely');
expect({ brand: 'hht', model: 'GEM-48' }, 'cpsc-05-162', null);
// Honeywell gas valves on LP appliances 82-001: made 1966-1972
expect({ brand: 'honeywell', model: 'V8146A1006', year: 1970 }, 'cpsc-82-001', 'model+date', 'possible', 'conditional (LP only)');
expect({ brand: 'honeywell', model: 'V8146A1006', year: 1980 }, 'cpsc-82-001', null);
// generic codes with no app brand never auto-match
expect({ model: '840' }, 'cpsc-96-028', null, null, 'Revco 840');
expect({ model: 'ZA124' }, 'cpsc-00-070', null, null, 'Cadet ZA');
expect({ model: '8' }, 'cpsc-05-566', null, null, 'B&G no. 8');
expect({ model: '110199' }, 'cpsc-05-566', 'model', 'possible', 'B&G part number, no date given');
// 2026-12-21 update: Apollo America 51000-600 (Vivint) smoke/CO detectors, sold Jun-Oct 2024
expect({ model: '51000-600' }, 'cpsc-25-322', 'model', 'likely');
expect({ model: '51000600', year: 2024, month: 8 }, 'cpsc-25-322', 'model', 'likely', 'Apollo sold window');
expect({ model: '51000-600', year: 2025, month: 3 }, 'cpsc-25-322', null, null, 'Apollo made after sale window');
expect({ model: '51000-610' }, 'cpsc-25-322', null, null, 'Apollo other model');
// Treatlife smoke/CO detector: no model published -> listed only, never auto-matched
ok(data.recalls.some(r => r.id === 'cpsc-26-582' && r.manual), 'Treatlife notice is manual-only');
expect({ model: 'XR3' }, 'cpsc-26-582', null, null, 'Treatlife manual');
// Steadfast Haven KH158 / GC03 plug-in CO + gas detectors (Zenara)
expect({ model: 'KH158' }, 'cpsc-27-109', 'model', 'likely');
expect({ model: 'GC-03' }, 'cpsc-27-109', 'model', 'likely', 'GC03 dash cleaned');
expect({ model: 'GC0312' }, 'cpsc-27-109', null, null, 'GC03 is exact only');
expect({ model: 'KH168' }, 'cpsc-27-109', null, null, 'Steadfast other model');
expect({ model: 'KH158', year: 2026, month: 11 }, 'cpsc-27-109', null, null, 'Steadfast made after sale window');
// Nothing for an empty query
ok(check({}).length === 0, 'empty query returns []');
ok(check({ brand: 'goodman', model: 'GSX140361' }).every(h => h.recall.id !== 'cpsc-17-103'), 'unrelated Goodman model');

// ---------- browser wrapper: ready / onReady / check
(async () => {
  const src = fs.readFileSync(path.join(toolsDir, 'recalls.js'), 'utf8');
  let resolveFetch;
  const win = {};
  const ctx = { window: win, document: { currentScript: { src: 'https://app.local/tools/recalls.js' } }, URL,
    setTimeout, fetch: (u) => new Promise(res => { resolveFetch = () => res({ ok: true, json: async () => data }); win._url = u; }) };
  ctx.window = win; vm.createContext(ctx);
  vm.runInContext(src.replace('(typeof window !== \'undefined\' ? window : this)', '(window)'), ctx);
  const H = win.HVACRecalls;
  ok(H && H.ready === false, 'starts not ready');
  ok(win._url === 'https://app.local/tools/recalls.json', 'fetches sibling recalls.json, got ' + win._url);
  ok(Array.isArray(H.check({ brand: 'goodman', model: 'AWUF310816A', serial: '1601123456' })) && H.check({ model: 'AWUF' }).length === 0, 'check returns [] before ready');
  let called = 0; H.onReady(() => called++);
  resolveFetch(); await new Promise(r => setTimeout(r, 10));
  ok(H.ready === true && called === 1, 'onReady fires once after load');
  let called2 = 0; H.onReady(() => called2++);
  ok(called2 === 1, 'onReady fires immediately when ready');
  const res = H.check({ brand: 'goodman', model: 'AWUF310816A', serial: '1601123456' });
  ok(res.length >= 1 && res[0].recall.title && res[0].recall.url && res[0].recall.hazard && res[0].recall.remedy && res[0].recall.date, 'result carries recall fields');

  console.log(`${pass} passed, ${fail} failed (${data.recalls.length} recalls)`);
  process.exit(fail ? 1 : 0);
})();
