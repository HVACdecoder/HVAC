# HVAC field codes — hands-on UI/QA review

Date: 2026-12-19. How I tested: Playwright + Chrome, mobile emulation with `has_touch`, 360×740 / 390×844 / 430×932, light and dark (`color_scheme`), plus three taps on the theme button (Auto→Light→Dark→Auto). App served from `/home/claude/hvac/app` on `127.0.0.1:8765`. Screenshots are in `/tmp/qa/`. Test scripts are in `/tmp/qascripts/`. I did not edit any app files.

## What works well (no action needed)
- No horizontal overflow on any screen at any width or theme. The audit found no element past the viewport.
- Code search returns sensible results: "33" → 31 matches, "E200" → 2, "lennox e228" → 1, "P8" → 2, "rinnai 12" → 2. Results update about 120 ms after typing.
- Theme button: it cycles Auto→Light→Dark→Auto, the choice survives a reload, and there is no flash of the wrong theme (the inline pre-paint script works).
- Decode with typed numbers: all five test pairs decode correctly (Carrier wk5 2012; Trane wk25 2023 Tyler; Goodman Feb 2016; Bradford White Mar 2012; Mitsubishi May 200x/201x/202x with the decade caveat). Junk input gives a calm "not recognised" message and no errors.
- Plate scan of `0cea81f5-image.jpg`: it read **4TWL9036A1000BA / 23252K4CCF**, brand from the plate, and the plate date 6/2023 "✓ matches". The earlier "MINIMUM" serial bug is gone. Time from choosing the photo to the result: **10.4 s at 390 light, 14.0 s at 360 dark, 8.7 s at 430 dark** (desktop CPU, three OCR passes). On a mid-range phone, expect roughly 30–60 s.
- Photo zoom viewer: Model/Serial jump buttons, +/−/Fit, and pinch all work. Pinch tested through CDP touch events: image width went from 430 to 1774 px. `HVACBack()` closes the viewer first.
- Troubleshoot: Start here → 22 answers → goto "Heat pump: stuck in defrost" → Continue → Previous step goes back across the goto boundary correctly. The trail and Start over work. There are no dangling node ids or bad gotos in data.json (checked all 48 trees).
- Manuals: the manual list is ready about 1.1 s after load (6.4 MB JSON, desktop). Each search takes 40–110 ms. The Save offline fallback panel appears and `HVACBack()` closes it.
- Tools tab has landed with 8 tools. PT R-410A 118 psig → 39.8 °F ✓. Superheat 118 psig / 50 °F → 10.2 °F ✓. Capacitor 4.5 A / 370 V → 32.3 µF, FAIL vs 35 ±6 % ✓. Number inputs use `inputmode=decimal` ✓.
- Back chain: code → equipment → brand → home → `false` (lets Android exit). Decode/Manuals/Tools → Codes. Colors panel, off-panel and zoom all close first.

---

## Issues

### MAJOR

**M1. The model close-up is unreadable and "zoom to model" barely zooms** — the exact problem the user reported
- Repro: Decode → Choose saved photo → `0cea81f5-image.jpg` → wait for the result. Look at the crop under "Model number", then tap it.
- The model crop is a 37 px-tall strip that holds the whole plate line ("MOD. NO. 4TWL9036A1000BA VOLTS 208/230 … SERIAL NO …"). Its text is about 7 px high on screen (`/tmp/qa/crop_scan_form.png`). Tapping it opens the viewer at nearly whole-plate zoom (`/tmp/qa/zoom_model_light.png`). The serial is fine (`/tmp/qa/zoom_serial_light.png`).
- Cause (decode-ui.js, 3rd-read block): `got.boxes[k] = { x0: lab.bb.x0, …, x1: Math.min(bx1, lab.bb.x1 + lh * 14) }`. The box starts at the *label* and runs 14 label-heights right, so for the model it covers label + value + VOLTS. Its x0 also lands left of the plate edge.
- Fix: build the box from the value's own words in `extraW`. Keep the words whose normalised text is part of `v`, and take their min/max bbox. Fall back to the current box only if none match. Also cap the crop's output height so text ends up ≥ 28 px tall, for example in `cropURL`: `sc = Math.min(4, Math.max(1100 / w, 56 / (bb.y1 - bb.y0)))`, and trim width instead of shrinking.

