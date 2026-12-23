import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@/lib/planner-types';

/**
 * What lib/unsaved.ts keeps on the disk, over a real (fake) IndexedDB. A fresh
 * module over the same database is a reload; two at once are two tabs.
 */
type Mod = typeof import('@/lib/unsaved');
const OFFLINE = { message: 'TypeError: Failed to fetch', code: '' };
const offline = () => Promise.reject(OFFLINE);
const U = 'user-a';
const row = (id: string, title = id): Item =>
  ({ id, type: 'task', title, status: 'pending', order: 0, completedDates: [], skippedDates: [] }) as unknown as Item;

let sent: string[];
let held: Set<string>;

/** A page: its own module, and its own hold on the locks it takes. */
async function openPage(): Promise<Mod & { close: () => void }> {
  vi.resetModules();
  const mod = await import('@/lib/unsaved');
  const mine: string[] = [];
  let closed = false;
  vi.stubGlobal('navigator', {
    locks: {
      request: async (name: string, a: unknown, b?: () => Promise<unknown>) => {
        const run = (b ?? a) as () => Promise<unknown>;
        const { signal } = (b ? a : {}) as { signal?: AbortSignal };
        while (held.has(name)) {
          if (signal?.aborted) throw new Error('aborted');
          await new Promise((r) => setTimeout(r, 10));
        }
        held.add(name);
        mine.push(name);
        return run().finally(() => held.delete(name));
      },
    },
  });
  const say = async (line: string) => {
    if (closed) throw OFFLINE;
    sent.push(line);
  };
  mod.configureUnsaved({
    writers: {
      create: (_u, r) => say(`create ${r.title}`),
      update: (id, _t, f) => say(`update ${id} ${JSON.stringify(f)}`),
      complete: (id, _t, d, on) => say(`complete ${id} ${d} ${on}`),
      skip: (id) => say(`skip ${id}`),
      remove: (id) => say(`remove ${id}`),
      restore: (id) => say(`restore ${id}`),
      retype: (id) => say(`retype ${id}`),
    },
    userId: () => U,
    ready: () => true,
    sessionUserId: async () => U,
    itemOf: () => undefined,
  });
  return {
    ...mod,
    close: () => {
      closed = true;
      mod.clearUnsaved();
      mine.forEach((n) => held.delete(n));
    },
  };
}
const fields = (f: Record<string, unknown>) => ({ kind: 'fields' as const, type: 'task', fields: f });
const written = async (page: Mod) => {
  await Promise.resolve();
  await Promise.resolve();
  await page.unsavedWritten();
};

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  sent = [];
  held = new Set();
});
afterEach(() => vi.unstubAllGlobals());

