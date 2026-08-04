// CleanTeam Admin – Tabs & Standortsuche

// ===== Tabs =====
(() => {
  const tabs = document.querySelectorAll('.admin-tab');
  const activate = name => {
    const tab = [...tabs].find(t => t.dataset.tab === name);
    const panel = document.getElementById('tab-' + name);
    if (!tab || !panel) return;
    tabs.forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    panel.classList.add('active');
  };
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      activate(tab.dataset.tab);
      history.replaceState(null, '', '#' + tab.dataset.tab);
    });
  });
  // Nach Redirects (z. B. /admin#leads) und bei Hash-Wechsel (Zurück-Taste,
  // Lesezeichen) den passenden Tab öffnen
  const activateFromHash = () => { if (location.hash) activate(location.hash.slice(1)); };
  activateFromHash();
  window.addEventListener('hashchange', activateFromHash);
})();

// ===== Formular-Dialoge (Kunde / Einsatz / Stadt anlegen) =====
(() => {
  const modals = document.querySelectorAll('.form-modal');
  if (!modals.length) return;

  const open = id => {
    const m = document.getElementById(id);
    if (!m) return;
    m.hidden = false;
    document.body.classList.add('modal-open');
    m.querySelector('.modal-body input:not([type=hidden]), .modal-body select, .modal-body textarea')?.focus();
  };
  const closeAll = () => {
    modals.forEach(m => { m.hidden = true; });
    document.body.classList.remove('modal-open');
  };
  window.adminOpenModal = open;

  document.querySelectorAll('[data-modal-open]').forEach(btn =>
    btn.addEventListener('click', () => open(btn.dataset.modalOpen)));

  modals.forEach(m => {
    m.addEventListener('click', e => { if (e.target === m) closeAll(); });
    m.querySelectorAll('[data-modal-close]').forEach(b => b.addEventListener('click', closeAll));
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.querySelector('.form-modal:not([hidden])')?.hidden) closeAll();
  });

  // Nach einem Server-Redirect mit Fehler (/admin#newjob) den Dialog erneut öffnen
  if (location.hash === '#newjob') open('modalJob');
})();

// ===== Kunden-Auswahl im Einsatz-Formular: Stadt & Adresse sofort übernehmen =====
(() => {
  const select = document.getElementById('jobCustomer');
  if (!select) return;
  select.addEventListener('change', () => {
    const opt = select.selectedOptions[0];
    if (!opt || !opt.value) return; // „Ohne Kundenzuordnung" — nichts überschreiben
    const city = document.getElementById('city');
    const address = document.getElementById('address');
    const title = document.getElementById('title');
    if (city && opt.dataset.city) city.value = opt.dataset.city;
    if (address) address.value = opt.dataset.address || '';
    if (title && !title.value.trim() && opt.dataset.name) {
      title.value = 'Alltagshilfe ' + opt.dataset.name;
    }
  });
})();

// ===== „+ Einsatz" beim Kunden: Formular vorbefüllen und Tab öffnen =====
(() => {
  document.querySelectorAll('[data-newjob-customer]').forEach(btn => {
    btn.addEventListener('click', () => {
      const set = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.value = v; };
      set('jobCustomer', btn.dataset.newjobCustomer);
      set('city', btn.dataset.city);
      set('address', btn.dataset.address);
      set('title', btn.dataset.title);
      window.adminOpenModal?.('modalJob');
    });
  });
})();

// ===== Standortsuche (Geocoding über eigenen Server-Proxy) =====
(() => {
  const input = document.getElementById('geo');
  const results = document.getElementById('geoResults');
  if (!input || !results) return;

  let timer = null;
  let ctrl = null;

  const hide = () => { results.hidden = true; results.innerHTML = ''; };

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) return hide();
    timer = setTimeout(async () => {
      if (ctrl) ctrl.abort();
      ctrl = new AbortController();
      try {
        const r = await fetch('/api/admin/geocode?q=' + encodeURIComponent(q), { signal: ctrl.signal });
        const data = await r.json();
        if (!data.length) return hide();
        results.innerHTML = '';
        for (const item of data) {
          const div = document.createElement('div');
          div.className = 'geo-item';
          const main = document.createElement('div');
          main.className = 'main';
          main.textContent = [item.road, item.city].filter(Boolean).join(', ') || item.label.split(',')[0];
          const sub = document.createElement('div');
          sub.className = 'sub';
          sub.textContent = item.label;
          div.append(main, sub);
          div.addEventListener('click', () => {
            document.getElementById('city').value = item.city || '';
            document.getElementById('address').value =
              [item.road, [item.postcode, item.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
            document.getElementById('lat').value = item.lat ?? '';
            document.getElementById('lng').value = item.lng ?? '';
            input.value = item.label;
            hide();
          });
          results.appendChild(div);
        }
        results.hidden = false;
      } catch (e) { /* Abbruch oder Netzwerkfehler – still bleiben */ }
    }, 350);
  });

  document.addEventListener('click', e => {
    if (!results.contains(e.target) && e.target !== input) hide();
  });
  input.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
})();
