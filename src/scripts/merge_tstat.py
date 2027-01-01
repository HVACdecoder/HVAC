"""Thermostat identification + installer/test modes: data/tstat_*.json -> app/tools/tstat.json (compact, validated).

Run on its own (python3 scripts/merge_tstat.py) or from scripts/merge.py. Only manufacturer-hosted sources (same
allowlist as the manual library) are kept for modes; a series with no valid mode still stays, for identification.
Output: {"built", "t": [[id, brand, brandName, series, [prefixes], [face words], look, label, notes, [modes], [passRule, where]]],
         "m": [[name, purpose, [steps], exit, [warnings], [[code, what]], srcIdx, page]], "u": [source urls]}
"""
import json, os, re, glob, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
clean = lambda s: re.sub(r'[^A-Z0-9]', '', (s or '').upper())


def _allowlist():
    src = open(os.path.join(ROOT, 'scripts', 'merge.py')).read()
    good = re.search(r'^GOOD = re\.compile\(r"(.*)", re\.I\)$', src, re.M).group(1)
    allow = re.search(r'^ALLOW_PATH = re\.compile\(r"(.*)"\)$', src, re.M).group(1)
    bad = re.search(r'^BAD_HOSTS = re\.compile\(r"(.*)", re\.I\)$', src, re.M).group(1)
    return re.compile(good, re.I), re.compile(allow), re.compile(bad, re.I)


def ok_url(u, G, A, B):
    if not isinstance(u, str) or not u.startswith('http') or B.search(u): return False
    host = u.split('/')[2] if '//' in u else u
    return bool(G.search(host) or A.search(u))


def run(root=ROOT):
    G, A, B = _allowlist()
    files = sorted(glob.glob(os.path.join(root, 'data', 'tstat_*.json')))
    if not files: return
    T, M, U, uix, seen = [], [], [], {}, {}
    dropped = 0
    for f in files:
        for t in json.load(open(f)).get('thermostats', []):
            tid = (t.get('id') or '').strip().lower()
            if not tid or not t.get('series'): dropped += 1; continue
            pre = sorted({clean(p) for p in t.get('prefixes') or [] if len(clean(p)) >= 3})
            face = sorted({re.sub(r'\s+', ' ', w.upper()).strip() for w in t.get('face') or [] if len(w.strip()) >= 2})
            modes = []
            for m in t.get('modes') or []:
                steps = [s.strip() for s in m.get('steps') or [] if isinstance(s, str) and s.strip()]
                if not m.get('name') or not steps or not ok_url(m.get('source'), G, A, B): dropped += 1; continue
                u = m['source']
                if u not in uix: uix[u] = len(U); U.append(u)
                codes = [[str(c.get('n', '')).strip(), str(c.get('what', '')).strip()] for c in m.get('codes') or [] if isinstance(c, dict) and c.get('what')][:20]
                M.append([m['name'].strip(), (m.get('purpose') or '').strip(), steps, (m.get('exit') or '').strip(),
                          [w for w in m.get('warnings') or [] if isinstance(w, str)], codes, uix[u], m.get('page') or 0])
                modes.append(len(M) - 1)
            row = [tid, t.get('brand') or '', t.get('brandName') or '', t['series'].strip(), pre, face,
                   (t.get('look') or '').strip(), (t.get('label') or '').strip(), (t.get('notes') or '').strip(), modes,
                   [t['pass'], (t.get('passWhere') or '').strip()] if t.get('pass') in ('date', 'date+1234') else []]
            if tid in seen:   # same id from two helpers: keep the union
                r = T[seen[tid]]; r[4] = sorted(set(r[4]) | set(pre)); r[5] = sorted(set(r[5]) | set(face)); r[9] += modes
                for i in (6, 7, 8, 10):
                    r[i] = r[i] or row[i]
            else:
                seen[tid] = len(T); T.append(row)
    out = {'built': datetime.date.today().isoformat(), 't': T, 'm': M, 'u': U}
    os.makedirs(os.path.join(root, 'app', 'tools'), exist_ok=True)
    json.dump(out, open(os.path.join(root, 'app', 'tools', 'tstat.json'), 'w'), separators=(',', ':'))
    print(f'thermostats: {len(T)} series, {len(M)} modes, {len(U)} sources, dropped {dropped}')


if __name__ == '__main__':
    run()
