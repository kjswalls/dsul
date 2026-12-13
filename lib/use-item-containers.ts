'use client';

import { useMemo } from 'react';
import { usePlannerStore } from './planner-store';
import { useGoalsEnabled, useOrganizeEnabled } from './extension-gates';
import { itemContainers, type ItemContainer } from './item-containers';

const NONE: readonly never[] = [];

/**
 * The containers an item is in that can open in the right rail
 * (lib/item-containers.ts), from the live store: routines and seasons need
 * Organize and loaded collections, goals need Goals too, as Atlas's cards do.
 */
export function useItemContainers(item: { id: string; project?: string | null } | null | undefined): ItemContainer[] {
  const projects = usePlannerStore((s) => s.projects);
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const goals = usePlannerStore((s) => s.goals);
  const collections = usePlannerStore((s) => s.collectionsAvailable);
  const goalsLoaded = usePlannerStore((s) => s.goalsAvailable);
  const organizeOn = useOrganizeEnabled();
  const goalsOn = useGoalsEnabled();
  const id = item?.id;
  const project = item?.project;
  return useMemo(
    () =>
      id
        ? itemContainers(
            { id, project },
            {
              projects,
              routines: routines ?? NONE,
              seasons: seasons ?? NONE,
              goals: goals ?? NONE,
              show: {
                routines: organizeOn && collections,
                seasons: organizeOn && collections,
                goals: organizeOn && goalsOn && goalsLoaded,
              },
            }
          )
        : [],
    [id, project, projects, routines, seasons, goals, organizeOn, goalsOn, collections, goalsLoaded]
  );
}
