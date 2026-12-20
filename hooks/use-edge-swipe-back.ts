'use client';

import { useEffect, useRef, type RefObject } from 'react';

import { isStandaloneHere } from '@/lib/reminders/reach';

/** How far in from the left edge a swipe back may start, as iOS's does. */
const EDGE_PX = 24;

/**
 * Swipe back from the left edge on a phone page (Kirby, 2026-12-20, "make
 * mobile web feel native"): the page follows the finger; let go past a third
 * of the width, or flung right, and it slides off and goes back; otherwise it
 * slides home.
 *
 * Installed only. In a Safari or Chrome tab the browser's own edge swipe (or
 * Android's system back) already walks the same history, and two swipes on
 * one gesture would fight; installed from the Home Screen, iOS gives a web
 * app none, so this is the one.
 *
 * Touch events with a non-passive touchmove, so a swipe that is ours never
 * also scrolls the page or swipes a row sideways under it.
 */
export function useEdgeSwipeBack(ref: RefObject<HTMLElement | null>, onBack: () => void) {
  const back = useRef(onBack);
  useEffect(() => {
    back.current = onBack;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el || !isStandaloneHere()) return;
    let g: { x: number; y: number; mode: 'undecided' | 'mine' | 'not'; dx: number; samples: { x: number; t: number }[] } | null = null;

    const onStart = (e: TouchEvent) => {
      // A second finger mid-swipe: the swipe goes on with the first.
      if (g?.mode === 'mine') return;
      const t = e.touches[0];
      if (e.touches.length !== 1 || t.clientX > EDGE_PX) {
        g = null;
        return;
      }
      g = { x: t.clientX, y: t.clientY, mode: 'undecided', dx: 0, samples: [{ x: t.clientX, t: performance.now() }] };
    };
    const onMove = (e: TouchEvent) => {
      if (!g || g.mode === 'not') return;
      const t = e.touches[0];
      const dx = t.clientX - g.x;
      const dy = t.clientY - g.y;
      if (g.mode === 'undecided') {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (dx <= 0 || Math.abs(dy) > Math.abs(dx)) {
          g.mode = 'not';
          return;
        }
        g.mode = 'mine';
        el.style.transition = 'none';
        el.style.boxShadow = '-12px 0 30px rgb(0 0 0 / 14%)';
      }
      e.preventDefault();
      g.dx = Math.max(0, dx);
      el.style.transform = `translateX(${g.dx}px)`;
      g.samples.push({ x: t.clientX, t: performance.now() });
      if (g.samples.length > 5) g.samples.shift();
    };
    const onEnd = (e: TouchEvent) => {
      // One of two fingers lifted: the swipe goes on with the other.
      if (g?.mode === 'mine' && e.touches.length > 0) return;
      const gesture = g;
      g = null;
      if (!gesture || gesture.mode !== 'mine') return;
      const first = gesture.samples[0];
      const last = gesture.samples[gesture.samples.length - 1];
      const v = last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
      const w = el.clientWidth || window.innerWidth;
      const go = v > 0.5 || (gesture.dx > w / 3 && v > -0.2);
      el.style.transition = 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)';
      el.style.transform = go ? `translateX(${w}px)` : '';
      window.setTimeout(() => {
        if (go) back.current();
        else {
          el.style.transition = '';
          el.style.boxShadow = '';
        }
      }, 220);
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [ref]);
}
