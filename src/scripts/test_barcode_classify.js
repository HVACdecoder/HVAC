// Unit tests for HVACBarcode.classify / fit (app/barcode.js), no browser needed:  node scripts/test_barcode_classify.js
const path = require('path');
const { classify, fit } = require(path.join(__dirname, '..', 'app', 'barcode.js'));
const D = require(path.join(__dirname, '..', 'app', 'decoder.js'));
const lib = require(path.join(__dirname, '..', 'app', 'decoders.json'));
let bad = 0, n = 0;
function eq(name, got, want) {
  n++;
  for (const [k, v] of Object.entries(want)) {
    const g = JSON.stringify(got[k]), w = JSON.stringify(v);
    if (g !== w) { bad++; console.log(`FAIL ${name}: ${k} = ${g}, want ${w}`); return; }
  }
}
// 2D contents
eq('M:/S:', classify('M:GSX140361KD S:1602393269'), { kind: 'model+serial', model: 'GSX140361KD', serial: '1602393269' });
eq('MODEL=;SERIAL=', classify('MODEL=MSZ-GL12NA;SERIAL=4000123T'), { kind: 'model+serial', model: 'MSZ-GL12NA', serial: '4000123T' });
eq('lines', classify('MODEL NO: 24ACC636A003\nSERIAL NO: 2314E12345'), { kind: 'model+serial', model: '24ACC636A003', serial: '2314E12345' });
eq('GS sep', classify('MN:RU199IN\u001dSN:0512E12345'), { kind: 'model+serial', model: 'RU199IN', serial: '0512E12345' });
eq('M/N S/N', classify('M/N: GSX140361KD, S/N: 1602393269'), { kind: 'model+serial', model: 'GSX140361KD', serial: '1602393269' });
eq('JSON', classify('{"model":"GSX140361KD","serialNumber":"1602393269"}'), { kind: 'model+serial', model: 'GSX140361KD', serial: '1602393269' });
eq('URL', classify('https://example.com/p?model=24ACC636A003&sn=22171K1ABF'), { kind: 'model+serial', model: '24ACC636A003', serial: '22171K1ABF', url: 'https://example.com/p?model=24ACC636A003&sn=22171K1ABF' });
eq('URL plain', classify('https://www.example.com/register'), { kind: 'url', candidates: [] });
eq('GS1 HRI', classify('(01)00012345678905(21)1602393269'), { kind: 'serial', serial: '1602393269' });
eq('S: only', classify('S:0512E12345'), { kind: 'serial', serial: '0512E12345' });
// 1D values
eq('plain serial', classify('22171K1ABF', 'Code128'), { kind: 'unknown', value: '22171K1ABF', candidates: ['22171K1ABF'] });
eq('SN glued: unknown', classify('SN4000123T', 'Code128'), { kind: 'unknown', candidates: ['4000123T', 'SN4000123T'] });
eq('SN: tagged', classify('SN: 4000123T', 'Code128'), { kind: 'serial', serial: '4000123T' });
eq('S/N spaced', classify('S/N 1602393269', 'Code39'), { kind: 'serial', serial: '1602393269' });
eq('S glued: unknown', classify('S1602393269', 'Code128'), { kind: 'unknown', candidates: ['S1602393269', '1602393269'] });
eq('M glued: unknown', classify('M321612345'), { kind: 'unknown' });
eq('S space: not a tag', classify('S 1602393269'), { kind: 'unknown' });
eq('MN glued', classify('MNGSX140361KD'), { kind: 'unknown', candidates: ['GSX140361KD', 'MNGSX140361KD'] });
eq('MN tagged', classify('MN GSX140361KD'), { kind: 'model', model: 'GSX140361KD' });
eq('P/N', classify('P/N 1172413'), { kind: 'part', part: '1172413' });
eq('no strip if short', classify('SN1234'), { kind: 'unknown', value: 'SN1234' });
eq('lot code stays unknown', classify('LOT2309A17', 'Code128'), { kind: 'unknown' });
eq('rule names untagged serial', classify('1602393269', 'Code128', { lib, decoder: D }), { kind: 'serial', serial: '1602393269' });
eq('rule names untagged model', classify('GSX140361KD', 'Code128', { lib, decoder: D }), { kind: 'model', model: 'GSX140361KD' });
eq('glued SN + rule', classify('SN1602393269', 'Code128', { lib, decoder: D }), { kind: 'serial', serial: '1602393269' });
eq('nonsense stays unknown with rules', classify('ZZ99QQ77', 'Code39', { lib, decoder: D }), { kind: 'unknown' });
eq('no strip letters only', classify('SNOWMAN'), { kind: 'other' });
eq('lowercase ext', classify('RU199iN', 'Code39'), { kind: 'unknown', value: 'RU199IN' });
eq('dash model', classify('MSZ-GL12NA', 'Code39'), { kind: 'unknown', value: 'MSZ-GL12NA' });
eq('UPC-ish', classify('012345678905', 'Code128'), { kind: 'unknown' });
eq('words', classify('HELLO WORLD'), { kind: 'other' });
// ISO 15434 envelope (Trane-style DataMatrix), as zxing's HRI text shows it and with raw control codes
eq('ISO15434 HRI', classify('[)>\u241E06\u241DP4TTR4036L1000AA\u241DS21101ABCDF\u241D\u241E\u2404', 'DataMatrix'), { kind: 'model+serial', model: '4TTR4036L1000AA', serial: '21101ABCDF' });
eq('ISO15434 raw', classify('[)>\u001e06\u001dP4TTR4036L1000AA\u001dS21101ABCDF\u001e\u0004', 'DataMatrix'), { kind: 'model+serial', model: '4TTR4036L1000AA', serial: '21101ABCDF' });
// untagged side-by-side values (Mitsubishi-style QR): unknown without rules, named by rules
eq('padded pair no rules', classify('MSZ-GL09NA-U1         4001234T ', 'QRCode'), { kind: 'unknown', candidates: ['MSZ-GL09NA-U1', '4001234T'] });
eq('padded pair rules', classify('MSZ-GL09NA-U1         4001234T ', 'QRCode', { lib, decoder: D }), { kind: 'model+serial', model: 'MSZ-GL09NA-U1', serial: '4001234T' });
eq('board part number', classify('340069-101 REV. B', 'DataMatrix', { lib, decoder: D }), { kind: 'other' });
// rule fit (decoders.json via decoder.js)
const f1 = fit('GSX140361KD', { lib, decoder: D });
eq('fit goodman model', { ok: f1.model.length > 0 }, { ok: true });
const f2 = fit('1602393269', { lib, decoder: D });
eq('fit goodman serial', { ok: f2.serial.length > 0 }, { ok: true });
const f3 = fit('HELLO', { lib, decoder: D });
eq('fit nothing', f3, { serial: [], model: [] });
// merge policy
const { toReads } = require(path.join(__dirname, '..', 'app', 'barcode.js'));
const R = (text, format) => ({ text, format, box: { x: 0, y: 0, w: 1, h: 1 } });
const t1 = toReads([R('1602393269', 'Code128'), R('GSX140361KD', 'Code128')], { lib, decoder: D, brand: 'goodman' });
eq('toReads serial', t1.find(r => r.kind === 'serial') || {}, { value: '1602393269', weight: 6 });
eq('toReads model', t1.find(r => r.kind === 'model') || {}, { value: 'GSX140361KD', weight: 6 });
const t2 = toReads([R('M:GSX140361KD S:1602393269', 'DataMatrix')], { lib, decoder: D, brand: 'goodman' });
eq('toReads labeled', t2.map(r => r.kind + '=' + r.value + '@' + r.weight), ['serial=1602393269@8', 'model=GSX140361KD@8']);
const t3 = toReads([R('ZZ99QQ77', 'Code39')], { lib, decoder: D });
eq('toReads unknown', t3.map(r => r.kind + '@' + r.weight), ['any@1']);
const t4 = toReads([R('S:ZZ99QQ77', 'QRCode')], { lib, decoder: D });
eq('toReads labeled nofit', t4.map(r => r.kind + '@' + r.weight), ['serial@3']);
console.log(`${n - bad}/${n} passed`); console.log('fit GSX140361KD ->', f1, ' 1602393269 ->', f2.serial.slice(0, 6));
process.exit(bad ? 1 : 0);
