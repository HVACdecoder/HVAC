"""Validate trees: JSON, node kinds, references, gotos, reachability, dead ends.

Usage: check_trees.py [trees.json]
Validates the given file (default data/trees.json). Goto targets and start-here
coverage are resolved against every data/trees*.json file, so trees written into
trees_extra_*.json count. A missing extra file is only a warning.
"""
import glob, json, os, sys

DATA = "/home/claude/hvac/data"
EXPECTED_EXTRA = {
    "trees_extra_a.json": ["airflow-weak", "uneven-temps", "humidity-high", "humidity-low",
                           "high-energy-bills", "noise-indoor", "noise-outdoor", "odor-smell",
                           "thermostat-wrong-temp", "zoning-issues"],
    "trees_extra_b.json": ["boiler-no-heat", "hp-aux-heat-always-on", "ac-short-cycle",
                           "blower-runs-constantly", "ac-breaker-trips", "ac-outdoor-fan-not-running",
                           "wh-not-enough-hot-water", "wh-leaking", "wh-noise", "packaged-unit-no-heat-cool"],
    "trees_extra_c.json": ["reversing-valve", "oil-furnace-no-heat", "steam-boiler-no-heat",
                           "heat-strips-not-working", "electric-tankless-no-hot", "boiler-leak"],
}
MASTER = "start-here"

path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(DATA, "trees.json")
errors, warnings = [], []

files = sorted(set(glob.glob(os.path.join(DATA, "trees*.json"))) | {path})
pending = set()  # ids promised by an extra file that isn't written yet
for name, promised in EXPECTED_EXTRA.items():
    if not os.path.exists(os.path.join(DATA, name)):
        warnings.append(f"{name} not found yet; gotos to its trees are accepted unchecked")
        pending |= set(promised)

all_trees = []  # (file, tree)
for f in files:
    try:
        d = json.load(open(f, encoding="utf-8"))
    except Exception as ex:
        errors.append(f"{os.path.basename(f)}: cannot load ({ex})")
        continue
    for t in d.get("trees", []):
        all_trees.append((os.path.basename(f), t))

main_trees = json.load(open(path, encoding="utf-8"))["trees"]
if not main_trees or main_trees[0].get("id") != MASTER:
    errors.append(f"{os.path.basename(path)}: '{MASTER}' must be the first tree")

ids = {}
for fname, t in all_trees:
    tid = t.get("id")
    if tid in ids:
        errors.append(f"duplicate tree id {tid} ({ids[tid]} and {fname})")
    ids[tid] = fname

KINDS = ("q", "action", "end", "goto")
REFS = {"q": ["yes", "no"], "action": ["next"], "end": [], "goto": []}
goto_edges = {}  # tree id -> set of tree ids reachable via goto nodes reachable in that tree

for fname, t in all_trees:
    tid = t.get("id")
    for k in ("id", "title", "type", "summary", "start", "nodes"):
        if k not in t:
            errors.append(f"{tid}: missing {k}")
    nodes = t.get("nodes", {})
    if t.get("start") not in nodes:
        errors.append(f"{tid}: start {t.get('start')} missing")
    for nid, n in nodes.items():
        kinds = [k for k in KINDS if k in n]
        if len(kinds) != 1:
            errors.append(f"{tid}/{nid}: must have exactly one of q/action/end/goto")
            continue
        k = kinds[0]
        if k == "goto":
            if n["goto"] not in ids and n["goto"] in pending:
                pass
            elif n["goto"] not in ids:
                errors.append(f"{tid}/{nid}: goto -> unknown tree '{n['goto']}'")
            elif n["goto"] == tid:
                errors.append(f"{tid}/{nid}: goto points at its own tree")
            if "why" in n and not isinstance(n["why"], str):
                errors.append(f"{tid}/{nid}: why must be a string")
        for r in REFS[k]:
            if r not in n:
                errors.append(f"{tid}/{nid}: missing {r}")
            elif n[r] not in nodes:
                errors.append(f"{tid}/{nid}: {r} -> {n[r]} does not exist")
            elif n[r] == nid:
                errors.append(f"{tid}/{nid}: self loop")
    # reachability inside the tree
    seen, stack = set(), [t.get("start")]
    while stack:
        x = stack.pop()
        if x in seen or x not in nodes:
            continue
        seen.add(x)
        n = nodes[x]
        stack += [n[r] for r in ("yes", "no", "next") if r in n]
    unreached = set(nodes) - seen
    if unreached:
        errors.append(f"{tid}: unreachable nodes {sorted(unreached)}")
    goto_edges[tid] = {nodes[x]["goto"] for x in seen if "goto" in nodes[x]}
    # every path must reach a terminal (end or goto)
    can_end = {nid for nid, n in nodes.items() if "end" in n or "goto" in n}
    changed = True
    while changed:
        changed = False
        for nid, n in nodes.items():
            if nid in can_end:
                continue
            nxt = [n[r] for r in ("yes", "no", "next") if r in n]
            if nxt and all(x in can_end for x in nxt):
                can_end.add(nid); changed = True
    stuck = set(nodes) - can_end
    if stuck:
        errors.append(f"{tid}: nodes that cannot reach an end {sorted(stuck)}")
    ng = sum(1 for n in nodes.values() if "goto" in n)
    print(f"{tid:28s} {t.get('type', '?'):13s} {len(nodes):3d} nodes  {ng:2d} gotos  [{fname}]")

# every tree reachable from start-here: directly (a goto reachable in start-here) ...
if MASTER not in goto_edges:
    errors.append(f"no '{MASTER}' tree")
else:
    direct = goto_edges[MASTER]
    missing_direct = sorted((set(ids) | pending) - direct - {MASTER})
    if missing_direct:
        errors.append(f"{MASTER}: no direct goto to {missing_direct}")
    # ... and transitively (following gotos through other trees)
    seen, stack = set(), [MASTER]
    while stack:
        x = stack.pop()
        if x in seen:
            continue
        seen.add(x)
        stack += list(goto_edges.get(x, ()))
    missing = sorted(set(ids) - seen)
    if missing:
        errors.append(f"trees not reachable from {MASTER}: {missing}")

if warnings:
    print("\nWARNINGS:"); print("\n".join(warnings))
if errors:
    print("\nERRORS:"); print("\n".join(errors)); sys.exit(1)
print(f"\nOK: {len(all_trees)} trees in {len(files)} file(s), all references and gotos resolve, all reachable from {MASTER}")
