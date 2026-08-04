-- Migration: 007_arbeitstage
-- Datum: 2026-08-04
-- Typ: DDL
-- Beschreibung: Angestellte pflegen ihre Verfügbarkeit selbst im Profil:
--               Arbeitstage (Mo–So) als Array; Zeitkontingent (weekly_hours,
--               bereits vorhanden) wird im 0,5-Stunden-Takt gepflegt.
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

alter table public.users
  add column work_days text[] not null default '{}';  -- z. B. {Mo,Mi,Fr}
