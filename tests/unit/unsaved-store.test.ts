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
/** Trashed rows, and when every row last changed. */
const bin: { id: string }[] = [];
const changedAt = { value: null as number | null };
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
  mocked.fetchItemsAnyState = vi.fn(async (_user: string, ids: string[]) => {
    if (down.value) throw OFFLINE;
    return [
      ...(server.items as { id: string }[]).map((item) => ({ item, deleted: false })),
      ...bin.map((item) => ({ item, deleted: true })),
    ]
      .filter((r) => ids.includes(r.item.id))
      .map((r) => ({ ...structuredClone(r), updatedAt: changedAt.value }));
  });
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
import { clearUnsaved, sendUnsaved, setItemsInHand, unsavedIds } from '@/lib/unsaved';
import { clearPreviewIntents, usePreviewIntents } from '@/lib/preview-intents';
import { createItem, updateItem } from '@/lib/db';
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
  bin.length = 0;
  changedAt.value = null;
  setItemsInHand(() => new Set());
  clearPreviewIntents();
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
    // Theirs was made first, so ours goes over it.
    changedAt.value = 0;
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

describe('what another device changed meanwhile', () => {
  const skipped = () => usePreviewIntents.getState().lastReplay?.skipped ?? [];
  const offline = async (change: () => void) => {
    down.value = true;
    change();
    await flush();
  };
  const back = async () => {
    down.value = false;
    await sendUnsaved();
    await flush();
  };

  it('stands, is shown, and gives way to "Use mine"', async () => {
    await offline(() => store().updateTask('t1', { title: 'Mine' }));
    server.items = [row('t1', 'Theirs'), row('t2', 'Two')];
    await back();
    expect(titleOf('t1')).toBe('Theirs');
    expect(log).toEqual([]);
    expect(unsavedIds().size).toBe(0);
    expect(skipped()).toMatchObject([{ itemId: 't1', reason: 'changed', what: 'rename' }]);
    skipped()[0].useMine!();
    await flush();
    expect(titleOf('t1')).toBe('Mine');
    expect(log).toEqual(['updateItem Mine']);
  });

  it('takes the rest of their row along with what is sent of ours', async () => {
    await offline(() => store().updateTask('t1', { title: 'Mine' }));
    server.items = [{ ...row('t1', 'One'), priority: 'high' }, row('t2', 'Two')];
    await back();
    expect(store().items.find((i) => i.id === 't1')).toMatchObject({ title: 'Mine', priority: 'high' });
    expect(log).toEqual(['updateItem Mine']);
    expect(skipped()).toEqual([]);
  });

  it('an earlier change of ours that was saved is not theirs', async () => {
    store().updateTask('t1', { title: 'First' });
    await flush();
    server.items = [row('t1', 'First'), row('t2', 'Two')];
    await offline(() => store().updateTask('t1', { title: 'Second' }));
    await back();
    expect(titleOf('t1')).toBe('Second');
    expect(skipped()).toEqual([]);
  });

  it('a value put back by the other device after ours was saved is theirs', async () => {
    store().updateTask('t1', { title: 'Mine' });
    await flush();
    await catchUpPlanner();
    expect(titleOf('t1')).toBe('One');
  });

  it('a deleted item stays deleted, and undo does not bring it back', async () => {
    await offline(() => store().updateTask('t1', { title: 'Mine' }));
    bin.push(row('t1', 'One'));
    server.items = [row('t2', 'Two')];
    await back();
    expect(titleOf('t1')).toBeUndefined();
    expect(skipped()).toMatchObject([{ itemId: 't1', title: 'Mine', reason: 'gone' }]);
    expect(log).toEqual([]);
    store().undo();
    expect(titleOf('t1')).toBeUndefined();
  });

  it('waits while the item is open here, and settles once it is closed', async () => {
    await offline(() => store().updateTask('t1', { title: 'Mine' }));
    server.items = [row('t1', 'Theirs'), row('t2', 'Two')];
    setItemsInHand(() => new Set(['t1']));
    await back();
    expect(titleOf('t1')).toBe('Mine');
    expect([...unsavedIds()]).toEqual(['t1']);
    setItemsInHand(() => new Set());
    await sendUnsaved();
    expect(titleOf('t1')).toBe('Theirs');
  });

  it('stands on the server read of a load too', async () => {
    await offline(() => store().updateTask('t1', { title: 'Mine' }));
    server.items = [row('t1', 'Theirs'), row('t2', 'Two')];
    store().clearStore();
    store().identifyUser(A);
    await store().initializeStore(A);
    expect(titleOf('t1')).toBe('Mine');
    await back();
    expect(titleOf('t1')).toBe('Theirs');
  });

  it('a write taken while a catch-up is reading is not mistaken for theirs', async () => {
    const caught = catchUpPlanner();
    store().updateTask('t1', { title: 'Mine' });
    await caught;
    await flush();
    server.items = [row('t1', 'Mine'), row('t2', 'Two')];
    await catchUpPlanner();
    expect(titleOf('t1')).toBe('Mine');
  });

  it('undo after giving way does not write what was there before either', async () => {
    await offline(() => store().updateTask('t1', { title: 'Mine' }));
    server.items = [row('t1', 'Theirs'), row('t2', 'Two')];
    await back();
    store().undo();
    await flush();
    expect(titleOf('t1')).toBe('Theirs');
    expect(log).toEqual([]);
  });

  it('a new step under a task deleted elsewhere is kept as a task of its own', async () => {
    await offline(() => store().addTask({ title: 'Step', parentItemId: 't1' } as Parameters<ReturnType<typeof store>['addTask']>[0]));
    bin.push(row('t1', 'One'));
    server.items = [row('t2', 'Two')];
    await back();
    const sent = vi.mocked(createItem).mock.calls.at(-1)![1] as Task;
    expect(sent).toMatchObject({ title: 'Step', parentItemId: undefined });
    expect(store().items.find((i) => i.title === 'Step')).toMatchObject({ parentItemId: undefined });
  });

  it('a catch-up under way while theirs is taken in does not lose track of it', async () => {
    await offline(() => store().updateTask('t1', { title: 'Mine' }));
    down.value = false;
    const caught = catchUpPlanner();
    server.items = [row('t1', 'Theirs'), row('t2', 'Two')];
    await Promise.all([sendUnsaved(), caught]);
    expect(titleOf('t1')).toBe('Theirs');
    // An ordinary edit still on its way is not put back by the next one.
    vi.mocked(updateItem).mockImplementationOnce(() => new Promise(() => {}));
    store().updateTask('t1', { title: 'Newer' });
    await catchUpPlanner();
    expect(titleOf('t1')).toBe('Newer');
  });

  describe('a habit', () => {
    const D = '2026-12-20';
    const habit = (done: string[], streak: number) => ({
      id: 'h', type: 'habit', title: 'Walk', status: 'pending', completedDates: done, skippedDates: [], streak,
      dailyCounts: {}, repeatFrequency: 'daily', order: 0,
    });
    const now = () => store().items.find((i) => i.id === 'h') as unknown as { completedDates: string[]; streak: number };
    const tick = (on: boolean) => store().toggleHabitStatus('h', on ? 'done' : 'pending', undefined, new Date(`${D}T12:00:00`));
    beforeEach(async () => {
      server.items = [habit(['2026-12-19'], 5)];
      store().clearStore();
      store().identifyUser(A);
      await store().initializeStore(A);
    });

    it('ticked with no connection keeps its streak, and an undo takes one off', async () => {
      await offline(() => tick(true));
      await back();
      expect(now().streak).toBe(6);
      server.items = [habit(['2026-12-19', D], 6)];
      await catchUpPlanner();
      store().undo();
      await flush();
      expect(now()).toMatchObject({ completedDates: ['2026-12-19'], streak: 5 });
      expect(vi.mocked(updateItem).mock.calls.at(-1)![2]).toMatchObject({ streak: 5 });
    });

    it('ticked, undone and ticked again sends the streak it shows', async () => {
      await offline(() => {
        tick(true);
        store().undo();
        tick(true);
      });
      expect(now().streak).toBe(6);
      await back();
      expect(now().streak).toBe(6);
      const streaks = vi.mocked(updateItem).mock.calls.map((c) => (c[2] as { streak?: number }).streak);
      expect(streaks.at(-1)).toBe(6);
    });

    it('undoing a tick leaves the other device’s tick of another day', async () => {
      await offline(() => tick(true));
      server.items = [habit(['2026-12-18', '2026-12-19'], 6)];
      await back();
      expect(now()).toMatchObject({ completedDates: ['2026-12-18', '2026-12-19', D], streak: 7 });
      store().undo();
      expect(now()).toMatchObject({ completedDates: expect.not.arrayContaining([D]), streak: 6 });
      expect(now().completedDates).toContain('2026-12-18');
    });
  });
});
