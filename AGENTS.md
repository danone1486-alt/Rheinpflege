# AGENTS.md — Richtlinien für CleanTeam / Rheinpflege

Zentrale Arbeitsrichtlinien für alle KI-Agenten und Entwickler in diesem Projekt.
Diese Datei ist die verbindliche Quelle („Soul/Harness") — bei Widersprüchen gilt, was hier steht.

## Projekt

Vermittlungsplattform: Studierende reinigen für Pflege- und Senioreneinrichtungen.

- **Stack:** Node.js (>=18), Express 5, EJS-Views, **Supabase (Postgres)** als Datenbank,
  **Brevo** für Transaktions-E-Mails, Sessions in Postgres (connect-pg-simple),
  Deployment auf **Vercel** (Serverless — server.js exportiert die App, kein listen())
- **Start:** `npm run dev` (watch) bzw. `npm start` — Standardport **3201**
- **Struktur:**
  - `server.js` — kompletter Server inkl. Routen und Uploads (multer).
    Anmeldung über **Supabase Auth** (signInWithPassword / admin.createUser);
    `public.users` ist reine Profil-Tabelle (auth_id → auth.users). Passwort-Reset:
    eigener Token-Flow (`/forgot`, `/reset/:token`), Mail via Brevo, Passwort
    setzt `auth.admin.updateUserById`. Express-Session bleibt für den Login-Zustand
    (SESSION_SECRET weiterhin Pflicht).
  - `lib/supabase.js` — serverseitiger Supabase-Client (Secret Key)
  - `lib/mailer.js` — Brevo-Mailversand (fire-and-forget; ohne API-Key nur Logging)
  - `scripts/migrate.js` — Migrations-Runner (`npm run migrate`, braucht `SUPABASE_DB_URL`)
  - `lib/storage.js` — Datei-Uploads nach Supabase Storage (inkl. Bild-Kompression)
  - `views/` — EJS-Templates
  - `public/` — statische Assets
  - `db/` — DB-Protokoll (Migrationen + Schema, siehe unten)
  - `uploads/` — NUR noch Alt-Dateien aus der Zeit vor Supabase Storage
    (Lese-Fallback in `serveUserFile`; nicht committen, keine neuen Dateien dorthin)

## Datenbank-Richtlinie (verbindlich)

**Jedes DB-Skript — DDL und DML — wird im Repo protokolliert. Ohne Ausnahme.**

1. Kein SQL wird ausgeführt oder vorgeschlagen, ohne es als Migration in
   `db/migrations/NNN_beschreibung.sql` abzulegen (chronologisch nummeriert).
2. Jedes Skript trägt einen Kommentarkopf: Migration-Name, Datum, Typ (DDL/DML),
   Beschreibung, Status (ausgeführt/offen). Format: siehe `db/README.md`.
3. Nach jeder Schemaänderung wird `db/schema.sql` auf den aktuellen
   **Gesamtstand** gebracht — diese Datei spiegelt immer den Ist-Zustand der DB.
4. Ausgeführte Migrationen werden nie nachträglich geändert; Korrekturen sind
   neue Migrationen.
5. Seeds und Stammdaten (DML) gelten ebenfalls als Migrationen.

### Datenbank-Stand

- **Supabase (Postgres)** — Projekt: https://uxrfieqeppvxugsivkyq.supabase.co
  - Tabellen `users`, `jobs`, `applications` + View `jobs_overview` (siehe `db/schema.sql`)
  - RLS auf allen Tabellen aktiviert, keine Policies — Zugriff ausschließlich
    serverseitig über den Secret Key (`lib/supabase.js`)
  - E-Mails sind `citext` (case-insensitive), `active` ist boolean
- Migrationen ausführen: `npm run migrate` (braucht `SUPABASE_DB_URL` in `.env`)
  oder das Skript aus `db/migrations/` im Supabase SQL-Editor ausführen —
  danach den Status-Kommentar im Skript auf „ausgeführt" setzen.
- **Sessions** liegen in Supabase (`session`-Tabelle, connect-pg-simple über `SUPABASE_DB_URL`).
- **Uploads** (Fotos/CVs) liegen in Supabase Storage (Bucket `uploads`, privat;
  wird beim Bootstrap automatisch angelegt). Alt-Dateien liegen noch lokal in `uploads/`.

## Umgebung & Secrets

- Konfiguration über `.env` (nie committen); committbare Vorlage: `.env.example`.
- Erwartete Variablen: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (sb_publishable_..., darf
  öffentlich sein), `SUPABASE_SECRET_KEY` (sb_secret_..., voller Zugriff),
  `SUPABASE_DB_URL` (nur für `npm run migrate`), `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`,
  `BREVO_SENDER_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `BASE_URL`,
  `SESSION_SECRET` (in Produktion Pflicht — Server verweigert sonst den Start), `PORT`, `NODE_ENV`.
- `SUPABASE_SECRET_KEY` und `SUPABASE_DB_URL` ausschließlich serverseitig verwenden, niemals im Frontend.
- E-Mail-Versand nur über `lib/mailer.js` (fire-and-forget) — Mailfehler dürfen nie einen Request abbrechen.
- Neue Env-Variablen immer auch in `.env.example` nachziehen.

## Coding-Richtlinien

- **Grundsatz: Immer nach Best Practices entwickeln.** Im Zweifel die etablierte,
  saubere Lösung wählen statt Quick-and-dirty — das gilt für Code, Datenbank,
  Sicherheit und Projektstruktur gleichermaßen. Konkret heißt das u. a.:
  - Eingaben validieren, Fehler sauber behandeln (kein stilles Verschlucken)
  - Parametrisierte Queries, niemals SQL-Strings zusammenbauen
  - Keine Secrets im Code — alles über `.env`
  - Keine Duplizierung: bestehende Funktionen/Muster wiederverwenden (DRY)
  - Lesbarkeit vor Cleverness; sprechende Namen; kleine, fokussierte Funktionen
- **Datei-Uploads (verbindlich):** Alle Uploads gehen ausschließlich über
  `lib/storage.js` nach Supabase Storage (Bucket `uploads`, privat — Auslieferung
  nur über Auth-Routen). **Bilder werden vor dem Upload immer auf Qualität 80
  komprimiert** (sharp → WebP, max. 1200 px Kantenlänge). Diese Regel gilt auch
  für alle künftigen Upload-Features (z. B. Signaturen, Leistungsnachweise,
  Rechnungs-Anhänge): niemals unkomprimierte Bilder in den Storage; neue
  Upload-Arten bekommen eine eigene Funktion in `lib/storage.js` nach dem Muster
  von `uploadPhoto`.
- Sicherheits-Middleware (helmet, rate-limit, Session-Härtung) nicht entfernen oder abschwächen.
- **CSRF (verbindlich):** Alle schreibenden Requests werden serverseitig gegen das
  Session-Token geprüft. Jedes neue HTML-Formular braucht
  `<input type="hidden" name="_csrf" value="<%= csrf %>">`, jeder neue Fetch-Aufruf
  den Header `x-csrf-token` (Token aus `<meta name="csrf">`). Multipart-Formulare
  prüfen das Token in der Route nach dem Multer-Parsing (Muster: `/register`).
- Öffentliche Job-Daten: nur Stadt anzeigen, keine genauen Adressen (bestehende Konvention in `server.js`).
- Bestehenden Stil beibehalten: deutsche Kommentare/UI-Texte, Struktur von `server.js` respektieren.
- Keine neuen Abhängigkeiten ohne erkennbaren Bedarf.

## Arbeitsweise

- Änderungen klein und nachvollziehbar halten; Commits auf Deutsch, prägnant.
- Vor destruktiven Aktionen (Daten löschen, Tabellen droppen, Force-Push) immer rückfragen.
