import { describe, expect, it } from 'vitest';
import { skipChanges } from '@/lib/skip-travel';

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
