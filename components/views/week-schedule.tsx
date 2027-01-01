'use client';

import { useShallow } from 'zustand/react/shallow';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { format, startOfWeek, addDays, isSameDay } from 'date-fns';
import { useDroppable } from '@dnd-kit/core';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { GroupSection } from '@/components/primitives/group-section';
import { TaskRow, type RowItem } from '@/components/primitives/task-row';
import { SkippedShelf, splitSkipped } from '@/components/planner/skipped-shelf';
import { RoutineFold } from '@/components/planner/routine-fold';
import { foldRoutines, routinesFoldingUnder, type FoldEntry } from '@/lib/routine-fold';
import { useFoldingRoutines } from '@/lib/planner-shows';
import type { Task } from '@/lib/planner-types';
import {
  ECLIPSE_PX,
  LANE_PX,
  NowMarker,
  ScheduleBlock,
  deriveGridRange,
  deriveTimedEntries,
  deriveUntimedRows,
  formatClock,
  formatHourLabel,
  toOverlapEntries,
  FULL_DAY_RANGE,
  type TimedEntry,
} from '@/components/views/day-schedule';
import { layoutOverlaps } from '@/lib/schedule-overlap';
import { LANE_CAP_Z, MIN_CHANNEL_PX, PANE_MIN_H, PANE_OFFSET, PANE_TRIM, WEEK_GUTTER_Z, WEEK_HEAD_Z, scheduleGutter } from '@/lib/schedule-constants';
import { ScheduleProjectBlock, deriveGridBlocks, gridBlockId, gridBlockSpan, type GridBlock } from '@/components/views/project-block';
import { CANVAS_PAD_PX, PHONE_CANVAS_PAD_PX } from '@/lib/week-columns';
import { useFitHourPx, useResizeScrollCompensation } from '@/lib/use-fit-hour-px';
import { useWeekColumns } from '@/lib/use-week-columns';
import { useScheduleResizeStore } from '@/lib/schedule-resize-store';
import { usePlannerStore } from '@/lib/planner-store';
import { useCanvasGroupBy } from '@/lib/extension-gates';
import { groupRows } from '@/lib/grouping';
import { planLanes, isReceded, type LanePlan } from '@/lib/schedule-lanes';
import { useScheduleFocusStore } from '@/lib/schedule-focus-store';
import { LaneCapRow, LANE_CAP_H } from '@/components/primitives/lane-cap';
import { groupBySupport } from '@/lib/view-options';
import { useNowMinutes } from '@/lib/use-now-minutes';
import { useTimeFormat } from '@/lib/use-time-format';
import { toDateStr } from '@/lib/recurrence';
import { isRowSkippedOn, sinkCompleted } from '@/lib/sort-rows';
import { useSinkHold } from '@/hooks/use-sink-hold';
import { useDayItemsForDates } from '@/hooks/use-day-items';
import type { MovedOffDay, PausedOnDay } from '@/lib/day-items';
import { seasonBoundaries, boundaryLabel } from '@/lib/season-boundaries';
import { cn } from '@/lib/utils';
import { Plus } from 'lucide-react';
import { SlotLayer } from '@/components/planner/slot-layer';
import { AddRow } from '@/components/planner/slot-composer';
import { composerIsOpen, isHolding, rowScope, setHoveredSlot, useSlotComposer, type SlotTarget } from '@/lib/slot-add';
import { MAX_TRAVEL_PX, onScrollbar } from '@/lib/click-away';
import { useIsMobile } from '@/hooks/use-mobile';

/**
 * Week × Schedule: one grid, seven day-columns + a left hour gutter. Each
 * column has a per-day Anytime drop strip (untimed items) over an hour grid.
 * Drop onto a slot → `weekhour:{date}:{H}` (schedule at that day + hour); drop
 * onto the strip → `week:{date}:anytime` (un-time, keep the day). All columns
 * share the same top offsets (fixed header + anytime heights) so the gutter's
 * hour labels line up with every column's grid. Full-width, horizontal-scroll
 * when the week is tighter than the canvas (like week-buckets).
 */

const HEADER_H = 60;
/**
 * The Anytime strips' height band. The strips share one height (the hour grids
 * below them must start on the same baseline), and that height is the TALLEST
 * day's content clamped to this band. A light week keeps the old 88px; a week
 * of habits grows until about six compact rows show, and only past that does a
 * strip scroll. Growing costs the hour grid: useFitHourPx fits the hours to
 * what is left of the pane, so the cap is what stops a busy Anytime from
 * squeezing the day down to its 40px-an-hour floor.
 */
const ANYTIME_MIN_H = 88;
const ANYTIME_MAX_H = 168;
/** The strip's chrome around its rows: `p-1` top and bottom plus the 1px
 *  dashed border. What gets measured is the rows alone. */
const ANYTIME_CHROME_PX = 10;
/**
 * The season-boundary rail. Rendered on EVERY column of a week that has any
 * boundary at all — including the empty ones, and including the hour gutter —
 * because the seven hour grids have to stay on the same baseline. Growing one
 * column by 18px would slew its whole day against its neighbours, which is the
 * one thing this view cannot afford.
 */
