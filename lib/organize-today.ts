import type { Goal, HabitItem, Item, Project, Routine, Season, Task } from './planner-types';
import type { DayItems } from './day-items';
import { flattenDayRows } from './day-items';
import { formatDay, isOpenLoopOn, isSeasonActiveOn, routineStandingOn } from './active';
import { isGoalActive, goalProgress, nextMilestone } from './goals';
import { isSkippedOnDate } from './recurrence';
import { foldContainerName, CONTAINER_KINDS } from './container-registry';
import { accentColorForName, projectColorToken } from './accent-colors';
import { blockWhen, minutesOfClock } from './project-block';
import { durationLabel } from './item-edit';
import { formatCueTime } from './reminders/copy';
import { toDateOnly } from './overdue';
import type { TimeFormat } from './time-text';

/**
 * organize-today.ts: the phone's Organize page, G2 "Today first" (Kirby's
 * pick, 2026-12-15; handoffs/organize-g2.md). Every live container sorted
 * into two groups: what is MOVING TODAY (something of it is on today's day
 * list and still wants doing) and EVERYTHING ELSE, each row with a second line
 * and an optional trail. Pure: no React, no store, so the words live here once
 * and the iPhone's port (DsulCore) can cite it.
 *
 * Nothing here re-derives "does this want doing". The day list is the grid's
 * own (deriveDayItems, the caller passes today's), and each row asks
 * `isOpenLoopOn`. A paused routine and an off season are not listed at all:
 * they live on the Paused page (lib/paused-shelf.ts), which is one ⋯ away.
 */

export type OrganizeKind = 'routine' | 'goal' | 'project' | 'season';

/** The kinds in the order Everything else lists them, and the kind track shows them. */
export const ORGANIZE_KIND_ORDER: readonly OrganizeKind[] = ['routine', 'goal', 'project', 'season'];

export interface OrganizeEntry {
  kind: OrganizeKind;
  id: string;
  name: string;
  /** The second line, or undefined for a row of one line. */
  sub?: string;
  /** The right-hand value ("2 of 4", "3 today"), when it has one. */
  trail?: string;
  /** The container's accent: its stored colour, else the one its name hashes to. */
  color: string;
  /** The stored glyph (a project's `emoji`, the others' `icon`), for CategoryIcon. */
  glyph?: string;
  /** Minutes after midnight the row is ordered by in Moving today; undefined is untimed. */
  at?: number;
}

export interface OrganizeToday {
  moving: OrganizeEntry[];
  rest: OrganizeEntry[];
}

export interface OrganizeTodayInput {
  /** TODAY's day list (never the browsed day), as deriveDayItems answers it. */
  day: Pick<DayItems, 'tasksByBucket' | 'habitsByBucket' | 'recurringProjects'>;
  items: readonly Item[];
  /** Empty when the kind is gated off or not loaded: a kind with none is not listed. */
  routines: readonly Routine[];
  seasons: readonly Season[];
  goals: readonly Goal[];
  projects: readonly Project[];
  /** Items held off today (inactiveItemIdsOn), left out of a project's open count. */
  inactive?: ReadonlySet<string>;
  todayStr: string;
  tz: string;
  timeFormat: TimeFormat;
}

/* ── words ────────────────────────────────────────────────────────────── */

export const ORGANIZE_TODAY_COPY = {
  title: 'Organize',
  moving: 'Moving today',
  rest: 'Everything else',
  empty: 'Nothing to organize yet.',
  newAction: 'New…',
  newTitle: 'New',
  paused: 'Paused',
  doneToday: 'Done today',
  nothingOpen: 'Nothing open',
  nothingInIt: 'Nothing in it yet',
  seasonOn: 'On',
  kindTrack: 'Show',
  all: 'All',
} as const;

/** What each kind is for, one line under its name on the New page. */
export const NEW_KIND_LINES: Readonly<Record<OrganizeKind, string>> = {
  routine: 'Things you do regularly, in order',
  goal: 'Why a stretch of work matters',
  project: 'Somewhere to file tasks',
  season: 'A stretch of life that switches routines on',
};

const SEP = ' · ';

const of = (done: number, total: number) => `${done} of ${total}`;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Next: Pimsleur · 30 min". */
export function routineNextLine(title: string, duration: number | undefined): string {
  return `Next: ${title}${duration ? `${SEP}${durationLabel(duration)}` : ''}`;
}

/** "7:00 am · 4 habits", "3 items": a routine with nothing due today. */
export function routineRestLine(usual: string | undefined, members: readonly Item[]): string {
  if (members.length === 0) return usual ? `${usual}${SEP}${ORGANIZE_TODAY_COPY.nothingInIt}` : ORGANIZE_TODAY_COPY.nothingInIt;
  const allHabits = members.every((i) => i.type === 'habit');
  const count = allHabits ? plural(members.length, 'habit', 'habits') : plural(members.length, 'item', 'items');
  return usual ? `${usual}${SEP}${count}` : count;
}