**M2. The "Tap to zoom" badge covers the last characters of the serial**
- Same repro. The badge sits bottom-right on the crop, over "CCF" — the characters most likely to be misread (`/tmp/qa/crop_scan_form.png`).
- Fix: put the badge outside the image, or at the top-left:
  ```css
  .dec-crop span{position:static;display:block;text-align:end;background:rgb(0 0 0/.75);border-radius:0}
  ```

**M3. "Rotate and read again" while a scan is running starts a second scan that races the first**
- Repro: choose the photo, then tap **Rotate and read again** about 3 s later. The button is shown during the scan (`/tmp/qa/scan_progress0_dark.png`).
- Result: the rotated pass ends first with "Couldn't find MODEL or SERIAL labels…". About 8 s later the original pass silently overwrites the fields and the status. Both passes share one Tesseract worker and its `setParameters` state, so the whitelist/PSM can leak between them.
- Fix: keep a scan token and drop stale results. Hide or disable Rotate while a scan runs:
  ```js
  let scanId = 0;
  async function scan(file){ const my = ++scanId; ds.busy = true; …
    /* after every await */ if (my !== scanId) return;
    … ds.busy = false; draw(); }
  // in draw(): ${ds.file && !ds.busy ? '<button class="chip" id="dec-rot">…' : ''}
  ```

**M4. Clear during a scan doesn't stop it; the scan then fills the cleared form**
- Repro: choose the photo, tap **Clear** about 2 s later, wait 15 s. The model, serial, photo and status all come back (`/tmp/qa/scan_clear_mid.png`).
- Fix: in the `dec-clear` handler, add `scanId++` (same token as M3).

**M5. Rotate on a good photo makes things worse and overwrites correct values**
- Repro: after a good scan (serial 23252K4CCF), tap Rotate. The serial becomes **23252K4C0F** with no notice. The model close-up turns into a huge blurry grey crop of bare metal that fills the screen (`/tmp/qa/scan_rotated_light.png`).
- Fix: (a) Don't replace a value that already fits a known format with a value that fits less well: compare `fitsRule` plus the plate-date match before assigning. Or show "Rotated read found X — use it?" (b) The model box fallback (`ds.boxes.model = {…sb.y0 - hh*1.35…}`) and the crop use rotated coordinates. Check they're in the rotated canvas space, and drop crops whose box is under 0.5 % of the image area or that contain no text.

**M6. Highlight colours can't tell apart neighbouring segments of the same category** — weakens the user's colour-match request
- Repro: Decode 24ACC636A003. "24", "A" and "C" are all blue (type). The table has three blue dots (Product, Product family, Tier), so you can't tell which character is which (`/tmp/qa/crop_decode_0_dark.png`). The same happens wherever two fields share a category.
- Fix: give each table row a small position tag such as `1–2`, `3`, `4`, and show a thin gap or alternating shade between adjacent same-category segments in `segHTML`. Or tap a row to outline its segment:
  ```js
  // segHTML: add data-i to each run; row(): add data-i of its span; CSS
  .seg+.seg{margin-inline-start:3px}
  .dec-t tr.on th,.seg.on{outline:3px solid var(--cc);outline-offset:1px}
  ```

**M7. Control borders vanish in sun (light mode)**
- `--line` `#e3e5ea` on white has **1.26 : 1** contrast. It is the only edge for chips, the Clear/Colors buttons, Decode inputs, the brand select, Tools inputs, "Save offline" buttons and the Star button. In direct sun the input boxes on Decode and Tools disappear (`/tmp/qa/decode_empty_light.png`, `/tmp/qa/colors_light.png`). WCAG non-text contrast needs 3 : 1.
- Fix: add a separate control-border token:
  ```css
  :root{--edge:light-dark(#8a909c,#4a505c)}
  .chip,.star,.off-btn,.off-del,.dec-form input,.dec-form select,.off-lab input,.off-lab select{border-color:var(--edge)}
  ```

