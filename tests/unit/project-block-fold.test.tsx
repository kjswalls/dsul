import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';

/**
 * A project's time block as a fold row in the list views (Kirby's picks A, T3
 * and E4, 2026-12-10/11): lib/project-fold.ts, lib/project-block.ts and
 * components/planner/project-fold.tsx.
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

import type { Task } from '@/lib/planner-types';
import { enableGoalsAndOrganize } from './support/extensions';

const TZ = 'UTC';
/** A Thursday; the default week runs Sun 2026-08-09 → Sat 2026-08-15. */
const THURSDAY = '2026-08-13';
const THURSDAY_DATE = new Date(`${THURSDAY}T12:00:00Z`);

const task = (over: Partial<Task> & { type?: string }): Task =>
  ({
    status: 'pending',
    isScheduled: true,
    order: 0,
    startDate: THURSDAY,
    timeBucket: 'morning',
    ...over,
  }) as Task;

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

import { foldProjects, foldBlocks } from '@/lib/project-fold';
import { blockCandidates, blockRoom, pickGhosts } from '@/lib/project-block';
import type { Project } from '@/lib/planner-types';

const WRITING: Project = {
  id: 'pw',
  name: 'Writing',
  emoji: '✍️',
  startTime: '18:00',
  duration: 60,
  timeBucket: 'evening',
  repeatFrequency: 'daily',
} as Project;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const rowsOfTasks = (ts: Task[]) => ts.map((item) => ({ itemType: 'task' as const, item }));

afterEach(cleanup);

describe('foldProjects with blocks', () => {
  it('folds a block with one row, and an empty block, even when projects do not fold', () => {
    const one = task({ id: 't1', title: 'Draft', project: 'Writing', inProjectBlock: true, timeBucket: 'evening' });
    const work = [task({ id: 'w1', project: 'Work' }), task({ id: 'w2', project: 'Work' })];
    const entries = foldProjects(rowsOfTasks([one, ...work]), [WRITING, { id: 'p1', name: 'Work' } as Project], THURSDAY, undefined, {
      blocks: [WRITING],
      foldAll: false,
    });
    expect(entries.map((e) => (e.kind === 'row' ? e.row.item.id : `${e.project.id}:${e.rows.length}:${!!e.block}`))).toEqual([
      'w1',
      'w2',
      'pw:1:true',
    ]);
    const empty = foldProjects(rowsOfTasks(work), [WRITING], THURSDAY, undefined, { blocks: [WRITING], foldAll: false });
    expect(empty.at(-1)).toMatchObject({ kind: 'project', rows: [], block: true });
  });

  it('foldBlocks keeps other folds and adds the block after the open rows', () => {
    const loose = task({ id: 'a', project: 'Work' });
    const entries = foldBlocks([{ kind: 'row' as const, row: rowsOfTasks([loose])[0] }, { kind: 'routine' as const }], [WRITING], [WRITING], THURSDAY);
    expect(entries.map((e) => e.kind)).toEqual(['row', 'routine', 'project']);
  });
});

describe('block candidates', () => {
  const items = [
    task({ id: 'u', type: 'task', title: 'Undated', project: 'Writing', startDate: undefined, order: 2 }),
    task({ id: 'old', type: 'task', title: 'Overdue', project: 'writing', startDate: '2026-08-10' }),
    task({ id: 'on', type: 'task', title: 'On the day', project: 'Writing', startDate: THURSDAY }),
    task({ id: 'later', type: 'task', title: 'Next week', project: 'Writing', startDate: '2026-08-20' }),
    task({ id: 'in', type: 'task', title: 'Already in', project: 'Writing', inProjectBlock: true, startDate: undefined }),
    task({ id: 'done', type: 'task', title: 'Done', project: 'Writing', status: 'completed', startDate: undefined }),
    task({ id: 'rep', type: 'task', title: 'Repeats', project: 'Writing', repeatFrequency: 'daily', startDate: undefined }),
    task({ id: 'other', type: 'task', title: 'Other', project: 'Work', startDate: undefined }),
  ] as (Task & { type: string })[];

  it('offers open one-off tasks of the project, dated before the day or undated, dated first', () => {
    expect(blockCandidates(items, WRITING, THURSDAY, same).map((t) => t.id)).toEqual(['old', 'u']);
  });

  it('ghosts put what fits the room first', () => {
    const c = [{ id: 'long', duration: 60 }, { id: 'short', duration: 10 }, { id: 'none' }];
    expect(pickGhosts(c, blockRoom({ duration: 60 }, [20, 15]), 20).map((t) => t.id)).toEqual(['short', 'none']);
    expect(blockRoom({ duration: 30 }, [45])).toBe(0);
  });
});

