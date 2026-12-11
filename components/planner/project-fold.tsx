'use client';

import { useEffect, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { ReorderSection } from '@/components/primitives/reorder-section';
import { openContainer } from '@/lib/open-container';
import { ContainerContextMenu } from '@/components/planner/container-context-menu';
import { ProgressBox } from '@/components/planner/routine-fold';
import { TaskRow } from '@/components/primitives/task-row';
import { SkippedStepsRow } from '@/components/planner/skipped-shelf';
import { MetaText, RailTooltip, formatDuration } from '@/components/primitives/pills';
import { CategoryIcon } from '@/lib/category-icons';
import { foldProgress } from '@/lib/routine-fold';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { cn } from '@/lib/utils';
import type { Project } from '@/lib/planner-types';
import { isRowSkippedOn, type CompletedAs, type SortableRow } from '@/lib/sort-rows';

/**
 * A project's rows on Day × List folded into one row (lib/project-fold.ts;
 * Display › On the planner › Projects), drawn like a routine's fold
 * (components/planner/routine-fold.tsx): the progress box, the name that opens
 * the project in the right rail, the count, the chevron that folds, and the
 * rows on a rail under it when open. Ticking stays on the rows.
 *
 * Folded until opened, per project, on this device (view-store's
 * `openRoutineFolds`, keyed `project:<id>`).
 */
export function ProjectFold({
  project,
  rows,
  dateStr,
  canReorder,
  completedAs,
}: {
  project: Project;
  rows: readonly SortableRow[];
  dateStr: string;
  /** The list's own answer: the members keep their hand order, by drag or Move up/down. */
  canReorder: boolean;
  completedAs: CompletedAs;
}) {
  const key = `project:${project.id}`;
  const open = useViewStore((s) => s.openRoutineFolds.includes(key));
  const setFoldOpen = useViewStore((s) => s.setRoutineFoldOpen);
  const color = usePlannerStore((s) => s.getProjectColor(project.name));
  const { done, skipped, total, next, finished, minutesLeft } = foldProgress(rows, dateStr);
  const through = done + skipped;
  // A skipped member leaves the list for one row of chips at the foot.
  const live = rows.filter((r) => !isRowSkippedOn(r, dateStr));
  const skippedRows = rows.filter((r) => isRowSkippedOn(r, dateStr));
  const selectedDate = usePlannerStore((s) => s.selectedDate);
  const toggle = () => setFoldOpen(key, !open);
  // Folds itself on the tick that finishes it, as a routine's fold does.
  const wasFinished = useRef(finished);
  useEffect(() => {
    if (finished && !wasFinished.current) setFoldOpen(key, false);
    wasFinished.current = finished;
  }, [finished, key, setFoldOpen]);
  const countText = `${through} of ${total}`;

  return (
    <div data-testid="project-fold" data-project-id={project.id} data-open={open ? 'true' : 'false'}>
      <ContainerContextMenu kind="project" id={project.id}>
        {/* As the routine fold: a click anywhere on the row folds it; the
            keyboard has the two real buttons inside. */}
        <div
          data-testid="project-fold-head"
          onClick={toggle}
          className="group relative flex w-full cursor-pointer items-center gap-3 rounded-[5px] px-2 py-1.5 outline-none hover:bg-accent focus-within:bg-accent"
        >
          {/* No count on the row (Kirby's pick A, 2026-12-11): the traced
                  edge is the progress, and hovering it says it in words. */}
              <RailTooltip label="Progress" detail={`${countText} done`}>
                <span
                  data-testid="project-fold-progress"
                  data-count={countText}
                  className="flex shrink-0"
                >
                  <ProgressBox done={through} total={total} finished={finished} />
                </span>
              </RailTooltip>
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span
              aria-hidden
              className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px]"
              style={{
                color,
                backgroundColor: `color-mix(in oklab, ${color} 20%, transparent)`,
              }}
            >
              <CategoryIcon glyph={project.emoji} name={project.name} className="h-3 w-3 text-current" />
            </span>
            <button
              type="button"
              data-testid="project-fold-open"
              data-container-opener={`project:${project.id}`}
              onClick={(e) => {
                e.stopPropagation();
                openContainer({ kind: 'project', id: project.id });
              }}
              className={cn(
                'min-w-0 truncate rounded-sm text-left font-content text-content font-medium underline-offset-4 decoration-muted-foreground/40 outline-none hover:underline focus-visible:underline',
                finished ? 'text-muted-foreground' : 'text-foreground',
              )}
            >
              {project.name}
            </button>
            <button
              type="button"
              data-testid="project-fold-toggle"
              aria-expanded={open}
              aria-label={`${open ? 'Fold' : 'Unfold'} ${project.name}, ${countText} done`}
              onClick={(e) => {
                e.stopPropagation();
                toggle();
              }}
              className="-m-1 flex shrink-0 items-center justify-center rounded-sm p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight
                aria-hidden
                className={cn('h-3 w-3 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')}
              />
            </button>
            {!open && next && (
              <span data-testid="project-fold-next" className="min-w-0 truncate text-xs text-muted-foreground/70">
                Next <span className="font-medium text-muted-foreground">{next.item.title}</span>
              </span>
            )}
          </div>
          <span className="ml-auto flex w-12 flex-shrink-0 justify-end whitespace-nowrap">
            <MetaText testId="project-fold-left" className="text-right">
              {finished ? 'done' : minutesLeft ? `${formatDuration(minutesLeft)} left` : ''}
            </MetaText>
          </span>
        </div>
      </ContainerContextMenu>
      {open && (
        // The rows' own order, unlike a routine's: a project has none of its
        // own, so a move here writes the items' order as the list does.
        <ReorderSection
          id={`project:${project.id}:${dateStr}`}
          rows={live}
          dateStr={dateStr}
          completedAs={completedAs}
          enabled={canReorder}
          className="pl-6"
        >
          <div data-testid="project-fold-members">
            {live.map((row) => (
              <div key={row.item.id} className="group/member relative">
                <span
                  aria-hidden
                  className="bg-border pointer-events-none absolute inset-y-0 -left-2 w-px group-first/member:top-1 group-last/member:bottom-1"
                />
                <TaskRow row={row as never} />
              </div>
            ))}
            {/* Skipped today: one row of chips at the foot, as in a routine. */}
            {skippedRows.length > 0 && (
              <div className="group/member relative">
                <span
                  aria-hidden
                  className="bg-border pointer-events-none absolute inset-y-0 -left-2 w-px group-first/member:top-1 group-last/member:bottom-1"
                />
                <SkippedStepsRow rows={skippedRows as never} dateStr={dateStr} date={selectedDate} />
              </div>
            )}
          </div>
        </ReorderSection>
      )}
    </div>
  );
}
