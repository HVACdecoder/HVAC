"""Merge helper outputs in data/ into app/data.json, with validation."""
import json, glob, os, re, sys, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BAD_HOSTS = re.compile(r"drive\.google|docs\.google|manualslib|scribd|manualzz|pdfcoffee|yumpu|dokumen|issuu", re.I)
TYPES = {"furnace", "ac_hp", "air_handler", "ductless", "water_heater", "tankless", "fireplace", "boiler", "generator", "packaged", "thermostat", "heater"}
SEV = {"info", "warning", "lockout", "safety"}

brands, trees, problems = {}, [], []
for path in sorted(glob.glob(os.path.join(ROOT, "data", "*.json"))):
    name = os.path.basename(path)
    if name.startswith(("parts_", "manuals_", "testmodes_", "storedcodes_", "decode_")): continue  # not code files
    try:
        d = json.load(open(path))
    except Exception as e:
        problems.append(f"{name}: not valid JSON ({e})"); continue
    for t in d.get("trees", []):
        nodes = t.get("nodes", {})
        if t.get("start") not in nodes:
            problems.append(f"{name}: tree {t.get('id')} start missing")
        for nid, n in nodes.items():
            for k in ("yes", "no", "next"):
                if k in n and n[k] not in nodes:
                    problems.append(f"{name}: tree {t['id']} node {nid}.{k} -> {n[k]} missing")
        trees.append(t)
    for b in d.get("brands", []):
        bid = b["id"].strip().lower()
        tgt = brands.setdefault(bid, {"id": bid, "name": b["name"], "family": [], "equipment": []})
        for f in b.get("family", []) or []:
            if f not in tgt["family"] and f != tgt["name"]:
                tgt["family"].append(f)
        ids = {e["id"] for e in tgt["equipment"]}
        for e in b.get("equipment", []):
            if e.get("type") not in TYPES:
                problems.append(f"{name}: {e.get('id')} bad type {e.get('type')}"); continue
            e["manuals"] = [m for m in e.get("manuals", []) if m.get("url", "").startswith("http") and not BAD_HOSTS.search(m["url"])]
            seen, codes = set(), []
            for c in e.get("codes", []):
                c["code"] = str(c.get("code", "")).strip()
                if not c["code"] or not c.get("title") or c["code"] in seen:
                    continue
                if c.get("severity") not in SEV:
                    c.pop("severity", None)
                seen.add(c["code"]); codes.append(c)
            e["codes"] = codes
            e.pop("sources", None)  # sources stay in data/ for auditing; not shipped
            eid = e["id"]
            while eid in ids:
                eid += "-2"
            e["id"] = eid; ids.add(eid)
            if codes or e["manuals"]:
                tgt["equipment"].append(e)

for t in trees:
    for nid, n in t.get("nodes", {}).items():
        if "goto" in n and not any(x.get("id") == n["goto"] for x in trees):
            problems.append(f"tree {t['id']} node {nid} goto {n['goto']} missing")
# ---- curated fixes from reviews ----
DROP = {"trane-furnace-s9v2-vs", "goodman-furnace-3digit-single-two-stage", "bw-aerotherm"}  # superseded by complete x2- entries
for b in brands.values():
    b["equipment"] = [e for e in b["equipment"] if e["id"] not in DROP]
    for e in b["equipment"]:
        if e["id"] == "goodman-furnace-comfortnet-pcbkf" and "GMVC96" not in e.get("models", []):
            e.setdefault("models", []).append("GMVC96 (before BA revision)")
        if e["id"] == "goodman-furnace-3digit-comfortbridge":
            e["models"] = [m for m in e.get("models", []) if not m.upper().startswith(("DR96TN", "DD96TN"))]
SHIP_TREES = False  # Troubleshoot tab removed at the user's request (trees kept in data/ for later)
out = {"built": datetime.date.today().strftime("%B %-d, %Y"),
       "brands": [b for b in brands.values() if b["equipment"]],
       "trees": trees if SHIP_TREES else []}
