import { clientActor, type EventActor } from './event-actor';
import { noteChangedAt, withCreatedAt } from './item-created';
import { createClient } from '@/lib/supabase';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClient = any;
import type { Task, Habit, Item, ItemTypeDef, TaskItem, HabitItem, Project, Routine, Season, Goal, GoalRole } from './planner-types';
import { ITEM_TYPES, getItemTypeConfig } from './item-registry';
import { foldContainerName } from './container-registry';
import { orderedMoves } from './recurrence';
import { notifyPlugins } from './openclaw-registry';
import { COMPLETION_RETRACTION_WINDOW_DAYS, windowStart } from './completion-window';
import type { AwayKeep, AwayPeriod } from './away';

/**
 * DB-level type value for an item: custom items store their user-defined slug
 * in items.type; only the app layer sees the {type:'custom', customType}
 * envelope. Every `type` param below takes this slug ('task', 'habit',
 * 'goal', …), never the literal 'custom'.
 */
export function itemDbType(item: Item): string {
  return item.type === 'custom' ? item.customType : item.type;
}

// ============================================================
// Unified items (tasks + habits live in one table since migration 019).
// Legacy-named exports (fetchTasks, createHabit, …) are kept so callers and
// the external agent API keep their exact shapes; they are thin projections
// over the item functions. Old tasks/habits tables are frozen — never query
// them.
// ============================================================

// ---- Item row type ----
interface ItemRow {
  id: string;
  user_id: string;
  type: string;
  title: string;
  status: string;
  notes?: string | null;
  time_bucket?: string | null;
  start_time?: string | null;
  repeat_frequency?: string | null;
  repeat_days?: number[] | null;
  repeat_month_day?: number | null;
  completed_dates: string[] | null;
  // task-side
  priority?: string | null;
  project?: string | null;
  // Container ids (migration 027). The text columns above/below stay — these
  // are what survive a rename, those are what the legacy projection emits.
  project_id?: string | null;
  group_id?: string | null;
  start_date?: string | null;
  duration?: number | null;
  is_scheduled?: boolean | null;
  order?: number | null;
  in_project_block?: boolean | null;
  previous_start_time?: string | null;
  previous_start_date?: string | null;
  // item-surface growth (columns shipped in 007/019, woken 2026-07-29)
  parent_item_id?: string | null;
  assignee?: string | null;
  ai_status?: string | null;
  ai_result?: string | null;
  ai_status_at?: string | null;
  ai_mode?: string | null;
  // habit-side
  group?: string | null;
  streak?: number | null;
  skipped_dates?: string[] | null;
  daily_counts?: Record<string, number> | null;
  times_per_day?: number | null;
  current_day_count?: number | null;
  // pausing (migration 024) — shared by every type
  paused_at?: string | null;
  paused_until?: string | null;
  // reminders (migration 032) — shared by every remindable type
  reminder_time?: string | null;
  reminder_anchor?: string | null;
  // one occurrence done on another day (migration 095) — shared by every type
  moved_dates?: Record<string, string> | null;
  // size (migration 066) — task-shaped types only, read by the braindump
  size?: string | null;
  // When the row was made. Carried app-side only (lib/item-created.ts).
  created_at?: string | null;
  // When it last changed. Kept off the item (lib/item-created.ts noteChangedAt).
  updated_at?: string | null;
}

function itemFromRow(row: ItemRow): Item {
  // The row's birth, kept beside the item's fields, never one of them: it is
  // in no schema field list, so no diff, undo patch or write ever carries it
  // (lib/item-created.ts).
  return noteChangedAt(withCreatedAt(itemFieldsFromRow(row), row.created_at), row.updated_at);
}

function itemFieldsFromRow(row: ItemRow): Item {
  // Custom types (Phase 6): the DB stores the user-defined slug in items.type;
  // app-side they travel under the closed {type:'custom', customType} envelope
  // so discriminated narrowing keeps working. Shape is task-like (v1 template).
  if (row.type !== 'task' && row.type !== 'habit') {
    return {
      type: 'custom',
      customType: row.type,
      id: row.id,
      title: row.title,
      priority: (row.priority ?? undefined) as Task['priority'],
      project: row.project ?? undefined,
      projectId: row.project_id ?? undefined,
      startDate: row.start_date ?? undefined,
      status: row.status as Task['status'],
      timeBucket: (row.time_bucket ?? undefined) as Task['timeBucket'],
      startTime: row.start_time ?? undefined,
      duration: row.duration ?? undefined,
      isScheduled: row.is_scheduled ?? false,
      repeatFrequency: (row.repeat_frequency ?? undefined) as Task['repeatFrequency'],
      repeatDays: row.repeat_days ?? undefined,
      repeatMonthDay: row.repeat_month_day ?? undefined,
      completedDates: row.completed_dates ?? [],
      skippedDates: row.skipped_dates ?? [],
      movedDates: orderedMoves(row.moved_dates),
      order: row.order ?? 0,
      inProjectBlock: row.in_project_block ?? undefined,
      previousStartTime: row.previous_start_time ?? undefined,
      previousStartDate: row.previous_start_date ?? undefined,
      notes: row.notes ?? undefined,
      parentItemId: row.parent_item_id ?? undefined,
      assignee: row.assignee ?? undefined,
      aiStatus: row.ai_status ?? undefined,
      aiResult: row.ai_result ?? undefined,
      aiStatusAt: row.ai_status_at ?? undefined,
      aiMode: noteAiMode(row),
      size: row.size ?? undefined,
      pausedAt: row.paused_at ?? undefined,
      pausedUntil: row.paused_until ?? undefined,
      reminderTime: row.reminder_time ?? undefined,
      reminderAnchor: row.reminder_anchor ?? undefined,
    };
  }
  if (row.type === 'habit') {
    return {
      type: 'habit',
      id: row.id,
      title: row.title,
      // ONE CLASSIFY AXIS (039). A habit answers with `project` like everything
      // else; `row.group` is the frozen column, read here only as a fallback so
      // a build that lands ahead of the migration (a fresh clone, a rolled-back
      // 039) still shows the habit's container instead of blanking it.
      //
      // The NAME falls back, the ID never does. `row.group_id` points into
      // `habit_groups`, and `items_project_id_fkey` would reject it — writing it
      // back would fail the whole update with 23503. A text-only reference is
      // exactly the state 027 documents for most group references anyway.
      project: row.project ?? row.group ?? '',
      projectId: row.project_id ?? undefined,
      streak: row.streak ?? 0,
      status: row.status as Habit['status'],
      completedDates: row.completed_dates ?? [],
      skippedDates: row.skipped_dates ?? [],
      movedDates: orderedMoves(row.moved_dates),
      dailyCounts: row.daily_counts ?? {},
      timeBucket: (row.time_bucket ?? undefined) as Habit['timeBucket'],
      startTime: row.start_time ?? undefined,
      duration: row.duration ?? undefined,
      repeatFrequency: (row.repeat_frequency ?? ITEM_TYPES.habit.defaultFrequency) as Habit['repeatFrequency'],
      repeatDays: row.repeat_days ?? undefined,
      repeatMonthDay: row.repeat_month_day ?? undefined,
      timesPerDay: row.times_per_day ?? undefined,
      currentDayCount: row.current_day_count ?? undefined,
      // Undefined, not 0, when the column is NULL (habits made since 019 never
      // wrote one): the load is `ORDER BY "order"`, which puts NULLs LAST, and
      // the in-app comparators read a missing order the same way.
      order: row.order ?? undefined,
      notes: row.notes ?? undefined,
      pausedAt: row.paused_at ?? undefined,
      pausedUntil: row.paused_until ?? undefined,
      reminderTime: row.reminder_time ?? undefined,
      reminderAnchor: row.reminder_anchor ?? undefined,
    };
  }
  return {
    type: 'task',
    id: row.id,
    title: row.title,
    priority: (row.priority ?? undefined) as Task['priority'],
    project: row.project ?? undefined,
    projectId: row.project_id ?? undefined,
    startDate: row.start_date ?? undefined,
    status: row.status as Task['status'],
    timeBucket: (row.time_bucket ?? undefined) as Task['timeBucket'],
    startTime: row.start_time ?? undefined,
    duration: row.duration ?? undefined,
    isScheduled: row.is_scheduled ?? false,
    repeatFrequency: (row.repeat_frequency ?? undefined) as Task['repeatFrequency'],
    repeatDays: row.repeat_days ?? undefined,
    repeatMonthDay: row.repeat_month_day ?? undefined,
    completedDates: row.completed_dates ?? [],
    // items.skipped_dates is not habit-private: it is the per-date skip twin of
    // completed_dates for EVERY recurring type (migration 019 declared it
    // `text[] default '{}'` on the unified table, so no migration was needed to
    // start writing it for tasks).
    skippedDates: row.skipped_dates ?? [],
    movedDates: orderedMoves(row.moved_dates),
    order: row.order ?? 0,
    inProjectBlock: row.in_project_block ?? undefined,
    previousStartTime: row.previous_start_time ?? undefined,
    previousStartDate: row.previous_start_date ?? undefined,
    notes: row.notes ?? undefined,
    parentItemId: row.parent_item_id ?? undefined,
    assignee: row.assignee ?? undefined,
    aiStatus: row.ai_status ?? undefined,
    aiResult: row.ai_result ?? undefined,
    aiStatusAt: row.ai_status_at ?? undefined,
    aiMode: noteAiMode(row),
    size: row.size ?? undefined,
    pausedAt: row.paused_at ?? undefined,
    pausedUntil: row.paused_until ?? undefined,
    reminderTime: row.reminder_time ?? undefined,
    reminderAnchor: row.reminder_anchor ?? undefined,
  };
}

/**
 * Pause columns, emitted ONLY when set.
 *
 * PostgREST rejects an INSERT naming a column absent from its schema cache
 * (PGRST204), so writing these unconditionally would break EVERY item create
 * in the window between this build deploying and migration 024 being applied —
 * the app deploys on push while `pnpm db:push` is a separate manual step, which
 * is why migration 019 shipped a cutover runbook. Nothing writes pause state
 * before Phase 1, so this yields `{}` today and the insert row stays
 * byte-identical to a pre-024 one.
 */
function pauseColumns(item: Item): Partial<Pick<ItemRow, 'paused_at' | 'paused_until'>> {
  return {
    ...(item.pausedAt !== undefined ? { paused_at: item.pausedAt } : {}),
    ...(item.pausedUntil !== undefined ? { paused_until: item.pausedUntil } : {}),
  };
}

/**
 * Container ids, emitted ONLY when set — the same PGRST204 guard as
 * pauseColumns, for the same reason: an INSERT naming a column absent from
 * PostgREST's schema cache is rejected outright, so writing these
 * unconditionally would break EVERY item create against a pre-027 database,
 * not only container-bearing ones.
 *
 * 027's header calls for database-first deploy, which makes that window
 * impossible in the forward direction. This guard is for the two cases that
 * order does not cover: a fresh clone pointed at an un-migrated project, and a
 * rollback of the migration under a deployed build.
 */
function containerColumns(item: Item): Partial<Pick<ItemRow, 'project_id'>> {
  return item.projectId !== undefined ? { project_id: item.projectId } : {};
}

/**
 * The agent status stamp, emitted ONLY when set — the same PGRST204 guard as
 * `pauseColumns` and `containerColumns`, and for the identical reason their
 * headers give: an INSERT naming a column absent from PostgREST's schema cache
 * is rejected outright, so writing this unconditionally would break EVERY task
 * create against a pre-041 database, not only delegated ones.
 *
 * That window is real here rather than theoretical: Vercel deploys on push
 * while `pnpm db:push` is run by hand, so the build can lead the schema. And
 * `createItem`'s PGRST204 recovery only strips the reminder columns, so this
 * would rethrow rather than degrade.
 */
function agentStampColumn(item: Item): Partial<Pick<ItemRow, 'ai_status_at'>> {
  const stamp = (item as { aiStatusAt?: string }).aiStatusAt
  return stamp !== undefined ? { ai_status_at: stamp } : {}
}

/**
 * Reminder columns, emitted ONLY when set — the third instance of the
 * pauseColumns/containerColumns guard, for the identical reason: PostgREST
 * rejects an INSERT naming a column absent from its schema cache (PGRST204),
 * so writing these unconditionally would break EVERY item create against a
 * database that has not run migration 032, not merely reminder-bearing ones.
 *
 * The app deploys on push while `pnpm db:push` is a separate manual step, so
 * that window is real rather than theoretical.
 */
function reminderColumns(item: Item): Partial<Pick<ItemRow, 'reminder_time' | 'reminder_anchor'>> {
  return {
    ...(item.reminderTime !== undefined ? { reminder_time: item.reminderTime } : {}),
    ...(item.reminderAnchor !== undefined ? { reminder_anchor: item.reminderAnchor } : {}),
  };
}

/**
 * The size, emitted ONLY when set — the same PGRST204 guard as the column
 * helpers above, for migration 066. Nearly every item is created unsized, so
 * this keeps a create byte-identical to a pre-066 one.
 */
function sizeColumn(item: Item): Partial<Pick<ItemRow, 'size'>> {
  const size = item.type === 'habit' ? undefined : item.size;
  return size !== undefined ? { size } : {};
}

/** Moved occurrences, emitted ONLY when set: the same guard, for migration 095. */
function moveColumn(item: Item): Partial<Pick<ItemRow, 'moved_dates'>> {
  const moves = orderedMoves(item.movedDates);
  return moves ? { moved_dates: moves } : {};
}

/**
 * The hand-off mode, emitted ONLY when set: the PGRST204 guard again, for
 * migration 078. Nearly every item has none.
 */
function aiModeColumn(item: Item): Partial<Pick<ItemRow, 'ai_mode'>> {
  const mode = item.type === 'habit' ? undefined : (item as { aiMode?: string }).aiMode;
  return mode !== undefined ? { ai_mode: mode } : {};
}

/**
 * Whether a read has shown `items.ai_mode` (migration 078). `select('*')`
 * returns the key, null or not, once the column exists, so the first loaded
 * row answers it for this page. Background prep hands an item to an agent only
 * after this says yes: before 078 the mode would be dropped by the deferrable
 * retry and the agent would get a plain hand-off, free to do the task.
 */
let aiModeSeen = false;
export function aiModeColumnSeen(): boolean {
  return aiModeSeen;
}
function noteAiMode(row: ItemRow): string | undefined {
  if (!aiModeSeen && 'ai_mode' in row) aiModeSeen = true;
  return row.ai_mode ?? undefined;
}

function itemToRow(userId: string, item: Item): ItemRow {
  if (item.type === 'habit') {
    return {
      id: item.id,
      user_id: userId,
      type: 'habit',
      title: item.title,
      // `project`, not `"group"` — 039. The frozen column is left exactly as the
      // last pre-collapse build wrote it; dual-writing it would mean the
      // rollback ballast never stops drifting, and the migration header says so.
      // NULL, not omitted, when unfiled (optional since 2026-10-01): an upsert
      // that leaves the key out keeps whatever name the row held before.
      project: item.project || null,
      streak: item.streak,
      status: item.status,
      completed_dates: item.completedDates,
      skipped_dates: item.skippedDates,
      daily_counts: item.dailyCounts,
      time_bucket: item.timeBucket ?? null,
      start_time: item.startTime ?? null,
      duration: item.duration ?? null,
      repeat_frequency: item.repeatFrequency,
      repeat_days: item.repeatDays ?? null,
      repeat_month_day: item.repeatMonthDay ?? null,
      times_per_day: item.timesPerDay ?? null,
      current_day_count: item.currentDayCount ?? null,
      order: item.order ?? null,
      notes: item.notes ?? null,
      ...pauseColumns(item),
      ...containerColumns(item),
      ...reminderColumns(item),
      ...moveColumn(item),
    };
  }
  // task and custom items share the task-shaped column set; the DB type is
  // the custom slug for envelope items.
  return {
    id: item.id,
    user_id: userId,
    type: item.type === 'custom' ? item.customType : 'task',
    title: item.title,
    priority: item.priority ?? null,
    project: item.project ?? null,
    start_date: item.startDate ?? null,
    status: item.status,
    time_bucket: item.timeBucket ?? null,
    start_time: item.startTime ?? null,
    duration: item.duration ?? null,
    is_scheduled: item.isScheduled ?? false,
    repeat_frequency: item.repeatFrequency ?? null,
    repeat_days: item.repeatDays ?? null,
    repeat_month_day: item.repeatMonthDay ?? null,
    completed_dates: item.completedDates ?? [],
    skipped_dates: item.skippedDates ?? [],
    // legacy tasks."order" was NOT NULL DEFAULT 0; agent POST bodies may omit it
    order: item.order ?? 0,
    in_project_block: item.inProjectBlock ?? null,
    previous_start_time: item.previousStartTime ?? null,
    previous_start_date: item.previousStartDate ?? null,
    notes: item.notes ?? null,
    parent_item_id: item.parentItemId ?? null,
    assignee: item.assignee ?? null,
    ai_status: item.aiStatus ?? null,
    ai_result: item.aiResult ?? null,
    ...pauseColumns(item),
    ...agentStampColumn(item),
    ...aiModeColumn(item),
    ...containerColumns(item),
    ...reminderColumns(item),
    ...moveColumn(item),
    ...sizeColumn(item),
  };
}

// Per-type update allowlists — the last field filter before the DB, and the
// one that gates the APP's own writes (updateItem early-returns on an empty
// mapped row, so a field missing here is a silent no-op that reverts on
// reload). They must stay separate: a merged list would let habit fields be
// written onto tasks and vice versa.
//
// NOT the agent gate any more, despite what this comment used to say: agent
// PATCH bodies are validated first against the hand-enumerated
// TaskUpdateSchema/HabitUpdateSchema (packages/types), which strip unknown
// keys. Adding a field here does NOT expose it to agents — reason about agent
// exposure from those schemas, never from this list.
// Fields the legacy tables declared NOT NULL keep that semantics via null
// guards here — the unified table is nullable-superset, so without the guard
// a PATCH {"group": null} would silently corrupt instead of erroring.
function taskUpdatesToRow(updates: Partial<Task>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if ('title' in updates) row.title = updates.title;
  if ('priority' in updates) row.priority = updates.priority ?? null;
  if ('project' in updates) row.project = updates.project ?? null;
  // Container id (027). Nulls pass through — unfiling clears both halves, and
  // the purge cron's ON DELETE SET NULL can leave the id null while the text
  // survives, which is the state a later re-file has to be able to overwrite.
  if ('projectId' in updates) row.project_id = updates.projectId ?? null;
  if ('startDate' in updates) row.start_date = updates.startDate ?? null;
  if ('status' in updates) row.status = updates.status;
  if ('timeBucket' in updates) row.time_bucket = updates.timeBucket ?? null;
  if ('startTime' in updates) row.start_time = updates.startTime ?? null;
  if ('duration' in updates) row.duration = updates.duration ?? null;
  if ('isScheduled' in updates && updates.isScheduled != null) row.is_scheduled = updates.isScheduled;
  if ('repeatFrequency' in updates) row.repeat_frequency = updates.repeatFrequency ?? null;
  if ('repeatDays' in updates) row.repeat_days = updates.repeatDays ?? null;
  if ('repeatMonthDay' in updates) row.repeat_month_day = updates.repeatMonthDay ?? null;
  // completedDates / skippedDates are DELIBERATELY absent — see the note on
  // reconcileDateArrays. They are not dropped: updateItem routes them through
  // the per-date intent RPCs before this allowlist ever runs.
  if ('order' in updates && updates.order != null) row.order = updates.order;
  if ('inProjectBlock' in updates) row.in_project_block = updates.inProjectBlock ?? null;
  if ('previousStartTime' in updates) row.previous_start_time = updates.previousStartTime ?? null;
  if ('previousStartDate' in updates) row.previous_start_date = updates.previousStartDate ?? null;
  if ('notes' in updates) row.notes = updates.notes ?? null;
  if ('parentItemId' in updates) row.parent_item_id = updates.parentItemId ?? null;
  if ('assignee' in updates) row.assignee = updates.assignee ?? null;
  if ('aiStatus' in updates) {
    row.ai_status = updates.aiStatus ?? null;
    // Stamped WITH the status, never on its own (migration 041). Writing them
    // together is what stops the timestamp drifting from the state it
    // describes — and it is why `aiStatusAt` has no branch of its own here:
    // nothing may set it alone. The allowlist suite knows it as a declared
    // COMPANION_COLUMN of `aiStatus`.
    //
    // An EXPLICIT stamp wins over `now`, and that is what makes undo honest.
    // `diffItem` captures both fields together, so ⌘Z on an agent status
    // change carries the original time back — without this the restored state
    // would be dated to the moment of the undo, and a question asked six hours
    // ago would read "Needs you just now" with the real time unrecoverable.
    const explicit = (updates as { aiStatusAt?: string }).aiStatusAt;
    row.ai_status_at = explicit ?? new Date().toISOString();
  }
  if ('aiResult' in updates) row.ai_result = updates.aiResult ?? null;
  // How the hand-off may be worked (migration 078). Deferrable like size: a
  // write ahead of the migration drops it and keeps the rest, which is why the
  // one writer that depends on it, background prep's agent hand-off, first asks
  // `aiModeColumnSeen()`.
  if ('aiMode' in updates) row.ai_mode = (updates as { aiMode?: string }).aiMode ?? null;
  // Size (migration 066). Null is "not sized" and a real write: the braindump's
  // size menu offers it, and undo restores it.
  if ('size' in updates) row.size = updates.size ?? null;
  // Reminders (migration 032). Nulls pass through and MEAN something here —
  // null is how a reminder is turned off, so a `?? null` guard is the
  // behavior, not a fallback (compare `group` above, where null would corrupt).
  // Nothing clears the dedupe stamp here, deliberately: reminder_sent_key
  // contains the TIME the cue was sent for, so retiming re-arms it by itself.
  // Clearing on write instead would fire the cue a second time on any unrelated
  // edit, because the item dialog's whole-item save names every field.
  if ('reminderTime' in updates) row.reminder_time = updates.reminderTime ?? null;
  if ('reminderAnchor' in updates) row.reminder_anchor = updates.reminderAnchor ?? null;
  // Pause (migration 024). These allowlists gate EVERY write, the app's own
  // included — updateItem early-returns on an empty mapped row, so omitting
  // them here would make the store's pause verb (and every undo/redo restore
  // of pause state) an optimistic no-op that silently unpauses on reload.
  // Nulls pass through: clearing is how a resume that predates the
  // normalize-to-today convention would unset the pair.
  if ('pausedAt' in updates) row.paused_at = updates.pausedAt ?? null;
  if ('pausedUntil' in updates) row.paused_until = updates.pausedUntil ?? null;
  return row;
}

