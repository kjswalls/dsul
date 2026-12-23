/**
 * unsaved-containers: changes to projects, routines, seasons and goals the
 * server has not confirmed yet (memory/plans/offline.md, step 4). The same
 * bargain as lib/unsaved.ts, which owns the disk, the clock and the order things
 * go out in: an ordinary write is untouched, one that got no answer is kept as
 * where the person left the container, and it is sent again.
 *
 * A container is simpler than an item: it has no type and no days, so an entry is
 * its insert, its fields and whether it is there. What it holds (its member
 * lists) is a field here, but never a clash: what this device put in or took out
 * is laid over whatever the server holds by then (`mergeLists`).
 *
 * Nothing here imports planner-store or db: planner-store configures it.
 */
import type { Goal, Project, Routine, Season } from './planner-types';
import { CLOCK_MARGIN_MS, mergeNotes, same } from './unsaved-clash';
import type { IntentWhat } from './preview-intents';

export type HeldKind = 'project' | 'routine' | 'season' | 'goal';
export type Held = Project | Routine | Season | Goal;
type Fields = Record<string, unknown>;

export type ContainerChange =
  | { kind: 'create'; row: Held }
  | { kind: 'fields'; fields: Fields }
  | { kind: 'live'; live: boolean };

export interface ContainerEntry {
  id: string;
  userId: string;
  container: HeldKind;
  since: number;
  notBefore: number;
  create?: { row: Held };
  live?: boolean;
  fields: Fields;
  /** When each part ('create', 'live', 'field:name') was last set. */
  at: Record<string, number>;
  /** What the server held for a field first, then each value of ours that may have reached it. */
  known: Record<string, unknown[]>;
}

export interface ContainerRow {
  row: Held;
  deleted: boolean;
  updatedAt: number | null;
}

export interface ContainerNotKept {
  id: string;
  container: HeldKind;
  what: IntentWhat;
  title: string;
  /** Ours, to put back if asked. Null when the container itself is gone. */
  fields: Fields | null;
}

/** Where theirs stood: undo must not go back past it (lib/unsaved.ts `Settled`). */
export type ContainerSettled = Record<string, { was: unknown[]; now: unknown }>;

export interface ContainerConfig {
  create: (kind: HeldKind, userId: string, row: Held) => Promise<void>;
  /** `was` is what the member lists read before ours. */
  update: (kind: HeldKind, userId: string, id: string, fields: Fields, was: Fields) => Promise<void>;
  remove: (kind: HeldKind, userId: string, id: string) => Promise<void>;
  restore: (kind: HeldKind, userId: string, id: string) => Promise<void>;
  /** The container as the store holds it. */
  rowOf: (kind: HeldKind, id: string) => Held | undefined;
  /** As the server last said it was, or took it from this tab. */
  serverRow: (kind: HeldKind, id: string) => Held | undefined;
  /** As they are on the server now, the deleted ones too. */
  look: (kind: HeldKind, userId: string, ids: string[]) => Promise<Map<string, ContainerRow>>;
  /** The server took this. */
  saved: (kind: HeldKind, id: string, change: ContainerChange) => void;
  /** Show `row`: the server's `from` with what still waits over it. Null when it was deleted. */
  take: (kind: HeldKind, id: string, from: Held | null, row: Held | null, settled?: ContainerSettled) => void;
  /** The database would not take `from`, because another project has it: call it `name`, if it is still called that. */
  rename: (id: string, from: string, name: string) => void;
  /** The server refused what waited. `created` when that was the container itself. */
  refused: (kind: HeldKind, id: string, title: string, err: unknown, created: boolean) => void;
  /** Changes that gave way, once a pass. */
  notKept: (lost: ContainerNotKept[]) => void;
}

/** What lib/unsaved.ts lends: one disk, one clock, one sender. */
export interface Host {
  userId: () => string | null;
  ready: () => boolean;
  /** Throws what an unanswered write throws, when the browser is not this account's any more. */
  mayWrite: (userId: string) => Promise<void>;
  isUnanswered: (err: unknown) => boolean;
  /** Nobody there to answer, so nothing else would get through either. */
  isUnreachable: (err: unknown) => boolean;
  toDisk: (userId: string, record: string, entry: ContainerEntry | null) => void;
  /** Count again, and come back to what waits. */
  changed: () => void;
  /** One got through, or did not. */
  heard: (answered: boolean) => void;
  /** Is this item's own insert being kept? */
  itemWaits: (id: string) => boolean;
  /** Is it still to be confirmed, kept or on its way? */
  itemIsNew: (id: string) => boolean;
  settleMs: number;
  reachedMs: number;
  unansweredMs: number;
}

