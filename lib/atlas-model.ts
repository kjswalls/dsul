import type { Goal, HabitItem, Item, Project, Routine, Season, Task } from './planner-types';
import type { AwayPeriod } from './away';
import {
  containerMemberIds,
  daysBetween,
  deriveContainerSchedule,
  todayInOrder,
  weekStartOf,
  type OccurrenceState,
  type WeekStartDay,
} from './container-schedule';
import {
  inactiveItemIdsOn,
  isOpenLoopOn,
  isSeasonActiveOn,
  routineStandingOn,
  seasonResumeDate,
  formatDay,
} from './active';
import { goalProgress, isGoalActive, lastDoneOn, nextMilestone, sortGoalsForDisplay } from './goals';
import { isCancelled, isDoneOn, occurrenceOn } from './verb-gates';
import { isRecurring } from './recurrence';
import { subtaskTicksPerDay } from './item-registry';
import { accentColorForName, projectColorToken } from './accent-colors';
import { CONTAINER_KINDS, foldContainerName } from './container-registry';
import { toDateOnly } from './overdue';

/**
 * Atlas's cards, derived (components/views/atlas/use-atlas-cards.ts is the
 * only caller in the app). Pure: no React, no store.
 *
 * Built on the iOS-ported modules (active, goals, container-schedule,
 * verb-gates, accent-colors, container-registry) and never edits them (design
 * D9). "Does this want doing" is asked of them, through one helper,
 * {@link memberStateOn}, never re-derived here (rule 17).
 */

export type AtlasKind = 'project' | 'routine' | 'season' | 'goal';

/** A tile's state: done today, still wanted today, or not on today at all. */
export type MemberState = 'lit' | 'open' | 'quiet';

/** At most this many tiles on a card; the rest are a "+n" chip. */
export const ATLAS_TILE_CAP = 30;

/** A known touch older than this many days reads as resting. */
export const ATLAS_RESTING_DAYS = 14;

/**
 * THE question every tile, count, "All done" and next step asks (rule 17).
 *
 * - `lit`: done today (`isDoneOn`: a one-off's done status, a recurring item's
 *   date, a counted habit's target reached);
 * - `open`: an open loop today (`isOpenLoopOn`), not held off
 *   (`inactiveItemIdsOn`), and on today at all (a recurring item whose rule
 *   skips today is `absent` by `occurrenceOn`);
 * - `quiet`: everything else, such as an off-day habit, a habit skipped today,
 *   or a paused or season-suppressed member.
 *
 * `null` for a cancelled item: neither done nor open, so it gets no tile (as in
 * `goalProgress`).
 */
export function memberStateOn(
  item: Item,
  todayStr: string,
  inactive: ReadonlySet<string>,
  tz: string,
  /** `occurrenceOn(item, todayStr, todayStr, tz)`, when the caller already has it. */
  occurrence: OccurrenceState | 'absent' | undefined = occurrenceOn(item, todayStr, todayStr, tz),
): MemberState | null {
  if (!isRecurring(item) && isCancelled(item)) return null;
  if (isDoneOn(item, todayStr)) return 'lit';
  if (!isOpenLoopOn(item, todayStr)) return 'quiet';
  if (inactive.has(item.id)) return 'quiet';
  if (occurrence === 'absent') return 'quiet';
  return 'open';
}

export interface AtlasMember {
  item: Item;
  state: MemberState;
  /**
   * What today means for this row's verbs (useVerbs' `todayState`): a
   * recurring item's recorded state or 'absent'; undefined for a one-off.
   * Derived once here, so no card or row derives its own.
   */
  todayState: OccurrenceState | 'absent' | undefined;
}

/** What the footer can honestly say about the last time anything happened. */
export type AtlasTouch =
  /** No known touch: neutral, never resting (rule 13). */
  | { kind: 'unknown' }
  | { kind: 'touched'; on: string; days: number }
  | { kind: 'resting'; since: string }
  | { kind: 'paused'; until?: string }
  /**
   * Finished as a container: a goal achieved or set aside, or an auto season
   * past its last day. Drawn resting (hollow), never "All done".
   */
  | { kind: 'ended'; reason: 'achieved' | 'setAside' | 'seasonOver'; on?: string };

export interface AtlasMilestone {
  id: string;
  title: string;
  done: boolean;
  /** Target day, yyyy-MM-dd, when it has one. */
  day?: string;
  next: boolean;
}

