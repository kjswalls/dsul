import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/db', async (orig) => ({
  ...(await orig<typeof import('@/lib/db')>()),
  createAwayPeriod: vi.fn(async () => {}),
  updateAwayPeriod: vi.fn(async () => {}),
  deleteAwayPeriod: vi.fn(async () => {}),
}));

import { VacationDialog } from '@/components/planner/vacation-dialog';
import { AwayNotice } from '@/components/views/away-notice';
import { useAwayStore } from '@/lib/away-store';
import { usePlannerStore } from '@/lib/planner-store';
import { EMPTY_KEEP, addDays } from '@/lib/away';
import type { Item } from '@/lib/planner-types';

const TODAY = '2026-10-11';
const every = Array.from({ length: 30 }, (_, i) => addDays(TODAY, -(i + 1)));
const habit = (id: string, title: string, completedDates: string[] = [], streak = 0): Item =>
  ({
    type: 'habit', id, title, streak, status: 'pending', completedDates, skippedDates: [],
    dailyCounts: {}, repeatFrequency: 'daily',
  }) as unknown as Item;

// Radix's checkbox measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

/** Opens a half of the pass and taps a day in it. */
const pick = (half: 'leave' | 'back', day: string) => {
  fireEvent.click(screen.getByTestId(`vacation-${half}-on`));
  fireEvent.click(screen.getByTestId(`vacation-day-${day}`));
};
const start = () => {
  fireEvent.click(screen.getByTestId('vacation-submit'));
  act(() => void vi.advanceTimersByTime(600));
};
const label = () => screen.getByTestId('vacation-submit').textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-10-11T15:00:00Z'));
  usePlannerStore.setState({
    items: [habit('meds', 'Take meds', every), habit('gym', 'Gym', [], 9), habit('read', 'Read', [], 2)],
    routines: [],
    userTimezone: 'UTC',
  });
  useAwayStore.setState({ periods: [], loaded: true, available: true, userId: 'u' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useAwayStore.getState().reset();
});