function habitUpdatesToRow(updates: Partial<HabitItem>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if ('title' in updates) row.title = updates.title;
  // One CLASSIFY axis (039): the same columns the task allowlist writes. A
  // habit's project is optional since 2026-10-01, so clearing it is a real
  // write — and it clears the frozen `"group"` column too, because itemFromRow
  // falls back to that name when `project` is NULL: left alone, a migrated
  // habit would come back filed under its old habit group on the next load.
  if ('project' in updates) {
    row.project = updates.project || null;
    if (!updates.project) row.group = null;
  }
  // Container id (027) — no null guard, unlike the name above: the id is
  // nullable by design and clearing it is a real operation.
  if ('projectId' in updates) row.project_id = updates.projectId ?? null;
  if ('streak' in updates && updates.streak != null) row.streak = updates.streak;
  if ('status' in updates) row.status = updates.status;
  // completedDates / skippedDates: intent-routed by updateItem, never written
  // as an absolute array. See reconcileDateArrays.
  if ('dailyCounts' in updates && updates.dailyCounts != null) row.daily_counts = updates.dailyCounts;
  if ('timeBucket' in updates) row.time_bucket = updates.timeBucket ?? null;
  if ('startTime' in updates) row.start_time = updates.startTime ?? null;
  if ('duration' in updates) row.duration = updates.duration ?? null;
  if ('repeatFrequency' in updates && updates.repeatFrequency != null) row.repeat_frequency = updates.repeatFrequency;
  if ('repeatDays' in updates) row.repeat_days = updates.repeatDays ?? null;
  if ('repeatMonthDay' in updates) row.repeat_month_day = updates.repeatMonthDay ?? null;
  if ('timesPerDay' in updates) row.times_per_day = updates.timesPerDay ?? null;
  if ('currentDayCount' in updates) row.current_day_count = updates.currentDayCount ?? null;
  // Drag to reorder (lib/reorder.ts). Same guard as the task side's.
  if ('order' in updates && updates.order != null) row.order = updates.order;
  if ('notes' in updates) row.notes = updates.notes ?? null;
  // Pause — see the task allowlist's note; habits need their own entries
  // because the two lists are deliberately never merged.
  if ('pausedAt' in updates) row.paused_at = updates.pausedAt ?? null;
  if ('pausedUntil' in updates) row.paused_until = updates.pausedUntil ?? null;
  // Reminders (032) — same split, same reason, including the re-arm.
  // Nothing clears the dedupe stamp here, deliberately: reminder_sent_key
  // contains the TIME the cue was sent for, so retiming re-arms it by itself.
  // Clearing on write instead would fire the cue a second time on any unrelated
  // edit, because the item dialog's whole-item save names every field.
  if ('reminderTime' in updates) row.reminder_time = updates.reminderTime ?? null;
  if ('reminderAnchor' in updates) row.reminder_anchor = updates.reminderAnchor ?? null;
  return row;
}

export function updatesToRow(type: string, updates: Partial<Task> | Partial<HabitItem>): Record<string, unknown> {
  return type === 'habit'
    ? habitUpdatesToRow(updates as Partial<HabitItem>)
    : taskUpdatesToRow(updates as Partial<Task>);
}

// Legacy webhook contract: per-kind event names + payload keys, mapped from
// item.type. The payload keeps the legacy shape (no `type` field) so deployed
// plugin installs see byte-identical events.
function notifyItemChange(
  userId: string,
  type: string,
  payload: Record<string, unknown>,
): void {
  notifyPlugins(userId, getItemTypeConfig(type).webhookEvent, payload);
}

function legacyPayload(item: Item): Record<string, unknown> {
  const { type: _type, ...legacy } = item;
  return legacy;
}

// ---- Item activity feed (item_events, migration 023) ----
// Write-through lives here because create/update/delete are already the single
// choke point every mutation flows through (same reason the webhooks fire
// here). Fire-and-forget: an event is a trace, never a reason a save fails.
// Availability follows the itemTypesAvailable pattern — if the table isn't
// there yet (migration not applied), flip a flag and go quiet instead of
// erroring on every mutation.

export interface ItemEvent {
  id: string;
  itemId: string;
  itemType: string;
  action: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

function eventPayload(payload: Record<string, unknown>, by: EventActor | undefined, client: DbClient | undefined) {
  // undefined values vanish in JSON serialization, which would turn an
  // unassign ({ assignee: undefined }) into an empty payload — keep the key,
  // as null, so the feed can say "Unassigned" instead of "Updated".
  const clean = Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, v === undefined ? null : v]));
  // Only when it is not the person: no `by` reads as them, on old rows and new,
  // so every payload the person's own edits write is exactly what it was.
  const actor = by ?? clientActor(client);
  return actor && actor !== 'you' ? { ...clean, by: actor } : clean;
}

let itemEventsAvailable = true;
const missingEventsTable = (error: { code?: string } | null) =>
  error?.code === '42P01' || error?.code === 'PGRST205';

/** False once a query proved the item_events table isn't deployed yet. */
export function getItemEventsAvailable(): boolean {
  return itemEventsAvailable;
}

/**
 * The insert itself, awaitable.
 *
 * Split out from `recordItemEvent` so a caller that NEEDS to know whether the
 * row landed can wait for it. Almost nothing does — a trace that failed is a
 * missing line in a feed — but a question the user is supposed to answer is not
 * a trace, and a route that returns 200 for a write it never confirmed is
 * lying. Resolves false rather than throwing, because every existing caller
 * treats a failed event as a non-event.
 */
async function insertItemEvent(
  itemId: string,
  itemType: string,
  action: string,
  payload: Record<string, unknown>,
  userId?: string,
  client?: DbClient,
  by?: EventActor,
): Promise<boolean> {
  if (!itemEventsAvailable) return false;
  const supabase = client ?? createClient();
  const cleanPayload = eventPayload(payload, by, client);
  try {
    const { error } = await supabase.from('item_events').insert({
      ...(userId ? { user_id: userId } : {}),
      item_id: itemId,
      item_type: itemType,
      action,
      payload: cleanPayload,
    });
    if (error) {
      if (missingEventsTable(error)) itemEventsAvailable = false;
      else console.error('item_events insert failed', error);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function recordItemEvent(
  itemId: string,
  itemType: string,
  action: string,
  payload: Record<string, unknown>,
  userId?: string,
  client?: DbClient,
  by?: EventActor,
): void {
  if (!itemEventsAvailable) return;
  const supabase = client ?? createClient();
  const cleanPayload = eventPayload(payload, by, client);
  supabase
    .from('item_events')
    // user_id defaults to auth.uid() for browser sessions; the service-role
    // path (agent API) has no auth context and must pass it explicitly.
    .insert({
      ...(userId ? { user_id: userId } : {}),
      item_id: itemId,
      item_type: itemType,
      action,
      payload: cleanPayload,
    })
    .then(
      ({ error }: { error: { code?: string } | null }) => {
        if (missingEventsTable(error)) itemEventsAvailable = false;
        else if (error) console.error('item_events insert failed', error);
      },
      () => {} // network failure — the trace is best-effort by design
    );
}

/**
 * Record a check-in against a goal.
 *
 * The one event this app writes on PURPOSE rather than as a trace of a
 * mutation — but it is still filed as a trace, in the same table, because 023
 * made `action` open text precisely so a later action could be additive rather
 * than a migration.
 *
 * `dateStr` is in the PAYLOAD, and that is the whole design. `created_at` is
 * when the note was typed; the occurrence it belongs to is a different fact,
 * and they part company the moment someone completes Sunday's check-in on
 * Wednesday. Keyed on created_at, that note would file itself into the wrong
 * week — silently, and forever.
 *
 * Fire-and-forget like every other event write: a note is worth keeping, and it
 * is never worth failing a completion over.
 */
export function recordCheckin(
  itemId: string,
  itemType: string,
  goalId: string,
  dateStr: string,
  note: string,
): void {
  recordItemEvent(itemId, itemType, 'checkin', { goalId, dateStr, note });
}

/**
 * The user's answer to a question a delegated agent asked.
 *
 * `blocked` is the one agent state that wants something FROM the user, and
 * until this existed the agent could ask and nobody could reply — the loop was
 * open at exactly the point where a human was needed. The answer rides
 * item_events rather than a new column because that is what the trail is for:
 * it is a thing that happened, it belongs in the history beside the status
 * changes it sits between, and it must survive the item's hard delete.
 *
 * Fire-and-forget like every other event write. The status flip back to
 * `queued` is the load-bearing half and goes through the ordinary item update;
 * losing the text would be a shame, losing the flip would strand the work.
 */
export function recordAgentReply(itemId: string, itemType: string, text: string): void {
  recordItemEvent(itemId, itemType, 'agent_reply', { text });
}

/** How many tappable answers a question may offer. */
export const MAX_QUESTION_OPTIONS = 4;

/**
 * The question half of `blocked`, with answers the user can tap.
 *
 * `aiResult` already carries the question text, and it always will — an agent
 * that only reports `blocked` keeps working exactly as before. What it cannot
 * carry is a SHAPE, and "which Dana?" deserves two buttons rather than a text
 * box the user has to retype a name into.
 *
 * Options live in the event payload rather than in a new `items` column on
 * purpose: every `taskShape` field spreads into the frozen `tasks[]`
 * projection that the OpenClaw plugin `safeParse`s, and `item_events.payload`
 * is already `jsonb` with an open `action` — its own header anticipated this
 * ("a future action … is additive, not a migration"). So this costs no schema
 * change and cannot drift a contract.
 *
 * The service-role path must pass `userId`: `item_events.user_id` defaults to
 * `auth.uid()`, and the agent API has no auth context.
 *
 * AWAITED, unlike every other event writer. The rest of them are traces, and a
 * lost trace is a missing line in a feed; this one is a question a human is
 * meant to answer, and losing it strands the agent waiting on a reply that can
 * never come.
 */
export async function recordAgentQuestion(
  itemId: string,
  itemType: string,
  question: string,
  options: string[],
  userId?: string,
  client?: DbClient,
): Promise<boolean> {
  return insertItemEvent(
    itemId,
    itemType,
    'agent_question',
    { question, options: options.slice(0, MAX_QUESTION_OPTIONS) },
    userId,
    client,
  );
}

/**
 * Every check-in note a goal has collected, newest first.
 *
 * Filtered on the PAYLOAD's `goalId` in the query, not on the goal's live
 * check-in item ids. That is what makes `item_events`' founding property real
 * here: the table deliberately carries no FK, so a note outlives its item's
 * hard delete — but reading it through `goal.checkinIds` handed that promise
 * straight back, because `goal_items` cascades on the item's purge, the id
 * leaves the array, and the note becomes unqueryable. Which is precisely the
 * path the wind-down's Delete puts a user on: achieve the goal, retire the
 * check-in, and a month later the goal's written record of the whole thing is
 * gone.
 *
 * Filtering server-side also fixes an ordering bug the client-side version had:
 * `.limit(50)` applied BEFORE the goal filter, so a check-in item shared with a
 * busier goal could return zero of this goal's notes.
 */
export async function fetchCheckins(goalId: string, client?: DbClient): Promise<ItemEvent[]> {
  if (!itemEventsAvailable) return [];
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('item_events')
    .select('id, item_id, item_type, action, payload, created_at')
    .eq('action', 'checkin')
    .eq('payload->>goalId', goalId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    if (missingEventsTable(error)) itemEventsAvailable = false;
    else console.error('item_events checkin fetch failed', error);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    itemId: row.item_id as string,
    itemType: row.item_type as string,
    action: row.action as string,
    payload: (row.payload ?? {}) as Record<string, unknown>,
    createdAt: row.created_at as string,
  }));
}

export async function fetchItemEvents(itemId: string, client?: DbClient): Promise<ItemEvent[]> {
  if (!itemEventsAvailable) return [];
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('item_events')
    .select('id, item_id, item_type, action, payload, created_at')
    .eq('item_id', itemId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    if (missingEventsTable(error)) itemEventsAvailable = false;
    else console.error('item_events fetch failed', error);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    itemId: row.item_id as string,
    itemType: row.item_type as string,
    action: row.action as string,
    payload: (row.payload ?? {}) as Record<string, unknown>,
    createdAt: row.created_at as string,
  }));
}

/** The row cap of {@link fetchItemEventsFor}: a full answer may be missing rows. */
export const ITEM_EVENTS_FOR_CAP = 200;

/**
 * The recent create and status events of a SET of items — a container's
 * members — for the container panes' Activity (2026-09-27). Newest first,
 * since `sinceIso`; the pane derives "Added X" from creates and "Completed X"
 * from an update that set a one-off's status. Filtered to those two shapes
 * server-side: nearly every edit writes an update event (a drag, a rename, a
 * sweep), and fetched raw, a busy week of them crowds the creates out of the
 * cap. Same quiet failure as fetchItemEvents: a missing line, never an error.
 *
 * `strict` (Atlas's Momentum, which must tell "no events" from "the read
 * failed"): an error other than the missing table throws instead of
 * answering `[]`. The missing table still answers `[]` and latches
 * `getItemEventsAvailable()` false, which the caller reads.
 */
export async function fetchItemEventsFor(
  itemIds: readonly string[],
  sinceIso: string,
  client?: DbClient,
  opts?: { strict?: boolean },
): Promise<ItemEvent[]> {
  if (!itemEventsAvailable || itemIds.length === 0) return [];
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('item_events')
    .select('id, item_id, item_type, action, payload, created_at')
    .in('item_id', itemIds.slice(0, 200) as string[])
    .gte('created_at', sinceIso)
    .or('action.eq.create,and(action.eq.update,payload->>status.not.is.null)')
    .order('created_at', { ascending: false })
    .limit(ITEM_EVENTS_FOR_CAP);
  if (error) {
    if (missingEventsTable(error)) itemEventsAvailable = false;
    else if (opts?.strict) throw new Error(`item_events fetch failed: ${error.message ?? 'unknown'}`);
    else console.error('item_events fetch failed', error);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    itemId: row.item_id as string,
    itemType: row.item_type as string,
    action: row.action as string,
    payload: (row.payload ?? {}) as Record<string, unknown>,
    createdAt: row.created_at as string,
  }));
}

/**
 * Every move to a day since `sinceIso`: the update events that set a
 * `startDate` (lib/stuck.ts counts them). Only the id and the moment come
 * back, never the rest of the payload.
 */
export async function fetchMoveEvents(sinceIso: string, client?: DbClient): Promise<{ itemId: string; createdAt: string }[]> {
  if (!itemEventsAvailable) return [];
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('item_events')
    .select('item_id, created_at')
    .eq('action', 'update')
    .gte('created_at', sinceIso)
    .not('payload->>startDate', 'is', null)
    .order('created_at', { ascending: false })
    .limit(2000);
  if (error) {
    if (missingEventsTable(error)) itemEventsAvailable = false;
    else console.error('item_events fetch failed', error);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    itemId: row.item_id as string,
    createdAt: row.created_at as string,
  }));
}

// ---- Item CRUD ----

/**
 * The relation every full-item READ goes through (migration 031): `items` with
 * completed_dates/skipped_dates trimmed to COMPLETION_READ_WINDOW_DAYS, and
 * every other column passed through. security_invoker=true, so the own-rows RLS
 * policy on items still applies exactly as it does to a direct read.
 *
 * WRITES NEVER USE THIS. They target `items`, and per-date writes go through the
 * intent RPCs — including reconcileDateArrays' read, which needs the UNTRIMMED
 * arrays to diff against and would otherwise treat everything outside the window
 * as a retraction.
 */
const ITEMS_READ_VIEW = 'items_windowed';

let itemsWindowAvailable = true;
/** False once a query proved migration 031 isn't applied yet. */
export function getItemsWindowAvailable(): boolean {
  return itemsWindowAvailable;
}

/**
 * The read relation, degrading to the base table when the view is absent.
 *
 * Vercel builds on push while `pnpm db:push` is a manual step, so an app that
 * hard-required the view would take out every read in that window — the same
 * hazard 027 documents on the write side, and the reason containerColumns and
 * pauseColumns exist. Falling back serves untrimmed arrays, which is the old
 * behaviour: bigger, never wrong.
 */
function itemsReadFrom(supabase: DbClient) {
  return supabase.from(itemsWindowAvailable ? ITEMS_READ_VIEW : 'items');
}

const missingItemsWindow = (error: { code?: string } | null) =>
  error?.code === '42P01' || error?.code === 'PGRST205';

export async function fetchItems(userId: string, type?: string, client?: DbClient): Promise<Item[]> {
  const supabase = client ?? createClient();
  const run = async () => {
    let query = itemsReadFrom(supabase)
      .select('*')
      .eq('user_id', userId)
      .is('deleted_at', null);
    if (type) query = query.eq('type', type);
    return query
      .order('order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true });
  };

  let { data, error } = await run();
  if (missingItemsWindow(error) && itemsWindowAvailable) {
    itemsWindowAvailable = false;
    ({ data, error } = await run());
  }
  if (error) throw error;
  return itemsFromRows(data as ItemRow[]);
}

/**
 * One live item of one user, mapped as fetchItems maps it, or null. Scoped by
 * `user_id` itself, so a service-role caller (the recipe runner,
 * lib/recipes/server/) reads only that user's row: the completion and skip
 * RPCs filter on id and type alone, so a caller re-reads the row with the
 * user scope before each one.
 */
export async function fetchItemById(userId: string, id: string, client?: DbClient): Promise<Item | null> {
  const supabase = client ?? createClient();
  const run = async () =>
    itemsReadFrom(supabase).select('*').eq('id', id).eq('user_id', userId).is('deleted_at', null).maybeSingle();
  let { data, error } = await run();
  if (missingItemsWindow(error) && itemsWindowAvailable) {
    itemsWindowAvailable = false;
    ({ data, error } = await run());
  }
  if (error) throw error;
  return data ? itemsFromRows([data as ItemRow])[0] : null;
}

/**
 * One `items` row as a live change carries it (lib/planner-live.ts), mapped as a
 * load maps it, or null when it is not a row this build can read. The change
 * comes from the table itself, not the windowed read view, so a recurring
 * item's dates can run longer than the store's.
 */
export function itemFromChangeRow(row: unknown): Item | null {
  if (!row || typeof row !== 'object' || typeof (row as ItemRow).id !== 'string') return null;
  try {
    return itemFromRow(row as ItemRow);
  } catch {
    return null;
  }
}

/** Shared by fetchItems and loadPlannerData, so both paths map rows alike. */
function itemsFromRows(rows: ItemRow[]): Item[] {
  return rows.map(itemFromRow);
}

/**
 * The rows under `ids`, the trashed ones too, each with whether it is in the
 * bin. No deleted_at filter, on purpose: the own-rows policy lets an owner
 * read their trashed rows, and the bin is the question. Also when each last
 * changed. Two readers. lib/unsaved.ts, before it sends a change that waited.
 * And lib/held-captures.ts, before it files again a row first filed over a failed
 * load: an id with no row is filed, a trashed one was deleted elsewhere and
 * stays in the bin, and a live one is shown as saved.
 *
 * Reads through items_windowed, as every read that reaches the store does: days
 * from before the window would read as added, and undoing would take them off
 * the server. Throws the client's error, as fetchItems does.
 */
export async function fetchItemsAnyState(
  userId: string,
  ids: readonly string[],
  client?: DbClient,
): Promise<{ item: Item; deleted: boolean; updatedAt?: number | null }[]> {
  const supabase = client ?? createClient();
  const found: { item: Item; deleted: boolean; updatedAt?: number | null }[] = [];
  // Chunked so a long pasted list cannot outgrow the request URL an `in` list lives in.
  for (let i = 0; i < ids.length; i += 100) {
    const run = async () =>
      itemsReadFrom(supabase).select('*').eq('user_id', userId).in('id', ids.slice(i, i + 100));
    let { data, error } = await run();
    if (missingItemsWindow(error) && itemsWindowAvailable) {
      itemsWindowAvailable = false;
      ({ data, error } = await run());
    }
    if (error) throw error;
    for (const row of (data ?? []) as (ItemRow & { deleted_at?: string | null; updated_at?: string | null })[]) {
      const changed = Date.parse(row.updated_at ?? '');
      found.push({ item: itemFromRow(row), deleted: !!row.deleted_at, updatedAt: Number.isNaN(changed) ? null : changed });
    }
  }
  return found;
}

/** A container as the server has it now, the trashed ones too. */
export interface ContainerNow {
  row: Project | Routine | Season | Goal;
  deleted: boolean;
  updatedAt: number | null;
}

/**
 * The containers of one kind under `ids`, with what they hold, whether each is
 * in the bin and when it last changed: what lib/unsaved.ts reads before it
 * sends a container change that waited. Throws the client's error.
 */
export async function fetchContainersAnyState(
  userId: string,
  kind: 'project' | 'routine' | 'season' | 'goal',
  ids: readonly string[],
): Promise<Map<string, ContainerNow>> {
  const supabase = createClient();
  const table = { project: 'projects', routine: 'routines', season: 'seasons', goal: 'goals' }[kind];
  const read = async (query: PromiseLike<{ data: unknown; error: unknown }>) => {
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as Record<string, unknown>[];
  };
  const members = (from: string, ordered: boolean) => {
    const mine = supabase.from(from).select('*').eq('user_id', userId).in(`${kind}_id`, [...ids]);
    const inOrder = ordered ? mine.order('sort_order', { ascending: true, nullsFirst: false }) : mine;
    return read(inOrder.order(from === 'season_routines' ? 'routine_id' : 'item_id', { ascending: true }));
  };
  const held =
    kind === 'project' ? [] : await Promise.all(
      kind === 'season'
        ? [members('season_items', false), members('season_routines', false)]
        : [members(`${kind}_items`, true)],
    );
  const rows = await read(supabase.from(table).select('*').eq('user_id', userId).in('id', [...ids]));
  const mapped: ContainerNow['row'][] =
    kind === 'project'
      ? projectsFromRows(rows as unknown as ProjectRow[])
      : kind === 'routine'
        ? assembleRoutines(rows as unknown as RoutineRow[], held[0] as unknown as RoutineMemberRow[])
        : kind === 'season'
          ? assembleSeasons(rows as unknown as SeasonRow[], held[0] as Record<string, string>[], held[1] as Record<string, string>[])
          : assembleGoals(rows as unknown as GoalRow[], held[0] as unknown as GoalMemberRow[]);
  return new Map(
    mapped.map((row, i) => {
      const changed = Date.parse(String(rows[i].updated_at ?? ''));
      return [row.id, { row, deleted: !!rows[i].deleted_at, updatedAt: Number.isNaN(changed) ? null : changed }];
    }),
  );
}

/** One item's agent columns, as `fetchAgentStates` reads them. */
export interface AgentStateRow {
  id: string;
  assignee: string | null;
  aiStatus: string | null;
  aiResult: string | null;
  aiStatusAt: string | null;
}

/**
 * The agent columns of every item whose agent state was ever stamped, and
 * nothing else: the one narrow read that keeps the questions waiting
 * on the user honest without realtime (hooks/use-agent-freshness.ts;
 * planner-store `mergeAgentStates` folds it in). An agent writes these from
 * outside the browser, and nothing else refetches them for the rest of the
 * session.
 *
 * Stamped, not merely delegated: an item undelegated on another device has
 * `assignee` null and a fresh `ai_status_at` (the Remove button's write), and
 * a read of delegated items only would never bring that back, leaving this
 * browser's card up and its answer re-queuing an item no agent holds. An
 * unstamped row would be skipped by the merge anyway.
 *
 * Narrow on purpose: a full `fetchItems` would clobber edits still in flight.
 * Under RLS, like every read here. Reads `items`, not items_windowed: no
 * completion array is asked for. Throws the client's error, as fetchItems does;
 * the one caller treats any failure as "nothing new".
 */
export async function fetchAgentStates(client?: DbClient): Promise<AgentStateRow[]> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('items')
    .select('id, assignee, ai_status, ai_result, ai_status_at')
    .not('ai_status_at', 'is', null)
    .is('deleted_at', null);
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    assignee: (row.assignee as string | null) ?? null,
    aiStatus: (row.ai_status as string | null) ?? null,
    aiResult: (row.ai_result as string | null) ?? null,
    aiStatusAt: (row.ai_status_at as string | null) ?? null,
  }));
}

