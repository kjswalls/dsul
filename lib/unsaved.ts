/**
 * unsaved: the item changes the server has not confirmed yet, kept until it
 * does (memory/plans/offline.md, step 1).
 *
 * Planner-store changes the screen first and writes after. A write that failed
 * used to be logged and forgotten: the change stayed on screen, nothing sent it
 * again, and a reload lost it. Every item write now passes through here
 * (planner-store's item doors), and one that got no answer is kept and sent
 * again.
 *
 * A REGISTER, NOT A JOURNAL. An entry says where the person left an item
 * (these fields read so, this day is ticked, it is deleted), never the steps
 * that led there. A second change to one field replaces the first, so there is
 * no backlog to replay in order, and nothing older than what is on screen is
 * ever sent.
 *
 * THE ORDINARY WRITE IS UNTOUCHED: with nothing waiting for its item, a write
 * leaves at once, in the caller's own tick, with the caller's own arguments.
 * Only when it fails for want of an answer (isTransientDbError) does its change
 * become an entry. From then until it is delivered, every write to that item
 * joins the entry instead of racing it.
 *
 * A write the database REFUSED (a constraint, a policy) is not kept: it rejects
 * to its caller as it always has.
 *
 * The promise a door returns settles when its change is delivered or refused,
 * so what is chained behind a create (its memberships) still runs after it.
 *
 * What is waiting is also on the disk, by account (lib/unsaved-disk.ts), and is
 * taken up again by the next load (`adoptUnsaved`).
 *
 * Nothing here imports planner-store or db: planner-store configures it.
 */
import { create } from 'zustand';
import type { Item } from './planner-types';
import { isTransientDbError } from './db-errors';
import { diskPresent, forgetUnsaved, takeUnsaved, writeUnsaved } from './unsaved-disk';

export type OutboxMode = 'on' | 'off';

/**
 * The kill switch: `off` sends every write once and forgets it, as before. A
 * literal process.env reference, so Next inlines it into the client bundle.
 */
export const OUTBOX_MODE: OutboxMode =
  process.env.NEXT_PUBLIC_OUTBOX?.trim().toLowerCase() === 'off' ? 'off' : 'on';

/** Waits between passes that did not get through; the last one repeats. */
export const RETRY_DELAYS_MS = [3_000, 6_000, 12_000, 30_000, 60_000] as const;

/**
 * A request that failed after this long had probably reached the server, which
 * may still be working on it: a stalled write can commit after the browser has
 * given up. Its item then waits out SETTLE_MS from the send before anything
 * newer is sent, so the old write cannot land on top of it.
 */
export const REACHED_SERVER_MS = 2_000;
/** A write this long without an answer goes on the disk too, in case the tab closes before one comes. */
export const UNANSWERED_MS = 1_000;
/** Longer than PostgREST's pool wait plus the database's statement timeout. */
export const SETTLE_MS = 20_000;

/**
 * Whether a failed write is kept and sent again. Beside the transient failures:
 * a session the server would not take (PGRST301 to 303, renewed by the next
 * try), and a body that is no database error at all (a gateway's JSON, which
 * carries a message and no code). An Error thrown by our own code is neither.
 */
function isUnanswered(err: unknown): boolean {
  if (isTransientDbError(err)) return true;
  if (typeof err !== 'object' || err === null) return false;
  const code = codeOf(err);
  if (code) return /^PGRST30[1-3]$/.test(code);
  return !(err instanceof Error) && 'message' in err;
}

type DateList = 'completed' | 'skipped';

/** One change to one item, as a door was asked to make it. */
export type Change =
  | { kind: 'create'; row: Item; by?: 'ai' }
  | { kind: 'fields'; type: string; fields: Record<string, unknown>; by?: 'ai' }
  | { kind: 'date'; type: string; list: DateList; date: string; on: boolean; adjustStreak: boolean }
  | { kind: 'live'; type: string; live: boolean }
  | { kind: 'type'; from: string; to: string; row: Item };

export interface UnsavedEntry {
  id: string;
  userId: string;
  /** The type the server holds the row under, as far as this tab knows. */
  type: string;
  /** When the oldest change still waiting was made. */
  since: number;
  /** Not to be sent before this (see SETTLE_MS). */
  notBefore: number;
  /** The whole row, when its insert has not been confirmed. */
  create?: { row: Item; by?: 'ai' };
  /** Deleted (false) or brought back (true). */
  live?: boolean;
  /** A type switch. `over` names the fields set before it, which the whole row it carries already says. */
  retype?: { from: string; to: string; row: Item; over: string[] };
  fields: Record<string, unknown>;
  by?: 'ai';
  dates: Record<string, { on: boolean; adjustStreak: boolean }>;
  /** When each part (see `partsOf`) was last set. */
  at: Record<string, number>;
}

