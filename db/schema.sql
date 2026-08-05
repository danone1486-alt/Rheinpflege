-- ============================================================
-- CleanTeam / Rheinpflege — Aktueller DB-Gesamtstand (Supabase)
-- Projekt: https://uxrfieqeppvxugsivkyq.supabase.co
-- Stand: 2026-08-04 (nach Migration 012)
-- ============================================================
-- Dieses File spiegelt immer den aktuellen Stand der Datenbank wider.
-- Details zur Pflege: siehe db/README.md

create extension if not exists citext;

-- users — Profile für Angestellte (intern role 'student') & Admin (Vermittler)
-- Passwörter verwaltet Supabase Auth (auth.users); Verknüpfung über auth_id
create table public.users (
  id                  bigint generated always as identity primary key,
  name                text not null,
  email               citext not null unique,
  phone               text,
  role                text not null default 'student' check (role in ('student','admin')),
  status              text not null default 'pending' check (status in ('pending','approved','rejected','blocked')),
  city                text,
  photo_path          text,
  cv_path             text,
  weekly_hours        numeric(4,1) check (weekly_hours > 0 and weekly_hours <= 40),  -- Zeitkontingent Std./Woche (0,5er-Takt)
  availability        text not null default '',   -- Verfügbarkeit (z. B. "vormittags")
  german_level        text check (german_level in ('A1','A2','B1','B2','C1','C2')),  -- Sprachniveau Deutsch (GER)
  hourly_wage         numeric(5,2) check (hourly_wage between 12.82 and 60),  -- individueller Stundenlohn (Standard 16,00)
  allergies           text not null default '',  -- z. B. Tierhaare, Hausstaub
  work_days           text[] not null default '{}',  -- Arbeitstage, z. B. {Mo,Mi,Fr}
  paused              boolean not null default false,  -- Selbst-Pause (Urlaub/Auszeit)
  auth_id             uuid unique references auth.users(id) on delete cascade,
  reset_token_hash    text,        -- sha256 des Passwort-Reset-Tokens (Versand via Brevo)
  reset_token_expires timestamptz,
  created_at          timestamptz not null default now()
);

-- cities — aktive Standorte (steuert Stadt-Seiten, Marquee, Auswahllisten, Karten)
create table public.cities (
  id                  bigint generated always as identity primary key,
  name                text not null unique,
  slug                text not null unique,
  active              boolean not null default true,
  is_university_city  boolean not null default false,
  lat                 double precision,   -- Stadtzentrum (Karte); Geocoding beim Anlegen
  lng                 double precision,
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
  extra_budget    numeric(7,2) check (extra_budget >= 0),  -- privates Zusatzbudget
  lead_id         bigint references public.leads(id) on delete set null,
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);

-- jobs — Einsätze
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
  customer_id   bigint references public.customers(id) on delete set null,
  visit_interval text not null default 'wöchentlich'
    check (visit_interval in ('wöchentlich','2x pro Woche','3x pro Woche','alle 2 Wochen','monatlich')),
  hours_per_week numeric(4,1) check (hours_per_week > 0 and hours_per_week <= 40),
  tasks         text[] not null default '{}',   -- Tätigkeiten, z. B. {Reinigung,Einkaufen}
  weekday       text check (weekday in ('Mo','Di','Mi','Do','Fr','Sa','So')),  -- fester Termin
  start_time    time,
  created_at    timestamptz not null default now()
);

-- time_entries — geleistete Einsätze (Nachweis + Abrechnung)
create table public.time_entries (
  id          bigint generated always as identity primary key,
  job_id      bigint not null references public.jobs(id) on delete cascade,
  student_id  bigint not null references public.users(id) on delete cascade,
  work_date   date not null,
  hours       numeric(4,2) not null check (hours > 0 and hours <= 12),
  note        text not null default '',
  status      text not null default 'open' check (status in ('open','billed')),
  created_at  timestamptz not null default now()
);

