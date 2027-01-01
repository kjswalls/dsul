/**
 * preview-intents — what the person did to the cached planner, held until the
 * fresh load lands (memory/plans/interactive-preview.md).
 *
 * While the preview shows this browser's copy of the last session, a few verbs
 * (QUEUED_VERBS below) are allowed to run. Each runs TWICE:
 *
 * 1. the DISPLAY pass, at once, on the cached rows, so the tick or rename shows
 *    the moment it is made. It sends nothing to the server and records no
 *    history: planner-store holds every write door shut for its length.
 * 2. the REPLAY, once fresh data has landed: the same verb, with the arguments
 *    pinned at the display pass, run through the real store action against the
 *    fresh row. This is the only pass that writes.
 *
 * Between the two, the intent remembers the slice of the row the verb is about
 * (its FACET) as the cache had it before the verb ran, and as the verb left
 * it. At replay the row as it now stands decides:
 *
 * - already what the verb made it   → nothing to do, silently ("already")
 * - still what the cache said       → replay the verb ("applied")
 * - something else                  → another device changed it since the
 *                                     cache was saved; the other device wins
 *                                     and the intent is dropped ("changed")
 * - not there at all                → deleted elsewhere ("gone")
 *
 * Nothing here imports the planner store: planner-store imports this.
 */
import { create } from 'zustand';
import type { Item } from './planner-types';

/** The facet of one row that one verb is about. Plain JSON-ish values only. */
export type Facet = Record<string, unknown>;

/** Pinned arguments: exactly what the replay will pass to the real action. */
export type PinnedArgs = readonly unknown[];

export interface QueuedVerbSpec {
  /** The item the verb acts on, or null when the arguments name none. */
  itemId: (args: readonly unknown[]) => string | null;
  /**
   * Fill every default the action would read from the store at call time, so
   * the replay acts on the same day and field the display pass did, whatever
   * the person has looked at since. `null` refuses the call outright (an
   * argument shape this verb is not queued for, e.g. a notes edit).
   */
  pin: (args: readonly unknown[], row: Item, ctx: PinContext) => PinnedArgs | null;
  /**
   * The YYYY-MM-DD day the pinned call acts on, resolved at the display pass, or
   * null when it acts on no day (an edit, a one-off task's status). The facet and
   * the replay both use THIS string, never the Date again: the timezone can land
   * between the two passes, and the same Date would then name another day.
   */
  day: (args: PinnedArgs, row: Item, ctx: PinContext) => string | null;
  /** Index of the Date argument the replay re-aims at `day`, if any. */
  dateArg?: number;
  /** What the verb is about, for coalescing a chain on one item (see recordIntent). */
  family: (args: PinnedArgs, day: string | null) => string;
  /** The slice of `row` this verb reads and writes. */
  facet: (row: Item, args: PinnedArgs, day: string | null, ctx: FacetContext) => Facet;
}

export interface FacetContext {
  /**
   * Whether `row` ticks per day (a habit, a recurring item, a habit's step) rather
   * than by its scalar status. The store answers: a step's rule is its parent's.
   */
  perDay: (row: Item) => boolean;
  /**
   * Another row as the store holds it now, for a verb whose facet spans several
   * rows (a reorder: the order of every row it puts in sequence).
   */
  rowOf: (id: string) => Item | undefined;
  /** Whether the item is a goal's milestone (its startDate is a target date). */
  isMilestone: (id: string) => boolean;
}

/**
 * What decides whether a row may be MOVED at all (lib/row-moves.ts: never a
 * finished, recurring or milestone row to the next day or the braindump). The
 * place facet does not hold these, so a move is also checked against them: if
 * another device changed one since the cache (finished it, made it repeat, made
 * it a milestone), the move is dropped as changed rather than replayed past the
 * gate it was allowed under.
 */
export function moveGuardOf(row: Item, ctx: FacetContext): Facet {
  const r = row as { status?: string; repeatFrequency?: string };
  return {
    kind: kindOf(row),
    status: r.status ?? null,
    repeat: r.repeatFrequency && r.repeatFrequency !== 'none' ? r.repeatFrequency : null,
    milestone: ctx.isMilestone(row.id),
  };
}