/** The db calls a pass makes, each resolving once the server has confirmed it. */
export interface UnsavedWriters {
  create: (userId: string, row: Item, by?: 'ai') => Promise<void>;
  update: (id: string, type: string, fields: Record<string, unknown>, by?: 'ai') => Promise<void>;
  complete: (id: string, type: string, date: string, on: boolean, adjustStreak: boolean) => Promise<void>;
  skip: (id: string, type: string, date: string, on: boolean) => Promise<void>;
  remove: (id: string, type: string) => Promise<void>;
  restore: (id: string, type: string) => Promise<void>;
  retype: (id: string, from: string, row: Item, userId: string) => Promise<void>;
}

interface Config {
  writers: UnsavedWriters;
  /** Who is signed in now; an entry is only ever sent for them. */
  userId: () => string | null;
  /**
   * Whether the planner has landed. Until it has (a load is out, or failed),
   * nothing waiting is sent, since the rows that land would be missing it; and
   * nothing new is kept, since lib/held-captures.ts owns what is added then.
   */
  ready: () => boolean;
  /** Whose session the browser really holds: a write under another matches no row and reads as done. */
  sessionUserId: () => Promise<string | null>;
  /** The item as the store holds it, for an insert's current values. */
  itemOf: (id: string) => Item | undefined;
}

let config: Config | null = null;
export function configureUnsaved(next: Config): void {
  config = next;
}

/** What is waiting, by item id. Insertion order is sending order, so a parent goes before its subtask. */
const entries = new Map<string, UnsavedEntry>();

interface Waiter {
  resolve: () => void;
  reject: (err: unknown) => void;
}
/** Doors whose change is in an entry, told when each part of it is settled. */
const waiters = new Map<string, Map<string, Waiter[]>>();

/**
 * The newest write of each part of each item, by a rising number. A write that
 * fails after a newer one to the same part was made is not kept: the newer one
 * says where the person left it.
 */
const newest = new Map<string, number>();
let clock = 0;

/**
 * Inserts on their way for the first time, and every change made to the item
 * since. Such a change leaves at once, as it always has, but one that overtakes
 * its insert matches no row and reads as saved: if the insert then has to be
 * kept, they are kept with it.
 */
const creating = new Map<string, Change[]>();

interface UnsavedState {
  /** How many items have a change waiting, for the account signed in. */
  waiting: number;
  /** When the oldest of them was made, or null. */
  since: number | null;
  /** How many were waiting when the pass now getting through began, or 0. */
  sending: number;
  /** Whether what is waiting is on this device's disk, and not only in this tab. */
  onDisk: boolean;
}
export const useUnsaved = create<UnsavedState>(() => ({ waiting: 0, since: null, sending: 0, onDisk: true }));

function publish(): void {
  const user = config?.userId() ?? null;
  const mine = [...entries.values()].filter((e) => e.userId === user);
  const since = mine.length > 0 ? Math.min(...mine.map((e) => e.since)) : null;
  const was = useUnsaved.getState();
  if (was.waiting !== mine.length || was.since !== since) useUnsaved.setState({ waiting: mine.length, since });
}

/** The parts of an item one change is about. Two changes to one part replace each other. */
function partsOf(change: Change): string[] {
  switch (change.kind) {
    case 'create':
      return ['create'];
    case 'fields':
      return Object.keys(change.fields).map((k) => `field:${k}`);
    case 'date':
      return [`${change.list}:${change.date}`];
    case 'live':
      return ['live'];
    case 'type':
      return ['type'];
  }
}

const slot = (id: string, part: string) => `${id}|${part}`;

/** Put the parts of `change` named by `parts` on the item's entry, making one if there is none. */
function keep(userId: string, id: string, change: Change, parts: readonly string[], at: number, notBefore = 0): void {
  let entry = entries.get(id);
  if (!entry || entry.userId !== userId) {
    entry = blankEntry(userId, id, change, at);
    entries.set(id, entry);
  }
  putOn(entry, change, parts, at, notBefore);
  touch(entry);
}

function blankEntry(userId: string, id: string, change: Change, at: number): UnsavedEntry {
  const type =
    change.kind === 'create' ? typeOf(change.row) : change.kind === 'type' ? change.from : change.type;
  return { id, userId, type, since: at, notBefore: 0, fields: {}, dates: {}, at: {} };
}

