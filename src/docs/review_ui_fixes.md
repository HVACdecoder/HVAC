# Fixes for review_ui.md

Files changed: `app/index.html`, `app/decode-ui.js`, `app/offline.js`, `app/tools/about.js`. Nothing else was touched.
Tested with Playwright + Chrome (has_touch, mobile) at 360 / 390 / 430 px in light, dark and Auto. The user's real plate photo (`0cea81f5-image.jpg`) was loaded through "Choose saved photo" (#dec-file2). It still reads **4TWL9036A1000BA / 22171K1ABF**, with the printed date **June 2023 ✓ matches**. A scan takes 11–15 s on desktop. No console errors in the test runs. The only errors seen were the expected CORS failures when a test tapped "Save offline" on a Lennox PDF, which then opens the by-hand panel.

## MAJOR

| Issue | What changed |
|---|---|
| **M1** Unreadable model close-up / weak zoom | Close-ups are now built from the value's **own word boxes**, taken from any OCR pass (plate close-up read first, then line reads, then the whole-photo read). New `valueBox()` lines each OCR word up with the value. It uses the longest common substring and treats O/0, I/1, S/5, B/8, A/4… as equal. It joins split pieces ("23252"+"K4CCF") on the same line, trims a word that also holds the label ("NO.4TWL…") to the value's share of its width, and takes top/bottom from the middle piece so one tall noisy box can't stretch the crop. Ties go to the tighter box. The old label+14-heights box is gone. The fallback is the stretch right of the label, sized to the value, and is used only if no word matches. `cropURL()` crops tight (0.35 h × 0.4 h padding) and enlarges so letters are ≥ 56 px in the crop image (`sc = clamp(56/h)`, width capped at 2400 instead of shrinking). On screen the crop is sized so letters are 26–46 px tall: about 27 px at 360 px and 29 px at 390 for the 15-character model, and 40+ px for the serial. In the zoom viewer, "Model"/"Serial" (and tapping a close-up) now fit the number to the screen width with a small margin. Verified by screenshots: both close-ups and both zooms are clearly readable at 360/390/430. |
| **M2** "Tap to zoom" covered the serial | The badge is now a strip **below** the image (`.dec-crop-tip`) and never overlaps text. |
| **M3** Rotate during a scan raced the first scan | Added a scan token (`scanId`). Each scan checks it after every await (`live()`) and drops stale results. Starting a new scan cancels the old one. The cancelled scan stops at its next step, so at most the one OCR job already running finishes in the background. The worker stays loaded, so the next scan doesn't reload the ~8 MB reader. Terminating mid-job was tried and dropped: Tesseract.js intermittently threw `postMessage of null` when the worker was stopped while it was still preparing an image. "Rotate and read again" is hidden while a scan runs. OCR mode/whitelist are now passed **per recognize job**, not via `setParameters`, so PSM 7 / whitelist can't leak between reads. |
| **M4** Clear didn't stop the scan | Clear calls `cancelScan()` first. Verified: Clear 2 s into a scan, wait 15 s → form stays empty. |
| **M5** Rotate overwrote good values; junk crops | On Rotate, each number is compared with the earlier read: format fit + printed-date match, plus a "plate wording" quality score (how many plate words like VOLTS/MINIMUM/AMPACITY the read found). A number is replaced only if it fits better **and** that orientation didn't read the plate worse (or the old number fit nothing). Otherwise the earlier value, crop and outline are kept, the box is moved into the rotated photo's coordinates (`rotBox`), and a chip "Use the rotated read of the serial: …" is offered when the rotated read differs. The status says what happened ("The rotated read found nothing better", "Kept the earlier read…", "The rotated read changed the serial"). Crops are dropped unless the box looks like a line of text (`goodBox`: height ≥ 6 px, wider than tall, < 20 % of photo height, inside the photo). The "guess the model box above the serial" fallback, which made the grey-metal crop, is removed. Verified with four rotations (90/180/270/360): values stay 4TWL9036A1000BA / 22171K1ABF. (Before this change, the 270° pass had swapped in a junk serial "535825".) |
| **M6** Same-color neighbors indistinguishable | Each table row now shows where it came from ("chars 1–2", "char 4"). Each colored run carries its character range. Tapping a row (or a colored part of the number; rows also respond to Enter/Space) outlines the matching characters and shades the matching row(s). Tapping again clears. Adjacent segments get a 4 px gap. Neighbors of the **same category** alternate shade, with a darker tint and a double underline. Example: 24ACC636A003 → 24 | A | C now reads as three parts, and "Tier · char 4" outlines the C. Colors are unchanged and stay consistent across brands. |
| **M7** Control borders invisible in sun | New `--edge` token: light `#858b97` (3.4:1 on white, 3.1:1 on card), dark `#6c7280` (4.0:1 on bg, 3.6:1 on card). Used for chips, Star, Save offline/Delete, Decode inputs/select, the import form's inputs, the close-up frame and the panel card border. `--line` stays for hairline dividers. |
| **M8** Manuals results below the fold | With a search typed, the blurb is hidden, the kind chips are one horizontally scrolling row (`.chips.scroll`), and "Saved on this phone" moves **below** the results. At 360 px the first result is now at about y = 356 (it was off-screen). Also fixed a page-widening bug found here: a long brand/series heading ("Lennox EL180UH/EL280DF/…") made the layout viewport 418 px at 390 (`h3` and `.links a` now wrap with `overflow-wrap:anywhere`). |
| M9 | Skipped (data, per instructions). |

## MINOR

