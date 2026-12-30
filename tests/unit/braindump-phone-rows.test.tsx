// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));
vi.mock('@/lib/db', () => ({
  fetchItems: vi.fn(async () => []),
  fetchProjects: vi.fn(async () => []),
  fetchItemTypes: vi.fn(async () => []),
  createItemType: vi.fn(async () => {}),
  updateItemType: vi.fn(async () => {}),
  deleteItemType: vi.fn(async () => {}),
  createItem: vi.fn(async () => {}),
  updateItem: vi.fn(async () => {}),
  deleteItem: vi.fn(async () => {}),
  restoreItem: vi.fn(async () => {}),
  setItemCompletion: vi.fn(async () => {}),
  createProject: vi.fn(async () => {}),
  updateProject: vi.fn(async () => {}),
  deleteProject: vi.fn(async () => {}),
  restoreProject: vi.fn(async () => {}),
  fetchRoutines: vi.fn(async () => []),
  createRoutine: vi.fn(async () => {}),
  updateRoutine: vi.fn(async () => {}),
  deleteRoutine: vi.fn(async () => {}),
  restoreRoutine: vi.fn(async () => {}),
  fetchSeasons: vi.fn(async () => []),
  createSeason: vi.fn(async () => {}),
  updateSeason: vi.fn(async () => {}),
  deleteSeason: vi.fn(async () => {}),
  restoreSeason: vi.fn(async () => {}),
  fetchGoals: vi.fn(async () => []),
  createGoal: vi.fn(async () => {}),
  updateGoal: vi.fn(async () => {}),
  deleteGoal: vi.fn(async () => {}),
  restoreGoal: vi.fn(async () => {}),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));

import { Braindump } from '@/components/sidebar/braindump';
import { PeekOverlay } from '@/components/mobile/peek-overlay';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { EMPTY_VIEW_FILTERS } from '@/lib/filters';
import { usePeekStore } from '@/lib/peek-store';
import type { Item } from '@/lib/planner-types';

/** The phone's Braindump page, its rows matched to Today's (Kirby, 2026-12-30). */
beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});

const task = (id: string, title: string, over: Partial<Item> = {}) =>
  ({ type: 'task', id, title, status: 'pending', isScheduled: false, order: 0, ...over }) as unknown as Item;

function seed(items: Item[]) {
  usePlannerStore.setState({
    userId: 'user-1', userTimezone: 'UTC', items, tasks: items as never, habits: [], projects: [], routines: [], seasons: [],
  });
}

let chipsSlot: HTMLElement;
const renderPage = () =>
  render(
    <DndContext>
      <Braindump variant="mobile" drawer chipsSlot={chipsSlot} />
      <PeekOverlay />
    </DndContext>
  );

beforeEach(() => {
  chipsSlot = document.body.appendChild(document.createElement('div'));
  useViewStore.setState({ braindumpGroupBy: 'none', braindumpSortBy: 'default', braindumpFilters: EMPTY_VIEW_FILTERS });
});
afterEach(() => {
  cleanup();
  chipsSlot.remove();
  usePeekStore.setState(usePeekStore.getInitialState());
});

it('folds finished rows into one line that opens', () => {
  seed([task('a', 'Apple'), task('b', 'Berry', { status: 'completed' })]);
  renderPage();
  expect(screen.getByText('Apple')).toBeTruthy();
  expect(screen.queryByText('Berry')).toBeNull();
  const toggle = screen.getByTestId('braindump-done-toggle');
  expect(toggle.textContent).toBe('1 done');
  fireEvent.click(toggle);
  expect(screen.getByText('Berry')).toBeTruthy();
});

it('says the list is empty over the fold when everything is finished', () => {
  seed([task('b', 'Berry', { status: 'completed' })]);
  renderPage();
  expect(screen.getByTestId('braindump-empty')).toBeTruthy();
  expect(screen.getByTestId('braindump-done-toggle')).toBeTruthy();
});

it('has no key on its rows; holding one opens its keys, with a way to More', () => {
  vi.useFakeTimers();
  try {
    seed([task('a', 'Apple')]);
    renderPage();
    const row = screen.getByTestId('item-card');
    expect(within(row).queryByLabelText('Actions')).toBeNull();
    fireEvent.touchStart(row, { touches: [{ identifier: 1, clientX: 100, clientY: 100 }] });
    vi.advanceTimersByTime(1000);
  } finally {
    vi.useRealTimers();
  }
  const target = usePeekStore.getState().target;
  expect(target).toMatchObject({ kind: 'item', id: 'a' });
  expect((target as { more?: unknown }).more).toBeTypeOf('function');
});

it('shows what Display has set as chips under the title', () => {
  seed([task('a', 'Apple')]);
  useViewStore.setState({ braindumpGroupBy: 'project' });
  renderPage();
  const chips = within(chipsSlot).getByTestId('display-chips');
  expect(chips.textContent).toContain('Project');
  fireEvent.click(within(chips).getByLabelText(/^Remove/));
  expect(useViewStore.getState().braindumpGroupBy).toBe('none');
});
