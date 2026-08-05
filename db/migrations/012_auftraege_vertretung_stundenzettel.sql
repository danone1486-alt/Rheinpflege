-- Migration: 012_auftraege_vertretung_stundenzettel
-- Datum: 2026-08-04
-- Typ: DDL
-- Beschreibung: Umsetzung der Gesprächsbeschlüsse (siehe docs/SPEC.md §9a):
--   - jobs: Tätigkeiten als Mehrfachauswahl (tasks), fester Termin
--     (weekday + start_time) als Grundlage für Timeline & Vertretung
--   - customers: optionales Privat-Zusatzbudget über den Entlastungsbetrag hinaus
--   - substitution_requests: Angestellte:r lehnt Termin ab → Vertretung gesucht,
--     wer zuerst zusagt, übernimmt; Absagen/Übernahmen sind auswertbar
--   - timesheets: unterschriebener Monats-Stundenzettel als Foto-Upload
--     (Pflicht für Auszahlung + Kassen-Nachweis)
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

alter table public.jobs
  add column tasks      text[] not null default '{}',   -- z. B. {Reinigung,Einkaufen}
  add column weekday    text check (weekday in ('Mo','Di','Mi','Do','Fr','Sa','So')),
  add column start_time time;                            -- z. B. 14:00

alter table public.customers
  add column extra_budget numeric(7,2) check (extra_budget >= 0);  -- privates Zusatzbudget

-- Vertretungsbedarf: abgesagter Termin eines zugewiesenen Auftrags
create table public.substitution_requests (
  id          bigint generated always as identity primary key,
  job_id      bigint not null references public.jobs(id) on delete cascade,
  student_id  bigint not null references public.users(id) on delete cascade,  -- wer absagt
  work_date   date not null,
  note        text not null default '',
  status      text not null default 'open' check (status in ('open','filled','cancelled')),
  filled_by   bigint references public.users(id) on delete set null,          -- wer übernimmt
  created_at  timestamptz not null default now()
);

create index idx_subs_status on public.substitution_requests(status);
create index idx_subs_student on public.substitution_requests(student_id);

-- Monats-Stundenzettel (Foto, vom Kunden unterschrieben)
create table public.timesheets (
  id          bigint generated always as identity primary key,
  student_id  bigint not null references public.users(id) on delete cascade,
  month       text not null check (month ~ '^\d{4}-\d{2}$'),   -- z. B. 2026-08
  file_path   text not null,                                    -- Supabase Storage
  status      text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  created_at  timestamptz not null default now(),
  unique (student_id, month)
);

alter table public.substitution_requests enable row level security;
alter table public.timesheets            enable row level security;
