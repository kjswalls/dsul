-- 094: keep the whole report in bug_reports, so a report is saved before it is filed.
--
-- Until now /api/bug-report wrote its row only AFTER GitHub accepted the issue,
-- and the row held just the issue number: a refused or expired GITHUB_TOKEN lost
-- the report entirely (none arrived between 2026-04-19 and 2026-12-17). Now the
-- row is written first with the words and the device, then filed; a row GitHub
-- refused keeps github_issue_number null and the reminders cron files it later
-- (lib/feedback-server), claiming it first so no issue is ever filed twice. Still service-role only: RLS on, no policies (006).
-- user_email stays in the row and never goes into the issue (the repo is public).

alter table public.bug_reports
  add column if not exists title text,
  add column if not exists description text,
  add column if not exists steps text,
  add column if not exists source text,
  add column if not exists device jsonb,
  add column if not exists attempts integer not null default 0,
  add column if not exists last_error text,
  add column if not exists filed_at timestamptz,
  -- Set while a request or the cron is filing the row; a row is filed at most
  -- once (a public issue can't be unfiled), so only a refusal clears it.
  add column if not exists filing_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.bug_reports'::regclass and conname = 'bug_reports_source_check'
  ) then
    alter table public.bug_reports
      add constraint bug_reports_source_check check (source is null or source in ('web', 'ios'));
  end if;
end$$;

-- The cron's retry reads only unclaimed rows still waiting to be filed.
create index if not exists bug_reports_unfiled_idx
  on public.bug_reports (created_at)
  where github_issue_number is null and title is not null and filing_at is null;