/** "3 open", or "Nothing open". */
export function projectRestLine(open: number): string {
  return open === 0 ? ORGANIZE_TODAY_COPY.nothingOpen : `${open} open`;
}

/** "Apr 14 · Next: 10K on Dec 25", whichever halves exist. */
export function goalRestLine(targetOn: string | undefined, next: Item | null): string | undefined {
  const parts: string[] = [];
  if (targetOn) parts.push(formatDay(targetOn));
  if (next) {
    const day = startDay(next);
    parts.push(`${parts.length ? 'next' : 'Next'}: ${next.title}${day ? ` on ${formatDay(day)}` : ''}`);
  }
  return parts.length ? parts.join(SEP) : undefined;
}

/** "On until Mar 20", "On", or "Starts Jan 5" for one still ahead. */
export function seasonLine(season: Season, todayStr: string): string {
  const today = toDateOnly(todayStr);
  if (season.state === 'auto' && season.startsOn && today < toDateOnly(season.startsOn)) {
    return `Starts ${formatDay(season.startsOn)}`;
  }
  if (season.state === 'auto' && season.endsOn) return `On until ${formatDay(season.endsOn)}`;
  return ORGANIZE_TODAY_COPY.seasonOn;
}

/* ── the derivation ───────────────────────────────────────────────────── */

type DayRow = Task | HabitItem;

function startDay(item: Item): string | undefined {
  return 'startDate' in item && item.startDate ? toDateOnly(item.startDate) : undefined;
}

function isSubtask(item: Item): boolean {
  return !!(item as { parentItemId?: string }).parentItemId;
}

function timeOf(item: { startTime?: string }): number | undefined {
  return item.startTime ? minutesOfClock(item.startTime) : undefined;
}

/** A row's title with its time: "Wrap the presents · 2:00 pm". */
function titleWithTime(item: DayRow, timeFormat: TimeFormat): string {
  return item.startTime ? `${item.title}${SEP}${formatCueTime(item.startTime, timeFormat)}` : item.title;
}

/** Timed first by time, then untimed in their list order (the sort is stable). */
function byTime(a: DayRow, b: DayRow): number {
  const ta = timeOf(a);
  const tb = timeOf(b);
  if (ta != null && tb != null) return ta - tb;
  if (ta != null) return -1;
  if (tb != null) return 1;
  return 0;
}

const KIND_RANK: Record<OrganizeKind, number> = { routine: 0, goal: 1, project: 2, season: 3 };

const byName = (a: OrganizeEntry, b: OrganizeEntry) => a.name.localeCompare(b.name);

/** Moving today: by time of day, untimed last, then by name. */
function movingOrder(a: OrganizeEntry, b: OrganizeEntry): number {
  if (a.at != null && b.at != null && a.at !== b.at) return a.at - b.at;
  if (a.at != null && b.at == null) return -1;
  if (a.at == null && b.at != null) return 1;
  return byName(a, b);
}

/** Everything else: routines, goals, projects, seasons, each by name. */
function restOrder(a: OrganizeEntry, b: OrganizeEntry): number {
  return KIND_RANK[a.kind] - KIND_RANK[b.kind] || byName(a, b);
}

