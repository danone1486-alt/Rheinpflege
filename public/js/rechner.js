// Budget-Rechner (/hilfe): Entlastungsbetrag → Stunden pro Monat
// Budget & Stundensatz kommen aus data-Attributen der .calc-Karte (leicht anpassbar).
(() => {
  const calc = document.querySelector('.calc');
  const grad = document.getElementById('calcGrad');
  const hoursEl = document.getElementById('calcHours');
  const textEl = document.getElementById('calcText');
  if (!calc || !grad || !hoursEl || !textEl) return;

  const budget = parseFloat(calc.dataset.budget) || 131;
  const rate = parseFloat(calc.dataset.rate) || 32.9;
  const hours = Math.round(budget / rate);
  const euro = budget.toFixed(0);

  const update = () => {
    const g = parseInt(grad.value, 10);
    if (g >= 1) {
      hoursEl.textContent = hours;
      textEl.innerHTML =
        `Mit Pflegegrad ${g} stehen Ihnen <strong>${euro} € pro Monat</strong> zu ` +
        `(Entlastungsbetrag § 45b SGB XI) — das sind rund <strong>${hours} Stunden Hilfe</strong>, ` +
        `in der Regel <strong>ohne Eigenanteil</strong>.`;
    } else {
      hoursEl.textContent = 'flexibel';
      textEl.innerHTML =
        'Auch ohne Pflegegrad helfen wir Ihnen gern — als Privatzahler buchen Sie ' +
        'so viele Stunden, wie Sie möchten. <strong>Tipp:</strong> Wir beraten Sie im Erstgespräch, ' +
        'ob sich ein Pflegegrad-Antrag für Sie lohnt.';
    }
    hoursEl.parentElement.classList.toggle('is-text', !(parseInt(grad.value, 10) >= 1));
    calc.classList.remove('bump');
    void calc.offsetWidth; // Animation neu starten
    calc.classList.add('bump');
  };

  grad.addEventListener('change', update);

  // Pflegegrad & Bedarf aus dem Rechner in das Anfrage-Formular übernehmen
  const leadGrad = document.getElementById('leadGrad');
  if (leadGrad) {
    grad.addEventListener('change', () => {
      leadGrad.value = parseInt(grad.value, 10) >= 1 ? grad.value : '';
    });
  }
  document.querySelectorAll('#calcNeeds input').forEach(box => {
    box.addEventListener('change', () => {
      const target = document.querySelector(`#leadNeeds input[value="${CSS.escape(box.value)}"]`);
      if (target) target.checked = box.checked;
    });
  });
})();
