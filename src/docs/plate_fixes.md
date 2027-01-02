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

## 6. Read accuracy, honest "not sure", barcodes, photo sharing, brand list

### Test sets (all outside this repo)
| set | what | size |
|---|---|---|
| **real2** (primary) | owner's full-resolution HEIC plate photos (12 MP), hand-labelled | 53 photos |
| **real** | owner's job photos as saved in Drive: small copies, ~510×680 px | 66 photos |
| **synthetic** | rendered plates for 14 brand families (Carrier/Bryant, Goodman/Amana/Daikin, Trane/Am. Std, Lennox, Rheem/Ruud (HVAC + water heaters), York/Coleman/Luxaire, Nordyne, Mitsubishi, Fujitsu, LG, Rinnai, Navien, A. O. Smith, Bradford White) with real-format values (checked against decoders.json), 5 layouts (label + value, both on one line, value under the label, table cells, bilingual), 5 fonts incl. condensed, mono, dot-matrix/inkjet and embossed metal; one damage each: perspective 15–25°, rotation 8–15°, glare, shadow, low light + noise, motion blur, dirt/scratches, curved sticker, plate at 30 % of the frame, JPEG q62–72, 960–1200 px photos; plus the 10 older test photos | 145 photos |

Scripts: `/home/claude/prtest/set2/` (`synth2.py` + `vals.py` build the set, `acc.py` drives the real app in Chrome, `sum.py` tables,
`one.py` dumps every pass for one photo). Real-set scorers: `prtest/realtools/score.py`, `prtest/real2tools/score2.py`.
"Wrong-confident" = a field filled with a wrong value and **not** marked for checking.

### Results (field exact; real sets scored with the labellers' scorers, which also accept a dropped "-05" revision suffix)
| set | field | before: right | before: wrong-confident | after: right | after: wrong-confident | after: wrong but marked "check" |
|---|---|---|---|---|---|---|
| real2 (12 MP) | model (51 sure) | 11 | 13 | 13 | **0** | 0 |
| real2 | serial (47 sure) | 15 | 14 | 21 | **1** | 3 |
| real (510 px) | model (47 sure) | 5 | 3 | 6 | 2 | 0 |
| real | serial (33 sure) | 5 | 5 (+1 unsure field) | 10 | 1 | 2 (+1–2 on unsure/unreadable fields) |
| synthetic | model (145) | 54 % | 20 % | 52 % | **1 %** | 3 % |
| synthetic | serial (145) | 58 % | 25 % | 55 % | **0 %** | 4 % |

All unreadable fields in real2 still come back blank. Values held back as "possible" (not filled, one tap to use) were right
only 5 of 30 times on real2 and 3 of 25 on real, which is why they are not filled in. On the synthetic set 9 right values are
now offered instead of filled (single clean reads), which is the small drop in "right"; in exchange 65 confidently wrong
fields went to 1.

Synthetic by condition (model %, serial %; right / wrong-confident):

| condition | before | after |
|---|---|---|
| clean | 42/58 · wc 33/25 | 42/25 · wc 8/0 |
| perspective | 67/67 · wc 17/33 | 75/75 · wc 0/0 |
| rotation 8–15° | 8/8 · wc 25/33 | 0/0 · wc 0/0 |
| glare | 82/73 · wc 18/0 | 73/73 · wc 0/0 |
| shadow | 36/36 · wc 9/27 | 27/36 · wc 0/0 |
| low light | 55/55 · wc 27/45 | 64/55 · wc 0/0 |
| motion blur | 18/18 · wc 45/45 | 18/18 · wc 0/0 |
| dirt | 64/64 · wc 9/36 | 45/73 · wc 0/0 |
| curved | 64/91 · wc 9/9 | 73/91 · wc 0/0 |
| small in frame | 36/55 · wc 36/27 | 36/45 · wc 0/0 |
| JPEG q70 | 73/73 · wc 18/18 | 73/73 · wc 0/0 |
| 960–1200 px | 73/64 · wc 9/18 | 64/64 · wc 0/0 |

Synthetic by brand (model/serial right, before → after; wrong-confident after is 0 % everywhere except A. O. Smith model 11 %):
Carrier 80/80 → 80/80 · Goodman 60/60 → 60/50 · Trane 71/76 → 71/65 · Lennox 56/67 → 56/56 · Rheem 39/67 → 33/67 ·
York 56/56 → 56/56 · Nordyne 67/67 → 56/67 · Mitsubishi 56/44 → 56/33 · Fujitsu 44/33 → 44/33 · LG 44/44 → 44/44 ·
Rinnai 67/67 → 44/78 · Navien 44/22 → 33/22 · A. O. Smith 56/67 → 67/56 · Bradford White 22/33 → 33/44.

### Timing
CDP 4× throttle (bench.py, median of 3, interleaved): 3024 px Trane photo 4.1 s → 4.2 s; 1659 px 3.3 s → 3.3 s;
synthetic clean Trane 2.6 s → 3.0 s (the old code filled a wrong serial there; the new one reads more before giving up).
Unthrottled, real2 HEIC photos (incl. conversion) took the same in an interleaved check (5.1 s vs 5.1 s mean on 10 photos);
the 510 px set takes ~2 s instead of ~0.4 s because the photos are now read at all (they used to stop at "no labels").
The barcode scan runs in its own worker, in parallel, with a 1.5 s budget.

### What changed (decode-ui.js)
- **"Sure / check / possible" per field.** *Sure* (filled): fits a format the library is confident of, two different reads
  saw exactly that, no near-miss reads compete, and a serial agrees with the printed date. *Check* (filled, amber outline,
  "Not sure of this read — check it against the close-up"): fits a format and two reads (or strongly weighted agreeing reads)
  back it. *Possible* (not filled; amber note with a one-tap chip and the close-up): anything thinner — a single read, a value
  that fits no format, or one that needed 3+ look-alike swaps. A serial with no brand to hold it to (no brand on the plate and
  the model doesn't say), or that only fits a loose format ("any 7 digits"), needs two reads. Typing, Point-to-it, Re-check or
  tapping the chip clears the flag. `trace.level` / `trace.levelWhy` record why, in read-error reports.
- **Small photos are enlarged** for the whole-photo read (up to 3×, to ~2200 px). Alone this filled more fields but more
  of them wrong; the levels above are what make it safe.
- **Sideways photos** are turned automatically: when the whole-photo read finds no label and little plate wording, a
  half-size copy is read turned each way; the way that reads like a plate wins ("The photo was sideways…").
- **Value under its label / larger than its label**: `valueWords()` finds the number right of the label (by vertical overlap,
  not only centre line) or on the line below it; the line strip and the close-read box are cut around those words.
  A label garbled by one letter ("HOBEL NUMBER") counts when NUMBER/NO follows. With no value found, the line under the label
  is read too, and a strip with no format-fitting value is re-read slightly blurred (dot-matrix / inkjet print).
- **Rule-guided correction** (`cheapest()`): each decoder regex is compiled to a small automaton and the cheapest string it
  accepts is found from the read characters and their look-alikes (weighted swap costs, e.g. O→0 0.4, S→6 0.9, I→9 1.2;
  trailing characters a prefix-only format leaves over cost 0.3 each). Used only when one or two common swaps don't make the
  value fit; ~1.5 ms for all model rules.
- Neighbouring words are joined when looking for a format-fitting number anywhere ("EL 296 UH090XV48C"); a model's
  dash-revision suffix is kept ("…48C — 06"); plate wording inside a "number" (4500 ABOVE, DATE…, SERIE) is rejected.
- **Brand from the plate** ignores ordinary words and 2–3 letter aliases (Performance, Comfort, Professional, State, GE, LG…)
  that made correct numbers "not fit"; if the plate's brand fits nothing but the model fits exactly one other family, the
  model wins (marked "check"). A model that fits one family holds the serial to that family's formats.
- **Barcodes** (`app/barcode.js`, `<script>` added before decode-ui.js): scanned on the full-size photo in parallel with
  the first read (aborted on cancel). A code's value is used only if it fits a decoder format (of the plate's brand when
  known) **and** agrees with the reader's own read (≤2 edits, or the same number with a short suffix such as -U1 / T) or sits
  next to that label — then it is *sure*. A value the code itself tags as model/serial (ISO 15434 P/S, "S/N:") that fits a
  format but has no OCR agreement is filled as *check*. Part numbers, lot codes and URLs never fill a field. A barcode box is
  the close-up only when no printed characters were found. Recorded in `trace.barcode` (codes, why used / not) and
  `trace.final.src`. On the 510 px set four plates now get their serial or model from a QR / DataMatrix.
- **Opt-in plate-photo sharing** (`window.HVACShare` = `{status, sendNow, refresh}`; settings `share.enabled` default off,
  `share.wifiOnly` default on, shown in the About tab): a one-time card on Decode after a successful scan (Turn on / No
  thanks, never shown again after either). A sample is queued only when the numbers count as confirmed (field edited, an
  offered read used, or left 20 s) and the next photo is picked, Clear is tapped, or Decode is left / the app hidden.
  Payload: a crop around the plate (model/serial boxes + nearby plate words, else the middle 80 %), ≤1600 px, JPEG via canvas
  (no EXIF/GPS), ≤500 KB, and JSON {install id, brand, read, confirmed, edited, readSource, level, conditions, timing,
  appVersion, device: platform/UA/screen}; no free text, no full photo. Queue in IndexedDB `hvac-share` (50 items / 25 MB,
  oldest dropped), backoff on failure, 15 min hold on the receiver's `retryLater`. Auto-send only on `connection.type` wifi /
  ethernet without Save-Data when Wi-Fi only is on; cellular and unknown (iPhone) wait for "Send now" (shown on Decode with
  the count and size). Read-error reports now carry the install id and `type:'report'`. Privacy text updated in
  `tools/about.js` and the footer. Metrics event `training-sample-sent`.
- **Brand drop-down**: one entry per brand name from each family's name + aliases (Bryant, Payne, Heil, Tempstar, Amana,
  Janitrol, Luxaire, Coleman, Ruud…), A–Z after Auto-detect; company-name variants and product lines are left out; names in two
  families get a qualifier ("Daikin (ducted)" / "Daikin (ductless)", "Day & Night (Carrier family)" / "(ICP family)"). Value
  `id|name`; `ds.brand` stays the family id; the picked name shows as the heading with "<family> family — decoded with … formats".
- Privacy: the real customer serial in comments and these notes was replaced with a made-up one (22171K1ABF).

### Tried and not kept
- Upscaling alone (no levels): more fields filled on the 510 px set, but the wrong-confident share roughly tripled.
- Trusting one clean read when the letters are tall (≥16 px): admitted garbage serials at 12 MP ("E3853SAES"-like reads).
- Trusting one clean read of a well-known model format: right only about half the time on real plates (tails cut off).

### Remaining weak spots
- Dot-matrix / inkjet values on Carrier/Bryant and some Rheem plates are still mostly unread (the whole-photo read misses
  them; the blurred retry helps only when a label was found).
- Rotated 8–15° and motion-blurred photos: nothing reads confidently any more (before, mostly wrong values).
- 510 px photos: characters ~7–10 px tall; 6/S, 9/I, 3/I can't be told apart, so most values end as "possible".
- Model tails / revision suffixes are sometimes cut short ("…1000A" for "…1000AC"); these now stay "possible".
- Formats missing from decoders.json keep right reads as "possible": Daikin ASXS…/E00…, Mitsubishi 7-digit+T and new
  long serials, Nordyne G6RA…, Rheem/Weatherking WG…-07EAUER, several water-heater models.
- Barcodes at 510 px rarely decode; at 12 MP the 1.5 s budget sometimes ends before the tiled passes reach a small code.

Tests: `python3 site/test_share.py` (28 checks: off by default, card, Wi-Fi / cellular / unknown network, Send now,
offline→online, 50-item and 25 MB caps, retryLater, crop without EXIF), prtest `ui.py`, `ui2.py`, `ui3.py`,
`node scripts/test_decoders.js`, `python3 site/test_site_pwa.py` after `python3 scripts/build_site.py`.

## 7. Tilted plates, photos taken at an angle, point mode on tilted text, labels glued to values

### Test sets (all outside this repo; made-up values only in the synthetic ones)
- real2 (53 full-resolution HEIC phone photos), the 510 px set, the synthetic set (145) as in section 6.
- New synthetic tilt set: 60 plates (12 families), each tilted 5, 10, 15 or 20° (either way, mild perspective) or
  keystoned (25–35° perspective about one axis + 4–10° turn); fonts, layouts and value styles as the synthetic set.
- Two owner photos: a tilted (~12°) furnace plate with perspective, and a curved, angled water-heater label in a
  monospace font with the value glued to its label ("Model No:XY250Q7Z" style).