describe('the vacation card', () => {
  it('starts with the month\'s every-day habits kept, starts the trip, and closes once the stub has torn', () => {
    const onOpenChange = vi.fn();
    render(<VacationDialog open onOpenChange={onOpenChange} />);
    expect(screen.getByTestId('vacation-keeps').textContent).toBe('Take meds');
    pick('back', '2026-10-20');
    expect(screen.getByTestId('vacation-length').textContent).toBe('9 days');
    fireEvent.click(screen.getByTestId('vacation-submit'));
    // The card stays itself while it tears, and a second press does nothing.
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('vacation-pass').dataset.torn).toBe('true');
    fireEvent.click(screen.getByTestId('vacation-submit'));
    expect(label()).toContain('Start vacation');
    act(() => void vi.advanceTimersByTime(600));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    const [trip, ...more] = useAwayStore.getState().periods;
    expect(more).toHaveLength(0);
    expect(trip).toMatchObject({ startsOn: TODAY, endsOn: '2026-10-20' });
    expect(trip.keep.itemIds).toEqual(['meds']);
  });

  it('still starts the trip when it is closed mid-tear', () => {
    const { rerender } = render(<VacationDialog open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByTestId('vacation-submit'));
    rerender(<VacationDialog open={false} onOpenChange={() => {}} />);
    expect(useAwayStore.getState().periods).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(600));
    expect(useAwayStore.getState().periods).toHaveLength(1);
  });

  it('closes at once with reduced motion', () => {
    const onOpenChange = vi.fn();
    document.documentElement.setAttribute('data-reduce-motion', '');
    render(<VacationDialog open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByTestId('vacation-submit'));
    document.documentElement.removeAttribute('data-reduce-motion');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('starts today with no day back when neither day is picked', () => {
    render(<VacationDialog open onOpenChange={() => {}} />);
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText('Until you’re back')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId('vacation-submit'));
    start();
    const [trip] = useAwayStore.getState().periods;
    expect(trip).toMatchObject({ startsOn: TODAY, returns: {} });
    expect(trip.endsOn).toBeUndefined();
  });

  it('schedules a trip, never offers a day back before the first day away, and drops one left behind', () => {
    render(<VacationDialog open onOpenChange={() => {}} />);
    pick('back', '2026-10-14');
    pick('leave', '2026-10-16');
    expect(screen.getByText('Open')).toBeTruthy();
    expect(label()).toContain('Schedule vacation');
    fireEvent.click(screen.getByTestId('vacation-back-on'));
    expect((screen.getByTestId('vacation-day-2026-10-16') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('vacation-day-2026-10-20'));
    start();
    expect(useAwayStore.getState().periods[0]).toMatchObject({ startsOn: '2026-10-16', endsOn: '2026-10-20' });
  });

  it('counts the days of a trip under way, whose first day stays put, and leaves its end open', () => {
    useAwayStore.setState({
      periods: [{ id: 'p', startsOn: '2026-10-05', endsOn: '2026-10-20', keep: EMPTY_KEEP, returns: { gym: '2026-10-22' }, fromTrip: {} }],
    });
    render(<VacationDialog open onOpenChange={() => {}} />);
    expect(screen.getByTestId('vacation-length').textContent).toBe('Day 7 of 15');
    expect(screen.queryByTestId('vacation-leave-on')).toBeNull();
    expect(label()).toBe('I’m back');
    fireEvent.click(screen.getByTestId('vacation-back-on'));
    fireEvent.click(screen.getByTestId('vacation-leave-open'));
    expect(label()).toBe('Save');
    fireEvent.click(screen.getByTestId('vacation-submit'));
    const [trip] = useAwayStore.getState().periods;
    expect(trip).toMatchObject({ id: 'p', startsOn: '2026-10-05', returns: {} });
    expect(trip.endsOn).toBeUndefined();
  });

  it('ends a trip under way with "I\'m back"', () => {
    useAwayStore.setState({
      periods: [{ id: 'p', startsOn: '2026-10-05', keep: EMPTY_KEEP, returns: {}, fromTrip: {} }],
    });
    const onOpenChange = vi.fn();
    render(<VacationDialog open onOpenChange={onOpenChange} />);
    expect(screen.getByTestId('vacation-length').textContent).toBe('Day 7');
    // Enter must not end it, so the button isn't what opens focused.
    expect(document.activeElement).not.toBe(screen.getByTestId('vacation-submit'));
    fireEvent.click(screen.getByTestId('vacation-submit'));
    expect(useAwayStore.getState().periods[0].endsOn).toBe(TODAY);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('cancels a trip that has not begun', () => {
    useAwayStore.setState({
      periods: [{ id: 'p', startsOn: '2026-10-16', keep: EMPTY_KEEP, returns: {}, fromTrip: {} }],
    });
    render(<VacationDialog open onOpenChange={() => {}} />);
    expect(label()).toBe('Cancel vacation');
    fireEvent.click(screen.getByTestId('vacation-submit'));
    expect(useAwayStore.getState().periods).toHaveLength(0);
  });

  it('lets the list change what keeps going', () => {
    render(<VacationDialog open editKeep onOpenChange={() => {}} />);
    fireEvent.click(screen.getByLabelText('Gym'));
    expect(screen.getByTestId('vacation-keeps').textContent).toBe('Take meds+1');
  });

  it('folds habits under their routine or project, and trades a ticked routine for the rest when one is unticked', () => {
    const inProject = { ...habit('run', 'Run'), project: 'Health' } as Item;
    usePlannerStore.setState({
      items: [habit('meds', 'Take meds', every), habit('gym', 'Gym'), habit('read', 'Read'), inProject],
      routines: [{ id: 'm', name: 'Morning', itemIds: ['gym', 'read'] }] as never,
    });
    render(<VacationDialog open editKeep onOpenChange={() => {}} />);
    // Listed once, under what holds it.
    expect(screen.queryByLabelText('Gym')).toBeNull();
    expect(screen.queryByLabelText('Run')).toBeNull();
    expect(screen.getByLabelText('Take meds')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Morning'));
    expect(screen.getByTestId('vacation-keeps').textContent).toBe('Morning+1');
    fireEvent.click(screen.getByRole('button', { name: /in Morning/ }));
    expect(screen.getByLabelText('Gym').dataset.state).toBe('checked');
    fireEvent.click(screen.getByLabelText('Gym'));
    expect(screen.getByLabelText('Read').dataset.state).toBe('checked');
    expect(screen.getByRole('checkbox', { name: 'Morning' }).dataset.state).toBe('indeterminate');
    expect(screen.getByRole('button', { name: /in Morning, 1 of 2/ })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Health'));
    start();
    const { keep } = useAwayStore.getState().periods[0];
    expect(keep.routineIds).toEqual([]);
    expect([...keep.itemIds].sort()).toEqual(['meds', 'read', 'run']);
  });
});

describe('the line beside the date', () => {
  it('says until when, what still runs, and ends the trip on "I\'m back"', () => {
    useAwayStore.setState({
      periods: [{ id: 'p', startsOn: '2026-10-05', endsOn: '2026-10-20', keep: { ...EMPTY_KEEP, itemIds: ['meds'] }, returns: {}, fromTrip: {} }],
    });
    render(<AwayNotice />);
    expect(screen.getByTestId('away-notice').textContent).toContain('On vacation until Tue, Oct 20 · 1 item not paused');
    fireEvent.click(screen.getByTestId('away-notice-verb'));
    expect(useAwayStore.getState().periods[0].endsOn).toBe(TODAY);
  });

  it('offers to bring everything back while habits ease in', () => {
    useAwayStore.setState({
      periods: [{ id: 'p', startsOn: '2026-10-01', endsOn: '2026-10-10', keep: EMPTY_KEEP, returns: { gym: '2026-10-14' }, fromTrip: {} }],
    });
    render(<AwayNotice />);
    expect(screen.getByTestId('away-notice').dataset.awayState).toBe('easing');
    fireEvent.click(screen.getByTestId('away-notice-verb'));
    expect(useAwayStore.getState().periods[0].returns).toEqual({});
  });
});
