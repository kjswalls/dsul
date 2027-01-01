import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PrioritySchema, RepeatFrequencySchema, TimeBucketSchema } from '@dsul/types';
import { authenticateAppRequest, dbErrorResponse } from './app-auth';
import {
  DateStrSchema,
  TimeStrSchema,
  UUID,
  errorCode,
  invalid,
  notFound,
  ok,
  parseBody,
  pauseZone,
  refused,
} from './app-http';
import { TRASH_WRITES, containerWrites, type ContainerWrites, type TrashWrite } from './app-containers';
import {
  addContainerMember,
  createItem,
  deleteItem,
  fetchAwayPeriods,
  fetchGoals,
  fetchItems,
  fetchItemTypes,
  fetchProjects,
  fetchRoutines,
  fetchSeasons,
  fetchUserExtensions,
  isMissingColumnError,
  loadPlannerData,
  removeContainerMember,
  updateItem,
  type PlannerData,
} from './db';
import {
  applyComplete,
  applyLetGo,
  applyMove,
  applyMoveDay,
  applySkip,
  applyUnschedule,
  completedOn,
  nextHabitOrder,
  nextSubtaskOrder,
  nextTaskOrder,
  writeContextFor,
  withStepDays,
  WRITE_ROW_COLUMNS,
  type IntentResult,
  type WriteContext,
  type WriteRow,
} from './item-intents';
import { withChangedAt } from './item-created';
import { getItemTypeConfig, isCheckinEligible, isCollectible, isMilestoneEligible } from './item-registry';
import { addDaysStr } from './container-schedule';
import { firstRepeatDayFrom, toDateStr } from './recurrence';
import {
  editPatch,
  editRefusal,
  editShapeFromRow,
  repeatPatch,
  MAX_DURATION_MINUTES,
  NEW_TITLE_LIMIT,
  OUTER_LIMITS,
  resetStreakPatch,
  resetStreakRefusal,
  scheduleTaskPatch,
  subtaskRefusal,
  TIMES_PER_DAY_MAX,
} from './item-edit';
import { demoteInvalidGoalRoles, roleShape } from './goal-roles';
import { EXT_GOALS, EXT_ORGANIZE, EXT_STREAKS, resolveEnabled } from './extension-registry';
import { capabilityShape, isPausableRow, resolveItemPause } from './item-pause';
import { DEFAULT_APP_ICON, isAppIcon, type AppIcon } from './app-icons';
import { getBucketForTime } from './time-bucket';
import { AGENT_FINISH_REFUSED, agentsMayComplete } from './agent-finish';
import { reportLiveCompletion } from './stakes/live';
import { notifyPlugins } from './openclaw-registry';
import { createServiceClient } from './supabase-service';
import { SNOOZE_MINUTES } from './reminders/channels/push';
import { REMINDER_GRACE_MINUTES } from './reminders/due';
import { snoozeFireInstant } from './reminders/snooze';
import { saveTimezone } from './user-timezone';
import type { WeekStartDay } from './container-schedule';
import type { TimeFormat } from './reminders/copy';
import type { Goal, Item, Project, Routine, Season, Task, TaskItem } from './planner-types';
import type { AwayPeriod } from './away';
import { APPEND_NUDGES_RPC, isMissingAppendRpc } from './nudges/append-rpc';

/**
 * The iPhone app's API: /api/app/planner, /api/app/items, /api/app/items/:id.
 * The route files are thin facades over the handlers here.
 *
 * Auth is lib/app-auth.ts: a Supabase access token as a bearer, and every
 * statement below runs on the caller's own client, so RLS is the tenant guard.
 *
 * WRITES ARE INTENTS, NEVER ARRAYS. Each thing the phone does (capture; tick,
 * skip or unskip a day; drop a braindump row on an hour; carry an item to
 * another day, or send it back to the braindump; pause or resume one; retitle
 * it, rewrite its notes or delete it; add a subtask under it, reset its
 * streak; set its priority, a habit's times a day, its reminder, its part of
 * day, time and length, or how it repeats; file it under a project, or add it
 * to a routine or a season, or take it out) is one verb here that does what
 * the web's own store action does for the same gesture, through the same
 * lib/db.ts calls.
 * Nothing accepts an absolute completedDates, skippedDates or dailyCounts: the
 * phone reads a 400-day window, and an array written back from a window
 * deletes what the window did not show. Nor is there a generic
 * `edit`: each field is its own action, so a server that doesn't take one
 * refuses it (400) rather than dropping the key and answering 200, and the
 * phone hides any editor whose action `writes` doesn't list.
 *
 * WEBHOOKS MATCH THE BROWSER UI, WHICH FIRES NONE. The store never passes a
 * userId to updateItem or deleteItem (planner-store.ts updateItemAction,
 * deleteTask), and notifyPlugins is a no-op without a service key, so a tick
 * or a capture typed on the web reaches no plugin. These calls keep it that
 * way: updateItem and deleteItem get no userId, and createItem gets
 * `notify: false`. The item_events rows are written exactly as the web writes
 * them.
 *
 * The request and answer helpers (invalid, notFound, refused, parseBody, the
 * date and time schemas, pauseZone) live in lib/app-http.ts, a leaf both this
 * module and lib/app-containers.ts import. This module imports
 * app-containers.ts for the payload's `trashWrites` and `containerWrites`, and
 * that is the only edge between the two: the reverse edge would throw at load.
 */

type Client = SupabaseClient;

/**
 * The longest snooze a request may ask for. The buttons promise SNOOZE_MINUTES;
 * this only bounds a body, and the day gate cuts any snooze at local midnight.
 */
export const SNOOZE_MAX_MINUTES = 240;

/**
 * How an item repeats, as the Repeat chip writes it: a frequency, with its
 * days (Custom days only) or its day of the month (Monthly only). Shared by
 * the `repeat` intent and a typed capture, with the one cross-field rule
 * (repeatIssues).
 */
const REPEAT_FIELDS = {
  frequency: RepeatFrequencySchema,
  /** 0 = Sun … 6 = Sat. Custom days only; ascending, each day once (repeatIssues). */
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  /** Monthly only. A short month takes its last day (lib/recurrence.ts). */
  monthDay: z.number().int().min(1).max(31).optional(),
};
type RepeatBody = { frequency: z.infer<typeof RepeatFrequencySchema>; days?: number[]; monthDay?: number };

/**
 * The days belong to Custom days and the day to Monthly, as the chip shows
 * them; beside another frequency the server would drop them while answering
 * 200. Refused, never coerced: the dialog's keys sort as they toggle and never
 * hold a day twice. The phone never builds such a body.
 */
function repeatIssues(body: RepeatBody, ctx: z.RefinementCtx, at: (string | number)[]): void {
  const custom = body.frequency === 'custom';
  if (custom !== (body.days !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...at, 'days'], message: custom ? 'required' : 'only with custom' });
  }
  const days = body.days ?? [];
  if (days.some((day, i) => i > 0 && day <= days[i - 1])) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...at, 'days'], message: 'ascending, each day once' });
  }
  const monthly = body.frequency === 'monthly';
  if (monthly !== (body.monthDay !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...at, 'monthDay'], message: monthly ? 'required' : 'only with monthly' });
  }
}

/**
 * POST /api/app/items. The id is the phone's own, so a retry is the same row.
 * Not strict, as it never was: a key an older phone never sends is dropped.
 * A card's other create fields (time, bucket, priority, notes, project) are
 * NOT taken here: the phone sends each as its own item intent after the
 * create, and a subtask goes through the parent's `addSubtask`
 * (handoffs/iphone-chat.md, "Applying a card on the phone").
 */
export const CaptureSchema = z
  .object({
    id: z
      .string()
      .regex(UUID, 'expected a uuid')
      .transform((id) => id.toLowerCase()),
    title: z.string().trim().min(1).max(NEW_TITLE_LIMIT),
    /**
     * The stored type: 'task' (absent), 'habit', or a custom type's slug the
     * caller owns in item_types (else 400 `unknown_type`). R3.
     */
    itemType: z.string().trim().min(1).max(100).optional(),
    /** How it repeats, as the `repeat` intent takes it. Absent is the type's default. */
    repeat: z.object(REPEAT_FIELDS).strict().optional(),
    /** Its day. Only a date-anchored type keeps one (lib/item-registry.ts `dateAnchored`). */
    startDate: DateStrSchema.optional(),
  })
  .superRefine((body, ctx) => {
    if (body.repeat) repeatIssues(body.repeat, ctx, ['repeat']);
  });

/**
 * POST /api/app/items/:id, one member per intent. Kept apart from the
 * cross-field rule below so the planner payload can list its actions.
 */
