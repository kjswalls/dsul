'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';
import { useDragStore } from '@/lib/drag-store';
import { prefersReducedMotion } from '@/lib/zen-transition';
import { HOLD_MS, PEEK_MS, holdPhase } from '@/lib/mobile-gestures';

/** How far the finger must slide after the peek opens before its release can pick a row. */
const SLIDE_PX = 12;

/** How far the held row gives before its peek lifts it. */
const PRESS_SCALE = 0.975;

/**
 * The row gives a little under a still finger, from the moment a hold counts
 * until the peek opens. Returns what lets it back up.
 */
function pressRow(el: HTMLElement): (() => void) | null {
  if (typeof el.animate !== 'function' || prefersReducedMotion()) return null;
  // `scale`, not `transform`: the swipe and the glide own the row's transform.
  const a = el.animate([{ scale: 1 }, { scale: PRESS_SCALE }], {
    duration: PEEK_MS - HOLD_MS,
    easing: 'ease-out',
    fill: 'forwards',
  });
  return () => {
    a.onfinish = () => a.cancel();
    a.reverse();
  };
}

/** The menu key under a point, if there is one. */
function actionAt(x: number, y: number): HTMLElement | null {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-peek-action]') ?? null;
}

/** Light the key the finger is over (`data-peek-hot`), and only that one. */
function lightAction(hit: HTMLElement | null): void {
  for (const el of document.querySelectorAll('[data-peek-hot]')) if (el !== hit) el.removeAttribute('data-peek-hot');
  hit?.setAttribute('data-peek-hot', '');
}

const holdStill = (e: TouchEvent) => {
  if (e.cancelable) e.preventDefault();
};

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
export function usePeekHold(onPeek: (row: HTMLElement) => void, enabled = true) {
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
    /** The row's box, and what undoes the marks left on it. */
    row: HTMLElement;
    undo: (() => void)[];
  } | null>(null);
  const onPeekRef = useRef(onPeek);
  useEffect(() => {
    onPeekRef.current = onPeek;
  }, [onPeek]);

  const clear = useCallback(() => {
    const p = press.current;
    if (p?.timer) clearTimeout(p.timer);
    if (p?.holdTimer) clearTimeout(p.holdTimer);
    p?.undo.forEach((f) => f());
    if (p?.fired) lightAction(null);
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
        row: e.currentTarget as HTMLElement,
        undo: [] as (() => void)[],
      };
      press.current = p;
      p.holdTimer = setTimeout(() => {
        if (press.current !== p) return;
        p.wasHeld = true;
        const release = pressRow(p.row);
        if (release) p.undo.push(release);
      }, HOLD_MS);
      p.timer = setTimeout(() => {
        if (press.current !== p || useDragStore.getState().activeId !== null) return;
        p.fired = true;
        // The finger belongs to the peek now: sliding to a key must not also
        // scroll the day behind it. Touch events go to where the touch began.
        const el = e.target as HTMLElement;
        el.addEventListener('touchmove', holdStill, { passive: false });
        p.undo.push(() => el.removeEventListener('touchmove', holdStill));
        onPeekRef.current(p.row);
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
        if (p.slid) lightAction(actionAt(t.clientX, t.clientY));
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
      const hit = t && p.slid ? actionAt(t.clientX, t.clientY) : null;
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
