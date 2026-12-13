'use client';

import { useMemo } from 'react';

import { inactiveItemIdsOn } from '@/lib/active';
import { useAwayStore } from '@/lib/away-store';
import { braindumpMembers } from '@/lib/braindump-members';
import { usePlannerStore } from '@/lib/planner-store';
import { selectPlannerSettled } from '@/lib/planner-ready';
import { toDateStr } from '@/lib/recurrence';
import { isRowCompletedOn } from '@/lib/sort-rows';

/**
 * How many braindump items are still open, the number the braindump's own
 * header says ("23 undated"): its members at today, less the finished ones.
 * Null until the planner has loaded, for the reason the header gives: "0"
 * over a list about to fill is a small lie on every launch.
 *
 * The phone's top-left Braindump key wears it (components/mobile/mobile-header.tsx).
 */
export function useBraindumpOpenCount(): number | null {
  const tasks = usePlannerStore((s) => s.tasks);
  const habits = usePlannerStore((s) => s.habits);
  const items = usePlannerStore((s) => s.items);
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const loaded = usePlannerStore((s) => selectPlannerSettled(s) && !s.error);
  const away = useAwayStore((s) => s.periods);
  return useMemo(() => {
    if (!loaded) return null;
    const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const suppressed = inactiveItemIdsOn(items, toDateStr(new Date(), tz), {
      userTimezone: tz,
      routines,
      seasons,
      away,
    });
    return braindumpMembers(tasks, habits, suppressed).filter((r) => !isRowCompletedOn(r, null)).length;
  }, [loaded, tasks, habits, items, routines, seasons, away, userTimezone]);
}
