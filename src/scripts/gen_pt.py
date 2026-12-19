#!/usr/bin/env python3
"""Generate app/tools/pt-data.json: refrigerant saturation (PT) tables for the PT chart tool.

  pip install --break-system-packages CoolProp
  python3 scripts/gen_pt.py            # writes app/tools/pt-data.json and prints the verification report

Pressure axis: gauge pressure at sea level (psig = psia - 14.696), every 1 psig.
Values: saturation temperature in deg F. Zeotropic blends get both bubble (saturated liquid,
use for subcooling) and dew (saturated vapor, use for superheat) temperatures.

Equations of state (CoolProp, the open-source reimplementation of the NIST REFPROP models):
  R-22, R-32, R-134a      pure-fluid Helmholtz EOS
  R-410A                  Lemmon pseudo-pure EOS (near-azeotrope, glide < 0.2 F, single column)
  R-454B                  HEOS mixture R32/R1234yf 68.9/31.1 wt%  (converted to mole fractions)
  R-407C                  HEOS mixture R32/R125/R134a 23/25/52 wt%
  R-404A                  HEOS mixture R125/R143a/R134a 44/52/4 wt%
  R-422D                  HEOS mixture R125/R134a/isobutane 65.1/31.5/3.4 wt%
Every refrigerant is checked against published manufacturer PT charts (VERIFY below); the script
fails if any point is off by more than 1 F.
"""
import json, os, sys
import CoolProp
import CoolProp.CoolProp as CP

ATM = 14.696                      # psia at sea level
PSI = 6894.757293168              # Pa per psi
OUT = os.path.join(os.path.dirname(__file__), '..', 'app', 'tools', 'pt-data.json')


def f_of_k(k):
    return (k - 273.15) * 9 / 5 + 32


def mole_fractions(names, mass):
    n = [w / CP.PropsSI('M', c) for c, w in zip(names, mass)]
    s = sum(n)
    return [x / s for x in n]


def mix_string(names, mass):
    x = mole_fractions(names, mass)
    return 'HEOS::' + '&'.join('%s[%.10f]' % (c, xi) for c, xi in zip(names, x))


# id, label, fluid, blend?, max psig, note
REFS = [
    ('R-410A', 'R-410A', 'HEOS::R410A', False, 650, 'Near-azeotropic blend (R-32/R-125 50/50); glide under 0.2 °F, so one column.'),
    ('R-454B', 'R-454B', mix_string(['R32', 'R1234yf'], [0.689, 0.311]), True, 650, 'Zeotropic A2L blend (Opteon XL41 / Solstice 454B), R-32/R-1234yf 68.9/31.1 wt%.'),
    ('R-32', 'R-32', 'HEOS::R32', False, 650, 'Single-component A2L refrigerant.'),
    ('R-22', 'R-22', 'HEOS::R22', False, 500, 'HCFC-22, single component.'),
    ('R-407C', 'R-407C', mix_string(['R32', 'R125', 'R134a'], [0.23, 0.25, 0.52]), True, 500, 'Zeotropic blend, about 10 °F glide.'),
    ('R-134a', 'R-134a', 'HEOS::R134a', False, 300, 'Single component.'),
    ('R-404A', 'R-404A', mix_string(['R125', 'R143a', 'R134a'], [0.44, 0.52, 0.04]), True, 450, 'Near-azeotropic blend, about 1.5 °F glide.'),
    ('R-422D', 'R-422D', mix_string(['R125', 'R134a', 'IsoButane'], [0.651, 0.315, 0.034]), True, 450, 'Zeotropic R-22 retrofit blend (ISCEON MO29), about 5–9 °F glide.'),
]

