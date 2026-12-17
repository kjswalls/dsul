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
  itemId: (args: PinnedArgs) => string | null;
  /**
   * Fill every default the action would read from the store at call time, so
   * the replay acts on the same day and field the display pass did, whatever
   * the person has looked at since. `null` refuses the call outright (an
   * argument shape this verb is not queued for, e.g. a notes edit).
   */
  pin: (args: readonly unknown[], ctx: PinContext) => PinnedArgs | null;
  /** The slice of `row` this verb reads and writes, for the pinned arguments. */
  facet: (row: Item, args: PinnedArgs, ctx: FacetContext) => Facet;
}

export interface PinContext {
  /** The planner's selected date when the verb was called. */
  selectedDate: Date;
}

export interface FacetContext {
  /** The YYYY-MM-DD day a Date argument names, in the user's timezone. */
  dateStr: (date: Date) => string;
}

/**
 * Fields a queued title-or-field edit may carry. Phase 1 queues the rename
 * only; phases 3 and 4 widen it (time, duration, project). NEVER notes: losing
 * typed text is the one conflict that hurts, and nobody needs notes in the
 * first two seconds (Kirby, 2026-12-17).
 */
export const QUEUED_EDIT_FIELDS: ReadonlySet<string> = new Set(['title']);

const datesOf = (row: Item, key: 'completedDates' | 'skippedDates'): readonly string[] =>
  ((row as unknown as Record<string, unknown>)[key] as string[] | undefined) ?? [];

/** Completion, skip and count on one day, plus a one-off task's status. */
function dayFacet(row: Item, dateStr: string): Facet {
  const counts = (row as { dailyCounts?: Record<string, number> }).dailyCounts;
  return {
    // The day itself: should the timezone change between the two passes, the
    // same Date names another day, and the facet no longer matches either side.
    day: dateStr,
    done: datesOf(row, 'completedDates').includes(dateStr),
    skipped: datesOf(row, 'skippedDates').includes(dateStr),
    count: counts?.[dateStr] ?? null,
    status: (row as { status?: string }).status ?? null,
  };
}

const pinDate = (value: unknown, ctx: PinContext): Date =>
  value instanceof Date ? value : ctx.selectedDate;

function pickFields(row: Item, keys: readonly string[]): Facet {
  const out: Facet = {};
  const r = row as unknown as Record<string, unknown>;
  for (const k of keys) out[k] = r[k] ?? null;
  return out;
}

function pinEdit(args: readonly unknown[]): PinnedArgs | null {
  const [id, updates, ...rest] = args;
  if (typeof id !== 'string' || !updates || typeof updates !== 'object') return null;
  const keys = Object.keys(updates);
  if (keys.length === 0 || keys.some((k) => !QUEUED_EDIT_FIELDS.has(k))) return null;
  return [id, { ...(updates as Record<string, unknown>) }, ...rest];
}

const editFacet = (row: Item, args: PinnedArgs): Facet =>
  pickFields(row, Object.keys(args[1] as Record<string, unknown>));

const firstId = (args: PinnedArgs): string | null => (typeof args[0] === 'string' ? args[0] : null);

/**
 * The verbs the preview queues, by store action name. DENY BY DEFAULT still
 * holds for everything else (lib/preview-write-guard.ts). Adding one here is
 * a decision that the verb's whole effect is captured by its facet, that its
 * every write goes through planner-store's held item doors, and that running
 * it again on fresh rows means the same thing; the test in
 * tests/unit/preview-intents.test.ts pins the list.
 */
export const QUEUED_VERBS: Readonly<Record<string, QueuedVerbSpec>> = {
  // (id, status?, date?) — a one-off's toggle direction is read from the row,
  // so the status is pinned to what the display pass made it (see pinTarget).
  toggleTaskStatus: {
    itemId: firstId,
    pin: (args, ctx) => (typeof args[0] === 'string' ? [args[0], args[1], pinDate(args[2], ctx)] : null),
    facet: (row, args, ctx) => dayFacet(row, ctx.dateStr(args[2] as Date)),
  },
  // (id, status, count?, date?) — explicit status, idempotent per day.
  toggleHabitStatus: {
    itemId: firstId,
    pin: (args, ctx) =>
      typeof args[0] === 'string' && typeof args[1] === 'string'
        ? [args[0], args[1], args[2], pinDate(args[3], ctx)]
        : null,
    facet: (row, args, ctx) => dayFacet(row, ctx.dateStr(args[3] as Date)),
  },
  // (id, skipped, date?) — a habit's skip goes on to toggleHabitStatus inside
  // the same pass, which is not queued twice (planner-store's nesting rule).
  setItemSkipped: {
    itemId: firstId,
    pin: (args, ctx) =>
      typeof args[0] === 'string' && typeof args[1] === 'boolean' ? [args[0], args[1], pinDate(args[2], ctx)] : null,
    facet: (row, args, ctx) => dayFacet(row, ctx.dateStr(args[2] as Date)),
  },
  updateTask: { itemId: firstId, pin: pinEdit, facet: editFacet },
  updateHabit: { itemId: firstId, pin: pinEdit, facet: editFacet },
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

export interface PreviewIntent {
  verb: string;
  args: PinnedArgs;
  itemId: string;
  /** For the note when it is dropped. The title as the cache showed it. */
  title: string;
  before: Facet;
  target: Facet;
}

export type ReplayOutcome = 'applied' | 'already' | 'changed' | 'gone';

export interface ReplaySkip {
  itemId: string;
  title: string;
  reason: 'changed' | 'gone';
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
 * Queue one intent. Refused (false) past the cap or for another account's
 * queue, and a verb that changed nothing on the cached row is not queued
 * (true: nothing to refuse, nothing to replay).
 */
export function recordIntent(userId: string, intent: PreviewIntent): boolean {
  const s = usePreviewIntents.getState();
  const intents = s.userId === userId ? s.intents : [];
  if (facetsEqual(intent.before, intent.target)) return true;
  if (intents.length >= MAX_PREVIEW_INTENTS) return false;
  usePreviewIntents.setState({ userId, intents: [...intents, intent] });
  return true;
}

export function hasRoomForIntent(userId: string): boolean {
  const s = usePreviewIntents.getState();
  return s.userId !== userId || s.intents.length < MAX_PREVIEW_INTENTS;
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
  facetCtx: FacetContext,
): ReplayOutcome {
  if (!row) return 'gone';
  const spec = QUEUED_VERBS[intent.verb];
  if (!spec) return 'gone';
  const now = spec.facet(row, intent.args, facetCtx);
  if (facetsEqual(now, intent.target)) return 'already';
  if (!facetsEqual(now, intent.before)) return 'changed';
  return 'applied';
}

export function __resetPreviewIntentsForTests(): void {
  clearPreviewIntents();
}