- Point mode measured through the UI itself (zoom viewer, Point to Model / Serial, taps with a few pixels of jitter): on
  every model / serial spot of the tilt set and of real2 (at the box the scan found; when the scan was wrong, at the
  scan's word box that looks most like the true value), 2 taps per spot; and 3 taps + 3 drawn boxes per field on the two
  owner photos.

### What changed (decode-ui.js)
- **Text direction without reading** (`textTilt`): letter-sized ink blobs on a ~1100 px copy, tiles of the photo, a
  projection-profile angle per tile, then a vanishing point fitted to the tile angles (a plain tilt comes out as a point
  at infinity). ~20–40 ms, measured only when it can matter (no MODEL/SERIAL label read, or a number not sure).
- **Straightening** (`warpPlan`, `warpCanvas`): one turn + perspective warp that levels every line, cut to the text
  area, ≤ 4000 px; the whole-photo read of a straightened photo gets the lighting evened out first (`flattenPGM`).
  Triggers: no label read and text ≥ 4° off level → read the straightened photo instead; or a number not sure and the
  text at its label ≥ 3° off level → read the straightened photo too, with every read so far carried over and voted
  together; a number the first read was already sure of is kept as it was. The viewer then shows the straightened
  photo (`ds.warped`, note in the status line).
- **Levels**: two close reads at different sizes that saw exactly the same value, no look-alike swaps, in a format
  the library is sure of, count as backing (monospace print reads with low confidence even when right); letters under
  ~14 px with I/O/S/Z/B are never *sure*.
- **Point mode on tilted text** (`tiltedSpot`, `localLines`, `cropLine`, `readLine`): the letters around the tap (or
  in the drawn box) give the local text angle and lines; the nearest line(s) are cut out along their own direction,
  the lines above and below masked out, and read at several sizes / black-and-white / ±2–4° (more only when not sure);
  when nothing fits, the box's line is tried at −20…20° (used only when the plain reads found nothing in a known
  format). A drawn box goes along the lines from 2° off level; a tap from 5° (below that the plain reads of the scan's
  word line come first, with the letters' line as fallback — steadier on busy real photos), and only when the tap is
  on or right next to a line of letters. A tap on a label with nothing readable next to it also tries the next two
  lines (a value printed under its label).
- **Point mode levels and stability**: *sure* = fits a format the library is sure of, no swaps, ≥ 3 reads of the
  spot saw exactly it and few near-misses; *check* / *guess* below that, with the message on the sheet, and a used
  *check* stays marked. A tap on a number an earlier tap already read in a known format reads that same line again
  (after a read that fit nothing, the line is picked afresh); reads of earlier points at the same spot are voted in at
  0.6 weight, but they don't decide whether to read the line along its own direction and don't change the level.
  With no brand on the plate, a serial is held to the brand family that the model in the box fits (as the scan does),
  so it isn't "corrected" into another brand's format.
- **8 / S loop check** (`holeCheck`, `loopsIn`, point mode and Re-check only): the reader can read a bold S as 8 with
  high confidence. Each 8/B/S/5 inside a number-like word is looked at in the close-up: an "8" with no closed loop
  becomes S, an "S" with two loops becomes 8. Skipped when the letter is small, isn't one solid stroke (dot-matrix),
  or is mostly ink (a blurred 8). A value that needed it is never *sure*.
- **Label glued to the value**: "SERIALNOAB1234567" keeps its value (the label is cut off instead of the word being
  dropped as a label); "NOXY250Q7Z", "N°…", "1NOXY250Q7Z", "ALNO…" are cut after the N/NO, and every way of cutting
  is weighed (the cut that fits exactly as read wins over one that needs swaps — "LNO1…" gave "O1…" before).

### Results (field exact, right / total; "wc" = wrong but shown as sure)
Auto scan, published → now:
| set | model | serial |
|---|---|---|
| synthetic tilt (60) | 9 → 45 (wc 0 → 0) | 11 → 40 (wc 2 → 2, the same two digit misreads) |
| — tilt 5° / 10° / 15° / 20° / keystone (12 each) | 3/1/0/0/5 → 8/9/10/11/7 | 5/2/0/0/4 → 8/8/9/10/5 |
| real2 (53, labellers' alternates accepted) | 13/51 → 25/51 (wc 0 → 0) | 21/49 → 26/49 (wc 1 → 2) |
| 510 px set | 5/61 → 8/61 (wc 2 → 1) | 11/53 → 13/53 (wc 1 → 1) |
| synthetic (145) | 76 → 83 (wc 1 → 1) | 82 → 89 (wc 0 → 0) |
| owner photos (2) | 0 → 2 (both *check*) | 0 → 1 (*sure*); the furnace serial stays empty in auto |

The new real2 wrong-but-sure serial is a Z read as 2 in a format that allows either; it became *sure* because the
model now reads and gives the brand.

Point mode through the UI (2 taps per spot; spots both versions had):
| set | published | now |
|---|---|---|
| synthetic tilt (77 spots, 154 taps) | 48 right | 115 right (all 112 spots: 169/224) |
| real2 (70 spots, 140 taps) | 64 right | 79 right |
| same answer on both taps | 77/77, 69/70 | 70/77, 66/70 |
| owner photos, 3 taps + 3 boxes per field | furnace model never read, serial always wrong; water-heater model box read wrong/empty | 24/24 right, the same answer on every repeat; furnace numbers *check* |

Sure-but-wrong taps in the final runs: 2 on tilt (a digits-only serial with no brand; now *check* under the last rule)
and 2 on real2 (G read as 6 in a serial whose format takes either).

### Timing (4× CPU throttle, same machine, published → now, time to first result)
- real2 subset (6 photos): median 9.3 s → 15.9 s; synthetic tilt subset (6): 2.8 s → 7.6 s; owner photos 5.0 → 10.1 s.
- The extra time is the second read of the straightened photo (about +5 s at 4×, of which ~3 s is the full-size
  warp). It runs only when the first read isn't sure and the text at the labels is ≥ 3° off level (or no label was
  read) — but on phone photos that is often the case. A straight photo that reads sure pays nothing.
- Point mode: about 0.5–1.5 s per tap unthrottled (published 0.3–1 s); repeat taps on a number already read are
  faster.

### Remaining weak spots
- The full-size warp is the main cost; a smaller warp output was not tried (would need the benchmarks rerun).
- Point mode on busy real photos: a tap between two lines can still pick the other line (66/70 spots gave the same
  answer twice); a drawn box is steadier.
- Look-alikes the format can't settle (Z/2, G/6, B/8 inside a free-character position) can still be *sure*.
- Dot-matrix values are not helped by the loop check (skipped on purpose).

Tests: prtest `ui.py`, `ui2.py`, `ui3.py`, `ui4.py` (label glued to its value, 8/S loop check, made-up values),
`node scripts/test_decoders.js`, `python3 site/test_site_pwa.py` and `python3 site/test_share.py` after
`python3 scripts/build_site.py`. Point-mode / benchmark harness: prtest `tilttools/` (ptbatch.py, pt.py, summ.py).

## 6. Guided camera capture ("Scan with camera")

New file `app/camera.js` (precached by `scripts/build_site.py` like every app file), styles in `index.html` (`.cam*`),
glue in `decode-ui.js` (`openCamera`, `takeFile`). The old **Take photo** / **Choose saved photo** buttons are unchanged.

- **Live view**: `getUserMedia`, back camera, asks for 4096×3072, then 3840×2160, 1920×1080, any. The whole camera
  picture is shown (`object-fit: contain`): a cropped full-screen view hides ~40 % of a portrait photo's width, so
  people would frame the plate too small. A 4:3 frame guide sits on the picture between the top and bottom bars.
- **Checks** (5 per second, ~10 ms each on a desktop; slower phones check less often), on the part inside the frame
  scaled to ≤ 400 px, plus a 1:1 patch where the letters are:
  too dark (mean < 45 and 95th percentile < 90) → shaking (change from the last check) → glare (a grid cell mostly
  clipped white, with no letters, in or next to the text — a plate that's just bright with dark letters is not glare;
  the cells are hatched on screen) → letters (adaptive threshold + connected parts; too few → "Move closer", or
  "Move back a little" when the few are huge; median letter height in the *saved photo* < 22 px → "Move closer") →
  sharpness (Laplacian ÷ gradient energy, against the best of the last few seconds; reset when the view changes) →
  text angle > 20° (nearest same-height letter) → "Looks good". A status must hold two checks before it shows.
- **Capture**: after 0.8 s of "good" (auto-capture; off/on chip, `localStorage['hvac-cam-auto']`), or the shutter.
  `ImageCapture.takePhoto()` at the largest size the camera offers, flash off unless the light is on; a photo that
  comes back turned differently from the live view is turned back (thumbnail compare). Without ImageCapture (iPhone
  Safari, Firefox) or if takePhoto fails/is smaller: the sharpest of 3 video frames at the track's real size, JPEG 0.95.
- The file then goes through `takeFile` → `photoFile` → `scan`, the same road as a chosen photo (sharing hook too).
  `ds.capture` (how, source, size, the checks at that moment) is added to read-error reports as `capture`.
- **Stopping**: every track is stopped on capture, Close, Esc, Back (own history entry), tab change, `pagehide`;
  while the app is hidden the camera is stopped and restarts when it's visible again.
- **Errors**: permission denied / no camera / camera busy → a card with **Take photo instead** (opens the normal
  picker from that tap) and Close (Try again when busy). No secure context or no `getUserMedia` → the normal picker
  opens straight away with a one-line note. Not offered inside the Android app's WebView (it has no camera permission;
  set `HVACNative.liveCamera = true` once the app grants `onPermissionRequest`).
- Torch button only when the track reports `torch`; tap-to-focus only with `pointsOfInterest` / `single-shot` focus.
- Test: `python3 site/test_camera.py [--shots DIR]` (fake camera fed a made-up plate video; 39 checks).

## 8. Fix-it feedback: the scanner learns from the person's own corrections (app/learn.js)

**What it does.** When a model or serial filled in from a photo is changed by the person and then used, and the
change looks like a misread of what was read, the app remembers the mix-up on this phone and watches for it on later
photos of that brand.

- **Detecting a correction** (`learnCommit` in decode-ui.js). `ds.readOf[field]` holds what the photo read put in
  the field: `read`, `raw` (the reader's own text, when the general look-alike fix changed it), `level` (ok / check /
  guess), `conf` (the weighted backing of the read, `levelWhy.support`; in point mode, the count of exact reads),
  `how` (`auto`, `camera` for "Scan with camera", `tap` or `box` for point mode) and the brand family. A correction
  is committed when the person changed the field and then left it (`change`), picked the next photo, tapped Clear or
  left Decode (all through `shareFinish`), or edited a point read before **Use this …**. Only changes the person made
  count (a field still holding an earlier unit's number isn't one). Editing the same field again replaces the earlier
  correction for it, so it never counts twice.
- **Only plausible misreads** (`HVACLearn.diff`): the same length with 1–3 characters changed (and no more than a
  third of the characters), or exactly one character added or dropped. Anything else — another unit typed over it —
  is ignored. Values shorter than 4 characters are ignored.
- **Stored** (`localStorage['learn.v1']`): the last 300 corrections (`field, brandFamily, read, corrected, level,
  ocrConfidence, how, kind, pairs`) and aggregated counts keyed `family|field|slot|from>to`. The slot is `L` when the
  brand's formats only allow a letter there, `D` for a digit only, `X` for either or when the corrected value fits no
  format (`slotClass`: the corrected value with that character swapped for a few letters and digits, checked against
  the brand's formats). When the general look-alike fix had changed the character before it was shown (the reader saw
  "8", the field showed "B", the person typed "S"), the reader's own pair (8 → S) is counted too. Brand family: the
  brand on the plate or picked, else the one family the model fits, else the one family the corrected value fits, else `any`.
- **Using it** (`learnedSwap` → `HVACLearn.suggest`). Only for a number that isn't sure (`level !== 'ok'`, and not a
  value carried over as sure from an earlier read). Swaps learned for that family and field are tried most-backed first:
  the 8 best single swaps and their pairs (≤ 36 candidates, no extra reads). Backing: same family and slot counts 1,
  same family in an unknown slot 0.75, another slot 0.5, another family 0.25; a swap needs ≥ 0.5 to be tried. A
  candidate is taken when it fits the brand's formats (and printed date, for a serial) better than the read; or, when
  both fit equally, if every swap was backed at least once (≥ 0.75) and more often than the opposite fix, or if the
  general look-alike fix had changed that character anyway. Fewer swaps win, then the better fit, then more backing.
  - The result is **"check" at most** — never "sure". A read that was "guess" becomes "check" only if it had the backing
    a "check" needs (2+ agreeing reads or support ≥ 2.3); otherwise it stays an offered "Possible serial".
  - Status: "Changed the serial from 4518B76543 to 4518S76543 — you've fixed B vs S before." The read as seen stays one
    tap away ("Use the read of the serial as seen: …"). Putting the original character back counts that learned pair
    one less (`HVACLearn.weaken`) and is itself learned as a correction.
  - Point mode does the same for a point read that isn't sure; the result sheet says "Read as … — changed to fit your earlier fixes".
  - The scan's trace has `learned: {field: {from, to, swaps, levelBefore}}`.
- **UI.** When a correction is learned, a small note at the bottom for 5 s: "Got it — will watch for B vs S on
  Carrier serials." (for an added/dropped character: "Got it — noted the missed character in that serial."). About →
  Settings has **Reading fixes remembered**: "N corrections remembered on this phone." with **Forget corrections**
  (clears `learn.v1`; disabled when there is nothing to forget).
