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

// ===== Bestätigungsdialoge (data-confirm auf Formularen) =====
(() => {
  document.querySelectorAll('form[data-confirm]').forEach(form => {
    form.addEventListener('submit', e => {
      if (!window.confirm(form.dataset.confirm)) e.preventDefault();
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
