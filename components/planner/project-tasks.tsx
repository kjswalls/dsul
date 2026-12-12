'use client';

import { useMemo } from 'react';
import { SkipForward } from 'lucide-react';
import { usePlannerStore } from '@/lib/planner-store';
import { formatShort, useToday } from '@/lib/collections';
import { containerMemberIds } from '@/lib/container-schedule';
import { milestoneItemIds } from '@/lib/goals';
import { isCancelled, isDoneOn } from '@/lib/verb-gates';
import { canBulkClearProject, canBulkSetProject } from '@/lib/bulk-edit';
import { ROUTINE_TODAY_NEXT } from '@/lib/organize-copy';
import { cn } from '@/lib/utils';
import { ItemTick, animateItemCheck } from '@/components/primitives/item-check';
import { InlineAddRow } from '@/components/primitives/organizer-chips';
import { useWeekDotsFor } from '@/components/planner/schedule/schedule-views';
import { ItemMemberList } from '@/components/planner/organize/member-list';
import { useMemberActions, useVerbs } from '@/components/planner/organize/member-row-actions';
import type { OccurrenceState } from '@/lib/container-schedule';
import type { Item, Project } from '@/lib/planner-types';

const NOTHING_HIDDEN: ReadonlySet<string> = new Set();

function startOf(item: Item): string | undefined {
  return (item as { startDate?: string }).startDate || undefined;
}

/**
 * A project's members, not subtasks: those carry their parent's project but
 * no scheduling, and every row verb would be wrong for one. Held BY NAME
 * (items.project), folded as every project lookup is.
 */
export function useProjectMembers(project: Project): Item[] {
  const items = usePlannerStore((s) => s.items);
  return useMemo(() => {
    const ids = new Set(containerMemberIds({ kind: 'project', project }, items, []));
    return items.filter((i) => ids.has(i.id) && !(i as { parentItemId?: string }).parentItemId);
  }, [project, items]);
}

/**
 * How far a project has got, for the title's fill box: members done (today,
 * for a recurring one) of those not cancelled.
 */
export function useProjectProgress(project: Project): { done: number; total: number } {
  const members = useProjectMembers(project);
  const { todayStr } = useToday();
  const live = members.filter((i) => !isCancelled(i));
  return { done: live.filter((i) => isDoneOn(i, todayStr)).length, total: live.length };
}

/**
 * A project's tasks as ONE list, read like an item's subtasks (Kirby's pick
 * B, 2026-12-11): open work first, the first one marked "next"; done work
 * ticked under a quiet "Done" line; an "Add task…" row that files a new task
 * straight into the project. The same list in the rail's panel, Organize's
 * pane and the project's page.
 *
 * Dragged into the project's OWN order (`project.taskOrder`, migration 091),
 * never `items.order`, which is the planner's and would move the task on
 * Today. A task the order has not placed yet (new, or filed from elsewhere)
 * follows the placed ones, by its day with undated last. A drag stays on its
 * side of the "Done" line, and writes the whole list as drawn.
 */
