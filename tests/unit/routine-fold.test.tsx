import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';

/**
 * Routines folded on Day × List (lib/routine-fold.ts, components/planner/routine-fold.tsx):
 * Kirby's pick A, 2026-12-05. The pure fold first, then the mounted list.
 */


beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = ((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof window.ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

vi.mock('@/lib/db', () => ({
  fetchItems: vi.fn(async () => []),
  fetchProjects: vi.fn(async () => []),
  fetchItemTypes: vi.fn(async () => []),
  createItem: vi.fn(async () => {}),
  updateItem: vi.fn(async () => {}),
  deleteItem: vi.fn(async () => {}),
  restoreItem: vi.fn(async () => {}),
  setItemCompletion: vi.fn(async () => {}),
  fetchRoutines: vi.fn(async () => []),
  fetchSeasons: vi.fn(async () => []),
  fetchGoals: vi.fn(async () => []),
  updateRoutine: vi.fn(async () => {}),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));


import { DayList } from '@/components/views/day-list';
import { WeekList } from '@/components/views/week-list';
import { DayBuckets } from '@/components/views/day-buckets';
import { WeekBuckets } from '@/components/views/week-buckets';
import { DaySchedule } from '@/components/views/day-schedule';
import { WeekSchedule } from '@/components/views/week-schedule';





import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { EMPTY_VIEW_FILTERS } from '@/lib/filters';

import type { HabitItem, Task } from '@/lib/planner-types';
import { enableGoalsAndOrganize } from './support/extensions';

const TZ = 'UTC';
/** A Thursday; the default week runs Sun 2026-08-09 → Sat 2026-08-15. */
const THURSDAY = '2026-08-13';
const THURSDAY_DATE = new Date(`${THURSDAY}T12:00:00Z`);

const task = (over: Partial<Task>): Task =>
  ({
    status: 'pending',
    isScheduled: true,
    order: 0,
    startDate: THURSDAY,
    timeBucket: 'morning',
    ...over,
  }) as Task;

const habit = (over: Partial<HabitItem>): HabitItem =>
  ({
    project: 'Health',
    streak: 0,
    status: 'pending',
    completedDates: [],
    skippedDates: [],
    repeatFrequency: 'daily',
    timeBucket: 'morning',
    ...over,
  }) as HabitItem;

function seedStore(over: Record<string, unknown>) {
  // One case here groups by Goal, which rides an extension that ships off.
  enableGoalsAndOrganize();
  usePlannerStore.setState({
    userId: 'user-1',
    userTimezone: TZ,
    selectedDate: THURSDAY_DATE,
    weekStartDay: 'sunday',
    navDirection: null,
    tasks: [],
    habits: [],
    items: [] as never,
    projects: [
      { id: 'p1', name: 'Work', emoji: '💼' },
      { id: 'p2', name: 'Home', emoji: '🏠' },
    ],
    routines: [],
    seasons: [],
    goals: [],
    // Completed rows have to be PRESENT before they can be positioned — both
    // of the app's existing controls hide them outright.
    showCompletedTasks: true,
    showPausedOnGrid: true,
    showCurrentTimeIndicator: false,
    ...over,
  });
  useViewStore.setState({
    canvasGroupBy: 'none',
    canvasSortBy: 'default',
    canvasFilters: EMPTY_VIEW_FILTERS,
    braindumpGroupBy: 'none',
    braindumpSortBy: 'default',
    braindumpFilters: EMPTY_VIEW_FILTERS,
    typeFilter: 'all',
    collapsedBuckets: [],
    bucketStyle: 'spine',
  });
}

const mount = (ui: React.ReactElement) => render(<DndContext>{ui}</DndContext>);

import {
  foldBucket,
  foldProgress,
  foldRoutines,
  foldedItemIds,
  gatherFoldedByBucket,
  placeSubset,
} from '@/lib/routine-fold';
import type { Routine, Season } from '@/lib/planner-types';
import { pausedOn } from '@/lib/day-items';
import { inactiveItemIdsOn } from '@/lib/active';


const routine = (over: Partial<Routine>): Routine =>
  ({ id: 'r1', name: 'Daily Chinese', itemIds: [], usualTime: '08:00', ...over }) as Routine;

const CHINESE = [
  habit({ id: 'c1', title: 'Pimsleur', duration: 30, order: 5 }),
  habit({ id: 'c2', title: 'Hack Chinese', duration: 15, order: 1 }),
  habit({ id: 'c3', title: 'SuperChinese', duration: 15, order: 2 }),
];
const GYM = habit({ id: 'g', title: 'Gym', duration: 30, order: 0 });
const DAILY_CHINESE = routine({ itemIds: ['c1', 'c2', 'c3'] });
const rowsOf = (items: HabitItem[]) => items.map((item) => ({ itemType: 'habit' as const, item }));

afterEach(cleanup);

describe('foldRoutines', () => {
  it('folds a routine with two or more rows, members in the routine order', () => {
    const entries = foldRoutines(rowsOf([GYM, CHINESE[2], CHINESE[1], CHINESE[0]]), [DAILY_CHINESE], THURSDAY);
    expect(entries.map((e) => (e.kind === 'row' ? e.row.item.id : `routine:${e.routine.id}`))).toEqual([
      'g',
      'routine:r1',
    ]);
    const fold = entries[1];
    expect(fold.kind === 'routine' && fold.rows.map((r) => r.item.id)).toEqual(['c1', 'c2', 'c3']);
  });

  it('leaves a routine with one row on the day as a plain row', () => {
    const rows = rowsOf([GYM, CHINESE[0]]);
    expect(foldedItemIds(rows, [DAILY_CHINESE]).size).toBe(0);
    expect(foldRoutines(rows, [DAILY_CHINESE], THURSDAY).every((e) => e.kind === 'row')).toBe(true);
  });

  it('folds an item in two routines into the first one only', () => {
    const second = routine({ id: 'r2', name: 'Evening', itemIds: ['c1', 'g'] });
    const entries = foldRoutines(rowsOf([GYM, ...CHINESE]), [DAILY_CHINESE, second], THURSDAY);
    const ids = entries.flatMap((e) => (e.kind === 'row' ? [e.row.item.id] : e.rows.map((r) => r.item.id)));
    expect(ids.sort()).toEqual(['c1', 'c2', 'c3', 'g']);
    // r2 keeps only Gym, one row, so it does not fold.
    expect(entries.filter((e) => e.kind === 'routine').map((e) => e.kind === 'routine' && e.routine.id)).toEqual(['r1']);
  });

  it('sinks a finished routine below the loose rows, settled ones included', () => {
    const done = CHINESE.map((h) => ({ ...h, completedDates: [THURSDAY] }));
    const doneGym = { ...GYM, id: 'g2', completedDates: [THURSDAY] };
    const entries = foldRoutines(rowsOf([GYM, doneGym, ...done]), [DAILY_CHINESE], THURSDAY);
    expect(entries.map((e) => (e.kind === 'row' ? e.row.item.id : 'fold'))).toEqual(['g', 'g2', 'fold']);
  });
});

describe('foldProgress', () => {
  it('counts done and skipped, finds the next open member, and the time left', () => {
    const rows = rowsOf([
      { ...CHINESE[0], completedDates: [THURSDAY] },
      { ...CHINESE[1], skippedDates: [THURSDAY] },
      CHINESE[2],
    ]);
    const p = foldProgress(rows, THURSDAY);
    expect(p).toMatchObject({ done: 1, skipped: 1, total: 3, finished: false, minutesLeft: 15 });
    expect(p.next?.item.id).toBe('c3');
  });
});

describe('placeSubset', () => {
  it('puts the moved members in the slots they held and leaves the rest in place', () => {
    expect(placeSubset(['a', 'x', 'b', 'y', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'x', 'a', 'y', 'b']);
  });
  it('ignores ids that are not members', () => {
    expect(placeSubset(['a', 'b'], ['zz', 'b', 'a'])).toEqual(['b', 'a']);
  });
});

describe('Day × List', () => {
  beforeEach(() => {
    const habits = [GYM, ...CHINESE];
    seedStore({ habits, items: habits, routines: [DAILY_CHINESE] });
    useViewStore.setState({ openRoutineFolds: [] });
  });

  it('draws the routine as one folded row in Habits, with its progress and next member', () => {
    mount(<DayList />);
    const fold = screen.getByTestId('routine-fold');
    expect(fold.getAttribute('data-open')).toBe('false');
    expect(screen.getByTestId('routine-fold-progress').getAttribute('data-count')).toBe('0 of 3');
    expect(screen.getByTestId('routine-fold-next').textContent).toBe('Next Pimsleur · 30m');
    expect(screen.getByTestId('routine-fold-mark').getAttribute('data-progress')).toBe('0');
    // Folded members are not drawn; the loose habit is.
    expect(rowTitles(document)).toEqual(['Gym']);
  });

  it('says the usual time in your clock and the time as left, ', () => {
    mount(<DayList />);
    expect(screen.getByTestId('routine-fold-usual').textContent).toBe('8:00 AM');
    expect(screen.getByTestId('routine-fold-left').textContent).toMatch(/ left$/);
    act(() => usePlannerStore.setState({ timeFormat: '24h' } as never));
    expect(screen.getByTestId('routine-fold-usual').textContent).toBe('08:00');
  });

  it('has no hover peek (removed 2026-12-11): hovering the row opens nothing', () => {
    vi.useFakeTimers();
    try {
      mount(<DayList />);
      fireEvent.pointerEnter(screen.getByTestId('routine-fold-head'), { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(600));
      expect(screen.queryByTestId('routine-peek')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('numbers the open members on the rail, in the routine order', () => {
    useViewStore.setState({ openRoutineFolds: ['r1'] });
    mount(<DayList />);
    expect(screen.getAllByTestId('routine-fold-step').map((el) => el.textContent)).toEqual(['1', '2', '3']);
  });

  it('gathers a skipped member into one numberless chip row at the foot, the numbers closing up', () => {
    const habits = [GYM, { ...CHINESE[0], skippedDates: [THURSDAY] }, CHINESE[1], CHINESE[2]];
    seedStore({ habits, items: habits, routines: [DAILY_CHINESE] });
    useViewStore.setState({ openRoutineFolds: ['r1'] });
    mount(<DayList />);
    expect(screen.getAllByTestId('routine-fold-step').map((el) => el.textContent)).toEqual(['1', '2']);
    const row = screen.getByTestId('fold-skipped-row');
    expect(screen.getByTestId('routine-fold-members').lastElementChild?.contains(row)).toBe(true);
    const chip = within(row).getByTestId('item-card');
    expect(chip.getAttribute('data-item-id')).toBe(CHINESE[0].id);
    expect(chip.getAttribute('data-row-variant')).toBe('skipped');
    expect(within(row).getByTestId('item-unskip-button')).toBeTruthy();
    // It still counts toward the routine's progress.
    expect(screen.getByTestId('routine-fold-progress').getAttribute('data-count')).toBe('1 of 3');
  });

  it('unfolds on a click, keeps it on this device, and folds itself once all are done', () => {
    mount(<DayList />);
    fireEvent.click(screen.getByTestId('routine-fold-head'));
    expect(useViewStore.getState().openRoutineFolds).toEqual(['r1']);
    expect(rowTitles(screen.getByTestId('routine-fold-members'))).toEqual(['Pimsleur', 'Hack Chinese', 'SuperChinese']);

    act(() => {
      const done = CHINESE.map((h) => ({ ...h, completedDates: [THURSDAY] }));
      usePlannerStore.setState({ habits: [GYM, ...done], items: [GYM, ...done] as never });
    });
    expect(useViewStore.getState().openRoutineFolds).toEqual([]);
    expect(screen.getByTestId('routine-fold-left').textContent).toBe('done');
    expect(screen.getByTestId('routine-fold-mark').getAttribute('data-progress')).toBe('done');
  });

  it("pulls a routine's task into the fold in Habits, so the routine is never split", () => {
    const study = task({ id: 't1', title: 'Pimsleur', timeBucket: 'anytime' });
    const habits = [GYM, CHINESE[1]];
    seedStore({
      habits,
      tasks: [study],
      items: [...habits, study],
      routines: [routine({ itemIds: ['t1', 'c2'] })],
    });
    useViewStore.setState({ openRoutineFolds: ['r1'] });
    mount(<DayList />);
    const sections = [...document.querySelectorAll('[data-settle-key^="group:"]')].map((el) =>
      el.getAttribute('data-settle-key')
    );
    expect(sections).toEqual(['group:Habits']);
    expect(rowTitles(screen.getByTestId('routine-fold-members'))).toEqual(['Pimsleur', 'Hack Chinese']);
  });

  it("moves a member within the routine's own order, ticked or not", () => {
    const habits = [GYM, { ...CHINESE[0], completedDates: [THURSDAY] }, CHINESE[1], CHINESE[2]];
    seedStore({ habits, items: habits, routines: [DAILY_CHINESE] });
    useViewStore.setState({ openRoutineFolds: ['r1'] });
    mount(<DayList />);
    const members = screen.getByTestId('routine-fold-members');
    const hack = members.querySelector<HTMLElement>('[data-item-id="c2"]')!;
    expect(hack.getAttribute('data-movable')).toBe('true');
    fireEvent.keyDown(hack, { key: 'ArrowUp', altKey: true });
    expect(usePlannerStore.getState().routines[0].itemIds).toEqual(['c2', 'c1', 'c3']);
    // The items' own order is not the routine's, and is left alone.
    expect(usePlannerStore.getState().habits.find((h) => h.id === 'c2')?.order).toBe(1);
  });

  // Kirby, 2026-12-17: a routine's habits stay together whatever the list is
  // grouped by, None included.
  it.each(['ungrouped', 'priority', 'project', 'bucket', 'season'] as const)(
    'still folds the routine when grouped by %s',
    (groupBy) => {
      useViewStore.setState({ canvasGroupBy: groupBy });
      mount(<DayList />);
      expect(screen.getAllByTestId('routine-fold')).toHaveLength(1);
    }
  );

  it('lets a task move between habits on the ungrouped list (Kirby, 2026-12-17)', () => {
    const dishes = task({ id: 't1', type: 'task', title: 'Do the dishes', timeBucket: 'anytime', order: 3 } as Partial<Task>);
    const read = habit({ id: 'h2', type: 'habit', title: 'Read', order: 1 } as Partial<HabitItem>);
    const habits = [{ ...GYM, type: 'habit' } as HabitItem, read];
    seedStore({ habits, tasks: [dishes], items: [...habits, dishes], routines: [] });
    useViewStore.setState({ canvasGroupBy: 'ungrouped' });
    mount(<DayList />);
    const row = document.querySelector<HTMLElement>('[data-item-id="t1"]')!;
    expect(row.getAttribute('data-movable')).toBe('true');
    fireEvent.keyDown(row, { key: 'ArrowUp', altKey: true });
    const items = usePlannerStore.getState().items;
    const orderOf = (id: string) => (items.find((i) => i.id === id) as { order?: number }).order!;
    expect(orderOf('t1')).toBeLessThan(orderOf('h2'));
    expect(orderOf('g')).toBeLessThan(orderOf('t1'));
  });

  it('moves a whole routine fold among the rows (Kirby, 2026-12-17)', () => {
    const habits = [{ ...GYM, type: 'habit' }, ...CHINESE.map((h) => ({ ...h, type: 'habit' }))] as HabitItem[];
    seedStore({ habits, items: habits, routines: [DAILY_CHINESE] });
    mount(<DayList />);
    const fold = screen.getByTestId('routine-fold');
    expect(fold.getAttribute('data-movable')).toBe('true');
    // Its members sort at 1, 2, 5, after Gym at 0: the fold sits below Gym.
    fireEvent.keyDown(screen.getByTestId('routine-fold-head'), { key: 'ArrowUp', altKey: true });
    const items = usePlannerStore.getState().items;
    const orderOf = (id: string) => (items.find((i) => i.id === id) as { order?: number }).order!;
    expect(Math.max(orderOf('c1'), orderOf('c2'), orderOf('c3'))).toBeLessThan(orderOf('g'));
    // Among themselves the members keep their order.
    expect(orderOf('c2')).toBeLessThan(orderOf('c3'));
    expect(orderOf('c3')).toBeLessThan(orderOf('c1'));
  });

  it('draws the routine as its own section when grouped by routine', () => {
    useViewStore.setState({ canvasGroupBy: 'routine' });
    mount(<DayList />);
    expect(screen.queryByTestId('routine-fold')).toBeNull();
    expect(document.querySelector('[data-item-id="c1"]')).not.toBeNull();
  });
});

describe('foldBucket and gatherFoldedByBucket', () => {
  it("puts a fold in its usual time's bucket, or Anytime without one", () => {
    expect(foldBucket({ usualTime: '07:30' })).toBe('morning');
    expect(foldBucket({ usualTime: '12:00' })).toBe('afternoon');
    expect(foldBucket({ usualTime: '19:15' })).toBe('evening');
    expect(foldBucket({ usualTime: undefined })).toBe('anytime');
  });

  it('gathers untimed members into that bucket and leaves timed ones on their spine', () => {
    const a = { ...CHINESE[0], timeBucket: 'evening' as const };
    const b = { ...CHINESE[1], timeBucket: 'anytime' as const };
    const timed = { ...CHINESE[2], timeBucket: 'afternoon' as const, startTime: '13:00' };
    const empty = { anytime: [], morning: [], afternoon: [], evening: [] };
    const out = gatherFoldedByBucket(
      { ...empty },
      { anytime: [b, GYM], morning: [], afternoon: [timed], evening: [a] },
      [DAILY_CHINESE]
    );
    const ids = (k: keyof typeof empty) => out.habitsByBucket[k].map((h) => h.id);
    expect(ids('morning')).toEqual(['c2', 'c1']);
    expect(ids('anytime')).toEqual(['g']);
    expect(ids('afternoon')).toEqual(['c3']);
    expect(ids('evening')).toEqual([]);
  });
});

describe('the other views', () => {
  beforeEach(() => {
    const habits = [GYM, ...CHINESE.map((h) => ({ ...h, timeBucket: 'anytime' as const }))];
    seedStore({ habits, items: habits, routines: [DAILY_CHINESE] });
    useViewStore.setState({ openRoutineFolds: [] });
  });

  it("Day × Buckets folds the routine in its usual time's card", () => {
    mount(<DayBuckets activeId={null} />);
    const fold = screen.getByTestId('routine-fold');
    expect(fold.closest('[data-dnd-bucket]')?.getAttribute('data-dnd-bucket')).toBe('morning');
    expect(screen.getByTestId('routine-fold-progress').getAttribute('data-count')).toBe('0 of 3');
  });

  it('Day × Schedule folds it in the Anytime strip', () => {
    mount(<DaySchedule activeId={null} />);
    const fold = screen.getByTestId('routine-fold');
    expect(fold.closest('[data-dnd-id="unscheduled:anytime"]')).not.toBeNull();
  });

  it('Week × List folds it in each day, one day open at a time', () => {
    mount(<WeekList />);
    const heads = screen.getAllByTestId('routine-fold-head');
    expect(heads).toHaveLength(7);
    fireEvent.click(heads[1]);
    fireEvent.click(heads[4]);
    const open = screen.getAllByTestId('routine-fold').map((f) => f.getAttribute('data-open'));
    expect(open.filter((o) => o === 'true')).toHaveLength(1);
    expect(open[4]).toBe('true');
    expect(useViewStore.getState().openRoutineFolds).toHaveLength(1);
  });

  it('Week × Buckets and Week × Schedule draw the compact fold per day', () => {
    mount(<WeekBuckets activeId={null} />);
    expect(screen.getAllByTestId('routine-fold-progress')[0].getAttribute('data-count')).toBe('0 of 3');
    expect(screen.queryByTestId('routine-fold-left')).toBeNull();
    cleanup();
    mount(<WeekSchedule activeId={null} />);
    expect(screen.getAllByTestId('routine-fold').length).toBe(7);
  });

  it('leaves Buckets alone when grouped by routine', () => {
    useViewStore.setState({ canvasGroupBy: 'routine' });
    mount(<DayBuckets activeId={null} />);
    expect(screen.queryByTestId('routine-fold')).toBeNull();
  });

  it('folds in every view under a grouping the user picked', () => {
    useViewStore.setState({ canvasGroupBy: 'priority' });
    mount(<DayBuckets activeId={null} />);
    expect(screen.getAllByTestId('routine-fold')).toHaveLength(1);
    cleanup();
    mount(<DaySchedule activeId={null} />);
    expect(screen.getAllByTestId('routine-fold')).toHaveLength(1);
    cleanup();
    mount(<WeekList />);
    expect(screen.getAllByTestId('routine-fold').length).toBe(7);
    cleanup();
    mount(<WeekBuckets activeId={null} />);
    expect(screen.getAllByTestId('routine-fold').length).toBe(7);
    cleanup();
    mount(<WeekSchedule activeId={null} />);
    expect(screen.getAllByTestId('routine-fold').length).toBe(7);
  });
});

/* ── paused things on the day's Paused line (Kirby, 2026-12-11 / 2026-12-13) ─── */

const PAUSED_CHINESE = routine({
  itemIds: ['c1', 'c2', 'c3'],
  pausedAt: '2026-08-01T09:00:00Z',
  pausedUntil: '2026-08-20',
} as Partial<Routine>);

const OFF_SEASON = {
  id: 's1', name: 'Devlog', state: 'paused', itemIds: ['g'], routineIds: [],
} as unknown as Season;

describe('pausedOn', () => {
  const base = {
    tasks: [],
    projects: [],
    dateStr: THURSDAY,
    timezone: TZ,
    typeFilter: 'all' as const,
    showCompletedTasks: true,
  };
  const run = (habits: HabitItem[], ctx: { userTimezone: string; routines: Routine[]; seasons: Season[] }) =>
    pausedOn(
      { ...base, habits, inactiveItemIds: inactiveItemIdsOn(habits as never, THURSDAY, ctx) },
      habits as never,
      ctx,
    );

  it('names a paused routine once for all its members on the day', () => {
    const p = run([GYM, ...CHINESE], { userTimezone: TZ, routines: [PAUSED_CHINESE], seasons: [] });
    expect(p?.routines.map((r) => r.id)).toEqual(['r1']);
    expect(p?.items).toEqual([]);
  });

  it('says nothing for a routine none of whose members are due that day', () => {
    const habits = CHINESE.map((h) => ({ ...h, repeatFrequency: 'weekends' as const }));
    expect(run(habits, { userTimezone: TZ, routines: [PAUSED_CHINESE], seasons: [] })).toBeUndefined();
  });

  it('names an item by its own pause when it has one', () => {
    const habits = CHINESE.map((h) => ({ ...h, pausedAt: '2026-08-01T09:00:00Z' }));
    const p = run(habits, { userTimezone: TZ, routines: [PAUSED_CHINESE], seasons: [] });
    expect(p?.items.map((r) => r.item.id).sort()).toEqual(['c1', 'c2', 'c3']);
    expect(p?.routines).toEqual([]);
  });

  it('names a single paused habit', () => {
    const habits = [{ ...GYM, pausedAt: '2026-08-01T09:00:00Z' }, ...CHINESE];
    const p = run(habits, { userTimezone: TZ, routines: [], seasons: [] });
    expect(p?.items.map((r) => r.item.id)).toEqual(['g']);
  });

  it('names an off season holding something on the day', () => {
    const p = run([GYM, ...CHINESE], { userTimezone: TZ, routines: [], seasons: [OFF_SEASON] });
    expect(p?.seasons.map((x) => x.id)).toEqual(['s1']);
    expect(p?.items).toEqual([]);
  });
});

describe('the views with something paused', () => {
  beforeEach(() => {
    const habits = [GYM, ...CHINESE];
    seedStore({ habits, items: habits, routines: [PAUSED_CHINESE], showPausedOnGrid: true });
    useViewStore.setState({ openRoutineFolds: [] });
  });

  it('Day × List puts a paused routine on the Paused line at the foot of the day, not in Habits', () => {
    mount(<DayList />);
    expect(screen.queryByTestId('routine-fold')).toBeNull();
    const chip = within(screen.getByTestId('paused-shelf')).getByTestId('paused-chip');
    expect(chip.getAttribute('data-routine-id')).toBe('r1');
    expect(chip.textContent).toContain('Daily Chinese');
    expect(rowTitles(document)).toEqual(['Gym']);
  });

  it('hovering a paused chip says when it comes back, only when it has a day to', async () => {
    const undated = { ...GYM, pausedAt: '2026-08-01T09:00:00Z' };
    seedStore({ habits: [undated, ...CHINESE], items: [undated, ...CHINESE], routines: [PAUSED_CHINESE], showPausedOnGrid: true });
    mount(<DayList />);
    const [routine, gym] = screen.getAllByTestId('paused-chip');
    const hover = (chip: HTMLElement) => {
      const name = chip.querySelector('button')!;
      fireEvent.pointerEnter(name, { pointerType: 'mouse' });
      fireEvent.pointerMove(name, { pointerType: 'mouse' });
    };
    hover(gym);
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByRole('tooltip')).toBeNull();
    hover(routine);
    const tip = await screen.findByRole('tooltip');
    expect(tip.textContent).toContain('Daily Chinese');
    expect(tip.textContent).toContain('Back Aug 20');
  });

  it('resumes it from the chip', () => {
    // The switch reads today, so today has to be inside the pause.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(THURSDAY_DATE);
    const setRoutinePaused = vi.fn();
    usePlannerStore.setState({ setRoutinePaused } as never);
    mount(<DayList />);
    fireEvent.click(screen.getByTestId('paused-resume-button'));
    expect(setRoutinePaused).toHaveBeenCalledWith('r1', false);
    vi.useRealTimers();
  });

  it('a single paused habit is its own chip, and resumes from it', () => {
    const habits = [{ ...GYM, pausedAt: '2026-08-01T09:00:00Z' }, ...CHINESE];
    const setItemPaused = vi.fn();
    usePlannerStore.setState({ habits, items: habits, routines: [], setItemPaused } as never);
    mount(<DayList />);
    const chip = within(screen.getByTestId('paused-shelf')).getByTestId('paused-chip');
    expect(chip.getAttribute('data-paused-kind')).toBe('item');
    expect(chip.getAttribute('data-item-id')).toBe('g');
    expect(rowTitles(document)).not.toContain('Gym');
    fireEvent.click(within(chip).getByTestId('paused-resume-button'));
    expect(setItemPaused).toHaveBeenCalledWith('g', false);
  });

  it('with Show paused off, nothing paused shows anywhere', () => {
    usePlannerStore.setState({ showPausedOnGrid: false });
    mount(<DayList />);
    expect(screen.queryByTestId('paused-shelf')).toBeNull();
    expect(screen.queryByTestId('routine-fold')).toBeNull();
    expect(rowTitles(document)).toEqual(['Gym']);
  });

  it('every other view draws the Paused line too', () => {
    mount(<DayBuckets activeId={null} />);
    expect(screen.getAllByTestId('paused-chip')).toHaveLength(1);
    cleanup();
    mount(<DaySchedule activeId={null} />);
    expect(screen.getAllByTestId('paused-chip')).toHaveLength(1);
    cleanup();
    for (const View of [WeekList, WeekBuckets, WeekSchedule] as React.ComponentType<{ activeId: null }>[]) {
      mount(<View activeId={null} />);
      expect(screen.getAllByTestId('paused-chip')).toHaveLength(7);
      expect(screen.queryByTestId('routine-fold')).toBeNull();
      cleanup();
    }
  });
});

const ROW_NAMES = /Gym|Pimsleur|Hack Chinese|SuperChinese/;
function rowTitles(root: ParentNode): string[] {
  return [...root.querySelectorAll('[data-testid="item-card"]')]
    .map((el) => el.textContent?.match(ROW_NAMES)?.[0] ?? '')
    .filter(Boolean);
}