export interface AtlasCard {
  /** `${kind}:${id}`: the card's identity everywhere (places, expanded, tests). */
  key: string;
  kind: AtlasKind;
  id: string;
  name: string;
  /** The kind's user-facing noun (CONTAINER_KINDS[kind].label). */
  kindLabel: string;
  color: string;
  /** Every non-cancelled, non-subtask member, in the container's own order. */
  members: AtlasMember[];
  /** Tile states, capped at ATLAS_TILE_CAP: open first, then lit, then quiet. */
  tiles: MemberState[];
  /** Tiles past the cap. */
  moreTiles: number;
  /** Lit members (goal: milestones achieved). */
  lit: number;
  /** Lit plus open (goal: milestones defined). Quiet ones are not counted. */
  total: number;
  /** The one row the card offers. */
  next: AtlasMember | null;
  /** Every open member, next first: the expanded card's rows. */
  openRows: AtlasMember[];
  /**
   * Nothing open on a live container that has members: the dashed edge and
   * "All done. What's next?". Never on an empty, paused or ended one (rule 13:
   * "All done" is a claim about finished work; the footer carries the rest).
   */
  allDone: boolean;
  /**
   * Whether "Put next step on Today" may be offered for `next` (rule 4): never
   * a milestone (its start date is its target date), never a recurring item
   * (the verb moves the series start). The verb's own `eligible` is still
   * asked before it runs.
   */
  nextOffersToday: boolean;
  touch: AtlasTouch;
  /** Known old touch, paused/off, or ended: the hollow square. */
  resting: boolean;
  usualTime?: string;
  /** Goal: its target day. */
  targetOn?: string;
  /** Goal: its milestone track (information only). */
  milestones?: AtlasMilestone[];
  /** Goal: how many non-milestone items feed it. */
  feeds?: number;
  /** Season: the routines it holds (seeding puts them beside it). */
  routineIds?: readonly string[];
  /** Season: the routines it turns on, by name and colour, in its own order (card S3). */
  routines?: readonly AtlasCardRoutine[];
  /** Season: its first and last day, yyyy-MM-dd, when it has them (card S3's months strip). */
  startsOn?: string;
  endsOn?: string;
  /** Season: on today (an auto season inside its dates, or one switched on). */
  seasonOn?: boolean;
  /** Season: the items it holds directly, not through a routine. */
  ownItems?: number;
  /**
   * Routine: this week's days (the user's Week starts on), each with how many
   * member occurrences the day holds and how many were done (card R3). A
   * skipped occurrence counts in neither.
   */
  week?: readonly AtlasWeekDay[];
  /**
   * The subtasks of members that have any, keyed by the parent's id, in
   * `order`. Never tiles and never on the card: the focus sheet draws them
   * under their parent's row (design 1.2). Absent when no member has one.
   */
  subtasks?: Readonly<Record<string, readonly AtlasMember[]>>;
}

export interface AtlasCardRoutine {
  id: string;
  name: string;
  color: string;
}

export interface AtlasWeekDay {
  /** yyyy-MM-dd. */
  day: string;
  done: number;
  total: number;
}

export interface AtlasModelInput {
  items: readonly Item[];
  tasks: readonly Task[];
  habits: readonly HabitItem[];
  projects: readonly Project[];
  routines: readonly Routine[];
  seasons: readonly Season[];
  /** Already gated by the Goals extension (useGoalsForDisplay). */
  goals: readonly Goal[];
  away?: readonly AwayPeriod[];
  tz: string;
  todayStr: string;
  /** Routines and seasons loaded (migration 040+). */
  collectionsAvailable: boolean;
  /** Goals loaded. */
  goalsAvailable: boolean;
  /** milestoneItemIds(goals). */
  milestoneIds: ReadonlySet<string>;
  /** The Week starts on setting, for a routine card's week (defaults to Sunday). */
  weekStartDay?: WeekStartDay;
}

const STATE_RANK: Record<MemberState, number> = { open: 0, lit: 1, quiet: 2 };

/** yyyy-MM-dd of a stamp, or undefined. */
function dayOf(stamp: string | undefined): string | undefined {
  if (!stamp) return undefined;
  const day = toDateOnly(stamp);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
}

function startDayOf(item: Item): string | undefined {
  return 'startDate' in item && item.startDate ? toDateOnly(item.startDate) : undefined;
}

function orderOf(item: Item): number {
  return (item as { order?: number }).order ?? 0;
}

