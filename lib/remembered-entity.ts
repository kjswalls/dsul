'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePlannerStore } from '@/lib/planner-store';
import { readPlannerSnapshot, type PlannerSnapshotData } from '@/lib/planner-snapshot';
import { getItemTypeConfig, itemTypeName } from '@/lib/item-registry';
import { accentColorForName } from '@/lib/accent-colors';

/**
 * What a detail page can show of its entity before the planner has loaded:
 * its name and colour, from this device's own copy of the planner (the
 * instant planner's snapshot, lib/planner-snapshot.ts). Kirby's pick D on
 * 2026-12-19 (first-load round 2, "remembered page"): the page opens with the
 * thing you clicked on already named, and only what the copy can't be trusted
 * for (notes, subtasks, the thread, every editable field) waits in grey.
 *
 * Look-only, never a value to edit or write back: the page still mounts its
 * editor only once the planner has SETTLED (deep-link-preview.test.tsx), so a
 * name renamed on another device shows the old one for a moment, then the
 * fresh page replaces it.
 *
 * Two sources, in order: the store, when a client navigation from `/` brought
 * the cached rows with it (the look-only preview); else a read of the
 * snapshot for the account the store has stamped, which is the only owner it
 * is ever read for (readPlannerSnapshot refuses another's). Nothing is ever
 * remembered for a signed-out visitor.
 */

export type RememberedKind = 'item' | 'routine' | 'season' | 'project' | 'goal';

export interface Remembered {
  /** The item's title, or the container's name. */
  title: string;
  /** The type's or the container's colour, for the crumb's square. */
  color: string;
  /** The crumb's word: the item's type, or the container's kind. */
  label: string;
}

const KIND_LABEL: Record<Exclude<RememberedKind, 'item'>, string> = {
  routine: 'Routines',
  season: 'Seasons',
  project: 'Projects',
  goal: 'Goals',
};

type Lists = Pick<PlannerSnapshotData, 'items' | 'routines' | 'seasons' | 'projects' | 'goals'>;

type Raw = { id: string; title?: string; name?: string; color?: string | null };

function findRaw(lists: Lists, kind: RememberedKind, id: string): Raw | null {
  const list = (kind === 'item'
    ? lists.items
    : kind === 'routine'
      ? lists.routines
      : kind === 'season'
        ? lists.seasons
        : kind === 'project'
          ? lists.projects
          : lists.goals) as unknown as Raw[] | undefined;
  return list?.find((x) => x.id === id) ?? null;
}

function describe(kind: RememberedKind, raw: Raw | null): Remembered | null {
  try {
    if (!raw) return null;
    if (kind === 'item') {
      const item = raw as unknown as Lists['items'][number];
      if (!item.title) return null;
      const config = getItemTypeConfig(itemTypeName(item));
      return { title: item.title, color: config.accent, label: config.label };
    }
    if (!raw.name) return null;
    return { title: raw.name, color: raw.color ?? accentColorForName(raw.name), label: KIND_LABEL[kind] };
  } catch {
    return null;
  }
}

export function rememberedFrom(lists: Lists, kind: RememberedKind, id: string): Remembered | null {
  try {
    return describe(kind, findRaw(lists, kind, id));
  } catch {
    return null;
  }
}

export function useRemembered(kind: RememberedKind, id: string | undefined): Remembered | null {
  const userId = usePlannerStore((s) => s.userId);
  // The cached row itself (a stable reference), when the look-only preview is
  // in the store: a client navigation from `/` brought it here.
  const cached = usePlannerStore((s) => (id && s.isPreview ? findRaw(s, kind, id) : null));
  const fromStore = useMemo(() => describe(kind, cached), [kind, cached]);
  const [fromDisk, setFromDisk] = useState<{ key: string; value: Remembered | null } | null>(null);
  const key = `${userId ?? ''}:${kind}:${id ?? ''}`;

  useEffect(() => {
    if (!userId || !id || cached) return;
    let live = true;
    void readPlannerSnapshot(userId).then((snap) => {
      if (live) setFromDisk({ key, value: snap ? rememberedFrom(snap, kind, id) : null });
    });
    return () => {
      live = false;
    };
  }, [userId, id, kind, key, cached]);

  if (fromStore) return fromStore;
  return fromDisk?.key === key ? fromDisk.value : null;
}
