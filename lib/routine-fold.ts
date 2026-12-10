import { TIME_BUCKET_RANGES, type Routine, type TimeBucket } from '@/lib/planner-types';
import { isRowCompletedOn, isRowSkippedOn, type CompletedAs, type SortableRow } from '@/lib/sort-rows';

/**
 * A routine's rows on a day list, folded into one row (Kirby's pick A,
 * 2026-12-05): "Daily Chinese · 1 of 5 · next: Hack Chinese" sits among the
 * habits, and a click unfolds its members in the routine's own order.
 *
 * A VIEW, never a write: the fold changes where rows are drawn and nothing
 * about them. Ticking stays on the members, so the folded row's ring is
 * progress and never a "tick all".
 *
 * Membership follows lib/grouping.ts's routine grouping exactly: ONE row, ONE
 * place. An item in two routines folds into the first that claims it, in store
 * order, so it is never drawn twice.
 *
 * A routine folds only when at least {@link MIN_FOLD} of its members are on the
 * day. One row under a fold is a click to see one row.
 */
export const MIN_FOLD = 2;

interface Claim {
  routine: Routine;
  rank: number;
}

/** Which routine each item folds into, and its place in that routine. */
function claimsOf(routines: readonly Routine[]): Map<string, Claim> {
  const claims = new Map<string, Claim>();
  for (const routine of routines) {
    routine.itemIds.forEach((id, rank) => {
      if (!claims.has(id)) claims.set(id, { routine, rank });
    });
  }
  return claims;
}

/**
 * The item ids that fold on this list: members of a routine that has at least
 * {@link MIN_FOLD} rows here. Day × List asks it first, so a routine's tasks
 * join its habits instead of splitting the routine across two sections.
 */
export function foldedItemIds(rows: readonly SortableRow[], routines: readonly Routine[]): Set<string> {
  const claims = claimsOf(routines);
  const byRoutine = new Map<string, string[]>();
  for (const row of rows) {
    const claim = claims.get(row.item.id);
    if (!claim) continue;
    const list = byRoutine.get(claim.routine.id) ?? [];
    list.push(row.item.id);
    byRoutine.set(claim.routine.id, list);
  }
  const out = new Set<string>();
  for (const ids of byRoutine.values()) {
    if (ids.length >= MIN_FOLD) ids.forEach((id) => out.add(id));
  }
  return out;
}

export type FoldEntry<T extends SortableRow> =
  | { kind: 'row'; row: T }
  /** `rows` empty: a paused routine, asleep in its place (see foldRoutines' `asleep`). */
  | { kind: 'routine'; routine: Routine; rows: T[] };

/**
 * One section's rows with its routines folded.
 *
 * `rows` arrive already ordered (orderRows: the Ordering, then the sink). Loose
 * rows keep that order. Each routine's members are put in the ROUTINE's order,
 * the only order a routine has. A fold sits after the section's open loose
 * rows and before its settled ones, and a fold whose every member is settled
 * sinks to the very end, the way a finished row does.
 */
export function foldRoutines<T extends SortableRow>(
  rows: readonly T[],
  routines: readonly Routine[],
  dateStr: string | null,
  completedAs: CompletedAs = (row, d) => isRowCompletedOn(row, d) || isRowSkippedOn(row, d),
  /**
   * Paused routines that keep their place here, asleep (DayItems'
   * `asleepRoutines`): each is a fold with no rows, drawn by RoutineFold as one
   * quiet row, after everything else in the section. Only those that fold
   * (`routines`) and have no rows of their own here.
   */
  asleep: readonly Routine[] = [],
): FoldEntry<T>[] {
  const folded = foldedItemIds(rows, routines);
  const sleeping: FoldEntry<T>[] = asleep
    .filter((r) => routines.some((f) => f.id === r.id) && !rows.some((row) => r.itemIds.includes(row.item.id)))
    .map((routine) => ({ kind: 'routine', routine, rows: [] }));
  if (folded.size === 0) return [...rows.map((row): FoldEntry<T> => ({ kind: 'row', row })), ...sleeping];

  const claims = claimsOf(routines);
  const members = new Map<string, T[]>();
  const openLoose: T[] = [];
  const settledLoose: T[] = [];
  for (const row of rows) {
    if (folded.has(row.item.id)) {
      const id = claims.get(row.item.id)!.routine.id;
      members.set(id, [...(members.get(id) ?? []), row]);
    } else if (completedAs(row, dateStr)) settledLoose.push(row);
    else openLoose.push(row);
  }

  const openFolds: FoldEntry<T>[] = [];
  const settledFolds: FoldEntry<T>[] = [];
  for (const routine of routines) {
    const list = members.get(routine.id);
    if (!list) continue;
    list.sort((a, b) => claims.get(a.item.id)!.rank - claims.get(b.item.id)!.rank);
    const entry: FoldEntry<T> = { kind: 'routine', routine, rows: list };
    (list.every((r) => completedAs(r, dateStr)) ? settledFolds : openFolds).push(entry);
  }

  const asRows = (list: T[]): FoldEntry<T>[] => list.map((row) => ({ kind: 'row', row }));
  return [...asRows(openLoose), ...openFolds, ...asRows(settledLoose), ...settledFolds, ...sleeping];
}

