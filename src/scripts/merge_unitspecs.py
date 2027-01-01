"""Unit specs (blower & airflow, gas pressures, readings): data/unitspecs_*.json -> app/tools/unitspecs.json.

Output: {"built", "e": [[id, [brands], brandName, series, type, [prefixes], airflow|null, gas|null, readings|null]], "u": [urls]}
each block keeps its fields, with "source" replaced by "si" (index into u). A block whose source isn't on the
manual-library allowlist is dropped; an entry with no blocks left is dropped. Same id from two files: blocks are
combined (the first file that has a block keeps it) and prefixes unioned.
"""
import json, os, re, glob, datetime, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
from merge_tstat import _allowlist, ok_url
clean = lambda s: re.sub(r'[^A-Z0-9]', '', (s or '').upper())
BLOCKS = ('airflow', 'gas', 'readings')


def run(root=ROOT):
    G, A, B = _allowlist()
    E, U, uix, seen, dropped = [], [], {}, {}, 0
    for f in sorted(glob.glob(os.path.join(root, 'data', 'unitspecs_*.json'))):
        try: data = json.load(open(f))
        except Exception as ex: print('PROBLEM: unitspecs file', f, ex); continue
        for e in data.get('entries', []):
            eid = (e.get('id') or '').strip().lower()
            pre = sorted({clean(p) for p in e.get('prefixes') or [] if len(clean(p)) >= 4})
            if not eid or not pre: dropped += 1; continue
            blocks = {}
            for k in BLOCKS:
                b = e.get(k)
                if not isinstance(b, dict) or not b: continue
                if not ok_url(b.get('source'), G, A, B): dropped += 1; continue
                b = dict(b); u = b.pop('source')
                if u not in uix: uix[u] = len(U); U.append(u)
                b['si'] = uix[u]
                if k == 'airflow':
                    b['tables'] = [t for t in b.get('tables') or [] if isinstance(t, dict) and t.get('rows')][:3]
                    for t in b['tables']: t['rows'] = t['rows'][:14]
                blocks[k] = b
            if not blocks: dropped += 1; continue
            brands = [x.strip().lower() for x in e.get('brands') or [] if isinstance(x, str)]
            if eid in seen:
                r = E[seen[eid]]; r[1] = sorted(set(r[1]) | set(brands)); r[5] = sorted(set(r[5]) | set(pre))
                for i, k in enumerate(BLOCKS):
                    if not r[6 + i] and k in blocks: r[6 + i] = blocks[k]
            else:
                seen[eid] = len(E)
                E.append([eid, brands, (e.get('brandName') or '').strip(), (e.get('series') or '').strip(), (e.get('type') or '').strip(), pre,
                          blocks.get('airflow'), blocks.get('gas'), blocks.get('readings')])
    if not E: return
    json.dump({'built': datetime.date.today().isoformat(), 'e': E, 'u': U}, open(os.path.join(root, 'app', 'tools', 'unitspecs.json'), 'w'),
              separators=(',', ':'), ensure_ascii=False)
    n = [sum(1 for r in E if r[6 + i]) for i in range(3)]
    print(f'unit specs: {len(E)} series (airflow {n[0]}, gas {n[1]}, readings {n[2]}), {len(U)} sources, dropped {dropped}')


if __name__ == '__main__':
    run()