export interface PinContext extends FacetContext {
  /** The planner's selected date when the verb was called. */
  selectedDate: Date;
  /** The YYYY-MM-DD day a Date names, in the user's timezone as it stands. */
  dateStr: (date: Date) => string;
}

/**
 * Fields a queued title-or-field edit may carry. Phase 1 queues the rename
 * only; phases 3 and 4 widen it (time, duration, project). NEVER notes: losing
 * typed text is the one conflict that hurts, and nobody needs notes in the
 * first two seconds (Kirby, 2026-12-17).
 */
export const QUEUED_EDIT_FIELDS: ReadonlySet<string> = new Set(['title', 'project', 'startTime', 'duration', 'timeBucket']);

/**
 * Where a row sits: its day, bucket, clock time and length. Every verb that
 * moves a row (a drag, the row's Next day and Braindump keys, a resize) is
 * about this ONE facet, so a drag then a resize then another drag is one chain,
 * judged from where the cache had the row to where the last step left it.
 * Judged as separate facets, the resize would find its `before` moved by the
 * drag replayed ahead of it and report a conflict that is the person's own.
 */
export const PLACE_FIELDS = ['startDate', 'isScheduled', 'timeBucket', 'startTime', 'duration', 'inProjectBlock'] as const;
const PLACE_SET: ReadonlySet<string> = new Set(PLACE_FIELDS);

const datesOf = (row: Item, key: 'completedDates' | 'skippedDates'): readonly string[] =>
  ((row as unknown as Record<string, unknown>)[key] as string[] | undefined) ?? [];

/**
 * Which row this is, as a write would address it. A type changed elsewhere (the
 * id is kept) makes the row another thing, and the verb's write a no-op.
 */
const kindOf = (row: Item): string => {
  const r = row as { type: string; customType?: string };
  return r.type === 'custom' ? `custom:${r.customType ?? ''}` : r.type;
};

/**
 * A per-day row's facet is that day's completion, skip and count, and never the
 * scalar status, which the last toggle on ANY day overwrites. A one-off's facet is
 * its status.
 */
function dayFacet(row: Item, day: string | null, ctx: FacetContext): Facet {
  const perDay = ctx.perDay(row);
  if (!perDay) return { kind: kindOf(row), perDay, status: (row as { status?: string }).status ?? null };
  const counts = (row as { dailyCounts?: Record<string, number> }).dailyCounts;
  return {
    kind: kindOf(row),
    perDay,
    day,
    done: day != null && datesOf(row, 'completedDates').includes(day),
    skipped: day != null && datesOf(row, 'skippedDates').includes(day),
    count: day != null ? (counts?.[day] ?? null) : null,
  };
}

const pinDate = (value: unknown, ctx: PinContext): Date =>
  value instanceof Date ? value : ctx.selectedDate;

function pickFields(row: Item, keys: readonly string[]): Facet {
  const out: Facet = { kind: kindOf(row) };
  const r = row as unknown as Record<string, unknown>;
  for (const k of keys) out[k] = r[k] ?? null;
  return out;
}

/** The day part of a stored startDate (legacy rows hold a full ISO string). */
const dayPart = (v: unknown): unknown => (typeof v === 'string' ? v.slice(0, 10) : v);

function placeFacet(row: Item): Facet {
  const out = pickFields(row, PLACE_FIELDS);
  out.startDate = dayPart(out.startDate);
  out.isScheduled = out.isScheduled === true;
  out.inProjectBlock = out.inProjectBlock === true;
  return out;
}

function pinEdit(args: readonly unknown[]): PinnedArgs | null {
  const [id, updates, ...rest] = args;
  if (typeof id !== 'string' || !updates || typeof updates !== 'object') return null;
  const keys = Object.keys(updates);
  if (keys.length === 0 || keys.some((k) => !QUEUED_EDIT_FIELDS.has(k))) return null;
  // One facet per edit: a title with a time would be two things to judge.
  const place = keys.filter((k) => PLACE_SET.has(k)).length;
  if (place > 0 && place < keys.length) return null;
  return [id, { ...(updates as Record<string, unknown>) }, ...rest];
}

