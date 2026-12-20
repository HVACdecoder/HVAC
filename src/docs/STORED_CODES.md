# Stored / history fault codes — shared brief

Owner requirement: for EVERY code set (equipment entry in /home/claude/hvac/app/data.json) the app must say whether
the system stores fault codes and exactly how to bring them up — after decoding a photo or typed model/serial.
Systems vary: some log every fault for life, some keep the last N, some store nothing (current fault only), and many
need a special menu, button combo, jumper/short of documented test pins, power-cycle replay, or a "hidden" show-faults
button. If you can't find it in manufacturer literature, leave the entry out — the app shows "Unverified" by default.

Write ONE file /home/claude/hvac/data/storedcodes_<group>.json:
{"stored":[
  {"equipmentIds":["carrier-furnace-2stage-vs-modelplug"],          // ids from app/data.json (required, 1+)
   "prefixes":[],                                                    // optional: narrow to model prefixes (cleaned, ≥3)
   "status":"last-n",       // "full-history" | "last-n" | "current-only" (no memory) | "none" (no codes at all)
   "count":7,               // how many stored, when documented (omit if unknown)
   "where":"Furnace control LED",     // where they show: board LED, 7-segment, thermostat, app, remote…
   "how":["Leave power on; remove blower door…","Press and release the TEST/TWIN… within 2 s…"],   // own words, short
   "clear":["…"],           // how to clear history, if documented (optional)
   "notes":"Newest shown first; codes repeat…",   // optional, short
   "source":"https://manufacturer-hosted doc URL (section)"}
]}
Rules: steps from manufacturer service/install literature only (manual URLs: app/manuals.json keys b,s,p,k,ti,u;
download with curl -L into /tmp/sc_<group>/, pdftotext -layout; tables as images → pdftoppm + Read). Own words,
phone-readable. Never steps that bypass/jumper safeties (manufacturer-documented test pins/buttons are fine with their
warnings). One entry per distinct procedure; a thermostat/communicating-control history and an on-equipment history
for the same unit are separate entries (both shown). Existing test-mode data in data/testmodes_*.json already contains
some fault-recall procedures — reuse their sources and steps where they're the same procedure (rewrite into this
format). Validate JSON with python3 -I. Don't edit other files. Report: per equipment id → status, and the list of ids
left Unverified with why.
