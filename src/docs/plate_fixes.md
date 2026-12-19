# Rating-plate reading fixes (decode-ui.js, index.html)

## 1. Phone-resolution photos lost the model (and misread the serial or date)

**Why it happened**
- The plate close-up read (pass 2) set its size from the *tallest* label box. Merged boxes (e.g. "FUSE / BREAKER", 66 px)
  and "VOLTAGE!" from the warning sticker made that box large, so the crop was *shrunk*, never enlarged (scale clamped at 0.5).
  At 2400–4032 px the "close-up" was really a downscaled copy of most of the photo, including the warning sticker.
- The `MOD. NO.` label came out as `[o0.Xo.`, `[*00.N0.`, `|fo0.No.`, `40D.`. No model label, so no model line read.
  The value itself came out as `ATWLO036A1000BA` (A for 4, O for 9). That doesn't fit any format, so the model was dropped.
- `fixConfusions` could swap a serial that already fit the format for a wrong one (`22171K1ABF` → `2217IK1ABF`),
  just because other bad reads "agreed" with the change.
- The printed date was missed when "MFR DATE" was misread, and taken from a single misread ("8/2023") when it was found.

**What changed**
- Pass 2 sizes the crop from the *median* label height. It drops stray matches far from the plate (no more VOLTAGE),
  limits the crop's right edge, and enlarges or shrinks to about 40 px letters (scale 0.3–3, ≤16 MP).
- Label regexes accept common misreads (`SERALNO.`, `SRALN0.`, `[MOD`, `MODN0`). Leading punctuation is stripped from words.
- If one label can't be read at all, the lines just above and below the label that *was* found are read. A value from
  them is kept only if it fits a known format. This is general: model and serial sit on adjacent lines on nearly every plate.
- New pass 4: each number is cut tight from the full-resolution photo and read 4 ways (56, 72 and 110 px letters, plus
  a black-and-white copy at 64 px). This uses single-line mode and only A–Z0–9. Tests showed 56–110 px agree far
  more often than smaller sizes.
- Voting (`chooseValue`): every read of a number from every pass counts, weighted by the reader's confidence. Reads
  that match apart from O/0, A/4, S/5… back each other up. Brand format fit and printed-date fit decide first. Then each
  character is taken from the majority of the agreeing reads. Values without digits are rejected ("FACTS", "SERIES").
- `fixConfusions` never changes a value that already fits a format unless the change fits clearly better by itself.
  It is memoized, and it can use the printed date for serials.
- Printed date: the area around DATE/MFR is always read at two sizes, including the line below a two-line "MFR / DATE" label.
  A bare `M/YYYY` on the plate is a low-priority fallback. Candidates are voted, and the one that agrees with the
  serial's own coded date (same year, month ±1) wins ties such as 6 vs 8.
- Close-up boxes: word boxes that swallowed a neighboring line are skipped. A word that is the whole number with 1–2
  misread characters uses its own box, so the ends aren't cut off. The top and bottom come from the tightest box of the same number.

**Results** (same plate; expected 4TWL9036A1000BA / 22171K1ABF / June 2023)

| input | before | after |
|---|---|---|
| 1659 px (original) | ✓ ✓ ✓ | ✓ ✓ ✓ |
| 2400 px | model none, serial 2217IK1ABF, no date | ✓ ✓ ✓ |
| 3024 px | model none | ✓ ✓ ✓ |
| 4032 px | serial 22171K1A8R | ✓ ✓ ✓ |
| 1800 / 2800 / 3500 px | – | ✓ ✓ ✓ |
| 3024 px, blurred, JPEG q70 | – | ✓ ✓ ✓ |
| 3024 px rotated 90°, then Rotate | – | ✓ ✓ ✓ |
| non-plate image | – | "Couldn't find MODEL or SERIAL labels…", no errors |

Cost: about 14 small reads instead of about 5. Desktop scans take 5–7 s (they took 4–6 s before). Expect phones to take roughly twice as long as before. (Superseded: see section 5 for current timings.)

## 2. Point to Model / Point to Serial (zoom viewer)
- The new buttons under the zoom controls switch on a mode (`aria-pressed`) with a blue hint bar. In this mode, one finger
  draws a box and two fingers still pinch *and* move the photo (pinch now also pans in normal mode). With a mouse, drag
  draws the box. Esc leaves the mode.
