'use client';

import { useRef, useState } from 'react';
import { addDays, format, isSameDay } from 'date-fns';
import { weekOf } from '@/lib/phone-today';
import { cn } from '@/lib/utils';

type WeekStart = 'sunday' | 'monday' | 'saturday';

/** How far a sideways drag must go before letting go pages the week. */
const PAGE_AT_PX = 48;
/** A flick pages from a shorter distance once it is this fast (px per ms). */
const FLICK = 0.45;
const FLICK_AT_PX = 24;

/**
 * The title menu's week strip (round 8, Kirby's pick 2026-12-27): seven days,
 * today's number in lime, the chosen day on the plate.
 *
 * - A sideways drag carries the week with the finger and, let go far enough
 *   (or flicked), pages a whole week: the neighbour weeks are drawn either
 *   side, so the new one is already there as it slides in.
 * - A press on the chosen day and a drag along the row scrubs: the pick
 *   follows the finger day by day (`onScrub`, no slide per day), with a short
 *   buzz where the browser has one.
 * - A tap picks a day.
 *
 * The row sheet (schedule-sheet.tsx) draws the same strip in ink: there the week
 * shown (`from`) and the chosen day are held apart, so paging only looks.
 *
 * Pointer events, `touch-action: pan-y`, so the page keeps its vertical
 * gestures and the strip takes the horizontal ones.
 */