# Published PT chart points: (temp F, psig, 'liq'|'vap'|'sat')
# Sources:
#  ARK  = Arkema Forane "Refrigerant Pressure Temperature Chart" (PPC/SDC 05-2025, NIST REFPROP 10)
#         forane.arkema.com/.../Forane Ref PT Regular Chart EN
#  ARK404 = Arkema "Saturation Pressure-Temperature Data for R-404A" (REFPROP 9)
#  DAI  = Daikin Comfort "A1 vs. A2L Pressure Temperature Chart USA" PM-A2LPTC-USA_04-24 (values by Weitron)
#  XL41 = Chemours "Thermodynamic Properties of Opteon XL41 (R-454B)" Engineering units (REFPROP 10), psia - 14.696
#  DUP  = DuPont/Chemours ISCEON 9 Series Pressure-Temperature Guide K-18311-1 (REFPROP 8)
VERIFY = {
    'R-22': ('ARK', [(-20, 10.2, 'sat'), (0, 24.0, 'sat'), (20, 43.1, 'sat'), (40, 68.6, 'sat'), (60, 101.6, 'sat'),
                     (80, 143.6, 'sat'), (100, 195.9, 'sat'), (120, 260.0, 'sat'), (140, 337.4, 'sat'), (150, 381.7, 'sat')]),
    'R-32': ('DAI', [(-20, 26.8, 'sat'), (0, 49.2, 'sat'), (20, 80.0, 'sat'), (40, 121.0, 'sat'), (60, 174.0, 'sat'),
                     (80, 241.5, 'sat'), (100, 325.7, 'sat'), (120, 429.3, 'sat'), (140, 555.8, 'sat'), (150, 628.8, 'sat')]),
    'R-134a': ('ARK', [(0, 6.5, 'sat'), (10, 11.9, 'sat'), (20, 18.4, 'sat'), (40, 35.0, 'sat'), (60, 57.4, 'sat'),
                       (80, 86.7, 'sat'), (100, 124.2, 'sat'), (120, 171.2, 'sat'), (140, 229.2, 'sat'), (150, 262.9, 'sat')]),
    'R-410A': ('ARK+DAI', [(-20, 26.3, 'sat'), (0, 48.4, 'sat'), (20, 78.7, 'sat'), (40, 118.8, 'sat'), (60, 170.7, 'sat'),
                           (80, 236.5, 'sat'), (100, 318.6, 'sat'), (120, 419.4, 'sat'), (140, 542.5, 'sat'), (150, 613.9, 'sat'),
                           (40, 118.4, 'vap'), (100, 317.6, 'vap'), (150, 613.0, 'vap')]),
    'R-454B': ('ARK+XL41', [(-20, 24.3, 'liq'), (-20, 22.6, 'vap'), (0, 45.3, 'liq'), (0, 42.7, 'vap'),
                            (20, 73.9, 'liq'), (20, 70.3, 'vap'), (40, 112.0, 'liq'), (40, 107.0, 'vap'),
                            (60, 161.1, 'liq'), (60, 154.6, 'vap'), (80, 223.4, 'liq'), (80, 215.2, 'vap'),
                            (100, 300.8, 'liq'), (100, 290.9, 'vap'), (120, 395.7, 'liq'), (120, 384.3, 'vap'),
                            (140, 510.7, 'liq'), (140, 498.8, 'vap'), (150, 576.8, 'liq'), (150, 565.4, 'vap'),
                            # Opteon XL41 thermo tables (psia - 14.696)
                            (0, 59.97 - ATM, 'liq'), (0, 57.38 - ATM, 'vap'), (30, 106.37 - ATM, 'liq'), (30, 102.08 - ATM, 'vap'),
                            (40, 126.66 - ATM, 'liq'), (40, 121.68 - ATM, 'vap'), (50, 149.74 - ATM, 'liq'), (50, 144.01 - ATM, 'vap')]),
    'R-407C': ('ARK', [(-20, 13.7, 'liq'), (-20, 6.5, 'vap'), (0, 29.5, 'liq'), (0, 19.4, 'vap'), (20, 51.2, 'liq'), (20, 37.9, 'vap'),
                       (40, 80.2, 'liq'), (40, 63.2, 'vap'), (60, 118.0, 'liq'), (60, 96.8, 'vap'), (80, 165.8, 'liq'), (80, 140.5, 'vap'),
                       (100, 225.5, 'liq'), (100, 196.1, 'vap'), (120, 298.6, 'liq'), (120, 265.8, 'vap'),
                       (140, 387.0, 'liq'), (140, 352.1, 'vap'), (150, 437.5, 'liq'), (150, 402.5, 'vap')]),
    'R-404A': ('ARK404', [(-40, 4.9, 'liq'), (-40, 4.3, 'vap'), (-20, 16.8, 'liq'), (-20, 16.0, 'vap'), (0, 33.7, 'liq'), (0, 32.6, 'vap'),
                          (20, 56.6, 'liq'), (20, 55.3, 'vap'), (40, 86.9, 'liq'), (40, 85.4, 'vap'), (60, 126.0, 'liq'), (60, 124.2, 'vap'),
                          (80, 175.4, 'liq'), (80, 173.4, 'vap'), (100, 236.8, 'liq'), (100, 234.6, 'vap'),
                          (120, 312.1, 'liq'), (120, 309.9, 'vap'), (140, 403.7, 'liq'), (140, 401.7, 'vap'), (150, 456.8, 'liq'), (150, 455.1, 'vap')]),
    'R-422D': ('DUP', [(-20, 8.1, 'vap'), (0, 21.7, 'vap'), (20, 40.7, 'vap'), (30, 52.6, 'vap'), (40, 66.4, 'vap'), (50, 82.2, 'vap'),
                       (50, 92.6, 'liq'), (70, 132.6, 'liq'), (90, 182.8, 'liq'), (100, 212.2, 'liq'), (110, 244.7, 'liq'),
                       (130, 320.2, 'liq'), (150, 411.4, 'liq')]),
}
SRC_NAMES = {
    'ARK': 'Arkema Forane PT chart (REFPROP 10)',
    'ARK404': 'Arkema Forane 404A PT chart (REFPROP 9)',
    'DAI': 'Daikin A1 vs A2L PT chart (Weitron data)',
    'ARK+DAI': 'Arkema Forane + Daikin PT charts',
    'ARK+XL41': 'Arkema Forane PT chart + Chemours Opteon XL41 tables',
    'DUP': 'DuPont/Chemours ISCEON PT guide (REFPROP 8)',
}


