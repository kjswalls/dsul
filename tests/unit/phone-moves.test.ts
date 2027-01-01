import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ITEM_VERBS } from '@/lib/item-verbs';
import { canPickDay, canSkipDay, canTomorrow, moveWords, phoneVerbContext, pickPhoneDay, runPhoneMove, swipeSidesFor, tomorrowTarget } from '@/lib/phone-moves';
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

  it('a braindump row: right to Today, left to Tomorrow', () => {
    const t = task();
    expect(swipeSidesFor(t, phoneVerbContext(t, null))).toEqual({ right: 'today', left: 'tomorrow', pick: true });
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

describe('one turn of something that repeats', () => {
  // TODAY is a Saturday.
  const at = (i: Item, day: string | null = TODAY) => ({ ctx: phoneVerbContext(i, day), sides: swipeSidesFor(i, phoneVerbContext(i, day)) });

  it('goes to tomorrow when tomorrow is free, and keeps Skip as its swipe', () => {
    const h = habit({ repeatFrequency: 'custom', repeatDays: [6] });
    const { ctx, sides } = at(h);
    expect(canTomorrow(h, ctx)).toBe(true);
    expect(sides).toEqual({ right: null, left: 'skip', pick: true });
  });

  it('offers no Tomorrow when the next day has the habit already, today or on a later row', () => {
    const h = habit({ repeatFrequency: 'weekends' });
    expect(canTomorrow(h, at(h).ctx)).toBe(false);
    expect(canPickDay(h, at(h).ctx)).toBe(true);
    const next = at(h, '2026-10-03').ctx;
    expect(canTomorrow(h, next)).toBe(false);
    expect(tomorrowTarget(h, next)).toBeNull();
  });

  it('is not there to skip, tick or move once it went to another day', () => {
    const h = habit({ repeatFrequency: 'custom', repeatDays: [6], movedDates: { [TODAY]: '2026-09-28' } });
    const { ctx, sides } = at(h, null);
    expect(sides).toEqual({ right: null, left: null, pick: false });
    expect(ITEM_VERBS.tick.eligible(h, ctx)).toBe(false);
  });

  it('rests while the item is paused', () => {
    const h = habit({ repeatFrequency: 'custom', repeatDays: [6], pausedAt: '2026-09-20T12:00:00Z' });
    expect(at(h).sides.pick).toBe(false);
    expect(canTomorrow(h, at(h).ctx)).toBe(false);
  });

  it('a repeating task still in the braindump keeps the undated moves, a start day on it or not', () => {
    for (const over of [{}, { startDate: TODAY }]) {
      const t = task({ repeatFrequency: 'custom', repeatDays: [6], ...over });
      expect(canSkipDay(t, at(t, null).ctx)).toBe(false);
      expect(at(t, null).sides.pick).toBe(true);
    }
    const t = task({ repeatFrequency: 'custom', repeatDays: [6] });
    expect(at(t, null).sides).toEqual({ right: 'today', left: 'tomorrow', pick: true });
  });
});

describe('runPhoneMove', () => {
  it('Today puts an undated item on today, and leaves a dated one alone', () => {
    const moveTaskToDate = vi.fn();
    const undated = task();
    const dated = task({ id: 't2', isScheduled: true, startDate: '2026-09-20', timeBucket: 'anytime' });
    usePlannerStore.setState({ items: [undated, dated], moveTaskToDate } as never);
    runPhoneMove('today', 't1', null);
    runPhoneMove('today', 't2', '2026-09-20');
    expect(moveTaskToDate.mock.calls.map((c) => c.slice(0, 2))).toEqual([['t1', TODAY]]);
  });

  it('writes through the verbs: Tomorrow onto the next day, Braindump unschedules', () => {
    const moveTaskToDate = vi.fn();
    const unscheduleTask = vi.fn();
    const t = task({ isScheduled: true, startDate: TODAY, timeBucket: 'anytime' });
    usePlannerStore.setState({ items: [t], moveTaskToDate, unscheduleTask } as never);
    runPhoneMove('tomorrow', 't1', TODAY);
    expect(moveTaskToDate).toHaveBeenCalledWith('t1', '2026-09-27');
    runPhoneMove('braindump', 't1', TODAY);
    expect(unscheduleTask).toHaveBeenCalledWith('t1');
  });

  it('schedules a braindump row onto tomorrow', () => {
    const moveTaskToDate = vi.fn();
    usePlannerStore.setState({ items: [task()], moveTaskToDate } as never);
    runPhoneMove('tomorrow', 't1', null);
    expect(moveTaskToDate).toHaveBeenCalledWith('t1', '2026-09-27');
  });
});

describe('runPhoneMove re-gates', () => {
  it('does not unschedule a braindump row, and skips a habit only where it may', () => {
    const unscheduleTask = vi.fn();
    const setItemSkipped = vi.fn();
    usePlannerStore.setState({ items: [task(), habit()], unscheduleTask, setItemSkipped } as never);
    runPhoneMove('braindump', 't1', null);
    expect(unscheduleTask).not.toHaveBeenCalled();
    runPhoneMove('skip', 'h1', TODAY);
    expect(setItemSkipped).toHaveBeenCalledWith('h1', true, expect.any(Date));
  });
});

describe('pickPhoneDay', () => {
  it('reschedules through the verb', () => {
    const moveTaskToDate = vi.fn();
    const t = task({ isScheduled: true, startDate: TODAY, timeBucket: 'anytime' });
    usePlannerStore.setState({ items: [t], moveTaskToDate } as never);
    pickPhoneDay('t1', TODAY, '2026-10-02');
    expect(moveTaskToDate).toHaveBeenCalledWith('t1', '2026-10-02');
  });
});

describe('tomorrowTarget and moveWords', () => {
  it("today's row: Tomorrow, and Skip today for a habit", () => {
    const t = task({ isScheduled: true, startDate: TODAY, timeBucket: 'anytime' });
    const ctx = phoneVerbContext(t, TODAY);
    expect(tomorrowTarget(t, ctx)).toBe('2026-09-27');
    expect(moveWords(t, ctx).tomorrow).toBe('Tomorrow');
    const h = habit();
    expect(moveWords(h, phoneVerbContext(h, TODAY)).skip).toBe('Skip today');
  });

  it('a Week List row two days out carries to its next day, and says so', () => {
    const day = '2026-09-28';
    const t = task({ isScheduled: true, startDate: day, timeBucket: 'anytime' });
    const ctx = phoneVerbContext(t, day);
    expect(tomorrowTarget(t, ctx)).toBe('2026-09-29');
    expect(moveWords(t, ctx).tomorrow).toBe('Next day');
    const h = habit();
    expect(moveWords(h, phoneVerbContext(h, day)).skip).toBe('Skip');
  });

  it('a braindump row goes to tomorrow', () => {
    const t = task();
    const ctx = phoneVerbContext(t, null);
    expect(tomorrowTarget(t, ctx)).toBe('2026-09-27');
    expect(moveWords(t, ctx).tomorrow).toBe('Tomorrow');
  });
});
