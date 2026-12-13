'use client';

import { useShallow } from 'zustand/react/shallow';
import { GhostFold } from '@/components/planner/ghost-fold';
import { HomeScreenHint } from '@/components/mobile/home-screen-hint';
import { PlannerBands } from '@/components/planner/planner-bands';
import { useDroppable } from '@dnd-kit/core';
import { ScrollArea } from '@/components/ui/scroll-area';
import { BUCKET_META, BucketCard, bucketGap } from '@/components/primitives/bucket-card';
import { AddRow } from '@/components/planner/slot-composer';
import { rowScope } from '@/lib/slot-add';
import { useIsMobile } from '@/hooks/use-mobile';
import { GroupSection } from '@/components/primitives/group-section';
import { TaskRow, type RowItem } from '@/components/primitives/task-row';
import { SkippedShelf } from '@/components/planner/skipped-shelf';
import { ProjectBlock } from '@/components/views/project-block';
import { useCurrentBucket } from '@/hooks/use-current-bucket';
import { useDayItems } from '@/hooks/use-day-items';
import { usePlannerStore } from '@/lib/planner-store';
import { useDragStore } from '@/lib/drag-store';
import { isDropTargetOffered } from '@/lib/dnd/drop-targets';
import { useViewStore, type BucketStyle } from '@/lib/view-store';
import { useCanvasGroupBy } from '@/lib/extension-gates';
import { openAddDialog } from '@/lib/ui-store';
import { BUCKET_ORDER } from '@/lib/day-items';
import { groupRows, type GroupableRow, type RowGroup } from '@/lib/grouping';
import { groupBySupport } from '@/lib/view-options';
import { isRowSkippedOn, sinkCompleted } from '@/lib/sort-rows';
import { RoutineFold } from '@/components/planner/routine-fold';
import { foldRoutines, foldedItemIds, gatherFoldedByBucket } from '@/lib/routine-fold';
import { useFoldingRoutines } from '@/lib/planner-shows';
import type { Routine } from '@/lib/planner-types';
import { reorderAllowed } from '@/lib/reorder';
import { ReorderSection } from '@/components/primitives/reorder-section';
import { useSinkHold } from '@/hooks/use-sink-hold';
import { toDateStr } from '@/lib/recurrence';
import type { Task, HabitItem, Project, TimeBucket } from '@/lib/planner-types';
import { cn } from '@/lib/utils';
import { Fragment, useMemo } from 'react';
import { PartNext, PartStop } from '@/components/mobile/part-line';
import { partAfter, partPreview, type PhonePart } from '@/lib/phone-today';
import { PhoneEmptyDay } from '@/components/mobile/phone-empty';
import { PhoneDayDone } from '@/components/mobile/phone-day-done';
import { useToday } from '@/lib/collections';
import { useTodayDone } from '@/hooks/use-today-done';
import { formatClock } from '@/lib/time-text';

/**
 * Day × Buckets — the default canvas view, rewritten on the primitives
 * (P5a). DnD droppable ids follow lib/dnd/CONTRACT.md exactly:
 *   {bucket}                      whole-card highlight + fallback drop
 *   unscheduled:{bucket}          untimed section (drop → no time)
 *   scheduled:{bucket}:{pos}:{refType}:{refId} + scheduled:{bucket}:empty
 *   spine:{bucket}:{above|below}:{itemId}   the same gap box, for a finger:
 *                                 assigns the bucket, no time (drop-targets.ts)
 */

/**
 * The gap between two timed rows: ONE box, two meanings, chosen by input type.
 *
 * A cursor gets `scheduled:{bucket}:{before|after}:{ref}` — schedule at that
 * row's time ±30 min, unchanged in every respect. A finger gets
 * `spine:{bucket}:{above|below}:{id}` — assign this bucket, no time. Which of
 * the two is offered is not decided here; it is `OFFERED_TO` in
 * lib/dnd/drop-targets.ts, and this component just asks. The input comes from
 * the drag store, i.e. from the activator event of the gesture actually in
 * progress — never a media query, so a touchscreen laptop's mouse keeps the
 * timed sliver while the same machine's finger does not.
 *
 * SUBSTITUTING rather than dropping the box is load-bearing, and the reason is
 * geometric. Collision is `closestCenter`, which compares centres and not
 * containment, so these boxes are what give the timed spine a droppable centre
 * every ~44px. Mount nothing for touch and the lowest centre a tall bucket card
 * owns becomes the card's own middle — everything below the midpoint between
 * that and the next card's centre then resolves to the NEXT BUCKET, which is a
 * silent wrong-bucket write in the view whose whole job is bucket placement.
 * Same box, same rect, same centre: touch geometry is main's, to the pixel, and
 * only the command changes. `tests/unit/dnd-touch-drop-geometry.test.tsx` holds
 * the band shut.
 */
