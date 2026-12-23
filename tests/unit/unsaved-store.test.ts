import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The store's item doors over lib/unsaved.ts: a planner that stops answering
 * keeps every change on screen through a catch-up and a reload of the rows, and
 * sends them when it answers again, a parent before its subtask and a
 * membership after its item.
 */
const down = { value: false };
const OFFLINE = { message: 'TypeError: Failed to fetch', code: '' };
const log: string[] = [];
const server: { items: unknown[]; routines: unknown[] } = { items: [], routines: [] };

vi.mock('@/lib/supabase', () => ({
  createClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: 'user-a' } } } }) } }),
}));
vi.mock('@/lib/db', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/lib/db');
  const mocked: Record<string, unknown> = { ...actual };
  for (const [name, value] of Object.entries(actual)) {
    if (typeof value !== 'function' || name === 'itemDbType') continue;
    mocked[name] = vi.fn(async (...args: unknown[]) => {
      if (name.startsWith('fetch')) return [];
      if (down.value) throw OFFLINE;
      const row = args.find((a) => typeof a === 'object' && a !== null && 'title' in a) as { title: string } | undefined;
      log.push(row ? `${name} ${row.title}` : name);
    });
  }
  mocked.loadPlannerData = vi.fn(async () =>
    structuredClone({ projects: [], itemTypes: [], seasons: [], goals: [], ...server })
  );
  return mocked;
});
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/planner-snapshot', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/planner-snapshot')),
  readPlannerSnapshot: vi.fn(async () => null),
  markPreviewPending: vi.fn(),
}));

import { catchUpPlanner, usePlannerStore } from '@/lib/planner-store';
import { clearUnsaved, sendUnsaved, unsavedIds } from '@/lib/unsaved';
import type { Task } from '@/lib/planner-types';

const A = 'user-a';
const store = () => usePlannerStore.getState();
const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
const row = (id: string, title: string): Task =>
  ({ id, type: 'task', title, status: 'pending', order: 0, completedDates: [], skippedDates: [], isScheduled: false }) as unknown as Task;

beforeEach(async () => {
  down.value = false;
  clearUnsaved();
  store().clearStore();
  server.items = [row('t1', 'One'), row('t2', 'Two')];
  server.routines = [];
  store().identifyUser(A);
  await store().initializeStore(A);
  log.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  clearUnsaved();
  vi.restoreAllMocks();
});

const titleOf = (id: string) => store().items.find((i) => i.id === id)?.title;

describe('the planner while the server is silent', () => {
  it('keeps a rename through a catch-up, then sends it once', async () => {
    down.value = true;
    store().updateTask('t1', { title: 'Renamed' });
    await flush();
    expect([...unsavedIds()]).toEqual(['t1']);
    server.items = [row('t1', 'Theirs'), row('t2', 'Two')];
    await catchUpPlanner();
    expect(titleOf('t1')).toBe('Renamed');
    down.value = false;
    await sendUnsaved();
    expect(log.filter((l) => l.startsWith('updateItem'))).toEqual(['updateItem Renamed']);
    expect(unsavedIds().size).toBe(0);
  });

  it('keeps edits, deletes and new items through a fresh load', async () => {
    down.value = true;
    store().updateTask('t1', { title: 'Renamed' });
    store().deleteTask('t2');
    store().addTask({ title: 'New' } as Parameters<ReturnType<typeof store>['addTask']>[0]);
    await flush();
    store().clearStore();
    store().identifyUser(A);
    await store().initializeStore(A);
    expect(store().items.map((i) => i.title).sort()).toEqual(['New', 'Renamed']);
    down.value = false;
    await sendUnsaved();
    expect(log).toEqual(expect.arrayContaining(['updateItem Renamed', 'deleteItem', 'createItem New']));
    expect(unsavedIds().size).toBe(0);
  });

  it('keeps a subtask added under a parent that is itself waiting, and sends the parent first', async () => {
    down.value = true;
    store().addTask({ title: 'Parent' } as Parameters<ReturnType<typeof store>['addTask']>[0]);
    const parent = store().items.find((i) => i.title === 'Parent')!;
    // In the same tick: the parent's insert is still on its way.
    store().addTask({ title: 'Child', parentItemId: parent.id } as Parameters<ReturnType<typeof store>['addTask']>[0]);
    await flush();
    expect(unsavedIds().size).toBe(2);
    const child = store().items.find((i) => i.title === 'Child')!;
    store().updateTask(child.id, { title: 'Child, renamed' });
    await flush();
    down.value = false;
    await sendUnsaved();
    expect(log.filter((l) => /^(create|update)Item/.test(l))).toEqual(['createItem Parent', 'createItem Child, renamed']);
  });

  it('undoing an unsent rename sends the name it went back to', async () => {
    down.value = true;
    store().updateTask('t1', { title: 'Renamed' });
    await flush();
    store().undo();
    await flush();
    expect(titleOf('t1')).toBe('One');
    down.value = false;
    await sendUnsaved();
    expect(log.filter((l) => l.startsWith('updateItem')).every((l) => !l.includes('Renamed'))).toBe(true);
    expect(unsavedIds().size).toBe(0);
  });

  const add = (title: string, more = {}, memberships?: { routineIds: string[] }) => {
    store().addTask({ title, ...more } as Parameters<ReturnType<typeof store>['addTask']>[0], memberships);
    return store().items.find((i) => i.title === title)!.id;
  };
  const back = async () => {
    down.value = false;
    await sendUnsaved();
    await flush();
    await sendUnsaved();
  };

  it('an added item deleted and brought back by undo is saved', async () => {
    down.value = true;
    const id = add('New');
    await flush();
    store().deleteTask(id);
    await flush();
    store().undo();
    await flush();
    await back();
    expect(log).toContain('createItem New');
    expect(log).not.toContain('deleteItem');
    expect(titleOf(id)).toBe('New');
  });

  it('an undone rename does not pass the newer one', async () => {
    down.value = true;
    const id = add('A');
    await flush();
    store().updateTask(id, { title: 'B' });
    store().undo();
    store().updateTask(id, { title: 'C' });
    await flush();
    await back();
    expect(log.filter((l) => /Item /.test(l))).toEqual(['createItem C']);
  });

  it('an undone add stays gone through a load', async () => {
    down.value = true;
    add('New');
    await flush();
    store().undo();
    await flush();
    store().clearStore();
    store().identifyUser(A);
    await store().initializeStore(A);
    expect(store().items.map((i) => i.title)).toEqual(['One', 'Two']);
  });

  it('lets go of an item deleted elsewhere once its own change is sent', async () => {
    down.value = true;
    store().updateTask('t1', { title: 'Mine' });
    await flush();
    server.items = [row('t2', 'Two')];
    await catchUpPlanner();
    expect(titleOf('t1')).toBe('Mine');
    await back();
    await catchUpPlanner();
    expect(titleOf('t1')).toBeUndefined();
  });
});