create index idx_time_entries_job     on public.time_entries(job_id);
create index idx_time_entries_student on public.time_entries(student_id);
create index idx_time_entries_status  on public.time_entries(status);

-- substitution_requests — Vertretungsbedarf (abgesagte Termine)
create table public.substitution_requests (
  id          bigint generated always as identity primary key,
  job_id      bigint not null references public.jobs(id) on delete cascade,
  student_id  bigint not null references public.users(id) on delete cascade,
  work_date   date not null,
  note        text not null default '',
  status      text not null default 'open' check (status in ('open','filled','cancelled')),
  filled_by   bigint references public.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

create index idx_subs_status on public.substitution_requests(status);
create index idx_subs_student on public.substitution_requests(student_id);

-- timesheets — Monats-Stundenzettel (Foto, vom Kunden unterschrieben)
create table public.timesheets (
  id          bigint generated always as identity primary key,
  student_id  bigint not null references public.users(id) on delete cascade,
  month       text not null check (month ~ '^d{4}-d{2}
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

-- View: Jobs inkl. Interessenten-/Zuweisungs-Zähler
create view public.jobs_overview
  with (security_invoker = true) as
select
  j.*,
  (select count(*) from public.applications a where a.job_id = j.id and a.status = 'interested') as interested_count,
  (select count(*) from public.applications a where a.job_id = j.id and a.status = 'assigned')   as assigned_count
from public.jobs j;

-- RLS: alles dicht — Zugriff nur serverseitig über Secret Key (Service Role)
alter table public.users        enable row level security;
alter table public.jobs         enable row level security;
alter table public.applications enable row level security;
alter table public.cities       enable row level security;
alter table public.leads        enable row level security;
alter table public.customers    enable row level security;
alter table public.time_entries enable row level security;
alter table public.substitution_requests enable row level security;
alter table public.timesheets            enable row level security;

-- Express-Sessions (connect-pg-simple, Zugriff direkt über SUPABASE_DB_URL,
-- nicht über PostgREST — RLS hält die Tabelle für API-Keys dicht)
create table public.session (
  sid    varchar not null primary key,
  sess   json not null,
  expire timestamp(6) not null
);

create index idx_session_expire on public.session (expire);

alter table public.session enable row level security;

-- Hinweis: Das Admin-Konto wird beim Serverstart aus .env (ADMIN_EMAIL/ADMIN_PASSWORD)
-- angelegt bzw. synchronisiert (kein Seed-Skript nötig).
),
  file_path   text not null,
  status      text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  created_at  timestamptz not null default now(),
  unique (student_id, month)
);

-- applications — Interessensmeldungen & Zuweisungen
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

-- View: Jobs inkl. Interessenten-/Zuweisungs-Zähler
create view public.jobs_overview
  with (security_invoker = true) as
select
  j.*,
  (select count(*) from public.applications a where a.job_id = j.id and a.status = 'interested') as interested_count,
  (select count(*) from public.applications a where a.job_id = j.id and a.status = 'assigned')   as assigned_count
from public.jobs j;

-- RLS: alles dicht — Zugriff nur serverseitig über Secret Key (Service Role)
alter table public.users        enable row level security;
alter table public.jobs         enable row level security;
alter table public.applications enable row level security;
alter table public.cities       enable row level security;
alter table public.leads        enable row level security;
alter table public.customers    enable row level security;
alter table public.time_entries enable row level security;

-- Express-Sessions (connect-pg-simple, Zugriff direkt über SUPABASE_DB_URL,
-- nicht über PostgREST — RLS hält die Tabelle für API-Keys dicht)
create table public.session (
  sid    varchar not null primary key,
  sess   json not null,
  expire timestamp(6) not null
);

create index idx_session_expire on public.session (expire);

alter table public.session enable row level security;

-- Hinweis: Das Admin-Konto wird beim Serverstart aus .env (ADMIN_EMAIL/ADMIN_PASSWORD)
-- angelegt bzw. synchronisiert (kein Seed-Skript nötig).