function TimedGapDropZone({
  bucket,
  position,
  refType,
  refId,
  isActive,
}: {
  bucket: TimeBucket;
  position: 'before' | 'after';
  refType: 'task' | 'habit';
  refId: string;
  isActive: boolean;
}) {
  const sliverId = `scheduled:${bucket}:${position}:${refType}:${refId}`;
  const spineId = `spine:${bucket}:${position === 'before' ? 'above' : 'below'}:${refId}`;
  // Both registered unconditionally — hooks cannot be conditional, and a
  // droppable with no node attached has no rect, so the unused one cannot be
  // collided with. Exactly one is offered to any given input; the table is what
  // guarantees that, and a test asserts it.
  const sliver = useDroppable({ id: sliverId });
  const spine = useDroppable({ id: spineId });
  const input = useDragStore((s) => s.input);

  if (!isActive || !input) return null;
  const timed = isDropTargetOffered(sliverId, input);
  const zone = timed ? sliver : isDropTargetOffered(spineId, input) ? spine : null;
  if (!zone) return null;
  const { isOver, setNodeRef } = zone;

  return (
    <div
      ref={setNodeRef}
      // CONTRACT.md declares this droppable but it used to emit no DOM marker,
      // which made it both untestable and invisible to a test aiming nearby —
      // collision is closestCenter, so a drop meant for unscheduled:{bucket}
      // can silently resolve here instead and assign a TIME.
      data-dnd-id={timed ? sliverId : spineId}
      data-dnd-over={isOver ? 'true' : 'false'}
      // Identical geometry either way, hover included. That is deliberate: the
      // touch path must keep main's rects exactly, or the spine's centres move.
      className={cn('-my-0.5 flex h-2 items-center transition-all', isOver && 'my-1 h-6')}
    >
      {timed ? (
        /* A solid 2px rule, not a dashed box. The dashed rectangle was the only
           drop affordance in the view that looked nothing like the view; a rule
           where the row will land is the same gesture the schedule grid uses.
           Lime never takes alpha — see the NowMarker. */
        <span
          aria-hidden
          className={cn(
            'h-[2px] w-full rounded-[1px] transition-colors',
            isOver ? 'bg-primary' : 'bg-transparent'
          )}
        />
      ) : (
        /* Not a rule: this drop sets no time, so a line drawn between two rows
           would promise a position the row will not take. The armed tray fill
           is the affordance the empty-bucket tray already uses for "this bucket
           takes it, untimed". */
        <span
          aria-hidden
          className={cn(
            'h-full w-full rounded-md transition-colors',
            isOver ? 'bg-[var(--bkt-tray-armed)]' : 'bg-transparent'
          )}
        />
      )}
    </div>
  );
}

function EmptyBucketDropZone({ bucket }: { bucket: TimeBucket }) {
  const { isOver, setNodeRef } = useDroppable({ id: `scheduled:${bucket}:empty` });
  return (
    <div
      ref={setNodeRef}
      data-dnd-id={`scheduled:${bucket}:empty`}
      data-dnd-over={isOver ? 'true' : 'false'}
      // A step BELOW the slot it sits in, in every state, so it never flattens
      // into an armed bucket. --chip-well would be the token if the recessed
      // -container contract lands; against the open slot's 0.9737 / 0.1878 the
      // well reads at −0.016 / −0.019 either way.
      className={cn(
        'flex items-center justify-center rounded-lg transition-all',
        isOver ? 'h-12 bg-[var(--bkt-tray-armed)]' : 'h-10 bg-[color-mix(in_oklab,var(--bkt-tray),var(--surface-3)_55%)]'
      )}
    >
      {isOver ? (
        <span aria-hidden className="h-[2px] w-[calc(100%-24px)] rounded-[1px] bg-primary" />
      ) : (
        <span className="text-xs text-muted-foreground">Drop here to schedule with time</span>
      )}
    </div>
  );
}

