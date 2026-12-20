# HVAC app data schema (shared by all helpers)

Each helper writes ONE JSON file to /home/claude/hvac/data/<your-file>.json shaped like this:

```json
{
  "brands": [
    {
      "id": "carrier",                       // lowercase slug
      "name": "Carrier",
      "family": ["Bryant", "Payne"],         // sister brands that share boards/codes (optional)
      "equipment": [
        {
          "id": "carrier-furnace-2stage-variable",   // unique slug
          "type": "furnace",               // one of: furnace | ac_hp | air_handler | ductless | water_heater | tankless | fireplace | boiler | generator | packaged | thermostat | heater
          "name": "Two-stage / variable-speed gas furnaces",
          "models": ["59TN6", "59MN7", "315AAV", "288BNV"],  // model numbers or prefixes this applies to
          "codeDisplay": "Amber LED flash code (first digit = long flashes, second = short)",  // how the codes appear
          "codes": [
            {
              "code": "33",
              "title": "Limit circuit fault",                     // short, own words
              "meaning": "Main limit, rollout or aux limit opened.",  // 1-2 sentences, own words
              "causes": ["Dirty filter or restricted airflow", "Blower motor failing", "Over-fired"],
              "checks": ["Check filter and static pressure", "Verify blower speed and temperature rise"],
              "severity": "lockout"           // info | warning | lockout | safety
            }
          ],
          "manuals": [
            { "title": "Product literature (Carrier HVACpartners)", "url": "https://...", "kind": "service" }  // kind: service | install | owner | literature
          ],
          "sources": ["https://... or 'Drive: Bryant 288BNV Service Manual.pdf'"],
          "notes": "Optional caveats, e.g. code meanings differ on boards made before 2005."
        }
      ]
    }
  ]
}
```

## Rules (important)

1. **Accuracy over volume.** Only include a code if you found it in a manufacturer document (service manual, installation manual, board label sheet, manufacturer's tech page) or in at least two independent, reputable sources that agree. Put the source in `sources`. If a code meaning differs by board generation, split into separate `equipment` entries or say so in `notes`. Never guess a code meaning.
2. **Own words.** Codes, flash patterns and fault names are facts — record them. Write `title`, `meaning`, `causes`, `checks` in your own short words. Never copy manual paragraphs.
3. **Manual links are public manufacturer pages only** (manufacturer's own site or its official literature portal, e.g. hvacpartners.com, lennoxpros.com, goodmanmfg.com / daikincomfort.com literature, mylinkdrive.com, mitsubishipro.com, rinnai.us, navieninc.com). Never link Google Drive, ManualsLib, Scribd or other re-hosts — the app is going public. Only include a URL you actually opened (WebFetch) or that came back from search on the manufacturer's domain. Brand support/literature landing pages are fine if a model-specific PDF URL isn't findable.
4. **Safety:** `checks` are diagnostic steps for a qualified technician. Do not write steps that bypass safeties (jumping out limits/rollouts/pressure switches to run the unit, disabling flame sensing, etc.). It's fine to say "verify continuity of the limit with power off".
5. Valid JSON only (no comments). Validate with `python3 -c "import json;json.load(open('FILE'))"` before finishing.
6. Google Drive manuals (use the Google Drive MCP tools: search_files, read_file_content, download_file_content). Files over ~10 MB can't be downloaded — use read_file_content (first 80 pages). Drive copies are for reading codes only; never put Drive links in the JSON.
7. Breadth: cover as many brands and board generations as you can in your area, prioritising the most common residential equipment in North America. Aim for depth on the big brands first, then add others.
8. Finish with a short report: brands/equipment covered, number of codes, anything you couldn't verify.
