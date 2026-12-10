import { describe, it, expect, vi, beforeEach } from 'vitest';

// Habit steps (Kirby, 2026-12-09): a habit's subtasks, ticked per day. The
// store's tick, delete and undo, driven through the real Zustand store with
// the db layer mocked, as undo-redo-store.test.ts does.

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
  // The rename fan-out (migration 027) — updateProject/updateHabitGroup call it
  // whenever the name actually changes.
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
  // No RPC: the per-table fallback, started synchronously (the fetchers above).
  loadPlannerData: vi.fn((_u: string, perTable: () => Promise<unknown>) => perTable()),
  createGoal: vi.fn(async () => {}),
  updateGoal: vi.fn(async () => {}),
  deleteGoal: vi.fn(async () => {}),
  restoreGoal: vi.fn(async () => {}),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));

import { usePlannerStore } from '@/lib/planner-store';
import * as db from '@/lib/db';
import type { Item } from '@/lib/planner-types';
import { getItemTypeConfig, subtaskTicksPerDay } from '@/lib/item-registry';
import { isSubtaskDone, STEP_COPY, subtaskProgress } from '@/lib/subtasks';
import { conversionBlock } from '@/lib/item-convert';

const USER = 'user-1';
const DAY = '2026-12-09';
const at = (dateStr: string) => new Date(`${dateStr}T12:00:00`);

const habit: Item = {
  type: 'habit',
  id: 'habit-1',
  title: 'Morning stretch',
  streak: 4,
  status: 'pending',
  completedDates: [],
  skippedDates: [],
  dailyCounts: {},
  repeatFrequency: 'daily',
};
const step = (id: string, over: Record<string, unknown> = {}): Item =>
  ({
    type: 'task',
    id,
    title: `Step ${id}`,
    status: 'pending',
    isScheduled: false,
    order: 0,
    completedDates: [],
    parentItemId: 'habit-1',
    ...over,
  }) as Item;
const task: Item = { type: 'task', id: 'task-1', title: 'Plan', status: 'pending', isScheduled: false, order: 0, completedDates: [] };

const store = () => usePlannerStore.getState();
const find = (id: string) => store().items.find((i) => i.id === id) as (Item & { completedDates?: string[]; status?: string }) | undefined;

beforeEach(async () => {
  store().clearStore();
  vi.clearAllMocks();
  vi.mocked(db.fetchItems).mockResolvedValue([habit, step('s-1'), step('s-2'), task, step('t-1', { parentItemId: 'task-1' })]);
  await store().initializeStore(USER);
});

describe('the registry', () => {
  it('gives habits steps that tick per day, and tasks subtasks that tick once', () => {
    expect(getItemTypeConfig('habit').subtasks).toBe(true);
    expect(subtaskTicksPerDay(habit)).toBe(true);
    expect(subtaskTicksPerDay(task)).toBe(false);
    expect(subtaskTicksPerDay(undefined)).toBe(false);
    // A custom type is task-shaped: once.
    expect(getItemTypeConfig('errand').subtasksPerDay).toBe(false);
  });
});

describe('isSubtaskDone / subtaskProgress', () => {
  const steps = [
    { status: 'completed', completedDates: [] },
    { status: 'pending', completedDates: [DAY] },
    { status: 'pending', completedDates: ['2026-12-08'] },
  ];
  it('reads a step’s day, never its status', () => {
    expect(steps.map((s) => isSubtaskDone(s, true, DAY))).toEqual([false, true, false]);
    expect(subtaskProgress(steps, true, DAY)).toEqual({ done: 1, total: 3 });
    expect(subtaskProgress(steps, true, '2026-12-08')).toEqual({ done: 1, total: 3 });
  });
  it('reads a subtask’s status, never a day', () => {
    expect(subtaskProgress(steps, false, DAY)).toEqual({ done: 1, total: 3 });
  });
  it('words the offer for the day shown', () => {
    expect(STEP_COPY.finishOffer('Stretch', true)).toBe('Last step done. Tick Stretch for today?');
    expect(STEP_COPY.finishOffer('Stretch', false)).toBe('Last step done. Tick Stretch for that day?');
  });
});

describe('ticking a step', () => {
  it('writes the day into the step’s own completedDates, and never its status', () => {
    store().toggleTaskStatus('s-1', undefined, at(DAY));
    expect(find('s-1')!.completedDates).toEqual([DAY]);
    expect(find('s-1')!.status).toBe('pending');
    expect(db.setItemCompletion).toHaveBeenCalledWith('s-1', 'task', DAY, true);
    expect(db.updateItem).not.toHaveBeenCalledWith('s-1', expect.anything(), expect.objectContaining({ status: 'completed' }), expect.anything());
    // The habit is never ticked by its steps.
    expect(find('habit-1')!.completedDates).toEqual([]);
  });

  it('unticks only that day, and the next day starts open', () => {
    store().toggleTaskStatus('s-1', undefined, at(DAY));
    store().toggleTaskStatus('s-1', undefined, at('2026-12-10'));
    store().toggleTaskStatus('s-1', undefined, at(DAY));
    expect(find('s-1')!.completedDates).toEqual(['2026-12-10']);
    expect(db.setItemCompletion).toHaveBeenLastCalledWith('s-1', 'task', DAY, false);
  });

  it('leaves a task’s subtask ticking once, by status', () => {
    store().toggleTaskStatus('t-1');
    expect(find('t-1')!.status).toBe('completed');
    expect(find('t-1')!.completedDates).toEqual([]);
  });

  it('is undone like any per-day tick', () => {
    store().toggleTaskStatus('s-1', undefined, at(DAY));
    store().undo();
    expect(find('s-1')!.completedDates).toEqual([]);
  });
});

describe('deleting a habit', () => {
  it('takes its steps with it, and undo brings them all back', () => {
    store().deleteHabit('habit-1');
    expect(find('habit-1')).toBeUndefined();
    expect(find('s-1')).toBeUndefined();
    expect(find('s-2')).toBeUndefined();
    expect(vi.mocked(db.deleteItem).mock.calls.map((c) => c[0])).toEqual(['habit-1', 's-1', 's-2']);
    store().undo();
    expect(['habit-1', 's-1', 's-2'].every((id) => find(id))).toBe(true);
  });

  it('in a bulk delete too', () => {
    store().deleteItems(['habit-1']);
    expect(find('s-1')).toBeUndefined();
    expect(find('task-1')).toBeDefined();
  });
});

describe('switching type', () => {
  const ctx = () => ({ items: store().items, milestoneIds: new Set<string>() });
  it('refuses a task with subtasks → habit, and a habit with steps → task', () => {
    expect(conversionBlock(find('task-1')!, 'habit', ctx())).toBe('It has subtasks');
    expect(conversionBlock(find('habit-1')!, 'task', ctx())).toBe('It has steps');
  });
  it('never makes a step a habit', () => {
    expect(conversionBlock(find('s-1')!, 'habit', ctx())).toBe('It’s a subtask');
  });
  it('lets a habit with no steps become a task', () => {
    store().deleteTask('s-1');
    store().deleteTask('s-2');
    expect(conversionBlock(find('habit-1')!, 'task', ctx())).toBeNull();
  });
});
