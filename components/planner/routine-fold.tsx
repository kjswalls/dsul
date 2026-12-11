'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import * as HoverCard from '@radix-ui/react-hover-card';
import { ChevronRight, Moon } from 'lucide-react';
import { openContainer } from '@/lib/open-container';
import { suppressionLabel } from '@/lib/active';
import { ContainerContextMenu } from '@/components/planner/container-context-menu';
import { TaskRow } from '@/components/primitives/task-row';
import { SkippedStepsRow } from '@/components/planner/skipped-shelf';
import { ItemTick, animateItemCheck } from '@/components/primitives/item-check';
import { MetaText, RailTooltip, formatDuration, formatDurationLong } from '@/components/primitives/pills';
import { CategoryIcon } from '@/lib/category-icons';
import { foldProgress, placeSubset } from '@/lib/routine-fold';
import { accentColorForName } from '@/lib/accent-colors';
import { formatClock } from '@/lib/time-text';
import { useDragStore } from '@/lib/drag-store';
import { isRowCompletedOn, isRowSkippedOn } from '@/lib/sort-rows';
import { ReorderSection } from '@/components/primitives/reorder-section';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { cn } from '@/lib/utils';
import type { Routine } from '@/lib/planner-types';
import type { SortableRow } from '@/lib/sort-rows';

/**
 * A routine folded into one row of the day list (lib/routine-fold.ts).
 *
 * The header borrows TaskRow's shape and rail so it sits in the list like a
 * row: a 16px progress box where the checkbox is, the name where the title is, and on
 * the rail the usual time, one mark per member where the week dots sit, and
 * the time still to go where the duration sits. The box is progress, never a
 * button: ticking stays on the members, so a fold can never tick five things
 * at once by accident.
 *
 * Folded until opened, per routine, on this device (view-store's
 * `openRoutineFolds`). Once every member is done or skipped it folds itself
 * again, so a finished routine takes one quiet line.
 */
interface RoutineFoldProps {
  routine: Routine;
  rows: readonly SortableRow[];
  dateStr: string;
  /** The column's day, for a week view's rows (TaskRow's own `date`). */
  date?: Date;
  /**
   * `compact` is a week column's: the box, the name and the count on one
   * line, no rail, members as compact rows. The column is too narrow for the rail.
   */
  density?: 'default' | 'compact';
  /**
   * Fold state per day instead of per routine: the week views draw a routine
   * seven times, and one day open at a time keeps the week legible.
   */
  perDay?: boolean;
}

export function RoutineFold(props: RoutineFoldProps) {
  // No rows: a paused routine keeping its place (lib/routine-fold.ts `asleep`).
  if (props.rows.length === 0) {
    return <AsleepRoutine routine={props.routine} dateStr={props.dateStr} compact={props.density === 'compact'} />;
  }
  return <AwakeRoutineFold {...props} />;
}

