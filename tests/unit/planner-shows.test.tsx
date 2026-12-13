import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';

/**
 * Display › Show (lib/planner-shows.ts; Kirby, 2026-12-09): routines
 * and projects fold, seasons draw a band over the day, goals a row while
 * something of theirs is due this week. The pure parts first, then the views.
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
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useParams: () => ({}),
}));


import { DayList } from '@/components/views/day-list';
import { DayBuckets } from '@/components/views/day-buckets';





import { usePlannerStore } from '@/lib/planner-store';
import { PLANNER_SHOWS_DEFAULT, plannerShowsOf, useViewStore } from '@/lib/view-store';
import { useRailStore } from '@/lib/rail-store';
import { goalsDueInWeek, seasonsOn, weekOf } from '@/lib/planner-shows';
import { foldProjects } from '@/lib/project-fold';
import { EMPTY_VIEW_FILTERS } from '@/lib/filters';

import type { Goal, HabitItem, Item, Season, Task } from '@/lib/planner-types';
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

const PROJECTS = [
  { id: 'p1', name: 'Work', emoji: '💼' },
  { id: 'p2', name: 'Home', emoji: '🏠' },
] as never[];
const loose = (id: string, title: string, project?: string, over: Partial<Task> = {}) =>
  task({ id, title, project, isScheduled: false, timeBucket: 'anytime', ...over } as Partial<Task>);
const asRows = (tasks: Task[]) => tasks.map((item) => ({ itemType: 'task' as const, item }));
const NAMES = /Alpha|Bravo|Hang shelf|Pimsleur|Hack Chinese/;
const titlesIn = (root: ParentNode) =>
  [...root.querySelectorAll('[data-testid="item-card"]')]
    .map((el) => el.textContent?.match(NAMES)?.[0] ?? '')
    .filter(Boolean);

afterEach(() => {
  cleanup();
  useViewStore.setState({ plannerShows: PLANNER_SHOWS_DEFAULT, openRoutineFolds: [] });
  useRailStore.getState().reset();
});

describe('the switches', () => {
  it('start with routines and projects on, goals and seasons off, and coerce a stored value', () => {
    expect(PLANNER_SHOWS_DEFAULT).toEqual({ routines: true, projects: true, goals: false, seasons: false });
    expect(plannerShowsOf(undefined)).toEqual(PLANNER_SHOWS_DEFAULT);
    expect(plannerShowsOf({ routines: false, goals: 'yes' })).toEqual({ ...PLANNER_SHOWS_DEFAULT, routines: false });
  });
});

describe('foldProjects', () => {
  it('folds a project with two or more rows and leaves a lone row alone', () => {
    const rows = asRows([loose('a', 'A', 'Work'), loose('b', 'B', 'home'), loose('c', 'C', 'Work')]);
    const entries = foldProjects(rows, PROJECTS as never, THURSDAY);
    expect(entries.map((e) => (e.kind === 'row' ? e.row.item.id : `project:${e.project.id}`))).toEqual(['b', 'project:p1']);
  });

  it('sinks a finished project to the end', () => {
    const rows = asRows([
      loose('a', 'A', 'Work', { status: 'completed' } as Partial<Task>),
      loose('c', 'C', 'Work', { status: 'completed' } as Partial<Task>),
      loose('b', 'B', 'Home'),
      loose('d', 'D', 'Home'),
    ]);
    const entries = foldProjects(rows, PROJECTS as never, THURSDAY);
    expect(entries.map((e) => (e.kind === 'project' ? e.project.id : 'row'))).toEqual(['p2', 'p1']);
  });
});

describe('weekOf and goalsDueInWeek', () => {
  it('finds the week by its first day', () => {
    expect(weekOf(THURSDAY, 'sunday')).toEqual({ from: '2026-08-09', to: '2026-08-15' });
    expect(weekOf(THURSDAY, 'monday')).toEqual({ from: '2026-08-10', to: '2026-08-16' });
    expect(weekOf(THURSDAY, 'saturday')).toEqual({ from: '2026-08-08', to: '2026-08-14' });
  });

  it('raises an active goal with an open one-off dated in the week, earliest first', () => {
    const items = [
      loose('m', 'Launch', undefined, { startDate: '2026-08-14' } as Partial<Task>),
      loose('n', 'Draft', undefined, { startDate: '2026-08-10' } as Partial<Task>),
      loose('x', 'Next week', undefined, { startDate: '2026-08-20' } as Partial<Task>),
      loose('d', 'Done', undefined, { startDate: '2026-08-11', status: 'completed' } as Partial<Task>),
    ] as unknown as Item[];
    const goal = (id: string, over: Partial<Goal> = {}) =>
      ({ id, name: id, state: 'active', memberIds: [], milestoneIds: [], checkinIds: [], ...over }) as Goal;
    const due = goalsDueInWeek(
      [goal('g1', { milestoneIds: ['m'], memberIds: ['n'] }), goal('g2', { memberIds: ['x', 'd'] }), goal('g3', { state: 'achieved', memberIds: ['m'] } as never)],
      items,
      weekOf(THURSDAY, 'sunday'),
    );
    expect(due.map((d) => [d.goal.id, d.due.map((i) => i.id)])).toEqual([['g1', ['n', 'm']]]);
  });

  it('names the seasons on a day', () => {
    const s = (id: string, over: Partial<Season>) => ({ id, name: id, itemIds: [], routineIds: [], ...over }) as Season;
    expect(
      seasonsOn([s('on', { state: 'active' }), s('off', { state: 'paused' }), s('later', { state: 'auto', startsOn: '2026-09-01' })], THURSDAY).map((x) => x.id),
    ).toEqual(['on']);
  });
});

describe('Day × List', () => {
  beforeEach(() => {
    const tasks = [loose('a', 'Alpha', 'Work'), loose('b', 'Bravo', 'Work'), loose('h', 'Hang shelf', 'Home')];
    seedStore({ tasks, items: tasks });
  });

  it('folds a project in Projects, its name opening it in the rail', () => {
    mount(<DayList />);
    const fold = screen.getByTestId('project-fold');
    expect(fold.getAttribute('data-project-id')).toBe('p1');
    expect(screen.getByTestId('project-fold-progress').getAttribute('data-count')).toBe('0 of 2');
    expect(titlesIn(document)).toEqual(['Hang shelf']);
    fireEvent.click(screen.getByTestId('project-fold-toggle'));
    expect(titlesIn(screen.getByTestId('project-fold-members'))).toEqual(['Alpha', 'Bravo']);
    fireEvent.click(screen.getByTestId('project-fold-open'));
    expect(useRailStore.getState().containerPanel).toMatchObject({ kind: 'project', id: 'p1' });
  });

  it('draws plain rows with Projects off', () => {
    useViewStore.setState({ plannerShows: { ...PLANNER_SHOWS_DEFAULT, projects: false } });
    mount(<DayList />);
    expect(screen.queryByTestId('project-fold')).toBeNull();
    expect(titlesIn(document)).toEqual(['Alpha', 'Bravo', 'Hang shelf']);
  });

  it('draws routine members as plain rows with Routines off', () => {
    const habits = [habit({ id: 'c1', title: 'Pimsleur' }), habit({ id: 'c2', title: 'Hack Chinese' })];
    seedStore({ habits, items: habits, routines: [{ id: 'r1', name: 'Daily Chinese', itemIds: ['c1', 'c2'] }] });
    const { unmount } = mount(<DayList />);
    expect(screen.getByTestId('routine-fold')).toBeTruthy();
    unmount();
    useViewStore.setState({ plannerShows: { ...PLANNER_SHOWS_DEFAULT, routines: false } });
    mount(<DayList />);
    expect(screen.queryByTestId('routine-fold')).toBeNull();
    expect(titlesIn(document)).toEqual(['Pimsleur', 'Hack Chinese']);
  });
});

describe('the bands', () => {
  beforeEach(() => {
    const tasks = [loose('m', 'Launch', undefined, { startDate: '2026-08-14' } as Partial<Task>)];
    seedStore({
      tasks,
      items: tasks,
      collectionsAvailable: true,
      goalsAvailable: true,
      seasons: [{ id: 's1', name: 'Summer term', state: 'active', itemIds: [], routineIds: [] }],
      goals: [{ id: 'g1', name: 'Ship', state: 'active', memberIds: [], milestoneIds: ['m'], checkinIds: [] }],
    });
  });

  it('draw nothing until switched on', () => {
    mount(<DayList />);
    expect(screen.queryByTestId('planner-bands')).toBeNull();
  });

  it('name the season on today and the goal with something due, each opening in the rail', () => {
    useViewStore.setState({ plannerShows: { ...PLANNER_SHOWS_DEFAULT, seasons: true, goals: true } });
    mount(<DayBuckets activeId={null} />);
    expect(screen.getByTestId('season-band').textContent).toContain('Summer term');
    const goal = screen.getByTestId('goal-row-open');
    expect(goal.textContent).toContain('Ship');
    expect(goal.textContent).toContain('Launch · Aug 14');
    fireEvent.click(screen.getByTestId('season-band-open'));
    expect(useRailStore.getState().containerPanel).toMatchObject({ kind: 'season', id: 's1' });
    fireEvent.click(goal);
    expect(useRailStore.getState().containerPanel).toMatchObject({ kind: 'goal', id: 'g1' });
  });
});