json.dump(out, open(os.path.join(ROOT, "app", "data.json"), "w"), separators=(",", ":"), ensure_ascii=False)
nc = sum(len(e["codes"]) for b in out["brands"] for e in b["equipment"])
nm = sum(len(e["manuals"]) for b in out["brands"] for e in b["equipment"])
print(f"brands={len(out['brands'])} equipment={sum(len(b['equipment']) for b in out['brands'])} codes={nc} manual_links={nm} trees={len(trees)}")
for p in problems:
    print("PROBLEM:", p)

# ---- decoders ----
dec = {}
for path in sorted(glob.glob(os.path.join(ROOT, "data", "decode_*.json"))):
    try:
        d = json.load(open(path))
    except Exception as e:
        print("PROBLEM:", os.path.basename(path), "invalid JSON", e); continue
    for b in d.get("brands", []):
        t = dec.setdefault(b["id"], {"id": b["id"], "name": b["name"], "aliases": [], "serial": [], "model": []})
        for a in b.get("aliases", []) or []:
            if a not in t["aliases"] and a != t["name"]: t["aliases"].append(a)
        if b.get("link") and not t.get("link"): t["link"] = b["link"]
        for rb in b.get("related", []) or []:  # sister brands whose serial rules get a model-match boost
            if rb not in t.setdefault("related", []): t["related"].append(rb)
        cat = "water" if re.search(r"tank_wh|tankless|hpwh", path) else ("fireplace" if "fireplace" in path else ("generator" if "generator" in path else ("boiler" if "boiler" in path else ("heater" if "heater" in path else "hvac"))))
        if b.get("notes") and not t.get("notes"): t["notes"] = b["notes"]
        for k in ("serial", "model"):
            for r in b.get(k, []):
                r = {x: v for x, v in r.items() if x not in ("tests", "source")}
                r["cat"] = cat
                if r.get("id") == "daikin-unitary-yymm": continue  # same Goodman-built format as goodman-yymm
                t[k].append(r)
json.dump({"brands": list(dec.values())}, open(os.path.join(ROOT, "app", "decoders.json"), "w"), separators=(",", ":"), ensure_ascii=False)
print(f"decoder brands={len(dec)} serial_rules={sum(len(b['serial']) for b in dec.values())} model_rules={sum(len(b['model']) for b in dec.values())}")