function putOn(entry: UnsavedEntry, change: Change, parts: readonly string[], at: number, notBefore: number): void {
  entry.since = Math.min(entry.since, at);
  entry.notBefore = Math.max(entry.notBefore, notBefore);
  for (const part of parts) entry.at[part] = at;
  switch (change.kind) {
    case 'create':
      entry.create = { row: change.row, by: change.by };
      break;
    case 'fields':
      for (const part of parts) {
        const key = part.slice('field:'.length);
        entry.fields[key] = change.fields[key];
        if (entry.retype) entry.retype.over = entry.retype.over.filter((k) => k !== key);
      }
      entry.by = change.by;
      break;
    case 'date': {
      entry.dates[`${change.list}:${change.date}`] = { on: change.on, adjustStreak: change.adjustStreak };
      // A whole list waiting (an undo) is sent after the days, so it has to say the same.
      const key = change.list === 'completed' ? 'completedDates' : 'skippedDates';
      const whole = entry.fields[key];
      if (Array.isArray(whole)) entry.fields[key] = withDate(whole as string[], change.date, change.on);
      break;
    }
    case 'live':
      entry.live = change.live;
      break;
    case 'type':
      // Two switches waiting are one, from where the server has it to the last.
      entry.retype = {
        from: entry.retype?.from ?? change.from,
        to: change.to,
        row: change.row,
        over: Object.keys(entry.fields).filter((k) => !DATE_LISTS.has(k)),
      };
      break;
  }
}

/** What a type switch does not carry (lib/db.ts changeItemType). */
const DATE_LISTS: ReadonlySet<string> = new Set(['completedDates', 'skippedDates']);

const typeOf = (item: Item): string => (item.type === 'custom' ? item.customType : item.type);

function waitFor(id: string, parts: readonly string[]): Promise<void> {
  if (parts.length === 0) return Promise.resolve();
  let byPart = waiters.get(id);
  if (!byPart) waiters.set(id, (byPart = new Map()));
  const all = parts.map(
    (part) =>
      new Promise<void>((resolve, reject) => {
        const list = byPart.get(part) ?? [];
        list.push({ resolve, reject });
        byPart.set(part, list);
      }),
  );
  return Promise.all(all).then(() => undefined);
}

function settle(id: string, part: string, err?: unknown): void {
  const byPart = waiters.get(id);
  const list = byPart?.get(part);
  if (!byPart || !list) return;
  byPart.delete(part);
  if (byPart.size === 0) waiters.delete(id);
  for (const w of list) {
    if (err === undefined) w.resolve();
    else w.reject(err);
  }
}

/**
 * When each part was last written from this page, delivered or not. A record of
 * an older value, from a tab that is gone, is not taken up over it.
 */
const wrote = new Map<string, number>();

/**
 * A first try that has no answer yet. After UNANSWERED_MS it is written down on
 * the disk as a note for the next load, and dropped with the answer. A later
 * write to the same part takes that part out of the note, or the next load
 * would put the older value back; a change made to an item whose insert is
 * still out goes on the insert's note, since on its own it finds no row.
 */
interface Flight {
  userId: string;
  id: string;
  record: string;
  changes: { change: Change; parts: string[]; at: number }[];
  timer: ReturnType<typeof setTimeout>;
  noted: boolean;
}
const flights = new Map<string, Set<Flight>>();

function takeOff(userId: string, id: string, change: Change, parts: string[], at: number, mark: number): Flight {
  const flight: Flight = {
    userId,
    id,
    record: `${id}~${mark}`,
    changes: [{ change, parts: [...parts], at }],
    timer: setTimeout(() => {
      flight.noted = true;
      noteFlight(flight);
    }, UNANSWERED_MS),
    noted: false,
  };
  const mine = flights.get(id) ?? new Set();
  flights.set(id, mine.add(flight));
  return flight;
}

function noteFlight(flight: Flight): void {
  const said = flight.changes.filter((c) => c.parts.length > 0);
  if (!flight.noted) return;
  if (said.length === 0) return toDisk(flight.userId, flight.record, null);
  const entry = blankEntry(flight.userId, flight.id, said[0].change, said[0].at);
  for (const { change, parts, at } of said) putOn(entry, change, parts, at, at + SETTLE_MS);
  toDisk(flight.userId, flight.record, entry);
}

function joinFlights(id: string, change: Change, parts: string[], at: number): void {
  for (const flight of flights.get(id) ?? []) {
    for (const c of flight.changes) c.parts = c.parts.filter((p) => !parts.includes(p));
    if (flight.changes.some((c) => c.change.kind === 'create' && c.parts.length > 0)) {
      flight.changes.push({ change, parts: [...parts], at });
    }
    noteFlight(flight);
  }
}

function land(flight: Flight): void {
  clearTimeout(flight.timer);
  const mine = flights.get(flight.id);
  mine?.delete(flight);
  if (mine?.size === 0) flights.delete(flight.id);
  if (flight.noted) toDisk(flight.userId, flight.record, null);
}

