import { describe, expect, it } from 'vitest';
import { isLimeColor, skipChanges } from '@/lib/skip-travel';

describe('skipChanges', () => {
  it('finds a date added and a date removed', () => {
    const prev = [
      { id: 'a', skippedDates: ['2026-12-12'] },
      { id: 'b', skippedDates: [] },
    ];
    const next = [
      { id: 'a', skippedDates: [] },
      { id: 'b', skippedDates: ['2026-12-13'] },
    ];
    expect(skipChanges(prev, next)).toEqual([
      { id: 'a', dateStr: '2026-12-12', skipped: false },
      { id: 'b', dateStr: '2026-12-13', skipped: true },
    ]);
  });

  it('ignores untouched items, new items and the same list', () => {
    const shared = ['2026-12-13'];
    const prev = [{ id: 'a', skippedDates: shared }];
    expect(skipChanges(prev, prev)).toEqual([]);
    expect(skipChanges(prev, [{ id: 'a', skippedDates: shared }, { id: 'n', skippedDates: ['2026-12-13'] }])).toEqual([]);
    expect(skipChanges(prev, [{ id: 'a', skippedDates: ['2026-12-13'] }])).toEqual([]);
  });

  it('reads a missing array as empty', () => {
    expect(skipChanges([{ id: 'a' }], [{ id: 'a', skippedDates: ['2026-12-13'] }])).toEqual([
      { id: 'a', dateStr: '2026-12-13', skipped: true },
    ]);
  });
});

describe('isLimeColor', () => {
  it('knows the lime accent in both themes and nothing near it', () => {
    expect(isLimeColor('rgb(198, 244, 50)')).toBe(true);
    expect(isLimeColor('rgb(170, 220, 40)')).toBe(true);
    expect(isLimeColor('rgba(198, 244, 50, 0.1)')).toBe(false);
    expect(isLimeColor('rgb(30, 160, 60)')).toBe(false);
    expect(isLimeColor('rgb(240, 200, 40)')).toBe(false);
    expect(isLimeColor('rgb(240, 239, 235)')).toBe(false);
    expect(isLimeColor('rgba(0, 0, 0, 0)')).toBe(false);
    expect(isLimeColor('oklch(0.86 0.17 125)')).toBe(true);
    expect(isLimeColor('oklch(0.87 0.19 125 / 0.8)')).toBe(true);
    expect(isLimeColor('oklch(0.55 0.2 262)')).toBe(false);
    expect(isLimeColor('oklch(0.86 0.17 125 / 0.1)')).toBe(false);
    expect(isLimeColor('oklab(0.86 -0.098 0.139)')).toBe(true);
    expect(isLimeColor('color(srgb 0.78 0.96 0.2)')).toBe(true);
  });
});
