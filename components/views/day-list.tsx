'use client';

import { useShallow } from 'zustand/react/shallow';
import { GhostFold } from '@/components/planner/ghost-fold';
import { HomeScreenHint } from '@/components/mobile/home-screen-hint';
import { format } from 'date-fns';
import { useToday } from '@/lib/collections';
import { ScrollArea } from '@/components/ui/scroll-area';
import { GroupSection } from '@/components/primitives/group-section';
import { TaskRow } from '@/components/primitives/task-row';
import { useDayItems } from '@/hooks/use-day-items';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { useCanvasGroupBy, useCanvasUngrouped } from '@/lib/extension-gates';
import { flattenDayRows } from '@/lib/day-items';
import { toDateStr } from '@/lib/recurrence';
import { groupRows, type RowGroup } from '@/lib/grouping';
import { inPlannerOrder, placeAmongRows, reorderAllowed } from '@/lib/reorder';
import { ReorderSection } from '@/components/primitives/reorder-section';
import { orderRows } from '@/lib/sort-rows';
import { useSinkHold } from '@/hooks/use-sink-hold';
import { ListDropZone } from '@/components/views/list-drop-zone';
import { AddRow } from '@/components/planner/slot-composer';
import { rowScope } from '@/lib/slot-add';
import { useIsMobile } from '@/hooks/use-mobile';
import { useTodayDone } from '@/hooks/use-today-done';
import { PhoneEmptyDay } from '@/components/mobile/phone-empty';
import { PhoneDayDone } from '@/components/mobile/phone-day-done';
import { usePhoneListLanding } from '@/hooks/use-phone-list-landing';
import { LandingRow } from '@/components/sidebar/braindump';
import type { Task, HabitItem } from '@/lib/planner-types';
import { cn } from '@/lib/utils';
import { RoutineFold } from '@/components/planner/routine-fold';
import { foldRoutines, foldedItemIds, routinesFoldingUnder } from '@/lib/routine-fold';
import type { Routine } from '@/lib/planner-types';
import { ProjectFold } from '@/components/planner/project-fold';
import { PlannerBands } from '@/components/planner/planner-bands';
import { foldProjects } from '@/lib/project-fold';
import { SkippedShelf, takeSkipped } from '@/components/planner/skipped-shelf';
import { useFoldingRoutines, usePlannerShows } from '@/lib/planner-shows';

/**
 * Day × List (P5c): one flat, full-width list in slash-label groups (see
 * design/redesign/desktop_day_listView.png). Default grouping: HABITS /
 * TASKS / PROJECTS; canvasGroupBy overrides, and None ('ungrouped') is one flat list. Rows stay drag sources, and the
 * whole list is ONE drop target for this day (`list:{date}`, see
 * components/views/list-drop-zone.tsx) — no per-row zones, so a braindump item
 * dropped anywhere on it lands on this day.
 */

export type ListRow = { itemType: 'task' | 'habit'; item: Task | HabitItem };

/**
 * This view's no-grouping look: HABITS / TASKS / PROJECTS.
 *
 * Local, not in lib/grouping.ts, because it is a presentation choice for this
 * one view rather than an answer to "group by what" — Week × List's 'none' is a
 * flat list, the braindump's is a flat list, and the shared core's `'none'` is
 * one unlabelled section so each surface can render its own.
 */
function defaultListGroups(
  rows: ListRow[],
  routines: readonly Routine[],
  blocks = false,
): RowGroup<ListRow>[] {
  // A routine that folds (lib/routine-fold.ts) folds whole into Habits, its
  // tasks included, so one routine is never split across two sections.
  const folded = foldedItemIds(rows, routines);
  const habits = rows.filter((r) => r.itemType === 'habit' || folded.has(r.item.id));
  const tasks = rows.filter((r) => r.itemType === 'task' && !folded.has(r.item.id));
  return [
    { key: 'Habits', label: 'Habits', rows: habits },
    { key: 'Tasks', label: 'Tasks', rows: tasks.filter((r) => !(r.item as Task).project) },
    { key: 'Projects', label: 'Projects', rows: tasks.filter((r) => (r.item as Task).project) },
    // Projects stays for a time block landing today, empty or not.
  ].filter((g) => g.rows.length > 0 || (blocks && g.key === 'Projects'));
}

