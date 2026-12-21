'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftToLine,
  Check,
  CircleSlash,
  History as HistoryGlyph,
  LoaderCircle,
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
import { PropertyChip } from '@/components/primitives/property-chip';
import {
  buildHistory,
  editCount,
  happenedOnly,
  historyStrip,
  type HistoryIcon,
  type HistoryRow,
  type StripDay,
} from '@/lib/item-history';
import type { Item } from '@/lib/planner-types';
import { cn } from '@/lib/utils';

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

const SHORT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const LONG = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const asDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** "Wed, Dec 17 · 2 changes", what a bead says when you hover or press it. */
export function beadWords(day: StripDay, isToday: boolean): string {
  const when = isToday ? 'Today' : LONG.format(asDate(day.date));
  const what = day.count === 0 ? 'no changes' : `${day.count} ${day.count === 1 ? 'change' : 'changes'}`;
  return `${when} · ${what}`;
}

/**
 * The last two weeks as a bead a day (Kirby's M2 round, 2026-12-19): darker
 * the more happened, today ringed, "Last 2 weeks" and the count above, three
 * date marks under. Hover or press a bead and it names its day; one that has
 * rows jumps the list to them.
 */
/** The strip's inset from the popover's edge (px-3.5), and the least room a day's label keeps from it. */
const STRIP_INSET = 14;
const TIP_MARGIN = 8;