/**
 * One edit as the queue takes it: where the row sits as one part, and every
 * other field as a part of its own, since a queued edit is judged on one facet
 * (pinEdit refuses a mix) and a title should not be dropped because the
 * project beside it changed elsewhere. The item panel's autosave sends whatever
 * was touched in one write; while the cached planner shows it sends these parts
 * instead (components/planner/item-dialog.tsx).
 */
export function splitEditForPreview<T extends object>(updates: T): T[] {
  const place: Record<string, unknown> = {};
  const parts: Record<string, unknown>[] = [];
  for (const [k, v] of Object.entries(updates)) {
    if (PLACE_SET.has(k)) place[k] = v;
    else parts.push({ [k]: v });
  }
  if (Object.keys(place).length > 0) parts.push(place);
  return parts as T[];
}

const editKeys = (args: PinnedArgs) => Object.keys(args[1] as Record<string, unknown>).sort();
const isPlaceEdit = (args: PinnedArgs) => editKeys(args).every((k) => PLACE_SET.has(k));

const EDIT_SPEC: QueuedVerbSpec = {
  itemId: (args) => (typeof args[0] === 'string' ? args[0] : null),
  pin: pinEdit,
  day: () => null,
  family: (args) => (isPlaceEdit(args) ? 'place' : `fields:${editKeys(args).join(',')}`),
  facet: (row, args) => (isPlaceEdit(args) ? placeFacet(row) : pickFields(row, editKeys(args))),
};

const firstId = (args: readonly unknown[]): string | null => (typeof args[0] === 'string' ? args[0] : null);

/** A verb that moves one row: pinned as called, judged on PLACE. */
const PLACE_SPEC: QueuedVerbSpec = {
  itemId: firstId,
  pin: (args) => (typeof args[0] === 'string' ? [...args] : null),
  day: () => null,
  family: () => 'place',
  facet: (row) => placeFacet(row),
};

const sequenceOf = (args: readonly unknown[]): string[] | null =>
  Array.isArray(args[0]) && args[0].length > 0 && args[0].every((id) => typeof id === 'string')
    ? (args[0] as string[])
    : null;

/**
 * reorderItems(sequence, label?): the order of every row in the sequence. Keyed
 * on the set of rows, so two reorders of one list are one chain; the item it
 * names (for "gone" and the note) is the set's first id.
 */
const REORDER_SPEC: QueuedVerbSpec = {
  // The same row for every reorder of one list, whatever order it was passed
  // in, so the key (`${itemId}|${family}`) joins them into one chain.
  itemId: (args) => sequenceOf(args)?.slice().sort()[0] ?? null,
  pin: (args) => {
    const seq = sequenceOf(args);
    return seq ? [[...seq], args[1]] : null;
  },
  day: () => null,
  family: (args) => `order:${[...(args[0] as string[])].sort().join(',')}`,
  facet: (_row, args, _day, ctx) => ({
    orders: (args[0] as string[])
      .slice()
      .sort()
      .map((id) => (ctx.rowOf(id) as { order?: number } | undefined)?.order ?? null),
  }),
};
const dayAt = (i: number) => (args: PinnedArgs, _row: Item, ctx: PinContext) =>
  args[i] instanceof Date ? ctx.dateStr(args[i] as Date) : null;
const dayFamily = (_args: PinnedArgs, day: string | null) => `day:${day ?? 'status'}`;
const dayFacetOf = (row: Item, _args: PinnedArgs, day: string | null, ctx: FacetContext) => dayFacet(row, day, ctx);

/**
 * The verbs the preview queues, by store action name. DENY BY DEFAULT still
 * holds for everything else (lib/preview-write-guard.ts). Adding one here is
 * a decision that the verb's whole effect is captured by its facet, that its
 * every write goes through planner-store's held item doors, and that running
 * it again on fresh rows means the same thing; the test in
 * tests/unit/preview-intents.test.ts pins the list.
 */
