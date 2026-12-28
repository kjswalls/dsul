import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScheduleSheet } from '@/components/mobile/schedule-sheet';
import { addDaysStr } from '@/lib/container-schedule';
import { usePlannerStore } from '@/lib/planner-store';
import { toDateStr } from '@/lib/recurrence';
import { dayPhrase, repeatPhrase, timePhrase } from '@/lib/row-sentence';
import { useScheduleSheet, type SheetMoves } from '@/lib/schedule-sheet-store';

/**
 * The phone's row sheet (components/mobile/schedule-sheet.tsx): the sentence,
 * the days under it, and which of its writes keep it open.
 */

const TZ = 'UTC';
const today = toDateStr(new Date(), TZ);
const tomorrow = addDaysStr(today, 1);

const base = {
  type: 'task',
  title: 'Call the dentist',
  status: 'pending',
  isScheduled: true,
  timeBucket: 'morning',
  priority: 'none',
  order: 0,
  repeatFrequency: 'none',
  completedDates: [],
  skippedDates: [],
  createdAt: '2025-01-01T00:00:00Z',
};
const TASK = { ...base, id: 't1', startDate: today, project: 'Errands' };
const LOOSE = { ...base, id: 't2', isScheduled: false, timeBucket: undefined };
const SERIES = { ...base, id: 't3', startDate: '2025-03-01', repeatFrequency: 'daily' };
const HABIT = { ...base, id: 'h1', type: 'habit', title: 'Read ten pages', timeBucket: 'evening', repeatFrequency: 'daily', streak: 2 };

const live = (id: string) => usePlannerStore.getState().items.find((i) => i.id === id) as unknown as Record<string, unknown>;

function open(item: { id: string; type: string }, dateStr: string | null = today, moves: SheetMoves | null = null) {
  render(<ScheduleSheet />);
  act(() =>
    useScheduleSheet.getState().open({ itemType: item.type === 'habit' ? 'habit' : 'task', item: live(item.id) } as never, dateStr, moves)
  );
  return screen.getByTestId('row-actions-sheet');
}
const dayKey = (day: string) => screen.getAllByTestId('week-day').find((b) => b.dataset.date === day)!;
const undos = () => usePlannerStore.getState().historyIndex;
const isOpen = () => useScheduleSheet.getState().row !== null;

beforeEach(() => {
  const items = [TASK, LOOSE, SERIES, HABIT];
  usePlannerStore.setState({
    items,
    tasks: [TASK, LOOSE, SERIES],
    habits: [HABIT],
    routines: [],
    seasons: [],
    goals: [],
    userTimezone: TZ,
    weekStartDay: 'monday',
    timeFormat: '12h',
  } as never);
});
afterEach(() => {
  act(() => useScheduleSheet.getState().close());
  vi.useRealTimers();
});

describe('the sentence', () => {
  it('says a day by name inside the week and by date past it', () => {
    expect(dayPhrase(undefined, '2026-12-27')).toBe('someday');
    expect(dayPhrase('2026-12-27', '2026-12-27')).toBe('today');
    expect(dayPhrase('2026-12-28', '2026-12-27')).toBe('tomorrow');
    expect(dayPhrase('2027-01-02', '2026-12-27')).toBe('Saturday');
    expect(dayPhrase('2027-01-03', '2026-12-27')).toBe('Jan 3');
    expect(dayPhrase('2026-12-22', '2026-12-27')).toBe('Dec 22');
  });

  it('says a set time over the part of day', () => {
    expect(timePhrase({ timeBucket: 'morning', startTime: '09:30' }, '12h')).toMatch(/^at 9:30/);
    expect(timePhrase({ timeBucket: 'evening' }, '12h')).toBe('in the evening');
    expect(timePhrase({}, '12h')).toBe('at any time');
    // After a day's name the part of day is enough: "tomorrow morning".
    const on = (day: string, timeBucket?: 'morning') => timePhrase({ timeBucket }, '12h', day, '2026-12-27');
    expect(on('2026-12-28', 'morning')).toBe('morning');
    expect(on('2026-12-27', 'morning')).toBe('in the morning');
    expect(on('2027-01-03', 'morning')).toBe('in the morning');
    expect(on('2026-12-28')).toBe('at any time');
  });

  it('says a repeat in words', () => {
    const custom = (repeatDays: number[]) => repeatPhrase({ repeatFrequency: 'custom', repeatDays }, [1, 2, 3, 4, 5, 6, 0]);
    expect(repeatPhrase({ repeatFrequency: 'daily' })).toBe('every day');
    expect(repeatPhrase({ repeatFrequency: 'weekdays' })).toBe('on weekdays');
    expect(custom([1])).toBe('on Mondays');
    expect(custom([0, 1, 3])).toBe('on Mon, Wed & Sun');
    expect(custom([0, 1, 3, 5, 6])).toBe('every day but Tue & Thu');
    expect(custom([1, 2, 3, 4, 5, 6])).toBe('every day but Sunday');
    expect(custom([0, 1, 2, 3, 4, 5, 6])).toBe('every day');
    expect(repeatPhrase({ repeatFrequency: 'monthly', repeatMonthDay: 22 })).toBe('on the 22nd of the month');
    expect(repeatPhrase({ repeatFrequency: 'monthly', repeatMonthDay: 12 })).toBe('on the 12th of the month');
  });
});