function Strip({ strip, onPick }: { strip: readonly StripDay[]; onPick: (date: string) => void }) {
  const [at, setAt] = useState<number | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const [tipLeft, setTipLeft] = useState(0);
  // The label centres on its bead, held at least TIP_MARGIN from the
  // popover's edges: the row sits 14px in, so it may reach 6px past the row.
  useLayoutEffect(() => {
    const row = rowRef.current;
    const tip = tipRef.current;
    if (at === null || !row || !tip) return;
    const bead = row.querySelectorAll<HTMLElement>('[data-testid="item-history-bead"]')[at];
    if (!bead) return;
    const centre = bead.offsetLeft + bead.offsetWidth / 2;
    const w = tip.offsetWidth;
    const lo = -(STRIP_INSET - TIP_MARGIN);
    const hi = row.clientWidth + (STRIP_INSET - TIP_MARGIN) - w;
    setTipLeft(Math.max(lo, Math.min(hi, centre - w / 2)));
  }, [at]);
  const total = strip.reduce((n, d) => n + d.count, 0);
  const last = strip.length - 1;
  const mid = Math.floor(last / 2);
  return (
    <div className="flex flex-col gap-1.5" data-testid="item-history-strip">
      <div className="text-muted-foreground flex items-center justify-between text-[11.5px]">
        <span>Last 2 weeks</span>
        <span className="tabular-nums">{total === 0 ? 'Nothing' : `${total} ${total === 1 ? 'change' : 'changes'}`}</span>
      </div>
      <div
        ref={rowRef}
        className="relative flex h-4 items-center justify-between"
        onPointerLeave={() => setAt(null)}
      >
        {strip.map((d, i) => (
          <button
            key={d.date}
            type="button"
            data-testid="item-history-bead"
            data-count={d.count}
            aria-label={beadWords(d, i === last)}
            onPointerEnter={() => setAt(i)}
            onFocus={() => setAt(i)}
            onBlur={() => setAt(null)}
            onClick={() => {
              setAt(i);
              if (d.count > 0) onPick(d.date);
            }}
            className="focus-visible:outline-none grid size-4 place-items-center"
          >
            <span
              className={cn(
                'size-2 rounded-[2px]',
                d.count === 0 ? 'bg-day-off/25' : d.count === 1 ? 'bg-foreground/25' : d.count < 4 ? 'bg-foreground/45' : 'bg-foreground/75',
                (i === last || i === at) && 'ring-offset-popover ring-[1px] ring-offset-[1.5px]',
                i === at ? 'ring-foreground' : i === last && 'ring-foreground/45'
              )}
            />
          </button>
        ))}
        {at !== null && (
          <span
            role="tooltip"
            data-testid="item-history-bead-label"
            className="bg-surface-3 text-foreground pointer-events-none absolute bottom-[22px] rounded-md px-2 py-1 text-xs whitespace-nowrap shadow-md"
            ref={tipRef}
            style={{ left: tipLeft }}
          >
            {beadWords(strip[at], at === last)}
          </span>
        )}
      </div>
      <div className="text-muted-foreground flex justify-between font-mono text-[10.5px]" aria-hidden>
        <span>{SHORT.format(asDate(strip[0].date))}</span>
        <span>{SHORT.format(asDate(strip[mid].date))}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

/** The popover's body: the strip pinned on top, the days scrolling, "Show all edits" pinned at the foot. */
function HistoryBody({ days, loading }: { days: ReturnType<typeof buildHistory>; loading: boolean }) {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const strip = useMemo(() => historyStrip(days, new Date()), [days]);
  const edits = editCount(days);
  const shown = all ? days : happenedOnly(days);
  const pick = (date: string) => {
    // A day with only your own edits is hidden until "Show all edits".
    if (!shown.some((d) => d.key === date)) setAll(true);
    requestAnimationFrame(() =>
      listRef.current?.querySelector(`[data-day="${date}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    );
  };
  if (loading) {
    return (
      <div className="flex flex-col gap-3 px-3.5 py-3" data-item-history="">
        <h2 className="text-foreground text-[13px] font-semibold">History</h2>
        <p
          className="text-muted-foreground flex items-center justify-center gap-2 py-6 text-xs"
          role="status"
          data-testid="item-history-loading"
        >
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
          Loading history…
        </p>
      </div>
    );
  }
  return (
    <div className="flex max-h-[min(28rem,70vh)] flex-col" data-item-history="">
      <div className="flex flex-col gap-3 border-b px-3.5 pt-3 pb-3">
        <h2 className="text-foreground text-[13px] font-semibold">History</h2>
        <Strip strip={strip} onPick={pick} />
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3" data-testid="item-history-list">
        {shown.length === 0 ? (
          <p className="text-muted-foreground text-xs" data-testid="item-history-empty">
            {days.length === 0 ? 'Nothing recorded yet.' : 'Only your own small edits so far.'}
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {shown.map((day) => (
              <li key={day.key} data-day={day.key} className="flex scroll-mt-1 flex-col gap-0.5">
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
      </div>
      {edits > 0 && (
        <div className="border-t p-1.5">
          <button
            type="button"
            onClick={() => setAll((v) => !v)}
            data-testid="item-history-all"
            aria-pressed={all}
            className="text-muted-foreground hover:bg-accent hover:text-foreground flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[12.5px] transition-colors"
          >
            {all ? 'Hide your edits' : 'Show all edits'}
            <span className="tabular-nums">{edits}</span>
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * An item's History as one more property chip (Kirby's pick M2, 2026-12-19):
 * a clock and the number of changes, sitting with the other chips like the
 * streak chip. It opens the strip and what happened, newest first, your own
 * small edits behind "Show all edits". Changes live here and nowhere else:
 * not in the ⋯ menu, not in any chat stream.
 *
 * Always there once the item exists, so the chips beside it never move when
 * the read lands (Kirby, 2026-12-21): while it loads the chip shows a small
 * spinner in the count's place and the popover says it is loading, and an item with nothing recorded (one older
 * than item_events) says 0. Only a database without item_events hides it.
 */
export function HistoryChip({ item }: { item: Item }) {
  const events = useItemEvents(item);
  const days = useMemo(() => buildHistory(events ?? [], new Date()), [events]);
  if (!getItemEventsAvailable()) return null;
  const loading = events === null;
  const count = days.reduce((n, d) => n + d.rows.length, 0);
  const words = loading ? 'History' : `History, ${count} ${count === 1 ? 'change' : 'changes'}`;
  return (
    <PropertyChip
      label="History"
      value={loading ? '…' : String(count)}
      ariaLabel={words}
      testId="item-history-chip"
      align="end"
      contentClassName="w-[312px] overflow-hidden rounded-[14px] p-0"
      display={
        <span className="text-muted-foreground inline-flex items-center gap-1.5 tabular-nums">
          <HistoryGlyph className="size-3.5" aria-hidden />
          {loading ? (
            <LoaderCircle
              className="size-3 animate-spin motion-reduce:animate-none"
              aria-hidden
              data-testid="item-history-chip-loading"
            />
          ) : (
            count
          )}
        </span>
      }
    >
      {() => <HistoryBody days={days} loading={loading} />}
    </PropertyChip>
  );
}