export function ProjectTasks({
  project,
  testPrefix = 'project',
  onOpenItem,
  band = true,
}: {
  project: Project;
  testPrefix?: string;
  /** Where a title's plain click opens the task (the rail's container panel); else its page. */
  onOpenItem?: (item: Item) => void;
  /** The heading in the item panel's band dress, "Link existing" as an icon beside it. */
  band?: boolean;
}) {
  const goals = usePlannerStore((s) => s.goals);
  const setItemsProject = usePlannerStore((s) => s.setItemsProject);
  const updateProject = usePlannerStore((s) => s.updateProject);
  const addTask = usePlannerStore((s) => s.addTask);
  const { todayStr } = useToday();
  const milestoneIds = useMemo(() => milestoneItemIds(goals ?? []), [goals]);

  const projectMembers = useProjectMembers(project);
  const memberIds = projectMembers.map((i) => i.id);
  const week = useWeekDotsFor(memberIds, undefined, { block: project });
  const controls = useMemberActions({
    ownerName: project.name,
    onRemove: (id) => setItemsProject([id], undefined),
    removable: canBulkClearProject,
    todayState: week.todayState,
    inline: true,
  });

  const finished = (i: Item) => isDoneOn(i, todayStr) || isCancelled(i);
  const byDay = (a: Item, b: Item) => {
    const da = startOf(a);
    const db = startOf(b);
    if (da === db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return da < db ? -1 : 1;
  };
  const placed = new Map((project.taskOrder ?? []).map((id, n) => [id, n]));
  const inOrder = (a: Item, b: Item) => {
    const pa = placed.get(a.id);
    const pb = placed.get(b.id);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return byDay(a, b);
  };
  const open = projectMembers.filter((i) => !finished(i)).sort(inOrder);
  const closed = projectMembers.filter(finished).sort(inOrder);
  const members = [...open, ...closed];
  const drawnIds = members.map((i) => i.id);
  const placedNow = new Set(drawnIds);
  const nextId = open[0]?.id;
  const live = projectMembers.filter((i) => !isCancelled(i));
  const doneCount = live.filter((i) => isDoneOn(i, todayStr)).length;

  const meta = (item: Item) => {
    const day = startOf(item);
    if (!day) return { text: '', numeric: false };
    return { text: day === todayStr ? 'Today' : formatShort(day), numeric: day !== todayStr };
  };

  return (
    <ItemMemberList
      openItems
      band={band}
      onOpenItem={onOpenItem}
      capped={false}
      label="Tasks"
      ownerId={project.id}
      ownerName={project.name}
      // As drawn, so a drag hands back the list in its new order.
      memberIds={drawnIds}
      members={members}
      hiddenIds={NOTHING_HIDDEN}
      testPrefix={testPrefix}
      orderable
      divider={open.length > 0 && closed.length > 0 ? { beforeId: closed[0].id, label: 'Done' } : undefined}
      count={live.length > 0 ? `${doneCount} of ${live.length} done` : undefined}
      row={{
        leading: (item) => (
          <TaskBox
            item={item}
            state={week.todayState(item.id)}
            done={isDoneOn(item, todayStr)}
            todayStr={todayStr}
            milestoneIds={milestoneIds}
            testPrefix={testPrefix}
          />
        ),
        badge: (item) =>
          item.id === nextId ? (
            <span data-testid={`${testPrefix}-task-next`} className="text-muted-foreground shrink-0 text-2xs">
              {ROUTINE_TODAY_NEXT}
            </span>
          ) : null,
        meta,
        roomy: true,
        done: finished,
        ...controls,
      }}
      removable={canBulkClearProject}
      // What setItemsProject will actually accept, and nothing already filed
      // elsewhere: linking would re-file it without a word.
      eligible={(i) =>
        canBulkSetProject(i) &&
        !(i as { parentItemId?: string }).parentItemId &&
        !(i as { project?: string }).project
      }
      pickerHint="Items not yet in a project."
      emptyPoolLabel="Everything is already filed somewhere. Move items from their own project."
      // The same ids in a new order is a drag: the project's own order. Any
      // other change is membership, the item's own `project` field, so linking
      // and removing are re-files: setItemsProject, which also brings a task
      // out of the old block it was parked in.
      onChange={(next) => {
        if (next.length === drawnIds.length && next.every((id) => placedNow.has(id))) {
          if (next.some((id, n) => id !== drawnIds[n])) updateProject(project.id, { taskOrder: next });
          return;
        }
        const before = new Set(memberIds);
        const after = new Set(next);
        const added = next.filter((id) => !before.has(id));
        const removed = memberIds.filter((id) => !after.has(id));
        if (added.length) setItemsProject(added, project.name);
        if (removed.length) setItemsProject(removed, undefined);
      }}
      footer={
        <InlineAddRow
          placeholder="Add task…"
          testIdPrefix={`${testPrefix}-new-task`}
          onAdd={(title) => addTask({ title, project: project.name })}
        />
      }
    />
  );
}

/**
 * A task's checkbox on the list: the item's own tick (useVerbs, the console
 * row's verb), so a recurring member ticks today, a skipped day unskips, and a
 * page left open past midnight refuses to write to a day it did not show.
 */
export function TaskBox({
  item,
  state,
  done,
  todayStr,
  milestoneIds,
  testPrefix,
}: {
  item: Item;
  state: OccurrenceState | undefined;
  done: boolean;
  todayStr: string;
  milestoneIds: ReadonlySet<string>;
  testPrefix: string;
}) {
  const v = useVerbs(item, state, todayStr, milestoneIds);
  const skipped = state === 'skipped';
  return (
    <button
      type="button"
      disabled={!v.tick}
      onClick={(e) => {
        animateItemCheck(e.currentTarget, done);
        v.tick?.run();
      }}
      aria-label={v.tick?.label ?? item.title}
      data-testid={`${testPrefix}-task-tick`}
      data-state={done ? 'done' : skipped ? 'skipped' : 'open'}
      className={cn(
        'relative flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] inset-ring transition-[background-color,box-shadow] disabled:cursor-default',
        done
          ? 'inset-ring-check-fill bg-check-fill shadow-[var(--check-shadow)]'
          : 'inset-ring-muted-foreground/45 bg-surface-3 hover:inset-ring-muted-foreground'
      )}
    >
      {done && <ItemTick />}
      {skipped && <SkipForward className="text-muted-foreground h-2.5 w-2.5" />}
    </button>
  );
}