/** Project and season: dated first (startDate ascending), then `order`. */
function byDatedThenOrder(a: AtlasMember, b: AtlasMember): number {
  const da = startDayOf(a.item);
  const db = startDayOf(b.item);
  if (da && db && da !== db) return da < db ? -1 : 1;
  if (da && !db) return -1;
  if (db && !da) return 1;
  return orderOf(a.item) - orderOf(b.item);
}

function latest(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/**
 * The footer's touch. Store-only in PR1: max `lastDoneOn` over members, a
 * season's `updatedAt`, a goal's `achievedAt`. Unknown stays neutral.
 */
function touchOf(
  lastTouch: string | undefined,
  todayStr: string,
  paused: { until?: string } | null,
): AtlasTouch {
  if (paused) return { kind: 'paused', until: paused.until };
  if (!lastTouch) return { kind: 'unknown' };
  const days = Math.max(0, daysBetween(lastTouch, todayStr));
  if (days > ATLAS_RESTING_DAYS) return { kind: 'resting', since: lastTouch };
  return { kind: 'touched', on: lastTouch, days };
}

export function buildAtlasCards(input: AtlasModelInput): AtlasCard[] {
  const { items, todayStr, tz } = input;
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const routines = input.collectionsAvailable ? input.routines : [];
  const seasons = input.collectionsAvailable ? input.seasons : [];
  const goals = input.goalsAvailable ? input.goals : [];
  const inactive = inactiveItemIdsOn(items, todayStr, {
    userTimezone: tz,
    routines,
    seasons,
    away: input.away,
  });

  /** One member, or null for a cancelled item (no tile, no row). */
  const memberOf = (item: Item): AtlasMember | null => {
    const todayState = occurrenceOn(item, todayStr, todayStr, tz);
    const state = memberStateOn(item, todayStr, inactive, tz, todayState);
    return state ? { item, state, todayState } : null;
  };

  /** Resolve join ids through the live map (rule 11), skip subtasks and cancelled. */
  const membersOf = (ids: readonly string[]): AtlasMember[] => {
    const seen = new Set<string>();
    const out: AtlasMember[] = [];
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const item = itemsById.get(id);
      if (!item) continue;
      if ((item as { parentItemId?: string }).parentItemId) continue;
      const m = memberOf(item);
      if (m) out.push(m);
    }
    return out;
  };

  // Subtasks by parent, built once; members are resolved lazily per card.
  const byIdForSteps = new Map(items.map((i) => [i.id, i] as const));
  const childrenOf = new Map<string, Item[]>();
  for (const item of items) {
    const parent = (item as { parentItemId?: string }).parentItemId;
    if (!parent || item.type === 'habit') continue;
    // A habit's steps tick per day (lib/item-registry.ts `subtasksPerDay`) and
    // only in its item panel: a card's subtask rows tick once, by status.
    if (subtaskTicksPerDay(byIdForSteps.get(parent))) continue;
    const list = childrenOf.get(parent);
    if (list) list.push(item);
    else childrenOf.set(parent, [item]);
  }
  const subtaskMembers = new Map<string, AtlasMember[]>();
  const subtasksFor = (members: readonly AtlasMember[]): AtlasCard['subtasks'] => {
    let out: Record<string, AtlasMember[]> | undefined;
    for (const m of members) {
      const kids = childrenOf.get(m.item.id);
      if (!kids) continue;
      let list = subtaskMembers.get(m.item.id);
      if (!list) {
        list = [...kids]
          .sort((a, b) => orderOf(a) - orderOf(b))
          .map(memberOf)
          .filter((x): x is AtlasMember => !!x);
        subtaskMembers.set(m.item.id, list);
      }
      if (list.length === 0) continue;
      (out ??= {})[m.item.id] = list;
    }
    return out;
  };

  const strip = (members: AtlasMember[]) => {
    const ordered = [...members].sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state]);
    const states = ordered.map((m) => m.state);
    return {
      tiles: states.slice(0, ATLAS_TILE_CAP),
      moreTiles: Math.max(0, states.length - ATLAS_TILE_CAP),
      lit: states.filter((s) => s === 'lit').length,
      total: states.filter((s) => s !== 'quiet').length,
    };
  };

  const lastDone = (members: AtlasMember[]) =>
    members.reduce<string | undefined>((max, m) => latest(max, lastDoneOn(m.item)), undefined);

  const cards: AtlasCard[] = [];
  const base = (kind: AtlasKind, id: string, name: string, color: string) => ({
    key: `${kind}:${id}`,
    kind,
    id,
    name,
    kindLabel: CONTAINER_KINDS[kind].label,
    color,
  });

  const finish = (
    head: ReturnType<typeof base>,
    members: AtlasMember[],
    next: AtlasMember | null,
    openRows: AtlasMember[],
    touch: AtlasTouch,
    extra: Partial<AtlasCard> = {},
  ): AtlasCard => {
    const nextOffersToday =
      !!next && !input.milestoneIds.has(next.item.id) && !isRecurring(next.item);
    const subtasks = subtasksFor(members);
    return {
      ...head,
      members,
      ...strip(members),
      next,
      openRows: next ? [next, ...openRows.filter((m) => m !== next)] : openRows,
      allDone: !next && members.length > 0 && touch.kind !== 'paused' && touch.kind !== 'ended',
      nextOffersToday,
      touch,
      resting: touch.kind === 'resting' || touch.kind === 'paused' || touch.kind === 'ended',
      ...(subtasks ? { subtasks } : {}),
      ...extra,
    };
  };

  /*
   * Goals first: they head the left column of the seeded map. Live goals
   * before achieved or set-aside ones (sortGoalsForDisplay, as every goal
   * list), and an ended goal offers no next step.
   */
  for (const goal of sortGoalsForDisplay(goals)) {
    const live = isGoalActive(goal);
    const ids = containerMemberIds({ kind: 'goal', goal }, items, routines);
    const members = membersOf(ids);
    const feeders = members.filter((m) => !goal.milestoneIds.includes(m.item.id));
    const open = live ? feeders.filter((m) => m.state === 'open').sort(byDatedThenOrder) : [];
    const progress = goalProgress(goal, itemsById);
    const nextMs = nextMilestone(goal, itemsById);
    const milestones: AtlasMilestone[] = [];
    for (const id of goal.milestoneIds) {
      const item = itemsById.get(id);
      if (!item || (!isRecurring(item) && isCancelled(item))) continue;
      milestones.push({
        id,
        title: item.title,
        done: isDoneOn(item, todayStr),
        day: startDayOf(item),
        next: nextMs?.id === id,
      });
    }
    const head = base('goal', goal.id, goal.name, goal.color ?? accentColorForName(goal.name));
    const card = finish(
      head,
      members,
      open[0] ?? null,
      open,
      live
        ? touchOf(latest(lastDone(members), dayOf(goal.achievedAt)), todayStr, null)
        : goal.state === 'achieved'
          ? { kind: 'ended', reason: 'achieved', on: dayOf(goal.achievedAt) }
          : { kind: 'ended', reason: 'setAside' },
      {
        targetOn: goal.targetOn ? toDateOnly(goal.targetOn) : undefined,
        milestones,
        feeds: feeders.length,
      },
    );
    // A goal counts milestones, not tiles (goalProgress).
    card.lit = progress.achieved;
    // An open milestone means the goal isn't done, even with no open feeder step.
    if (milestones.some((m) => !m.done)) card.allDone = false;
    card.total = progress.total;
    cards.push(card);
  }

  // Project membership by folded name, built once: asking containerMemberIds
  // per project would fold every item's name once per project. Same fold, same
  // answer (container-registry's foldContainerName).
  const byProject = new Map<string, string[]>();
  for (const item of items) {
    const name = (item as { project?: string }).project;
    if (!name) continue;
    const key = foldContainerName('project', name);
    const list = byProject.get(key);
    if (list) list.push(item.id);
    else byProject.set(key, [item.id]);
  }

  for (const project of input.projects) {
    const members = membersOf(byProject.get(foldContainerName('project', project.name)) ?? []);
    const open = members.filter((m) => m.state === 'open').sort(byDatedThenOrder);
    const head = base('project', project.id, project.name, projectColorToken(project.name, input.projects));
    cards.push(finish(head, members, open[0] ?? null, open, touchOf(lastDone(members), todayStr, null)));
  }

  if (input.collectionsAvailable) {
    const source = {
      items,
      tasks: input.tasks,
      habits: input.habits,
      routines,
      seasons,
      away: input.away,
      timezone: tz,
    };
    for (const routine of routines) {
      const members = membersOf(routine.itemIds);
      // One schedule per routine for [today, 1 day]: its run order decides next.
      const schedule = deriveContainerSchedule({
        memberIds: routine.itemIds,
        source,
        from: todayStr,
        days: 1,
        todayStr,
      });
      const run = todayInOrder(schedule, routine.itemIds, todayStr);
      const byId = new Map(members.map((m) => [m.item.id, m]));
      const nextMember = run.nextId ? byId.get(run.nextId) : undefined;
      const runOpen = run.rows
        .map((r) => byId.get(r.itemId))
        .filter((m): m is AtlasMember => !!m && m.state === 'open');
      // The day's run order first; then any open member today's schedule
      // doesn't draw (an undated one-off, one dated another day), in the
      // routine's own order, so an open tile never sits beside "All done".
      const inRun = new Set(runOpen);
      const open = [...runOpen, ...members.filter((m) => m.state === 'open' && !inRun.has(m))];
      const next = nextMember && nextMember.state === 'open' ? nextMember : (open[0] ?? null);
      const standing = routineStandingOn(routine, seasons, todayStr, tz);
      const paused = standing.effectiveOn
        ? null
        : {
            until:
              (!standing.localOn ? routine.pausedUntil : undefined) ??
              (standing.soonestBlocker ? seasonResumeDate(standing.soonestBlocker, todayStr) : undefined),
          };
      const head = base('routine', routine.id, routine.name, routine.color ?? accentColorForName(routine.name));
      // This week, as the grid draws it: a day's occurrences, and the done ones.
      const weekSchedule = deriveContainerSchedule({
        memberIds: routine.itemIds,
        source,
        from: weekStartOf(todayStr, input.weekStartDay ?? 'sunday'),
        days: 7,
        todayStr,
      });
      const week: AtlasWeekDay[] = weekSchedule.days.map((d) => {
        let done = 0;
        let total = 0;
        for (const o of d.occurrences) {
          if (o.state === 'skipped') continue;
          total += 1;
          if (o.state === 'done') done += 1;
        }
        return { day: d.date, done, total };
      });
      cards.push(
        finish(head, members, next, open, touchOf(lastDone(members), todayStr, paused), {
          usualTime: routine.usualTime,
          week,
        }),
      );
    }

    const routineById = new Map(routines.map((r) => [r.id, r] as const));
    for (const season of seasons) {
      const ids = containerMemberIds({ kind: 'season', season }, items, routines);
      const members = membersOf(ids);
      const open = members.filter((m) => m.state === 'open').sort(byDatedThenOrder);
      const active = isSeasonActiveOn(season, todayStr);
      const endsOn = season.endsOn ? toDateOnly(season.endsOn) : undefined;
      const over = !active && season.state === 'auto' && !!endsOn && endsOn < toDateOnly(todayStr);
      const paused = active || over ? null : { until: seasonResumeDate(season, todayStr) };
      const head = base('season', season.id, season.name, season.color ?? accentColorForName(season.name));
      cards.push(
        finish(
          head,
          members,
          over ? null : (open[0] ?? null),
          over ? [] : open,
          over
            ? { kind: 'ended', reason: 'seasonOver', on: endsOn }
            : touchOf(latest(lastDone(members), dayOf(season.updatedAt)), todayStr, paused),
          {
            routineIds: season.routineIds,
            routines: season.routineIds
              .map((rid) => routineById.get(rid))
              .filter((r): r is Routine => !!r)
              .map((r) => ({ id: r.id, name: r.name, color: r.color ?? accentColorForName(r.name) })),
            startsOn: season.startsOn ? toDateOnly(season.startsOn) : undefined,
            endsOn,
            seasonOn: active,
            ownItems: membersOf(season.itemIds).length,
          },
        ),
      );
    }
  }

  return cards;
}