const ItemWriteActions = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('complete'),
    date: DateStrSchema,
    done: z.boolean(),
    /** A habit's tally for `date`, for a habit with a daily target. */
    count: z.number().int().min(0).max(1000).optional(),
  }),
  z.object({
    action: z.literal('schedule'),
    date: DateStrSchema,
    startTime: TimeStrSchema,
  }),
  z.object({
    action: z.literal('skip'),
    date: DateStrSchema,
    /** true skips the occurrence on `date`, false unskips it. */
    skipped: z.boolean(),
  }),
  z.object({
    action: z.literal('move'),
    /** The day to carry the item to. The phone picks it, as the web's verbs do. */
    date: DateStrSchema,
  }),
  // One occurrence of a repeating item on another day. Strict, as the edits
  // below are: a key this server doesn't take is refused, never dropped.
  z
    .object({
      action: z.literal('moveDay'),
      /** The occurrence's ORIGINAL day, whatever day it is drawn on now. */
      from: DateStrSchema,
      /** The day to do it on; null puts it back on its own. */
      to: DateStrSchema.nullable(),
      /** The phone's day when the move was made, for one that waited offline past midnight. */
      madeOn: DateStrSchema.optional(),
      /** The device's zone, used only when the account has no usable one stored. */
      timeZone: z.string().max(100).optional(),
    })
    .strict(),
  z.object({
    action: z.literal('pause'),
    paused: z.boolean(),
    /** The exclusive resume day, with `paused: true` only. Never null: nothing clears an end yet. */
    pausedUntil: DateStrSchema.optional(),
    /** The device's zone, used only when the account has no usable one stored. */
    timeZone: z.string().max(100).optional(),
  }),
  // The sheet's edits (lib/item-edit.ts). Strict, so a key a newer phone adds
  // is refused by an older server instead of dropped while it answers 200.
  // These bounds are only what a request may carry; the caps that matter are
  // growth caps, which need the row (editRefusal).
  z
    .object({
      action: z.literal('title'),
      title: z.string().trim().min(1).max(OUTER_LIMITS.title),
    })
    .strict(),
  z
    .object({
      action: z.literal('notes'),
      /** null clears them, as does text that trims to nothing. */
      notes: z.string().max(OUTER_LIMITS.notes).nullable(),
    })
    .strict(),
  z.object({ action: z.literal('delete') }).strict(),
  // A new subtask under this item, with the phone's own id, so a retry is the
  // same row. New text, so the plain cap: there is nothing stored to grow from.
  z
    .object({
      action: z.literal('addSubtask'),
      id: z
        .string()
        .regex(UUID, 'expected a uuid')
        .transform((id) => id.toLowerCase()),
      title: z.string().trim().min(1).max(NEW_TITLE_LIMIT),
    })
    .strict(),
  z.object({ action: z.literal('resetStreak') }).strict(),
  // The chips (2c). Each is one property, decided on the row by
  // lib/item-edit.ts as the typed fields are.
  z.object({ action: z.literal('priority'), priority: PrioritySchema.nullable() }).strict(),
  z
    .object({
      action: z.literal('timesPerDay'),
      timesPerDay: z.number().int().min(1).max(TIMES_PER_DAY_MAX),
    })
    .strict(),
  z
    .object({
      action: z.literal('reminder'),
      /** HH:mm, or null to turn the reminder off, which clears the anchor too. */
      time: TimeStrSchema.nullable(),
      /** The cue words. Absent keeps the stored ones; null or blank clears them. Only with a time. */
      anchor: z.string().max(OUTER_LIMITS.anchor).nullable().optional(),
    })
    .strict(),
  // The Time chip (2d): part of day, a specific time and a length, each only when it changed.
  z
    .object({
      action: z.literal('time'),
      /** null is none: a habit's "No specific bucket". A task's none reads as Anytime. */
      timeBucket: TimeBucketSchema.nullable().optional(),
      /** HH:mm, or null for no specific time. Only beside a part of day that holds one. */
      startTime: TimeStrSchema.nullable().optional(),
      /** Minutes. */
      duration: z.number().int().min(1).max(MAX_DURATION_MINUTES).optional(),
    })
    .strict(),
  // The Repeat chip (2e): a frequency, with its days or its day of the month.
  z.object({ action: z.literal('repeat'), ...REPEAT_FIELDS }).strict(),
  // The project chip (2f): a project by id, or null for No project. The route reads its name.
  z
    .object({
      action: z.literal('project'),
      projectId: z
        .string()
        .regex(UUID, 'expected a uuid')
        .transform((id) => id.toLowerCase())
        .nullable(),
    })
    .strict(),
  // Routines and seasons (2f): join or leave one, a single membership row, never a list.
  z
    .object({
      action: z.literal('collect'),
      kind: z.enum(['routine', 'season']),
      containerId: z
        .string()
        .regex(UUID, 'expected a uuid')
        .transform((id) => id.toLowerCase()),
      member: z.boolean(),
    })
    .strict(),
  // Goals (R3): join or leave one goal, or change the role held there: one
  // goal_items row, never the goal's lists. `role` is with `member: true` only;
  // absent is a plain member.
  z
    .object({
      action: z.literal('goal'),
      goalId: z
        .string()
        .regex(UUID, 'expected a uuid')
        .transform((id) => id.toLowerCase()),
      member: z.boolean(),
      role: z.enum(['member', 'milestone', 'checkin']).optional(),
    })
    .strict(),
  // A notification's Snooze on the phone (reminders Phase 2): the web's
  // /api/reminders/act snooze, behind the bearer, with the day gate the web's
  // lacks. Its Done is `complete`, which clears the snooze.
  z
    .object({
      action: z.literal('snooze'),
      /** The day the notification was about, which the snooze belongs to (habit-reminders.md decision 8). */
      date: DateStrSchema,
      /** Absent is SNOOZE_MINUTES, the length the button promises. */
      minutes: z.number().int().min(1).max(SNOOZE_MAX_MINUTES).optional(),
      /** The device's zone, used only when the account has no usable one stored. */
      timeZone: z.string().max(100).optional(),
    })
    .strict(),
  // Move to Braindump (week-and-blocks PR 3): off every day, back to the
  // braindump. No keys: the row says everything, and a key beside it is a 400.
  z.object({ action: z.literal('unschedule') }).strict(),
  // Let it go, from the leftovers on Today (ghost rows phase 3): cancelled,
  // kept in history. No keys, as unschedule.
  z.object({ action: z.literal('letGo') }).strict(),
]);

export const ItemWriteSchema = ItemWriteActions.superRefine((body, ctx) => {
  // "Resume on Oct 8" is the one reading of this the server cannot honour (a
  // resume is today), so it is refused rather than half-done, as the agent
  // schemas refuse it.
  if (body.action === 'pause' && body.pausedUntil !== undefined && !body.paused) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['pausedUntil'], message: 'only with paused: true' });
  }
  // Off clears the cue words with the time, so words sent with no time would
  // be dropped while the answer said 200. The phone never builds this body.
  if (body.action === 'reminder' && body.time === null && body.anchor !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['anchor'], message: 'only with a time' });
  }
  if (body.action === 'time') {
    // An empty time edit would answer 200 having done nothing; the phone never sends one.
    if (body.timeBucket === undefined && body.startTime === undefined && body.duration === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [], message: 'nothing to change' });
    }
    // Anytime and none hold no time (the dialog's Anytime row clears it).
    if (typeof body.startTime === 'string' && (body.timeBucket === 'anytime' || body.timeBucket === null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['startTime'], message: 'only with a part of day' });
    }
  }
  if (body.action === 'repeat') repeatIssues(body, ctx, []);
  // A role belongs to a membership: an item taken out of a goal holds none there
  // (lib/proposal.ts membershipRefusal says the same of a card's row).
  if (body.action === 'goal' && !body.member && body.role !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['role'], message: 'only with member: true' });
  }
});

/**
 * Every intent this server takes, in declaration order: the planner payload's
 * `writes`. Read off the union, so an intent cannot be accepted and unlisted.
 */
export const ITEM_WRITES = ItemWriteActions.options.map((option) => option.shape.action.value);
export type ItemWriteAction = (typeof ITEM_WRITES)[number];

// ── GET /api/app/planner ─────────────────────────────────────────────────────

/** The planner payload's AI answer (lib/ai-server/connection-answer.ts phoneAIFrom). */
export interface AppAI {
  chat: boolean;
  target: 'model' | 'openclaw' | null;
  /** The answering model's display name ("Claude Sonnet 4.5"); null when no model answers. */
  model: string | null;
}

/** What the phone reads on sign-in, on foreground and on pull-to-refresh. */
export interface AppPlannerPayload {
  v: 1;
  userId: string;
  fetchedAt: string;
  settings: {
    timezone: string | null;
    showCompletedTasks: boolean;
    /** The day the week starts on (week_start_day): the streak chip's week, Reschedule's "Next week", Week's seven days. */
    weekStartDay: WeekStartDay;
    /** How a clock time reads (time_format): the chips' times and the reminder. */
    timeFormat: TimeFormat;
    /**
     * The App icon pick (lib/app-icons.ts), which the iPhone's home-screen
     * icon follows. Null means never chosen on any device (or a database
     * without migration 056), so the phone leaves its icon as it is.
     */
    appIcon: AppIcon | null;
    /**
     * The Streaks extension (lib/extension-registry.ts EXT_STREAKS, off unless
     * the user turned it on): off hides the sheet's streak chip and the flame
     * on Today's rows. Absent, from an older server, reads as on.
     */
    streaksEnabled: boolean;
    /**
     * The Organize extension (EXT_ORGANIZE, on unless the user turned it off),
     * read from the same user_extensions row set as streaksEnabled. A display
     * gate only, as on the web (lib/extension-gates.ts): off hides Organize's
     * Routines, Seasons and Projects, and nothing is deleted or refused.
     * Absent, from an older server, reads as on.
     */
    organizeEnabled: boolean;
    /**
     * The Goals extension (EXT_GOALS, off unless the user turned it on), from
     * the same read. A display gate only: off hides the Goals section, and the
     * goals still arrive in `goals`. Absent, from an older server, reads as off.
     */
    goalsEnabled: boolean;
    /**
     * Habit reminders (Settings → Rituals; habit_reminders_enabled, migration
     * 032), the switch that lets any reminder through. False when off or never
     * set, as the reminder scan reads it (lib/reminders/scan.ts counts only
     * true). Null when the column couldn't be read (a database behind on its
     * migrations), so the phone says nothing rather than "off". Absent, from an
     * older server, means the same.
     */
    remindersEnabled: boolean | null;
    /**
     * The last call (habit_last_call_enabled, migration 032), as the scan reads
     * it: only true is on. Null when unread, as remindersEnabled is. The phone
     * never rings it (server-only until APNs, reminders-platforms.md §2.3); it
     * reads it to say so.
     */
    lastCallEnabled: boolean | null;
    /** habit_last_call_time, 'HH:mm', as stored; null when unset or unread. */
    lastCallTime: string | null;
    /**
     * "Leftovers on Today" (morning_check_enabled, rituals.morningCheck): the
     * switch for the ghost rows' "From earlier" fold at the top of Today
     * (memory/plans/ghost-rows.md). The stored value as the web reads it: on
     * with no row yet (settings-service's first-run seed, true since 086),
     * otherwise only true is on. Absent, from an older server, the phone
     * reads as on.
     */
    leftoversOnToday: boolean;
    /**
     * Whether this account has finished (or skipped) the first-run tour
     * (user_settings.onboarding_completed, the one flag the web's tour reads:
     * lib/user-profile.ts isOnboardingComplete). False with no row yet or a
     * null column, as the web reads it. The iPhone shows its own tour (mobile
     * overhaul phase 6, F2) only on false; absent, from an older server, it
     * reads as done, so a phone never tours an account it can't mark.
     */
    onboardingCompleted: boolean;
    /**
     * The one-time nudges this account has dismissed (user_settings.
     * dismissed_nudges, migration 043; lib/nudges/service.ts is the web's
     * reader), strings only. The phone's hints (PHONE_HINT_NUDGES) show only
     * when their id is missing here. Null when the column couldn't be read,
     * which keeps every hint quiet (a hint that can't prove it hasn't shown
     * must not show), as the web's store does on null.
     */
    dismissedNudges: string[] | null;
    /**
     * How long after its minute a missed cue may still ring (the scan's
     * REMINDER_GRACE_MINUTES): the phone's catch-up window, so the two agree.
     */
    reminderGraceMinutes: number;
  };
  /**
   * Every pending snooze on a live item (reminder_snooze_until/date, migration
   * 032), as lib/reminders/plan.ts's PlanSnooze: the phone arms each one that
   * still rings on its own day (ringsOnDay). Stale ones are sent as stored;
   * the plan gates them, as the scan does. Null when the columns couldn't be
   * read (a database behind on its migrations), which the phone reads as
   * none. Absent, from an older server, means the same.
   */
  snoozes: AppSnooze[] | null;
  /**
   * The item-write intents this server takes (ITEM_WRITES). The phone hides
   * a verb whose write is not listed, so a build that reaches users before
   * the server it talks to never offers a verb it would be refused. Absent,
   * from an older server, means ['complete', 'schedule'].
   */
  writes: ItemWriteAction[];
  /**
   * What the Trash routes take (lib/app-containers.ts TRASH_WRITES):
   * GET /api/app/trash ('list') and POST /api/app/trash/restore ('restore').
   * Absent, from an older server, means neither, and the phone shows no
   * Trash row.
   */
  trashWrites: TrashWrite[];
  /**
   * The field intents, the membership intents (a routine's `moveMember`, a
   * season's `holdRoutine`) and the delete POST
   * /api/app/containers/:kind/:id takes, per kind, then `create` when POST
   * /api/app/containers/:kind takes
   * that kind (lib/app-containers.ts CONTAINER_WRITES, read off each kind's
   * union and the create schemas): `{ routine, season, goal, project }`, each
   * a list of actions, empty for a kind with none yet. The phone hides every
   * container control whose action is not listed. Absent, from an older
   * server, means none: every container editor is hidden, the + menu offers
   * nothing, and Paused offers no Resume for a routine or a season.
   */
  containerWrites: ContainerWrites;
  /**
   * The settings POST /api/app/settings takes (SETTINGS_WRITES). The phone
   * draws a switch it cannot write as a plain value. Absent, from an older
   * server, means none.
   */
  settingsWrites: AppSettingsWrite[];
  /**
   * The AI gate, as far as the phone needs it: whether anything answers chat
   * for this account (lib/ai-server/connection-answer.ts `phoneAIFrom`,
   * the web's one gate asked with no device choice). Nothing about the key
   * or the provider; `model` is only the name the phone shows in Ask's open
   * field. Null when it could not be read; the phone
   * reads null, and an older server's absent field, as no (the gate fails
   * closed): three tabs and no AI copy. `target` is who answers, what the
   * phone sends as POST /api/chat's `target` (null exactly when chat is false;
   * absent from an older server, which could not take the phone's chat).
   */
  ai: AppAI | null;
  /** Each with its row's `updatedAt`: what the phone weighs a change it kept offline against. */
  items: (Item & { updatedAt?: string })[];
  projects: Project[];
  routines: Routine[] | null;
  seasons: Season[] | null;
  /**
   * The user's goals (goals and goal_items, migration 036), as lib/db.ts's
   * assembleGoals maps them: live goals in sort_order, then created_at, each
   * with its three role arrays (memberIds, milestoneIds in timeline order,
   * checkinIds). Sent whatever the Goals switch says, as the web's store holds
   * them either way; `settings.goalsEnabled` is what gates showing them. A
   * role array can name an item the payload does not hold (a trashed member),
   * so the phone intersects with `items`, as goalProgress does. Null when the
   * tables are unreachable, which hides Goals. Absent, from an older server,
   * means the same.
   */
  goals: Goal[] | null;
  /**
   * The user's own item types (item_types, migration 021), named as the web
   * names them: a custom item's eyebrow, its title placeholder and its delete
   * words read the label. Null when the table is unreachable, which the phone
   * reads as no custom labels (the slug, capitalised, as getItemTypeConfig's
   * fallback does). Absent, from an older server, means the same.
   */
  itemTypes: AppItemType[] | null;
  /**
   * The user's trips (vacation mode, away_periods, migration 071), past and
   * future, newest first, as lib/away.ts's AwayPeriod (fetchAwayPeriods). The
   * phone asks them first of every "is this live" question, as the web's
   * ActivationContext.away does, so a trip hides on the phone what it hides on
   * the web. Empty when there are none and when the table is missing, which
   * answers exactly as before vacation mode; any other failed read fails the
   * load, as a failed routines read does, because a trip that silently
   * vanished would wake every habit it held. Absent, from an older server,
   * means none.
   */
  awayPeriods: AwayPeriod[];
  /**
   * Whether POST /api/app/vacation can take a trip: false without migration
   * 071. Absent, from an older server, is false: the phone then only says
   * whether a trip is on.
   */
  takesVacation: boolean;
}

