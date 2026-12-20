'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AddRow } from '@/components/planner/slot-composer';
import { ReorderSection } from '@/components/primitives/reorder-section';
import { openContainer } from '@/lib/open-container';
import { ContainerContextMenu } from '@/components/planner/container-context-menu';
import { ProgressBox } from '@/components/planner/routine-fold';
import { TaskRow } from '@/components/primitives/task-row';
import { SkippedStepsRow } from '@/components/planner/skipped-shelf';
import { MetaText, RailTooltip, formatDuration } from '@/components/primitives/pills';
import { CategoryIcon } from '@/lib/category-icons';
import { blockCandidates, blockRoom, blockWhen, pickGhosts } from '@/lib/project-block';
import { sameContainerName } from '@/lib/container-registry';
import { getItemTypeConfig } from '@/lib/item-registry';
import { rowScope } from '@/lib/slot-add';
import { useToday } from '@/lib/collections';
import { foldProgress } from '@/lib/routine-fold';
import { FoldGrip, useFoldReorder } from '@/components/planner/fold-reorder';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import type { Project, Task } from '@/lib/planner-types';
import { isRowSkippedOn, type CompletedAs, type SortableRow } from '@/lib/sort-rows';

/**
 * A project's rows on Day × List folded into one row (lib/project-fold.ts;
 * Display › On the planner › Projects), drawn like a routine's fold
 * (components/planner/routine-fold.tsx): the progress box, the name that opens
 * the project in the right rail, the count, the chevron that folds, and the
 * rows on a rail under it when open. Ticking stays on the rows.
 *
 * Folded until opened, per project, on this device (view-store's
 * `openRoutineFolds`, keyed `project:<id>`, or `project:<id>@<date>` in a
 * week view, one day open at a time).
 *
 * A project whose time block lands on the day (`block`) is the same row, with
 * the block's hours on its rail (Kirby's picks A and E4, 2026-12-10/11): it
 * shows even with nothing in it ("empty"), and open, under its rows, it offers
 * the project's other open tasks as two ghost rows and a "+N more" picker
 * (pick T3), then an add row that makes a task already in the block. Offers
 * are for today and later only: nobody means to file work into last Tuesday.
 */
