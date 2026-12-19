// Unit tests for app/tools/calcs.js pure math. Run: node scripts/test_calcs.js
// Expected values are worked by hand (shown in comments) — 2+ worked examples per calculator.
'use strict';
const C = require('../app/tools/calcs.js');
let pass = 0, fail = 0;
function near(name, got, want, tol) {
  tol = tol === undefined ? 0.01 : tol;
  const okk = Math.abs(got - want) <= tol;
  okk ? pass++ : fail++;
  console.log((okk ? 'ok   ' : 'FAIL ') + name + ': got ' + got + ', want ' + want + (okk ? '' : ' (tol ' + tol + ')'));
}
function eq(name, got, want) {
  const okk = got === want; okk ? pass++ : fail++;
  console.log((okk ? 'ok   ' : 'FAIL ') + name + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));
}

// --- 1. Capacitor: µF = A × 2652 ÷ V
// 5.0 A, 370 V: 5 × 2652 / 370 = 13260/370 = 35.838
let c = C.capCheck(5.0, 370, 35, 6);
near('cap 5A/370V uF', c.uf, 35.838, 0.001);
near('cap 35uF ±6% lo', c.lo, 32.9); near('cap 35uF ±6% hi', c.hi, 37.1);
eq('cap 35uF pass', c.pass, true);
// 1.0 A, 300 V: 2652/300 = 8.84 µF; rated 10 ±6% → 9.4–10.6 → FAIL low; ±10% → 9.0–11.0 → still low
c = C.capCheck(1.0, 300, 10, 6); near('cap 1A/300V uF', c.uf, 8.84); eq('cap 10uF ±6% fail low', c.pass === false && c.low, true);
near('cap deviation %', c.devPct, -11.6);
c = C.capCheck(1.0, 300, 10, 10); eq('cap 10uF ±10% fail low', c.pass, false);
// 2.4 A, 340 V → 18.72 µF vs 20 ±10% (18–22) → pass; vs ±6% (18.8–21.2) → fail
near('cap 2.4A/340V', C.capUF(2.4, 340), 18.7200, 0.001);
eq('cap 20 ±10% pass', C.capCheck(2.4, 340, 20, 10).pass, true);
eq('cap 20 ±6% fail', C.capCheck(2.4, 340, 20, 6).pass, false);

// --- 1b. Run-cap label parser
const L = C.parseCapLabel;
let pl = L('45+5'); eq('label 45+5 herm', pl.herm, 45); eq('label 45+5 fan', pl.fan, 5);
pl = L('45/5'); eq('label 45/5', pl.herm + '|' + pl.fan, '45|5');
pl = L('45 + 5 uF'); eq('label "45 + 5 uF"', pl.herm + '|' + pl.fan, '45|5');
pl = L('45 + 5 µF'); eq('label "45 + 5 µF"', pl.herm + '|' + pl.fan, '45|5');
pl = L('35'); eq('label 35 single', pl.herm + '|' + pl.fan, '35|null');
pl = L('40+7.5'); eq('label 40+7.5', pl.herm + '|' + pl.fan, '40|7.5');
pl = L('40+7.5 MFD 370/440 VAC'); eq('label with MFD + volts', pl.herm + '|' + pl.fan + '|' + pl.volts, '40|7.5|440');
pl = L('35+5 ±6% 440V'); eq('label with tolerance + volts', pl.herm + '|' + pl.fan + '|' + pl.volts, '35|5|440');
pl = L('45+'); eq('label partial "45+"', pl.herm + '|' + pl.fan, '45|null');
['', 'abc', '45+5+3', '+5', '0+5', '45+0', '45x5', 'FACTS', '1000', null, undefined].forEach(j => eq('label junk ' + JSON.stringify(j), L(j), null));
eq('volt rating 370/440', C.parseVoltRating('370/440'), 440); eq('volt rating "440 VAC"', C.parseVoltRating('440 VAC'), 440);
eq('volt rating blank', C.parseVoltRating(''), null);

