-- Migration: 002_session_store
-- Datum: 2026-08-04
-- Typ: DDL
-- Beschreibung: Session-Tabelle für connect-pg-simple (Express-Sessions liegen
--   jetzt in Supabase statt lokal in SQLite — nötig für Vercel/Serverless,
--   wo kein persistentes Dateisystem existiert). Struktur wie von
--   connect-pg-simple erwartet (table.sql des Pakets). RLS aktiviert, damit
--   die Tabelle nicht über PostgREST (Publishable Key) lesbar ist — der
--   Zugriff läuft direkt über die Postgres-Verbindung (SUPABASE_DB_URL).
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

create table public.session (
  sid    varchar not null primary key,
  sess   json not null,
  expire timestamp(6) not null
);

create index idx_session_expire on public.session (expire);

alter table public.session enable row level security;