const BOUNDARY_H = 18;

function WeekHourCell({
  dateStr,
  hour,
  isActive,
  hourPx,
}: {
  dateStr: string;
  hour: number;
  isActive: boolean;
  hourPx: number;
}) {
  const { isOver, setNodeRef } = useDroppable({ id: `weekhour:${dateStr}:${hour}`, disabled: !isActive });
  return (
    <div
      ref={setNodeRef}
      data-dnd-id={`weekhour:${dateStr}:${hour}`}
      data-dnd-over={isOver ? 'true' : 'false'}
      // A settle frame (lib/settle.ts), qualified by its column's data-date:
      // the hairline glides with the blocks when the landing moves the window.
      data-settle-key={`hour:${hour}`}
      data-settle-role="frame"
      // No tint while a drag is over: the ghost snaps here as the block (drag-ghost.tsx).
      className="relative"
      style={{ height: hourPx }}
    >
      {/* The hairline starts at the pane, leaving the lane an unbroken channel —
          which is also what now separates one column from the next. The old
          per-cell left border would have run a second vertical line 5px from the
          rail, and two near-parallel rules per column read as noise. */}
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-0 right-0 border-b border-border/25"
        style={{ left: LANE_PX }}
      />
    </div>
  );
}

interface ColumnData {
  date: Date;
  dateStr: string;
  timed: TimedEntry[];
  /** Project time blocks landing on the day: one card each (components/views/project-block.tsx). */
  blocks: GridBlock[];
  untimed: RowItem[];
  /** Skipped today, timed and untimed: the strip's Skipped line, off the grid. */
  skipped: RowItem[];
  /** What was moved off this day (DayItems' `moved`). */
  moved?: MovedOffDay[];
  /** The day's Paused line (DayItems' `paused`). */
  paused?: PausedOnDay;
  /** Set only on a column where a season's cover changes hands. */
  boundary?: string;
}

