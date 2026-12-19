// Cross-brand model check: run every model rule's test inputs against every OTHER brand's model rules
// (brand ids compared, so the same brand split over two files counts as one brand) and print overlaps.
// Usage: node test_model_cross.js [--strict]   (--strict exits 1 when any overlap is found)
const fs = require('fs'), path = require('path');
const D = require(path.join(__dirname, '..', 'app', 'decoder.js'));
const dataDir = path.join(__dirname, '..', 'data');
const rules = [];
for (const f of fs.readdirSync(dataDir).filter(f => f.startsWith('decode_') && f.endsWith('.json')).sort()) {
  const lib = JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8'));
  for (const b of lib.brands || []) for (const r of b.model || []) rules.push({ file: f, brand: b.id, rule: r });
}
let overlaps = 0, inputs = 0;
for (const a of rules) for (const t of a.rule.tests || []) {
  inputs++;
  const s = D.clean(t.in), hits = [];
  for (const o of rules) if (o.brand !== a.brand && D.applyModel(o.rule, s)) hits.push(`${o.brand}/${o.rule.id} (${o.file})`);
  if (hits.length) { overlaps++; console.log(`OVERLAP ${a.brand}/${a.rule.id} "${t.in}" also matches: ${hits.join(', ')}`); }
}
console.log(`model rules: ${rules.length}, test inputs: ${inputs}, inputs matching another brand: ${overlaps}`);
process.exit(process.argv.includes('--strict') && overlaps ? 1 : 0);