def trace_blend(fluid, q, pmax):
    """Saturation temps (F) for a mixture at every psig 0..pmax, quality q (0 bubble, 1 dew).

    Plain P-Q flashes of CoolProp mixtures can silently return a stale/wrong value near the
    critical region, so we trace the curve: each point is solved with the previous point's
    temperature, phase densities and phase compositions as the initial guess (continuation)."""
    spec = fluid.split('::', 1)[1]
    names = [c.split('[')[0] for c in spec.split('&')]
    x = [float(c.split('[')[1].rstrip(']')) for c in spec.split('&')]
    st = CoolProp.AbstractState('HEOS', '&'.join(names))
    st.set_mole_fractions(x)
    out, prev = [], None
    for g in range(0, pmax + 1):
        p = (g + ATM) * PSI
        if prev is None:
            st.update(CP.PQ_INPUTS, p, q)
        else:
            gs = CP.PyGuessesStructure()
            gs.T, gs.p = prev[0], p
            gs.rhomolar_liq, gs.rhomolar_vap = prev[1], prev[2]
            gs.x, gs.y = prev[3], prev[4]
            st.update_with_guesses(CP.PQ_INPUTS, p, q, gs)
        prev = (st.T(), st.saturated_liquid_keyed_output(CP.iDmolar), st.saturated_vapor_keyed_output(CP.iDmolar),
                list(st.mole_fractions_liquid()), list(st.mole_fractions_vapor()))
        out.append(f_of_k(st.T()))
    return out


def trace_pure(fluid, pmax):
    return [f_of_k(CP.PropsSI('T', 'P', (g + ATM) * PSI, 'Q', 1, fluid)) for g in range(0, pmax + 1)]


def interp_t(table, psig):
    i = int(psig)
    i = max(0, min(i, len(table) - 2))
    f = psig - i
    return table[i] + (table[i + 1] - table[i]) * f


def main():
    print('CoolProp', CoolProp.__version__)
    out = {'version': 1, 'atm_psia': ATM, 'step_psig': 1,
           'generated_with': 'CoolProp %s (open-source REFPROP-equivalent equations of state)' % CoolProp.__version__,
           'refrigerants': []}
    worst_all = 0
    report = []
    for rid, label, fluid, blend, pmax, note in REFS:
        cols = {}
        qs = {'bub': 0, 'dew': 1} if blend else {'t': 1}
        for key, q in qs.items():
            raw = trace_blend(fluid, q, pmax) if blend else trace_pure(fluid, pmax)
            # sanity: strictly increasing and smooth (no flash glitches)
            assert all(raw[i] < raw[i + 1] for i in range(len(raw) - 1)), (rid, key, 'not monotonic')
            d3 = max(abs(raw[i + 2] - 3 * raw[i + 1] + 3 * raw[i] - raw[i - 1]) for i in range(1, len(raw) - 2))
            assert d3 < 0.02, (rid, key, 'not smooth (3rd difference)', d3)
            cols[key] = [round(v, 2) for v in raw]
        # verification
        src, pts = VERIFY[rid]
        devs = []
        for t, p, kind in pts:
            col = 't' if not blend else ('bub' if kind == 'liq' else 'dew')
            if not blend:
                col = 't'
            tc = interp_t(cols[col], p)
            devs.append((t, p, kind, tc, tc - t))
        mx = max(abs(d[4]) for d in devs)
        worst_all = max(worst_all, mx)
        report.append((rid, src, len(devs), mx, devs))
        entry = {'id': rid, 'label': label, 'blend': blend, 'max_psig': pmax, 'note': note,
                 'verified': '%d points vs %s: max deviation %.2f °F' % (len(devs), SRC_NAMES[src], mx)}
        entry.update(cols)
        out['refrigerants'].append(entry)

    for rid, src, n, mx, devs in report:
        print('\n%s  (%s)  %d points  max |dev| = %.2f F' % (rid, SRC_NAMES[src], n, mx))
        for t, p, kind, tc, d in devs:
            flag = '  <-- >1F' if abs(d) > 1 else ''
            print('   %6.1f F  %7.2f psig %-3s -> table %7.2f F   dev %+5.2f%s' % (t, p, kind, tc, d, flag))
    with open(OUT, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print('\nwrote', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')
    if worst_all > 1.0:
        print('FAIL: deviation over 1 F')
        sys.exit(1)


if __name__ == '__main__':
    main()
