import { beforeEach, describe, expect, it, vi } from 'vitest';

// undo-redo-store.test.ts's harness: the db layer mocked, the real store driven.
vi.mock('@/lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db')>();
  const nothing = Object.fromEntries(
    Object.entries(actual)
      .filter(([k, v]) => typeof v === 'function' && /^(create|update|delete|restore|set|change)/.test(k))
      .map(([k]) => [k, vi.fn(async () => {})]),
  );
  const empty = Object.fromEntries(
    Object.keys(actual).filter((k) => /^fetch/.test(k)).map((k) => [k, vi.fn(async () => [])]),
  );
  return { ...actual, ...nothing, ...empty, loadPlannerData: vi.fn((_u: string, per: () => Promise<unknown>) => per()) };
});
vi.mock('@/lib/supabase', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/openclaw-registry', () => ({ notifyPlugins: vi.fn() }));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));

import * as db from '@/lib/db';
import { catchUpPlanner, usePlannerStore } from '@/lib/planner-store';
import { shouldShowOnDate } from '@/lib/recurrence';
import { noticeWords } from '@/lib/notice-words';
import type { Item } from '@/lib/planner-types';

// A Thursday.
const TODAY = '2026-03-12';
const SAT = '2026-03-14';
const SUN = '2026-03-15';

const gym = (over: Partial<Item> = {}): Item =>
  ({
    type: 'habit', id: 'gym', title: 'Gym', streak: 3, status: 'pending', completedDates: [], skippedDates: [],
    dailyCounts: {}, repeatFrequency: 'custom', repeatDays: [4], timeBucket: 'morning', ...over,
  }) as Item;

const store = () => usePlannerStore.getState();
const item = (id = 'gym') => store().items.find((i) => i.id === id)!;
const load = async (rows: Item[]) => {
  vi.mocked(db.fetchItems).mockResolvedValue(rows);
  store().clearStore();
  store().identifyUser('user-1');
  await store().initializeStore('user-1');
  vi.mocked(db.setItemMove).mockClear();
  vi.mocked(db.updateItem).mockClear();
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T15:00:00Z`));
  usePlannerStore.setState({ userTimezone: 'UTC' });
  await load([gym()]);
  usePlannerStore.setState({ userTimezone: 'UTC' });
});

describe('moveItemDay', () => {
  it('moves this week alone, with one write about that one occurrence', () => {
    store().moveItemDay('gym', TODAY, SAT);
    expect(item().movedDates).toEqual({ [TODAY]: SAT });
    expect(shouldShowOnDate(item(), TODAY, 'UTC')).toBe(false);
    expect(shouldShowOnDate(item(), SAT, 'UTC')).toBe(true);
    expect(shouldShowOnDate(item(), '2026-03-19', 'UTC')).toBe(true);
    expect(db.setItemMove).toHaveBeenCalledExactlyOnceWith('gym', 'habit', TODAY, SAT);
    expect(db.updateItem).not.toHaveBeenCalled();
  });

  it('a second move replaces the first, and a put-back leaves no trace', () => {
    store().moveItemDay('gym', TODAY, SAT);
    store().moveItemDay('gym', TODAY, SUN);
    expect(item().movedDates).toEqual({ [TODAY]: SUN });
    store().moveItemDay('gym', TODAY, null);
    expect(item().movedDates).toBeUndefined();
    expect(vi.mocked(db.setItemMove).mock.calls.at(-1)).toEqual(['gym', 'habit', TODAY, null]);
  });

  it('a tick on the new day is that day’s, and the streak goes up', () => {
    store().moveItemDay('gym', TODAY, SAT);
    store().toggleHabitStatus('gym', 'done', undefined, new Date(`${SAT}T12:00:00Z`));
    expect(item().completedDates).toEqual([SAT]);
    expect((item() as { streak: number }).streak).toBe(4);
  });

  it('refuses a day the item already has, and writes nothing', () => {
    store().moveItemDay('gym', TODAY, '2026-03-19');
    store().moveItemDay('gym', TODAY, '2026-03-11');
    expect(item().movedDates).toBeUndefined();
    expect(db.setItemMove).not.toHaveBeenCalled();
  });

  it('undo and redo send the move, never the whole map', () => {
    store().moveItemDay('gym', TODAY, SAT);
    store().undo();
    expect(item().movedDates).toBeUndefined();
    expect(vi.mocked(db.setItemMove).mock.calls.at(-1)).toEqual(['gym', 'habit', TODAY, null]);
    store().redo();
    expect(item().movedDates).toEqual({ [TODAY]: SAT });
    expect(vi.mocked(db.setItemMove).mock.calls.at(-1)).toEqual(['gym', 'habit', TODAY, SAT]);
    expect(vi.mocked(db.updateItem).mock.calls.every(([, , u]) => !('movedDates' in u))).toBe(true);
  });

  it('undoing one move leaves the move another device made meanwhile', async () => {
    store().moveItemDay('gym', TODAY, SAT);
    vi.mocked(db.fetchItems).mockResolvedValue([
      gym({ movedDates: { [TODAY]: SAT, '2026-03-19': '2026-03-20' } } as Partial<Item>),
    ]);
    await catchUpPlanner();
    expect(item().movedDates).toEqual({ [TODAY]: SAT, '2026-03-19': '2026-03-20' });
    vi.mocked(db.setItemMove).mockClear();
    store().undo();
    expect(item().movedDates).toEqual({ '2026-03-19': '2026-03-20' });
    expect(vi.mocked(db.setItemMove).mock.calls).toEqual([['gym', 'habit', TODAY, null]]);
  });

  it('is said as a move', () => {
    store().moveItemDay('gym', TODAY, SAT);
    expect(noticeWords(`Move one day to ${SAT}: Gym`)).toMatchObject({ word: 'Moved', name: 'Gym' });
    expect(noticeWords(`Move one day back to ${TODAY}: Gym: legs`)).toMatchObject({ word: 'Moved', name: 'Gym: legs' });
  });
});
