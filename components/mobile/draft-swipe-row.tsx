'use client';

import { useEffect, useRef, useState, type ReactNode, type TouchEvent as ReactTouchEvent } from 'react';
import { Check, X } from 'lucide-react';
import { commitPx, firstMoveIntent, type FirstMove } from '@/lib/mobile-gestures';
import { rowSwipeActive } from '@/lib/row-swipe';
import { cn } from '@/lib/utils';

/** The slide off, and the snap back, in ms: a planner row's (swipe-row.tsx). */
const SETTLE_MS = 200;

/**
 * A drafted subtask's swipes on the phone (Kirby, 2026-12-31): right keeps it,
 * left discards it. The look and the thresholds are a planner row's
 * (components/mobile/swipe-row.tsx, lib/mobile-gestures.ts): a grey word in the
 * strip the row leaves, in ink once letting go would count. It is its own
 * component because that one is about a saved item, its day and its peek, and
 * a draft has none of those.
 */
export function DraftSwipeRow({
  onKeep,
  onDiscard,
  children,
}: {
  onKeep: () => void;
  onDiscard: () => void;
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; t: number; intent: FirstMove } | null>(null);
  const [dx, setDx] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [need, setNeed] = useState(94);
  // Read when the slide ends: rows above may have gone meanwhile.
  const latest = useRef({ onKeep, onDiscard });
  useEffect(() => {
    latest.current = { onKeep, onDiscard };
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (start.current?.intent === 'swipe') rowSwipeActive.current = false;
    },
    []
  );

  const width = () => boxRef.current?.offsetWidth || 360;

  const onTouchMove = (e: ReactTouchEvent) => {
    const s = start.current;
    const t = e.touches[0];
    if (!s || !t) return;
    const x = t.clientX - s.x;
    if (s.intent === 'pending') {
      s.intent = firstMoveIntent(x, t.clientY - s.y, performance.now() - s.t);
      if (s.intent === 'swipe') {
        setSwiping(true);
        setNeed(commitPx(width()));
      }
    }
    if (s.intent !== 'swipe') return;
    e.stopPropagation();
    rowSwipeActive.current = true;
    const w = width();
    setDx(Math.max(-w, Math.min(w, x)));
  };

  const finish = (x: number | null) => {
    const s = start.current;
    start.current = null;
    if (s?.intent !== 'swipe') return;
    rowSwipeActive.current = false;
    setSwiping(false);
    const w = width();
    if (x === null || Math.abs(x) < commitPx(w)) return setDx(0);
    setLeaving(true);
    setDx(x > 0 ? w : -w);
    timer.current = setTimeout(() => {
      setLeaving(false);
      setDx(0);
      if (x > 0) latest.current.onKeep();
      else latest.current.onDiscard();
    }, SETTLE_MS);
  };

  const right = dx > 0;
  const Icon = right ? Check : X;
  const word = dx !== 0 && (swiping || leaving);

  return (
    <div
      ref={boxRef}
      data-phone-row
      data-testid="draft-swipe"
      className="relative -mx-1.5 touch-pan-y overflow-hidden rounded-md"
      onTouchStart={(e) => {
        if (leaving || e.touches.length !== 1) return;
        const t = e.touches[0];
        start.current = { x: t.clientX, y: t.clientY, t: performance.now(), intent: 'pending' };
      }}
      onTouchMove={onTouchMove}
      onTouchEnd={(e) => {
        const t = e.changedTouches[0];
        finish(start.current && t ? t.clientX - start.current.x : null);
      }}
      onTouchCancel={() => finish(null)}
    >
      {word && (
        <div
          aria-hidden
          data-testid="swipe-word"
          className={cn(
            'pointer-events-none absolute inset-y-0 flex items-center overflow-hidden border-[var(--hairline,var(--border))]',
            right ? 'left-0 justify-start border-r' : 'right-0 justify-end border-l'
          )}
          style={{ width: Math.abs(dx) }}
        >
          <span
            className={cn(
              'flex shrink-0 items-center gap-[7px] px-[22px] text-[13.5px] font-medium tracking-[0.01em] transition-colors duration-100',
              leaving || Math.abs(dx) >= need ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            <Icon className="size-3.5" strokeWidth={2} />
            {right ? 'Keep' : 'Discard'}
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