export interface FoldProgress<T extends SortableRow> {
  done: number;
  skipped: number;
  total: number;
  /** The first member, in routine order, still open; null once all are through. */
  next: T | null;
  /** Every member done or skipped. */
  finished: boolean;
  /** Minutes still to go: the durations of the open members. */
  minutesLeft: number;
}

/** How far through a folded routine the day is. Read live, never held. */
export function foldProgress<T extends SortableRow>(rows: readonly T[], dateStr: string | null): FoldProgress<T> {
  let done = 0;
  let skipped = 0;
  let minutesLeft = 0;
  let next: T | null = null;
  for (const row of rows) {
    if (isRowCompletedOn(row, dateStr)) done++;
    else if (isRowSkippedOn(row, dateStr)) skipped++;
    else {
      next ??= row;
      minutesLeft += (row.item as { duration?: number }).duration ?? 0;
    }
  }
  return { done, skipped, total: rows.length, next, finished: next === null, minutesLeft };
}

/**
 * A routine's whole order after some of its members were put in a new order
 * on the planner. The members moved (`sequence`, a subset of `itemIds`) fill
 * the slots they held, in their new order; every other member keeps its
 * place, so a step that is not on today never moves because today's did.
 */
export function placeSubset(itemIds: readonly string[], sequence: readonly string[]): string[] {
  const moved = new Set(sequence);
  const queue = sequence.filter((id) => itemIds.includes(id));
  let next = 0;
  return itemIds.map((id) => (moved.has(id) && next < queue.length ? queue[next++] : id));
}

/**
 * The time bucket a routine's fold sits in on a bucket view: the one its usual
 * time falls in (lib/planner-types.ts's ranges), or Anytime with none.
 */
export function foldBucket(routine: Pick<Routine, 'usualTime'>): TimeBucket {
  const hour = routine.usualTime ? Number(routine.usualTime.slice(0, 2)) : NaN;
  if (!Number.isFinite(hour)) return 'anytime';
  if (hour < TIME_BUCKET_RANGES.morning.end) return 'morning';
  if (hour < TIME_BUCKET_RANGES.afternoon.end) return 'afternoon';
  return 'evening';
}

interface BucketedItem {
  id: string;
  startTime?: string | null;
  inProjectBlock?: boolean;
}

/**
 * A day's buckets with each folding routine's members gathered into the
 * routine's own bucket ({@link foldBucket}), so a routine folds once a day and
 * not once per bucket its steps happen to be filed in.
 *
 * Only UNTIMED members move. A timed row's place on a bucket's timed spine is
 * its clock time, and a drop beside it is read against that time, so it stays
 * where its time puts it. A view, never a write: nothing about a moved row
 * changes, and a drop onto another bucket still files it there.
 */
export function gatherFoldedByBucket<T extends BucketedItem, H extends BucketedItem>(
  tasksByBucket: Record<TimeBucket, T[]>,
  habitsByBucket: Record<TimeBucket, H[]>,
  routines: readonly Routine[],
): { tasksByBucket: Record<TimeBucket, T[]>; habitsByBucket: Record<TimeBucket, H[]> } {
  const untimed = (i: BucketedItem) => !i.startTime && !i.inProjectBlock;
  const buckets = Object.keys(habitsByBucket) as TimeBucket[];
  const rows: SortableRow[] = buckets.flatMap((b) => [
    ...habitsByBucket[b].filter(untimed).map((item) => ({ itemType: 'habit' as const, item }) as unknown as SortableRow),
    ...tasksByBucket[b].filter(untimed).map((item) => ({ itemType: 'task' as const, item }) as unknown as SortableRow),
  ]);
  const folded = foldedItemIds(rows, routines);
  if (folded.size === 0) return { tasksByBucket, habitsByBucket };

  const claims = claimsOf(routines);
  const home = (id: string) => foldBucket(claims.get(id)!.routine);
  const move = <I extends BucketedItem>(byBucket: Record<TimeBucket, I[]>) => {
    const out = Object.fromEntries(buckets.map((b) => [b, [] as I[]])) as Record<TimeBucket, I[]>;
    for (const b of buckets) {
      for (const item of byBucket[b]) {
        out[folded.has(item.id) && untimed(item) ? home(item.id) : b].push(item);
      }
    }
    return out;
  };
  return { tasksByBucket: move(tasksByBucket), habitsByBucket: move(habitsByBucket) };
}