export function organizeToday(input: OrganizeTodayInput): OrganizeToday {
  const { todayStr, tz, timeFormat } = input;
  const today = toDateOnly(todayStr);
  const itemsById = new Map(input.items.map((i) => [i.id, i] as const));
  // Today's rows, as Today draws them, with a skip set aside: a skip is a
  // decision, not work, so it is neither due nor done.
  const rows: DayRow[] = flattenDayRows({
    tasksByBucket: input.day.tasksByBucket,
    habitsByBucket: input.day.habitsByBucket,
    recurringProjects: [],
    totalCount: 0,
  })
    .map((r) => r.item)
    .filter((item) => !isSkippedOnDate(item, today));
  const rowById = new Map(rows.map((r) => [r.id, r] as const));
  const openToday = (item: DayRow) => isOpenLoopOn(item as Item, today);

  const moving: OrganizeEntry[] = [];
  const rest: OrganizeEntry[] = [];
  const usual = (time: string | undefined) => (time ? formatCueTime(time, timeFormat) : undefined);

  /* Routines: listed only while they stand on today (a paused one, or one an
     off season holds, is on the Paused page). */
  for (const routine of input.routines) {
    if (!routineStandingOn(routine, input.seasons, today, tz).effectiveOn) continue;
    const members = routine.itemIds
      .map((id) => itemsById.get(id))
      .filter((i): i is Item => !!i && !isSubtask(i) && i.status !== 'cancelled');
    // Due today, in the routine's own order.
    const due = routine.itemIds.map((id) => rowById.get(id)).filter((r): r is DayRow => !!r);
    const head = {
      kind: 'routine' as const,
      id: routine.id,
      name: routine.name,
      color: routine.color ?? accentColorForName(routine.name),
      glyph: routine.icon,
    };
    const next = due.find(openToday);
    if (next) {
      const done = due.filter((r) => !openToday(r)).length;
      moving.push({
        ...head,
        sub: routineNextLine(next.title, next.duration),
        trail: of(done, due.length),
        at: routine.usualTime ? minutesOfClock(routine.usualTime) : timeOf(next),
      });
    } else if (due.length > 0) {
      rest.push({ ...head, sub: ORGANIZE_TODAY_COPY.doneToday });
    } else {
      rest.push({ ...head, sub: routineRestLine(usual(routine.usualTime), members) });
    }
  }

  /* Goals: live ones only. Moving when a milestone or check-in is on today's
     list and still wants doing. */
  for (const goal of input.goals) {
    if (!isGoalActive(goal)) continue;
    const progress = goalProgress(goal, itemsById);
    const head = {
      kind: 'goal' as const,
      id: goal.id,
      name: goal.name,
      color: goal.color ?? accentColorForName(goal.name),
      glyph: goal.icon,
      trail: progress.total > 0 ? of(progress.achieved, progress.total) : undefined,
    };
    const marks = new Set([...goal.milestoneIds, ...goal.checkinIds]);
    const onList = rows.filter((r) => marks.has(r.id) && openToday(r)).sort(byTime);
    const first = onList[0];
    if (first) {
      moving.push({ ...head, sub: titleWithTime(first, timeFormat), at: timeOf(first) });
    } else {
      const target = goal.targetOn ? toDateOnly(goal.targetOn) : undefined;
      rest.push({ ...head, sub: goalRestLine(target, nextMilestone(goal, itemsById)) });
    }
  }

  /* Projects: moving when an open member is on today's list, or its block
     lands today. Members by folded name, built once. */
  const projectKey = (name: string) => foldContainerName('project', name);
  const openOneOffs = new Map<string, number>();
  for (const item of input.items) {
    const name = (item as { project?: string }).project;
    if (!name || isSubtask(item)) continue;
    // A recurring item is open on a DAY, never in the abstract, so "3 open"
    // counts the one-offs still pending, less any held off today.
    if ('repeatFrequency' in item && item.repeatFrequency && item.repeatFrequency !== 'none') continue;
    if (item.type === 'habit' || input.inactive?.has(item.id) || !isOpenLoopOn(item, today)) continue;
    const key = projectKey(name);
    openOneOffs.set(key, (openOneOffs.get(key) ?? 0) + 1);
  }
  const openRowsByProject = new Map<string, DayRow[]>();
  for (const row of rows) {
    const name = (row as { project?: string }).project;
    if (!name || !openToday(row)) continue;
    const key = projectKey(name);
    const list = openRowsByProject.get(key);
    if (list) list.push(row);
    else openRowsByProject.set(key, [row]);
  }
  const blockIds = new Set(input.day.recurringProjects.map((p) => p.id));
  for (const project of input.projects) {
    const key = projectKey(project.name);
    const head = {
      kind: 'project' as const,
      id: project.id,
      name: project.name,
      color: projectColorToken(project.name, input.projects),
      glyph: project.emoji,
    };
    const open = [...(openRowsByProject.get(key) ?? [])].sort(byTime);
    const first = open[0];
    if (first) {
      moving.push({
        ...head,
        sub: titleWithTime(first, timeFormat),
        trail: open.length > 1 ? `${open.length} today` : undefined,
        at: timeOf(first) ?? (blockIds.has(project.id) ? timeOf(project) : undefined),
      });
    } else if (blockIds.has(project.id)) {
      moving.push({ ...head, sub: `Block ${blockWhen(project)}`, at: timeOf(project) });
    } else {
      rest.push({ ...head, sub: projectRestLine(openOneOffs.get(key) ?? 0) });
    }
  }

  /* Seasons: never moving. An off season (switched off, or an auto one past
     its last day) is on the Paused page or over; one still ahead says when. */
  for (const season of input.seasons) {
    if (season.state === 'paused') continue;
    const ahead = season.state === 'auto' && !!season.startsOn && today < toDateOnly(season.startsOn);
    if (!ahead && !isSeasonActiveOn(season, today)) continue;
    rest.push({
      kind: 'season',
      id: season.id,
      name: season.name,
      color: season.color ?? accentColorForName(season.name),
      glyph: season.icon,
      sub: seasonLine(season, today),
    });
  }

  return { moving: moving.sort(movingOrder), rest: rest.sort(restOrder) };
}

/** The kind's user-facing noun, plural, for the kind track ("Routines"). */
export function kindLabelPlural(kind: OrganizeKind): string {
  return CONTAINER_KINDS[kind].labelPlural;
}