// --- 1c. Dual run cap verdict (45+5, ±6% → HERM 42.3–47.7, FAN 4.7–5.3)
// HERM 5.9 A / 345 V = 45.35 µF (pass); FAN 0.65 A / 370 V = 4.659 µF (fail low)
let d = C.capDual({ amps: 5.9, volts: 345, rated: 45 }, { amps: 0.65, volts: 370, rated: 5 }, 6);
near('dual herm uF', d.herm.uf, 45.353, 0.001); near('dual fan uF', d.fan.uf, 4.659, 0.001);
eq('dual fan low → replace', d.status, 'replace'); eq('dual text fan low', d.text, 'Replace — FAN side low');
// FAN 0.7 A / 370 V = 5.017 µF → both pass
d = C.capDual({ amps: 5.9, volts: 345, rated: 45 }, { amps: 0.7, volts: 370, rated: 5 }, 6);
eq('dual both pass', d.status + '|' + d.text, 'ok|Capacitor OK');
// HERM 5.0 A / 345 V = 38.43 µF (low) + FAN ok → replace HERM low
d = C.capDual({ amps: 5.0, volts: 345, rated: 45 }, { amps: 0.7, volts: 370, rated: 5 }, 6);
eq('dual herm low', d.text, 'Replace — HERM side low');
// both low
d = C.capDual({ amps: 5.0, volts: 345, rated: 45 }, { amps: 0.6, volts: 370, rated: 5 }, 6);
eq('dual both low', d.text, 'Replace — both sides low');
// HERM low, FAN high: 0.8 A/370 V = 5.73 µF > 5.3
d = C.capDual({ amps: 5.0, volts: 345, rated: 45 }, { amps: 0.8, volts: 370, rated: 5 }, 6);
eq('dual mixed', d.text, 'Replace — HERM low, FAN high');
// FAN 4.659 µF: fails ±6% (4.7) but passes ±10% (4.5–5.5)
d = C.capDual({ amps: 5.9, volts: 345, rated: 45 }, { amps: 0.65, volts: 370, rated: 5 }, 10);
eq('dual ±10% ok', d.status, 'ok');
// partial / incomplete / failing side alone is enough to replace
d = C.capDual({ amps: 5.9, volts: 345, rated: 45 }, {}, 6);
eq('dual partial', d.status + '|' + d.text, 'partial|HERM side OK — FAN side not checked');
d = C.capDual({}, { amps: 0.5, volts: 370, rated: 5 }, 6);
eq('dual one failing side', d.text, 'Replace — FAN side low');
d = C.capDual({ amps: 5.9, volts: 345 }, { amps: 0.7, volts: 370 }, 6);
eq('dual no ratings', d.status, 'incomplete'); eq('dual no ratings uf shown', d.herm.noRating && d.herm.uf > 45, true);
eq('dual empty', C.capDual({}, {}, 6).status, 'incomplete');

// --- 2. Temp rise
// 80,000 × 0.80 = 64,000 ÷ (1.08 × 50 = 54) = 1185.19 CFM
let f = C.furnaceCFM(80000, 80, 50); near('furnace 80k/80%/50F output', f.outputBtuh, 64000); near('furnace 80k cfm', f.cfm, 1185.19);
// 100,000 × 0.95 = 95,000 ÷ (1.08 × 45 = 48.6) = 1954.73 CFM
near('furnace 100k/95%/45F cfm', C.furnaceCFM(100000, 95, 45).cfm, 1954.73);
eq('rise 50 in 35-65', C.riseStatus(50, 35, 65), 'ok');
eq('rise 70 high', C.riseStatus(70, 35, 65), 'high');
eq('rise 30 low', C.riseStatus(30, 35, 65), 'low');
// 240 V × 41.7 A = 10,008 W × 3.413 = 34,157.3 BTU/h ÷ (1.08 × 30 = 32.4) = 1054.24 CFM
let e = C.elecHeatCFM(240, 41.7, 30); near('elec watts', e.watts, 10008); near('elec btuh', e.btuh, 34157.30, 0.01); near('elec cfm', e.cfm, 1054.24);
// 208 × 20 = 4160 W × 3.413 = 14,198.08 ÷ 27 = 525.86 CFM
near('elec 208V/20A/25F cfm', C.elecHeatCFM(208, 20, 25).cfm, 525.86);
// cooling: 75 − 55 = 20 → ok; 1.08 × 1200 × 20 = 25,920 BTU/h
let s = C.coolSplit(75, 55); eq('split 20 ok', s.status, 'ok'); near('split dT', s.dT, 20);
near('sensible 1200cfm 20F', C.sensibleBtuh(1200, 20), 25920);
eq('split 12 low', C.coolSplit(78, 66).status, 'low');
eq('split 25 high', C.coolSplit(80, 55).status, 'high');

