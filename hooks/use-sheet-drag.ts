'use client';

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

import { useDragStore } from '@/lib/drag-store';
import { HOLD_MS } from '@/lib/mobile-gestures';
import { usePeekStore } from '@/lib/peek-store';

export type SheetDetent = 'half' | 'full';

/**
 * A phone sheet that follows the finger (Kirby, 2026-12-20, "make mobile web
 * feel native"), the way an iOS sheet does:
 *
 * - Its grabber (`[data-sheet-handle]`) drags it either way.
 * - From its content, a pull down drags it once the list is at its top, and
 *   a push up at half height lifts it to full before the list scrolls.
 * - Let go, it settles on the nearest rest (half or full) or closes: a fling
 *   down closes it from half and drops it to half from full (a hard fling
 *   closes it from full too); a fling up takes it to full.
 *
 * Touch events, not pointer events: once the browser starts a native scroll
 * it cancels the pointer, and a non-passive touchmove is the one way to keep
 * a pull that is the sheet's from also scrolling the list. Sideways moves (a
 * row's swipe) and a row dragged out of the sheet (dnd-kit's long-press drag,
 * already active by the time the finger moves) stay theirs.
 *
 * The rests are read from two probes (`stops`) laid out with the sheet's own
 * top classes, so the CSS stays the one place the numbers live. While it is
 * dragged and while it settles the sheet moves by an inline transform; the
 * settled rest is then the component's (its top class), and the transform is
 * cleared in the same commit so nothing jumps.
 */
