import { describe, expect, it } from 'vitest';
import { isParkedHabit } from '@/lib/braindump-habits';

describe('isParkedHabit', () => {
  const tz = 'UTC';
  it('is a pause with no return day', () => {
    expect(isParkedHabit({ pausedAt: '2026-12-01T10:00:00Z' }, '2026-12-22', tz)).toBe(true);
  });
  it('is not a pause that ends on a day (a trip, a pick-a-day pause)', () => {
    expect(isParkedHabit({ pausedAt: '2026-12-01T10:00:00Z', pausedUntil: '2027-01-05' }, '2026-12-22', tz)).toBe(false);
  });
  it('is not a habit that was resumed, or never paused', () => {
    expect(isParkedHabit({ pausedAt: '2026-12-01T10:00:00Z', pausedUntil: '2026-12-22' }, '2026-12-22', tz)).toBe(false);
    expect(isParkedHabit({}, '2026-12-22', tz)).toBe(false);
  });
});
