import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';

/**
 * The calm Today on the phone (Kirby's pick C1 "Quiet rows" + C3's leftovers
 * line, 2026-12-15): rows carry a box and words only, a routine fold a quiet
 * count, a project fold one mark, and the shelf's chips are compact. The
 * desktop's own tests (routine-fold, planner-shows, ghost-fold) pin the
 * unchanged desktop.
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
const mobile = vi.hoisted(() => ({ on: true }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mobile.on }));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));


import { DayList } from '@/components/views/day-list';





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
    type: 'habit',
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

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PeekOverlay } from '@/components/mobile/peek-overlay';
import { usePeekStore } from '@/lib/peek-store';
import { ROW_META } from '@/components/primitives/pills';
import type { Routine } from '@/lib/planner-types';

const routine = (over: Partial<Routine>): Routine =>
  ({ id: 'r1', name: 'Learn Chinese', itemIds: [], usualTime: '08:00', ...over }) as Routine;
const STEPS = [
  habit({ id: 'c1', title: 'Pimsleur', duration: 30, order: 1 }),
  habit({ id: 'c2', title: 'SuperChinese', duration: 15, order: 2 }),
  habit({ id: 'c3', title: 'Hack Chinese', duration: 15, order: 3 }),
  habit({ id: 'c4', title: 'Listening', duration: 30, order: 4 }),
];
const GYM = habit({ id: 'g', title: 'Go to the gym', duration: 30, order: 0, project: 'Health' });
const CHINESE = routine({ itemIds: ['c1', 'c2', 'c3', 'c4'] });

afterEach(() => {
  cleanup();
  mobile.on = true;
});

describe('quiet rows on the phone', () => {
  beforeEach(() => {
    const call = task({ id: 't1', title: 'Call the bank', duration: 45, priority: 'high', project: 'Work' });
    const habits = [GYM, ...STEPS];
    seedStore({ habits, tasks: [call], items: [GYM, ...STEPS, call], routines: [CHINESE] });
    useViewStore.setState({ openRoutineFolds: [] });
  });

  it('a row is its box and its title: no ⋯ key, no project dot, no priority, no length', () => {
    mount(<DayList />);
    const row = document.querySelector('[data-item-id="t1"][data-testid="item-card"]') as HTMLElement;
    expect(row).toBeTruthy();
    expect(within(row).getByTestId('item-complete-button')).toBeTruthy();
    expect(within(row).queryByTestId('item-actions-button')).toBeNull();
    expect(within(row).queryByTestId('item-duration')).toBeNull();
    expect(row.querySelector('[data-testid="tag-dot"], [data-tag-dot]')).toBeNull();
    expect(row.textContent).not.toMatch(/45m|Work/);
    expect(document.querySelectorAll('[data-testid="item-actions-button"]')).toHaveLength(0);
  });

  it('the desktop row keeps its rail', () => {
    mobile.on = false;
    mount(<DayList />);
    const row = document.querySelector('[data-item-id="t1"][data-testid="item-card"]') as HTMLElement;
    expect(within(row).getByTestId('item-duration').textContent).toBe('45m');
  });

  it('a routine fold is its name, Next with its length, and a quiet count', () => {
    mount(<DayList />);
    expect(screen.getByTestId('routine-fold-count').textContent).toBe('0 of 4');
    // The count and Next wear one style (ROW_META); only the next step's name is heavier.
    for (const id of ['routine-fold-count', 'routine-fold-next']) {
      const el = screen.getByTestId(id);
      for (const c of ROW_META.split(' ')) expect(el).toHaveClass(c);
      expect(el).not.toHaveClass('font-num');
    }
    const heavier = screen.getByTestId('routine-fold-next').querySelectorAll('span');
    expect([...heavier].map((e) => [e.textContent, e.className])).toEqual([['Pimsleur', 'font-medium']]);
    expect(screen.getByTestId('routine-fold-next').textContent).toBe('Next Pimsleur · 30m');
    expect(screen.queryByTestId('routine-fold-left')).toBeNull();
    expect(screen.queryByTestId('routine-fold-usual')).toBeNull();
  });

  it('open, its steps carry no numbers', () => {
    useViewStore.setState({ openRoutineFolds: ['r1'] });
    mount(<DayList />);
    expect(screen.queryAllByTestId('routine-fold-step')).toHaveLength(0);
    expect(screen.getAllByTestId('item-card').length).toBeGreaterThanOrEqual(4);
  });

  it('the desktop fold keeps its rail and no count (pick A)', () => {
    mobile.on = false;
    mount(<DayList />);
    expect(screen.queryByTestId('routine-fold-count')).toBeNull();
    expect(screen.getByTestId('routine-fold-left').textContent).toMatch(/left$/);
  });
});

describe('a project fold on the phone', () => {
  it('is its name and one quiet mark: the count, never "done" or time left', () => {
    const tasks = [
      task({ id: 'a', title: 'Alpha', project: 'Work', duration: 30 }),
      task({ id: 'b', title: 'Bravo', project: 'Work', status: 'completed' }),
    ];
    seedStore({ tasks, items: tasks });
    mount(<DayList />);
    expect(screen.getByTestId('project-fold-count').textContent).toBe('1 of 2');
    expect(screen.queryByTestId('project-fold-left')).toBeNull();
    expect(screen.queryByTestId('project-fold-next')).toBeNull();
  });
});

describe("the peek's More", () => {
  it('opens the row\'s old action sheet, when the row gave one', () => {
    const call = { ...task({ id: 't1', title: 'Call the bank' }), type: 'task' } as never;
    seedStore({ tasks: [call], items: [call] });
    const more = vi.fn();
    render(<PeekOverlay />);
    act(() => usePeekStore.getState().open({ kind: 'item', id: 't1', dateStr: THURSDAY, more }));
    fireEvent.click(screen.getByTestId('peek-more'));
    expect(more).toHaveBeenCalledTimes(1);
    act(() => usePeekStore.getState().open({ kind: 'item', id: 't1', dateStr: THURSDAY }));
    expect(screen.queryByTestId('peek-more')).toBeNull();
    act(() => usePeekStore.getState().close());
  });
});

describe("the peek's card and keys", () => {
  const open = (over: object) => act(() => usePeekStore.getState().open({ kind: 'item', dateStr: THURSDAY, ...over } as never));
  afterEach(() => act(() => usePeekStore.getState().close()));

  it('keeps every subtask and the notes, and ticks in place without closing', () => {
    const trip = { ...task({ id: 't1', title: 'Pack', notes: 'Cabin **code**' }), type: 'task' };
    const subs = Array.from({ length: 9 }, (_, i) => ({ ...task({ id: `s${i}`, title: `Thing ${i}` }), type: 'task', parentItemId: 't1' }));
    seedStore({ tasks: [trip], items: [trip, ...subs] });
    render(<PeekOverlay />);
    open({ id: 't1' });
    expect(screen.getAllByTestId('peek-row')).toHaveLength(9);
    expect(screen.getByText('code').tagName).toBe('STRONG');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Thing 3' }));
    expect(screen.getByRole('checkbox', { name: 'Thing 3' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('peek-overlay')).toBeTruthy();
  });

  it('Delete is a key only where there is no More sheet to hold it', () => {
    const call = { ...task({ id: 't1', title: 'Call the bank' }), type: 'task' };
    seedStore({ tasks: [call], items: [call] });
    render(<PeekOverlay />);
    open({ id: 't1' });
    expect(screen.getByTestId('peek-delete')).toBeTruthy();
    open({ id: 't1', more: vi.fn() });
    expect(screen.queryByTestId('peek-delete')).toBeNull();
  });

  it("marks a habit's week only on days it falls on, from the day it was made", () => {
    // Mon, Wed, Thu; made on the Wednesday, so Monday carries no mark.
    const gym = { ...habit({ id: 'g', title: 'Gym', repeatFrequency: 'custom', repeatDays: [1, 3, 4], completedDates: ['2026-08-12'] }), type: 'habit', createdAt: '2026-08-12T09:00:00Z' };
    seedStore({ habits: [gym], items: [gym] });
    render(<PeekOverlay />);
    open({ id: 'g' });
    const state = (d: string) => screen.getByTestId('peek-week').querySelector(`[data-day="${d}"]`)?.getAttribute('data-state');
    expect(state('2026-08-10')).toBe('absent');
    expect(state('2026-08-11')).toBe('absent');
    expect(state('2026-08-12')).toBe('done');
    expect(['open', 'due']).toContain(state(THURSDAY));
  });

  it('hides the held row while the card stands in for it, and gives it back', () => {
    const call = { ...task({ id: 't1', title: 'Call the bank' }), type: 'task' };
    seedStore({ tasks: [call], items: [call] });
    render(<><div data-testid="row" /><PeekOverlay /></>);
    const from = screen.getByTestId('row');
    open({ id: 't1', from });
    expect(from.hasAttribute('data-peeked')).toBe(true);
    act(() => usePeekStore.getState().close());
    expect(from.hasAttribute('data-peeked')).toBe(false);
    expect(screen.queryByTestId('peek-overlay')).toBeNull();
  });

  it('lands on the row before it clears, and fades nothing that holds a tick', () => {
    vi.useFakeTimers();
    const faded: Element[] = [];
    const proto = Element.prototype as unknown as Record<string, unknown>;
    proto.animate = function (this: Element, frames: Keyframe[]) {
      if (frames.some((f) => 'opacity' in f)) faded.push(this);
      return { cancel() {}, onfinish: null };
    };
    proto.getAnimations = () => [];
    try {
      const call = { ...task({ id: 't1', title: 'Call the bank' }), type: 'task' };
      seedStore({ tasks: [call], items: [call] });
      render(<><div data-testid="row" /><PeekOverlay /></>);
      const from = screen.getByTestId('row');
      Object.defineProperty(from, 'offsetHeight', { value: 38 });
      open({ id: 't1', from });
      const box = document.querySelector('[data-peek-box]')!;
      act(() => usePeekStore.getState().close());
      // The row is back under the card while the card is still there.
      act(() => void vi.advanceTimersByTime(200));
      expect(from.hasAttribute('data-peeked')).toBe(false);
      expect(screen.getByTestId('peek-overlay')).toBeTruthy();
      act(() => void vi.advanceTimersByTime(200));
      expect(screen.queryByTestId('peek-overlay')).toBeNull();
      expect(faded.length).toBeGreaterThan(0);
      expect(faded.filter((el) => el.contains(box))).toEqual([]);
    } finally {
      delete proto.animate;
      delete proto.getAnimations;
      vi.useRealTimers();
    }
  });

  it('keeps the card and every key on a layer of its own, so no shadow lands on a key as the rise ends', () => {
    const call = { ...task({ id: 't1', title: 'Call the bank' }), type: 'task' };
    seedStore({ tasks: [call], items: [call] });
    render(<PeekOverlay />);
    open({ id: 't1' });
    for (const el of [screen.getByTestId('peek-card'), ...screen.getByTestId('peek-menu').children]) {
      expect(el.className).toContain('will-change-transform');
    }
  });
});

describe('the foot of the day on the phone', () => {
  const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');

  it('marks every Skipped, Moved and Paused chip, and sizes them only in the phone shell', () => {
    const shelf = readFileSync(join(process.cwd(), 'components/planner/skipped-shelf.tsx'), 'utf8');
    expect(shelf.match(/data-shelf-chip=""/g)).toHaveLength(3);
    expect(shelf.match(/data-shelf-cap/g)).toHaveLength(3);
    // 28px at Snug, 24px at Compact; words from the phone ramp's text-xs.
    expect(css).toMatch(/--m-chip-h: 28px;/);
    expect(css).toMatch(/\.mobile-ground\[data-density="compact"\] \{[^}]*--m-chip-h: 24px;/);
    expect(css).toMatch(/\.mobile-ground \[data-shelf-chip\] \{[^}]*height: var\(--m-chip-h\);[^}]*font-size: var\(--text-xs\);/);
    expect(css).toMatch(/\.mobile-ground \[data-shelf-chip\] > :last-child:not\(:first-child\) \{[^}]*width: var\(--m-chip-h\);/);
    // Compact rows' 30px never stretches a chip either.
    expect(css).toMatch(/\.mobile-ground\[data-density="compact"\] \[data-testid="item-card"\]:not\(\[data-shelf-chip\]\)/);
    // The chips carry the row's testid but never take a row's 40pt.
    expect(css).toMatch(/\[data-testid='item-card'\]:not\(\[data-shelf-chip\]\)/);
  });

  it('gives a two-line row the air a one-line row has round its title', () => {
    expect(css).toMatch(/padding-top: calc\(\(var\(--m-row\) - var\(--m-row-leading\)\) \/ 2\);/);
  });
});
