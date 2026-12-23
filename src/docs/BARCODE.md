# Barcode / QR reader (`app/barcode.js`)

An offline barcode reader for rating-plate photos. The Decode tab's OCR pipeline calls it. When a code on the plate
carries the model or serial number, the reading is exact, with no OCR character mix-ups.

| File | Bytes | gzip | Loaded |
|---|---|---|---|
| `app/barcode.js` | 31,903 | 11 k | with a `<script>` tag (page) and as its own Web Worker |
| `app/barcode/zxing-reader.js` | 44,273 | – | lazily, the first time a scan needs WASM (in the worker) |
| `app/barcode/zxing_reader.wasm` | 958,792 | 416 k | lazily, fetched as bytes, so the server's MIME type doesn't matter |
| `app/barcode/LICENSE-zxing-wasm.txt`, `LICENSE-zxing-cpp.txt` | 1,249 / 11,696 | | licences |

`scripts/build_site.py` already copies `app/` and precaches every file, so nothing in it had to change. The precache
grows by about 1.05 MB. Library: **zxing-wasm 3.1.9** (npm, MIT), which wraps **zxing-cpp** (Apache-2.0) compiled to
WebAssembly. The reader-only build is used. No CDN: `locateFile` and `wasmBinary` point at the same-origin files, and
without that override the package would fetch from jsDelivr.

## API

```js
await HVACBarcode.ready();            // optional warm-up -> {engine:'native'|'wasm', worker, ms}
const codes = await HVACBarcode.scan(source, opts);
// source: ImageBitmap | HTMLCanvasElement | OffscreenCanvas | HTMLImageElement | Blob/File (the caller's object is not consumed)
// -> [{ text, format, box:{x,y,w,h}, kind, parsed, engine, pass, fits? }]
```

* `format` uses the zxing names: `Code128`, `Code39` / `Code39Ext` (full ASCII, e.g. lowercase), `ITF`, `DataMatrix`,
  `QRCode`, `PDF417`.
* `box` is in the source's pixel coordinates. For a Blob that means after EXIF rotation.
* `text` is zxing's "HRI" text. GS1 codes come out as `(21)…`, and control codes show as `␝ ␞ ␄`, which `classify` reads.
* `kind` / `parsed` come from `classify(text, format, opts.hint)`.

`opts` (all optional):

| option | default | |
|---|---|---|
| `budgetMs` | 1500 | time budget from the call. A pass that would run past it is skipped |
| `budgetAfterHitMs` | 0.6 × budget | once one code is read, stop sooner |
| `stopAfter` | 2 | stop after this many different codes, or after one 2D code that holds both model and serial |
| `engine` | `'auto'` | `'auto'`: BarcodeDetector if the browser has it for Code 128 and Code 39 (Android Chrome), else WASM. If native finds nothing and budget is left, WASM runs too. `'wasm'`: never native. `'native'`: no WASM fallback |
| `hint` | – | `{lib: decoders.json, brand?}`. Each result then gets `.fits = {serial:[brandIds], model:[brandIds], serialValue, modelValue}` and a rule-aware `kind` |
| `signal` | – | AbortSignal. Stops after the current pass |
| `formats`, `tryInvert` | six plate formats, `false` | |
| `stats` | – | object that receives `{engine, ms, size, passes:[{name, ms, mp, found}], skipped}` |

Other helpers:

* `HVACBarcode.classify(text, format, hint?)` → `{kind, value, model?, serial?, part?, url?, candidates:[…], tagged?, byRule?}`.
  * `kind` is one of `'model+serial' | 'model' | 'serial' | 'part' | 'url' | 'unknown' | 'other'`.
  * **It never guesses.** A value is called a model or serial only when either:
    * the code labels it: `M:`/`S:`, `MODEL=`/`SERIAL=`, `MODEL NO:`, `S/N 123…`, `MN 123…`, JSON keys, URL query params (`model=`, `sn=`, `serial=`), GS1 `(21)`, or ISO 15434 data identifiers `P`/`1P` = model and `S` = serial (Trane DataMatrix); or
    * `hint.lib` is given and the value fits a decoder rule for exactly one kind.
  * Everything else is `unknown`, with the possible readings in `candidates`. For example, `SN4000123T` yields `['4000123T','SN4000123T']`, and the Mitsubishi QR `"<model>      <serial>"` yields both tokens. Plate codes can be part numbers, lot or plant codes, board part numbers or training URLs (all seen on real plates, see below).
