// CleanTeam – Vermittlungsboard (Drag & Drop)

(() => {
  const poolBody = document.getElementById('poolBody');
  const poolCount = document.getElementById('poolCount');
  const boardCols = document.getElementById('boardCols');
  const boardMap = document.getElementById('boardMap');
  let state = { jobs: [], applications: [] };
  let cityFilter = ''; // gewählte Stadt auf der Karte ('' = alle)

  // ===== Hilfen =====
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // SVG-Icon aus dem Sprite im Header
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const XLINK = 'http://www.w3.org/1999/xlink';
  const ico = name => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'ico');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#i-' + name);
    use.setAttributeNS(XLINK, 'xlink:href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  };
  const withIcon = (node, name, text) => {
    node.append(ico(name), document.createTextNode(' ' + text));
    return node;
  };

  let toastTimer = null;
  function toast(msg, isErr) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    clearTimeout(toastTimer);
    const t = el('div', 'toast' + (isErr ? ' err' : ''), msg);
    document.body.appendChild(t);
    toastTimer = setTimeout(() => t.remove(), 2600);
  }

  const CSRF = document.querySelector('meta[name="csrf"]')?.content || '';

  async function api(url, body) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': CSRF },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Aktion fehlgeschlagen.');
    return data;
  }

  // Einteilen ohne Drag & Drop (Touch/Tastatur) — gleiche Logik wie der Drop
  async function assign(app) {
    const job = state.jobs.find(j => j.id === app.jobId);
    if (!job) return;
    const assignedCount = state.applications.filter(a => a.jobId === job.id && a.status === 'assigned').length;
    if (assignedCount >= job.max_students) {
      return toast(`Team ist voll (max. ${job.max_students}).`, true);
    }
    try {
      await api('/api/admin/assign', { jobId: job.id, studentId: app.studentId });
      const a = state.applications.find(x => x.jobId === job.id && x.studentId === app.studentId);
      if (a) a.status = 'assigned';
      render();
      toast(`${app.name} wurde eingeteilt. Adresse ist jetzt für sie sichtbar.`);
    } catch (e) { toast(e.message, true); }
  }

  // ===== Chips =====
  function studentChip(app, { draggable, assigned }) {
    const chip = el('div', 'student-chip chip-enter' + (assigned ? ' assigned' : ''));
    chip.dataset.studentId = app.studentId;
    chip.dataset.jobId = app.jobId;

    const av = el('span', 'avatar', app.name.charAt(0).toUpperCase());
    const info = el('div', 'info');
    const detail = [app.studentCity || '—'];
    if (app.weeklyHours) {
      const free = Math.max(0, Number(app.weeklyHours) - Number(app.plannedHours || 0));
      detail.push(String(free).replace('.', ',') + ' von ' + String(app.weeklyHours).replace('.', ',') + ' Std. frei');
    }
    if (app.germanLevel) detail.push('Deutsch ' + app.germanLevel);
    info.append(el('div', 'n', app.name), el('div', 'c', detail.join(' · ')));
    const hints = [];
    if (app.workDays?.length) hints.push(app.workDays.join(', '));
    if (app.availability) hints.push(app.availability);
    if (app.allergies) hints.push('Allergien: ' + app.allergies);
    if (hints.length) info.title = 'Verfügbar: ' + hints.join(' · ');
    chip.append(av, info);

    if (assigned) {
      const btn = el('button', 'unassign', '×');
      btn.title = 'Einteilung aufheben';
      btn.addEventListener('click', async () => {
        try {
          await api('/api/admin/unassign', { jobId: app.jobId, studentId: app.studentId });
          const a = state.applications.find(x => x.jobId === app.jobId && x.studentId === app.studentId);
          if (a) a.status = 'interested';
          render();
          toast(`${app.name} wurde aus dem Auftrag entfernt.`);
        } catch (e) { toast(e.message, true); }
      });
      chip.appendChild(btn);
    }

    if (draggable) {
      chip.draggable = true;
      chip.addEventListener('dragstart', e => {
        chip.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', JSON.stringify({ studentId: app.studentId, jobId: app.jobId }));
      });
      chip.addEventListener('dragend', () => chip.classList.remove('dragging'));

      // Alternative zum Ziehen: Button für Touch & Tastatur
      const btn = el('button', 'btn btn-success btn-sm chip-assign', 'Einteilen');
      btn.title = 'Diesem Einsatz zuteilen';
      btn.addEventListener('click', () => assign(app));
      chip.appendChild(btn);
    }
    return chip;
  }

  // ===== Karte: echte interaktive Städte-Karte (Leaflet über citymap.js) =====
  let cityMap = null;

  function initMap() {
    if (!boardMap || !window.CleanTeamMap || cityMap) return;
    const counts = {};
    for (const j of state.jobs) counts[j.city] = (counts[j.city] || 0) + 1;
    const pins = (state.cities || [])
      .filter(c => counts[c.name])
      .map(c => ({ city: c.name, count: counts[c.name], lat: c.lat, lng: c.lng }));

    cityMap = CleanTeamMap(boardMap, pins, {
      onSelect: city => { cityFilter = city; render(); },
    });

    // Chip direkt auf einen Stadt-Pin ziehen: teilt dem Einsatz des Chips zu (wenn Stadt passt)
    cityMap?.eachPin((pin, elem) => {
      if (!elem) return;
      elem.addEventListener('dragover', e => { e.preventDefault(); elem.classList.add('cm-drop'); });
      elem.addEventListener('dragleave', () => elem.classList.remove('cm-drop'));
      elem.addEventListener('drop', e => {
        e.preventDefault();
        elem.classList.remove('cm-drop');
        let payload;
        try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
        const job = state.jobs.find(j => j.id === payload.jobId);
        if (!job) return;
        if (job.city !== pin.city) {
          return toast(`Diese Person hat sich für einen Auftrag in ${job.city} gemeldet.`, true);
        }
        const app = state.applications.find(a => a.jobId === payload.jobId && a.studentId === payload.studentId);
        if (app) assign(app);
      });
    });
  }

  // ===== Rendering =====
  function render() {
    // Pool: Interessenten gruppiert nach Einsatz (gefiltert nach gewählter Stadt)
    poolBody.innerHTML = '';
    const jobCity = id => state.jobs.find(j => j.id === id)?.city;
    const interested = state.applications.filter(a =>
      a.status === 'interested' && (!cityFilter || jobCity(a.jobId) === cityFilter));
    poolCount.textContent = interested.length;

    if (!interested.length) {
      poolBody.appendChild(el('div', 'empty-hint', 'Keine offenen Interessensmeldungen.'));
    } else {
      const byJob = new Map();
      for (const a of interested) {
        if (!byJob.has(a.jobId)) byJob.set(a.jobId, []);
        byJob.get(a.jobId).push(a);
      }
      for (const [jobId, apps] of byJob) {
        const job = state.jobs.find(j => j.id === jobId);
        if (!job) continue;
        poolBody.appendChild(el('div', 'group-label', `${job.title} · ${job.city}`));
        const list = el('div');
        list.style.display = 'flex';
        list.style.flexDirection = 'column';
        list.style.gap = '0.45rem';
        for (const a of apps) list.appendChild(studentChip(a, { draggable: true, assigned: false }));
        poolBody.appendChild(list);
      }
    }

    // Spalten: ein Einsatz = eine Drop-Zone (gefiltert nach gewählter Stadt)
    boardCols.innerHTML = '';
    const visibleJobs = cityFilter ? state.jobs.filter(j => j.city === cityFilter) : state.jobs;
    if (!visibleJobs.length) {
      const empty = el('div', 'empty-state');
      empty.style.gridColumn = '1/-1';
      const glyph = el('div', 'glyph');
      glyph.appendChild(ico('folder'));
      empty.append(glyph, el('p', null, cityFilter
        ? `Keine aktiven Aufträge in ${cityFilter} — tippe den Pin erneut, um alle zu sehen.`
        : 'Keine aktiven Aufträge. Lege zuerst im Dashboard einen Auftrag an.'));
      boardCols.appendChild(empty);
      return;
    }

    for (const job of visibleJobs) {
      const assigned = state.applications.filter(a => a.jobId === job.id && a.status === 'assigned');
      const isFull = assigned.length >= job.max_students;

      const col = el('div', 'job-col');
      col.dataset.jobId = job.id;

      const head = el('div', 'job-col-head');
      head.appendChild(el('h4', null, job.title));
      const meta = el('div', 'meta');
      meta.appendChild(withIcon(el('span', 'tag tag-city'), 'pin', job.city));
      if (job.tasks?.length) meta.appendChild(el('span', 'tag', job.tasks.slice(0, 3).join(' · ')));
      if (job.weekday) meta.appendChild(withIcon(el('span', 'tag'), 'cal', job.weekday + (job.start_time ? ' ' + String(job.start_time).slice(0, 5) : '')));
      if (job.hours_per_week) {
        meta.appendChild(withIcon(el('span', 'tag'), 'clock',
          String(job.hours_per_week).replace('.', ',') + ' Std. · ' + job.visit_interval));
      }
      const slots = el('span', 'slots' + (isFull ? ' full' : ''), `${assigned.length}/${job.max_students} besetzt`);
      meta.appendChild(slots);
      head.appendChild(meta);
      if (job.address) head.appendChild(withIcon(el('div', 'addr'), 'lock', job.address));
      col.appendChild(head);

      const body = el('div', 'job-col-body');
      if (!assigned.length) {
        body.appendChild(el('div', 'empty-hint', 'Interessenten hierher ziehen'));
      } else {
        for (const a of assigned) body.appendChild(studentChip(a, { draggable: false, assigned: true }));
      }
      col.appendChild(body);

      // Drop-Logik
      col.addEventListener('dragover', e => {
        e.preventDefault();
        e.dataTransfer.dropEffect = isFull ? 'none' : 'move';
        col.classList.add(isFull ? 'drop-full' : 'drop-ok');
      });
      col.addEventListener('dragleave', e => {
        if (!col.contains(e.relatedTarget)) col.classList.remove('drop-ok', 'drop-full');
      });
      col.addEventListener('drop', async e => {
        e.preventDefault();
        col.classList.remove('drop-ok', 'drop-full');
        let payload;
        try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
        if (payload.jobId !== job.id) {
          return toast('Interessenten können nur dem Auftrag zugeteilt werden, für den sie sich gemeldet haben.', true);
        }
        if (isFull) return toast(`Team ist voll (max. ${job.max_students}).`, true);
        try {
          await api('/api/admin/assign', { jobId: job.id, studentId: payload.studentId });
          const a = state.applications.find(x => x.jobId === job.id && x.studentId === payload.studentId);
          if (a) a.status = 'assigned';
          render();
          toast(`${a ? a.name : 'Person'} wurde eingeteilt. Adresse ist jetzt für sie sichtbar.`);
        } catch (err) { toast(err.message, true); }
      });

      boardCols.appendChild(col);
    }
  }

  // ===== Laden =====
  async function load() {
    try {
      const r = await fetch('/api/admin/board');
      if (!r.ok) throw new Error();
      state = await r.json();
      initMap();
      render();
    } catch {
      boardCols.innerHTML = '';
      const err = el('div', 'empty-state');
      err.style.gridColumn = '1/-1';
      const glyph = el('div', 'glyph');
      glyph.appendChild(ico('alert'));
      err.append(glyph, el('p', null, 'Board konnte nicht geladen werden. Seite neu laden.'));
      boardCols.appendChild(err);
    }
  }

  load();
})();