export function WeekStrip({
  selectedDate,
  weekStartDay = 'sunday',
  from,
  tone = 'plate',
  onPick,
  onPage,
  onScrub,
  onScrubEnd,
}: {
  /** None: a thing with no day yet, so nothing to scrub. */
  selectedDate?: Date;
  weekStartDay?: WeekStart;
  /** The first of the seven days shown. Left out, the chosen day's own week. */
  from?: Date;
  /** `ink` is the row sheet's: taller, whole weekday names, an ink plate. */
  tone?: 'plate' | 'ink';
  /** A tap on a day. */
  onPick: (day: Date) => void;
  /** A week paged by a drag: +1 forward, -1 back. */
  onPage: (delta: 1 | -1) => void;
  /** The pick moved by a scrub, one day at a time. */
  onScrub: (day: Date) => void;
  /** The finger lifted after a scrub that moved. */
  onScrubEnd?: () => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; t: number; mode: 'none' | 'page' | 'scrub'; moved: boolean } | null>(null);
  const [dx, setDx] = useState(0);
  const [gliding, setGliding] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const today = new Date();
  const isChosen = (d: Date) => !!selectedDate && isSameDay(d, selectedDate);
  const weeks = [-7, 0, 7].map((d) =>
    from ? Array.from({ length: 7 }, (_, i) => addDays(from, d + i)) : weekOf(addDays(selectedDate ?? today, d), weekStartDay)
  );
  const ink = tone === 'ink';

  const reduce = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const dayAt = (clientX: number): Date | null => {
    const row = rowRef.current;
    if (!row) return null;
    const box = row.getBoundingClientRect();
    if (box.width <= 0) return null;
    const i = Math.max(0, Math.min(6, Math.floor(((clientX - box.left) / box.width) * 7)));
    return weeks[1][i];
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const onChosen = !!(e.target as HTMLElement).closest('[data-chosen]');
    drag.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, mode: onChosen ? 'scrub' : 'none', moved: false };
    if (onChosen) {
      setScrubbing(true);
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const mx = e.clientX - d.x;
    const my = e.clientY - d.y;
    if (d.mode === 'scrub') {
      const day = dayAt(e.clientX);
      if (day && !isChosen(day)) {
        d.moved = true;
        navigator.vibrate?.(4);
        onScrub(day);
      }
      return;
    }
    if (d.mode === 'none') {
      if (Math.abs(mx) < 8 || Math.abs(mx) < Math.abs(my)) return;
      d.mode = 'page';
      d.moved = true;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    }
    setGliding(false);
    setDx(mx);
  };

  const finish = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setScrubbing(false);
    if (!d) return;
    if (d.moved) {
      // The click that follows a drag is not a tap.
      const el = e.currentTarget as HTMLElement;
      const swallow = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      el.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => el.removeEventListener('click', swallow, { capture: true }), 0);
    }
    if (d.mode === 'scrub' && d.moved) onScrubEnd?.();
    if (d.mode !== 'page') return;
    const mx = e.clientX - d.x;
    const speed = Math.abs(mx) / Math.max(1, e.timeStamp - d.t);
    const width = rowRef.current?.getBoundingClientRect().width || 0;
    if (Math.abs(mx) >= PAGE_AT_PX || (speed >= FLICK && Math.abs(mx) >= FLICK_AT_PX)) {
      const delta = mx < 0 ? 1 : -1;
      onPage(delta);
      if (reduce() || width <= 0) {
        setGliding(false);
        setDx(0);
        return;
      }
      // The new week is now the middle page: start it where the finger left
      // its neighbour, then glide it home.
      setGliding(false);
      setDx(mx + delta * width);
      requestAnimationFrame(() => {
        setGliding(true);
        setDx(0);
      });
    } else {
      setGliding(!reduce());
      setDx(0);
    }
  };

  return (
    <div className="overflow-hidden" data-testid="week-strip">
      <div
        ref={rowRef}
        role="group"
        aria-label="Week"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
        className="relative touch-pan-y select-none"
      >
        <div
          className={cn('flex w-[300%]', gliding && 'transition-transform duration-[260ms] ease-[cubic-bezier(.2,.8,.2,1)]')}
          style={{ transform: `translateX(calc(-100% / 3 + ${dx}px))` }}
        >
          {weeks.map((week, w) => (
            <div
              key={w}
              // Only the middle week is the strip; its neighbours are drawn for
              // the slide and hidden from taps, focus and screen readers.
              aria-hidden={w !== 1 || undefined}
              inert={w !== 1 || undefined}
              className="grid w-1/3 grid-cols-7 gap-1"
            >
              {week.map((d) => {
                const chosen = isChosen(d);
                const isNow = isSameDay(d, today);
                return (
                  <button
                    key={d.toDateString()}
                    type="button"
                    data-testid={w === 1 ? 'week-day' : undefined}
                    data-date={format(d, 'yyyy-MM-dd')}
                    data-chosen={(w === 1 && chosen) || undefined}
                    // On a sheet, a drag from the chosen day is a scrub, never the sheet's.
                    data-sheet-no-drag={(w === 1 && chosen) || undefined}
                    aria-pressed={chosen}
                    aria-label={format(d, 'EEEE, MMMM d') + (isNow ? ', today' : '')}
                    onClick={() => onPick(d)}
                    className={cn(
                      'flex flex-col items-center justify-center gap-0.5 transition-[background-color,box-shadow]',
                      ink ? 'h-[62px] rounded-[14px]' : 'h-[50px] rounded-[12px]',
                      chosen && (ink ? 'bg-foreground' : 'bg-[var(--m-plate)]'),
                      chosen && scrubbing && !ink && 'shadow-[0_0_0_1.5px_var(--muted-foreground)]'
                    )}
                  >
                    <span
                      className={cn(
                        ink ? 'text-xs' : 'text-[10px] font-medium uppercase leading-3',
                        ink && chosen ? 'text-background/75' : 'text-muted-foreground'
                      )}
                    >
                      {format(d, ink ? 'EEE' : 'EEEEE')}
                    </span>
                    <span
                      className={cn(
                        'leading-5 tabular-nums',
                        ink ? 'text-lg font-medium' : 'text-[17px]',
                        ink && chosen ? 'text-background' : isNow ? 'font-semibold text-day-today' : 'text-foreground',
                        chosen && !isNow && 'font-semibold'
                      )}
                    >
                      {format(d, 'd')}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The grabber under the strip: pull down to open the month in place, up to
 * fold it; a tap toggles. A pointer-only twin of the month line's name, which
 * is the control a screen reader or keyboard uses, so it is hidden from both.
 *
 * Given `onPull` and `onLetGo`, the month follows the finger (the title
 * menu's, Kirby 2026-12-28): `onPull` hears how far it has moved, and
 * `onLetGo` where it ended, to settle. Without them a pull of 20px flips it.
 */
export function MonthGrabber({
  open,
  onOpen,
  onPull,
  onLetGo,
}: {
  open: boolean;
  onOpen: (open: boolean) => void;
  onPull?: (dy: number) => void;
  onLetGo?: (dy: number) => void;
}) {
  const start = useRef<number | null>(null);
  const done = useRef(false);
  const pulling = useRef(false);
  const live = !!onPull && !!onLetGo;
  return (
    // A button, or Chrome on Android gives a touch on it to the day above.
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      // On a sheet, this pull is the month's, not the sheet's.
      data-sheet-no-drag=""
      data-testid="mobile-month-grabber"
      onPointerDown={(e) => {
        start.current = e.clientY;
        done.current = false;
        pulling.current = false;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current == null || done.current) return;
        const dy = e.clientY - start.current;
        if (live) {
          if (!pulling.current && Math.abs(dy) < 4) return;
          pulling.current = true;
          onPull(dy);
          return;
        }
        if ((dy > 20 && !open) || (dy < -20 && open)) {
          done.current = true;
          onOpen(!open);
        }
      }}
      onPointerUp={(e) => {
        if (start.current != null && live && pulling.current) onLetGo(e.clientY - start.current);
        else if (start.current != null && !done.current) onOpen(!open);
        start.current = null;
        pulling.current = false;
      }}
      onPointerCancel={(e) => {
        if (start.current != null && live && pulling.current) onLetGo(e.clientY - start.current);
        start.current = null;
        pulling.current = false;
      }}
      className="grid h-4 w-full cursor-ns-resize touch-none place-items-center"
    >
      <span className="h-1 w-[34px] rounded-full bg-muted-foreground/40" />
    </button>
  );
}