describe('a one-off task', () => {
  it('moves to a tapped day and stays open, its word marked as changed', () => {
    const sheet = open(TASK);
    expect(sheet).toHaveTextContent('Do it today in the morning.');
    expect(screen.getByTestId('sheet-word-day')).not.toHaveAttribute('data-set');
    fireEvent.click(dayKey(tomorrow));
    expect(live('t1').startDate).toBe(tomorrow);
    expect(live('t1').timeBucket).toBe('morning');
    expect(isOpen()).toBe(true);
    expect(screen.getByTestId('sheet-word-day')).toHaveTextContent('tomorrow');
    expect(screen.getByTestId('sheet-word-day')).toHaveAttribute('data-set', 'true');
    // Said differently, but not changed.
    expect(sheet).toHaveTextContent('Do it tomorrow morning.');
    expect(screen.getByTestId('sheet-word-time')).not.toHaveAttribute('data-set');
  });

  it('changes the time of day from its word, on the day it has', async () => {
    open(TASK);
    fireEvent.click(screen.getByTestId('sheet-word-time'));
    fireEvent.click(within(screen.getByTestId('sheet-word-menu')).getByText('In the evening'));
    expect(live('t1')).toMatchObject({ timeBucket: 'evening', startDate: today });
    await waitFor(() => expect(screen.queryByTestId('sheet-word-menu')).toBeNull());
    expect(isOpen()).toBe(true);
  });

  it('opens a month for any other day', () => {
    open(TASK);
    fireEvent.click(screen.getByTestId('sheet-another-day'));
    fireEvent.click(screen.getByLabelText('Go to the Next Month'));
    fireEvent.click(within(screen.getByTestId('sheet-calendar')).getAllByText('15')[0]);
    expect(live('t1').startDate).toMatch(/-15$/);
    expect(String(live('t1').startDate) > today).toBe(true);
    // Folded back to the seven days that hold it.
    expect(screen.queryByTestId('sheet-calendar')).toBeNull();
    expect(dayKey(live('t1').startDate as string)).toHaveAttribute('data-chosen');
    expect(isOpen()).toBe(true);
  });

  it('only looks when the days are swiped', () => {
    open(TASK);
    const row = screen.getByRole('group', { name: 'Week' });
    fireEvent.pointerDown(dayKey(tomorrow), { clientX: 300, clientY: 0 });
    fireEvent.pointerMove(row, { clientX: 200, clientY: 0 });
    fireEvent.pointerUp(row, { clientX: 200, clientY: 0 });
    expect(live('t1').startDate).toBe(today);
    expect(dayKey(addDaysStr(today, 7))).toBeInTheDocument();
    expect(screen.getByTestId('sheet-word-day')).toHaveTextContent('today');
  });

  it('writes a scrub once, when the finger lifts', () => {
    open(TASK);
    const row = screen.getByRole('group', { name: 'Week' });
    row.getBoundingClientRect = () => ({ left: 0, width: 700, top: 0, right: 700, bottom: 60, height: 60, x: 0, y: 0, toJSON: () => '' });
    fireEvent.pointerDown(dayKey(today), { clientX: 50, clientY: 0 });
    fireEvent.pointerMove(row, { clientX: 150, clientY: 0 });
    fireEvent.pointerMove(row, { clientX: 250, clientY: 0 });
    expect(live('t1').startDate).toBe(today);
    fireEvent.pointerMove(row, { clientX: 150, clientY: 0 });
    expect(screen.getByTestId('sheet-word-day')).toHaveTextContent('tomorrow');
    const before = undos();
    fireEvent.pointerUp(row, { clientX: 150, clientY: 0 });
    expect(live('t1').startDate).toBe(tomorrow);
    expect(undos()).toBe(before + 1);
  });

  it('goes back to the Braindump and closes', () => {
    open(TASK);
    fireEvent.click(screen.getByTestId('sheet-braindump-button'));
    expect(live('t1').startDate).toBeUndefined();
    expect(isOpen()).toBe(false);
  });

  it('offers Move up and Move down only while it is where it was', () => {
    const up = vi.fn();
    open(TASK, today, { up, down: null });
    expect(screen.getByTestId('sheet-move-down-button')).toBeDisabled();
    fireEvent.click(dayKey(tomorrow));
    expect(screen.getByTestId('sheet-move-up-button')).toBeDisabled();
    fireEvent.click(dayKey(today));
    fireEvent.click(screen.getByTestId('sheet-move-up-button'));
    expect(up).toHaveBeenCalledOnce();
    expect(isOpen()).toBe(false);
  });

  it('folds an open menu on Escape before the sheet', async () => {
    open(TASK);
    fireEvent.click(screen.getByTestId('sheet-word-day'));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sheet-word-menu')).toBeNull());
    expect(isOpen()).toBe(true);
  });
});

