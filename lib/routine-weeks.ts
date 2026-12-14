import { addDaysStr, type Occurrence } from '@/lib/container-schedule';

/**
 * The routine page's four-week strip on the phone (mobile overhaul R2-2, mock
 * #d-r18 "P1 Full page": "Last 4 weeks" at the foot). One square a day for the
 * last 28 days, today last, lime where every habit the routine had that day
 * was done (or skipped, with at least one done). It answers "how has it been
 * going", so it never reaches into the future.
 *
 * Not the Activity line's two weeks (lib/container-activity.ts,
 * ACTIVITY_DAYS = 14): that one counts what happened to members (done and
 * added) on every container; this one asks whether the routine was done.
 */
export const ROUTINE_STRIP_DAYS = 28;

/**
 * - `done`: every habit that day settled, at least one done.
 * - `open`: habits that day, not all done. A past day is "open", never
 *   "missed" (container-schedule's own word for it).
 * - `skipped`: every habit that day skipped.
 * - `today`: today, not done yet.
 * - `none`: no habit fell on that day (paused, or not one of its days).
 */
export type RoutineStripState = 'done' | 'open' | 'skipped' | 'today' | 'none';

export interface RoutineStripDay {
  date: string;
  state: RoutineStripState;
}

/** The strip's first day: 27 days before today. */
export function routineStripFrom(todayStr: string): string {
  return addDaysStr(todayStr, -(ROUTINE_STRIP_DAYS - 1));
}

/**
 * The 28 days, oldest first, from the routine's habits folded to one
 * occurrence a day (schedule-views' mergeOccurrences).
 */
export function routineStripDays(
  merged: ReadonlyMap<string, Pick<Occurrence, 'state'>>,
  todayStr: string,
): RoutineStripDay[] {
  const from = routineStripFrom(todayStr);
  const out: RoutineStripDay[] = [];
  for (let i = 0; i < ROUTINE_STRIP_DAYS; i++) {
    const date = addDaysStr(from, i);
    const o = merged.get(date);
    let state: RoutineStripState;
    if (o?.state === 'done') state = 'done';
    else if (date === todayStr) state = 'today';
    else if (!o) state = 'none';
    else if (o.state === 'skipped') state = 'skipped';
    else state = 'open';
    out.push({ date, state });
  }
  return out;
}

/** What a screen reader hears for the strip. */
export function routineStripSummary(days: readonly RoutineStripDay[]): string {
  const done = days.filter((d) => d.state === 'done').length;
  if (done === 0) return 'Last 4 weeks: no day with every habit done yet';
  return `Last 4 weeks: every habit done on ${done} of ${days.length} days`;
}