describe('what is waiting, on the disk', () => {
  it('comes back after a reload, is laid over fresh rows, and is sent once', async () => {
    const first = await openPage();
    void first.sendChange('a', fields({ title: 'typed', notes: undefined }), offline);
    void first.sendChange('n', { kind: 'create', row: row('n', 'New') }, offline);
    await written(first);
    expect(first.useUnsaved.getState().onDisk).toBe(true);
    first.close();

    const second = await openPage();
    await second.adoptUnsaved(U);
    expect(second.withUnsaved(U, [row('a')]).map((i) => i.title)).toEqual(['typed', 'New']);
    await second.sendUnsaved();
    expect(sent).toEqual(['update a {"title":"typed"}', 'create New'].map((l) => (l.startsWith('update') ? expect.stringContaining('typed') : l)));
    await written(second);
    second.close();

    const third = await openPage();
    await third.adoptUnsaved(U);
    expect(third.unsavedIds().size).toBe(0);
  });

  it('is left to the tab that is keeping it while that tab is open', async () => {
    const first = await openPage();
    void first.sendChange('a', fields({ title: 'typed' }), offline);
    await written(first);
    const second = await openPage();
    await second.adoptUnsaved(U);
    expect(second.unsavedIds().size).toBe(0);
    first.close();
    await second.adoptUnsaved(U);
    expect([...second.unsavedIds()]).toEqual(['a']);
  });

  it('merges two closed tabs, the later one on top', async () => {
    const first = await openPage();
    void first.sendChange('a', fields({ title: 'one', duration: 5 }), offline);
    await written(first);
    await new Promise((r) => setTimeout(r, 5));
    const second = await openPage();
    void second.sendChange('a', fields({ title: 'two' }), offline);
    await written(second);
    first.close();
    second.close();
    const third = await openPage();
    await third.adoptUnsaved(U);
    await third.sendUnsaved();
    expect(sent).toEqual(['update a {"title":"two","duration":5}']);
  });

  it('is only ever shown to its own account, and a discard drops it', async () => {
    const first = await openPage();
    void first.sendChange('a', fields({ title: 'typed' }), offline);
    await written(first);
    first.close();
    const second = await openPage();
    await second.adoptUnsaved('user-b');
    expect(second.unsavedIds().size).toBe(0);
    await second.discardUnsaved(U);
    await second.adoptUnsaved(U);
    expect(second.unsavedIds().size).toBe(0);
  });

  it('thrown away while its first try is out, it is not kept when that fails', async () => {
    const page = await openPage();
    let fail!: (err: unknown) => void;
    const slow = page.sendChange('a', fields({ title: 'typed' }), () => new Promise<void>((_, r) => (fail = r)));
    await page.discardUnsaved(U);
    fail({ message: 'JWT expired', code: 'PGRST301' });
    await slow;
    await written(page);
    expect(page.unsavedIds().size).toBe(0);
    const next = await openPage();
    await next.adoptUnsaved(U);
    expect(next.unsavedIds().size).toBe(0);
  });

  it('holds a write still without an answer, for a tab closed before one comes', async () => {
    const first = await openPage();
    let answer!: () => void;
    const slow = first.sendChange('a', fields({ title: 'typed' }), () => new Promise<void>((r) => (answer = r)));
    await new Promise((r) => setTimeout(r, first.UNANSWERED_MS + 50));
    await written(first);
    expect(first.unsavedIds().size).toBe(0);
    const { takeUnsaved } = await import('@/lib/unsaved-disk');
    expect((await takeUnsaved(U)).entries.map((e) => e.fields)).toEqual([]);
    held.clear();
    vi.resetModules();
    const other = await import('@/lib/unsaved-disk');
    expect((await other.takeUnsaved(U)).entries.map((e) => e.fields)).toEqual([{ title: 'typed' }]);
    answer();
    await slow;
    await written(first);
    expect((await other.takeUnsaved(U)).entries).toEqual([]);
  });

  it('takes a newer value out of the note of a slower write', async () => {
    const first = await openPage();
    void first.sendChange('a', fields({ title: 'one', duration: 5 }), () => new Promise<void>(() => {}));
    await new Promise((r) => setTimeout(r, first.UNANSWERED_MS + 50));
    await first.sendChange('a', fields({ title: 'two' }), async () => {});
    await written(first);
    first.close();
    const second = await openPage();
    await second.adoptUnsaved(U);
    expect(second.withUnsaved(U, [row('a', 'two')])[0]).toMatchObject({ title: 'two', duration: 5 });
  });

  it('puts an edit made during a stalled insert on its note', async () => {
    const first = await openPage();
    void first.sendChange('n', { kind: 'create', row: row('n', 'New') }, () => new Promise<void>(() => {}));
    await first.sendChange('n', fields({ title: 'early' }), async () => {});
    await new Promise((r) => setTimeout(r, first.UNANSWERED_MS + 50));
    await first.sendChange('n', fields({ title: 'edited' }), async () => {});
    await written(first);
    first.close();
    const second = await openPage();
    await second.adoptUnsaved(U);
    expect(second.withUnsaved(U, []).map((i) => i.title)).toEqual(['edited']);
  });

  it('is taken over by one of two pages opening together', async () => {
    const first = await openPage();
    void first.sendChange('a', fields({ title: 'typed' }), offline);
    await written(first);
    first.close();
    const [b, c] = [await openPage(), await openPage()];
    await Promise.all([b.adoptUnsaved(U), c.adoptUnsaved(U)]);
    expect(b.unsavedIds().size + c.unsavedIds().size).toBe(1);
  });

  it('does not take an old value up over one this page wrote since', async () => {
    const first = await openPage();
    void first.sendChange('a', fields({ title: 'one', duration: 5 }), offline);
    await written(first);
    await new Promise((r) => setTimeout(r, 5));
    const second = await openPage();
    await second.sendChange('a', fields({ title: 'two' }), async () => {});
    first.close();
    await second.adoptUnsaved(U);
    await second.sendUnsaved();
    expect(sent).toEqual(['update a {"duration":5}']);
  });

  it('forgets what a sign-out was told to lose, even if the page left first', async () => {
    const first = await openPage();
    void first.sendChange('a', fields({ title: 'typed' }), offline);
    await written(first);
    const disk = await import('@/lib/unsaved-disk');
    expect([...(await disk.unsavedOnDisk(U))]).toEqual(['a']);
    await disk.markDiscard(U, true);
    first.close();
    const second = await openPage();
    await second.adoptUnsaved(U);
    expect(second.unsavedIds().size).toBe(0);
  });

  it('says so when the device will not keep it', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('denied'); } });
    const page = await openPage();
    void page.sendChange('a', fields({ title: 'typed' }), offline);
    await written(page);
    expect(page.useUnsaved.getState().onDisk).toBe(false);
    expect(page.unsavedIds().size).toBe(1);
  });
});