let config: ContainerConfig | null = null;
let host: Host;
export const configureContainers = (next: ContainerConfig): void => void (config = next);
export const hostContainers = (next: Host): void => void (host = next);

const entries = new Map<string, ContainerEntry>();
type Waiter = { resolve: () => void; reject: (err: unknown) => void };
const waiters = new Map<string, Waiter[]>();
/** The newest write of each part, by a rising number: an older one that fails after it is not kept. */
const newest = new Map<string, number>();
/** When each part was last written from this page. A record of an older value is not taken up over it. */
const wrote = new Map<string, number>();
let clock = 0;
/** First inserts on their way, and what was changed since: kept with the insert if it has to be. */
const creating = new Map<string, ContainerChange[]>();
/** Values sent and not answered. */
const tried = new Map<string, unknown[]>();

/** The lists of what a container holds, by kind. */
export const LISTS: Record<HeldKind, readonly string[]> = {
  project: [],
  routine: ['itemIds'],
  season: ['itemIds', 'routineIds'],
  goal: ['memberIds', 'milestoneIds', 'checkinIds'],
};
/** Judged together: half of one is no answer. */
const GROUPS: readonly (readonly string[])[] = [
  ['pausedAt', 'pausedUntil'],
  ['startsOn', 'endsOn', 'targetOn'],
  ['state', 'achievedAt'],
  ['repeatFrequency', 'repeatDays', 'repeatMonthDay', 'timeBucket', 'startTime', 'duration'],
];
const groupOf = (f: string) => GROUPS.find((g) => g.includes(f)) ?? [f];
/** Where theirs stands and nothing is said. */
const QUIET: ReadonlySet<string> = new Set(['sortOrder', 'taskOrder']);

const slot = (id: string, part: string) => `${id}|${part}`;
const fieldsOf = (row: Held | undefined): Fields => (row ?? {}) as unknown as Fields;
const nameOf = (row: Held | undefined): string => (row as { name?: string } | undefined)?.name ?? '';

function partsOf(change: ContainerChange): string[] {
  return change.kind === 'fields' ? Object.keys(change.fields).map((k) => `field:${k}`) : [change.kind];
}

/** Whether a row its member lists point at has to be saved first. */
const pointsAt = (kind: HeldKind, fields: Fields, isNew: (id: string) => boolean): boolean =>
  LISTS[kind].some((list) => ((fields[list] as string[] | undefined) ?? []).some(isNew));

/** Is this container's own insert still to be confirmed? */
export const containerIsNew = (id: string): boolean => creating.has(id) || !!entries.get(id)?.create;
/** Is its insert being kept, so what points at it has to wait too? */
export const containerWaits = (id: string): boolean => !!entries.get(id)?.create;

const blank = (userId: string, container: HeldKind, id: string, at: number): ContainerEntry => ({
  id, userId, container, since: at, notBefore: 0, fields: {}, at: {}, known: {},
});

function putOn(entry: ContainerEntry, change: ContainerChange, parts: readonly string[], at: number, notBefore = 0): void {
  entry.since = Math.min(entry.since, at);
  entry.notBefore = Math.max(entry.notBefore, notBefore);
  for (const part of parts) entry.at[part] = at;
  if (change.kind === 'create') entry.create = { row: change.row };
  else if (change.kind === 'live') entry.live = change.live;
  else for (const part of parts) entry.fields[part.slice(6)] = change.fields[part.slice(6)];
}

/** What the server is known to hold for these fields, and those judged with them. */
function knownOf(kind: HeldKind, id: string, change: ContainerChange, was: Fields): Record<string, unknown[]> {
  const row = config!.serverRow(kind, id);
  if (change.kind !== 'fields') return {};
  const out: Record<string, unknown[]> = {};
  for (const f of new Set(Object.keys(change.fields).flatMap((k) => [...groupOf(k)]))) {
    // The server's list before what this tab held: a change to it still on its way is ours too.
    const first = row ? fieldsOf(row)[f] : was[f];
    if (row || f in was) out[f] = [first ?? null, ...(tried.get(slot(id, `field:${f}`)) ?? [])];
  }
  return out;
}

const touch = (entry: ContainerEntry) =>
  host.toDisk(entry.userId, entry.id, entries.get(entry.id) === entry ? entry : null);

function keep(
  userId: string, kind: HeldKind, id: string, change: ContainerChange, parts: readonly string[], at: number,
  known: Record<string, unknown[]>, notBefore = 0,
): void {
  let entry = entries.get(id);
  if (!entry || entry.userId !== userId) entries.set(id, (entry = blank(userId, kind, id, at)));
  putOn(entry, change, parts, at, notBefore);
  if (!entry.create) for (const [f, values] of Object.entries(known)) entry.known[f] ??= [...values];
  touch(entry);
}