/** A pending snooze: lib/reminders/plan.ts PlanSnooze. */
export interface AppSnooze {
  itemId: string;
  /** reminder_snooze_until: an ISO instant. */
  until: string;
  /** reminder_snooze_date: the local day the snooze belongs to, yyyy-MM-dd. */
  date: string;
}

/** One custom type's names, and nothing of its config: the phone's capabilities come from the registry port. */
export interface AppItemType {
  name: string;
  label: string;
  labelPlural: string;
}

/**
 * Named columns, never `*`: the row is the user's own and RLS lets this token
 * read all of it. It held the plaintext agent key until migration 059 moved it
 * to user_secrets; the habit stays.
 *
 * The week start, the time format and morning_check_enabled are migration
 * 008, all stable.
 */
const STABLE_SETTINGS_COLUMNS =
  'timezone, show_completed_tasks, week_start_day, time_format, morning_check_enabled, onboarding_completed';
/**
 * `app_icon` is migration 056, the three reminder switches 032 and
 * `dismissed_nudges` 043; the first four sit in lib/settings-service.ts
 * PENDING_SCHEMA_COLUMNS. onboarding_completed is migration 001, stable. PostgREST refuses the whole
 * select over one unknown column, so a missing one is read again without
 * any of them (`full` is then false).
 */
const SETTINGS_COLUMNS =
  `${STABLE_SETTINGS_COLUMNS}, app_icon, habit_reminders_enabled, habit_last_call_enabled, habit_last_call_time, dismissed_nudges`;

interface SettingsRow {
  timezone?: string | null;
  show_completed_tasks?: boolean | null;
  week_start_day?: string | null;
  time_format?: string | null;
  app_icon?: string | null;
  habit_reminders_enabled?: boolean | null;
  habit_last_call_enabled?: boolean | null;
  habit_last_call_time?: string | null;
  morning_check_enabled?: boolean | null;
  onboarding_completed?: boolean | null;
  dismissed_nudges?: unknown;
}

/** A jsonb array as the web's nudge reader takes it: its strings, anything else dropped. */
function nudgeIdsFrom(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
}

interface SettingsRead {
  row: SettingsRow | null;
  /** False when the newer columns couldn't be read and the stable set was read instead. */
  full: boolean;
}

async function readSettings(userId: string, client: Client): Promise<SettingsRead> {
  const read = (columns: string) =>
    client.from('user_settings').select(columns).eq('user_id', userId).maybeSingle();
  let full = true;
  let result = await read(SETTINGS_COLUMNS);
  if (result.error && isMissingColumnError(result.error)) {
    full = false;
    result = await read(STABLE_SETTINGS_COLUMNS);
  }
  if (result.error) throw result.error;
  return { row: result.data as SettingsRow | null, full };
}

/** The three extension switches the phone reads, each as the web's gate reads it. */
interface AppExtensions {
  streaksEnabled: boolean;
  organizeEnabled: boolean;
  goalsEnabled: boolean;
}

/** Each switch from the user's rows, else its manifest default. */
function extensionsFrom(enabled: Record<string, boolean>): AppExtensions {
  return {
    streaksEnabled: resolveEnabled(enabled, EXT_STREAKS),
    organizeEnabled: resolveEnabled(enabled, EXT_ORGANIZE),
    goalsEnabled: resolveEnabled(enabled, EXT_GOALS),
  };
}

/**
 * Whether Streaks, Organize and Goals are on, as the web's gates read them
 * (lib/extension-gates.ts): the user's row, else the manifest's default. One
 * user_extensions read answers all three. fetchUserExtensions answers null for
 * a missing table and rethrows anything else, which is caught here: each
 * switch then falls back to its own manifest default (Streaks off, Organize
 * on, Goals off), because a wrong gate costs less than a planner that won't
 * load. They are display gates only: no route refuses a write over them.
 */
async function readExtensions(userId: string, client: Client): Promise<AppExtensions> {
  try {
    return extensionsFrom((await fetchUserExtensions(userId, client)) ?? {});
  } catch (err) {
    console.error('[app/planner] extensions read failed:', err instanceof Error ? err.message : err);
    return extensionsFrom({}); // the manifest defaults
  }
}

/**
 * Every live item's pending snooze, by the three columns that say it. Sparse:
 * a snooze lives fifteen minutes, and the scan sweeps the stale ones. A row
 * with no day is left out, since the plan can't gate it ("an unreadable
 * snooze is no snooze"). Null on a database without migration 032's columns,
 * and on any other failed read, logged: a snooze the phone misses rings on
 * the web's push all the same, and the planner must still load.
 */
async function readSnoozes(userId: string, client: Client): Promise<AppSnooze[] | null> {
  const { data, error } = await client
    .from('items')
    .select('id, reminder_snooze_until, reminder_snooze_date')
    .eq('user_id', userId)
    .is('deleted_at', null)
    .not('reminder_snooze_until', 'is', null);
  if (error) {
    if (!isMissingColumnError(error)) {
      console.error('[app/planner] snooze read failed:', error.message ?? error);
    }
    return null;
  }
  const rows = (data ?? []) as { id: string; reminder_snooze_until: string | null; reminder_snooze_date: string | null }[];
  return rows.flatMap((row) =>
    row.reminder_snooze_until && row.reminder_snooze_date
      ? [{ itemId: row.id, until: row.reminder_snooze_until, date: row.reminder_snooze_date }]
      : [],
  );
}

/** The web's rule (migration 056): an unknown slug is Aurora, null is unchosen. */
function appIconFrom(value: string | null | undefined): AppIcon | null {
  if (value == null) return null;
  return isAppIcon(value) ? value : DEFAULT_APP_ICON;
}

/** The column's own default, Sunday, for a missing row or a value the app has no case for. */
function weekStartDayFrom(value: string | null | undefined): WeekStartDay {
  return value === 'monday' || value === 'saturday' ? value : 'sunday';
}

/** Anything but '24h' is 12-hour, as the reminder scan reads it (lib/reminders/scan.ts). */
function timeFormatFrom(value: string | null | undefined): TimeFormat {
  return value === '24h' ? '24h' : '12h';
}

/**
 * The per-table fallback for a database without load_planner (050), with the
 * caller's client: the same collections the RPC answers, so the two paths send
 * the same payload. Item types are read, since the sheet words a custom item
 * by its label, and goals, since Organize lists them. fetchItemTypes and
 * fetchGoals answer null rather than throwing when their tables are missing,
 * so the load still answers, and null stays their "unreachable" value.
 *
 * Both paths cap goal_items at 1000 rows: PostgREST's max-rows here, and
 * load_planner's matching `limit 1000` (050), so they truncate at the same
 * row. No one user is near it.
 */
async function perTable(userId: string, client: Client): Promise<PlannerData> {
  const [items, projects, itemTypes, routines, seasons, goals] = await Promise.all([
    fetchItems(userId, undefined, client),
    fetchProjects(userId, client),
    fetchItemTypes(userId, client),
    fetchRoutines(userId, client),
    fetchSeasons(userId, client),
    fetchGoals(userId, client),
  ]);
  return { items, projects, itemTypes, routines, seasons, goals };
}

/**
 * What the planner read asks of code it may not import: lib/ai-server is
 * reached only from app/api/** (tests/unit/ai-server-boundary.test.ts), so
 * the route hands its reader in. Without one, `ai` is null.
 */
export interface PlannerReadOptions {
  readAIChat?: (userId: string) => Promise<AppAI | null>;
}