/**
 * When each of `ids` was completed — `items.completed_at` (migration 048), by
 * id, for the rows that have one.
 *
 * A side channel rather than a field on Item, for the reasons TrashEntry gives
 * below for `deletedAt`: the stamp is trigger-maintained and must never enter
 * TASK_FIELDS, where undo would carry it and the frozen `tasks[]` projection
 * would publish it. Its one reader is the completion filing
 * (hooks/use-completion-filing.ts), which asks only about the handful of
 * finished rows still sitting in the braindump.
 *
 * Reads `items`, not items_windowed: the column is not a completion array and
 * needs no window. A database without the column (pre-048) errors here, and the
 * caller treats any error as "file nothing".
 */
export async function fetchCompletedAt(
  ids: readonly string[],
  client?: DbClient,
): Promise<Map<string, string>> {
  const supabase = client ?? createClient();
  const stamps = new Map<string, string>();
  // Chunked so a large pile cannot outgrow the request URL an `in` list lives in.
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase
      .from('items')
      .select('id, completed_at')
      .in('id', ids.slice(i, i + 100))
      .not('completed_at', 'is', null);
    if (error) throw error;
    for (const row of (data ?? []) as { id: string; completed_at: string | null }[]) {
      if (row.completed_at) stamps.set(row.id, row.completed_at);
    }
  }
  return stamps;
}

/**
 * Resolve a container NAME to its id, server-side (migration 027).
 *
 * THE AGENT PATH HAS NO STORE. Every client write goes through planner-store's
 * projectIdFor/groupIdFor, which read containers already in memory — but
 * /api/agent/tasks and /api/agent/habits never touch Zustand, and the create and
 * update schemas deliberately refuse an agent-supplied id (an agent holds no
 * id↔name map, so a body carrying both could only disagree with itself). Without
 * this, an agent naming a project got a row with the name and a NULL id, which
 * is invisible to the id-keyed rename fan-out — the exact orphaning Phase 0
 * exists to remove.
 *
 * Returning null for an unmatched name is a RESULT, not a failure, and callers
 * must write it: an agent moving an item to a container that has no row has to
 * clear the old id, or the fan-out will later drag the item back into the
 * container it was moved out of.
 *
 * A missing table (pre-027 clone, rolled-back migration) yields undefined, which
 * callers translate into "write no id column at all" — the PGRST204 guard.
 */
async function lookupContainerId(
  supabase: DbClient,
  name: string,
  userId?: string,
): Promise<string | null | undefined> {
  // Filters BEFORE .limit(): supabase-js returns a PostgrestTransformBuilder
  // from limit(), and that has no .eq() — chaining the other way round throws
  // at runtime, and DbClient is `any`, so nothing would have flagged it.
  //
  // Not filtered on deleted_at, matching 027's backfill: (user_id, name) is
  // unique across deleted rows too, so there is at most one candidate, and
  // keeping the link is what lets a Trash restore reconnect its members.
  try {
    let query = supabase.from('projects').select('id, name').eq('name', name);
    if (userId) query = query.eq('user_id', userId);
    const { data, error } = await query.limit(1);
    // Distinguish "no such container" (null — clear the id) from "cannot ask"
    // (undefined — leave the column out of the write entirely).
    if (error) return undefined;
    if (data?.[0]?.id) return data[0].id;

    // CONTAINERS FOLD CASE, and matching the store here is not tidiness. The
    // client resolver (projectIdFor), getProjectEmoji, getProjectColor and
    // addProject's de-dupe all normalise (`CONTAINER_KINDS.project.caseFold`),
    // so an agent naming "wellness" against a row called "Wellness" is filing
    // into the container the app considers the same one. Exact-only, this
    // returns null — and null does not merely fail to link, it CLEARS an id that
    // was already correct, putting the item outside the rename fan-out.
    //
    // Folding used to apply to habit groups only; 039 left one classify kind
    // with `caseFold: true`, so it applies to every container now.
    //
    // A second round trip rather than `ilike`: a container legitimately named
    // "100%" or "a_b" would turn into a wildcard pattern and match the wrong
    // row. Container counts are small (a dozen or so on the live database) and
    // this only runs after an exact miss.
    let all = supabase.from('projects').select('id, name');
    if (userId) all = all.eq('user_id', userId);
    const { data: rows, error: allError } = await all;
    if (allError) return undefined;
    const folded = name.toLowerCase();
    return (
      (rows as { id: string; name: string }[] | null)?.find(
        (r) => r.name.toLowerCase() === folded,
      )?.id ?? null
    );
  } catch {
    // Creating an item must never fail because a container lookup did. The
    // worst case here is the pre-027 behaviour — a row with a name and no id —
    // which is recoverable by re-running the migration's backfill. A thrown
    // lookup would instead lose the item the user just typed.
    return undefined;
  }
}

/**
 * Fill in the container id implied by a name-only PATCH. Agent path only —
 * `updateTask`/`updateHabit` are the legacy wrappers, and `lib/agent-api.ts` is
 * their only caller in the tree (the store calls `updateItem` directly, and
 * `planner().updateTask` is the unrelated store action).
 *
 * THAT SEPARATION IS THE WHOLE POINT, and putting this in `updateItem` was a
 * bug. A name-only patch does NOT reliably mean "re-file": undo sends one too.
 * Renaming a project rewrites its members' `project` text in the same set(), so
 * undo's `diffItem` produces exactly `{project: <old name>}` — no id, because
 * the member's id never moved. Resolved there, that patch looked like a re-file
 * into a container whose name had not been restored yet (the item loop runs
 * before `syncContainers`, and both are unawaited), so it wrote
 * `project_id = null` onto every member and silently unlinked the container it
 * was supposed to be restoring. Requiring an explicit agent entry point makes
 * that unrepresentable rather than merely unlikely.
 */
async function withResolvedUpdate(
  supabase: DbClient,
  updates: Record<string, unknown>,
  userId?: string,
): Promise<Record<string, unknown>> {
  // One field for one axis since 039 — this took a `kind` only to pick between
  // `group` and `project`.
  // An explicit id wins; no name means nothing to re-file.
  if (!('project' in updates) || 'projectId' in updates) return updates;
  const name = updates.project;
  // Null, not "leave it": an agent moving an item to a container with no row
  // has to CLEAR the old id, or the fan-out drags the item back into the
  // container it was moved out of.
  const resolved =
    typeof name === 'string' && name
      ? await lookupContainerId(supabase, name, userId)
      : null;
  return resolved === undefined ? updates : { ...updates, projectId: resolved };
}

/**
 * Fill in the container id for a create, when a name is present and no id is.
 * The store already resolves its own, so this only ever fires for agent writes.
 */
async function withResolvedContainer(
  supabase: DbClient,
  userId: string,
  item: Item,
): Promise<Item> {
  if (!item.project || item.projectId !== undefined) return item;
  const id = await lookupContainerId(supabase, item.project, userId);
  return id === undefined ? item : { ...item, projectId: id ?? undefined };
}

/**
 * Columns added by later migrations (032's reminder pair, 066's size) that a
 * write may name before the migration has run.
 *
 * reminderColumns (above) already omits them from an INSERT when no reminder is
 * set, and the update path cannot do even that: the ItemDialog's whole-item
 * save passes DRAFT_KEYS, which includes the reminder fields, so EVERY modal
 * edit names reminder_time. PostgREST rejects the entire statement with
 * PGRST204 when one named column is missing, so unguarded that means a deploy
 * landing before `pnpm db:push` breaks editing any item at all — and creating
 * one WITH a reminder loses it outright.
 *
 * The retry both paths use is loadSettings' fallback applied to items: drop the
 * not-yet-migrated columns and try once more, so the write lands and only the
 * reminder half (or the size) is deferred.
 */
const DEFERRABLE_WRITE_COLUMNS = ['reminder_time', 'reminder_anchor', 'size', 'ai_mode', 'moved_dates'] as const;

/** True only for "the database doesn't have a column we asked for". */
export function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST204') return true;
  return /column\b.*\bdoes not exist/i.test(error.message ?? '');
}

/**
 * A container write that survives a database without migration 049's `notes`
 * column. PostgREST rejects a whole row naming a column it lacks, so a note
 * riding along would sink a rename, a pause or an undo's full restore with it.
 * A missing-column rejection with `notes` in the row retries once without it:
 * everything else lands, the note does not. A row that was ONLY the note has
 * nothing left to write — false then, so a caller does not announce a change.
 */
async function writeWithoutNotesFallback(
  table: string,
  row: Record<string, unknown>,
  write: (row: Record<string, unknown>) => PromiseLike<{ error: { code?: string; message?: string } | null }>,
): Promise<boolean> {
  let { error } = await write(row);
  // 091's task_order rides the same fallback: a drag in a project's panel
  // against a database without it drops the order and keeps the rest.
  const late = ['notes', 'task_order'].filter((k) => k in row);
  if (error && isMissingColumnError(error) && late.length > 0) {
    const rest = { ...row };
    for (const k of late) delete rest[k];
    console.warn(
      `[db] ${table} is missing a column this build writes (${error.message}). ` +
        `Retrying without ${late.join(', ')} — apply supabase/migrations/049_container_notes.sql ` +
        'and 091_project_task_order.sql.',
    );
    if (Object.keys(rest).length === 0) return false;
    ({ error } = await write(rest));
  }
  if (error) throw error;
  return true;
}

/**
 * `notify: false` keeps a create off the plugin webhook. The browser's creates
 * never reach a webhook (there is no service key in a browser, so notifyPlugins
 * is a no-op there), and the iPhone's capture route passes `false` so a phone
 * capture stays as silent to OpenClaw as the same capture typed on the web.
 * The `create` event row is written either way.
 */
export async function createItem(
  userId: string,
  item: Item,
  client?: DbClient,
  opts: { notify?: boolean; by?: EventActor } = {},
): Promise<void> {
  const supabase = client ?? createClient();
  const linked = await withResolvedContainer(supabase, userId, item);
  const row = itemToRow(userId, linked) as unknown as Record<string, unknown>;
  let { error } = await supabase.from('items').insert(row);

  // reminderColumns already omits these when no reminder is set, so a plain
  // create against a pre-029 database is fine. Creating an item WITH a reminder
  // is not: PostgREST rejects the whole insert with PGRST204 and the item is
  // lost outright — a worse outcome than the update path's, which this retry
  // was written for. Same fallback, applied to the insert.
  if (error && isMissingColumnError(error)) {
    const stable = { ...row };
    let dropped = false;
    for (const column of DEFERRABLE_WRITE_COLUMNS) {
      if (column in stable) {
        delete stable[column];
        dropped = true;
      }
    }
    if (dropped) {
      console.warn(
        `[db] items is missing a column this build writes (${error.message}). ` +
          'Retrying the create without the reminder and size columns — the item is saved, ' +
          'its reminder or size is not. Apply the pending migration (032 or 066).',
      );
      ({ error } = await supabase.from('items').insert(stable));
    }
  }

  if (error) throw error;
  const dbType = itemDbType(item);
  if (opts.notify ?? true) {
    notifyItemChange(userId, dbType, {
      action: 'create',
      [getItemTypeConfig(dbType).webhookPayloadKey]: legacyPayload(item),
    });
  }
  recordItemEvent(item.id, dbType, 'create', { title: item.title }, userId, client, opts.by);
}

/**
 * Batch create — one INSERT statement for the whole set (the bulk-add path).
 *
 * One statement rather than N createItem calls for two reasons beyond round
 * trips: it narrows the undo-races-insert window (⌘Z right after a bulk add
 * diffs against rows whose inserts haven't landed; dbDeleteItem's UPDATE
 * matches nothing and the stragglers resurrect on reload) to a single flight,
 * and it makes the batch all-or-nothing instead of leaving a random prefix on
 * failure. The flip side is that every row gets the statement's created_at —
 * callers must stamp explicit `order` values if display order matters, because
 * created_at cannot tiebreak within the batch.
 *
 * Writes the TABLE, never the items_windowed read view.
 */
export async function createItems(userId: string, items: Item[], client?: DbClient): Promise<void> {
  if (items.length === 0) return;
  const supabase = client ?? createClient();
  const linked = await Promise.all(items.map((item) => withResolvedContainer(supabase, userId, item)));
  const rows = linked.map((item) => itemToRow(userId, item) as unknown as Record<string, unknown>);

  // PostgREST bulk inserts need every object to carry the same keys, and
  // itemToRow's pause/container/reminder spreads are conditional — null-fill
  // the union so a row with a project doesn't reject the row without one.
  const allKeys = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) allKeys.add(key);
  for (const row of rows) for (const key of allKeys) if (!(key in row)) row[key] = null;

  let { error } = await supabase.from('items').insert(rows);

  // Same migration-032 fallback as createItem, applied batch-wide: losing the
  // reminder halves beats losing every item in the paste.
  if (error && isMissingColumnError(error)) {
    let dropped = false;
    const stable = rows.map((row) => {
      const copy = { ...row };
      for (const column of DEFERRABLE_WRITE_COLUMNS) {
        if (column in copy) {
          delete copy[column];
          dropped = true;
        }
      }
      return copy;
    });
    if (dropped) {
      console.warn(
        `[db] items is missing a column this build writes (${error.message}). ` +
          'Retrying the batch create without the reminder and size columns — the items are ' +
          'saved, their reminders or sizes are not. Apply the pending migration (032 or 066).',
      );
      ({ error } = await supabase.from('items').insert(stable));
    }
  }

  if (error) throw error;
  for (const item of linked) {
    const dbType = itemDbType(item);
    notifyItemChange(userId, dbType, {
      action: 'create',
      [getItemTypeConfig(dbType).webhookPayloadKey]: legacyPayload(item),
    });
    recordItemEvent(item.id, dbType, 'create', { title: item.title }, userId, client);
  }
}

export async function updateItem(
  id: string,
  type: string,
  updates: Partial<Task> | Partial<HabitItem>,
  userId?: string,
  client?: DbClient,
  /**
   * `ownerId` adds `user_id = ownerId` to the row update: a service-role
   * caller (the recipe runner, lib/recipes/server/) scopes every write to one
   * user itself, since RLS does not. Not the webhook's `userId`.
   */
  opts: { ownerId?: string; by?: EventActor } = {},
): Promise<void> {
  const supabase = client ?? createClient();
  const scoped = <Q extends { eq: (column: string, value: string) => Q }>(q: Q): Q =>
    opts.ownerId ? q.eq('user_id', opts.ownerId) : q;
  // Per-date arrays are applied as intents and removed from the body BEFORE
  // the allowlist sees it — they have no column mapping any more.
  const routedDates = 'completedDates' in updates || 'skippedDates' in updates;
  const reconciled = routedDates
    ? await reconcileDateArrays(supabase, id, type, updates as Record<string, unknown>)
    : (updates as Record<string, unknown>);

  const row = updatesToRow(type, reconciled as Partial<Task> | Partial<HabitItem>);
  if (Object.keys(row).length === 0) {
    // A body carrying ONLY completedDates/skippedDates leaves an empty row, but
    // it is not a no-op — the intents above already landed. Fall through to the
    // notify so it still emits the webhook and feed entry that an absolute-array
    // update used to, rather than going silent for exactly the agent bodies this
    // reconciliation exists to serve.
    if (!routedDates) return;
  } else {
    let { error } = await scoped(supabase.from('items').update(row).eq('id', id).eq('type', type));

    // Schema-behind fallback, applied AFTER reconciliation so it can only ever
    // drop reminder columns — the per-date arrays are already gone from `row`
    // by this point and are never candidates for it.
    if (error && isMissingColumnError(error)) {
      const stable: Record<string, unknown> = { ...row };
      let dropped = false;
      for (const column of DEFERRABLE_WRITE_COLUMNS) {
        if (column in stable) {
          delete stable[column];
          dropped = true;
        }
      }
      if (dropped) {
        console.warn(
          `[db] items is missing a column this build writes (${error.message}). ` +
            'Retrying without the reminder and size columns — the reminder or size was not ' +
            'saved. Apply the pending migration (032 or 066) to fix this.',
        );
        if (Object.keys(stable).length > 0) {
          ({ error } = await scoped(supabase.from('items').update(stable).eq('id', id).eq('type', type)));
        } else {
          error = null;
        }
      }
    }

    if (error) throw error;
  }
  // Reports the ORIGINAL updates, arrays included: the dates really are set now,
  // and the webhook payload is a pinned external contract — narrowing it to the
  // post-reconcile body would drop completion changes from tasks.updated.
  if (userId) notifyItemChange(userId, type, { action: 'update', id, updates });
  // The owner a service-role caller scoped by: item_events.user_id defaults to
  // auth.uid(), which is NULL on that client, so the feed row needs it named.
  recordItemEvent(id, type, 'update', updates as Record<string, unknown>, userId ?? opts.ownerId, client, opts.by);
}

/**
 * Switch an item's type in place (lib/item-convert.ts builds `target`).
 *
 * One UPDATE carrying the new `type` AND the new type's full column set, for
 * two reasons. `items_status_check` ties the status vocabulary to the type
 * (021), so the two must land in the same statement. And every other write in
 * this file filters on the OLD type: an autosave queued just before the switch
 * can land after it and match zero rows, so the switch itself carries the
 * latest title, notes, time and the rest rather than trusting that write.
 *
 * The per-date arrays are left out: the switch doesn't change them, and their
 * columns belong to the completion and skip RPCs (see reconcileDateArrays).
 * Columns only the old type reads (a habit's streak, a task's start date) stay
 * on the row untouched; nothing reads them under the new type, and switching
 * back overwrites them.
 *
 * Throws when no row matched, so a switch that raced another one surfaces
 * instead of leaving the store and the table on different types.
 *
 * Webhooks: the legacy events are per kind, so a plugin mirroring tasks and
 * habits sees a delete under the old kind and a create under the new one.
 */
export async function changeItemType(
  id: string,
  fromType: string,
  target: Item,
  userId?: string,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const toType = itemDbType(target);
  const row = itemToRow(userId ?? '', target) as unknown as Record<string, unknown>;
  delete row.id;
  delete row.user_id;
  delete row.completed_dates;
  delete row.skipped_dates;
  delete row.moved_dates; // set_item_move's, as the date lists are their own RPCs'
  // itemToRow leaves these out when unset (the INSERT-side PGRST204 guards),
  // but an UPDATE that leaves them out leaves the OLD values behind — undoing a
  // task → habit switch would keep the orphan project's id on an unfiled task,
  // or a pause the target no longer has. A switch writes the whole shape, so
  // unset means cleared.
  const clearable = ['project_id', 'paused_at', 'paused_until', 'reminder_time', 'reminder_anchor', 'size'];
  if (target.type !== 'habit') clearable.push('ai_status_at');
  for (const column of clearable) if (!(column in row)) row[column] = null;

  let { data, error } = await supabase
    .from('items')
    .update(row)
    .eq('id', id)
    .eq('type', fromType)
    .select('id');
  if (error && isMissingColumnError(error)) {
    // Same schema-behind fallback as updateItem: only the reminder columns
    // can be dropped, and only they are.
    for (const column of DEFERRABLE_WRITE_COLUMNS) delete row[column];
    ({ data, error } = await supabase
      .from('items')
      .update(row)
      .eq('id', id)
      .eq('type', fromType)
      .select('id'));
  }
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(`changeItemType: no ${fromType} row ${id} to switch to ${toType}`);
  }

  if (userId) {
    notifyItemChange(userId, fromType, { action: 'delete', id });
    notifyItemChange(userId, toType, {
      action: 'create',
      [getItemTypeConfig(toType).webhookPayloadKey]: legacyPayload(target),
    });
  }
  recordItemEvent(id, toType, 'update', { type: toType }, userId, client);
}

