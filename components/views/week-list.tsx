'use client';

import { useShallow } from 'zustand/react/shallow';
import { useMemo } from 'react';
import { format, startOfWeek, addDays, isToday, isSameDay } from 'date-fns';
import { Plus } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { GroupSection } from '@/components/primitives/group-section';
import { TaskRow, type RowItem } from '@/components/primitives/task-row';
import { SkippedShelf, takeSkipped } from '@/components/planner/skipped-shelf';
import { RoutineFold } from '@/components/planner/routine-fold';
import { foldRoutines, routinesFoldingUnder } from '@/lib/routine-fold';
import { foldBlocks } from '@/lib/project-fold';
import { ProjectFold } from '@/components/planner/project-fold';
import { useFoldingRoutines } from '@/lib/planner-shows';
import { useDayItems } from '@/hooks/use-day-items';
import { usePlannerStore } from '@/lib/planner-store';
import { flattenDayRows } from '@/lib/day-items';
import { toDateStr } from '@/lib/recurrence';
import { groupRows } from '@/lib/grouping';
import { inPlannerOrder, placeAmongRows, reorderAllowed } from '@/lib/reorder';
import { ReorderSection } from '@/components/primitives/reorder-section';
import { orderRows } from '@/lib/sort-rows';
import { useSinkHold } from '@/hooks/use-sink-hold';
import { useViewStore } from '@/lib/view-store';
import { useCanvasGroupBy } from '@/lib/extension-gates';
import { ListDropZone } from '@/components/views/list-drop-zone';
import { AddRow } from '@/components/planner/slot-composer';
import { rowScope, useSlotComposer, type SlotTarget } from '@/lib/slot-add';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { PHONE_EMPTY_DAY } from '@/lib/phone-empty';

/**
 * Week × List (P5c): the week as a stacked agenda — a date heading per day
 * with that day's rows beneath. Empty days collapse to a whisper.
 *
 * Each day is one drop target (`list:{date}`, components/views/list-drop-zone.tsx):
 * a braindump item lands on that day, and a row dragged to another day moves
 * there keeping its bucket and time.
 */