**M8. Manuals: results start below the fold at 360 px**
- Repro: Manuals tab, type "ML180". The header (about 264 px), the heading and blurb, three rows of filter chips, and the "Saved on this phone" box push "46 documents" to the bottom edge. Zero results are visible without scrolling (`/tmp/qa/manuals_ML180_light.png`).
- Fix: when `text` is non-empty, render the saved section after the results (or collapse it to one line), and make the kind chips one horizontally scrolling row:
  ```css
  .chips.scroll{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}
  ```

**M9. Manual coverage for the user's own unit (4TWL9036A1000BA) is thin**
- Manuals "4TWL" → 3 documents: a hail-guard kit install guide, owner's manuals, and "System Alerts in the Trane Home app". There is no Service Facts or install/IOM for 4TWL9, although the app tells users to look there first. This is a data issue, not UI, but it's the user's real unit. Worth adding the Trane 4TWL9 Service Facts and Installer's Guide links to manuals.json.

### MINOR

**m1. `tools/recalls.js` is missing (404)** — it's in index.html but not in `tools/`. It throws a console error on every load, and the Decode tab never shows the recall check. Add the file or drop the tag until it lands. (warranty.json and about.js have landed.)

**m2. Brand list scroll position is lost on back.** Repro: Codes home, scroll to about y=1127, tap a brand, then `HVACBack()` → page is at y=0. With 26 brands, one-handed users must scroll again every time. Fix: save `scrollY` before `st.brand=…`; after the back render, do `scrollTo(0, saved)`.

**m3. "All <brand> codes for this equipment →" breaks the back chain.** Repro: search "lennox e228" → open the code → tap the link → `HVACBack()`. You land on the Codes *home* (the search query was cleared and `st.brand` was never set). Expected: back to the code you came from, or at least the brand. Fix: in the `d.eq` handler set `st.brand = eqById[d.eq]._b.id`. Or keep a small history stack.

**m4. Colors panel: tapping the dimmed backdrop doesn't close it** (only Done or Back does). The same is true of the Save-offline panel. Fix: `p.addEventListener('click', e => { if (e.target === p) p.remove(); })`.

**m5. Colors panel swatches are squashed to uneven widths (30–43 px)** because flex shrinks them when the label wraps (`/tmp/qa/colors_light.png`). Fix: `.col-row input{flex:none;width:44px}`.

**m6. "Open the PDF" in the Save-offline panel is a 17 px-tall inline link**, yet it's step 1 of the flow (`/tmp/qa/save_offline_dark.png`). Make it a full-width button like "Add the downloaded PDF". Also, in dark mode the panel card has the same colour as the page with no border, so it blends in. Add `border:1px solid var(--line)` or use `--card`.

**m7. The OCR progress resets 0→100 % three times** (pass 1, pass 2, line reads). On a phone that's about 45 s of a bar that looks like it restarts. Show "Step 1 of 3 — reading the plate 64 %" and so on. There's also no Cancel button. Add one that bumps `scanId` (see M3).

**m8. The corrupt-JPEG message blames HEIC.** A broken .jpg shows "Couldn't open that photo (image/jpeg). HEIC/HEIF photos may not open here…". Only mention HEIC when `file.type` or the file name is heic/heif. Otherwise say "This photo file looks damaged — try another."

**m9. After a scan, the decoded answer is about 2 screens down.** The thumbnail (200 px), status and Rotate chip sit above the form (`/tmp/qa/scan_result_light.png`). Consider a smaller thumbnail (`max-height:120px`), or scroll `#dec-model` into view when the scan finishes.

**m10. Tool inputs are lost when you leave a tool.** Enter PT values → back → reopen → fields are empty. A tech switching between PT and Capacitor loses their readings. Persist them to sessionStorage per tool.