const waitFor = (id: string, parts: readonly string[]): Promise<void> =>
  Promise.all(
    parts.map(
      (part) =>
        new Promise<void>((resolve, reject) => {
          const key = slot(id, part);
          waiters.set(key, [...(waiters.get(key) ?? []), { resolve, reject }]);
        }),
    ),
  ).then(() => undefined);

/** True when somebody was told. */
function settle(id: string, part: string, err?: unknown): boolean {
  const list = waiters.get(slot(id, part)) ?? [];
  waiters.delete(slot(id, part));
  for (const w of list) {
    if (err === undefined) w.resolve();
    else w.reject(err);
  }
  return list.length > 0;
}

/**
 * First tries with no answer yet, written down after a moment for the next load.
 * A later write to a part takes it out of them.
 */
interface Flight {
  record: string;
  entry: ContainerEntry;
  noted: boolean;
  timer: ReturnType<typeof setTimeout>;
}
const flights = new Map<string, Set<Flight>>();

function noteFlight(f: Flight): void {
  if (f.noted) host.toDisk(f.entry.userId, f.record, isEmpty(f.entry) ? null : f.entry);
}

function takeOff(entry: ContainerEntry, mark: number): Flight {
  const flight: Flight = {
    record: `${entry.id}~${mark}`,
    entry,
    noted: false,
    timer: setTimeout(() => {
      flight.noted = true;
      noteFlight(flight);
    }, host.unansweredMs),
  };
  flights.set(entry.id, (flights.get(entry.id) ?? new Set()).add(flight));
  return flight;
}

function land(flight: Flight): void {
  clearTimeout(flight.timer);
  const mine = flights.get(flight.entry.id);
  mine?.delete(flight);
  if (mine?.size === 0) flights.delete(flight.entry.id);
  if (flight.noted) host.toDisk(flight.entry.userId, flight.record, null);
}

const drop = (entry: ContainerEntry, part: string): void => {
  delete entry.at[part];
  if (part === 'create') delete entry.create;
  else if (part === 'live') delete entry.live;
  else {
    const field = part.slice(6);
    delete entry.fields[field];
    // Kept while anything judged with it still waits.
    const group = groupOf(field);
    if (!group.some((k) => k in entry.fields)) for (const k of group) delete entry.known[k];
  }
};

const isEmpty = (e: ContainerEntry) => !e.create && e.live === undefined && Object.keys(e.fields).length === 0;

/**
 * Send one change: at once through `write` when nothing waits for the container
 * or for what it points at, else by joining its entry. `was` is what its member
 * lists read before the change.
 */
export function sendContainer(
  kind: HeldKind,
  id: string,
  change: ContainerChange,
  write: () => Promise<void>,
  { was = {}, onKept }: { was?: Fields; onKept?: () => void } = {},
): Promise<void> {
  const userId = host.userId();
  const parts = partsOf(change);
  const waiting = entries.get(id)?.userId === userId;
  if (!config || !userId || parts.length === 0 || (!host.ready() && !waiting)) return write();
  const at = Date.now();
  const mark = ++clock;
  for (const part of parts) {
    newest.set(slot(id, part), mark);
    wrote.set(slot(id, part), at);
  }
  for (const f of flights.get(id) ?? []) {
    for (const part of parts) if (part !== 'create') drop(f.entry, part);
    if (f.entry.create) putOn(f.entry, change, parts, at);
    noteFlight(f);
  }
  const lists = change.kind === 'create' ? fieldsOf(change.row) : change.kind === 'fields' ? change.fields : {};
  if (waiting || pointsAt(kind, lists, (m) => host.itemWaits(m) || containerWaits(m))) {
    keep(userId, kind, id, change, parts, at, knownOf(kind, id, change, was));
    const done = waitFor(id, parts);
    host.changed();
    onKept?.();
    return done;
  }
  if (change.kind === 'create') creating.set(id, []);
  else creating.get(id)?.push(change);
  for (const part of parts) {
    if (change.kind !== 'fields') continue;
    tried.set(slot(id, part), [...(tried.get(slot(id, part)) ?? []), change.fields[part.slice(6)] ?? null]);
  }
  // With this one in it: found on the server later, it is ours.
  const known = knownOf(kind, id, change, was);
  const forget = () => {
    if (change.kind === 'create') creating.delete(id);
    for (const part of parts) {
      if (newest.get(slot(id, part)) !== mark) continue;
      newest.delete(slot(id, part));
      tried.delete(slot(id, part));
    }
  };
  const aloft = blank(userId, kind, id, at);
  putOn(aloft, change, parts, at, at + host.settleMs);
  aloft.known = structuredClone(known);
  const flight = takeOff(aloft, mark);
  return write().then(
    () => {
      land(flight);
      // One overtaken by a newer write that is already in says nothing about now.
      saved(kind, id, change, parts.filter((p) => newest.has(slot(id, p))));
      forget();
      // What points at this one may go now.
      if (change.kind === 'create') host.changed();
    },
    (err: unknown) => {
      land(flight);
      if (!host.isUnanswered(err)) {
        forget();
        throw err;
      }
      const still = parts.filter((p) => newest.get(slot(id, p)) === mark);
      if (still.length === 0) return;
      const notBefore = Date.now() - at >= host.reachedMs ? at + host.settleMs : 0;
      keep(userId, kind, id, change, still, at, known, notBefore);
      for (const p of still) tried.delete(slot(id, p));
      if (change.kind === 'create') {
        const since = creating.get(id) ?? [];
        creating.delete(id);
        for (const later of since) {
          for (const p of partsOf(later)) newest.set(slot(id, p), ++clock);
          keep(userId, kind, id, later, partsOf(later), at, {});
        }
      }
      const done = waitFor(id, still);
      host.changed();
      onKept?.();
      return done;
    },
  );
}

