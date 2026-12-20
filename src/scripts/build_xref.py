#!/usr/bin/env python3
"""Build app/tools/xref.json: OEM part -> universal replacement cross-reference.

Every row comes from a universal-parts maker's OWN published cross-reference
(chart, catalog or spec sheet). Parsed intermediates live in scripts/xref_src/.
Run:  python3 -I scripts/build_xref.py
"""
import json, re, os, sys, datetime, collections

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'xref_src')
OUT = os.path.join(HERE, '..', 'app', 'tools', 'xref.json')

# ---------------------------------------------------------------- sources
S = {
  'wr_frg':   'https://d1-live.copeland.com/documents/furnace-controls-reference-guide-en-6264134.pdf',
  'wr_cicp':  'https://www.copeland.com/documents/white-rodgers-replacement-parts-for-carrier-icp-branded-equipment-en-7089106.pdf',
  'wr_4853':  'https://media.copeland.com/9ee34fc4-c3b5-459e-a826-b16d003ee850/R-4853%20-%20WR%20Heating%20Season%20Cross%20Ref.pdf',
  'wr_hotrod':'https://copeland.com/documents/hotrod-universal-hot-surface-ignitors-spec-sheet-en-us-3583556.pdf',
  'icm_xref': 'https://www.icmcontrols.com/wp-content/uploads/2026/01/LIAF309-2_CrossRefGuide-1.pdf',
  'icm_oem':  'https://icmcontrols.dd-nyc.co/wp-content/uploads/2026/01/ICM-OEM-Catatlog_LIC042-1_Web.pdf',
  'res_7518': 'https://customer.resideo.com/resources/Techlit/TechLitDocuments/67-0000s/67-7518.pdf',
}
EXTRA = []   # filled by add-on modules (motors etc.), list of row dicts

# ---------------------------------------------------------------- helpers
BRANDMAP = [
  (r'^(carrier|bryant|payne|carrier ?/ ?bryant.*|carrier/icp|totaline)$', 'Carrier'),
  (r'^(icp|heil|heil[- ]quaker|tempstar|arco ?aire?|comfortmaker|comfort maker|keeprite|snyder general(/icp)?|international comfort products)$', 'ICP'),
  (r'^(goodman|goodman ?/ ?amana|goodman/daikin|amana|janitrol( goodman)?|daikin|goodman/amana)$', 'Goodman'),
  (r'^(lennox|lennox industries|armstrong|ducane|aire-?flo|concord)$', 'Lennox'),
  (r'^(rheem|ruud|rudd|rheem ?/ ?ruud|rheem/robertshaw)$', 'Rheem'),
  (r'^(trane|american standard|trane/american standard|trane/american ?standard)$', 'Trane'),
  (r'^(york|york international|luxaire|coleman|coleman/evcon|evcon|johnson controls.*york)$', 'York'),
  (r'^(nordyne|nortek|nortek global hvac.*|intertherm|miller|nordyne/nortek)$', 'Nordyne'),
  (r'^(white-?rodgers|white rodgers|emerson|copeland)$', 'White-Rodgers'),
  (r'^(honeywell|resideo)$', 'Honeywell/Resideo'),
  (r'^(utec|united technologies|united tch|united technologies electronic controls)$', 'UTEC'),
  (r'^(texas inst\.?|texas instruments)$', 'Texas Instruments'),
  (r'^(norton|coorstek ?/ ?norton|norton/ ?st\. ?gobain|saint-gobain|st\. gobain)$', 'Norton'),
  (r'^(icm|icm controls)$', 'ICM Controls'),
  (r'^(weil[- ]mclain)$', 'Weil-McLain'),
  (r'^(cutler[- ]hammer)$', 'Cutler-Hammer'),
  (r'^(itt general|itt general controls)$', 'ITT General Controls'),
  (r'^(wayne comb\.?|wayne combustion|wayne home equip.*)$', 'Wayne'),
  (r'^(dayton|dayton / w\.w\. grainger|grainger)$', 'Grainger/Dayton'),
  (r'^(whirlpool|whirlpool corp\.?)$', 'Whirlpool'),
  (r'^(nortek global hvac formerly nordyne)$', 'Nordyne'),
]
def brand_norm(b):
    b = re.sub(r'\s+', ' ', (b or '').strip())
    b = re.sub(r'^([A-Z]) ([a-z])', r'\1\2', b)           # "T rane" -> "Trane"
    lb = b.lower()
    for pat, out in BRANDMAP:
        if re.match(pat, lb): return out
    return b

def guess_brand(part, default):
    p = part.upper().replace(' ', '')
    if re.match(r'^(CNT\d|D3\d{5}P|X13\d)', p): return 'Trane'
    if re.match(r'^ICM\d', p): return 'ICM Controls'
    if re.match(r'^(HK42|HK32|HK61|HH84|CEPL|CES0|CESO|LH33|EF3\dC)', p): return 'Carrier'
    if re.match(r'^(PCB[A-Z]{2}\d|B1809|B1226|0130F|10207)', p): return 'Goodman'
    if re.match(r'^S1-', p): return 'York'
    if re.match(r'^(\d{2}[A-Z]\d{2}[A-Z]?-\d{3}|\d{2}[A-Z]\d{2}[A-Z]?-\d{3}-\d)', p) and not p.startswith('1'): return 'White-Rodgers'
    if p == '41F-5': return 'Texas Instruments'
    return default