function DaySection({ date }: { date: Date }) {
  const day = useDayItems(date);
  const { selectedDate, setSelectedDate, routines, seasons, goals, projects, userTimezone } =
    usePlannerStore(useShallow((s) => ({ selectedDate: s.selectedDate, setSelectedDate: s.setSelectedDate, routines: s.routines, seasons: s.seasons, goals: s.goals, projects: s.projects, userTimezone: s.userTimezone })));
  const foldingRoutines = useFoldingRoutines();
  const groupBy = useCanvasGroupBy();
  const sortBy = useViewStore((s) => s.canvasSortBy);
  const selected = isSameDay(date, selectedDate);

  /**
   * Grouped, then sorted within each group — both post-derivation, never inside
   * deriveDayItems (see lib/sort-rows.ts).
   *
   * A week here is SEVEN independent lists, one per date heading, so both axes
   * apply per day: grouping by Project sections each day's own rows rather than
   * pulling the week into one partition. That is also why Week × List honours
   * ordering when Week × Schedule cannot — a day section has no time axis of its
   * own to contradict.
   *
   * The completed-sinks pass rides the same "seven independent lists" fact, and
   * takes THIS section's date rather than the store's `selectedDate`: a
   * recurring row's completion is per-date, so resolving all seven columns
   * against the selected day would sink Tuesday's tick in every column of the
   * week. Same rule TaskRow applies to its own per-date reads and writes below,
   * where `date` is passed for exactly this reason.
   *
   * Memoized on the date's identity, which `weekDays` below keeps stable, for
   * the reason Week × Buckets memoizes its own: `toDateStr` builds an uncached
   * Intl.DateTimeFormat per call, and this is seven sections re-running it on
   * every store change. Day × List and Day × Buckets resolve theirs unmemoized
   * because each pays for exactly one call per render — Day × Buckets already
   * threads one string down to all four cards rather than resolving per card.
   */
  const dateStr = useMemo(
    () => toDateStr(date, userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone),
    [date, userTimezone]
  );
  const { completedAs, rootRef } = useSinkHold<HTMLElement>();
  const isMobile = useIsMobile();
  const addHere = !isMobile;
  const addTarget = useMemo<Extract<SlotTarget, { kind: 'row' }>>(
    () => ({ kind: 'row', scope: rowScope('weeklist', dateStr), dateStr, bucket: 'anytime' }),
    [dateStr]
  );
  const adding = useSlotComposer((s) => s.target?.scope === addTarget.scope);
  const openComposer = useSlotComposer((s) => s.open);
  // In the user's own order, so rows can be dragged into a new one (lib/reorder.ts).
  const canReorder = reorderAllowed(sortBy, groupBy);
  const groups = groupRows(flattenDayRows(day), groupBy, { routines, seasons, goals }).map((g) => ({
    ...g,
    // A flat day is one list where tasks and habits share one order and move
    // among each other (lib/reorder.ts); a grouping keeps them apart.
    rows: orderRows(canReorder ? inPlannerOrder(g.rows, groupBy === 'none') : g.rows, sortBy, dateStr, completedAs),
  }));
  // A time block landing on an otherwise empty day still needs the flat
  // list it sits in (groupRows answers [] for no rows).
  const blockAlone = groupBy === 'none' && groups.length === 0 && day.recurringProjects.length > 0;
  if (blockAlone) groups.push({ key: '', label: '', rows: [] });
  // Skipped today leaves the day's list for its Skipped line (skipped-shelf.tsx);
  // a folding routine's member stays with its fold.
  const shelf: RowItem[] = [];
  // A grouping the user picked folds each routine inside the section its
  // members land in (none when grouped BY routine); only the flat list folds
  // a project's time block too.
  const groupedFolding = routinesFoldingUnder(groupBy, foldingRoutines);
  const sections = groups
    .map((g) => {
      // A project's time block folds its rows here too, empty or not (lib/project-fold.ts).
      const folded = g.label
        ? foldRoutines(g.rows, groupedFolding, dateStr, completedAs)
        : foldBlocks(
            foldRoutines(g.rows, foldingRoutines, dateStr, completedAs),
            projects,
            day.recurringProjects,
            dateStr,
            completedAs
          );
      // In the user's own order, a fold sits where its members sort and moves
      // among the rows as one (lib/reorder.ts placeAmongRows).
      const { kept, skipped } = takeSkipped(
        canReorder ? placeAmongRows(g.rows, folded, dateStr, completedAs) : folded,
        dateStr
      );
      shelf.push(...(skipped as RowItem[]));
      return { ...g, entries: kept };
    })
    .filter((g) => g.entries.length > 0 || (!g.label && blockAlone));

  return (
    // A settle frame (lib/settle.ts): a day whose list changed length moves
    // every day below it, and their rows ride each day's glide.
    <section ref={rootRef} data-settle-key={`day:${dateStr}`} data-settle-role="frame">
      <ListDropZone dateStr={dateStr} className="-mx-2 px-2 pb-1">
        <div className="group/dayhead mb-1 flex items-center gap-1">
          <button
            onClick={() => setSelectedDate(date)}
            className={cn(
              'flex items-baseline gap-2 rounded-[8px] px-2 py-1 transition-colors',
              // The picked day is a quiet grey pill (Kirby's "B", 2026-12-29), so
              // lime here means "today" and nothing else.
              selected ? 'bg-foreground/[0.06] dark:bg-foreground/[0.08]' : 'hover:bg-accent'
            )}
            title={`Select ${format(date, 'EEEE, MMMM d')}`}
          >
            <span className="text-base font-medium text-foreground">{format(date, 'EEEE')}</span>
            <span className="text-sm text-muted-foreground">{format(date, 'MMM d')}</span>
            {isToday(date) && (
              <span className="text-2xs font-medium uppercase tracking-wide day-today-word">today</span>
            )}
          </button>
          {addHere && !adding && (
            <button
              type="button"
              data-testid="week-list-add"
              aria-label={`Add to ${format(date, 'EEEE')}`}
              title={`Add to ${format(date, 'EEEE')}`}
              onClick={() => openComposer(addTarget)}
              // Hover-only on a pointer that can hover, like Week × Schedule's strip +.
              className="flex h-4 w-4 items-center justify-center rounded-[5px] border-[1.5px] border-muted-foreground/70 text-foreground/80 transition-[opacity,colors] hover:border-muted-foreground hover:bg-accent hover:text-foreground focus-visible:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover/dayhead:opacity-100"
            >
              <Plus className="h-2.5 w-2.5" aria-hidden />
            </button>
          )}
        </div>

        {day.totalCount === 0 && !blockAlone ? (
          <p
            className={cn(
              'px-2 pb-2',
              // The phone's empties are one plain line (Q1, lib/phone-empty.ts).
              isMobile ? 'text-[13px] text-muted-foreground' : 'font-serif text-sm italic text-muted-foreground/50'
            )}
          >
            {PHONE_EMPTY_DAY}
          </p>
        ) : (
          <div className="space-y-0 pl-2">
            {sections.map((g) => {
              // Rows and folds are put in order by hand, a fold as one. A
              // routine folds into one row (lib/routine-fold.ts), one day open
              // at a time, whatever the list is grouped by.
              const entries = g.entries;
              const body = (
                <ReorderSection
                  key={g.key || 'all'}
                  id={`weeklist:${dateStr}:${g.key || 'all'}`}
                  entries={entries}
                  dateStr={dateStr}
                  completedAs={completedAs}
                  enabled={canReorder}
                  mixed={!g.label}
                  className={g.label ? undefined : 'space-y-0'}
                >
                  {entries.map((e) =>
                    e.kind === 'row' ? (
                      <TaskRow key={e.row.item.id} row={e.row as never} date={date} />
                    ) : e.kind === 'project' ? (
                      <ProjectFold
                        key={`project:${e.project.id}`}
                        project={e.project}
                        rows={e.rows}
                        dateStr={dateStr}
                        canReorder={canReorder}
                        completedAs={completedAs}
                        block={e.block}
                        date={date}
                        perDay
                      />
                    ) : (
                      <RoutineFold
                        key={`routine:${e.routine.id}`}
                        routine={e.routine}
                        rows={e.rows}
                        dateStr={dateStr}
                        date={date}
                        perDay
                      />
                    )
                  )}
                </ReorderSection>
              );
              // 'none' comes back as one section with an empty label, which is
              // this view's own default look: a flat list under the date heading.
              return g.label ? (
                <GroupSection key={g.key} groupKey={g.key} label={g.label} gate={g.gate} variant="canvas">
                  {body}
                </GroupSection>
              ) : (
                body
              );
            })}
          </div>
        )}
        <SkippedShelf rows={shelf} moved={day.moved} paused={day.paused} dateStr={dateStr} date={date} className="ml-2 mt-1" />
        {adding && <AddRow target={addTarget} placeholder={`Add to ${format(date, 'EEEE')}`} />}
      </ListDropZone>
    </section>
  );
}

export function WeekList() {
  const { selectedDate, weekStartDay, navDirection } = usePlannerStore(useShallow((s) => ({ selectedDate: s.selectedDate, weekStartDay: s.weekStartDay, navDirection: s.navDirection })));

  const weekStartsOn = weekStartDay === 'monday' ? 1 : weekStartDay === 'saturday' ? 6 : 0;
  const weekDays = useMemo(() => {
    const start = startOfWeek(selectedDate, { weekStartsOn: weekStartsOn as 0 | 1 | 6 });
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [selectedDate, weekStartsOn]);

  return (
    <ScrollArea className="h-full flex-1">
      <div
        key={weekDays[0].toDateString()}
        className={cn(
          'canvas-container space-y-6 py-6 pb-20',
          navDirection && `animate-slide-in-from-${navDirection === 'left' ? 'right' : 'left'}`
        )}
      >
        {weekDays.map((day) => (
          <DaySection key={day.toDateString()} date={day} />
        ))}
      </div>
    </ScrollArea>
  );
}
