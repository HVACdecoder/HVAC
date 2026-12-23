"""Line set charge data: data/lineset.json -> app/tools/lineset.json (compact, validated).

Run on its own (python3 scripts/merge_lineset.py) or from scripts/merge.py, which passes its host allowlist.
Only manufacturer-hosted sources (same allowlist as the manual library) are kept; every entry needs a source
URL and PDF page. Model prefixes are cleaned to A-Z0-9 (3+ characters), like manuals.json "p".
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZES = {'1/4', '5/16', '3/8', '1/2', '5/8', '3/4', '7/8', '1-1/8', '*'}
REFS = {'R-410A', 'R-454B', 'R-32', 'R-22', 'R-407C'}
METHODS = {'beyond', 'both', 'total', 'nocharge', 'ctrl', 'manual'}


def _allowlist_from_merge():
    """Read GOOD / ALLOW_PATH / BAD_HOSTS from merge.py without running it."""
    src = open(os.path.join(ROOT, 'scripts', 'merge.py')).read()
    good = re.search(r'^GOOD = re\.compile\(r"(.*)", re\.I\)$', src, re.M).group(1)
    allow = re.search(r'^ALLOW_PATH = re\.compile\(r"(.*)"\)$', src, re.M).group(1)
    bad = re.search(r'^BAD_HOSTS = re\.compile\(r"(.*)", re\.I\)$', src, re.M).group(1)
    return re.compile(good, re.I), re.compile(allow), re.compile(bad, re.I)


def run(root=ROOT, GOOD=None, ALLOW_PATH=None, BAD_HOSTS=None):
    if GOOD is None:
        GOOD, ALLOW_PATH, BAD_HOSTS = _allowlist_from_merge()
    path = os.path.join(root, 'data', 'lineset.json')
    if not os.path.exists(path):
        return
    d = json.load(open(path))
    clean = lambda x: re.sub(r'[^A-Z0-9]', '', str(x).upper())

    def host_ok(u):
        if not u.startswith('https://') or BAD_HOSTS.search(u):
            return False
        return bool(GOOD.search(u.split('/')[2]) or ALLOW_PATH.search(u))

    def num(v):
        return isinstance(v, (int, float)) and v >= 0

    out, dropped = [], []
    for e in d.get('e', []):
        why = None
        if not host_ok(e.get('u', '')): why = 'source host not allowed'
        elif not isinstance(e.get('pg'), int) or e['pg'] < 1: why = 'no page'
        elif e.get('ref') not in REFS: why = 'refrigerant'
        elif e.get('m') not in METHODS: why = 'method'
        elif any(k not in SIZES or not num(v) or v > 3 for k, v in (e.get('add') or {}).items()): why = 'oz/ft'
        elif e.get('m') in ('beyond', 'both', 'total') and not (e.get('add') or e.get('addS')): why = 'no adder'
        p = sorted({clean(x) for x in e.get('p', []) if len(clean(x)) >= 3})
        if not p and not why: why = 'no model prefixes'
        if why:
            dropped.append((e.get('id'), why)); continue
        r = {k: v for k, v in e.items() if v not in (None, '', [], {})}
        r['p'] = p
        out.append(r)
    rules = [r for r in d.get('rules', []) if host_ok(r.get('u', ''))]
    guides = {k: g for k, g in (d.get('guides') or {}).items() if host_ok(g.get('u', ''))}
    for e in out:
        if e.get('guide') and e['guide'] not in guides: e.pop('guide')
    res = {'built': d.get('built', ''), 'rules': rules, 'guides': guides, 'e': out}
    json.dump(res, open(os.path.join(root, 'app', 'tools', 'lineset.json'), 'w'), separators=(',', ':'), ensure_ascii=False)
    from collections import Counter
    print('lineset:', len(out), 'entries', dict(Counter(e['b'] for e in out)), 'rules', len(rules), 'dropped', len(dropped))
    for i, w in dropped[:20]:
        print('  lineset dropped:', i, '-', w)


if __name__ == '__main__':
    run()