function WeekScheduleColumn({
  col,
  hours,
  gridStartMin,
  hourPx,
  colPx,
  activeId,
  selected,
  today,
  nowY,
  showBoundaryRail,
  lanePlan,
  anytimeH,
  onAnytimeHeight,
  headTop,
}: {
  col: ColumnData;
  hours: number[];
  gridStartMin: number;
  hourPx: number;
  /**
   * The WEEK's lane plan, built once over all seven columns and handed down.
   *
   * Not per column: focus is a question about the week ("where does Deep Work
   * land"), and a per-column plan would give the same group a different lane key
   * set on a day it happens to be absent from — so focusing it would recede that
   * whole column instead of leaving it empty.
   */
  lanePlan: LanePlan;
  /** Width the week scale control asks for. The column may still exceed it —
   *  see minColPx below. */
  colPx: number;
  activeId: string | null;
  selected: boolean;
  today: boolean;
  showBoundaryRail: boolean;
  /** Y of the live-time marker, or null when this column isn't today (or the
   *  clock falls outside the visible window). */
  nowY: number | null;
  /** The week's shared Anytime strip height — see ANYTIME_MIN_H. */
  anytimeH: number;
  /** Reports this day's natural strip height (null on unmount), so the week
   *  can size every strip to the tallest one. */
  onAnytimeHeight: (dateStr: string, px: number | null) => void;
  /** Where the pinned head sticks: under the lane cap row when there is one. */
  headTop: number;
}) {
  const setSelectedDate = usePlannerStore((s) => s.setSelectedDate);
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const goals = usePlannerStore((s) => s.goals);
  const canvasGroupBy = useCanvasGroupBy();
  // Under any grouping but by routine, whose sections are the routines.
  const foldingRoutines = routinesFoldingUnder(canvasGroupBy, useFoldingRoutines());
  const focusedKey = useScheduleFocusStore((s) => s.focusedKey);
  const dragging = !!activeId;
  const { isOver, setNodeRef } = useDroppable({ id: `week:${col.dateStr}:anytime` });
  const timeFormatStr = useTimeFormat();
  const resizing = useScheduleResizeStore((s) => s.resizing);
  // This day's Anytime add row: opened by the strip's +, a click on its empty
  // space, `n` over it, or the grid's right-click "New task in Anytime".
  const stripTarget: Extract<SlotTarget, { kind: 'row' }> = useMemo(
    () => ({ kind: 'row', scope: rowScope('anytime', col.dateStr), dateStr: col.dateStr, bucket: 'anytime' }),
    [col.dateStr]
  );
  const stripAdding = useSlotComposer((s) => s.target?.scope === stripTarget.scope);
  const openComposer = useSlotComposer((s) => s.open);
  const stripPress = useRef<{ x: number; y: number; holding: boolean; composerWasOpen: boolean } | null>(null);
  const addHere = !useIsMobile();

  // Measured before paint, so a busy week opens at its grown height instead of
  // flashing at 88px for a frame. The observer catches every later change: a
  // row ticked into its taller skipped look, a group heading, a new item.
  const anytimeContentRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = anytimeContentRef.current;
    if (!el) return;
    const report = () => onAnytimeHeight(col.dateStr, el.getBoundingClientRect().height + ANYTIME_CHROME_PX);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => {
      ro.disconnect();
      onAnytimeHeight(col.dateStr, null);
    };
  }, [col.dateStr, onAnytimeHeight]);

  // Per column, like the overlap pass below: seven strips are seven independent
  // lists. `'none'` comes back as one unlabelled group — today's flat strip.
  // Finished rows sink to the foot of this day's strip, held and then slid
  // (hooks/use-sink-hold.ts). Resolved at the COLUMN's date: seven strips are
  // seven days, and a habit ticked Tuesday must sink in Tuesday's alone.
  const { completedAs, rootRef: anytimeRootRef } = useSinkHold(setNodeRef);
  const untimedGroups = useMemo(
    () =>
      (groupBySupport('week', 'schedule', canvasGroupBy).honoured
        ? groupRows(col.untimed, canvasGroupBy, { routines, seasons, goals })
        : [{ key: '', label: '', rows: col.untimed }]
      ).map((g) => ({ ...g, rows: sinkCompleted(g.rows, col.dateStr, completedAs) })),
    [col.untimed, col.dateStr, canvasGroupBy, routines, seasons, goals, completedAs]
  );
  const stripEntry = (e: FoldEntry<RowItem>) =>
    e.kind === 'row' ? (
      <TaskRow key={e.row.item.id} row={e.row} density="compact" date={col.date} />
    ) : (
      <RoutineFold
        key={`routine:${e.routine.id}`}
        routine={e.routine}
        rows={e.rows}
        dateStr={col.dateStr}
        date={col.date}
        density="compact"
        perDay
      />
    );

  // Per COLUMN, not per week: seven days are seven independent grids, and memoising
  // this one level up would rebuild all seven whenever any one day changed.
  //
  // Week gets ONE gesture for overlap — shingle right-flush, z ascending — because
  // a 140px column cannot carry a percentage split and already spends its width on
  // a wrapping title. No containment vocabulary here at all.
  const overlap = useMemo(
    () =>
      layoutOverlaps([...toOverlapEntries(col.timed), ...col.blocks.map(gridBlockSpan)], {
        hourPx,
        gridStartMin,
        variant: 'week',
      }),
    [col.timed, col.blocks, hourPx, gridStartMin]
  );

  /*
   * How wide this column has to be for its narrowest pane to clear the floor.
   *
   * Week does not cap its channels the way day does — it GROWS. A day holding a
   * double-booking tiles it, and the two panes are each half a channel, so the
   * column needs two channels' worth of width for both titles to stay readable.
   * Every other day keeps its 140px minimum and the flex row settles it; if the
   * total no longer fits the canvas, the grid scrolls, which it is already built
   * to do (see the ScrollBar below).
   */
  const minColPx = useMemo(() => {
    let widest = MIN_CHANNEL_PX;
    for (const l of overlap.values()) {
      if (l.widthFraction > 0) widest = Math.max(widest, MIN_CHANNEL_PX / l.widthFraction);
    }
    return Math.round(widest);
  }, [overlap]);

  return (
    <div
      // Per-column identity, mirroring week-buckets — the two week views are
      // asserted against with the same selectors.
      data-testid="week-column"
      data-date={col.dateStr}
      data-selected={selected ? 'true' : 'false'}
      data-today={today ? 'true' : 'false'}
      // The hook the recede selects on. Hovering one column dims the other
      // six; this column takes no mark of its own, which is the point — the
      // wash it used to carry (`hover:bg-accent`) read as a second selection
      // highlight next to the lime header pill rather than as a pointer echo.
      //
      // The recede is an OPACITY on the non-hovered siblings, and it is the
      // one exception CLAUDE.md's accent rule carries: a column opacity
      // composites everything inside it, and this column is full of lime —
      // the block accent rail and start bead of every project-less scheduled
      // task, the completion checkbox of every done row, multi-select marks.
      // It shipped first as a token swap that left every one of those at full
      // strength, and that was ~250ms of main-thread recalc and repaint on a
      // busy week against ~22ms for opacity, because a custom property change
      // re-styles every node under six columns before a pixel moves. The
      // exception is transient on purpose — pointer only, nothing dims at
      // rest — and the whole argument with the measurements is in globals.css
      // under "the other six recede"; this file only supplies the two
      // attributes it selects on. No opacity may appear in THIS className:
      // that is how the reverted `!selected && opacity-60` dimmed at rest.
      data-week-col=""
      className="flex flex-none flex-col rounded-[10px]"
      /*
       * `flex-none` + an explicit width, where this used to be `flex-1` +
       * minWidth. That reads like a bigger change than it is: under the old
       * 1100px canvas cap, seven 140px columns plus the gutter and gaps always
       * wanted more room than the container had, so flex-grow never had free
       * space to hand out and every column sat pinned at its min-width at every
       * desktop size. flex-1 was inert; this replaces a constant.
       *
       * minWidth still wins over the requested width, and deliberately: a day
       * holding a double-booking grows to 280 so both tiled panes clear the
       * channel floor (see minColPx above). So "five days" on a week containing
       * an overlap gives four-and-a-bit and scrolls — week GROWS rather than
       * dividing, which is the contract memory/plans/overlap-blocks.md locks in,
       * and the scale control is not the place to break it.
       */
      style={{ width: Math.max(colPx, minColPx), minWidth: minColPx }}
    >
      {/* PINNED head: rail, day header and Anytime strip stay put while the
          hour grid scrolls under them, the way a calendar's all-day row does.
          Affordable only because the strip is capped (ANYTIME_MAX_H), so the
          pin costs a bounded slice of the pane. The column is its containing
          block and spans the whole grid, which is what gives it travel. Opaque
          so the grid disappears under it, and pb-2 rather than the grid's old
          mt-2 so that gap is covered too. */}
      <div
        // Read by lib/dnd/collision.ts (hour cells under it are not drop
        // targets) and the resize auto-scroll in day-schedule.tsx.
        data-week-head=""
        className="sticky flex flex-col bg-canvas pb-2"
        // --week-head-top is the phone shell's floating header (app/globals.css);
        // unset on the desktop, where it falls back to nothing.
        style={{ top: `calc(var(--week-head-top, 0px) + ${headTop}px)`, zIndex: WEEK_HEAD_Z }}
      >
        {/* Season boundary rail. Muted and unbordered — a handover is not a
            warning, and the guilt-free law applies to the grid too. */}
        {showBoundaryRail && (
          <div
            style={{ height: BOUNDARY_H }}
            className="flex items-center justify-center overflow-hidden"
            data-testid={col.boundary ? 'week-season-boundary' : undefined}
            data-date={col.boundary ? col.dateStr : undefined}
          >
            {col.boundary && (
              <span
                className="text-muted-foreground truncate text-2xs font-medium"
                title={col.boundary}
              >
                {col.boundary}
              </span>
            )}
          </div>
        )}

        {/* Day header card */}
        <button
          onClick={() => setSelectedDate(col.date)}
          style={{ height: HEADER_H }}
          className={cn(
            'flex flex-col items-center justify-center gap-0.5 rounded-[10px] border shadow-soft-sm transition-colors',
            // The picked day stands up as a slim keycap on a lime skirt
            // (.picked-key in globals.css), never a lime face.
            selected ? 'picked-key border-transparent' : 'border-surface-3 bg-surface-2'
          )}
          title={`Select ${format(col.date, 'EEEE, MMMM d')}`}
        >
          <span
            className={cn('text-xs font-medium uppercase', selected ? 'text-foreground' : 'text-muted-foreground')}
          >
            {format(col.date, 'EEE')}
          </span>
          <span
            className={cn(
              'text-sm',
              today ? 'font-bold text-success-text' : 'font-semibold text-foreground'
            )}
          >
            {format(col.date, 'MMM d')}
          </span>
        </button>

        {/* Per-day Anytime strip, with its + floating in the corner: outside
            the measured rows, so it never grows the strip it sits in. */}
        <div
          className="group/strip relative mt-2"
          data-slot-scope={stripTarget.scope}
          onPointerEnter={() => setHoveredSlot(stripTarget)}
          onPointerLeave={() => setHoveredSlot(null)}
        >
        <div
          ref={anytimeRootRef}
          data-dnd-id={`week:${col.dateStr}:anytime`}
          data-dnd-over={isOver ? 'true' : 'false'}
          style={{ height: anytimeH }}
          className={cn(
            'overflow-y-auto rounded-[8px] border border-dashed border-border/40 p-1 transition-colors',
            isOver && 'border-primary bg-primary/5'
          )}
          // A click on the strip's own empty space opens its add row, by the
          // grid's rule: not while it would only let go of a selection or the
          // item panel, and not as the click that puts a composer away.
          onPointerDown={(e) => {
            stripPress.current =
              e.button === 0 &&
              !e.metaKey &&
              !e.ctrlKey &&
              !e.shiftKey &&
              !e.altKey &&
              e.pointerType !== 'touch' &&
              !onScrollbar(e.nativeEvent)
                ? {
                    x: e.clientX,
                    y: e.clientY,
                    holding: isHolding(),
                    composerWasOpen: composerIsOpen(),
                  }
                : null;
          }}
          onClick={(e) => {
            const p = stripPress.current;
            stripPress.current = null;
            if (!p || p.holding || p.composerWasOpen || e.detail > 1 || dragging) return;
            // A text-selection drag ends in a click too; it is not one.
            if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > MAX_TRAVEL_PX) return;
            const t = e.target as HTMLElement;
            if (t !== e.currentTarget && t !== anytimeContentRef.current && !t.hasAttribute('data-strip-empty')) return;
            openComposer(stripTarget);
          }}
        >
          {/* Same rule as Day × Schedule: the hour grid below cannot take
              headings, this strip can. It is capped and scrolls past the cap, so
              a grouped strip shows fewer rows at rest — that is the cost of
              having asked. */}
          {/* Rows leave room at the foot for the corner +, so it never sits on the last one. */}
          <div ref={anytimeContentRef} className={cn((col.untimed.length > 0 || col.skipped.length > 0) && addHere && 'pb-5')}>
            {untimedGroups.map((g) =>
              g.label ? (
                <GroupSection key={g.key} groupKey={g.key} label={g.label} gate={g.gate} variant="canvas">
                  {foldRoutines(g.rows, foldingRoutines, col.dateStr, completedAs).map(stripEntry)}
                </GroupSection>
              ) : (
                // A routine folds here, compact and one day open at a time
                // (lib/routine-fold.ts), flat or in a section; its timed steps
                // stay on the grid.
                foldRoutines(g.rows, foldingRoutines, col.dateStr, completedAs).map(stripEntry)
              )
            )}
            <SkippedShelf rows={col.skipped} moved={col.moved} paused={col.paused} dateStr={col.dateStr} date={col.date} className="mt-1 px-1" />
            {col.untimed.length === 0 && !col.skipped.length && !col.moved && !col.paused && !stripAdding && (
              <div data-strip-empty="" className="pt-3 text-center text-2xs text-muted-foreground/40">
                Anytime
              </div>
            )}
            {stripAdding && !dragging && (
              <AddRow
                target={stripTarget}
                placeholder="Add to Anytime"
                className="gap-2 py-[3.5px]"
              />
            )}
          </div>
        </div>
        {addHere && !stripAdding && !dragging && (
          <button
            type="button"
            data-testid="week-anytime-add"
            aria-label={`Add to ${format(col.date, 'EEEE')}'s Anytime`}
            title="Add to Anytime"
            onClick={() => openComposer(stripTarget)}
            // Hover-only on a pointer that can hover; always there otherwise.
            className="absolute bottom-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-[5px] border-[1.5px] border-muted-foreground/70 bg-canvas text-foreground/80 transition-[opacity,colors] hover:border-muted-foreground hover:bg-accent hover:text-foreground focus-visible:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:pointer-events-none [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover/strip:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:group-hover/strip:opacity-100"
          >
            <Plus className="h-2.5 w-2.5" aria-hidden />
          </button>
        )}
        </div>
      </div>

      {/* Hour grid. Every column carries its own lane: rail, beads, and — on
          today — the now-marker. A settle frame (lib/settle.ts): when the
          landing grows or shrinks the Anytime band above, the hours and blocks
          glide with it. */}
      <div data-settle-key="grid" data-settle-role="frame" className="relative">
        <div>
          {hours.map((h) => (
            <WeekHourCell key={h} dateStr={col.dateStr} hour={h} isActive={dragging} hourPx={hourPx} />
          ))}
        </div>
        {/* Before the blocks' overlay, so it hears only empty grid. */}
        <SlotLayer
          date={col.date}
          dateStr={col.dateStr}
          gridStartHour={gridStartMin / 60}
          gridEndHour={gridStartMin / 60 + hours.length}
          hourPx={hourPx}
          formatTime={(min, meridiem) => formatClock(min, timeFormatStr, meridiem)}
          disabled={dragging || resizing}
          compact
        />
        <div className="pointer-events-none absolute inset-0">
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-0 left-[5px] top-0 w-px bg-[var(--sched-rail)]"
          />
          {col.timed.map((entry) => (
            <ScheduleBlock
              key={entry.item.id}
              entry={entry}
              gridStartMin={gridStartMin}
              date={col.date}
              hourPx={hourPx}
              variant="week"
              layout={overlap.get(entry.item.id)}
              receded={isReceded(lanePlan, focusedKey, entry.item.id)}
            />
          ))}
          {col.blocks.map((b) => {
            const L = overlap.get(gridBlockId(b));
            return (
              <ScheduleProjectBlock
                key={gridBlockId(b)}
                block={b}
                date={col.date}
                top={((b.startMin - gridStartMin) / 60) * hourPx + PANE_OFFSET}
                height={Math.max((b.duration / 60) * hourPx - PANE_TRIM, PANE_MIN_H)}
                left={L?.left}
                right={L?.right}
                activeId={activeId}
                variant="week"
              />
            );
          })}
          {nowY !== null && <NowMarker top={nowY} />}
        </div>
      </div>
    </div>
  );
}

