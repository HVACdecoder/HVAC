# Manual gap audit (shared brief for gap helpers)

Owner wants, for as many units as possible: **Install manual, Service manual, Service Facts, Parts breakdown**.
Library: /home/claude/hvac/app/manuals.json (keys b brand id, bn brand names, s series, p model prefixes, t type, k kind
[install|service|service_facts|parts|wiring|product_data|owner], ti title, d doc number/date, u url). Source data files are
/home/claude/hvac/data/manuals_*.json (schema: MANUALS_SCHEMA.md). Rules for links (strict): manufacturer-hosted only
(no ManualsLib, Scribd, distributors, Google Drive). Each URL must download and start with %PDF (curl, follow redirects);
keep links exactly as the manufacturer serves them.

Your job, for your brands:
1. List the product families (furnaces, AC/HP, air handlers/coils, packaged, ductless, water heaters/boilers/tankless —
   whatever the brand makes), current and roughly the last 20 years, from the manufacturer's literature sites.
2. For each family, check the library for each of the 4 kinds (match on prefixes and titles, not just series strings).
   - Service Facts: a Trane/American Standard (and some Ameristar/RunTru) document type. For other brands, the
     equivalent unit-level service sheet counts (e.g. Lennox "Unit Information", Carrier/Bryant "Service and
     Troubleshooting"/"Service Manual" supplements, Goodman "Service Instructions"); if a brand simply doesn't publish
     that kind, record it as "n/a" — don't force it.
   - A shared service manual that covers many families counts for all of them, but only if its `p` prefixes include
     those families. If a document is in the library but missing prefixes for families it covers, that's a tagging gap.
3. Find and add missing documents. Write ONE file /home/claude/hvac/data/manuals_gaps_<group>.json:
   {"manuals":[ ...new entries, same schema as other data/manuals_*.json, kind one of the 4... ],
    "tags":[ {"u":"<existing url exactly as in app/manuals.json>", "add_prefixes":["ABC1","XYZ"], "why":"…"} ],
    "na":[ {"b":"brand","family":"…","kind":"service_facts","why":"brand doesn't publish this type"} ]}
   Prefixes: cleaned uppercase, ≥3 chars, specific enough not to match other families.
   Don't duplicate URLs already in app/manuals.json (compare ignoring query strings like lgt=).
4. Save progress often; valid JSON (`python3 -I -c "import json;json.load(open(F))"`). No browser tools.
   Don't edit any other file. Finish with a table per family: before/after for each of the 4 kinds, and what remains
   missing (and why: not published publicly, behind dealer login, etc.).
