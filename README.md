# CleanTeam — Sorgfalt, vermittelt.

Vermittlungsplattform für Reinigungseinsätze in Pflege- und Senioreneinrichtungen.
Studierende bewerben sich mit Foto und Lebenslauf, das Team prüft jedes Profil persönlich
und teilt per **Drag & Drop** passende Personen den Einsätzen zu.

## Das Geschäftsmodell in der Software

1. **Bewerbung** — Studierende registrieren sich (Foto + Lebenslauf, PDF). Profil ist zunächst `pending`.
2. **Prüfung** — Admin schaltet Profile im Dashboard frei oder lehnt ab. Nur seriöse Bewerbungen kommen durch.
3. **Einsätze mit Standort-Diskretion** — Admin legt Einsätze über die **Standortsuche** (OpenStreetMap) an.
   Die exakte Adresse bleibt intern; Studierende sehen öffentlich **nur die Stadt** (z. B. „Koblenz“).
4. **Interesse aktivieren** — Studierende melden per Klick Interesse an einem Einsatz.
5. **Vermittlung** — Im Board (`/admin/board`) zieht der Admin Interessenten per Drag & Drop auf den Einsatz.
   **Erst nach der Einteilung** sieht die Person die genaue Adresse in ihrem Bereich.

## Stack

Node.js (≥18) · Express 5 · Supabase (PostgreSQL) · EJS · reines CSS/JS ohne Build-Schritt · Vercel-ready.

**Neu:** Sessions laufen jetzt über PostgreSQL (`connect-pg-simple`) statt SQLite — fertig für Vercel-Deployment!

## Lokal starten

```bash
npm install
cp .env.example .env      # Werte setzen (SESSION_SECRET, ADMIN_PASSWORD!)
npm start                 # bzw. npm run dev (Auto-Reload)
```

App: http://localhost:3201 · Admin-Login mit `ADMIN_EMAIL` / `ADMIN_PASSWORD` aus der `.env`.

Frischer Start: `data/` und `uploads/` löschen — Schema und Admin-Konto werden beim Start neu angelegt.

## Produktion

### Auf Vercel deployen (empfohlen)
Siehe **[VERCEL_SETUP.md](./VERCEL_SETUP.md)** für Schritt-für-Schritt-Anleitung:
- Repo mit Vercel verbinden
- Env-Vars setzen (SESSION_SECRET, SUPABASE_DB_URL, etc.)
- Session-Tabelle in Supabase anlegen
- Deploy! 🚀

Technische Details: **[VERCEL_MIGRATION.md](./VERCEL_MIGRATION.md)**

### Alternativ: Self-Hosted
- `NODE_ENV=production` setzen — ohne `SESSION_SECRET` startet der Server dann bewusst **nicht**.
- Hinter nginx/Caddy mit TLS betreiben und `TRUST_PROXY=1` setzen (Secure-Cookies).
- Prozess-Manager verwenden, z. B. `pm2 start server.js --name cleanteam` oder eine systemd-Unit.
- Backup: Supabase-Datenbank regelmäßig sichern (inklusive Session-Tabelle).

### Eingebaute Sicherheitsmaßnahmen

- **helmet** mit strikter CSP, HSTS, Frame-Schutz
- **Rate-Limiting** auf Login/Registrierung (20 Versuche / 15 min) und Admin-API
- bcrypt (Cost 12), Session-Regeneration beim Login, httpOnly/sameSite-Cookies, SQLite-Session-Store
- Upload-Validierung (nur JPG/PNG/WebP bzw. PDF, max. 5 MB), zufällige Dateinamen
- **Uploads liegen außerhalb von `public/`** — Fotos/Lebensläufe sind nur für Admin und die Person selbst abrufbar
- Parametrisierte SQL-Statements, generische Login-Fehlermeldungen (kein User-Enumeration)

### Standortsuche

Die Adresssuche im Admin läuft über einen serverseitigen Proxy zu **Nominatim (OpenStreetMap)** —
kein API-Key nötig. Bitte fair nutzen (Nominatim-Policy: max. 1 Anfrage/Sekunde; die Suche
debounced client-seitig mit 350 ms).

## Rechtlicher Hinweis vor dem Launch

Für den öffentlichen Betrieb in Deutschland brauchst du noch: **Impressum**, **Datenschutzerklärung**
(DSGVO — es werden Bewerberdaten inkl. Foto/Lebenslauf verarbeitet) und je nach Modell
(Arbeitnehmerüberlassung vs. Dienstleistungsvertrag) ggf. eine **AÜG-Erlaubnis**. Bitte anwaltlich prüfen lassen.