export function ProjectFold({
  project,
  rows,
  dateStr,
  canReorder,
  completedAs,
  block = false,
  date,
  perDay = false,
  density = 'default',
}: {
  /** `compact`: a narrow week column's, the box and the name only. */
  density?: 'default' | 'compact';
  project: Project;
  rows: readonly SortableRow[];
  dateStr: string;
  /** The project's time block lands on this day. */
  block?: boolean;
  /** The column's day, for a week view's rows (TaskRow's own `date`). */
  date?: Date;
  /** Fold state per day: the week views draw a block on every day it lands. */
  perDay?: boolean;
  /** The list's own answer: the members keep their hand order, by drag or Move up/down. */
  canReorder: boolean;
  completedAs: CompletedAs;
}) {
  const key = perDay ? `project:${project.id}@${dateStr}` : `project:${project.id}`;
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
  // Put in order among its list's rows by drag or Alt+↑/↓ (fold-reorder.tsx);
  // a time block is not (lib/reorder.ts unitsOf).
  const { key: reorderKey, movable, isDragging, setNodeRef, headProps, justDragged } = useFoldReorder('project', project.id, dateStr);
  // Folds itself on the tick that finishes it, as a routine's fold does.
  const wasFinished = useRef(finished);
  useEffect(() => {
    if (finished && !wasFinished.current) setFoldOpen(key, false);
    wasFinished.current = finished;
  }, [finished, key, setFoldOpen]);
  const countText = total ? `${through} of ${total}` : 'nothing yet';
  const compact = density === 'compact';
  const hours = block && !compact ? blockWhen(project) : null;
  // The phone's quiet fold (C1, 2026-12-15): the box, the name and ONE quiet
  // mark on the right, the block's hours when it has a block, else the count
  // a routine's fold shows. No coloured tile, no Next, no "empty", no time
  // left or "done" (the box already says both).
  const quiet = useIsMobile() && !compact;

  return (
    <div
      ref={setNodeRef}
      data-testid="project-fold"
      data-project-id={project.id}
      data-open={open ? 'true' : 'false'}
      data-block={block ? 'true' : undefined}
      data-reorder-key={reorderKey}
      // A glide participant (lib/settle.ts, lib/skip-travel.ts): unkeyed, the fold jumped
      // into a skipped row's place while that row was still fading (Kirby, 2026-12-17).
      data-settle-key={reorderKey}
      data-settle-role="frame"
      data-movable={movable ? 'true' : undefined}
      className={cn(isDragging && 'drag-source')}
    >
      <ContainerContextMenu kind="project" id={project.id}>
        {/* As the routine fold: a click anywhere on the row folds it; the
            keyboard has the two real buttons inside. */}
        <div
          data-testid="project-fold-head"
          // Folds while the cached planner shows (lib/preview-edit-gate.ts):
          // only the view changes. The name inside stays shut, as containers do.
          data-preview-ok="fold"
          {...headProps}
          onClick={() => {
            if (!justDragged()) toggle();
          }}
          className={cn(
            'group relative flex w-full cursor-pointer items-center gap-3 rounded-[5px] px-2 outline-none hover:bg-accent focus-within:bg-accent',
            compact ? 'py-1' : 'py-1.5',
          )}
        >
          {movable && <FoldGrip />}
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
            {!quiet && (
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
            )}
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
              data-preview-ok="tap"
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
            {!compact && !quiet && !open && next && (
              <span data-testid="project-fold-next" className="min-w-0 truncate text-xs text-muted-foreground/70">
                Next <span className="font-medium text-muted-foreground">{next.item.title}</span>
              </span>
            )}
            {!quiet && !open && block && total === 0 && (
              <span data-testid="project-fold-empty" className="min-w-0 truncate text-xs text-muted-foreground/70">
                empty
              </span>
            )}
          </div>
          {hours && (
            <MetaText testId="project-fold-block" className="shrink-0 whitespace-nowrap" tooltip={{ label: 'Time block' }}>
              {hours}
            </MetaText>
          )}
          {quiet && !hours && (
            <span
              data-testid="project-fold-count"
              className="font-num ml-auto shrink-0 text-xs text-muted-foreground/70 tabular-nums"
            >
              {countText}
            </span>
          )}
          {!compact && !quiet && (
            <span className={cn('flex w-12 flex-shrink-0 justify-end whitespace-nowrap', !hours && 'ml-auto')}>
              <MetaText testId="project-fold-left" className="text-right">
                {finished ? 'done' : minutesLeft ? `${formatDuration(minutesLeft)} left` : ''}
              </MetaText>
            </span>
          )}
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
                {compact ? (
                  <TaskRow row={row as never} date={date} density="compact" />
                ) : (
                  <TaskRow row={row as never} date={date} />
                )}
              </div>
            ))}
            {/* Skipped today: one row of chips at the foot, as in a routine. */}
            {skippedRows.length > 0 && (
              <div className="group/member relative">
                <span
                  aria-hidden
                  className="bg-border pointer-events-none absolute inset-y-0 -left-2 w-px group-first/member:top-1 group-last/member:bottom-1"
                />
                <SkippedStepsRow rows={skippedRows as never} dateStr={dateStr} date={date ?? selectedDate} owner={reorderKey} />
              </div>
            )}
            {block && <BlockOffers project={project} rows={rows} dateStr={dateStr} />}
          </div>
        </ReorderSection>
      )}
    </div>
  );
}

/** A task's length on the grid: its own, or its type's fallback. */
function minutesOf(item: { type?: string; duration?: number }): number {
  return item.duration ?? getItemTypeConfig(item.type ?? 'task').schedule.defaultBlockMinutes;
}

/** One stretch of the fold's rail beside a row, as the members draw theirs. */
function RailStretch() {
  return (
    <span
      aria-hidden
      className="bg-border pointer-events-none absolute inset-y-0 -left-2 w-px group-first/member:top-1 group-last/member:bottom-1"
    />
  );
}

/**
 * Under an open block's rows: the project's other open tasks as two ghost
 * rows (a hatched box in the checkbox's column, the title muted, "→ in" on
 * hover), "+N more" for a picker of all of them, and an add row. Lined up
 * with the rows above, box under box (Kirby, 2026-12-10).
 */
