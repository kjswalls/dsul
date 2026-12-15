'use client';

import { useMemo } from 'react';

import { BandLabel } from '@/components/planner/item-bands';
import { mergeOccurrences, useContainerSchedule } from '@/components/planner/schedule/schedule-views';
import { useToday } from '@/lib/collections';
import { occurrencesByItem } from '@/lib/container-schedule';
import { usePlannerStore } from '@/lib/planner-store';
import {
  fromCreatedDay,
  ROUTINE_STRIP_DAYS,
  routineStripDays,
  routineStripFrom,
  routineStripSummary,
  type RoutineStripState,
} from '@/lib/routine-weeks';
import { cn } from '@/lib/utils';
import type { Routine } from '@/lib/planner-types';

/**
 * Each square's own fill. Lime only where the day was done, on its own element,
 * never through a parent's opacity (the accent rule). Today, still open, is a
 * ring rather than the mock's faded square.
 */
const CELL: Record<RoutineStripState, string> = {
  done: 'bg-primary',
  open: 'bg-muted',
  skipped: 'bg-muted',
  none: 'bg-muted/50',
  today: 'bg-muted inset-ring-[1.5px] inset-ring-foreground/35',
};

/**
 * "Last 4 weeks" at the foot of a routine's page on the phone (mobile overhaul
 * R2-2, mock #d-r18 P1): a square a day, lime where every habit was done. See
 * lib/routine-weeks.ts for what each square means.
 */
export function RoutineWeeksStrip({ routine }: { routine: Routine }) {
  const { todayStr, tz } = useToday();
  const items = usePlannerStore((s) => s.items);
  const schedule = useContainerSchedule(routine.itemIds, routineStripFrom(todayStr), ROUTINE_STRIP_DAYS);
  const days = useMemo(() => {
    // A habit counts only from the day it was made (lib/routine-weeks.ts).
    const byItem = fromCreatedDay(occurrencesByItem(schedule), items, tz, todayStr);
    const merged = mergeOccurrences(byItem, routine.itemIds, todayStr);
    return routineStripDays(merged, todayStr);
  }, [schedule, items, tz, routine.itemIds, todayStr]);
  if (routine.itemIds.length === 0) return null;

  return (
    <section className="flex flex-col gap-2" data-testid="routine-weeks-strip">
      <BandLabel>Last 4 weeks</BandLabel>
      <div
        role="img"
        aria-label={routineStripSummary(days)}
        className="grid gap-[3px]"
        style={{ gridTemplateColumns: `repeat(${ROUTINE_STRIP_DAYS}, minmax(0, 1fr))` }}
      >
        {days.map((d) => (
          <span
            key={d.date}
            data-testid="routine-weeks-day"
            data-date={d.date}
            data-state={d.state}
            className={cn('block aspect-square rounded-[2px]', CELL[d.state])}
          />
        ))}
      </div>
    </section>
  );
}
