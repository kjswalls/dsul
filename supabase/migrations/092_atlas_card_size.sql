-- ─────────────────────────────────────────────────────────────────────────────
-- 092_atlas_card_size.sql — the size a card is drawn at on Atlas, per account
--
-- WHY. Atlas cards come in three sizes, picked per card (Kirby, 2026-12-05:
-- "C with D's sizes"): small shows the shape alone, medium the shape and the
-- next step, large every step. Kirby picked sizes across devices (2026-12-13),
-- so the size lives beside the card's place in atlas_positions (087).
--
-- WHAT.
--   card_size   's' | 'm' | 'l'; null = the app's default (medium). Written by
--               the browser's session client like the rest of the row; a row
--               with no place, no pin and no size is deleted by the client.
--
-- Idempotent; replays onto an empty database (087 creates the table).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.atlas_positions add column if not exists card_size text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'atlas_positions_size_check') then
    alter table public.atlas_positions add constraint atlas_positions_size_check
      check (card_size is null or card_size in ('s', 'm', 'l'));
  end if;
end$$;

-- 087 grants writes column by column; the new column joins both lists.
-- Revoke first so a re-run lands in the same state (the repo's rule).
revoke insert (card_size), update (card_size) on public.atlas_positions from public, anon, authenticated;
grant insert (card_size) on public.atlas_positions to authenticated;
grant update (card_size) on public.atlas_positions to authenticated;
