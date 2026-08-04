// Jobangebote: Karten-Pins & Chips filtern die Job-Karten clientseitig.
// Ohne JS funktionieren die Chips weiter als normale Links (Server-Filter).
(() => {
  const pins = document.querySelectorAll('.map-pin-btn');
  const chips = document.querySelectorAll('#cityChips .chip');
  const cards = document.querySelectorAll('#jobGrid .job-card');
  const emptyHint = document.getElementById('cityEmpty');
  if (!cards.length && !pins.length) return;

  const apply = city => {
    let visible = 0;
    cards.forEach(card => {
      const show = !city || card.dataset.city === city;
      card.hidden = !show;
      if (show) visible++;
    });
    pins.forEach(p => {
      const active = !!city && p.dataset.city === city;
      p.classList.toggle('active', active);
      p.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    chips.forEach(c => c.classList.toggle('active', (c.dataset.city || '') === (city || '')));
    if (emptyHint) emptyHint.hidden = !city || visible > 0;
    const url = city ? '/jobs?city=' + encodeURIComponent(city) : '/jobs';
    history.replaceState(null, '', url);
  };

  pins.forEach(pin => {
    pin.addEventListener('click', () => {
      const isActive = pin.classList.contains('active');
      apply(isActive ? '' : pin.dataset.city); // nochmal tippen = alle Städte
    });
  });

  chips.forEach(chip => {
    chip.addEventListener('click', e => {
      e.preventDefault();
      apply(chip.dataset.city || '');
    });
  });
})();