- **Sharing.** Nothing is sent for learning by itself. When photo sharing is on, the training sample queued for that
  photo carries `corrections: [{field, brandFamily, read, corrected, kind, pairs: ['B>S'], level, ocrConfidence, how}]`
  and `learnedSwaps` (the scan's `trace.learned`, or null) in its JSON. Wi-Fi only and the queue work exactly as before;
  with sharing off nothing is queued or sent (corrections are still remembered on the phone). Read-error reports also
  include `corrections`. **Receiver:** `report-receiver/Code.gs` saves the posted JSON as `data.json` unchanged, so
  the corrections are already stored with each sample — no redeploy needed. They don't appear in the log Sheet. To
  get a column there, the change would be: in `doPost`, add
  `(data.corrections || []).map(c => c.field + ' ' + c.read + '→' + c.corrected + ' (' + c.level + ', ' + c.how + ')').join('; ')`
  to the `log(...)` row, and add a 'Corrections' header in `log()`. (Existing Sheets would need the header added by hand.)
- **Files.** `app/learn.js` (new; loaded before decode-ui.js in index.html; precached by the build like every app
  file), `app/decode-ui.js` (`slotClass`, `learnedSwap`, `learnCommit`, `learnNote`, the hook after the "how sure"
  step in `scan`, point mode, `shareFinish`, `buildReport`), `app/about-tab.js` (Settings row).
- **Test:** `python3 site/test_learn.py` (made-up Carrier-style plates drawn on the fly; 32 checks): diff rules;
  read → edit → leave the field records the correction with family, read, corrected, level, confidence, how and a
  letter slot; the note; a typed-over number isn't learned; a second, different plate with the same mix-up gets the
  learned swap as "check" with the read-as-seen chip; a sure read is never changed; About count and Forget; sharing on
  (held on cellular with Wi-Fi only, sent on Wi-Fi, JSON carries the correction) and sharing off (nothing sent).

## 9. Nightly run 2026-12-20: serials in formats the library doesn't list

**What changed (decode-ui.js, the "how sure" step).** A serial that fits none of the brand's serial formats used to be
only offered ("Possible serial", not filled in), however many reads agreed. Models already had a rule for this (a model
in an unknown format read the same way again and again is filled in, marked *check*). Serials now get the same, a
little stricter: no format fits, **3 or more reads saw exactly that value**, the weighted backing is ≥ 4, it is 7–16
characters with at least 5 digits, fewer than 2 of O/I/S/Z/Q, and it isn't the model number. Such a serial is filled in
as *check* (amber, "Not sure of this read"), **never "sure"**. Typical cases: newer Daikin ductless serials and other
formats not yet in decoders.json. A serial read only once or twice stays offered: those were wrong far more often than right.

**Results** (field exact, right / readable fields; "ws" = wrong but shown as sure; same machine, published → now):
| set | model | serial |
|---|---|---|
| real2 (53 HEIC photos) | 25/51 → 25/51 (ws 0 → 0) | 26/49 → 28/49 (ws 2 → 2) |
| 510 px set (66) | 8/61 → 8/61 (ws 1 → 1) | 11/53 → 13/53 (ws 2 → 1)* |
| owner photos (2) | 2/2 → 2/2 | 1/2 → 1/2 |
| shared samples with confirmed numbers (5) | 2/4 → 2/4 (ws 2 → 2) | 4/5 → 4/5 (ws 1 → 1) |
| synthetic, fresh seed (38 of 75) | 19/38 → 19/38 (ws 0 → 0) | 20/38 → 20/38 (ws 0 → 0) |
| synthetic tilt, fresh seed (23 of 45) | 18/23 → 18/23 (ws 0 → 0) | 17/23 → 17/23 (ws 0 → 0; one blank became a wrong *check*) |

Time to first result (bench.py, 4× CPU throttle, 8 photos — 4 HEIC, 2 at 510 px, 2 synthetic — interleaved):
median 11.0 s → 10.2 s (the rule costs nothing measurable; the difference is noise).

Tests: `node scripts/test_decoders.js`, `site/test_site_pwa.py`, `test_share.py`, `test_camera.py`, `test_learn.py`,
prtest `ui.py`–`ui4.py`.

\* The two real2 gains are the new rule (both unknown-format serials, now *check*). On the 510 px set the changes are
run-to-run variation (the baseline ran with another job sharing the CPU; the same photos changed the same way on an
unrelated run), not this rule.

**Tried and not kept (same night):** using the letter-shape check (`textTilt().sideways`) to trigger the sideways
re-read even when a label or two was read, reading the turned copy at full size. It found every 90°-turned photo in
both real sets, but at 510 px the turned reads find nothing either, and on 12 MP it only turned one more photo whose
serial was already right (*check* → *sure*). No gain in right fields, and each hinted photo costs one more full read.

**Next:** formats for the unknown serials (Daikin ductless, Nordyne G6R…, State/GE water heaters) so they can reach
*sure*; upside-down photos (180° is never tried); 510 px photos remain limited by letter size.

## 10. Weekly run 2026-12-21: fewer wrong numbers shown as sure, table headers, upside-down photos

**What changed (decode-ui.js only).**
- **Table layouts: the value under a centred header.** `valueWords` already took the line under a label when nothing
  usable sat to its right, but only if the value started near the label's left edge. In a table the header ("SERIAL
  NUMBER") is centred over its value, which can start several letter-heights further left. A value under the label
  that spans the label's middle (6+ characters) now counts too. On a water-heater plate laid out as a grid this was the
  difference between the serial and the "ITEM ID" number next to it (which fits a plain 10-digit format and was shown
  as sure).
- **Dates printed as month/day/year.** The date-area read took "03/14/2009" as March 2014 (the day as the year). A full
  m/d/yyyy date now gives the month and the 4-digit year.
- **Serial checks that use the words' places** (after the "how sure" step, before the tilt re-read):
  - *Letter slot* (`letterSlotDoubt`): a digit at a spot where the **same** serial format also takes a letter followed
    only by digits (2/Z, 5/S, 8/B, 0/O, 1/I, 6/G — e.g. the optional letter after the month/year in a Rheem/GE water
    heater serial) can't be told apart by the format, so the serial is never "sure" (marked *check*). Not applied to a
    value a barcode gave.
  - *Another label's number* (`otherLabelNear`): a serial printed beside or under ITEM / ID / PART / P/N / CODE / CAT /
    LOT / REF / STYLE / PRODUCT … with no SERIAL label as close is never "sure". (A guard; it did not fire on the test
    sets once the table fix above picked the right number.)
  - *I and O in a serial* (`ioDigit`): in a serial that isn't sure, I → 1 and O → 0 where the brand's format still fits
    at least as well. Serials hardly ever use I or O, and small print can't tell them apart (a Trane-style "…KT1BF" read as
    "…KTIBF"). Stays *check* at most.
- **Listing-mark numbers are never the serial** (`listingMark`): a number under or beside INTERTEK / ETL / CONTROL
  (the listing's control number, 7 digits, which fits plain all-digit serial formats) has its reads dropped and the
  serial is picked again from the rest (or left empty).
- **Part labels are not the unit's labels** (`partLabel`): "Blower (Ventilateur) Model: 123456", "Motor model",
  "Coil model" — a MODEL/SERIAL label with a part word just before it on the same line is skipped when finding the
  unit's model/serial and when planning the line reads.
- **Upside-down photos.** The sideways check (whole-photo read found no label and little plate wording) now also tries
  180°, only when neither quarter turn reads like a plate. Costs one more half-size read on those photos only.
- `trace.levelWhy.serial` records `letterSlot` / `otherLabel` / `ioDigit`; `trace.dropped` the dropped listing number;
  `trace.sideways` the scores of the turns tried.

**Method.** Same kit as section 9: published build vs this build, each photo read in a fresh page (runner records
sure / check / offered). Real sets read once each; every photo whose result differed between the two builds was read
3 more times with each build, alternating, to separate the changes from run-to-run variation (barcode passes and
close reads depend on load). Synthetic sets were made fresh (new seeds) and read by both builds.

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build, single full run):
| set | model | serial |
|---|---|---|
| real2 (53 HEIC photos) | 25/51 → 25/51 (ws 0 → 0) | 27/49 → 28/49 (ws 2 → 1) |
| 510 px set (66) | 8/61 → 8/61 (ws 0 → 1)* | 12/53 → 14/53 (ws 1 → 1) |
| owner photos (2) | 2/2 → 2/2 | 1/2 → 1/2 |
| shared samples, user-confirmed (8 unique photos) | 4/7 → 4/7 (ws 0 → 0) | 5/8 → 6/8 (ws 1 → 0) |
| synthetic, fresh seed (45) | 24/45 → 24/45 (ws 0 → 0) | 23/45 → 23/45 (ws 0 → 0) |
| synthetic tilt, fresh seed (30) | 18/30 → 18/30 (ws 2 → 2) | 21/30 → 21/30 (ws 1 → 1) |
| synthetic turned upside down (8) | 0/8 → 5/8 | 0/8 → 3/8 (the same as those plates upright) |

What the changes did (stable over the repeated reads): two 510 px Trane serials I → 1 (wrong *check* → right *check*);
one water-heater serial (ITEM ID shown as sure → the real serial, sure); one Rheem-made serial with the 2/Z letter slot
(wrong *sure* → wrong *check*); two listing-mark numbers no longer filled in as the serial (wrong *check* → empty or
offered). The real2 serial gain (28 vs 27) is one photo that goes either way from run to run with both builds.
\* Not this change: a Mitsubishi QR code holds the service reference (model + "-U1"); when the barcode pass gets its
full time budget the QR value is used as the model and shown as sure, with both builds (seen in 1 of 6 repeated reads
of the published build too). The hand label is the model without the suffix (see "Next").

Totals across real2 + 510 px + owner photos: 75 → 78 right (deterministic part +2 serials; the third is the
run-to-run photo above); with the shared samples 84 → 88. Wrong-but-sure: serial 2 → 1 (real2), 1 → 0 (shared).

Time to first result (bench.py, 4× CPU throttle, 8 photos — 4 HEIC, 2 at 510 px, 2 synthetic — each read twice per
build, alternating): median 10.0 s → 10.5 s (sum over all 16 reads +3 %; within run-to-run spread). The new checks are
word scans; the 180° read only runs on photos where no label was found and neither quarter turn read like a plate.

Tests: `node scripts/test_decoders.js` (702), `site/test_site_pwa.py` (32), `test_share.py` (28), `test_camera.py` (41),
`test_learn.py` (32), prtest `ui.py`–`ui4.py`: all pass.

**Tried and not kept (same run):**
- Joining a short letter prefix printed apart from the serial ("RH" + the rest) when the joined value still fits: never
  fired on any set (the one plate it was meant for has a barcode that holds the serial without the prefix).
- Reading the line *above* a MODEL/SERIAL label when nothing is beside or under it (plates in a row of boxes with the
  caption under the number): the strip lands on the number, but the reads of it were still wrong; no gain, one more read.
