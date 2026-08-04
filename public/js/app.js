// CleanTeam – globale UI-Interaktionen

// ===== Scroll-Reveal =====
(() => {
  const els = document.querySelectorAll('.reveal');
  if (!els.length) return;
  if (!('IntersectionObserver' in window)) {
    els.forEach(el => el.classList.add('visible'));
    return;
  }
  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (e.isIntersecting) {
        e.target.classList.add('visible');
        io.unobserve(e.target);
      }
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  els.forEach(el => io.observe(el));
})();

// ===== Zahlen hochzählen (Startseite) =====
(() => {
  const nums = document.querySelectorAll('[data-count]');
  if (!nums.length || !('IntersectionObserver' in window)) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const target = parseInt(e.target.dataset.count, 10) || 0;
      if (reduce || target === 0) { e.target.textContent = target; continue; }
      const t0 = performance.now();
      const dur = 1100;
      const tick = now => {
        const p = Math.min((now - t0) / dur, 1);
        e.target.textContent = Math.round(target * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }, { threshold: 0.6 });
  nums.forEach(n => io.observe(n));
})();

// ===== Flash-Meldungen automatisch ausblenden =====
(() => {
  const wrap = document.getElementById('flashWrap');
  if (!wrap) return;
  setTimeout(() => {
    wrap.style.transition = 'opacity 0.6s ease, transform 0.6s ease';
    wrap.style.opacity = '0';
    wrap.style.transform = 'translateX(-50%) translateY(-12px)';
    setTimeout(() => wrap.remove(), 650);
  }, 4500);
})();

// ===== Datei-Upload-Felder: Dateinamen anzeigen =====
(() => {
  document.querySelectorAll('.file-drop input[type="file"]').forEach(input => {
    input.addEventListener('change', () => {
      const drop = input.closest('.file-drop');
      const span = drop.querySelector('span');
      if (input.files.length) {
        drop.classList.add('has-file');
        span.textContent = '✓ ' + input.files[0].name;
      } else {
        drop.classList.remove('has-file');
        span.textContent = drop.dataset.label;
      }
    });
  });
})();

// ===== Formular-Validierung: eigene Meldungen statt der Browser-Blase =====
(() => {
  const msgFor = el => {
    const v = el.validity;
    // Eine am Feld hinterlegte Meldung hat immer Vorrang
    if (el.dataset.errmsg) return el.dataset.errmsg;
    if (v.valueMissing) {
      if (el.tagName === 'SELECT') return 'Bitte eine Option wählen.';
      if (el.type === 'file') return 'Bitte eine Datei auswählen.';
      return 'Bitte dieses Feld ausfüllen.';
    }
    if (v.typeMismatch && el.type === 'email') return 'Bitte eine gültige E-Mail-Adresse eingeben.';
    if (v.tooShort) return `Bitte mindestens ${el.minLength} Zeichen eingeben.`;
    if (v.rangeUnderflow) return `Bitte einen Wert ab ${el.min} eingeben.`;
    if (v.rangeOverflow) return `Bitte einen Wert bis ${el.max} eingeben.`;
    if (v.patternMismatch) return el.dataset.errmsg || 'Bitte das erwartete Format verwenden.';
    if (v.badInput) return 'Bitte eine gültige Zahl eingeben.';
    return el.dataset.errmsg || 'Bitte die Eingabe prüfen.';
  };

  const show = el => {
    // Datei-Inputs, Checkboxen & Radios: Meldung ans umgebende Feld hängen
    // (der Input selbst ist optisch versteckt)
    const field = el.closest('.field') || el.parentElement;
    if (!field) return;
    el.classList.add('invalid');
    el.closest('.file-drop')?.classList.add('invalid-drop');
    let msg = field.querySelector('.field-msg');
    if (!msg) {
      msg = document.createElement('div');
      msg.className = 'field-msg';
      field.appendChild(msg);
    }
    msg.textContent = msgFor(el);
    el.setAttribute('aria-invalid', 'true');
  };

  const clear = el => {
    el.classList.remove('invalid');
    el.removeAttribute('aria-invalid');
    el.closest('.file-drop')?.classList.remove('invalid-drop');
    const field = el.closest('.field') || el.parentElement;
    field?.querySelector('.field-msg')?.remove();
  };

  // Native Blase unterdrücken, eigene Meldung anzeigen
  document.addEventListener('invalid', e => {
    e.preventDefault();
    show(e.target);
    const form = e.target.form;
    if (form && form.querySelector(':invalid') === e.target) {
      e.target.focus();
      e.target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, true);

  // Meldung entfernen, sobald die Eingabe gültig ist
  const revalidate = e => {
    const el = e.target;
    if (!el.matches?.('input, select, textarea')) return;
    if (el.classList.contains('invalid') && el.checkValidity()) clear(el);
  };
  document.addEventListener('input', revalidate, true);
  document.addEventListener('change', revalidate, true);
})();

// ===== Passwort anzeigen/verbergen (Auge-Button) =====
(() => {
  document.querySelectorAll('.pw-toggle').forEach(btn => {
    const input = btn.closest('.pw-wrap')?.querySelector('input');
    if (!input) return;
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.classList.toggle('showing', show);
      btn.setAttribute('aria-label', show ? 'Passwort verbergen' : 'Passwort anzeigen');
      input.focus();
    });
  });
})();

