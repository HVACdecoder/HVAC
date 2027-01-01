# Thermostat identification + installer/test modes (shared by thermostat helpers)

The app lets a technician identify a thermostat — by typing its model, by a photo of its back label, or by a photo of
it on the wall (the reader finds the words printed on its face or screen) — and then shows, first thing, how to get
into its installer setup / installer options, system test / test mode and service or diagnostic screens.

Write ONE file: `/home/claude/hvac/data/tstat_<area>.json`:

```json
{"thermostats": [
  {
    "id": "honeywell-t6-pro",                 // unique: brand-series, lowercase, dashes
    "brand": "honeywell",                     // brand id (same ids as manuals.json "b")
    "brandName": "Honeywell Home",            // as printed on the thermostat
    "series": "T6 Pro",                       // series / product name as the manufacturer calls it
    "prefixes": ["TH6110D", "TH6210D", "TH6220D", "TH6320U"],  // model numbers a tech would read off the label, uppercase, no dashes/spaces; as specific as the docs allow
    "face": ["T6 PRO", "HONEYWELL HOME"],     // words printed on the FRONT of the unit or shown on its screen at power-up/home screen that help tell it apart (uppercase). Empty if none.
    "look": "Square, black touch screen with a round temperature display; wall plate with UWP mounting system.",  // one short sentence in your own words on what the front looks like
    "label": "Pull the thermostat straight off the wall plate; model number is on the back of the thermostat.",  // where the model number is printed
    "modes": [
      {
        "name": "Installer setup (ISU)",      // e.g. "Installer setup", "Installer options", "System test", "Test mode", "Service menu", "Diagnostics / fault history", "Reset to factory settings", "Equipment status"
        "purpose": "Set system type, stages, changeover valve, fan control and other installer options.",
        "steps": ["Press and hold MENU for 5 seconds", "Use + / - to change the value, Select to move on"],
        "exit": "Press Home or wait 60 seconds",
        "warnings": ["Wrong system type settings can run the compressor without the reversing valve energized"],   // optional
        "codes": [{"n": "1000", "what": "System type: 1 conventional, 2 heat pump …"}],   // optional: the most-used setup codes/options (max ~15, own words)
        "source": "https://manufacturer-hosted PDF or page",
        "page": 12                           // page in that PDF where the steps are (optional)
      }
    ],
    "notes": "Optional one-liner: anything a tech should know (e.g. needs C wire, app-only setup)."
  }
]}
```

Rules:
1. Accuracy first. Take steps from the manufacturer's own install/owner/installer guides. The app already links
   about 3,100 thermostat documents: `/home/claude/hvac/app/manuals.json` (keys b brand, bn brand name, s series,
   p prefixes, t type — use t == "thermostat", k kind, ti title, u url). Download PDFs with curl into
   `/tmp/ts_<area>/` and read them with `pdftotext -layout` (where curl is refused, use WebFetch). Never invent a
   step, a button name or a setup code. Write steps in your own words, short and phone-readable.
2. Cover every series you can in your brands, current and older (back to ~2000). Priority: the installer setup /
   installer options menu (almost every programmable thermostat has one), then system/equipment test, then
   service/diagnostic/alert history, then factory reset. Include app-only setup (e.g. "Installer settings are in the
   app: …") when that's how the manufacturer does it.
3. Never include steps that bypass or jumper out safeties.
4. `face`: only words really printed on the front or shown by the screen (brand name on the face, series name such as
   "FocusPRO", "VisionPRO", "T6 PRO", "Sensi", "Infinity", "ComfortSense", "iComfort", "XL824"). These let the app
   recognise a thermostat from a photo of it on the wall, so be precise; leave empty rather than guess.
5. No images, no copied manual text beyond short setup-code names. Valid JSON; validate with
   `python3 -I -c "import json;json.load(open(F))"`. Save progress regularly. Don't edit other files. No browser tools.
6. Finish with a short report: number of thermostat series and modes by brand, and gaps.