// --- 3. Gas clock
// 1 ft³ dial, 36 s → 3600/36 = 100 CFH × 1000 = 100,000 BTU/h; rated 100k → 100%
let g = C.gasClock(1, 36, 1000, 100000); near('gas 1ft3/36s cfh', g.cfh, 100); near('gas btuh', g.btuh, 100000); near('gas pct', g.pct, 100);
// ½ ft³, 22.5 s → 0.5×3600/22.5 = 80 CFH × 1030 = 82,400 vs 80,000 → 103%
g = C.gasClock(0.5, 22.5, 1030, 80000); near('gas ½/22.5 cfh', g.cfh, 80); near('gas btuh 1030', g.btuh, 82400); near('gas pct 103', g.pct, 103);
// propane 2500: 1 ft³ in 90 s → 40 CFH × 2500 = 100,000
near('gas propane', C.gasClock(1, 90, 2500).btuh, 100000);
// seconds per rev for 80,000 BTU/h on 1 ft³ at 1000 → 3600×1000/80000 = 45 s; 2 ft³ @ 60k → 120 s
near('gas sec/rev 80k 1ft3', C.gasSecondsPerRev(1, 1000, 80000), 45);
near('gas sec/rev 60k 2ft3', C.gasSecondsPerRev(2, 1000, 60000), 120);

// --- 4. Static
// +0.30, −0.25 → 0.55 vs 0.5 → 110% → high
let st = C.staticCheck(0.30, -0.25, 0.5); near('static tesp', st.tesp, 0.55); near('static pct', st.pct, 110); eq('static status', st.status, 'high');
// +0.20, −0.20 → 0.40 vs 0.5 → 80% ok; +0.5, −0.4 → 0.9 → 180% veryhigh
eq('static ok', C.staticCheck(0.2, 0.2, 0.5).status, 'ok'); near('static 0.40', C.staticCheck(0.2, -0.2, 0.5).tesp, 0.4);
eq('static very high', C.staticCheck(0.5, -0.4, 0.5).status, 'veryhigh');

