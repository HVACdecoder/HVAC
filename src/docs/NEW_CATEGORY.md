# Adding a new equipment category (boilers, generators) — shared brief

HVAC Tools (/home/claude/hvac) needs full coverage for a new category, matching what HVAC equipment has:
1. Error/alarm codes — data/codes_<category>.json in SCHEMA.md format (brands[] → equipment[] with "type":
   "boiler" or "generator", models, codeDisplay, codes[] {code,title,meaning,causes,checks,severity}).
   Reuse brand ids already in app/data.json / app/decoders.json where the company already exists (e.g. navien,
   rinnai, bosch (Buderus), aosmith (Lochinvar), bradford-white, generac…); otherwise new short ids.
2. Test / diagnostic modes — data/testmodes_<category>.json (TESTMODE_SCHEMA.md): match (equipment id → model prefixes)
   and modes (service menus, manual test/exercise modes, burner/pump tests, forced high/low fire for combustion
   setup, transfer-switch tests…). Documented, non-bypass procedures only, with the manufacturer's warnings.
3. Stored codes — data/storedcodes_<category>.json (STORED_CODES.md): for every equipment entry, whether the
   control stores faults (full history / last N / current only / none) and exactly how to view (and clear) them.
   Leave out what you can't verify (the app shows "Unverified").
4. Model/serial decoding — data/decode_<category>.json (DECODER_SCHEMA.md), with made-up test values; run
   `python3 -I scripts/merge.py`, `node scripts/test_decoders.js`, `node scripts/test_model_cross.js` (must pass; avoid
   collisions with HVAC rules).
5. Manuals — data/manuals_<category>.json (MANUALS_SCHEMA.md; rules in MANUAL_GAPS.md): install, service manual,
   Service Facts equivalent (quick reference / service guide; else n/a), parts lists; current and older models;
   manufacturer-hosted PDFs verified %PDF. If a needed manufacturer host isn't matched by merge.py's GOOD regex,
   list it (don't edit merge.py).
6. Parts sources — data/parts_<category>.json in the same schema as app/tools/parts-sources.json (brands[]: id, names,
   oemParts, distributors (only if on the distributor's own brand list), locator, dealerOnly, notes, sources).
Sources: manufacturer literature only (own words); never copy third-party text. Never steps that bypass safeties.
Web: find pages with WebSearch first and only WebFetch URLs from results or from pages already fetched (the owner gets
a permission prompt otherwise); prefer curl for PDFs. Validate every JSON with python3 -I. Don't edit app/*.js,
app/index.html or scripts/*. Report counts, sources, gaps.
