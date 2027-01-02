/* What the app does (shown on the Settings tab): how to use the app, data sources, privacy, licences. */
(window.HVACTools = window.HVACTools || []).push({
  id: 'about',
  title: 'About & help',
  summary: 'How each tab works, where the data comes from, privacy',
  order: 99,
  render(el, ctx) {
    const esc = ctx.esc;
    if (!document.getElementById('about-css')) {
      const st = document.createElement('style'); st.id = 'about-css';
      st.textContent = `.ab h3{margin:22px 0 6px}.ab p,.ab li{margin:6px 0}.ab ul{padding-inline-start:20px}.ab .stat{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0}.ab .stat div{background:var(--card);border-radius:12px;padding:12px}.ab .stat b{display:block;font-size:24px;font-stretch:112%}`;
      document.head.appendChild(st);
    }
    el.innerHTML = '<div class="ab"><div class="stat" id="ab-stats"></div>' + `
<h3>Codes</h3>
<p>Type a code (33, E200, P8, LC), or a brand plus code (lennox e228), or a model number. For blink codes, type the number of flashes (3, or 31 for 3 long + 1 short). Tap ☆ to keep a code at the top of the Codes tab.</p>
<h3>Decode</h3>
<ul><li><b>Scan with camera</b>, <b>Take photo</b> or <b>Choose saved photo</b> of the rating plate. The app reads it on the phone, fills in the model and serial, and shows a close-up of where each number was read. Tap a close-up to open the whole photo zoomed in on that number; pinch or use + / − to zoom further.</li>
<li>Always compare the numbers with the close-ups: the reader can mix up O/0, I/1, S/5, A/4 and B/8. If it corrected a character it tells you.</li>
<li>The bar shows how far the reading has got. <b>Cancel</b> stops it. <b>Rotate and read again</b> only replaces a number if the new read fits the brand's format better.</li>
<li>Colors match each part of the number to what it means (year is always the same color, size is always the same color…). Each row of the table says which characters it came from; tap a row, or a colored part of the number, to outline the matching characters. Change the colors with <b>Colors</b>.</li>
<li>If the serial fits more than one brand, pick the brand. A model number usually settles it.</li>
<li>When the plate prints a manufacture date, it is shown next to the decoded date. If they disagree, trust the plate.</li>
<li>Below the numbers: error codes, test modes, stored faults, manuals, startup targets, line set, wiring, parts, warranty and recalls for that unit. Tap a heading to close it; <b>Customize</b> puts the sections in your order and hides the ones you don't use.</li>
<li><b>Thermostats:</b> use the same photo buttons on the label on the back or on the thermostat on the wall (or type its model). You get the installer setup, test mode, alert history and reset steps, and the installer PIN where it comes from the date code.</li></ul>
<h3>Manuals</h3>
<p>Type a model number or series. Links open the manufacturer's own PDFs. <b>Save offline</b> downloads a copy to this phone so it opens with no signal; search inside it for a code. Some sites need a browser: the app shows how to download it and add the file. You can add your own PDFs (for example Service Facts that came with a unit) and tag them with model numbers so they show up in searches.</p>
<h3>Tools</h3>
<p>PT chart and charging, field calculators, startup and combustion targets, line set charge, find a supply house, parts cross-reference and more. Results are guides — follow the manufacturer's charging chart and instructions for the unit.</p>
<h3>Safety</h3>
<p>For qualified HVAC technicians. Code meanings change between board revisions: confirm against the label on the unit and current manufacturer literature. Never bypass or jumper out a safety control to keep equipment running. Isolate power and gas before handling parts.</p>
<h3>Privacy</h3>
<p>Everything runs on this phone. Photos are read on the phone and aren't uploaded — unless you turn on <b>Share plate photos to improve scanning</b> (Settings tab; off by default). Then, after you confirm a model and serial, the app sends a crop of just the rating plate (not the whole photo, with location and photo details removed) and the numbers you confirmed, with an anonymous ID for this phone, to the developer's Google Drive. Only the developer sees them, and you can turn it off anytime. By default it waits for Wi-Fi. The site also counts anonymous usage (which screens and actions are used, roughly where and on what kind of device) with GoatCounter, without cookies; model and serial numbers, photos and anything you type are never sent with those counts. Apart from that, the app only goes online to check for updates, open a manufacturer link or save a manual. No accounts or ads.</p>
<h3>Where the data comes from</h3>
<p>Error codes, model and serial formats were compiled from manufacturer service literature and checked against independent sources; descriptions are written in our own words. Recall information comes from US CPSC and Health Canada notices. Startup targets, line set data and thermostat installer steps come from the manufacturers' own manuals, with a link to the page. Manuals are links to the manufacturers' own websites and are not included in the app. Brand names belong to their owners; this app is not affiliated with or endorsed by any manufacturer.</p>
<h3>Updates</h3>
<p>New codes, formats and manual links arrive with site updates. When one is ready the app shows “Update available” with a <b>Reload</b> button. New features are listed under <b>What's new</b> in Settings.</p>
<h3>Open-source software</h3>
<p>Text recognition: Tesseract.js and the Tesseract English model (Apache License 2.0); PaddleOCR PP-OCRv3 detection and PP-OCRv6 recognition models (Apache License 2.0) run with ONNX Runtime Web (MIT). Barcode reading: zxing-cpp / zxing-wasm (Apache License 2.0 / MIT). PDF viewer: PDF.js by Mozilla (Apache License 2.0). HEIC photo conversion: heic-to / libheif (LGPL-3.0).</p>
<p class="meta" id="ab-built"></p></div>`;
    // counts from the loaded libraries
    Promise.all([
      fetch('data.json').then(r => r.json()).catch(() => null),
      fetch('decoders.json').then(r => r.json()).catch(() => null),
      fetch('manuals.json').then(r => r.json()).catch(() => null)
    ]).then(([d, dec, man]) => {
      const n = x => Number(x || 0).toLocaleString('en-US');
      const codes = d ? d.brands.reduce((s, b) => s + b.equipment.reduce((t, e) => t + (e.codes || []).length, 0), 0) : 0;
      const rules = dec ? dec.brands.reduce((s, b) => s + (b.serial || []).length + (b.model || []).length, 0) : 0;
      const box = document.getElementById('ab-stats'); if (!box) return;
      box.innerHTML = [['Error codes', codes], ['Brands with codes', d ? d.brands.length : 0], ['Manual links', man ? man.manuals.length : 0], ['Model/serial formats', rules], ['Decoder brands', dec ? dec.brands.length : 0]]
        .map(([l, v]) => `<div><b>${n(v)}</b>${esc(l)}</div>`).join('');
      const bl = document.getElementById('ab-built'); if (bl && d && d.built) bl.textContent = 'Library built ' + d.built + '.';
    });
  }
});