**m11. Searching for a serial that's too short ("12") says "Pick the brand above to narrow it down"**, which is misleading. Show "Serial looks too short — enter all characters" when `clean(serial).length < 6`.

**m12. The search box stays visible inside a troubleshooting walk-through, but typing in it does nothing** (`renderTree` ignores the query). Either hide `#q` when `st.tree` is set (as Decode/Tools do), or have typing exit the tree.

**m13. The shared search query follows you across tabs.** Typing "pressure" on Troubleshoot and then tapping Codes shows "80+ matches" for "pressure". It may be intended, but it surprises people. Consider clearing `q` on tab change, or a per-tab query.

**m14. The header uses 36–50 % of the screen** (about 264 px of 740 on Codes, about 370 px with the search on Troubleshoot). The stats line wraps to 2 lines at all three widths. On the tree screens the Yes/No buttons sit around y=385. Suggest a compact header after the first scroll, or hide `#stats` below 400 px: `@media(max-width:400px){#stats{display:none}}`.

**m15. `light-dark()` needs Chrome/WebView 123+.** On an older Android System WebView, every colour variable is invalid, giving a transparent body and default ink. Add a fallback first, e.g. `--bg:#fff; --bg:light-dark(#fff,#0e0f12)` plus `@media (prefers-color-scheme:dark)` overrides. Or check the minimum WebView in the Android wrapper.

**m16. The Android asset copy is stale.** `android/app/src/main/assets/` differs from `app/` in data.json, decode-ui.js, index.html and manuals.json, and it still loads Google Fonts over the network (the web app now bundles `fonts/archivo.woff2`). Re-sync before building.

### POLISH

- p1. The theme button is 40 px tall (under 44). Use `min-height:44px`.
- p2. "Text the reader saw" `<summary>` is a 21 px tap target. Add `padding:12px 0`.
- p3. The "Double-check on Building-Center.org" link is 40 px tall. Use `.dec-links a{padding:12px 0}`.
- p4. The PT tool's "Altitude correction" checkbox is 24×24. Its label is clickable, but enlarge it: `width:28px;height:28px` and pad the label.
- p5. The `#q` placeholder is cut off at 360 ("(33, E200, P8" ends mid-word). Shorten it to "Code, brand or model".
- p6. "Choose saved photo" wraps to two lines and is left-aligned, while "Take photo" is centred. Add `.dec-alt{text-align:center}` and/or shorten it to "Pick photo".
- p7. Brand `<select>` option text is truncated ("Trane / American Standard (Trane, Ame…"). Show only the brand name in the closed state, or drop the alias list from options.
- p8. In the zoom viewer, the controls wrap to 2 rows at 390 px ("Serial" alone on row 2). Use smaller padding or `flex-wrap:nowrap;gap:6px`. When zoomed out below fit, the image pins to the top-left; centre it (`.zv-scroll{display:grid;place-items:center}` when smaller).
- p9. The step counter doesn't advance on a goto hand-off ("Step 23" both before and after Continue).
- p10. In the decode result, the model number is printed three times in a row: "Model 24ACC…", the heading, and the segment line. Drop the meta line.
- p11. Literature links on code detail pages have no "Save offline" button, while the Manuals tab and Decode do.
- p12. Console noise from Tesseract ("Estimating resolution as 274", "Detected 70 diacritics") is logged as errors. It's harmless, but filter the logger.

## Timing summary
| What | Measured (desktop Chrome) |
|---|---|
| First paint → code list | 0.4–0.8 s |
| manuals.json ready (6.4 MB) | 1.1 s (fetched on every launch even if Manuals isn't opened; consider lazy-loading on first Manuals/Decode visit) |
| Manual search per keystroke | 40–110 ms (×3–5 on phones → noticeable; raise debounce to 200 ms for Manuals) |
| Plate scan, first run (incl. loading the OCR engine) | 8.7–14.0 s |
| Rotate and read again | 5.9–10.2 s |
