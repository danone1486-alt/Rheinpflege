// Jobangebote: echte interaktive Karte (Leaflet) + Chips filtern die Job-Karten.
// Ohne JS funktionieren die Chips weiter als normale Links (Server-Filter).
(() => {
  const chips = document.querySelectorAll('#cityChips .chip');
  const cards = document.querySelectorAll('#jobGrid .job-card');
  const emptyHint = document.getElementById('cityEmpty');
  const mapEl = document.getElementById('cityMap');
  const pinData = document.getElementById('cityPins');
  let cm = null;

  const apply = city => {
    let visible = 0;
    cards.forEach(card => {
      const show = !city || card.dataset.city === city;
      card.hidden = !show;
      if (show) visible++;
    });
    chips.forEach(c => c.classList.toggle('active', (c.dataset.city || '') === (city || '')));
    if (emptyHint) emptyHint.hidden = !city || visible > 0;
    cm?.setActive(city);
    history.replaceState(null, '', city ? '/jobs?city=' + encodeURIComponent(city) : '/jobs');
  };

  if (mapEl && pinData && window.CleanTeamMap) {
    let pins = [];
    try { pins = JSON.parse(pinData.textContent || '[]'); } catch { /* Karte bleibt leer */ }
    cm = CleanTeamMap(mapEl, pins, { onSelect: apply });
    const initial = new URLSearchParams(location.search).get('city');
    if (initial) cm?.setActive(initial);
  }

  chips.forEach(chip => {
    chip.addEventListener('click', e => {
      e.preventDefault();
      apply(chip.dataset.city || '');
    });
  });
})();