export function useSheetDrag(
  ref: RefObject<HTMLElement | null>,
  {
    enabled,
    detent,
    stops,
    onDetent,
    onClose,
  }: {
    enabled: boolean;
    detent: SheetDetent;
    /** Where each rest puts the sheet's top, in viewport px. */
    stops: () => { half: number; full: number } | null;
    onDetent: (d: SheetDetent) => void;
    onClose: () => void;
  }
) {
  const live = useRef({ detent, stops, onDetent, onClose });
  useLayoutEffect(() => {
    live.current = { detent, stops, onDetent, onClose };
  });

  // A settled rest is the component's top class from here on. Cleared with
  // no transition (and a reflow before the class's own comes back), or the
  // transform would animate back to 0 while the top jumps.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.transition = 'none';
    el.style.transform = '';
    void el.offsetHeight;
    el.style.transition = '';
  }, [ref, detent]);

  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;

    type Gesture = {
      x: number;
      y: number;
      t0: number;
      mode: 'undecided' | 'sheet' | 'native';
      handle: boolean;
      scroller: HTMLElement | null;
      offset: number;
      samples: { y: number; t: number }[];
      rest: number;
      half: number;
      full: number;
      bottom: number;
    };
    let g: Gesture | null = null;
    let settleTimer = 0;
    let settleDone: ((ev: TransitionEvent) => void) | null = null;
    const cancelSettle = () => {
      window.clearTimeout(settleTimer);
      if (settleDone) el.removeEventListener('transitionend', settleDone);
      settleDone = null;
    };
    /** Where the inline transform has the sheet now (mid-settle, say). */
    const shown = () => {
      const t = getComputedStyle(el).transform;
      if (!t || t === 'none') return 0;
      const m = new DOMMatrixReadOnly(t);
      return m.m42;
    };

    const scrollerOf = (t: EventTarget | null): HTMLElement | null => {
      let node = t instanceof Element ? (t as HTMLElement) : null;
      while (node && node !== el) {
        const oy = getComputedStyle(node).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight + 1) return node;
        node = node.parentElement;
      }
      return null;
    };

    const onStart = (e: TouchEvent) => {
      // A second finger joins: the sheet's drag goes on with the first.
      if (g?.mode === 'sheet') return;
      if (e.touches.length !== 1) {
        g = null;
        return;
      }
      const s = live.current.stops();
      if (!s) return;
      const t = e.touches[0];
      const rest = live.current.detent === 'full' ? s.full : s.half;
      // Caught mid-settle: the drag starts from where the sheet is seen.
      const from = settleDone && typeof DOMMatrixReadOnly !== 'undefined' ? shown() : 0;
      g = {
        x: t.clientX,
        y: t.clientY - from,
        t0: performance.now(),
        mode: 'undecided',
        handle: e.target instanceof Element && e.target.closest('[data-sheet-handle]') !== null,
        scroller: scrollerOf(e.target),
        offset: 0,
        samples: [{ y: t.clientY, t: performance.now() }],
        rest,
        half: s.half,
        full: s.full,
        bottom: window.innerHeight,
      };
    };

    const onMove = (e: TouchEvent) => {
      if (!g || g.mode === 'native') return;
      const t = e.touches[0];
      const dx = t.clientX - g.x;
      const dy = t.clientY - g.y;
      if (g.mode === 'undecided') {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
        const atTop = !g.scroller || g.scroller.scrollTop <= 0;
        const target = e.target instanceof Element ? e.target : null;
        // A finger held still first is a row's (its drag or its peek, which
        // take over at HOLD_MS); a field being edited keeps its own moves.
        const held = performance.now() - g.t0 >= HOLD_MS;
        const mine =
          !held &&
          usePeekStore.getState().target === null &&
          !target?.closest('input, textarea, [contenteditable="true"]') &&
          useDragStore.getState().activeId === null &&
          Math.abs(dy) > Math.abs(dx) &&
          (g.handle || (dy > 0 && atTop) || (dy < 0 && live.current.detent === 'half'));
        // The browser has already begun scrolling the list (its own slop is
        // passed and this move can no longer be cancelled): the gesture is the
        // list's. Taking it as well would move the sheet and the list together.
        if (!mine || !e.cancelable) {
          g.mode = 'native';
          return;
        }
        g.mode = 'sheet';
        cancelSettle();
        el.style.transition = 'none';
      }
      e.preventDefault();
      // Up past full, it gives a little and no more.
      const ceiling = g.full - g.rest;
      g.offset = dy < ceiling ? ceiling + (dy - ceiling) / 4 : dy;
      el.style.transform = `translateY(${g.offset}px)`;
      g.samples.push({ y: t.clientY, t: performance.now() });
      if (g.samples.length > 5) g.samples.shift();
    };

    const onEnd = (e: TouchEvent) => {
      // One of two fingers lifted: the drag goes on with the other.
      if (g?.mode === 'sheet' && e.touches.length > 0) return;
      const gesture = g;
      g = null;
      if (!gesture || gesture.mode !== 'sheet') return;
      const first = gesture.samples[0];
      const last = gesture.samples[gesture.samples.length - 1];
      const v = last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0; // px/ms, + is down
      const at = gesture.rest + gesture.offset;
      const from = live.current.detent;
      let to: SheetDetent | 'closed';
      if (v > 0.5) to = from === 'full' && v < 1.6 && at < gesture.half ? 'half' : 'closed';
      else if (v < -0.5) to = 'full';
      else if (at > gesture.half + (gesture.bottom - gesture.half) * 0.3) to = 'closed';
      else to = Math.abs(at - gesture.full) < Math.abs(at - gesture.half) ? 'full' : 'half';

      const target = to === 'closed' ? gesture.bottom : to === 'full' ? gesture.full : gesture.half;
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el.style.transition = reduce ? 'none' : 'transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1)';
      el.style.transform = `translateY(${target - gesture.rest}px)`;
      const done = () => {
        cancelSettle();
        if (to === 'closed') live.current.onClose();
        else if (to !== from) live.current.onDetent(to);
        else {
          el.style.transition = '';
          el.style.transform = '';
        }
      };
      const onDone = (ev: TransitionEvent) => {
        if (ev.target === el && ev.propertyName === 'transform') done();
      };
      if (reduce) return done();
      settleDone = onDone;
      el.addEventListener('transitionend', onDone);
      settleTimer = window.setTimeout(done, 320);
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      cancelSettle();
      // Switched off mid-gesture (a row's drag took over): put it back.
      el.style.transition = '';
      el.style.transform = '';
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [ref, enabled]);
}
