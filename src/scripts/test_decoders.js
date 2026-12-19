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
console.log(`passed ${pass}, failed ${fail}`);
process.exit(fail ? 1 : 0);