# ---- manual library ----
GOOD = re.compile(r"(shareddocs\.com|hvacpartners\.com|carrier\.com|bryant\.com|payne\.com|icpusa|heil|tempstar|comfortmaker|johnsoncontrols\.com|york\.com|coleman|luxaire|trane|americanstandardair\.com|lennox|alliedair|armstrongair|ducane|airease|daikin|goodmanmfg\.com|amana|rheem|ruud|nortek|bosch|mylinkdrive|mitsubishi|fujitsu|lghvac|lg\.com|samsung|gree|midea|mrcool|panasonic|toshiba|hotwater\.com|statewaterheaters|americanwaterheater|lochinvar|bradfordwhite|rinnai|navien|noritz|takagi|emerson|copeland|resideo|honeywell|aosmith|whiterodgers|scene7\.com|cdn\.globalimageserver\.com|nordyne\.com|reliancewaterheaters\.com|files\.hvacnavigator\.com|yorknow\.com|servicesgateway\.carrier\.com|fgai\d*\.ocecdn\.oraclecloud\.com|ocedev-fgai\d*\.ocecdn\.oraclecloud\.com|geappliances\.com|senville\.com|napoleon\.com|heatnglo\.com|heatilator\.com|majesticproducts\.com|monessenhearth\.com|hearthnhome\.com|quadrafire\.com|regency-fire\.com|regency\-fire|fpxfireplaces|fireplacex\.com|travisindustries\.com|travisdealer|lopistoves\.com|avalonfireplaces\.com|valorfireplaces\.com|valorgas|kingsman|empirecomfort\.com|empirehearth\.com|empireinsider\.com|stwebdocsp01\.blob\.core\.windows\.net|forgenflame\.com|stiebel-eltron-usa\.com|viessmann-us\.com|olsenhvac\.com|generac\.com|bsintek\.basco\.com|braeburnonline\.com|nest\.com|^services\.google\.com$|uticaboilers\.com|dunkirk\.com|slantfin\.com|peerlessboilers\.com|literature\.mestek\.com|friedrich\.com|modine\.worksmartsuite\.com|reznorhvac\.com|williamscomfort\.com|empirezoneheat\.com|kohler\.com|briggs\.widen\.net|briggsandstratton\.com|championpowerequipment\.com|cummins\.com|williamson-thermoflo\.com|beckettcorp\.com|usboiler\.net|triangletube\.com|laars\.com|htproducts\.com|thermopride\.com|aircofurnaces\.com|viessmann\.ca|weil-mclain\.com|crownboiler\.com|velocityboilerworks\.com|ntiboilers\.com|kumocloud\.com|hearthstonetech\.com|jotulgroup\.com|archgard\.com|kozyheat\.com|sierraflame\.com|oqrikssliotecpjtjeuf\.supabase\.co|americanhearth\.com|whitemountainhearth|vermontcastings\.com|majesticfireplaces|montigo\.com|mendotahearth\.com|hearthstonestoves\.com|jotul\.com|enviro\.com|townandcountryfireplaces\.com|astria|ihp\.us\.com|iheartfire|superiorfireplaces|sitproflame|sitgroup\.it|mertik|maxitrol\.com|skytechpg\.com|desatech|rinnai|dimplex|venstar\.com|watts\.com|sinopetech\.com|tacocomfort\.com|schluter\.com|caleffi\.com|nuheat\.com|ioncomfort\.com|lge\.com|wyze\.com|cielowigle\.com)", re.I)
KINDS = {"install","service","service_facts","product_data","owner","wiring","parts"}
clean = lambda x: re.sub(r"[\s\-/.]+", "", str(x).upper())
# Manufacturers' own folders on shared storage hosts (allowed by path, never the whole host)
ALLOW_PATH = re.compile(r"^https://(assets|downloads)\.ctfassets\.net/(sj902orc9wh4|a3qyhfznts9y)/|^https://s3-us-west-2\.amazonaws\.com/catsy\.782/|^https://s3\.amazonaws\.com/AWSProd/sites/raypakcom/|^https://cdn\.shopify\.com/s/files/1/0658/1341/|^https://storage\.googleapis\.com/support-kms-prod/|^https://support\.google\.com/googlenest/")
lib, seen, rejected = [], set(), 0
for path in sorted(glob.glob(os.path.join(ROOT, "data", "manuals_*.json"))):
    try:
        d = json.load(open(path))
    except Exception as e:
        print("PROBLEM:", os.path.basename(path), "invalid JSON", e); continue
    for m in d.get("manuals", []):
        u = m.get("url", "")
        if not u.startswith("http") or BAD_HOSTS.search(u) or not (GOOD.search(u.split("/")[2] if "//" in u else u) or ALLOW_PATH.search(u)):
            rejected += 1; continue
        if u in seen: continue
        seen.add(u)
        lib.append({"b": m.get("brand",""), "bn": m.get("brandName",""), "s": m.get("series",""), "p": sorted({clean(x) for x in m.get("prefixes", []) if len(clean(x)) >= 3 and not (m.get("brand") == "bosch" and clean(x) in {"SCS","BIDA","BICA","BIKA","BMB"})}),
                    "t": m.get("type",""), "k": m.get("kind") if m.get("kind") in KINDS else "product_data", "ti": m.get("title",""), "d": m.get("doc",""), "u": u})
# literature already attached to code entries
for b in out["brands"]:
    for e in b["equipment"]:
        for m in e.get("manuals", []):
            if m["url"] in seen: continue
            seen.add(m["url"])
            k = {"service":"service","install":"install","owner":"owner"}.get(m.get("kind"), "product_data")
            lib.append({"b": b["id"], "bn": b["name"], "s": e["name"], "p": sorted({clean(x) for x in e.get("models", []) if len(clean(x)) >= 3}), "t": e["type"], "k": k, "ti": m["title"], "d": "", "u": m["url"]})