interface DayBucketProps {
  bucket: TimeBucket;
  tasks: Task[];
  habits: HabitItem[];
  recurringProjects: Project[];
  activeId: string | null;
  isCurrent: boolean;
  variant: BucketStyle;
  /**
   * The rendered day, in the USER's zone. Threaded down rather than re-resolved
   * per card: a recurring row's completion is per-date, and `toDateStr` builds
   * an uncached Intl.DateTimeFormat per call (see the note in
   * hooks/use-day-items.ts) — four cards would pay for it four times to reach
   * the same answer.
   */
  dateStr: string;
  /** False on the phone's one-part view, where the part IS the screen. */
  collapsible?: boolean;
}

/**
 * This card's no-grouping look inside the untimed section: HABITS then TASKS.
 *
 * Local for the same reason Day × List's is — it is what this view renders when
 * nothing is grouped, not an answer to "group by what".
 */
function defaultBucketGroups(rows: GroupableRow[], routines: readonly Routine[]): RowGroup<GroupableRow>[] {
  // A routine that folds (lib/routine-fold.ts) folds whole into Habits, its
  // tasks included, as on Day × List.
  const folded = foldedItemIds(rows, routines);
  return [
    { key: 'Habits', label: 'Habits', rows: rows.filter((r) => r.itemType === 'habit' || folded.has(r.item.id)) },
    { key: 'Tasks', label: 'Tasks', rows: rows.filter((r) => r.itemType === 'task' && !folded.has(r.item.id)) },
  ].filter((g) => g.rows.length > 0);
}

