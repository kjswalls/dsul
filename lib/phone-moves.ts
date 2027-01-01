'use client';

/**
 * The phone's sorting moves (mobile overhaul phase 3): what a row's swipes and
 * its peek menu may do, and the write each one makes. Every gate and every
 * write is an item verb (lib/item-verbs.ts); this file only picks WHICH verb a
 * phone gesture means and hands it the day the row was drawn for.
 *
 *  · Back to Braindump = the `braindump` verb.
 *  · Today = the `reschedule` verb with today as the day, for an undated item
 *    only (a braindump row): the right swipe there, toward Today's tab.
 *  · Tomorrow = the `nextDay` carry for a dated item; an undated one (a
 *    braindump row) has no day to put off from, so for it Tomorrow is the
 *    `reschedule` verb with tomorrow as the day.
 *  · Skip today = the `skip` verb, the left swipe for anything that repeats (it
 *    comes back on its own). Its Tomorrow and Pick a day move just that one.
 *  · Pick a day = the `reschedule` verb, through the Pick a day sheet.
 */
import { addDaysStr } from './container-schedule';
import { milestoneItemIds } from './goals';
import { isSkippable } from './item-registry';
import { ITEM_VERBS, drawnState, movesOneTurn, nextDayOf, occurrenceToMove, type VerbContext } from './item-verbs';
import { phoneMoveLabel, sayPhoneMove } from './phone-move-toast';
import { usePlannerStore } from './planner-store';
import { isRecurring, toDateStr } from './recurrence';
import { SWIPE_WORDS, type SwipeAction, type SwipeSides } from './mobile-gestures';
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
  // Its next turn has the day already, or today's is not there to move.
  if (movesOneTurn(item)) return null;
  const dated = item.type !== 'habit' && !!(item as { startDate?: string }).startDate;
  if (!dated && ITEM_VERBS.reschedule.eligible(item, ctx)) return 'reschedule';
  return null;
}

