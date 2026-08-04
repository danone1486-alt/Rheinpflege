-- Migration: 004_kunden_leads_staedte
-- Datum: 2026-08-04
-- Typ: DDL + DML (Seed Städte)
-- Beschreibung: Kunden-Funnel (Phase 1) — Tabellen cities, leads, customers;
--               jobs erhält optionale Kundenzuordnung (customer_id).
--               Seed: Städte der Rhein-Mosel-Region für Stadt-Seiten & Marquee.
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

-- cities — aktive Standorte (steuert Stadt-Seiten, Marquee, Auswahllisten)
create table public.cities (
  id                  bigint generated always as identity primary key,
  name                text not null unique,
  slug                text not null unique,
  active              boolean not null default true,
  is_university_city  boolean not null default false,
  created_at          timestamptz not null default now()
);

-- leads — Anfragen aus dem Kunden-Funnel (/hilfe), kein Login
create table public.leads (
  id          bigint generated always as identity primary key,
  name        text not null,
  phone       text not null,
  email       citext,
  city        text not null,
  needs       text[] not null default '{}',   -- z. B. {Haushalt,Einkauf,Begleitung,Gesellschaft}
  care_level  smallint check (care_level between 1 and 5),  -- Pflegegrad, optional
  message     text not null default '',
  source      text not null default 'website',
  status      text not null default 'new' check (status in ('new','contacted','won','lost')),
  created_at  timestamptz not null default now()
);

create index idx_leads_status on public.leads(status);

-- customers — Kunden (Privatpersonen mit Pflegegrad oder Einrichtungen), kein Login
create table public.customers (
  id              bigint generated always as identity primary key,
  name            text not null,
  phone           text not null default '',
  email           citext,
  city            text not null,
  address         text not null default '',   -- vertraulich, wie bei jobs
  lat             double precision,
  lng             double precision,
  kind            text not null default 'privat' check (kind in ('privat','einrichtung')),
  care_level      smallint check (care_level between 1 and 5),
  budget_monthly  numeric(7,2),               -- z. B. 131.00 (Entlastungsbetrag § 45b)
  needs           text[] not null default '{}',
  notes           text not null default '',
  lead_id         bigint references public.leads(id) on delete set null,
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);

-- jobs — optionale Zuordnung zu einem Kunden (Alltagshilfe-Einsätze)
alter table public.jobs
  add column customer_id bigint references public.customers(id) on delete set null;

-- RLS: wie überall — alles dicht, Zugriff nur serverseitig (Secret Key)
alter table public.cities    enable row level security;
alter table public.leads     enable row level security;
alter table public.customers enable row level security;

-- Seed: Städte (Rhein-Mosel-Region, wie bisher im Marquee)
insert into public.cities (name, slug, active, is_university_city) values
  ('Koblenz',   'koblenz',   true,  true),
  ('Mainz',     'mainz',     true,  true),
  ('Andernach', 'andernach', true,  false),
  ('Cochem',    'cochem',    true,  false),
  ('Bingen',    'bingen',    true,  true),
  ('Wiesbaden', 'wiesbaden', true,  true),
  ('Mayen',     'mayen',     true,  false),
  ('Neuwied',   'neuwied',   true,  false),
  ('Bonn',      'bonn',      true,  true),
  ('Lahnstein', 'lahnstein', true,  false);
