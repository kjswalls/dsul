import { describe, expect, it } from 'vitest';
import { fieldDayWord } from '@/lib/field-day';

/** The phone field adds to the day on screen and says so (lib/field-day.ts). */
describe('fieldDayWord', () => {
  const today = '2026-12-27'; // a Sunday
  it('says the relative words first', () => {
    expect(fieldDayWord('2026-12-27', today)).toBe('Today');
    expect(fieldDayWord('2026-12-28', today)).toBe('Tomorrow');
    expect(fieldDayWord('2026-12-26', today)).toBe('Yesterday');
  });
  it('names a day within six days by its weekday, across a year end', () => {
    expect(fieldDayWord('2026-12-30', today)).toBe('Wednesday');
    expect(fieldDayWord('2027-01-02', today)).toBe('Saturday');
    expect(fieldDayWord('2026-12-21', today)).toBe('Monday');
  });
  it('names anything further by month and day', () => {
    expect(fieldDayWord('2027-01-03', today)).toBe('Jan 3');
    expect(fieldDayWord('2026-12-20', today)).toBe('Dec 20');
  });
  it('falls back to Today for a malformed day', () => {
    expect(fieldDayWord('nope', today)).toBe('Today');
  });
});
