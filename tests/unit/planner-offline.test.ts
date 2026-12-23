import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The planner opened from this browser's own copy (planner-store's
 * `isOffline`, memory/plans/offline.md step 2): when it does, what may be done
 * there, and what the first answer from the server does to it. The real store
 * over a mocked db layer, as planner-catch-up.test.ts.
 */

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
  changeItemType: vi.fn(async () => {}),
  restoreItem: vi.fn(async () => {}),
  setItemCompletion: vi.fn(async () => {}),
  createProject: vi.fn(async () => {}),
  updateProject: vi.fn(async () => {}),
  deleteProject: vi.fn(async () => {}),
  restoreProject: vi.fn(async () => {}),
  renameContainerMembers: vi.fn(async () => {}),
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
  loadPlannerData: vi.fn((_u: string, perTable: () => Promise<unknown>) => perTable()),
  createGoal: vi.fn(async () => {}),
  updateGoal: vi.fn(async () => {}),
  deleteGoal: vi.fn(async () => {}),
  restoreGoal: vi.fn(async () => {}),
  fetchAgentStates: vi.fn(async () => []),
  itemDbType: (i: { type: string; customType?: string }) => (i.type === 'custom' ? i.customType : i.type),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/planner-snapshot', async (original) => ({
  ...(await original<typeof import('@/lib/planner-snapshot')>()),
  readPlannerSnapshot: vi.fn(async () => null),
}));
vi.mock('sonner', () => ({ toast: vi.fn() }));

import { toast } from 'sonner';
import { catchUpPlanner, usePlannerStore } from '@/lib/planner-store';
import { CATCH_UP_ANSWER_MS, LOAD_ANSWER_MS, OFFLINE_VERBS } from '@/lib/offline-mode';
import { clearUnsaved, useUnsaved } from '@/lib/unsaved';
import { selectPlannerFresh, selectPlannerLoaded } from '@/lib/planner-ready';
import { readPlannerSnapshot, type PlannerSnapshotRead } from '@/lib/planner-snapshot';
import * as db from '@/lib/db';
import type { Item, Project } from '@/lib/planner-types';

const USER = 'user-1';
const task = (id: string, over: Record<string, unknown> = {}): Item =>
  ({ type: 'task', id, title: id, status: 'pending', isScheduled: false, order: 0, completedDates: [], ...over }) as Item;
const store = () => usePlannerStore.getState();
const titleOf = (id: string) => store().items.find((i) => i.id === id)?.title;

const copy = (items: Item[]): PlannerSnapshotRead =>
  ({
    items,
    projects: [{ id: 'p1', name: 'Work' } as Project],
    itemTypes: [],
    routines: [],
    seasons: [],
    goals: [],
    itemTypesAvailable: true,
    collectionsAvailable: true,
    goalsAvailable: true,
    baseAt: Date.now(),
  }) as PlannerSnapshotRead;

const GONE = { message: 'TypeError: Failed to fetch', code: '' };

