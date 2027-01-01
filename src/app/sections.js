/* Collapsible sections on the Decode results page.
   Each section (Serial & date, Model decode, Manuals, Unit age, Error codes, Test modes, Startup targets,
   Line set, Wiring, Parts, Warranty, Recalls …) becomes a <details> that remembers whether you closed it —
   the choice is kept on this phone and applies to every rating plate you decode afterwards.
   "Customize" lets each person put the sections in their own order and hide the ones they don't use (also kept
   on this phone). */
(function () {
  const KEY = 'dec.closed';
  const load = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch (e) { return new Set(); } };
  const save = s => { try { localStorage.setItem(KEY, JSON.stringify([...s])); } catch (e) {} };
  // stable key per kind of section, so "Targets for GSX1…" and "Targets for GMVC…" share one setting
  const OKEY = 'dec.order', HKEY = 'dec.hidden';
  const loadA = k => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const saveA = (k, a) => { try { localStorage.setItem(k, JSON.stringify(a)); } catch (e) {} };
  const LABEL = { serial: 'Serial & date', model: 'Model decode', charging: 'Charging info', manuals: 'Manuals', recalls: 'Recalls', age: 'Unit age',
    codes: 'Error codes', testmodes: 'Test modes', seqop: 'Sequence of operation', airflow: 'Blower & airflow', gas: 'Gas pressures', readings: 'Readings', stored: 'Stored faults', wiring: 'Wiring', startup: 'Startup targets', lineset: 'Line set',
    parts: 'Parts', warranty: 'Warranty' };
  const KNOWN = ['serial', 'model', 'charging', 'manuals', 'recalls', 'age', 'codes', 'testmodes', 'seqop', 'airflow', 'gas', 'readings', 'stored', 'wiring', 'startup', 'lineset', 'parts', 'warranty'];
  const keyOf = t => {
    const s = t.toLowerCase();
    const map = [['sequence of operation', 'seqop'], ['blower', 'airflow'], ['gas pressure', 'gas'], ['readings', 'readings'], ['recall', 'recalls'], ['unit age', 'age'], ['error code', 'codes'], ['test', 'testmodes'], ['stored', 'stored'],
      ['manual', 'manuals'], ['startup', 'startup'], ['line set', 'lineset'], ['wiring', 'wiring'], ['parts', 'parts'],
      ['warranty', 'warranty'], ['serial', 'serial'], ['model', 'model'], ['charging', 'charging']];
    for (const [w, k] of map) if (s.includes(w)) return k;
    return s.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'other';
  };
  const titleOf = el => {
    if (el.tagName === 'H3') return el.textContent.trim();
    const first = el.firstElementChild;
    if (el.classList && el.classList.contains('dec-card')) {
      const m = el.querySelector(':scope > .meta');
      const t = m ? m.textContent.trim() : '';
      if (/^model number/i.test(t)) return 'Model decode';
      if (/charging info/i.test(t)) return 'Charging info on the plate';
      return el.querySelector('.dec-date') ? 'Serial & date' : null;
    }
    if (first && first.tagName === 'H3' && !el.classList.contains('dec-brand')) return first.textContent.trim();
    if (el.classList && el.classList.contains('box') && !el.id && !/recall/i.test(el.textContent.slice(0, 200)) && /serial|date/i.test(el.textContent) && !el.closest('.dsec')) return 'Serial & date';
    if (el.classList && el.classList.contains('box') && /model number not recognised/i.test(el.textContent)) return 'Model decode';
    return null;
  };
  function apply(root) {
    if (!root) return;
    const closed = load();
    const kids = [...root.children];
    if (!kids.length) return;
    const out = document.createDocumentFragment();
    let cur = null, curKey = '';
    const close = () => { cur = null; curKey = ''; };
    for (const el of kids) {
      const t = titleOf(el);
      const standalone = el.classList.contains('dec-brand') || (el.classList.contains('dec-links') && !el.querySelector(':scope > h3')) || (el.tagName === 'P' && el.classList.contains('meta') && (!cur || el === kids[kids.length - 1]));
      if (t) {
        const k = keyOf(t);
        if (cur && k === curKey) { cur.body.appendChild(el); continue; } // several serial cards → one section
        const d = document.createElement('details');
        d.className = 'dsec'; d.dataset.k = k; d.open = !closed.has(k);
        const sm = document.createElement('summary'); sm.textContent = t;
        const body = document.createElement('div'); body.className = 'dsec-b';
        d.append(sm, body);
        if (el.tagName === 'H3') { /* heading becomes the summary */ }
        else if (el.firstElementChild && el.firstElementChild.tagName === 'H3' && !el.classList.contains('dec-card')) { el.firstElementChild.classList.add('dsec-h'); body.appendChild(el); }
        else body.appendChild(el);
        out.appendChild(d); cur = { d, body }; curKey = k;
      } else if (standalone || !cur) { close(); out.appendChild(el); }
      else cur.body.appendChild(el);
    }
    root.textContent = '';
    if (out.querySelectorAll('.dsec').length > 1) {
      const bar = document.createElement('div'); bar.className = 'dsec-bar';
      bar.innerHTML = '<button type="button" class="chip" data-dsec="open">Expand all</button><button type="button" class="chip" data-dsec="close">Collapse all</button>';
      const brand = out.querySelector('.dec-brand');
      if (brand && brand.nextSibling) out.insertBefore(bar, brand.nextSibling); else out.insertBefore(bar, out.firstChild);
    }
    root.appendChild(out);
    arrange(root);
  }
  // the person's order (kinds they never moved keep their usual place after the ones they did) and hidden kinds
  function fullOrder() {
    const o = loadA(OKEY).filter(k => KNOWN.includes(k));
    return o.concat(KNOWN.filter(k => !o.includes(k)));
  }
  function arrange(root) {
    const secs = [...root.querySelectorAll(':scope > details.dsec')];
    if (!secs.length) return;
    const hidden = new Set(loadA(HKEY)), saved = loadA(OKEY);
    if (saved.length) {
      const ord = fullOrder(), rank = (d, i) => { const j = ord.indexOf(d.dataset.k); return j < 0 ? 1000 + i : j; };
      const sorted = secs.map((d, i) => [d, rank(d, i), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]);
      const anchor = document.createComment('dsec'); secs[0].before(anchor);
      let at = anchor; for (const d of sorted) { at.after(d); at = d; }
      anchor.remove();
    }
    let nh = 0;
    for (const d of secs) { const h = hidden.has(d.dataset.k); d.hidden = h; if (h) nh++; }
    const bar = root.querySelector(':scope > .dsec-bar');
    if (bar) {
      if (!bar.querySelector('[data-dsec="cust"]')) bar.insertAdjacentHTML('beforeend', '<button type="button" class="chip" data-dsec="cust" aria-expanded="false">Customize</button><span class="meta dsec-nh"></span>');
      bar.querySelector('.dsec-nh').textContent = nh ? ` ${nh} hidden` : '';
    }
  }
  function custHtml() {
    const hidden = new Set(loadA(HKEY)), ord = fullOrder();
    return `<div class="dsec-cust"><p class="meta">Put the sections in the order you want and untick the ones you don't use. Kept on this phone for every unit you decode.</p>
      <ul class="dsec-list">${ord.map((k, i) => `<li><label><input type="checkbox" data-dsec-show="${k}"${hidden.has(k) ? '' : ' checked'}> ${LABEL[k] || k}</label>
        <span><button type="button" class="chip" data-dsec-mv="${k}" data-d="-1" aria-label="Move ${LABEL[k]} up"${i ? '' : ' disabled'}>↑</button><button type="button" class="chip" data-dsec-mv="${k}" data-d="1" aria-label="Move ${LABEL[k]} down"${i < ord.length - 1 ? '' : ' disabled'}>↓</button></span></li>`).join('')}</ul>
      <button type="button" class="chip" data-dsec="reset">Reset to default</button> <button type="button" class="chip" data-dsec="done">Done</button></div>`;
  }
  function redrawCust(root) {
    const c = root.querySelector(':scope > .dsec-cust'); if (!c) return;
    const y = c.getBoundingClientRect().top;
    c.outerHTML = custHtml();
    arrange(root);
    const c2 = root.querySelector(':scope > .dsec-cust'); if (c2) scrollBy(0, c2.getBoundingClientRect().top - y);
  }
  document.addEventListener('change', e => {
    const k = e.target.dataset && e.target.dataset.dsecShow; if (!k) return;
    const h = new Set(loadA(HKEY)); if (e.target.checked) h.delete(k); else h.add(k); saveA(HKEY, [...h]);
    const root = e.target.closest('#dec-res') || document; arrange(root);
    const bar = root.querySelector('.dsec-bar .dsec-nh'); if (bar) bar.textContent = h.size ? ` ${[...root.querySelectorAll('details.dsec[hidden]')].length} hidden` : '';
  });
  // remember open/closed (toggle fires for user clicks and programmatic changes alike)
  document.addEventListener('toggle', e => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.classList.contains('dsec') || d.dataset.silent) return;
    const s = load(); if (d.open) s.delete(d.dataset.k); else s.add(d.dataset.k); save(s);
  }, true);
  document.addEventListener('click', e => {
    const mv = e.target.closest('[data-dsec-mv]');
    if (mv) { const root = mv.closest('#dec-res') || document, o = fullOrder(), i = o.indexOf(mv.dataset.dsecMv), j = i + +mv.dataset.d;
      if (i >= 0 && j >= 0 && j < o.length) { [o[i], o[j]] = [o[j], o[i]]; saveA(OKEY, o); redrawCust(root); } return; }
    const b = e.target.closest('[data-dsec]'); if (!b) return;
    const root0 = b.closest('#dec-res') || document;
    if (b.dataset.dsec === 'cust' || b.dataset.dsec === 'done') {
      const bar = root0.querySelector('.dsec-bar'), ex = root0.querySelector('.dsec-cust');
      if (ex) ex.remove(); else if (bar) bar.insertAdjacentHTML('afterend', custHtml());
      const cb = root0.querySelector('[data-dsec="cust"]'); if (cb) cb.setAttribute('aria-expanded', String(!ex));
      return;
    }
    if (b.dataset.dsec === 'reset') { saveA(OKEY, []); saveA(HKEY, []); root0.querySelectorAll(':scope > details.dsec').forEach(d => { d.hidden = false; });
      // put the usual order back: redraw the results
      if (window.HVACSections.onReset) window.HVACSections.onReset(); else redrawCust(root0); return; }
    const open = b.dataset.dsec === 'open', root = root0;
    const s = load();
    root.querySelectorAll('details.dsec:not([hidden])').forEach(d => { d.dataset.silent = '1'; d.open = open; if (open) s.delete(d.dataset.k); else s.add(d.dataset.k); setTimeout(() => delete d.dataset.silent, 0); });
    // also apply to kinds of section this unit doesn't show, so the next plate opens the same way
    KNOWN.forEach(k => { if (open) s.delete(k); else s.add(k); });
    save(s);
  });
  window.HVACSections = { apply, arrange, closed: load, reset: () => save(new Set()), order: fullOrder, hidden: () => loadA(HKEY) };
})();