| Issue | What changed |
|---|---|
| m1, m16 | Skipped (handled elsewhere). `tools/recalls.js` now loads with no 404. |
| **m2** Brand list scroll lost | The scroll position is saved when a brand is opened and restored on back (button or `HVACBack()`). Verified at 1100 → 1100. |
| **m3** "All … codes for this equipment" broke back | That link now sets `st.brand` and remembers where you came from (`st.eqFrom` = code + search text + brand). Back returns to the code, then to the search results ("lennox e228" → E228 → equipment → back → E228 → back → "1 match"). |
| **m4** Backdrop tap didn't close panels | Tapping the dimmed backdrop closes the Colors panel and the "Save this manual by hand" panel. The "Add your PDF" import form deliberately doesn't close this way, so typed tags aren't lost by accident; Cancel/Back still close it. |
| **m5** Squashed swatches | `.col-row input{flex:none;width:44px}`. All 12 are 44 px. |
| **m6** Tiny "Open the PDF" link; dark panel blends in | "Open the PDF" is now a full-width outlined button (52 px) inside step 1. The panel card has a `--edge` border and scrolls if taller than the screen. The "Saving…" toast is hidden when the panel opens so it doesn't cover the steps. |
| **m7** Progress restarted 3×, no Cancel | Progress reads "Step 1 of 3 · loading the reader 50% (first scan only)" → "Step 1 of 3 · reading the whole photo 43%" → "Step 2 of 3 · reading the plate close up 66%" → "Step 3 of 3 · checking the model and serial 68%". An overall bar (`<progress id="ocr-bar">`) only moves forward. A **Cancel** button stops the scan. Nothing after the current OCR job runs, and the form is left as it was. |
| **m8** Corrupt JPEG blamed HEIC | HEIC/HEIF is mentioned only when the type or name says heic/heif. Otherwise the message is "This photo file looks damaged or isn't a picture this phone can open — try another photo." |
| **m9** Answer 2 screens down | Thumbnail max-height 200 → 120 px (it now has the read boxes drawn over it). When a scan finishes, the page scrolls the Model field and its close-up into view. |
| **m10** Tool inputs lost | `index.html` saves each tool's typed readings to sessionStorage (`hvac-tool-<id>`), keyed by the field's `data-f`/`data-k`/id. It puts them back when the tool reopens, including after PT data loads asynchronously (MutationObserver), and fires `input` so the tool recalculates. Verified: PT 118 psig survives back/reopen. No tool files were edited. |
| **m11** Short serial message | Serials under 6 characters with no match show "This serial looks too short. Enter all of its characters…". |
| **m12** Search box useless in a walk-through | `#q` is hidden while a troubleshooting tree is open. |
| **m13** Query followed you across tabs | Each tab keeps its own search text. Switching tabs saves and restores it (Manuals "ML180" → Codes shows empty → back to Manuals shows "ML180"). |
| **m14** Header too tall | At ≤ 480 px the stats line is hidden (the counts are in Tools → About & help) and the header is tighter (smaller title and logo, less padding). On Troubleshoot the Yes/No buttons are about 165 px higher. |
| **m15** `light-dark()` needs WebView 123+ | Removed every `light-dark()`. Theme colors are now plain values: light by default, `@media (prefers-color-scheme:dark){:root:not([data-theme=light]){…}}` for Auto, and `:root[data-theme=dark]{…}` for the Dark choice. Two inline uses became tokens (`--warn-bg`, `--alert-bg`). No `light-dark()` is left anywhere in `app/` (outside ocr/pdfjs), so a "stripped" copy is identical; old engines get correct colors in all three modes. `color-mix()` is used only for the segment tint, where an old engine falls back to a transparent background with the colored underline still shown. Checked: OS dark → Auto (dark) → Light (white bg) → Dark → Auto; OS light → Auto/Light (white) → Dark (#0e0f12) → Auto (white). |

## POLISH

| Item | Done |
|---|---|
| p1 | Theme button 44 px tall. |
| p2 | "Text the reader saw" summary has 12 px vertical padding. |
| p3 | `.dec-links a{padding:12px 0}`. |
| p4 | Tool checkboxes are 28 × 28 (CSS in index.html; pt.js untouched). |
| p5 | Placeholder shortened to "Code, brand or model". |
| p6 | Both scan buttons centre their text ("Choose saved photo" wraps centred). |
| p7 | Brand options show just the brand name while the select is closed. On pointerdown/keydown they switch to "Name (alias, alias, alias)", and back on change/blur. |
| p8 | Zoom controls fit one row at 360–430 (gap 6, padding 10). The zoomed-out photo is centred (flex + `margin:auto`, which still scrolls correctly when larger). The read boxes are now overlays (percent-positioned), so they stay right at any zoom and after Rotate. The full photo is a Blob URL, not a multi-MB data URL that was re-parsed on every keystroke. |
| p9 | The step counter includes completed walk-throughs, so it advances across a goto. |
| p10 | The model card's meta line is now "Model number" (the number isn't printed three times). |
| p11 | Literature links on equipment and code pages get the same "Save offline" button as Manuals. `manualByUrl` also finds these links for the panel title. |
| p12 | Tesseract's diagnostics go to `/dev/null` (`debug_file`). No "Estimating resolution" console noise. |
| About | About & help explains the 3-step progress, Cancel, Rotate's keep-better rule, close-up zoom, and tapping rows to outline characters. |

## Not done / notes
- M9 (manual data), m1, m16: out of scope per instructions.
- The timing-table suggestions (lazy-load manuals.json, 200 ms debounce on Manuals) were not done, to avoid behavior changes outside the review's issue list. About & help still fetches manuals.json for its count.
- At 360 px the 15-character model shows at about 27 px tall on screen. The crop image itself holds it at ≥ 56 px, and the zoom button brings it to about 27–31 px with its surroundings visible. Making it bigger at 360 would mean cutting off the right end of the number, which is worse.