function DayBucket({ bucket, tasks, habits, recurringProjects, activeId, isCurrent, variant, dateStr, collapsible = true }: DayBucketProps) {
  const canvasGroupBy = useCanvasGroupBy();
  const routines = usePlannerStore((s) => s.routines);
  const foldingRoutines = useFoldingRoutines();
  const seasons = usePlannerStore((s) => s.seasons);
  const goals = usePlannerStore((s) => s.goals);
  const dragging = !!activeId;

  // Whole-card droppable: highlight + fallback drop target (bare bucket id)
  const { isOver, setNodeRef: setBucketRef } = useDroppable({ id: bucket });
  const { isOver: isOverUnscheduled, setNodeRef: setUnscheduledRef } = useDroppable({
    id: `unscheduled:${bucket}`,
  });

  const untimedTasks = tasks.filter((t) => !t.startTime && !t.inProjectBlock);
  const timedTasks = tasks.filter((t) => t.startTime && !t.inProjectBlock);
  const untimedHabits = habits.filter((h) => !h.startTime);
  const timedHabits = habits.filter((h) => h.startTime);

  const totalItems = tasks.length + habits.length;
  // Each card ends in its own add row on a pointer surface (the quick-add
  // round), in place of the caption's +; the phone keeps the + and its
  // capture bar.
  const addHere = !useIsMobile();
  const defaultLook = !(canvasGroupBy !== 'none' && groupBySupport('day', 'buckets', canvasGroupBy).honoured);
  const hasUntimed = untimedTasks.length > 0 || untimedHabits.length > 0;
  const hasTimed = timedTasks.length > 0 || timedHabits.length > 0;
  const bucketProjects = recurringProjects.filter((p) => p.timeBucket === bucket);

  /**
   * The UNTIMED rows only — the timed spine below is never partitioned.
   *
   * `inferDropTime` resolves `scheduled:{bucket}:before|after:{type}:{id}` as
   * ±30 min from THAT row's own time (lib/dnd/CONTRACT.md), so "the gap above
   * row X" only means "just before X" while the row above X is earlier in the
   * day. Group the spine and a drop lands at a time that contradicts where the
   * row visibly went. `groupBySupport` states the same rule to the menu, which
   * puts "Untimed rows only" on the Grouping rail here.
   *
   * This used to honour 'project' and nothing else, so choosing Priority on
   * Buckets rendered identically to None with the trigger still counting it.
   */
  const untimedRows: GroupableRow[] = [
    ...untimedHabits.map((h) => ({ itemType: 'habit' as const, item: h })),
    ...untimedTasks.map((t) => ({ itemType: 'task' as const, item: t })),
  ];
  /**
   * Finished rows sink to the foot of each untimed section — the SAME half of
   * the card grouping already governs, and stopping at the same line for the
   * same reason.
   *
   * This is not the "sort control that silently governs half a card" that
   * lib/sort-rows.ts records as considered and rejected. That objection is about
   * a menu value claiming a surface and then reaching half of it. There is no
   * control here and nothing claimed; what the sink must not do is overwrite an
   * order the USER authored, and the two halves differ on exactly that. The
   * untimed section's order is "habits, then tasks, then whatever the derivation
   * emitted" — nobody chose it. The timed spine's order IS each row's own
   * `startTime`, which the user set and which `inferDropTime` reads back:
   * `scheduled:{bucket}:before|after:{type}:{id}` resolves to ±30 min from that
   * row's time (lib/dnd/CONTRACT.md), so a completed 9am row pushed below an
   * 11am one would make "drop above the 11am row" assign 10:30 — a time on the
   * far side of the row the pointer was actually above.
   *
   * So the spine keeps its clock and only the untimed rows move. A completed
   * timed row staying put is not the sink failing there; it is that the spine's
   * position already means something else.
   */
  const { completedAs, rootRef } = useSinkHold(setBucketRef);
  // Buckets has no Ordering control; the grouping alone decides whether the
  // untimed rows are in the user's own order (lib/reorder.ts). deriveDayItems
  // already sorts them by `order`.
  const canReorder = reorderAllowed('default', canvasGroupBy);
  const untimedGroups = (
    defaultLook
      ? defaultBucketGroups(untimedRows, foldingRoutines)
      : groupRows(untimedRows, canvasGroupBy, { routines, seasons, goals })
  ).map((g) => ({ ...g, rows: sinkCompleted(g.rows, dateStr, completedAs) }));

  // Timed rows flat, sorted by time (already time-sorted from deriveDayItems)
  const timedRows = [
    ...timedHabits.map((h) => ({ type: 'habit' as const, item: h, time: h.startTime! })),
    ...timedTasks.map((t) => ({ type: 'task' as const, item: t, time: t.startTime! })),
  ].sort((a, b) => a.time.localeCompare(b.time));

  return (
    <div
      ref={rootRef}
      data-dnd-bucket={bucket}
      data-dnd-id={bucket}
      // `isOver` on the bare bucket only — the untimed section reports its own
      // hover below, and a drag helper needs to know which of the two it is on
      // before it releases the pointer.
      data-dnd-over={isOver ? 'true' : 'false'}
    >
      <BucketCard
        bucket={bucket}
        count={totalItems}
        onAdd={addHere ? undefined : (b, type) => openAddDialog(type, b, usePlannerStore.getState().selectedDate)}
        isCurrent={isCurrent}
        isDropTarget={isOver || isOverUnscheduled}
        dragging={dragging}
        // With an add row an empty card is still a card: the row is its body.
        isEmpty={!addHere && totalItems === 0 && bucketProjects.length === 0}
        variant={variant}
        collapsible={collapsible}
        // What a shut card lists in its caption, in the order the open card
        // draws it: untimed rows (grouped and sunk), then project blocks, then
        // the timed spine.
        peek={[
          ...untimedGroups.flatMap((g) => g.rows.map((r) => r.item.title)),
          ...bucketProjects.map((p) => p.name),
          ...timedRows.map((r) => r.item.title),
        ]}
      >
        {/* Unscheduled section — dedicated drop target, mounted whenever
            dragging so the rect is measurable (see CONTRACT.md). */}
        {(hasUntimed || dragging) && (
          <div
            ref={setUnscheduledRef}
            data-dnd-id={`unscheduled:${bucket}`}
            data-dnd-over={isOverUnscheduled ? 'true' : 'false'}
            // The 16px indent is gone: the bucket's own content edge already
            // aligns rows with the caption above them, and pl-4 pushed every
            // row 16px past it — which is what made "one edge runs the whole
            // bucket" untrue by exactly that much.
            className="space-y-2"
          >
            {untimedGroups.map((g) => {
              // Routines fold in Habits in the default look, as on Day × List;
              // DayBuckets has already gathered each one into its usual time's card.
              const entries =
                defaultLook && g.key === 'Habits'
                  ? foldRoutines(g.rows, foldingRoutines, dateStr, completedAs)
                  : g.rows.map((row) => ({ kind: 'row' as const, row }));
              const loose = entries.flatMap((e) => (e.kind === 'row' ? [e.row] : []));
              return (
                <GroupSection key={g.key} groupKey={g.key} label={g.label} gate={g.gate} variant="canvas">
                  <ReorderSection
                    id={`bucket:${dateStr}:${bucket}:${g.key}`}
                    rows={loose}
                    dateStr={dateStr}
                    completedAs={completedAs}
                    enabled={canReorder}
                  >
                    {entries.map((e) =>
                      e.kind === 'row' ? (
                        <TaskRow key={e.row.item.id} row={e.row as never} />
                      ) : (
                        <RoutineFold key={`routine:${e.routine.id}`} routine={e.routine} rows={e.rows} dateStr={dateStr} />
                      )
                    )}
                  </ReorderSection>
                </GroupSection>
              );
            })}
            {!hasUntimed && dragging && (
              <div className="py-3 text-center text-xs text-muted-foreground/50">
                Drop here to add unscheduled
              </div>
            )}
          </div>
        )}

        {/* Untimed → timed. The full-width rule with a clock in the middle is
            gone: it was a second horizontal division inside a bucket that no
            longer has even one (the header band's divider went with the band).
            In its place the timed section indents and takes a 6px branch tick
            off the spine — day-schedule.tsx:996-1002's gesture, which is how
            that view already says "this hangs off the rail". */}
        {hasUntimed && (hasTimed || bucketProjects.length > 0) && bucket !== 'anytime' && (
          <div aria-hidden className="relative h-4">
            <span className="absolute left-0 top-1/2 w-1.5 border-t border-border" />
          </div>
        )}

        {/* Scheduled section: project blocks + timed rows */}
        {(hasTimed || bucketProjects.length > 0 || dragging) && (
          <div className={cn(hasUntimed ? 'pl-2' : 'pt-1')}>
            {bucketProjects.map((project) => (
              <ProjectBlock
                key={project.name}
                project={project}
                tasks={tasks.filter((t) => t.project === project.name)}
                activeId={activeId}
              />
            ))}

            {timedRows.map((entry, idx) => (
              <div key={entry.item.id}>
                <TimedGapDropZone
                  bucket={bucket}
                  position="before"
                  refType={entry.type}
                  refId={entry.item.id}
                  isActive={dragging}
                />
                <TaskRow row={{ itemType: entry.type, item: entry.item } as never} />
                {idx === timedRows.length - 1 && (
                  <TimedGapDropZone
                    bucket={bucket}
                    position="after"
                    refType={entry.type}
                    refId={entry.item.id}
                    isActive={dragging}
                  />
                )}
              </div>
            ))}

            {!hasTimed && dragging && bucket !== 'anytime' && <EmptyBucketDropZone bucket={bucket} />}
          </div>
        )}

        {/* The add row, where the next row will land, drawn on every card
            all the time (Kirby, 2026-12-12; it used to wait for the pointer).
            Hidden under a drag, where the card is a drop target. On the phone
            an empty card still collapses to its caption, whose + is the way in. */}
        {addHere && !dragging && (
          <div data-bucket-add="">
            <AddRow
              persistent
              target={{ kind: 'row', scope: rowScope(`bucket-${bucket}`, dateStr), dateStr, bucket }}
              placeholder={`Add to ${BUCKET_META[bucket].label}`}
            />
          </div>
        )}
      </BucketCard>
    </div>
  );
}