# Apply link QC results (wrong/dead documents removed, bad titles fixed)
_qc = os.path.join(ROOT, "data", "manuals_qc.json")
if os.path.exists(_qc):
    try:
        qc = json.load(open(_qc)); rm = set(qc.get("remove", [])); rt = qc.get("retitle", {}); sug = qc.get("suggest_series", {}) or {}
        for m in lib:  # real manuals filed under the wrong series: re-key them instead of dropping
            if m["u"] in sug:
                v = sug[m["u"]]; v = v if isinstance(v, list) else re.split(r"[,/;]\s*|\s+and\s+", str(v))
                ps = sorted({clean(x) for x in v if len(clean(x)) >= 3})
                if ps: m["p"] = ps; m["s"] = ", ".join(str(x).strip() for x in v if str(x).strip())[:60]; rm.discard(m["u"])
        lib = [m for m in lib if m["u"] not in rm]
        for m in lib:
            if m["u"] in rt: m["ti"] = rt[m["u"]]
    except Exception as e:
        print("PROBLEM: manuals_qc.json", e)
# Documents that are really parts lists get the Parts label, whatever kind the collector gave them
PARTS_TITLE = re.compile(r"parts? (list|catalog|manual|breakdown)|replacement parts|repair parts|service parts|spare parts|exploded (view|parts)|illustrated parts|/parts_list/|-service-parts", re.I)
NOT_PARTS = re.compile(r"service manual &|service manual and|technical support|installation", re.I)
for m in lib:
    if m["k"] != "parts" and (PARTS_TITLE.search(m["ti"]) or PARTS_TITLE.search(m["u"])) and not NOT_PARTS.search(m["ti"]):
        m["k"] = "parts"
# Shared split-system service manuals cover these Goodman/Amana condensers too
for m in lib:
    if m["d"].upper().startswith("RS6200006") or "RS6200006" in m["u"].upper():
        m["p"] = sorted(set(m["p"]) | {"GSX13", "GSX14", "GSX16", "GSZ13", "GSZ14", "GSZ16", "ASX13", "ASX14", "ASX16", "ASZ13", "ASZ14", "ASZ16"})
# Kind fixes: a file named as a service manual is a service manual; a "service" entry titled only as an installation manual is an install manual
for m in lib:
    if m["k"] in ("install", "owner", "product_data") and re.search(r"SERVICE[_ -]?MANUAL", m["u"], re.I): m["k"] = "service"
    elif m["k"] == "install" and re.search(r"use (&|and) care|owner'?s (manual|guide|information)|homeowner|user'?s (manual|guide)|operating instructions", m["ti"], re.I) and not re.search(r"install", m["ti"], re.I): m["k"] = "owner"
    elif m["k"] == "service" and re.search(r"installation (manual|instructions)", m["ti"], re.I) and not re.search(r"service", m["ti"], re.I): m["k"] = "install"
# Gap-audit fixes: add model prefixes to documents already in the library (data/manuals_gaps_*.json "tags")
_base = lambda u: u.split("?")[0]
_byu = {}
for m in lib: _byu.setdefault(_base(m["u"]), []).append(m)
_tagged = 0
for path in sorted(glob.glob(os.path.join(ROOT, "data", "manuals_gaps_*.json"))):
    try: d = json.load(open(path))
    except Exception: continue
    for t in d.get("tags", []):
        add = {clean(x) for x in t.get("add_prefixes", []) if len(clean(x)) >= 3}
        for m in _byu.get(_base(t.get("u", "")), []):
            if add - set(m["p"]): m["p"] = sorted(set(m["p"]) | add); _tagged += 1
print("gap tags applied:", _tagged)
_rt = 0
for path in sorted(glob.glob(os.path.join(ROOT, "data", "manuals_*.json"))):
    try: d = json.load(open(path))
    except Exception: continue
    for t in d.get("retype", []):
        for m in _byu.get(_base(t.get("u", "")), []):
            if t.get("type") and m["t"] != t["type"]: m["t"] = t["type"]; _rt += 1