export async function getPlanner(req: Request, opts: PlannerReadOptions = {}): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  const { userId, client } = auth;

  try {
    // The same loader the web's initializeStore uses, so items arrive mapped by
    // itemFromRow (the custom-type envelope, the habit `group` fallback, the
    // 400-day completion window) and cannot drift from what the web shows. It
    // falls back to the per-table read rather than answering 503 on a missing
    // RPC, so its module-level latch can slow an instance but never fail one.
    const [data, { row: settings, full }, extensions, snoozes, awayPeriods, aiChat] = await Promise.all([
      loadPlannerData(userId, () => perTable(userId, client), client),
      readSettings(userId, client),
      readExtensions(userId, client),
      readSnoozes(userId, client),
      fetchAwayPeriods(userId, client),
      // The reader answers null rather than throwing: AI never fails a load.
      opts.readAIChat ? opts.readAIChat(userId).catch(() => null) : Promise.resolve(null),
    ]);

    const payload: AppPlannerPayload = {
      v: 1,
      userId,
      fetchedAt: new Date().toISOString(),
      settings: {
        timezone: settings?.timezone ?? null,
        // The web's default when the row or the column is missing.
        showCompletedTasks: settings?.show_completed_tasks ?? true,
        weekStartDay: weekStartDayFrom(settings?.week_start_day),
        timeFormat: timeFormatFrom(settings?.time_format),
        appIcon: appIconFrom(settings?.app_icon),
        streaksEnabled: extensions.streaksEnabled,
        organizeEnabled: extensions.organizeEnabled,
        goalsEnabled: extensions.goalsEnabled,
        // Only true lets a reminder through (the scan's own test), so a missing
        // row or a null column is off. Unread is unknown, never off.
        remindersEnabled: full ? settings?.habit_reminders_enabled === true : null,
        lastCallEnabled: full ? settings?.habit_last_call_enabled === true : null,
        lastCallTime: (full && settings?.habit_last_call_time) || null,
        // No row yet is the first-run seed's true; a row is read as the
        // web's provider reads it (only true is on).
        leftoversOnToday: settings ? settings.morning_check_enabled === true : true,
        // As isOnboardingComplete reads it: no row, or null, is not done.
        onboardingCompleted: settings?.onboarding_completed === true,
        // Unread (a database without 043) is null, never "nothing dismissed".
        dismissedNudges: full ? nudgeIdsFrom(settings?.dismissed_nudges) : null,
        reminderGraceMinutes: REMINDER_GRACE_MINUTES,
      },
      snoozes,
      writes: ITEM_WRITES,
      trashWrites: [...TRASH_WRITES],
      containerWrites: containerWrites(),
      settingsWrites: [...SETTINGS_WRITES],
      ai: aiChat === null ? null : { chat: aiChat.chat, target: aiChat.target, model: aiChat.model },
      items: data.items.map(withChangedAt),
      projects: data.projects,
      routines: data.routines,
      seasons: data.seasons,
      // Whatever goalsEnabled says: the switch hides them, it never drops them.
      goals: data.goals,
      // Named fields only: a def also carries its icon, colour and config.
      itemTypes: data.itemTypes?.map(({ name, label, labelPlural }) => ({ name, label, labelPlural })) ?? null,
      // Null is migration 071 not applied: no trips, as the web's store reads it.
      awayPeriods: awayPeriods ?? [],
      takesVacation: awayPeriods !== null,
    };
    return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return dbErrorResponse(err, 'app/planner');
  }
}

// ── POST /api/app/timezone ───────────────────────────────────────────────────

/**
 * The phone's zone, stored as the account's (lib/user-timezone.ts, the web's
 * PATCH /api/user/timezone's own write): the scan reads the day and the
 * minute of every cue, last call and review in it, so a phone that travels
 * keeps the server's pushes on the phone's clock. Already so is 200 with
 * `unchanged: true` and no write. Body: `{ timezone }`, an IANA name.
 */
export async function postTimezone(req: Request): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  const { userId, client } = auth;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return invalid();
  }
  const timezone = raw && typeof raw === 'object' ? (raw as { timezone?: unknown }).timezone : undefined;
  try {
    const result = await saveTimezone(client, userId, timezone);
    if ('invalid' in result) return invalid({ formErrors: [], fieldErrors: { timezone: [result.invalid] } });
    return NextResponse.json(result.unchanged ? { ok: true, unchanged: true } : { ok: true });
  } catch (err) {
    return dbErrorResponse(err, 'app/timezone');
  }
}

// ── POST /api/app/settings ───────────────────────────────────────────────────

/**
 * The phone's one-time hints (mobile overhaul phase 6), each a permanent id in
 * user_settings.dismissed_nudges beside the web's own nudges
 * (lib/nudges/registry.ts): tick the box, swipe a row, the drawer. The phone
 * web uses the same ids, so a hint seen on one never shows on the other. Add,
 * never rename: the id is the stored value.
 */
export const PHONE_HINT_NUDGES = ['phone.hint.tick', 'phone.hint.swipe', 'phone.hint.drawer'] as const;
export type PhoneHintNudge = (typeof PHONE_HINT_NUDGES)[number];

/**
 * What the phone writes here, each the column the web's own code writes:
 * Habit reminders, the last call and its time, and Leftovers on Today
 * (lib/reminder-store.ts, lib/morning-store.ts saveSettings, phase 5); the
 * week's first day and the clock (lib/planner-store.ts); the
 * first-run tour's end (onboarding_completed, lib/user-profile.ts
 * setOnboardingComplete) and the hints seen (dismissed_nudges, appended to,
 * never replaced; phase 6).
 */
export const SETTINGS_WRITES = [
  'remindersEnabled',
  'lastCallEnabled',
  'lastCallTime',
  'leftoversOnToday',
  'weekStartDay',
  'timeFormat',
  'onboardingCompleted',
  'dismissNudges',
] as const;
export type AppSettingsWrite = (typeof SETTINGS_WRITES)[number];

/** The writes that set one column to the value sent. */
const SETTINGS_COLUMN: Record<Exclude<AppSettingsWrite, 'dismissNudges'>, string> = {
  remindersEnabled: 'habit_reminders_enabled',
  lastCallEnabled: 'habit_last_call_enabled',
  lastCallTime: 'habit_last_call_time',
  leftoversOnToday: 'morning_check_enabled',
  weekStartDay: 'week_start_day',
  timeFormat: 'time_format',
  onboardingCompleted: 'onboarding_completed',
};

export const SettingsWriteSchema = z
  .object({
    remindersEnabled: z.boolean().optional(),
    lastCallEnabled: z.boolean().optional(),
    lastCallTime: TimeStrSchema.optional(),
    leftoversOnToday: z.boolean().optional(),
    weekStartDay: z.enum(['sunday', 'monday', 'saturday']).optional(),
    timeFormat: z.enum(['12h', '24h']).optional(),
    // Only ever done: the tour is never put back from a phone.
    onboardingCompleted: z.literal(true).optional(),
    // Ids to add to the dismissed set; only the phone's own hints.
    dismissNudges: z.array(z.enum(PHONE_HINT_NUDGES)).min(1).max(PHONE_HINT_NUDGES.length).optional(),
  })
  .strict()
  .refine((body) => Object.values(body).some((v) => v !== undefined), { message: 'nothing to write' });

/**
 * One or more of SETTINGS_WRITES, written to the user's own user_settings
 * row through RLS (an upsert, so an account the web never seeded gets its
 * row). `dismissNudges` appends to the stored set, so the web's own
 * dismissals stay: through the append RPC (migration 093) where it exists,
 * else as a compare-and-swap (appendDismissedNudges), so two racing
 * dismissals both land; a failed read writes nothing, and a set that keeps
 * moving answers 409.
 * Answers `{ ok: true }`; the phone reads the planner again for the stored
 * values. Body: any of `{ remindersEnabled, lastCallEnabled, lastCallTime
 * ('HH:mm'), leftoversOnToday, weekStartDay, timeFormat, onboardingCompleted (true only),
 * dismissNudges (PHONE_HINT_NUDGES) }`, nothing else.
 */
export async function postSettings(req: Request): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  const { userId, client } = auth;

  const body = await parseBody(req, SettingsWriteSchema);
  if (body instanceof Response) return body;

  const row: Record<string, unknown> = { user_id: userId };
  for (const key of Object.keys(SETTINGS_COLUMN) as (keyof typeof SETTINGS_COLUMN)[]) {
    if (body[key] !== undefined) row[SETTINGS_COLUMN[key]] = body[key];
  }
  try {
    if (body.dismissNudges) {
      // The append RPC (migration 093) adds the ids in one statement; while it
      // is missing, the compare-and-swap below does the same job in steps.
      if (!(await appendNudgesInSql(client, body.dismissNudges))) {
        return await appendDismissedNudges(client, userId, row, body.dismissNudges);
      }
      if (Object.keys(row).length === 1) return ok();
    }
    const { error } = await client.from('user_settings').upsert(row, { onConflict: 'user_id' });
    if (error) throw error;
    return ok();
  } catch (err) {
    return dbErrorResponse(err, 'app/settings');
  }
}

/**
 * `ids` added to the caller's dismissed set by append_dismissed_nudges
 * (migration 093): one statement, through RLS as the user, de-duplicated, so
 * it cannot lose a race with the web or another phone. False when the
 * function is not on this database yet (the caller falls back to the
 * compare-and-swap); any other failure throws, to the route's error answer.
 */
async function appendNudgesInSql(client: Client, ids: readonly string[]): Promise<boolean> {
  const { error, status } = await client.rpc(APPEND_NUDGES_RPC, { ids: [...ids] });
  if (!error) return true;
  if (isMissingAppendRpc({ code: error.code, status })) return false;
  throw error;
}

/** How many times a dismissal re-reads after another write moved the set under it. */
const NUDGE_APPEND_TRIES = 4;

/**
 * `ids` joined to the stored dismissed set, with `row`'s other columns, as a
 * compare-and-swap: the set is read, and the write lands only while the column
 * still holds what was read (an update filtered on the jsonb value, through
 * RLS), else it reads again. Two dismissals racing (two phones, a phone and the
 * web's nudge store) can't drop each other's ids this way, which a read then
 * upsert would: the column is one jsonb array and an upsert replaces it. An
 * account with no row yet gets one by an insert that yields to a row made
 * meanwhile (and goes round again). A failed read writes nothing. Still not
 * proof against the web's own saveDismissedNudges, which writes its whole
 * in-memory set unconditionally (lib/nudges/service.ts) when 093 is missing
 * too. The fallback for appendNudgesInSql above, until 093 is applied.
 */
