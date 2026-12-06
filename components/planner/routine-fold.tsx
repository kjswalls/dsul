'use client';

import { useEffect, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { ContainerContextMenu } from '@/components/planner/container-context-menu';
import { TaskRow } from '@/components/primitives/task-row';
import { ItemTick } from '@/components/primitives/item-check';
import { MetaText, formatDuration, formatDurationLong } from '@/components/primitives/pills';
import { CategoryIcon } from '@/lib/category-icons';
import { foldProgress } from '@/lib/routine-fold';
import { useViewStore } from '@/lib/view-store';
import { cn } from '@/lib/utils';
import type { Routine } from '@/lib/planner-types';
import type { SortableRow } from '@/lib/sort-rows';

/**
 * A routine folded into one row of the day list (lib/routine-fold.ts).
 *
 * The header borrows TaskRow's shape and rail so it sits in the list like a
 * row: a 16px ring where the checkbox is, the name where the title is, and on
 * the rail the usual time, one mark per member where the week dots sit, and
 * the time still to go where the duration sits. The ring is progress, never a
 * button: ticking stays on the members, so a fold can never tick five things
 * at once by accident.
 *
 * Folded until opened, per routine, on this device (view-store's
 * `openRoutineFolds`). Once every member is done or skipped it folds itself
 * again, so a finished routine takes one quiet line.
 */
export function RoutineFold({
  routine,
  rows,
  dateStr,
}: {
  routine: Routine;
  rows: readonly SortableRow[];
  dateStr: string;
}) {
  const open = useViewStore((s) => s.openRoutineFolds.includes(routine.id));
  const setOpen = useViewStore((s) => s.setRoutineFoldOpen);
  const progress = foldProgress(rows, dateStr);
  const { done, skipped, total, next, finished, minutesLeft } = progress;
  const through = done + skipped;

  // Folds itself on the tick that finishes it, not on every render while
  // finished: someone who opens a finished routine to look keeps it open.
  const wasFinished = useRef(finished);
  useEffect(() => {
    if (finished && !wasFinished.current) setOpen(routine.id, false);
    wasFinished.current = finished;
  }, [finished, routine.id, setOpen]);

  const toggle = () => setOpen(routine.id, !open);
  const countText = `${through} of ${total}`;

  return (
    <div data-testid="routine-fold" data-routine-id={routine.id} data-open={open ? 'true' : 'false'}>
      <ContainerContextMenu kind="routine" id={routine.id}>
        <div
          role="button"
          tabIndex={0}
          aria-expanded={open}
          aria-label={`${routine.name}, ${countText} done${open ? '' : ', folded'}`}
          data-testid="routine-fold-head"
          onClick={toggle}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggle();
            }
          }}
          className="group relative flex w-full cursor-pointer items-center gap-3 rounded-[5px] px-2 py-1.5 outline-none hover:bg-accent focus-visible:bg-accent"
        >
          <ProgressRing done={through} total={total} finished={finished} />

          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <ChevronRight
              aria-hidden
              className={cn(
                'h-3 w-3 shrink-0 text-muted-foreground transition-transform',
                open && 'rotate-90'
              )}
            />
            <p
              className={cn(
                'min-w-0 truncate font-content text-content font-medium',
                finished ? 'text-muted-foreground' : 'text-foreground'
              )}
            >
              {routine.name}
            </p>
            <span data-testid="routine-fold-count" className="shrink-0 text-xs text-muted-foreground">
              {countText}
            </span>
            {!open && next && (
              <span data-testid="routine-fold-next" className="min-w-0 truncate text-xs text-muted-foreground/70">
                next: {next.item.title}
              </span>
            )}
          </div>

          <div className="relative z-10 ml-auto flex flex-shrink-0 items-center gap-3">
            {routine.usualTime && (
              <MetaText className="hidden md:inline" tooltip={{ label: 'Usually at' }}>
                {routine.usualTime}
              </MetaText>
            )}
            {/* One mark per member, in the week dots' 59px slot. */}
            <span
              aria-hidden
              className="hidden w-[59px] flex-shrink-0 items-center gap-[3px] lg:@min-[640px]/canvas:flex"
            >
              {rows.slice(0, 8).map((row) => (
                <MemberMark key={row.item.id} row={row} dateStr={dateStr} />
              ))}
            </span>
            {/* TagDot's exact shape (pills.tsx): a 6px mark, a 6px gap, the
                name in the same type, so "Routine" lines up with the project
                names above it. The icon is centred on the dot's 6px box and
                overhangs it, rather than widening it and pushing the word. */}
            <span className="flex w-1.5 min-w-0 flex-shrink-0 items-center gap-1.5 lg:@min-[540px]/canvas:w-24">
              <span aria-hidden className="relative flex h-1.5 w-1.5 flex-shrink-0 items-center justify-center">
                <CategoryIcon glyph={routine.icon} name={routine.name} className="absolute h-3 w-3" />
              </span>
              <span className="hidden truncate text-2xs font-medium text-muted-foreground lg:@min-[540px]/canvas:block">
                Routine
              </span>
            </span>
            <span aria-hidden className="w-9 flex-shrink-0" />
            <MetaText
              testId="routine-fold-left"
              className="w-12 flex-shrink-0 text-right"
              tooltip={
                finished
                  ? undefined
                  : minutesLeft
                    ? { label: 'Time left', detail: formatDurationLong(minutesLeft) }
                    : undefined
              }
            >
              {finished ? 'done' : minutesLeft ? formatDuration(minutesLeft) : ''}
            </MetaText>
          </div>
        </div>
      </ContainerContextMenu>

      {open && (
        // The members on a thin rail under the ring, in the routine's order.
        <div
          data-testid="routine-fold-members"
          className="relative pl-5 before:absolute before:inset-y-1 before:left-4 before:w-px before:bg-border"
        >
          {rows.map((row) => (
            <TaskRow key={row.item.id} row={row as never} />
          ))}
        </div>
      )}
    </div>
  );
}

/** One member's mark on the rail: filled when done, dashed when skipped. */
function MemberMark({ row, dateStr }: { row: SortableRow; dateStr: string }) {
  const p = foldProgress([row], dateStr);
  return (
    <i
      className={cn(
        'block h-1 flex-1 rounded-full',
        p.done ? 'bg-muted-foreground' : p.skipped ? 'bg-muted-foreground/40' : 'bg-border'
      )}
    />
  );
}

/**
 * The fold's ring: an arc that fills as members are ticked, in the checkbox's
 * 16px slot. At the end it becomes the checkbox's own done look, lime tick
 * included, on its own element so nothing dims it.
 */
function ProgressRing({ done, total, finished }: { done: number; total: number; finished: boolean }) {
  if (finished) {
    return (
      <span
        aria-hidden
        className="relative flex h-4 w-4 flex-shrink-0 items-center justify-center overflow-hidden rounded-full inset-ring inset-ring-check-fill bg-check-fill shadow-[var(--check-shadow)]"
      >
        <ItemTick />
      </span>
    );
  }
  const r = 6.25;
  const c = 2 * Math.PI * r;
  const share = total ? done / total : 0;
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 flex-shrink-0 -rotate-90">
      <circle cx="8" cy="8" r={r} fill="none" strokeWidth="1.5" className="stroke-muted-foreground/45" />
      {share > 0 && (
        <circle
          cx="8"
          cy="8"
          r={r}
          fill="none"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray={`${c * share} ${c}`}
          className="stroke-foreground transition-[stroke-dasharray] duration-200"
        />
      )}
    </svg>
  );
}
