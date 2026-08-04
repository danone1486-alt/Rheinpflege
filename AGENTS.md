# AGENTS.md — Richtlinien für CleanTeam / Rheinpflege

Zentrale Arbeitsrichtlinien für alle KI-Agenten und Entwickler in diesem Projekt.
Diese Datei ist die verbindliche Quelle („Soul/Harness") — bei Widersprüchen gilt, was hier steht.

## Projekt

Vermittlungsplattform: Studierende reinigen für Pflege- und Senioreneinrichtungen.

- **Stack:** Node.js (>=18), Express 5, EJS-Views, better-sqlite3 (aktuell), Supabase (Ziel)
- **Start:** `npm run dev` (watch) bzw. `npm start` — Standardport **3201**
- **Struktur:**
  - `server.js` — kompletter Server inkl. Routen, Auth (Sessions + bcrypt), Uploads (multer)
  - `views/` — EJS-Templates
  - `public/` — statische Assets
  - `db/` — DB-Protokoll (Migrationen + Schema, siehe unten)
  - `data/` — lokale SQLite-DB (`cleaning.db`, nicht committen)
  - `uploads/` — hochgeladene Dateien (nicht committen)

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

- **Aktuell (Bestand):** SQLite via better-sqlite3, Schema inline in `server.js`
  (Tabellen: `users`, `jobs`, `applications`; Sessions über better-sqlite3-session-store).
- **Ziel:** Supabase — Projekt: https://uxrfieqeppvxugsivkyq.supabase.co
- Alle neuen DB-Arbeiten laufen gegen Supabase und werden nach obiger Richtlinie protokolliert.

## Umgebung & Secrets

- Konfiguration über `.env` (nie committen); committbare Vorlage: `.env.example`.
- Erwartete Variablen: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (sb_publishable_..., darf
  öffentlich sein), `SUPABASE_SECRET_KEY` (sb_secret_..., voller Zugriff),
  `SESSION_SECRET` (in Produktion Pflicht — Server verweigert sonst den Start), `PORT`, `NODE_ENV`.
- `SUPABASE_SECRET_KEY` ausschließlich serverseitig verwenden, niemals im Frontend.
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
- Sicherheits-Middleware (helmet, rate-limit, Session-Härtung) nicht entfernen oder abschwächen.
- Öffentliche Job-Daten: nur Stadt anzeigen, keine genauen Adressen (bestehende Konvention in `server.js`).
- Bestehenden Stil beibehalten: deutsche Kommentare/UI-Texte, Struktur von `server.js` respektieren.
- Keine neuen Abhängigkeiten ohne erkennbaren Bedarf.

## Arbeitsweise

- Änderungen klein und nachvollziehbar halten; Commits auf Deutsch, prägnant.
- Vor destruktiven Aktionen (Daten löschen, Tabellen droppen, Force-Push) immer rückfragen.
