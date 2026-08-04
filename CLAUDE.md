# CLAUDE.md

Die verbindlichen Projekt-Richtlinien stehen in **[AGENTS.md](AGENTS.md)** — immer zuerst lesen und befolgen.

Kurzfassung der wichtigsten Regel: Jedes DB-Skript (DDL und DML) wird in
`db/migrations/` protokolliert und `db/schema.sql` auf dem aktuellen Gesamtstand
gehalten. Kein SQL gegen Supabase ohne Ablage im Repo. Details: `db/README.md`.
