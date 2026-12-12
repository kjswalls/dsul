// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

/**
 * A container in the right rail (components/ai/rail/container-rail.tsx,
 * Kirby's pick A, 2026-12-09): a routine shows its habits list, a project the
 * Atlas sheet's groups; a title opens the item over the panel; Back goes to
 * the item it was opened from; a container that is gone closes the panel.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useParams: () => ({}),
}));

import { ContainerRail } from '@/components/ai/rail/container-rail';
import { usePlannerStore } from '@/lib/planner-store';
import { useRailStore } from '@/lib/rail-store';
import { useUIStore } from '@/lib/ui-store';
import { EXT_GOALS, EXT_ORGANIZE } from '@/lib/extension-registry';
import { disableExtensions, enableExtensions } from './support/extensions';
import type { Item } from '@/lib/planner-types';

const TODAY = '2026-09-26';
const pristine = usePlannerStore.getState();

const habit = (id: string, title: string): Item =>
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
  }) as unknown as Item;
const task = (id: string, title: string, project: string): Item =>
  ({
    id,
    type: 'task',
    title,
    status: 'pending',
    project,
    isScheduled: false,
    timeBucket: 'anytime',
    order: 0,
    startDate: TODAY,
    completedDates: [],
    skippedDates: [],
  }) as unknown as Item;

function seed(items: Item[]) {
  usePlannerStore.setState({
    items,
    tasks: items.filter((i) => i.type === 'task'),
    habits: items.filter((i) => i.type === 'habit'),
    projects: [{ id: 'p1', name: 'Work', emoji: '' }],
    routines: [{ id: 'r1', name: 'Morning', itemIds: ['h1', 'h2'] }],
    seasons: [],
    goals: [],
    userTimezone: 'UTC',
    weekStartDay: 'sunday',
    timeFormat: '12h',
    userId: null,
    isLoading: false,
    collectionsAvailable: true,
  } as never);
}

beforeEach(() => {
  usePlannerStore.setState(pristine, true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  enableExtensions(EXT_ORGANIZE);
  seed([habit('h1', 'Water'), habit('h2', 'Stretch'), task('t1', 'Draft the plan', 'Work')]);
  useUIStore.setState({ activeDialog: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  disableExtensions(EXT_ORGANIZE);
  useRailStore.getState().reset();
});

describe('ContainerRail', () => {
  it("shows a routine's habits, and a title opens the habit over the panel", () => {
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'routine', id: 'r1' }} />);
    // A routine's name is the item panel's serif title, a field (Kirby's pick C, 2026-12-11).
    expect((screen.getByTestId('container-rail-title') as HTMLInputElement).value).toBe('Morning');
    expect(screen.getByTestId('container-rail-kind')).toBeTruthy();
    fireEvent.click(screen.getByText('Stretch'));
    const d = useUIStore.getState().activeDialog;
    expect(d?.type === 'edit-item' && d.item.id).toBe('h2');
  });

  it("reserves no scrollbar gutter over a routine's habits, which never scroll", () => {
    // A classic 10px scrollbar's gutter on the letters (and none on the rows)
    // put every day letter a third of a column left of its dots (Kirby, 2026-12-11).
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'routine', id: 'r1' }} />);
    const header = document.querySelector('[data-week-today]')!.parentElement!.parentElement!;
    expect(header.className).not.toContain('scrollbar-gutter');
  });

  it("lets a routine's habit names use the panel's width: two lines, no cut-off", () => {
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'routine', id: 'r1' }} />);
    const name = screen.getByText('Stretch');
    expect(name.className).toContain('line-clamp-2');
    expect(name.className).not.toContain('truncate');
  });

  it('edits a routine in place: rename on Enter, notes on blur', () => {
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'routine', id: 'r1' }} />);
    const name = screen.getByTestId('container-rail-title');
    fireEvent.change(name, { target: { value: 'Morning reset' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(usePlannerStore.getState().routines[0].name).toBe('Morning reset');
    const notes = screen.getByTestId('container-rail-notes');
    fireEvent.change(notes, { target: { value: 'no phone' } });
    fireEvent.blur(notes);
    expect(usePlannerStore.getState().routines[0].notes).toBe('no phone');
  });

  it("fills the title's box as today's habits are done", () => {
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'routine', id: 'r1' }} />);
    const fill = screen.getByTestId('container-rail-today-fill');
    expect(fill.getAttribute('aria-label')).toBe('0 of 2 done today');
    expect(fill.getAttribute('data-checked')).toBe('false');
    act(() => {
      const items = usePlannerStore
        .getState()
        .items.map((i) => (i.id === 'h1' ? ({ ...i, completedDates: [TODAY], status: 'done' } as Item) : i));
      usePlannerStore.setState({ items, habits: items.filter((i) => i.type === 'habit') } as never);
    });
    expect(fill.getAttribute('aria-label')).toBe('1 of 2 done today');
    expect(fill.getAttribute('data-checked')).toBe('partial');
  });

  it("shows a project's tasks as one list, and a title opens the task over the panel", () => {
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'p1' }} />);
    // The item panel's serif title, a field (Kirby's pick B, 2026-12-11).
    expect((screen.getByTestId('container-rail-title') as HTMLInputElement).value).toBe('Work');
    expect(screen.getByTestId('container-rail-kind')).toBeTruthy();
    fireEvent.click(screen.getByText('Draft the plan'));
    const d = useUIStore.getState().activeDialog;
    expect(d?.type === 'edit-item' && d.item.id).toBe('t1');
  });

  it("orders a project's tasks by day, undated last, done at the foot, the first open one next", () => {
    seed([
      { ...task('late', 'Later one', 'Work'), startDate: '2026-09-30' } as Item,
      { ...task('soon', 'Soon one', 'Work'), startDate: TODAY } as Item,
      { ...task('none', 'Some day', 'Work'), startDate: undefined } as Item,
      { ...task('done', 'Measured', 'Work'), startDate: '2026-09-20', status: 'completed' } as Item,
      { ...task('sub', 'A subtask', 'Work'), parentItemId: 'soon' } as Item,
    ]);
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'p1' }} />);
    const rows = screen.getAllByTestId('container-rail-member').map((r) => r.textContent ?? '');
    expect(rows.map((t) => ['Soon one', 'Later one', 'Some day', 'Measured'].find((n) => t.includes(n)))).toEqual([
      'Soon one',
      'Later one',
      'Some day',
      'Measured',
    ]);
    expect(rows.some((t) => t.includes('A subtask'))).toBe(false);
    const next = screen.getByTestId('container-rail-task-next');
    expect(next.closest('[data-testid="container-rail-member"]')?.textContent).toContain('Soon one');
    expect(screen.getByTestId('container-rail-today-fill').getAttribute('aria-label')).toBe('1 of 4 done');
  });

  it('ticks a task from the list, and adds a new one to the project', () => {
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'p1' }} />);
    fireEvent.click(screen.getByTestId('container-rail-task-tick'));
    expect(usePlannerStore.getState().items.find((i) => i.id === 't1')?.status).toBe('completed');
    expect(screen.getByTestId('container-rail-today-fill').getAttribute('data-checked')).toBe('true');
    const add = screen.getByTestId('container-rail-new-task-new-name');
    fireEvent.change(add, { target: { value: 'Book the plumber' } });
    fireEvent.keyDown(add, { key: 'Enter' });
    const made = usePlannerStore.getState().items.find((i) => i.title === 'Book the plumber') as { project?: string };
    expect(made?.project).toBe('Work');
  });

  it("keeps a project's own drag order, placed tasks first, the rest by day", () => {
    seed([
      { ...task('x', 'Undated', 'Work'), startDate: undefined } as Item,
      { ...task('y', 'Dated', 'Work'), startDate: TODAY } as Item,
      { ...task('z', 'Placed', 'Work'), startDate: '2026-10-30' } as Item,
    ]);
    usePlannerStore.setState({ projects: [{ id: 'p1', name: 'Work', emoji: '', taskOrder: ['gone', 'z'] }] } as never);
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'p1' }} />);
    const order = () =>
      screen.getAllByTestId('container-rail-member').map((r) => ['Undated', 'Dated', 'Placed'].find((n) => r.textContent?.includes(n)));
    expect(order()).toEqual(['Placed', 'Dated', 'Undated']);
    // Moving a row writes the whole list, as drawn, to the project (091).
    const grips = screen.getAllByTestId('container-rail-member-grip');
    fireEvent.keyDown(grips[2], { key: 'ArrowUp' });
    expect(usePlannerStore.getState().projects[0].taskOrder).toEqual(['z', 'x', 'y']);
    expect(order()).toEqual(['Placed', 'Undated', 'Dated']);
    // The planner's own list order is untouched.
    expect(usePlannerStore.getState().items.map((i) => i.order)).toEqual([0, 0, 0]);
  });

  it('refuses a project name another project already has', () => {
    usePlannerStore.setState({
      projects: [
        { id: 'p1', name: 'Work', emoji: '' },
        { id: 'p2', name: 'Home', emoji: '' },
      ],
    } as never);
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'p1' }} />);
    const name = screen.getByTestId('container-rail-title');
    fireEvent.change(name, { target: { value: 'home' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(screen.getByTestId('container-rail-title-problem').textContent).toContain('already have a project called');
    expect(usePlannerStore.getState().projects[0].name).toBe('Work');
  });

  it('goes back to the item it was opened from', () => {
    useRailStore.getState().openContainerPanel({ kind: 'project', id: 'p1', returnTo: { itemId: 't1' } });
    render(
      <ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'p1', returnTo: { itemId: 't1' } }} />
    );
    const back = screen.getByTestId('rail-back');
    expect(back.getAttribute('aria-label')).toBe('Back to Draft the plan');
    fireEvent.click(back);
    expect(useRailStore.getState().containerPanel).toBeNull();
    const d = useUIStore.getState().activeDialog;
    expect(d?.type === 'edit-item' && d.item.id).toBe('t1');
  });

  it('closes when the container is gone, once the planner has settled', () => {
    usePlannerStore.setState({ userId: 'u1' } as never);
    useRailStore.getState().openContainerPanel({ kind: 'project', id: 'gone' });
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'gone' }} />);
    expect(useRailStore.getState().containerPanel).toBeNull();
  });

  const rowsIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-testid="atlas-row"]')];
  const ids = (testId: string) => rowsIn(screen.getByTestId(testId)).map((r) => r.dataset.itemId);
  const undated = (id: string, title: string, extra: Partial<Item> = {}): Item =>
    ({ ...task(id, title, 'Work'), startDate: undefined, ...extra }) as unknown as Item;
  // A season still opens on the Atlas sheet's groups (a project has its one
  // list since Kirby's pick B, 2026-12-11).
  const seedSeason = (items: Item[]) => {
    seed(items);
    usePlannerStore.setState({
      seasons: [{ id: 's1', name: 'Trip', state: 'active', itemIds: items.map((i) => i.id), routineIds: [] }],
    } as never);
  };
  const season = { kind: 'season' as const, id: 's1' };

  it('holds Next up, Later and Done, with a subtask under its parent', () => {
    seedSeason([
      task('a', 'First', 'Work'),
      undated('b', 'Second'),
      undated('c', 'Old', { status: 'completed' } as Partial<Item>),
      undated('s', 'Sub', { parentItemId: 'a' } as Partial<Item>),
    ]);
    render(<ContainerRail visible overlays={false} panelRef={season} />);
    expect(ids('atlas-sheet-next')).toEqual(['a', 's']);
    expect(ids('atlas-sheet-later')).toEqual(['b']);
    expect(ids('atlas-sheet-done')).toEqual(['c']);
    const sub = document.querySelector<HTMLElement>('[data-atlas-subtask-of="a"] [data-testid="atlas-row"]');
    expect(sub?.dataset.itemId).toBe('s');
  });

  it('puts an undated next step on Today, and then stops offering it', () => {
    seedSeason([undated('a', 'First')]);
    render(<ContainerRail visible overlays={false} panelRef={season} />);
    fireEvent.click(screen.getByTestId('container-rail-today'));
    const a = usePlannerStore.getState().items.find((i) => i.id === 'a') as { startDate?: string };
    expect(a.startDate?.slice(0, 10)).toBe(TODAY);
    expect(screen.queryByTestId('container-rail-today')).toBeNull();
  });

  it('never offers Put on Today for a milestone', () => {
    enableExtensions(EXT_GOALS);
    try {
      seed([undated('m', 'Launch', { project: undefined } as Partial<Item>)]);
      usePlannerStore.setState({
        goals: [{ id: 'g1', name: 'Ship', state: 'active', memberIds: [], milestoneIds: ['m'], checkinIds: [] }],
        goalsAvailable: true,
      } as never);
      render(<ContainerRail visible overlays={false} panelRef={{ kind: 'goal', id: 'g1' }} />);
      // The path (Kirby's pick A, 2026-12-11): the milestone is a dot on it.
      const rows = screen.getAllByTestId('container-rail-milestone-member');
      expect(rows.map((r) => r.dataset.itemId)).toEqual(['m']);
      expect(screen.queryByTestId('container-rail-today')).toBeNull();
    } finally {
      disableExtensions(EXT_GOALS);
    }
  });

  it('holds a ticked next step in place for a moment, then moves it to Done', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    seedSeason([task('a', 'First', 'Work'), { ...task('b', 'Second', 'Work'), order: 1 } as Item]);
    render(<ContainerRail visible overlays={false} panelRef={season} />);
    expect(ids('atlas-sheet-next')).toEqual(['a']);
    fireEvent.click(within(rowsIn(screen.getByTestId('atlas-sheet-next'))[0]).getByTestId('atlas-row-check'));
    expect(ids('atlas-sheet-next')).toEqual(['a']);
    act(() => {
      vi.advanceTimersByTime(1600);
    });
    expect(ids('atlas-sheet-next')).toEqual(['b']);
    expect(ids('atlas-sheet-done')).toEqual(['a']);
  });
});