export function WeekSchedule({ activeId }: { activeId: string | null }) {
  // Only what this file still reads for itself. Everything the day pipeline
  // needs — tasks, habits, projects, items, routines, the two show* prefs, and
  // both view-store filter slices — is read by useDayItemsForDates now.
  // `seasons` stays: the boundary rail is Week × Schedule's own.
  const {
    selectedDate,
    weekStartDay,
    navDirection,
    seasons,
    userTimezone,
    showCurrentTimeIndicator,
  } = usePlannerStore(useShallow((s) => ({ selectedDate: s.selectedDate, weekStartDay: s.weekStartDay, navDirection: s.navDirection, seasons: s.seasons, userTimezone: s.userTimezone, showCurrentTimeIndicator: s.showCurrentTimeIndicator })));
  const timeFormatStr = useTimeFormat();
  const timezone = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const nowMin = useNowMinutes(timezone);

  const weekStartsOn = weekStartDay === 'monday' ? 1 : weekStartDay === 'saturday' ? 6 : 0;
  const weekDays = useMemo(() => {
    const start = startOfWeek(selectedDate, { weekStartsOn: weekStartsOn as 0 | 1 | 6 });
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [selectedDate, weekStartsOn]);

  // All seven days from the one shared pipeline, so the shared hour range and
  // the columns come from one pass — and so a rule added to the canvas filter
  // set lands here without anyone remembering this file exists. The plural hook
  // is what makes that possible: Week × Schedule needs every column resolved
  // before it can size any of them, which is why this used to be a verbatim
  // second copy of use-day-items' body.
  const days = useDayItemsForDates(weekDays);
  const foldingRoutines = routinesFoldingUnder(useCanvasGroupBy(), useFoldingRoutines());

  const perDay: ColumnData[] = useMemo(() => {
    const dateStrs = weekDays.map((d) => toDateStr(d, timezone));
    const boundaries = seasonBoundaries(dateStrs, seasons);
    return weekDays.map((d, i) => {
      const dateStr = dateStrs[i];
      const boundary = boundaries.get(dateStr);
      // Skipped today leaves the grid and the strip's rows for the strip's
      // Skipped line (skipped-shelf.tsx); a folding routine's member stays put.
      // A block's tasks ride on its one card, off the tiling.
      const allTimed = deriveTimedEntries(days[i]).filter((e) => !(e.item as Task).inProjectBlock);
      const timed = allTimed.filter((e) => !isRowSkippedOn({ itemType: e.itemType, item: e.item }, dateStr));
      const untimedSplit = splitSkipped(deriveUntimedRows(days[i]), dateStr, foldingRoutines);
      return {
        date: d,
        dateStr,
        timed,
        blocks: deriveGridBlocks(days[i]),
        untimed: untimedSplit.kept,
        skipped: [
          ...untimedSplit.skipped,
          ...allTimed
            .filter((e) => !timed.includes(e))
            .map((e) => ({ itemType: e.itemType, item: e.item }) as RowItem),
        ],
        moved: days[i].moved,
        paused: days[i].paused,
        boundary: boundary ? boundaryLabel(boundary) : undefined,
      };
    });
  }, [weekDays, days, seasons, timezone, foldingRoutines]);

  /**
   * ONE plan for the whole week — see the prop's note on WeekScheduleColumn.
   *
   * `variant: 'week'` forces focus mode unconditionally, and that is arithmetic
   * rather than a compromise: at every derived default on every common monitor a
   * week column is exactly one 140px channel, so there is nothing to divide.
   * Focus costs zero pixels and answers the question a week grid otherwise
   * cannot — where does this group actually land across the week.
   */
  const canvasGroupBy = useCanvasGroupBy();
  const routines = usePlannerStore((s) => s.routines);
  const goals = usePlannerStore((s) => s.goals);
  const lanePlan = useMemo(
    () =>
      planLanes(
        perDay.flatMap((c) => c.timed.map((e) => ({ itemType: e.itemType, item: e.item }))),
        canvasGroupBy,
        { variant: 'week', routines, seasons, goals }
      ),
    [perDay, canvasGroupBy, routines, seasons, goals]
  );

  // One shared range + hour height across the gutter and all 7 columns so the
  // labels stay aligned. Range spans the union of every day's items when idle,
  // the full day while dragging (every hour a drop target) or resizing (see/reach
  // any target time); rows shrink to fit the pane, except during resize where the
  // scale is frozen and the grid auto-scrolls instead.
  // One clock reading for the whole week: the diamond lands in today's column,
  // the reading of it goes in the shared gutter — so seven columns don't print
  // the same time seven times. Only weeks that contain today have a marker at
  // all, and only then does the window widen to make room for it.
  const todayStr = toDateStr(new Date(), timezone);
  const weekHasToday = weekDays.some((d) => toDateStr(d, timezone) === todayStr);
  const markerMin = showCurrentTimeIndicator && weekHasToday ? nowMin : null;

  const resizing = useScheduleResizeStore((s) => s.resizing);
  const allTimed = perDay.flatMap((c) => c.timed);
  const contentRange = useMemo(
    () =>
      deriveGridRange(
        [...allTimed, ...(perDay.flatMap((c) => c.blocks) as unknown as TimedEntry[])],
        markerMin
      ),
    [allTimed, perDay, markerMin]
  );
  const { gridStartHour, gridEndHour } = activeId || resizing ? FULL_DAY_RANGE : contentRange;
  const hours = Array.from({ length: gridEndHour - gridStartHour }, (_, i) => gridStartHour + i);
  const { hourPx, anchorRef } = useFitHourPx(hours.length, resizing);
  useResizeScrollCompensation(gridStartHour, hourPx, resizing, anchorRef);

  // Every strip reports its natural height and all seven take the tallest,
  // clamped to the band. The reports live in a ref, so one only re-renders the
  // week when the shared height actually moves.
  const [anytimeH, setAnytimeH] = useState(ANYTIME_MIN_H);
  const anytimeHeights = useRef(new Map<string, number>());
  const onAnytimeHeight = useCallback((dateStr: string, px: number | null) => {
    const heights = anytimeHeights.current;
    if (px === null) heights.delete(dateStr);
    else heights.set(dateStr, px);
    let tallest = 0;
    for (const h of heights.values()) tallest = Math.max(tallest, h);
    const next = Math.min(ANYTIME_MAX_H, Math.max(ANYTIME_MIN_H, Math.ceil(tallest)));
    setAnytimeH((prev) => (prev === next ? prev : next));
  }, []);

  // The heads pin just under the lane cap row, which is itself sticky at the
  // top whenever the canvas is grouped.
  const headTop = lanePlan.mode === 'none' ? 0 : LANE_CAP_H;

  // How wide the day columns are, and the ⌘-wheel gesture that changes it.
  // The phone trims the hour gutter and pads the canvas less (scheduleGutter,
  // PHONE_CANVAS_PAD_PX); the gutter's box below has to use the same two
  // numbers the CSS does, or it pins over the first day.
  const phone = useIsMobile();
  const gutter = scheduleGutter(phone);
  const padPx = phone ? PHONE_CANVAS_PAD_PX : CANVAS_PAD_PX;
  const { colPx, scrolledX, ref: weekColsRef } = useWeekColumns('schedule', phone);

  // All-or-nothing across the week: the rail costs 18px, and paying it on only
  // the columns that need it would misalign the seven hour grids.
  const showBoundaryRail = perDay.some((col) => !!col.boundary);

  const showNow = markerMin !== null && markerMin >= gridStartHour * 60 && markerMin < gridEndHour * 60;
  const nowMinShown = showNow ? markerMin! : null;
  const nowY = showNow ? ((markerMin! - gridStartHour * 60) / 60) * hourPx : null;
  const eclipsedHour =
    nowMinShown !== null && ((nowMinShown % 60) / 60) * hourPx < ECLIPSE_PX
      ? Math.floor(nowMinShown / 60)
      : null;

  return (
    <ScrollArea className="h-full flex-1">
      {/* ONE canvas-container around the caption AND the grid.
          The caption was in its own container for one commit, and a sticky box
          is constrained to its CONTAINING BLOCK: an 18px box holding an 18px
          element has no travel at all, so the caps scrolled away at ~43px on the
          one variant where they are the ONLY focus control. Sharing the grid's
          container is what gives them something to stick against — the same rule
          the pinned hour gutter below spells out in full.
          Its own `pt-6` went with it: LaneCapRow returns null when nothing is
          grouped, and a wrapper that pads regardless moved the whole ungrouped
          week 24px down. */}
      <div data-wide="true" className="canvas-container py-6 pb-20">
        <LaneCapRow plan={lanePlan} fieldLeft={gutter.fieldLeft} z={LANE_CAP_Z} />
        <div ref={weekColsRef} className="flex gap-2">
        {/* Hour gutter — same top offsets as the columns so labels line up, and
            the same bare left-aligned mono marks the day view uses. Week has no
            Anytime rows of its own beside the gutter to answer to (its strips
            live inside the day columns), but the marks match day's inset anyway:
            switching scope shouldn't make the hour column change alignment under
            you. Narrowed to day's width for the same reason. */}
        {/*
          PINNED. Once columns are user-sized the grid scrolls sideways, and an
          hour grid whose hour labels have scrolled off the screen is just a
          field of rectangles. Four things make the pin work, none of them
          optional:

          1. It only works because the week grid dropped canvas-container's
             1100px cap (data-wide above). A sticky box is constrained to its
             CONTAINING BLOCK — this flex row — not to the scrollport, so under
             the cap the row ended at 1100px and the gutter came unstuck at
             scrollLeft > containerLeft + 1000, sliding off exactly when the
             scale control had made the grid wide enough to need it.
          2. The negative margin cancels canvas-container's left padding and the
             matching padding puts the content back, so the gutter's BOX starts
             at the scrollport edge while its labels stay where they were. Pin
             at `left-0` without it and columns scroll through the 32px of bare
             padding to the gutter's left.
          3. An opaque background, or the columns show through what they are
             supposed to be sliding under.
          4. WEEK_GUTTER_Z, which is one above the now-marker — see the constant
             for why z-10 is not enough.
        */}
        <div
          data-testid="week-hour-gutter"
          className={cn(
            'sticky left-0 flex flex-shrink-0 flex-col border-r bg-canvas transition-colors',
            // The edge treatment appears only once there is something behind
            // it. Hairline AND shadow for the same reason the body panel pairs
            // them: the shadow does the work in light mode, the hairline
            // survives in dark, where a black cast barely registers.
            scrolledX
              ? 'border-border/60 shadow-[6px_0_10px_-6px_rgb(0_0_0/0.12)]'
              : 'border-transparent'
          )}
          style={{
            zIndex: WEEK_GUTTER_Z,
            width: gutter.fieldLeft + padPx,
            marginLeft: -padPx,
            paddingLeft: padPx,
          }}
        >
          {/* The gutter matches the columns' vertical offsets exactly, so it
              pays the boundary rail's 18px too — otherwise every hour label
              sits 18px above the grid line it names. */}
          {/* Pinned with the column heads, and opaque, so the hour labels
              scroll under it rather than over the corner. The z matters: the
              label stack below is positioned too and comes later, so without
              one it paints over this, live clock (z-6) included. */}
          <div className="sticky bg-canvas pb-2" style={{ top: `calc(var(--week-head-top, 0px) + ${headTop}px)`, zIndex: 7 }}>
            {showBoundaryRail && <div style={{ height: BOUNDARY_H }} />}
            <div style={{ height: HEADER_H }} />
            <div style={{ height: anytimeH }} className="mt-2" />
          </div>
          {/* Settle frames (lib/settle.ts), all three: the labels and the live
              time glide with the columns' hours, so the gutter never reads a
              time the grid beside it has already left. */}
          <div ref={anchorRef} data-settle-key="gutter" data-settle-role="frame" className="relative">
            {hours.map((h) => (
              <div
                key={h}
                data-settle-key={`gutter-hour:${h}`}
                data-settle-role="frame"
                style={{ height: hourPx }}
                className={cn(
                  'pt-[3px] font-num text-2xs text-muted-foreground',
                  gutter.inset,
                  // The live time is sitting on this label — it yields the column.
                  eclipsedHour === h && 'opacity-0'
                )}
              >
                {formatHourLabel(h, timeFormatStr)}
              </div>
            ))}
            {nowY !== null && (
              <span
                data-settle-key="gutter-now"
                data-settle-role="frame"
                className={cn(
                  'pointer-events-none absolute left-0 z-[6] -translate-y-1/2 font-num text-2xs font-medium text-success-text',
                  gutter.inset
                )}
                style={{ top: nowY }}
              >
                {formatClock(nowMinShown!, timeFormatStr, gutter.meridiemNow)}
              </span>
            )}
          </div>
        </div>

        {/*
          The week-nav slide lives on THIS wrapper, not on the row above, so the
          seven days slide in past a gutter that holds still. The hour labels are
          identical from one week to the next — sliding them is motion that means
          nothing, and once the grid scrolls sideways the pinned gutter visibly
          jitters 40px and back on every navigation.

          It has to be a wrapper rather than the class on each column, and it
          still does even though no column carries an opacity any more. The
          keyframes animate opacity 0.5 → 1, and an animation overrides a normal
          declaration — so the moment anyone gives a column a resting opacity
          again it would fade to 1 and then SNAP back the instant the animation
          ended. On a parent the two opacities multiply, which is what makes it
          smooth. (A resting column opacity is itself off the table now — see
          the column's own note — but the wrapper is what keeps the week slide
          from depending on that.)

          The key rides here too: it is what restarts the CSS animation on a week
          change, and keeping it off the row means the gutter — and the width
          measurement anchored to that row — survive the navigation.
        */}
        <div
          key={weekDays[0].toDateString()}
          // Scopes the recede to THIS row's columns. A pointer resting in a
          // gap between two columns hovers neither, so `:has()` misses and
          // nothing dims — which is why the rule keys on the columns rather
          // than on a `:hover` of the row itself.
          data-week-cols=""
          className={cn(
            'flex flex-none gap-2',
            navDirection && `animate-slide-in-from-${navDirection === 'left' ? 'right' : 'left'}`
          )}
        >
          {perDay.map((col) => (
            <WeekScheduleColumn
              key={col.dateStr}
              col={col}
              hours={hours}
              gridStartMin={gridStartHour * 60}
              hourPx={hourPx}
              colPx={colPx}
              activeId={activeId}
              selected={isSameDay(col.date, selectedDate)}
              // `col.dateStr === todayStr`, NOT date-fns `isToday`. isToday
              // reads the machine's local calendar day; todayStr is
              // `toDateStr(new Date(), timezone)` in the user's timezone, and
              // `nowY` is gated on that. With the two disagreeing across a date
              // boundary — a Tokyo user on a UTC machine at 21:00Z — the
              // now-marker landed in a column flagged `data-today="false"`, and
              // the header's lime date sat on the wrong day.
              today={col.dateStr === todayStr}
              nowY={col.dateStr === todayStr ? nowY : null}
              showBoundaryRail={showBoundaryRail}
              lanePlan={lanePlan}
              anytimeH={anytimeH}
              onAnytimeHeight={onAnytimeHeight}
              headTop={headTop}
            />
          ))}
          </div>
        </div>
      </div>
      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  );
}