interface SendOptions {
  /** Items whose own inserts come first (a parent): while one of them waits, so does this. */
  behind?: readonly string[];
  /** Told when the change could not be sent and is being kept. */
  onKept?: () => void;
}

/**
 * Send one change: at once through `write` when nothing is waiting for the
 * item, else by joining its entry. See the header.
 */
export function sendChange(
  id: string,
  change: Change,
  write: () => Promise<void>,
  { behind = [], onKept }: SendOptions = {},
): Promise<void> {
  const userId = config?.userId() ?? null;
  if (OUTBOX_MODE === 'off' || !userId) return write();
  const parts = partsOf(change);
  if (parts.length === 0 || (!config!.ready() && entries.get(id)?.userId !== userId)) return write();
  const at = Date.now();
  const mark = ++clock;
  for (const part of parts) {
    newest.set(slot(id, part), mark);
    wrote.set(slot(id, part), at);
  }
  joinFlights(id, change, parts, at);

  const waiting = entries.get(id);
  if ((waiting && waiting.userId === userId) || behind.some((b) => entries.get(b)?.create)) {
    keep(userId, id, change, parts, at);
    const done = waitFor(id, parts);
    publish();
    schedule();
    onKept?.();
    return done;
  }
  if (change.kind === 'create') creating.set(id, []);
  else creating.get(id)?.push(change);

  const forget = () => {
    if (change.kind === 'create') creating.delete(id);
    for (const part of parts) if (newest.get(slot(id, part)) === mark) newest.delete(slot(id, part));
  };
  const flight = diskPresent() ? takeOff(userId, id, change, parts, at, mark) : null;
  const answered = () => flight && land(flight);
  return write().then(() => {
    answered();
    forget();
  }, (err: unknown) => {
    answered();
    if (!isUnanswered(err)) {
      forget();
      throw err;
    }
    const still = parts.filter((part) => newest.get(slot(id, part)) === mark);
    if (still.length === 0) return;
    keep(userId, id, change, still, at, Date.now() - at >= REACHED_SERVER_MS ? at + SETTLE_MS : 0);
    if (change.kind === 'create') {
      const since = creating.get(id) ?? [];
      creating.delete(id);
      for (const later of since) {
        const about = partsOf(later);
        const again = ++clock;
        for (const part of about) newest.set(slot(id, part), again);
        keep(userId, id, later, about, at);
      }
    }
    const done = waitFor(id, still);
    publish();
    schedule();
    onKept?.();
    return done;
  });
}

/* ── on the disk ─────────────────────────────────────────────────────── */

/** Records to write, by account, gathered over one tick so a burst is one transaction. */
let toWrite = new Map<string, Map<string, UnsavedEntry | null>>();
let writing: Promise<void> = Promise.resolve();
/** Records that should be gone and could not be dropped: asked again with the next write. */
const undropped = new Map<string, Set<string>>();
/** What was taken from tabs that are gone and is not dropped yet: see `adoptUnsaved`. */
let taken: (() => Promise<boolean>)[] = [];

function toDisk(userId: string, record: string, entry: UnsavedEntry | null): void {
  if (!diskPresent()) {
    // Nowhere to keep it but this tab, and the line says so.
    if (entry) setOnDisk(false);
    return;
  }
  if (toWrite.size === 0) {
    writing = writing.then(async () => {
      const batch = toWrite;
      toWrite = new Map();
      for (const [user, records] of batch) {
        for (const record of undropped.get(user) ?? []) if (!records.has(record)) records.set(record, null);
        const kept = await writeUnsaved(user, records);
        const left = [...records].flatMap(([record, entry]) => (entry ? [] : [record]));
        if (kept || left.length === 0) undropped.delete(user);
        else undropped.set(user, new Set(left));
        if (user === config?.userId()) setOnDisk(kept);
      }
    });
  }
  let records = toWrite.get(userId);
  if (!records) toWrite.set(userId, (records = new Map()));
  records.set(record, entry);
}

/** For tests, and for a sign-out that must not race a write. */
export const unsavedWritten = (): Promise<void> => writing;

const setOnDisk = (onDisk: boolean) => {
  if (useUnsaved.getState().onDisk !== onDisk) useUnsaved.setState({ onDisk });
};

/** An entry changed, or is over. */
function touch(entry: UnsavedEntry): void {
  const now = entries.get(entry.id);
  toDisk(entry.userId, entry.id, now === entry ? entry : null);
}