export async function deleteItem(id: string, type: string, userId?: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const deletedAt = new Date().toISOString();
  const { error } = await supabase
    .from('items')
    .update({ deleted_at: deletedAt })
    .eq('id', id)
    .eq('type', type);
  if (error) throw error;
  // Cascade to subtasks HERE, not only in the store's deleteTask: agent
  // deletes never pass through the store, and the store can only cascade
  // children it has fetched. The FK's ON DELETE SET NULL covers only the hard
  // purge — without this, a soft-deleted parent leaves live-but-unreachable
  // children that resurrect as free-floating tasks when the purge runs.
  // Idempotent alongside the store's own per-child deletes: those re-stamp the
  // child with their own instant, which is harmless because NOTHING keys on the
  // two stamps agreeing. Phase 4's restore cascade tried to and had to stop —
  // see restoreItem.
  // Every type, habits included: a habit's steps are subtasks too.
  {
    const { error: childError } = await supabase
      .from('items')
      .update({ deleted_at: deletedAt })
      .eq('parent_item_id', id)
      .is('deleted_at', null);
    if (childError) console.error('subtask delete cascade failed', childError);
  }
  if (userId) notifyItemChange(userId, type, { action: 'delete', id });
  recordItemEvent(id, type, 'delete', {}, userId, client);
}

/**
 * Referential guard for parentItemId writes (agent API): the parent must be
 * the caller's own live item whose type grows subtasks (a habit's are its
 * steps) and that is not itself a subtask — the single-level rule is what makes cycles impossible — and an item can never
 * be its own parent. Returns a human-readable problem, or null when valid.
 */
export async function validateParentItemId(
  client: DbClient,
  userId: string,
  childId: string | null,
  parentId: string,
): Promise<string | null> {
  if (childId && parentId === childId) return 'an item cannot be its own parent';
  const { data, error } = await client
    .from('items')
    .select('id, type, parent_item_id, deleted_at')
    .eq('id', parentId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data || data.deleted_at) return 'parent item not found';
  if (!getItemTypeConfig(data.type).subtasks) return `${data.type} items cannot have subtasks`;
  if (data.parent_item_id) return 'subtasks cannot be nested';
  return null;
}

// No plugin notify, matching the legacy restoreTask/restoreHabit exactly — a
// 'restore' webhook action would widen the pinned event contract (Phase 5).
//
// RESTORES THE SUBTASKS IN THE BIN UNDER IT, which deleteItem's cascade above
// made necessary and nothing supplied until Phase 4. Clearing one row is not
// the inverse of stamping N+1: a parent restored alone comes back with its
// checklist silently missing, and no surface anywhere would say so.
//
// EVERY trashed child, NOT the ones sharing the parent's deleted_at. The first
// version of this matched on the timestamp, reasoning that the cascade stamps
// co-deleted children with the parent's exact instant so a subtask thrown away
// EARLIER would correctly stay behind. Review killed it twice over:
//
//  1. The stamps are not reliably equal. planner-store's deleteTask fires its
//     own dbDeleteItem per child AFTER the parent's, each computing a fresh
//     `new Date().toISOString()`, and that per-child write is unguarded while
//     the parent's cascade is `.is('deleted_at', null)` — so the child's own
//     stamp always wins. Measured over 20k simulated gestures they diverge in
//     0.3–2% of deletes. An invariant held together by two clocks landing in
//     the same millisecond is not an invariant.
//  2. It produced a state with no way out. listDeleted skipped a child whenever
//     its parent was trashed, but rolled it up only when the stamps matched —
//     two predicates that are not complements. A subtask binned on Monday whose
//     parent followed on Tuesday appeared in NO row: not its own, not under the
//     parent, and the stamp-matched cascade would not restore it either.
//
// So the rule is now the same one in all three places — the bin, the roll-up
// and this cascade all ask only "is the parent in the bin too". The cost is
// that a subtask deleted deliberately before its parent comes back with the
// parent; the alternative was that it never came back at all.
export async function restoreItem(id: string, type: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('items')
    .update({ deleted_at: null })
    .eq('id', id)
    .eq('type', type);
  if (error) throw error;

  // Every type, habits included (deleteItem's cascade, mirrored).
  {
    const { error: childError } = await supabase
      .from('items')
      .update({ deleted_at: null })
      .eq('parent_item_id', id)
      .not('deleted_at', 'is', null);
    // Logged, never thrown: the parent is already back, and failing the whole
    // restore here would leave the user with no way to retry the half that
    // worked. Mirrors deleteItem's cascade exactly.
    if (childError) console.error('subtask restore cascade failed', childError);
  }
}

export async function toggleItemCompletedDate(id: string, type: string, dateStr: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase.rpc('toggle_item_completed_date', {
    item_id: id,
    item_type: type,
    date_str: dateStr,
  });
  if (error) throw error;
}

/**
 * Declare the desired completion state for one date — idempotent under
 * retries, stale clients, and request reordering (unlike a parity toggle).
 * The RPC also owns the streak transition (moves only when the date array
 * actually changes); pass adjustStreak=false when restoring an absolute
 * snapshot (undo/redo) that patches streak separately.
 */
export async function setItemCompletion(
  id: string,
  type: string,
  dateStr: string,
  completed: boolean,
  adjustStreak = true,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase.rpc('set_item_completion', {
    item_id: id,
    item_type: type,
    date_str: dateStr,
    completed,
    adjust_streak: adjustStreak,
  });
  if (error) throw error;
  reportCompletion(id, dateStr, completed);
}

/**
 * Tell the server a completion just landed, so a live stake can act on it.
 *
 * HOOKED HERE, at the DB boundary, and not in the store — which is the whole
 * point. There are at least five ways to tick a habit (the grid checkbox, the
 * bulk verb, the item panel, the EOD review, undo/redo), every one of them ends
 * up on this RPC, and hooking them individually is a list that would be wrong
 * within a month. One funnel, one report.
 *
 * Browser only, through a dynamic import: this same module is used by
 * /api/reminders/act on the server, where the two zustand stores the reporter
 * gates on do not exist and where a fetch back into our own deployment is the
 * pattern lib/push-send.ts exists to have removed. The act route calls
 * reportLiveCompletion directly instead.
 *
 * Deliberately not awaited and never able to reject. The completion is already
 * written; this is a report about it, and a Beeminder outage must not surface
 * as a failed checkbox.
 */
function reportCompletion(id: string, dateStr: string, completed: boolean): void {
  if (typeof window === 'undefined') return;
  void import('./stakes/live-client')
    .then((m) => m.reportCompletionFromClient(id, dateStr, completed))
    .catch(() => {
      /* Best-effort; the nightly settlement is the backstop. */
    });
}

/**
 * Declare the desired skip state for one date (migration 029) — the twin of
 * setItemCompletion, and idempotent for the same reasons.
 *
 * Skip exclusivity (a skipped occurrence is not a completed one) is NOT here:
 * callers that need it issue a setItemCompletion(false) alongside, because that
 * RPC owns the streak column and two RPCs with a claim on streak is the desync
 * migration 020 exists to prevent.
 */
export async function setItemSkip(
  id: string,
  type: string,
  dateStr: string,
  skipped: boolean,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase.rpc('set_item_skip', {
    item_id: id,
    item_type: type,
    date_str: dateStr,
    skipped,
  });
  if (error) throw error;
}

/**
 * Move one occurrence of a recurring item (migration 095): the one that belongs
 * to `from` is done on `to`, or back on its own day when `to` is null. One key
 * of `moved_dates`, never the whole map, for setItemSkip's reasons.
 */
export async function setItemMove(
  id: string,
  type: string,
  from: string,
  to: string | null,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase.rpc('set_item_move', {
    item_id: id,
    item_type: type,
    from_date: from,
    to_date: to,
  });
  if (error) throw error;
}

/**
 * Translate an ABSOLUTE completedDates/skippedDates array in an update body
 * into per-date intents, and strip it from the updates the allowlist will see.
 *
 * THE HAZARD THIS CLOSES. Both arrays used to be written whole:
 * `row.completed_dates = updates.completedDates`. That makes the writer's copy
 * the new truth, which is only safe while every writer holds the complete
 * history. Two writers don't:
 *
 *   * An agent's update_task sends "the full set of ISO date strings
 *     representing all completion dates" (the 0.2 plugin's tools, and MCP's
 *     dsul_update_task, lib/mcp/tools.ts) — a set a model composed from the
 *     context it read, not one read from this row.
 *   * Every client, since migration 031: fetchItems now reads items_windowed,
 *     so what a browser holds is the last COMPLETION_READ_WINDOW_DAYS of a
 *     history that may run for years.
 *
 * HOW IT RESOLVES. Additions are unconditional: a date in the body that the row
 * lacks is set. Retractions are BOUNDED — a date on the row that the body omits
 * is cleared only if it falls inside COMPLETION_RETRACTION_WINDOW_DAYS. Outside
 * that window it is left alone, because "the writer retracted this date" and
 * "the writer was never sent this date" are indistinguishable in an absolute
 * array, and only one of those two readings is recoverable if you guess wrong.
 *
 * That bound is the other half of migration 031, which trims reads to
 * COMPLETION_READ_WINDOW_DAYS. THE TWO MUST NOT BE SEPARATED: windowing reads
 * without bounding retraction here turns every agent write into silent history
 * deletion, and the read window is what creates partial writers in the first
 * place. The retraction window is deliberately the larger of the two so that a
 * client whose fetch has gone stale can still retract what it was actually
 * served — see lib/completion-window.ts for why the gap exists.
 *
 * `streak` is untouched either way: a whole-array write never moved it, and the
 * reconciled intents pass adjustStreak=false so they don't either.
 *
 * What this buys beyond the windowing: the write goes through the atomic
 * per-date RPCs, so it no longer clobbers a concurrent toggle, no longer inverts
 * intent against a stale client (migration 020's two flaws, which skipped_dates
 * still had because it never got an RPC), and no longer has a column mapping
 * anything can reach by accident.
 *
 * planner-store's undo/redo path has open-coded this diff since the unified
 * items refactor (it deletes completedDates from the patch and replays it as
 * intents). This is that guard, moved to the boundary where nothing can bypass
 * it. The store still emits intents directly on its hot paths — it knows the
 * delta already and shouldn't pay for a read to rediscover it.
 */
async function reconcileDateArrays(
  supabase: DbClient,
  id: string,
  type: string,
  updates: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const hasCompleted = 'completedDates' in updates;
  const hasSkipped = 'skippedDates' in updates;
  if (!hasCompleted && !hasSkipped) return updates;

  const rest = { ...updates };
  delete rest.completedDates;
  delete rest.skippedDates;

  const { data, error } = await supabase
    .from('items')
    .select('completed_dates, skipped_dates')
    .eq('id', id)
    .eq('type', type)
    .maybeSingle();
  // No row (deleted, wrong type, another tenant's id under RLS) means there is
  // nothing to reconcile against. Returning `rest` lets the caller's remaining
  // fields take their normal path — including the no-op early return when the
  // body carried nothing else.
  if (error || !data) {
    if (error) console.error('completion reconcile read failed', error);
    return rest;
  }

  const row = data as { completed_dates: string[] | null; skipped_dates: string[] | null };
  const intents: Promise<void>[] = [];

  // The retraction bound. A date the body omits is cleared ONLY if it falls
  // inside the window an absolute writer could plausibly have been served;
  // anything older is untouchable through this path, because a writer that was
  // never sent a date cannot be retracting it. Dates are YYYY-MM-DD, so the
  // string compare is a chronological one.
  const cutoff = windowStart(COMPLETION_RETRACTION_WINDOW_DAYS);
  const retractable = (d: string) => d >= cutoff;

  if (hasCompleted) {
    const desired = new Set((updates.completedDates as string[] | null) ?? []);
    const current = new Set(row.completed_dates ?? []);
    // adjustStreak=false, matching the absolute write this replaces: a whole-array
    // update never moved streak (the allowlist carried it as its own field, and
    // callers that want it moved say so). Letting the reconciled intents adjust it
    // would make streak jump by the SIZE OF THE DIFF — an agent body that dropped a
    // year of dates would decrement it to zero — which is a new behavior smuggled
    // in under a mechanism change. Same reasoning as undo/redo's absolute restore.
    for (const d of desired) {
      if (!current.has(d)) intents.push(setItemCompletion(id, type, d, true, false, supabase));
    }
    for (const d of current) {
      if (!desired.has(d) && retractable(d)) {
        intents.push(setItemCompletion(id, type, d, false, false, supabase));
      }
    }
  }

  if (hasSkipped) {
    const desired = new Set((updates.skippedDates as string[] | null) ?? []);
    const current = new Set(row.skipped_dates ?? []);
    for (const d of desired) {
      if (!current.has(d)) intents.push(setItemSkip(id, type, d, true, supabase));
    }
    for (const d of current) {
      if (!desired.has(d) && retractable(d)) {
        intents.push(setItemSkip(id, type, d, false, supabase));
      }
    }
  }

  await Promise.all(intents);
  return rest;
}

/**
 * Service-role ownership pre-check for the agent API routes. The service
 * client bypasses RLS, so routes MUST call this before any write. The type
 * filter keeps per-kind endpoints scoped: /api/agent/tasks/:id 404s for a
 * habit id exactly as it did when the kinds lived in separate tables.
 */
export async function verifyItemOwnership(
  client: DbClient,
  id: string,
  type: string,
  userId: string,
): Promise<boolean> {
  const { data } = await client
    .from('items')
    .select('user_id')
    .eq('id', id)
    .eq('type', type)
    .is('deleted_at', null)
    .single();
  return !!data && data.user_id === userId;
}

// ---- Item type definitions (user-defined types, migration 021) ----

interface ItemTypeDefRow {
  id: string;
  name: string;
  label: string;
  label_plural: string;
  icon?: string | null;
  color?: string | null;
  config?: Record<string, unknown> | null;
}

function itemTypeDefFromRow(row: ItemTypeDefRow): ItemTypeDef {
  return {
    id: row.id,
    name: row.name,
    label: row.label,
    labelPlural: row.label_plural,
    icon: row.icon ?? undefined,
    color: row.color ?? undefined,
    config: row.config ?? undefined,
  };
}

/**
 * Resilient on purpose: returns null if the table doesn't exist yet (deploy
 * raced ahead of migration 021) so the app degrades to built-in types
 * instead of failing its whole data load. null (vs []) lets the store gate
 * the WRITE path too — pre-migration, creating a type would optimistically
 * succeed and then silently vanish on reload.
 */
export async function fetchItemTypes(userId: string, client?: DbClient): Promise<ItemTypeDef[] | null> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('item_types')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) {
    console.warn('fetchItemTypes failed (migration 021 applied?):', error.message);
    return null;
  }
  return itemTypesFromRows(data as ItemTypeDefRow[]);
}

function itemTypesFromRows(rows: ItemTypeDefRow[]): ItemTypeDef[] {
  return rows.map(itemTypeDefFromRow);
}

export async function createItemType(userId: string, def: ItemTypeDef, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase.from('item_types').insert({
    id: def.id,
    user_id: userId,
    name: def.name,
    label: def.label,
    label_plural: def.labelPlural,
    icon: def.icon ?? null,
    color: def.color ?? null,
    config: def.config ?? {},
  });
  if (error) throw error;
}

export async function updateItemType(
  id: string,
  updates: Partial<Omit<ItemTypeDef, 'id' | 'name'>>,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const row: Record<string, unknown> = {};
  if ('label' in updates) row.label = updates.label;
  if ('labelPlural' in updates) row.label_plural = updates.labelPlural;
  if ('icon' in updates) row.icon = updates.icon ?? null;
  if ('color' in updates) row.color = updates.color ?? null;
  if ('config' in updates) row.config = updates.config ?? {};
  if (Object.keys(row).length === 0) return;
  const { error } = await supabase.from('item_types').update(row).eq('id', id);
  if (error) throw error;
}

/**
 * Hard delete — item_types has no trash. Items of the type are NOT touched:
 * they keep their slug and fall back to the registry's default template.
 */
export async function deleteItemType(id: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase.from('item_types').delete().eq('id', id);
  if (error) throw error;
}

// ---- Official extensions (per-user toggles, migration 026) ----

/**
 * Enabled/disabled rows for official extensions. A row exists only once the
 * user has touched a toggle; absent slugs fall back to the manifest's
 * defaultEnabled (lib/extension-registry.ts).
 *
 * Contract (the seasons/routines discrimination, not fetchItemTypes' loose
 * one): null means THE TABLE IS MISSING (migration 026 not applied) — the
 * store latches the feature off and its settings rows explain the migration.
 * Any other error (network blip, 5xx, auth hiccup) RETHROWS, because a
 * transient failure latched as "needs a database update" is a lie the user
 * cannot dispel for the whole session; the store catches and leaves itself
 * retryable instead.
 */
export async function fetchUserExtensions(
  userId: string,
  client?: DbClient,
): Promise<Record<string, boolean> | null> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('user_extensions')
    .select('slug, enabled')
    .eq('user_id', userId);
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      console.warn('fetchUserExtensions: migration 026 not applied yet — extensions latched off.');
      return null;
    }
    throw error;
  }
  return Object.fromEntries(
    (data as { slug: string; enabled: boolean }[]).map((row) => [row.slug, row.enabled]),
  );
}

/**
 * Per-extension settings (user_extensions.config), keyed by slug.
 *
 * A SEPARATE call from fetchUserExtensions rather than a wider select on it,
 * deliberately. That function's `Record<string, boolean> | null` return is the
 * availability latch the extensions store gates every write on, and widening it
 * would mean re-deriving "is the table there" from a different shape at the one
 * place that must never get it wrong. The two run in the same Promise.all, so
 * the extra call costs no wall-clock.
 *
 * Same missing-table contract as its sibling: null means "not deployed".
 */
export async function fetchUserExtensionConfigs(
  userId: string,
  client?: DbClient,
): Promise<Record<string, Record<string, unknown>> | null> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('user_extensions')
    .select('slug, config')
    .eq('user_id', userId);
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') return null;
    throw error;
  }
  const out: Record<string, Record<string, unknown>> = {};
  for (const row of data as { slug: string; config: unknown }[]) {
    if (row.config && typeof row.config === 'object') {
      out[row.slug] = row.config as Record<string, unknown>;
    }
  }
  return out;
}

/**
 * Replace one extension's config blob.
 *
 * Whole-object, not a merge: the caller (the store) already holds the merged
 * value, and a server-side merge would need a read-modify-write that races the
 * next keystroke. `enabled` is omitted from the upsert payload on purpose — the
 * column has a DB default of false, so naming it here would silently switch an
 * extension OFF whenever someone edited its settings before toggling it on.
 */
export async function setUserExtensionConfig(
  userId: string,
  slug: string,
  config: Record<string, unknown>,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('user_extensions')
    .upsert({ user_id: userId, slug, config }, { onConflict: 'user_id,slug', ignoreDuplicates: false });
  if (error) throw error;
}

export async function setUserExtensionEnabled(
  userId: string,
  slug: string,
  enabled: boolean,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('user_extensions')
    .upsert({ user_id: userId, slug, enabled }, { onConflict: 'user_id,slug' });
  if (error) throw error;
}

// ---- Seasons & routines (migration 024) ----
//
// Two container kinds that gate VISIBILITY rather than describe an item, plus
// their membership join tables. Deliberately unlike projects in
// two ways: members are referenced by id (name references are why renaming
// those is still parked), and membership is many-to-many.
//
// No webhook notifications, unlike createProject below. The
// event-name enum is closed and notifyPlugins silently DROPS names a plugin
// never registered, so a 'seasons.updated' would go nowhere; and a synthetic
// tasks.updated nudge is equally dead, because every write here is
// browser-initiated while the plugin registry is an in-memory Map that only
// ever exists server-side. Deployed plugins refresh on their own ~5-minute
// TTL. See plan decision 6.
//
// Like fetchItemTypes, the fetches return null (not []) when the migration
// isn't applied yet, so the store can gate the WRITE path too — a pre-migration
// create would otherwise appear to succeed and vanish on reload.

/**
 * A missing table means the feature's migration hasn't been applied here —
 * return null so the store can gate the whole feature off, the fetchItemTypes
 * contract. ANY OTHER error rethrows: a transient network blip or an RLS
 * misconfiguration must not be indistinguishable from "the feature does not
 * exist", because the null latches the feature off (including its write path)
 * until a reload. This discriminates on the error code the way
 * missingEventsTable already does, rather than the looser catch-all
 * fetchItemTypes uses.
 *
 * The migration is a PARAMETER because this helper is shared. It used to
 * hardcode "024 … seasons/routines disabled", so the day goals arrived the one
 * diagnostic anybody sees during a deploy window pointed at the wrong migration
 * AND the wrong feature — in exactly the window the message exists to explain.
 */