/** Tell the store what the server took. Only the fields named, for a change of fields. */
function saved(kind: HeldKind, id: string, change: ContainerChange, parts: readonly string[]): void {
  if (parts.length === 0) return;
  const took: ContainerChange =
    change.kind === 'fields'
      ? { kind: 'fields', fields: Object.fromEntries(parts.map((p) => [p.slice(6), change.fields[p.slice(6)]])) }
      : change;
  if (looking && took.kind === 'fields') looking.set(id, { ...looking.get(id), ...took.fields });
  config!.saved(kind, id, took);
}
/** Fields the server took since the rows of this pass were read, which they do not show. */
let looking: Map<string, Fields> | null = null;

/* ── over the server's rows ──────────────────────────────────────────── */

/**
 * The server's lists with what this device put in, took out or moved laid over
 * them. `known` is what each may have read there before: the server's own, then
 * any of ours that may have arrived. A member in some of them and not in ours
 * was taken out here; one of ours missing from any was put in here. Of a goal's
 * three lists an item is in one, so one moved here leaves the list it was in there.
 */
export function mergeLists(kind: HeldKind, ours: Fields, known: Record<string, unknown[]>, theirs: Fields): Fields {
  const lists = LISTS[kind].filter((l) => Array.isArray(ours[l]));
  const list = (from: Fields, l: string) => (from[l] as string[] | undefined | null) ?? [];
  const before = (l: string) => (known[l] ?? []).map((v) => (v as string[] | null) ?? []);
  const putIn = (from: Fields, l: string) => {
    const all = before(l);
    return list(from, l).filter((id) => all.length === 0 || all.some((w) => !w.includes(id)));
  };
  const out: Fields = {};
  const added = new Set<string>();
  for (const l of lists) {
    const [o, t] = [list(ours, l), list(theirs, l)];
    const mine = putIn(ours, l);
    for (const id of mine) added.add(id);
    const gone = new Set(before(l).flat().filter((id) => !o.includes(id)));
    const stay = t.filter((id) => !gone.has(id));
    const moved = before(l).some((w) => {
      const kept = w.filter((id) => o.includes(id));
      return o.filter((id) => w.includes(id)).some((id, i) => id !== kept[i]);
    });
    // Moved here: our order, with what only they have after it.
    out[l] = moved
      ? [...o.filter((id) => stay.includes(id) || mine.includes(id)), ...stay.filter((id) => !o.includes(id))]
      : [...stay, ...mine.filter((id) => !stay.includes(id))];
  }
  if (kind === 'goal') {
    for (const l of LISTS.goal) {
      const own = new Set(lists.includes(l) ? putIn(ours, l) : []);
      const now = (out[l] ?? theirs[l]) as string[] | undefined;
      if (now?.some((id) => added.has(id) && !own.has(id))) out[l] = now.filter((id) => !added.has(id) || own.has(id));
    }
  }
  return out;
}

/** What the member lists read on the server, as far as is known, for the write that changes them. */
const wasOf = (entry: ContainerEntry): Fields =>
  Object.fromEntries(LISTS[entry.container].filter((l) => entry.known[l]).map((l) => [l, entry.known[l][0]]));

