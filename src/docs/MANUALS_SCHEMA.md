# Manual library (shared by all manual helpers)

Goal: for as many residential HVAC / water heating model series as possible, collect DIRECT links to the manufacturer's own PDFs: installation manuals, service manuals, and service facts / quick-reference sheets (Trane calls them "Service Facts"; other brands: "service reference", "wiring diagram & service info", "technical service manual", "troubleshooting guide"). Product data / spec sheets and owner manuals are a bonus, lower priority.

Write ONE file: `/home/claude/hvac/data/manuals_<your-area>.json`:

```json
{"manuals": [
  {
    "brand": "carrier",                 // use these ids: carrier, icp, york, trane, lennox, allied, goodman, rheem, nordyne, bosch, mitsubishi-electric, daikin, fujitsu, lg, samsung, gree, midea, panasonic, aosmith, bradford-white, rinnai, navien, noritz, takagi
    "brandName": "Carrier",             // what's on the plate (Bryant, Payne, American Standard, Ruud, Amana…) — one entry per brand name if the documents differ
    "series": "59TN6",                  // the model series the document covers
    "prefixes": ["59TN6A", "59TN6B"],   // cleaned model-number PREFIXES (uppercase, no dashes/spaces) a tech would type that this doc covers; at least one, as specific as the document allows. Include revision letters when the doc is revision-specific.
    "type": "furnace",                  // furnace | ac | heat_pump | air_handler | coil | packaged | ductless | water_heater | tankless | boiler | thermostat
    "kind": "install",                  // install | service | service_facts | product_data | owner | wiring
    "title": "59TN6 Installation, Start-up, Operating and Service Instructions",
    "doc": "59TN6-07SI",                // manufacturer document number if known
    "date": "2023-05",                  // optional
    "url": "https://www.shareddocs.com/hvac/docs/1009/Public/0F/59TN6-07SI.pdf"
  }
]}
```

## Rules

1. **Manufacturer-hosted URLs only** (the brand's own domain or its official document host: shareddocs.com / hvacpartners.com for Carrier-Bryant-Payne-ICP; elibrary.tranetechnologies.com, trane.com, americanstandardair.com, assets/… on those domains; lennox.com / lennoxpros.com / alliedair.com; daikincomfort.com, goodmanmfg.com, amana-hac.com; myrheem.com / rheem.com / ruud.com; docs.johnsoncontrols.com / york.com; mylinkdrive.com / mitsubishicomfort.com / mitsubishipro.com; daikinac.com; fujitsugeneral.com; lghvac.com; samsunghvac.com; rinnai.us; navieninc.com; noritz.com; takagi.com; hotwater.com; bradfordwhite.com; etc.). Never ManualsLib, Scribd, manualzz, Home Depot/Lowe's/Ferguson/SupplyHouse/distributor copies, or Google Drive.
2. **Only URLs you have evidence for**: returned by WebSearch on the manufacturer domain, or opened with WebFetch, or listed on a manufacturer literature page you opened. Never construct a URL by pattern without confirming it exists. When a manufacturer has a predictable document-number URL scheme, confirm at least one per series.
3. Breadth: work through the brand's current AND past (roughly 2005+) residential lineup systematically — use the manufacturer's literature search pages, product pages ("Documents" tabs), and search queries like `site:shareddocs.com 59TN6 installation`. Aim for hundreds of documents for big brands. Prioritize install + service manuals + service facts for the most common series.
4. No duplicates of the same URL. Titles in plain words.
5. Valid JSON; validate with `python3 -I -c "import json;json.load(open('FILE'))"`. Save progress to the file regularly (every ~50 entries) so work isn't lost.
6. Don't use browser tools. Don't edit other files. Finish with a short report: number of documents by brand and kind, and gaps.

## Parts documents (added later)
New kind: `"kind": "parts"` — replacement/repair parts lists, illustrated parts breakdowns (exploded views with part numbers), parts catalogs and "replacement parts" sections published as their own documents. Same rules as above: manufacturer-hosted URLs only, verified to return a PDF (`%PDF` in the first bytes), prefixes = the model numbers/series the parts list covers (from the document or the manufacturer's listing), title in plain words (e.g. "GMVC96 Parts Manual" / "4TWL9 Replacement Parts List"). Don't duplicate URLs already in /home/claude/hvac/app/manuals.json (key `u`).
