/* Split combined brand labels ("Trane / American Standard", "Allied Air (Armstrong, AirEase)") into individual brand names */
(function () {
  const KEEP = { 'slant/fin': 'Slant/Fin', 'trane/mitsubishi (metus)': 'METUS (Mitsubishi Electric Trane)' };
  // same brand written differently: Jøtul/Jotul, Town & Country/Town and Country Fireplaces, Ortal/Ortal USA
  const key = n => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/&/g, ' and ')
    .replace(/\b(fireplaces|industries|usa|north america|manufacturing|inc|company|co|corp|power|energy solutions|energy)\b\.?/g, ' ').replace(/[^a-z0-9]/g, '');
  function split(list) {
    const out = [];
    for (const raw of list || []) {
      if (!raw || /home standby|-brand\b|^some\b/i.test(raw)) continue;
      if (KEEP[String(raw).trim().toLowerCase()]) { out.push(KEEP[String(raw).trim().toLowerCase()]); continue; }
      for (let part of String(raw).split(/\s*\/\s*(?![^()]*\))/)) {
        part = part.trim();
        if (!part || /\d/.test(part)) continue;
        const pm = part.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
        if (pm && pm[2].includes(',')) { out.push(pm[1].trim()); for (const x of pm[2].split(',')) out.push(x.trim()); }
        else out.push(pm ? pm[1].trim() : part);
      }
    }
    const seen = new Set();
    return out.filter(n => { if (!n || n.length < 2 || /^(and|incl)/i.test(n)) return false; const k = key(n); if (seen.has(k)) return false; seen.add(k); return true; });
  }
  window.HVACSplitNames = split; window.HVACNameKey = key;
})();
