/** The repeat fields a rule is read from. */
export interface RepeatRule {
  repeatFrequency?: string;
  repeatDays?: number[];
  repeatMonthDay?: number;
}

/** A rule, and the single days of it that were moved (original day → new day). */
export interface MovableRule extends RepeatRule {
  movedDates?: Record<string, string>;
}

/**
 * The repeat alone: does the rule fall on `dateStr`, whatever was moved? For a
 * question about the RULE (which weekday an anchor snaps to, which days a move
 * may not land on). "Does it happen that day" is `shouldShowOnDate` or
 * `anchoredSeriesOn`.
 */
export function repeatsOn(
  item: RepeatRule,
  dateStr: string // YYYY-MM-DD, already timezone-resolved by caller
): boolean {
  // Parse as local date to avoid UTC offset shifting
  const d = new Date(dateStr + 'T00:00:00');
  const dayOfWeek = d.getDay();   // 0 = Sun … 6 = Sat
  const dayOfMonth = d.getDate(); // 1–31

  switch (item.repeatFrequency) {
    case 'none':
    case undefined:
    case null:
      return false;
    case 'daily':
      return true;
    case 'weekdays':
      return dayOfWeek >= 1 && dayOfWeek <= 5;
    case 'weekends':
      return dayOfWeek === 0 || dayOfWeek === 6;
    case 'weekly':
      // Legacy — treat same as custom
      return item.repeatDays?.includes(dayOfWeek) ?? false;
    case 'monthly': {
      if (!Number.isFinite(item.repeatMonthDay)) return false;
      const targetDay = item.repeatMonthDay as number;
      const lastDayOfMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      const clampedTarget = Math.min(targetDay, lastDayOfMonth);
      return dayOfMonth === clampedTarget;
    }
    case 'custom':
      return item.repeatDays?.includes(dayOfWeek) ?? false;
    default:
      return false;
  }
}

/**
 * `base` with single days moved over it. A day happens when the base falls on it
 * and it was not moved away, or when another day of the base was moved onto it.
 * A move whose original day the base no longer falls on, or whose new day it now
 * does (the repeat was edited since), says nothing: two occurrences on one day
 * would be one.
 */
function withMoves(
  moves: Record<string, string> | undefined,
  dateStr: string,
  base: (day: string) => boolean
): boolean {
  if (!moves) return base(dateStr);
  if (base(dateStr)) return moves[dateStr] === undefined || base(moves[dateStr]);
  for (const from in moves) if (moves[from] === dateStr && base(from)) return true;
  return false;
}

/**
 * shouldShowOnDate — does an item with no start date (a habit) fall on this day?
 * The repeat, with single days moved.
 *
 * @param dateStr Must be a YYYY-MM-DD string resolved to the user's local timezone before calling.
 */
export function shouldShowOnDate(
  item: MovableRule,
  dateStr: string, // YYYY-MM-DD, already timezone-resolved by caller
  _userTimezone: string
): boolean {
  return withMoves(item.movedDates, dateStr, (day) => repeatsOn(item, day));
}

/** The base of `anchoredSeriesOn`: the start day, then the repeat, and nothing before the start. */
export function anchoredRepeatsOn(item: RepeatRule, startDate: string, dateStr: string): boolean {
  const start = startDate.slice(0, 10);
  if (start > dateStr) return false;
  return start === dateStr || repeatsOn(item, dateStr);
}

/**
 * Does a recurring, date-anchored series (a recurring task) fall on `dateStr`?
 *
 * Its own start date always counts, then the repeat decides. Picking a date on
 * a recurring task means "this day": a Thursday task moved to a Friday used to
 * start its series on Friday and show nowhere until the next Thursday, so the
 * move looked like it had lost the task. Writers that set an anchor on their own
 * (a new goal check-in, a habit switched to a task) snap it to a repeat day with
 * `firstRepeatDayFrom`, so this never invents an occurrence nobody picked.
 *
 * Single days moved go over all of it, so one moved ahead of the start still
 * shows. Both dates are YYYY-MM-DD in the user's zone.
 */
export function anchoredSeriesOn(
  item: MovableRule,
  startDate: string,
  dateStr: string,
  _userTimezone: string
): boolean {
  return withMoves(item.movedDates, dateStr, (day) => anchoredRepeatsOn(item, startDate, day));
}

