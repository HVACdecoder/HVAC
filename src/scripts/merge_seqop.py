"""Sequence of operation: data/seqop_*.json -> app/tools/seqop.json (compact, manufacturer-hosted sources only).

Output: {"built", "e": [[id, [brands], brandName, series, type, kind, [prefixes], [modeIdx]]],
         "m": [[name, [steps], [timings], notes, srcIdx, page]], "u": [source urls]}
A mode whose source isn't on the manual-library allowlist is dropped; an entry left with no modes is dropped.
"""
import json, os, re, glob, datetime, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
from merge_tstat import _allowlist, ok_url
clean = lambda s: re.sub(r'[^A-Z0-9]', '', (s or '').upper())


def run(root=ROOT):
    G, A, B = _allowlist()
    files = sorted(glob.glob(os.path.join(root, 'data', 'seqop_*.json')))
    E, M, U, uix, seen = [], [], [], {}, {}
    dropped = 0
    for f in files:
        try: data = json.load(open(f))
        except Exception as ex: print('PROBLEM: seqop file', f, ex); continue
        for e in data.get('entries', []):
            eid = (e.get('id') or '').strip().lower()
            pre = sorted({clean(p) for p in e.get('prefixes') or [] if len(clean(p)) >= 3})
            if not eid or not pre: dropped += 1; continue
            modes = []
            for m in e.get('modes') or []:
                steps = [s.strip() for s in m.get('steps') or [] if isinstance(s, str) and s.strip()]
                if not m.get('name') or len(steps) < 2 or not ok_url(m.get('source'), G, A, B): dropped += 1; continue
                u = m['source']
                if u not in uix: uix[u] = len(U); U.append(u)
                M.append([m['name'].strip(), steps, [t.strip() for t in m.get('timings') or [] if isinstance(t, str) and t.strip()][:20],
                          (m.get('notes') or '').strip(), uix[u], m.get('page') or 0])
                modes.append(len(M) - 1)
            if not modes: dropped += 1; continue
            brands = [b.strip().lower() for b in e.get('brands') or [] if isinstance(b, str)]
            row = [eid, brands, (e.get('brandName') or '').strip(), (e.get('series') or '').strip(), (e.get('type') or '').strip(),
                   (e.get('kind') or '').strip(), pre, modes]
            if eid in seen:   # the same series from two helpers: keep the fuller write-up, union the model prefixes
                r = E[seen[eid]]; r[1] = sorted(set(r[1]) | set(brands)); r[6] = sorted(set(r[6]) | set(pre))
                if sum(len(M[i][1]) for i in modes) > sum(len(M[i][1]) for i in r[7]): r[7] = modes; r[3] = row[3] or r[3]; r[5] = row[5] or r[5]
            else:
                seen[eid] = len(E); E.append(row)
    if not E: return
    # drop modes no entry uses any more (the thinner write-up of a duplicated series) and renumber
    used = sorted({i for r in E for i in r[7]}); ren = {o: n for n, o in enumerate(used)}
    M = [M[i] for i in used]
    for r in E: r[7] = [ren[i] for i in r[7]]
    out = {'built': datetime.date.today().isoformat(), 'e': E, 'm': M, 'u': U}
    json.dump(out, open(os.path.join(root, 'app', 'tools', 'seqop.json'), 'w'), separators=(',', ':'), ensure_ascii=False)
    print(f'sequence of operation: {len(E)} series, {len(M)} modes, {len(U)} sources, dropped {dropped}')


if __name__ == '__main__':
    run()
