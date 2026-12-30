'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';
import { ArrowRight, CalendarDays, Inbox, SkipForward, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { rowSwipeActive } from '@/lib/row-swipe';
import { usePeekHold } from '@/hooks/use-peek-hold';
import { usePeekStore, usePickDayStore } from '@/lib/peek-store';
import { moveWords, runPhoneMove, phoneVerbContext, swipeSidesFor } from '@/lib/phone-moves';
import { firstMoveIntent, swipeState, type FirstMove, type SwipeAction } from '@/lib/mobile-gestures';
import { useSelectionStore } from '@/lib/selection-store';
import type { Item } from '@/lib/planner-types';

const ICONS: Record<SwipeAction, typeof Inbox> = {
  braindump: Inbox,
  today: Sun,
  tomorrow: ArrowRight,
  skip: SkipForward,
  pick: CalendarDays,
};

/** The slide off, and the snap back, in ms. */
const SETTLE_MS = 200;

interface SwipeRowProps {
  item: Item;
  /** The day the row is drawn for; null for a braindump row. */
  dateStr: string | null;
  /** The peek menu's More: the row's old action sheet (lib/schedule-sheet-store.ts). */
  onMore?: () => void;
  children: React.ReactNode;
}

/**
 * The phone's sorting swipes and its peek, around one row (mobile overhaul
 * phase 3, mocks #d-r17 and #d-r12's G4):
 *
 *  · swipe right: back to the Braindump, the word and the drawer icon at the
 *    left edge; on a Braindump row, Today and its sun;
 *  · swipe left: Tomorrow, the word and an arrow at the right edge (Skip today
 *    for what can't be carried, a habit);
 *  · pull further left: Pick a day.
 *
 * G4's look: no fill and no key. The word sits in the strip the row leaves, in
 * grey until letting go would count, then in ink. Done is not a swipe: the
 * checkbox is always there, so both directions go to moving things. What each
 * side may do is asked of the item verbs (lib/phone-moves.ts); a side with
 * nothing to do gives a little and shows no word.
 *
 * A still long-hold opens the row's peek (hooks/use-peek-hold.ts), and a hold
 * that then moves is a drag (lib/dnd/hold-touch-sensor.ts). The thresholds
 * that tell the four apart are in lib/mobile-gestures.ts.
 *
 * While rows are being selected (lib/selection-store.ts `selecting`) the row is
 * one big switch instead: a tap anywhere on it, the box included,
 * adds or removes it, and the swipes and the peek are off.
 *
 * Gesture arbitration: the row only claims a sideways move made before the
 * hold, and stops it propagating (with `rowSwipeActive` as a backup for the
 * shell's own swipe). `touch-pan-y` leaves vertical moves to the page.
 */
export function SwipeRow({ item, dateStr, onMore, children }: SwipeRowProps) {
  const [dx, setDx] = useState(0);
  const [swiping, setSwiping] = useState(false);
  /** The row's width, measured when a swipe starts (the thresholds scale with it). */
  const [rowW, setRowW] = useState(360);
  /** Sliding off after a commit: the word stays up until the write. */
  const [leaving, setLeaving] = useState<SwipeAction | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; t: number; intent: FirstMove } | null>(null);
  const settling = useRef(false);

  const selecting = useSelectionStore((s) => s.selecting);

  // Asked at render for the words and the resistance; re-gated at the write.
  const { sides, words } = useMemo(() => {
    const ctx = phoneVerbContext(item, dateStr);
    return { sides: swipeSidesFor(item, ctx), words: moveWords(item, ctx) };
  }, [item, dateStr]);

  const peek = usePeekHold(
    useCallback(
      (from: HTMLElement) => usePeekStore.getState().open({ kind: 'item', id: item.id, dateStr, more: onMore, from }),
      [item.id, dateStr, onMore]
    ),
    !selecting
  );

  const width = () => boxRef.current?.offsetWidth ?? 360;

  const onTouchStart = (e: ReactTouchEvent) => {
    peek.onTouchStart?.(e);
    if (selecting || settling.current || e.touches.length !== 1) return;
    const t = e.touches[0];
    start.current = { x: t.clientX, y: t.clientY, t: performance.now(), intent: 'pending' };
  };

  const onTouchMove = (e: ReactTouchEvent) => {
    peek.onTouchMove?.(e);
    const s = start.current;
    if (!s) return;
    const t = e.touches[0];
    if (!t) return;
    const rawX = t.clientX - s.x;
    if (s.intent === 'pending') {
      s.intent = firstMoveIntent(rawX, t.clientY - s.y, performance.now() - s.t);
      if (s.intent === 'swipe') {
        setSwiping(true);
        setRowW(width());
      }
    }
    if (s.intent !== 'swipe') return;
    e.stopPropagation();
    rowSwipeActive.current = true;
    setDx(swipeState(rawX, width(), sides).dx);
  };

  const finish = (rawX: number | null) => {
    const s = start.current;
    start.current = null;
    if (!s || s.intent !== 'swipe') return;
    rowSwipeActive.current = false;
    setSwiping(false);
    const w = width();
    const state = rawX === null ? null : swipeState(rawX, w, sides);
    if (!state?.committed || !state.action) {
      setDx(0);
      return;
    }
    const action = state.action;
    if (action === 'pick') {
      setDx(0);
      usePickDayStore.getState().open(item.id, dateStr);
      return;
    }
    // Slide the row off the side it went, then write: the list closes up
    // behind it when the store moves it.
    settling.current = true;
    setLeaving(action);
    setDx(state.dx > 0 ? w : -w);
    setTimeout(() => {
      // The write and its Undo line above bar D (lib/phone-move-toast.ts).
      runPhoneMove(action, item.id, dateStr);
      settling.current = false;
      setLeaving(null);
      // Still here (a refused write, or a row that stays, like a skip that
      // turns into its strip): come back.
      setDx(0);
    }, SETTLE_MS);
  };

  const onTouchEnd = (e: ReactTouchEvent) => {
    peek.onTouchEnd?.(e);
    const s = start.current;
    const t = e.changedTouches[0];
    finish(s && t ? t.clientX - s.x : null);
  };

  const onTouchCancel = () => {
    peek.onTouchCancel?.();
    finish(null);
  };

  const state = swipeState(dx, rowW, sides);
  const shownAction = leaving ?? (swiping ? state.action : null);
  const committed = leaving !== null || state.committed;
  const Icon = shownAction ? ICONS[shownAction] : null;
  const right = dx > 0;

  return (
    // data-sink-row: useSinkHold slides THIS box, not the row inside it, and
    // the overflow-hidden here would clip a row translated out of its own strip.
    // data-phone-row: no Safari callout or text selection on a held row
    // (app/globals.css), so the browser's own preview never fires.
    <div
      ref={boxRef}
      data-sink-row
      data-phone-row
      data-swipe-action={shownAction ?? undefined}
      data-swipe-committed={shownAction && committed ? 'true' : undefined}
      className="relative touch-pan-y overflow-hidden rounded-[5px]"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchCancel}
      onClickCapture={
        selecting
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              useSelectionStore.getState().toggle(item.id);
            }
          : undefined
      }
    >
      {/* The word, in the strip the row has left. Clipped to that strip, so
          it never shows through the row (whose face has no fill, to read
          whatever ground it sits on: the paper, or a bucket card). */}
      {shownAction && Icon && (
        <div
          aria-hidden
          data-testid="swipe-word"
          className={cn(
            'pointer-events-none absolute inset-y-0 flex items-center overflow-hidden',
            right ? 'left-0 justify-start border-r' : 'right-0 justify-end border-l',
            'border-[var(--hairline,var(--border))]'
          )}
          style={{ width: Math.abs(dx) }}
        >
          <span
            className={cn(
              'flex shrink-0 items-center gap-[7px] px-[22px] text-[13.5px] font-medium tracking-[0.01em] transition-colors duration-100',
              committed ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            <Icon className="size-3.5" strokeWidth={2} />
            {words[shownAction]}
          </span>
        </div>
      )}
      <div
        style={{ transform: dx ? `translateX(${dx}px)` : undefined }}
        className={cn('relative', !swiping && 'transition-transform duration-200 ease-out')}
      >
        {children}
      </div>
    </div>
  );
}
