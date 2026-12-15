'use client';

import { usePlannerStore } from '@/lib/planner-store';
import { isSubtaskDone } from '@/lib/subtasks';
import { RailTooltip } from '@/components/primitives/pills';
import { cn } from '@/lib/utils';

/** Past this many steps the dashes stop helping, and "9/12" stands in for them. */
const MAX_DASHES = 8;

/**
 * A habit's steps on its row, for the day the row is drawn for: one dash per
 * step, the ticked ones darker. No "2/4" beside them (Kirby, 2026-12-10: the
 * dashes are enough); the count shows only past MAX_DASHES, where dashes stop
 * reading, and screen readers always hear it. Never a way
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
  /** The week views' narrow rows and blocks: shorter dashes. */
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

  const dashes = total <= MAX_DASHES;
  return (
    <RailTooltip label="Steps" detail={`${done} of ${total} done`}>
      <span
        className={cn('text-muted-foreground flex flex-shrink-0 items-center gap-1.5', className)}
        data-testid="habit-step-progress"
        data-done={done}
        data-total={total}
      >
        {dashes ? (
          <span className={cn('flex items-center', compact ? 'gap-[2px]' : 'gap-[3px]')} aria-hidden>
            {Array.from({ length: total }, (_, n) => (
              <span
                key={n}
                className={cn(
                  'h-[3px] rounded-full',
                  compact ? 'w-1.5' : 'w-2.5',
                  n < done ? 'bg-foreground/60' : 'bg-foreground/15'
                )}
              />
            ))}
          </span>
        ) : (
          <span className="font-mono text-(length:--text-xs) leading-none tabular-nums" aria-hidden>
            {key}
          </span>
        )}
        <span className="sr-only">{`, ${done} of ${total} steps done`}</span>
      </span>
    </RailTooltip>
  );
}
