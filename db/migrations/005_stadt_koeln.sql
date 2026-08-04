-- Migration: 005_stadt_koeln
-- Datum: 2026-08-04
-- Typ: DML
-- Beschreibung: Köln als aktive Stadt (Hochschulstadt) anlegen. Es existieren
--               bereits Einsätze und Studierende in Köln, die Stadt fehlte aber
--               in der Städte-Verwaltung (Stadtseite, Hilfe-Formular, Marquee).
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

insert into public.cities (name, slug, active, is_university_city)
values ('Köln', 'koeln', true, true)
on conflict (name) do nothing;
