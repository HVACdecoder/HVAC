# Model & serial decoder rules (shared by all decoder helpers)

Write ONE file: `/home/claude/hvac/data/decode_<your-area>.json`. The engine is `/home/claude/hvac/app/decoder.js` — read it; it is short. Test with:

    node /home/claude/hvac/scripts/test_decoders.js /home/claude/hvac/data/decode_<your-area>.json

The test runs every `tests` entry and fails loudly if a rule doesn't produce the expected result. **Every rule needs at least one test from a real documented example.** Fix until it passes with zero failures.

```json
{
  "brands": [
    {
      "id": "carrier",                         // lowercase slug; reuse: carrier, lennox, trane, goodman, rheem, york, icp, nordyne, daikin, mitsubishi-electric, fujitsu, lg, samsung, gree, midea, panasonic, aosmith, bradford-white, rinnai, navien, noritz, takagi, bosch
      "name": "Carrier",
      "aliases": ["Bryant", "Payne"],          // other names on the plate — used for OCR brand spotting
      "link": "https://www.building-center.org/...",   // the user's go-to reference page for this brand, if you can find its URL (optional)
      "related": ["goodman"],                  // optional: sister brand ids; when the MODEL matches this brand, their serial rules get a slightly smaller boost (e.g. Daikin <-> Goodman/Amana)
      "serial": [
        {
          "id": "carrier-wwyy-1991",
          "label": "Carrier / Bryant / Payne, 1991 to now",
          "re": "^(?<week>\\d{2})(?<year>\\d{2})(?<plant>[A-Z])\\d{5}$",   // JS regex, anchored, on the CLEANED serial (uppercase, spaces/dashes/slashes/dots removed)
          "from": 1991, "to": 2030,           // year range this format was used — also resolves 2-digit years
          "decode": {
            "year":  {"kind": "yy"},           // yy | yyyy | y (single digit: decade ambiguous) | map: {"A": 2001, ...} (value may be a list of years for repeating letter cycles)
            "week":  {},                       // number 1-53 (optional "offset")
            "month": {"map": {"A": 1}},        // or {} for numeric 01-12
            "plant": {"label": "Plant", "map": {"E": "Collierville, TN"}}   // any other named group: label + optional map
          },
          "confidence": "high",               // high = manufacturer document; medium = two reputable sources agree; low = single secondary source
          "source": "URL or document name",
          "notes": "short caveat in your own words (optional)",
          "tests": [{"in": "0512E12345", "years": [2012], "week": 5}]   // also "month": n, "fields": {"Plant": "..."}
        }
      ],
      "model": [
        {
          "id": "carrier-split-24-25",
          "label": "Carrier split AC / heat pump",
          "type": "AC or heat pump outdoor unit",       // human-readable equipment type
          "re": "^(?<series>2[45][A-Z]{3}\\d?)(?<cap>\\d{2})\\d?",  // match from the START of the cleaned model; trailing text allowed unless you add $
          "decode": {
            "series": {"label": "Series", "map": {"24ACC6": "Comfort 16 SEER AC", "*": "Carrier split system"}},  // "*" = fallback
            "cap":    {"label": "Cooling capacity", "kind": "tons"}   // tons: value is thousands of BTU/h (36 -> 3 ton). kbtu: thousands BTU/h shown as BTU/h. number: raw number (+ "mult", "unit"). Add "required": true if the rule should fail when the map has no entry.
          },
          "confidence": "high",
          "source": "...",
          "tests": [{"in": "24ACC636A003", "fields": {"Cooling capacity": "3 ton (36,000 BTU/h)"}}]
        }
      ]
    }
  ]
}
```

## Rules

1. **Accuracy first.** Prefer manufacturer documents (nomenclature pages in service/install manuals, product data, tech bulletins). Cross-check serial date formats against at least one other reputable source. building-center.org may be used to cross-check and its brand page URL goes in `link`, but do not copy its text or tables — write rules from the format facts in your own words. Never guess a format.
2. **Eras matter.** Most brands changed serial format over time. One rule per format, with `from`/`to`. If two formats from the same brand can match the same string, set `from`/`to` so the years don't overlap, or explain in `notes`.
3. **Regexes must be specific** (exact lengths, letter vs digit positions) so one brand's rule doesn't match another brand's serials by accident. Anchor serial rules with ^ and $.
4. Model rules: cover the common residential lines (furnaces, AC, heat pumps, air handlers/coils, mini-splits, water heaters) and decode at least type + capacity (tons or BTU/h, or gallons/BTU for water heaters, kW for electric heat), plus voltage, efficiency or stages where the nomenclature gives them.
5. Valid JSON. Run the test script until zero failures, and also run `node /home/claude/hvac/scripts/test_decoders.js --cross` to see whether your serial rules match other helpers' test serials. Many accidental matches mean your regexes are too loose.
6. Don't use browser tools. Don't edit files other than your own output. Finish with a short report: brands, number of serial and model rules, and anything you couldn't verify.
