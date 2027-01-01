# Unit specs data (data/unitspecs_*.json)

Three Decode-page sections after a plate scan, matched by model prefix (longest prefix wins, like Sequence of operation):
**Blower & airflow**, **Gas pressures**, **Readings** (flame sensor, igniter, limits).
Reuse the series and model prefixes already in data/seqop_*.json where you cover the same series (same `id` is fine and preferred).

```json
{"entries": [
  {"id": "goodman-gmvc96",
   "brands": ["goodman", "daikin"],
   "brandName": "Goodman / Amana",
   "series": "GMVC96 / AMVC96",
   "type": "furnace",                  // furnace | air_handler | ac_hp | packaged
   "prefixes": ["GMVC96", "AMVC96"],   // 4+ characters, as printed on the plate

   "airflow": {                        // blower speed taps / DIP switches / tap board -> CFM
     "method": "DIP switches S1-S4 on the control board",
     "tables": [
       {"title": "Cooling airflow (CFM) by model",          // a table as printed, rows of text cells
        "head": ["Model", "Tap A", "Tap B", "Tap C", "Tap D"],
        "rows": [["GMVC960603BN", "800", "1000", "1200", "1400"]]}
     ],
     "steps": ["Match cooling CFM to 350-400 CFM per ton of the outdoor unit", "Set DIP 1-2 for ..."],   // optional, how to set it
     "notes": "optional",
     "source": "https://manufacturer-host/.../manual.pdf", "page": 31},

   "gas": {                            // all pressures in inches water column, as printed
     "inlet": {"ng": "4.5-10.0", "lp": "11.0-13.0"},
     "manifold": {"ng": "high 3.5 / low 1.9", "lp": "high 10.0 / low 6.0"},
     "lpKit": ["LPM-07"],              // LP conversion kit part number(s)
     "altitude": "optional high-altitude note or kit",
     "notes": "optional",
     "source": "https://...", "page": 18},

   "readings": {                       // only what the manual/service literature prints
     "flameSensor": "1-6 µA normal; below 0.5 µA flame loss",
     "igniter": "Silicon nitride HSI, 80 V; 11-17 Ω cold",
     "limits": ["Main limit 160 °F auto reset", "Rollout switches manual reset"],
     "pressureSwitch": "optional: switch setpoints (in. w.c.)",
     "other": ["optional extra readings e.g. inducer amps, thermistor table"],
     "source": "https://...", "page": 44}
  }
]}
```

Rules
- Any of airflow / gas / readings may be left out when the manual doesn't give it. Leave out a field rather than guess.
- Sources: manufacturer-hosted only (GOOD / ALLOW_PATH / BAD_HOSTS in scripts/merge.py). No ManualsLib, Scribd,
  distributors, forums, YouTube, Google Drive. If a manufacturer host is missing from GOOD, name it in your report.
- Numbers exactly as printed. Steps in your own short words. No copied paragraphs.
- Tables: keep them compact (a furnace's cooling/heating CFM by tap and model size; an air handler's CFM by speed/tap at
  0.5 in. w.c.). At most ~12 rows per table, 3 tables per entry.
- `page` = PDF page number.