// ===== Bestätigungsdialoge im Seiten-Design (data-confirm auf Formularen) =====
(() => {
  function uiConfirm(message) {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      overlay.innerHTML = `
        <div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="modalTitle">
          <h3 id="modalTitle"><svg class="ico"><use href="#i-alert"/></svg> Bist du sicher?</h3>
          <p></p>
          <div class="modal-actions">
            <button type="button" class="btn btn-quiet modal-cancel">Abbrechen</button>
            <button type="button" class="btn btn-primary modal-ok">Ja, fortfahren</button>
          </div>
        </div>`;
      overlay.querySelector('p').textContent = message;
      const done = ok => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(ok); };
      const onKey = e => { if (e.key === 'Escape') done(false); };
      overlay.addEventListener('click', e => { if (e.target === overlay) done(false); });
      overlay.querySelector('.modal-cancel').addEventListener('click', () => done(false));
      overlay.querySelector('.modal-ok').addEventListener('click', () => done(true));
      document.addEventListener('keydown', onKey);
      document.body.appendChild(overlay);
      overlay.querySelector('.modal-ok').focus();
    });
  }
  window.uiConfirm = uiConfirm;

  document.querySelectorAll('form[data-confirm]').forEach(form => {
    form.addEventListener('submit', e => {
      if (form.dataset.confirmed) { delete form.dataset.confirmed; return; }
      e.preventDefault();
      uiConfirm(form.dataset.confirm).then(ok => {
        if (!ok) return;
        form.dataset.confirmed = '1';
        form.requestSubmit ? form.requestSubmit() : form.submit();
      });
    });
  });
})();

// ===== Nav verdichtet sich beim Scrollen =====
(() => {
  const nav = document.querySelector('.nav');
  if (!nav) return;
  const update = () => nav.classList.toggle('scrolled', window.scrollY > 8);
  update();
  window.addEventListener('scroll', update, { passive: true });
})();

// ===== Schritte-Linie zeichnet sich, wenn sichtbar =====
(() => {
  const steps = document.getElementById('steps');
  if (!steps || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(entries => {
    if (entries[0].isIntersecting) {
      steps.classList.add('drawn');
      io.disconnect();
    }
  }, { threshold: 0.25 });
  io.observe(steps);
})();

// ===== Job-Karten gestaffelt einblenden =====
(() => {
  document.querySelectorAll('.job-grid .reveal').forEach((card, i) => {
    card.style.transitionDelay = (i % 6) * 70 + 'ms';
  });
})();

// ===== Demo-Fenster: sanfter 3D-Tilt zur Maus =====
(() => {
  const wins = document.querySelectorAll('.demo-tilt');
  if (!wins.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!window.matchMedia('(pointer: fine)').matches) return;

  const items = [...wins].map(elem => ({ elem, tx: 0, ty: 0, cx: 0, cy: 0 }));
  let raf = null;

  const tick = () => {
    let active = false;
    for (const it of items) {
      it.cx += (it.tx - it.cx) * 0.08;
      it.cy += (it.ty - it.cy) * 0.08;
      it.elem.style.transform = `perspective(900px) rotateX(${it.cy}deg) rotateY(${it.cx}deg)`;
      if (Math.abs(it.tx - it.cx) > 0.01 || Math.abs(it.ty - it.cy) > 0.01) active = true;
    }
    raf = active ? requestAnimationFrame(tick) : null;
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };

  const hero = wins[0].closest('.hero') || document.body;
  hero.addEventListener('pointermove', e => {
    for (const it of items) {
      const r = it.elem.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / r.width;
      const dy = (e.clientY - (r.top + r.height / 2)) / r.height;
      it.tx = Math.max(-1, Math.min(1, dx)) * 5;
      it.ty = Math.max(-1, Math.min(1, dy)) * -5;
    }
    kick();
  });
  hero.addEventListener('pointerleave', () => {
    for (const it of items) { it.tx = 0; it.ty = 0; }
    kick();
  });
})();
