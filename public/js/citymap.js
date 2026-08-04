// CleanTeam – gemeinsame interaktive Städte-Karte (Leaflet, lokal gehostet).
// Verwendung: CleanTeamMap(el, pins, { onSelect }) → { setActive, refresh }
//   pins: [{ city, count, lat, lng }]
//   onSelect(cityOderLeer): wird bei Pin-Klick aufgerufen (Toggle übernimmt die Karte)
window.CleanTeamMap = function (el, pins, opts = {}) {
  if (!window.L || !el) return null;

  const map = L.map(el, {
    zoomControl: true,
    scrollWheelZoom: true,
    attributionControl: true,
  });

  // Helle, dezente Basiskarte (CARTO Positron), passend zum Seiten-Design
  L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>',
    subdomains: 'abcd',
    maxZoom: 18,
  }).addTo(map);

  let active = '';
  const markers = new Map();

  const pinHtml = (pin, isActive) => `
    <div class="cm-pin${isActive ? ' cm-active' : ''}">
      <svg viewBox="0 0 24 24" class="cm-ico"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
      <span class="cm-label">${pin.city} · ${pin.count}</span>
    </div>`;

  const makeIcon = (pin, isActive) => L.divIcon({
    className: 'cm-marker',
    html: pinHtml(pin, isActive),
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });

  function setActive(city) {
    active = city || '';
    for (const [name, entry] of markers) {
      entry.marker.setIcon(makeIcon(entry.pin, name === active));
    }
  }

  for (const pin of pins) {
    const marker = L.marker([pin.lat, pin.lng], {
      icon: makeIcon(pin, false),
      keyboard: true,
      title: `${pin.city} – ${pin.count} ${pin.count === 1 ? 'Einsatz' : 'Einsätze'}`,
    }).addTo(map);
    marker.on('click', () => {
      const next = active === pin.city ? '' : pin.city;
      setActive(next);
      opts.onSelect?.(next);
    });
    markers.set(pin.city, { marker, pin });
  }

  // Ausschnitt: alle Pins im Blick, angenehm gezoomt
  if (pins.length > 1) {
    map.fitBounds(L.latLngBounds(pins.map(p => [p.lat, p.lng])), { padding: [56, 56], maxZoom: 11 });
  } else if (pins.length === 1) {
    map.setView([pins[0].lat, pins[0].lng], 11);
  } else {
    map.setView([50.35, 7.6], 9); // Rhein-Mosel-Region als Standard
  }

  return {
    map,
    setActive,
    // Zugriff auf die Pin-Elemente (z. B. für Drag-&-Drop im Board)
    eachPin(cb) {
      for (const [, entry] of markers) cb(entry.pin, entry.marker.getElement());
    },
  };
};