async function appendDismissedNudges(
  client: Client,
  userId: string,
  row: Record<string, unknown>,
  ids: readonly string[]
): Promise<Response> {
  const wanted = ids.filter((id, i) => ids.indexOf(id) === i);
  const columns = Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'user_id'));
  for (let attempt = 0; attempt < NUDGE_APPEND_TRIES; attempt++) {
    const { data, error } = await client
      .from('user_settings')
      .select('dismissed_nudges')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      const { data: made, error: insertError } = await client
        .from('user_settings')
        .upsert({ ...row, dismissed_nudges: wanted }, { onConflict: 'user_id', ignoreDuplicates: true })
        .select('user_id');
      if (insertError) throw insertError;
      if (Array.isArray(made) && made.length > 0) return ok();
      continue;
    }
    const raw = (data as { dismissed_nudges?: unknown }).dismissed_nudges ?? null;
    const stored = nudgeIdsFrom(raw);
    const fresh = wanted.filter((id) => !stored.includes(id));
    if (fresh.length === 0 && Object.keys(columns).length === 0) return ok();
    const update = client
      .from('user_settings')
      .update({ ...columns, dismissed_nudges: [...stored, ...fresh] })
      .eq('user_id', userId);
    const guarded = raw === null ? update.is('dismissed_nudges', null) : update.eq('dismissed_nudges', JSON.stringify(raw));
    const { data: hit, error: updateError } = await guarded.select('user_id');
    if (updateError) throw updateError;
    if (Array.isArray(hit) && hit.length > 0) return ok();
  }
  return refused('conflict', 409);
}

// ── POST /api/app/items (capture) ────────────────────────────────────────────

/**
 * Capture: by default to the braindump, the web's addTask with no bucket
 * (planner-store.ts addTask), so an unscheduled, undated pending task appended
 * after every other task-like row.
 *
 * With `itemType`, `repeat` or `startDate` (R3: an AI card's `create` row on
 * the phone), the item the web's card apply makes for the same row
 * (planner-store.ts applyProposal's create arm), decided by captureRecord.
 * A custom type must be one of the caller's own (item_types, under RLS), or
 * 400 `unknown_type`; a frequency the type does not take is 400
 * `frequency_not_allowed`, the `repeat` intent's word.
 *
 * Idempotent by the phone's id. A retry after a lost response hits the primary
 * key (23505); if the row it collides with is this user's live item of the
 * same type, the first attempt landed and the retry answers 200. Anything else
 * under that id is a conflict, and is not described further: another user's
 * row is invisible under RLS, so "not yours" and "trashed" read alike, which
 * is the point.
 */
export async function postCapture(req: Request, opts: AppWriteOptions = {}): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;
  const { userId, client } = auth;

  const body = await parseBody(req, CaptureSchema);
  if (body instanceof Response) return body;
  const { id } = body;
  const dbType = body.itemType ?? 'task';

  let item: Item;
  try {
    if (dbType !== 'task' && dbType !== 'habit' && !(await ownsItemType(client, userId, dbType))) {
      return refused('unknown_type', 400);
    }
    const config = getItemTypeConfig(dbType);
    const frequency = body.repeat?.frequency ?? config.defaultFrequency;
    if (!(config.allowedFrequencies as readonly string[]).includes(frequency)) {
      return refused('frequency_not_allowed', 400);
    }
    // Today, only when a repeating anchored item needs a first day.
    const needsToday = config.dateAnchored && frequency !== 'none' && !body.startDate;
    const todayStr = needsToday ? toDateStr(new Date(), await pauseZone(client, userId, undefined)) : '';
    // The store keeps two order sequences, its `tasks` and `habits`
    // projections (addTask, addHabit); a type sorted by creation takes 0, as addItem.
    const order = !config.orderable
      ? 0
      : dbType === 'habit'
        ? await nextHabitOrder(client, userId)
        : await nextTaskOrder(client, userId);
    item = captureRecord(dbType, body, order, todayStr);
  } catch (err) {
    return dbErrorResponse(err, 'app/items');
  }

  try {
    await createItem(userId, item, client, { notify: false });
  } catch (err) {
    if (errorCode(err) === '23505') return captureRetry(client, id, dbType);
    return dbErrorResponse(err, 'app/items');
  }
  // Only a capture that made the row: a retry that found it raises nothing.
  // A date-blind type is created with no date, as the web's addHabit emits it.
  const date = 'startDate' in item ? item.startDate : undefined;
  committed(opts, { kind: 'item.created', userId, itemId: id, type: dbType, ...(date ? { date } : {}) });
  return NextResponse.json({ ok: true, id }, { status: 201 });
}

/** Is `slug` one of the caller's custom types? Under RLS; a failed read throws. */
async function ownsItemType(client: Client, userId: string, slug: string): Promise<boolean> {
  const { data, error } = await client
    .from('item_types')
    .select('name')
    .eq('user_id', userId)
    .eq('name', slug)
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/**
 * The item a capture makes, decided once. Pure. Each rule is the web's, asked
 * of the registry rather than of a type name:
 *
 *   - The repeat is the body's, else the type's default (a habit: daily), in
 *     the Repeat chip's three keys (lib/item-edit.ts repeatPatch).
 *   - Only a date-anchored type keeps a day (`dateAnchored`); a date sent for a
 *     date-blind one (a habit) is dropped, as validateProposalOperations drops
 *     it from a card's create ("a date on a date-blind type would be silently
 *     ignored by the grid"). A repeating anchored item with no date starts on
 *     its first repeat day from today (`todayStr`, the account's zone), as
 *     lib/new-item-shape.ts newItemPayload anchors one, since an anchored
 *     series with no start shows on no day.
 *   - A dated row, or one that cannot live in the braindump
 *     (`braindumpEligible`: a habit), gets the Anytime part of day, as the
 *     card apply and the add dialog give it; otherwise none, so an undated
 *     one-off lands in the braindump.
 *   - The order is the caller's: the type's projection's next (`orderable`),
 *     or 0 for a type sorted by creation.
 */
export function captureRecord(
  dbType: string,
  body: { id: string; title: string; repeat?: RepeatBody; startDate?: string },
  order: number,
  todayStr: string,
): Item {
  const config = getItemTypeConfig(dbType);
  const frequency = body.repeat?.frequency ?? config.defaultFrequency;
  const repeat = repeatPatch(dbType, frequency, body.repeat?.days ?? [], body.repeat?.monthDay ?? 1);
  const startDate = !config.dateAnchored
    ? undefined
    : (body.startDate ?? (repeat.repeatFrequency ? firstRepeatDayFrom(repeat, todayStr) : undefined));
  const timeBucket = startDate || !config.braindumpEligible ? ('anytime' as const) : undefined;
  const common = {
    id: body.id,
    title: body.title,
    status: 'pending' as const,
    ...(timeBucket ? { timeBucket } : {}),
    ...(repeat.repeatFrequency ? { repeatFrequency: repeat.repeatFrequency } : {}),
    ...(repeat.repeatDays ? { repeatDays: repeat.repeatDays } : {}),
    ...(repeat.repeatMonthDay ? { repeatMonthDay: repeat.repeatMonthDay } : {}),
    order,
  };
  // The envelope (lib/db.ts itemDbType is its inverse): a habit's fresh
  // streak and history, as addHabit builds it; a task-shaped row's day and
  // scheduled flag, as addTask / addItem build them.
  if (dbType === 'habit') {
    return {
      ...common,
      type: 'habit',
      streak: 0,
      completedDates: [],
      skippedDates: [],
      dailyCounts: {},
      currentDayCount: 0,
    } as unknown as Item;
  }
  const taskShaped = {
    ...common,
    ...(startDate ? { startDate } : {}),
    isScheduled: !!timeBucket,
    completedDates: [],
    skippedDates: [],
  };
  return (
    dbType === 'task' ? { ...taskShaped, type: 'task' } : { ...taskShaped, type: 'custom', customType: dbType }
  ) as unknown as Item;
}

async function captureRetry(client: Client, id: string, dbType: string): Promise<Response> {
  const { data, error } = await client
    .from('items')
    .select('id, type, deleted_at')
    .eq('id', id)
    .maybeSingle();
  if (error) return dbErrorResponse(error, 'app/items');
  const row = data as { type?: string; deleted_at?: string | null } | null;
  if (row && row.type === dbType && row.deleted_at == null) {
    return NextResponse.json({ ok: true, id }, { status: 200 });
  }
  return NextResponse.json({ error: 'conflict' }, { status: 409 });
}

// ── POST /api/app/items/:id ──────────────────────────────────────────────────

/**
 * What an edit reads on top: only the column it decides on. A tick never reads
 * the notes, which can run to 200,000 characters.
 */
const EDIT_COLUMNS: Partial<Record<ItemWriteAction, string>> = {
  title: 'title',
  notes: 'notes',
  resetStreak: 'streak',
  priority: 'priority',
  timesPerDay: 'times_per_day',
  reminder: 'reminder_time, reminder_anchor',
  // start_date, time_bucket and in_project_block are in every read.
  time: 'start_time, is_scheduled, duration',
  // repeat_frequency is in every read.
  repeat: 'repeat_days, repeat_month_day',
  // in_project_block is in every read.
  project: 'project, project_id, previous_start_time, previous_start_date',
  // start_date and time_bucket are in every read; "already in the braindump"
  // needs the other two, and an unread is_scheduled would read as false.
  unschedule: 'start_time, is_scheduled',
  // Whether a day is free is a question about the repeat, the moves and the ticks.
  moveDay: 'repeat_days, repeat_month_day, moved_dates, completed_dates',
};

type ItemWrite = z.infer<typeof ItemWriteSchema>;
type IntentBody<A extends ItemWriteAction> = Extract<ItemWrite, { action: A }>;

/**
 * Report a completion to a live stake once the response is sent, as the
 * browser does after every set_item_completion (db.ts reportCompletion) and
 * /api/reminders/act does after its own. With a service client, which the
 * report scopes by user_id itself. It never throws, and the completion it
 * reports is already written.
 */
function reportStake(userId: string, itemId: string, dateStr: string, completed: boolean): void {
  after(async () => {
    try {
      const result = await reportLiveCompletion(createServiceClient(), {
        userId,
        itemId,
        dateStr,
        completed,
      });
      if (!result.ok) console.error('[app/items] stake report failed:', result.detail);
    } catch (err) {
      console.error('[app/items] stake report failed:', err instanceof Error ? err.message : err);
    }
  });
}

/**
 * One verb on one item, each doing what the web's store action does for the
 * same gesture:
 *   complete  the row's tick (lib/item-toggle.ts → toggleHabitStatus / toggleTaskStatus)
 *   schedule  a braindump row dropped on an hour (handle-drag-end → scheduleTask)
 *   skip      Skip today / Unskip today (setItemSkipped)
 *   move      Tomorrow and Reschedule (moveTaskToDate)
 *   moveDay   one occurrence of a repeating item on another day, or put back (moveItemDay)
 *   pause     Pause, Pause until and Resume (setItemPaused)
 *   title     the title, typed (the dialog's title field → updateTask / updateHabit)
 *   notes     the notes, typed or cleared (the dialog's notes field, likewise)
 *   delete    Delete (deleteTask, with its subtasks / deleteHabit)
 *   addSubtask  a new subtask, typed (SubtasksSection → addTask) or one line of a paste (→ addTasksBulk)
 *   resetStreak Reset streak (resetHabitStreak)
 *   priority     the priority chip (the dialog's priority → updateTask)
 *   timesPerDay  a habit's times a day (the dialog's chip → updateHabit)
 *   reminder     Remind, its time and cue words together, or off (the dialog's chip, reminderPatch)
 *   time         part of day, a specific time and a length (the dialog's Time chip, commitEdit)
 *   repeat       how it repeats, its three keys together (the dialog's Repeat chip, repeatPatch),
 *                then any goal role it left untrue demoted (lib/goal-roles.ts)
 *   project      its project, by id, the name read here (the bulk Move to project's rule,
 *                projectRefilePatch), leaving a project block it no longer belongs to
 *   collect      join or leave one routine or season: one membership row
 *                (addContainerMember / removeContainerMember)
 *   goal         join or leave one goal, or change the role held there: one goal_items row
 *   snooze       a notification's Snooze (/api/reminders/act's snooze), held to its day
 *   unschedule   Move to Braindump (unscheduleTask), behind lib/row-moves.ts canSendToBraindump
 *                and a live goal's milestones (lib/item-intents.ts applyUnschedule)
 *   letGo        Let it go (letGoItems), from the leftovers on Today: cancelled, kept in history
 *                (lib/item-intents.ts applyLetGo)
 *
 * The row is read first, under RLS, and a missing one is a 404. That read is
 * load-bearing, not politeness: set_item_completion, set_item_skip,
 * updateItem and deleteItem all filter on id and type only, so under the
 * user's client someone else's id is a silent no-op that would otherwise
 * answer 200. A delete reads once more on a miss (deleteTrashed), since an
 * item already in the Trash is a delete that has landed.
 *
 * Each gate is the server's copy of the web verb's capability check
 * (lib/item-verbs.ts), asked of the registry. Whether the day is due, done or
 * drawn at all is the surface's question, on the phone as on the web.
 */
export async function postItemWrite(req: Request, rawId: string, opts: AppWriteOptions = {}): Promise<Response> {
  const auth = await authenticateAppRequest(req);
  if (auth instanceof Response) return auth;

  // Not a uuid, so not an item: answered before Postgres rejects the cast.
  if (!UUID.test(rawId)) return notFound();

  const body = await parseBody(req, ItemWriteSchema);
  if (body instanceof Response) return body;

  return runItemWrite({ userId: auth.userId, client: auth.client }, rawId.toLowerCase(), body, opts);
}

/**
 * The intents an agent may send (POST /api/agent/items/:id/act). The verbs
 * whose absolute-array or whole-list form is the only one the agent API's
 * PATCH has: a tick or skip for ONE day, a carry, a streak reset, and one
 * routine or season membership. Everything else the phone sends one key at a
 * time, the agent PATCH already takes as a key.
 */
export const AGENT_ITEM_ACTIONS = ['complete', 'skip', 'move', 'resetStreak', 'collect'] as const satisfies readonly ItemWriteAction[];

/**
 * POST /api/agent/items/:id/act: one of the phone's intents, sent by an agent,
 * through the very code the phone's door runs (runItemWrite), so an agent's
 * tick is the phone's tick, which is the web's. The caller has resolved the
 * agent key; the client is the service role, so every write is owner-scoped
 * (WriteContext.ownerScoped) and every read filters on the user.
 */
export async function postAgentItemAction(
  req: Request,
  rawId: string,
  scope: { userId: string; client: Client },
  opts: AppWriteOptions = {},
): Promise<Response> {
  if (!UUID.test(rawId)) return notFound();
  const body = await parseBody(req, ItemWriteSchema);
  if (body instanceof Response) return body;
  if (!(AGENT_ITEM_ACTIONS as readonly string[]).includes(body.action)) {
    return invalid({ formErrors: [`action must be one of: ${AGENT_ITEM_ACTIONS.join(', ')}`], fieldErrors: {} });
  }
  return runItemWrite({ ...scope, ownerScoped: true, webhook: true, agentDoor: true }, rawId.toLowerCase(), body, opts);
}

/**
 * One intent on one item, once the caller is known and the body parsed. A
 * service-role caller (the agent door) passes `ownerScoped`, which adds
 * `user_id` to every row update, since RLS does not scope that client.
 */
async function runItemWrite(
  scope: { userId: string; client: Client; ownerScoped?: boolean; webhook?: boolean; agentDoor?: boolean },
  id: string,
  body: ItemWrite,
  opts: AppWriteOptions,
): Promise<Response> {
  const { userId, client } = scope;
  // The agent door's review rule (lib/agent-finish.ts) asks who holds the item.
  const extra =
    [EDIT_COLUMNS[body.action], scope.agentDoor && body.action === 'complete' ? 'assignee' : null]
      .filter(Boolean)
      .join(', ') || undefined;
  const { data, error } = await client
    .from('items')
    .select(extra ? `${WRITE_ROW_COLUMNS}, ${extra}` : WRITE_ROW_COLUMNS)
    .eq('id', id)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) return dbErrorResponse(error, 'app/items/:id');
  const row = data as WriteRow | null;
  if (!row) return body.action === 'delete' ? deleteTrashed(client, userId, id) : notFound();

  // An agent ticking off an item handed to it waits for the user, unless the
  // account lets agents finish their own work (lib/agent-finish.ts).
  if (scope.agentDoor && body.action === 'complete' && body.done !== false) {
    const holder = (row as { assignee?: string | null }).assignee;
    if (holder?.trim() && !(await agentsMayComplete(client, userId))) {
      return NextResponse.json({ error: AGENT_FINISH_REFUSED, code: 'review_first' }, { status: 403 });
    }
  }

  // The id as the route was asked, which the row read matched.
  const ctx: WriteContext = { ...writeContextFor(userId, client, row, { ownerScoped: scope.ownerScoped }), id };

  const res = await dispatchItemWrite(ctx, body, opts);
  // The agent door's webhook (the PATCH routes' tasks.updated / habits.updated):
  // the OpenClaw plugin only drops its cached context on it, so the payload
  // names the item and nothing else. After the response, as other agent writes
  // fire theirs; never on a refusal, which changed nothing.
  if (scope.webhook && res.ok) {
    const event = ctx.config.webhookEvent;
    after(() => notifyPlugins(userId, event, { action: 'update', id, updates: {} }));
  }
  return res;
}