* `HVACBarcode.fit(value, {lib, brand?})` → `{serial:[brandIds], model:[brandIds]}`, using `HVACDecoder.applySerial` and `applyModel`.
* `HVACBarcode.toReads(results, {lib, brand?})` → `[{kind:'serial'|'model'|'any', value, weight, why, format, box}]`. This is the merge policy below, ready to feed into the vote.

### How it reads (WASM path)

All of this runs in a Web Worker: `barcode.js` loads itself there, using OffscreenCanvas. Browsers without
OffscreenCanvas (Safari before 16.4) run the same passes on the page instead. Passes, in order, each one skipped
when the budget won't cover it:

1. **whole** image at a long side of 1400 px, all formats. Small images (long side under 1600) also get **whole-up**, enlarged to 2000.
2. **lin** tiles of about 1000×1700 source px, x×1.25 and y×0.5, linear formats only, middle tiles first.
   zxing sets one threshold for a whole scan row and scans about 256 rows per image. On a full-plate photo that means
   glare or text elsewhere in the row spoils small codes, and a small code gets only a few rows. Narrow tiles fix
   both. Squashing y keeps the bar widths and halves the pixels. This pass took the plate detection rate from 82 % to 94 %.
3. **linT**: the same tiles transposed, for a photo turned 90°. Skipped once an upright 1D code has been read.
4. **whole-hi** at 2400 px, 2D formats.
5. **tilt ±7°** at 2000 px, linear formats + PDF417. A long, short code needs one row that crosses every bar.
6. **mat** full-resolution tiles, 2D formats (tiny PDF417 / DataMatrix). This is usually what the budget cuts on a slow phone.

Checks on what gets returned:

* A 1D read from a single scan row is accepted only for Code 128, which has a check character.
* An ITF read shorter than 6 is dropped.
* A partial read inside a longer read of the same code is dropped.
* A PDF417 read with stray control codes is dropped.
* Two different texts from the same spot and format: the one that makes more sense is kept.

Native path (BarcodeDetector): whole image, then 2×2 full-resolution tiles, then WASM if nothing was found.

## Results

Synthetic test images come from `scripts/barcode_synth.py`. Its encoders are python-barcode, qrcode, pdf417gen and
ppf.datamatrix, so none of them is the reader under test. The images use realistic values (GSX140361KD,
24ACC636A003, RU199iN as Code 39 extended, MSZ-GL12NA, 22171K1ABF, 1602393269, 0512E12345, SN4000123T, ITF
1602393269 / 0512312345). There are 2D codes with `M:…S:…`, `MODEL=…;SERIAL=…`, a product URL, PDF417 and DataMatrix.

* **card**: one symbol, 3 px module, on a small card.
* **plate**: 3024×4032 photos of a plate with text, holding 1–2 symbols. The 1D module is 1.5–3 px and the 2D module is about 2.2× that.
* **negative**: text-only plates, used to count false positives.

Run in headless Chrome 2-core VM with BarcodeDetector hidden, i.e. the WASM path, default budget 1500 ms. Times
are from the `scan()` call and include the worker's copy of the image. JPEG decode of a 12 MP photo, about
70 ms median, is measured separately.

