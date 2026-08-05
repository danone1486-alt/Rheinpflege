-- Migration: 013_jobs_overview_refresh2
-- Datum: 2026-08-04
-- Typ: DDL
-- Beschreibung: jobs_overview neu erstellen — Views frieren "j.*" beim Erstellen
--               ein, daher fehlten die neuen Spalten aus Migration 012
--               (tasks, weekday, start_time).
-- Status: ausgeführt am 2026-08-04 (npm run migrate)

drop view public.jobs_overview;

create view public.jobs_overview
  with (security_invoker = true) as
select
  j.*,
  (select count(*) from public.applications a where a.job_id = j.id and a.status = 'interested') as interested_count,
  (select count(*) from public.applications a where a.job_id = j.id and a.status = 'assigned')   as assigned_count
from public.jobs j;
