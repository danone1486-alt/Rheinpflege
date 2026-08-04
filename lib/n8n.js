// n8n-Anbindung: Events als Webhook an n8n senden (fire-and-forget).
// Ohne N8N_WEBHOOK_URL werden Events nur geloggt — die App funktioniert weiter.
// Wie beim Mailer gilt: ein fehlgeschlagener Webhook darf nie einen Request abbrechen.

const WEBHOOK_URL = process.env.N8N_WEBHOOK_URL;

function notify(event, payload = {}) {
  const body = { event, payload, sentAt: new Date().toISOString() };
  if (!WEBHOOK_URL) {
    console.log(`[n8n] (keine N8N_WEBHOOK_URL) Event unterdrückt: ${event}`);
    return;
  }
  fetch(WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
    .then(res => {
      if (!res.ok) console.error(`[n8n] Webhook ${res.status} für Event ${event}`);
    })
    .catch(err => console.error(`[n8n] Webhook fehlgeschlagen (${event}):`, err.message));
}

module.exports = { notify };