def key(p): return re.sub(r'[^0-9A-Z]', '', p.upper())

def clean_part(p):
    p = re.sub(r'\s+', ' ', p.strip().strip(',;'))
    if re.match(r'^CNT \d+$', p): p = p.replace(' ', '')
    if re.match(r'^\d \d{6,}$', p): p = p.replace(' ', '')
    m = re.match(r'^(\d{2}[A-Z]\d{2}[A-Z]?) (\d{3}[A-Z0-9]{0,3})$', p)   # "36E01 253" -> 36E01-253
    if m: p = m.group(1) + '-' + m.group(2)
    return p

def expand_list(text):
    """Expand OEM list notation: a/b/c, X/S, base + -01, -02, 'X, 01' etc."""
    text = text.replace('\u2013', '-').replace('\u2014', '-')
    text = re.sub(r'(\w)\s*&\s*(-\d)', r'\1, \2', text)
    text = re.sub(r'/\s+', '/', text)
    text = re.sub(r'\bHK42FZ-', 'HK42FZ', text)
    text = re.sub(r'\b([0-9A-Z]+-[0-9A-Z-]{4,}) (?=[0-9A-Z]+-[0-9A-Z-]{4,}\b)', r'\1, ', text)
    toks = [t.strip() for t in re.split(r',|;', text) if t.strip()]
    out = []; prev = None
    for t in toks:
        t = t.strip().rstrip('.')
        t = re.sub(r'^=', '', t)
        t = re.sub(r'\((S)\)$', r'/S', t)
        if '/' in t and not re.search(r'\s', t):
            parts = t.split('/'); base = parts[0]; out.append(base); prev = base
            for s in parts[1:]:
                s = s.strip()
                if not s: continue
                if s == 'S': out.append(base + 'S'); continue
                if re.match(r'^\d+[A-Z]+$', s) and base.endswith(re.match(r'^\d+', s).group(0)):
                    out.append(base + re.sub(r'^\d+', '', s)); continue
                if len(s) < len(base): out.append(base[:len(base) - len(s)] + s)
                else: out.append(s)
            continue
        if re.match(r'^-[0-9A-Z]+$', t) and prev:
            out.append(re.sub(r'-[^-]+$', '', prev) + t); continue
        if re.match(r'^\d{1,3}[A-Z]?$', t) and prev and len(prev) > 4:
            # "56L83, 01" -> 56L8301 ; "CEPL130591-01, 41" -> CEPL130591-41
            if '-' in prev and len(prev.split('-')[-1]) == len(t): out.append(prev.rsplit('-', 1)[0] + '-' + t)
            else: out.append(prev + t)
            continue
        m = re.match(r'^([A-Z]{1,3})(\d{3,})$', t)
        if m and prev and len(t) <= 6 and len(prev) > len(t) + 2 and m.group(1) in prev:
            i = prev.rfind(m.group(1)); out.append(prev[:i] + t); continue
        out.append(t); prev = t
    return [clean_part(x) for x in out if re.search(r'\d', x)]

ROWS = []   # (oem, oemBrand, part type, uBrand, uPart, note, src, models)
def add(oems, oem_brand, ptype, ubrand, upart, note, src, models=None, guess=True):
    if isinstance(oems, str): oems = expand_list(oems)
    for o in oems:
        o = clean_part(o)
        if not o or key(o) == key(upart): continue
        b = guess_brand(o, oem_brand) if guess else oem_brand
        ROWS.append((o, brand_norm(b) or 'Not stated', ptype, ubrand, upart, note, src, models or []))

# ================================================================ 1. White-Rodgers furnace controls reference guide (R-4952-3)
FRG_TYPE = {}
frg = json.load(open(os.path.join(SRC, 'frg.json')))
FRG_NOTE = {
 '50A55-743':'Direct OEM replacement IFC, single stage, PSC','50M56-707':'Direct OEM replacement IFC, single stage, PSC',
 '50M56-743':'Direct OEM replacement IFC, single or two-stage, PSC','50T35-743':'Direct OEM replacement IFC, single stage, PSC',
 '50X57D-707':'Direct OEM replacement IFC, single stage, PSC/ECMx','50X57D-743':'Direct OEM replacement IFC, single stage, PSC/ECMx',
 '50C51-707':'Direct OEM replacement IFC, two-stage, variable speed','50M58-707':'Direct OEM replacement IFC, two-stage, ECMx',
 '50M58D-743':'Direct OEM replacement IFC, two-stage, 2-speed/ECMx','50M56U-751':'Carrier/ICP replacement IFC, single stage, PSC, 120V HSI',
 '21V51D-751':'Carrier/ICP replacement IFC, two-stage, PSC/variable speed/ECMx (harness for ICP)','50M56D-751':'Carrier/ICP replacement IFC, single stage, PSC',
 '50A65-5165':'Trane replacement IFC, single stage, 80V ignitor, PSC','50A55-3797':'Trane replacement IFC, single stage, PSC',
 '50M56D-820':'Trane replacement IFC, single stage, PSC','50H47D-820':'Trane replacement IFC, single stage, ECMx','50H47D-821':'Trane replacement IFC, single stage, ECMx',
 '50H47D-822':'Trane replacement IFC, single stage, ECMx','50H47D-823':'Trane replacement IFC, single stage, ECMx','50M48D-820':'Trane replacement IFC, two-stage, ECMx',
 '50M48D-821':'Trane replacement IFC, two-stage, ECMx','50V41D-820':'Trane replacement IFC, two-stage, variable speed','50V44D-820':'Trane replacement IFC, two-stage, variable speed',
 '50V54-820':'Trane replacement IFC, two-stage, variable speed, includes 120V ignitor','50A66-743':'Lennox replacement IFC, single stage, 80V ignitor, PSC',
 '21D83M-843':'Lennox replacement kit, single stage, 80V ignitor, PSC','50M56U-801':'Lennox replacement IFC, single stage, PSC','50A56-956':'York replacement IFC, single stage, PSC',
}
for model, d in frg.items():
    add(d['replaces'], d['oemBrand'], 'control board', 'White-Rodgers', model, FRG_NOTE.get(model, 'Integrated furnace control'), S['wr_frg'])

