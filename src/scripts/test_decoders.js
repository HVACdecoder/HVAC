// Test decoder rule files. Usage: node test_decoders.js FILE.json   |   node test_decoders.js --cross   |   node test_decoders.js --all
const fs = require('fs'), path = require('path');
const D = require(path.join(__dirname, '..', 'app', 'decoder.js'));
const dataDir = path.join(__dirname, '..', 'data');
const files = process.argv[2] && !process.argv[2].startsWith('--') ? [process.argv[2]]
  : fs.readdirSync(dataDir).filter(f => f.startsWith('decode_') && f.endsWith('.json')).map(f => path.join(dataDir, f));
let fail = 0, pass = 0;
const all = [];
for (const f of files) {
  let lib;
  try { lib = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.log(`FAIL ${f}: invalid JSON ${e.message}`); fail++; continue; }
  for (const b of lib.brands || []) {
    all.push({ f, b });
    for (const kind of ['serial', 'model']) for (const r of b[kind] || []) {
      try { new RegExp(r.re); } catch (e) { console.log(`FAIL ${r.id}: bad regex ${e.message}`); fail++; continue; }
      if (!r.tests || !r.tests.length) { console.log(`FAIL ${r.id}: no tests`); fail++; continue; }
      for (const t of r.tests) {
        const x = kind === 'serial' ? D.applySerial(r, D.clean(t.in)) : D.applyModel(r, D.clean(t.in));
        const errs = [];
        if (!x) errs.push('no match');
        else {
          if (t.years && JSON.stringify(x.years) !== JSON.stringify(t.years)) errs.push(`years ${JSON.stringify(x.years)} != ${JSON.stringify(t.years)}`);
          if (t.week != null && x.week !== t.week) errs.push(`week ${x.week} != ${t.week}`);
          if (t.month != null && x.month !== t.month) errs.push(`month ${x.month} != ${t.month}`);
          for (const [k, v] of Object.entries(t.fields || {})) { const got = x.fields.find(z => z.label === k)?.value; if (got !== v) errs.push(`${k}: "${got}" != "${v}"`); }
        }
        if (errs.length) { fail++; console.log(`FAIL ${b.id}/${r.id} "${t.in}": ${errs.join('; ')}`); } else pass++;
      }
    }
  }
}
if (process.argv.includes('--cross') || process.argv.includes('--all')) {
  // which serial rules from OTHER brands also match each test serial?
  const lib = { brands: all.map(a => a.b) };
  let cross = 0;
  for (const { b } of all) for (const r of b.serial || []) for (const t of r.tests || []) {
    const others = [];
    for (const o of lib.brands) if (o.id !== b.id) for (const r2 of o.serial || []) if (D.applySerial(r2, D.clean(t.in))) others.push(`${o.id}/${r2.id}`);
    if (others.length) { cross++; console.log(`CROSS ${b.id} "${t.in}" also matches: ${others.join(', ')}`); }
  }
  console.log(`cross-brand matches: ${cross}`);
}
if (process.argv[2] === undefined || process.argv[2].startsWith('--')) {
  // Whole-library checks for model families seen in the field (made-up numbers in the published formats):
  // the model must decode to the brand, and the best serial match must be that brand with the expected year(s).
  const lib = { brands: [] }, byId = {};
  for (const { b } of all) {
    const t = byId[b.id] || (byId[b.id] = (lib.brands.push({ id: b.id, name: b.name, related: [], serial: [], model: [] }), lib.brands[lib.brands.length - 1]));
    for (const rb of b.related || []) if (!t.related.includes(rb)) t.related.push(rb);
    t.serial.push(...(b.serial || [])); t.model.push(...(b.model || []));
  }
  const FAM = [
    { model: 'PDX2-40T6FBN', serial: 'TD12345678', brand: 'bradford-white', years: [2019], month: 4 },
    { model: 'GR9T960603BNAA', serial: '2207123456', brand: 'goodman', years: [2022], month: 7 },
    { model: '4TWL9024A1000AA', serial: '2215301ABF', brand: 'trane', years: [2022], week: 15 },
    { model: 'GS6-40-HBRT', serial: 'K06A1234567', brand: 'aosmith', years: [2006], month: 10 },
    { model: 'GS6 40 YBRT', serial: '1512A123456', brand: 'aosmith', years: [2015], week: 12 },
    { model: 'TUH2B080A9V3VB', serial: '19245312LA', brand: 'trane', years: [2019], week: 24 },
    { model: 'G6RA-080C-16', serial: 'G6R-1004-12345', brand: 'nordyne', years: [2010], month: 4 },
    { model: 'G6RA-080C-16', serial: 'G6R084512345', brand: 'nordyne', years: [2008] },
    { model: 'PH50S10HBM', serial: 'LS123456A', brand: 'ge-appliances', years: [2009, 2021], month: 6 },
    // weekly 2026-12-30 watch families (made-up values in the published formats)
    { model: 'MUZ-HM15NA-U1', serial: '4YB01234', brand: 'mitsubishi-electric', years: [2004, 2014, 2024], month: 11 },
    { model: 'MXZ-SM48NAMHZ-U1', serial: '2ZA00321', brand: 'mitsubishi-electric', years: [2002, 2012, 2022], month: 12 },
    { model: '25VNA048A003', serial: '1714E12345', brand: 'carrier', years: [2014], week: 17 },
    { model: '24VNA936A003', serial: '2216X54321', brand: 'carrier', years: [2016], week: 22 },
    { model: 'C33-31A-2F', serial: '6017C01234', brand: 'lennox', years: [2017], month: 3 },
    { model: 'GWB84-120IE-01', serial: '5824C01234', brand: 'lennox', years: [2024], month: 3 }
  ];
  for (const f of FAM) {
    const r = D.decode(lib, { model: f.model, serial: f.serial }), errs = [];
    if (!r.models.length || r.models[0].brand.id !== f.brand) errs.push(`model brand ${r.models[0]?.brand.id} != ${f.brand}`);
    const s = r.serials[0];
    if (!s || s.brand.id !== f.brand) errs.push(`serial brand ${s?.brand.id} != ${f.brand}`);
    else {
      if (JSON.stringify(s.years) !== JSON.stringify(f.years)) errs.push(`years ${JSON.stringify(s.years)} != ${JSON.stringify(f.years)}`);
      if (f.month != null && s.month !== f.month) errs.push(`month ${s.month} != ${f.month}`);
      if (f.week != null && s.week !== f.week) errs.push(`week ${s.week} != ${f.week}`);
    }
    if (errs.length) { fail++; console.log(`FAIL family ${f.model} / ${f.serial}: ${errs.join('; ')}`); } else pass++;
  }
}
console.log(`passed ${pass}, failed ${fail}`);
process.exit(fail ? 1 : 0);