print("retyped:", _rt)
_oa = 0
for path in sorted(glob.glob(os.path.join(ROOT, "data", "manuals_*.json"))):
    try: d = json.load(open(path))
    except Exception: continue
    for t in d.get("owner_also", []):
        for m in _byu.get(_base(t.get("u", "")), []):
            if m["k"] != "owner" and not m.get("ko"): m["ko"] = 1; _oa += 1
print("also owner:", _oa)


json.dump({"manuals": lib}, open(os.path.join(ROOT, "app", "manuals.json"), "w"), separators=(",", ":"), ensure_ascii=False)
from collections import Counter
print(f"manuals={len(lib)} rejected={rejected} by kind={dict(Counter(x['k'] for x in lib))}")

# ---- Test / diagnostic modes + model -> code-set matching (app/testmodes.json) ----
import glob as _g
eq_ids = {e["id"] for b in out["brands"] for e in b["equipment"]}
def _clean(p): return re.sub(r"[^A-Z0-9]", "", str(p).upper())
def _src(s):
    # keep only manufacturer-hosted links (same allowlist as manuals); otherwise keep the text without a link
    m = re.search(r"https?://\S+", s or "")
    host = re.sub(r"^https?://([^/]+).*", r"\1", m.group(0)).lower() if m else ""
    if m and (not GOOD.search(m.group(0).rstrip(").,")) or "completeheating" in host):
        return re.sub(r"https?://\S+", "", s).strip(" ()-") or "Manufacturer manual (dealer-hosted copy)"
    return s
tm = {"match": [], "modes": [], "none": []}
for f in sorted(_g.glob(os.path.join(ROOT, "data", "testmodes_*.json"))):
    d = json.load(open(f))
    for m in d.get("match", []):
        if m["equipmentId"] in eq_ids:
            pre = sorted({_clean(p) for p in m["prefixes"] if len(_clean(p)) >= 3})
            if pre: tm["match"].append({"e": m["equipmentId"], "p": pre})
    for key in ("modes", "none"):
        for m in d.get(key, []):
            ids = [i for i in m.get("equipmentIds", []) if i in eq_ids]
            pre = sorted({_clean(p) for p in m.get("prefixes", []) if len(_clean(p)) >= 3})
            if not ids and not pre: continue
            r = dict(m); r["equipmentIds"] = ids; r["prefixes"] = pre; r["source"] = _src(m.get("source", ""))
            tm[key].append(r)
# corrections from reviewers
for m in tm["match"]:
    if "915SB" in m["p"] and m["e"] == "carrier-furnace-major-minor": m["p"].remove("915SB")
# Stored / history fault codes (data/storedcodes_*.json) -> tm["stored"]
tm["stored"] = []
for f in sorted(_g.glob(os.path.join(ROOT, "data", "storedcodes_*.json"))):
    try: d = json.load(open(f))
    except Exception as e: print("PROBLEM:", os.path.basename(f), e); continue
    for m in d.get("stored", []):
        ids = [i for i in m.get("equipmentIds", []) if i in eq_ids]
        if not ids or m.get("status") not in ("full-history", "last-n", "current-only", "none"): continue
        r = dict(m); r["equipmentIds"] = ids
        r["prefixes"] = sorted({_clean(p) for p in m.get("prefixes", []) if len(_clean(p)) >= 3})
        r["source"] = _src(m.get("source", ""))
        tm["stored"].append(r)
