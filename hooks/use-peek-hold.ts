'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';
import { useDragStore } from '@/lib/drag-store';
import { HOLD_MS, PEEK_MS, holdPhase } from '@/lib/mobile-gestures';

/**
 * A still long-hold on a phone row opens its peek (mobile overhaul phase 3).
 *
 * The timer starts on touchstart and fires at PEEK_MS unless the finger moved
 * first (lib/mobile-gestures.ts `holdPhase`: a move before the hold is a
 * scroll or a swipe, a move after it is a drag) or a drag started. The touch
 * sensor (lib/dnd/hold-touch-sensor.ts) waits for a move after the hold, so
 * the two never claim the same finger.
 *
 * Once the peek is open, the finger that opened it still has to come up. Its
 * release is not a tap: it runs the menu row it is lifted over (the iOS
 * slide-to-pick, only once it has slid), and otherwise does nothing, so the click it would have made
 * never lands on the backdrop and shuts the peek it just opened. A later tap
 * on the backdrop closes it (components/mobile/peek-overlay.tsx).
 *
 * Returns touch handlers for the row's own box. Inert while `enabled` is false.
 */
/** How far the finger must slide after the peek opens before its release can pick a row. */
const SLIDE_PX = 12;

export function usePeekHold(onPeek: () => void, enabled = true) {
  const press = useRef<{
    x: number;
    y: number;
    t: number;
    wasHeld: boolean;
    timer: ReturnType<typeof setTimeout> | null;
    holdTimer: ReturnType<typeof setTimeout> | null;
    fired: boolean;
    /** The finger moved after the peek opened: its release may pick a row. */
    slid: boolean;
  } | null>(null);
  const onPeekRef = useRef(onPeek);
  useEffect(() => {
    onPeekRef.current = onPeek;
  }, [onPeek]);

  const clear = useCallback(() => {
    const p = press.current;
    if (p?.timer) clearTimeout(p.timer);
    if (p?.holdTimer) clearTimeout(p.holdTimer);
    press.current = null;
  }, []);

  useEffect(() => clear, [clear]);

  const onTouchStart = useCallback(
    (e: ReactTouchEvent) => {
      clear();
      if (!enabled || e.touches.length !== 1) return;
      const t = e.touches[0];
      const p = {
        x: t.clientX,
        y: t.clientY,
        t: performance.now(),
        wasHeld: false,
        timer: null as ReturnType<typeof setTimeout> | null,
        holdTimer: null as ReturnType<typeof setTimeout> | null,
        fired: false,
        slid: false,
      };
      press.current = p;
      p.holdTimer = setTimeout(() => {
        if (press.current === p) p.wasHeld = true;
      }, HOLD_MS);
      p.timer = setTimeout(() => {
        if (press.current !== p || useDragStore.getState().activeId !== null) return;
        p.fired = true;
        onPeekRef.current();
      }, PEEK_MS);
    },
    [clear, enabled]
  );

  const onTouchMove = useCallback(
    (e: ReactTouchEvent) => {
      const p = press.current;
      if (!p) return;
      if (e.touches.length !== 1) return clear();
      const t = e.touches[0];
      const travel = Math.hypot(t.clientX - p.x, t.clientY - p.y);
      if (p.fired) {
        if (travel > SLIDE_PX) p.slid = true;
        return;
      }
      const phase = holdPhase(performance.now() - p.t, travel, p.wasHeld);
      if (phase === 'free' || phase === 'drag') clear();
    },
    [clear]
  );

  const onTouchEnd = useCallback(
    (e: ReactTouchEvent) => {
      const p = press.current;
      clear();
      if (!p?.fired) return;
      // The release of the hold that opened the peek: no click from it.
      if (e.cancelable) e.preventDefault();
      const t = e.changedTouches[0];
      // Only a finger that slid onto a row picks it. A still release lands
      // wherever the row was, which may be under a menu row by chance.
      const hit = t && p.slid
        ? document.elementFromPoint(t.clientX, t.clientY)?.closest<HTMLElement>('[data-peek-action]')
        : null;
      hit?.click();
      // After the row's own click, so it is not the one eaten.
      swallowNextClick();
    },
    [clear]
  );

  return enabled
    ? { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: clear }
    : {};
}

/** Eat the one synthetic click a released hold can still produce, for a moment. */
function swallowNextClick(): void {
  const eat = (ev: Event) => {
    ev.stopPropagation();
    ev.preventDefault();
    done();
  };
  const done = () => {
    window.removeEventListener('click', eat, true);
    clearTimeout(timer);
  };
  window.addEventListener('click', eat, true);
  const timer = setTimeout(done, 450);
}