- Cutting a short service suffix ("-U1") off a model taken from a QR code: reverses the documented choice in BARCODE.md
  (the code's value is the more complete one); left for the owner to decide (see Next).

**Next:**
- Decide the convention for suffixes that the plate and its QR code carry but the hand labels leave off or keep:
  the Mitsubishi model's "-U1" (service reference) and the serial's trailing letter "T" (the labels disagree with each
  other on the trailing T). Until then those fields count as wrong (and once as wrong-but-sure) whenever the QR is read.
- Trane 2010+ serials: S read as 8 inside the letters-and-digits part (seen in three sets and in one of the person's
  own corrections). The format allows either there, so nothing can catch it; a tighter format would let the look-alike
  fix do it.
- Nordyne G6R… models/serials and State water-heater models are still missing from the formats (data, not reader).
- Upside-down photos with small or strongly angled text stay unread: the 180° check uses a half-size copy.

## 11. Nightly run 2026-12-21: water-heater model formats the library didn't have

**What changed (data only: `data/decode_tank_wh.json` → `app/decoders.json`).** Several water-heater plates were read
almost right but never filled in, because the model fits no format in the library, so the look-alike fix (S/5, G/6,
D/0…) had nothing to aim at and the value stayed an offered guess. Three documented model layouts were added:
- **GE SmartWater gas** (made by Rheem): `SG` + gallons + T/S height + tank-warranty years + design letters, with the
  two trailing revision digits allowed and nothing after them (example layout: SG40T06AVH00).
- **GE SmartWater electric**: `PE` + gallons + T/S/M height + warranty + design letters (+ 2 digits).
- **A.O. Smith GCV / GCVT**: series + gallons + the 3-digit design series printed after it ("GCV-40 100" style). The
  design series is required: a first version matched the series + gallons alone, and a read cut short after the gallons
  was then shown as **sure** on one plate. With the series required that plate reads the whole model, sure.
Each rule has tests (`node scripts/test_decoders.js`: 727 pass).

**Method.** Published build vs this build, every photo read in a fresh page with the nightly runner that also records
sure / check / offered. Real sets read once each with both builds; every photo whose result differed was read 2–3 more
times with each build, alternating, to separate the change from run-to-run variation. Synthetic plates made fresh
(new seeds, 45 + 30 tilted) and read by both builds.

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos (119, labelled 2026-12-21) | 39/118 → 42/118 (ws 1 → 1) | 62/116 → 62/116 (ws 0 → 0)* |
| owner job photos added tonight (32) | 11/32 → 11/32 (ws 2 → 2) | 19/32 → 19/32 (ws 0 → 0) |
| real2 (53 HEIC photos) | 25/51 → 25/51 (ws 0 → 0) | 27/49 → 27/49 (ws 1 → 1) |
| 510 px set (66) | 8/61 → 8/61 (ws 0 → 0)** | 14/53 → 14/53 (ws 1 → 1)* |
| owner photos (2) | 2/2 → 2/2 | 1/2 → 1/2 |
| shared samples, user-confirmed (8) | 5/8 → 5/8 (ws 0 → 0) | 6/8 → 6/8 (ws 0 → 0) |
| synthetic, fresh seeds (75) | 40/75 → 40/75 (ws 1 → 1) | 46/75 → 46/75 (ws 0 → 0) |

What the change did (the same in every repeat read): three water-heater models now filled in and right (two GE
SmartWater models after one look-alike swap each, marked *check*; one A.O. Smith GCV, sure), and on two of those plates
the serial went from *check* to sure because the brand is now known from the model.
\* Single full run showed one serial lost on the job photos and one gained on the 510 px set; both photos read the same
with both builds in the repeat reads (run-to-run variation).
\** The single full run showed one wrong-but-sure model on the 510 px set: the Mitsubishi QR "-U1" service reference
case from section 10. The published build showed it in 2 of 3 repeat reads too (timing, not this change; that brand's
formats are unchanged).

Time to first result (bench.py, 4× CPU throttle, 6 photos — 2 owner job photos, 2 HEIC, one 510 px, one synthetic —
each read twice per build, alternating): median 8.2 s → 8.3 s (+0.7 %; data only, no reader code changed).

Tests: `node scripts/test_decoders.js` (727), `site/test_site_pwa.py` (32), `test_share.py` (28), `test_camera.py` (41),
`test_learn.py` (32), `test_recalls_ui.py` (6), `test_wiring_ui.py` (4), prtest `ui.py`–`ui4.py`: all pass.

**Looked at, not changed tonight:** the "corrected to fit a known format" step. On the job photos almost all of its
wrong corrections end up as offered values (not filled in), and offered values were right only about 1 time in 14, so
restricting it would not change what is filled in; filling offered values more often would be wrong far more often
than right.

**Next:** formats still missing for labelled plates (counts of photos): Fujitsu serials (three letters + six digits,
~10), Carrier/Bryant packaged and furnace models (PG8/PG9, C8MPT, FC8S, CK5A, 552A, 40MUAA), Trane/American Standard
air handlers (A4AC/M4AC/M4AH/M4HP, TUD), Rinnai R-series tankless (R50/R75/R94-LSi, RL94i, REU-VA), Hi-Velocity, Lennox
A95UH. Each needs a manufacturer source first.

## 12. Nightly run 2026-12-22: Fujitsu serials, Payne furnaces, Ameristar/RunTru outdoor units and air handlers

**What changed (data only: `data/decode_ductless.json`, `data/decode_carrier_icp.json`, `data/decode_trane_goodman.json`
→ `app/decoders.json`).** A check of every labelled value against the format library showed that the most common
values fitting *no* format were Fujitsu serials, Payne furnace models and Ameristar/RunTru model numbers. The reader had
often read them almost right (one look-alike character off, or cut short) but, with no format to aim at, it left the
field blank, offered it only as a guess, or filled a shorter wrong read. New formats, each from a published source:
- **Fujitsu serial**: three letters + six digits (no date is decoded: Fujitsu does not publish one). Marked `low`
  confidence, so it can fill a value only as *check*, never as sure.
- **Payne PG80 / PG95 furnaces** (P, G, 2-digit AFUE, motor, stages, NOx, series, cooling size, input, width; from the
  PG95ESA product specifications) and **Payne PG8MAA / PG8JAA** (cooling size + input size code; from SS-PG8M).
- **Ameristar / RunTru outdoor AC and heat pump** (A4AC / A4HP, older M4AC / M4HP), **Ameristar / RunTru / Oxbox air
  handlers** (A4AH / M4AH / J4AH with blower letter) and the earlier **M4AH3** series.
Each rule has tests (`node scripts/test_decoders.js`: 741 pass).

**Method.** The published build's results on the job photos, the HEIC set and the 510 px set came from the previous
night's runs of the same code (a 35-photo spot check tonight matched 34 of 35). This build was read once on every set,
the published build on fresh synthetic plates (new seeds, 45 + 30 tilted) and on the 31 job photos labelled tonight.
Every photo whose result differed was read twice more with each build, alternating.

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos (151) | 52/150 → 56/150 (ws 4 → 3) | 80/148 → 86/148 (ws 0 → 0) |
| owner job photos added tonight (31) | 15/31 → 14/31 (ws 1 → 1) | 18/30 → 19/30 (ws 1 → 1) |
| real2 (53 HEIC photos) | 25/51 → 25/51 (ws 0 → 0) | 27/49 → 28/49* (ws 1 → 1) |
| 510 px set (66) | 8/61 → 8/61 (ws 1 → 1) | 15/53 → 15/53 (ws 1 → 1) |
| owner photos (2) | 2/2 → 2/2 | 1/2 → 1/2 |
| synthetic, fresh seeds (75) | 47/75 → 47/75 (ws 1 → 1) | 52/75 → 53/75* (ws 0 → 0) |

Confirmed in every repeat read: 3 more models filled and right (two Ameristar, one Payne), 6 more serials right (all
Fujitsu, filled as *check*), one model moved from check to sure. One Fujitsu model that was filled as *check* is now only
offered (its read now has less support once the serial line fits a format) — the one loss.
\* Same with both builds in the repeat reads (run-to-run variation); one job-photo model gain in the single run was too.

Time to first result (bench.py, 4× CPU throttle, 6 photos — 2 job photos, 2 HEIC, one 510 px, one synthetic — each
read twice per build, alternating): median 9.4 s → 9.3 s.

Tests: `node scripts/test_decoders.js` (741), `site/test_site_pwa.py` (32), `test_share.py` (28), `test_camera.py` (41),
`test_learn.py` (32), `test_recalls_ui.py` (6), `test_wiring_ui.py` (4), prtest `ui.py`–`ui4.py`: all pass.

**Next:** labelled values still fitting no format: ICP/Heil (HSA6, HCA9), Carrier C8MPT/FC8S furnaces, CK5A coils,
552A packaged, older 24ABB3 suffixes, older Trane TUD furnaces, Rinnai R-series LSi models, Hi-Velocity, AmcorAire,
older Fujitsu ASU/AOU models. The Rinnai and Fujitsu model reads are mostly not seen by the reader at all (small or
low-contrast print), so those need reader work rather than formats.

## 13. Nightly run 2026-12-23: full Carrier product numbers, Goodman/Daikin models cut short by their QR code, one crash

**What changed (`app/decode-ui.js`).** On the owner's job photos the most common *wrong* models were not misreads but
values cut short: the reader had the right characters and stopped early. Two causes, and one crash:
- **Carrier-family PRODUCT line.** Carrier / Bryant / Payne furnace plates print the model twice: `MODEL 58XX4C070V17`
  and `PRODUCT 58XX4C070V171310` (made-up example). The reader takes the MODEL line; service records (and the labels)
  use the longer product number. Now, when a PRODUCT line starts with the picked model (within two look-alike or
  dropped characters, compared on whole words because the reader often splits the number) and carries 1–4 more
  characters that still fit the same Carrier format, those characters are added. A "-A" / "-8B" printed after a dash
  is left off (the scorers and the decoder treat that revision tail as optional). The longer tail must hold a digit
  unless it is 1–2 characters; two different tails seen equally often add nothing; seen on one read only, the result
  is marked *check* at most. A PRODUCT line that just repeats the model (within two characters) stops the search, so
  the next word on the line is never glued on.
- **Goodman / Daikin QR codes hold the base model.** Their QR value leaves off the trailing revision letters printed on
  the plate (`…4820` vs `…4820CD`, made-up), and a code read (weight 6) outvoted several printed reads of the full model. For
  those two brands only (Mitsubishi QR codes hold the whole model and more), two or more printed reads that are the
  code's value plus 1–3 characters, in the same format, are taken. BARCODE.md has a note.
- **Crash:** a plate whose brand has no serial formats in the library left `trace.levelWhy` unset, and the serial checks
  then threw ("The text reader couldn't load … reading 'serial'"); one job photo always failed this way. Fixed.

**Method.** The published reader is unchanged since the 2026-12-22 run (later commits touched only the brand picker),
so that night's results on the job photos, HEIC set, 510 px set and owner photos were the baseline. This build was
read once on every set; every photo whose result differed, and every Carrier-family photo read before the last fix
was in, was read twice more with each build, alternating, and the last repeat of each build is the one counted.
The 30 job photos labelled tonight and fresh synthetic plates (new seeds: 45 + 30 tilted) were read by both builds.

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos (182) | 70/181 → 75/181 (ws 4 → 2) | 105/178 → 106/178 (ws 1 → 1) |
| owner job photos added tonight (30) | 8/30 → 9/30 (ws 2 → 2) | 18/30 → 18/30 (ws 0 → 0) |
| real2 (53 HEIC photos) | 25/51 → 25/51 (ws 0 → 0) | 27/49 → 27/49 (ws 1 → 1) |
| 510 px set (66) | 8/61 → 8/61 (ws 0 → 0)* | 15/53 → 15/53 (ws 1 → 1) |
| owner photos (2) | 2/2 → 2/2 | 1/2 → 1/2 |
| synthetic, fresh seeds (75) | 40/75 → 40/75 (ws 1 → 1) | 45/75 → 45/75 (ws 1 → 1) |

The same in every repeat read: four Carrier-family models now complete (product number, *check*), one Goodman model
complete (was wrong and shown as sure), and the crashing photo now reads its model and serial (both *check*, right).
Total right across the real sets 253 → 259 (279 → 286 with tonight’s labels); wrong-but-sure models 4 → 2.
\* The published build's single full run showed the Mitsubishi QR "-U1" model as sure on one photo (the timing case of
sections 10–11); in the repeat reads neither build filled it.

Time to first result (bench.py, 4× CPU throttle, 6 photos — 2 job photos, 2 HEIC, one 510 px, one synthetic — each
read twice per build, alternating): median 7.9 s → 8.2 s (sum +4 %, within run-to-run spread; the new steps are
word scans over text already read).

Tests: `node scripts/test_decoders.js` (741), `site/test_site_pwa.py`, `test_share.py`, `test_camera.py` (41),
`test_learn.py`, `test_recalls_ui.py` (6), `test_wiring_ui.py`, `test_startup.py`, `test_lineset.py`,
`test_favorites.py`, `test_codes_filter.py`, `site/test_worker.mjs` (14), prtest `ui.py`–`ui4.py`: all pass
(`test_camera.py`'s speed check and `test_recalls_ui.py` each failed once while benchmarks were running on the same
2 CPUs, and passed when re-run alone).

**Next:**
- Other values cut short that this doesn't reach: Lennox/Carrier models with a "-05" style tail read without it are
  already accepted; water-heater models printed in two parts ("GS6 50 …") and Bradford White models whose first letter
  is read apart are still cut.
- Goodman / Daikin plates where only the QR was read: the printed model with its revision letters is never seen; a close
  read beside the code's position might find it.
- Carrier plates whose PRODUCT line is read with three or more wrong characters: no tail is taken (left as before).

## 14. Weekly run 2026-12-23: water-heater models cut before their series number, Bryant furnace models cut before their suffix

**What changed.**
- **Data (`data/decode_tank_wh.json`, `data/decode_hpwh.json`, `data/decode_carrier_icp.json` → `app/decoders.json`).**
  Several model formats matched a read that stopped early, so a model cut short could be filled in, even as sure, and
  the full model had nothing extra to win on. Each now has a full-length rule, and the short form is kept as `low`
  (fills a value as *check* at most, never sure):
  - **State GS6 / GSX / GP6 gas** (`state-gas-series`): the model plus the 3-digit series printed after it
    ("GS6-40-BCT 300" style, made-up). Source: State product pages and parts lists, which give the model with its series
    ("… SERIES 100"). The old rule without the series is now `low`.
  - **A. O. Smith HPTS / HPTA / HPTV heat-pump water heaters** (`aosmith-hpwh-hpt-series`): series + gallons + 3-digit
    series ("HPTS-66 210" style). Source: A. O. Smith heat-pump service handbook (Series 210 table) and hotwater.com
    product pages. Without the series: `aosmith-hpwh-hpt`, `low`. FPTU / FHPT / SHPT / PHPT / State HPxX unchanged.
  - **Bryant / Carrier-built 3xx furnaces** (`bryant-furnace-3xx-full`): the four letters after the heating size
    (brand-name code, series letter, two variation letters), from the "Model number nomenclature" in Bryant product data
    PDS312A / PDS310A. The shorter rule is now `low`.
  Each new rule has made-up tests (`node scripts/test_decoders.js`: 751 pass).
- **Reader (`app/decode-ui.js`, the "how sure" step, models only).** A model that fits a full-length format whose last
  part is a 3-digit series (`sn`), and that only one read saw, was offered and never filled in, even when other reads
  saw the same model stopping right before the series. Those cut-short reads now back the full value
  (`seriesCut`): it is filled in, marked *check* (never sure).