| set | condition | images | codes read | false + | median ms | max ms |
|---|---|---|---|---|---|---|
| card | clean / rot ±8° / rot 90° / 180° / perspective / blur σ1.2 / JPEG q60 / glare | 153 | **153/153 (100 %)** | 0 | 58 | 221 |
| plate | module 3 px | 11 | 17/17 | 0 | 175 | 960 |
| plate | module 2 px | 11 | 17/17 | 0 | 226 | 934 |
| plate | module 1.5 px | 11 | 15/17 | 0 | 615 | 995 |
| plate | 2 px, rot +6° | 11 | 15/17 | 0 | 226 | 1443 |
| plate | 2 px, rot −8° | 11 | 15/17 | 0 | 192 | 1536 |
| plate | 3 px, photo turned 90° | 11 | 15/17 | 0 | 184 | 956 |
| plate | 2.5 px, perspective | 11 | 17/17 | 0 | 194 | 968 |
| plate | 2.5 px, blur σ1 | 11 | 15/17 | 0 | 189 | 921 |
| plate | 2.5 px, JPEG q60 | 11 | 17/17 | 0 | 176 | 864 |
| plate | 2.5 px, glare blobs | 11 | 16/17 | 0 | 195 | 953 |
| plate | 2.5 px, rot+persp+blur+glare+q60 | 11 | 17/17 | 0 | 185 | 878 |
| **plate total** | | 121 | **176/187 (94 %)** | **0** | 197 | p90 934, max 1536 |
| negative | text only, nothing to find | 4 | – | **0** | 1472 (runs the full budget) | 1505 |

Plate results by format: Code 128 60/66, Code 39 31/33, ITF 22/22, DataMatrix 22/22, QR 22/22, PDF417 19/22.
Returned boxes were checked on every untransformed plate: 97/97 box centres fall inside the pasted symbol.
With no time limit the plate rate is the same, 176/187, but p90 rises to 2.3 s. The budget only cuts passes that
weren't going to help here.

Other engines:

* `--engine mock`: a stand-in BarcodeDetector, a single zxing read of the whole image. It covers the native code path, box mapping and fallback: 153/153 cards, 162/187 plates, 0 false positives.
* `--engine main`: no OffscreenCanvas, so no worker. 156/176 on the plate subset, 0 false positives.
* Real BarcodeDetector: **not testable here**, because headless Chrome on Linux doesn't expose it (`'BarcodeDetector' in window` is false). On Android Chrome the native path is used, and its timing is unmeasured.

**Phone timing estimate.** The full pass list costs about 1.3 s of CPU on this VM. That breaks down as whole 50 ms,
lin tiles 155, linT 225, whole-hi 190, tilt 200, and mat tiles 600–800. A mid-range phone runs WASM about 1.5–2×
slower, so the 1500 ms budget usually ends during the mat tiles. Plates whose codes are found early finish in
roughly 0.3–0.6 s. Photos with no code use the whole budget, but in the worker, alongside OCR. Pass
`budgetMs: 800` if that competes too much with Tesseract on slow phones.

### Real plates (private job photos, 37 plates with a visible barcode/QR)

These images are small Drive copies, about 510×680 px, so most codes were too small to resolve. A phone original is
about 6× larger. Per-plate values are not reproduced here.