/** `row` with what waits for it laid over it. */
function applyEntry(row: Held, entry: ContainerEntry): Held {
  const next: Fields = { ...fieldsOf(row) };
  for (const [k, v] of Object.entries(entry.fields)) {
    if (v === undefined || v === null) delete next[k];
    else next[k] = v;
  }
  if (Object.keys(entry.known).length > 0) {
    Object.assign(next, mergeLists(entry.container, entry.fields, entry.known, fieldsOf(row)));
  }
  return next as unknown as Held;
}

/** Rows fresh from the server, with this account's waiting changes over them. The same list when there are none. */
export function withUnsavedContainers<T extends Held>(userId: string, kind: HeldKind, rows: T[]): T[] {
  const mine = [...entries.values()].filter((e) => e.userId === userId && e.container === kind);
  if (mine.length === 0) return rows;
  const byId = new Map<string, Held>(rows.map((r) => [r.id, r]));
  for (const entry of mine) {
    const row = byId.get(entry.id) ?? entry.create?.row;
    if (entry.live === false) byId.delete(entry.id);
    else if (row) byId.set(entry.id, applyEntry(row, entry));
  }
  return [...byId.values()] as T[];
}

/** The new names of projects renamed here, for the items filed under them: rows from the server still say the old one. */
export function renamedProjects(userId: string): ReadonlyMap<string, string> {
  return new Map(
    [...entries.values()].flatMap((e) =>
      e.userId === userId && e.container === 'project' && typeof e.fields.name === 'string' ? [[e.id, e.fields.name]] : [],
    ),
  );
}

/* ── sending what waits ──────────────────────────────────────────────── */

/** Settle one with its row on the server, as lib/unsaved.ts `meet` does for an item. */
function meet(entry: ContainerEntry, now: ContainerRow | undefined, lost: ContainerNotKept[]): void {
  const { id, container } = entry;
  const title = nameOf(config!.rowOf(container, id)) || nameOf(now?.row);
  if (!now || now.deleted) {
    // Ours to bring back, and what changed since comes with it.
    if (now && entry.live) return;
    if (entry.live !== false) lost.push({ id, container, title, what: 'change', fields: null });
    config!.take(container, id, null, null);
    forget(id);
    host.toDisk(entry.userId, id, null);
    return;
  }
  // With what this tab has had saved since the row was read, and what it is still saving.
  const theirs: Fields = { ...fieldsOf(now.row), ...looking?.get(id) };
  for (const f of flights.get(id) ?? []) Object.assign(theirs, f.entry.fields);
  const row = theirs as unknown as Held;
  const settled: ContainerSettled = {};
  const mine: Fields = {};
  const kinds: IntentWhat[] = [];
  const seen = new Set<string>(LISTS[container]);
  for (const f of Object.keys(entry.fields)) {
    if (seen.has(f)) continue;
    const group = groupOf(f);
    for (const k of group) seen.add(k);
    const ours = (k: string) => (k in entry.fields ? entry.fields[k] : entry.known[k]?.[0]);
    const news = group.some(
      (k) => entry.known[k] && !entry.known[k].some((v) => same(v, theirs[k])) && !same(theirs[k], ours(k)),
    );
    if (!news) continue;
    const set = group.filter((k) => k in entry.fields);
    if (f === 'notes') {
      const text = (v: unknown) => (typeof v === 'string' ? v : '');
      settled.notes = { was: [...entry.known.notes], now: theirs.notes };
      entry.fields.notes = mergeNotes(text(entry.known.notes[0]), text(entry.fields.notes), text(theirs.notes));
      newest.set(slot(id, 'field:notes'), ++clock);
      continue;
    }
    const putBack = set.every((k) => entry.known[k] && same(entry.known[k][0], entry.fields[k]));
    const at = Math.max(...set.map((k) => entry.at[`field:${k}`] ?? 0));
    if (!putBack && now.updatedAt !== null && at > now.updatedAt + CLOCK_MARGIN_MS) continue;
    if (!putBack && !set.every((k) => QUIET.has(k))) {
      for (const k of set) mine[k] = entry.fields[k];
      kinds.push(f === 'name' ? 'rename' : 'change');
    }
    for (const k of set) {
      settled[k] = { was: [...(entry.known[k] ?? []), entry.fields[k]], now: theirs[k] };
      drop(entry, `field:${k}`);
      newest.delete(slot(id, `field:${k}`));
      settle(id, `field:${k}`);
    }
  }
  // Of a container deleted here, there is nothing left to put back.
  if (kinds.length > 0 && entry.live !== false) {
    lost.push({ id, container, title: nameOf(row), what: kinds.length === 1 ? kinds[0] : 'change', fields: mine });
  }
  // The lists as they now stand with ours in them, and theirs as where ours starts from.
  Object.assign(entry.fields, pick(mergeLists(container, entry.fields, entry.known, theirs), entry));
  for (const k of Object.keys(entry.known)) entry.known[k] = [theirs[k] ?? null];
  config!.take(container, id, row, entry.live === false ? null : applyEntry(row, entry), settled);
  if (isEmpty(entry)) entries.delete(id);
  touch(entry);
}