**Method.** Published build (e8d00c3) vs this build, every photo read in a fresh page with the nightly runner. The
published build's results on the 212 earlier job photos, the HEIC set, the 510 px set and the 2 owner photos came from
the 2026-12-23 night run (a 20-photo spot check tonight reproduced 20 of 20). The published build was read tonight on
the 90 job photos labelled this morning and on the 10 shared samples. This build was read once on every set (the
reader change was added after the first 212 job photos and the first 14 HEIC photos had been read; it only acts when
the picked model fits a format with a series part, so every photo with such a read was read again with the final
build). Every photo whose result differed was read twice more with each build, alternating; the last repeat of each
build is the one counted.

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos (212) | 84/211 → 86/211 (ws 4 → 2) | 122/208 → 122/208 (ws 1 → 1) |
| owner job photos labelled 2026-12-23 morning (90) | 42/89 → 42/89 (ws 5 → 5) | 52/88 → 52/88 (ws 4 → 4) |
| real2 (53 HEIC photos) | 25/51 → 25/51 (ws 0 → 0) | 27/49 → 27/49 (ws 1 → 1) |
| 510 px set (66) | 8/61 → 8/61 (ws 0 → 0) | 13/53 → 14/53* (ws 2 → 2) |
| owner photos (2) | 2/2 → 2/2 | 1/2 → 1/2 |
| shared samples (10) | 6/10 → 6/10 (ws 0 → 0) | 8/10 → 8/10 (ws 0 → 0) |

The same in every repeat read: two State water-heater models now filled in and right (*check*; before: blank, the full
model only offered); one A. O. Smith heat-pump model and one Bryant furnace model that were cut short and shown as
**sure** are now marked *check* (still cut short). Total right 390 → 393 (+2 from the change, +1 run-to-run);
wrong-but-sure models on the job photos 9 → 7.
\* One serial that both builds read either way from run to run (1 of 2 repeats right with this build, 0 of 2 with the
published one); not this change (Lennox, no format touched).

Time to first result (bench.py, 4× CPU throttle, 6 photos — 2 job photos, 2 HEIC, one 510 px, one synthetic — each
read twice per build, alternating, with another helper's runs on the same 2 CPUs): median 16.0 s → 16.6 s (+4 %, sum
+4 %; within run-to-run spread — the same HEIC photo varied 32–52 s between reads of one build). The change is data plus
one check over reads already made.

Synthetic plates (fresh seeds 20261230 / 20261231, 45 + 30 tilted) were generated; none of their models or serials fits
any format changed here (checked against both the old and new rules), and they were not read by both builds this run
(time).

**Not done this run (no manufacturer source found, or no read to act on):** older ICP outdoor (HSA6/HCA9) and furnace
(C8MPT) nomenclature — only the current ICP identification guides were found; Carrier FC8S, CK5A, 552A (reads two
non-look-alike characters off), Hi-Velocity, AmcorAire, older Fujitsu ASU/AOU, Daikin ductless and Nordyne serials.
Carrier 24ABB3 / 310JAV and Bradford White "E…" prefix cases are label conventions (the job sheet sometimes keeps the
MODEL line, sometimes the PRODUCT line), not reader errors.

## 15. Nightly runs 2026-12-24/25: second looks at plates whose labels the first read missed

**What changed (`app/decode-ui.js` only).** On the job photos most wrong or blank models were never read at all: the
first whole-photo read loses small print on gray, shiny or unevenly lit plates to its single black/white cut. The
weekly run's held "ideaB" patch adds second looks; tonight it was narrowed and checked on every set:
- **Local-cut read** (Sauvola, `thresholding_method 2`) of the same copy when the first read finds no full MODEL /
  SERIAL label. When it finds more labels the scan carries on with it; otherwise its numbers that fit a known format
  count as one more read. A photo that will be straightened first gets this read on the straightened copy instead
  (the weekly version read the unstraightened copy, which cost the tilted owner photo). A small photo (under 1000 px
  on its long side) skips it: on the 510 px set it ran on most photos, seldom found the labels, and added about a third
  to the time before the first result (this held the change back on 2026-12-24, median first result +16%).
- **Label block read**: when the line beside a found label gives nothing that fits, the block around the label
  (label line and the two lines under it) is read enlarged, contrast-stretched, with a local cut, as lines; a line
  counts only when its value fits a format as read or after at most two look-alike swaps, and a line holding the
  other number's label ends the search.
- **Upside-down check at full size** when the half-size 180° read scores just under the bar.
- **How sure** (narrowed from the weekly version, which marked every field of such a plate *check*): a number that
  only a fallback read gave (or carried over from the photo before it was straightened) and that fewer than two other
  reads saw is *check* at most; when the plate's labels were found only by the local-cut read, nothing on it is sure;
  a serial whose brand comes only from a once-read model is *check* at most.
- **QR code longer than the printed model**: a model taken from a barcode whose printed reads show it only without
  its last 1–3 characters (a QR that holds the service reference, model + "-U1" style) is *check* at most. (Which of
  the two a record keeps differs; before, the code value could be shown as sure.)
- `trace.localCut`, `trace.passes` ("model label block" / "serial label block"), `trace.sideways.tried` ("180 full"),
  `trace.levelWhy.*.fallback` / `codeLonger` record what fired.

**Method.** Published build vs this build, every photo read in a fresh page with the nightly runner (it also records
which fallback fired). 2026-12-24: the published build (d118cb0) and the first version of this change were read on
every job photo, HEIC photo, 510 px photo and owner photo; photos whose result differed were read twice more with each
build. 2026-12-25: the small-photo skip only changes photos under 1000 px (all job and HEIC photos are 1200 px or
more), so the job / HEIC numbers carry over; to check that, the 35 job photos and 1 HEIC photo whose result differed
were read again with tonight's published build (7545512, same reader code) and this build: the published build
matched its earlier result on 70 of 70 fields and this build had the same totals. The 510 px set, the owner photos,
30 job photos labelled tonight, 2 new app-shared samples and a fresh synthetic set (75 plates) were read with both
builds tonight; differing photos were read twice more with each build (all repeats agreed).

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos (363) | 143/361 → 148/361 (ws 14 → 9) | 212/356 → 224/356 (ws 5 → 5) |
| of those, labelled 2026-12-25 (30) | 6/30 → 6/30 (ws 5 → 2) | 17/30 → 17/30 (ws 0 → 0) |
| real2 (53 HEIC photos) | 25/51 → 25/51 (ws 0 → 0) | 27/49 → 27/49 (ws 1 → 0) |
| 510 px set (66) | 8/61 → 9/61 (ws 1 → 0) | 15/53 → 17/53 (ws 1 → 1) |
| owner photos (2) | 2/2 → 2/2 | 1/2 → 1/2 |
| synthetic (75, fresh seed) | 46/75 → 47/75 (ws 2 → 2) | 54/75 → 55/75 (ws 0 → 0) |

Total right across the real sets 433 → 453 (+20); wrong-but-sure 22 → 15. Time to the first result (4× CPU throttle,
6 photos × 3 rounds, alternating builds): median 8.5 s → 9.0 s (+6%), total +3%. More values are marked *check* than
before (the stricter "how sure" rules for plates that needed a second look). Still open: one Bradford White model read
through the straightened photo is newly wrong and shown as sure; on the 510 px set one model that was right is now
*check* with a wrong value (a label-block read).

## 16. Nightly run 2026-12-26: models whose look-alike fixes the format itself forces

**What changed (`app/decode-ui.js`, the "how sure" step, models only).** On condensed water-heater and furnace print
the reader turns digits into look-alike letters the same way on every read: 5 → S, 6 → G, 0 → D/O (`ABCS0G4…`
for `ABC5064…`, made-up). The format fix made such a model fit, but because it needed two to four swaps (or only
one read backed it) the value was only offered, never filled in. A model that fits a format the library is sure of
(not `low`) after 2–4 swaps is now filled in and marked *check* (never sure) when **every** swap turns a letter into a
digit at a place where the brand's formats allow only a digit — putting any one of the letters back makes the value fit
nothing (`forcedSwaps`). Serials are left out: their all-digit formats "force" a digit almost anywhere, and on the job
photos the serial fixes of this kind were wrong. `trace.levelWhy.model.forced` records when it fired. Point mode is
unchanged.

**Method.** The change can only turn an offered model (level *guess*) into a filled *check* one; nothing else in the
scan reads that level, so every other photo reads the same. The published build's (c145719) results from the
2026-12-25 run were checked for every offered model that needed 2+ swaps (11 job photos, 2 HEIC photos); those, a
random control set of 16 job photos, the 30 job photos labelled tonight and a fresh synthetic set (seeds
20261260 / 20261261, 30 + 15 tilted) were read with both builds in fresh pages. The affected photos were read twice
more with each build, alternating: all three reads agreed. The controls and tonight's 30 read identically with both
builds.

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos (393, incl. 30 labelled tonight) | 160/391 → 164/391 (ws 11 → 11) | 241/385 → 241/385 (ws 6 → 6) |
| real2 (53 HEIC photos) | 25/51 → 26/51 (ws 0 → 0) | 27/49 → 27/49 (ws 0 → 0) |
| owner photos (2) | 2/2 → 2/2 | 1/2 → 1/2 |
| synthetic (45, fresh seed) | 32/45 → 32/45 (ws 2 → 2) | 30/45 → 30/45 (ws 0 → 0) |

Seven models are newly filled (5 on job photos, 2 on HEIC photos): five right, two wrong but marked *check*. Total right
across the real sets 456 → 461 (+5); wrong-but-sure unchanged. Time to the first result (4× CPU throttle, 6 photos × 2
rounds, alternating builds): median 9.1 s → 8.8 s (run-to-run spread; the new check is a few format tests on one value).
The 510 px set was not read tonight (its Drive index still needs rebuilding); the change can only act where a model was
offered after 2+ swaps.

Tests: `node scripts/test_decoders.js` (751), `site/test_worker.mjs` (14), `site/test_camera.py` (41),
`test_codes_filter.py`, `test_favorites.py`, `test_learn.py`, `test_lineset.py`, `test_recalls_ui.py` (6),
`test_sections.py`, `test_share.py`, `test_site_pwa.py`, `test_startup.py`, `test_wiring_ui.py`, prtest `ui.py`–`ui4.py`:
all pass.

**Dead ends checked tonight (simulated on the stored reads, not built):** taking a longer read that starts with the
picked model (cut-short models such as missing revision letters) helped 5 photos but broke 8 (street names, service
refs and product numbers glued on); counting reads with the label's "NO" glued in front would have changed one photo.

## 17. Nightly run 2026-12-27: Daikin and Goodman plates held to each other's formats

**What changed (`app/decode-ui.js` only).** Daikin Comfort and Goodman/Amana are one family: a plate with "Daikin" on it
often carries a Goodman/Amana-style model (`GC9C…`, `ASXS6…`, `ASZS6…` style, made-up examples) and the 10-digit
year-month serial, and the reverse. The library already lists the two brands as `related`, and the decoder used that,
but the photo reader held every value to the one brand it read on the plate. So on many Daikin plates a clean model
read fit "nothing" and was only offered, and serials fell back to *check*.
- `brandPool(kind, brand)`: the brand's formats plus those of its `related` brands. Used wherever the reader tests a
  value against "the brand's formats": `fitsRule`, `fieldsFit`, `strongFit`, `seriesCut`, the look-alike fix
  (`nfaFix`), `letterSlotDoubt` and the serial/date check. Brands with no `related` entry (all but these two) read exactly
  as before.
- Two "how sure" caps for Goodman/Daikin models, whose formats leave the trailing revision letters optional:
  a model that a printed read also shows with 1–3 more letters or digits after it is *check* at most
  (`levelWhy.model.cutShort`), and so is a model that only the plate's code gave (`levelWhy.model.codeOnly`; their codes
  often leave the revision letters off).

**Method.** Only photos whose brand is Daikin or Goodman can change, so: the published build (8a1844f) and this build
were read on every job photo whose truth brand, read brand or model-brand was Daikin/Goodman (75), the 30 job photos
labelled tonight, the HEIC and 510 px photos of those brands (4 + 7), the 2 owner photos, a fresh synthetic set (seeds
20261270 ×2/family + 20261271 tilted ×1/family = 55), and a random control set of 24 other job photos (read with this
build: identical to the stored published reads). Every photo whose result differed was read twice more with each build,
alternating; the repeats agreed except one HEIC photo whose published-build serial changes between reads (counted at its
majority). Other photos carry over the published build's stored reads (spot-checked tonight: 22 of 22 identical).

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos (423, incl. 30 labelled tonight) | 176/420 → 179/420 (ws 11 → 10) | 262/415 → 269/415 (ws 6 → 6) |
| of those, Daikin/Goodman (75) | 25/75 → 28/75 (ws 3 → 2) | 51/74 → 57/74 (ws 0 → 0) |
| real2 (53 HEIC photos) | 26/51 → 26/51 (ws 0 → 0) | 28/49 → 28/49 (ws 0 → 0) |
| 510 px set (66) | 9/61 → 9/61 (ws 0 → 0) | 17/53 → 17/53 (ws 1 → 1) |
| owner photos (2) | 2/2 → 2/2 | 1/2 → 1/2 |
| synthetic (55, fresh seed) | 25/55 → 25/55 (ws 0 → 0) | 31/55 → 31/55 (ws 0 → 0) |