# ================================================================ 2. White-Rodgers parts for Carrier/ICP equipment (R-4838-1)
C = S['wr_cicp']
add('1172550, 1183599, 1184594, 1184783, 1186024, 1186115, 325878-751, CEPL130437-01, CEPL130437-01-1, CEPL130438-01, CEP130590-01, CEPL131004, CEPL131004-02, CEPL131004-20, CEPL131004-20-ICP, CEPL131012-01, CEPL131012-01-1, CEPL131012-02, CEPL131012-02-1, CEPL131012-20, HK42F004, HK42FZ007, HK42FZ008, HK42FZ009, HK42FZ011, HK42FZ013, HK42FZ016, HK42FZ018, HK42FZ034, HK42FZ036, HK42FZ045, HK42FZ061, HK42FZ062',
    'Carrier', 'control board', 'White-Rodgers', '50M56U-751', 'Carrier/ICP replacement IFC; single stage, 120V HSI, PSC', C)
add('784-83-10H, 784-9-I, CESO110020, CES011048, CESO110057-00, CESO110057-01, CESO110057-02, HH84AA016, PCB1201-2A',
    'Carrier', 'control board', 'White-Rodgers', '50M56D-751', 'Carrier/ICP replacement IFC; single stage, 120V HSI, PSC', C)
add('1172551, 1172809, 1184408, 325879-751, CEPL130455-01, CEPL130591-01, CEPL130591-41, CEPL130948-01, CEPL130948-02, CEPL131043-01, HK42FZ005, HK42FZ010, HK42FZ015, HK42FZ017, HK42FZ019, HK42FZ020, HK42FZ028, HK42FZ040, HK42FZ041',
    'Carrier', 'control board', 'White-Rodgers', '21V51D-751', 'Carrier/ICP replacement IFC; two-stage, PSC/variable speed/ECMx; harness included for ICP', C)
add('1183386, 1184412, CEPL130934-01, CEPL130934-02, CEPL131011-01, CEPL131011-02, HK42FZ027, HK42FZ033, HK42FZ039, HK42FZ047',
    'Carrier', 'control board', 'White-Rodgers', '50X57-843', 'Universal IFC designed for Carrier mounting; single stage, 120V HSI, ECMx', C)
add('1000167, 1005651, 1011449, 1147039, 1147669, 1147711, 1150558, 1650278, 1665151, 1665207, 16665241, 35605605115, LH33CM600, LH33CZ007, LH33CZ010, LH33EP040, LH33WP001, LH33WP001A',
    'Carrier', 'ignition module', 'White-Rodgers', '50D50U-843', 'ALL-SPARK universal non-integrated module; 24V intermittent pilot or DSI', C)
add('1008773, 1008786, 1009836, 1009837, 1009838, 1010031, 1011179, 1011543, 1011927, 1012106, 1012358, 1014460, 1084197, 1150489, 1160192, 1170063, 1138-83-200A, 1138-200, CAR20054502, HQ1008773HW, HQ1008786HW, HQ1009836HW, HQ1009837HW, HQ1009838HW, HQ1010031HW, HQ1011179HW, HQ1011543HW, HQ1011927HW, HQ1012106HW, HQ1012358HW, HQ1084197HW, HQ1170063HW',
    'Carrier', 'fan timer', 'White-Rodgers', '50F06-843', 'Universal electronic fan timer, PSC', C)
add('EF32CW206, EF32CW210', 'Carrier', 'gas valve', 'White-Rodgers', '36J24-614', 'HSI/DSI, single stage, slow opening, 1/2" x 1/2", 90° bottom outlet; LP kit included', C)
add('EF33CW180, EF33CW192', 'Carrier', 'gas valve', 'White-Rodgers', '36J55-614', 'HSI/DSI, two-stage, slow opening, 1/2" x 1/2", 90° bottom outlet; LP kit included', C)
add('1162470, EF32CB197A, EF32CB198A, EF32CW183, EF32CW183A, EF32CW233, EF32W184', 'Carrier', 'gas valve', 'White-Rodgers', '36C94-303', 'Cycle pilot, single stage, fast opening, 3/4" straight thru; LP kit and reducer bushings included', C)
add('1008751, 1008752, 1009089, 1009090, 1009093, 1009094, 1010988, 1011024, 1011421, 1096725, 1170429, 1170430, HQ1008751HW, HQ1008752HW, HQ1009089HW, HQ1009090HW, HQ1009093HW, HQ1009094HW, HQ1010988HW, HQ1011024HW, HQ1011421HW, HQ1096725HW, HQ1170429HW, HQ1170430HW',
    'Carrier', 'gas valve', 'White-Rodgers', '50I56D-905', 'Intelligent-valve retrofit kit: IP gas valve + single-stage IFC + 120V nitride ignitor/flame sensor', C)