/** The merged lists, each one now waiting whether or not it was, so a goal's three always say one thing. */
function pick(lists: Fields, entry: ContainerEntry): Fields {
  for (const l of Object.keys(lists)) {
    if (!(l in entry.fields)) newest.set(slot(entry.id, `field:${l}`), ++clock);
    entry.at[`field:${l}`] ??= entry.since;
    entry.known[l] ??= [null];
  }
  return lists;
}

const PHASES: Record<'first' | 'last', readonly HeldKind[]> = { first: ['project'], last: ['routine', 'goal', 'season'] };

const isDue = (e: ContainerEntry, user: string): boolean =>
  e.userId === user && e.notBefore <= Date.now() && !creating.has(e.id) &&
  !pointsAt(
    e.container,
    e.create ? fieldsOf(config!.rowOf(e.container, e.id) ?? e.create.row) : e.fields,
    (m) => host.itemIsNew(m) || containerIsNew(m),
  );
/** Failures in one phase, network aside, before it gives the server a rest. */
const FAILURES_A_PHASE = 3;

/** One that wants a name goes after the one giving it up. */
function inNameOrder(due: ContainerEntry[]): ContainerEntry[] {
  const left = [...due];
  const wants = (e: ContainerEntry) => (e.fields.name as string | undefined) ?? (e.create ? nameOf(e.create.row) : undefined);
  const gives = (e: ContainerEntry) => (e.fields.name === undefined || e.create ? undefined : nameOf(config!.serverRow(e.container, e.id)));
  const out: ContainerEntry[] = [];
  while (left.length > 0) {
    const next = left.findIndex((e) => !left.some((o) => o !== e && gives(o) !== undefined && gives(o) === wants(e)));
    out.push(...left.splice(Math.max(next, 0), 1));
  }
  return out;
}

/**
 * Send what waits for one phase: projects before the items filed into them, the
 * rest after the items they hold. False when the server stopped answering.
 */
export async function sendContainers(phase: 'first' | 'last', user: string): Promise<boolean> {
  if (!config) return true;
  const lost: ContainerNotKept[] = [];
  let failures = 0;
  const failed = (kind: HeldKind, err: unknown): boolean => {
    if (!host.isUnanswered(err)) console.error(`an unsaved ${kind} could not be sent`, err);
    host.heard(false);
    failures += 1;
    return host.isUnreachable(err);
  };
  try {
    for (const kind of PHASES[phase]) {
      const due = inNameOrder([...entries.values()].filter((e) => e.container === kind && isDue(e, user)));
      if (due.length === 0) continue;
      looking = new Map();
      let rows: Map<string, ContainerRow> | null;
      try {
        const asked = due.filter((e) => !e.create).map((e) => e.id);
        // Under another session the rows would read as not there.
        await host.mayWrite(user);
        rows = asked.length > 0 ? await config.look(kind, user, asked) : new Map();
      } catch (err) {
        if (host.isUnanswered(err)) {
          if (failed(kind, err)) return false;
          continue;
        }
        // It will not say, now or later: sent as they are.
        console.error(`could not read the ${kind}s an unsaved change is about`, err);
        rows = null;
      }
      for (const entry of due) {
        // The rest wait for the next pass, and what comes after them is not held up.
        if (failures >= FAILURES_A_PHASE) return true;
        if (entries.get(entry.id) !== entry) continue;
        const { id } = entry;
        try {
          if (rows && !entry.create) meet(entry, rows.get(id), lost);
          if (entries.get(id) === entry) await sendEntry(entry);
          host.heard(true);
        } catch (err) {
          if (failed(kind, err)) return false;
          // The others go ahead of it next time.
          if (entries.get(id) === entry) {
            entries.delete(id);
            entries.set(id, entry);
          }
        }
        host.changed();
      }
    }
    return true;
  } finally {
    looking = null;
    if (lost.length > 0) config.notKept(lost);
  }
}

/**
 * One write about `parts`, finished whichever way it is answered: a refusal is
 * returned, and no answer throws, leaving them waiting. With `probe` a refused
 * write settles nothing, for the caller to try its parts apart.
 */