export function DayList() {
  const day = useDayItems();
  const { selectedDate, navDirection, routines, seasons, goals, projects, userTimezone } =
    usePlannerStore(useShallow((s) => ({ selectedDate: s.selectedDate, navDirection: s.navDirection, routines: s.routines, seasons: s.seasons, goals: s.goals, projects: s.projects, userTimezone: s.userTimezone })));
  // Display › On the planner: routines fold only while Routines is on, and
  // the Projects section folds by project while Projects is.
  const foldingRoutines = useFoldingRoutines();
  const shows = usePlannerShows();
  const canvasGroupBy = useCanvasGroupBy();
  // None, picked on purpose: one flat list instead of Habits / Tasks / Projects.
  const ungrouped = useCanvasUngrouped();
  const sortBy = useViewStore((s) => s.canvasSortBy);
  const { completedAs, rootRef } = useSinkHold();

  /**
   * Sorted WITHIN each group, after grouping — the two axes are independent and
   * grouping owns the outer order.
   *
   * 'default' returns the same array, so routine grouping keeps the routine's
   * own sequence (routine_items.sort_order, the only place that order is visible
   * outside the manager). An explicit Ordering overrides it, which is the right
   * precedence: the user asked for it on this surface, now.
   *
   * `orderRows` then sinks finished rows to the foot of each group. Safe on the
   * WHOLE list here, unlike Day × Buckets: this layout has no per-row drop zones
   * at all (the one `list:{date}` target is the whole day), so nothing resolves
   * a drop against a neighbour's time and there is no timed spine to contradict.
   *
   * The day is resolved in the USER's zone, the same conversion TaskRow makes
   * for its own `completed` — a recurring row's completion is per-date, so
   * reading it against the browser's zone would sink today's tick a day early
   * or late for anyone east or west of it.
   */
  const dateStr = toDateStr(selectedDate, userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const isMobile = useIsMobile();
  // A row from the phone's Braindump drawer, held over this list: drawn where
  // it will sort once dropped (hooks/use-phone-list-landing.ts). Never on the
  // desktop.
  const { landing, onLit } = usePhoneListLanding(dateStr, isMobile);
  // Today cleared, on the phone: "That's the day." with the rows folded
  // (components/mobile/phone-day-done.tsx). Not while a drawer row is held
  // over the list, whose landing line must show where it goes.
  // Today in the account's timezone, as useTodayDone counts it (not the
  // device's, which isToday would ask).
  const { todayStr } = useToday();
  const todayDone = useTodayDone(isMobile && !landing && dateStr === todayStr);
  const phoneDone = todayDone;
  const dayRows = flattenDayRows(day);
  const rows: ListRow[] = landing ? [...dayRows, { itemType: 'task', item: landing }] : dayRows;
  // In the user's own order, so rows can be dragged into a new one (lib/reorder.ts).
  const canReorder = reorderAllowed(sortBy, canvasGroupBy);
  const addHere = !isMobile;
  const defaultLook = canvasGroupBy === 'none' && !ungrouped;
  const groups = (
    defaultLook
      ? defaultListGroups(rows, foldingRoutines, day.recurringProjects.length > 0)
      : groupRows(rows, canvasGroupBy, { routines, seasons, goals })
  ).map((g) => ({
    ...g,
    // None, picked on purpose, is one list where tasks and habits share one
    // order and move among each other (lib/reorder.ts).
    rows: orderRows(canReorder ? inPlannerOrder(g.rows, ungrouped) : g.rows, sortBy, dateStr, completedAs),
  }));

  // Each group's entries, folded, with its skipped loose rows taken out: those
  // gather in one shelf at the foot of the day (components/planner/skipped-shelf.tsx).
  const shelf: ListRow[] = [];
  const sections = groups
    .map((g) => {
      // A routine folds wherever its members land: the default look's
      // Habits section, the flat list, and every section of a grouping the
      // user picked, except grouping BY routine, whose sections are the
      // routines (lib/routine-fold.ts's routinesFoldingUnder).
      const folded:
        | ReturnType<typeof foldRoutines<ListRow>>
        | ReturnType<typeof foldProjects<ListRow>> =
        defaultLook && g.key === 'Projects'
          ? // A time block folds whatever Projects says (lib/project-fold.ts).
            foldProjects(g.rows, projects, dateStr, completedAs, {
              blocks: day.recurringProjects,
              foldAll: shows.projects,
            })
          : foldRoutines(g.rows, routinesFoldingUnder(canvasGroupBy, foldingRoutines), dateStr, completedAs);
      // In the user's own order, a fold sits where its members sort and moves
      // among the rows as one (lib/reorder.ts placeAmongRows).
      const placed = canReorder
        ? placeAmongRows<(typeof folded)[number]>(g.rows, folded as (typeof folded)[number][], dateStr, completedAs)
        : folded;
      const { kept, skipped } = takeSkipped<(typeof folded)[number]>(placed, dateStr);
      shelf.push(...skipped);
      return { ...g, entries: kept };
    })
    // A section left holding only skips says nothing on its own.
    .filter((g) => g.entries.length > 0);

  const sectionRows = sections.map((g) => {
    const entries = g.entries;
    // Rows and folds are put in order by hand, a fold as one (its members'
    // order among themselves is the routine's, set in the fold).
    // The landing preview is not a row of the list: it never takes
    // part in reordering (it is the dragged item's own id).
    const movers = entries.filter((e) => e.kind !== 'row' || e.row.item.id !== landing?.id);
    return (
      <GroupSection key={g.key} groupKey={g.key} label={g.label} gate={g.gate} variant="canvas">
        <ReorderSection
          id={`list:${dateStr}:${g.key}`}
          entries={movers}
          dateStr={dateStr}
          completedAs={completedAs}
          enabled={canReorder}
          mixed={ungrouped}
        >
          {entries.map((e) =>
            e.kind === 'row' ? (
              e.row.item.id === landing?.id ? (
                <LandingRow key={`landing:${landing.id}`} title={landing.title} reveal testId="list-landing" />
              ) : (
                <TaskRow key={e.row.item.id} row={e.row as never} />
              )
            ) : e.kind === 'routine' ? (
              <RoutineFold key={`routine:${e.routine.id}`} routine={e.routine} rows={e.rows} dateStr={dateStr} />
            ) : (
              <ProjectFold
                key={`project:${e.project.id}`}
                project={e.project}
                rows={e.rows}
                dateStr={dateStr}
                canReorder={canReorder}
                completedAs={completedAs}
                block={e.block}
              />
            )
          )}
        </ReorderSection>
      </GroupSection>
    );
  });

  return (
    <ScrollArea data-m-bounce="" className="h-full flex-1">
      <div
        ref={rootRef}
        key={selectedDate.toDateString()}
        className={cn(
          'canvas-container space-y-5 py-6 pb-20',
          // A stacking context of its own, so the day-done glow (-z-10) sits
          // behind every row above it (leftovers, bands, the home-screen hint).
          phoneDone !== null && 'relative isolate',
          navDirection && `animate-slide-in-from-${navDirection === 'left' ? 'right' : 'left'}`
        )}
      >
        {/* The phone's home-screen hint, in a Safari tab only (phase 7). */}
        <HomeScreenHint dateStr={dateStr} />
        {/* Seasons on today and goals due this week, when switched on. */}
        <PlannerBands dateStr={dateStr} />
        {/* Left from earlier days, on today only (components/planner/ghost-fold.tsx). */}
        <GhostFold dateStr={dateStr} />
        {/* The floor gives an empty or short day a target worth aiming at;
            the negative margin lets the drop tint breathe past the rows. */}
        <ListDropZone dateStr={dateStr} onLit={onLit} className="-mx-2 min-h-[50vh] px-2">
          {/* The groups keep their 20px apart; the add row does not take it.
              It sits flush under the last row, where the next one will land
              (the quick-add round's one spacing rule). */}
          <div className="space-y-5">
            {day.totalCount === 0 && !landing &&
            !(defaultLook && day.recurringProjects.length) ? (
              isMobile ? (
                <PhoneEmptyDay />
              ) : (
                <div className="py-16 text-center">
                  <p className="font-serif text-lg italic text-muted-foreground">
                    Nothing planned for {format(selectedDate, 'EEEE')} yet.
                  </p>
                </div>
              )
            ) : (
              phoneDone !== null ? (
                <PhoneDayDone count={phoneDone}>{sectionRows}</PhoneDayDone>
              ) : (
                sectionRows
              )
            )}
          </div>
          {/* The day's own add line, at its end like the braindump's. Pointer
              surfaces only: the phone keeps its capture bar. */}
          {addHere && (
            <AddRow
              persistent
              target={{ kind: 'row', scope: rowScope('list', dateStr), dateStr, bucket: 'anytime' }}
              placeholder={`Add to ${format(selectedDate, 'EEEE')}`}
            />
          )}
          {/* Skipped today, and paused routines: lines of chips at the foot of the day. */}
          <SkippedShelf
            rows={shelf as never}
            moved={day.moved}
            paused={day.paused}
            dateStr={dateStr}
            date={selectedDate}
            className="mt-5"
          />
        </ListDropZone>
      </div>
    </ScrollArea>
  );
}
