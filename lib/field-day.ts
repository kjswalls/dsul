/**
 * The day the phone field's add lands on (Kirby 2026-12-27: "make the add to
 * today field add to whatever day is focused / active on the planner"), and
 * the word the field and its chip say for it. Pure over `yyyy-MM-dd` strings,
 * so the iPhone app's port (ios/DsulCore FieldDay.swift) reads the same.
 *
 * The word: Today, Tomorrow or Yesterday; a weekday within six days of today
 * either way (the header names those days by weekday too); otherwise the
 * month and day, "Jan 5".
 */

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function utc(day: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

export function fieldDayWord(day: string, today: string): string {
  const d = utc(day);
  const t = utc(today);
  if (d === null || t === null) return 'Today';
  const diff = Math.round((d - t) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  const date = new Date(d);
  if (Math.abs(diff) <= 6) return WEEKDAYS[date.getUTCDay()];
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}
