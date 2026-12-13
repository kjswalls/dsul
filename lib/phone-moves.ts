'use client';

/**
 * The phone's sorting moves (mobile overhaul phase 3): what a row's swipes and
 * its peek menu may do, and the write each one makes. Every gate and every
 * write is an item verb (lib/item-verbs.ts); this file only picks WHICH verb a
 * phone gesture means and hands it the day the row was drawn for.
 *
 *  · Back to Braindump = the `braindump` verb.
 *  · Tomorrow = the `nextDay` carry for a dated item; an undated one (a
 *    braindump row) has no day to put off from, so for it Tomorrow is the
 *    `reschedule` verb with tomorrow as the day.
 *  · Skip today = the `skip` verb, the left swipe for what can't be carried (a
 *    habit comes back on its own, so its left swipe skips today).
 *  · Pick a day = the `reschedule` verb, through the Pick a day sheet.
 */
import { addDaysStr } from './container-schedule';
import { milestoneItemIds } from './goals';
import { ITEM_VERBS, drawnState, type VerbContext } from './item-verbs';
import { usePlannerStore } from './planner-store';
import { toDateStr } from './recurrence';
import type { SwipeAction, SwipeSides } from './mobile-gestures';
import type { Item } from './planner-types';

/** The verb context for a row drawn on `dateStr` (null: a braindump row, read at today). */
export function phoneVerbContext(item: Item, dateStr: string | null): VerbContext {
  const s = usePlannerStore.getState();
  const tz = s.userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const todayStr = toDateStr(new Date(), tz);
  const day = dateStr ?? todayStr;
  const [y, m, d] = day.split('-').map(Number);
  return {
    dateStr: day,
    // Noon, so the store's own day conversion can't slip it across midnight.
    date: new Date(y, m - 1, d, 12),
    todayStr,
    tz,
    milestoneIds: milestoneItemIds(s.goals ?? []),
    occurrence: drawnState(item, day, todayStr),
  };
}

/** Tomorrow's verb for this item, or null when it can't go to tomorrow. */
function tomorrowVerb(item: Item, ctx: VerbContext): 'nextDay' | 'reschedule' | null {
  if (ITEM_VERBS.nextDay.eligible(item, ctx)) return 'nextDay';
  const dated = item.type !== 'habit' && !!(item as { startDate?: string }).startDate;
  if (!dated && ITEM_VERBS.reschedule.eligible(item, ctx)) return 'reschedule';
  return null;
}

export function canTomorrow(item: Item, ctx: VerbContext): boolean {
  return tomorrowVerb(item, ctx) !== null;
}

export function canBraindump(item: Item, ctx: VerbContext): boolean {
  return ITEM_VERBS.braindump.eligible(item, ctx);
}

export function canPickDay(item: Item, ctx: VerbContext): boolean {
  return ITEM_VERBS.reschedule.eligible(item, ctx);
}

/** What each side of this row's swipe does. */
export function swipeSidesFor(item: Item, ctx: VerbContext): SwipeSides {
  return {
    right: canBraindump(item, ctx) ? 'braindump' : null,
    left: canTomorrow(item, ctx) ? 'tomorrow' : ITEM_VERBS.skip.eligible(item, ctx) ? 'skip' : null,
    pick: canPickDay(item, ctx),
  };
}

/** Carry the item to tomorrow (or onto it, from the braindump). */
export function moveToTomorrow(item: Item, ctx: VerbContext): void {
  const verb = tomorrowVerb(item, ctx);
  if (verb === 'nextDay') ITEM_VERBS.nextDay.run(item, ctx);
  else if (verb === 'reschedule') ITEM_VERBS.reschedule.run(item, ctx, addDaysStr(ctx.todayStr, 1));
}

/**
 * Run a committed swipe on the item, re-read from the store and re-gated
 * (item-verbs: the row may have been painted from a snapshot). `pick` is not
 * a write: the caller opens the Pick a day sheet.
 */
export function runSwipe(action: Exclude<SwipeAction, 'pick'>, itemId: string, dateStr: string | null): void {
  const item = usePlannerStore.getState().items.find((i) => i.id === itemId);
  if (!item) return;
  const ctx = phoneVerbContext(item, dateStr);
  if (action === 'braindump') {
    if (canBraindump(item, ctx)) ITEM_VERBS.braindump.run(item, ctx);
  } else if (action === 'tomorrow') {
    moveToTomorrow(item, ctx);
  } else if (ITEM_VERBS.skip.eligible(item, ctx)) {
    ITEM_VERBS.skip.run(item, ctx);
  }
}
