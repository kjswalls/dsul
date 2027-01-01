-- ─────────────────────────────────────────────────────────────────────────────
-- 095_moved_dates.sql — one day of a repeating item, done on another day
--
-- WHY. A habit or a repeating task had no way to say "Thursday's, but on
-- Saturday this week". Skip drops the day, and Reschedule on a repeating task
-- moved the start of the whole series.
--
-- WHAT. items.moved_dates: {"2027-01-07": "2027-01-09"}, original day to new
-- day, or null when nothing was moved. Keyed by the original day, so an
-- occurrence has one move at most and a second move replaces the first. The
-- app folds it into the rule for which day an item falls on (lib/recurrence.ts);
-- ticks and skips stay plain dates, on the day it was really done.
--
-- set_item_move is set_item_skip's shape (029) for the same reasons: it states
-- the end state for ONE occurrence, so a client holding an old copy can't write
-- another day's move away. Security invoker: RLS decides whose row it is.
--
-- items_request_wake (076) is replaced to compare moved_dates too, or the
-- iPhone would keep ringing on the day an item left. Nothing else in it changes.
--
-- READS. items_windowed froze its columns when it was built (031), so this
-- ends by rebuilding it.
--
-- DEPLOY. Before the code that offers moves. Until this runs the app reads no
-- moves and everything works as before. Safe to re-run, and it replays onto an
-- empty database.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.items add column if not exists moved_dates jsonb;

comment on column public.items.moved_dates is
  'Single occurrences of a recurring item done on another day: {original day: new day}, yyyy-MM-dd. Null when none. Written by set_item_move only.';

create or replace function public.set_item_move(
  item_id uuid,
  item_type text,
  from_date text,
  to_date text
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if from_date is null or from_date !~ '^\d{4}-\d{2}-\d{2}$'
     or (to_date is not null and to_date !~ '^\d{4}-\d{2}-\d{2}$') then
    raise exception 'set_item_move: dates must be yyyy-MM-dd' using errcode = '22007';
  end if;

  update public.items set
    moved_dates = case
      when to_date is null or to_date = from_date
        then nullif(coalesce(moved_dates, '{}'::jsonb) - from_date, '{}'::jsonb)
      else coalesce(moved_dates, '{}'::jsonb) || jsonb_build_object(from_date, to_date)
    end
  where id = item_id and type = item_type;
end;
$$;

comment on function public.set_item_move(uuid, text, text, text) is
  'Sets where one occurrence of a recurring item is done: to_date, or back on from_date when to_date is null. Idempotent, one key of items.moved_dates.';

create or replace function public.items_request_wake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  if tg_op = 'DELETE' then
    if old.reminder_time is null then return null; end if;
    v_user := old.user_id;
  elsif tg_op = 'INSERT' then
    if new.reminder_time is null then return null; end if;
    v_user := new.user_id;
  else
    if old.reminder_time is null and new.reminder_time is null then return null; end if;
    if (old.status, old.title, old.start_time, old.start_date, old.repeat_frequency, old.repeat_days,
        old.repeat_month_day, old.completed_dates, old.skipped_dates, old.moved_dates, old.daily_counts, old.times_per_day,
        old.deleted_at, old.paused_at, old.paused_until, old.reminder_time, old.reminder_anchor,
        old.reminder_snooze_until, old.reminder_snooze_date)
       is not distinct from
       (new.status, new.title, new.start_time, new.start_date, new.repeat_frequency, new.repeat_days,
        new.repeat_month_day, new.completed_dates, new.skipped_dates, new.moved_dates, new.daily_counts, new.times_per_day,
        new.deleted_at, new.paused_at, new.paused_until, new.reminder_time, new.reminder_anchor,
        new.reminder_snooze_until, new.reminder_snooze_date)
    then
      return null;
    end if;
    v_user := new.user_id;
  end if;

  update public.devices
     set wake_requested_at = now()
   where user_id = v_user
     and transport = 'apns'
     and (wake_requested_at is null or wake_requested_at < now());
  return null;
exception when others then
  return null;
end;
$$;

revoke all on function public.items_request_wake() from public;
revoke all on function public.items_request_wake() from anon;
revoke all on function public.items_request_wake() from authenticated;

do $$
begin
  if to_regprocedure('public.rebuild_items_windowed()') is not null then
    perform public.rebuild_items_windowed();
  end if;
end$$;
