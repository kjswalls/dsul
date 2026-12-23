/**
 * unsaved-disk: where lib/unsaved.ts keeps what is waiting, so a reload, a
 * closed tab or a restart does not lose it (memory/plans/offline.md, step 1b).
 *
 * Its own IndexedDB database, apart from the planner's cached copy
 * (lib/planner-snapshot.ts), which is thrown away whenever it is in doubt. This
 * is never thrown away: it holds the only copy of something a person did.
 *
 * ONE SENDER A RECORD. A record names the tab that is keeping it. That tab holds
 * a Web Lock while it lives, so another tab, or the same one after a reload,
 * takes a record over only once its tab is gone. Where there are no Web Locks
 * every record is taken: two tabs then send the same thing, and each says where
 * the item was left, so the second changes nothing.
 *
 * Nothing here rejects. A write says whether it is on the disk.
 */
import type { UnsavedEntry } from './unsaved';
import type { ContainerEntry } from './unsaved-containers';

type Kept = UnsavedEntry | ContainerEntry;

const DB = 'dsul-unsaved';
const STORE = 'changes';
const OPEN_TIMEOUT_MS = 3_000;
/** How long a reload waits for the page it replaces to let go of its lock. */
const TAKEOVER_MS = 400;

interface UnsavedRecord {
  tab: string;
  /** Which server these belong to: a local database and the real one share an origin on a dev machine. */
  server: string;
  entry: Kept;
}

const SERVER = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';

let tab: string | null = null;
const lockName = (name: string) => `dsul-unsaved:${name}`;

const locks = (): LockManager | null =>
  typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null;

/** This tab's name, and its lock, held from the first record until the page is gone. */
function thisTab(): string {
  if (tab) return tab;
  tab = crypto.randomUUID();
  locks()
    ?.request(lockName(tab), () => new Promise<void>(() => {}))
    .catch(() => {});
  return tab;
}

/**
 * Take a tab's lock, if that tab is gone, waiting briefly for one on its way
 * out. Held until `release`, so two pages opening together cannot both take the
 * same records over. Null when the tab is still there.
 */
function takeLock(name: string): Promise<(() => void) | null> {
  const manager = locks();
  if (!manager) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TAKEOVER_MS);
    manager
      .request(
        lockName(name),
        { signal: stop.signal },
        () =>
          new Promise<void>((release) => {
            clearTimeout(timer);
            resolve(release);
          }),
      )
      .catch(() => resolve(null))
      .finally(() => clearTimeout(timer));
  });
}

export function diskPresent(): boolean {
  try {
    return typeof window !== 'undefined' && typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (!diskPresent()) return Promise.resolve(null);
  if (opening) return opening;
  const mine = new Promise<IDBDatabase | null>((resolve) => {
    let over = false;
    const done = (db: IDBDatabase | null) => {
      if (over) return db?.close();
      over = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => done(null), OPEN_TIMEOUT_MS);
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => {
        const db = req.result;
        // Closed under us (storage cleared, a newer version): the next write opens it again.
        const drop = () => {
          if (opening === mine) opening = null;
        };
        db.onclose = drop;
        db.onversionchange = () => {
          db.close();
          drop();
        };
        done(db);
      };
      req.onerror = req.onblocked = () => done(null);
    } catch {
      done(null);
    }
  });
  opening = mine;
  void mine.then((db) => {
    if (!db && opening === mine) opening = null;
  });
  return mine;
}

/** Run one transaction. False when any of it failed. */
async function write(work: (store: IDBObjectStore) => void): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = () => resolve(true);
      tx.onabort = tx.onerror = () => resolve(false);
      work(tx.objectStore(STORE));
    } catch {
      resolve(false);
    }
  });
}

const keyOf = (userId: string, slot: string) => `${userId}:${slot}`;
const rangeOf = (userId: string) => IDBKeyRange.bound(`${userId}:`, `${userId}:\uffff`);

/** Put and drop this tab's records for one account, together. True once they are on the disk. */
export function writeUnsaved(
  userId: string,
  changes: ReadonlyMap<string, Kept | null>,
): Promise<boolean> {
  const owner = thisTab();
  return write((store) => {
    for (const [slot, entry] of changes) {
      const key = keyOf(userId, `${owner}:${slot}`);
      if (entry) store.put({ tab: owner, server: SERVER, entry } satisfies UnsavedRecord, key);
      else store.delete(key);
    }
  });
}

const discardKey = (userId: string) => `discard:${userId}`;

type Found = [IDBValidKey, UnsavedRecord];

/** This account's records, whichever tab is keeping them. */
async function readAll(userId: string): Promise<Found[]> {
  const db = await open();
  if (!db) return [];
  const found = await new Promise<{ rows: Found[]; discard: boolean }>((resolve) => {
    const none = { rows: [], discard: false };
    try {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const keys = store.getAllKeys(rangeOf(userId));
      const rows = store.getAll(rangeOf(userId));
      const discard = store.get(discardKey(userId));
      tx.oncomplete = () =>
        resolve({
          rows: keys.result.map((k, i) => [k, rows.result[i] as UnsavedRecord]),
          discard: discard.result !== undefined,
        });
      tx.onabort = tx.onerror = () => resolve(none);
    } catch {
      resolve(none);
    }
  });
  if (found.discard) {
    // The person chose to lose these, and the page left before they were gone.
    await forgetUnsaved(userId);
    return [];
  }
  return found.rows.filter(
    ([, r]) => r?.server === SERVER && typeof r.entry?.id === 'string' && r.entry.userId === userId,
  );
}

/** The items and containers this account has something kept for, in any tab. */
export async function unsavedOnDisk(userId: string): Promise<Set<string>> {
  return new Set((await readAll(userId)).map(([, r]) => r.entry.id));
}

/**
 * This account's records whose tab is gone, oldest first. They stay on the disk
 * under the old tab's name, and its lock with this page, until `done` has
 * dropped them, which is false when that failed and can be asked again.
 */
export async function takeUnsaved(
  userId: string,
): Promise<{ entries: Kept[]; done: () => Promise<boolean> }> {
  const others = (rows: Found[]) => rows.filter(([, r]) => r.tab !== tab);
  const names = [...new Set(others(await readAll(userId)).map(([, r]) => r.tab))];
  const held = new Map<string, () => void>();
  await Promise.all(
    names.map(async (name) => {
      const release = await takeLock(name);
      if (release) held.set(name, release);
    }),
  );
  // Read again now that they are held: another page may have taken them meanwhile.
  const taken = held.size > 0 ? others(await readAll(userId)).filter(([, r]) => held.has(r.tab)) : [];
  const release = () => held.forEach((letGo) => letGo());
  if (taken.length === 0) release();
  return {
    entries: taken.map(([, r]) => r.entry).sort((a, b) => a.since - b.since),
    done: async () => {
      if (taken.length === 0) return true;
      const dropped = await write((store) => {
        for (const [key] of taken) store.delete(key);
      });
      if (dropped) release();
      return dropped;
    },
  };
}

/**
 * Say that what an account has here is to be dropped, before the sign-out that
 * may take the page away first. `false` takes it back.
 */
export function markDiscard(userId: string, on: boolean): Promise<boolean> {
  return write((store) => {
    if (on) store.put(true, discardKey(userId));
    else store.delete(discardKey(userId));
  });
}

/** Drop everything kept for an account, whichever tab is keeping it. */
export function forgetUnsaved(userId: string): Promise<boolean> {
  return write((store) => {
    store.delete(rangeOf(userId));
    store.delete(discardKey(userId));
  });
}