add('535-733B, 535-740, 535-740A, 740A, AP5641413, CAR1830620, CARL38999, LH33JZ053, LH680005, P671-1406', 'Carrier', 'pilot assembly', 'White-Rodgers', '791P-751KT1', 'Pilot burner assembly, 30 VAC', C)
add('1172827, 1179161, 1190383, 1176920, 1184322, LH680534, LH33WZ511, LH33WZ515, LH33WZ517, LH680012, LH680014, LH33WZ520, LH33WZ521', 'Carrier', 'flame sensor', 'White-Rodgers', '790-751A1', 'Flame sensor, 73° bend, high-temperature rod', C)
add('1176919, 50PK74, LH33ZG001', 'Carrier', 'hot surface igniter', 'White-Rodgers', '789A-751A1', 'Nitride, 120 VAC, 9.25" leads, Carrier/ICP connector', C)
add('331930-751, LH33ZS001, LH33ZS001A, LH33ZS002, LH33ZS002A, LH33ZS003, LH33ZS003A, LH33ZS004', 'Carrier', 'hot surface igniter', 'White-Rodgers', '789A-751KT1', 'Nitride upgrade for carbide, 120 VAC, 9.25" leads; for 33-1/3" furnaces', C)
add('332505-751, LH33ZS001, LH33ZS001A, LH33ZS002, LH33ZS002A, LH33ZS003, LH33ZS003A, LH33ZS004', 'Carrier', 'hot surface igniter', 'White-Rodgers', '789A-751KT2', 'Nitride upgrade for carbide, 120 VAC, 9.25" leads; for 40" furnaces', C)
add('1380654, 1380672, 1380680, LH33ZS001, LH33ZS001A, LH33ZS002, LH33ZS002A, LH33ZS003, LH33ZS003A, LH33ZS004', 'Carrier', 'hot surface igniter', 'White-Rodgers', '767A-370', 'Carbide, 120 VAC, 5.25" leads, OEM material', C)
add('1005-83-166A, 1172975, 1171734, CEPL130541-01, CEPL130658-01-1, CES0130003-01, HK61EA002, HK61EA006, HK61EA010', 'Carrier', 'air handler control', 'White-Rodgers', '48M55-751', 'Air handler control, PSC or ECMx', C)
add('1005-83-166A, 1171734, CEPL130541-01, CES013003-01, HK61EA002, HK61EA006', 'Carrier', 'air handler control', 'White-Rodgers', '48P55-751', 'Air handler control, PSC; selectable blower off-delay', C)
# note: the defrost list in this PDF repeats 1008751/1008752/1009089 from the valve-kit list; omitted as a layout error
add('1050-83-7B, 1084-83-100A, 1085843, 1087515, 1160717, 1171803, 1173425, 1173696, 1177927, 1185790, 150-83-6A, 621-500, 621-505, 621-509, 621-83-550D, 621-83-550H, 621-83-550L, CEBD410104-02, CEBD430524-22, CEBD430524-24A, CEPL110104-02, CEPL130433-01, CEPL130433-02, CEPL130524-21, CEPL130524-22, CEPL130547-01, CES0110063-00, CES0110063-01, CES0110063-02, CES0110063-02A, CES0130024-00, CES0130024-01, CES0130049-00, CES0130076, DDL-30011-ICP, DTL-300000-ICP, HK25SZ359A, HK32EA001, HK32EA003, HK32EA007, HK32EA008, HK32FA003, HK32FA006, HQ1052757EX, HQ1086070, HQ108671RC, HQ1087953RC, HQ1987953',
    'Carrier', 'defrost board', 'White-Rodgers', '47D01U-843', 'Universal single-stage heat pump defrost control; selectable demand or timed; one-button Carrier setup', C)
add('1050699, 1050839, 1059574, 1091261, 1149650, 1150015, 1172472, 3100-15Q228, HN51CB024, HN51DC024, HN51JD024, HN51JD026, HN51KB024, HN51KC024, HN52KC024, HN52KD020, HN52KD025, HN52TC024, HN52TC040, P282-0311, P282-0321',
    'Carrier', 'contactor', 'White-Rodgers', '49M11-843', 'SureSwitch sealed contactor upgrade; 24VAC or 120/208/240VAC coil; up to 5 ton/40A, 1/1.5/2 pole', C)

# ================================================================ 3. White-Rodgers heating season cross reference (R-4853-4), ~6,700 rows
CAT = {'gasvalve':'gas valve','smartvalve':'gas valve','ign.module':'ignition module','furnacectl.':'control board',
       'defrostctl.':'defrost board','ignitor':'hot surface igniter','flamesensor':'flame sensor','contactor':'contactor',
       'fanblowerctl.':'fan timer','airhandlerctl.':'air handler control','pilotcontrol':'pilot assembly',
       'rtucontrol':'RTU control','timedelay':'time delay relay'}
