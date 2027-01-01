import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SkippedShelf } from '@/components/planner/skipped-shelf';
import { movedOff } from '@/lib/day-items';
import { rescheduleTakes } from '@/lib/item-verbs';
import { usePlannerStore } from '@/lib/planner-store';
import { skipChanges } from '@/lib/skip-travel';
import type { HabitItem, Task } from '@/lib/planner-types';

/** The day's Moved line (Kirby's pick A, 2027-01-01). */
const THU = '2026-07-16';
const SAT = '2026-07-18';
const gym = (over: Partial<HabitItem> = {}): HabitItem =>
  ({
    type: 'habit', id: 'gym', title: 'Gym', streak: 0, status: 'pending', timeBucket: 'anytime', completedDates: [],
    skippedDates: [], dailyCounts: {}, repeatFrequency: 'custom', repeatDays: [4], movedDates: { [THU]: SAT }, ...over,
  }) as HabitItem;
const input = (habits: HabitItem[], over = {}) => ({
  tasks: [] as Task[], habits, projects: [], dateStr: THU, timezone: 'UTC', typeFilter: 'all' as const,
  showCompletedTasks: true, ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${THU}T12:00:00Z`));
  usePlannerStore.setState({ userTimezone: 'UTC' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('what was moved off a day', () => {
  it('is named on its own day only, with where it went, as the row the store holds', () => {
    const item = gym();
    expect(movedOff(input([item]))).toEqual([{ itemType: 'habit', item, to: SAT }]);
    expect(movedOff(input([item]))![0].item).toBe(item);
    expect(movedOff(input([item], { dateStr: SAT }))).toBeUndefined();
  });

  it('says nothing for a move the repeat left behind, a filtered type, a paused item, or with Show skipped off', () => {
    expect(movedOff(input([gym({ repeatDays: [1] })]))).toBeUndefined();
    expect(movedOff(input([gym()], { typeFilter: 'tasks' }))).toBeUndefined();
    expect(movedOff(input([gym()], { inactiveItemIds: new Set(['gym']) }))).toBeUndefined();
    expect(movedOff(input([gym()], { showSkipped: false }))).toBeUndefined();
  });
});

describe('the Moved line', () => {
  const shelf = (item: HabitItem) =>
    render(<SkippedShelf rows={[]} moved={[{ itemType: 'habit', item, to: SAT }]} dateStr={THU} date={new Date()} />);

  it('says where it went, and the arrow puts it back', () => {
    const moveItemDay = vi.fn();
    usePlannerStore.setState({ moveItemDay });
    shelf(gym());
    const chip = screen.getByTestId('moved-chip');
    expect(chip).toHaveTextContent(/Gym.*Sat/);
    fireEvent.click(screen.getByTestId('moved-back-button'));
    expect(moveItemDay).toHaveBeenCalledWith('gym', THU, null);
  });

  it('has no arrow once it was done there, or its own day has gone by', () => {
    shelf(gym({ completedDates: [SAT] }));
    expect(screen.queryByTestId('moved-back-button')).toBeNull();
    cleanup();
    vi.setSystemTime(new Date('2026-07-17T12:00:00Z'));
    shelf(gym());
    expect(screen.queryByTestId('moved-back-button')).toBeNull();
  });
});

describe('the motion’s changes', () => {
  const at = (movedDates?: Record<string, string>) => [{ id: 'gym', movedDates }];
  it('a move leaves one day and lands on another, and a put-back the other way', () => {
    expect(skipChanges(at(), at({ [THU]: SAT }))).toEqual([
      { id: 'gym', dateStr: THU, skipped: true, moved: true },
      { id: 'gym', dateStr: SAT, skipped: false, moved: true },
    ]);
    expect(skipChanges(at({ [THU]: SAT }), at())).toEqual([
      { id: 'gym', dateStr: SAT, skipped: true, moved: true },
      { id: 'gym', dateStr: THU, skipped: false, moved: true },
    ]);
  });
});

describe('a caller that names the day', () => {
  it('is told when a turn can’t take it, so a recipe says skipped rather than done', () => {
    const weekdays = gym({ repeatFrequency: 'weekdays', repeatDays: undefined, movedDates: undefined });
    const ctx = { dateStr: THU, date: new Date(`${THU}T12:00:00Z`), todayStr: THU, tz: 'UTC', milestoneIds: new Set<string>() };
    expect(rescheduleTakes(weekdays, ctx, '2026-07-17')).toBe(false);
    expect(rescheduleTakes(weekdays, ctx, THU)).toBe(false);
    expect(rescheduleTakes(weekdays, ctx, SAT)).toBe(true);
  });
});