Total right across the real sets 521 → 531 (+10); wrong-but-sure 18 → 17. More Daikin/Goodman models are now marked
*check* (the two caps), one cut-short model that was shown sure is now *check*, and one model that was *check* is now
sure and wrong (a misread last revision letter that every read agreed on). Time to the first result (4× CPU throttle,
6 photos × 3 rounds, alternating builds): median 6.36 s → 6.50 s (+2%), total −3%.

Tests: `node scripts/test_decoders.js` (751), `site/test_worker.mjs` (14), `site/test_camera.py` (41),
`test_codes_filter.py`, `test_favorites.py`, `test_learn.py`, `test_lineset.py`, `test_recalls_ui.py` (6),
`test_sections.py`, `test_share.py`, `test_site_pwa.py`, `test_startup.py`, `test_wiring_ui.py`, prtest `ui.py`–`ui4.py`:
all pass.

Still open on these plates: Daikin Fit side-discharge outdoor models and a few newer Daikin split-system models fit
no format in the library yet; some Daikin outdoor labels print each value one row off its caption and are read blank.

## 18. 2026-12-27 evening: known model stems (app/models.txt)

**Why.** A breakdown of the 241 models the published build missed on the 420 labelled job photos: 96 never read close,
52 read right but not picked, 47 one or two characters off, 32 in no known format, 14 cut short. Offered-only models
("Possible model") that start with a known model stem of 7+ characters were right 14 times in 23; without one, 5 in 96.

**What.** `app/models.txt` (63k stems, 190 KB gzipped): model beginnings from this app's manuals, wiring and startup
lists plus the ENERGY STAR certified furnace, heat pump, mini-split, water heater, boiler and geothermal lists
(data.energystar.gov, public domain). AHRI Directory data needs a paid licence for use in tools and was not used.
- `knownStem(v)`: longest known stem the value starts with. +0.9 to a model candidate's score at 7+ characters.
- `snapStem(v)`: a model that fits no format, whose start differs from a known 7+ stem only by look-alikes, is tried
  with the stem's spelling (kept only if it then fits a format; cost 0.5 per swap).
- Level: a model that would only be offered, starts with a known 7+ stem, fits a format or has support ≥ 2, and
  needed ≤ 1 swap is filled in as *check* (never sure).

**Results** (new build vs the stored published reads, 238 local photos: real4 119, real2 53, real 66). Models right
86 → 92, check-wrong 12 → 20, sure-wrong unchanged (0 new), serials 113 → 114. All 14 changed models were blank
before; the 8 wrong ones are one character off or carry an extra character, with the series right (decode still useful).

## 19. 2026-12-27 night: PaddleOCR as a second reader (app/ocr/ppocr.js)

**Why.** The miss breakdown (section 18) showed 96 of 241 missed models were never read close by Tesseract. PP-OCR
(RapidOCR ONNX, Python) put the exact labelled model in its text on 91% of the 119 local real4 photos and the serial on
92% (HEIC set 86% / 92%, 510 px set 56% / 55%), in about 3 s per photo.

**What.**
- `app/ocr/ppocr.js` (`window.HVACPPOCR.read(canvas)`): PP-OCRv3 detection (DB map → connected components → convex
  hull → min-area rectangle, unclip 1.6), the 0°/180° line classifier, PP-OCRv3 recognition with its output layer cut to
  74 classes (digits, letters, space, `- / . : # ( ) & , +`; `models/rec_ascii.onnx`, `keys_ascii.txt`), lines padded
  to ≥320 px. onnxruntime-web 1.31.1 (wasm, in its own proxy worker). Models 12 MB, runtime wasm 15 MB (all precached).
- `sw.js`: COOP same-origin + COEP credentialless on the page and scripts, so `crossOriginIsolated` is true and ORT
  uses up to 4 threads (hardwareConcurrency − 1). Browsers without credentialless ignore it (single thread).
- `decode-ui.js`: the read starts right after the photo is prepared, in parallel with Tesseract's first read; its
  lines become a Tesseract-shaped page (`ppToData`) read by `plateRead`, plus every labelled line (label run into the
  value or a value run into VOLTS etc. are split first; a label alone on its line takes the line under it). All of it
  is one source, "pp whole photo": weight 2.4 for a value in a known format beside its label (enough to fill in as
  *check*), 1.2 otherwise. *Sure* still needs a second reader to agree. A value that fits on its own wins over it
  joined to the next word.
- Barcode merge: a code holding model+serial run together ("ABC12NA" + "1234567T", made-up) gives its model part when another read
  saw that model and the rest is a serial read of the plate.

**Results** (238 local photos, this build vs section 18's build; right / readable):
| set | model | serial |
|---|---|---|
| real4 (119 of the job photos) | 54 → 80 | 69 → 91 |
| real2 (53 HEIC) | 27 → 45 | 28 → 40 |
| real (66 at 510 px) | 11 → 23 | 17 → 25 |
| total | 92 → 148 (40% → 65%) | 114 → 156 (52% → 71%) |
Wrong-but-sure: the new ones are Mitsubishi models with the plate's "U1" suffix (right; the labels omit it), one
Rheem serial missing its "RH" prefix, and one Goodman serial with one digit misread (8 as 3) by four reads (17 px letters).
Blanks fell from 117 to 63 models. **Time** to the first result at 4× CPU throttle on 2 cores, single thread (harness
is not isolated): 6–12 s longer per photo (e.g. 11.9 → 23.9 s, 5.6 → 9.7 s). Phones with more cores run the two readers
side by side and PP with 3–4 threads.

Tests: test_decoders 751, test_worker 14, all site tests, prtest ui.py–ui4.py pass.

Next: let a solid PP + first-read agreement skip the later Tesseract passes (speed); read the remaining PP-text-but-blank
cases (labels two lines away, Rinnai/Navien layouts).

## 20. 2026-12-28 overnight: formats, PaddleOCR close reads, layouts, early skip

**Test set.** All 423 labelled job photos are now local (the remaining 304 downloaded). Baseline = published 4c4d727
on all 423 (`runs/b/pub_real4_all.jsonl`, 119 from the 12-27 evening run + 304 read tonight).

**What.**
- `data/decode_gaps_1227.json`: 32 model rules from manufacturer documents (Daikin Fit DZ17VSA/DX17VSS, DV..FEC,
  FXTQ, 3MXM; Goodman R-32 GXV/GZV, AHVE, CAPEA..3; Carrier/Bryant 38MARBQ/40MUAA, 552A, CK5A; ICP TSA6/HSA6/HCA9,
  C8MPT/N8MPN; Rheem RBHP; Rinnai R..LSi, RL, RUCS, REU-V codes; York ME/MA, PHE4, TH4B; Allied A95; Trane 1990s
  TUD/TDD (medium), TX coils; Mitsubishi MVZ; Navien NR/NP; Bosch Therm C; new brands hi-velocity, first-co, amcor,
  thermo-pride). Labelled models fitting no format, all sets: 62 → 23.
- `ppocr.js` `reread(src, lines)`: a line cut again from the full photo, read plain / contrast-stretched / sharpened
  / with a 25% wider margin. `decode-ui.js` re-reads up to two PP lines per number (the lines holding PP's top value)
  and adds each version's value as a same-source read (weight 0.8), so characters are voted. When those versions
  disagree, the number is never "sure" (`trace.ppCloseSplit`).
- PP layouts: a label alone on its line takes the value one or two lines under it (stops at the other number's
  label); a value that only fits joined with the next line's first word is joined.
- Line reads (step 3) skip a number the first read and PaddleOCR already agree on (`trace.earlySolid`).

**Results** (right / readable; new vs published):
| set | model | serial |
|---|---|---|
| real4 (423) | 312 → 362 (74% → 86%) | 354 → 357 |
| real2 (53 HEIC) | 45 → 46 | 40 → 43 |
| real (66, 510 px) | 21 → 27 | 23 → 24 |
Wrong-but-sure on real4 models 12 → 15 before the close-split rule: of the 5 new, 3 are the plate's longer
legitimate form (Navien fuel suffix, Rinnai REU code printed beside the marketing model, Carrier full product
number); 2 are one-character misreads both readers made. The close-split rule (sample of 43 photos) turned 2 sure-wrong
into check and 3 sure-right into check. Median time per photo in the harness unchanged (17.5 s vs 17.9 s).

**Tried, not shipped:** fine-tuning only the recognizer's output layer (906 real line crops, 66 with look-alike
errors, `rd/trainhead.py`): the look-alike lines didn't improve and other lines got worse (spaces dropped, borderline
characters flipped). Full-model fine-tuning needs a faithful PyTorch copy; onnx2torch's copy differs (max 0.2 on
outputs, 95% argmax agreement) — fix the converted ops first (constants were moved to initializers).

## 21. 2026-12-28 early morning: PaddleOCR-only serials, listing numbers spelled with look-alikes

- A serial PaddleOCR read beside its label (weight 2.4 read), in a known format, no look-alike swaps, support ≥ 5,
  and its close reads all agreeing, is filled in as *check* instead of only offered (`trace.ppOnly`). On the full
  runs such offered serials were right 10 times, wrong 5 (2 of those had no readable serial).
- `listingMark` also matches a word that equals the value only after look-alike folding ("S004994" under Intertek
  for a value picked as 5004994).
- Test on 78 real4 photos (every serial offered-with-format or wrong, plus 30 random): serials right 28 → 36,
  check-wrong 15 → 18, sure-wrong unchanged; models unchanged except one sure-wrong now check.

**Tried, not shipped (2026-12-28 04:00):** skipping the first reader's local-cut read, straightening and sideways
re-reads when PaddleOCR already found both labelled numbers. Waiting for PaddleOCR before those decisions made scans
slower (70 rotated/tilted + random photos: median 20.6 → 24.1 s) with no accuracy change; reverted.

**Tried, not shipped:** enlarging photos under 1280 px for the PaddleOCR detector. On the 510 px set (45 photos read)
models 20 → 19, serials gained 2 right but 2 new wrong-but-sure; reverted.
## 22. Nightly run 2026-12-28: bilingual labels glued to their values, capacities and safety standards read as serials

**Why.** A fresh read of the published build (with PaddleOCR) on the job photos showed two PaddleOCR-specific misses on
gas-furnace plates. (1) Bilingual labels come as one run with the value: `MODEL/MODELE:ABC123…`, `ERIAL/SERIE:1234…`
(made-up; first letters sometimes cut). The value was read with the label's last letters glued on (`EABC123…`,
`IE1234…`), and a `SERIE:` line was not taken as a serial label at all, so the serial stayed blank or was only offered.
(2) The heating capacity (`52,000 BTUH`) and the safety standards printed on furnace and water-heater plates
(`ANSI Z21.47-2016`, `CSA 2.3-2016`) were read as serials — beside the SERIAL caption one of them could win.

**What changed (`app/decode-ui.js`).**
- `ppColon`: in a PaddleOCR line, a bilingual label (`…/MODELE:`, `…/SERIE:`, `…/SERIAL:`) is split from its value
  before the line is read (both the `plateRead` words and the labelled-line pass).
- The labelled-line pass also takes `SERIE:` as a serial label.
- `NOT_ID`: a read ending in `BTU`/`BTUH`/`BTUHR`, an `…MBH` capacity, or one starting with a Z21/Z83 or CSA standard
  number is never added as a model or serial read (any reader).

**Method.** The change can only act on a photo whose reads include such a value or whose text has a bilingual glued
label or a `SERIE:` caption. The published build (the 2026-12-27 evening PaddleOCR build) was read tonight on 306 of the 458 job
photos (furnaces, water heaters and Goodman/Daikin plates first), all 53 HEIC photos, the 66 photos at 510 px and a fresh
synthetic set (seeds 20261280 ×2/family + 20261281 tilted ×1/family, 45). The photos it could act on (53 job, 6 HEIC,
4 at 510 px, 0 synthetic) were read with the new build; 5 random unaffected job photos read with the new build were
identical. The 7 photos that changed were read again with both builds: the repeats that completed agreed. 13 job photos
whose read crashed in the harness (memory) were left out of both sides. The owner photos (real3) had no images in the kit.

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos (293 read cleanly) | 223/291 → 224/291 (ws 10 → 10) | 248/289 → 252/289 (ws 5 → 5) |
| real2 (53 HEIC) | 46/51 → 46/51 (ws 0 → 0) | 40/49 → 40/49 (ws 1 → 1) |
| 510 px set (66) | 26/61 → 26/61 (ws 0 → 0) | 25/53 → 25/53 (ws 1 → 1) |
| synthetic (45, fresh seed) | 35/45 → 35/45 (ws 1 → 1) | 36/45 → 36/45 (ws 0 → 0) |

Total right across the real sets 608 → 613 (+5); wrong-but-sure unchanged.

**On the build published during this run (sections 20–21).** Those changes went live while tonight's reads ran, so the
patch was moved onto them and 11 of the affected job photos (the 7 that changed plus 4 more) were read with both: 4 more
fields right (1 model, 3 serials), 5 more right values shown as sure, no field worse, no new wrong-but-sure. The full
re-read above is against the build before sections 20–21. Four more values went from *check* to *sure*
(all right: the unglued read now agrees with a second reader). Time to the first result (4× CPU throttle, 4 photos):
median 15.9 s → 15.4 s (run-to-run spread; the change is two regular expressions).