async function dispatchItemWrite(ctx: WriteContext, body: ItemWrite, opts: AppWriteOptions): Promise<Response> {
  const { userId, client, id, row } = ctx;
  const raise = opts.onCommitted;
  try {
    switch (body.action) {
      case 'complete':
        return await complete(ctx, body, raise);
      case 'schedule':
        return await schedule(ctx, body);
      case 'skip':
        return await skip(ctx, body, raise);
      case 'move':
        return await move(ctx, body);
      case 'moveDay':
        return answer(await applyMoveDay(ctx, body, madeOn(body.madeOn, await todayFor(ctx, body.timeZone))));
      case 'pause':
        return await pause(ctx, body);
      case 'title':
      case 'notes':
      case 'priority':
      case 'timesPerDay':
      case 'reminder':
      case 'time':
      case 'repeat':
      case 'project':
        return await edit(ctx, body);
      case 'delete':
        return await del(client, userId, id, row.type);
      case 'addSubtask':
        return await addSubtask(ctx, body);
      case 'resetStreak':
        return await resetStreak(ctx);
      case 'collect':
        return await collect(ctx, body);
      case 'goal':
        return await goalMembership(ctx, body);
      case 'snooze':
        return await snooze(ctx, body);
      case 'unschedule':
        return await unschedule(ctx);
      case 'letGo':
        return answer(await applyLetGo(ctx));
    }
  } catch (err) {
    return dbErrorResponse(err, 'app/items/:id');
  }
}

/**
 * A write the phone made that the web raises an item event for
 * (lib/mod-events.ts): one per real transition, after the write committed.
 * Generic on purpose: this module knows nothing about who listens (the route
 * files pass the listener).
 */
export interface AppWriteEvent {
  kind: 'item.completed' | 'item.uncompleted' | 'item.skipped' | 'item.created';
  userId: string;
  itemId: string;
  /** The stored slug. */
  type: string;
  /** The occurrence date; a one-off's is its start date, or the day acted on. */
  date?: string;
}

export interface AppWriteOptions {
  /**
   * Called once per real transition, after the write committed. Never
   * awaited, and a throw is swallowed: the user's write landed, and nothing a
   * listener does may fail it.
   */
  onCommitted?: (e: AppWriteEvent) => void;
}

function committed(opts: AppWriteOptions, e: AppWriteEvent): void {
  try {
    opts.onCommitted?.(e);
  } catch (err) {
    console.error('[app/items] write listener failed:', err instanceof Error ? err.message : err);
  }
}

/** An intent's result as the phone's Response. */
function answer(result: IntentResult): Response {
  if ('refused' in result) return refused(result.refused, result.status);
  if ('invalid' in result) return invalid(result.invalid);
  return ok();
}

/**
 * `complete`: the web's tick (lib/item-intents.ts applyComplete). With a
 * listener, whether the day was already done is read first, so a repeat
 * `done` (a retry, a stale phone) raises nothing, as the web raises only on a
 * real transition: a one-off's scalar status, a recurring row's one date.
 */
async function complete(
  rowCtx: WriteContext,
  body: IntentBody<'complete'>,
  onCommitted?: AppWriteOptions['onCommitted'],
): Promise<Response> {
  // A habit's step ticks per day like a recurring row (lib/item-registry.ts
  // `subtasksPerDay`), so every read below treats it as one.
  const ctx = await withStepDays(rowCtx);
  let wasDone: boolean | undefined;
  const result = await applyComplete(ctx, body, {
    onStake: (itemId, date, done) => reportStake(ctx.userId, itemId, date, done),
    ...(onCommitted && {
      beforeWrite: async () => {
        if (!ctx.recurring) {
          wasDone = ctx.row.status === ctx.config.doneStatus;
          return;
        }
        // Only the listener needs this read, so its failure must not fail the
        // tick: an unknown before raises nothing, in either direction.
        try {
          wasDone = await completedOn(ctx, body.date);
        } catch (err) {
          console.error('[app/items] transition read failed:', err instanceof Error ? err.message : err);
          wasDone = undefined;
        }
      },
    }),
  });
  if ('ok' in result && body.done) await clearSnooze(ctx, body.date);
  if (onCommitted && 'ok' in result && wasDone !== undefined && body.done !== wasDone) {
    committed(
      { onCommitted },
      {
        kind: body.done ? 'item.completed' : 'item.uncompleted',
        userId: ctx.userId,
        itemId: ctx.id,
        type: ctx.type,
        date: ctx.recurring ? body.date : (ctx.row.start_date ?? body.date),
      },
    );
  }
  return answer(result);
}

/**
 * A done day must not be asked about again by a snooze armed before it, as
 * /api/reminders/act clears it after its own Done. A recurring row's snooze is
 * cleared only when it belongs to the day ticked: ticking yesterday late must
 * not silence the snooze tapped on today's cue. A one-off has one occurrence,
 * so its snooze goes whatever day it names. The filter on a live snooze makes
 * the common tick, with none, match no row and write nothing.
 *
 * Never fatal: the tick has landed, and a snooze left behind is about a done
 * day, which the scan's open-loop check and the phone's plan both pass over.
 */