/** Whether the item can go onto today: an undated one, waiting in the braindump. */
export function canToday(item: Item, ctx: VerbContext): boolean {
  const undated = item.type !== 'habit' && !(item as { startDate?: string }).startDate;
  return undated && ITEM_VERBS.reschedule.eligible(item, ctx);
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

/**
 * Whether the row's own day can be skipped. A repeating task with no start yet is on
 * no day: it waits in the braindump, and its moves are the undated ones.
 */
export function canSkipDay(item: Item, ctx: VerbContext): boolean {
  return movesOneTurn(item) && ITEM_VERBS.skip.eligible(item, ctx);
}

/** What each side of this row's swipe does. */
export function swipeSidesFor(item: Item, ctx: VerbContext): SwipeSides {
  return {
    right: canBraindump(item, ctx) ? 'braindump' : canToday(item, ctx) ? 'today' : null,
    // A repeating row's swipe stays Skip; its Tomorrow is in the peek and on its page.
    left: canSkipDay(item, ctx) ? 'skip' : canTomorrow(item, ctx) ? 'tomorrow' : null,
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
 * Where Tomorrow lands for this item: the day after the row's own day (never
 * before today) for a dated item, tomorrow for an undated one. Null when it
 * can't go.
 */
export function tomorrowTarget(item: Item, ctx: VerbContext): string | null {
  const verb = tomorrowVerb(item, ctx);
  if (verb === 'nextDay') return nextDayOf(item, ctx);
  if (verb === 'reschedule') return addDaysStr(ctx.todayStr, 1);
  return null;
}

/**
 * The words a row's swipe and its peek menu use for this item. Tomorrow and
 * Skip today say so only when they are: a Week List row two days out carries
 * to its next day, and a habit's row on Thursday skips Thursday.
 */
export function moveWords(item: Item, ctx: VerbContext): Readonly<Record<SwipeAction, string>> {
  const target = tomorrowTarget(item, ctx);
  const tomorrow =
    !target || target === addDaysStr(ctx.todayStr, 1) ? SWIPE_WORDS.tomorrow : target === ctx.todayStr ? 'Today' : 'Next day';
  const skip = ctx.dateStr === ctx.todayStr ? SWIPE_WORDS.skip : 'Skip';
  return { ...SWIPE_WORDS, tomorrow, skip };
}

/** The day a repeating item's one occurrence goes to, for the line that says so; null for a one-off, whose own day says it. */
function landingOf(item: Item, ctx: VerbContext, day: string | null): string | null {
  return occurrenceToMove(item, ctx) ? day : null;
}

/** Where the item stands now: its day, or null in the braindump. */
function dayOf(itemId: string): string | null {
  const it = usePlannerStore.getState().items.find((i) => i.id === itemId);
  if (!it || it.type === 'habit') return null;
  return (it as { startDate?: string }).startDate ?? null;
}

/**
 * Run a phone move on the item, re-read from the store and re-gated
 * (item-verbs: the row may have been painted from a snapshot), and leave the
 * Undo line above bar D (lib/phone-move-toast.ts). Swipes and the peek menu
 * both come through here. `pick` is not a write: the caller opens the Pick a
 * day sheet, which writes through pickPhoneDay.
 */
export function runPhoneMove(action: Exclude<SwipeAction, 'pick'>, itemId: string, dateStr: string | null): void {
  const item = usePlannerStore.getState().items.find((i) => i.id === itemId);
  if (!item) return;
  const ctx = phoneVerbContext(item, dateStr);
  if (action === 'braindump') {
    if (!canBraindump(item, ctx)) return;
    sayPhoneMove(
      () => ITEM_VERBS.braindump.run(item, ctx),
      () => phoneMoveLabel('braindump', null, ctx.todayStr)
    );
  } else if (action === 'today') {
    if (!canToday(item, ctx)) return;
    sayPhoneMove(
      () => ITEM_VERBS.reschedule.run(item, ctx, ctx.todayStr),
      () => phoneMoveLabel('moved', dayOf(itemId), ctx.todayStr)
    );
  } else if (action === 'tomorrow') {
    if (!canTomorrow(item, ctx)) return;
    const landing = landingOf(item, ctx, tomorrowTarget(item, ctx));
    sayPhoneMove(
      () => moveToTomorrow(item, ctx),
      () => phoneMoveLabel('moved', landing ?? dayOf(itemId), ctx.todayStr)
    );
  } else if (ITEM_VERBS.skip.eligible(item, ctx)) {
    sayPhoneMove(
      () => ITEM_VERBS.skip.run(item, ctx),
      () => phoneMoveLabel('skipped', ctx.dateStr, ctx.todayStr)
    );
  }
}

/** Where an item page's foot says the item is now: the key whose place it is in. */
export type ItemPlace = 'braindump' | 'tomorrow' | 'pick';

/**
 * Which of the item page's moves the item is already in: Braindump with no
 * day, Tomorrow, or Pick a day for any later one. Null for today, an overdue
 * one, and anything that lives in no one place (a habit, a series, a subtask).
 */
export function itemPlace(item: Item, todayStr: string): ItemPlace | null {
  if (item.type === 'habit' || item.parentItemId || isRecurring(item)) return null;
  const day = item.startDate;
  if (!day) return 'braindump';
  if (day <= todayStr) return null;
  return day === addDaysStr(todayStr, 1) ? 'tomorrow' : 'pick';
}

/** One of the item page's moves, in the order its foot draws them. */
export type ItemMoveId = 'braindump' | 'tomorrow' | 'pick' | 'skip';

/**
 * The moves the item page draws for this item (Kirby, 2026-12-30: only the ones
 * that apply): Braindump, Tomorrow and Pick a day for a one-off; Skip for
 * anything that repeats, with Tomorrow and Pick a day while today's turn can
 * move; none inside a project block.
 *
 * Asked of the item as if it were still open today, so ticking or skipping it
 * dims its moves in place instead of taking the row away under the finger. The
 * move the item is already in stays, to hold the mark.
 */
export function itemMoves(item: Item, todayStr: string): ItemMoveId[] {
  const open = { ...item, status: 'pending', completedDates: [], skippedDates: [] } as Item;
  const ctx = phoneVerbContext(open, null);
  const takes: Record<ItemMoveId, boolean> = {
    braindump: canBraindump(open, ctx),
    tomorrow: canTomorrow(open, ctx),
    pick: canPickDay(open, ctx),
    skip: isSkippable(open),
  };
  const ids = (['braindump', 'tomorrow', 'pick', 'skip'] as const).filter((id) => takes[id]);
  const place = itemPlace(item, todayStr);
  if (!ids.length || !place || takes[place]) return ids;
  return (['braindump', 'tomorrow', 'pick', 'skip'] as const).filter((id) => takes[id] || id === place);
}

/**
 * The item page's Tomorrow: tomorrow itself. The page is drawn for no day, so
 * unlike a row's (which carries to the day after its own) one planned for
 * next week comes back to tomorrow rather than going a day further out.
 */
export function pageToTomorrow(itemId: string): void {
  const item = usePlannerStore.getState().items.find((i) => i.id === itemId);
  if (!item) return;
  const ctx = phoneVerbContext(item, null);
  if (!canTomorrow(item, ctx)) return;
  const landing = landingOf(item, ctx, addDaysStr(ctx.todayStr, 1));
  sayPhoneMove(
    () => {
      if (ITEM_VERBS.reschedule.eligible(item, ctx)) ITEM_VERBS.reschedule.run(item, ctx, addDaysStr(ctx.todayStr, 1));
      else moveToTomorrow(item, ctx);
    },
    () => phoneMoveLabel('moved', landing ?? dayOf(itemId), ctx.todayStr)
  );
}

/** Pick a day's write (components/mobile/pick-day-sheet.tsx), with its Undo line. */
export function pickPhoneDay(itemId: string, dateStr: string | null, day: string): void {
  const item = usePlannerStore.getState().items.find((i) => i.id === itemId);
  if (!item) return;
  const ctx = phoneVerbContext(item, dateStr);
  if (!ITEM_VERBS.reschedule.eligible(item, ctx)) return;
  sayPhoneMove(
    () => ITEM_VERBS.reschedule.run(item, ctx, day),
    () => phoneMoveLabel('moved', landingOf(item, ctx, day) ?? dayOf(itemId) ?? day, ctx.todayStr)
  );
}