- A tap grows to the text line under it, using word boxes from all scan passes. Tapping a label grows rightward to the value.
- A loose box is narrowed to the one line of text in it (block read plus the scan's word boxes). That line is then read
  6 ways: 56, 80 and 110 px, black-and-white, and ±3°. The result is voted and fixed against the chosen brand.
- A result sheet shows the close-up, an editable value, and **Use this model/serial** / **Try again**, plus up to 3
  other reads. Using a value fills the field and replaces its close-up and outline.
- "Couldn't find the … on the photo" / "No … read" under a field now links straight to point mode.

## 3. Report read error
- A **Report read error** chip sits next to Clear / Colors. It is visible after any scan and stays usable after typing.
- Panel: *What was wrong?* [Model] [Serial] [Both], then:
  - **Re-check it**: reads the field's box with stronger settings (11 sizes, tilts and black-and-white copies, plus a
    wider cut). Offers the reads that fit the format as 48 px buttons, marking the current one.
  - **Point to it on the photo**: opens the viewer in point mode for that field.
  - **Send a report**: fields to type corrections first (they update the main form).
    - **Submit report** (primary): only when `window.HVAC_REPORT.url` is set. Otherwise it says "In-app reports aren't set up yet."
      Privacy note: "Sends the photo and readings to the app developer's Google Drive."
      Native: `HVACNative.postReport(url, key, id, jsonText, jpegBase64)`, with the result arriving via
      `window.onNativeReport(id, ok, message)` (chains any earlier handler). Browser: `fetch` POST, `text/plain`,
      body `{key,id,json,jpeg}`, `mode:'no-cors'`. An opaque or ok response counts as sent.
    - Offline queue: IndexedDB `hvac-reports` / `queue`, key `id`, max 20 (oldest dropped). It retries one at a time on
      app start (after 4 s), on `online`, and after any successful send. The panel shows "N reports waiting to send",
      with **Send now** and **Delete** (Delete asks for confirmation inline).
    - **Send by email / other app**: native `HVACNative.shareReport(toEmail, subject, bodyText, jsonText, jpegBase64)`.
      The "Send reports to" email is stored in `localStorage['hvac-report-email']`. Privacy note: "The photo and readings
      are shared only with the app you pick." In a browser this becomes **Show report to copy**: a textarea with **Copy**,
      and an optional "Include the photo".
- Report JSON: `id` (base36 time + 12 random chars from A–Za–z0–9_-), `appVersion` (`HVAC_VERSION` or 'dev'), `time`,
  `device{userAgent,screen}`, `wrong[]`, `read{model,serial,brand,plateDate}`, `corrected{model,serial}`, `brand`,
  `brandName`, `fixNote`, `status`, `image{w,h,original,rotation}`, `boxes`, `passes[]` (each pass: name, scale/size,
  text, model/serial/brand/plateDate, raw read), `reads` (every weighted read), `dateCandidates`, `earlier` (the read
  before a rotation), `userFixes[]` (point and re-check actions), `ocrText`, and `closeups{model,serial:{box,jpegBase64}}`.
  The photo is sent separately as a JPEG: max 2000 px, quality 0.85, base64 without the `data:` prefix.

## index.html
- `window.HVAC_VERSION = window.HVAC_VERSION || '1.2.0'` and `window.HVAC_REPORT = window.HVAC_REPORT || {url:'',key:''}`
  are set before decode-ui.js loads.
- Styles for point mode, the result sheet, and the report panel use theme variables (light and dark), with ≥44 px targets.
  `.zv-scroll` is `position:relative`, so zoom anchoring no longer includes the top bar's height.
- `window.__hvacDecodeState()` was added for tests and diagnostics.

## 4. Target subcooling read as 3 (or 7) instead of 10

**Why it happened.** The old code ran one regex over all the reader's text joined together and took the first match.
The plate says `10 °F SC (TXV)`. The reader often turns the degree sign into a digit or letter: `10 3F SC (DV)` on the
2400 px photo, `10 7F SC` on the 4032 px one. The regex then matched `3F SC` and gave 3, or `7F SC` and gave 7.

**What changed** (`scCands`, `refCands`, `chargeInfo`)
- Candidates are collected from every pass's text, not just the first match. Each candidate is the number *before*
  the degree-sign junk. Each one is scored by how much of the pattern around it was read:
  - +2 for `F`, +1.5 for a real `°`, +0.7 for a digit or letter where the `°` should be
  - +3 for `(TXV)` right after the number, +1.5 for a misread bracket like `(DV)` or `(TN`
  - +1 for `OR SEE … CHART`
  - +2 when the value is in 5–20 °F. Values from 3–25 are allowed but score lower.
  - Candidates are then voted.
