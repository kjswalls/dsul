import { sameContainerName } from './container-registry';
import type { ContainerPanelRef } from './rail-store';

/**
 * The containers an item is in, as the doors that open them list them: its
 * project, the routines that hold it, the goals it feeds (as a member, a
 * milestone or a check-in), and the seasons that hold it directly. In that
 * order, each once. Pure, so the item menu and the item panel's path line
 * answer the same way.
 *
 * A season reached only through a routine it holds is not listed: the routine
 * is, and the season is one step further from the item.
 */

export interface ItemContainer {
  kind: ContainerPanelRef['kind'];
  id: string;
  name: string;
  color?: string;
}

interface Named {
  id: string;
  name: string;
  color?: string;
}

export interface ItemContainerSources {
  projects: readonly Named[];
  routines: readonly (Named & { itemIds: readonly string[] })[];
  seasons: readonly (Named & { itemIds: readonly string[] })[];
  goals: readonly (Named & {
    memberIds: readonly string[];
    milestoneIds: readonly string[];
    checkinIds: readonly string[];
  })[];
  /** Which kinds can open at all (an extension off hides its kind). */
  show: { routines: boolean; seasons: boolean; goals: boolean };
}

export function itemContainers(
  item: { id: string; project?: string | null },
  src: ItemContainerSources
): ItemContainer[] {
  const out: ItemContainer[] = [];
  const add = (kind: ItemContainer['kind'], c: Named) => out.push({ kind, id: c.id, name: c.name, color: c.color });
  if (item.project) {
    const p = src.projects.find((x) => sameContainerName('project', x.name, item.project as string));
    if (p) add('project', p);
  }
  if (src.show.routines) for (const r of src.routines) if (r.itemIds.includes(item.id)) add('routine', r);
  if (src.show.goals) {
    for (const g of src.goals) {
      if (g.memberIds.includes(item.id) || g.milestoneIds.includes(item.id) || g.checkinIds.includes(item.id)) add('goal', g);
    }
  }
  if (src.show.seasons) for (const s of src.seasons) if (s.itemIds.includes(item.id)) add('season', s);
  return out;
}
