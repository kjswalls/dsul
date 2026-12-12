// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

/**
 * A routine as things done regularly, in order (Kirby, 2026-09-27), drawn as
 * ONE list since 2026-12-07 (components/planner/routine-habits.tsx): today's
 * members first in the routine's own sequence, the rest under "Not on today",
 * and an add row that makes a habit already in the routine. Also ⌘K "Run …".
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/routine/r1',
  useParams: () => ({}),
}));

import { RoutineHabits } from '@/components/planner/routine-habits';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { resolveCommands, type CommandContext } from '@/lib/commands';
import type { Item, Routine } from '@/lib/planner-types';

// 2026-09-26 is a Saturday.
const TODAY = '2026-09-26';

const habit = (id: string, title: string, extra: Record<string, unknown> = {}): Item =>
  ({
    id,
    type: 'habit',
    title,
    status: 'pending',
    repeatFrequency: 'daily',
    timeBucket: 'morning',
    completedDates: [],
    skippedDates: [],
    streak: 0,
    ...extra,
  }) as unknown as Item;

const pristine = usePlannerStore.getState();

function seed(items: Item[], routine: Routine) {
  usePlannerStore.setState({
    items,
    tasks: [],
    habits: items,
    routines: [routine],
    seasons: [],
    goals: [],
    userTimezone: 'UTC',
    weekStartDay: 'sunday',
    timeFormat: '12h',
    // No user: the store's writes stay local, which is all a render test needs.
    userId: null,
    isLoading: false,
    collectionsAvailable: true,
  } as never);
}

const rowIds = () => screen.getAllByTestId('routine-member').map((r) => r.getAttribute('data-item-id'));

beforeEach(() => {
  usePlannerStore.setState(pristine, true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('RoutineHabits', () => {
  const water = habit('h1', 'Water');
  const stretch = habit('h2', 'Stretch');
  // Weekdays only: not on a Saturday, so under "Not on today".
  const commute = habit('h3', 'Commute reading', { repeatFrequency: 'weekdays' });
  const morning: Routine = { id: 'r1', name: 'Morning', itemIds: ['h3', 'h2', 'h1'] };

  it("lists today's members first in the routine's order, then the rest under a quiet line", () => {
    seed([water, stretch, commute], morning);
    render(<RoutineHabits routine={morning} />);
    expect(rowIds()).toEqual(['h2', 'h1', 'h3']);
    expect(screen.getByTestId('routine-member-divider').textContent).toBe('Not on today');
    expect(screen.getAllByTestId('routine-habit-tick')).toHaveLength(2);
  });

  it('marks the first open member as next and counts how far through today is', () => {
    seed([water, habit('h2', 'Stretch', { completedDates: [TODAY] }), commute], morning);
    render(<RoutineHabits routine={morning} />);
    const next = screen.getByTestId('routine-habit-next');
    expect(next.closest('[data-testid="routine-member"]')?.getAttribute('data-item-id')).toBe('h1');
    expect(screen.getByTestId('routine-members').textContent).toContain('1 of 2 today');
  });

  it('ticks through the same verb as the console row, for today', () => {
    seed([water, stretch, commute], morning);
    render(<RoutineHabits routine={morning} />);
    const first = screen.getAllByTestId('routine-member')[0];
    fireEvent.click(within(first).getByTestId('routine-habit-tick'));
    const h2 = usePlannerStore.getState().items.find((i) => i.id === 'h2') as unknown as {
      completedDates: string[];
    };
    expect(h2.completedDates).toContain(TODAY);
  });

  it("moves a member within the routine's own order from its grip's keys", () => {
    seed([water, stretch, commute], morning);
    render(<RoutineHabits routine={morning} />);
    // Water is drawn second; Up on its grip swaps it with Stretch in the stored order.
    fireEvent.keyDown(screen.getAllByTestId('routine-member-grip')[1], { key: 'ArrowUp' });
    expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['h3', 'h1', 'h2']);
  });

  it('moves a member with Alt+arrows from anywhere in its row', () => {
    seed([water, stretch, commute], morning);
    render(<RoutineHabits routine={morning} />);
    const firstOpen = screen.getAllByTestId('routine-member-open')[0];
    // Plain arrows on the title do nothing; Alt+Down moves Stretch below Water.
    fireEvent.keyDown(firstOpen, { key: 'ArrowDown' });
    expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['h3', 'h2', 'h1']);
    fireEvent.keyDown(firstOpen, { key: 'ArrowDown', altKey: true });
    expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['h3', 'h1', 'h2']);
  });

  it('has no arrow buttons any more, only grips', () => {
    seed([water, stretch, commute], morning);
    render(<RoutineHabits routine={morning} />);
    expect(screen.queryByTestId('routine-member-up')).toBeNull();
    expect(screen.queryByTestId('routine-member-down')).toBeNull();
    expect(screen.getAllByTestId('routine-member-grip')).toHaveLength(3);
  });

  it('never moves a row across the "Not on today" line', () => {
    seed([water, stretch, commute], morning);
    render(<RoutineHabits routine={morning} />);
    // Drawn h2, h1 | h3. h1's down and h3's up would swap rows that are not
    // neighbours in the stored order (h3, h2, h1).
    const grips = screen.getAllByTestId('routine-member-grip');
    fireEvent.keyDown(grips[1], { key: 'ArrowDown' });
    fireEvent.keyDown(grips[2], { key: 'ArrowUp' });
    expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['h3', 'h2', 'h1']);
  });

  describe('dragging a grip', () => {
    // jsdom lays nothing out: give each row a 30px box, stacked.
    let rect: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const i = Number(this.getAttribute('data-member-index') ?? -1);
        const top = i < 0 ? 0 : i * 30;
        return { top, bottom: top + 30, height: 30, left: 0, right: 300, width: 300, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
      });
    });
    afterEach(() => rect.mockRestore());

    const drag = (grip: HTMLElement, fromY: number, toY: number) => {
      fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientY: fromY });
      fireEvent.pointerMove(window, { pointerId: 1, clientY: fromY + 10 });
      fireEvent.pointerMove(window, { pointerId: 1, clientY: toY });
    };

    it('drops a row where the line shows', () => {
      const a = habit('a', 'A'), b = habit('b', 'B'), c = habit('c', 'C');
      seed([a, b, c], { ...morning, itemIds: ['a', 'b', 'c'] });
      render(<RoutineHabits routine={usePlannerStore.getState().routines[0]} />);
      drag(screen.getAllByTestId('routine-member-grip')[0], 15, 80);
      // Below C's middle (75): the line sits at the list's end.
      expect(screen.getByTestId('routine-member-drop-line').style.top).toBe('90px');
      fireEvent.pointerUp(window, { pointerId: 1, clientY: 80 });
      expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['b', 'c', 'a']);
      expect(screen.queryByTestId('routine-member-drop-line')).toBeNull();
    });

    it('moves nothing on a press that never travels', () => {
      const a = habit('a', 'A'), b = habit('b', 'B');
      seed([a, b], { ...morning, itemIds: ['a', 'b'] });
      render(<RoutineHabits routine={usePlannerStore.getState().routines[0]} />);
      const grip = screen.getAllByTestId('routine-member-grip')[0];
      fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientY: 15 });
      fireEvent.pointerUp(window, { pointerId: 1, clientY: 16 });
      expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['a', 'b']);
    });

    it('drops nothing after Escape', () => {
      const a = habit('a', 'A'), b = habit('b', 'B');
      seed([a, b], { ...morning, itemIds: ['a', 'b'] });
      render(<RoutineHabits routine={usePlannerStore.getState().routines[0]} />);
      drag(screen.getAllByTestId('routine-member-grip')[0], 15, 55);
      fireEvent.keyDown(window, { key: 'Escape' });
      fireEvent.pointerUp(window, { pointerId: 1, clientY: 55 });
      expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['a', 'b']);
    });

    it('keeps a drag on its own side of "Not on today"', () => {
      seed([water, stretch, commute], morning);
      render(<RoutineHabits routine={morning} />);
      // Drawn h2, h1 | h3: drag Stretch (h2) far below Commute.
      drag(screen.getAllByTestId('routine-member-grip')[0], 15, 200);
      fireEvent.pointerUp(window, { pointerId: 1, clientY: 200 });
      // It lands at the end of its own run (below Water), never past the line.
      expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['h3', 'h1', 'h2']);
    });
  });

  it('adds a new daily habit straight into the routine, at the end', () => {
    seed([water, stretch, commute], { ...morning, usualTime: '07:00' });
    render(<RoutineHabits routine={usePlannerStore.getState().routines[0]} />);
    const input = screen.getByPlaceholderText('Add a habit to Morning');
    fireEvent.change(input, { target: { value: 'Journal' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const made = usePlannerStore.getState().items.find((i) => i.title === 'Journal') as unknown as {
      id: string;
      type: string;
      repeatFrequency: string;
      timeBucket: string;
    };
    expect(made).toMatchObject({ type: 'habit', repeatFrequency: 'daily', timeBucket: 'morning' });
    expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['h3', 'h2', 'h1', made.id]);
  });

  describe('days on the add row (Kirby\'s pick C, 2026-12-12)', () => {
    const made = (title: string) =>
      usePlannerStore.getState().items.find((i) => i.title === title) as unknown as {
        repeatFrequency: string;
        repeatDays?: number[];
      };

    it('hides the day letters at rest and shows them once the row is in use, with no "Daily" word', () => {
      seed([water], morning);
      render(<RoutineHabits routine={usePlannerStore.getState().routines[0]} />);
      expect(screen.queryByTestId('routine-new-habit-days')).toBeNull();
      const input = screen.getByPlaceholderText('Add a habit to Morning');
      fireEvent.focus(input);
      expect(screen.getByTestId('routine-new-habit-days')).toBeTruthy();
      expect(screen.queryByTestId('routine-new-habit-days-label')).toBeNull();
      fireEvent.blur(input);
      expect(screen.queryByTestId('routine-new-habit-days')).toBeNull();
      fireEvent.change(input, { target: { value: 'Journal' } });
      expect(screen.getByTestId('routine-new-habit-days')).toBeTruthy();
    });

    it('makes a habit on the picked days, in the week order from settings, then resets to daily', () => {
      seed([water], morning);
      usePlannerStore.setState({ weekStartDay: 'monday' } as never);
      render(<RoutineHabits routine={usePlannerStore.getState().routines[0]} />);
      const input = screen.getByPlaceholderText('Add a habit to Morning');
      fireEvent.change(input, { target: { value: 'Trash' } });
      const days = screen.getByTestId('routine-new-habit-days');
      const letters = within(days).getAllByRole('button');
      expect(letters.map((b) => b.getAttribute('data-day'))).toEqual(['1', '2', '3', '4', '5', '6', '0']);
      // Thursday only: turn off the other six.
      for (const day of ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Fridays', 'Saturdays']) {
        fireEvent.click(within(days).getByLabelText(day));
      }
      expect(screen.getByTestId('routine-new-habit-days-label').textContent).toBe('Thu only');
      // The last day on stays on.
      fireEvent.click(within(days).getByLabelText('Thursdays'));
      expect(within(days).getByLabelText('Thursdays').getAttribute('aria-pressed')).toBe('true');
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(made('Trash')).toMatchObject({ repeatFrequency: 'custom', repeatDays: [4] });

      fireEvent.change(input, { target: { value: 'Sweep' } });
      expect(screen.queryByTestId('routine-new-habit-days-label')).toBeNull();
      fireEvent.click(within(screen.getByTestId('routine-new-habit-days')).getByLabelText('Saturdays'));
      fireEvent.click(within(screen.getByTestId('routine-new-habit-days')).getByLabelText('Sundays'));
      expect(screen.getByTestId('routine-new-habit-days-label').textContent).toBe('Weekdays');
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(made('Sweep').repeatFrequency).toBe('weekdays');
    });
  });

  it('draws no checkboxes while the routine is paused: nothing of it is on today', () => {
    const paused = { ...morning, pausedAt: '2026-09-20T08:00:00Z' };
    seed([water, stretch, commute], paused);
    render(<RoutineHabits routine={paused} />);
    expect(screen.queryAllByTestId('routine-habit-tick')).toHaveLength(0);
    expect(screen.queryByTestId('routine-member-divider')).toBeNull();
  });
});

describe('⌘K Run …', () => {
  const ctx: CommandContext = {
    theme: { resolved: 'light', value: 'light', set: () => {} },
    openChat: () => {},
    userId: 'user-1',
    isMobile: false,
  };

  it('offers one per routine, in the order the day runs them, untimed last', () => {
    usePlannerStore.setState({
      ...pristine,
      collectionsAvailable: true,
      userTimezone: 'UTC',
      routines: [
        { id: 'late', name: 'Wind down', usualTime: '21:30', itemIds: [] },
        { id: 'none', name: 'Whenever', itemIds: [] },
        { id: 'early', name: 'Morning', usualTime: '07:00', itemIds: [] },
      ],
    } as never);
    const runs = resolveCommands(ctx).filter((c) => c.id.startsWith('routine.run.'));
    expect(runs.map((c) => c.label)).toEqual(['Run Morning', 'Run Wind down', 'Run Whenever']);
  });

  it("goes to the routine's page, client-side", () => {
    usePlannerStore.setState({
      ...pristine,
      collectionsAvailable: true,
      routines: [{ id: 'r9', name: 'Morning', itemIds: [] }],
    } as never);
    const navigate = vi.fn();
    resolveCommands(ctx).find((c) => c.id === 'routine.run.r9')!.run({ ...ctx, navigate });
    expect(navigate).toHaveBeenCalledWith('/routine/r9');
  });
});

describe('a saved "program" grouping survives the rename', () => {
  it('reads back as season rather than resetting to none', async () => {
    const persist = (useViewStore as unknown as {
      persist: { getOptions: () => { merge: (p: unknown, c: unknown) => Record<string, unknown> } };
    }).persist;
    const merged = persist
      .getOptions()
      .merge({ canvasGroupBy: 'program', braindumpGroupBy: 'program' }, useViewStore.getState());
    expect(merged.canvasGroupBy).toBe('season');
    expect(merged.braindumpGroupBy).toBe('season');
  });
});