# Parts sources from category files (data/parts_*.json) appended to app/tools/parts-sources.json
_ps_path = os.path.join(ROOT, "app", "tools", "parts-sources.json")
try:
    _ps = json.load(open(_ps_path)); _have = {b["id"] for b in _ps["brands"]}
    for f in sorted(_g.glob(os.path.join(ROOT, "data", "parts_*.json"))):
        for b in json.load(open(f)).get("brands", []):
            if not b.get("id"): continue
            if b["id"] not in _have: _ps["brands"].append(b); _have.add(b["id"]); continue
            # Same id already present: merge in new sources without duplicating (idempotent across runs)
            cur = next(x for x in _ps["brands"] if x["id"] == b["id"])
            for k in ("oemParts", "distributors"):
                seen = {(d.get("name"), d.get("url")) for d in cur.get(k) or []}
                for d in b.get(k) or []:
                    if (d.get("name"), d.get("url")) not in seen: cur.setdefault(k, []).append(d); seen.add((d.get("name"), d.get("url")))
            if b.get("locator") and not cur.get("locator"): cur["locator"] = b["locator"]
            if b.get("dealerOnly"): cur["dealerOnly"] = True
            for t in b.get("types") or []:
                if t not in cur.setdefault("types", []): cur["types"].append(t)
            if b.get("notes") and b["notes"] not in (cur.get("notes") or ""): cur["notes"] = ((cur.get("notes") or "") + " " + b["notes"]).strip()
            for n in b.get("names") or []:
                if n not in cur.setdefault("names", []): cur["names"].append(n)
            for i in b.get("alsoIds") or []:
                if i not in cur.setdefault("alsoIds", []): cur["alsoIds"].append(i)
    json.dump(_ps, open(_ps_path, "w"), indent=1, ensure_ascii=False)
except Exception as e: print("PROBLEM: parts sources", e)
print("stored-code entries:", len(tm["stored"]))
# Supply-house branches -> app/tools/parts-branches.json (lat/lon filled from the Census ZIP table when missing)
_bp = os.path.join(ROOT, "data", "parts_branches.json")
if os.path.exists(_bp):
    try:
        _b = json.load(open(_bp)); _geo = json.load(open(os.path.join(ROOT, "app", "tools", "geo-us.json")))["zip"]
        out_b = []
        for x in _b.get("branches", []):
            if x.get("lat") is None or x.get("lon") is None:
                z = str(x.get("zip") or "")[:5]
                if z in _geo: x["lat"], x["lon"] = _geo[z]
            if x.get("lat") is None: continue
            out_b.append({k: x.get(k) for k in ("company", "companyUrl", "name", "address", "city", "state", "zip", "phone", "lat", "lon", "url", "aliases")})
        json.dump({"checked": _b.get("checked", ""), "branches": out_b}, open(os.path.join(ROOT, "app", "tools", "parts-branches.json"), "w"), separators=(",", ":"), ensure_ascii=False)
        print("supply-house branches:", len(out_b))
    except Exception as e: print("PROBLEM: parts_branches", e)
# Regional supply houses -> app/tools/parts-regional.json
_rp = os.path.join(ROOT, "data", "parts_regional.json")
if os.path.exists(_rp):
    try:
        _r = json.load(open(_rp))
        json.dump({"checked": _r.get("checked", ""), "distributors": _r.get("distributors", [])}, open(os.path.join(ROOT, "app", "tools", "parts-regional.json"), "w"), separators=(",", ":"), ensure_ascii=False)
        print("regional distributors:", len(_r.get("distributors", [])))
    except Exception as e: print("PROBLEM: parts_regional", e)

json.dump(tm, open(os.path.join(ROOT, "app", "testmodes.json"), "w"), separators=(",", ":"), ensure_ascii=False)
print("testmodes: match", len(tm["match"]), "modes", len(tm["modes"]), "none", len(tm["none"]))

# ---- Recalls & safety notices: data/recalls.json -> app/tools/recalls.json (shape read by app/tools/recalls.js) ----
def _rclean(p): return re.sub(r"[^A-Z0-9?]", "", str(p).upper())
def _generic(m):  # too short / plain number to identify a unit without the brand
    return len(m) < 4 or (m.isdigit() and len(m) <= 5)