Tests: `node scripts/test_decoders.js` (751), `site/test_worker.mjs` (14), `test_calcs.js`, `test_recalls.js`,
`test_model_cross.js`, `test_barcode_classify.js`, every `site/test_*.py` (camera 41, codes_filter, favorites, learn,
lineset, recalls_ui, sections, share, site_pwa, startup, wiring_ui), prtest `ui.py`–`ui4.py`: all pass.

Still open (from tonight's reads): Mitsubishi plates read with the service-ref `-U1` suffix while the job records use the
MODEL line; Lennox/Carrier models cut before their voltage/revision suffix; serials one digit off where reads split 3 to 2.

## 23. Nightly run 2026-12-29: Mitsubishi service references read as the model

**Why.** Mitsubishi Electric plates print two model lines: `MODEL  MSZ-AB12NA` and `SERVICE REF.  MSZ-AB12NA-U1`
(made-up; some units use `.TH`, `R1.TH` or `.MX` instead of `-U1`), and the plate's QR code holds the service reference.
The job records, catalogues and the decoder use the MODEL line. On the owner's job photos the reader often picked the
service reference — shown as *sure* when the QR code and a printed read agreed — so a right plate read counted as wrong
and the model line was only offered.

**What changed (`app/decode-ui.js`).** `SVC_REF` / `svcRef`: a model read (any reader, including the barcode reads) that is
a Mitsubishi model (M/S-series `MSZ…`/`SUZ…`/`MXZ…`, P-series `PVA…`/`PUZ…`, `MVZ…`) followed by `U1` (or `UI`), `TH`,
`R<digit>TH` or `MX` counts as the model without that suffix. The stem must hold a digit and be 7+ characters. Because the
service-ref reads and the model-line reads now vote for the same value, the right model is more often backed twice and
shown as *sure*.

**Method.** The change can only act on a photo with a Mitsubishi model read. Every Mitsubishi photo in the real sets was
read tonight with the published build and with this build: all 45 job photos, the 4 HEIC photos and the 18 photos at
510 px. Other photos cannot change (no read matches the pattern). Synthetic plates: a fresh set (seeds 20261290 ×2/family
+ 20261291 tilted ×1/family, 45; the generator prints no service references).

**Results** (right / readable fields on the photos read; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos, Mitsubishi (45) | 40/45 → 44/45 (ws 4 → 1) | 39/43 → 39/43 (ws 0 → 0) |
| real2 HEIC, Mitsubishi (4) | 4/4 → 4/4 | 2/4 → 2/4 |
| 510 px set, Mitsubishi (18) | 10/17 → 10/17 (ws 0 → 0) | 2/11 → 2/11 (ws 0 → 0) |
| synthetic (45, fresh seed) | 42/45 → 42/45 (ws 0 → 0) | 41/45 → 41/45 (ws 0 → 0) |

Of the job photos that changed: 4 models went from wrong to right and sure (3 of them had been shown as sure with the
service reference), and 5 right models went from *check* to *sure*; on the 510 px set 3 right models went from *check* to
*sure*. No field got worse. The one remaining wrong-but-sure Mitsubishi model is a model read with the plate's `<G>` revision
mark glued on. Time to the first result (4× CPU throttle, 5 photos × 2 rounds): median 16.0 s → 12.8 s (Mitsubishi plates
reach *sure* sooner, so fewer extra reads run).

Tests: `node scripts/test_decoders.js` (813), `site/test_worker.mjs` (14), `test_calcs.js`, `test_recalls.js`,
`test_model_cross.js`, `test_barcode_classify.js`, every `site/test_*.py` UI suite (camera, codes_filter, favorites, learn,
lineset, recalls_ui, sections, share, site_pwa, startup, wiring_ui), prtest `ui.py`–`ui4.py`: all pass.

## 24. Nightly run 2026-12-30: Rinnai tankless plates (brand without the name, serial with its date glued on)

**Why.** Rinnai tankless rating plates were the weakest brand on the owner's job photos: the brand name sits small in a
corner (often worn or out of frame), so the reader had no brand to hold the numbers to, and three more things went wrong:
(1) older plates print the serial followed by the build date, `SERIAL NUMBER 08.05-123456 May 2008` (made-up), and the
reader took the date as part of the serial (`0805123456MAY2008`), which fits no format; (2) every plate prints Rinnai's
design patent `US Pat. D533,928 S`, which was read as a serial candidate; (3) newer plates print the model and the internal
code in one box, `RUR160iN (REU-N2934FF-US)` (made-up), read glued together as one model.

**What changed (`app/decode-ui.js`).**
- `parsePlate`: when no brand name is found, a plate with Rinnai's design-patent number or an internal `REU-` model code
  (`REU-` + letters + 4 digits) is a Rinnai plate. On the job photos and the other sets these marks appeared only on Rinnai plates.
- `NOT_ID`: the design-patent number (`PATD533928S`, also as misread `D333928`) is never a model or serial read.
- `untail` (in `addRead`): a serial read ending in a month name and a year (`…MAY2008`, `…OCT2007`, also `…CT2007` with the
  O dropped) loses the date. When the date agrees with the serial's own leading year and month, the read counts a little
  more (1.2 extra weight: it can be filled in as *check*, never *sure* on its own).
- A model read of the form Rinnai model + `REU…` code keeps the model printed first, when that fits a Rinnai model format.

**Method.** The change can only act on a photo whose text holds the patent number or an `REU-` code, or whose reads end in a
month and year or glue a Rinnai model to an internal code: on the stored reads of every set that was the 11 Rinnai job
photos, 2 HEIC photos and 1 photo at 510 px, nothing else. Those were read tonight with the published build and with this build,
plus 5 random unaffected job photos (identical) and a fresh synthetic set (seeds 20261300 ×2/family + 20261301 tilted
×1/family, 45, which includes 3 Rinnai plates). The owner photos (real3) have no Rinnai plate.

**Results** (right / readable fields on the photos read; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos (11 Rinnai + 5 controls) | 8/16 → 9/16 (ws 2 → 1) | 11/15 → 13/15 (ws 0 → 0) |
| real2 HEIC, Rinnai (2) | 2/2 → 2/2 | 2/2 → 2/2 |
| 510 px set, Rinnai (1) | 0/1 → 1/1 (ws 0 → 0) | 1/1 → 1/1 |
| synthetic (45, fresh seed) | 40/45 → 40/45 (ws 0 → 0) | 34/45 → 34/45 (ws 0 → 0) |

Total right across the real sets +4, wrong-but-sure −1 (a glued model + code that had been shown as sure). Two serials that
were only offered are now filled in as *check* (both right); one Rinnai serial read one digit short is now filled in as
*check* instead of being offered (wrong). Synthetic plates: identical photo by photo.

Still open on Rinnai plates: old plates whose model line is not read at all (small italic print on a dark label), and
serials read one digit short.

Time to the first result (4× CPU throttle, 5 photos × 2 rounds): median 19.3 s → 15.9 s (Rinnai plates settle sooner;
the other photos are unchanged — run-to-run spread). Tests: `node scripts/test_decoders.js` (813), `site/test_worker.mjs` (14),
`test_calcs.js`, `test_recalls.js`, `test_model_cross.js`, `test_barcode_classify.js`, every `site/test_*.py` UI suite (camera,
codes_filter, favorites, learn, lineset, recalls_ui, sections, share, site_pwa, startup, wiring_ui), prtest `ui.py`–`ui4.py`: all pass.

## 25. Weekly run 2026-12-30: Carrier-family product numbers, Mitsubishi revision marks, order numbers as the model, Rinnai serials one digit short

**Why.** Four leftovers from the nightly notes, all cases where a wrong read won the vote:
1. **Carrier-family product numbers.** Carrier / Bryant / Payne plates print blank places in the MODEL line as dashes:
   `MODEL 58XX4C070V17 — — 20` next to `PRODUCT 58XX4C070V171220` (made-up). The service records use the PRODUCT number.
   PaddleOCR read the MODEL line with the "20" after the dashes glued on (`58XX4C070V1720`). Backed by two close reads,
   that read outvoted the single read of the full product number. Section 13's PRODUCT-line step could not help: it only adds
   characters at the end of the picked model, and the glued read does not start the product number. The same happened when
   the picked model was the MODEL line cut before the product's tail (`…V17` vs `…V17AA`, made-up shapes).
2. **Mitsubishi revision marks.** Mitsubishi plates print a revision mark in angle brackets right after the MODEL line
   (`MSZ-AB12NA4 <G>`, made-up). Read glued on (`MSZAB12NA4G`), the mark still fits the M-series format, which leaves the tail
   open, so it could win and be shown as *sure*.
3. **Order numbers read as the model.** Blower and water-heater stickers print a 12-digit order number / UPC large under the
   model and serial (`Order Number 001234567890`, made-up). It is read several times and outvoted the real model. Because it
   fits no format, the model field was left blank.
4. **Rinnai serials one digit short.** Rinnai serials are always 10 characters, but the older year-month format allows 8–10
   (`YYMM` + 4–6 digits). A read with a digit dropped fitted just as well and could win over the full read.

**What changed (`app/decode-ui.js`).**
- **`prodLonger`** (the scan step right after the model and serial are picked, before "how sure"). It applies to a model in a
  Carrier or Lennox format: the plate brand is carrier/lennox, or there is no brand and the model fits one of them. A longer
  model read is taken instead of the pick when all of these hold:
  - It is a model read (not a barcode read), letters and digits only.
  - It is the picked model with 1–6 more characters, either at its end or inside it where the dashes were. Inside means the
    picked model's first 7+ characters start the read and the rest of the pick ends it (compared after look-alike folding).
  - It fits a format of that brand that the library is reasonably sure of (not only a `low` one).
  - Its reads weigh at least 2.4 together (one PaddleOCR read beside its label, or two ordinary reads).

  The longest-backed such read wins. It is shown as *sure* only when two different reads saw it exactly; otherwise it is
  *check* (`trace.levelWhy.model.prodLonger`). `trace.extended.model` records the change.
- **`MITSU_MARK` / `unmark`.** These run together with `svcRef`, so they apply to every model read, including barcode reads.
  A Mitsubishi model (M/S-series, P-series, MVZ) that ends in A + generation digit followed by `G` or `H`, or in `NA`/`WA`
  followed by `G`, counts as the model without the mark. The rest must still fit a Mitsubishi format and be 8+ characters.
  `…NAH` is left alone, because H after NA is a real suffix on some outdoor units.
- **`chooseValue`, models (`upcLike`).** A bare 12/13-digit number (also with up to two look-alike letters) is dropped from the
  model candidates whenever any other model read exists.
- **`chooseValue`, serials (`SER_LEN`, `lenSplit`).** Sometimes the winning serial and a read one character longer or shorter
  both fit the brand's format. When the brand always prints a fixed length (Rinnai: 10), the read with that length wins. It is
  backed by both reads, and it is never more than *check*.
- **Not changed: serial splits on other brands.** On the stored reads of every set, a serial that had a competing read one
  character longer or shorter was the right pick in 33 of 45 cases; the competitor was right only once (the Rinnai case
  above). Those splits are already held to *check* by the existing split-vote test.

**Method.** Each rule can only act on a photo whose reads hold the pattern it looks for:
- a longer Carrier/Lennox product read;
- a glued Mitsubishi mark;
- a 12/13-digit model read;
- a Rinnai serial split by one character.

Replaying the rules on the stored reads of every set found 15 job photos they could act on: 8 for the product-number step and
8 for the other three rules, with one photo in both. It also found 1 photo at 510 px, and none in the HEIC set. real3 has no
images in the kit, so it was not read.

Each change was first read on its own (published build 5d8553d vs that change):
- the affected photos, plus 5 random unaffected job photos for each change;
- the 10 Lennox job photos with no stored read yet;
- the Carrier-family HEIC (4) and 510 px (5) photos;
- two fresh synthetic sets: seeds 20261310 ×2/family + 20261311 tilted ×1/family, and seeds 20261320 ×2/family + 20261321
  tilted ×1/family, 45 each.

The photos that changed were read again with both builds, and the repeats agreed. Neither change's rules found anything to act
on in the other change's extra sets.

Then the build with **both** changes was read on the union of the affected photos, 5 controls, the 510 px photo and a
synthetic set (45). Every photo came out identical to the single-change build: same values, same *sure* / *check*. The two
changes do not interact.

**Results** (right / readable fields on the photos read; "ws" = wrong but shown as sure; published → both changes):
| set | model | serial |
|---|---|---|
| owner job photos, rules can act (15) + 5 controls | 11/20 → 16/20 (ws 4 → 1) | 15/19 → 16/19 (ws 0 → 0) |
| owner job photos, 5 more controls (product-number step) | 4/5 → 4/5 | 4/5 → 4/5 |
| owner job photos, Lennox with no stored read (10) | 10/10 → 10/10 | 10/10 → 10/10 |
| real2 HEIC, Carrier family (4; no photo for the other rules) | 3/4 → 3/4 (ws 0 → 0) | 3/3 → 3/3 |
| 510 px set (6) | 1/5 → 1/5 | 0/5 → 0/5 |
| synthetic, seed 20261310/11 (45) | 42/45 → 42/45 (ws 0 → 0) | 43/45 → 43/45 (ws 0 → 0) |
| synthetic, seed 20261320/21 (45) | 43/45 → 43/45 (ws 0 → 0) | 41/45 → 41/45 (ws 0 → 0) |

Across the real sets: 6 more fields right (5 models, 1 serial), and 3 fewer models shown as wrong-but-sure. Of the job photos
that changed:
- Two Carrier-family models that were wrong and shown as *sure* are now the full product number: one glued MODEL-line read, and
  one MODEL line cut before the product's middle digits. One is now *sure*, the other *check*.
- One *check*-wrong model, cut before its 4-letter tail, is now right (*check*).
- One right *sure* model now carries its product tail and is *check* (still right).
- The glued-mark Mitsubishi model went from wrong-and-sure to right and sure.
- A blower-sticker model that the order number had kept out of the field is now filled in (right, *check*).
- A Rinnai serial read one digit short (wrong, *check*) is now the full 10-character serial (right, *check*).

Synthetic plates were identical photo by photo.

Labels are not consistent here: two photos of the same Carrier plate are labelled once with the MODEL line and once with the
PRODUCT number, so a stronger product read can still count as a miss on the other. One plate whose job label uses the MODEL
line kept it, because its product-number read weighed under 2.4.

**Timing.** Time to the first result (bench.py, 4× CPU throttle, 5 photos × 2 rounds per change, measured while other reads
loaded the same 2 CPUs, so slower than usual and noisy):
- product-number step: median 66.0 s → 58.8 s;
- the other three rules: median 55.8 s → 47.8 s.

Both steps work on reads already made, so no extra reading is added. The combined build was not timed separately.

**Tests.**
- Each change on its own: `node scripts/test_decoders.js` (813), `test_recalls.js` (7488), `test_calcs.js`,
  `test_model_cross.js`, `test_barcode_classify.js`, `site/test_worker.mjs` (14), every `site/test_*.py` UI suite (camera,
  codes_filter, favorites, learn, lineset, recalls_ui, sections, share, site_pwa, startup, wiring_ui), and prtest
  `ui.py`–`ui4.py`: all pass. `test_camera.py` failed one check once under CPU load in each change's run, and passed 41/41
  when re-run alone.
- With both changes: `site/test_share.py` (28), `test_camera.py` (41), `test_learn.py` (32), `test_site_pwa.py` (32), and
  prtest `ui.py`–`ui4.py`: all pass.
- `site/test_barcode*.py` were not run: they are benchmark scripts that need a photo folder, not suite tests.

**Still open.**
- Carrier outdoor units labelled with the MODEL line while the plate's longer number is read (24ABB3-style, a labelling
  convention question).
- Bryant 2xx models whose product number is never read.
- Lennox XC/XP models whose `-230-10` tail sits on the next PaddleOCR line.
- The 31 Mitsubishi job photos labelled on 2026-12-30 have no stored reads yet; more glued `<G>`/`<H>` marks may be among them.
- A Mitsubishi `…NA` model with `<H>` glued on can't be told from a real `…NAH` model by format alone.

## 26. Nightly run 2026-12-31: Trane serials read with a letter where only a digit is printed

**Why.** Trane / American Standard serials since 2010 are 10 characters: year, week and day (5 digits), three
"time" characters, the assembly line, the plant letter (`20417MXC4F`, made-up). The library's format allows any letter
or digit in characters 6–9, so a read with `A` for `4` in the 9th place (`…MXCAF`) fitted just as well as the right
read and could win the vote; the look-alike fixes could not tell either. On the owner's labelled Trane plates
(about 120 serials from the Tyler `F` and Trenton `G` plants), the 9th character was always a digit or one of
C, K, H, G, J, B, and the 6th–8th never held I, O, Q or Z.

**What changed (`app/decode-ui.js`).** `traneSer` (in `chooseValue`, serials, brand `trane` only): a read of the
form 5 digits + 4 characters + `F`/`G` counts with its 9th character read as a digit when it is A→4, S→5, T→7, I→1,
Z→2, O/D/Q→0 (an `L` is left as read: it can as well be a misread C), and with I/O/Q/Z in characters 6–8 read as
1/0/0/2. The look-alike-fixed candidates and the character vote are folded the same way. *Sure* still needs two reads
that saw the value exactly as printed, so a fold alone never makes a value *sure*. Other plants (`V`, `M`, …) and other
brands are untouched.

**Method.** The change can only act on a Trane-brand serial read with one of those letters in those places. Every
Trane-family job photo was read tonight with the published build except 36 whose stored reads showed no such read,
(5 photos with no such read were kept as controls): 93 photos, including the 20 Trane-family plates labelled tonight. The photos whose reads
(texts, serial reads) held such a value (19 job photos, 4 photos at 510 px, none in the HEIC set) and the controls were
read with this build. All 15 Trane HEIC photos and all 16 Trane photos at 510 px were read with the published build.
Synthetic plates: a fresh set (seeds 20261330 ×2/family + 20261331 tilted ×1/family, 45); the generator's Trane serials
now follow the same line alphabet on F/G plants. Only its 3 Trane plates can change; they and 3 other plates were read
with both builds.

**Results** (right / readable fields on the photos read; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos, Trane family (93) | 83/92 → 83/92 (ws 0 → 0) | 83/92 → 84/92 (ws 0 → 0) |
| real2 HEIC, Trane (15) | 13/15 → 13/15 (ws 0 → 0) | 15/15 → 15/15 (ws 0 → 0) |
| 510 px set, Trane (16) | 7/15 → 7/15 (ws 0 → 0) | 11/15 → 11/15 (ws 0 → 0) |
| synthetic (6 of 45: 3 Trane + 3 others) | 5/6 → 5/6 (ws 0 → 0) | 5/6 → 5/6 (ws 0 → 0) |

One serial went from wrong (*check*) to right (*check*). Two more wrong *check* serials changed value but stayed wrong
(another character in the same serial was misread). No field got worse, and *sure* / *check* did not change on any photo.

## 27. Nightly run 2027-01-01: the UPC on Rheem water-heater labels read as the serial

**Why.** Every Rheem / Ruud / Richmond water-heater rating label prints a UPC in its top corner, `0 20352 12345 6`
(Rheem's company prefix 0-20352; the item number here is made-up). PaddleOCR reads its digits as one 10-12 digit number
(`2035212345`) right beside the SERIAL NO. line, with the 2.4 weight a read next to its label gets. On the owner's job
photos that number (which also fits Empire's loose "YYWW + digits" serial format) out-voted the real serial — even a
Code 39 barcode read of the real serial — and when the brand name in small print ("Rheem Sales Company") was not read,
the plate had no brand to hold the numbers to.

**What changed (`app/decode-ui.js`).**
- `NOT_ID`: an all-digit 10-12 character read starting `20352` / `020352` (also `28352`, a common misread) is never a
  model or serial read. No brand's serial has that shape (Trane serials that start `20352…` carry letters in places 6-10).
- `parsePlate` / `RHEEM_UPC`: when no brand name is found, a plate whose text holds that UPC (`0 20352 12345 6`, with or
  without the spaces) is a Rheem plate, the same way Rinnai's patent number marks a Rinnai plate (section 24).

**Method.** Both rules can only act on a photo whose text holds the Rheem UPC, which in the labelled sets means the
Rheem-family water-heater labels. All 36 Rheem-family water-heater job photos and the 4 Rheem-family water-heater HEIC
photos were read with the published build (b36cb1a) and with this build. The 510 px set and real3 have no Rheem water
heaters. Synthetic plates: a fresh set (seeds 20270101 ×2/family + 20270102 tilted ×1/family, 45; the generator prints no
UPC) read with both builds. (Also read tonight with the published build only: all 18 Daikin ductless job photos — their
older stored reads had most models blank, but the published build now reads 17 of 18 models right, so a planned
look-alike fold for them was dropped.)

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos, Rheem-family water heaters (36) | 31/36 → 31/36 (ws 1 → 1) | 28/34 → 29/34 (ws 1 → 1) |
| real2 HEIC, Rheem-family water heaters (4) | 4/4 → 4/4 (ws 0 → 0) | 3/4 → 3/4 (ws 1 → 1) |
| synthetic (45, fresh seed) | 42/45 → 42/45 (ws 0 → 0) | 38/45 → 38/45 (ws 0 → 0) |

One serial went from wrong (the UPC, *check*) to right and *sure* (the Code 39 barcode read and PaddleOCR reads agree); on
that photo the brand now comes from the UPC. Every other photo came out identical. The real2 wrong-but-sure serial is a
labelling convention (the label prints a prefix before the serial), the same on both builds.

Still open on these labels: a label whose MODEL NO. / SERIAL NO. captions lost their first word on a curved tank (both
fields blank), a serial whose first letter M is read as N, and a `PROE50 T2 RH CG` model cut before its last group.

Time to the first result (bench.py, 4× CPU throttle, 5 photos × 2 rounds): median 12.7 s → 12.4 s. Tests:
`node scripts/test_decoders.js` (826), `test_calcs.js` (124), `test_recalls.js` (7488), `test_model_cross.js`,
`test_barcode_classify.js` (44), every `site/test_*.py` UI suite, prtest `ui.py`–`ui4.py`.

## 28. Nightly run 2027-01-02: a number that fits the brand's formats over one that fits none

**Why.** Re-reading the Carrier-family job photos with the current build (PaddleOCR PP-OCRv6 small, labels-first reading)
showed two plates where the field was left blank although the right number had been read, exactly, at least once:
- an ICP furnace whose serial line sits beside another all-digit number: PaddleOCR read that number beside the SERIAL
  label, and its four close re-reads repeated it, so it out-voted the one read of the real serial (plant letter + year +
  week + 5 digits, a format the library knows). The winner fits no format, so it was only offered and the field stayed empty;
- a Payne 96% furnace (`PG96VAT…`, made-up tail) whose MODEL line was read with the label word glued on (`NUMBAR…`),
  and whose plain read fitted no format either: the library's Payne rule only knew the PG80/PG95 `ESAA` style.

**What changed.**
- `chooseValue` (`app/decode-ui.js`), `fitFallback`: when the plate's brand is known and the winning value fits none of
  its formats, a value that was read exactly as it stands (not a look-alike fix) and fits a format of that brand the library
  is reasonably sure of (not only a `low` one) is taken instead. Not when the winner was read the same way by three or more
  different reads, nor (for models) when two different reads with strong backing saw it or it starts with a known model
  stem — the scan fills those in anyway. The value is never *sure*; one exact read weighing 1.2 or more (a PaddleOCR read
  beside its label) is enough for *check*. Point mode never marks such a value *sure* either.
- `data/decode_carrier_icp.json` → `app/decoders.json`: new model rule `payne-pg-furnace-vs` for the Payne variable-speed
  furnaces (`PG` + 2-digit AFUE + `V`/`X` + two series letters + cooling size + input + width, e.g. made-up `PG96VAT36060B`).

**Method.** The rule can only act on a field the published build leaves blank (its winner fits nothing), but it can
also change when the scan decides it has read enough, so whole sets were read with both builds:
- all 48 Carrier-family job photos (Carrier, Bryant, Payne, ICP), read fresh with the published build first — the stored
  reads from 12-27/28 were stale (models 21/45 right then, 33/47 now);
- the 84 job photos of every other brand whose stored reads had a blank field;
- the 3 Carrier-family HEIC photos plus the 5 real2 HEIC photos with a blank field in stored reads and 3 controls;
- the 5 Carrier-family photos at 510 px;
- a fresh synthetic set (seeds 20270120 ×2/family + 20270121 tilted ×1/family, 45).

**Results** (right / readable fields; "ws" = wrong but shown as sure; published → this build):
| set | model | serial |
|---|---|---|
| owner job photos, Carrier family (48) | 33/47 → 34/47 (ws 4 → 4) | 41/47 → 42/47 (ws 0 → 0) |
| owner job photos, other brands with a blank field in stored reads (84) | 55/84 → 55/84 (ws 2 → 2) | 56/82 → 56/82 (ws 2 → 2) |
| real2 HEIC (11) | 8/10 → 8/10 (ws 0 → 0) | 7/10 → 7/10 (ws 0 → 0) |
| 510 px set, Carrier family (5) | 0/4 → 0/4 | 0/4 → 0/4 |
| synthetic (45, fresh seed) | 43/45 → 43/45 (ws 0 → 0) | 40/45 → 40/45 (ws 0 → 0) |

Two fields went from blank to right (*check*): the ICP serial and the Payne model. Every other photo came out identical,
value and *sure* / *check*. The four Carrier-family wrong-but-sure models are a labelling convention: the reader gives
the full PRODUCT number where the job label uses the MODEL line.

Still open on these plates: PaddleOCR's four close re-reads of a line repeat its whole-photo read, so one misread there
(`58PA?` with U for V, `395C?V` with R for A) collects five votes against the other reader's one; a UPG/York-built
furnace sold as ICP (`FC8S…`) whose serial loses its 3-letter prefix; faded dot-matrix Carrier coil labels.

Time to the first result (bench.py, 4× CPU throttle, 5 photos × 2 rounds): median 25.8 s → 26.2 s. Tests:
`node scripts/test_decoders.js` (828), `test_calcs.js` (124), `test_recalls.js` (7488), `test_model_cross.js`,
`test_barcode_classify.js`, every `site/test_*.py` UI suite, prtest `ui.py`–`ui4.py`.
