-- Append to the one-time nudge set atomically (user_settings.dismissed_nudges,
-- migration 043).
--
-- The column is one jsonb array, and its writers used to replace it whole: the
-- web's nudge store upserts its in-memory copy (lib/nudges/service.ts), and the
-- iPhone's POST /api/app/settings dismissNudges read the set, then wrote it
-- back. Two devices dismissing at once could each drop the other's id, and a
-- dropped id is a hint shown twice.
--
-- append_dismissed_nudges(ids) adds the given ids to the CALLER's row in one
-- statement: an insert when the account has no row yet, else an update that
-- keeps every stored id and adds the new ones, in order, with no repeats. The
-- ON CONFLICT row lock serialises two calls for the same user, so both land.
-- Calling it again with the same ids changes nothing. It returns the set as
-- stored, so a caller can fold in what other devices dismissed.
--
-- SECURITY INVOKER: it runs as the signed-in user, through user_settings' own
-- RLS policy (auth.uid() = user_id), and names no row but auth.uid()'s. It can
-- do nothing the caller could not already do with a plain upsert of their own
-- row; it only does it without losing a race. Anonymous callers get nothing
-- (EXECUTE is granted to authenticated alone, and a null auth.uid() raises).
--
-- Callers fall back to the old whole-set write while this function is missing
-- (PostgREST PGRST202 / 404), so the app works before and after it is applied.
--
-- Idempotent and replayable on an empty database: create or replace, guarded
-- grants, and only tables made by earlier migrations (001, 043).

create or replace function public.append_dismissed_nudges(ids text[])
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  wanted jsonb;
  stored jsonb;
begin
  if uid is null then
    raise exception 'append_dismissed_nudges: not signed in' using errcode = '42501';
  end if;
  -- A nudge id is a short slug (lib/nudges/registry.ts, lib/phone-hint-keys.ts).
  -- The caps keep a call to a sane size; a plain upsert is already open to the
  -- caller for anything larger, so they guard size, not access.
  if coalesce(array_length(ids, 1), 0) > 64 then
    raise exception 'append_dismissed_nudges: too many ids' using errcode = '22023';
  end if;

  -- The ids asked for: no blanks, no nulls, first occurrence wins, in order.
  select coalesce(jsonb_agg(to_jsonb(t.id) order by t.first_at), '[]'::jsonb)
    into wanted
    from (
      select u.id, min(u.ord) as first_at
        from unnest(ids) with ordinality as u(id, ord)
       where u.id is not null and length(u.id) between 1 and 128
       group by u.id
    ) t;

  insert into public.user_settings as s (user_id, dismissed_nudges)
  values (uid, wanted)
  on conflict (user_id) do update
    set dismissed_nudges = (
      -- What is stored (an array, or nothing if a hand edit left something
      -- else), then each wanted id it does not already hold.
      select case when jsonb_typeof(s.dismissed_nudges) = 'array' then s.dismissed_nudges else '[]'::jsonb end
             || coalesce(
                  (select jsonb_agg(w.value order by w.ord)
                     from jsonb_array_elements(excluded.dismissed_nudges) with ordinality as w(value, ord)
                    where not (
                      case when jsonb_typeof(s.dismissed_nudges) = 'array' then s.dismissed_nudges else '[]'::jsonb end
                    ) @> jsonb_build_array(w.value)),
                  '[]'::jsonb)
    )
  returning s.dismissed_nudges into stored;

  return stored;
end;
$$;

revoke all on function public.append_dismissed_nudges(text[]) from public, anon;
grant execute on function public.append_dismissed_nudges(text[]) to authenticated;

-- PostgREST learns the new function now rather than at its next reload.
notify pgrst, 'reload schema';
