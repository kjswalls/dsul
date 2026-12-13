import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { phoneVerbContext, runSwipe, swipeSidesFor } from '@/lib/phone-moves';
import { usePlannerStore } from '@/lib/planner-store';
import type { Item } from '@/lib/planner-types';

/**
 * Which item verb each phone swipe means (lib/phone-moves.ts). The gates are
 * the verbs' own (item-verbs.test.ts pins those); this pins the mapping.
 */

const TODAY = '2026-09-26';

const habit = (over: Record<string, unknown> = {}): Item =>
  ({
    id: 'h1', type: 'habit', title: 'Stretch', status: 'pending', repeatFrequency: 'daily',
    completedDates: [], skippedDates: [], dailyCounts: {}, streak: 0, ...over,
  }) as unknown as Item;

const task = (over: Record<string, unknown> = {}): Item =>
  ({
    id: 't1', type: 'task', title: 'Fix sink', status: 'pending', order: 0, isScheduled: false,
    completedDates: [], ...over,
  }) as unknown as Item;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  usePlannerStore.setState({ userTimezone: 'UTC', goals: [] });
});
afterEach(() => vi.useRealTimers());

describe('swipeSidesFor', () => {
  it('a task on today: right to the Braindump, left to Tomorrow, further left Pick a day', () => {
    const t = task({ isScheduled: true, startDate: TODAY, timeBucket: 'anytime' });
    expect(swipeSidesFor(t, phoneVerbContext(t, TODAY))).toEqual({ right: 'braindump', left: 'tomorrow', pick: true });
  });

  it('a braindump row: no right swipe (it is there already), Tomorrow schedules it', () => {
    const t = task();
    expect(swipeSidesFor(t, phoneVerbContext(t, null))).toEqual({ right: null, left: 'tomorrow', pick: true });
  });

  it('a habit: nothing right, Skip today left, no Pick a day', () => {
    const h = habit();
    expect(swipeSidesFor(h, phoneVerbContext(h, TODAY))).toEqual({ right: null, left: 'skip', pick: false });
  });

  it('a finished task offers nothing', () => {
    const t = task({ isScheduled: true, startDate: TODAY, status: 'completed' });
    expect(swipeSidesFor(t, phoneVerbContext(t, TODAY))).toEqual({ right: null, left: null, pick: false });
  });
});

describe('runSwipe', () => {
  it('writes through the verbs: Tomorrow onto the next day, Braindump unschedules', () => {
    const moveTaskToDate = vi.fn();
    const unscheduleTask = vi.fn();
    const t = task({ isScheduled: true, startDate: TODAY, timeBucket: 'anytime' });
    usePlannerStore.setState({ items: [t], moveTaskToDate, unscheduleTask } as never);
    runSwipe('tomorrow', 't1', TODAY);
    expect(moveTaskToDate).toHaveBeenCalledWith('t1', '2026-09-27');
    runSwipe('braindump', 't1', TODAY);
    expect(unscheduleTask).toHaveBeenCalledWith('t1');
  });

  it('schedules a braindump row onto tomorrow', () => {
    const moveTaskToDate = vi.fn();
    usePlannerStore.setState({ items: [task()], moveTaskToDate } as never);
    runSwipe('tomorrow', 't1', null);
    expect(moveTaskToDate).toHaveBeenCalledWith('t1', '2026-09-27');
  });
});
