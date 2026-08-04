-- Migration: 001_initial_schema
-- Datum: 2026-08-04
-- Typ: DDL
-- Beschreibung: Initiales Schema für Supabase (Postgres) — Umzug von lokalem SQLite.
--   Tabellen users, jobs, applications; View jobs_overview mit Interessenten-/
--   Zuweisungs-Zählern; RLS aktiviert (kein Policy-Zugriff für anon — Zugriff
--   erfolgt ausschließlich serverseitig über den Secret Key).
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

-- Case-insensitive E-Mails (Ersatz für SQLite COLLATE NOCASE)
create extension if not exists citext;

-- ------------------------------------------------------------
-- users
-- ------------------------------------------------------------
create table public.users (
  id          bigint generated always as identity primary key,
  name        text not null,
  email       citext not null unique,
  phone       text,
  password    text not null,
  role        text not null default 'student' check (role in ('student','admin')),
  status      text not null default 'pending' check (status in ('pending','approved','rejected')),
  city        text,
  photo_path  text,
  cv_path     text,
  created_at  timestamptz not null default now()
);

-- ------------------------------------------------------------
-- jobs
-- ------------------------------------------------------------
create table public.jobs (
  id            bigint generated always as identity primary key,
  title         text not null,
  description   text not null default '',
  category      text not null default 'Unterhaltsreinigung',
  city          text not null,               -- öffentlich sichtbar (nur Stadt!)
  address       text not null default '',    -- vertraulich, erst nach Zuweisung sichtbar
  lat           double precision,
  lng           double precision,
  hourly_pay    numeric(5,2) not null default 15.00,
  schedule      text not null default '',
  max_students  integer not null default 3 check (max_students between 1 and 20),
  requirements  text not null default '',
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

-- ------------------------------------------------------------
-- applications (Interessensmeldungen & Zuweisungen)
-- ------------------------------------------------------------
create table public.applications (
  id           bigint generated always as identity primary key,
  job_id       bigint not null references public.jobs(id) on delete cascade,
  student_id   bigint not null references public.users(id) on delete cascade,
  status       text not null default 'interested' check (status in ('interested','assigned')),
  created_at   timestamptz not null default now(),
  assigned_at  timestamptz,
  unique (job_id, student_id)
);

create index idx_applications_job     on public.applications(job_id);
create index idx_applications_student on public.applications(student_id);

-- ------------------------------------------------------------
-- View: Jobs inkl. Zähler (ersetzt die SQLite-Subqueries)
-- security_invoker, damit die View RLS NICHT umgeht
-- ------------------------------------------------------------
create view public.jobs_overview
  with (security_invoker = true) as
select
  j.*,
  (select count(*) from public.applications a where a.job_id = j.id and a.status = 'interested') as interested_count,
  (select count(*) from public.applications a where a.job_id = j.id and a.status = 'assigned')   as assigned_count
from public.jobs j;

-- ------------------------------------------------------------
-- Row Level Security: alles dicht — kein Zugriff über den
-- Publishable Key. Der Express-Server nutzt den Secret Key
-- (Service Role), der RLS umgeht.
-- ------------------------------------------------------------
alter table public.users        enable row level security;
alter table public.jobs         enable row level security;
alter table public.applications enable row level security;
