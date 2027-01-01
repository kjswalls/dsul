/**
 * Opening dsul with no network (memory/plans/offline.md, step 2).
 *
 * The kill switch covers both halves: the worker's saved page (lib/sw/shell.ts)
 * and the planner that opens from this browser's copy (planner-store's
 * `isOffline`). A LITERAL process.env reference, so the build inlines it.
 */
export const OFFLINE_OPEN: boolean =
  process.env.NEXT_PUBLIC_OFFLINE_SHELL?.trim().toLowerCase() !== 'off';

/** How long a load may go unanswered before the planner opens from this browser's copy. */
export const LOAD_ANSWER_MS = 12_000;

/** How long a stored sign-in waits for Supabase to confirm it before it is used as it stands. */
export const SESSION_ANSWER_MS = 1_000;

/** The waits between tries to reach the server again; the last one repeats. */
export const BACK_ONLINE_DELAYS_MS = [5_000, 15_000, 30_000, 60_000] as const;

/** How long one try to reach the server may hang before the next is let through. */
export const CATCH_UP_ANSWER_MS = 30_000;

/** Said when something that needs the server is asked of an offline planner. */
export const OFFLINE_REFUSED = 'You’re offline. This needs a connection.';

/**
 * Another tab took supabase-js's sign-in lock from this one while it waited on
 * a refresh. auth-js keeps the failed start-up and answers every later call in
 * this page with it, so nothing here can reach the server until a reload.
 */
export const isLockStolen = (err: unknown): boolean =>
  /\block\b.*(stole|released)/i.test(String((err as { message?: unknown } | null)?.message ?? err));

/** `false` is certain (no network at all). `true` only means there is some network. */
export const surelyOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * What may run on a planner opened from this browser's copy, besides the view
 * and preference setters every preview allows (lib/preview-write-guard.ts).
 *
 * Changes to items and to projects, routines, seasons and goals, because
 * lib/unsaved.ts keeps those until the server has them. An item type, the Trash
 * and a proposal have no such keeping, so a change there would look saved and be
 * gone after a reload. DENY BY DEFAULT, exact names: a verb added tomorrow is refused offline until
 * someone checks that all it writes is kept.
 */
export const OFFLINE_VERBS: ReadonlySet<string> = new Set([
  'addItem', 'addTask', 'addTasksBulk', 'addHabit', 'refileItems', 'settleLandedRows',
  'updateTask', 'updateHabit', 'changeItemType',
  'deleteTask', 'deleteHabit', 'deleteItems',
  'toggleTaskStatus', 'toggleHabitStatus', 'setItemsCompleted', 'setItemSkipped', 'moveItemDay',
  'scheduleTask', 'scheduleHabit', 'assignTaskToBucket', 'assignHabitToBucket', 'assignItemsToBucket',
  'scheduleItemsAt', 'unscheduleTask', 'unscheduleTasks', 'restoreScheduling',
  'moveTaskToDate', 'moveTasksToDate', 'letGoItems', 'reorderItems',
  'setItemsPriority', 'setItemsSize', 'setItemsProject', 'setItemsReminder', 'setItemPaused', 'resetHabitStreak',
  'moveTaskToProjectBlock', 'moveTasksToProjectBlock', 'moveTaskOutOfProjectBlock',
  'addProject', 'updateProject', 'removeProject',
  'addRoutine', 'updateRoutine', 'removeRoutine', 'setRoutinePaused',
  'addSeason', 'updateSeason', 'removeSeason', 'setSeasonState', 'swapToSeason',
  'addGoal', 'updateGoal', 'removeGoal', 'setGoalState',
  'setItemsCollected', 'setItemsGoal',
  'undo', 'redo',
]);