/** Two records of one item, from two tabs: each part as it was last set. */
function mergeEntries(a: UnsavedEntry, b: UnsavedEntry): UnsavedEntry {
  const later = (part: string) => ((b.at[part] ?? -1) >= (a.at[part] ?? -1) ? b : a);
  const out: UnsavedEntry = {
    ...a,
    since: Math.min(a.since, b.since),
    notBefore: Math.max(a.notBefore, b.notBefore),
    create: a.create ?? b.create,
    live: later('live').live,
    fields: {},
    dates: {},
    by: a.by ?? b.by,
    at: {},
  };
  for (const part of new Set([...Object.keys(a.at), ...Object.keys(b.at)])) {
    const from = later(part);
    out.at[part] = from.at[part];
    if (part.startsWith('field:')) {
      const key = part.slice('field:'.length);
      out.fields[key] = from.fields[key];
    } else if (part in from.dates) out.dates[part] = from.dates[part];
  }
  const switched = later('type');
  const other = switched === a ? b : a;
  if (switched.retype) {
    const when = out.at.type;
    out.retype = {
      ...switched.retype,
      // From where the server has it: the first of the two.
      from: other.retype?.from ?? switched.retype.from,
      over: Object.keys(out.fields).filter((k) => !DATE_LISTS.has(k) && out.at[`field:${k}`] <= when),
    };
  } else delete out.retype;
  return out;
}

/**
 * Take up what pages that are gone left on the disk for this account: at a
 * load, and when this one is looked at again, since another tab may have closed
 * meanwhile. Null when there is no disk to ask, so a load without one keeps its
 * timing. Capped: a load never waits longer than ADOPT_MS for it, and what comes
 * later is sent without having been laid over that load.
 */
export function adoptUnsaved(userId: string): Promise<void> | null {
  if (OUTBOX_MODE === 'off' || !diskPresent()) return null;
  adopting ??= adopt(userId)
    .catch((err: unknown) => console.warn('[unsaved] could not read what was kept', err))
    .finally(() => (adopting = null));
  return Promise.race([adopting, new Promise<void>((resolve) => setTimeout(resolve, ADOPT_MS))]);
}
let adopting: Promise<void> | null = null;

async function adopt(userId: string): Promise<void> {
  const { entries: found, done } = await takeUnsaved(userId);
  if (found.length === 0) return;
  const byId = new Map<string, UnsavedEntry>();
  for (const entry of found) {
    const other = byId.get(entry.id);
    byId.set(entry.id, other ? mergeEntries(other, entry) : entry);
  }
  for (const entry of byId.values()) {
    for (const [part, at] of Object.entries(entry.at)) {
      if ((wrote.get(slot(entry.id, part)) ?? -1) > at) drop(entry, part);
    }
    const mine = entries.get(entry.id);
    if (isEmpty(entry) || (mine && mine.userId !== userId)) continue;
    const next = mine ? mergeEntries(entry, mine) : entry;
    entries.set(entry.id, next);
    touch(next);
  }
  publish();
  schedule();
  // Dropped only once this tab has them, so a crash in between leaves two copies and never none.
  taken.push(done);
  await writing;
  if (useUnsaved.getState().onDisk) await dropTaken();
}

async function dropTaken(): Promise<void> {
  const olds = taken;
  taken = [];
  for (const done of olds) if (!(await done())) taken.push(done);
}
const ADOPT_MS = 1_500;

/* ── sending what is waiting ─────────────────────────────────────────── */

let timer: ReturnType<typeof setTimeout> | null = null;
let tries = 0;
let draining: Promise<void> | null = null;

function schedule(): void {
  const user = config?.userId() ?? null;
  if (timer || draining || ![...entries.values()].some((e) => e.userId === user)) return;
  timer = setTimeout(
    () => {
      timer = null;
      void sendUnsaved();
    },
    RETRY_DELAYS_MS[Math.min(tries, RETRY_DELAYS_MS.length - 1)],
  );
}

/**
 * Try to send everything waiting now: the network is back, the tab is looked at
 * again, or the timer ran out. One pass at a time. It stops at the first write
 * that gets no answer, since the ones behind it would meet the same silence.
 */
export function sendUnsaved(): Promise<void> {
  draining ??= pass().finally(() => {
    draining = null;
    if (useUnsaved.getState().sending > 0) useUnsaved.setState({ sending: 0 });
    // This device would not take a copy, so the old one went undropped. It is no use now.
    if (entries.size === 0 && taken.length > 0) void dropTaken();
    publish();
    schedule();
  });
  return draining;
}

/** Failures in one pass, network aside, before it gives the server a rest. */
const FAILURES_A_PASS = 3;

/** The parent whose own insert has to land before this item's writes mean anything. */
function waitsForParent(entry: UnsavedEntry): boolean {
  const row = config!.itemOf(entry.id) ?? entry.create?.row;
  const parent = (row as { parentItemId?: string } | undefined)?.parentItemId;
  return !!parent && (creating.has(parent) || !!entries.get(parent)?.create);
}

