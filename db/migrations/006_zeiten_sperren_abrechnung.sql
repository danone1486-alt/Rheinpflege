-- Migration: 006_zeiten_sperren_abrechnung
-- Datum: 2026-08-04
-- Typ: DDL
-- Beschreibung: Zeitmanagement & Abrechnungs-Grundlage:
--   - users: Wochenstunden-Kontingent, Verfügbarkeits-Text, Selbst-Pause,
--     neuer Status 'blocked' (Admin-Sperre)
--   - jobs: Einsatz-Intervall + benötigte Stunden pro Woche
--   - time_entries: geleistete Einsätze (wer war wann wie lange da) —
--     Grundlage für den Admin-Bereich „Abrechnung"
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

-- users: Zeitkontingent & Verfügbarkeit (Angestellten-Selbstauskunft)
alter table public.users
  add column weekly_hours numeric(4,1) check (weekly_hours > 0 and weekly_hours <= 40),
  add column availability text not null default '',
  add column paused boolean not null default false;  -- Selbst-Pause (Urlaub/Auszeit)

-- Status 'blocked' (Admin-Sperre) zulassen
alter table public.users drop constraint if exists users_status_check;
alter table public.users add constraint users_status_check
  check (status in ('pending','approved','rejected','blocked'));

-- jobs: Bedarf (Stunden/Woche) und Rhythmus als strukturierte Felder
alter table public.jobs
  add column visit_interval text not null default 'wöchentlich'
    check (visit_interval in ('wöchentlich','2x pro Woche','3x pro Woche','alle 2 Wochen','monatlich')),
  add column hours_per_week numeric(4,1) check (hours_per_week > 0 and hours_per_week <= 40);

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

alter table public.time_entries enable row level security;