export const QUEUED_VERBS: Readonly<Record<string, QueuedVerbSpec>> = {
  // (id, status?, date?). A per-day row ticks a day: the date is pinned. A
  // one-off is called with no date on purpose (its event's day is its
  // startDate, not the selected week's anchor), so a missing date stays missing,
  // and its toggle direction is pinned as the status it reached (pinTarget).
  toggleTaskStatus: {
    itemId: firstId,
    pin: (args, row, ctx) =>
      typeof args[0] === 'string'
        ? [args[0], args[1], ctx.perDay(row) ? pinDate(args[2], ctx) : args[2]]
        : null,
    day: (args, row, ctx) => (ctx.perDay(row) && args[2] instanceof Date ? ctx.dateStr(args[2]) : null),
    dateArg: 2,
    family: dayFamily,
    facet: dayFacetOf,
  },
  // (id, status, count?, date?): explicit status, idempotent per day.
  toggleHabitStatus: {
    itemId: firstId,
    pin: (args, _row, ctx) =>
      typeof args[0] === 'string' && typeof args[1] === 'string'
        ? [args[0], args[1], args[2], pinDate(args[3], ctx)]
        : null,
    day: dayAt(3),
    dateArg: 3,
    family: dayFamily,
    facet: dayFacetOf,
  },
  // (id, skipped, date?). A habit's skip goes on to toggleHabitStatus inside the
  // same pass, which is not queued twice (planner-store's nesting rule).
  setItemSkipped: {
    itemId: firstId,
    pin: (args, _row, ctx) =>
      typeof args[0] === 'string' && typeof args[1] === 'boolean' ? [args[0], args[1], pinDate(args[2], ctx)] : null,
    day: dayAt(2),
    dateArg: 2,
    family: dayFamily,
    facet: dayFacetOf,
  },
  // (id, from, to): explicit, idempotent, and about one occurrence.
  moveItemDay: {
    itemId: firstId,
    pin: (args) => (typeof args[0] === 'string' && typeof args[1] === 'string' ? [...args] : null),
    day: (args) => args[1] as string,
    family: (args) => `moved:${args[1] as string}`,
    facet: (row, args) => ({ kind: kindOf(row), movedTo: row.movedDates?.[args[1] as string] ?? null }),
  },
  updateTask: EDIT_SPEC,
  updateHabit: EDIT_SPEC,
  // Phase 3: a drag's drop, the row's Next day / Reschedule / Braindump keys, a
  // resize (updateTask/updateHabit with startTime, duration, timeBucket) and a
  // reorder. Group drops, pausing, a project block (it reads the selected day
  // at call time, so it could not be pinned) and filing into a container stay refused.
  scheduleTask: PLACE_SPEC,
  assignTaskToBucket: PLACE_SPEC,
  unscheduleTask: PLACE_SPEC,
  moveTaskToDate: PLACE_SPEC,
  scheduleHabit: PLACE_SPEC,
  assignHabitToBucket: PLACE_SPEC,
  reorderItems: REORDER_SPEC,
};

export const QUEUED_VERB_NAMES: ReadonlySet<string> = new Set(Object.keys(QUEUED_VERBS));

/**
 * A toggle whose direction the action reads from the row must replay as the
 * END STATE the display pass reached, not as another toggle. Only the one-off
 * branch of toggleTaskStatus reads a direction, and it is the only branch that
 * moves the scalar status (the recurring branch is per-date), so a status the
 * display pass moved is pinned as the explicit argument.
 */
export function pinTarget(verb: string, args: PinnedArgs, before: Facet, target: Facet): PinnedArgs {
  if (verb !== 'toggleTaskStatus' || args[1] !== undefined) return args;
  if (target.status == null || facetsEqual({ s: before.status }, { s: target.status })) return args;
  return [args[0], target.status, args[2]];
}

