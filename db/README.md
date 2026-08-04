# Datenbank-Protokoll (Supabase)

Projekt: https://uxrfieqeppvxugsivkyq.supabase.co

Jede Änderung an der Datenbank (DDL **und** DML) wird hier protokolliert, damit der
aktuelle Stand der DB jederzeit direkt im Repo nachvollziehbar ist.

## Struktur

- `schema.sql` — der **aktuelle Gesamtstand** des Schemas (alle Tabellen, Indizes,
  Policies, Funktionen, Trigger). Wird bei jeder Schemaänderung mitgepflegt.
- `migrations/` — chronologisch nummerierte Skripte, genau so wie sie in Supabase
  ausgeführt wurden. Format: `NNN_kurzbeschreibung.sql`
  (z. B. `001_create_users.sql`, `002_seed_services.sql`).
- Seed-/Stammdaten (DML) sind ebenfalls Migrationen und werden im Kopf des Skripts
  als `-- Typ: DML` gekennzeichnet.

## Regeln

1. Kein SQL wird in Supabase ausgeführt, ohne dass es zuerst (oder gleichzeitig)
   als Migrationsskript in `migrations/` abgelegt wird.
2. Nach jeder DDL-Migration wird `schema.sql` auf den neuen Gesamtstand gebracht.
3. Jedes Skript beginnt mit einem Kommentarkopf:
   ```sql
   -- Migration: 001_create_users
   -- Datum: 2026-08-04
   -- Typ: DDL | DML
   -- Beschreibung: ...
   -- Status: ausgeführt am <Datum> | offen
   ```
4. Ausgeführte Skripte werden nicht mehr verändert — Korrekturen sind neue Migrationen.
