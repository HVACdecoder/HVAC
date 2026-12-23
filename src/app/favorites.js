/* Favorite manufacturers: one list of individual brand names, kept on this phone only (localStorage 'fav.brands',
   a JSON list of window.HVACNameKey keys, newest first; 'fav.brandNames' keeps a display name for each key).
   Every manufacturer list and dropdown puts these first, in a "★ Favorites" group.

   window.HVACFav
     key(name)               the shared name key (HVACNameKey from names.js)
     has(name) / toggle(name) / add(name) / remove(nameOrKey) / clear()
     list()                  [{ key, name }] in the order they were added (newest first)
     onChange(fn)            fn() after any change (also changes made in another tab); returns an unsubscribe
     split(items, nameOf)    { favs, rest } — items whose name is a favorite (in favorites order), then the others
     star(name, attrs)       HTML for a list-row star button (data-favb); a tap toggles the favorite
     selectStar(selectId)    HTML for the star next to a <select>; toggles the selected option's data-name
     options(items, o)       <option>s for a select, favorites in an <optgroup label="★ Favorites"> first
     sync(root)              bring select stars in line with their select's current value
*/
(function () {
  const KEY = 'fav.brands', NAMES = 'fav.brandNames';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const key = n => (window.HVACNameKey ? window.HVACNameKey(String(n || '')) : String(n || '').toLowerCase().replace(/[^a-z0-9]/g, ''));
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } };
  let keys = [], names = {};
  const load = () => { const k = read(KEY, []); keys = Array.isArray(k) ? k.filter(x => typeof x === 'string' && x) : []; const n = read(NAMES, {}); names = n && typeof n === 'object' ? n : {}; };
  load();
  const subs = new Set();
  const emit = () => { for (const f of [...subs]) { try { f(); } catch (e) { console.error(e); } } };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(keys)); localStorage.setItem(NAMES, JSON.stringify(names)); } catch (e) {} emit(); };
  const has = n => !!n && keys.includes(key(n));
  function add(n) { const k = key(n); if (!k || keys.includes(k)) return; keys.unshift(k); names[k] = String(n).trim(); save(); }
  function remove(n) { const k = keys.includes(n) ? n : key(n); if (!keys.includes(k)) return; keys = keys.filter(x => x !== k); delete names[k]; save(); }
  function toggle(n) { if (has(n)) remove(n); else add(n); return has(n); }
  function clear() { if (!keys.length) return; keys = []; names = {}; save(); }
  const list = () => keys.map(k => ({ key: k, name: names[k] || k }));
  function onChange(f) { subs.add(f); return () => subs.delete(f); }
  addEventListener('storage', e => { if (e.key === KEY || e.key === NAMES) { load(); emit(); } });

  function split(items, nameOf) {
    const favs = [], rest = [], pos = new Map(keys.map((k, i) => [k, i]));
    for (const it of items) (pos.has(key(nameOf(it))) ? favs : rest).push(it);
    favs.sort((a, b) => String(nameOf(a)).localeCompare(String(nameOf(b))));
    return { favs, rest };
  }
  const label = n => `Favorite ${n}`;
  function star(n, attrs = '') {
    const on = has(n);
    return `<button type="button" class="fav-star" data-favb="${esc(n)}" aria-pressed="${on}" aria-label="${esc(label(n))}" title="${on ? 'Remove from' : 'Add to'} favorite manufacturers"${attrs ? ' ' + attrs : ''}>${on ? '★' : '☆'}</button>`;
  }
  function selectStar(id) {
    return `<button type="button" class="fav-star fav-selstar" data-favsel="${esc(id)}" aria-pressed="false" aria-label="Favorite (pick a manufacturer first)" disabled>☆</button>`;
  }
  // items: [{ value, label, name, selected }]
  function options(items) {
    const opt = o => `<option value="${esc(o.value)}" data-name="${esc(o.name)}"${o.selected ? ' selected' : ''}>${esc(o.label)}</option>`;
    const { favs, rest } = split(items, o => o.name);
    if (!favs.length) return rest.map(opt).join('');
    return `<optgroup label="★ Favorites" data-fav-group="1">${favs.map(opt).join('')}</optgroup><optgroup label="All manufacturers">${rest.map(opt).join('')}</optgroup>`;
  }
  // the same for an existing <select> (keeps its first placeholder options that have no data-name)
  function fillSelect(sel, items) {
    const v = sel.value, keep = [...sel.options].filter(o => !o.dataset.name && o.parentNode === sel).map(o => o.outerHTML).join('');
    sel.innerHTML = keep + options(items.map(o => ({ ...o, selected: false })));
    sel.value = v; if (sel.value !== v) sel.value = '';
  }
  function syncOne(b) {
    const sel = document.getElementById(b.dataset.favsel);
    const o = sel && !sel.disabled && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
    const n = o && o.dataset.name;
    b.disabled = !n;
    const on = !!n && has(n);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', n ? label(n) : 'Favorite (pick a manufacturer first)');
    b.title = n ? (on ? 'Remove ' + n + ' from favorite manufacturers' : 'Add ' + n + ' to favorite manufacturers') : 'Pick a manufacturer to favorite it';
    b.textContent = on ? '★' : '☆';
  }
  function sync(root) { (root || document).querySelectorAll('[data-favsel]').forEach(syncOne); }

  // A tap on a star toggles the favorite and does nothing else (not the row, not a <details> it sits in).
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-favb],[data-favsel]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    let n = b.dataset.favb;
    if (b.dataset.favsel) { const sel = document.getElementById(b.dataset.favsel), o = sel && sel.options[sel.selectedIndex]; n = o && o.dataset.name; }
    if (!n) return;
    const id = b.id, which = b.dataset.favsel ? '[data-favsel="' + CSS.escape(b.dataset.favsel) + '"]' : '[data-favb="' + CSS.escape(n) + '"]';
    const wasFocused = document.activeElement === b;
    toggle(n);
    // lists re-render on change; keep the keyboard focus on a star for the same brand
    requestAnimationFrame(() => { sync(); if (wasFocused) { const x = (id && document.getElementById(id)) || document.querySelector(which); if (x) x.focus({ preventScroll: true }); } });
  }, true);
  document.addEventListener('change', e => { if (e.target && e.target.tagName === 'SELECT') setTimeout(sync, 0); });
  onChange(() => setTimeout(sync, 0));

  // keep the page where it is while a list redraws (no jump to the top)
  function keepScroll(fn) { const y = scrollY; fn(); if (scrollY !== y) scrollTo(0, y); }

  window.HVACFav = { key, has, toggle, add, remove, clear, list, onChange, split, star, selectStar, options, fillSelect, sync, keepScroll };
})();
