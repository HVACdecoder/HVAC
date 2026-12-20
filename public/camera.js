// Guided camera capture for the Decode tab ("Scan with camera").
//
// A full-screen live view with a frame for the rating plate. A few times a second a small copy of the part of the
// picture inside the frame is checked for: light (too dark), glare (clipped-white pixels, and where), steadiness
// (change from the last check), letter size (dark letter-shaped blobs, so "Move closer" means the letters are too
// small to read), sharpness (Laplacian against gradient energy on a 1:1 patch where the letters are, compared with
// the best seen lately), and how level the lines of text are. One plain status line says what to fix. After about
// 0.8 s of good, steady, sharp checks the photo is taken by itself (auto-capture can be turned off; the choice is kept
// in localStorage 'hvac-cam-auto'). The photo is taken at full resolution: ImageCapture.takePhoto() where the browser
// has it, else the sharpest of a short burst of video frames at the camera's actual resolution.
//
//   HVACCamera.open({ onPhoto(file, info), onFallback(reason) })   — call from a tap (iOS needs the user gesture)
//   HVACCamera.close(), HVACCamera.isOpen(), HVACCamera.supported(), HVACCamera.state()  (state: for tests)
//
// The camera is stopped (every track) on capture, Close, Esc, the phone's Back button, leaving the tab, page hide;
// it is paused while the app is in the background and restarts when it comes back.
(function () {
  'use strict';
  const LS_AUTO = 'hvac-cam-auto';
  const TICK = 200;            // ms between checks (5 per second)
  const GOOD_MS = 800;         // good + steady this long → auto-capture
  const MIN_LETTER = 22;       // letter height (px in the saved photo) below which we ask to move closer
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  const autoOn = () => lsGet(LS_AUTO, '1') !== '0';
  const supported = () => !!(window.isSecureContext !== false && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  let C = null;   // the open camera screen

  const MSG = {
    start: 'Starting camera…',
    none: 'Point the camera at the rating plate',
    dark: 'Too dark — turn on the light',
    darkNoTorch: 'Too dark — add light or shade the plate evenly',
    move: 'Hold steady',
    closer: 'Move closer',
    back: 'Move back a little',
    glare: 'Glare — tilt the phone a little',
    blur: 'Hold steady — focusing…',
    level: 'Turn the phone to line up the text',
    good: 'Looks good — hold still',
    goodManual: 'Looks good — tap the button',
    taking: 'Taking photo — hold still…',
    paused: 'Camera paused'
  };

  function el(tag, cls, attrs) {
    const e = document.createElement(tag); if (cls) e.className = cls;
    for (const k in attrs || {}) { if (k === 'text') e.textContent = attrs[k]; else if (k === 'html') e.innerHTML = attrs[k]; else e.setAttribute(k, attrs[k]); }
    return e;
  }

  // ---------------------------------------------------------------- screen
  function build() {
    const o = el('div', 'cam', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cam-title' });
    o.innerHTML = `
      <div class="cam-view">
        <video class="cam-video" playsinline muted autoplay disablepictureinpicture aria-hidden="true"></video>
        <div class="cam-frame" aria-hidden="true"><div class="cam-glare"></div><i></i><i></i><i></i><i></i></div>
        <div class="cam-focus" hidden aria-hidden="true"></div>
        <div class="cam-flash" aria-hidden="true"></div>
      </div>
      <div class="cam-top">
        <h2 id="cam-title" class="cam-tip">Fit the rating plate in the frame — get close enough that the model and serial fill it.</h2>
        <button type="button" class="cam-chip" data-cam="auto" aria-pressed="${autoOn()}">Auto-capture</button>
        <button type="button" class="cam-chip cam-lens" data-cam="lens" hidden aria-label="Switch camera lens">Lens</button>
      </div>
      <div class="cam-bottom">
        <p class="cam-status" role="status" aria-live="polite">${MSG.start}</p>
        <div class="cam-row">
          <button type="button" class="cam-b" data-cam="close" aria-label="Close camera"><span aria-hidden="true">✕</span><small>Close</small></button>
          <button type="button" class="cam-shutter" data-cam="shoot" aria-label="Take picture" disabled>
            <svg viewBox="0 0 80 80" aria-hidden="true"><circle class="cam-ring-bg" cx="40" cy="40" r="36"/><circle class="cam-ring" cx="40" cy="40" r="36" pathLength="100"/><circle class="cam-dot" cx="40" cy="40" r="28"/></svg>
          </button>
          <button type="button" class="cam-b" data-cam="torch" aria-pressed="false" aria-label="Flashlight" hidden><span aria-hidden="true">
            <svg viewBox="0 0 24 24" width="24" height="24"><path d="M7 2h10v4l-3 4v12h-4V10L7 6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg></span><small>Light</small></button>
          <span class="cam-b cam-spacer" aria-hidden="true"></span>
        </div>
      </div>
      <div class="cam-msg" hidden role="alertdialog" aria-labelledby="cam-msg-t"></div>`;
    return o;
  }
  const q = s => C && C.o.querySelector(s);

  function open(opts) {
    if (C) return;
    opts = opts || {};
    if (!supported()) { if (opts.onFallback) opts.onFallback(window.isSecureContext === false ? 'insecure' : 'unsupported'); return; }
    const o = build();
    C = { o, opts, video: o.querySelector('video'), frame: o.querySelector('.cam-frame'), stream: null, track: null, timer: 0,
      raw: '', shown: '', same: 0, goodSince: 0, goodN: 0, peak: 0, prevThumb: null, capturing: false, torch: false,
      caps: {}, photoCaps: null, stats: {}, ticks: 0, lastFocus: 0, focusTimer: 0, pushed: false, paused: false, startN: 0,
      prevFocus: document.activeElement, letterPx: 0 };
    document.body.appendChild(o);
    document.documentElement.classList.add('cam-open');
    try { history.pushState({ hvacCam: 1 }, ''); C.pushed = true; } catch (e) {}
    wire(C);
    placeFrame(C);
    start(C);                                   // still inside the tap: iOS Safari needs that for the camera prompt
    o.querySelector('[data-cam="shoot"]').focus({ preventScroll: true });
  }

  // ask for the back camera at the best resolution it gives; fall back to smaller asks if the big one fails
  const ASKS = [
    { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } },
    { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
    { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    { facingMode: 'environment' },
    true
  ];
  // Lens choice: phones with several back cameras can hand us the ultra-wide (or a multi-lens "Dual/Triple" camera that
  // switches to the ultra-wide up close), which makes plate text tiny. Prefer the main back camera; the Lens button
  // cycles through the back cameras and the choice is remembered.
  const LS_LENS = 'hvac-cam-lens';
  const BAD_LENS = /ultra|wide[- ]?angle|0[.,]5|macro|tele|depth|infra|\bir\b|dual|triple/i;
  const isBack = d => /back|rear|environment|facing back|후면|arrière|trasera|rück/i.test(d.label || '');
  async function backCams() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.deviceId && isBack(d)); } catch (e) { return []; }
  }
  function mainCam(list) {
    const saved = lsGet(LS_LENS); const s = saved && list.find(d => d.deviceId === saved); if (s) return s;
    const exact = list.find(d => /^back camera$/i.test((d.label || '').trim())); if (exact) return exact;          // iPhone main lens
    const ok = list.filter(d => !BAD_LENS.test(d.label || ''));
    const num = d => { const m = /camera2?\s*(\d+)/i.exec(d.label || ''); return m ? +m[1] : 99; };              // Android: lowest id is the main lens
    return (ok.length ? ok : list).slice().sort((a, b) => num(a) - num(b))[0] || null;
  }
  const asksFor = id => id ? ASKS.slice(0, 4).map(v => Object.assign({}, v, { facingMode: undefined, deviceId: { exact: id } })).concat([{ deviceId: { exact: id } }]) : ASKS;
  async function start(c) {
    const my = ++c.startN;
    setStatus(c, MSG.start, 'start');
    let err = null;
    for (const v of asksFor(c.deviceId)) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: v, audio: false });
        if (C !== c || my !== c.startN || c.paused) { s.getTracks().forEach(t => t.stop()); return; }
        c.stream = s; err = null; break;
      } catch (e) {
        err = e;
        const n = e && e.name;
        if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError' || n === 'NotFoundError' || n === 'DevicesNotFoundError') break;
      }
    }
    if (C !== c) return;
    if (!c.stream && c.deviceId) { c.deviceId = null; lsSet(LS_LENS, ''); return start(c); }   // saved lens gone: let the browser pick
    if (!c.stream) return fail(c, err);
    // first start: labels are only readable once the camera is allowed; switch to the main lens if we got another one
    if (!c.lensChecked) {
      c.lensChecked = true;
      c.lenses = await backCams();
      if (C !== c || my !== c.startN) return;
      const t0 = c.stream.getVideoTracks()[0], cur = t0 && t0.getSettings ? t0.getSettings().deviceId : '';
      const want = mainCam(c.lenses);
      if (want && cur && want.deviceId !== cur) { c.stream.getTracks().forEach(t => t.stop()); c.stream = null; c.deviceId = want.deviceId; return start(c); }
      if (cur) c.deviceId = cur;
    }
    c.track = c.stream.getVideoTracks()[0];
    c.track.addEventListener('ended', () => { if (C === c && !c.capturing && !c.paused) fail(c, { name: 'NotReadableError' }); });
    c.video.muted = true; c.video.setAttribute('playsinline', ''); c.video.setAttribute('muted', '');
    c.video.srcObject = c.stream;
    try { await c.video.play(); } catch (e) {}
    if (C !== c) return;
    setupTrack(c);
    q('[data-cam="shoot"]').disabled = false;
    clearTimeout(c.timer); c.timer = setTimeout(() => tick(c), 120);
  }

  function setupTrack(c) {
    const t = c.track;
    try { c.caps = t.getCapabilities ? t.getCapabilities() : {}; } catch (e) { c.caps = {}; }
    const torchBtn = q('[data-cam="torch"]'), spacer = q('.cam-spacer');
    const showTorch = ok => { torchBtn.hidden = !ok; spacer.hidden = ok; };
    showTorch(!!c.caps.torch);
    // multi-lens cameras that expose zoom below 1x (0.5x = ultra-wide): start at 1x
    if (c.caps.zoom && c.caps.zoom.min < 1 && c.caps.zoom.max >= 1) { const z = (t.getSettings ? t.getSettings() : {}).zoom; if (!(z >= 1)) t.applyConstraints({ advanced: [{ zoom: 1 }] }).catch(() => {}); }
    const lensBtn = q('[data-cam="lens"]'); if (lensBtn) lensBtn.hidden = !(c.lenses && c.lenses.length > 1);
    if (c.caps.focusMode && c.caps.focusMode.includes('continuous')) t.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    // ImageCapture: the photo size we'll get (so "Move closer" can judge the letters in the photo, not the preview);
    // on some phones the torch capability only shows up after this call
    if (window.ImageCapture) {
      try {
        c.ic = new ImageCapture(t);
        c.ic.getPhotoCapabilities().then(pc => {
          if (C !== c) return; c.photoCaps = pc;
          try { c.caps = t.getCapabilities ? t.getCapabilities() : c.caps; } catch (e) {}
          showTorch(!!c.caps.torch);
        }, () => {});
      } catch (e) { c.ic = null; }
    }
    const s = t.getSettings ? t.getSettings() : {};
    c.stats.track = { width: s.width || c.video.videoWidth, height: s.height || c.video.videoHeight, label: t.label || '', focus: s.focusMode || '' };
  }

  function stopStream(c) {
    clearTimeout(c.timer); c.timer = 0; clearTimeout(c.focusTimer);
    if (c.stream) c.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
    c.stream = null; c.track = null; c.ic = null;
    try { c.video.pause(); c.video.srcObject = null; } catch (e) {}
    c.goodSince = 0; c.goodN = 0; c.prevThumb = null;
  }

  // close the screen; fromPop: the Back button already took our history entry
  function close(fromPop) {
    const c = C; if (!c) return;
    stopStream(c);
    C = null;
    c.o.remove();
    document.documentElement.classList.remove('cam-open');
    if (c.pushed && !fromPop && history.state && history.state.hvacCam) { c.pushed = false; history.back(); }
    if (c.prevFocus && c.prevFocus.focus && document.contains(c.prevFocus)) try { c.prevFocus.focus({ preventScroll: true }); } catch (e) {}
  }

  function fail(c, e) {
    stopStream(c);
    const n = (e && e.name) || '';
    let t, m, retry = false;
    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') {
      t = 'Camera access is off';
      m = 'To scan live, allow the camera for this site in your browser’s settings. For now you can take a photo the usual way — it reads just the same.';
    } else if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError') {
      t = 'No camera found'; m = 'This device has no camera the app can use. Choose a saved photo instead.';
    } else {
      t = 'The camera didn’t start'; m = 'It may be in use by another app. Close that app and try again, or take a photo the usual way.'; retry = true;
    }
    c.stats.error = n || String(e);
    const box = q('.cam-msg');
    box.innerHTML = `<div class="cam-card"><h3 id="cam-msg-t">${t}</h3><p>${m}</p>
      <div class="cam-card-b"><button type="button" class="cam-pri" data-cam="picker">Take photo instead</button>
      ${retry ? '<button type="button" class="cam-sec" data-cam="retry">Try again</button>' : ''}
      <button type="button" class="cam-sec" data-cam="close">Close</button></div></div>`;
    box.hidden = false;
    setStatus(c, t, 'error');
    q('[data-cam="shoot"]').disabled = true;
    box.querySelector('.cam-pri').focus({ preventScroll: true });
  }

  function wire(c) {
    c.o.addEventListener('click', e => {
      const b = e.target.closest('[data-cam]'); if (!b || C !== c) return;
      const a = b.dataset.cam;
      if (a === 'close') close();
      else if (a === 'shoot') capture(c, 'manual');
      else if (a === 'auto') { const on = !autoOn(); lsSet(LS_AUTO, on ? '1' : '0'); b.setAttribute('aria-pressed', on); c.goodSince = 0; c.goodN = 0; ring(c, 0); c.shown = ''; }
      else if (a === 'torch') setTorch(c, !c.torch);
      else if (a === 'lens' && c.lenses && c.lenses.length > 1) {
        const i = c.lenses.findIndex(d => d.deviceId === c.deviceId), next = c.lenses[(i + 1) % c.lenses.length];
        lsSet(LS_LENS, next.deviceId); stopStream(c); c.deviceId = next.deviceId; c.torch = false; start(c);
      }
      else if (a === 'picker') { const f = c.opts.onFallback; close(); if (f) f('picker'); }   // a tap: the file picker may open
      else if (a === 'retry' || a === 'resume') { q('.cam-msg').hidden = true; c.paused = false; start(c); }
    });
    c.video.addEventListener('loadedmetadata', () => placeFrame(c));
    c.onResize = () => { if (C === c) placeFrame(c); };
    addEventListener('resize', c.onResize);
    c.video.parentNode.addEventListener('pointerup', e => { if (e.target.closest('.cam-view') && C === c) focusAt(c, e.clientX, e.clientY); });
    c.onKey = e => { if (C !== c) return; if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'Tab') trapTab(c, e); };
    c.onPop = () => { if (C === c) { c.pushed = false; close(true); } };
    c.onVis = () => {
      if (C !== c) return;
      if (document.visibilityState === 'hidden') { if (!c.capturing) { c.paused = true; stopStream(c); setStatus(c, MSG.paused, 'paused'); } }
      else if (c.paused) { c.paused = false; start(c); }
    };
    c.onHide = () => close();
    c.onHash = () => close();
    c.onNav = e => { if (e.target.closest && e.target.closest('nav button')) close(); };
    addEventListener('keydown', c.onKey, true);
    addEventListener('popstate', c.onPop);
    document.addEventListener('visibilitychange', c.onVis);
    addEventListener('pagehide', c.onHide);
    addEventListener('hashchange', c.onHash);
    document.addEventListener('click', c.onNav, true);
    const un = () => {
      removeEventListener('keydown', c.onKey, true); removeEventListener('popstate', c.onPop); document.removeEventListener('visibilitychange', c.onVis);
      removeEventListener('pagehide', c.onHide); removeEventListener('resize', c.onResize); removeEventListener('hashchange', c.onHash); document.removeEventListener('click', c.onNav, true);
    };
    const mo = new MutationObserver(() => { if (!c.o.isConnected) { mo.disconnect(); un(); } });
    mo.observe(document.body, { childList: true });
  }
  function trapTab(c, e) {
    const f = [...c.o.querySelectorAll('button:not([disabled]):not([hidden])')].filter(b => b.offsetParent !== null);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  }

  function setTorch(c, on) {
    if (!c.track) return;
    c.track.applyConstraints({ advanced: [{ torch: on }] }).then(() => {
      c.torch = on; q('[data-cam="torch"]').setAttribute('aria-pressed', on);
    }, () => { q('[data-cam="torch"]').setAttribute('aria-pressed', 'false'); c.torch = false; });
  }

  // tap to focus, where the camera supports it (Chrome on Android: pointsOfInterest + single-shot focus)
  function focusAt(c, x, y) {
    if (!c.track || c.capturing) return;
    const fm = c.caps.focusMode || [], poi = (navigator.mediaDevices.getSupportedConstraints() || {}).pointsOfInterest;
    if (!poi && !fm.includes('single-shot')) return;
    const m = videoMap(c); if (!m) return;
    const px = Math.min(1, Math.max(0, (x - m.ox) / m.s / m.vw)), py = Math.min(1, Math.max(0, (y - m.oy) / m.s / m.vh));
    const adv = {};
    if (poi) adv.pointsOfInterest = [{ x: px, y: py }];
    if (fm.includes('single-shot')) adv.focusMode = 'single-shot'; else if (fm.includes('continuous')) adv.focusMode = 'continuous';
    c.track.applyConstraints({ advanced: [adv] }).then(() => {
      const f = q('.cam-focus'); if (!f) return;
      f.style.left = x + 'px'; f.style.top = y + 'px'; f.hidden = false; f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
      c.peak *= 0.5; c.lastFocus = performance.now();
      clearTimeout(c.focusTimer);
      c.focusTimer = setTimeout(() => { f.hidden = true; if (c.track && fm.includes('continuous')) c.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {}); }, 2500);
    }, () => {});
  }

  // ---------------------------------------------------------------- checks
  // where the video's pixels sit on screen. The whole camera picture is shown (object-fit: contain), not a cropped
  // one: in portrait a cropped view hides ~40 % of the photo's width, so people would frame the plate smaller in the
  // photo than they need to. The frame guide is placed on the picture, between the top and bottom bars.
  function videoMap(c) {
    const vw = c.video.videoWidth, vh = c.video.videoHeight; if (!vw || !vh) return null;
    const r = c.video.getBoundingClientRect(); const s = Math.min(r.width / vw, r.height / vh);
    return { vw, vh, s, ox: r.left + (r.width - vw * s) / 2, oy: r.top + (r.height - vh * s) / 2 };
  }
  function placeFrame(c) {
    const m = videoMap(c), f = c.frame;
    const top = q('.cam-top'), bot = q('.cam-bottom'); if (!top || !bot) return;
    const land = bot.getBoundingClientRect().top < 40;            // landscape phones: controls on the side
    const yMin = top.getBoundingClientRect().bottom - 8, yMax = land ? innerHeight - 8 : bot.getBoundingClientRect().top + 20;
    const xMax = land ? bot.getBoundingClientRect().left : innerWidth;
    let x0 = 0, y0 = 0, x1 = xMax, y1 = innerHeight;
    if (m) { x0 = Math.max(x0, m.ox); y0 = Math.max(y0, m.oy); x1 = Math.min(x1, m.ox + m.vw * m.s); y1 = Math.min(y1, m.oy + m.vh * m.s); }
    y0 = Math.max(y0, yMin); y1 = Math.min(y1, yMax);
    const aw = (x1 - x0) * 0.92, ah = (y1 - y0) * 0.94;
    let w = Math.min(aw, ah * 4 / 3); w = Math.max(120, w); const h = w * 3 / 4;
    const css = `left:${Math.round((x0 + x1 - w) / 2)}px;top:${Math.round((y0 + y1 - h) / 2)}px;width:${Math.round(w)}px;height:${Math.round(h)}px`;
    if (f.dataset.css !== css) { f.dataset.css = css; f.style.cssText = css; }
  }
  function frameRect(c, m) {
    const f = c.frame.getBoundingClientRect();
    let x0 = (f.left - m.ox) / m.s, y0 = (f.top - m.oy) / m.s, x1 = (f.right - m.ox) / m.s, y1 = (f.bottom - m.oy) / m.s;
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(m.vw, x1); y1 = Math.min(m.vh, y1);
    return { x: x0, y: y0, w: Math.max(8, x1 - x0), h: Math.max(8, y1 - y0) };
  }
  const cv = {};
  function ctxOf(name, w, h) {
    let c = cv[name]; if (!c) { c = cv[name] = document.createElement('canvas'); c.x = c.getContext('2d', { willReadFrequently: true }); }
    if (c.width !== w) c.width = w; if (c.height !== h) c.height = h;
    return c.x;
  }
  function grayOf(id) { const d = id.data, g = new Uint8ClampedArray(id.width * id.height); for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; return g; }

  // sharpness of a gray patch: Laplacian energy over gradient energy (so contrast doesn't matter), plus the raw variance
  function sharpness(g, w, h) {
    let lap = 0, grad = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, v = g[i];
      const L = 4 * v - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      const gx = g[i + 1] - g[i - 1], gy = g[i + w] - g[i - w];
      lap += L * L; grad += gx * gx + gy * gy; n++;
    }
    return { ratio: grad > 0 ? lap / grad : 0, energy: n ? grad / n : 0 };
  }

  // dark, letter-shaped blobs on a lighter background (adaptive threshold + connected parts)
  function letterBlobs(g, w, h) {
    const I = new Uint32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
    const r = Math.max(4, Math.round(Math.min(w, h) / 40)), mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
        const mean = s / ((x1 - x0) * (y1 - y0));
        if (g[y * w + x] < mean - 12) mask[y * w + x] = 1;
      }
    }
    const blobs = [], stack = new Int32Array(w * h);
    for (let s0 = 0; s0 < w * h; s0++) {
      if (mask[s0] !== 1) continue;
      let sp = 0; stack[sp++] = s0; mask[s0] = 2;
      let x0 = w, y0 = h, x1 = 0, y1 = 0, a = 0;
      while (sp) {
        const i = stack[--sp], x = i % w, y = (i - x) / w; a++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[i - 1] === 1) { mask[i - 1] = 2; stack[sp++] = i - 1; }
        if (x < w - 1 && mask[i + 1] === 1) { mask[i + 1] = 2; stack[sp++] = i + 1; }
        if (y > 0 && mask[i - w] === 1) { mask[i - w] = 2; stack[sp++] = i - w; }
        if (y < h - 1 && mask[i + w] === 1) { mask[i + w] = 2; stack[sp++] = i + w; }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1, fill = a / (bw * bh);
      if (bh >= 4 && bh <= h * 0.45 && bw <= bh * 2.2 && bw * 8 >= bh && fill > 0.12 && fill < 0.95) blobs.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: bw, h: bh });
    }
    return blobs;
  }
  const median = a => { if (!a.length) return 0; const s = a.slice().sort((p, q2) => p - q2); return s[s.length >> 1]; };

  // how level the text is: the direction from each letter to its nearest neighbour of about the same height
  function textAngle(blobs) {
    if (blobs.length < 8 || blobs.length > 600) return null;
    const angs = [];
    for (const b of blobs) {
      let best = null, bd = Infinity;
      for (const o of blobs) {
        if (o === b || o.x <= b.x) continue;
        const rh = o.h / b.h; if (rh < 0.7 || rh > 1.4) continue;
        const dx = o.x - b.x, dy = o.y - b.y, d = dx * dx + dy * dy;
        if (d < bd && d < (2.5 * b.h) ** 2) { bd = d; best = o; }
      }
      if (best) { const a = Math.atan2(best.y - b.y, best.x - b.x) * 180 / Math.PI; if (Math.abs(a) < 60) angs.push(a); }
    }
    return angs.length >= 6 ? median(angs) : null;
  }

  function tick(c) {
    if (C !== c || !c.stream) return;
    // slow phone: check less often so the live view stays smooth (a check takes ~10 ms on a desktop)
    c.timer = setTimeout(() => tick(c), Math.max(TICK, Math.min(600, (c.stats.ms || 0) * 5)));
    if (c.capturing) return;
    placeFrame(c);
    const m = videoMap(c); if (!m || c.video.readyState < 2) return;
    const t0 = performance.now();
    const fr = frameRect(c, m);
    // 1) the frame's contents, scaled to ≤ 400 px wide
    const aw = Math.round(Math.min(400, fr.w)), ah = Math.max(8, Math.round(aw * fr.h / fr.w)), k = fr.w / aw;
    const ax = ctxOf('a', aw, ah); ax.drawImage(c.video, fr.x, fr.y, fr.w, fr.h, 0, 0, aw, ah);
    const g = grayOf(ax.getImageData(0, 0, aw, ah));
    let sum = 0; const hist = new Uint32Array(256); for (let i = 0; i < g.length; i++) { sum += g[i]; hist[g[i]]++; }
    const mean = sum / g.length; let acc = 0, p95 = 255; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= g.length * 0.95) { p95 = v; break; } }
    // glare: clipped-white pixels, and the cells of a 6×4 grid where they bunch up
    const GX = 6, GY = 4, cells = new Uint32Array(GX * GY); let clip = 0;
    for (let y = 0; y < ah; y++) for (let x = 0; x < aw; x++) if (g[y * aw + x] >= 250) { clip++; cells[Math.min(GY - 1, (y * GY / ah) | 0) * GX + Math.min(GX - 1, (x * GX / aw) | 0)]++; }
    const clipShare = clip / g.length, cellN = (aw / GX) * (ah / GY);
    // steadiness: change from the last check on a 40-px-wide copy
    const tw = 40, th = Math.max(4, Math.round(40 * ah / aw)), tx = ctxOf('t', tw, th); tx.drawImage(cv.a, 0, 0, tw, th);
    const thumb = grayOf(tx.getImageData(0, 0, tw, th));
    let motion = 0; if (c.prevThumb && c.prevThumb.length === thumb.length) { for (let i = 0; i < thumb.length; i++) motion += Math.abs(thumb[i] - c.prevThumb[i]); motion /= thumb.length; } else motion = 99;
    c.prevThumb = thumb;
    // letters
    const blobs = letterBlobs(g, aw, ah);
    const hs = blobs.map(b => b.h), medH = median(hs);
    const photoScale = photoScaleOf(c, m);
    const letterPx = medH * k * photoScale;
    const angle = textAngle(blobs);
    // Glare that matters is a washed-out patch where the letters should be: a cell of the grid that is mostly clipped
    // white, has (almost) no letters, and sits in or next to the text. A plate that is just bright all over, with its
    // letters still dark, is not glare.
    const lettersIn = new Uint16Array(GX * GY); let tx0 = GX, ty0 = GY, tx1 = -1, ty1 = -1;
    for (const b of blobs) {
      const gx = Math.min(GX - 1, (b.x * GX / aw) | 0), gy = Math.min(GY - 1, (b.y * GY / ah) | 0); lettersIn[gy * GX + gx]++;
      if (gx < tx0) tx0 = gx; if (gx > tx1) tx1 = gx; if (gy < ty0) ty0 = gy; if (gy > ty1) ty1 = gy;
    }
    const glareCells = [];
    for (let i = 0; i < cells.length; i++) {
      const gx = i % GX, gy = (i / GX) | 0, nearText = tx1 < 0 || (gx >= tx0 - 1 && gx <= tx1 + 1 && gy >= ty0 - 1 && gy <= ty1 + 1);
      if (cells[i] > cellN * 0.3 && lettersIn[i] < 2 && nearText) glareCells.push(i);
    }
    const glare = glareCells.length > 0 && clipShare > 0.01 || (clipShare > 0.5 && blobs.length < 10);
    // 2) sharpness on a 1:1 patch of the video where the letters are
    let cx = fr.x + fr.w / 2, cy = fr.y + fr.h / 2;
    if (blobs.length >= 6) { cx = fr.x + median(blobs.map(b => b.x)) * k; cy = fr.y + median(blobs.map(b => b.y)) * k; }
    const pw = Math.round(Math.min(320, fr.w)), ph = Math.round(Math.min(200, fr.h));
    const px0 = Math.max(0, Math.min(m.vw - pw, cx - pw / 2)), py0 = Math.max(0, Math.min(m.vh - ph, cy - ph / 2));
    const pxx = ctxOf('p', pw, ph); pxx.drawImage(c.video, px0, py0, pw, ph, 0, 0, pw, ph);
    const sh = sharpness(grayOf(pxx.getImageData(0, 0, pw, ph)), pw, ph);
    // sharpness is judged against the best seen lately; a big change of view (moved, or the letters changed size)
    // starts that over
    if (motion > 9 || (c.letterPx && letterPx && Math.abs(letterPx - c.letterPx) > 0.3 * c.letterPx)) c.peak = 0;
    c.peak = Math.max(sh.ratio, c.peak * 0.93);
    const sharp = sh.ratio >= 0.6 * c.peak && sh.ratio > 0.12 && sh.energy > 20;

    // one status, most important first
    let key;
    if (mean < 45 && p95 < 90) key = 'dark';
    else if (motion > 9) key = 'move';
    else if (glare) key = 'glare';
    else if (blobs.length < 10) key = blobs.filter(b => b.h > ah * 0.12).length >= 3 ? 'back' : (mean < 70 ? 'dark' : 'none');
    else if (letterPx < MIN_LETTER) key = 'closer';
    else if (!sharp) key = 'blur';
    else if (angle !== null && Math.abs(angle) > 20) key = 'level';
    else key = 'good';
    if (key === 'none' && c.ticks > 4 && blobs.length >= 3) key = 'closer';

    c.ticks++;
    c.stats = Object.assign(c.stats, { mean: +mean.toFixed(1), p95, clipShare: +clipShare.toFixed(4), glareCells, motion: +motion.toFixed(2), blobs: blobs.length,
      letterPx: Math.round(letterPx), sharp: +sh.ratio.toFixed(3), peak: +c.peak.toFixed(3), energy: Math.round(sh.energy), angle: angle === null ? null : +angle.toFixed(1),
      key, ms: Math.round(performance.now() - t0), video: [m.vw, m.vh], ticks: c.ticks });
    c.letterPx = letterPx;
    showGlare(c, key === 'glare' ? glareCells : [], GX, GY);

    // a new status must hold for two checks before it shows (no flicker)
    if (key === c.raw) c.same++; else { c.raw = key; c.same = 1; }
    if (key === 'good') { c.goodN++; if (!c.goodSince) c.goodSince = performance.now(); } else { c.goodN = 0; c.goodSince = 0; }
    if (c.same >= 2 || !c.shown || key === 'good') {
      const msg = key === 'dark' && !(c.caps && c.caps.torch) ? MSG.darkNoTorch : key === 'good' && !autoOn() ? MSG.goodManual : MSG[key];
      setStatus(c, msg, key);
    }
    const held = c.goodSince ? performance.now() - c.goodSince : 0;
    ring(c, autoOn() && key === 'good' ? Math.min(1, held / GOOD_MS) : 0);
    if (autoOn() && key === 'good' && held >= GOOD_MS && c.goodN >= 4) capture(c, 'auto');
  }

  // video pixels → saved-photo pixels (takePhoto often gives a bigger picture than the live view)
  function photoScaleOf(c, m) {
    const pc = c.photoCaps; if (!pc || !pc.imageWidth || !pc.imageWidth.max) return 1;
    const big = Math.max(pc.imageWidth.max, (pc.imageHeight && pc.imageHeight.max) || 0);
    return Math.max(1, big / Math.max(m.vw, m.vh));
  }

  function setStatus(c, msg, key) {
    const s = q('.cam-status'); if (!s) return;
    if (c.shown !== msg) { s.textContent = msg; c.shown = msg; }
    c.o.dataset.state = key;
  }
  function ring(c, f) { const r = q('.cam-ring'); if (r) { r.style.strokeDashoffset = String(100 - f * 100); r.style.opacity = f > 0 ? '1' : '0'; } }
  function showGlare(c, cellsOn, GX, GY) {
    const gl = q('.cam-glare'); if (!gl) return;
    const sig = cellsOn.join(','); if (gl.dataset.sig === sig) return; gl.dataset.sig = sig;
    gl.innerHTML = cellsOn.map(i => `<b style="left:${(i % GX) * 100 / GX}%;top:${Math.floor(i / GX) * 100 / GY}%;width:${100 / GX}%;height:${100 / GY}%"></b>`).join('');
  }

  // ---------------------------------------------------------------- capture
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const nextFrame = v => new Promise(r => { if (v.requestVideoFrameCallback) { let done = false; v.requestVideoFrameCallback(() => { if (!done) { done = true; r(); } }); setTimeout(() => { if (!done) { done = true; r(); } }, 150); } else setTimeout(r, 70); });
  function withTimeout(p, ms) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]); }

  // the sharpest of n video frames, at the camera's actual resolution
  async function burst(c, n) {
    const v = c.video, vw = v.videoWidth, vh = v.videoHeight, m = videoMap(c); if (!vw || !m) return null;
    const fr = frameRect(c, m), pw = Math.round(Math.min(320, fr.w)), ph = Math.round(Math.min(200, fr.h));
    const px0 = fr.x + (fr.w - pw) / 2, py0 = fr.y + (fr.h - ph) / 2;
    let best = null, bestS = -1;
    const full = document.createElement('canvas'); full.width = vw; full.height = vh;
    const fx = full.getContext('2d');
    for (let i = 0; i < n; i++) {
      if (i) await nextFrame(v);
      const pxx = ctxOf('p', pw, ph); pxx.drawImage(v, px0, py0, pw, ph, 0, 0, pw, ph);
      const s = sharpness(grayOf(pxx.getImageData(0, 0, pw, ph)), pw, ph).ratio;
      if (s > bestS) { bestS = s; fx.drawImage(v, 0, 0, vw, vh); best = full; }
    }
    return best && { canvas: best, sharp: bestS, w: vw, h: vh };
  }

  async function takePhoto(c) {
    if (!c.ic || !c.track || c.track.readyState !== 'live') return null;
    const set = {};
    const pc = c.photoCaps || await withTimeout(c.ic.getPhotoCapabilities(), 2000).catch(() => null);
    if (pc && pc.imageWidth && pc.imageWidth.max) { set.imageWidth = pc.imageWidth.max; if (pc.imageHeight && pc.imageHeight.max) set.imageHeight = pc.imageHeight.max; }
    // no flash: it puts a glare spot on shiny plates. (With the light on, leave the setting alone so it stays on.)
    if (!c.torch && pc && pc.fillLightMode && pc.fillLightMode.includes('off')) set.fillLightMode = 'off';
    try { return await withTimeout(c.ic.takePhoto(set), 8000); }
    catch (e) { return await withTimeout(c.ic.takePhoto(), 8000); }
  }

  // takePhoto can come back turned differently from the live view on some phones: compare a small copy of each turn
  // with the live frame and keep the one that matches
  function turnFor(bmp, ref) {
    const vw = ref.width, vh = ref.height, tw = 48, th = Math.max(8, Math.round(48 * vh / vw));
    const rx = ctxOf('r1', tw, th); rx.drawImage(ref, 0, 0, tw, th); const R = grayOf(rx.getImageData(0, 0, tw, th));
    const same = (bmp.width >= bmp.height) === (vw >= vh), cands = same ? [0, 180] : [90, 270];
    const score = rot => {
      const x = ctxOf('r2', tw, th); x.save(); x.clearRect(0, 0, tw, th); x.translate(tw / 2, th / 2); x.rotate(rot * Math.PI / 180);
      // centre crop of the photo with the live view's shape (after turning)
      const bw = rot % 180 ? bmp.height : bmp.width, bh = rot % 180 ? bmp.width : bmp.height;
      const a = vw / vh; let cw = bw, ch = bw / a; if (ch > bh) { ch = bh; cw = bh * a; }
      const sw = rot % 180 ? ch : cw, sh = rot % 180 ? cw : ch, dw = rot % 180 ? th : tw, dh = rot % 180 ? tw : th;
      x.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, -dw / 2, -dh / 2, dw, dh); x.restore();
      const P = grayOf(x.getImageData(0, 0, tw, th));
      let mr = 0, mp = 0; for (let i = 0; i < R.length; i++) { mr += R[i]; mp += P[i]; } mr /= R.length; mp /= R.length;
      let d = 0; for (let i = 0; i < R.length; i++) d += Math.abs((R[i] - mr) - (P[i] - mp)); return d / R.length;
    };
    const s = cands.map(score);
    if (same) return s[1] < s[0] * 0.7 ? 180 : 0;
    return s[0] <= s[1] ? 90 : 270;
  }
  const toBlob = (cnv, q2) => new Promise(r => cnv.toBlob(r, 'image/jpeg', q2));

  async function capture(c, how) {
    if (c.capturing || !c.stream || C !== c) return;
    c.capturing = true;
    setStatus(c, MSG.taking, 'taking'); ring(c, 1);
    q('[data-cam="shoot"]').disabled = true;
    const fl = q('.cam-flash'); fl.classList.remove('on'); void fl.offsetWidth; fl.classList.add('on');
    const info = { how, auto: how === 'auto', checks: Object.assign({}, c.stats), torch: c.torch, time: new Date().toISOString() };
    delete info.checks.glareCells;
    let file = null;
    try {
      const vw = c.video.videoWidth, vh = c.video.videoHeight;
      let blob = null, bmp = null, ref = null;
      if (c.ic) {
        // a small copy of the live view, to check which way the photo comes back
        const tw = 480, th = Math.round(480 * vh / vw); ref = document.createElement('canvas'); ref.width = tw; ref.height = th;
        ref.getContext('2d').drawImage(c.video, 0, 0, tw, th);
        try { blob = await takePhoto(c); } catch (e) { info.takePhotoError = String(e && (e.name || e.message) || e).slice(0, 60); }
        if (blob && blob.size > 1000) bmp = await createImageBitmap(blob).catch(() => null);
      }
      if (bmp && bmp.width * bmp.height >= vw * vh * 0.9) {
        const rot = turnFor(bmp, ref);
        info.source = 'takePhoto'; info.w = rot % 180 ? bmp.height : bmp.width; info.h = rot % 180 ? bmp.width : bmp.height; info.turned = rot;
        if (rot) {
          const o = document.createElement('canvas'); o.width = info.w; o.height = info.h;
          const x = o.getContext('2d'); x.translate(o.width / 2, o.height / 2); x.rotate(rot * Math.PI / 180); x.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
          blob = await toBlob(o, 0.95); o.width = o.height = 0;
        }
        bmp.close && bmp.close();
      } else {
        // no ImageCapture (iPhone Safari, Firefox), or takePhoto failed or gave a smaller picture than the live view
        if (bmp) { if (bmp.close) bmp.close(); info.takePhotoSmall = [bmp.width, bmp.height]; }
        const fr = await burst(c, 3);
        if (!fr) throw new Error('no frame');
        blob = await toBlob(fr.canvas, 0.95);
        info.source = 'video'; info.w = fr.w; info.h = fr.h; info.sharp = +fr.sharp.toFixed(3);
        fr.canvas.width = fr.canvas.height = 0;
      }
      if (!blob) throw new Error('encode');
      const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
      file = new File([blob], 'plate-' + ts + '.jpg', { type: 'image/jpeg', lastModified: Date.now() });
      info.bytes = file.size;
    } catch (e) {
      c.capturing = false; c.goodSince = 0; c.goodN = 0;   // no instant auto-retry
      if (C !== c) return;
      q('[data-cam="shoot"]').disabled = false;
      setStatus(c, 'Couldn’t take the photo — try again', 'error'); ring(c, 0);
      return;
    }
    if (C !== c) return;           // closed while the photo was being taken: drop it
    const cb = c.opts.onPhoto;
    close();                       // stops every track before the read starts
    if (cb) cb(file, info);
  }

  window.HVACCamera = {
    open, close: () => close(), isOpen: () => !!C, supported,
    state: () => C ? { open: true, status: C.shown, key: C.o.dataset.state, stats: Object.assign({}, C.stats), live: !!(C.stream && C.stream.getTracks().some(t => t.readyState === 'live')), torch: C.torch, auto: autoOn(), capturing: C.capturing } : { open: false }
  };
})();