/** The footer line, from the touch (lib/atlas-copy.ts words it). */
export function touchDay(touch: AtlasTouch): string | undefined {
  if (touch.kind === 'resting') return formatDay(touch.since);
  if (touch.kind === 'paused' && touch.until) return formatDay(touch.until);
  if (touch.kind === 'ended' && touch.on) return formatDay(touch.on);
  return undefined;
}

/**
 * Whether a rebuilt card says exactly what the previous one did: the same
 * item objects in the same states, and the same head, counts and touch. The
 * hook hands back the previous object when it does, so `memo(AtlasCard)` skips
 * every card a change didn't touch.
 */
export function sameAtlasCard(a: AtlasCard, b: AtlasCard): boolean {
  if (a === b) return true;
  if (
    a.key !== b.key ||
    a.name !== b.name ||
    a.kindLabel !== b.kindLabel ||
    a.color !== b.color ||
    a.lit !== b.lit ||
    a.total !== b.total ||
    a.moreTiles !== b.moreTiles ||
    a.allDone !== b.allDone ||
    a.resting !== b.resting ||
    a.nextOffersToday !== b.nextOffersToday ||
    a.usualTime !== b.usualTime ||
    a.targetOn !== b.targetOn ||
    a.feeds !== b.feeds ||
    a.next?.item !== b.next?.item ||
    a.members.length !== b.members.length ||
    a.openRows.length !== b.openRows.length ||
    JSON.stringify(a.touch) !== JSON.stringify(b.touch) ||
    JSON.stringify(a.milestones) !== JSON.stringify(b.milestones) ||
    a.routineIds !== b.routineIds ||
    a.startsOn !== b.startsOn ||
    a.endsOn !== b.endsOn ||
    a.seasonOn !== b.seasonOn ||
    a.ownItems !== b.ownItems ||
    JSON.stringify(a.routines) !== JSON.stringify(b.routines) ||
    JSON.stringify(a.week) !== JSON.stringify(b.week)
  )
    return false;
  for (let i = 0; i < a.members.length; i += 1) {
    const x = a.members[i];
    const y = b.members[i];
    if (x.item !== y.item || x.state !== y.state || x.todayState !== y.todayState) return false;
  }
  for (let i = 0; i < a.openRows.length; i += 1) {
    if (a.openRows[i].item !== b.openRows[i].item) return false;
  }
  return sameSubtasks(a.subtasks, b.subtasks);
}