_rp = os.path.join(ROOT, "data", "recalls.json")
if os.path.exists(_rp):
    try:
        _rd = json.load(open(_rp))
        _rout, _manual = [], 0
        for e in _rd["recalls"]:
            exact = []
            for m in e.get("exactModels", []):
                c = _rclean(m)
                if c and c not in exact: exact.append(c)
            pre = []
            for m in e.get("models", []):
                c = _rclean(m)
                if c and c not in exact and c not in pre: pre.append(c)
            r = {"id": e["id"], "title": e["title"], "date": e["date"], "agency": e["source"], "source": e["source"],
                 "country": e["country"], "url": e["url"], "brands": e.get("brands", []), "brandNames": e.get("names", []) or ["(unbranded)"],
                 "product": e.get("product") or ", ".join(t.replace("_", " ") for t in e.get("types", [])), "types": e.get("types", []),
                 "hazard": e["hazard"], "remedy": e["remedy"], "contact": e.get("contact", "")}
            for k in ("urlCA", "modelSource", "notes", "units", "conditionalModels", "modelPattern"):
                if e.get(k): r[k] = e[k]
            for k in ("allModels", "requireBrand", "conditional"):
                if e.get(k): r[k] = True
            gen = [m for m in pre + exact if _generic(m.replace("?", ""))]
            if gen and not r.get("allModels"):
                if r["brands"]: r["requireBrand"] = True          # short codes only count with the brand
                else:                                              # no app brand to check: drop the short codes
                    pre = [m for m in pre if m not in gen]; exact = [m for m in exact if m not in gen]
                    if not pre and not exact and not r.get("modelPattern"):
                        r["manual"] = True; _manual += 1         # listed in the recall tool, never auto-matched
            if r.get("allModels") and not (e.get("serialRanges") or e.get("made") or e.get("sold") or e.get("serials")):
                r["manual"] = True; _manual += 1   # brand-wide notice with no serial/date limits: would flag every unit of the brand
            r["models"] = {"prefixes": pre, "exact": exact}
            ser = {"ranges": e.get("serialRanges") or None, "dates": e.get("made") or None}
            if e.get("serialIncomplete"): ser["incomplete"] = True
            if e.get("serials"): ser["text"] = e["serials"]
            if (e.get("sold") or {}).get("to"): ser["soldTo"] = e["sold"]["to"]
            r["serial"] = ser
            _rout.append(r)
        _newest = max(x["date"] for x in _rout)
        json.dump({"generated": _rd.get("generated", ""), "newest": _newest,
                   "source": "CPSC (cpsc.gov / saferproducts.gov API), Health Canada (recalls-rappels.canada.ca) and manufacturer recall pages. Hazard/remedy text paraphrased.",
                   "recalls": _rout}, open(os.path.join(ROOT, "app", "tools", "recalls.json"), "w"), separators=(",", ":"), ensure_ascii=False)
        print("recalls:", len(_rout), "manual-only:", _manual, "newest:", _newest)
    except Exception as e: print("PROBLEM: recalls", e)

# ---- wiring diagrams / board charts: data/wiring.json -> app/wiring.json (compact) ----
_wp = os.path.join(ROOT, "data", "wiring.json")
if os.path.exists(_wp):
    try:
        _w = json.load(open(_wp))["wiring"]
        _urls, _ui, _rows, _bad = [], {}, [], 0
        for e in _w:
            u = e.get("url", "")
            try: _ok = _src(u)
            except Exception: _ok = u
            if not u or not _ok: _bad += 1; continue
            if u not in _ui: _ui[u] = len(_urls); _urls.append(u)
            k = {"wiring": "w", "board": "b", "both": "x"}.get(e.get("kind"), "w")
            m = [re.sub(r"[^A-Z0-9]", "", str(p).upper()) for p in e.get("match") or []]
            m = [p for p in m if len(p) >= 3]
            if not m: continue
            _rows.append([e.get("brand", ""), m, k, e.get("title", ""), _ui[u], e.get("page") or 0])
        json.dump({"u": _urls, "w": _rows}, open(os.path.join(ROOT, "app", "wiring.json"), "w"), separators=(",", ":"), ensure_ascii=False)
        print("wiring:", len(_rows), "entries,", len(_urls), "documents, dropped", _bad)
    except Exception as e: print("PROBLEM: wiring", e)

