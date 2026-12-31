import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A new subtask lands last in its parent's list, however few top-level tasks
 * there are: its order follows its siblings', not the tasks projection, which
 * leaves subtasks out (lib/subtasks.ts `nextSubtaskOrder`).
 */
vi.mock('@/lib/db', async (original) => {
  const real = await original<Record<string, unknown>>();
  return Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn(async () => []) : v]));
});
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));

import { projectItems, usePlannerStore } from '@/lib/planner-store';
import { sortSubtasks } from '@/lib/subtasks';
import type { Item, TaskItem } from '@/lib/planner-types';

const row = (id: string, order: number, parentItemId?: string) =>
  ({ type: 'task', id, title: id, status: 'pending', isScheduled: false, order, parentItemId }) as Item;
const listed = () =>
  sortSubtasks(usePlannerStore.getState().items.filter((i): i is TaskItem => (i as TaskItem).parentItemId === 'gifts')).map((i) => i.title);

beforeEach(() => {
  usePlannerStore.setState({
    userId: null,
    isLoading: false,
    userTimezone: 'UTC',
    ...projectItems([row('gifts', 1), row('mum', 1, 'gifts'), row('dad', 4, 'gifts'), row('jo', 5, 'gifts')]),
  });
});

describe('where a new subtask lands', () => {
  it('goes last, one at a time or several at once', () => {
    const store = usePlannerStore.getState();
    store.addTask({ title: 'one', parentItemId: 'gifts' });
    store.addTasksBulk('task', [
      { title: 'two', parentItemId: 'gifts' },
      { title: 'three', parentItemId: 'gifts' },
    ]);
    expect(listed()).toEqual(['mum', 'dad', 'jo', 'one', 'two', 'three']);
  });

  it('goes last when the AI adds it', () => {
    usePlannerStore.getState().applyProposal({
      id: 'p1',
      summary: '',
      operations: [{ kind: 'create', itemType: 'task', title: 'two', parentItemId: 'gifts' }],
    } as never);
    expect(listed().at(-1)).toBe('two');
  });

  it('goes last when it is filed again after a failed load', () => {
    usePlannerStore.getState().refileItems([[row('late', 0, 'gifts')]]);
    expect(listed().at(-1)).toBe('late');
  });

  it('leaves a new top-level task’s order alone', () => {
    usePlannerStore.getState().addTask({ title: 'next' });
    expect(usePlannerStore.getState().tasks.find((t) => t.title === 'next')?.order).toBe(2);
  });
});
