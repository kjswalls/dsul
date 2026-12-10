"use client";

import { usePlannerStore } from "./planner-store";
import { useGoalsEnabled, useOrganizeEnabled } from "./extension-gates";
import { useViewStore, type PlannerShows } from "./view-store";
import {
  isItemActiveOn,
  isOpenLoopOn,
  isSeasonActiveOn,
  type ActivationContext,
} from "./active";
import { addDaysStr, weekStartOf } from "./container-schedule";
import { isRecurring } from "./recurrence";
import type { Goal, Item, Routine, Season } from "./planner-types";

/**
 * Display › On the planner (Kirby, 2026-12-09), as the planner draws it: the
 * stored switches (view-store's `plannerShows`) under the gates every other
 * container surface asks. Seasons need Organize and loaded collections; goals
 * need Organize, Goals and loaded goals. Routines and projects ask no gate:
 * a routine fold and a project tag were on the planner before this.
 */
export function usePlannerShows(): PlannerShows {
  const shows = useViewStore((s) => s.plannerShows);
  const organizeOn = useOrganizeEnabled();
  const goalsOn = useGoalsEnabled();
  const collections = usePlannerStore((s) => s.collectionsAvailable);
  const goalsLoaded = usePlannerStore((s) => s.goalsAvailable);
  return {
    routines: shows.routines,
    projects: shows.projects,
    seasons: shows.seasons && organizeOn && collections,
    goals: shows.goals && organizeOn && goalsOn && goalsLoaded,
  };
}

const NO_ROUTINES: readonly Routine[] = [];

/**
 * The routines that fold on the planner: all of them, or none with Routines
 * switched off, when their members show as plain rows. Pass this, never the
 * store's list, to lib/routine-fold.ts.
 */
export function useFoldingRoutines(): readonly Routine[] {
  const routines = usePlannerStore((s) => s.routines);
  const on = useViewStore((s) => s.plannerShows.routines);
  return on ? routines : NO_ROUTINES;
}

/** The seasons the band shows on a day: those on that day, in store order. */
export function seasonsOn(
  seasons: readonly Season[],
  dateStr: string,
): Season[] {
  return seasons.filter((s) => isSeasonActiveOn(s, dateStr));
}

export interface GoalDue {
  goal: Goal;
  /** Its open items dated in the week, earliest first. */
  due: Item[];
}

/** The first day of the week holding `dateStr` (yyyy-MM-dd), and its last. */
export function weekOf(
  dateStr: string,
  weekStartDay: "sunday" | "monday" | "saturday",
): { from: string; to: string } {
  const from = weekStartOf(dateStr, weekStartDay);
  return { from, to: addDaysStr(from, 6) };
}

/**
 * The active goals with something of theirs due this week: a member,
 * milestone or check-in that is a one-off, still open, live, and dated
 * inside the week. A recurring item is never "due", so it never raises a goal here.
 */
export function goalsDueInWeek(
  goals: readonly Goal[],
  items: readonly Item[],
  week: { from: string; to: string },
  ctx?: ActivationContext,
): GoalDue[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: GoalDue[] = [];
  for (const goal of goals) {
    if (goal.state !== "active") continue;
    const ids = new Set([
      ...goal.memberIds,
      ...goal.milestoneIds,
      ...goal.checkinIds,
    ]);
    const due: Item[] = [];
    for (const id of ids) {
      const item = byId.get(id);
      if (!item || isRecurring(item)) continue;
      const day = (item as { startDate?: string }).startDate?.slice(0, 10);
      if (!day || day < week.from || day > week.to) continue;
      // Asked, never re-derived: still an open loop on its day, and not held
      // by a pause, a season off or a routine off (lib/active.ts).
      if (!isOpenLoopOn(item, day)) continue;
      if (ctx && !isItemActiveOn(item, day, ctx)) continue;
      due.push(item);
    }
    if (due.length === 0) continue;
    due.sort((a, b) =>
      ((a as { startDate?: string }).startDate ?? "").localeCompare(
        (b as { startDate?: string }).startDate ?? "",
      ),
    );
    out.push({ goal, due });
  }
  return out;
}
