-- Migration: 011_lohn_allergien
-- Datum: 2026-08-04
-- Typ: DDL + DML
-- Beschreibung: Entscheidungen aus dem Gründer-Gespräch:
--   - Einheitlicher Standard-Stundenlohn (16,00 €) je Angestellte:r,
--     individuell anpassbar (Bonus für bewährte Kräfte, z. B. +1 €).
--     Der Verdienst berechnet sich ab jetzt aus dem Personenlohn,
--     nicht aus dem Auftrags-Satz.
--   - Allergien-Angabe im Bewerberprofil (wichtig fürs Matching,
--     z. B. Tierhaarallergie bei Kunden mit Haustieren).
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

alter table public.users
  add column hourly_wage numeric(5,2) check (hourly_wage between 12.82 and 60),
  add column allergies   text not null default '';

-- Bestehende Angestellte auf den Standardlohn setzen
update public.users set hourly_wage = 16.00 where role = 'student';