describe('a Braindump row', () => {
  it('has no day to say, and takes one', () => {
    const sheet = open(LOOSE, null);
    expect(sheet).toHaveTextContent('Do it someday.');
    expect(screen.queryByTestId('sheet-word-time')).toBeNull();
    expect(screen.queryByTestId('sheet-braindump-button')).toBeNull();
    fireEvent.click(dayKey(today));
    expect(live('t2').startDate).toBe(today);
    expect(sheet).toHaveTextContent('Do it today at any time.');
  });
});

describe('something that repeats', () => {
  it("changes a habit's days, in the week's own order, keeping at least one", () => {
    const sheet = open(HABIT);
    expect(sheet).toHaveTextContent('Do it every day in the evening.');
    expect(within(screen.getByRole('group', { name: 'Repeats on' })).getAllByRole('checkbox')[0]).toHaveAccessibleName('Monday');
    fireEvent.click(screen.getByTestId('sheet-repeat-0'));
    expect(live('h1')).toMatchObject({ repeatFrequency: 'custom', repeatDays: [1, 2, 3, 4, 5, 6] });
    fireEvent.click(screen.getByTestId('sheet-repeat-6'));
    expect(live('h1').repeatFrequency).toBe('weekdays');
    expect(live('h1').repeatDays).toBeUndefined();
    for (const d of [1, 2, 3, 4, 5]) fireEvent.click(screen.getByTestId(`sheet-repeat-${d}`));
    expect(live('h1')).toMatchObject({ repeatFrequency: 'custom', repeatDays: [5] });
    expect(isOpen()).toBe(true);
  });

  it("never moves a series' first day when its time changes", () => {
    open(SERIES);
    expect(screen.queryByTestId('sheet-another-day')).toBeNull();
    fireEvent.click(screen.getByTestId('sheet-word-time'));
    fireEvent.click(within(screen.getByTestId('sheet-word-menu')).getByText('In the afternoon'));
    expect(live('t3')).toMatchObject({ timeBucket: 'afternoon', startDate: '2025-03-01', repeatFrequency: 'daily' });
  });

  it('skips and unskips the day the row was on', () => {
    open(HABIT);
    fireEvent.click(screen.getByTestId('sheet-skip-button'));
    expect(live('h1').skippedDates).toEqual([today]);
    expect(isOpen()).toBe(false);
    act(() => useScheduleSheet.getState().open({ itemType: 'habit', item: live('h1') } as never, today, null));
    fireEvent.click(screen.getByTestId('sheet-unskip-button'));
    expect(live('h1').skippedDates).toEqual([]);
  });

  it('pauses, then offers Resume', () => {
    open(HABIT);
    fireEvent.click(screen.getByTestId('sheet-pause-button'));
    expect(isOpen()).toBe(false);
    act(() => useScheduleSheet.getState().open({ itemType: 'habit', item: live('h1') } as never, today, null));
    expect(screen.getByTestId('sheet-resume-button')).toBeInTheDocument();
  });
});
