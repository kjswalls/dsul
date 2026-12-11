'use client';

import { CornerUpLeft } from 'lucide-react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { ItemContextMenu } from '@/components/planner/item-context-menu';
import type { RowItem } from '@/components/primitives/task-row';
import { usePlannerStore } from '@/lib/planner-store';
import { openEditFor } from '@/lib/ui-store';
import { useSelectionStore, rangeIds } from '@/lib/selection-store';
import { isRowSkippedOn, type SortableRow } from '@/lib/sort-rows';
import { foldedItemIds } from '@/lib/routine-fold';
import type { Routine } from '@/lib/planner-types';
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
 */
export function SkippedShelf({
  rows,
  dateStr,
  date,
  className,
}: {
  rows: RowItem[];
  dateStr: string;
  date: Date;
  className?: string;
}) {
  if (rows.length === 0) return null;
  return (
    <div
      data-testid="skipped-shelf"
      className={cn('border-border/70 flex flex-wrap items-center gap-1.5 border-t px-2 pt-2.5', className)}
    >
      <span className="text-muted-foreground/80 mr-1 text-[11px]">Skipped</span>
      {rows.map((row) => (
        <SkippedChip key={row.item.id} row={row} dateStr={dateStr} date={date} />
      ))}
    </div>
  );
}

export function SkippedChip({ row, dateStr, date }: { row: RowItem; dateStr: string; date: Date }) {
  const { item, itemType } = row;
  const setItemSkipped = usePlannerStore((s) => s.setItemSkipped);
  const selected = useSelectionStore((s) => s.selectedIds.has(item.id));
  const projected = item as { type?: string; customType?: string };
  const typeName = projected.type === 'custom' ? projected.customType! : itemType;

  // The row's own click contract: Ctrl/⌘ toggles, Shift extends, a plain click
  // selects it and opens it in the sidebar.
  const open = (e: ReactMouseEvent) => {
    const selection = useSelectionStore.getState();
    if (e.metaKey || e.ctrlKey) return selection.toggle(item.id);
    if (e.shiftKey) return selection.selectRange(rangeIds(selection.anchorId, item.id));
    selection.replace([item.id]);
    openEditFor(item, itemType);
  };

  return (
    <ItemContextMenu item={item} date={date}>
      <span
        data-testid="item-card"
        data-item-id={item.id}
        data-item-kind={itemType}
        data-item-type={typeName}
        data-settle-key={`${dateStr}|${item.id}`}
        data-row-variant="skipped"
        data-selected={selected ? 'true' : 'false'}
        className={cn(
          'inline-flex h-[22px] min-w-0 max-w-full items-stretch rounded-[5px] text-[11px]',
          selected ? 'bg-[var(--row-selected)]' : 'bg-secondary'
        )}
      >
        <button
          type="button"
          onClick={open}
          title="Open"
          className="text-muted-foreground hover:text-foreground hover-wash focus-visible:ring-ring inline-flex min-w-0 items-center rounded-l-[5px] pr-1.5 pl-2 focus-visible:ring-2 focus-visible:outline-none"
        >
          <span data-row-title="muted" className="max-w-[190px] truncate">
            {item.title}
          </span>
        </button>
        <button
          type="button"
          title="Unskip"
          aria-label={`Unskip ${item.title}`}
          data-testid="item-unskip-button"
          onClick={() => setItemSkipped(item.id, false, date)}
          className="text-muted-foreground/80 hover:text-foreground hover-wash border-muted-foreground/25 focus-visible:ring-ring inline-grid w-[22px] shrink-0 place-items-center rounded-r-[5px] border-l focus-visible:ring-2 focus-visible:outline-none"
        >
          <CornerUpLeft className="size-3" aria-hidden />
        </button>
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
export function SkippedStepsRow({ rows, dateStr, date }: { rows: RowItem[]; dateStr: string; date: Date }) {
  if (rows.length === 0) return null;
  return (
    <div data-testid="fold-skipped-row" className="flex w-full items-start gap-3 px-2 py-1.5">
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