async function pass(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const user = config?.userId() ?? null;
  if (!user || !config!.ready()) return;
  // Once more for what the device would not keep.
  if (!useUnsaved.getState().onDisk && diskPresent()) {
    for (const e of entries.values()) if (e.userId === user) touch(e);
  }
  let failures = 0;
  const count = [...entries.values()].filter((e) => e.userId === user).length;
  for (const id of [...entries.keys()]) {
    const entry = entries.get(id);
    if (!entry || entry.userId !== user || entry.notBefore > Date.now()) continue;
    if (creating.has(id) || waitsForParent(entry)) continue;
    try {
      await sendEntry(entry);
      tries = 0;
      useUnsaved.setState({ sending: count });
    } catch (err) {
      if (!isUnanswered(err)) console.error('an unsaved change could not be sent', err);
      tries += 1;
      if (isUnreachable(err) || (failures += 1) >= FAILURES_A_PASS) return;
      // The server is there and this one item fails: the others go ahead of it.
      if (entries.get(id) === entry) {
        entries.delete(id);
        entries.set(id, entry);
      }
      continue;
    }
    publish();
  }
}

/** Nobody there to answer, so nothing else would get through either. */
const isUnreachable = (err: unknown) => isTransientDbError(err) && !codeOf(err);

/** Whether nothing is left on an entry. */
const isEmpty = (e: UnsavedEntry) =>
  !e.create && e.live === undefined && !e.retype && Object.keys(e.fields).length === 0 && Object.keys(e.dates).length === 0;

/**
 * One write of one entry. No answer throws, leaving the entry as it was (and
 * waiting out SETTLE_MS when the write may have arrived). A refusal is returned.
 *
 * Asked before EVERY write: whether the entry is still the one waiting,
 * that no load is out (see `ready`), and whether its owner is still who the browser is signed in as. Under anyone else
 * the write would match no row and read as saved.
 */
async function exchange(entry: UnsavedEntry, write: () => Promise<void>): Promise<{ refusal?: unknown }> {
  const stopped = { name: 'AbortError', message: 'aborted: not this account' };
  if (entries.get(entry.id) !== entry || config!.userId() !== entry.userId || !config!.ready()) throw stopped;
  if ((await config!.sessionUserId().catch(() => null)) !== entry.userId) throw stopped;
  if (entries.get(entry.id) !== entry) throw stopped;
  const sentAt = Date.now();
  try {
    await write();
    return {};
  } catch (err) {
    if (!isUnanswered(err)) return { refusal: err ?? new Error('refused') };
    if (Date.now() - sentAt >= REACHED_SERVER_MS) entry.notBefore = sentAt + SETTLE_MS;
    touch(entry);
    throw err;
  }
}

type Marks = ReadonlyMap<string, number | undefined>;
const marksOf = (entry: UnsavedEntry, parts: readonly string[]): Marks =>
  new Map(parts.map((p) => [p, newest.get(slot(entry.id, p))]));

/** Take parts off the entry and tell their doors, except any changed again since `marks`: that is still to go. */
function finish(entry: UnsavedEntry, marks: Marks, refusal?: unknown): void {
  for (const [part, mark] of marks) {
    if (newest.get(slot(entry.id, part)) !== mark) continue;
    newest.delete(slot(entry.id, part));
    drop(entry, part);
    settle(entry.id, part, refusal);
  }
  touch(entry);
}

/** Send one write about `parts`, and finish them whichever way it was answered. False when refused. */
async function attempt(entry: UnsavedEntry, parts: string[], write: () => Promise<void>): Promise<boolean> {
  const marks = marksOf(entry, parts);
  const { refusal } = await exchange(entry, write);
  finish(entry, marks, refusal);
  return refusal === undefined;
}

function drop(entry: UnsavedEntry, part: string): void {
  delete entry.at[part];
  if (part === 'create') delete entry.create;
  else if (part === 'live') delete entry.live;
  else if (part === 'type') delete entry.retype;
  else if (part.startsWith('field:')) delete entry.fields[part.slice('field:'.length)];
  else delete entry.dates[part];
}

/** The parts that say something about the row's values, not whether it is there. */
const valueParts = (e: UnsavedEntry): string[] => [
  ...Object.keys(e.fields).map((k) => `field:${k}`),
  ...Object.keys(e.dates),
];

const codeOf = (err: unknown): string | undefined =>
  typeof err === 'object' && err !== null ? ((err as { code?: string }).code ?? undefined) : undefined;

/**
 * Insert a row, and if what it points at is not there (a project or parent that
 * was itself never saved, or is gone), insert it without. The words are what
 * matter, and a refused row would lose them.
 */
