import { useSearchParams } from 'next/navigation';

/**
 * The day a habit was opened from (Kirby's pick D, 2026-12-31): a habit's
 * steps are ticked per day, and the item shows the planner's day, not a day
 * switcher of its own. Opened from Monday on the planner, its Steps are
 * Monday's; opened from today, or from anywhere with no day (search, a
 * routine, a link), today's.
 *
 * The day travels with the open: `stepDay` in ui-store's `edit-item` slot on
 * the desktop, `?day=` on /item/<id> for the phone's page and the desktop's
 * full page. Today is never carried, so a panel left open past midnight or a
 * saved link moves on to the new day.
 */
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** An item's own page, on the day it was opened from when that isn't today. */
export function itemPageHref(id: string, stepDay?: string): string {
  return `/item/${encodeURIComponent(id)}${stepDay ? `?day=${stepDay}` : ''}`;
}

/** What `?day=` says, or undefined when it says nothing usable. */
export function parseStepDay(value: string | null | undefined): string | undefined {
  return value && DAY.test(value) ? value : undefined;
}

/**
 * The item page's `?day=`. Only for parts that draw once the planner has
 * settled: read in the prerendered shell it would need a Suspense boundary.
 */
export function useStepDayParam(): string | undefined {
  return parseStepDay(useSearchParams()?.get('day'));
}