function unavailable(
  fn: string,
  error: { code?: string; message?: string },
  migration: string,
  feature: string,
): null {
  if (error.code === '42P01' || error.code === 'PGRST205') {
    console.warn(`${fn}: migration ${migration} not applied yet — ${feature} disabled.`);
    return null;
  }
  // Anything else rethrows, and from Phase 2 that propagates out of
  // initializeStore's Promise.all and fails the WHOLE load — deliberately.
  //
  // Swallowing it looks kinder and is the dangerous option: routines would
  // arrive empty, every member of a paused routine would resolve as live, and
  // the auto-age sweep would see a pile of suddenly-unprotected overdue items
  // and unschedule them in one batch. Failing the load instead sets `error`,
  // which is one of the sweep's own gates (use-overdue-sweep.ts:147), so a
  // transient blip costs a retry rather than a silent mass-unschedule.
  throw error;
}

export interface RoutineRow {
  id: string;
  user_id: string;
  name: string;
  icon?: string | null;
  color?: string | null;
  paused_at?: string | null;
  paused_until?: string | null;
  sort_order?: number | null;
  usual_time?: string | null;
  /** 049. Absent on a database the migration has not reached. */
  notes?: string | null;
}

export interface SeasonRow {
  id: string;
  user_id: string;
  name: string;
  icon?: string | null;
  color?: string | null;
  state: string;
  starts_on?: string | null;
  ends_on?: string | null;
  sort_order?: number | null;
  /** Trigger-maintained; read-only here. See SeasonSchema.updatedAt. */
  updated_at?: string | null;
  /** 049. */
  notes?: string | null;
}

/**
 * Reconcile one membership join table against the desired member list.
 *
 * Membership arrives from the app as an array on the container (routine.itemIds
 * and friends) but lives normalized in the DB, so a container "update" carrying
 * members is a set difference, not a column write — a column-mapper-style
 * update would silently drop the key and undo of a membership change would
 * never reach the DB.
 *
 * `known` closes a race with the iPhone, which writes one membership row at a
 * time (addContainerMember / removeContainerMember, below) and, for a routine,
 * one place at a time (its reorder). A web tab's list is what it last fetched
 * plus its own change, and the web never refetches on its own, so without
 * `known` a tab older than a phone write would delete the phone's add, put
 * back the phone's remove and undo the phone's reorder on its next write to
 * that container. With it, the tab writes only its own differences:
 *
 *   - membership: a stored member the tab never knew of stays, and one it
 *     knew of that is gone stays gone;
 *   - a routine's order (`ordered`): when the tab only added or removed (the
 *     members it kept are in the order it knew them, and every addition comes
 *     after them), every stored row keeps its stored sort_order and the
 *     additions are inserted after the highest one. Only a tab that itself
 *     reordered (or placed an addition before a member it kept, as the undo
 *     of a removal does) writes the whole order, as without `known`.
 *
 * So a single writer with `known` lands the same membership in the same order
 * as before, but a routine's add or remove no longer rewrites the places of
 * the members it kept: an add is an insert after them, a remove a delete.
 * One exception: in a routine where any stored member has no sort_order (no
 * writer leaves one today), an addition takes none either
 * (addContainerMember's rule), so it sorts among the unplaced members by id
 * on the next read rather than last, where the whole-list upsert used to
 * number it.
 */
async function reconcileMembership(
  supabase: DbClient,
  table: string,
  ownerCol: string,
  ownerId: string,
  memberCol: string,
  userId: string,
  desired: string[],
  ordered = false,
  /**
   * The list the caller believed was stored, when it has one: then only the
   * caller's own changes are written. A stored member it didn't know of
   * (another device's add) is kept, and one it knew of that is gone by this
   * call's read (another device's remove) is not put back. Where this call
   * still upserts the members it kept (a season; a routine the caller
   * reordered), a remove that lands after this read and before that upsert is
   * put back: PostgREST has no transaction to hold the two together. Absent
   * (createRoutine, createSeason, the agent API's PATCH, an undo's restore of
   * a trashed container), the stored list is made to equal `desired`, as
   * before.
   */
  known?: readonly string[],
): Promise<void> {
  // A routine read with `known` also reads each row's place, which decides
  // whether the caller reordered and where its additions go.
  const keepsOrder = ordered && known !== undefined;
  const { data, error } = await supabase
    .from(table)
    .select(keepsOrder ? `${memberCol}, sort_order` : memberCol)
    .eq(ownerCol, ownerId)
    .eq('user_id', userId);
  if (error) throw error;

  const stored = (data ?? []) as unknown as Record<string, unknown>[];
  const current = new Set(stored.map((r) => r[memberCol] as string));
  // Dedupe before building rows: a repeated id makes Postgres abort the whole
  // statement with 21000 ("ON CONFLICT DO UPDATE command cannot affect row a
  // second time"), and a multi-add UI can produce one trivially.
  const members = [...new Set(desired)];
  const desiredSet = new Set(members);
  const knownList = known ? [...new Set(known)] : undefined;
  const knownSet = knownList ? new Set(knownList) : undefined;
  // current \ desired, and with `known` only what the caller knew of: a member
  // another device added since is not the caller's to remove.
  const removed = [...current].filter((id) => !desiredSet.has(id) && (!knownSet || knownSet.has(id)));
  // With `known`, a member the caller knew of that is no longer stored is
  // another device's remove, and is never written back.
  const putBack = (memberId: string) => !!knownSet && knownSet.has(memberId) && !current.has(memberId);
  const onConflict = `${ownerCol},${memberCol}`;

  // Additions BEFORE removals. The two sets are disjoint by construction
  // (removed = current \ desired), so the order can never cause a collision —
  // but PostgREST gives no cross-request transaction, so if the second
  // statement never runs, this ordering leaves a SUPERSET of the intended
  // membership (visible in the manager, removable by the user) rather than
  // silently dropping members the user asked to keep.
  if (keepsOrder && knownList && knownSet && !reordered(members.filter((m) => !putBack(m)), knownList, knownSet)) {
    // The caller added or removed and moved nothing: every stored place
    // stands, another device's reorder included. Its additions (the ones not
    // stored already) go after the highest place in its own order, under
    // addContainerMember's rule: where any stored member has no place, none
    // has one either, and it sorts among them by its id. ON CONFLICT DO
    // NOTHING, so a phone's add of the same item since this read is no error
    // and keeps the place the phone gave it.
    const places = stored.map((r) => r.sort_order as number | null | undefined);
    const unplaced = places.some((p) => p == null);
    const start = places.length === 0 ? 0 : Math.max(...places.map((p) => p ?? 0)) + 1;
    const rows = members
      .filter((m) => !knownSet.has(m) && !current.has(m))
      .map((memberId, i) => ({
        [ownerCol]: ownerId,
        [memberCol]: memberId,
        user_id: userId,
        sort_order: unplaced ? null : start + i,
      }));
    await upsertMembers(supabase, table, rows, { onConflict, ignoreDuplicates: true });
  } else {
    // Upsert rather than insert-the-difference: it adds new members AND
    // rewrites sort_order for existing ones in one statement, so a reorder
    // costs the same as an add. Every row it writes takes its index in
    // `desired` as its sort_order.
    const rows = members.flatMap((memberId, i) =>
      putBack(memberId)
        ? []
        : [{
            [ownerCol]: ownerId,
            [memberCol]: memberId,
            user_id: userId,
            ...(ordered ? { sort_order: i } : {}),
          }],
    );
    await upsertMembers(supabase, table, rows, { onConflict });
  }

  if (removed.length > 0) {
    const { error: deleteError } = await supabase
      .from(table)
      .delete()
      .eq(ownerCol, ownerId)
      .eq('user_id', userId)
      .in(memberCol, removed);
    if (deleteError) throw deleteError;
  }
}

/**
 * Whether `members` (the caller's list, less what another device removed)
 * moved anything the caller knew of: true unless the members it knew of are
 * in the order it knew them and every addition comes after all of them.
 */
function reordered(members: string[], known: readonly string[], knownSet: ReadonlySet<string>): boolean {
  const kept = new Set(members.filter((m) => knownSet.has(m)));
  const expected = [...known.filter((m) => kept.has(m)), ...members.filter((m) => !knownSet.has(m))];
  return expected.some((m, i) => members[i] !== m);
}

/** One upsert of every row, falling back to one per row past a member purged meanwhile. */
async function upsertMembers(
  supabase: DbClient,
  table: string,
  rows: Record<string, unknown>[],
  options: { onConflict: string; ignoreDuplicates?: boolean },
): Promise<void> {
  if (rows.length === 0) return;
  const { error: upsertError } = await supabase.from(table).upsert(rows, options);
  if (!upsertError) return;
  // Exactly ONE failure class is a per-row casualty worth surviving: a
  // member hard-purged since the store last read it (23503), which an undo
  // replaying a membership snapshot hits when the item left the 30-day
  // trash meanwhile. Everything else (RLS denial, missing table, bad uuid,
  // transport) is systemic and MUST surface, or the caller's optimistic
  // state silently diverges until the next reload.
  // (23505 is unreachable here: an upsert resolves a PK conflict to an UPDATE,
  // or to nothing with ignoreDuplicates, and these tables carry no other
  // unique constraint.)
  if (upsertError.code !== '23503') throw upsertError;
  for (const row of rows) {
    const { error: rowError } = await supabase.from(table).upsert(row, options);
    if (!rowError) continue;
    if (rowError.code !== '23503') throw rowError;
    console.warn(`${table}: member no longer exists, membership skipped`, row);
  }
}

/**
 * The join table of each container an item joins by membership, for the
 * iPhone's one-row writes below. Only a routine orders its members.
 */
const MEMBERSHIP = {
  routine: { table: 'routine_items', owner: 'routine_id', ordered: true },
  season: { table: 'season_items', owner: 'season_id', ordered: false },
} as const;

/**
 * Add one item to one routine or season: one row, last in a routine's order
 * (the highest sort_order plus one, 0 for the first), never touching another
 * member. sort_order is nullable and every read orders it nulls last, then by
 * item_id, so no number sorts after a member that has none: where any member
 * has none, the new row has none either and sorts among them by its id.
 * Answers false when it was a member already (23505 on the join table's key),
 * whose place is kept: an insert, never an upsert, since an upsert's conflict
 * branch would rewrite the stored sort_order.
 *
 * The iPhone's `collect` write (lib/app-api.ts). It writes the one row asked
 * for, so a web tab's write in between is kept, as reconcileMembership's
 * `known` keeps the phone's. Any error but the 23505 is thrown; a 23503 (the
 * container or the item purged meanwhile) reaches the route as one.
 */
export async function addContainerMember(
  userId: string,
  kind: 'routine' | 'season',
  containerId: string,
  itemId: string,
  client?: DbClient,
): Promise<boolean> {
  const supabase = client ?? createClient();
  const { table, owner, ordered } = MEMBERSHIP[kind];
  const row: Record<string, unknown> = { [owner]: containerId, item_id: itemId, user_id: userId };
  if (ordered) {
    // Nulls first, so a member with no place is the answer when there is one.
    const { data, error } = await supabase
      .from(table)
      .select('sort_order')
      .eq(owner, containerId)
      .eq('user_id', userId)
      .order('sort_order', { ascending: false, nullsFirst: true })
      .limit(1);
    if (error) throw error;
    const last = (data as { sort_order: number | null }[] | null)?.[0];
    row.sort_order = !last ? 0 : last.sort_order == null ? null : last.sort_order + 1;
  }
  const { error } = await supabase.from(table).insert(row);
  if (error) {
    if (error.code === '23505') return false;
    throw error;
  }
  return true;
}

/**
 * Take one item out of one routine or season: that row alone, filtered by its
 * owner as reconcileMembership's delete is. Nothing to take out is no error.
 */
export async function removeContainerMember(
  userId: string,
  kind: 'routine' | 'season',
  containerId: string,
  itemId: string,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const { table, owner } = MEMBERSHIP[kind];
  const { error } = await supabase
    .from(table)
    .delete()
    .eq(owner, containerId)
    .eq('item_id', itemId)
    .eq('user_id', userId);
  if (error) throw error;
}

/** One routine_items row's place, as the iPhone's reorder reads it. Null is a member with no place. */
export interface RoutineMemberPlace {
  itemId: string;
  sortOrder: number | null;
}

/**
 * A routine's members with their places, in the order every read draws them
 * (fetchRoutines: sort_order nulls last, then item_id): the list the iPhone's
 * reorder moves one item in (lib/app-containers.ts moveMember). Trashed
 * items are included, as their join rows are: their place is kept.
 */
export async function fetchRoutineMemberPlaces(
  userId: string,
  routineId: string,
  client?: DbClient,
): Promise<RoutineMemberPlace[]> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('routine_items')
    .select('item_id, sort_order')
    .eq('routine_id', routineId)
    .eq('user_id', userId)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('item_id', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as { item_id: string; sort_order: number | null }[]).map((r) => ({
    itemId: r.item_id,
    sortOrder: r.sort_order ?? null,
  }));
}

/**
 * Write a routine's new order (`next`, the ids of `stored` rearranged) as
 * places: each member's place becomes its index in `next`. Only a row whose
 * stored place is not already its index is written, one filtered UPDATE each
 * (routine, item and user), in `next`'s order, and the answer is how many.
 *
 * NEVER AN UPSERT. An upsert inserts a row it does not find, so a member a
 * web tab took out between the read and this write would come back. An
 * UPDATE of a row deleted meanwhile touches nothing, and it stays gone. A
 * member a web tab added meanwhile is not in `next` and is never written: it
 * keeps the place its add gave it, one past the highest place that add read
 * (or none, where any member had none). That is last, unless the add read
 * while these writes were under way: then it can tie with the last place
 * written here and sort among the tied by id until the next move. Nothing is
 * lost either way.
 *
 * First place first, and not from the end (which would close that tie):
 * written in this order, every row not yet reached still holds a place at or
 * above the index it is going to, so a partial failure leaves the new order's
 * head followed by the rest in their old order, and a resend lands the move
 * the phone asked for. Written from the end, in a routine whose places have
 * gaps (a remove leaves one), the low numbers would land on the tail first
 * and sort it above a head still on its high places, and the resend would
 * move the step within that scrambled order (app-containers.test.ts, "after a
 * partial failure").
 *
 * So a second send of the same move computes the same order and writes
 * nothing, and one after a partial failure writes only what is still out of
 * place. Every member it writes takes a number, so a routine left with a mix
 * of numbered and unplaced members (addContainerMember's null rule) is
 * numbered whole once a move lands. A row `stored` does not hold is skipped:
 * `next` names only what was read.
 */
export async function setRoutineMemberOrder(
  userId: string,
  routineId: string,
  stored: readonly RoutineMemberPlace[],
  next: readonly string[],
  client?: DbClient,
): Promise<number> {
  const supabase = client ?? createClient();
  const places = new Map(stored.map((r) => [r.itemId, r.sortOrder]));
  let written = 0;
  for (let index = 0; index < next.length; index += 1) {
    const itemId = next[index];
    if (!places.has(itemId) || places.get(itemId) === index) continue;
    const { error } = await supabase
      .from('routine_items')
      .update({ sort_order: index })
      .eq('routine_id', routineId)
      .eq('item_id', itemId)
      .eq('user_id', userId);
    if (error) throw error;
    written += 1;
  }
  return written;
}

/**
 * Put one routine in one season: one season_routines row, keyed (season_id,
 * routine_id), never the season's whole list, so a web tab's hold in between
 * is kept (as updateSeason's `known.routineIds` keeps the phone's). The
 * iPhone's season page, "Add a routine…" (lib/app-containers.ts holdRoutine).
 * Answers false when the season already held it (23505 on the key), which
 * writes nothing. Any other error is thrown; a 23503 (the season or the
 * routine purged meanwhile) reaches the route as one.
 */
export async function addSeasonRoutine(
  userId: string,
  seasonId: string,
  routineId: string,
  client?: DbClient,
): Promise<boolean> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('season_routines')
    .insert({ season_id: seasonId, routine_id: routineId, user_id: userId });
  if (error) {
    if (error.code === '23505') return false;
    throw error;
  }
  return true;
}

/**
 * Take one routine out of one season: that row alone, filtered by the season,
 * the routine and the user. Nothing to take out is no error.
 */
export async function removeSeasonRoutine(
  userId: string,
  seasonId: string,
  routineId: string,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('season_routines')
    .delete()
    .eq('season_id', seasonId)
    .eq('routine_id', routineId)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function fetchRoutines(userId: string, client?: DbClient): Promise<Routine[] | null> {
  const supabase = client ?? createClient();
  const [routines, members] = await Promise.all([
    supabase
      .from('routines')
      .select('*')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true }),
    supabase
      .from('routine_items')
      .select('routine_id, item_id, sort_order')
      .eq('user_id', userId)
      .order('sort_order', { ascending: true, nullsFirst: false })
      // Tiebreak: heap order is unspecified, so without this a future writer
      // that leaves sort_order null yields a member list that reshuffles
      // between reloads — which reads to a membership diff as a real change.
      .order('item_id', { ascending: true }),
  ]);
  const error = routines.error ?? members.error;
  if (error) return unavailable('fetchRoutines', error, '024', 'seasons/routines');
  return assembleRoutines(routines.data as RoutineRow[], (members.data ?? []) as RoutineMemberRow[]);
}

interface RoutineMemberRow {
  routine_id: string;
  item_id: string;
}

/**
 * Routine rows + membership rows → Routine[]. Pure, and shared by
 * fetchRoutines and loadPlannerData: the member rows must already be in the
 * fetch order (sort_order nulls last, item_id), which both reads guarantee.
 */
function assembleRoutines(rows: RoutineRow[], members: RoutineMemberRow[]): Routine[] {
  const itemIdsByRoutine = new Map<string, string[]>();
  for (const row of members) {
    const list = itemIdsByRoutine.get(row.routine_id);
    if (list) list.push(row.item_id);
    else itemIdsByRoutine.set(row.routine_id, [row.item_id]);
  }
  return rows.map((row) => routineFromRow(row, itemIdsByRoutine.get(row.id) ?? []));
}

/**
 * One routines row as a Routine, with the member list the caller read for it
 * (the iPhone's container route, which decides on the fields alone, passes []).
 */
export function routineFromRow(row: RoutineRow, itemIds: string[]): Routine {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon ?? undefined,
    color: row.color ?? undefined,
    pausedAt: row.paused_at ?? undefined,
    pausedUntil: row.paused_until ?? undefined,
    sortOrder: row.sort_order ?? undefined,
    usualTime: row.usual_time ?? undefined,
    notes: row.notes ?? undefined,
    itemIds,
  };
}

export async function createRoutine(userId: string, routine: Routine, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  await writeWithoutNotesFallback('routines', {
    id: routine.id,
    user_id: userId,
    name: routine.name,
    icon: routine.icon ?? null,
    color: routine.color ?? null,
    paused_at: routine.pausedAt ?? null,
    paused_until: routine.pausedUntil ?? null,
    sort_order: routine.sortOrder ?? null,
    // Only when set, so a database without 047 still takes every routine that
    // does not use it — the same tolerance pauseColumns keeps for items.
    ...(routine.usualTime ? { usual_time: routine.usualTime } : {}),
    // Only when set: a build that lands before 049 must still create.
    ...(routine.notes ? { notes: routine.notes } : {}),
  }, (row) => supabase.from('routines').insert(row));
  if (routine.itemIds.length > 0) {
    try {
      await reconcileMembership(
        supabase, 'routine_items', 'routine_id', routine.id, 'item_id', userId, routine.itemIds, true,
      );
    } catch (membershipError) {
      // The container row is already committed and PostgREST offers no
      // cross-request transaction, so compensate by hand rather than leaving a
      // routine the user never asked for. Hard delete, not soft: as far as
      // anyone outside this function is concerned it never existed.
      await supabase.from('routines').delete().eq('id', routine.id).eq('user_id', userId);
      throw membershipError;
    }
  }
}

/**
 * `known.itemIds` is the member list the caller believed was stored, which
 * reconcileMembership's `known` reads: the web store passes it whenever it
 * sends `itemIds` to a routine that exists, so its write keeps another
 * device's toggles. Without it (the agent API's PATCH, an undo's restore of a
 * trashed routine) `itemIds` is the whole list, as before.
 */
export async function updateRoutine(
  userId: string,
  id: string,
  updates: Partial<Routine>,
  client?: DbClient,
  known?: { itemIds?: readonly string[] },
): Promise<void> {
  const supabase = client ?? createClient();
  const row: Record<string, unknown> = {};
  if ('name' in updates) row.name = updates.name;
  if ('icon' in updates) row.icon = updates.icon ?? null;
  if ('color' in updates) row.color = updates.color ?? null;
  if ('pausedAt' in updates) row.paused_at = updates.pausedAt ?? null;
  if ('pausedUntil' in updates) row.paused_until = updates.pausedUntil ?? null;
  if ('sortOrder' in updates) row.sort_order = updates.sortOrder ?? null;
  if ('usualTime' in updates) row.usual_time = updates.usualTime ?? null;
  if ('notes' in updates) row.notes = updates.notes ?? null;
  if (Object.keys(row).length > 0) {
    await writeWithoutNotesFallback('routines', row, (r) =>
      supabase.from('routines').update(r).eq('id', id).eq('user_id', userId),
    );
  }
  if (updates.itemIds) {
    await reconcileMembership(
      supabase, 'routine_items', 'routine_id', id, 'item_id', userId, updates.itemIds, true, known?.itemIds,
    );
  }
}