# ---- startup & combustion targets: data/startup.json -> app/tools/startup.json (read by app/tools/startup-tool.js) ----
_sp = os.path.join(ROOT, "data", "startup.json")
if os.path.exists(_sp):
    try:
        _s = json.load(open(_sp))
        _OFFICIAL = re.compile(r"(^|\.)(cpsc\.gov|energy\.gov|nist\.gov|ahrinet\.org|aga\.org|ansi\.org)$", re.I)
        def _okdoc(u):
            h = u.split("/")[2] if "//" in u else ""
            return u.startswith("https://") and not BAD_HOSTS.search(u) and bool(GOOD.search(h) or ALLOW_PATH.search(u) or _OFFICIAL.search(h))
        _bad_docs = {i for i, d in enumerate(_s["docs"]) if not _okdoc(d["u"])}
        for i in _bad_docs: print("PROBLEM: startup doc not on an allowed host:", _s["docs"][i]["u"])
        _ents = []
        for e in _s["entries"]:
            pre = sorted({_clean(p) for p in e.get("prefixes", []) if len(_clean(p)) >= 3})
            vals = [v for v in e.get("values", []) if v.get("s") not in _bad_docs and v.get("v")]
            tabs = [t for t in e.get("tables", []) if t.get("s") not in _bad_docs]
            if not pre or not (vals or tabs):
                print("PROBLEM: startup entry dropped (no prefixes or sourced values):", e.get("id")); continue
            r = dict(e); r["prefixes"] = pre; r["values"] = vals; r["tables"] = tabs
            r["notes"] = [n for n in e.get("notes", []) if n.get("s") not in _bad_docs]
            _ents.append(r)
        _gen = {}
        for t, g in (_s.get("generic") or {}).items():
            vs = [v for v in g.get("values", []) if v.get("r") and not any(r[0] in _bad_docs for r in v["r"])]
            if vs: _gen[t] = {"title": g.get("title", t), "values": vs}
        json.dump({"checked": _s.get("checked", ""), "note": _s.get("note", ""), "types": _s.get("types", {}), "docs": _s["docs"],
                   "entries": _ents, "generic": _gen}, open(os.path.join(ROOT, "app", "tools", "startup.json"), "w"), separators=(",", ":"), ensure_ascii=False)
        print("startup targets:", len(_ents), "entries,", len(_s["docs"]), "documents, generic types", len(_gen))
    except Exception as e: print("PROBLEM: startup", e)

# ---- line set charge data: data/lineset.json -> app/tools/lineset.json (see scripts/merge_lineset.py) ----
try:
    import importlib.util as _ilu
    _sp = _ilu.spec_from_file_location('merge_lineset', os.path.join(ROOT, 'scripts', 'merge_lineset.py'))
    _ml = _ilu.module_from_spec(_sp); _sp.loader.exec_module(_ml)
    _ml.run(ROOT, GOOD, ALLOW_PATH, BAD_HOSTS)
except Exception as e: print("PROBLEM: lineset", e)

# ---- thermostat identification + installer/test modes: data/tstat_*.json -> app/tools/tstat.json ----
try:
    import importlib.util as _ilu
    _sp = _ilu.spec_from_file_location('merge_tstat', os.path.join(ROOT, 'scripts', 'merge_tstat.py'))
    _mt = _ilu.module_from_spec(_sp); _sp.loader.exec_module(_mt)
    _mt.run(ROOT)
except Exception as e: print("PROBLEM: tstat", e)

# ---- sequence of operation: data/seqop_*.json -> app/tools/seqop.json (read by app/tools/seqop-tool.js) ----
try:
    _sp = _ilu.spec_from_file_location('merge_seqop', os.path.join(ROOT, 'scripts', 'merge_seqop.py'))
    _ms = _ilu.module_from_spec(_sp); _sp.loader.exec_module(_ms)
    _ms.run(ROOT)
except Exception as e: print("PROBLEM: seqop", e)

# ---- unit specs (blower & airflow, gas pressures, readings): data/unitspecs_*.json -> app/tools/unitspecs.json ----
try:
    _sp = _ilu.spec_from_file_location('merge_unitspecs', os.path.join(ROOT, 'scripts', 'merge_unitspecs.py'))
    _mu = _ilu.module_from_spec(_sp); _sp.loader.exec_module(_mu)
    _mu.run(ROOT)
except Exception as e: print("PROBLEM: unitspecs", e)
