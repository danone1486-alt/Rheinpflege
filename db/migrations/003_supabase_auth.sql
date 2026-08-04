-- Migration: 003_supabase_auth
-- Datum: 2026-08-04
-- Typ: DDL + DML
-- Beschreibung: Umstellung der Anmeldung auf Supabase Auth.
--   Passwörter liegen ab jetzt in auth.users (von Supabase verwaltet);
--   public.users wird zur reinen Profil-Tabelle und per auth_id verknüpft.
--   Eigene Passwort-Reset-Tokens (Versand über Brevo, Verifikation serverseitig).
--   DML: Test-Studierende und Interessensmeldungen werden entfernt — sie haben
--   keine auth.users-Einträge und könnten sich nie mehr anmelden. Das
--   Admin-Konto bleibt; seine auth_id setzt der Server-Bootstrap (ensureAdmin).
-- Status: ausgeführt am 2026-08-04 (manuell im SQL-Editor; im Protokoll nachgetragen)

-- Testdaten bereinigen (Studierende ohne Auth-Konto sind nach der Umstellung unbrauchbar)
delete from public.applications;
delete from public.users where role = 'student';

alter table public.users
  add column auth_id uuid unique references auth.users(id) on delete cascade,
  add column reset_token_hash    text,
  add column reset_token_expires timestamptz;

-- Passwörter verwaltet ab jetzt ausschließlich Supabase Auth
alter table public.users drop column password;
