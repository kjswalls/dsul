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
 * Nothing here imports planner-store or db: planner-store configures it.
 */
import { create } from 'zustand';
import type { Item } from './planner-types';
import { isTransientDbError } from './db-errors';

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
}
export const useUnsaved = create<UnsavedState>(() => ({ waiting: 0, since: null }));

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
  const type =
    change.kind === 'create' ? typeOf(change.row) : change.kind === 'type' ? change.from : change.type;
  let entry = entries.get(id);
  if (!entry || entry.userId !== userId) {
    entry = { id, userId, type, since: at, notBefore, fields: {}, dates: {} };
    entries.set(id, entry);
  }
  entry.since = Math.min(entry.since, at);
  entry.notBefore = Math.max(entry.notBefore, notBefore);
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
  for (const part of parts) newest.set(slot(id, part), mark);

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
  return write().then(forget, (err: unknown) => {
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
  let failures = 0;
  for (const id of [...entries.keys()]) {
    const entry = entries.get(id);
    if (!entry || entry.userId !== user || entry.notBefore > Date.now()) continue;
    if (creating.has(id) || waitsForParent(entry)) continue;
    try {
      await sendEntry(entry);
      tries = 0;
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
}

/** Send one write about `parts`, and finish them whichever way it was answered. False when refused. */
async function attempt(entry: UnsavedEntry, parts: string[], write: () => Promise<void>): Promise<boolean> {
  const marks = marksOf(entry, parts);
  const { refusal } = await exchange(entry, write);
  finish(entry, marks, refusal);
  return refusal === undefined;
}

function drop(entry: UnsavedEntry, part: string): void {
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

  if (isEmpty(entry) && entries.get(id) === entry) entries.delete(id);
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

/** Forget everything waiting (a chosen sign-out, a deleted account, a test). */
export function clearUnsaved(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  tries = 0;
  entries.clear();
  newest.clear();
  creating.clear();
  for (const byPart of waiters.values()) for (const list of byPart.values()) for (const w of list) w.resolve();
  waiters.clear();
  publish();
}
