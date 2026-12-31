/**
 * away-keep.ts: vacation mode's "Doesn't pause" list. What it offers, grouped
 * under the routines and projects that hold it, and what a tick writes.
 *
 * A ticked routine is stored as itself; a ticked project is only its habits,
 * ticked together, so its dated tasks still pause and nothing is kept that the
 * list does not show. The keep list has no "except", so unticking a habit
 * under a ticked routine trades the routine for the rest of its members.
 *
 * Pure, and ported to ios/DsulCore/Sources/DsulCore/AwayKeep.swift: change both.
 */

import { isKeptOn, type AwayKeep, type AwayPeriod } from './away';
import { isRecurring } from './recurrence';
import type { Item, Routine } from './planner-types';

type KeepItem = Item & { projectId?: string; parentItemId?: string; project?: string };

export interface KeepGroup {
  key: string;
  name: string;
  /** Set for a routine; a project has none. */
  routine?: Routine;
  /** What unfolds under it: a routine's in its own order, a project's by title. */
  items: Item[];
}

/** The habits the list offers, by title. */
export function keepChoices(items: readonly Item[]): Item[] {
  return items
    .filter((i) => isRecurring(i as Item & { repeatFrequency?: string }) && !(i as KeepItem).parentItemId)
    .filter((i) => i.status !== 'cancelled' && !(i as { archivedAt?: string }).archivedAt)
    .sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Every routine, then every project with a habit, then the habits in neither.
 * A habit in both shows under both, so a folded box never hides a tick.
 */
export function keepGroups(items: readonly Item[], routines: readonly Routine[]): { groups: KeepGroup[]; loose: Item[] } {
  const choices = keepChoices(items);
  const byId = new Map(choices.map((i) => [i.id, i]));
  const inRoutine = new Set<string>();
  const groups: KeepGroup[] = routines.map((routine) => {
    const members = routine.itemIds.flatMap((id) => byId.get(id) ?? []);
    for (const i of members) inRoutine.add(i.id);
    return { key: `r-${routine.id}`, name: routine.name, routine, items: members };
  });
  // By name, folding case, as every project lookup does.
  const projects = new Map<string, KeepGroup>();
  const loose: Item[] = [];
  for (const i of choices) {
    const name = (i as KeepItem).project?.trim();
    if (!name) {
      if (!inRoutine.has(i.id)) loose.push(i);
      continue;
    }
    const key = `p-${name.toLowerCase()}`;
    const group = projects.get(key);
    if (group) group.items.push(i);
    else projects.set(key, { key, name, items: [i] });
  }
  groups.push(...[...projects.values()].sort((a, b) => a.name.localeCompare(b.name)));
  return { groups, loose };
}

export function isKept(item: Item, keep: AwayKeep, routines: readonly Routine[]): boolean {
  const probe: AwayPeriod = { id: '', startsOn: '', keep, returns: {}, fromTrip: {} };
  return isKeptOn(item as KeepItem, probe, routines);
}

/** How many of a group's habits are kept, and whether its box is ticked, dashed or empty. */
export function groupState(
  group: KeepGroup,
  keep: AwayKeep,
  routines: readonly Routine[],
): { kept: number; state: 'on' | 'some' | 'off' } {
  const kept = group.items.filter((i) => isKept(i, keep, routines)).length;
  const listed = !!group.routine && keep.routineIds.includes(group.routine.id);
  if (listed || (kept > 0 && kept === group.items.length)) return { kept, state: 'on' };
  return { kept, state: kept > 0 ? 'some' : 'off' };
}

/** Tick or untick one habit. */
export function keepItem(keep: AwayKeep, id: string, on: boolean, routines: readonly Routine[]): AwayKeep {
  return on ? { ...keep, itemIds: [...new Set([...keep.itemIds, id])] } : release(keep, [id], routines);
}

/** Tick or untick a routine or project, and everything under it. */
export function keepGroup(keep: AwayKeep, group: KeepGroup, on: boolean, routines: readonly Routine[]): AwayKeep {
  const { routine } = group;
  const ids = group.items.map((i) => i.id);
  if (!on) return release(keep, routine ? routine.itemIds : ids, routines, routine?.id);
  if (routine) return { ...keep, routineIds: [...new Set([...keep.routineIds, routine.id])] };
  return { ...keep, itemIds: [...new Set([...keep.itemIds, ...ids])] };
}

/** Take `ids` off the list. A kept routine holding one of them gives way to its other members. */
function release(keep: AwayKeep, ids: readonly string[], routines: readonly Routine[], routineId?: string): AwayKeep {
  const gone = new Set(ids);
  const itemIds = new Set(keep.itemIds);
  const routineIds = keep.routineIds.filter((id) => {
    if (id === routineId) return false;
    const members = routines.find((r) => r.id === id)?.itemIds ?? [];
    if (!members.some((m) => gone.has(m))) return true;
    for (const m of members) itemIds.add(m);
    return false;
  });
  return { ...keep, itemIds: [...itemIds].filter((id) => !gone.has(id)), routineIds };
}

/** Do two lists keep the same things? Ticking and unticking may leave them in another order. */
export function sameKeep(a: AwayKeep, b: AwayKeep): boolean {
  const same = (x: readonly string[], y: readonly string[]) => {
    const set = new Set(x);
    return set.size === new Set(y).size && y.every((id) => set.has(id));
  };
  return same(a.itemIds, b.itemIds) && same(a.routineIds, b.routineIds);
}

/**
 * Names of what doesn't pause: "Take meds", "Morning". A routine or project
 * kept whole goes by its own name, once it stands for more than one habit.
 */
export function keepNames(keep: AwayKeep, items: readonly Item[], routines: readonly Routine[]): string[] {
  const names: string[] = [];
  const said = new Set<string>();
  for (const group of keepGroups(items, routines).groups) {
    const listed = !!group.routine && keep.routineIds.includes(group.routine.id);
    const whole = group.items.length > 1 && groupState(group, keep, routines).state === 'on';
    if (!listed && (!whole || group.items.every((i) => said.has(i.id)))) continue;
    names.push(group.name);
    for (const i of group.items) said.add(i.id);
  }
  const offered = new Set(keepChoices(items));
  for (const i of items) if (offered.has(i) && !said.has(i.id) && isKept(i, keep, routines)) names.push(i.title);
  return names;
}