function AwakeRoutineFold({
  routine,
  rows,
  dateStr,
  date,
  density = 'default',
  perDay = false,
}: RoutineFoldProps) {
  const key = perDay ? `${routine.id}@${dateStr}` : routine.id;
  const compact = density === 'compact';
  const open = useViewStore((s) => s.openRoutineFolds.includes(key));
  const setFoldOpen = useViewStore((s) => s.setRoutineFoldOpen);
  const progress = foldProgress(rows, dateStr);
  const { done, skipped, total, next, finished, minutesLeft } = progress;
  const through = done + skipped;
  // Open, a skipped member leaves the numbered steps for one row of chips at
  // the foot (Kirby's F3a + K4, 2026-12-11). A week column's compact fold has
  // no room for chips, so its members keep their own skipped strips.
  const live = compact ? rows : rows.filter((r) => !isRowSkippedOn(r, dateStr));
  const skippedRows = compact ? [] : rows.filter((r) => isRowSkippedOn(r, dateStr));
  const selectedDate = usePlannerStore((s) => s.selectedDate);

  // Folds itself on the tick that finishes it, not on every render while
  // finished: someone who opens a finished routine to look keeps it open.
  const wasFinished = useRef(finished);
  useEffect(() => {
    if (finished && !wasFinished.current) setFoldOpen(key, false);
    wasFinished.current = finished;
  }, [finished, key, setFoldOpen]);

  const timeFormat = usePlannerStore((s) => s.timeFormat);
  const dragging = useDragStore((s) => s.activeId !== null);
  const [peeking, setPeeking] = useState(false);
  const color = routine.color ?? accentColorForName(routine.name);
  const usual = routine.usualTime ? formatClock(routine.usualTime, timeFormat) : null;
  const nextMinutes = (next?.item as { duration?: number } | undefined)?.duration;

  const toggle = () => setFoldOpen(key, !open);
  const countText = `${through} of ${total}`;

  return (
    <div data-testid="routine-fold" data-routine-id={routine.id} data-open={open ? 'true' : 'false'}>
      {/* The peek (Kirby's pick, 2026-12-09): the whole routine on hover,
          without opening it. Pointer only (Radix ignores touch), never while
          open, where the members are already on screen, and never mid-drag. */}
      <HoverCard.Root open={peeking && !open && !dragging} onOpenChange={setPeeking} openDelay={500} closeDelay={120}>
        <ContainerContextMenu kind="routine" id={routine.id}>
          {/* A click anywhere on the row folds it, for the pointer; the
              keyboard has the two real buttons inside (the name opens, the
              chevron folds), so the row itself is no button of its own. */}
          <HoverCard.Trigger asChild>
            <div
              data-testid="routine-fold-head"
              onClick={toggle}
              className={cn(
                'group relative flex w-full cursor-pointer items-center gap-3 rounded-[5px] px-2 outline-none hover:bg-accent focus-within:bg-accent',
                compact ? 'py-1' : 'py-1.5',
              )}
            >
              {/* No count on the row (Kirby's pick A, 2026-12-11): the traced
                  edge is the progress, and hovering it says it in words. */}
              <RailTooltip label="Progress" detail={`${countText} done`}>
                <span
                  data-testid="routine-fold-progress"
                  data-count={countText}
                  className="flex shrink-0"
                >
                  <ProgressBox done={through} total={total} finished={finished} />
                </span>
              </RailTooltip>

              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {/* The name opens the routine in the right rail (Kirby's pick,
                    2026-12-09); the rest of the row, chevron included, still
                    folds it. Its own button, so Tab reaches it. */}
                <button
                  type="button"
                  data-testid="routine-fold-open"
                  data-container-opener={`routine:${routine.id}`}
                  title={`Open ${routine.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPeeking(false);
                    // The desktop's rail, or the phone's container sheet.
                    openContainer({ kind: 'routine', id: routine.id });
                  }}
                  className={cn(
                    'min-w-0 truncate rounded-sm text-left font-content text-content font-medium underline-offset-4 decoration-muted-foreground/40 outline-none hover:underline focus-visible:underline',
                    finished ? 'text-muted-foreground' : 'text-foreground',
                  )}
                >
                  {routine.name}
                </button>
                <button
                  type="button"
                  data-testid="routine-fold-toggle"
                  aria-expanded={open}
                  aria-label={`${open ? 'Fold' : 'Unfold'} ${routine.name}, ${countText} done`}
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
                {!compact && !open && next && (
                  <span data-testid="routine-fold-next" className="min-w-0 truncate text-xs text-muted-foreground/70">
                    Next <span className="font-medium text-muted-foreground">{next.item.title}</span>
                    {nextMinutes ? ` · ${formatDuration(nextMinutes)}` : ''}
                  </span>
                )}
              </div>

              {!compact && (
                <div className="relative z-10 ml-auto flex flex-shrink-0 items-center gap-3">
                  {usual && (
                    <MetaText
                      testId="routine-fold-usual"
                      className="hidden md:inline"
                      tooltip={{ label: 'Usually at' }}
                    >
                      {usual}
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
                  names above it. A dot in the routine's colour, as a project's
                  is: the icon itself moved beside the name (2026-12-09). */}
                  <span className="flex w-1.5 min-w-0 flex-shrink-0 items-center gap-1.5 lg:@min-[540px]/canvas:w-24">
                    <span
                      aria-hidden
                      className="h-1.5 w-1.5 flex-shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span className="hidden truncate text-2xs font-medium text-muted-foreground lg:@min-[540px]/canvas:block">
                      Routine
                    </span>
                  </span>
                  <span aria-hidden className="w-9 flex-shrink-0" />
                  {/* The duration column's 48px, flush right like the members'
                  lengths below; "left" runs out leftward into the empty 36px
                  before it (flex-end overflows to the start), so the marks
                  keep lining up with the week dots. */}
                  <span className="flex w-12 flex-shrink-0 justify-end whitespace-nowrap">
                    <MetaText
                      testId="routine-fold-left"
                      className="text-right"
                      tooltip={
                        finished
                          ? undefined
                          : minutesLeft
                            ? {
                                label: 'Time left',
                                detail: formatDurationLong(minutesLeft),
                              }
                            : undefined
                      }
                    >
                      {finished ? 'done' : minutesLeft ? `${formatDuration(minutesLeft)} left` : ''}
                    </MetaText>
                  </span>
                </div>
              )}
            </div>
          </HoverCard.Trigger>
        </ContainerContextMenu>
        <HoverCard.Portal>
          <HoverCard.Content
            side="bottom"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            data-testid="routine-peek"
            className="glass-surface text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 z-50 w-80 rounded-lg border p-4 shadow-md outline-hidden"
          >
            <RoutinePeek
              routine={routine}
              rows={rows}
              dateStr={dateStr}
              color={color}
              usual={usual}
              minutesLeft={finished ? 0 : minutesLeft}
            />
          </HoverCard.Content>
        </HoverCard.Portal>
      </HoverCard.Root>

      {open && (
        // The members on a thin rail under the box, in the routine's order,
        // and put in a new one here by drag or Move up/down: that writes the
        // ROUTINE's order (routine_items), the one every place a routine is
        // drawn reads, never the items' own. Ticked members move too, since
        // this order is the routine's and not today's.
        <ReorderSection
          id={`routine:${routine.id}:${dateStr}`}
          rows={live}
          dateStr={dateStr}
          completedAs={neverSettled}
          enabled
          onReorder={(sequence) => reorderMembers(routine.id, sequence)}
          className="pl-6"
        >
          {/* Grip on the rail (Kirby's pick, 2026-12-07): each member draws its
              own stretch of the rail, centred under the box above, and its
              reorder grip sits on it, the line parting round the grip while
              the row is hovered. A mask, not a background, so it parts the
              same on any surface. */}
          <div
            data-testid="routine-fold-members"
            className="[&_[data-testid=reorder-grip]]:-left-[14.5px] [&_[data-testid=reorder-grip]]:pr-0"
          >
            {live.map((row, i) => (
              <div key={row.item.id} className="group/member relative">
                {/* Each member's step number sits ON the rail, the line parting
                    round it (a mask, so it parts the same on any surface). The
                    hovered row's grip takes the number's place on a wider
                    gap. A week column's compact fold has no room and no numbers. */}
                <span
                  aria-hidden
                  data-fold-rail=""
                  className={cn(
                    'bg-border pointer-events-none absolute inset-y-0 -left-2 w-px group-first/member:top-1 group-last/member:bottom-1 group-hover/member:[mask-image:linear-gradient(to_bottom,black_calc(50%-10px),transparent_calc(50%-10px),transparent_calc(50%+10px),black_calc(50%+10px))]',
                    !compact &&
                      '[mask-image:linear-gradient(to_bottom,black_calc(50%-7px),transparent_calc(50%-7px),transparent_calc(50%+7px),black_calc(50%+7px))]',
                  )}
                />
                {!compact && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 -left-2 flex w-px items-center justify-center group-hover/member:opacity-0"
                  >
                    <span
                      data-testid="routine-fold-step"
                      className="font-num text-muted-foreground/70 text-[9px] leading-none"
                    >
                      {i + 1}
                    </span>
                  </span>
                )}
                {compact ? (
                  <TaskRow row={row as never} density="compact" date={date} />
                ) : (
                  <TaskRow row={row as never} date={date} />
                )}
              </div>
            ))}
            {/* Skipped today: one row of chips on the rail, numberless, the
                numbers above closing up (components/planner/skipped-shelf.tsx). */}
            {skippedRows.length > 0 && (
              <div className="group/member relative">
                <span
                  aria-hidden
                  data-fold-rail=""
                  className="bg-border pointer-events-none absolute inset-y-0 -left-2 w-px group-first/member:top-1 group-last/member:bottom-1"
                />
                <SkippedStepsRow rows={skippedRows as never} dateStr={dateStr} date={date ?? selectedDate} />
              </div>
            )}
          </div>
        </ReorderSection>
      )}
    </div>
  );
}

/**
 * A paused routine where its fold would be (Kirby's pick B, 2026-12-10): one
 * muted row with a moon in the progress box's place, its name, and when it
 * comes back. Its members are not drawn; the routine is resting, not gone.
 *
 * Asleep, not hidden: since routines live on the planner (Display › On the
 * planner), a paused one vanishing read as losing it, and the only way back
 * was Organize. A click anywhere opens it in the right rail (the phone's
 * container sheet), where its switch resumes it; the right-click menu is the
 * container's own. Guilt-free law: muted ink, no count of days, no warning.
 */
function AsleepRoutine({ routine, dateStr, compact }: { routine: Routine; dateStr: string; compact: boolean }) {
  const label = suppressionLabel({ kind: 'paused', until: routine.pausedUntil });
  const open = () => openContainer({ kind: 'routine', id: routine.id });
  return (
    <div data-testid="routine-fold" data-routine-id={routine.id} data-asleep="true" data-date={dateStr}>
      <ContainerContextMenu kind="routine" id={routine.id}>
        <button
          type="button"
          data-testid="routine-fold-open"
          data-container-opener={`routine:${routine.id}`}
          title={`Open ${routine.name}. ${label}`}
          onClick={open}
          className={cn(
            'group relative flex w-full items-center gap-3 rounded-[5px] px-2 text-left text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent',
            compact ? 'py-1' : 'py-1.5',
          )}
        >
          <span aria-hidden className="flex h-4 w-4 flex-shrink-0 items-center justify-center">
            <Moon className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 truncate font-content text-content underline-offset-4 decoration-muted-foreground/40 group-hover:underline group-focus-visible:underline">
            {routine.name}
          </span>
          <span data-testid="routine-fold-asleep" className="min-w-0 shrink-0 truncate text-xs text-muted-foreground/80">
            {compact ? 'Paused' : label}
          </span>
        </button>
      </ContainerContextMenu>
    </div>
  );
}

const neverSettled = () => false;

/** Write a new order for some of a routine's members into the routine's own. */
function reorderMembers(routineId: string, sequence: string[]) {
  const { routines, updateRoutine } = usePlannerStore.getState();
  const routine = routines.find((r) => r.id === routineId);
  if (!routine) return;
  const itemIds = placeSubset(routine.itemIds, sequence);
  if (itemIds.every((id, i) => id === routine.itemIds[i])) return;
  updateRoutine(routineId, { itemIds });
}

/** One member's mark on the rail: filled when done, dashed when skipped. */
function MemberMark({ row, dateStr }: { row: SortableRow; dateStr: string }) {
  const p = foldProgress([row], dateStr);
  return (
    <i
      className={cn(
        'block h-1 flex-1 rounded-full',
        p.done ? 'bg-muted-foreground' : p.skipped ? 'bg-muted-foreground/40' : 'bg-border',
      )}
    />
  );
}

/** The box's edge, clockwise from the top middle, on the 5px corners of the item checkbox. */
const EDGE =
  'M8 .75H11A4.25 4.25 0 0 1 15.25 5V11A4.25 4.25 0 0 1 11 15.25H5A4.25 4.25 0 0 1 .75 11V5A4.25 4.25 0 0 1 5 .75Z';

/**
 * The fold's progress mark (Kirby's pick, 2026-12-06): the item checkbox's own
 * rounded square, with a line that runs round its edge as members are ticked.
 * It moves by a transition on the same element, so each tick draws the next
 * stretch; a fold that mounts already part-way shows it without motion. The
 * last tick turns it into the checkbox's done look and draws the tick in
 * (animateItemCheck), on its own element so nothing dims it.
 */
export function ProgressBox({ done, total, finished }: { done: number; total: number; finished: boolean }) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const wasFinished = useRef(finished);
  // Before paint, so the tick never shows a frame ahead of its own draw-in.
  useLayoutEffect(() => {
    if (finished && !wasFinished.current) animateItemCheck(boxRef.current, false);
    wasFinished.current = finished;
  }, [finished]);

  const share = total ? Math.min(1, done / total) : 0;
  return (
    <span
      ref={boxRef}
      aria-hidden
      data-testid="routine-fold-mark"
      data-progress={finished ? 'done' : String(Math.round(share * 100))}
      className={cn(
        'relative flex h-4 w-4 flex-shrink-0 items-center justify-center overflow-hidden rounded-[5px] inset-ring transition-[background-color,box-shadow]',
        finished
          ? 'inset-ring-check-fill bg-check-fill shadow-[var(--check-shadow)]'
          : 'inset-ring-muted-foreground/45 bg-surface-3',
      )}
    >
      {finished ? (
        <ItemTick />
      ) : (
        <svg viewBox="0 0 16 16" className="absolute inset-0 size-full overflow-visible">
          <path
            d={EDGE}
            pathLength={1}
            fill="none"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeDasharray="1"
            strokeDashoffset={1 - share}
            className={cn(
              'stroke-foreground transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none',
              share === 0 && 'opacity-0',
            )}
          />
        </svg>
      )}
    </span>
  );
}

/**
 * The routine's icon in its own colour on a faint tile of it, at the head of
 * the peek. Off the row itself since 2026-12-10 (Kirby): the row keeps only
 * the colour dot in the tag column.
 */
function RoutineGlyph({ routine, color }: { routine: Routine; color: string }) {
  return (
    <span
      aria-hidden
      data-testid="routine-peek-glyph"
      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px]"
      style={{
        color,
        backgroundColor: `color-mix(in oklab, ${color} 20%, transparent)`,
      }}
    >
      <CategoryIcon glyph={routine.icon} name={routine.name} className="h-3 w-3 text-current" />
    </span>
  );
}

/**
 * The peek's body: every member in the routine's order with today's tick and
 * its length, the next one in full ink, and a way to the routine's page.
 */
function RoutinePeek({
  routine,
  rows,
  dateStr,
  color,
  usual,
  minutesLeft,
}: {
  routine: Routine;
  rows: readonly SortableRow[];
  dateStr: string;
  color: string;
  usual: string | null;
  minutesLeft: number;
}) {
  const nextId = rows.find((r) => !isRowCompletedOn(r, dateStr) && !isRowSkippedOn(r, dateStr))?.item.id;
  const count = `${rows.length} ${rows.length === 1 ? 'habit' : 'habits'}`;
  return (
    <div className="text-xs">
      <div className="flex items-center gap-2">
        <RoutineGlyph routine={routine} color={color} />
        <p className="min-w-0 truncate font-medium text-sm text-foreground">{routine.name}</p>
      </div>
      <p className="text-muted-foreground mt-1 mb-3 text-2xs">{usual ? `${usual} · ${count}` : count}</p>
      <ol className="space-y-2">
        {rows.map((row) => {
          const done = isRowCompletedOn(row, dateStr);
          const skipped = !done && isRowSkippedOn(row, dateStr);
          const minutes = (row.item as { duration?: number }).duration;
          return (
            <li
              key={row.item.id}
              data-testid="routine-peek-member"
              data-state={done ? 'done' : skipped ? 'skipped' : row.item.id === nextId ? 'next' : 'open'}
              className="flex items-center gap-2.5"
            >
              <span
                aria-hidden
                className={cn(
                  'relative flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] inset-ring',
                  done ? 'inset-ring-check-fill bg-check-fill' : 'inset-ring-muted-foreground/45',
                )}
              >
                {done && <ItemTick />}
              </span>
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  row.item.id === nextId ? 'font-medium text-foreground' : 'text-muted-foreground',
                  skipped && 'line-through decoration-muted-foreground/50',
                )}
              >
                {row.item.title}
              </span>
              <span className="font-num text-muted-foreground/70 shrink-0 text-2xs">
                {done ? 'done' : skipped ? 'skipped' : minutes ? formatDuration(minutes) : ''}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="text-muted-foreground mt-3 flex items-center justify-between border-t pt-2.5 text-2xs">
        <span>{minutesLeft ? `${formatDuration(minutesLeft)} left` : rows.length ? 'All done' : ''}</span>
        <Link href={`/routine/${routine.id}`} className="hover:text-foreground underline-offset-2 hover:underline">
          Open routine ›
        </Link>
      </div>
    </div>
  );
}