UNOTE = {'50M56X-843':'Universal single-stage IFC, PSC & ECMx, 120V ignitor included','50A55-843':'Universal single-stage IFC, PSC',
 '50M56U-843':'Universal single-stage IFC, PSC','50A65-843':'Universal single-stage IFC, PSC, 80V ignitor','21M51U-843':'Universal two-stage IFC, PSC, 120V ignitor included',
 '21V51U-843':'Universal two-stage IFC, variable speed, 120V ignitor included','50F06-843':'Universal electronic fan timer, PSC',
 '50E47U-843':'Universal non-integrated HSI module, 24/120/240V ignitor','50E47-843':'Universal non-integrated HSI module, 120V',
 '50D50U-843':'ALL-SPARK universal IP/DSI module','47D01U-843':'Universal heat pump defrost control','21D64-2':'HotRod universal nitride ignitor kit (120V)',
 '21D64-44':'HotRod EX universal nitride ignitor kit','36H32-423':'Universal 1/2" gas valve, standing pilot','36J22-214':'Universal 1/2" gas valve, HSI/DSI',
 '36H32-214':'Universal gas valve, HSI/DSI','36H32-304':'Universal gas valve, intermittent pilot','36H64-463':'Universal two-stage gas valve',
 '760-401':'Universal flame sensor','790-843A1':'Universal premium flame sensor','790-843A5PK':'Universal premium flame sensor (5-pack)'}
def cat_norm(c):
    c0 = c
    for k in sorted(CAT, key=len, reverse=True):
        sq = re.sub(r'\s+', '', c).lower()
        if sq.startswith(k): return CAT[k], c0.replace(' ', '')[len(k):]
    return None, ''
r4853 = json.load(open(os.path.join(SRC, 'r4853.json')))
skipped4853 = 0
for r in r4853:
    pt, spill = cat_norm(r['cat'])
    if not pt: skipped4853 += 1; continue
    brand = (spill + r['brand']).strip()
    reps = [re.sub(r'[\s\\]+', '', x) for x in r['repl']]
    reps = [x for x in reps if re.match(r'^[0-9A-Z][-0-9A-Z]+$', x)]
    part = r['part']
    parts = part.split(' ') if re.match(r'^\d{6,} \d{6,}$', part) else [part]
    for u in reps:
        add(parts, brand, pt, 'White-Rodgers', u, UNOTE.get(u, ''), S['wr_4853'], guess=False)

# ================================================================ 4. HotRod spec sheet (21D64-2 / 21D64-44)
for r in json.load(open(os.path.join(SRC, 'hotrod.json'))):
    for u in ('21D64-2', '21D64-44'):
        if r.get(u): add([r['part']], r['brand'], 'hot surface igniter', 'White-Rodgers', u, UNOTE[u], S['wr_hotrod'], guess=False)

# ================================================================ 5. ICM Controls cross reference guide (LIAF309-2)
ICM_SECT = {'DEFROST CONTROLS':'defrost board','DEMAND DEFROST CONTROLS':'defrost board','FAN BLOWER CONTROLS':'fan timer',
            'FURNACE CONTROL BOARDS':'control board','GAS IGNITION CONTROLS':'ignition module','GAS IGNITION CONTROLS (Continued)':'ignition module',
            'OIL BURNER PRIMARY CONTROL':'oil primary'}
ICM_NOTE = {'ICM2812-KIT':'ICM universal furnace board kit','ICM2812':'ICM universal furnace board','ICM2918':'ICM universal intermittent-pilot ignition module',
            'ICM300':'ICM universal defrost timer','ICM3000':'ICM demand defrost control','ICM321':'ICM defrost control','ICM350':'ICM defrost control',
            'ICM1501':'ICM oil primary','ICM1502':'ICM oil primary','ICM1503':'ICM oil primary'}
ICM_PART = re.compile(r'^(ICM\d{3,4}[A-Z]?(-KIT|-ENC|-\d{3}-\d{3})?|ICM2910-\d{3}-\d{3})$')
def parse_icm(text, src):
    sect = None; cur = None; n = 0
    def flush(c):
        nonlocal n
        if not c or not sect: return
        oem_txt = ', '.join(c['oem']); ums = c['u']
        oem_txt = re.sub(r'\b(ALL BCC1.*?including)\b', '', oem_txt, flags=re.I)
        m = re.match(r'^([A-Z0-9]+): (.*)$', oem_txt)
        if m:  # "R8184G: 4009, 1138" style
            oem_txt = ', '.join(m.group(1) + x.strip() for x in m.group(2).split(','))
        oem_txt = re.sub(r'(\w+) \(([^)]*)\)', lambda mm: mm.group(2), oem_txt)   # G776 (63K2401,...) -> list
        for u in ums:
            add(oem_txt, c['brand'], ICM_SECT[sect], 'ICM Controls', u, ICM_NOTE.get(u, ''), src)
            n += 1
    for line in text.split('\n'):
        s = line.strip()
        if s in ICM_SECT or re.match(r'^[A-Z /&()–-]+$', s) and len(s) > 6 and ':' not in s:
            flush(cur); cur = None
            sect = s if s in ICM_SECT else None
            continue
        if not sect: continue
        if s.startswith('For ') or 'Scan Here' in s or 'Universal' in s and ':' not in s: flush(cur); cur = None; continue
        m = re.match(r'^([A-Z][A-Z &/().\'-]+?):\s*(.*)$', s)
        if m:
            flush(cur); cur = {'brand': m.group(1).title(), 'oem': [], 'u': []}; s = m.group(2)
        if cur is None: continue
        for t in re.findall(r'\bICM\d[0-9A-Z]*(?:-KIT|-ENC|-\d{3}-\d{3})?\b', s):
            if ICM_PART.match(t) and t not in cur['u']: cur['u'].append(t)
        rest = re.sub(r'\bICM\d[0-9A-Z]*(?:-KIT|-ENC|-\d{3}-\d{3})?\b', ' ', s)
        rest = re.sub(r'\bPLUS\+', ' ', rest).strip(' ,')
        if rest: cur['oem'].append(rest)
    flush(cur)
    return n
