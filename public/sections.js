/* Collapsible sections on the Decode results page.
   Each section (Serial & date, Model decode, Manuals, Unit age, Error codes, Test modes, Startup targets,
   Line set, Wiring, Parts, Warranty, Recalls …) becomes a <details> that remembers whether you closed it —
   the choice is kept on this phone and applies to every rating plate you decode afterwards. */
(function () {
  const KEY = 'dec.closed';
  const load = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch (e) { return new Set(); } };
  const save = s => { try { localStorage.setItem(KEY, JSON.stringify([...s])); } catch (e) {} };
  // stable key per kind of section, so "Targets for GSX1…" and "Targets for GMVC…" share one setting
  const KNOWN = ['serial', 'model', 'charging', 'manuals', 'recalls', 'age', 'codes', 'testmodes', 'stored', 'wiring', 'startup', 'lineset', 'parts', 'warranty'];
  const keyOf = t => {
    const s = t.toLowerCase();
    const map = [['recall', 'recalls'], ['unit age', 'age'], ['error code', 'codes'], ['test', 'testmodes'], ['stored', 'stored'],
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
    if (el.classList && el.classList.contains('box') && /serial|date/i.test(el.textContent) && !el.closest('.dsec')) return 'Serial & date';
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
  }
  // remember open/closed (toggle fires for user clicks and programmatic changes alike)
  document.addEventListener('toggle', e => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.classList.contains('dsec') || d.dataset.silent) return;
    const s = load(); if (d.open) s.delete(d.dataset.k); else s.add(d.dataset.k); save(s);
  }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-dsec]'); if (!b) return;
    const open = b.dataset.dsec === 'open', root = b.closest('#dec-res') || document;
    const s = load();
    root.querySelectorAll('details.dsec').forEach(d => { d.dataset.silent = '1'; d.open = open; if (open) s.delete(d.dataset.k); else s.add(d.dataset.k); setTimeout(() => delete d.dataset.silent, 0); });
    // also apply to kinds of section this unit doesn't show, so the next plate opens the same way
    KNOWN.forEach(k => { if (open) s.delete(k); else s.add(k); });
    save(s);
  });
  window.HVACSections = { apply, closed: load, reset: () => save(new Set()) };
})();