async function insertKeepingWords(w: UnsavedWriters, userId: string, first: Item, by?: 'ai'): Promise<void> {
  let row = first as Item & { projectId?: string; parentItemId?: string };
  for (;;) {
    try {
      return await w.create(userId, row, by);
    } catch (err) {
      if (codeOf(err) !== '23503') throw err;
      const aboutParent = /parent/i.test(String((err as { message?: unknown }).message));
      const filed = !!(row.project || row.projectId);
      if (row.parentItemId && (aboutParent || !filed)) row = { ...row, parentItemId: undefined } as typeof row;
      else if (filed) row = { ...row, project: undefined, projectId: undefined } as typeof row;
      else throw err;
    }
  }
}

/**
 * Everything waiting for one item, in an order that holds whatever came first:
 * the row, its type, that it is there, its days, its fields, and a delete LAST.
 * What was changed before a delete is still sent, because an undo brings the
 * item back as it was and sends nothing but the restore.
 */
async function sendEntry(entry: UnsavedEntry): Promise<void> {
  const w = config!.writers;
  const { id, userId } = entry;

  if (entry.create) {
    // The row as it stands now, so the insert carries every change made since.
    const rowNow = (create: { row: Item }) => config!.itemOf(id) ?? applyEntry(create.row, entry);
    const create = entry.create;
    const row = rowNow(create);
    const carried = marksOf(entry, [
      ...valueParts(entry),
      ...(entry.retype ? ['type'] : []),
      ...(entry.live ? ['live'] : []),
    ]);
    let landedBefore = false;
    const landed = await attempt(entry, ['create'], async () => {
      try {
        await insertKeepingWords(w, userId, row, create.by);
      } catch (err) {
        // It had landed after all, and only its answer was lost. What changed
        // since is still to be sent, as changes.
        if (codeOf(err) !== '23505') throw err;
        landedBefore = true;
      }
    });
    if (landedBefore) {
      sendWholeRow(entry, rowNow(create), create.by);
    } else {
      // Inserted with all of it; or refused, and there is no row for it to be about.
      finish(entry, carried);
      if (landed) entry.type = typeOf(row);
    }
  }

  if (entry.retype) {
    const { from, to, row, over } = entry.retype;
    const current = config!.itemOf(id);
    const target = current && typeOf(current) === to ? current : row;
    const said = marksOf(entry, over.filter((k) => k in entry.fields).map((k) => `field:${k}`));
    const switched = await attempt(entry, ['type'], async () => {
      try {
        await w.retype(id, from, target, userId);
      } catch (err) {
        // A coded error is the database's; the uncoded one says no row of the
        // old type was there, which is what a switch that already landed reads as.
        if (isUnanswered(err) || codeOf(err)) throw err;
      }
    });
    if (switched) {
      // The fields set before the switch went with it. Sent now, they would put
      // the old type's values over the new one's.
      finish(entry, said);
      entry.type = to;
      // Switched again meanwhile: from what the server has now.
      if (entry.retype) entry.retype.from = to;
    }
  }

  if (entry.live === true) await attempt(entry, ['live'], () => w.restore(id, entry.type));

  for (const key of Object.keys(entry.dates)) {
    const change = entry.dates[key];
    if (!change) continue;
    const date = key.slice(key.indexOf(':') + 1);
    await attempt(entry, [key], () =>
      key.startsWith('completed:')
        ? w.complete(id, entry.type, date, change.on, change.adjustStreak)
        : w.skip(id, entry.type, date, change.on),
    );
  }

  await sendFields(entry);

  if (entry.live === false) await attempt(entry, ['live'], () => w.remove(id, entry.type));

  if (isEmpty(entry) && entries.get(id) === entry) {
    entries.delete(id);
    touch(entry);
  }
}

/**
 * The fields waiting, in one write. If the database refuses that, each goes on
 * its own, so one bad value (a project that was never saved) does not take a
 * typed title with it. A project's name and id only make sense together.
 */
async function sendFields(entry: UnsavedEntry): Promise<void> {
  const w = config!.writers;
  const fields = { ...entry.fields };
  const keys = Object.keys(fields);
  if (keys.length === 0) return;
  // An absolute streak goes over whatever the days above did to it, so it has to be today's.
  if ('streak' in fields) {
    const streak = (config!.itemOf(entry.id) as { streak?: number } | undefined)?.streak;
    if (streak !== undefined) fields.streak = streak;
  }
  const filing: string[] = keys.filter((k) => k === 'project' || k === 'projectId');
  const groups = [...keys.filter((k) => !filing.includes(k)).map((k) => [k]), ...(filing.length ? [filing] : [])];
  const send = (some: string[]) => () =>
    w.update(entry.id, entry.type, Object.fromEntries(some.map((k) => [k, fields[k]])), entry.by);
  const partsFor = (some: string[]) => some.map((k) => `field:${k}`);

  const marks = marksOf(entry, partsFor(keys));
  const { refusal } = await exchange(entry, send(keys));
  if (refusal === undefined || groups.length === 1) return finish(entry, marks, refusal);
  for (const group of groups) {
    const { refusal: alone } = await exchange(entry, send(group));
    finish(entry, new Map(partsFor(group).map((p) => [p, marks.get(p)])), alone);
  }
}