async function attempt(
  entry: ContainerEntry, parts: string[], write: () => Promise<void>, change: ContainerChange, probe = false,
): Promise<unknown> {
  const { id, container } = entry;
  const marks = new Map(parts.map((p) => [p, newest.get(slot(id, p))]));
  await host.mayWrite(entry.userId);
  if (entries.get(id) !== entry) throw { name: 'AbortError', message: 'aborted: thrown away' };
  if (change.kind === 'fields') {
    // On their way: found on the server later, these values are ours.
    for (const [k, v] of Object.entries(change.fields)) {
      if (entry.known[k] && !entry.known[k].some((x) => same(x, v))) entry.known[k].push(v ?? null);
    }
    touch(entry);
  }
  const sentAt = Date.now();
  let refusal: unknown;
  try {
    await write();
  } catch (err) {
    if (host.isUnanswered(err)) {
      if (Date.now() - sentAt >= host.reachedMs) entry.notBefore = sentAt + host.settleMs;
      touch(entry);
      throw err;
    }
    refusal = err ?? new Error('refused');
    if (probe) return refusal;
  }
  if (refusal === undefined) saved(container, id, change, parts);
  const title = nameOf(config!.rowOf(container, id) ?? entry.create?.row);
  let heard = false;
  for (const [part, mark] of marks) {
    if (newest.get(slot(id, part)) !== mark) {
      // Changed again meanwhile: that starts from what the server has just taken.
      const f = part.slice(6);
      if (refusal === undefined && change.kind === 'fields' && entry.known[f]) entry.known[f] = [change.fields[f] ?? null];
      continue;
    }
    newest.delete(slot(id, part));
    tried.delete(slot(id, part));
    drop(entry, part);
    if (settle(id, part, refusal)) heard = true;
  }
  touch(entry);
  if (refusal === undefined) return undefined;
  console.error(`an unsaved ${container} was refused`, refusal);
  if (change.kind === 'create') {
    // The action that made it takes it back, while there is one waiting to hear.
    if (!heard) config!.refused(container, id, title, refusal, true);
  } else {
    const row = config!.serverRow(container, id);
    if (row) config!.take(container, id, row, entry.live === false ? null : applyEntry(row, entry));
    config!.refused(container, id, title, refusal, false);
  }
  return refusal;
}

const isDuplicate = (err: unknown) => (err as { code?: string } | null)?.code === '23505';
/** Names tried for a project whose own is taken, one deleted within the month included. */
const NAMES_TRIED = 9;

/** Fields that only make sense in one write. */
const togetherWith = (kind: HeldKind, f: string) => (LISTS[kind].includes(f) ? 'lists' : groupOf(f)[0]);

async function sendEntry(entry: ContainerEntry): Promise<void> {
  const { id, userId, container } = entry;
  const w = config!;
  if (entry.create) {
    const now = () => w.rowOf(container, id) ?? applyEntry(entry.create!.row, entry);
    const change = { kind: 'create' as const, row: now() };
    const carried = new Map(
      [...Object.keys(entry.fields).map((k) => `field:${k}`), ...(entry.live ? ['live'] : [])].map((p) => [
        p,
        newest.get(slot(id, p)),
      ]),
    );
    let whole: Held | null = null;
    const refusal = await attempt(entry, ['create'], async () => {
      const name = nameOf(change.row);
      for (let n = 2; ; n += 1) {
        try {
          await w.create(container, userId, change.row);
          break;
        } catch (err) {
          if (!isDuplicate(err)) throw err;
          const there = (await w.look(container, userId, [id])).get(id);
          if (there) {
            // It had landed after all, and only its answer was lost: under the name it was given then.
            const took = nameOf(there.row);
            if (took.startsWith(`${name} `) && /^\d+$/.test(took.slice(name.length + 1))) w.rename(id, name, took);
            whole = now();
            return;
          }
          if (container !== 'project' || n > NAMES_TRIED) throw err;
          change.row = { ...change.row, name: `${name} ${n}` } as Held;
        }
      }
      if (nameOf(change.row) !== name) w.rename(id, name, nameOf(change.row));
    }, change);
    if (whole) {
      // It has the values it had then: what it reads now goes over them.
      const { id: _id, updatedAt: _at, ...fields } = fieldsOf(whole);
      for (const [k, v] of Object.entries(fields)) {
        if (k in entry.fields) continue;
        putOn(entry, { kind: 'fields', fields: { [k]: v } }, [`field:${k}`], entry.since);
        newest.set(slot(id, `field:${k}`), ++clock);
      }
    } else {
      // Inserted with all of it; or refused, and there is no row for it to be about.
      for (const [part, mark] of carried) {
        if (newest.get(slot(id, part)) !== mark) continue;
        newest.delete(slot(id, part));
        drop(entry, part);
        settle(id, part, refusal);
      }
    }
    if (refusal !== undefined) {
      forget(id);
      touch(entry);
      return;
    }
  }
  if (entry.live === true) await attempt(entry, ['live'], () => w.restore(container, userId, id), { kind: 'live', live: true });
  const keys = Object.keys(entry.fields);
  if (keys.length > 0) {
    const send = (some: string[], probe: boolean) => {
      const fields = Object.fromEntries(some.map((k) => [k, entry.fields[k]]));
      const parts = some.map((k) => `field:${k}`);
      return attempt(entry, parts, () => w.update(container, userId, id, fields, wasOf(entry)), { kind: 'fields', fields }, probe);
    };
    const groups = [...new Set(keys.map((k) => togetherWith(container, k)))];
    // Refused together, each goes on its own: a taken name does not take the notes with it.
    if ((await send(keys, groups.length > 1)) !== undefined && groups.length > 1) {
      for (const g of groups) {
        const some = keys.filter((k) => togetherWith(container, k) === g && k in entry.fields);
        if (some.length > 0) await send(some, false);
      }
    }
  }
  if (entry.live === false) await attempt(entry, ['live'], () => w.remove(container, userId, id), { kind: 'live', live: false });
  if (isEmpty(entry) && entries.get(id) === entry) {
    entries.delete(id);
    touch(entry);
  }
}

