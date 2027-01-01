/**
 * lib/unsaved-clash.ts: whose value stands when an item was changed here while
 * it could not be saved, and on another device meanwhile.
 */
import { describe, expect, it } from 'vitest';
import type { Item } from '@/lib/planner-types';
import type { UnsavedEntry } from '@/lib/unsaved';
import { CLOCK_MARGIN_MS, judge, kinOf, mergeNotes, valueOf } from '@/lib/unsaved-clash';

const T = 1_000_000;
const row = (extra: Record<string, unknown> = {}): Item =>
  ({ id: 'a', type: 'task', title: 'A', status: 'pending', order: 0, completedDates: [], skippedDates: [], ...extra }) as Item;

/** What waits after `fields` and `dates` were changed at T, from a row that read `was`. */
function waiting(was: Item, fields: Record<string, unknown>, dates: Record<string, boolean> = {}): UnsavedEntry {
  const parts = [...Object.keys(fields).map((k) => `field:${k}`), ...Object.keys(dates)];
  return {
    id: 'a',
    userId: 'u',
    type: was.type,
    since: T,
    notBefore: 0,
    fields,
    dates: Object.fromEntries(Object.entries(dates).map(([k, on]) => [k, { on, adjustStreak: true }])),
    at: Object.fromEntries(parts.map((p) => [p, T])),
    known: Object.fromEntries(parts.flatMap(kinOf).map((p) => [p, [valueOf(was, p)]])),
  };
}
const LATER = T + 1;
const LONG_BEFORE = T - CLOCK_MARGIN_MS - 1;

describe('judge', () => {
  it('leaves alone what nobody else changed', () => {
    expect(judge(waiting(row(), { title: 'B' }), row({ notes: 'theirs', order: 4 }), LATER).clash).toBe(false);
  });

  it('gives way to a newer title, and says so', () => {
    const v = judge(waiting(row(), { title: 'B' }), row({ title: 'C' }), LATER);
    expect(v).toMatchObject({ drop: ['field:title'], lost: { fields: { title: 'B' }, what: 'rename' } });
  });

  it('stands when it was made after the row last changed, and not inside the clocks margin', () => {
    const e = waiting(row(), { title: 'B' });
    expect(judge(e, row({ title: 'C' }), LONG_BEFORE).clash).toBe(false);
    expect(judge(e, row({ title: 'C' }), T - 1_000).clash).toBe(true);
    expect(judge(e, row({ title: 'C' }), null).clash).toBe(true);
  });

  it('knows its own value when an unanswered write landed after all', () => {
    const e = waiting(row(), { title: 'C' });
    e.known!['field:title'].push('B');
    expect(judge(e, row({ title: 'B' }), LATER).clash).toBe(false);
  });

  it('a change put back to what it was is no change, and says nothing', () => {
    const v = judge(waiting(row(), { title: 'A' }), row({ title: 'C' }), LONG_BEFORE);
    expect(v).toMatchObject({ drop: ['field:title'], lost: null });
  });

  it('reads one moment, and one empty field, one way', () => {
    const e = waiting(row({ type: 'habit' }), { pausedAt: '2026-12-20T10:00:00.000Z', project: undefined });
    const landed = row({ type: 'habit', pausedAt: '2026-12-20T10:00:00+00:00', project: '' });
    expect(judge(e, landed, LATER).clash).toBe(false);
  });

  it('judges a place as one thing', () => {
    const was = row({ startDate: '2026-12-20', startTime: '09:00' });
    const theirs = row({ startDate: '2026-12-21', startTime: '09:00' });
    const e = waiting(was, { startTime: '15:00' });
    expect(judge(e, theirs, LATER)).toMatchObject({ drop: ['field:startTime'], lost: { what: 'move', fields: { startDate: '2026-12-20', startTime: '15:00' } } });
    expect(judge(e, theirs, LONG_BEFORE).fields).toEqual({ startDate: '2026-12-20' });
    // A length is its own.
    expect(judge(waiting(was, { duration: 30 }), theirs, LATER).clash).toBe(false);
  });

  it('does not take a renamed project for a refiled item', () => {
    const was = row({ project: 'Work', projectId: 'p1' });
    const e = waiting(was, { project: 'Home', projectId: 'p2' });
    expect(judge(e, row({ project: 'Job', projectId: 'p1' }), LATER).clash).toBe(false);
    expect(judge(e, row({ project: 'Gym', projectId: 'p3' }), LATER).lost?.fields).toEqual({ project: 'Home', projectId: 'p2' });
  });

  it('says nothing about an order that gave way', () => {
    expect(judge(waiting(row(), { order: 3 }), row({ order: 5 }), LATER)).toMatchObject({ drop: ['field:order'], lost: null });
  });

  it('judges nothing it has no word on', () => {
    const e = waiting(row(), { title: 'B' });
    delete e.known;
    expect(judge(e, row({ title: 'C' }), LATER).clash).toBe(false);
  });
});

