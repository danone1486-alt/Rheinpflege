-- Migration: 009_staedte_koordinaten
-- Datum: 2026-08-04
-- Typ: DDL + DML
-- Beschreibung: Städte bekommen Koordinaten für die echte interaktive Karte
--               (Jobangebote & Vermittlungs-Board). Bestehende Städte werden
--               mit ihren Stadtzentren befüllt; neue Städte geocodiert der
--               Server beim Anlegen automatisch (Nominatim).
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

alter table public.cities
  add column lat double precision,
  add column lng double precision;

update public.cities set lat = 50.3569, lng = 7.5890 where slug = 'koblenz';
update public.cities set lat = 49.9929, lng = 8.2473 where slug = 'mainz';
update public.cities set lat = 50.4397, lng = 7.4017 where slug = 'andernach';
update public.cities set lat = 50.1469, lng = 7.1660 where slug = 'cochem';
update public.cities set lat = 49.9667, lng = 7.8997 where slug = 'bingen';
update public.cities set lat = 50.0782, lng = 8.2398 where slug = 'wiesbaden';
update public.cities set lat = 50.3283, lng = 7.2224 where slug = 'mayen';
update public.cities set lat = 50.4284, lng = 7.4607 where slug = 'neuwied';
update public.cities set lat = 50.7374, lng = 7.0982 where slug = 'bonn';
update public.cities set lat = 50.3005, lng = 7.6052 where slug = 'lahnstein';
update public.cities set lat = 50.9375, lng = 6.9603 where slug = 'koeln';