- Read fixes: `100 °F` → 10 (the degree sign read as a trailing 0). `1O` and `l0` → 10.
- Numbers are never taken from `SCCR`, `3.63 kg`, amps or decimals. A bare `8 SC` alone is too weak to show.
- Focused read of the SC line, in the background. The line is found from the `SC` word with a number before it,
  else `(TXV)`, else the `SEE … CHART` on the same line. Word boxes from the big reads often take in half of the next
  line, so the reader first reads the box, then bands half its height from the middle outwards (PSM 7). It stops at
  the first full `N °F SC (TXV)` read. On the 2400 px photo, the whole box read as `10K SESE`; the band at offset 0
  read `10 °F SC (TXV) OR SEE SH CHART`.
- Refrigerant uses the same approach. `HFC/HFO/HCFC/R/REFRIGERANT` prefixes are accepted, plus misreads like `41OA`,
  `4l0A` and `4548` (for 454B). A focused line read runs only when no strong candidate was found.
- The report JSON now has `charging` (the values plus every candidate with its score and source) and `timing`.

Results: 2400 px 3 → **10**, 4032 px 7 → **10**. The other photos stay at 10, and the Carrier test plate (`12 °F SC`)
reads 12. The Goodman test plate has no SC line, only `SCCR 3 kA`, and nothing is read from it, which is correct. The
blurred q70 photo still reads no SC value, the same as before.

## 5. Speed

**How it was measured.** Playwright drives the app (390×844, touch) with `Emulation.setCPUThrottlingRate 4` over CDP.
The test chooses the photo 8 s after opening the Decode tab, which is roughly how long it takes to frame a shot.
"Result" is the time from choosing the photo until the model and serial are on screen and the scan is no longer busy.
Each figure is the median of 3 runs, with base and new runs interleaved. Base is the code before this change.
Scripts: `/home/claude/prtest/bench.py` and `final2.sh`.

Caveat: Chrome's CDP throttle only slows the page's main thread. It does not slow the reader's web workers (CDP
answers "Operation is only supported for pages, not workers"). So a second test runs the whole browser in a cgroup
capped at 25 % of one core. That test is pessimistic because every thread shares one slow core, so it measures the
total work done.

| photo | base: result | new: result | new: background details finished | speed-up |
|---|---|---|---|---|
| 1659 px (original) | 8.4 s | 3.8 s | 4.7 s | 2.2× |
| 2400 px | 8.7 s | 3.8 s | 5.2 s | 2.3× |
| **3024 px** | **10.2 s** | **4.1 s** | 5.1 s | **2.5×** |
| 4032 px | 10.4 s | 3.7 s | 4.7 s | 2.8× |
| 1800 px | 7.9 s | 4.5 s | 4.7 s | 1.8× |
| 2800 px | 9.9 s | 4.0 s | 4.8 s | 2.5× |
| 3500 px | 10.1 s | 5.4 s | 5.4 s | 1.9× |
| 3024 px blurred q70 | 9.5 s | 5.6 s | 5.7 s | 1.7× |
| Carrier test plate | 6.2 s | 3.1 s | 3.7 s | 2.0× |
| Goodman test plate | 6.1 s | 3.4 s | 4.0 s | 1.8× |
| 3024 px rotated 90°, then Rotate (second scan) | 8.5 s | 5.7 s | 5.7 s | 1.5× |

- Opening the app and scanning at once (reader not preloaded yet), 3024 px: 4.4–4.8 s, against 10.2 s before.
- 25 % CPU cap, 3024 px: 31.0 s → 14.4 s (2.2×). 1659 px: 29.0 s → 12.2 s (2.4×). Goodman: 18.6 s → 8.9 s (2.1×).
- The test VM is noisy. Single runs varied by ±25 %. Base and new runs were interleaved so the comparison is fair.

All photos give the same model, serial, printed date and refrigerant as before. The only differences are the two
subcooling fixes above.

