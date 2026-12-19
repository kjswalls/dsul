'use client';

import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeftToLine,
  Check,
  ChevronDown,
  CircleSlash,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Send,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { useItemEvents } from '@/components/planner/item-timeline';
import { getItemEventsAvailable } from '@/lib/db';
import {
  buildHistory,
  editCount,
  happenedOnly,
  historyStrip,
  type HistoryIcon,
  type HistoryRow,
} from '@/lib/item-history';
import { useViewStore } from '@/lib/view-store';
import type { Item } from '@/lib/planner-types';
import { cn } from '@/lib/utils';

/** Open or shut, one answer for every item on this device (view-store's fold list). */
const HISTORY_FOLD_KEY = 'item-history';

const ICONS: Record<HistoryIcon, LucideIcon> = {
  added: Plus,
  deleted: Trash2,
  done: Check,
  reopened: RotateCcw,
  'let-go': CircleSlash,
  paused: Pause,
  resumed: Play,
  moved: Redo2,
  braindump: ArrowLeftToLine,
  handed: Send,
  agent: Activity,
  said: MessageSquare,
  edit: Pencil,
};

/** "6:34 pm", the way the rest of the panel says a time. */
function timeWords(at: number): string {
  return new Date(at)
    .toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    .replace(/\s?([AP])M$/i, (_, p: string) => ` ${p.toLowerCase()}m`);
}

function Row({ row }: { row: HistoryRow }) {
  const Icon = ICONS[row.icon];
  const notYou = row.actor !== 'you';
  return (
    <li className="flex items-start gap-2.5 py-1" data-testid="item-history-row" data-by={row.actor}>
      {/* Anything the AI, an agent or a recipe did wears the aurora on its
          tile's rim (globals.css [data-ai-tile]); your own rows sit plain. */}
      <span
        className={cn(
          'mt-px grid size-5 shrink-0 place-items-center rounded-[6px] text-muted-foreground',
          !notYou && 'bg-surface-3'
        )}
        data-ai-tile={notYou ? '' : undefined}
        aria-hidden
      >
        <Icon className="size-3" strokeWidth={2.2} />
      </span>
      <span className="line-clamp-2 min-w-0 flex-1 pt-px text-[13px] leading-[18px] text-foreground">
        {row.text}
        {row.by && <span className="text-muted-foreground"> · {row.by}</span>}
      </span>
      <time className="shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">{timeWords(row.at)}</time>
    </li>
  );
}

/** One bead a day, darker the more happened; today ringed. */
function Beads({ counts }: { counts: readonly number[] }) {
  return (
    <span className="flex items-center gap-1" aria-hidden data-testid="item-history-beads">
      {counts.map((n, i) => (
        <span
          key={i}
          data-count={n}
          className={cn(
            'size-[7px] shrink-0 rounded-[2px]',
            n === 0 ? 'bg-day-off/25' : n === 1 ? 'bg-foreground/25' : n < 4 ? 'bg-foreground/45' : 'bg-foreground/75',
            i === counts.length - 1 && 'ring-foreground/45 ring-offset-surface-2 ring-[1px] ring-offset-[1.5px]'
          )}
        />
      ))}
    </span>
  );
}

/**
 * An item's History as one quiet well (Kirby's pick L3, 2026-12-19): the word,
 * the last two weeks as a strip of beads, the count, and a chevron. It opens
 * in place to what happened, newest first by day, your own small edits behind
 * "Show all edits". It took the place of the phone's always-open Timeline and
 * of the desktop panel's ⋯ › History popover, so changes live here and
 * nowhere else. Open or shut is remembered on this device for every item.
 *
 * Quiet when there is nothing: no well over an empty history.
 */
export function HistoryWell({ item, label = 'History' }: { item: Item; label?: string }) {
  const events = useItemEvents(item);
  const open = useViewStore((s) => s.openRoutineFolds.includes(HISTORY_FOLD_KEY));
  const setOpen = useViewStore((s) => s.setRoutineFoldOpen);
  const [all, setAll] = useState(false);
  const days = useMemo(() => buildHistory(events ?? [], new Date()), [events]);
  const strip = useMemo(() => historyStrip(days, new Date()), [days]);
  if (!getItemEventsAvailable() || days.length === 0) return null;

  const recent = strip.reduce((a, b) => a + b, 0);
  const edits = editCount(days);
  const shown = all ? days : happenedOnly(days);
  const words =
    recent === 0
      ? 'nothing in the last two weeks'
      : `${recent} ${recent === 1 ? 'change' : 'changes'} in the last two weeks`;

  return (
    <section
      data-testid="item-history"
      data-open={open ? 'true' : 'false'}
      className="bg-surface-2 flex flex-col rounded-[9px] shadow-[inset_0_0_0_0.5px_var(--border)]"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${label}, ${words}`}
        data-testid="item-history-toggle"
        onClick={() => setOpen(HISTORY_FOLD_KEY, !open)}
        className="hover:bg-accent/50 focus-visible:ring-ring flex min-h-[52px] w-full items-center gap-3.5 rounded-[9px] px-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        <span className="text-foreground text-sm font-medium">{label}</span>
        <span className="flex-1" />
        <Beads counts={strip} />
        {recent > 0 && (
          <span className="text-muted-foreground text-[13px] tabular-nums" aria-hidden>
            {recent}
          </span>
        )}
        <ChevronDown
          className={cn('text-muted-foreground size-3.5 shrink-0 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open && (
        <div className="flex flex-col gap-3 px-4 pt-1 pb-3" data-item-history="">
          {shown.length === 0 ? (
            <p className="text-muted-foreground py-1 text-xs" data-testid="item-history-empty">
              Only your own small edits so far.
            </p>
          ) : (
            <ol className="flex flex-col gap-3">
              {shown.map((day) => (
                <li key={day.key} className="flex flex-col gap-0.5">
                  <span className="text-muted-foreground pb-1 text-[11.5px] font-medium">{day.label}</span>
                  <ol className="flex flex-col">
                    {day.rows.map((row) => (
                      <Row key={row.key} row={row} />
                    ))}
                  </ol>
                </li>
              ))}
            </ol>
          )}
          {edits > 0 && (
            <button
              type="button"
              onClick={() => setAll((v) => !v)}
              data-testid="item-history-all"
              aria-pressed={all}
              className="text-muted-foreground hover:text-foreground self-start text-[12.5px] transition-colors"
            >
              {all ? 'Hide your edits' : `Show all edits (${edits})`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