export interface IntentStep {
  verb: string;
  args: PinnedArgs;
}

/**
 * One item's change to one facet: the facet as the cache had it before the
 * first step, as the last step left it, and every step in order. A chain on the
 * same facet (tick, then untick) is one intent, judged once from its first
 * `before` to its last `target`: judged step by step, a chain could revert a
 * change another device made (the phone ticks it, this tab ticked and unticked
 * it: step one reads as already done, and step two would untick the phone's).
 */
export interface PreviewIntent {
  /** `${itemId}|${family}`: what coalesces. */
  key: string;
  itemId: string;
  /** For the note when it is dropped. The title as the cache showed it. */
  title: string;
  /** The day the steps act on (see QueuedVerbSpec.day), or null. */
  day: string | null;
  /** The verb whose facet judges the intent; every step shares its family. */
  facetVerb: string;
  before: Facet;
  target: Facet;
  steps: IntentStep[];
  /** When the first step was made (ms). An intent past the edit max age expires. */
  at: number;
  /**
   * A move's moveGuardOf, as the CACHE had the row (before any step on the
   * item ran its display pass). Judged against the fresh row as it LANDED,
   * before anything was replayed onto it.
   */
  guard?: Facet;
}

export type ReplayOutcome = 'applied' | 'already' | 'changed' | 'gone' | 'expired';

/** What an intent did, in the person's words (the note names it). */
export type IntentWhat = 'tick' | 'untick' | 'skip' | 'unskip' | 'rename' | 'move' | 'resize' | 'reorder' | 'change';

export interface ReplaySkip {
  itemId: string;
  title: string;
  reason: 'changed' | 'gone' | 'expired';
  what: IntentWhat;
  /** Put the person's own back: offered for a change that waited to be saved and gave way (lib/unsaved.ts). */
  useMine?: () => void;
  /** A project, routine, season or goal: it has no row to say it on, and nothing for "Show" to open. */
  container?: true;
}

/** Read what an intent did off its facets: the note says "your tick", not "your change", where it can. */
export function describeIntent(intent: Pick<PreviewIntent, 'before' | 'target'>): IntentWhat {
  const { before, target } = intent;
  if ('title' in target && target.title !== before.title) return 'rename';
  if ('orders' in target) return 'reorder';
  if ('movedTo' in target) return 'move';
  if ('timeBucket' in target && 'startDate' in target) {
    const moved = PLACE_FIELDS.some((k) => k !== 'duration' && !facetsEqual({ v: before[k] }, { v: target[k] }));
    return moved ? 'move' : 'resize';
  }
  if (target.perDay === true) {
    if (target.done !== before.done) return target.done ? 'tick' : 'untick';
    if (target.skipped !== before.skipped) return target.skipped ? 'skip' : 'unskip';
    return 'change';
  }
  if ('status' in target && target.status !== before.status) {
    return target.status === 'completed' || target.status === 'done' ? 'tick' : 'untick';
  }
  return 'change';
}

export interface ReplayResult {
  userId: string;
  at: number;
  applied: number;
  skipped: ReplaySkip[];
}

/** At most this many intents wait; past it a verb is refused, as before. */
export const MAX_PREVIEW_INTENTS = 200;

interface PreviewIntentsState {
  /** The account the queue belongs to. A queue never crosses accounts. */
  userId: string | null;
  intents: PreviewIntent[];
  /** The last landing's replay, for the sync line's note (phase 2). */
  lastReplay: ReplayResult | null;
}

export const usePreviewIntents = create<PreviewIntentsState>(() => ({
  userId: null,
  intents: [],
  lastReplay: null,
}));

/** How long an offer to put one's own back stays up. */
export const USE_MINE_MS = 30_000;

/** Those whose note has been up and is down again: pressed, closed, or run out. */
const answered = new WeakSet<ReplaySkip>();
export const answerSkips = (skips: readonly ReplaySkip[]): void => skips.forEach((s) => answered.add(s));

/** Whether a note has still to be read: it is the only word on something the person lost. */
export const isOpenSkip = (s: ReplaySkip): boolean => (!!s.useMine || s.reason === 'gone') && !answered.has(s);

