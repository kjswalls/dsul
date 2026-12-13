/**
 * The phone's Today and Week, as pure rules (mobile overhaul phase 2, spec in
 * /mnt/project-files/handoffs/mobile-overhaul-build.md).
 *
 * The phone draws a clamped subset of the desktop's view matrix, one part of
 * the day at a time in Buckets, and its own title words. Everything here is a
 * function of its arguments so the iPhone port (ios/DsulCore) can mirror it
 * line for line and a unit test can pin it.
 */

import { addDays, format, startOfWeek } from 'date-fns';
import type { TimeBucket } from './planner-types';
import type { ViewLayout, ViewScope } from './view-store';

/** What the S1 track can be on: the whole day, or one part of it. */
export type PhonePart = 'all' | TimeBucket;

/** The track's order, left to right. Swiping walks this list. */
export const PHONE_PARTS: readonly PhonePart[] = ['all', 'anytime', 'morning', 'afternoon', 'evening'];

/** The four parts of the day, in the day's order (no All). */
const DAY_PARTS: readonly TimeBucket[] = ['anytime', 'morning', 'afternoon', 'evening'];

/**
 * The part Buckets opens on.
 *
 * Today opens on the part it is now; any other day opens on All, because
 * "now" means nothing there. Someone who chose All last time keeps All (their
 * choice is remembered). `nowPart` is null off today and before the clock has
 * been read (useCurrentBucket's server snapshot).
 */
export function openingPart(opts: { onToday: boolean; nowPart: TimeBucket | null; allChosen: boolean }): PhonePart {
  if (opts.allChosen || !opts.onToday || !opts.nowPart) return 'all';
  return opts.nowPart;
}

/**
 * One swipe along the track: `1` is a swipe left (the next part), `-1` a swipe
 * right (the one before). Stops at either end rather than wrapping, so a hard
 * swipe never throws you from Evening back to All.
 */
export function stepPart(part: PhonePart, dir: 1 | -1): PhonePart {
  const i = PHONE_PARTS.indexOf(part);
  const next = Math.min(PHONE_PARTS.length - 1, Math.max(0, (i < 0 ? 0 : i) + dir));
  return PHONE_PARTS[next];
}

/** The part after this one in the day, or null after Evening (tomorrow comes next). */
export function partAfter(part: TimeBucket): TimeBucket | null {
  const i = DAY_PARTS.indexOf(part);
  return i >= 0 && i < DAY_PARTS.length - 1 ? DAY_PARTS[i + 1] : null;
}

/**
 * Whether a part of the day is already behind you, for the All view's day
 * line (lime up to now). Anytime has no hour, so it is never "passed"; the
 * timed parts before the one it is now are.
 */
export function partPassed(part: TimeBucket, nowPart: TimeBucket | null): boolean {
  if (!nowPart || part === 'anytime') return false;
  return DAY_PARTS.indexOf(part) < DAY_PARTS.indexOf(nowPart);
}

/**
 * A short preview of what a part holds, for the "Next: Afternoon" card at the
 * foot of a part: the first title (with its time when it has one) and how
 * many more. "Lunch with Priya 12:30, +2". Empty when there is nothing.
 */
export function partPreview(rows: readonly { title: string; time?: string | null }[]): string {
  if (rows.length === 0) return '';
  const [first, ...rest] = rows;
  const head = first.time ? `${first.title} ${first.time}` : first.title;
  return rest.length > 0 ? `${head}, +${rest.length}` : head;
}

/**
 * The view the phone draws for a stored scope and layout. The view store is
 * shared with the desktop on this device, so it can hold what the phone does
 * not offer: Atlas draws Day, and Week Buckets (computer only) draws Week List.
 */
export function phoneView(scope: ViewScope, layout: ViewLayout): { scope: 'day' | 'week'; layout: ViewLayout } {
  if (scope === 'week') return { scope: 'week', layout: layout === 'buckets' ? 'list' : layout };
  return { scope: 'day', layout };
}

/** The layouts the phone offers for a scope, in the track's order. */
export function phoneLayouts(scope: 'day' | 'week'): ViewLayout[] {
  return scope === 'week' ? ['list', 'schedule'] : ['list', 'buckets', 'schedule'];
}

/** date-fns' week-start index for the user's preference. */
export function weekStartIndex(day: 'sunday' | 'monday' | 'saturday'): 0 | 1 | 6 {
  return day === 'monday' ? 1 : day === 'saturday' ? 6 : 0;
}

/** The seven days of the week holding `date`, from the user's week start. */
export function weekOf(date: Date, weekStartDay: 'sunday' | 'monday' | 'saturday'): Date[] {
  const start = startOfWeek(date, { weekStartsOn: weekStartIndex(weekStartDay) });
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/**
 * The Week title: the range in plain words. "Dec 6 to 12" inside one month,
 * "Nov 29 to Dec 5" across two, and the years named only when the week
 * crosses New Year ("Dec 27, 2026 to Jan 2, 2027").
 */
export function weekRangeLabel(start: Date, end: Date): string {
  if (start.getFullYear() !== end.getFullYear()) {
    return `${format(start, 'MMM d, yyyy')} to ${format(end, 'MMM d, yyyy')}`;
  }
  if (start.getMonth() !== end.getMonth()) {
    return `${format(start, 'MMM d')} to ${format(end, 'MMM d')}`;
  }
  return `${format(start, 'MMM d')} to ${format(end, 'd')}`;
}