export async function deleteRoutine(userId: string, id: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  // Soft delete only: membership rows deliberately survive so a restore within
  // the 30-day window brings the routine back intact. The resolver ignores
  // trashed containers, so the suppression they caused lifts meanwhile.
  const { error } = await supabase
    .from('routines')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function restoreRoutine(userId: string, id: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('routines')
    .update({ deleted_at: null })
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function fetchSeasons(userId: string, client?: DbClient): Promise<Season[] | null> {
  const supabase = client ?? createClient();
  const [seasons, itemMembers, routineMembers] = await Promise.all([
    supabase
      .from('seasons')
      .select('*')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true }),
    // Season membership carries no sort_order (only routines order their
    // members), so sort by the member id purely for stability — see the
    // routine_items tiebreak above.
    supabase
      .from('season_items')
      .select('season_id, item_id')
      .eq('user_id', userId)
      .order('item_id', { ascending: true }),
    supabase
      .from('season_routines')
      .select('season_id, routine_id')
      .eq('user_id', userId)
      .order('routine_id', { ascending: true }),
  ]);
  const error = seasons.error ?? itemMembers.error ?? routineMembers.error;
  if (error) return unavailable('fetchSeasons', error, '024', 'seasons/routines');
  return assembleSeasons(
    seasons.data as SeasonRow[],
    (itemMembers.data ?? []) as Record<string, string>[],
    (routineMembers.data ?? []) as Record<string, string>[],
  );
}

/**
 * Season rows + both membership lists → Season[]. Pure, and shared by
 * fetchSeasons and loadPlannerData.
 */
function assembleSeasons(
  rows: SeasonRow[],
  itemMembers: Record<string, string>[],
  routineMembers: Record<string, string>[],
): Season[] {
  const groupBy = (rows: Record<string, string>[], key: string) => {
    const map = new Map<string, string[]>();
    for (const row of rows) {
      const list = map.get(row.season_id);
      if (list) list.push(row[key]);
      else map.set(row.season_id, [row[key]]);
    }
    return map;
  };
  const itemIdsBySeason = groupBy(itemMembers, 'item_id');
  const routineIdsBySeason = groupBy(routineMembers, 'routine_id');
  return rows.map((row) =>
    seasonFromRow(row, itemIdsBySeason.get(row.id) ?? [], routineIdsBySeason.get(row.id) ?? []),
  );
}

/** One seasons row as a Season, with the member lists the caller read for it, as routineFromRow. */
export function seasonFromRow(row: SeasonRow, itemIds: string[], routineIds: string[]): Season {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon ?? undefined,
    color: row.color ?? undefined,
    state: row.state as Season['state'],
    startsOn: row.starts_on ?? undefined,
    endsOn: row.ends_on ?? undefined,
    sortOrder: row.sort_order ?? undefined,
    itemIds,
    routineIds,
    updatedAt: row.updated_at ?? undefined,
    notes: row.notes ?? undefined,
  };
}

export async function createSeason(userId: string, season: Season, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  await writeWithoutNotesFallback('seasons', {
    id: season.id,
    user_id: userId,
    name: season.name,
    icon: season.icon ?? null,
    color: season.color ?? null,
    state: season.state,
    starts_on: season.startsOn ?? null,
    ends_on: season.endsOn ?? null,
    sort_order: season.sortOrder ?? null,
    ...(season.notes ? { notes: season.notes } : {}),
  }, (row) => supabase.from('seasons').insert(row));
  try {
    if (season.itemIds.length > 0) {
      await reconcileMembership(
        supabase, 'season_items', 'season_id', season.id, 'item_id', userId, season.itemIds,
      );
    }
    if (season.routineIds.length > 0) {
      await reconcileMembership(
        supabase, 'season_routines', 'season_id', season.id, 'routine_id', userId, season.routineIds,
      );
    }
  } catch (membershipError) {
    // See createRoutine. Both reconciles sit inside one try because the second
    // failing must also undo the first — the join rows go with the container
    // by CASCADE, so deleting it is enough.
    await supabase.from('seasons').delete().eq('id', season.id).eq('user_id', userId);
    throw membershipError;
  }
}

/**
 * `known.itemIds` as updateRoutine's, and `known.routineIds` the same for the
 * routines it holds (season_routines): the iPhone writes one hold at a time
 * (Organize's season page, O13), so a web tab's stale list must keep another
 * device's hold and not put back one it took out. Each list is reconciled
 * against its own known; one sent without it (the agent API's PATCH, an
 * undo's restore of a trashed season) is the whole list, as before.
 */
export async function updateSeason(
  userId: string,
  id: string,
  updates: Partial<Season>,
  client?: DbClient,
  known?: { itemIds?: readonly string[]; routineIds?: readonly string[] },
): Promise<void> {
  const supabase = client ?? createClient();
  const row: Record<string, unknown> = {};
  if ('name' in updates) row.name = updates.name;
  if ('icon' in updates) row.icon = updates.icon ?? null;
  if ('color' in updates) row.color = updates.color ?? null;
  if ('state' in updates && updates.state != null) row.state = updates.state;
  if ('startsOn' in updates) row.starts_on = updates.startsOn ?? null;
  if ('endsOn' in updates) row.ends_on = updates.endsOn ?? null;
  if ('sortOrder' in updates) row.sort_order = updates.sortOrder ?? null;
  if ('notes' in updates) row.notes = updates.notes ?? null;
  if (Object.keys(row).length > 0) {
    await writeWithoutNotesFallback('seasons', row, (r) =>
      supabase.from('seasons').update(r).eq('id', id).eq('user_id', userId),
    );
  }
  if (updates.itemIds) {
    await reconcileMembership(
      supabase, 'season_items', 'season_id', id, 'item_id', userId, updates.itemIds, false, known?.itemIds,
    );
  }
  if (updates.routineIds) {
    await reconcileMembership(
      supabase, 'season_routines', 'season_id', id, 'routine_id', userId, updates.routineIds, false,
      known?.routineIds,
    );
  }
}

export async function deleteSeason(userId: string, id: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('seasons')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function restoreSeason(userId: string, id: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('seasons')
    .update({ deleted_at: null })
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}

// ---- Goals (migration 036) ----
//
// The third container role: goals say why work matters and suppress nothing.
// Their one structural difference from routines/seasons is that membership
// carries a ROLE, which is why they do not reuse reconcileMembership.

export interface GoalRow {
  id: string;
  user_id: string;
  name: string;
  why?: string | null;
  icon?: string | null;
  color?: string | null;
  state: string;
  starts_on?: string | null;
  target_on?: string | null;
  achieved_at?: string | null;
  sort_order?: number | null;
}

interface GoalMemberRow {
  goal_id: string;
  item_id: string;
  role: string;
  sort_order?: number | null;
}

/** The three role arrays, as a goal carries them. */
export interface GoalMembers {
  memberIds: string[];
  milestoneIds: string[];
  checkinIds: string[];
}

/**
 * A membership write, which may name only SOME of the roles.
 *
 * An absent array means "leave that role alone", never "empty it". That
 * distinction is the whole reason this type exists: `syncContainers` diffs
 * container fields one at a time and patches only what changed, so undo of
 * "added a milestone" arrives as `{ milestoneIds }` and nothing else. Read as
 * "empty the other two", it would delete every plain member the goal has.
 */
export type GoalMemberPatch = Partial<GoalMembers>;

/**
 * The role each array carries, and whether that role is ordered.
 *
 * Milestones are ordered because the timeline has a sequence; the other two
 * sort by id (see fetchGoals). Declared once so the flattener and the
 * reconciler cannot disagree about which arrays exist.
 */
const GOAL_ROLE_ARRAYS = [
  { key: 'milestoneIds', role: 'milestone', ordered: true },
  { key: 'checkinIds', role: 'checkin', ordered: false },
  { key: 'memberIds', role: 'member', ordered: false },
] as const satisfies readonly { key: keyof GoalMembers; role: GoalRole; ordered: boolean }[];

/** Which roles a patch actually speaks to. */
export function goalRolesInPatch(members: GoalMemberPatch): Set<GoalRole> {
  return new Set(GOAL_ROLE_ARRAYS.filter((a) => members[a.key] !== undefined).map((a) => a.role));
}

/**
 * Flatten the three role arrays into the rows the join table actually holds,
 * rejecting an id that appears in more than one of them.
 *
 * The three-array shape is a READ convenience — the primary key (goal_id,
 * item_id) guarantees disjointness coming OUT of the database. Going in it
 * guarantees nothing: the same id in two arrays is two contradictory
 * instructions about one row, and there is no honest way to pick. As one upsert
 * batch Postgres would abort the whole statement with 21000 ("ON CONFLICT DO
 * UPDATE command cannot affect row a second time"); as separate statements it
 * would be last-write-wins, silently. So this refuses, the way the agent API
 * refuses `paused: false` with a `pausedUntil` rather than honouring half of it.
 *
 * `sort_order` is emitted on EVERY row, explicitly null off the milestone
 * array. PostgREST bulk upserts need homogeneous keys, and a demoted milestone
 * that kept its old sort_order would perturb the order its new array comes back
 * in.
 */
export function goalMemberRows(
  members: GoalMemberPatch,
): { itemId: string; role: GoalRole; sortOrder: number | null }[] {
  const rows: { itemId: string; role: GoalRole; sortOrder: number | null }[] = [];
  const seen = new Map<string, GoalRole>();
  for (const { key, role, ordered } of GOAL_ROLE_ARRAYS) {
    const ids = members[key];
    if (ids === undefined) continue;
    // Dedupe WITHIN an array quietly (a multi-add UI produces repeats trivially,
    // and one id twice in one array is not a contradiction) — the same guard
    // reconcileMembership carries. Across arrays it is a contradiction, below.
    let i = 0;
    for (const itemId of new Set(ids)) {
      const already = seen.get(itemId);
      if (already && already !== role) {
        throw new Error(
          `goal membership: item ${itemId} was given two roles at once (${already} and ${role}). ` +
            'An item holds exactly one role per goal.',
        );
      }
      seen.set(itemId, role);
      rows.push({ itemId, role, sortOrder: ordered ? i : null });
      i += 1;
    }
  }
  return rows;
}

/**
 * Reconcile one goal's membership in a SINGLE pass over the roles the caller
 * named, never one pass per role.
 *
 * Two properties, and they pull in opposite directions until you read the rows'
 * roles — which is why this reads them.
 *
 * ONE PASS, because three per-role passes are not equivalent: a milestone
 * demoted to a plain member appears as "removed" to the milestone pass and
 * "added" to the member pass, so whichever runs first DELETEs the row the other
 * is about to insert. With no cross-request transaction, an interruption
 * between them loses the membership outright — inverting the add-before-remove
 * guarantee reconcileMembership documents — and an unscoped per-role DELETE can
 * remove a row another pass has just re-roled. Diffing the whole desired set at
 * once makes a demotion what it actually is: an UPDATE of one row's role,
 * expressed as an upsert on the primary key.
 *
 * SCOPED TO THE ROLES SUPPLIED, because the caller this exists for does not
 * send all three arrays. `syncContainers` diffs container fields one at a time
 * and patches only what changed (planner-store.ts), so undo of "added a
 * milestone" arrives as `{ milestoneIds }` alone — and it fires the write as
 * `update(...).catch(console.error)`, so anything thrown here is swallowed and
 * the undo silently never reaches the database. That is the exact failure the
 * comment above the routines call site records having already shipped once.
 * Deletions therefore consider only rows whose role the caller spoke to; a role
 * the patch is silent about keeps every row it had.
 *
 * The two properties compose: a demotion always changes TWO arrays, so both
 * roles are in scope and the union still resolves it in one statement.
 */
async function reconcileGoalMembers(
  supabase: DbClient,
  goalId: string,
  userId: string,
  members: GoalMemberPatch,
): Promise<void> {
  const roles = goalRolesInPatch(members);
  if (roles.size === 0) return;
  const desired = goalMemberRows(members);

  const { data, error } = await supabase
    .from('goal_items')
    // The role is read, not just the id: without it a partial patch cannot tell
    // "this row belongs to a role I was not asked about" from "this row is gone".
    .select('item_id, role')
    .eq('goal_id', goalId)
    .eq('user_id', userId);
  if (error) throw error;

  const current = (data as { item_id: string; role: string }[] ?? []);
  const desiredIds = new Set(desired.map((r) => r.itemId));
  const removed = current
    .filter((r) => roles.has(r.role as GoalRole) && !desiredIds.has(r.item_id))
    .map((r) => r.item_id);

  // Additions and re-roles BEFORE removals — the sets are disjoint by
  // construction, so this can never collide, and an interruption leaves a
  // visible superset rather than silently dropping members. (Same reasoning,
  // and same ordering, as reconcileMembership.)
  if (desired.length > 0) {
    const rows = desired.map((r) => ({
      goal_id: goalId,
      item_id: r.itemId,
      user_id: userId,
      role: r.role,
      sort_order: r.sortOrder,
    }));
    const onConflict = 'goal_id,item_id';
    const { error: upsertError } = await supabase.from('goal_items').upsert(rows, { onConflict });
    if (upsertError) {
      // Exactly one survivable failure class, for the same reason as every
      // other membership write: a member hard-purged since the store last read
      // it (23503), which an undo replaying a snapshot hits when the item left
      // the 30-day trash meanwhile. Everything else is systemic and must
      // surface, or optimistic state diverges silently until the next reload.
      if (upsertError.code !== '23503') throw upsertError;
      for (const row of rows) {
        const { error: rowError } = await supabase.from('goal_items').upsert(row, { onConflict });
        if (!rowError) continue;
        if (rowError.code !== '23503') throw rowError;
        console.warn('goal_items: member no longer exists, membership skipped', row);
      }
    }
  }

  if (removed.length > 0) {
    const { error: deleteError } = await supabase
      .from('goal_items')
      .delete()
      .eq('goal_id', goalId)
      .eq('user_id', userId)
      .in('item_id', removed);
    if (deleteError) throw deleteError;
  }
}

export async function fetchGoals(userId: string, client?: DbClient): Promise<Goal[] | null> {
  const supabase = client ?? createClient();
  const [goals, members] = await Promise.all([
    supabase
      .from('goals')
      .select('*')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true }),
    supabase
      .from('goal_items')
      .select('goal_id, item_id, role, sort_order')
      .eq('user_id', userId)
      .order('sort_order', { ascending: true, nullsFirst: false })
      // The tiebreak matters for ALL THREE arrays, not just the ordered one:
      // member and checkin rows carry a null sort_order, so without this their
      // order is heap order — unspecified, free to reshuffle between identical
      // fetches, and read by a membership diff as a real change to write back.
      .order('item_id', { ascending: true }),
  ]);
  const error = goals.error ?? members.error;
  if (error) return unavailable('fetchGoals', error, '036', 'goals');
  return assembleGoals(goals.data as GoalRow[], (members.data ?? []) as GoalMemberRow[]);
}

/**
 * Goal rows + membership rows → Goal[]. Pure, and shared by fetchGoals and
 * loadPlannerData.
 */
function assembleGoals(rows: GoalRow[], members: GoalMemberRow[]): Goal[] {
  const membersByGoal = new Map<string, GoalMembers>();
  for (const row of members) {
    let entry = membersByGoal.get(row.goal_id);
    if (!entry) {
      entry = { memberIds: [], milestoneIds: [], checkinIds: [] };
      membersByGoal.set(row.goal_id, entry);
    }
    // An unrecognised role files as a plain member rather than vanishing. The
    // CHECK constraint makes this unreachable through the app, but a role added
    // by a newer client (or by hand) must degrade to the harmless role instead
    // of dropping the membership out of every array — silent disappearance is
    // how a member becomes unrecoverable.
    //
    // The MEMBERSHIP survives; the unknown role does not survive a later write
    // that names the member role, because the reconcile upserts an explicit
    // `role` on every desired row. That is the accepted trade: keeping a role
    // this build cannot name would mean never rewriting a row it cannot
    // interpret, which is a worse failure — a membership nothing can edit.
    if (row.role === 'milestone') entry.milestoneIds.push(row.item_id);
    else if (row.role === 'checkin') entry.checkinIds.push(row.item_id);
    else entry.memberIds.push(row.item_id);
  }

  // A fresh literal per goal, never one hoisted `empty` object spread into all
  // of them: spreading copies the three ARRAY REFERENCES, so every memberless
  // goal would share one set and the first in-place push would appear on all of
  // them at once. fetchRoutines avoids this by construction (`?? []`).
  return rows.map((row) =>
    goalFromRow(row, membersByGoal.get(row.id) ?? { memberIds: [], milestoneIds: [], checkinIds: [] }),
  );
}

/**
 * One goals row as a Goal, with the role arrays the caller read for it, as
 * routineFromRow (the iPhone's container route, which decides on the fields
 * alone, passes three empty arrays).
 */
export function goalFromRow(row: GoalRow, members: GoalMembers): Goal {
  return {
    id: row.id,
    name: row.name,
    why: row.why ?? undefined,
    icon: row.icon ?? undefined,
    color: row.color ?? undefined,
    state: (row.state as Goal['state']) ?? 'active',
    startsOn: row.starts_on ?? undefined,
    targetOn: row.target_on ?? undefined,
    achievedAt: row.achieved_at ?? undefined,
    sortOrder: row.sort_order ?? undefined,
    ...members,
  };
}

export async function createGoal(userId: string, goal: Goal, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  // Validate membership BEFORE the insert: goalMemberRows throws on a
  // cross-array contradiction, and throwing here costs nothing, while throwing
  // after the insert would need the compensating delete below.
  const hasMembers = goalMemberRows(goal).length > 0;

  const { error } = await supabase.from('goals').insert({
    id: goal.id,
    user_id: userId,
    name: goal.name,
    why: goal.why ?? null,
    icon: goal.icon ?? null,
    color: goal.color ?? null,
    state: goal.state,
    starts_on: goal.startsOn ?? null,
    target_on: goal.targetOn ?? null,
    achieved_at: goal.achievedAt ?? null,
    sort_order: goal.sortOrder ?? null,
  });
  if (error) throw error;

  if (hasMembers) {
    try {
      await reconcileGoalMembers(supabase, goal.id, userId, goal);
    } catch (membershipError) {
      // The goal row is already committed and PostgREST offers no
      // cross-request transaction, so compensate by hand rather than leaving a
      // goal the user never asked for. Hard delete, not soft: as far as anyone
      // outside this function is concerned it never existed.
      await supabase.from('goals').delete().eq('id', goal.id).eq('user_id', userId);
      throw membershipError;
    }
  }
}

export async function updateGoal(
  userId: string,
  id: string,
  updates: Partial<Goal>,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const row: Record<string, unknown> = {};
  if ('name' in updates) row.name = updates.name;
  if ('why' in updates) row.why = updates.why ?? null;
  if ('icon' in updates) row.icon = updates.icon ?? null;
  if ('color' in updates) row.color = updates.color ?? null;
  // `!= null`, matching updateSeason on the identical NOT NULL + CHECK column.
  // Every other field here is `?? null`, which is right for a nullable column;
  // state is the one where null is illegal, so a `{ state: undefined }` patch
  // (trivially produced by spreading an optional) would otherwise serialise to
  // an empty body and drop the write with no error.
  if ('state' in updates && updates.state != null) row.state = updates.state;
  if ('startsOn' in updates) row.starts_on = updates.startsOn ?? null;
  if ('targetOn' in updates) row.target_on = updates.targetOn ?? null;
  // IN the allowlist, unlike Season.updatedAt — see GoalSchema.achievedAt. Undo
  // of "Mark achieved" has to clear this stamp in the same replay that restores
  // the state, and an allowlist that filtered it out would strand the timestamp
  // on a goal that is active again.
  if ('achievedAt' in updates) row.achieved_at = updates.achievedAt ?? null;
  if ('sortOrder' in updates) row.sort_order = updates.sortOrder ?? null;
  // Validate membership BEFORE committing the column half, so a patch that
  // renames a goal AND carries a contradictory role assignment persists
  // neither. createGoal hoists the same call for the same reason; without it a
  // caller that rolls back optimistic state on the rejection would diverge from
  // the database on the name it had already written.
  const memberPatch: GoalMemberPatch = {};
  if ('memberIds' in updates) memberPatch.memberIds = updates.memberIds;
  if ('milestoneIds' in updates) memberPatch.milestoneIds = updates.milestoneIds;
  if ('checkinIds' in updates) memberPatch.checkinIds = updates.checkinIds;
  const touchesMembers = goalRolesInPatch(memberPatch).size > 0;
  if (touchesMembers) goalMemberRows(memberPatch);

  if (Object.keys(row).length > 0) {
    const { error } = await supabase.from('goals').update(row).eq('id', id).eq('user_id', userId);
    if (error) throw error;
  }

  // A patch may name one role array or all three; absent roles are left
  // untouched rather than emptied. See reconcileGoalMembers.
  if (touchesMembers) await reconcileGoalMembers(supabase, id, userId, memberPatch);
}