| | count |
|---|---|
| plates where a code decoded (app settings, 1×) | 6 / 37 (7 / 37 adding the 2× copies) |
| code holds the plate's model **and** serial | 5 (1 Trane DataMatrix in ISO 15434 format `[)>␞06␝P<model>␝S<serial>…`, 4 Mitsubishi QR `"<model>   <serial>"`) |
| code is a URL | 1 (Gree QR to a training/install-tips page, with no model/serial) |
| code is something else | 1 (Bryant DataMatrix = a part number with "REV. B", not the unit's model/serial) |
| decoded value disagrees with the labelled model/serial | 0 |

All 5 codes that held model and serial matched the labels exactly, or were **more complete** than the labels.
Mitsubishi QR codes include the `-U1` model suffix and the trailing serial letter, which the hand labels left off.
`toReads()` turned them into reads of weight 6–8. It produced nothing for the URL or the part number.
Later job photos (2026-12-23) showed the opposite on Goodman / Daikin outdoor units: their QR holds only the base
model, without the trailing revision letters printed on the plate (layout example: code `GSZS9999990`, plate
`GSZS9999990AB`). For those two brands only, `decode-ui.js` takes the printed model when two or more printed reads
are the code's value plus 1–3 characters in the same format (see plate_fixes.md section 13).
Most plates' codes (30 of 37) didn't decode from these low-resolution copies. What they hold is still unknown until
full-resolution photos are tried. Run it with
`python3 site/test_barcode_real.py /home/claude/prtest/real/truth.json /home/claude/prtest/real/img /home/claude/prtest/real/up2`
(counts only; `--detail` prints the values to the terminal).

## How `decode-ui.js` should use it (for the integrating helper)

1. **Load.** In `index.html`, add `<script src="barcode.js"></script>` after `decoder.js`. It is small; the WASM loads
   only on first use. Optionally call `HVACBarcode.ready()` when the Decode tab opens, to warm up the worker and WASM
   (about 50–100 ms) before the first photo.

2. **When and with what.** In `scan(file)`, start it as soon as `prepImage(file, ds.rot)` has returned, and **before**
   awaiting the Tesseract worker. Pass the full-resolution `color` (ImageBitmap or canvas, up to 4000 px). Don't pass
   the `small` copy, because small codes need every pixel. The source is copied, and the caller's bitmap is not closed.
   ```js
   const bcAbort = new AbortController();           // abort it in cancelScan()
   const bcP = self.HVACBarcode
     ? HVACBarcode.scan(color, { budgetMs: 1500, signal: bcAbort.signal, stats: (perf.barcode = {}) }).catch(() => [])
     : Promise.resolve([]);
   ```
   It runs in its own worker, in parallel with the first OCR pass. If `ds.rot` changes and the photo is re-read,
   scan again: the cost is small, and boxes follow the rotated canvas.

3. **Merge** after the whole-photo OCR pass, once `loadLib()` is done and `got.brand` is known, before `chooseValue`
   votes. The barcode value should win over OCR when it fits a decoder rule:
   ```js
   const bc = await bcP; live();
   for (const r of HVACBarcode.toReads(bc, { lib: LIB, brand: got.brand || ds.brand || null })) {
     if (r.kind === 'any') {                        // unlabeled, fits no rule: only corrects a close OCR read
       for (const k of ['serial', 'model']) if (reads[k].some(x => x.v.length === r.value.length && editDist(x.v, r.value) <= 2)) addRead(k, r.value, 1.5, 'barcode (' + r.format + ')');
       continue;
     }
     addRead(r.kind, r.value, r.weight, 'barcode (' + r.format + ')');
     // optional: ds.boxes[r.kind] = r.box  (box is in `color` pixels, the same space as the OCR word boxes)
   }
   ```
   Weights, compared with OCR reads of 0.5–1 each in `chooseValue`, where support×0.8 + exact×0.5 + rule fit (4+):

   | weight | case |
   |---|---|
   | 8 | fits a rule of the plate's brand and is labelled by the code |
   | 6 | fits a rule of the plate's brand |
   | 5 / 3 | fits only another brand's rule (labelled / not) |
   | 3 | labelled by the code but fits no rule |
   | `any`, 1.5 | unlabelled, fits no rule: added only next to an OCR read within edit distance 2 |

   A rule-fitting barcode value wins outright, and a labelled one usually wins. A non-fitting unlabelled value can only
   tip a close OCR read. That covers lot codes, part numbers and URLs. If `chooseValue` has an `avoid`, it still keeps
   model and serial apart.

4. **Report.** Keep `perf.barcode` (engine, ms, passes) in the trace. The raw `text` of codes is useful in error
   reports, but it can hold a customer's serial number, so treat it like the OCR text.

## Tests

```bash
node scripts/test_barcode_classify.js                       # classify / fit / toReads: 44 cases
python3 scripts/barcode_synth.py /tmp/bc_test               # 278 synthetic images + manifest (deps in its docstring)
python3 scripts/build_site.py
python3 site/test_barcode.py /tmp/bc_test --engine wasm     # or wasm,mock / main / auto; --unlimited; --only plate
python3 site/test_barcode_real.py TRUTH.json IMG_DIR [UP2_DIR]   # real plates (private; counts only)
```
