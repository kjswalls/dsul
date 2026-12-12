import type { RepeatWhen } from '@/lib/new-item-shape';

/**
 * Weekdays as a repeat rule: the shared vocabulary of every place that lets
 * someone pick a habit's days by letter (the routine dialog's habit table, the
 * routine's add row). 0 is Sunday, as `Date.getDay()` and `repeatDays` count.
 */

export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
export const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DAY_PLURAL = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

export const REPEAT_PRESETS: { value: RepeatWhen; label: string; days: number[] }[] = [
  { value: 'daily', label: 'Daily', days: ALL_DAYS },
  { value: 'weekdays', label: 'Weekdays', days: [1, 2, 3, 4, 5] },
  { value: 'weekends', label: 'Weekends', days: [0, 6] },
];

/** The week as the user starts it: Sunday, Monday or Saturday first. */
export function weekOrder(start: 'sunday' | 'monday' | 'saturday'): number[] {
  const first = start === 'monday' ? 1 : start === 'saturday' ? 6 : 0;
  return ALL_DAYS.map((i) => (first + i) % 7);
}

/** Days on → the repeat rule the item stores ('custom' only when no preset fits). */
export function ruleFor(days: number[]): { frequency: RepeatWhen; days?: number[] } {
  const sorted = [...days].sort((a, b) => a - b);
  const preset = REPEAT_PRESETS.find((p) => p.days.join() === sorted.join());
  return preset ? { frequency: preset.value } : { frequency: 'custom', days: sorted };
}

/** A days pick in words, in the user's week order: "Weekdays", "Thu only", "Mon Wed Fri". */
export function daysLabel(days: number[], order: number[] = ALL_DAYS): string {
  const preset = REPEAT_PRESETS.find((p) => p.days.join() === [...days].sort((a, b) => a - b).join());
  if (preset) return preset.label;
  const named = order.filter((d) => days.includes(d)).map((d) => DAY_SHORT[d]);
  return named.length === 1 ? `${named[0]} only` : named.join(' ');
}
