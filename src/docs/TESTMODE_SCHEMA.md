# Test / diagnostic modes + model→code-set matching (shared by test-mode helpers)

Context: /home/claude/hvac/app/data.json holds the error-code library: brands[].equipment[] with id, type, name, models (model numbers/prefixes as free text), codeDisplay, codes. The app will show, after a model number is decoded, (1) the code set(s) for that unit and (2) how to enter its test/diagnostic mode if it has one.

Write ONE file /home/claude/hvac/data/testmodes_<area>.json:

```json
{
  "match": [
    {"equipmentId": "carrier-furnace-2stage-var", "prefixes": ["59TN6", "58TN0", "915SB", "926TC"], "source": "doc/URL"}
  ],
  "modes": [
    {
      "equipmentIds": ["carrier-furnace-2stage-var"],      // ids from data.json that this mode applies to (can be several)
      "prefixes": ["59TN6", "58TN0"],                      // cleaned uppercase model prefixes (no dashes/spaces) it applies to
      "name": "Component test",                            // e.g. "Fault code recall (last 7)", "Component test", "Forced defrost", "Test mode", "Remote check mode", "Self-diagnosis"
      "purpose": "Runs inducer, ignitor, blower in sequence to verify components.",   // one sentence, own words
      "steps": ["Remove blower door, push door switch in or tape it…", "…"],        // short, numbered-in-order, own words
      "exit": "Release button / cycle power / automatically after …",
      "warnings": ["Line voltage present with door off", "…"],                       // optional
      "source": "https://manufacturer-hosted doc URL (page)"
    }
  ],
  "none": [
    {"equipmentIds": ["…"], "prefixes": ["…"], "note": "No field test mode; codes show automatically. Use …", "source": "…"}
  ]
}
```

Rules:
1. Accuracy first: take steps from manufacturer service/install literature (manual URLs are in /home/claude/hvac/app/manuals.json — keys b brand, s series, p prefixes, k kind, ti title, u url; download PDFs with curl into /tmp/tm_<area>/, pdftotext -layout; tables drawn as images → pdftoppm a page and Read the image). Write steps in your own words, short and phone-readable. Never include steps that bypass or jumper out safeties (momentary TEST-pin jumpers or test buttons the manufacturer documents are fine, with the manufacturer's warnings).
2. Only list a mode when the document describes it; only put an entry under "none" when the literature clearly shows there is no user-accessible test/diagnostic mode (otherwise leave it out = unknown).
3. "match": for every equipment entry in your brands in data.json, give the model prefixes that select it (from its `models` text and the literature), as specific as needed to pick the right board/code set (e.g. revision letters), so a decoded model like 59TN6B080V17--14 maps to the right code set. Cleaned uppercase prefixes, ≥3 chars.
4. Valid JSON (`python3 -I -c "import json;json.load(open(F))"`). Save progress regularly. No browser tools. Don't edit other files. Finish with counts (match entries, modes, none) and gaps.