**What changed (kept)**
- **The reader is preloaded.** The first reader loads when the app has sat idle about 2.5 s after start. Both load
  when the Decode tab opens; the second only after the first is ready. This is skipped with Save-Data or under 2 GB of
  memory. The second reader needs ≥2 cores and ≥3 GB, and each reader takes roughly 40–80 MB.
- **Images go to the reader as 8-bit gray PGM.** Before, tesseract.js turned each canvas into a PNG on the main thread
  and the worker decoded it again. PGM saves about 0.5 s on the whole-photo read alone. It uses the same gray formula
  as before.
- **Big reads ask for the reader's TSV word list** instead of the full block tree, which carries every letter and its
  alternatives. The tree the code walks is rebuilt from the TSV.
- **`tessedit_do_invert=0`** for the whole-photo and plate close-up reads. Tesseract no longer re-reads low-confidence
  lines as white-on-black. This saves about 13 % on those reads.
- **Photo preparation does less.**
  - No full-size gray copy unless the photo is faded and needs stretching.
  - An unrotated photo of ≤4000 px uses the decoded bitmap directly (no 12 MP canvas copy).
  - The first read's gray copy is built in the same loop that measures contrast.
  - The viewer reuses the chosen file instead of re-encoding a JPEG for unrotated reads.
- **The scan reads only as much as it needs:**
  1. Whole photo (2200 px). This finds the labels and gives a first read of everything.
  2. Model line, serial line and date area, read from the whole-photo labels. When a label is missing, the lines
     above and below the other label are read instead. Two of these run at once when the second reader is loaded.
  3. Plate close-up. This only runs when a number still has no read that fits a known format, or when the vote is
     split. "Split" means near-miss reads (`K1ABF` vs `KIABF` / `KI1ABF`) number at least half the reads of the
     winner.
  4. Close reads, only for numbers not yet settled. A number stops once two close reads agree on a value that fits
     its format (and the printed date). Model and serial run at the same time.
  5. Result shown. Then, in the background ("Checking details…" spinner): the SC line, the refrigerant line when
     needed, a second date read when the first disagrees with the serial's date or found none, and the plate close-up
     if those need its word boxes. The background step can update only the printed date and the charging info,
     never the model or serial, so a field you are editing is never overwritten. Rotate, Clear, Cancel or a new photo
     stops it.
- Progress text and bar update at most every 150 ms.
- The manual-list lookup in the results is cached per model. It took about 140 ms per redraw at 4× throttle.
  (`index.html` exposes `window.manualsLoaded()` so an empty list isn't cached before `manuals.json` arrives.)

**Accuracy fixes needed so fewer reads give the same answers**
- Close reads were all weighted 0.3. The reader's overall confidence comes back 0 for clean single-line reads, so
  weighting now uses the average letter confidence.
- An extra character (`22171KI1ABF`): if the read fits no format but does with one character left out, the character
  the reader was least sure of is dropped.
- Close reads blank the margin above and below the line with the plate's background, and the box's top and bottom
  are first fitted to the line's ink (`tightenBox`).
- Single-line reads box each word over the whole strip's height. Those words used to be dropped. Now their top and
  bottom are taken from the label's line, so the close-up and close reads get the full number. Before, they could be
  cut from a truncated whole-photo word (`22171K1A`).
- `valueBox`: a word two or more characters shorter than the value is lined up character by character instead of
  using its own (cut-off) box.
- A label box twice the usual height (it swallowed the next line) is read as two half-lines. A close-read spot
  falls back to the line read's best guess when nothing fits a format yet; this fixed the model after Rotate.
- Printed date:
  - When no MFR/DATE label is read, a date-looking word (even a cut-off `6/202`) is used as the anchor.
  - The DATE line itself is read in bands.
  - A month read as `0` is offered as 6, 8 or 9, and the serial's own date chooses.
  - An exact month match with the serial now counts slightly more than ±1.
- After Rotate, "The rotated read found nothing better" is no longer shown when the first read found nothing.

**Tried and not kept**
- A smaller whole-photo read (1400–1900 px) was at most 10–15 % faster and lost the MODEL/SERIAL labels on 3 of 10
  photos.
- PSM 11 (sparse text) was slower.
- Splitting the whole-photo read across both readers was 1.45× faster on its own. Inside a scan on the 2-core test
  machine it gave no gain, because the page and photo decoding compete for the cores. It was slower under the CPU
  cap, and the different text lost the printed date on one photo.
- Decoding a reduced-size copy directly (`createImageBitmap` with resize) gave no gain.
