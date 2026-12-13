/**
 * The phone's empty screens (mobile overhaul phase 6, Q1; mock #d-r16 "Q1 One
 * quiet line"): one plain line saying what is empty, and at most one thing to
 * do about it, as a link. No pictures, no serif, no italics.
 */

export const PHONE_EMPTY_DAY = 'Nothing planned.';

/**
 * The line under it on a day: type in the bar, or bring some in from
 * Braindump when it holds any (up to three, the spec's "bring 3 in"). With
 * nothing waiting there is no link: a link to an empty drawer is no action.
 */
export function phoneEmptyDayAction(braindumpOpen: number | null): { before: string; link: string | null; after: string } {
  const n = Math.min(3, braindumpOpen ?? 0);
  if (n <= 0) return { before: 'Type below to add something.', link: null, after: '' };
  return { before: 'Type below, or ', link: `bring ${n} in from Braindump`, after: '.' };
}
