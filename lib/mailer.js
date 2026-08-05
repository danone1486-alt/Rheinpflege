// Transaktions-E-Mails über Brevo (https://developers.brevo.com/reference/sendtransacemail)
// Ohne BREVO_API_KEY werden Mails nur geloggt (Entwicklung) — die App funktioniert weiter.

const API_KEY = process.env.BREVO_API_KEY;
const SENDER = {
  email: process.env.BREVO_SENDER_EMAIL || 'noreply@cleanteam.local',
  name: process.env.BREVO_SENDER_NAME || 'CleanTeam',
};

async function sendMail({ to, toName, subject, html }) {
  if (!API_KEY) {
    console.log(`[mailer] (kein BREVO_API_KEY) Mail unterdrückt: "${subject}" an ${to}`);
    return;
  }
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': API_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: SENDER,
      to: [{ email: to, name: toName || undefined }],
      subject,
      htmlContent: html,
    }),
  });
  if (!res.ok) {
    throw new Error(`Brevo ${res.status}: ${await res.text()}`);
  }
}

// Fire-and-forget: Mailversand darf den Request nie blockieren oder scheitern lassen
function sendInBackground(mail) {
  sendMail(mail).catch(err => console.error('[mailer] Versand fehlgeschlagen:', err.message));
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const layout = body => `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1a1a1a">
    <h2 style="color:#0f766e">CleanTeam</h2>
    ${body}
    <p style="color:#777;font-size:12px;margin-top:32px">
      Diese E-Mail wurde automatisch versendet. Bei Fragen antworte einfach auf diese Nachricht.
    </p>
  </div>`;

module.exports = {
  registrationReceived(user) {
    sendInBackground({
      to: user.email, toName: user.name,
      subject: 'Deine Bewerbung bei CleanTeam ist eingegangen',
      html: layout(`
        <p>Hallo ${esc(user.name)},</p>
        <p>danke für deine Bewerbung! Wir prüfen dein Profil und melden uns
           innerhalb von 24 Stunden bei dir.</p>`),
    });
  },

  profileApproved(user, loginUrl) {
    sendInBackground({
      to: user.email, toName: user.name,
      subject: 'Dein CleanTeam-Profil ist freigeschaltet 🎉',
      html: layout(`
        <p>Hallo ${esc(user.name)},</p>
        <p>dein Profil wurde freigeschaltet! Du kannst dich jetzt anmelden und
           dein Interesse für Einsätze in deiner Nähe aktivieren:</p>
        <p><a href="${esc(loginUrl)}" style="color:#0f766e">Jetzt anmelden</a></p>`),
    });
  },

  profileRejected(user) {
    sendInBackground({
      to: user.email, toName: user.name,
      subject: 'Deine Bewerbung bei CleanTeam',
      html: layout(`
        <p>Hallo ${esc(user.name)},</p>
        <p>vielen Dank für dein Interesse an CleanTeam. Leider können wir deine
           Bewerbung derzeit nicht berücksichtigen.</p>`),
    });
  },

  assigned(user, job) {
    sendInBackground({
      to: user.email, toName: user.name,
      subject: `Du bist eingeteilt: ${job.title}`,
      html: layout(`
        <p>Hallo ${esc(user.name)},</p>
        <p>du wurdest für folgenden Auftrag eingeteilt:</p>
        <table style="border-collapse:collapse;font-size:14px">
          <tr><td style="padding:4px 12px 4px 0;color:#555">Auftrag</td><td><strong>${esc(job.title)}</strong></td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#555">Adresse</td><td>${esc(job.address)}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#555">Arbeitszeiten</td><td>${esc(job.schedule)}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#555">Vergütung</td><td>${Number(job.hourly_pay).toFixed(2).replace('.', ',')} €/Std.</td></tr>
        </table>
        <p>Alle Details findest du in deinem Profil. Bitte melde dich, falls du
           den Termin nicht wahrnehmen kannst.</p>`),
    });
  },

  passwordReset(user, resetUrl) {
    sendInBackground({
      to: user.email, toName: user.name,
      subject: 'Passwort zurücksetzen – CleanTeam',
      html: layout(`
        <p>Hallo ${esc(user.name)},</p>
        <p>du (oder jemand anderes) hast das Zurücksetzen deines Passworts angefordert.
           Der Link ist <strong>1 Stunde</strong> gültig:</p>
        <p><a href="${esc(resetUrl)}" style="color:#0f766e">Neues Passwort festlegen</a></p>
        <p>Falls du das nicht warst, kannst du diese E-Mail ignorieren —
           dein Passwort bleibt unverändert.</p>`),
    });
  },

  // Vertretung: Angebot an mögliche Übernehmer:innen (wer zuerst zusagt, übernimmt)
  substitutionOffer(user, job, workDate, profileUrl) {
    sendInBackground({
      to: user.email, toName: user.name,
      subject: `Vertretung gesucht: ${job.title} (${job.city})`,
      html: layout(`
        <p>Hallo ${esc(user.name)},</p>
        <p>für den Auftrag <strong>${esc(job.title)}</strong> in ${esc(job.city)} wird kurzfristig
           eine Vertretung gesucht${job.weekday ? ` (${esc(job.weekday)}${job.start_time ? ', ' + esc(String(job.start_time).slice(0, 5)) + ' Uhr' : ''})` : ''}.</p>
        <p><strong>Wer zuerst zusagt, übernimmt den Termin.</strong></p>
        <p><a href="${esc(profileUrl)}" style="color:#0f766e">Jetzt im Profil ansehen und übernehmen</a></p>`),
    });
  },

  substitutionNeededAdminNotice(adminEmail, info) {
    sendInBackground({
      to: adminEmail,
      subject: `Vertretung nötig: Auftrag #${info.jobId} am ${info.workDate}`,
      html: layout(`
        <p><strong>${esc(info.studentName)}</strong> hat den Termin am ${esc(info.workDate)} abgesagt.</p>
        <p>Bitte im Dashboard unter „Vertretung" eine Anfrage an passende Personen senden.</p>`),
    });
  },

  substitutionFilledAdminNotice(adminEmail, info) {
    sendInBackground({
      to: adminEmail,
      subject: `Vertretung übernommen: ${info.jobTitle}`,
      html: layout(`
        <p><strong>${esc(info.name)}</strong> übernimmt den Termin am ${esc(info.workDate)}
           für „${esc(info.jobTitle)}". Die Zuweisung wurde automatisch gesetzt.</p>`),
    });
  },

  // Kunden-Funnel: Bestätigung an den Anfragenden (nur wenn E-Mail angegeben)
  leadReceived(lead) {
    sendInBackground({
      to: lead.email, toName: lead.name,
      subject: 'Ihre Anfrage bei CleanTeam ist eingegangen',
      html: layout(`
        <p>Guten Tag ${esc(lead.name)},</p>
        <p>vielen Dank für Ihre Anfrage! Wir rufen Sie <strong>innerhalb von 24 Stunden</strong>
           unter ${esc(lead.phone)} an, besprechen Ihren Bedarf und finden eine
           passende Hilfe in ${esc(lead.city)}.</p>
        <p>Sie müssen nichts weiter tun — wir kümmern uns um alles,
           auf Wunsch auch um die Abrechnung mit der Pflegekasse.</p>`),
    });
  },

  newLeadAdminNotice(adminEmail, lead) {
    sendInBackground({
      to: adminEmail,
      subject: `Neue Kundenanfrage: ${lead.name} (${lead.city})`,
      html: layout(`
        <p>Neue Anfrage über den Kunden-Funnel:</p>
        <table style="border-collapse:collapse;font-size:14px">
          <tr><td style="padding:4px 12px 4px 0;color:#555">Name</td><td><strong>${esc(lead.name)}</strong></td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#555">Telefon</td><td>${esc(lead.phone)}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#555">Stadt</td><td>${esc(lead.city)}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#555">Hilfebedarf</td><td>${esc((lead.needs || []).join(', ') || '—')}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#555">Pflegegrad</td><td>${lead.care_level ? esc(lead.care_level) : '—'}</td></tr>
        </table>
        <p>Bitte innerhalb von 24 Stunden zurückrufen und den Status im Dashboard pflegen.</p>`),
    });
  },

  newRegistrationAdminNotice(adminEmail, user) {
    sendInBackground({
      to: adminEmail,
      subject: `Neue Bewerbung: ${user.name}`,
      html: layout(`
        <p>Neue Bewerbung eingegangen:</p>
        <p><strong>${esc(user.name)}</strong> (${esc(user.email)})${user.city ? ', ' + esc(user.city) : ''}</p>
        <p>Bitte im Dashboard prüfen und freischalten.</p>`),
    });
  },
};