/**
 * Say, where a replay's are said, that changes made here were not kept because
 * another device's stood. An earlier one not read yet is said again with them,
 * however long ago it was, since a newer report takes the place of the one before.
 */
export function reportNotKept(userId: string, skipped: readonly ReplaySkip[]): void {
  const last = usePreviewIntents.getState().lastReplay;
  const at = Math.max(Date.now(), (last?.at ?? 0) + 1);
  const open =
    last?.userId === userId
      ? last.skipped.filter((s) => isOpenSkip(s) && !skipped.some((n) => n.itemId === s.itemId))
      : [];
  usePreviewIntents.setState({ lastReplay: { userId, at, applied: 0, skipped: [...open, ...skipped] } });
}

/** Equality for facets: null and undefined are the same "not set". */
export function facetsEqual(a: Facet, b: Facet): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const x = a[k] ?? null;
    const y = b[k] ?? null;
    if (x === y) continue;
    if (JSON.stringify(x) !== JSON.stringify(y)) return false;
  }
  return true;
}

/**
 * Queue one step. A step on a facet already queued for the item joins that
 * intent (its target moves on; a chain that ends where it began is dropped, with
 * nothing to replay). Refused (false) past the cap; a step that changed nothing
 * on the cached row is not queued (true: nothing to refuse, nothing to replay).
 */
export function recordIntent(userId: string, intent: PreviewIntent): boolean {
  const s = usePreviewIntents.getState();
  const intents = s.userId === userId ? s.intents : [];
  const at = intents.findIndex((i) => i.key === intent.key);
  if (at >= 0) {
    const was = intents[at];
    const merged: PreviewIntent = { ...was, target: intent.target, steps: [...was.steps, ...intent.steps] };
    const next = facetsEqual(merged.before, merged.target)
      ? intents.filter((_, i) => i !== at)
      : intents.map((i, n) => (n === at ? merged : i));
    usePreviewIntents.setState({ userId, intents: next });
    return true;
  }
  if (facetsEqual(intent.before, intent.target)) return true;
  if (intents.length >= MAX_PREVIEW_INTENTS) return false;
  usePreviewIntents.setState({ userId, intents: [...intents, intent] });
  return true;
}

export function hasRoomForIntent(userId: string, key?: string): boolean {
  const s = usePreviewIntents.getState();
  if (s.userId !== userId || s.intents.length < MAX_PREVIEW_INTENTS) return true;
  // A step that joins a queued intent (an untick after a tick) takes no room.
  return key !== undefined && s.intents.some((i) => i.key === key);
}

/** Take the queue for `userId`, emptying it. Another account's queue is dropped. */
export function takeIntents(userId: string): PreviewIntent[] {
  const s = usePreviewIntents.getState();
  const mine = s.userId === userId ? s.intents : [];
  usePreviewIntents.setState({ userId, intents: [] });
  return mine;
}

/** Sign-out, account switch: nothing queued survives. */
export function clearPreviewIntents(): void {
  usePreviewIntents.setState({ userId: null, intents: [], lastReplay: null });
}

/** What replaying one intent against `row` (the row as it stands now) should do. */
export function judgeIntent(
  intent: PreviewIntent,
  row: Item | undefined,
  ctx: FacetContext,
  opts: { now?: number; maxAgeMs?: number } = {},
): ReplayOutcome {
  if (opts.maxAgeMs != null && (opts.now ?? Date.now()) - intent.at >= opts.maxAgeMs) return 'expired';
  if (!row) return 'gone';
  const spec = QUEUED_VERBS[intent.facetVerb];
  if (!spec) return 'gone';
  const now = spec.facet(row, intent.steps[0].args, intent.day, ctx);
  if (facetsEqual(now, intent.target)) return 'already';
  if (!facetsEqual(now, intent.before)) return 'changed';
  return 'applied';
}

export function __resetPreviewIntentsForTests(): void {
  clearPreviewIntents();
}
