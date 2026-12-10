'use client';

import { usePlannerStore } from '@/lib/planner-store';
import { isSubtaskDone } from '@/lib/subtasks';
import { RailTooltip } from '@/components/primitives/pills';
import { cn } from '@/lib/utils';

/** Past this many steps the dashes stop helping; the count says it alone. */
const MAX_DASHES = 8;

/**
 * A habit's steps on its row, for the day the row is drawn for: "2/4" and one
 * dash per step (Kirby's pick B, 2026-12-09, habit-steps mock r1). Never a way
 * to tick them: steps are ticked in the item panel, so the planner never folds
 * a second level inside a routine's open fold.
 *
 * The selector answers a string, so a row re-renders only when ITS count moves,
 * not on every store write.
 */
export function StepProgress({
  habitId,
  dateStr,
  compact,
  className,
}: {
  habitId: string;
  dateStr: string;
  /** The week views' narrow rows: the count alone. */
  compact: boolean;
  className?: string;
}) {
  const key = usePlannerStore((s) => {
    let done = 0;
    let total = 0;
    for (const i of s.items) {
      if (i.type === 'habit' || i.parentItemId !== habitId) continue;
      total += 1;
      if (isSubtaskDone(i, true, dateStr)) done += 1;
    }
    return `${done}/${total}`;
  });
  const [done, total] = key.split('/').map(Number);
  if (total === 0) return null;

  const dashes = !compact && total <= MAX_DASHES;
  return (
    <RailTooltip label="Steps" detail={`${done} of ${total} done`}>
      <span
        className={cn('text-muted-foreground flex flex-shrink-0 items-center gap-1.5', className)}
        data-testid="habit-step-progress"
        data-done={done}
        data-total={total}
      >
        <span className="font-mono text-[11px] leading-none tabular-nums">{key}</span>
        {dashes && (
          <span className="flex items-center gap-[3px]" aria-hidden>
            {Array.from({ length: total }, (_, n) => (
              <span
                key={n}
                className={cn('h-[3px] w-2.5 rounded-full', n < done ? 'bg-foreground/60' : 'bg-foreground/15')}
              />
            ))}
          </span>
        )}
        <span className="sr-only">{`, ${done} of ${total} steps done`}</span>
      </span>
    </RailTooltip>
  );
}