export async function deleteGoal(userId: string, id: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  // Soft delete only. Membership rows deliberately survive so a restore within
  // the 30-day window brings the goal back intact — with its ROLES, which is
  // the part a bin snapshot must not flatten: restoring a goal whose members
  // came back as plain 'member' would silently zero its progress denominator.
  const { error } = await supabase
    .from('goals')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function restoreGoal(userId: string, id: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('goals')
    .update({ deleted_at: null })
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}

// ---- Legacy task-named projections ----

// The `type` discriminator is stripped at runtime, not just in the type system:
// these objects flow into the pinned GET /api/agent/context response, which
// must stay byte-shape-identical to the pre-unification contract.
export function toLegacyTask(item: TaskItem): Task {
  const { type: _type, ...task } = item;
  return task;
}

/**
 * The one place the CLASSIFY collapse is paid for (039).
 *
 * A habit item answers with `project` like every other type; the pinned
 * `habits[]` projection and the `habits.updated` webhook payload must keep
 * emitting `group`. So this is no longer a field subset — it RENAMES one pair on
 * the way out, and `fromLegacyHabit` renames it back on the way in.
 *
 * Both halves are here, adjacent, on purpose. The OpenClaw plugin `safeParse`s
 * `HabitSchema` and THROWS on drift, and `group` is required there — a projection
 * that forgot the rename would not degrade, it would brick the plugin's whole
 * cached context on the next fetch.
 *
 * `groupId` carries the project's uuid, and that is correct rather than a
 * convenient lie: migration 039 moved each habit_groups row into `projects`
 * KEEPING ITS ID, so the id an old plugin build already holds still resolves.
 */
export function toLegacyHabit(item: HabitItem): Habit {
  // `order` stays home: the legacy shape never had it (lib/reorder.ts).
  const { type: _type, project, projectId, order: _order, ...rest } = item;
  // `?? ''` restores the legacy column's NOT NULL semantics. `HabitSchema.group`
  // is a required string and the plugin throws on drift, so an unfiled habit has
  // to reach it as '' — which is exactly what `itemFromRow` produced before the
  // collapse, for the same reason.
  return { ...rest, group: project ?? '', groupId: projectId };
}

/** The inverse — an agent's `group` becomes the item's `project`. */
export function fromLegacyHabit(habit: Habit): HabitItem {
  const { group, groupId, ...rest } = habit;
  return { ...rest, type: 'habit', project: group, projectId: groupId };
}

/**
 * The same rename over a PATCH body, which may name neither half.
 *
 * Key-presence is preserved exactly: `updateItem`'s allowlists are
 * `'project' in updates` checks, so turning an absent key into an explicit
 * `undefined` would start writing NULL over a container nobody asked to clear.
 */
export function fromLegacyHabitUpdates(updates: Partial<Habit>): Partial<HabitItem> {
  const { group, groupId, ...rest } = updates as Partial<Habit> & Record<string, unknown>;
  return {
    ...(rest as Partial<HabitItem>),
    ...('group' in updates ? { project: group } : {}),
    ...('groupId' in updates ? { projectId: groupId } : {}),
  };
}

export async function fetchTasks(userId: string, client?: DbClient): Promise<Task[]> {
  const items = await fetchItems(userId, 'task', client);
  return items.filter((i): i is TaskItem => i.type === 'task').map(toLegacyTask);
}

export async function createTask(userId: string, task: Task, client?: DbClient): Promise<void> {
  return createItem(userId, { ...task, type: 'task' }, client);
}

export async function updateTask(id: string, updates: Partial<Task>, userId?: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const resolved = await withResolvedUpdate(supabase, updates as Record<string, unknown>, userId);
  return updateItem(id, 'task', resolved as Partial<Task>, userId, supabase);
}

export async function deleteTask(id: string, userId?: string, client?: DbClient): Promise<void> {
  return deleteItem(id, 'task', userId, client);
}

export async function restoreTask(id: string, client?: DbClient): Promise<void> {
  return restoreItem(id, 'task', client);
}

export async function dbToggleTaskCompletedDate(id: string, dateStr: string): Promise<void> {
  return toggleItemCompletedDate(id, 'task', dateStr);
}

// ---- Legacy habit-named projections ----

export async function fetchHabits(userId: string, client?: DbClient): Promise<Habit[]> {
  const items = await fetchItems(userId, 'habit', client);
  return items.filter((i): i is HabitItem => i.type === 'habit').map(toLegacyHabit);
}

export async function createHabit(userId: string, habit: Habit, client?: DbClient): Promise<void> {
  return createItem(userId, fromLegacyHabit(habit), client);
}

export async function updateHabit(id: string, updates: Partial<Habit>, userId?: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const resolved = await withResolvedUpdate(
    supabase,
    fromLegacyHabitUpdates(updates) as Record<string, unknown>,
    userId,
  );
  return updateItem(id, 'habit', resolved as Partial<HabitItem>, userId, supabase);
}

export async function deleteHabit(id: string, userId?: string, client?: DbClient): Promise<void> {
  return deleteItem(id, 'habit', userId, client);
}

export async function restoreHabit(id: string, client?: DbClient): Promise<void> {
  return restoreItem(id, 'habit', client);
}

// ---- Project row type ----
export interface ProjectRow {
  id: string;
  user_id: string;
  name: string;
  emoji: string;
  color?: string | null;
  repeat_frequency?: string | null;
  repeat_days?: number[] | null;
  repeat_month_day?: number | null;
  time_bucket?: string | null;
  start_time?: string | null;
  duration?: number | null;
  /** 049. */
  notes?: string | null;
  /** 091: item ids in the project's own order. */
  task_order?: string[] | null;
}

/** One projects row as a Project (exported for the iPhone's container route, as routineFromRow). */
export function projectFromRow(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    emoji: row.emoji,
    color: row.color ?? undefined,
    repeatFrequency: (row.repeat_frequency ?? undefined) as Project['repeatFrequency'],
    repeatDays: row.repeat_days ?? undefined,
    repeatMonthDay: row.repeat_month_day ?? undefined,
    timeBucket: (row.time_bucket ?? undefined) as Project['timeBucket'],
    startTime: row.start_time ?? undefined,
    duration: row.duration ?? undefined,
    notes: row.notes ?? undefined,
    taskOrder: row.task_order ?? undefined,
  };
}

function projectToRow(userId: string, project: Project): ProjectRow {
  return {
    id: project.id,
    user_id: userId,
    name: project.name,
    emoji: project.emoji,
    color: project.color ?? null,
    repeat_frequency: project.repeatFrequency ?? null,
    repeat_days: project.repeatDays ?? null,
    repeat_month_day: project.repeatMonthDay ?? null,
    time_bucket: project.timeBucket ?? null,
    start_time: project.startTime ?? null,
    duration: project.duration ?? null,
    // Only when set: a build that lands before 049 must still create.
    ...(project.notes ? { notes: project.notes } : {}),
    // The same for 091 (an undo's full restore of a project that had one).
    ...(project.taskOrder?.length ? { task_order: project.taskOrder } : {}),
  };
}

function projectUpdatesToRow(updates: Partial<Project>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if ('name' in updates) row.name = updates.name;
  if ('emoji' in updates) row.emoji = updates.emoji;
  if ('color' in updates) row.color = updates.color ?? null;
  if ('repeatFrequency' in updates) row.repeat_frequency = updates.repeatFrequency ?? null;
  if ('repeatDays' in updates) row.repeat_days = updates.repeatDays ?? null;
  if ('repeatMonthDay' in updates) row.repeat_month_day = updates.repeatMonthDay ?? null;
  if ('timeBucket' in updates) row.time_bucket = updates.timeBucket ?? null;
  if ('startTime' in updates) row.start_time = updates.startTime ?? null;
  if ('duration' in updates) row.duration = updates.duration ?? null;
  if ('notes' in updates) row.notes = updates.notes ?? null;
  if ('taskOrder' in updates) row.task_order = updates.taskOrder?.length ? updates.taskOrder : null;
  return row;
}

export async function fetchProjects(userId: string, client?: DbClient): Promise<Project[]> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('projects')
    .select('*')
    .eq('user_id', userId)
    .is('deleted_at', null)
    // An explicit order, where there used to be none. Heap order reshuffles
    // after every UPDATE (MVCC writes the new tuple elsewhere), and
    // load_planner (050) serves `created_at, id` — without this the project
    // pickers' order would depend on which load path ran. Mirrored in 050:
    // change one, change both.
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw error;
  return projectsFromRows(data as ProjectRow[]);
}

function projectsFromRows(rows: ProjectRow[]): Project[] {
  return rows.map(projectFromRow);
}

/**
 * Everything initializeStore loads in one go. The four nullable collections
 * keep their per-table meaning: null is "this feature's table is unreachable",
 * which gates the feature's UI off — never "no rows".
 */
export interface PlannerData {
  items: Item[];
  projects: Project[];
  itemTypes: ItemTypeDef[] | null;
  routines: Routine[] | null;
  seasons: Season[] | null;
  goals: Goal[] | null;
}

/** The jsonb object load_planner() (migration 050) answers, at shape v1. */
interface PlannerBundleRow {
  v: number;
  uid: string | null;
  items: ItemRow[];
  projects: ProjectRow[];
  item_types: ItemTypeDefRow[];
  routines: RoutineRow[];
  routine_items: RoutineMemberRow[];
  seasons: SeasonRow[];
  season_items: Record<string, string>[];
  season_routines: Record<string, string>[];
  goals: GoalRow[];
  goal_items: GoalMemberRow[];
}

// Page-lifetime latch, the itemsWindowAvailable pattern: once the RPC is known
// to be missing, every later load in this tab goes straight to the per-table
// fetchers instead of paying a doomed round trip first. A tab that loaded
// before 050 was pushed stays on the fallback until it reloads — harmless.
let plannerRpcAvailable = true;

export function getPlannerRpcAvailable(): boolean {
  return plannerRpcAvailable;
}

// PGRST202: PostgREST has no such function (050 not pushed, or its schema
// cache not yet reloaded). 42883: the function is unknown to Postgres itself.
// 42P01: the function exists but a relation it reads does not — a deploy
// window, or a later rename that forgot to re-create it (050's header rule).
// The last is the dangerous one, because it degrades silently; the static
// migration test and the e2e single-request assertion are what catch it.
const missingPlannerRpc = (error: { code?: string } | null) =>
  error?.code === 'PGRST202' || error?.code === '42883' || error?.code === '42P01';

/**
 * The whole planner load: one `load_planner` RPC (migration 050) in place of
 * the ten per-table requests, assembled by the SAME pure assemblers the
 * per-table fetchers use, so the two paths cannot map rows differently.
 *
 * `perTable` is the caller's own fallback, and it is called SYNCHRONOUSLY when
 * the RPC is already known to be unavailable. That keeps the per-table
 * fetchers starting in the same frame as initializeStore, as they did before
 * this function existed, which the load-race tests (identify-user-midload,
 * planner-load-retry) rely on — and it is why the fallback is a callback
 * rather than something this module calls itself: the store's own module-level
 * fetcher calls are what `vi.mock('@/lib/db')` intercepts.
 *
 * Only a MISSING RPC falls back. Any other error — a 5xx, an expired JWT
 * (PGRST301), a statement timeout, a 42501 — rejects and fails the load,
 * which goes through the store's existing retry latch. Falling back there
 * would stack the ten-request burst on top of the call that just failed, on a
 * database that is probably already struggling.
 */
export function loadPlannerData(
  userId: string,
  perTable: () => Promise<PlannerData>,
  client?: DbClient,
): Promise<PlannerData> {
  if (!plannerRpcAvailable) return perTable();
  return (async () => {
    const { data, error } = await (client ?? createClient()).rpc('load_planner');
    if (missingPlannerRpc(error)) {
      plannerRpcAvailable = false;
      console.warn('load_planner: migration 050 not applied — per-table load.', error?.code);
      return perTable();
    }
    if (error) throw error;
    const bundle = data as PlannerBundleRow | null;
    if (!bundle || bundle.v !== 1) {
      // A shape this build cannot read (a newer server, a hand-edited
      // function). Reading it anyway risks landing a partial planner as a
      // successful load; the per-table path is never wrong, only slower.
      plannerRpcAvailable = false;
      console.warn('load_planner: unknown bundle shape — per-table load.', bundle?.v);
      return perTable();
    }
    // An answer for someone else's session is a FAILURE, not a result. The
    // per-table path under a mismatched token returned empty arrays for this
    // user, which passes the provider's `!state.error` gate and runs first-run
    // seeding against a populated account. Throwing goes through the store's
    // catch, which drops a superseded load and otherwise records
    // loadFailedUserId so the provider can retry.
    if (bundle.uid !== userId) {
      throw new Error('load_planner answered for a different session');
    }
    // On this path all four nullable collections are arrays: 050 replays
    // after 021, 024 and 036, so the RPC existing implies their tables do.
    return {
      items: itemsFromRows(bundle.items),
      projects: projectsFromRows(bundle.projects),
      itemTypes: itemTypesFromRows(bundle.item_types),
      routines: assembleRoutines(bundle.routines, bundle.routine_items),
      seasons: assembleSeasons(bundle.seasons, bundle.season_items, bundle.season_routines),
      goals: assembleGoals(bundle.goals, bundle.goal_items),
    };
  })();
}

/** How long plannerRequestsSent waits on the auth lock before it lets the caller go anyway. */
export const REQUESTS_SENT_CAP_MS = 500;

/**
 * Resolves once the requests a load already asked for have been handed to
 * fetch. Never rejects; browser only.
 *
 * Asking is not sending. supabase-js awaits `auth.getSession()` before each
 * request, and getSession holds the auth lock (a navigator lock), which is
 * granted in a later task. So after `loadPlannerData` returns, its request
 * has not left: anything long that runs first holds it back. The preview's
 * render is that (lib/planner-store.ts offerPreview), 150 to 250ms at 30 rows
 * and over a second at 300 on a desktop, about four times that on a slow
 * phone, and it used to run first, so a reload with a snapshot fetched the
 * fresh planner later than one without.
 *
 * The lock is first come, first served: navigator locks grant in request
 * order, and a call made while it is held queues behind the last one waiting
 * (GoTrueClient's pendingInLock). So a getSession asked for AFTER the load's
 * own is answered after it, and the load's fetch is called in the microtasks
 * that follow its answer. Three steps, each for a reason:
 *  - one task first, so the load's own getSession, which starts a few
 *    microtasks after loadPlannerData returns, is already in the queue;
 *  - then this getSession, which waits its turn;
 *  - then one more task, because while the lock is held a queued call can be
 *    answered before the holder's own caller has resumed.
 * Usually a few milliseconds in all. A lock held elsewhere (another tab's
 * token refresh) would hold this too, so it gives up after
 * REQUESTS_SENT_CAP_MS and the caller goes ahead, as it did before this.
 */
export function plannerRequestsSent(): Promise<void> {
  return new Promise<void>((resolve) => {
    const cap = setTimeout(resolve, REQUESTS_SENT_CAP_MS);
    const done = () =>
      setTimeout(() => {
        clearTimeout(cap);
        resolve();
      }, 0);
    setTimeout(() => {
      try {
        void createClient().auth.getSession().then(done, done);
      } catch {
        done();
      }
    }, 0);
  });
}

/**
 * Both event names, for one write (039).
 *
 * `habitGroups.updated` is in the plugin's pinned event enum and in the
 * subscription it registers on setup, so a build in the field is listening for
 * it. There is one container kind now, so a project write IS a habit-group
 * write as far as any older consumer is concerned — going quiet on that event
 * would leave such a build with a stale cache until something else moved.
 *
 * Two webhooks, not one, and that is the whole cost: the plugin refetches
 * context on any event and single-flights the fetch, so a pair collapses to at
 * most two requests. `notifyPlugins` drops unregistered names, so this cannot
 * grow into a third.
 */
function notifyContainerChange(userId: string, data: Record<string, unknown>): void {
  notifyPlugins(userId, 'projects.updated', data);
  notifyPlugins(userId, 'habitGroups.updated', data);
}

/**
 * The live project an agent's name would collide with, folding case the way
 * every lookup does (`CONTAINER_KINDS.project.caseFold`). The unique index is
 * exact-case, so without this an agent could create "work" beside "Work" and
 * leave two rows the app treats as one container. `exceptId` lets a rename
 * keep its own name in a different case. Trashed rows are left to the index.
 */
export async function findLiveProjectByName(
  userId: string,
  name: string,
  client: DbClient,
  exceptId?: string,
): Promise<Project | null> {
  const { data, error } = await client
    .from('projects')
    .select('*')
    .eq('user_id', userId)
    .is('deleted_at', null);
  if (error) throw error;
  const folded = foldContainerName('project', name);
  const hit = ((data ?? []) as ProjectRow[]).find(
    (r) => r.id !== exceptId && foldContainerName('project', r.name) === folded,
  );
  return hit ? projectFromRow(hit) : null;
}

/**
 * The three project writes' one option. `notify: false` keeps the write off
 * the plugin webhook (notifyContainerChange). A browser's project write never
 * reaches a webhook (no service key there, so notifyPlugins is a no-op), and
 * the iPhone's container route (lib/app-containers.ts) passes `false` so the
 * same edit from the phone stays as silent to OpenClaw as it is from the web.
 * Default true: the agent routes announce their writes, as before.
 */
export interface ProjectWriteOptions {
  notify?: boolean;
}

export async function createProject(
  userId: string,
  project: Project,
  client?: DbClient,
  opts: ProjectWriteOptions = {},
): Promise<void> {
  const supabase = client ?? createClient();
  await writeWithoutNotesFallback('projects', projectToRow(userId, project) as unknown as Record<string, unknown>, (row) =>
    supabase.from('projects').insert(row),
  );
  if (opts.notify !== false) notifyContainerChange(userId, { action: 'create', project });
}

export async function updateProject(
  userId: string,
  id: string,
  updates: Partial<Project>,
  client?: DbClient,
  opts: ProjectWriteOptions = {},
): Promise<void> {
  const row = projectUpdatesToRow(updates);
  if (Object.keys(row).length === 0) return;
  const supabase = client ?? createClient();
  const wrote = await writeWithoutNotesFallback('projects', row, (r) => supabase.from('projects').update(r).eq('id', id));
  // A note-only edit against a pre-049 database wrote nothing — say nothing.
  if (wrote && opts.notify !== false) notifyContainerChange(userId, { action: 'update', id, updates });
}

/**
 * Fan a rename out to the members' NAME column, keyed on the id (027).
 *
 * This is the whole point of Phase 0. Before the id existed, renaming a
 * container left every member holding the old string with nothing to resolve it
 * by, so the rename silently emptied the container — and the Organize console
 * turns renaming into a one-keystroke action.
 *
 * Keyed on project_id, never on the old name: a member whose text drifted (an
 * agent write, a half-applied earlier rename) still follows, and an item that
 * merely happens to share the old name but belongs to no row does not get
 * dragged along.
 *
 * Deliberately NOT filtered on deleted_at. A soft-deleted member is still a
 * member — it can come back out of the Trash, and it should come back holding
 * the container's current name rather than the one it had when it was deleted.
 */
export async function renameContainerMembers(
  userId: string,
  id: string,
  name: string,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('items')
    .update({ project: name })
    .eq('user_id', userId)
    .eq('project_id', id);
  if (error) throw error;
}

