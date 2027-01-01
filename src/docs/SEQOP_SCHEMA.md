# Sequence of operation data (data/seqop_*.json)

Shown as a "Sequence of operation" section on the Decode page after a rating plate is decoded
(matched by model prefix, longest prefix wins, like Startup targets).

```json
{"entries": [
  {"id": "goodman-gm9s80",                 // unique, lowercase brand-series
   "brands": ["goodman", "daikin"],        // brand ids as used in data/startup.json / decoders.json
   "brandName": "Goodman / Amana",
   "series": "GM9S80 / AM9S80",
   "type": "furnace",                      // furnace | ac_hp | air_handler | ductless | boiler | tankless | water_heater | oil | packaged
   "kind": "80% single-stage gas furnace",
   "prefixes": ["GM9S80", "AM9S80"],       // model-number starts, 4+ characters, as printed on the plate
   "modes": [
     {"name": "Heating",                   // Heating | Cooling | Fan only | Defrost | Heat pump heating | Emergency/aux heat | Domestic hot water | ...
      "steps": ["Thermostat closes R to W", "Control checks the pressure switch is open, then starts the inducer", "..."],
      "timings": ["Pre-purge 15 s", "Ignition trial 7 s", "Blower on delay 30 s"],   // optional, as printed
      "notes": "optional short note",
      "source": "https://manufacturer-host/.../manual.pdf",   // MANUFACTURER-HOSTED ONLY
      "page": 24}
   ]}
]}
```

Rules
- Sources: manufacturer-hosted PDFs/pages only (the GOOD host list / ALLOW_PATH in scripts/merge.py).
  No ManualsLib, Scribd, distributors, Google Drive, forums, YouTube.
- Steps in your own short words, in order, one action per step, as the manual describes it (no copied paragraphs).
  Keep the manual's numbers (delays, trial times, retries, lockout times) in `timings`.
- Only what the manual says. If a control's sequence is shared by a family, list every family prefix.
- No real job-photo data anywhere.
