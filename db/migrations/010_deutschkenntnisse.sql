-- Migration: 010_deutschkenntnisse
-- Datum: 2026-08-04
-- Typ: DDL
-- Beschreibung: Sprachniveau Deutsch (GER-Stufen A1–C2) im Bewerberprofil.
--               Entscheidend für die Vermittlung: Kundinnen und Kunden sind
--               häufig ältere Menschen — die Verständigung muss passen.
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

alter table public.users
  add column german_level text check (german_level in ('A1','A2','B1','B2','C1','C2'));