export async function deleteProject(
  userId: string,
  id: string,
  client?: DbClient,
  opts: ProjectWriteOptions = {},
): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase.from('projects').update({ deleted_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
  if (opts.notify !== false) notifyContainerChange(userId, { action: 'delete', id });
}

// Restore by id, not name — names are mutable (rename) so a name-keyed
// restore silently no-ops against a renamed row.
//
// `client?` matches every other restore* and, more to the point, matches
// deleteProject directly above — which app/api/agent/projects/[id]/route.ts
// already calls with a serviceClient. Without the parameter, the obvious way to
// write a restore endpoint (copy the DELETE handler) passes a third argument
// that tsc rejects and `ignoreBuildErrors` waves through; the transpiled call
// then drops it, the anon client has no session, RLS matches zero rows, and
// PostgREST returns 204 with no error. The restore reports success and the row
// stays in the bin.
export async function restoreProject(userId: string, id: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('projects')
    .update({ deleted_at: null })
    .eq('user_id', userId)
    .eq('id', id);
  if (error) throw error;
}

// The habit-group table's row mappers and CRUD lived here until migration 039
// collapsed the two CLASSIFY kinds into one. Nothing reads or writes
// `habit_groups` now; the table survives as rollback ballast (see the migration
// header), and the agent's /api/agent/habit-groups routes are served from
// `projects` like everything else.

// ============================================================
// The Trash (Organize console, Phase 4)
// ============================================================

// 'group' retired with the kind (039). A former habit group is in the bin as a
// 'project' — the migration moved the row, `deleted_at` and all, so the bin's
// contents survive the collapse rather than being orphaned in a table nothing
// reads.
export type TrashKind = 'item' | 'project' | 'routine' | 'season' | 'goal';

/**
 * One row of the bin: what it is, what it was called, when it went, and the
 * whole entity ready to put back.
 *
 * DELIBERATELY NOT A SHARED SCHEMA. The plan said `packages/types` gains
 * `deletedAt?: string`; it should not, and the reasons compound:
 *
 *  - `TASK_FIELDS` is `Object.keys(taskShape)`, and that list drives BOTH
 *    `diffItem` and `tests/unit/db-allowlists.test.ts`. Adding the field turns
 *    the suite red ("TASK_FIELDS includes 'deletedAt' but taskUpdatesToRow
 *    drops it"), and the natural way to make it green — teaching
 *    `taskUpdatesToRow` the column — hands undo the ability to write
 *    `deleted_at`. A snapshot holding a stale stamp would then soft-delete a
 *    LIVE item on some later unrelated undo, invisibly, with the 30-day purge
 *    clock already part-spent.
 *  - Nothing would ever read it. `fetchItems` filters `.is('deleted_at', null)`
 *    and is the only producer of `Item[]` and of the frozen `tasks[]`/`habits[]`
 *    legacy projections, so the field would be permanently undefined in every
 *    Task the app or the OpenClaw plugin has ever seen.
 *  - `Season.updatedAt` is the in-repo precedent for exactly this trap, and it
 *    is kept OUT of `updateSeason`'s allowlist for exactly this reason.
 *
 * So the timestamp lives here, in the one file that has to own this anyway:
 * every row mapper it needs (`itemFromRow`, `projectFromRow`,
 * `habitGroupFromRow`, and the private `RoutineRow`/`SeasonRow`) is
 * module-private. `entity` is a clean, live-shaped object — it never carries a
 * deletion stamp, so nothing a restore hands the store can enter a snapshot and
 * come back as a write.
 */
export interface TrashEntry {
  kind: TrashKind;
  id: string;
  /** The item's title, or the container's name. */
  name: string;
  deletedAt: string;
  /** Containers store a glyph token; items do not. */
  icon?: string;
  color?: string;
  /**
   * The subtasks in the bin under this parent, which come back with it.
   *
   * Carried whole rather than counted, because the store has to seat them in
   * the same set() the parent lands in — the DB cascade puts them back, and an
   * in-session restore showing a parent with an empty checklist until the next
   * reload would read as the subtasks having been lost.
   */
  children?: Item[];
  /**
   * For a project: the LIVE items still pointing at it by id.
   *
   * `removeProject` clears the member's half in the store and
   * writes nothing to `items`, so the DB link survives the delete on purpose
   * (027: "pointing a member at its soft-deleted container is what lets a Trash
   * restore reconnect the members it had"). The store has no record of them by
   * then, so the reconnection has to be read back out of the database here.
   */
  memberIds?: string[];
  entity: Item | Project | Routine | Season | Goal;
}

/** A row shape plus the stamp `select('*')` returns but the interface omits. */
type Trashed<T> = T & { deleted_at: string };

/**
 * Everything in the bin, newest first.
 *
 * A union across five tables rather than one view, because each needs its own
 * mapper and two of them need their membership joined — and that second part is
 * the load-bearing one.
 *
 * MEMBERSHIP IS NOT OPTIONAL HERE. `itemIds`/`routineIds` are not columns;
 * `fetchRoutines` assembles them from `routine_items`, and it hard-filters
 * `deleted_at`, so a trashed routine has no other source for them anywhere in
 * the codebase. Hand the store `{...routine, itemIds: []}` and the console's
 * member list treats that empty array as truth: `reconcileMembership` writes
 * membership ABSOLUTELY (`removed = current \ desired`), so the first member
 * added back — or a plain redo, which replays the full shape — issues a hard
 * DELETE of every join row. Those rows are the entire reason `deleteRoutine` is
 * a soft delete: "membership rows deliberately survive so a restore within the
 * 30-day window brings the routine back intact." A restore that hydrates them
 * empty would destroy the guarantee it exists to honour, permanently, with no
 * soft delete to recover from.
 *
 * SUBTASKS DO NOT GET THEIR OWN ROW when their parent is in the bin too. One
 * delete would otherwise deposit N+1 near-identical lines, and restoring the
 * child alone puts it nowhere a user can see — subtasks are excluded from the
 * `tasks` projection every canvas surface reads, and its parent is still
 * trashed. Every row here is one restorable unit that lands somewhere visible.
 * A subtask deleted on its own, under a live parent, keeps its row.
 *
 * The skip and the roll-up ask ONE question between them ("is the parent in the
 * bin"), so every trashed item appears in exactly one row. Keying either of
 * them on `deleted_at` equality is what produced a bin with an invisible
 * corner — see restoreItem.
 */
export async function listDeleted(
  userId: string,
  // 500 rather than 100, and the number is picked against the FILTER rather
  // than the list. The bin's search runs client-side over what this returned,
  // so anything past the cap is not merely below the fold — it is unfindable,
  // and a recovery surface that cannot find a thing is telling you it is gone.
  // The largest live account holds 63 trashed items; 500 puts the cap out of
  // reach of a personal planner's 30-day window while still bounding the query.
  // If it is ever hit for real, the answer is a date-ranged fetch, not a bigger
  // number — a paginated bin is a bin you have to hunt through twice.
  limit = 500,
  client?: DbClient,
): Promise<TrashEntry[]> {
  const supabase = client ?? createClient();
  const deleted = (q: DbClient) => q.eq('user_id', userId).not('deleted_at', 'is', null);

  const [
    initialItems, projects,
    routines, routineMembers,
    seasons, seasonItems, seasonRoutines,
    goals, goalMembers,
  ] =
    await Promise.all([
      // Windowed like every other full-item read (031). Deliberately the SAME
      // relation as fetchItems: a bin serving untrimmed arrays while the live
      // store holds trimmed ones would put two shapes of the same item in one
      // store, and a restore-then-undo would diff them against each other.
      deleted(itemsReadFrom(supabase).select('*')).order('deleted_at', { ascending: false }),
      deleted(supabase.from('projects').select('*')).order('deleted_at', { ascending: false }),
      deleted(supabase.from('routines').select('*')).order('deleted_at', { ascending: false }),
      supabase.from('routine_items').select('routine_id, item_id, sort_order')
        .eq('user_id', userId)
        .order('sort_order', { ascending: true, nullsFirst: false })
        .order('item_id', { ascending: true }),
      deleted(supabase.from('seasons').select('*')).order('deleted_at', { ascending: false }),
      supabase.from('season_items').select('season_id, item_id')
        .eq('user_id', userId).order('item_id', { ascending: true }),
      supabase.from('season_routines').select('season_id, routine_id')
        .eq('user_id', userId).order('routine_id', { ascending: true }),
      deleted(supabase.from('goals').select('*')).order('deleted_at', { ascending: false }),
      // The ROLE comes back with the id, and that is the whole point. A bin
      // snapshot carrying bare ids would restore every milestone and check-in
      // as a plain member — silently changing the goal's progress denominator,
      // while the visible gate (the row is back) passes either way.
      supabase.from('goal_items').select('goal_id, item_id, role, sort_order')
        .eq('user_id', userId)
        .order('sort_order', { ascending: true, nullsFirst: false })
        .order('item_id', { ascending: true }),
    ]);

  // The view may simply not be deployed yet (see itemsReadFrom). Latch and retry
  // the one query that used it, rather than failing a bin whose other seven
  // queries succeeded.
  let items = initialItems;
  if (missingItemsWindow(items.error) && itemsWindowAvailable) {
    itemsWindowAvailable = false;
    items = await deleted(itemsReadFrom(supabase).select('*'))
      .order('deleted_at', { ascending: false });
  }

  // One failure fails the lot. A partial bin is worse than an error: a user
  // hunting for a deleted routine would find a Trash that renders happily
  // without it and conclude it is gone for good.
  //
  // EXCEPT a table that does not exist yet, which is not a failure — it is an
  // un-applied migration, and the honest answer for it is "no rows of that
  // kind", not "the bin is broken". Without this the goals arm took the WHOLE
  // trash down on every pre-036 database: the bin's consumer turns any
  // rejection into its terminal state, so items, projects,
  // routines and seasons would all have vanished from the 30-day recovery
  // path until someone ran `db push`. That directly contradicts the deploy-
  // order promise 036's own header makes, and it is exactly why fetchGoals
  // returns null rather than throwing.
  const missingTable = (e: { code?: string } | null) =>
    !!e && (e.code === '42P01' || e.code === 'PGRST205');
  const goalsMissing = missingTable(goals.error) || missingTable(goalMembers.error);
  if (goalsMissing) {
    console.warn('listDeleted: migration 036 not applied yet — no goals in the bin.');
  }
  const failure =
    items.error ?? projects.error ?? routines.error ??
    routineMembers.error ?? seasons.error ?? seasonItems.error ?? seasonRoutines.error ??
    (goalsMissing ? null : (goals.error ?? goalMembers.error));
  if (failure) throw failure;

  const itemRows = (items.data ?? []) as Trashed<ItemRow>[];
  const trashedIds = new Set(itemRows.map((r) => r.id));

  const groupIds = (rows: Record<string, string>[], owner: string, member: string) => {
    const map = new Map<string, string[]>();
    for (const row of rows) {
      const list = map.get(row[owner]);
      if (list) list.push(row[member]);
      else map.set(row[owner], [row[member]]);
    }
    return map;
  };
  const itemsByRoutine = groupIds((routineMembers.data ?? []) as Record<string, string>[], 'routine_id', 'item_id');
  const itemsBySeason = groupIds((seasonItems.data ?? []) as Record<string, string>[], 'season_id', 'item_id');
  const routinesBySeason = groupIds((seasonRoutines.data ?? []) as Record<string, string>[], 'season_id', 'routine_id');

  // Role-split, matching fetchGoals — including its degrade-to-member rule for
  // a role this build does not recognise, so a restore can never drop a member
  // out of every array.
  const membersByGoal = new Map<string, GoalMembers>();
  for (const row of (goalsMissing ? [] : (goalMembers.data ?? [])) as { goal_id: string; item_id: string; role: string }[]) {
    let entry = membersByGoal.get(row.goal_id);
    if (!entry) {
      entry = { memberIds: [], milestoneIds: [], checkinIds: [] };
      membersByGoal.set(row.goal_id, entry);
    }
    if (row.role === 'milestone') entry.milestoneIds.push(row.item_id);
    else if (row.role === 'checkin') entry.checkinIds.push(row.item_id);
    else entry.memberIds.push(row.item_id);
  }

  const entries: TrashEntry[] = [];

  for (const row of itemRows) {
    // A child whose parent is also in the bin travels with the parent.
    if (row.parent_item_id && trashedIds.has(row.parent_item_id)) continue;
    // THE SAME PREDICATE, negated — and that is the point. These two lines used
    // to disagree: the skip asked "is the parent trashed" while the roll-up
    // asked "was it trashed at the same instant", so a subtask binned before its
    // parent satisfied the first and failed the second and rendered in NO row
    // at all. Complementary by construction now, so no item in the bin can be
    // invisible in it. See restoreItem for why the timestamp went.
    const children = itemRows.filter((c) => c.parent_item_id === row.id);
    entries.push({
      kind: 'item',
      id: row.id,
      name: row.title,
      deletedAt: row.deleted_at,
      ...(children.length > 0 && { children: children.map(itemFromRow) }),
      entity: itemFromRow(row),
    });
  }

  const projectRows = (projects.data ?? []) as Trashed<ProjectRow>[];

  // A second round trip rather than a column on the first: scoped by `in` to
  // the handful of trashed container ids, so it reads a few rows rather than
  // every live item the account owns.
  const membersOf = async (ids: string[]) => {
    const map = new Map<string, string[]>();
    if (ids.length === 0) return map;
    const { data, error } = await supabase
      .from('items')
      .select('id, project_id')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .in('project_id', ids);
    // Empty on failure, not a throw: losing the reconnection degrades a restore
    // to today's behaviour (the members come back on the next reload, because
    // the DB link is untouched either way). Losing the whole Trash does not.
    if (error) return map;
    for (const row of (data ?? []) as Record<string, string>[]) {
      const owner = row.project_id;
      const list = map.get(owner);
      if (list) list.push(row.id);
      else map.set(owner, [row.id]);
    }
    return map;
  };
  const projectMembers = await membersOf(projectRows.map((r) => r.id));

  for (const row of projectRows) {
    entries.push({
      kind: 'project', id: row.id, name: row.name, deletedAt: row.deleted_at,
      icon: row.emoji, color: row.color ?? undefined,
      memberIds: projectMembers.get(row.id) ?? [],
      entity: projectFromRow(row),
    });
  }

  for (const row of (routines.data ?? []) as Trashed<RoutineRow>[]) {
    entries.push({
      kind: 'routine', id: row.id, name: row.name, deletedAt: row.deleted_at,
      icon: row.icon ?? undefined, color: row.color ?? undefined,
      entity: {
        id: row.id,
        name: row.name,
        icon: row.icon ?? undefined,
        color: row.color ?? undefined,
        pausedAt: row.paused_at ?? undefined,
        pausedUntil: row.paused_until ?? undefined,
        sortOrder: row.sort_order ?? undefined,
        usualTime: row.usual_time ?? undefined,
        itemIds: itemsByRoutine.get(row.id) ?? [],
      },
    });
  }

  for (const row of (goalsMissing ? [] : (goals.data ?? [])) as Trashed<GoalRow>[]) {
    entries.push({
      kind: 'goal', id: row.id, name: row.name, deletedAt: row.deleted_at,
      icon: row.icon ?? undefined, color: row.color ?? undefined,
      // What comes back with it, so the bin row can say so BEFORE the click —
      // which is the one job that surface has. Every other container arm sets
      // this; a goal restoring twelve memberships was reporting none.
      memberIds: [
        ...(membersByGoal.get(row.id)?.milestoneIds ?? []),
        ...(membersByGoal.get(row.id)?.checkinIds ?? []),
        ...(membersByGoal.get(row.id)?.memberIds ?? []),
      ],
      entity: {
        id: row.id,
        name: row.name,
        why: row.why ?? undefined,
        icon: row.icon ?? undefined,
        color: row.color ?? undefined,
        state: (row.state as Goal['state']) ?? 'active',
        startsOn: row.starts_on ?? undefined,
        targetOn: row.target_on ?? undefined,
        achievedAt: row.achieved_at ?? undefined,
        sortOrder: row.sort_order ?? undefined,
        ...(membersByGoal.get(row.id) ?? { memberIds: [], milestoneIds: [], checkinIds: [] }),
      },
    });
  }

  for (const row of (seasons.data ?? []) as Trashed<SeasonRow>[]) {
    entries.push({
      kind: 'season', id: row.id, name: row.name, deletedAt: row.deleted_at,
      icon: row.icon ?? undefined, color: row.color ?? undefined,
      entity: {
        id: row.id,
        name: row.name,
        icon: row.icon ?? undefined,
        color: row.color ?? undefined,
        state: row.state as Season['state'],
        startsOn: row.starts_on ?? undefined,
        endsOn: row.ends_on ?? undefined,
        sortOrder: row.sort_order ?? undefined,
        itemIds: itemsBySeason.get(row.id) ?? [],
        routineIds: routinesBySeason.get(row.id) ?? [],
        updatedAt: row.updated_at ?? undefined,
      },
    });
  }

  // Sorted across the six tables, then capped — the per-table `order` above
  // only makes each slice internally newest-first. Capping BEFORE the merge
  // would silently hide a routine deleted a minute ago behind a hundred older
  // items.
  entries.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : a.deletedAt > b.deletedAt ? -1 : 0));
  return entries.slice(0, limit);
}

/**
 * The names a container cannot take, because a trashed row is still holding
 * them.
 *
 * `projects_user_id_name_key` is a PLAIN unique index — no `WHERE deleted_at IS
 * NULL` — so a deleted container reserves its name for the full 30 days while
 * being invisible to the store, whose `projects` array comes from a
 * `deleted_at`-filtered fetch. That gap is a live bug on both the rename and the create path, and
 * the create half is the louder one: `addProject` de-dupes against live rows,
 * passes, `set()`s optimistically, and only THEN does the insert 23505 into a
 * `.catch(console.error)`. The user gets a project that opens, accepts a
 * colour, a glyph and a time block — all `.eq('id', …)` updates matching zero
 * rows — and every item filed into it fails its own write on
 * `items_project_id_fkey`. The whole thing evaporates on reload with nothing
 * shown anywhere.
 *
 * Rows rather than a Set of strings, because the console can then do more than
 * refuse: it names the holder, and the Trash is one rail row away.
 *
 * The NAMES ARE RETURNED AS STORED, deliberately. The index is case-SENSITIVE
 * (plain `text`, no `citext`, no lower() expression), so only an exact repeat
 * actually collides — a fold-only guard would refuse "work" against a trashed
 * "Work", a name Postgres would have accepted. The caller decides which
 * comparison each path needs; this just reports what is in the bin.
 */
export async function fetchTrashedNames(
  userId: string,
  client?: DbClient,
): Promise<{ projects: TrashedName[] }> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('projects')
    .select('id, name')
    .eq('user_id', userId)
    .not('deleted_at', 'is', null);
  // Empty on failure, never a throw: this guard exists to IMPROVE a create,
  // and a lookup outage must not become the thing that prevents one. Failing
  // open lands back on today's behaviour, which is the bug — but a bug that
  // only reappears when the network does, rather than a dead create row.
  //
  // Still an object with one key rather than a bare array: it read two tables
  // before 039, and the shape is what the console's `use-trashed-names` hook
  // and the item dialog both destructure.
  if (error) return { projects: [] };
  return { projects: (data ?? []) as TrashedName[] };
}

export interface TrashedName {
  id: string;
  name: string;
}

/* ── first-run container seeding (Phase 6) ─────────────────────────────── */

/**
 * Has this account already been considered for seeding?
 *
 * FAILS CLOSED — a read that did not work answers `true`, i.e. "already
 * seeded", which is the opposite of {@link fetchTrashedNames}'s fail-open and
 * for the opposite reason. There, a failed lookup costs a refusal the user can
 * work around. Here it would cost an automatic INSERT of containers into an
 * account whose state we could not read: a transient failure during a token
 * refresh would duplicate someone's starter set, and the second copy is
 * indistinguishable from rows they made themselves.
 *
 * `maybeSingle`, not `single`: `single()` errors with PGRST116 on zero rows,
 * which is exactly the brand-new account this feature exists for, and would
 * make it permanently unseedable. The same trap is documented on
 * isOnboardingComplete.
 */
export async function fetchContainersSeeded(
  userId: string,
  client?: DbClient,
): Promise<boolean> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('user_settings')
    .select('containers_seeded')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) return true;
  return data?.containers_seeded ?? false;
}

/**
 * Latch the account as considered.
 *
 * Upsert rather than update: a brand-new account has no `user_settings` row at
 * all until something writes one, and an UPDATE matching zero rows reports
 * success — so the latch would silently never set and the seed would run again
 * on every load, stacking a fresh starter set each time.
 *
 * THROWS. Every other write in this module that nobody awaits swallows into a
 * console line; this one must not, because the caller's correctness depends on
 * knowing whether the latch is down. See seedStarterContainers, which sets the
 * latch BEFORE creating anything for the same reason.
 */
export async function markContainersSeeded(userId: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase
    .from('user_settings')
    .upsert({ user_id: userId, containers_seeded: true }, { onConflict: 'user_id' });
  if (error) throw error;
}

/**
 * Link existing items to a container that has just been created for the name
 * they were already carrying — 027's backfill, re-run for one container.
 *
 * 027 says in its own comments that this has to happen: its backfill left 119
 * container references NULL because the containers they name have only ever
 * existed as a client-side constant, and it is written re-runnable so that
 * whatever creates those rows can adopt them. A migration cannot do it, because the rows are
 * created by the app at an arbitrary later moment.
 *
 * `is null` on the id column is what makes this safe to call on any container,
 * including one the user creates by hand with a name that happens to match: it
 * only ever fills a blank, never re-points a member that already resolves.
 */
export async function adoptContainerMembers(
  userId: string,
  id: string,
  name: string,
  client?: DbClient,
): Promise<number> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('items')
    .update({ project_id: id })
    .eq('user_id', userId)
    .is('project_id', null)
    .eq('project', name)
    .select('id');
  if (error) throw error;
  return data?.length ?? 0;
}

// ── Vacation mode (migration 071) ──────────────────────────────────────────

interface AwayPeriodRow {
  id: string;
  starts_on: string;
  ends_on: string | null;
  keep: Partial<Record<keyof AwayKeep, unknown>> | null;
  returns: Record<string, unknown> | null;
  from_trip: Record<string, unknown> | null;
  settled_at: string | null;
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

const dayMap = (v: Record<string, unknown> | null): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, d] of Object.entries(v ?? {})) if (typeof d === 'string') out[k] = d.slice(0, 10);
  return out;
};

export function awayPeriodFromRow(row: AwayPeriodRow): AwayPeriod {
  return {
    id: row.id,
    startsOn: row.starts_on.slice(0, 10),
    endsOn: row.ends_on ? row.ends_on.slice(0, 10) : undefined,
    keep: {
      itemIds: strings(row.keep?.itemIds),
      routineIds: strings(row.keep?.routineIds),
      projectIds: strings(row.keep?.projectIds),
    },
    returns: dayMap(row.returns),
    fromTrip: dayMap(row.from_trip),
    settledAt: row.settled_at ?? undefined,
  };
}

/**
 * Every trip, newest first. Null when migration 071 is not applied: callers
 * read that as "no trips", which answers exactly as the app did before
 * vacation mode. Any other error rethrows, like fetchRoutines: a trip that
 * silently vanished would wake every habit it held.
 */
export async function fetchAwayPeriods(userId: string, client?: DbClient): Promise<AwayPeriod[] | null> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('away_periods')
    .select('id, starts_on, ends_on, keep, returns, from_trip, settled_at')
    .eq('user_id', userId)
    .order('starts_on', { ascending: false });
  if (error) return unavailable('fetchAwayPeriods', error, '071', 'vacation mode');
  return ((data ?? []) as AwayPeriodRow[]).map(awayPeriodFromRow);
}

/**
 * No user_id in the row: 071 lets a signed-in caller insert only the columns
 * below, and one more refuses the whole insert. The column's default,
 * auth.uid(), fills it, so `client` must be the user's own, never the service
 * role.
 */
export async function createAwayPeriod(period: AwayPeriod, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase.from('away_periods').insert({
    id: period.id,
    starts_on: period.startsOn,
    ends_on: period.endsOn ?? null,
    keep: period.keep,
    returns: period.returns,
  });
  if (error) throw error;
}

export async function updateAwayPeriod(
  userId: string,
  id: string,
  updates: Partial<Pick<AwayPeriod, 'startsOn' | 'endsOn' | 'keep' | 'returns' | 'fromTrip'>>,
  client?: DbClient,
): Promise<void> {
  const supabase = client ?? createClient();
  const row: Record<string, unknown> = {};
  if ('startsOn' in updates) row.starts_on = updates.startsOn;
  if ('endsOn' in updates) row.ends_on = updates.endsOn ?? null;
  if ('keep' in updates) row.keep = updates.keep;
  if ('returns' in updates) row.returns = updates.returns;
  if ('fromTrip' in updates) row.from_trip = updates.fromTrip;
  if (Object.keys(row).length === 0) return;
  const { error } = await supabase.from('away_periods').update(row).eq('id', id).eq('user_id', userId);
  if (error) throw error;
}

export async function deleteAwayPeriod(userId: string, id: string, client?: DbClient): Promise<void> {
  const supabase = client ?? createClient();
  const { error } = await supabase.from('away_periods').delete().eq('id', id).eq('user_id', userId);
  if (error) throw error;
}

/**
 * Claim a finished trip's return, then say whether this caller won it.
 *
 * Conditional on settled_at being unset, so two open tabs (or the phone and
 * the web) move the trip's tasks once: only the caller whose update changed a
 * row goes on to move them. Claim, then act, as the reminder cues do.
 */
export async function claimAwaySettle(
  userId: string,
  id: string,
  fromTrip: Record<string, string>,
  nowIso: string,
  client?: DbClient,
): Promise<boolean> {
  const supabase = client ?? createClient();
  const { data, error } = await supabase
    .from('away_periods')
    .update({ settled_at: nowIso, from_trip: fromTrip })
    .eq('id', id)
    .eq('user_id', userId)
    .is('settled_at', null)
    .select('id');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}