async function clearSnooze(ctx: WriteContext, date: string): Promise<void> {
  let query = ctx.client
    .from('items')
    .update({ reminder_snooze_until: null, reminder_snooze_date: null })
    .eq('id', ctx.id)
    .eq('user_id', ctx.userId)
    .not('reminder_snooze_until', 'is', null);
  if (ctx.recurring) query = query.eq('reminder_snooze_date', date);
  try {
    const { error } = await query;
    if (error) console.error('[app/items] snooze clear failed:', error.message);
  } catch (err) {
    console.error('[app/items] snooze clear failed:', err instanceof Error ? err.message : err);
  }
}

/**
 * `snooze`: a notification's Snooze, the write /api/reminders/act makes for
 * the web's: `reminder_snooze_until` at the tap plus the button's minutes, and
 * `reminder_snooze_date`, the day the notification was about, never the day
 * it matures on (habit-reminders.md decision 8). The scan rings it on the
 * first tick after it matures, and the phone's plan arms it as `#snooze`.
 *
 * Held to its day, as the phone's own snooze is (lib/reminders/snooze.ts): a
 * snooze that would ring past that day's local midnight, in the zone the scan
 * reads (the stored one, else the device's), writes nothing and answers
 * `snoozedUntil: null`. The web's stores it anyway and the scan expires it at
 * maturity; here it never exists, so no device arms a ring about a day that is
 * over. A notification left in the shade from yesterday snoozes to nothing.
 *
 * Gate: a type that takes reminders, and never a subtask (editRefusal's
 * `reminder` rule). No `reminder_time` is needed: a last call's Snooze asks
 * again about an item with no cue of its own (lib/reminders/scan.ts).
 */
async function snooze(ctx: WriteContext, body: IntentBody<'snooze'>): Promise<Response> {
  const { client, userId, id, config, row } = ctx;
  if (!config.remindable || row.parent_item_id) return refused('not_remindable', 400);
  const zone = await pauseZone(client, userId, body.timeZone);
  const fireMs = snoozeFireInstant(Date.now(), body.minutes ?? SNOOZE_MINUTES, zone, body.date);
  if (fireMs === null) return NextResponse.json({ ok: true, snoozedUntil: null });
  const until = new Date(fireMs).toISOString();
  const { error } = await client
    .from('items')
    .update({ reminder_snooze_until: until, reminder_snooze_date: body.date })
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
  return NextResponse.json({ ok: true, snoozedUntil: until });
}

/**
 * `skip`: Skip today and Unskip today (lib/item-intents.ts applySkip). A skip
 * that changed the day raises `item.skipped`; an unskip raises nothing, as on
 * the web.
 */
async function skip(
  ctx: WriteContext,
  body: IntentBody<'skip'>,
  onCommitted?: AppWriteOptions['onCommitted'],
): Promise<Response> {
  const result = await applySkip(ctx, body, {
    onStake: (itemId, date, done) => reportStake(ctx.userId, itemId, date, done),
  });
  if (onCommitted && 'ok' in result && result.changed && body.skipped) {
    committed(
      { onCommitted },
      { kind: 'item.skipped', userId: ctx.userId, itemId: ctx.id, type: ctx.type, date: body.date },
    );
  }
  return answer(result);
}

/** `move`: Tomorrow and Reschedule (lib/item-intents.ts applyMove). */
async function move(ctx: WriteContext, body: IntentBody<'move'>): Promise<Response> {
  return answer(await applyMove(ctx, body));
}

/** Today where the person is: a move may not land before it. */
async function todayFor(ctx: WriteContext, deviceZone: string | undefined): Promise<string> {
  return toDateStr(new Date(), await pauseZone(ctx.client, ctx.userId, deviceZone));
}

/** How long a move may wait on a phone with no signal and still count as made on its own day. */
const WAITED_DAYS = 30;

/**
 * The day a move is judged against: the one it was made on, when it waited on
 * the phone past midnight, else today. Thursday's gym moved to Saturday on
 * Thursday evening stands when the phone is back online on Friday.
 */
function madeOn(day: string | undefined, todayStr: string): string {
  return day && day < todayStr && day >= addDaysStr(todayStr, -WAITED_DAYS) ? day : todayStr;
}

/**
 * `unschedule`: Move to Braindump (lib/item-intents.ts applyUnschedule). A
 * refusal is 409 `not_unschedulable`; a row already in the braindump's shape
 * is 200 with no write, so a retry that lands twice writes once. Not on the
 * agent door (AGENT_ITEM_ACTIONS), and no webhook, as the web fires none.
 */
async function unschedule(ctx: WriteContext): Promise<Response> {
  return answer(await applyUnschedule(ctx));
}

/**
 * `schedule`: the web's drop of a braindump row onto an hour, scheduleTask
 * with the hour drop's arguments.
 */
async function schedule(ctx: WriteContext, body: IntentBody<'schedule'>): Promise<Response> {
  const { client, id, type, config } = ctx;
  // The write sets a start date, which only a date-anchored type reads. A
  // habit is not one, and its column allowlist would drop every field but
  // the bucket and time while the event still recorded them all.
  if (!config.dateAnchored) return refused('not_schedulable', 400);
  // A grid drop passes an hour bucket, never 'anytime', so autoCorrectBucket
  // always lands on the time's own bucket. The date is the day the row was
  // dropped on, which is the anchor a braindump row needs to show there. The
  // rest is the store's own patch, so the block release is stated once.
  const updates: Partial<Task> = {
    ...scheduleTaskPatch(getBucketForTime(body.startTime), body.startTime),
    startDate: body.date,
  };
  await updateItem(id, type, updates, undefined, client);
  return ok();
}

/**
 * `pause`: Pause, Pause until and Resume, the store's setItemPaused, resolved
 * by the code the agent API's PATCH uses (lib/item-pause.ts), so the two doors
 * cannot disagree about what pausing writes.
 *
 * Refused (a resume day that is not after today) is a 409. A request already
 * satisfied (pausing a paused item, resuming a live one) writes nothing and
 * answers 200, so a retried pause never restamps pausedAt, which would drag
 * the interval's start forward and un-hide the days between.
 */
async function pause(ctx: WriteContext, body: IntentBody<'pause'>): Promise<Response> {
  const { userId, client, id, type, row } = ctx;
  if (!isPausableRow(row)) return refused('not_pausable', 400);
  const zone = await pauseZone(client, userId, body.timeZone);
  const resolved = resolveItemPause(row, { paused: body.paused, pausedUntil: body.pausedUntil }, zone, new Date());
  if ('reason' in resolved) return refused('pause_refused', 409);
  if (Object.keys(resolved.patch).length === 0) return ok();
  await updateItem(id, type, resolved.patch, undefined, client);
  return ok();
}

/**
 * `title` and `notes`, the dialog's typed fields, and `priority`, `timesPerDay`
 * and `reminder`, its chips: one key each (the reminder's two together, as
 * reminderPatch writes them), through lib/item-edit.ts. Already so is 200 with
 * no write, as the dialog's autosave skips a draft that didn't change, so a
 * retried edit writes no second event. updateItem takes the row's own type, so
 * a custom item's priority goes through taskUpdatesToRow and a habit's count
 * through habitUpdatesToRow. Nothing here clears reminder_sent_key (a new time
 * re-arms itself; lib/db.ts says why) or a snooze.
 *
 * `time`, the Time chip, is the dialog's commitEdit over the keys sent
 * (timeEditPatch): one updateItem where the web makes up to two, the same end
 * row, and a project block released when the part of day moves
 * (scheduleTaskPatch). It never writes the date; the Date chip is `move`.
 *
 * `repeat`, the Repeat chip, is the dialog's save over the keys sent
 * (repeatEditPatch): all three keys whenever any moved, never the date, the
 * status or the streak. Then `demoteRoles`.
 *
 * `project`, the project chip, is the bulk Move to project's write
 * (`projectRefilePatch`) for the project the route reads first: its own name
 * and id, and a parked task released from the block it no longer belongs to;
 * nothing when the item is already there by folded name and id. A project
 * missing, trashed or another user's is `project_gone`.
 */
async function edit(
  ctx: WriteContext,
  body: IntentBody<'title' | 'notes' | 'priority' | 'timesPerDay' | 'reminder' | 'time' | 'repeat' | 'project'>,
): Promise<Response> {
  const { client, id, type, config, row } = ctx;
  const shape = editShapeFromRow(row);
  const refusal = editRefusal(shape, body, config);
  if (refusal) return refused(refusal.code, refusal.status);
  let project: { id: string; name: string } | null | undefined;
  if (body.action === 'project') {
    const target = await projectTarget(ctx, body.projectId);
    if (target === 'gone') return refused('project_gone', 409);
    project = target;
  }
  const patch = editPatch(shape, body, config, { project });
  if (Object.keys(patch).length > 0) {
    try {
      await updateItem(id, type, patch, undefined, client);
    } catch (err) {
      // items.project_id references projects: one purged between the read and this write.
      if (body.action === 'project' && errorCode(err) === '23503') return refused('project_gone', 409);
      throw err;
    }
  }
  if (body.action === 'repeat') await demoteRoles(ctx);
  return ok();
}

/**
 * The project a `project` edit names, read live under RLS: null for No project, 'gone' for one
 * that is missing, in the Trash or another user's (all three read as no row). Its own name is what
 * the item is filed under, as the web's pickers file it.
 */
async function projectTarget(
  ctx: WriteContext,
  projectId: string | null,
): Promise<{ id: string; name: string } | null | 'gone'> {
  if (projectId === null) return null;
  const { data, error } = await ctx.client
    .from('projects')
    .select('id, name')
    .eq('id', projectId)
    .eq('user_id', ctx.userId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  const found = data as { id: string; name: string } | null;
  return found ? { id: found.id, name: found.name } : 'gone';
}

/**
 * A repeat can leave a goal role untrue: a milestone that now repeats, or a check-in that no
 * longer does. The web's store takes it back in the same gesture (planGoalRoleDemotion). The
 * phone holds the payload's goals but does not port that demotion, so the route does it here,
 * through the rule the agent PATCH runs (lib/goal-roles.ts), on the user's own client, once the
 * write has landed. Also when the edit changed nothing, so a demotion that failed after an
 * earlier write is put right by the next. A failure is logged and swallowed: the item write
 * landed, and an error here would make the phone undo a change the server kept.
 *
 * Until its next fetch the phone's goal arrays are stale: a milestone a repeat edit made
 * recurring stays in its timeline until the next pull or foreground fetch. Accepted; porting
 * the demotion waits for the goal role writes.
 */
async function demoteRoles(ctx: WriteContext): Promise<void> {
  try {
    await demoteInvalidGoalRoles(ctx.client, ctx.userId, ctx.id);
  } catch (err) {
    console.error('[app/items] goal role demotion failed:', err instanceof Error ? err.message : err);
  }
}

/**
 * `addSubtask`: the web's new subtask, SubtasksSection's addTask({title,
 * parentItemId}), under the item this route names. A `task` even under a
 * custom item, pending and unscheduled, with nothing of its parent's
 * inherited: the store's addTask with no bucket, as capture is.
 *
 * `order` puts it after its siblings (nextSubtaskOrder), as the store does. A
 * pasted list arrives as one add per line, each after the one before; the
 * web's addTasksBulk writes the same run in one INSERT.
 *
 * Idempotent by the phone's id, as capture is (addSubtaskRetry). And the parent
 * is read again once the child is in: one deleted on another device between
 * the two reads would leave a live child under a parent in the Trash, out of
 * every view, so the child follows it there and the answer is 409
 * `parent_gone`.
 */
async function addSubtask(ctx: WriteContext, body: IntentBody<'addSubtask'>): Promise<Response> {
  const { userId, client, id, config, row } = ctx;
  const refusal = subtaskRefusal(editShapeFromRow(row), config);
  if (refusal) return refused(refusal.code, refusal.status);

  const order = await nextSubtaskOrder(client, userId, id);
  const child: TaskItem = {
    type: 'task',
    id: body.id,
    title: body.title,
    status: 'pending',
    isScheduled: false,
    order,
    parentItemId: id,
  };
  try {
    await createItem(userId, child, client, { notify: false });
  } catch (err) {
    if (errorCode(err) === '23505') return addSubtaskRetry(client, body.id, id);
    throw err;
  }

  const { data, error } = await client
    .from('items')
    .select('id')
    .eq('id', id)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    await deleteItem(body.id, 'task', undefined, client);
    return refused('parent_gone', 409);
  }
  return NextResponse.json({ ok: true, id: body.id }, { status: 201 });
}