beforeEach(() => {
  clearUnsaved();
  store().clearStore();
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(readPlannerSnapshot).mockResolvedValue(copy([task('a'), task('b')]));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function openOffline() {
  vi.mocked(db.fetchItems).mockRejectedValue(GONE);
  await store().initializeStore(USER);
  expect(store().isOffline).toBe(true);
}

describe('opening from the copy', () => {
  it('does when the server cannot be reached, as a loaded planner that is not fresh', async () => {
    await openOffline();
    expect(store().items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(store().error).toBeNull();
    expect(selectPlannerLoaded(store())).toBe(true);
    expect(selectPlannerFresh(store())).toBe(false);
  });

  it('does when nothing has answered in time', async () => {
    vi.useFakeTimers();
    vi.mocked(db.fetchItems).mockReturnValue(new Promise(() => {}));
    const load = store().initializeStore(USER);
    await vi.advanceTimersByTimeAsync(LOAD_ANSWER_MS - 100);
    expect(store().isLoading).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    await load;
    expect(store().isOffline).toBe(true);
  });

  it.each([
    ['a gateway with JSON of its own', { message: 'An invalid response was received from the upstream server' }],
    ['a sign-in lock another tab took', new Error('Lock "lock:sb" was released because another request stole it')],
  ])('does over %s', async (_what, err) => {
    vi.mocked(db.fetchItems).mockRejectedValue(err);
    await store().initializeStore(USER);
    expect(store().isOffline).toBe(true);
  });

  it('does not over an answer that is a refusal, or with no copy to open', async () => {
    vi.mocked(db.fetchItems).mockRejectedValue({ message: 'permission denied', code: '42501' });
    await store().initializeStore(USER);
    expect(store()).toMatchObject({ isOffline: false, loadFailedUserId: USER });

    vi.mocked(readPlannerSnapshot).mockResolvedValue(null);
    vi.mocked(db.fetchItems).mockRejectedValue(GONE);
    await store().initializeStore(USER);
    expect(store()).toMatchObject({ isOffline: false, loadFailedUserId: USER, items: [] });
  });
});

describe('while offline', () => {
  it('changes items and what holds them, and refuses an item type with a word about why', async () => {
    vi.mocked(readPlannerSnapshot).mockResolvedValue({
      ...copy([task('a')]),
      routines: [{ id: 'r1', name: 'Morning', itemIds: [], status: 'active' }] as never,
    });
    vi.mocked(db.updateItem).mockRejectedValue(GONE);
    vi.mocked(db.updateProject).mockRejectedValue(GONE);
    vi.mocked(db.updateRoutine).mockRejectedValue(GONE);
    await openOffline();
    store().updateTask('a', { title: 'Mine' });
    store().updateProject('p1', { name: 'Play' });
    store().setItemsCollected(['a'], 'routine', 'r1', true);
    expect(titleOf('a')).toBe('Mine');
    expect(store().projects[0].name).toBe('Play');
    expect(store().routines[0].itemIds).toEqual(['a']);
    await vi.waitFor(() => expect(useUnsaved.getState().waiting).toBe(3));
    expect(toast).not.toHaveBeenCalled();

    store().addItemType({ name: 'chore', label: 'Chore' } as never);
    expect(store().itemTypes).toEqual([]);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('allows only verbs the store has', () => {
    const actions = store() as unknown as Record<string, unknown>;
    expect([...OFFLINE_VERBS].filter((name) => typeof actions[name] !== 'function')).toEqual([]);
  });
});

describe('the server answering again', () => {
  it('folds in what changed elsewhere, keeps what changed here, and is an ordinary planner', async () => {
    await openOffline();
    vi.mocked(db.updateItem).mockRejectedValue(GONE);
    store().updateTask('a', { title: 'Mine' });
    await vi.waitFor(() => expect(db.updateItem).toHaveBeenCalled());

    vi.mocked(db.fetchItems).mockResolvedValue([task('a'), task('b', { title: 'Theirs' }), task('c')]);
    await catchUpPlanner();
    expect(store().isOffline).toBe(false);
    expect([titleOf('a'), titleOf('b'), titleOf('c')]).toEqual(['Mine', 'Theirs', 'c']);
    expect(selectPlannerFresh(store())).toBe(true);
    expect(store().canUndo).toBe(true);
  });

  it('brings an item that is open but was not in the copy', async () => {
    await openOffline();
    vi.mocked(db.fetchItems).mockResolvedValue([task('a'), task('b'), task('new')]);
    await catchUpPlanner({ heldItemIds: () => new Set(['new']) });
    expect(titleOf('new')).toBe('new');
  });

  it('gives up on a read that hangs, so the next one can go', async () => {
    await openOffline();
    vi.useFakeTimers();
    vi.mocked(db.fetchItems).mockReturnValue(new Promise(() => {}));
    const hung = catchUpPlanner();
    await vi.advanceTimersByTimeAsync(CATCH_UP_ANSWER_MS + 10);
    await hung;
    vi.mocked(db.fetchItems).mockResolvedValue([task('a'), task('b')]);
    await catchUpPlanner();
    expect(store().isOffline).toBe(false);
  });

  it('is ordinary again even when nothing had changed, and stays offline while it cannot be reached', async () => {
    await openOffline();
    await catchUpPlanner();
    expect(store().isOffline).toBe(true);
    vi.mocked(db.fetchItems).mockResolvedValue([task('a'), task('b')]);
    vi.mocked(db.fetchProjects).mockResolvedValue([{ id: 'p1', name: 'Work' } as Project]);
    await catchUpPlanner();
    expect(store().isOffline).toBe(false);
  });
});