describe('days', () => {
  const D = '2026-12-20';
  const habit = (done: string[] = [], skipped: string[] = [], extra = {}) =>
    row({ type: 'habit', completedDates: done, skippedDates: skipped, ...extra });
  const c = `completed:${D}`;
  const s = `skipped:${D}`;

  it('of different dates merge by themselves', () => {
    expect(judge(waiting(habit(), {}, { [c]: true }), habit(['2026-12-19']), LATER).clash).toBe(false);
  });

  it('done beats skipped, whichever side it is on', () => {
    expect(judge(waiting(habit(), {}, { [c]: true }), habit([], [D]), LATER).days).toEqual({ [c]: true, [s]: false });
    expect(judge(waiting(habit(), {}, { [c]: false, [s]: true }), habit([D]), LATER).drop).toEqual([c, s]);
  });

  it('a provably later skip stands over a tick', () => {
    expect(judge(waiting(habit(), {}, { [c]: false, [s]: true }), habit([D]), LONG_BEFORE).days).toEqual({ [c]: false, [s]: true });
  });

  it('a tick undone here again does not take theirs off', () => {
    expect(judge(waiting(habit(), {}, { [c]: false }), habit([D]), LONG_BEFORE)).toMatchObject({ drop: [c], lost: null });
  });

  it('counts take the higher, day by day', () => {
    const was = habit([], [], { dailyCounts: { [D]: 1 } });
    const theirs = habit([], [], { dailyCounts: { [D]: 3, '2026-12-19': 2 } });
    const v = judge(waiting(was, { dailyCounts: { [D]: 2 } }), theirs, LATER);
    expect(v.fields.dailyCounts).toEqual({ [D]: 3, '2026-12-19': 2 });
  });
});

describe('mergeNotes', () => {
  it.each([
    ['both add at the end', 'milk', 'milk\neggs', 'milk\nbread', 'milk\nbread\neggs'],
    ['both write the first words', '', 'mine', 'theirs', 'theirs\nmine'],
    ['different lines', 'a\nb\nc', 'A\nb\nc', 'a\nb\nC', 'A\nb\nC'],
    ['one line, two ways', 'a', 'a b', 'a c', 'a c\n\na b'],
    ['cleared here, written there', 'a', '', 'a b', 'a b'],
    ['cleared there, written here', 'a', 'a b', '', 'a b'],
    ['a line taken out here, one added there', 'a\nb', 'a', 'a\nb\nc', 'a\nc'],
    ['a line taken out there, one added here', 'a\nb', 'a\nb\nc', 'a', 'a\nc'],
    ['cleared here, added to there', 'a', '', 'a\nb', 'b'],
    ['already in theirs', 'a', 'a\nb', 'a\nb\nc', 'a\nb\nc'],
  ])('%s', (_name, base, ours, theirs, both) => {
    expect(mergeNotes(base, ours, theirs)).toBe(both);
  });
});

describe('a moved day', () => {
  const THU = '2027-01-07';
  const SAT = '2027-01-09';
  const moving = (to: string | null, was = row()): UnsavedEntry => ({
    ...waiting(was, {}),
    moves: { [THU]: to },
    at: { [`moved:${THU}`]: T },
    known: { [`moved:${THU}`]: [valueOf(was, `moved:${THU}`)] },
  });

  it('goes out when nothing happened to it there', () => {
    expect(judge(moving(SAT), row({ title: 'theirs' }), LATER).clash).toBe(false);
  });

  it('gives way to another move of the same day, unless made after it', () => {
    const theirs = row({ movedDates: { [THU]: '2027-01-10' } });
    expect(judge(moving(SAT), theirs, LATER).drop).toEqual([`moved:${THU}`]);
    expect(judge(moving(SAT), theirs, LONG_BEFORE).clash).toBe(false);
  });

  it('is dropped once that day was done or skipped there, however late it was made', () => {
    for (const theirs of [row({ completedDates: [THU] }), row({ skippedDates: [THU] })]) {
      expect(judge(moving(SAT), theirs, LONG_BEFORE).drop).toEqual([`moved:${THU}`]);
    }
  });

  it('is dropped when another occurrence was moved onto its new day there', () => {
    expect(judge(moving(SAT), row({ movedDates: { '2027-01-14': SAT } }), LATER).drop).toEqual([`moved:${THU}`]);
  });
});
