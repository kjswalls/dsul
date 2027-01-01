'use client';

import { ChevronDown, ChevronRight, CornerUpLeft, Moon, Play } from 'lucide-react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { ItemContextMenu } from '@/components/planner/item-context-menu';
import type { RowItem } from '@/components/primitives/task-row';
import { RailTooltip } from '@/components/primitives/pills';
import { usePlannerStore } from '@/lib/planner-store';
import { openEditFor } from '@/lib/ui-store';
import { useSelectionStore, rangeIds } from '@/lib/selection-store';
import { isRowSkippedOn, type SortableRow } from '@/lib/sort-rows';
import { foldedItemIds } from '@/lib/routine-fold';
import type { Item, Routine, Season } from '@/lib/planner-types';
import type { MovedOffDay, PausedOnDay } from '@/lib/day-items';
import { canMoveDayTo } from '@/lib/day-moves';
import { toDateStr } from '@/lib/recurrence';
import { dayWord, formatTargetDay } from '@/lib/row-moves';
import { ContainerContextMenu } from '@/components/planner/container-context-menu';
import { openContainer } from '@/lib/open-container';
import { setGateOn } from '@/lib/gate-toggle';
import { formatDay, seasonResumeDate } from '@/lib/active';
import { useIsMobile } from '@/hooks/use-mobile';
import { useViewStore } from '@/lib/view-store';
import { cn } from '@/lib/utils';

/**
 * The day's skipped occurrences, gathered into one line at its foot.
 *
 * A skip is a decision the user already made, so the day stops spending a row
 * on it: every skipped LOOSE row leaves its section and lands here as a small
 * chip (the item panel's clearable-chip shape: title | hairline | action). The
 * title opens the item, exactly as the row's own click did; the corner arrow,
 * always shown so nothing moves on hover and the phone needs no hover, unskips.
 * A routine's or a project's folded member stays inside its fold, which keeps
 * its own skipped mark and counts it in its progress.
 *
 * Each chip keeps the row's test contract (`item-card`, `data-row-variant=
 * "skipped"`, `item-unskip-button`) and its settle key, so a skip or an unskip
 * still lands through the planner's settle pass like any other row change.
 *
 * Display's Show skipped (on by default) draws all of this; off, a skipped
 * occurrence never reaches a view (lib/day-items.ts), fold members included.
 *
 * Under it, the day's MOVED line: each repeating item's occurrence that was put
 * on another day, as "Gym → Sat". It follows Show skipped: both say what left
 * the day.
 *
 * Under that, the day's PAUSED line (Kirby's pick A, 2026-12-11, widened
 * 2026-12-13): everything paused that would have landed on this day
 * (DayItems' `paused`), each a chip of the same shape, a moon and its name | a
 * play key that resumes it. An item paused on its own is its own chip; a
 * paused routine or an off season is one chip for all it holds, whose members
 * are drawn nowhere else. Resting, not gone: pausing never means hunting for
 * it in Organize. Display's Show paused draws the line (on by default). The
 * lines share one hairline, Skipped first.
 *
 * A skip fades the row out and its chip up here, with one gentle wash
 * (lib/skip-travel.ts), which finds the shelf by `data-skip-shelf`, a new line
 * by `data-shelf-line` (whose `data-shelf-label` fades up with the chip), and
 * the folded phone line's count by `data-shelf-count` and its ground by
 * `data-shelf-plate`.
 *
 * On the phone (Kirby's Folded line, 2026-12-15) both lines start folded into
 * one quiet line, "2 skipped · 1 paused ›"; a tap unfolds them, and the
 * device remembers it (view-store's `phoneShelfOpen`). Folded, a skip's
 * count fades up and the folded line takes the wash.
 */
