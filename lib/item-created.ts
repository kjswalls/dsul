import { toDateStr } from './recurrence';

/**
 * When an item's row was made (`items.created_at`), carried beside the item's
 * fields and never as one of them.
 *
 * It is in no schema shape (packages/types), so TASK_FIELDS / HABIT_FIELDS,
 * every diff, undo patch, update allowlist and write leave it alone, and the
 * agent API's legacy projections never see it. The load (lib/db.ts
 * itemFromRow) sets it on every item a read maps; an item made in this
 * session has none until the next load reads its row.
 *
 * First reader: the routine page's "Last 4 weeks" strip (lib/routine-weeks.ts),
 * where a habit counts only from the day it was made.
 */
type Created = { createdAt?: string };

/** Put the row's created_at on the mapped item, when the row had one. */
export function withCreatedAt<T extends object>(item: T, createdAt: string | null | undefined): T {
  if (createdAt) (item as T & Created).createdAt = createdAt;
  return item;
}

/** The row's created_at, when the item was read from one. */
export function itemCreatedAt(item: object): string | undefined {
  const at = (item as Created).createdAt;
  return typeof at === 'string' && at ? at : undefined;
}

/**
 * The day the item was made, as YYYY-MM-DD in the ACCOUNT's zone (a habit made
 * at 11pm in Auckland was made on that Auckland day, whatever the server's
 * UTC says). An item with no created_at was made in this session, so today;
 * an unreadable stamp answers null (no clamp).
 */
export function createdDayOf(item: object, tz: string, todayStr: string): string | null {
  const at = itemCreatedAt(item);
  if (!at) return todayStr;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  return toDateStr(d, tz);
}

/**
 * When the row last changed (`items.updated_at`), for the iPhone's payload
 * alone (lib/app-api.ts): the phone asks it whose change is newer
 * (memory/plans/offline.md, step 3b). Kept off the item, since the web's store
 * compares items whole and this moves with every write.
 */
const changedAt = new WeakMap<object, string>();

export function noteChangedAt<T extends object>(item: T, updatedAt: string | null | undefined): T {
  if (updatedAt) changedAt.set(item, updatedAt);
  return item;
}

/** The item with its row's `updatedAt` beside its fields, when it was read from one. */
export function withChangedAt<T extends object>(item: T): T & { updatedAt?: string } {
  const at = changedAt.get(item);
  return at ? { ...item, updatedAt: at } : item;
}