function sameSubtasks(a: AtlasCard['subtasks'], b: AtlasCard['subtasks']): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) {
    const x = a[k];
    const y = b[k];
    if (!y || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i += 1) {
      if (x[i].item !== y[i].item || x[i].state !== y[i].state || x[i].todayState !== y[i].todayState) return false;
    }
  }
  return true;
}

/**
 * A function that hands back, for each freshly built card, the object it
 * handed back last time when {@link sameAtlasCard} says nothing changed. One
 * per mounted Atlas (use-atlas-cards.ts keeps it in state).
 */
export function createAtlasCardSharer(): (built: AtlasCard[]) => AtlasCard[] {
  let last = new Map<string, AtlasCard>();
  return (built) => {
    const out = built.map((c) => {
      const old = last.get(c.key);
      return old && sameAtlasCard(old, c) ? old : c;
    });
    last = new Map(out.map((c) => [c.key, c]));
    return out;
  };
}

/** The focus sheet's groups (design 1.2): Next up, Later, Done, and a goal's milestones. */
export interface AtlasSheetSections {
  /** The card's next step, the same one the card offers. */
  next: AtlasMember | null;
  /**
   * Every other open member in the card's order, then the quiet ones (not on
   * today), then any member the card offers no step from (an ended goal's).
   */
  later: AtlasMember[];
  /** Members done today (lit). */
  done: AtlasMember[];
  /** Goal only: its milestones, in the goal's order, as rows. */
  milestones: AtlasMember[];
}