/**
 * The first day on or after `fromStr` the repeat falls on, or `fromStr` itself
 * when none does within a year (a rule with no days, which shows nowhere anyway).
 * Walked in date-string space, never through a zone round trip; the rule reads
 * only the calendar day, so no zone is needed.
 */
export function firstRepeatDayFrom(
  item: RepeatRule,
  fromStr: string
): string {
  const [y, m, d] = fromStr.slice(0, 10).split('-').map(Number);
  for (let offset = 0; offset < 366; offset += 1) {
    const day = new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
    if (repeatsOn(item, day)) return day;
  }
  return fromStr.slice(0, 10);
}

/**
 * `item` with the occurrence of `from` done on `to` instead, or back on its own
 * day (null, or `from` itself). Keys stay in order and an empty map is no map, as
 * the database answers, so two copies of one row read the same. The same object
 * when nothing changes.
 */
export function withDayMoved<T extends { movedDates?: Record<string, string> }>(
  item: T,
  from: string,
  to: string | null
): T {
  const target = to === from ? null : to;
  if ((item.movedDates?.[from] ?? null) === target) return item;
  const moves = { ...item.movedDates };
  if (target === null) delete moves[from];
  else moves[from] = target;
  return { ...item, movedDates: orderedMoves(moves) };
}

/** A move map as rows hold it: keys in order, undefined when there are none. */
export function orderedMoves(moves: Record<string, string> | null | undefined): Record<string, string> | undefined {
  const keys = Object.keys(moves ?? {}).sort();
  return keys.length > 0 ? Object.fromEntries(keys.map((k) => [k, moves![k]])) : undefined;
}

/**
 * One en-CA formatter per timezone. Building an Intl.DateTimeFormat is the
 * expensive part (milliseconds, against microseconds to format), and a row
 * asks two or three times per render: uncached, this was half of TaskRow's
 * time in a profile of the preview's render. Only a formatter that was built
 * is kept, so an invalid zone still throws its RangeError on every call, and
 * a missing zone is never cached, since it means the runtime's own, which can
 * change under a long-lived tab.
 */
const DATE_STR_FORMATS = new Map<string, Intl.DateTimeFormat>();

/**
 * Format a Date to a YYYY-MM-DD string in the given IANA timezone.
 */
export function toDateStr(date: Date, userTimezone: string): string {
  if (!userTimezone) return Intl.DateTimeFormat('en-CA', { timeZone: userTimezone }).format(date);
  let format = DATE_STR_FORMATS.get(userTimezone);
  if (!format) {
    format = Intl.DateTimeFormat('en-CA', { timeZone: userTimezone });
    DATE_STR_FORMATS.set(userTimezone, format);
  }
  return format.format(date);
}

/**
 * Returns true if the item was completed on the given date.
 * dateStr must be a YYYY-MM-DD string resolved to the user's local timezone before calling.
 */
export function isCompletedOnDate(
  item: { completedDates?: string[] },
  dateStr: string
): boolean {
  return item.completedDates?.includes(dateStr) ?? false;
}

/**
 * Returns true if the occurrence on the given date was explicitly skipped.
 * The skip twin of isCompletedOnDate — same per-date shape, same rule that
 * scalar `status` is never the truth for a recurring item.
 * dateStr must be a YYYY-MM-DD string resolved to the user's local timezone before calling.
 */
export function isSkippedOnDate(
  item: { skippedDates?: string[] },
  dateStr: string
): boolean {
  return item.skippedDates?.includes(dateStr) ?? false;
}

/**
 * Returns true if the item is a recurring item (has a repeat frequency other than none/undefined).
 */
export function isRecurring(item: { repeatFrequency?: string }): boolean {
  return !!item.repeatFrequency && item.repeatFrequency !== 'none';
}

/**
 * Today's day-of-week index (0 = Sun … 6 = Sat) in the given IANA timezone —
 * the same convention repeatDays / Date.getDay() use. Resolves "today" via
 * toDateStr rather than a raw `new Date().getDay()` so it reflects the user's
 * timezone, not the runtime's.
 */
export function currentDayOfWeek(userTimezone: string): number {
  const dateStr = toDateStr(new Date(), userTimezone);
  return new Date(dateStr + 'T00:00:00').getDay();
}