// --- 5. Electrical
// RLA 16.0, FLA 1.2: MCA = 20 + 1.2 = 21.2; MOP = 36 + 1.2 = 37.2 → 35
let m = C.mcaMop([16.0, 1.2]); near('MCA 16/1.2', m.mca, 21.2); near('MOP raw', m.mopRaw, 37.2); eq('MOP std', m.mop, 35);
// RLA 26.4, FLA 1.5: MCA = 33 + 1.5 = 34.5; MOP = 59.4 + 1.5 = 60.9 → 60
m = C.mcaMop([26.4, 1.5]); near('MCA 26.4/1.5', m.mca, 34.5); eq('MOP 60', m.mop, 60);
// RLA 9.0, FLA 0.8: MCA = 11.25 + 0.8 = 12.05; MOP = 20.25 + 0.8 = 21.05 → 20
m = C.mcaMop([9.0, 0.8]); near('MCA 9/0.8', m.mca, 12.05); eq('MOP 20', m.mop, 20);
// Tiny load: MOP raw 13.5 → below 15 → raised to 15 (smallest standard size ≥ MCA)
eq('MOP floor 15', C.mcaMop([6]).mop, 15);
eq('breakerDown 37.2', C.breakerDown(37.2), 35); eq('breakerDown 60', C.breakerDown(60), 60);
// Wire by ampacity (310.16 Cu 75 °C): 21.2 A → 12 AWG (25 A); 34.5 → 10 (35); 36 → 8 (50); 120 → null
eq('wire 21.2', C.wireForAmps(21.2).awg, '12'); eq('wire 34.5', C.wireForAmps(34.5).awg, '10');
eq('wire 36', C.wireForAmps(36).awg, '8'); eq('wire 120', C.wireForAmps(120), null);
// VD 1φ 240 V, 30 A, 100 ft, 10 AWG: 2×12.9×30×100/10380 = 7.457 V = 3.107%
let v = C.voltDrop(30, 100, 240, 1, '10'); near('VD 1ph V', v.vd, 7.457, 0.001); near('VD 1ph %', v.pct, 3.107, 0.001);
// VD 3φ 208 V, 20 A, 50 ft, 12 AWG: 1.732×12.9×20×50/6530 = 3.4216 V = 1.645%
v = C.voltDrop(20, 50, 208, 3, '12'); near('VD 3ph V', v.vd, 3.4216, 0.001); near('VD 3ph %', v.pct, 1.645, 0.001);
// Suggest: 30 A, 100 ft, 240 V 1φ → 10 AWG by ampacity but 3.1% → upsize to 8 AWG (4.689 V = 1.95%)
let ws = C.wireSuggest(30, 100, 240, 1, 3); eq('suggest byAmp', ws.byAmpacity.awg, '10'); eq('suggest pick', ws.pick.awg, '8'); near('suggest 8AWG %', ws.vdPick.pct, 1.954, 0.001);
ws = C.wireSuggest(21.2, 40, 240, 1, 3); eq('suggest short run stays 12', ws.pick.awg, '12');
// Ohm's law: 240 V, 10 A → 24 Ω, 2400 W;  4800 W at 240 V → 20 A, 12 Ω;  10 Ω, 1000 W → 10 A, 100 V
let o = C.ohms({ v: 240, i: 10 }); near('ohm R', o.r, 24); near('ohm W', o.w, 2400);
o = C.ohms({ v: 240, w: 4800 }); near('ohm I', o.i, 20); near('ohm R2', o.r, 12);
o = C.ohms({ r: 10, w: 1000 }); near('ohm I3', o.i, 10); near('ohm V3', o.v, 100);
eq('ohm one value', C.ohms({ v: 5 }), null);

// --- 6. Conversions
near('70F→C', C.convert('temp', 70, 'F', 'C'), 21.111, 0.001); near('-40C→F', C.convert('temp', -40, 'C', 'F'), -40, 1e-9);
near('100C→F', C.convert('temp', 100, 'C', 'F'), 212, 1e-9);
near('dT 20F→C', C.convert('dtemp', 20, 'dF', 'dC'), 11.111, 0.001);
near('118 psi→kPa', C.convert('press', 118, 'psi', 'kPa'), 813.581, 0.001); near('1 bar→psi', C.convert('press', 1, 'bar', 'psi'), 14.5038, 0.0001);
near('0.5 inwc→Pa', C.convert('low', 0.5, 'inwc', 'Pa'), 124.544, 0.001); near('125 Pa→inwc', C.convert('low', 125, 'Pa', 'inwc'), 0.50183, 0.0001);
near('36000 btuh→ton', C.convert('cap', 36000, 'btuh', 'ton'), 3, 1e-9); near('1 ton→kW', C.convert('cap', 1, 'ton', 'kW'), 3.5168, 0.0001);
near('10 kW→btuh', C.convert('cap', 10, 'kW', 'btuh'), 34121.42, 0.01);
near('400 cfm→L/s', C.convert('air', 400, 'cfm', 'Ls'), 188.779, 0.001); near('100 L/s→cfm', C.convert('air', 100, 'Ls', 'cfm'), 211.888, 0.001);
near('1 cfm→m3/h', C.convert('air', 1, 'cfm', 'm3h'), 1.699, 0.001);
near('1 gal→L', C.convert('vol', 1, 'gal', 'L'), 3.7854, 0.0001); near('20 L→gal', C.convert('vol', 20, 'L', 'gal'), 5.2834, 0.0001);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
