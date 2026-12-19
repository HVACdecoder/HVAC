/*
 * pdfview.js — full-screen in-app PDF viewer for the HVAC app.
 *
 * Usage:
 *   <script src="pdfview.js"></script>
 *   PDFView.open(blobOrArrayBuffer, { title: 'Goodman DM96VC Service Manual', page: 1, search: 'E200' })
 *     -> Promise that resolves once the document has loaded (rejects on load error;
 *        the overlay then shows the error until closed).
 *   PDFView.close()   -> closes the viewer (same as the × button / Escape / back)
 *   PDFView.isOpen()  -> boolean
 *
 * pdf.js (Mozilla, Apache-2.0) is lazy-loaded from ./pdfjs/pdf.min.mjs on first open.
 * No network access is needed beyond those same-origin files, so it works offline
 * once the service worker has cached ./pdfview.js, ./pdfjs/pdf.min.mjs and
 * ./pdfjs/pdf.worker.min.mjs.
 *
 * CMaps and standard-font data files are intentionally not shipped: PDFs with
 * non-embedded standard fonts fall back to system fonts (useSystemFonts), and
 * CJK PDFs that need CMaps may show missing text.
 */
(function () {
  'use strict';

  var LIB_URL = new URL('pdfjs/pdf.min.mjs', location.href).href;
  var WORKER_URL = new URL('pdfjs/pdf.worker.min.mjs', location.href).href;

  var MIN_ZOOM = 0.5;
  var MAX_ZOOM = 4;
  var MAX_CANVAS_PIXELS = 12e6;   // stay under mobile canvas limits
  var MAX_RENDERED_PAGES = 10;    // canvases kept in memory at once
  var MAX_CONCURRENT_RENDERS = 2;

  var libPromise = null;
  function loadLib() {
    if (!libPromise) {
      libPromise = import(LIB_URL).then(function (lib) {
        lib.GlobalWorkerOptions.workerSrc = WORKER_URL;
        return lib;
      }).catch(function (err) {
        libPromise = null; // allow retry
        throw err;
      });
    }
    return libPromise;
  }

  /* ------------------------------------------------------------------ CSS */

  var CSS = [
    '.pv-root{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;',
    '  background:var(--card,#f4f5f8);color:var(--ink,#111);font:15px/1.4 system-ui,sans-serif;',
    '  --pv-line:var(--line,#d6d9e0);--pv-blue:var(--blue2,var(--blue,#1546b8));--pv-red:var(--red,#d7262e);',
    '  --pv-bar:var(--bg,#fff);-webkit-tap-highlight-color:transparent}',
    '@media (prefers-color-scheme:dark){.pv-root:not([data-light]){background:var(--card,#171a20);color:var(--ink,#eef0f4)}}',
    '.pv-bar{display:flex;align-items:center;gap:4px;padding:4px 6px;background:var(--pv-bar);',
    '  border-bottom:1px solid var(--pv-line);flex:none}',
    '.pv-btn{min-width:44px;min-height:44px;border:0;background:none;color:inherit;font:inherit;',
    '  font-size:20px;font-weight:700;border-radius:10px;cursor:pointer;display:inline-flex;',
    '  align-items:center;justify-content:center;padding:0 6px;flex:none}',
    '.pv-btn:active{background:var(--pv-line)}',
    '.pv-btn:disabled{opacity:.35}',
    '.pv-title{flex:1;min-width:0;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.pv-pageind{min-height:44px;min-width:64px;border:1px solid var(--pv-line);border-radius:10px;background:none;',
    '  color:inherit;font:inherit;font-weight:600;font-variant-numeric:tabular-nums;padding:0 8px;flex:none}',
    '.pv-pageinput{width:70px;min-height:44px;box-sizing:border-box;border:2px solid var(--pv-blue);border-radius:10px;',
    '  background:var(--pv-bar);color:inherit;font:inherit;text-align:center;flex:none}',
    '.pv-search{flex:1;min-width:0;min-height:44px;box-sizing:border-box;border:1px solid var(--pv-line);',
    '  border-radius:10px;padding:0 12px;background:var(--card,transparent);color:inherit;font:inherit;font-size:16px}',
    '.pv-status{font-size:13px;white-space:nowrap;opacity:.8;font-variant-numeric:tabular-nums;max-width:40%;',
    '  overflow:hidden;text-overflow:ellipsis}',
    '.pv-scroll{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;touch-action:pan-x pan-y;',
    '  overscroll-behavior:contain;position:relative}',
    '.pv-pages{padding:8px;box-sizing:border-box;transform-origin:0 0}',
    '.pv-page{position:relative;margin:0 auto 10px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25)}',
    '.pv-page canvas{position:absolute;inset:0;width:100%;height:100%;display:block}',
    '.pv-page .pv-num{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#999;font-size:14px}',
    '.pv-page.pv-hit{outline:3px solid var(--pv-red);outline-offset:2px}',
    '.pv-hl{position:absolute;background:rgba(255,213,0,.45);mix-blend-mode:multiply;border-radius:2px;pointer-events:none}',
    '.pv-hl.pv-cur{background:rgba(255,120,0,.55);outline:2px solid var(--pv-red)}',
    '.pv-zoom{position:absolute;right:12px;bottom:16px;display:flex;flex-direction:column;gap:8px;z-index:2}',
    '.pv-zoom .pv-btn{background:var(--pv-bar);border:1px solid var(--pv-line);border-radius:50%;width:48px;height:48px;',
    '  box-shadow:0 2px 6px rgba(0,0,0,.25);font-size:24px}',
    '.pv-msg{padding:32px 20px;text-align:center}',
    '.pv-msg.pv-err{color:var(--pv-red);font-weight:700}',
    '.pv-body{flex:1;position:relative;display:flex;flex-direction:column;min-height:0}'
  ].join('\n');

  function injectCss() {
    if (document.getElementById('pv-style')) return;
    var s = document.createElement('style');
    s.id = 'pv-style';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function el(tag, cls, attrs) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (attrs) for (var k in attrs) {
      if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    return e;
  }

  /* --------------------------------------------------------- viewer state */

  var V = null; // the one open viewer, or null

  function isOpen() { return !!V; }

  function toUint8(src) {
    if (src instanceof Blob) return src.arrayBuffer().then(function (b) { return new Uint8Array(b); });
    // Copy so pdf.js transferring the buffer to its worker doesn't detach the caller's buffer.
    if (src instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(src.slice(0)));
    if (ArrayBuffer.isView(src)) return Promise.resolve(new Uint8Array(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength)));
    return Promise.reject(new Error('PDFView.open expects a Blob or ArrayBuffer'));
  }

  function open(src, opts) {
    opts = opts || {};
    injectCss();
    if (V) teardown(); // replace the current document, keep our history entry
    var hadHistory = !!(history.state && history.state.pdfview);

    var v = V = {
      title: opts.title || 'Manual',
      doc: null, lib: null, pages: [], zoom: 1, fitWidth: 0,
      cur: 1, rendering: 0, queue: [], renderedOrder: [],
      search: null, matches: [], matchIdx: -1,
      closed: false, listeners: [], pushed: hadHistory
    };
    buildDom(v);

    if (!v.pushed) {
      try { history.pushState({ pdfview: 1 }, ''); v.pushed = true; } catch (e) { v.pushed = false; }
    }

    v.ready = Promise.all([loadLib(), toUint8(src)]).then(function (r) {
      if (v.closed) throw new Error('closed');
      v.lib = r[0];
      v.task = v.lib.getDocument({
        data: r[1],
        isEvalSupported: false,
        useSystemFonts: true,
        disableFontFace: false,
        cMapUrl: undefined,
        standardFontDataUrl: undefined,
        enableXfa: false
      });
      v.task.onPassword = function () {
        v.task.destroy();
        showMessage(v, 'This PDF is password-protected and can\'t be opened here.', true);
      };
      return v.task.promise;
    }).then(function (doc) {
      if (v.closed) { doc.destroy(); throw new Error('closed'); }
      v.doc = doc;
      return doc.getPage(1);
    }).then(function (p1) {
      if (v.closed) throw new Error('closed');
      var vp = p1.getViewport({ scale: 1 });
      v.defaultRatio = vp.height / vp.width;
      setupPages(v);
      v.pages[0].page = p1;
      v.pages[0].ratio = v.defaultRatio;
      layout(v);
      if (opts.page && opts.page > 1) goToPage(v, opts.page);
      updateIndicator(v);
      if (opts.search) { v.searchInput.value = opts.search; runSearch(v, opts.search); }
      return { numPages: v.doc.numPages };
    }).catch(function (err) {
      if (v.closed || (err && err.message === 'closed')) return;
      console.warn('PDFView: failed to open PDF', err);
      showMessage(v, 'Couldn\'t open this PDF' + (err && err.name === 'InvalidPDFException' ? ' (file is damaged or not a PDF).' : '.'), true);
      throw err;
    });
    return v.ready;
  }

  /* ------------------------------------------------------------------ DOM */

  function buildDom(v) {
    var root = v.root = el('div', 'pv-root', { role: 'dialog', 'aria-modal': 'true', 'aria-label': v.title });
    if (document.documentElement.getAttribute('data-theme') === 'light') root.setAttribute('data-light', '');

    // Row 1: close, title, page indicator
    var bar1 = el('div', 'pv-bar');
    var closeBtn = el('button', 'pv-btn', { type: 'button', 'aria-label': 'Close manual', text: '\u2715' });
    var title = el('div', 'pv-title', { text: v.title, title: v.title });
    var pageInd = v.pageInd = el('button', 'pv-pageind', { type: 'button', 'aria-label': 'Go to page', text: '\u2013 / \u2013' });
    bar1.append(closeBtn, title, pageInd);

    // Row 2: search
    var bar2 = el('div', 'pv-bar');
    var form = el('form', '', { role: 'search', style: 'display:contents' });
    var search = v.searchInput = el('input', 'pv-search', {
      type: 'search', placeholder: 'Search this manual (e.g. E200)', enterkeyhint: 'search',
      'aria-label': 'Search text in manual', autocomplete: 'off', spellcheck: 'false'
    });
    var status = v.statusEl = el('span', 'pv-status', { 'aria-live': 'polite' });
    var prev = v.prevBtn = el('button', 'pv-btn', { type: 'button', 'aria-label': 'Previous match', text: '\u2191', disabled: '' });
    var next = v.nextBtn = el('button', 'pv-btn', { type: 'button', 'aria-label': 'Next match', text: '\u2193', disabled: '' });
    form.append(search);
    bar2.append(form, status, prev, next);

    var body = el('div', 'pv-body');
    var scroll = v.scroller = el('div', 'pv-scroll');
    var pagesEl = v.pagesEl = el('div', 'pv-pages');
    pagesEl.appendChild(el('div', 'pv-msg', { text: 'Opening\u2026' }));
    scroll.appendChild(pagesEl);
    var zoom = el('div', 'pv-zoom');
    var zIn = el('button', 'pv-btn', { type: 'button', 'aria-label': 'Zoom in', text: '+' });
    var zOut = el('button', 'pv-btn', { type: 'button', 'aria-label': 'Zoom out', text: '\u2212' });
    zoom.append(zIn, zOut);
    body.append(scroll, zoom);

    root.append(bar1, bar2, body);
    document.body.appendChild(root);
    v.prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function on(target, type, fn, o) { target.addEventListener(type, fn, o); v.listeners.push([target, type, fn, o]); }

    on(closeBtn, 'click', function () { close(); });
    on(pageInd, 'click', function () { startPageInput(v); });
    on(form, 'submit', function (e) {
      e.preventDefault();
      var q = search.value.trim();
      if (v.search && v.search.query === q && v.matches.length) stepMatch(v, 1);
      else runSearch(v, q);
    });
    on(search, 'input', function () { if (!search.value.trim()) clearSearch(v); });
    on(prev, 'click', function () { stepMatch(v, -1); });
    on(next, 'click', function () { stepMatch(v, 1); });
    on(zIn, 'click', function () { setZoom(v, v.zoom * 1.25); });
    on(zOut, 'click', function () { setZoom(v, v.zoom / 1.25); });
    on(scroll, 'scroll', function () { scheduleIndicator(v); }, { passive: true });
    on(window, 'resize', function () {
      clearTimeout(v.resizeT);
      v.resizeT = setTimeout(function () { if (v.doc) relayoutKeepingPosition(v); }, 150);
    });
    on(window, 'keydown', function (e) {
      if (e.key === 'Escape') {
        if (v.pageInput) return; // the page input handles its own Escape
        e.preventDefault();
        close();
      } else if (e.key === 'F3' || ((e.ctrlKey || e.metaKey) && e.key === 'f')) {
        e.preventDefault(); search.focus(); search.select();
      }
    });
    on(window, 'popstate', function () {
      // Android back button / browser back: close without touching history again.
      if (V === v) { v.pushed = false; teardown(); }
    });
    setupPinch(v, on);
    closeBtn.focus({ preventScroll: true });
  }

  function showMessage(v, text, isErr) {
    v.pagesEl.textContent = '';
    v.pagesEl.appendChild(el('div', 'pv-msg' + (isErr ? ' pv-err' : ''), { text: text }));
  }

  /* --------------------------------------------------------------- pages */

  function setupPages(v) {
    v.pagesEl.textContent = '';
    var n = v.doc.numPages;
    var frag = document.createDocumentFragment();
    for (var i = 1; i <= n; i++) {
      var wrap = el('div', 'pv-page', { 'data-page': i, 'aria-label': 'Page ' + i, role: 'img' });
      wrap.appendChild(el('span', 'pv-num', { text: String(i) }));
      frag.appendChild(wrap);
      v.pages.push({ n: i, wrap: wrap, page: null, ratio: 0, canvas: null, scale: 0, task: null, text: null, visible: false });
    }
    v.pagesEl.appendChild(frag);

    v.observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var p = v.pages[+en.target.getAttribute('data-page') - 1];
        p.visible = en.isIntersecting;
        if (p.visible) requestRender(v, p);
      });
    }, { root: v.scroller, rootMargin: '100% 50% 100% 50%' });
    v.pages.forEach(function (p) { v.observer.observe(p.wrap); });
  }

  function pageCssWidth(v) { return Math.round(v.fitWidth * v.zoom); }

  function layout(v) {
    v.fitWidth = Math.max(100, v.scroller.clientWidth - 16);
    var w = pageCssWidth(v);
    v.pagesEl.style.width = (w + 16) + 'px';
    v.pagesEl.style.minWidth = '100%';
    v.pages.forEach(function (p) {
      p.wrap.style.width = w + 'px';
      p.wrap.style.height = Math.round(w * (p.ratio || v.defaultRatio)) + 'px';
    });
  }

  // Remember which page + fraction is at the top of the view, re-layout, then restore it.
  function relayoutKeepingPosition(v, fn) {
    var sc = v.scroller;
    var idx = pageAt(v, sc.scrollTop + 1);
    var wrap = v.pages[idx].wrap;
    var frac = (sc.scrollTop - wrap.offsetTop) / Math.max(1, wrap.offsetHeight);
    var xfrac = sc.scrollWidth > sc.clientWidth ? (sc.scrollLeft + sc.clientWidth / 2) / sc.scrollWidth : 0.5;
    if (fn) fn();
    layout(v);
    sc.scrollTop = wrap.offsetTop + frac * wrap.offsetHeight;
    sc.scrollLeft = xfrac * sc.scrollWidth - sc.clientWidth / 2;
    // Re-render everything currently visible at the new scale; drop the rest.
    v.pages.forEach(function (p) {
      if (p.canvas && Math.abs(p.scale - targetScale(v, p)) > 0.01) {
        if (p.visible) requestRender(v, p); else releasePage(v, p);
      }
    });
    scheduleIndicator(v);
  }

  function setZoom(v, z) {
    z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    if (!v.doc || Math.abs(z - v.zoom) < 0.001) return;
    relayoutKeepingPosition(v, function () { v.zoom = z; });
  }

  function targetScale(v, p) {
    // device pixels per PDF unit
    var vpW = p.baseWidth || 612;
    var dpr = window.devicePixelRatio || 1;
    var s = pageCssWidth(v) / vpW * dpr;
    var h = vpW * (p.ratio || v.defaultRatio);
    var px = vpW * s * h * s;
    if (px > MAX_CANVAS_PIXELS) s *= Math.sqrt(MAX_CANVAS_PIXELS / px);
    return s;
  }

  function requestRender(v, p) {
    if (p.task || v.queue.indexOf(p) >= 0) return;
    if (p.canvas && p.page && Math.abs(p.scale - targetScale(v, p)) < 0.01) return;
    v.queue.push(p);
    pump(v);
  }

  function pump(v) {
    while (!v.closed && v.rendering < MAX_CONCURRENT_RENDERS && v.queue.length) {
      // Prefer the queued page nearest the current page.
      v.queue.sort(function (a, b) { return Math.abs(a.n - v.cur) - Math.abs(b.n - v.cur); });
      var p = v.queue.shift();
      if (!p.visible) continue;
      v.rendering++;
      renderPage(v, p).catch(function (err) {
        if (err && err.name !== 'RenderingCancelledException' && !v.closed) console.warn('PDFView render error', err);
      }).then(function () {
        v.rendering--;
        pump(v);
      });
    }
  }

  function renderPage(v, p) {
    var getPage = p.page ? Promise.resolve(p.page) : v.doc.getPage(p.n);
    return getPage.then(function (page) {
      if (v.closed) return;
      p.page = page;
      var vp1 = page.getViewport({ scale: 1 });
      p.baseWidth = vp1.width;
      var ratio = vp1.height / vp1.width;
      if (Math.abs(ratio - (p.ratio || v.defaultRatio)) > 0.001 || !p.ratio) {
        var before = p.wrap.offsetHeight;
        p.ratio = ratio;
        p.wrap.style.height = Math.round(pageCssWidth(v) * ratio) + 'px';
        // keep the view steady if a page above the viewport changed height
        if (p.wrap.offsetTop < v.scroller.scrollTop) v.scroller.scrollTop += p.wrap.offsetHeight - before;
      }
      var scale = targetScale(v, p);
      var vp = page.getViewport({ scale: scale });
      var canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      var ctx = canvas.getContext('2d', { alpha: false });
      p.task = page.render({ canvasContext: ctx, viewport: vp });
      return p.task.promise.then(function () {
        p.task = null;
        if (v.closed) return;
        if (p.canvas) freeCanvas(p.canvas);
        p.canvas = canvas;
        p.scale = scale;
        p.wrap.insertBefore(canvas, p.wrap.firstChild);
        var num = p.wrap.querySelector('.pv-num');
        if (num) num.remove();
        touchRendered(v, p);
        drawHighlights(v, p);
      }, function (err) {
        p.task = null;
        freeCanvas(canvas);
        throw err;
      });
    });
  }

  function freeCanvas(c) {
    c.width = 0; c.height = 0; // release GPU/bitmap memory promptly
    if (c.parentNode) c.parentNode.removeChild(c);
  }

  function touchRendered(v, p) {
    var o = v.renderedOrder;
    var i = o.indexOf(p);
    if (i >= 0) o.splice(i, 1);
    o.push(p);
    while (o.length > MAX_RENDERED_PAGES) {
      // drop the rendered page farthest from the current one that isn't visible
      var far = null, d = -1;
      o.forEach(function (q) { var dd = Math.abs(q.n - v.cur); if (!q.visible && dd > d) { d = dd; far = q; } });
      if (!far) break;
      releasePage(v, far);
    }
  }

  function releasePage(v, p) {
    if (p.task) { try { p.task.cancel(); } catch (e) {} p.task = null; }
    if (p.canvas) { freeCanvas(p.canvas); p.canvas = null; p.scale = 0; }
    if (!p.wrap.querySelector('.pv-num')) p.wrap.appendChild(el('span', 'pv-num', { text: String(p.n) }));
    var i = v.renderedOrder.indexOf(p);
    if (i >= 0) v.renderedOrder.splice(i, 1);
    if (p.page && !p.visible) { try { p.page.cleanup(); } catch (e) {} }
  }

  /* ------------------------------------------------------ page indicator */

  function pageAt(v, y) {
    // binary search over page tops
    var lo = 0, hi = v.pages.length - 1;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (v.pages[mid].wrap.offsetTop <= y) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  function scheduleIndicator(v) {
    if (v.indRaf) return;
    v.indRaf = requestAnimationFrame(function () { v.indRaf = 0; updateIndicator(v); });
  }

  function updateIndicator(v) {
    if (!v.doc || v.closed) return;
    var sc = v.scroller;
    var atEnd = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2;
    v.cur = atEnd ? v.pages.length : pageAt(v, sc.scrollTop + sc.clientHeight / 3) + 1;
    if (!v.pageInput) v.pageInd.textContent = v.cur + ' / ' + v.doc.numPages;
  }

  function goToPage(v, n, offsetPx) {
    if (!v.doc) return;
    n = Math.min(v.doc.numPages, Math.max(1, Math.round(n) || 1));
    v.scroller.scrollTop = v.pages[n - 1].wrap.offsetTop - 8 + (offsetPx || 0);
    updateIndicator(v);
  }

  function startPageInput(v) {
    if (!v.doc || v.pageInput) return;
    var input = el('input', 'pv-pageinput', {
      type: 'number', inputmode: 'numeric', min: '1', max: String(v.doc.numPages),
      'aria-label': 'Page number (1 to ' + v.doc.numPages + ')', enterkeyhint: 'go'
    });
    input.value = v.cur;
    v.pageInd.replaceWith(input);
    v.pageInput = input;
    input.focus();
    input.select();
    var done = false;
    function finish(go) {
      if (done) return;
      done = true;
      var val = parseInt(input.value, 10);
      v.pageInput = null;
      input.replaceWith(v.pageInd);
      if (go && val) goToPage(v, val);
      updateIndicator(v);
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', function () { finish(true); });
  }

  /* -------------------------------------------------------------- search */

  // Build normalized (lowercase, whitespace-collapsed) text for a page plus a map
  // from each normalized char to [itemIndex, charIndexInItem].
  function pageText(v, p) {
    if (p.text) return Promise.resolve(p.text);
    var getPage = p.page ? Promise.resolve(p.page) : v.doc.getPage(p.n);
    return getPage.then(function (page) {
      p.page = page;
      return page.getTextContent();
    }).then(function (tc) {
      var items = tc.items.filter(function (it) { return typeof it.str === 'string'; });
      var chars = [], map = [];
      var lastSpace = true;
      items.forEach(function (it, ii) {
        var s = it.str;
        for (var ci = 0; ci < s.length; ci++) {
          var ch = s[ci];
          if (/\s/.test(ch)) {
            if (!lastSpace) { chars.push(' '); map.push([ii, ci]); lastSpace = true; }
          } else {
            chars.push(ch.toLowerCase()); map.push([ii, ci]); lastSpace = false;
          }
        }
        if (it.hasEOL || (s && !/\s$/.test(s))) {
          if (!lastSpace) { chars.push(' '); map.push([ii, s.length]); lastSpace = true; }
        }
      });
      p.text = { str: chars.join(''), map: map, items: items };
      return p.text;
    });
  }

  function clearSearch(v) {
    if (v.search) v.search.cancelled = true;
    v.search = null;
    v.matches = [];
    v.matchIdx = -1;
    v.statusEl.textContent = '';
    v.prevBtn.disabled = v.nextBtn.disabled = true;
    v.pages.forEach(function (p) { p.wrap.classList.remove('pv-hit'); clearHighlights(p); });
  }

  function runSearch(v, raw) {
    clearSearch(v);
    var q = raw.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!q || !v.doc) return;
    var s = v.search = { query: raw.trim(), q: q, cancelled: false, done: false };
    var n = v.doc.numPages;
    v.statusEl.textContent = 'Searching\u2026';

    var i = 0;
    function nextPage() {
      if (s.cancelled || v.closed) return;
      if (i >= n) {
        s.done = true;
        updateSearchStatus(v);
        return;
      }
      var p = v.pages[i++];
      pageText(v, p).then(function (t) {
        if (s.cancelled) return;
        var from = 0, idx, found = false;
        while ((idx = t.str.indexOf(q, from)) >= 0) {
          v.matches.push({ page: p.n, start: idx, end: idx + q.length });
          from = idx + Math.max(1, q.length);
          found = true;
        }
        if (found) {
          p.wrap.classList.add('pv-hit');
          drawHighlights(v, p);
          if (v.matchIdx < 0) showMatch(v, 0);
        }
        if (i % 10 === 0 || found) updateSearchStatus(v, i);
        nextPage();
      }, function (err) {
        console.warn('PDFView: text extraction failed on page ' + p.n, err);
        nextPage();
      });
    }
    nextPage();
  }

  function updateSearchStatus(v, scanned) {
    var s = v.search;
    if (!s) return;
    var total = v.matches.length;
    var more = s.done ? '' : '+';
    if (!total) {
      v.statusEl.textContent = s.done ? 'No matches' : 'Searching ' + (scanned || 0) + '/' + v.doc.numPages + '\u2026';
    } else {
      v.statusEl.textContent = (v.matchIdx + 1) + ' of ' + total + more;
    }
    v.prevBtn.disabled = v.nextBtn.disabled = total < 2 && s.done;
    if (total === 1 && !s.done) v.prevBtn.disabled = v.nextBtn.disabled = true;
  }

  function stepMatch(v, dir) {
    var t = v.matches.length;
    if (!t) return;
    showMatch(v, (v.matchIdx + dir + t) % t);
  }

  function showMatch(v, k) {
    v.matchIdx = k;
    var m = v.matches[k];
    var p = v.pages[m.page - 1];
    updateSearchStatus(v);
    v.pages.forEach(function (q) { if (q.hlEls) drawHighlights(v, q); });
    var rect = matchRects(v, p, m)[0];
    var off = rect ? rect.top * p.wrap.offsetHeight - v.scroller.clientHeight / 3 : 0;
    goToPage(v, m.page, Math.max(0, off));
    if (rect) {
      var sc = v.scroller;
      var x = rect.left * p.wrap.offsetWidth + p.wrap.offsetLeft;
      if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = x - 20;
    }
  }

  // Rectangles (fractions of page width/height) covering match m on page p.
  function matchRects(v, p, m) {
    if (!p.text || !p.page) return [];
    var t = p.text, Util = v.lib.Util;
    var vp = p.page.getViewport({ scale: 1 });
    var byItem = {};
    for (var c = m.start; c < m.end && c < t.map.length; c++) {
      var ii = t.map[c][0], ci = t.map[c][1];
      var r = byItem[ii] || (byItem[ii] = { lo: ci, hi: ci + 1 });
      r.lo = Math.min(r.lo, ci); r.hi = Math.max(r.hi, ci + 1);
    }
    var out = [];
    Object.keys(byItem).forEach(function (key) {
      var it = t.items[key], r = byItem[key];
      if (!it.str.length) return;
      var tx = Util.transform(vp.transform, it.transform);
      var fh = Math.hypot(tx[2], tx[3]) || 10;
      var w = (it.width || 0) * vp.scale;
      var len = it.str.length;
      var left = tx[4] + w * (r.lo / len);
      var width = Math.max(4, w * (Math.min(r.hi, len) - r.lo) / len);
      var top = tx[5] - fh;
      out.push({
        left: left / vp.width, top: (top - fh * 0.1) / vp.height,
        width: width / vp.width, height: (fh * 1.25) / vp.height
      });
    });
    return out;
  }

  function clearHighlights(p) {
    if (p.hlEls) p.hlEls.forEach(function (e) { e.remove(); });
    p.hlEls = null;
  }

  function drawHighlights(v, p) {
    clearHighlights(p);
    if (!v.matches.length) return;
    var cur = v.matches[v.matchIdx];
    var els = [];
    v.matches.forEach(function (m) {
      if (m.page !== p.n) return;
      matchRects(v, p, m).forEach(function (r) {
        var d = el('div', 'pv-hl' + (m === cur ? ' pv-cur' : ''));
        d.style.left = (r.left * 100) + '%';
        d.style.top = (r.top * 100) + '%';
        d.style.width = (r.width * 100) + '%';
        d.style.height = (r.height * 100) + '%';
        p.wrap.appendChild(d);
        els.push(d);
      });
    });
    p.hlEls = els;
  }

  /* --------------------------------------------------------------- pinch */

  // touch-action: pan-x pan-y disables browser pinch-zoom inside the viewer, so we
  // implement a simple pinch: preview with a CSS transform, re-render on release.
  function setupPinch(v, on) {
    var start = 0, ratio = 1, active = false;
    function dist(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); }
    on(v.scroller, 'touchstart', function (e) {
      if (e.touches.length === 2 && v.doc) {
        active = true; start = dist(e.touches); ratio = 1;
        var r = v.scroller.getBoundingClientRect();
        var cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left + v.scroller.scrollLeft;
        var cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top + v.scroller.scrollTop;
        v.pagesEl.style.transformOrigin = cx + 'px ' + cy + 'px';
      }
    }, { passive: true });
    on(v.scroller, 'touchmove', function (e) {
      if (!active || e.touches.length !== 2) return;
      ratio = dist(e.touches) / start;
      var z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * ratio));
      ratio = z / v.zoom;
      v.pagesEl.style.transform = 'scale(' + ratio + ')';
    }, { passive: true });
    function end(e) {
      if (!active || e.touches.length >= 2) return;
      active = false;
      v.pagesEl.style.transform = '';
      if (Math.abs(ratio - 1) > 0.05) setZoom(v, v.zoom * ratio);
    }
    on(v.scroller, 'touchend', end, { passive: true });
    on(v.scroller, 'touchcancel', end, { passive: true });
  }

  /* ------------------------------------------------------------- closing */

  function close() {
    var v = V;
    if (!v) return;
    if (v.pushed && history.state && history.state.pdfview) {
      // Pop our history entry; the popstate handler tears down.
      v.pushed = false;
      history.back();
      // Fallback in case popstate never arrives (e.g. restricted iframe history).
      setTimeout(function () { if (V === v) teardown(); }, 400);
    } else {
      teardown();
    }
  }

  function teardown() {
    var v = V;
    if (!v) return;
    V = null;
    v.closed = true;
    if (v.search) v.search.cancelled = true;
    if (v.indRaf) cancelAnimationFrame(v.indRaf);
    clearTimeout(v.resizeT);
    if (v.observer) v.observer.disconnect();
    v.listeners.forEach(function (l) { l[0].removeEventListener(l[1], l[2], l[3]); });
    v.pages.forEach(function (p) {
      if (p.task) { try { p.task.cancel(); } catch (e) {} }
      if (p.canvas) freeCanvas(p.canvas);
    });
    v.pages = [];
    if (v.doc) { try { v.doc.destroy(); } catch (e) {} }
    else if (v.task) { try { v.task.destroy(); } catch (e) {} }
    if (v.root.parentNode) v.root.parentNode.removeChild(v.root);
    document.body.style.overflow = v.prevOverflow || '';
  }

  window.PDFView = { open: open, close: close, isOpen: isOpen, preload: loadLib };
})();