/**
 * Splits a card's members into the sheet's groups. Pure, over the card the
 * hook already built: nothing here re-asks "does this want doing" (rule 17).
 * A goal's milestones get their own group, never Next up or Later, since a
 * milestone is never offered as the next step (rule 4).
 */
export function atlasSheetSections(card: AtlasCard): AtlasSheetSections {
  const milestoneIds = new Set((card.milestones ?? []).map((m) => m.id));
  const isMs = (m: AtlasMember) => card.kind === 'goal' && milestoneIds.has(m.item.id);
  const next = card.next;
  const later: AtlasMember[] = [];
  const seen = new Set<string>(next ? [next.item.id] : []);
  for (const m of card.openRows) {
    if (seen.has(m.item.id) || isMs(m)) continue;
    seen.add(m.item.id);
    later.push(m);
  }
  for (const m of card.members) {
    if (m.state !== 'quiet' || seen.has(m.item.id) || isMs(m)) continue;
    seen.add(m.item.id);
    later.push(m);
  }
  const done = card.members.filter((m) => m.state === 'lit' && !isMs(m));
  // Whatever is left: an ended goal's or a paused container's open members,
  // which offer no next step and so are in no openRows. The sheet promises
  // every member, so they wait in Later.
  for (const m of card.members) {
    if (m.state === 'lit' || seen.has(m.item.id) || isMs(m)) continue;
    seen.add(m.item.id);
    later.push(m);
  }
  const byId = new Map(card.members.map((m) => [m.item.id, m]));
  const milestones =
    card.kind === 'goal'
      ? (card.milestones ?? []).flatMap((ms) => {
          const m = byId.get(ms.id);
          return m ? [m] : [];
        })
      : [];
  return { next, later, done, milestones };
}