describe('Day × List', () => {
  it('draws an empty block as a fold row with its hours', () => {
    seedStore({ projects: [WRITING], items: [] as never });
    mount(<DayList />);
    const fold = screen.getByTestId('project-fold');
    expect(fold.dataset.block).toBe('true');
    expect(within(fold).getByTestId('project-fold-empty')).toBeTruthy();
    expect(within(fold).getByTestId('project-fold-block').textContent).toBe('6pm–7pm');
  });

  it('opens to ghost rows, and "→ in" moves a task into the block on that day', () => {
    const waiting = [
      task({ id: 'g1', type: 'task', title: 'Pick a title', project: 'Writing', startDate: undefined, timeBucket: undefined, isScheduled: false, duration: 10 }),
      task({ id: 'g2', type: 'task', title: 'Email editor', project: 'Writing', startDate: undefined, timeBucket: undefined, isScheduled: false, duration: 15 }),
      task({ id: 'g3', type: 'task', title: 'Research', project: 'Writing', startDate: undefined, timeBucket: undefined, isScheduled: false, duration: 90 }),
    ];
    seedStore({ projects: [WRITING], items: waiting as never, tasks: waiting });
    // Thursday is "today" for the offers.
    vi.useFakeTimers({ now: THURSDAY_DATE, toFake: ['Date'] });
    try {
      mount(<DayList />);
      fireEvent.click(screen.getByTestId('project-fold-toggle'));
      const ghosts = screen.getAllByTestId('block-ghost');
      expect(ghosts.map((g) => g.dataset.itemId)).toEqual(['g1', 'g2']);
      expect(screen.getByTestId('block-more').textContent).toContain('1 more Writing task');
      act(() => {
        fireEvent.click(within(ghosts[0]).getByTestId('block-ghost-in'));
      });
      const moved = usePlannerStore.getState().items.find((i) => i.id === 'g1') as Task;
      expect(moved).toMatchObject({ inProjectBlock: true, startDate: THURSDAY, timeBucket: 'evening' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers nothing on a past day', () => {
    const waiting = [task({ id: 'g1', type: 'task', title: 'Pick a title', project: 'Writing', startDate: undefined })];
    seedStore({ projects: [WRITING], items: waiting as never, tasks: waiting });
    vi.useFakeTimers({ now: new Date('2026-08-20T12:00:00Z'), toFake: ['Date'] });
    try {
      mount(<DayList />);
      fireEvent.click(screen.getByTestId('project-fold-toggle'));
      expect(screen.queryByTestId('block-ghost')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Week × List', () => {
  it('draws the block on each day it lands', () => {
    seedStore({ projects: [{ ...WRITING, repeatFrequency: 'weekdays' }], items: [] as never });
    mount(<WeekList />);
    expect(screen.getAllByTestId('project-fold')).toHaveLength(5);
  });
});

describe('Buckets', () => {
  it('Day × Buckets draws the block as its fold row, still a drop target', () => {
    const inBlock = task({ id: 'b1', title: 'Draft', project: 'Writing', inProjectBlock: true, timeBucket: 'evening' });
    seedStore({ projects: [WRITING], items: [inBlock] as never, tasks: [inBlock] });
    mount(<DayBuckets />);
    const block = screen.getByTestId('project-block');
    expect(block.dataset.dndId).toBe(`projectblock:${THURSDAY}:Writing`);
    const fold = within(block).getByTestId('project-fold');
    expect(fold.dataset.block).toBe('true');
    expect(within(fold).getByTestId('project-fold-progress').dataset.count).toBe('0 of 1');
  });

  it('Week × Buckets draws an empty block on each day', () => {
    seedStore({ projects: [WRITING], items: [] as never });
    mount(<WeekBuckets />);
    expect(screen.getAllByTestId('project-fold')).toHaveLength(7);
  });
});

describe('Schedule', () => {
  it('Day × Schedule draws one card at the block, its tasks off the tiling', () => {
    const inBlock = [
      task({ id: 'b1', title: 'Draft', project: 'Writing', inProjectBlock: true, timeBucket: 'evening' }),
      task({ id: 'b2', title: 'Edit', project: 'Writing', inProjectBlock: true, timeBucket: 'evening' }),
    ];
    seedStore({ projects: [WRITING], items: inBlock as never, tasks: inBlock });
    mount(<DaySchedule activeId={null} />);
    const card = screen.getByTestId('schedule-project-block');
    expect(within(card).getByTestId('project-fold-progress').dataset.count).toBe('0 of 2');
    expect(screen.queryAllByTestId('schedule-block').filter((b) => b.dataset.itemId === 'b1')).toHaveLength(0);
  });

  it('draws an empty block too, on every day in Week × Schedule', () => {
    seedStore({ projects: [WRITING], items: [] as never });
    mount(<WeekSchedule activeId={null} />);
    expect(screen.getAllByTestId('schedule-project-block')).toHaveLength(7);
  });
});
