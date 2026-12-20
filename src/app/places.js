/* Saved places, favorite supply houses and distance sorting. Everything stays on this phone (localStorage).
   window.HVACPlaces = { active(), list(), add(name, lat, lon), remove(i), setActive(i), resolve(text), here(),
                         isFav(key), toggleFav(key), nearest(companies, n), branchHtml(list) } */
(function () {
  let GEO = null, BR = null;
  const geo = () => GEO ? Promise.resolve(GEO) : fetch('tools/geo-us.json').then(r => r.json()).then(d => (GEO = d));
  fetch('tools/parts-branches.json').then(r => r.ok ? r.json() : null).then(d => { BR = d; try { window.redrawDecode && window.redrawDecode(); } catch (e) {} }).catch(() => {});
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const norm = s => String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/\b(inc|llc|co|company|corp|the|supply|supplies|distributing|distributors?)\b/g, '').replace(/[^a-z0-9]/g, '');

  const list = () => get('parts.places', []);
  const active = () => { const l = list(), i = get('parts.placeIdx', 0); return l[i] || l[0] || null; };
  function add(name, lat, lon) { const l = list(); l.push({ name, lat, lon }); put('parts.places', l); put('parts.placeIdx', l.length - 1); }
  function remove(i) { const l = list(); l.splice(i, 1); put('parts.places', l); put('parts.placeIdx', 0); }
  function setActive(i) { put('parts.placeIdx', i); }

  // "98402", "Tacoma, WA", "tacoma wa" -> {name, lat, lon}
  async function resolve(text) {
    const g = await geo(), t = String(text || '').trim();
    const z = t.match(/\b(\d{5})\b/);
    if (z && g.zip[z[1]]) return { name: z[1], lat: g.zip[z[1]][0], lon: g.zip[z[1]][1] };
    const m = t.match(/^(.+?)[,\s]+([A-Za-z]{2})$/);
    if (m) { const k = m[1].trim().toLowerCase() + '|' + m[2].toUpperCase(); if (g.place[k]) return { name: `${m[1].trim()}, ${m[2].toUpperCase()}`, lat: g.place[k][0], lon: g.place[k][1] }; }
    return null;
  }
  const here = () => new Promise((res, rej) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => res({ name: 'Current location', lat: +p.coords.latitude.toFixed(3), lon: +p.coords.longitude.toFixed(3) }), rej, { maximumAge: 600000, timeout: 15000 }) : rej(new Error('no gps')));

  const favs = () => new Set(get('parts.favs', []));
  const isFav = k => favs().has(k);
  function toggleFav(k) { const f = favs(); f.has(k) ? f.delete(k) : f.add(k); put('parts.favs', [...f]); }

  const miles = (a, b) => { const R = 3958.8, r = x => x * Math.PI / 180, dLa = r(b.lat - a.lat), dLo = r(b.lon - a.lon);
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

  // Branches of the given companies, favorites first, then nearest to the active place
  function nearest(companies, n = 6) {
    if (!BR || !BR.branches) return [];
    const want = new Set(companies.map(norm).filter(Boolean)), f = favs(), here = active();
    const hit = c => { const n = norm(c); return want.has(n) || [...want].some(w => w.length > 4 && (n.startsWith(w) || w.startsWith(n) && n.length > 4)); };
    const bs = BR.branches.filter(b => hit(b.company) || (b.aliases || []).some(hit));
    for (const b of bs) { b._key = b.company + '|' + (b.address || b.name); b._d = here && b.lat != null ? miles(here, b) : null; b._fav = f.has(b._key); }
    bs.sort((a, b) => (b._fav - a._fav) || ((a._d ?? 1e9) - (b._d ?? 1e9)));
    return bs.slice(0, n);
  }
  function branchHtml(bs) {
    const p = active();
    if (!bs.length) return '';
    return `<p><b>Nearest branches${p ? ` to ${esc(p.name)}` : ''}:</b>${p ? '' : ' <span class="meta">(add a saved place in About to sort by distance)</span>'}</p>
<ul class="br-list">${bs.map(b => `<li><button class="star" data-fav="${esc(b._key)}" aria-pressed="${b._fav}" aria-label="${b._fav ? 'Remove from' : 'Add to'} favorites">${b._fav ? '★' : '☆'}</button>
<span><b>${esc(b.name || b.company)}</b>${b._d != null ? ` <span class="meta">${b._d < 1 ? "under 1" : b._d < 10 ? b._d.toFixed(1) : Math.round(b._d)} mi</span>` : ''}<br>
<span class="meta">${esc([b.address, b.city, b.state].filter(Boolean).join(', '))}</span><br>
${b.lat != null ? `<a href="https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lon}" rel="noopener">Directions</a>` : ''}${b.phone ? ` · <a href="tel:${esc(String(b.phone).replace(/[^0-9+]/g, ''))}">${esc(b.phone)}</a>` : ''}${b.url ? ` · <a href="${esc(b.url)}" rel="noopener">Branch page</a>` : ''}</span></li>`).join('')}</ul>`;
  }

  document.addEventListener('click', e => {
    const s = e.target.closest && e.target.closest('[data-fav]'); if (!s) return;
    toggleFav(s.dataset.fav);
    try { window.redrawDecode && window.redrawDecode(); } catch (err) {}
    try { window.HVACRender && window.HVACRender(); } catch (err) {}
    if (window.HVACPlaces.onChange) window.HVACPlaces.onChange();
  });

  window.HVACPlaces = { active, list, add, remove, setActive, resolve, here, isFav, toggleFav, nearest, branchHtml, miles, ready: () => !!BR };
})();