/* ── what lib/unsaved.ts asks ────────────────────────────────────────── */

export const isContainerEntry = (e: object): e is ContainerEntry => 'container' in e;

/** What waits, oldest first, for the count and the line. */
export const waitingContainers = (userId: string | null): ContainerEntry[] =>
  [...entries.values()].filter((e) => e.userId === userId);

export const unsavedContainerIds = (): string[] => [...entries.keys()];

const listsOf = (e: ContainerEntry): Fields =>
  Object.fromEntries(LISTS[e.container].filter((l) => l in e.fields).map((l) => [l, e.fields[l]]));

/** Take up records left by pages that are gone: each part as it was last set. */
export function adoptContainers(userId: string, found: ContainerEntry[]): void {
  for (const next of [...found].sort((a, b) => a.since - b.since)) {
    const isList = (part: string) => LISTS[next.container].includes(part.slice(6));
    // A list is what was put in and taken out, and stands beside a later one.
    for (const [part, at] of Object.entries(next.at)) {
      if (!isList(part) && (wrote.get(slot(next.id, part)) ?? -1) > at) drop(next, part);
    }
    const mine = entries.get(next.id);
    if (isEmpty(next) || (mine && mine.userId !== userId)) continue;
    if (!mine) entries.set(next.id, next);
    else {
      const older = next.since < mine.since;
      const [first, second] = older ? [next, mine] : [mine, next];
      const lists = mergeLists(mine.container, first.fields, first.known, { ...listsOf(first), ...listsOf(second) });
      const both = { ...listsOf(second), ...lists };
      mine.create ??= next.create;
      mine.since = Math.min(mine.since, next.since);
      mine.notBefore = Math.max(mine.notBefore, next.notBefore);
      for (const [f, values] of Object.entries(next.known)) {
        mine.known[f] = older ? [...values, ...(mine.known[f] ?? [])] : [...(mine.known[f] ?? []), ...values];
      }
      for (const [part, at] of Object.entries(next.at)) {
        if (!isList(part) && (mine.at[part] ?? -1) > at) continue;
        mine.at[part] = at;
        if (part === 'live') mine.live = next.live;
        else if (part.startsWith('field:')) mine.fields[part.slice(6)] = next.fields[part.slice(6)];
      }
      Object.assign(mine.fields, both);
    }
    touch(entries.get(next.id)!);
  }
}

function forget(id: string): void {
  entries.delete(id);
  for (const key of newest.keys()) if (key.startsWith(`${id}|`)) newest.delete(key);
  for (const [key, list] of waiters) {
    if (!key.startsWith(`${id}|`)) continue;
    waiters.delete(key);
    for (const w of list) w.resolve();
  }
}

export function discardContainers(userId: string): void {
  for (const e of waitingContainers(userId)) forget(e.id);
  for (const set of [...flights.values()]) {
    for (const f of [...set]) {
      if (f.entry.userId !== userId) continue;
      land(f);
      forget(f.entry.id);
      creating.delete(f.entry.id);
    }
  }
}

export function clearContainers(): void {
  for (const id of [...entries.keys()]) forget(id);
  for (const set of flights.values()) for (const f of set) clearTimeout(f.timer);
  flights.clear();
  newest.clear();
  wrote.clear();
  tried.clear();
  creating.clear();
}