function BlockOffers({
  project,
  rows,
  dateStr,
}: {
  project: Project;
  rows: readonly SortableRow[];
  dateStr: string;
}) {
  const { todayStr } = useToday();
  const { items, moveIn } = usePlannerStore(
    useShallow((s) => ({ items: s.items, moveIn: s.moveTasksToProjectBlock })),
  );
  const candidates = useMemo(
    () =>
      blockCandidates(items as unknown as (Task & { type: string })[], project, dateStr, (a, b) =>
        sameContainerName('project', a, b),
      ),
    [items, project, dateStr],
  );
  if (dateStr < todayStr) return null;

  const room = blockRoom(
    project,
    rows
      .filter((r) => (r.item as Task).inProjectBlock && !isRowSkippedOn(r, dateStr) && !foldProgress([r], dateStr).done)
      .map((r) => minutesOf(r.item as never)),
  );
  const fallback = getItemTypeConfig('task').schedule.defaultBlockMinutes;
  const ghosts = pickGhosts(candidates, room, fallback);
  const more = candidates.length - ghosts.length;
  const put = (id: string) => moveIn([id], dateStr);

  return (
    <>
      {ghosts.map((t) => (
        <div key={t.id} className="group/member relative">
          <RailStretch />
          <div
            data-testid="block-ghost"
            data-item-id={t.id}
            className="group/ghost flex w-full items-center gap-3 rounded-[5px] px-2 py-1.5 hover:bg-accent"
          >
            <span
              aria-hidden
              className="h-4 w-4 flex-shrink-0 rounded-[5px] inset-ring inset-ring-border bg-[repeating-linear-gradient(135deg,transparent_0_3px,var(--border)_3px_4px)]"
            />
            <span className="min-w-0 flex-1 truncate font-content text-content text-muted-foreground">{t.title}</span>
            <button
              type="button"
              data-testid="block-ghost-in"
              onClick={() => put(t.id)}
              aria-label={`Move ${t.title} into the ${project.name} block`}
              className="shrink-0 rounded-[5px] px-1.5 py-0.5 text-xs text-muted-foreground inset-ring inset-ring-border outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/ghost:opacity-100"
            >
              → in
            </button>
            <span className="flex w-12 flex-shrink-0 justify-end">
              <MetaText>{formatDuration(minutesOf(t))}</MetaText>
            </span>
          </div>
        </div>
      ))}
      {more > 0 && (
        <div className="group/member relative">
          <RailStretch />
          <BlockPicker project={project} candidates={candidates} room={room} fallback={fallback} onPick={put}>
            <button
              type="button"
              data-testid="block-more"
              className="flex w-full items-center gap-3 rounded-[5px] px-2 py-1.5 text-left text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
            >
              <Plus aria-hidden className="h-4 w-4 flex-shrink-0 p-0.5" />
              {more} more {project.name} task{more === 1 ? '' : 's'}
            </button>
          </BlockPicker>
        </div>
      )}
      <div className="group/member relative">
        <RailStretch />
        <AddRow
          target={{
            kind: 'row',
            scope: rowScope(`block:${project.id}`, dateStr),
            dateStr,
            bucket: project.timeBucket ?? 'anytime',
            type: 'task',
            project: project.name,
            inBlock: true,
          }}
          persistent
          placeholder="Add a task for this block"
        />
      </div>
    </>
  );
}

/** Every candidate, those that fit the room first, with a filter. */
function BlockPicker({
  project,
  candidates,
  room,
  fallback,
  onPick,
  children,
}: {
  project: Project;
  candidates: readonly (Task & { type: string })[];
  room: number;
  fallback: number;
  onPick: (id: string) => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const len = (t: Task) => t.duration ?? fallback;
  const shown = candidates.filter((t) => t.title.toLowerCase().includes(q.trim().toLowerCase()));
  const fits = shown.filter((t) => len(t) <= room);
  const longer = shown.filter((t) => len(t) > room);
  const pick = (id: string) => {
    onPick(id);
    setOpen(false);
    setQ('');
  };
  const list = (label: string, ts: typeof shown) =>
    ts.length > 0 && (
      <div>
        <p className="px-2 pt-1.5 pb-0.5 text-2xs text-muted-foreground/70">{label}</p>
        {ts.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid="block-pick"
            onClick={() => pick(t.id)}
            className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <span className="min-w-0 flex-1 truncate">{t.title}</span>
            <MetaText>{formatDuration(len(t))}</MetaText>
          </button>
        ))}
      </div>
    );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-1.5" data-testid="block-picker">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && shown[0]) pick((fits[0] ?? shown[0]).id);
          }}
          placeholder={`Find a ${project.name} task`}
          className="mb-1 w-full rounded-[5px] bg-accent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground/70"
        />
        <div className="max-h-72 overflow-y-auto">
          {list(room ? `Fits the ${formatDuration(room)} left` : 'The block is full', fits)}
          {list('Longer than the time left', longer)}
          {shown.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No match</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