/**
 * A new subtask whose id is taken: the first try landed when the row under it
 * is this user's live task under this parent, and the retry answers 200.
 * Anything else is a conflict, said no more about than capture's
 * (captureRetry): another user's row is invisible under RLS.
 */
async function addSubtaskRetry(client: Client, childId: string, parentId: string): Promise<Response> {
  const { data, error } = await client
    .from('items')
    .select('id, type, parent_item_id, deleted_at')
    .eq('id', childId)
    .maybeSingle();
  if (error) throw error;
  const found = data as { type?: string; parent_item_id?: string | null; deleted_at?: string | null } | null;
  if (found && found.type === 'task' && found.parent_item_id === parentId && found.deleted_at == null) {
    return NextResponse.json({ ok: true, id: childId }, { status: 200 });
  }
  return refused('conflict', 409);
}

/**
 * `resetStreak`: Reset streak, the store's resetHabitStreak, through
 * lib/item-edit.ts. The counter alone (habitUpdatesToRow writes `streak` and
 * nothing else), never completed_dates or daily_counts, the completion history
 * a reset keeps. A streak already 0 is 200 with no write and no event. The
 * Streaks extension isn't asked, as the store doesn't ask it: the phone hides
 * the control when it is off.
 */
async function resetStreak(ctx: WriteContext): Promise<Response> {
  const { client, id, type, config, row } = ctx;
  const refusal = resetStreakRefusal(config);
  if (refusal) return refused(refusal.code, refusal.status);
  const patch = resetStreakPatch(editShapeFromRow(row));
  if (Object.keys(patch).length === 0) return ok();
  await updateItem(id, type, patch, undefined, client, ctx.ownerScoped ? { ownerId: ctx.userId } : undefined);
  return ok();
}

/**
 * `collect`: join or leave one routine or season for one item, the end list
 * the web's routine and season chips (item-dialog.tsx toggleRoutine /
 * toggleSeason, through updateRoutine / updateSeason) and the bulk bar's Add
 * to / Remove from (the store's setItemsCollected) both write. One membership
 * row added or removed (lib/db.ts addContainerMember / removeContainerMember),
 * never the container's whole list, so a write from another device in between
 * is kept. An add puts the item last in a routine's order. Already so is 200
 * with nothing written. No webhook and no item_events row, as the browser's
 * membership writes have none.
 *
 * A routine or season in the Trash is `container_gone`, as one that is missing
 * or another user's: the web's chip lists only live ones, and a trashed one's
 * members come back with it on a restore (its join rows survive a soft
 * delete), so writing into it would change what a restore brings back with
 * nothing showing it.
 */
async function collect(ctx: WriteContext, body: IntentBody<'collect'>): Promise<Response> {
  const { client, userId, id, row } = ctx;
  if (!isCollectible(capabilityShape(row))) return refused('not_collectible', 400);
  const { data, error } = await client
    .from(body.kind === 'routine' ? 'routines' : 'seasons')
    .select('id')
    .eq('id', body.containerId)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return refused('container_gone', 409);
  try {
    if (body.member) await addContainerMember(userId, body.kind, body.containerId, id, client);
    else await removeContainerMember(userId, body.kind, body.containerId, id, client);
  } catch (err) {
    // The join rows reference the container: one purged between the read and this write.
    if (errorCode(err) === '23503') return refused('container_gone', 409);
    throw err;
  }
  return ok();
}

/**
 * `goal` (R3): join or leave one goal, or change the role the item holds there,
 * as an AI card's `membership` row with `container: 'goal'` does on the web
 * (lib/proposal.ts membershipRefusal, then the store's goal write). One
 * goal_items row upserted or deleted, never the goal's lists, so a write from
 * another device in between is kept (long-term-goals.md "Membership write
 * semantics": one row per (goal, item), the PK, so one role per goal).
 *
 *   - The item must be collectible (`not_collectible`, as `collect`): a
 *     subtask shows only in its parent's panel.
 *   - The goal is read live, by id and user: none (another user's, in the
 *     Trash, purged) is 404 `not_found`, and nothing is written.
 *   - A role is granted only as the goal pane grants it (decision 3): a
 *     milestone is a one-shot item of a type that takes one
 *     (isMilestoneEligible), a check-in a repeating one (isCheckinEligible);
 *     else 400 `role_not_allowed`. Asked of the stored row (roleShape), the
 *     shape demoteInvalidGoalRoles asks later edits about.
 *   - Already so (same role) is 200 with nothing written, so a retry keeps a
 *     milestone's place. A new milestone, or a row re-roled to one, goes
 *     last among the goal's milestones; every other role's sort_order is null.
 *   - The item's own fields are never written: a milestone's startDate is
 *     its target date, and only the user's own date edit moves it.
 *   - `member: false` deletes the row; nothing to take out is 200.
 *
 * No webhook and no item_events row, as the browser's membership writes have none.
 */
async function goalMembership(ctx: WriteContext, body: IntentBody<'goal'>): Promise<Response> {
  const { client, userId, id, row } = ctx;
  if (!isCollectible(capabilityShape(row))) return refused('not_collectible', 400);
  const { data: goal, error } = await client
    .from('goals')
    .select('id')
    .eq('id', body.goalId)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!goal) return notFound();

  if (!body.member) {
    const { error: deleteError } = await client
      .from('goal_items')
      .delete()
      .eq('goal_id', body.goalId)
      .eq('item_id', id)
      .eq('user_id', userId);
    if (deleteError) throw deleteError;
    return ok();
  }

  const role = body.role ?? 'member';
  const shape = roleShape(row);
  if (role === 'milestone' && !isMilestoneEligible(shape)) return refused('role_not_allowed', 400);
  if (role === 'checkin' && !isCheckinEligible(shape)) return refused('role_not_allowed', 400);

  const { data: held, error: heldError } = await client
    .from('goal_items')
    .select('item_id, role, sort_order')
    .eq('goal_id', body.goalId)
    .eq('user_id', userId);
  if (heldError) throw heldError;
  const rows = (held ?? []) as { item_id: string; role: string; sort_order: number | null }[];
  if (rows.some((r) => r.item_id === id && r.role === role)) return ok();

  let sortOrder: number | null = null;
  if (role === 'milestone') {
    // Last: one past the highest place, as the goal pane's add row appends.
    const others = rows.filter((r) => r.role === 'milestone' && r.item_id !== id);
    const places = others.map((r) => r.sort_order).filter((n): n is number => typeof n === 'number');
    sortOrder = places.length > 0 ? Math.max(...places) + 1 : others.length;
  }
  const { error: upsertError } = await client
    .from('goal_items')
    .upsert(
      { goal_id: body.goalId, item_id: id, user_id: userId, role, sort_order: sortOrder },
      { onConflict: 'goal_id,item_id' },
    );
  if (upsertError) {
    // The join row references the goal: one purged between the read and this write.
    if (errorCode(upsertError) === '23503') return notFound();
    throw upsertError;
  }
  return ok();
}

/**
 * `delete`: the web's Delete, deleteTask for anything that can hold subtasks
 * and deleteHabit for the rest. To the Trash, as there: deleteItem stamps
 * deleted_at, and the Trash restores for 30 days.
 *
 * The children are read BEFORE the parent goes, as deleteTask takes them from
 * the store before it removes anything, and each gets its own deleteItem and
 * its own 'delete' event after the parent's, in the store's order. deleteItem
 * cascades by itself too (lib/db.ts), so this is the web's belt and braces,
 * not a second rule: a parent deleted alone still takes its subtasks along.
 */
async function del(client: Client, userId: string, id: string, type: string): Promise<Response> {
  const children = getItemTypeConfig(type).subtasks ? await liveChildren(client, userId, id) : [];
  await deleteItem(id, type, undefined, client);
  for (const child of children) await deleteItem(child.id, child.type, undefined, client);
  return ok();
}

/**
 * A delete whose item has no live row: answered 200 when it is in the Trash
 * (the delete landed, perhaps from an earlier try whose answer was lost, or
 * from another device), and 404 `not_found` when there is no such row of this
 * user's at all. The phone counts that 404 as landed too, by its code: the row
 * is gone either way.
 *
 * A trashed parent's live subtasks are deleted on the way, which is what a
 * retry is for: deleteItem's own cascade only logs a failure (lib/db.ts), so a
 * parent can reach the Trash with children left behind, unreachable.
 */
async function deleteTrashed(client: Client, userId: string, id: string): Promise<Response> {
  try {
    const { data, error } = await client
      .from('items')
      .select('id, type, deleted_at')
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    const row = data as { type: string; deleted_at: string | null } | null;
    if (!row) return notFound();
    // Restored between the two reads: it is live again, and this is its delete.
    if (row.deleted_at == null) return await del(client, userId, id, row.type);
    if (!getItemTypeConfig(row.type).subtasks) return ok();
    for (const child of await liveChildren(client, userId, id)) {
      await deleteItem(child.id, child.type, undefined, client);
    }
    return ok();
  } catch (err) {
    return dbErrorResponse(err, 'app/items/:id');
  }
}

/**
 * deleteTask's children: the live task-like rows under `id`, in the order the
 * planner loads them (load_planner, fetchItems), so their events land in the
 * order the web's would.
 */
async function liveChildren(client: Client, userId: string, id: string): Promise<{ id: string; type: string }[]> {
  const { data, error } = await client
    .from('items')
    .select('id, type')
    .eq('parent_item_id', id)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .neq('type', 'habit')
    .order('order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as { id: string; type: string }[];
}
