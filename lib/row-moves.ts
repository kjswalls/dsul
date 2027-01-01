/**
 * The two one-item "get this off today" verbs a row or a schedule block offers:
 * carry it to the next day, or send it back to the braindump.
 *
 * Both verbs already exist in the store (`moveTaskToDate`, `unscheduleTask`);
 * what lives here is WHICH items may take them, asked once so the day rows, the
 * schedule blocks and the mobile sheet can't drift apart.
 *
 * Refused, and why:
 * - Types the registry says have no date (habits) or can't reach the braindump.
 * - Recurring items. `startDate` is the series anchor, so either verb here
 *   would rewrite the whole series (issue #187). One occurrence of theirs is
 *   moved instead (`occurrenceMove`, migration 095): that day alone, habits
 *   included, and the series stays. Only the item panel's Date field moves a
 *   series' start.
 * - Done or cancelled items: there is nothing left to put off.
 * - Tasks inside a project block. Neither verb clears `inProjectBlock`, and the
 *   untimed lists skip in-block tasks, so the item would land nowhere visible.
 * - Milestones, for the braindump only. Unscheduling erases the target date;
 *   carrying it one day is a single deliberate move, which the goals rule allows
 *   (memory/plans/long-term-goals.md, decision 4).
 */
import { addDaysToDateStr } from '@/lib/goals';
import { getItemTypeConfig } from '@/lib/item-registry';
import { canMoveDay, canMoveDayTo, isDayTaken, originalDayOf } from '@/lib/day-moves';
import { isCompletedOnDate, isRecurring } from '@/lib/recurrence';
import type { Item, Task } from '@/lib/planner-types';

/**
 * Where "move to next day" sends an item drawn on `rowDateStr`: the day after
 * the row's own day, never earlier than today. On today that is tomorrow, on a
 * future week column it is the day after that column, and on a past day it is
 * the day after it too (yesterday's row lands on today), except that a carry
 * never lands in the past: anything older than yesterday comes to today.
 */
export function nextDayTarget(rowDateStr: string, todayStr: string): string {
  const next = addDaysToDateStr(rowDateStr, 1);
  return next > todayStr ? next : todayStr;
}

/** Tooltip copy for the carry: "today" and "tomorrow" only when they are. */
export function nextDayLabel(target: string, todayStr: string): string {
  if (target === todayStr) return 'Move to today';
  return target === addDaysToDateStr(todayStr, 1) ? 'Move to tomorrow' : 'Move to next day';
}

type Movable = Pick<Task, 'id' | 'repeatFrequency' | 'status' | 'inProjectBlock' | 'completedDates'> & {
  type?: string;
  customType?: string;
};

function typeNameOf(item: Movable, itemType: 'task' | 'habit'): string {
  return item.type === 'custom' && item.customType ? item.customType : itemType;
}

function isOpenOn(item: Movable, dateStr: string): boolean {
  if (item.status === 'cancelled') return false;
  if (isRecurring(item)) return !isCompletedOnDate(item as Task, dateStr);
  return item.status !== 'completed';
}

export function canMoveToNextDay(
  item: Item | Movable,
  itemType: 'task' | 'habit',
  dateStr: string,
): boolean {
  const it = item as Movable;
  if (itemType !== 'task') return false;
  if (!getItemTypeConfig(typeNameOf(it, itemType)).dateAddressable) return false;
  if (isRecurring(it) || it.inProjectBlock) return false;
  return isOpenOn(it, dateStr);
}

/**
 * The Reschedule picker's gate: the carry's, except a repeating task that waits
 * in the braindump may take it too. A picked day becomes its series' start, and
 * that day always shows as an occurrence (`anchoredSeriesOn`). One already on the
 * planner moves a single turn instead (`occurrenceMove`).
 */
export function canReschedule(
  item: Item | Movable,
  itemType: 'task' | 'habit',
  dateStr: string,
): boolean {
  const it = item as Movable;
  if (itemType !== 'task') return false;
  if (!getItemTypeConfig(typeNameOf(it, itemType)).dateAddressable) return false;
  if (it.inProjectBlock) return false;
  return isOpenOn(it, dateStr);
}

export function canSendToBraindump(
  item: Item | Movable,
  itemType: 'task' | 'habit',
  dateStr: string,
  milestoneIds: ReadonlySet<string>,
): boolean {
  const it = item as Movable;
  if (itemType !== 'task') return false;
  if (!getItemTypeConfig(typeNameOf(it, itemType)).braindumpEligible) return false;
  if (isRecurring(it) || it.inProjectBlock || milestoneIds.has(it.id)) return false;
  return isOpenOn(it, dateStr);
}

/** One occurrence of a repeating item that may go to another day. */
export interface OccurrenceMove {
  /** The day the repeat gave it, which its move is kept under. */
  from: string;
  /** The day it is done on now. */
  on: string;
  /** Another occurrence, or a tick or skip, already has `day`. */
  has: (day: string) => boolean;
  /** May it go to `day`? */
  allows: (day: string) => boolean;
}

/** The legacy row projections may carry no `type`; the day rules ask the registry by it. */
const typed = (item: Item | Movable, itemType: 'task' | 'habit'): Item =>
  ((item as Movable).type ? item : { ...item, type: itemType }) as Item;

/**
 * Is this an item whose put-off verbs act on one occurrence, not on a date of
 * its own? Any repeat, but for a task with no start yet, or one still in the
 * braindump (lib/braindump-members.ts): those are on no day, so a picked day gives
 * the series its start.
 */
export function movesByOccurrence(item: Item | Movable, itemType: 'task' | 'habit'): boolean {
  if (!isRecurring(item as Movable)) return false;
  if (itemType === 'habit') return true;
  const t = item as Partial<Task>;
  return !!t.startDate && !!(t.isScheduled || t.timeBucket);
}

/** The occurrence drawn on `dateStr`, when it may be moved; null when it can't (lib/day-moves.ts). */
export function occurrenceMove(
  item: Item | Movable,
  itemType: 'task' | 'habit',
  dateStr: string,
  todayStr: string,
): OccurrenceMove | null {
  if (!movesByOccurrence(item, itemType)) return null;
  const it = typed(item, itemType);
  if (!canMoveDay(it, dateStr, todayStr)) return null;
  const from = originalDayOf(it, dateStr);
  if (from === null) return null;
  return {
    from,
    on: dateStr,
    has: (day) => day !== dateStr && isDayTaken(it, from, day),
    allows: (day) => canMoveDayTo(it, from, day, todayStr),
  };
}

/** The original day of the occurrence on `dateStr`, when it was moved there. */
export function movedFrom(item: Item | Movable, itemType: 'task' | 'habit', dateStr: string): string | null {
  if (!(item as { movedDates?: Record<string, string> }).movedDates) return null;
  const from = originalDayOf(typed(item, itemType), dateStr);
  return from !== null && from !== dateStr ? from : null;
}

/** "Sat" when `day` is within a week of `beside`, else "Sat, Jan 9". */
export function dayWord(day: string, beside: string): string {
  const full = formatTargetDay(day);
  return day < addDaysToDateStr(beside, 7) && day > addDaysToDateStr(beside, -7) ? full.slice(0, 3) : full;
}

/** Built once: every row with a carry formats its target day on each render. */
const TARGET_DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

/** "Sat, Sep 27" for a YYYY-MM-DD — the carry tooltip's second line. Formatted
 *  in UTC from the string's own parts, so no timezone can shift it. */
export function formatTargetDay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return TARGET_DAY_FORMAT.format(new Date(Date.UTC(y, m - 1, d)));
}