/**
 * What the phone's Buckets is showing (mobile overhaul phase 2, B3 + B2):
 * one part of the day with a Next card at its foot, or All, the whole day as
 * one line of parts. The desktop passes nothing and draws the four cards.
 */
export interface PhoneBucketsView {
  part: PhonePart;
  nowPart: TimeBucket | null;
  onPick: (part: PhonePart) => void;
}

export function DayBuckets({ activeId, phone }: { activeId: string | null; phone?: PhoneBucketsView }) {
  const day = useDayItems();
  const { recurringProjects } = day;
  const canvasGroupBy = useCanvasGroupBy();
  const foldingRoutines = useFoldingRoutines();
  // In the default look a routine folds once, in its usual time's card, so
  // its untimed steps are gathered there from wherever they are filed
  // (lib/routine-fold.ts). A grouping the user picked draws its own sections.
  const defaultLook = !(canvasGroupBy !== 'none' && groupBySupport('day', 'buckets', canvasGroupBy).honoured);
  const { selectedDate, navDirection, userTimezone } = usePlannerStore(useShallow((s) => ({ selectedDate: s.selectedDate, navDirection: s.navDirection, userTimezone: s.userTimezone })));
  // Resolved once for all four cards — see the note on DayBucketProps.dateStr.
  const dateStr = toDateStr(
    selectedDate,
    userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  );
  /**
   * Skipped today leaves the cards for one Skipped line under the last of
   * them (components/planner/skipped-shelf.tsx), timed rows included. A
   * member of a folding routine stays with its fold, which keeps its own
   * skipped row, and a project block's task stays in its block.
   */
  const { tasksByBucket, habitsByBucket, shelf } = useMemo(() => {
    const gathered = defaultLook
      ? gatherFoldedByBucket(day.tasksByBucket, day.habitsByBucket, foldingRoutines)
      : { tasksByBucket: day.tasksByBucket, habitsByBucket: day.habitsByBucket };
    const untimed: RowItem[] = BUCKET_ORDER.flatMap((b) => [
      ...gathered.habitsByBucket[b].filter((h) => !h.startTime).map((item) => ({ itemType: 'habit' as const, item })),
      ...gathered.tasksByBucket[b].filter((t) => !t.startTime && !t.inProjectBlock).map((item) => ({ itemType: 'task' as const, item })),
    ]);
    const folded = defaultLook ? foldedItemIds(untimed, foldingRoutines) : new Set<string>();
    const out: RowItem[] = [];
    const leaves = (row: RowItem) => !folded.has(row.item.id) && isRowSkippedOn(row, dateStr);
    const tasksBy = {} as Record<TimeBucket, Task[]>;
    const habitsBy = {} as Record<TimeBucket, HabitItem[]>;
    for (const b of BUCKET_ORDER) {
      habitsBy[b] = gathered.habitsByBucket[b].filter((item) => {
        const row = { itemType: 'habit' as const, item };
        if (!leaves(row)) return true;
        out.push(row);
        return false;
      });
      tasksBy[b] = gathered.tasksByBucket[b].filter((item) => {
        const row = { itemType: 'task' as const, item };
        // A project block's task stays in its block, as in Week x Buckets.
        if (item.inProjectBlock || !leaves(row)) return true;
        out.push(row);
        return false;
      });
    }
    return { tasksByBucket: tasksBy, habitsByBucket: habitsBy, shelf: out };
  }, [defaultLook, day, foldingRoutines, dateStr]);
  // No `mounted` flag — useCurrentBucket answers null on the server pass,
  // which is the hydration guard the flag used to duplicate.
  const currentBucket = useCurrentBucket(selectedDate);
  const bucketStyle = useViewStore((s) => s.bucketStyle);
  const timeFormat = usePlannerStore((s) => s.timeFormat);

  // The phone draws one part, or All as a day line; the desktop all four cards.
  const onePart = phone && phone.part !== 'all' ? phone.part : null;
  const shown: readonly TimeBucket[] = onePart ? [onePart] : BUCKET_ORDER;
  const gap = bucketGap(bucketStyle, 'full');
  // The Next card's line: the next part's rows in the order its card draws
  // them (untimed, then the timed spine), first title and how many more.
  const nextPreview = (() => {
    const next = onePart ? partAfter(onePart) : null;
    if (!next) return '';
    const h = habitsByBucket[next];
    const t = tasksByBucket[next].filter((x) => !x.inProjectBlock);
    const timed = [...h.filter((x) => x.startTime), ...t.filter((x) => x.startTime)].sort((a, b) =>
      a.startTime!.localeCompare(b.startTime!)
    );
    return partPreview([
      ...h.filter((x) => !x.startTime).map((x) => ({ title: x.title })),
      ...t.filter((x) => !x.startTime).map((x) => ({ title: x.title })),
      ...timed.map((x) => ({ title: x.title, time: formatClock(x.startTime!, timeFormat) })),
    ]);
  })();
  const onePartEmpty =
    !!onePart &&
    tasksByBucket[onePart].length === 0 &&
    habitsByBucket[onePart].length === 0 &&
    !recurringProjects.some((p) => p.timeBucket === onePart);

  const phoneDayEmpty = !!phone && day.totalCount === 0 && recurringProjects.length === 0;
  // Today cleared, on the phone: "That's the day." with the parts folded
  // under it (components/mobile/phone-day-done.tsx). Never asked on the desktop.
  // Today in the account's timezone, as useTodayDone counts it.
  const { todayStr } = useToday();
  const phoneDone = useTodayDone(!!phone && dateStr === todayStr);

  const partBody = (
    <>
    {shown.map((bucket, i) => {
      const card = (
        <DayBucket
          bucket={bucket}
          tasks={tasksByBucket[bucket]}
          habits={habitsByBucket[bucket]}
          recurringProjects={recurringProjects}
          activeId={activeId}
          isCurrent={currentBucket === bucket}
          variant={bucketStyle}
          dateStr={dateStr}
          collapsible={!onePart}
        />
      );
      return phone && !onePart ? (
        <PartStop
          key={bucket}
          bucket={bucket}
          nowPart={phone.nowPart}
          last={i === shown.length - 1}
          gap={gap}
          onPick={phone.onPick}
        >
          {card}
        </PartStop>
      ) : (
        <Fragment key={bucket}>{card}</Fragment>
      );
    })}
    {onePartEmpty && !phoneDayEmpty && (
      <p data-testid="phone-part-empty" className="-mt-1 px-1 text-[13px] text-muted-foreground">
        Nothing in {BUCKET_META[onePart].label}.
      </p>
    )}
    {phone && onePart && !phoneDayEmpty && (
      <PartNext bucket={onePart} preview={nextPreview} date={selectedDate} onPick={phone.onPick} />
    )}
    </>
  );

  return (
    <ScrollArea className="h-full flex-1">
      <div
        key={selectedDate.toDateString()}
        // Full container width — the cards run the same edges as the header
        // capsule above them (that is what `canvas-container` is for). A
        // narrower centred column was tried and reverted: the moat read as the
        // view having shrunk rather than as the buckets having become objects,
        // and the card's own edge already does the containing.
        //
        // Flex GAP, not space-y-* and not padding inside the sections. The
        // section's box is the {bucket} droppable's rect, so trailing space
        // inside it drags the bare bucket's centre down onto
        // scheduled:{bucket}:empty — see the note in bucket-card's GEO table.
        // Gap puts the space between the boxes instead of in one of them.
        style={{ gap }}
        // The phone's All view: the cards hang off the day line's stops,
        // which carry the parts' glyphs (app/globals.css).
        data-part-line={phone && !onePart ? '' : undefined}
        className={cn(
          'canvas-container flex flex-col py-6 pb-20',
          // A stacking context of its own, so the day-done glow (-z-10) sits
          // behind every row above it (leftovers, bands, the home-screen hint).
          phoneDone !== null && 'relative isolate',
          navDirection && `animate-slide-in-from-${navDirection === 'left' ? 'right' : 'left'}`
        )}
      >
        {/* The phone's home-screen hint, in a Safari tab only (phase 7). */}
        <HomeScreenHint dateStr={dateStr} className="mb-4" />
        {/* Seasons on today and goals due this week, when switched on. */}
        <PlannerBands dateStr={dateStr} className="mb-4" />
        {/* Left from earlier days, on today only (components/planner/ghost-fold.tsx). */}
        <GhostFold dateStr={dateStr} />
        {/* An empty day on the phone says so once, above the line or in
            place of the part's own line (Q1, components/mobile/phone-empty.tsx). */}
        {phoneDayEmpty && <PhoneEmptyDay />}
        {phoneDone !== null ? (
          <PhoneDayDone count={phoneDone} bodyClassName="flex flex-col" bodyStyle={{ gap }}>
            {partBody}
          </PhoneDayDone>
        ) : (
          partBody
        )}
        <SkippedShelf rows={shelf} paused={day.pausedRoutines} dateStr={dateStr} date={selectedDate} />
      </div>
    </ScrollArea>
  );
}