icm_txt = open(os.path.join(SRC, 'icm_liaf309.txt')).read()
# rejoin "comma lists" broken by token split: rebuild with commas
icm_txt = icm_txt.replace('WWHHIITTEE--RROODDGGEERRSS:: 9900--662211', 'WHITE-RODGERS: 90-621').replace('WWAAGGNNEERR//DDIIVVEERRSSIITTEECCHH:: AADDMM--22', 'WAGNER/DIVERSITECH: ADM-2')
parse_icm(icm_txt, S['icm_xref'])

# ICM OEM catalog (LIC042-1): long ICM2812-KIT / ICM2918 lists not in the short guide
K = S['icm_oem']
add('10207701, 10207704, 10207706, 10207710, 10207714, 10207717, 10207718, 10207719, 10207720, 0130F00005, 0130F00005S, 0130F00006, 0130F00006S, 102077-02, 102077-03, 102077-04, 102077-09, 10207720S, B1809926, B1809926S, PCB00109, PCBBF109, PCBBF110, PCBBF110S, PCBBF112, PCBBF112S, PCBBF122, PCBBF122S, PCBBF123, PCBBF123S, PCBBF132, PCBBF132S, PCBBF134, PCBBF135, PCBBF136, PCBBF138',
    'Goodman', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('HK42FZ004, HK42FZ007, HK42FZ008, HK42FZ009, HK42FZ011, HK42FZ016', 'Carrier', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('G951ADB-1401, G951ADB-1401C, G951ADB1402, G951ADB-1403, G951AEB-1403, 265901, 265902, 539617, 52537074000, 52537077000, 031-00662, 031-00662-700, 031-01250-700, 031-01266-700, 031-01284-000, 031-01973-000, 031-09166-000, 331-01933-000, 331-01972-000, 331-09167-000, S1-03100662000, S1-03101250000, S1-03101266000, S1-03101267000, S1-03101267001, S1-03101284000, S1-03101933000, S1-03101972000, S1-03101973000, S1-03109167000, S1-33102956000, S1-33103010000',
    'York', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'] + ' (Coleman/Evcon/Luxaire/York)', K)
add('1214201, 100925-01, 100925-02, 100925-03, 10M93, 10M9301, 12L6901, 17W92, 17W9201, 23W51, 23W5101, 30W25, 30W2501, 32M8801, 56L84, 56L8401, 69M08, 69M0801, 69M15, 69M1501, X4459, X445901',
    'Lennox', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('624557, 624564, 624591, 624628, 902378, 902696, 903106, 624631, 624631A, 710128A', 'Nordyne', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('624631', 'Nordyne', 'control board', 'ICM Controls', 'ICM2805A', 'ICM direct replacement furnace board', K)
add('695-200, 62-24045-01, 62-24046-01, 62-24084-82, 62-24268-01, 62-24268-02, 62-24268-03', 'Rheem', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('41F-5, 61F3, 6DT-1, 6DT-2, 350486, 350836', 'Texas Instruments', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('D330927P01, D330930P01, D330934P01, D340035P01, D340774P01, D341213P01, D341396P01, CNT02789, CNT02891, CNT03076, CNT03798, CNT03799, CNT05164, CNT05165, D341122P01, D341235P01, D341235P03, D341396P04, D341396P05',
    'Trane', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('1012-83-9336A, 1012-83-9337A, 1012-925A, 1012-925B, 1012-925C, 1012-933D', 'UTEC', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('8068142, 8068561, 8068563, 99958174, 99958175', 'Whirlpool', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('50A50-110, 50A50-111, 50A50-112, 50A50-113, 50A50-130, 50A50-131, 50A50-142, 50A50-143, 50A50-205, 50A50-206, 50A50-207, 50A50-208, 50A50-209, 50A50-210, 50A50-215, 50A50-216, 50A50-229, 50A50-230, 50A50-240, 50A50-241, 50A50-245, 50A50-285, 50A50-286, 50A50-288, 50A50-295, 50A50-296, 50A50-298, 50A50-405, 50A50-406, 50A50-407, 50A50-408, 50A50-438, 50A50-471, 50A50-472, 50A50-473, 50A50-474, 50A50-475, 50A50-571, 50A55-143, 50A55-241, 50A55-245, 50A55-250, 50A55-285, 50A55-286, 50A55-288, 50A55-289, 50A55-3797, 50A55-438, 50A55-474, 50A55-476, 50A55-480, 50A55-486, 50A55-571, 50A55-743, 50A55-843, 50A56-242, 50A56-243, 50A56-956, 50A65-120, 50A65-121, 50A65-143, 50A65-288, 50A65-289, 50A65-474, 50A65-475, 50A65-476, 50A65-5165, 50A65-843, 50A66-122, 50A66-123, 50A66-743, 50M56-281, 50M56-289, 50M56-291, 50M56-743, 50T35-730, 50T35-743, 50T55-288, 50T55-289',
    'White-Rodgers', 'control board', 'ICM Controls', 'ICM2812-KIT', ICM_NOTE['ICM2812-KIT'], K)
add('S8610U, S86A1001, S86A1019, S86A1027, S86A1035, S86B1009, S86B1017, S86B1025, S86C1007, S86C1015, S86C1031, S86C1049, S86C1056, S86D1005, S86D1021, S86E1002, S86E1010, S86E1028, S86E1036, S86E1044, S86E1051, S86E1069, S86E1077, S86E1101, S86E1119, S86E1127, S86F1000, S86F1018, S86F1026, S86F1042, S86F1059, S86F1067, S86F1075, S86F1083, S86F1091, S86G1008, S86G1016, S86G1032, S86G1057, S86G1073, S86H1006, S86H1022, S86H1048, S86H1089, S86H1097, S86H1105, S86H1121, S86H1147, S90A1005, S90B1003, S90B1011, S8600A1001, S8600B1009, S8600C1015, S8600F1000, S8600F1034, S8600F1042, S8600H1006, S8600H1022, S8600H1048, S8600H1055, S8600H1089, S8600H1105, S8600M1005, S8600M1013, S8610A1009, S8610B1007, S8610B1015, S8610C1005, S8610F1008, S8610F1016, S8610F1024, S8610F1032, S8610H1012, S8610H1038, S8610H1046, S8610H1053, S8610H1079, S8610M1003, S8610M1029, S8620H1028',
    'Honeywell/Resideo', 'ignition module', 'ICM Controls', 'ICM2918', ICM_NOTE['ICM2918'], K)
add('1003-3, 1003-300', 'UTEC', 'ignition module', 'ICM Controls', 'ICM2918', ICM_NOTE['ICM2918'], K)
add('IPI-24-00', 'Camstat', 'ignition module', 'ICM Controls', 'ICM2918', ICM_NOTE['ICM2918'], K)
add('05-203025-005, 05-203026-005', 'Fenwal', 'ignition module', 'ICM Controls', 'ICM2918', ICM_NOTE['ICM2918'], K)
add('780-715, 780-735, 780-737, SP715, SP715A, SP735, SP735D, SP735L, 715U', 'Robertshaw', 'ignition module', 'ICM Controls', 'ICM2918', ICM_NOTE['ICM2918'], K)
add('CSA35A-617R, CSA35A-618R, CSA42A-600R, CSA42A-601R, CSA42A-603R, CSA42A-604R, CSA43A-600R, CSA44A-600R, CSA45A-601R, CSA45A-602R, CSA46A-600R, CSA48A-600R, CSA49A-600R, CSA49A-605R, CSA51A-601R, CSA52A-600R, G60AAA-1, G60AAG-1, G60AAG-3, G60AAG-4, G60AAG-5, G60AAG-6, G60CAA-1, G60CAA-3, G60CAG-1, G60CAG-2, G60CAG-3, G60CAG-4, G60CAG-5, G60CAG-6, G60CAG-7, G60CAG-8, G60CAG-9, G60CBA-1, G60CBA-3, G60CBG-1, G60CBG-10, G60CBG-11, G60CBG-14, G60CBG-16, G60CBG-17, G60CBG-3, G60CBG-4, G60CBG-9, G60CCA-1, G60CCG-1, G60CPG-1, G60DBG-1, G60DCG-1, G60DCG-2, G60PAG-1, G60PAG-2, G60PAG-3, G60PAG-4, G60PAG-5, G60PAG-6, G60PAJ-1, G60PAK-1, G60PAK-2, G60PFH-1, G60PFH-2, G60PFL-1, G60PFQ-1, G60PVL-1, G60QAG-2, G60QAG-3, G60QAK-1, G60QBG-1, G60QBG-2, G60QBG-3, G60QBG-4, G60QBG-5, G60QBG-6, G60QBG-7, G60QBG-8, G60QBG-9, G60QBH-1, G60QBK-1, G60QBK-3, G60QBL-1, G60QBL-2, G60QCG-1, G60QCJ-1, G60QCL-1, G60QDG-1, G60QFL-1, G60QHL-1, G60QJL-1, G60QLG-1, G60QPL-1, G60QRH-1, G60QRL-1, G60QRL-2, G60QRL-3, G60QSL-1, G60QTH-1, G60QTL-1, G60RAG-1, G60RAK-1, G60RBG-1, G60RBG-2, G60RBG-3, G60RBK-1, G60RBK-2, G60RCG-2, G60RCJ-1, G60RDG-1, G60RDK-1, G60RGL-1, G60RHL-1, G60RHP-1, G60RPL-1, G60RSL-1, G60ZAG-1, G65BBG-1, G65BBG-2, G65BBG-3, G65BBG-4, G65BBG-5, G65BBG-6, G65BBG-7, G65BBG-8, G65BBM-1, G65BBM-2, G65BBM-3, G65BBM-4, G65BCG-1, G65BCM-1, G65BFG-1, G65BFM, G65BKG-1, G65BKG-2, G65BKG-3, G65BKM-1, G65BKM-2, G65BKM-3, G65DBG, G65DBM-1, G65DBM-3, G65DCM-1, G65DFG, G65DFM-1, G65DKG, G65DKM, G65FBG, G65FFG, G65FKG, G66AG-1, G66BG-1, G66MG-1, G66NG-1, G67AG-3, G67AG-4, G67AG-7, G67AG-8, G67BG-2, G67BG-3, G67BG-4, G67BG-5, G67MG-1, G67MG-4, G67NG-2, G600AX-1, G600AY-1, G600MX-1, G600NX-1, G600RX-1, G670AW-1, G770MGA-1, G770MGA-2, G770MGC-1, G770MGC-2, G770MGC-3, G770MHA-1, G770NGA-1, G770NGC-4, G770NGC-5, G770NGC-6, G770NGC-7, G770RGA-1, G770RHA-1, G770MHA-2, G770MHC-1, G770NHA-1, G770NHC-1, G770RHA-2',
    'Johnson Controls', 'ignition module', 'ICM Controls', 'ICM2918', ICM_NOTE['ICM2918'], K)

# ================================================================ 6. Resideo Heating & Cooling Parts Cross-Reference (67-7518)
def res_type(u, page):
    if u.startswith(('VR', 'VS', 'SV')): return 'gas valve'
    if u.startswith(('S8610', 'S8910')): return 'ignition module'
    if u.startswith('S9200'): return 'control board'
    if u.startswith(('Q3200', 'Q4100')): return 'hot surface igniter'
    if u.startswith(('Q313', 'Q314')): return 'thermocouple'
    if u.startswith(('Q345', 'Q348', 'Q3451')): return 'pilot assembly'
    if u.startswith('L4064'): return 'fan/limit control'
    if u.startswith('R7284'): return 'oil primary'
    if u.startswith(('L4006', 'L4008', 'L6006', 'L6008', 'L6081', 'L7224', 'L8124', 'L8148')): return 'aquastat'
    if u.startswith('DP'): return 'contactor'
    return None
RNOTE = {'S9200U1000':'Resideo universal single-stage 120V HSI integrated furnace control','S8610U3009':'Resideo universal intermittent pilot module',
 'S8910U3000':'Resideo universal hot surface ignition module','Q3200U1004':'Glowfly universal silicon nitride HSI (unit)','Q3200U2002':'Glowfly universal silicon nitride HSI (6-pack)',
 'VR8345M4302':'Resideo universal intermittent pilot / HSI gas valve','VR8300M4406':'Resideo universal standing pilot gas valve','VR8345Q4563':'Resideo universal two-stage gas valve',
 'VR8245M2530':'Resideo universal gas valve','VR8215S1503':'Resideo universal gas valve','VS820M1309':'Resideo universal gas valve',
 'R7284U1004':'Resideo universal digital oil primary','R7284B1024':'Resideo direct-replacement oil primary'}
for r in json.load(open(os.path.join(SRC, 'resideo_677518.json'))):
    for u in dict.fromkeys(r['universal']):
        pt = res_type(u, r['page'])
        if not pt: continue
        mfr = r['mfr'].split(',')[0].strip()
        if mfr in ('Other Manufacturers', ''): mfr = guess_brand(r['part'], '')
        add([r['part']], mfr, pt, 'Honeywell/Resideo', u, RNOTE.get(u, ''), S['res_7518'], guess=False)

# ================================================================ 7. add-on modules (motors, pressure switches, ...)
for fn in sorted(os.listdir(SRC)):
    if fn.startswith('rows_') and fn.endswith('.json'):
        doc = json.load(open(os.path.join(SRC, fn)))
        for k, v in doc.get('sources', {}).items(): S[k] = v
        for r in doc['rows']:
            add(r['oem'] if isinstance(r['oem'], list) else r['oem'], r['oemBrand'], r['part'], r['brand'], r['upart'],
                r.get('note', ''), S.get(r['src'], r['src']), r.get('models'), guess=r.get('guess', False))

# ================================================================ rules
RULES = json.load(open(os.path.join(SRC, 'rules.json'))) if os.path.exists(os.path.join(SRC, 'rules.json')) else []

# ================================================================ assemble
items = collections.OrderedDict()
for o, b, pt, ub, up, note, src, models in ROWS:
    k = (key(o), pt)
    it = items.get(k)
    if not it:
        it = items[k] = {'oem': o, 'oemBrand': b, 'part': pt, 'universal': []}
    elif it['oemBrand'] != b and b and b not in it['oemBrand'].split(' / '):
        CTRL = ('White-Rodgers', 'Honeywell/Resideo', 'Robertshaw')
        if it['oemBrand'] in CTRL and b not in CTRL: it['oemBrand'] = b   # equipment brand beats control maker label
        elif b in CTRL: pass
        elif len(it['oemBrand'].split(' / ')) < 2: it['oemBrand'] += ' / ' + b
    if models:
        ms = it.setdefault('oemModels', [])
        for m in models:
            m = re.sub(r'[^0-9A-Z]', '', m.upper())
            if len(m) >= 3 and m not in ms: ms.append(m)
    if not any(u['brand'] == ub and u['part'] == up for u in it['universal']):
        e = {'brand': ub, 'part': up}
        if note: e['note'] = note
        e['source'] = src
        it['universal'].append(e)
out = {'checked': datetime.date.today().isoformat(),
       'note': 'OEM part -> universal replacement, taken only from the universal makers\' own cross-reference charts/catalogs (source per row). Always confirm voltage, mounting, connector, rotation and ratings against the failed part before installing.',
       'items': sorted(items.values(), key=lambda i: (i['part'], key(i['oem']))),
       'rules': RULES}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w') as f: json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
c = collections.Counter(i['part'] for i in out['items'])
cs = collections.Counter(u['source'] for i in out['items'] for u in i['universal'])
print('items', len(out['items']), 'rows', len(ROWS), 'skipped4853', skipped4853, 'bytes', os.path.getsize(OUT))
for k, v in c.most_common(): print(f'  {v:6d}  {k}')
for k, v in cs.most_common(): print(f'  {v:6d}  {k}')