export function SkippedShelf({
  rows,
  moved = [],
  paused,
  dateStr,
  date,
  className,
}: {
  rows: RowItem[];
  /** What was moved off this day (DayItems' `moved`). */
  moved?: readonly MovedOffDay[];
  /** The day's Paused line; absent draws none. */
  paused?: PausedOnDay;
  dateStr: string;
  date: Date;
  className?: string;
}) {
  const pausedCount = paused ? paused.items.length + paused.routines.length + paused.seasons.length : 0;
  const phone = useIsMobile();
  const phoneOpen = useViewStore((s) => s.phoneShelfOpen);
  const setPhoneOpen = useViewStore((s) => s.setPhoneShelfOpen);
  if (rows.length === 0 && moved.length === 0 && pausedCount === 0) return null;
  const folded = phone && !phoneOpen;
  const Chevron = folded ? ChevronRight : ChevronDown;
  return (
    <div
      data-skip-shelf={dateStr}
      data-shelf-folded={folded ? 'true' : undefined}
      className={cn('border-border/70 flex flex-col gap-1.5 border-t px-2 pt-2.5', className)}
    >
      {phone && (
        <button
          type="button"
          data-testid="shelf-fold"
          aria-expanded={!folded}
          onClick={() => setPhoneOpen(folded)}
          className="text-muted-foreground/80 -my-1 -ml-2 flex h-8 items-center self-start text-(length:--text-xs)"
        >
          {/* What the wash paints: about 8px clear of the words on every side,
              inside a taller tap target. The left pad hangs into the shelf's own,
              so the words stay in line with the chips; the right one is short
              because the chevron's glyph sits well inside its box. */}
          <span data-shelf-plate className="flex h-[26px] items-center gap-1 pr-1 pl-2">
            {/* Two spans, so a skip can fade up its own count (lib/skip-travel.ts). */}
            <span data-shelf-summary>
              {rows.length > 0 && <span data-shelf-count="skipped">{rows.length} skipped</span>}
              {rows.length > 0 && moved.length > 0 && ' · '}
              {moved.length > 0 && <span data-shelf-count="moved">{moved.length} moved</span>}
              {rows.length + moved.length > 0 && pausedCount > 0 && ' · '}
              {pausedCount > 0 && <span data-shelf-count="paused">{pausedCount} paused</span>}
            </span>
            <Chevron aria-hidden className="size-3.5" strokeWidth={1.75} />
          </span>
        </button>
      )}
      {!folded && rows.length > 0 && (
        <div data-testid="skipped-shelf" data-shelf-line={`skipped:${dateStr}`} className="flex flex-wrap items-center gap-1.5">
          <span data-shelf-label data-shelf-cap className="text-muted-foreground/80 mr-1 w-12 shrink-0 text-(length:--text-xs)">
            Skipped
          </span>
          {rows.map((row) => (
            <SkippedChip key={row.item.id} row={row} dateStr={dateStr} date={date} />
          ))}
        </div>
      )}
      {!folded && moved.length > 0 && (
        <div data-testid="moved-shelf" data-shelf-line={`moved:${dateStr}`} className="flex flex-wrap items-center gap-1.5">
          <span data-shelf-label data-shelf-cap className="text-muted-foreground/80 mr-1 w-12 shrink-0 text-(length:--text-xs)">
            Moved
          </span>
          {moved.map((m) => (
            <MovedChip key={m.item.id} moved={m} dateStr={dateStr} />
          ))}
        </div>
      )}
      {!folded && paused && pausedCount > 0 && (
        <div data-testid="paused-shelf" className="flex flex-wrap items-center gap-1.5">
          <span data-shelf-cap className="text-muted-foreground/80 mr-1 w-12 shrink-0 text-(length:--text-xs)">
            Paused
          </span>
          {paused.routines.map((routine) => (
            <PausedRoutineChip key={routine.id} routine={routine} />
          ))}
          {paused.seasons.map((season) => (
            <PausedSeasonChip key={season.id} season={season} dateStr={dateStr} />
          ))}
          {paused.items.map((row) => (
            <PausedItemChip key={row.item.id} row={row} dateStr={dateStr} date={date} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * One chip on the Paused line: the Skipped chip's shape with a moon before the
 * name. The name opens the thing (an item in the sidebar, a container in the
 * right rail or the phone's sheet); the play key resumes it through the same
 * write Organize's Resume makes. Hovering the name says when it comes back, and
 * only when it has a day to (Kirby, 2026-12-23). Touch has no hover: a tap opens
 * the thing, which says the same date. Guilt-free law: never how long it has
 * been away.
 */
function PausedChip({
  name,
  until,
  onOpen,
  onResume,
  opener,
  selected,
  attrs,
}: {
  name: string;
  /** The day it comes back on its own; absent when it waits to be resumed. */
  until?: string;
  onOpen: (e: ReactMouseEvent) => void;
  onResume: () => void;
  opener?: string;
  selected?: boolean;
  attrs: Record<string, string>;
}) {
  const opens = (
    <button
      type="button"
      data-container-opener={opener}
      onClick={onOpen}
      // With a day, the tooltip carries the full name; without one there is only a cut-off name to spell out.
      title={until ? undefined : name}
      className="text-muted-foreground hover:text-foreground hover-wash focus-visible:ring-ring inline-flex min-w-0 items-center gap-1 rounded-l-[5px] pr-1.5 pl-2 focus-visible:ring-2 focus-visible:outline-none"
    >
      <Moon className="size-2.5 shrink-0" aria-hidden />
      <span data-chip-name className="max-w-[190px] truncate">{name}</span>
    </button>
  );
  return (
    <span
      data-testid="paused-chip"
      data-shelf-chip=""
      {...attrs}
      className={cn(
        'inline-flex h-[22px] min-w-0 max-w-full items-stretch rounded-[5px] text-(length:--text-xs)',
        selected ? 'bg-[var(--row-selected)]' : 'bg-secondary'
      )}
    >
      {until ? (
        <RailTooltip label={name} detail={`Back ${formatDay(until)}`}>
          {opens}
        </RailTooltip>
      ) : (
        opens
      )}
      <button
        type="button"
        title="Resume"
        aria-label={`Resume ${name}`}
        data-testid="paused-resume-button"
        onClick={onResume}
        className="text-muted-foreground/80 hover:text-foreground hover-wash border-muted-foreground/25 focus-visible:ring-ring inline-grid w-[22px] shrink-0 place-items-center rounded-r-[5px] border-l focus-visible:ring-2 focus-visible:outline-none"
      >
        <Play className="size-2.5" aria-hidden />
      </button>
    </span>
  );
}

function PausedRoutineChip({ routine }: { routine: Routine }) {
  return (
    <ContainerContextMenu kind="routine" id={routine.id}>
      <PausedChip
        name={routine.name}
        until={routine.pausedUntil}
        opener={`routine:${routine.id}`}
        onOpen={() => openContainer({ kind: 'routine', id: routine.id })}
        onResume={() => setGateOn('routine', routine.id, true)}
        attrs={{ 'data-paused-kind': 'routine', 'data-routine-id': routine.id }}
      />
    </ContainerContextMenu>
  );
}

function PausedSeasonChip({ season, dateStr }: { season: Season; dateStr: string }) {
  return (
    <ContainerContextMenu kind="season" id={season.id}>
      <PausedChip
        name={season.name}
        until={seasonResumeDate(season, dateStr)}
        opener={`season:${season.id}`}
        onOpen={() => openContainer({ kind: 'season', id: season.id })}
        onResume={() => setGateOn('season', season.id, true)}
        attrs={{ 'data-paused-kind': 'season', 'data-season-id': season.id }}
      />
    </ContainerContextMenu>
  );
}

function PausedItemChip({ row, dateStr, date }: { row: PausedOnDay['items'][number]; dateStr: string; date: Date }) {
  const { item, itemType } = row;
  const setItemPaused = usePlannerStore((s) => s.setItemPaused);
  const selected = useSelectionStore((s) => s.selectedIds.has(item.id));
  return (
    <ItemContextMenu item={item} date={date}>
      <PausedChip
        name={item.title}
        until={(item as { pausedUntil?: string }).pausedUntil}
        onOpen={(e) => openRow(e, row as RowItem, dateStr)}
        onResume={() => setItemPaused(item.id, false)}
        selected={selected}
        attrs={{ 'data-paused-kind': 'item', 'data-item-id': item.id, 'data-item-kind': itemType }}
      />
    </ItemContextMenu>
  );
}

/** The row's own click contract: Ctrl/⌘ toggles (so does any tap while the phone is selecting), Shift extends, a plain click selects it and opens it in the sidebar. */
function openRow(e: ReactMouseEvent, row: RowItem, dateStr: string) {
  const { item, itemType } = row;
  const selection = useSelectionStore.getState();
  if (e.metaKey || e.ctrlKey || selection.selecting) return selection.toggle(item.id);
  if (e.shiftKey) return selection.selectRange(rangeIds(selection.anchorId, item.id));
  selection.replace([item.id]);
  openEditFor(item, itemType, dateStr);
}

export function SkippedChip({ row, dateStr, date }: { row: RowItem; dateStr: string; date: Date }) {
  const { item, itemType } = row;
  const setItemSkipped = usePlannerStore((s) => s.setItemSkipped);
  const selected = useSelectionStore((s) => s.selectedIds.has(item.id));
  const projected = item as { type?: string; customType?: string };
  const typeName = projected.type === 'custom' ? projected.customType! : itemType;

  const open = (e: ReactMouseEvent) => openRow(e, row, dateStr);

  return (
    <ItemContextMenu item={item} date={date}>
      <span
        data-testid="item-card"
        data-item-id={item.id}
        data-item-kind={itemType}
        data-item-type={typeName}
        data-settle-key={`${dateStr}|${item.id}`}
        data-row-variant="skipped"
        data-shelf-chip=""
        data-selected={selected ? 'true' : 'false'}
        className={cn(
          'inline-flex h-[22px] min-w-0 max-w-full items-stretch rounded-[5px] text-(length:--text-xs)',
          selected ? 'bg-[var(--row-selected)]' : 'bg-secondary'
        )}
      >
        <button
          type="button"
          onClick={open}
          title="Open"
          className="text-muted-foreground hover:text-foreground hover-wash focus-visible:ring-ring inline-flex min-w-0 items-center rounded-l-[5px] pr-1.5 pl-2 focus-visible:ring-2 focus-visible:outline-none"
        >
          <span data-row-title="muted" data-chip-name className="max-w-[190px] truncate">
            {item.title}
          </span>
        </button>
        <button
          type="button"
          title="Unskip"
          aria-label={`Unskip ${item.title}`}
          data-testid="item-unskip-button"
          // Unskips on the cached planner too (lib/preview-edit-gate.ts).
          data-preview-ok="tap"
          onClick={() => setItemSkipped(item.id, false, date)}
          className="text-muted-foreground/80 hover:text-foreground hover-wash border-muted-foreground/25 focus-visible:ring-ring inline-grid w-[22px] shrink-0 place-items-center rounded-r-[5px] border-l focus-visible:ring-2 focus-visible:outline-none"
        >
          <CornerUpLeft className="size-2.5" aria-hidden />
        </button>
      </span>
    </ItemContextMenu>
  );
}

/**
 * One occurrence done on another day instead (Kirby's pick A, 2027-01-01):
 * "Gym → Sat" on the day it left. The title opens the item, and the corner arrow
 * puts it back. The arrow goes once it can't: the occurrence is done, or this
 * day has gone by (lib/day-moves.ts). Keyed as the row it was, so the planner's
 * motion finds it (lib/skip-travel.ts).
 */
function MovedChip({ moved, dateStr }: { moved: MovedOffDay; dateStr: string }) {
  const { item, itemType, to } = moved;
  const moveItemDay = usePlannerStore((s) => s.moveItemDay);
  const tz = usePlannerStore((s) => s.userTimezone) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const selected = useSelectionStore((s) => s.selectedIds.has(item.id));
  const back = canMoveDayTo({ type: itemType, ...item } as Item, dateStr, null, toDateStr(new Date(), tz));
  const [y, m, d] = to.split('-').map(Number);
  return (
    // Its verbs act on the day it is done on now, not the one it left.
    <ItemContextMenu item={item} date={new Date(y, m - 1, d, 12)}>
      <span
        data-testid="moved-chip"
        data-item-id={item.id}
        data-item-kind={itemType}
        data-settle-key={`${dateStr}|${item.id}`}
        data-row-variant="moved"
        data-shelf-chip=""
        className={cn(
          'inline-flex h-[22px] min-w-0 max-w-full items-stretch rounded-[5px] text-(length:--text-xs)',
          selected ? 'bg-[var(--row-selected)]' : 'bg-secondary'
        )}
      >
        <button
          type="button"
          onClick={(e) => openRow(e, { itemType, item } as RowItem, to)}
          title={`Moved to ${formatTargetDay(to)}`}
          className={cn(
            'text-muted-foreground hover:text-foreground hover-wash focus-visible:ring-ring inline-flex min-w-0 items-center gap-1 pl-2 focus-visible:ring-2 focus-visible:outline-none',
            back ? 'rounded-l-[5px] pr-1.5' : 'rounded-[5px] pr-2'
          )}
        >
          <span data-row-title="muted" data-chip-name className="max-w-[190px] truncate">
            {item.title}
          </span>
          <span aria-hidden>→</span>
          <span className="sr-only">moved to</span>
          <span className="shrink-0">{dayWord(to, dateStr)}</span>
        </button>
        {back && (
          <button
            type="button"
            title="Put back"
            aria-label={`Put ${item.title} back on ${formatTargetDay(dateStr)}`}
            data-testid="moved-back-button"
            data-preview-ok="tap"
            onClick={() => moveItemDay(item.id, dateStr, null)}
            className="text-muted-foreground/80 hover:text-foreground hover-wash border-muted-foreground/25 focus-visible:ring-ring inline-grid w-[22px] shrink-0 place-items-center rounded-r-[5px] border-l focus-visible:ring-2 focus-visible:outline-none"
          >
            <CornerUpLeft className="size-2.5" aria-hidden />
          </button>
        )}
      </span>
    </ItemContextMenu>
  );
}

/**
 * A fold's skipped members (Kirby's F3a + K4, 2026-12-11): one ordinary row at
 * the foot of an open routine or project, on the fold's rail but with no step
 * number. Its checkbox column holds a calm "skipped" box, the ticked box's own
 * raised card with a dash where the tick would be, so the column of boxes runs
 * unbroken; the skipped members sit beside it as the day shelf's chips.
 * Row padding and gap are TaskRow's, so the line keeps the list's beat however
 * many chips it holds (a busy routine wraps inside the same row).
 */
export function SkippedStepsRow({
  rows,
  dateStr,
  date,
  owner,
}: {
  rows: RowItem[];
  dateStr: string;
  date: Date;
  /** The fold's own settle key, so the line glides with its fold's members when one above it leaves. */
  owner: string;
}) {
  if (rows.length === 0) return null;
  return (
    <div
      data-testid="fold-skipped-row"
      data-settle-key={`skipped-steps:${owner}`}
      data-settle-role="frame"
      className="flex w-full items-start gap-3 px-2 py-1.5">
      <span
        aria-label="Skipped"
        title="Skipped"
        className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-[var(--check-fill)] shadow-[var(--check-shadow)]"
      >
        <span aria-hidden className="bg-muted-foreground h-[1.5px] w-[7px] rounded-full" />
      </span>
      <span className="-my-[2.5px] flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
        {rows.map((row) => (
          <SkippedChip key={row.item.id} row={row} dateStr={dateStr} date={date} />
        ))}
      </span>
    </div>
  );
}

/** Pull the loose rows skipped on `dateStr` out of a list of entries. */
type LooseEntry<E> = Extract<E, { kind: 'row'; row: SortableRow }>;

export function takeSkipped<E extends { kind: string }>(
  entries: E[],
  dateStr: string
): { kept: E[]; skipped: LooseEntry<E>['row'][] } {
  const kept: E[] = [];
  const skipped: LooseEntry<E>['row'][] = [];
  for (const e of entries) {
    const row = e.kind === 'row' ? (e as LooseEntry<E>).row : null;
    if (row && isRowSkippedOn(row, dateStr)) skipped.push(row);
    else kept.push(e);
  }
  return { kept, skipped };
}

/**
 * Split a flat row list into what stays and what goes to the Skipped line.
 * With `folding` (the routines that fold here), a member of a routine that
 * will fold stays with its fold, which draws its own skipped row.
 */
export function splitSkipped<R extends SortableRow>(
  rows: readonly R[],
  dateStr: string,
  folding: readonly Routine[] | null
): { kept: R[]; skipped: R[] } {
  const folded = folding ? foldedItemIds(rows, folding) : null;
  const kept: R[] = [];
  const skipped: R[] = [];
  for (const r of rows) {
    if (!folded?.has(r.item.id) && isRowSkippedOn(r, dateStr)) skipped.push(r);
    else kept.push(r);
  }
  return { kept, skipped };
}
