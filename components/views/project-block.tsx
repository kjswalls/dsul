'use client';

import { useDroppable } from '@dnd-kit/core';
import { useShallow } from 'zustand/react/shallow';
import { ProjectFold } from '@/components/planner/project-fold';
import { usePlannerStore } from '@/lib/planner-store';
import { toDateStr } from '@/lib/recurrence';
import { sameContainerName } from '@/lib/container-registry';
import type { Task, Project } from '@/lib/planner-types';
import { BUCKET_ORDER, type DayItems } from '@/lib/day-items';
import { cn } from '@/lib/utils';
import { useViewStore } from '@/lib/view-store';
import { LANE_PX } from '@/lib/schedule-constants';
import { isRowCompletedOn, isRowSkippedOn, type CompletedAs } from '@/lib/sort-rows';

const settled: CompletedAs = (row, d) => isRowCompletedOn(row, d) || isRowSkippedOn(row, d);

/**
 * A project's time block in Day and Week × Buckets: the same fold row it is in
 * every other view (Kirby, 2026-12-11, "the same fold row in all the views"),
 * holding the tasks filed into the block on this day, its hours on the rail,
 * "empty" when nothing is in it, and, open, the project's other tasks to pull
 * in (components/planner/project-fold.tsx). The plate with its dashed
 * "No tasks for this project yet" box is gone.
 *
 * Still a drop target: `projectblock:{date}:{name}` per lib/dnd/CONTRACT.md,
 * so a task of the same project dragged onto the row lands in the block. The
 * date keeps the id unique when a block renders in every week column.
 */
interface ProjectBlockProps {
  project: Project;
  /** The bucket's tasks; those of this project in the block are its rows. */
  tasks: Task[];
  activeId?: string | null;
  /** The day this block is rendered for (week columns); defaults to the selected day. */
  date?: Date;
  /** Week columns keep one day's block open at a time. */
  perDay?: boolean;
  /** A narrow column's row: box and name only. */
  compact?: boolean;
}

export function ProjectBlock({ project, tasks, activeId, date, perDay = false, compact = false }: ProjectBlockProps) {
  const { items, selectedDate, userTimezone } = usePlannerStore(
    useShallow((s) => ({ items: s.items, selectedDate: s.selectedDate, userTimezone: s.userTimezone }))
  );
  const timezone = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateStr = toDateStr(date ?? selectedDate, timezone);
  const dropId = `projectblock:${dateStr}:${project.name}`;
  const { isOver, setNodeRef } = useDroppable({ id: dropId });
  const dragged = activeId ? (items.find((i) => i.id === activeId) as Task | undefined) : undefined;
  const canAcceptDrop = !!dragged?.project && sameContainerName('project', dragged.project, project.name);

  const rows = tasks
    .filter((t) => t.inProjectBlock && !!t.project && sameContainerName('project', t.project, project.name))
    .map((item) => ({ itemType: 'task' as const, item }));

  return (
    <div
      ref={setNodeRef}
      data-testid="project-block"
      data-dnd-id={dropId}
      data-dnd-over={isOver ? 'true' : 'false'}
      // A block only accepts a task whose project matches, so a test asserting
      // the reject path needs to see the distinction.
      data-dnd-accepts={canAcceptDrop ? 'true' : 'false'}
      // A settle frame (lib/settle.ts). By id, not by the name the droppable
      // uses: a rename elsewhere is the same block, retitled.
      data-settle-key={`project:${project.id}`}
      data-settle-role="frame"
      className={cn(
        'rounded-[6px] transition-colors',
        isOver && canAcceptDrop && 'bg-[var(--bkt-tray-armed)]',
        isOver && !canAcceptDrop && 'bg-destructive/5'
      )}
    >
      <ProjectFold
        project={project}
        rows={rows}
        dateStr={dateStr}
        canReorder={false}
        completedAs={settled}
        block
        date={date}
        perDay={perDay}
        density={compact ? 'compact' : 'default'}
      />
    </div>
  );
}

/** A project's block on one day's hour grid: where it sits and what is in it. */
export interface GridBlock {
  project: Project;
  startMin: number;
  duration: number;
  tasks: Task[];
}

/** The overlap pass's id for a block, beside the items' own ids. */
export const gridBlockId = (b: { project: Pick<Project, 'id'> }) => `block:${b.project.id}`;

/**
 * A project's time block on Day and Week × Schedule: the same fold row, on a
 * card at the block's hours (Kirby's pick A, 2026-12-10). It used to be its
 * tasks tiled side by side at the project's time, and nothing at all while
 * the block was empty. The card is as tall as the block; open, it grows down
 * over the hours below and floats above them (a week column opens it wider
 * than the column, as a card beside the day). It does not move: the block's
 * time is the project's, set on the project.
 */
export function ScheduleProjectBlock({
  block,
  date,
  top,
  height,
  left,
  right,
  activeId,
  variant = 'day',
}: {
  block: GridBlock;
  date: Date;
  top: number;
  height: number;
  /** The overlap pass's horizontal band, when something shares the hours. */
  left?: string;
  right?: string;
  activeId?: string | null;
  variant?: 'day' | 'week';
}) {
  const week = variant === 'week';
  const tz = usePlannerStore((s) => s.userTimezone) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateStr = toDateStr(date, tz);
  // ProjectFold's own key (a week column's is per day).
  const foldKey = week ? `project:${block.project.id}@${dateStr}` : `project:${block.project.id}`;
  const open = useViewStore((s) => s.openRoutineFolds.includes(foldKey));
  const color = usePlannerStore((s) => s.getProjectColor(block.project.name));
  return (
    <div
      data-testid="schedule-project-block"
      data-project-id={block.project.id}
      className={cn('pointer-events-auto absolute', left === undefined && 'left-0 right-1', open ? 'z-30' : 'z-[2]')}
      style={{ top, minHeight: height, ...(left !== undefined ? { left, right } : null) }}
    >
      <div
        style={{ marginLeft: LANE_PX, minHeight: height }}
        className={cn(
          'relative overflow-hidden rounded-[8px] bg-[var(--bkt-block)] pl-[3px] shadow-[var(--bkt-block-shadow)]',
          open && week && 'w-[300px] max-w-[min(300px,80vw)]',
          open && 'shadow-lg'
        )}
      >
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-[3px]"
          style={{ background: color }}
        />
        <ProjectBlock
          project={block.project}
          tasks={block.tasks}
          activeId={activeId}
          date={date}
          perDay={week}
          compact={week && !open}
        />
      </div>
    </div>
  );
}


/** The blocks landing on a day, each with the tasks filed into it that day. */
export function deriveGridBlocks(day: DayItems): GridBlock[] {
  const tasks = BUCKET_ORDER.flatMap((b) => day.tasksByBucket[b]);
  return day.recurringProjects
    .filter((p) => !!p.startTime)
    .map((project) => {
      const [h, m] = project.startTime!.split(':').map(Number);
      return {
        project,
        startMin: h * 60 + (m || 0),
        duration: project.duration ?? 60,
        tasks: tasks.filter(
          (t) => t.inProjectBlock && !!t.project && sameContainerName('project', t.project, project.name)
        ),
      };
    });
}

/** A block's extent for the hour window and the overlap pass. */
export const gridBlockSpan = (b: GridBlock) => ({ id: gridBlockId(b), startMin: b.startMin, duration: b.duration, projectBlock: null });