/**
 * The insert had landed with the values it had then. Everything the row reads
 * now goes over it: which of them changed since is not known any more, and
 * nobody else has had the row long enough to matter.
 */
function sendWholeRow(entry: UnsavedEntry, row: Item, by?: 'ai'): void {
  const {
    id: _id,
    type: _type,
    customType: _custom,
    completedDates,
    skippedDates,
    ...fields
  } = row as Item & Record<string, unknown>;
  const user = entry.userId;
  const at = entry.since;
  const change = (c: Change) => {
    const parts = partsOf(c).filter((p) => !newest.has(slot(entry.id, p)));
    if (parts.length === 0) return;
    for (const p of parts) newest.set(slot(entry.id, p), ++clock);
    keep(user, entry.id, c, parts, at);
  };
  change({ kind: 'fields', type: entry.type, fields, by });
  for (const date of (completedDates as string[] | undefined) ?? []) {
    change({ kind: 'date', type: entry.type, list: 'completed', date, on: true, adjustStreak: false });
  }
  for (const date of (skippedDates as string[] | undefined) ?? []) {
    change({ kind: 'date', type: entry.type, list: 'skipped', date, on: true, adjustStreak: false });
  }
}

/* ── showing what is waiting ─────────────────────────────────────────── */

function withDate(list: readonly string[] | undefined, date: string, on: boolean): string[] {
  const have = list ?? [];
  if (on) return have.includes(date) ? [...have] : [...have, date];
  return have.filter((d) => d !== date);
}

/** `row` with what is waiting for it laid over it. */
function applyEntry(row: Item, entry: UnsavedEntry): Item {
  let next = (entry.retype ? { ...entry.retype.row } : { ...row }) as Item & Record<string, unknown>;
  for (const [k, v] of Object.entries(entry.fields)) {
    if (entry.retype?.over.includes(k)) continue;
    if (v === undefined || v === null) delete next[k];
    else next = { ...next, [k]: v };
  }
  for (const [key, { on }] of Object.entries(entry.dates)) {
    const at = key.indexOf(':');
    const list = key.startsWith('completed:') ? 'completedDates' : 'skippedDates';
    next = { ...next, [list]: withDate(next[list] as string[] | undefined, key.slice(at + 1), on) };
  }
  return next as Item;
}

/**
 * Rows fresh from the server, with this account's waiting changes laid over
 * them: a load that lands while something is waiting must not take it off the
 * screen. Returns the list it was given when nothing applies.
 */
export function withUnsaved(userId: string, items: Item[]): Item[] {
  const mine = [...entries.values()].filter((e) => e.userId === userId);
  if (mine.length === 0) return items;
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const entry of mine) {
    const row = byId.get(entry.id) ?? entry.create?.row;
    if (entry.live === false) byId.delete(entry.id);
    else if (row) byId.set(entry.id, applyEntry(row, entry));
  }
  return [...byId.values()];
}

/** The items with a change waiting, for a merge that must not touch them. */
export const unsavedIds = (): ReadonlySet<string> => new Set(entries.keys());

/** Look at who is signed in again: a load for an account with something waiting. */
export function resumeUnsaved(): void {
  publish();
  schedule();
}

/** Throw away what is waiting for an account, on the disk too: a sign-out the person was asked about, a deleted account. */
export async function discardUnsaved(userId: string): Promise<void> {
  for (const id of [...entries.keys()]) if (entries.get(id)!.userId === userId) forget(id);
  for (const set of [...flights.values()]) {
    for (const f of [...set]) {
      if (f.userId !== userId) continue;
      land(f);
      // Failing after this, it would be kept again: it is thrown away with the rest.
      forget(f.id);
      creating.delete(f.id);
    }
  }
  publish();
  await writing;
  await forgetUnsaved(userId);
}

function forget(id: string): void {
  entries.delete(id);
  for (const key of newest.keys()) if (key.startsWith(`${id}|`)) newest.delete(key);
  for (const list of waiters.get(id)?.values() ?? []) for (const w of list) w.resolve();
  waiters.delete(id);
}

/** Forget everything this tab has waiting. The disk is `discardUnsaved`'s. */
export function clearUnsaved(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  tries = 0;
  for (const id of [...entries.keys()]) forget(id);
  for (const set of [...flights.values()]) for (const f of set) clearTimeout(f.timer);
  flights.clear();
  newest.clear();
  creating.clear();
  wrote.clear();
  taken = [];
  publish();
}
