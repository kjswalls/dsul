import { addDaysStr } from '@/lib/container-schedule';
import type { TimeBucket } from '@/lib/planner-types';
import { ALL_DAYS, DAY_PLURAL, DAY_SHORT, REPEAT_PRESETS } from '@/lib/repeat-days';
import { formatTargetDay } from '@/lib/row-moves';
import { formatClock } from '@/lib/time-text';

/**
 * When an item is, in the words of the phone's row sheet: "Do it today in the
 * morning." (components/mobile/schedule-sheet.tsx). Each phrase follows "Do it".
 */

export const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const TIME_WORDS: Record<TimeBucket, { name: string; phrase: string }> = {
  anytime: { name: 'Any time', phrase: 'at any time' },
  morning: { name: 'In the morning', phrase: 'in the morning' },
  afternoon: { name: 'In the afternoon', phrase: 'in the afternoon' },
  evening: { name: 'In the evening', phrase: 'in the evening' },
};

/** "Friday morning": after a day's name, a part of the day needs no more. */
const AFTER_A_NAME: Partial<Record<TimeBucket, string>> = { morning: 'morning', afternoon: 'afternoon', evening: 'evening' };

/** A YYYY-MM-DD as a local date, at noon so no clock change can move it. */
export function noonOf(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

export function dayPhrase(day: string | undefined, todayStr: string): string {
  if (!day) return 'someday';
  if (day === todayStr) return 'today';
  if (day === addDaysStr(todayStr, 1)) return 'tomorrow';
  // The next seven days go by name; a date past them could be any Friday.
  if (named(day, todayStr)) return DAY_LONG[noonOf(day).getDay()];
  // Without its weekday, which the sheet's bar says: the sentence keeps to one line.
  return formatTargetDay(day).replace(/^\w+, /, '');
}

const named = (day: string, todayStr: string) => day > todayStr && day < addDaysStr(todayStr, 7);

/** `day` and `todayStr` when a day comes first: "tomorrow morning", but "today in the morning". */
export function timePhrase(
  item: { timeBucket?: TimeBucket; startTime?: string },
  format: '12h' | '24h',
  day?: string,
  todayStr = ''
): string {
  if (item.startTime) return `at ${formatClock(item.startTime, format)}`;
  const bucket = item.timeBucket ?? 'anytime';
  return (day && named(day, todayStr) && AFTER_A_NAME[bucket]) || TIME_WORDS[bucket].phrase;
}

interface Repeat {
  repeatFrequency?: string;
  repeatDays?: number[];
  repeatMonthDay?: number;
}

/** The weekdays a rule falls on, 0 for Sunday. None for a monthly one. */
export function daysOf(item: Repeat): number[] {
  if (item.repeatFrequency === 'custom') return [...(item.repeatDays ?? [])].sort((a, b) => a - b);
  return REPEAT_PRESETS.find((p) => p.value === item.repeatFrequency)?.days ?? [];
}

const ordinal = (n: number) => {
  const tail = n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${tail}`;
};

/** "every day", "on weekdays", "on Mondays", "on Mon, Wed & Fri", "every day but Sunday", days in the user's week order. */
export function repeatPhrase(item: Repeat, order: number[] = ALL_DAYS): string {
  if (item.repeatFrequency === 'monthly') {
    return item.repeatMonthDay ? `on the ${ordinal(item.repeatMonthDay)} of the month` : 'every month';
  }
  const days = daysOf(item);
  const preset = REPEAT_PRESETS.find((p) => p.days.join() === days.join());
  if (preset) return preset.value === 'daily' ? 'every day' : `on ${preset.value}`;
  if (days.length === 0) return 'on no set day';
  if (days.length === 1) return `on ${DAY_PLURAL[days[0]]}`;
  // Five or six days are shorter to say by what they leave out.
  const most = days.length > 4;
  const names = order.filter((d) => days.includes(d) !== most).map((d) => (most && days.length === 6 ? DAY_LONG[d] : DAY_SHORT[d]));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
  return most ? `every day but ${list}` : `on ${list}`;
}
