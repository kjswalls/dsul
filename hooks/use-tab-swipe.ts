'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';

import { useDragStore } from '@/lib/drag-store';
import { firstMoveIntent } from '@/lib/mobile-gestures';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { usePeekStore } from '@/lib/peek-store';
import { isStandaloneHere } from '@/lib/reminders/reach';
import {
  keepsSideSwipe,
  neighbourTab,
  tabSwipeCommits,
  TAB_SWIPE_EDGE_PX,
  TAB_SWIPE_SETTLE_MS,
  type SwipeDir,
  type TabPage,
} from '@/lib/tab-swipe';
import { prefersReducedMotion } from '@/lib/zen-transition';

/**
 * The phone's swipe between tabs: the page under the finger moves with it and
 * the next tab comes in beside it, edge to edge; let go far enough or fast
 * enough and it stays, otherwise both slide back. Who keeps a sideways finger
 * instead (a row, a code block, the browser's edge) is lib/tab-swipe.ts's.
 *
 * The neighbour is shown for the length of the swipe through the nav store's
 * `swipe`; each `[data-tab-page]` under the shell is then moved by its own
 * transform, never through React or an inherited variable, so a move costs no
 * render. The pages only travel: nothing is faded (the accent rule).
 *
 * Touch events with a non-passive touchmove, as hooks/use-edge-swipe-back.ts,
 * so a swipe that is ours never also scrolls the list. Under reduced motion
 * nothing follows the finger and the tab changes as it lifts.
 */
export function useTabSwipe(
  groundRef: RefObject<HTMLElement | null>,
  { current, askShown, canGoBack }: {
    current: TabPage;
    /** The bar draws the Ask tab. */
    askShown: boolean;
    /** Ask has a view to go back to, which a swipe right does instead. */
    canGoBack: () => boolean;
  }
) {
  const live = useRef({ current, askShown, canGoBack });
  useEffect(() => {
    live.current = { current, askShown, canGoBack };
  });

  useEffect(() => {
    const ground = groundRef.current;
    if (!ground) return;
    const nav = useMobileNavStore;
    let g: {
      id: number;
      x: number;
      y: number;
      t: number;
      page: Element;
      target: EventTarget | null;
      /** Set once the swipe is ours. */
      mine: { to: TabPage; from: TabPage; dir: SwipeDir; x: number; dx: number; still: boolean } | null;
      samples: { x: number; t: number }[];
    } | null = null;
    let settle: ReturnType<typeof setTimeout> | null = null;

    const pages = () => [...ground.querySelectorAll<HTMLElement>('[data-tab-page]')];
    const place = (from: TabPage, dir: SwipeDir, dx: number, transition: string) => {
      const w = ground.clientWidth;
      for (const el of pages()) {
        const x = el.dataset.tabPage === from ? dx : dx + dir * w;
        el.style.transition = transition;
        el.style.transform = `translate3d(${x}px, 0, 0)`;
      }
    };
    const clear = () => {
      if (settle) clearTimeout(settle);
      settle = null;
      for (const el of pages()) {
        el.style.transition = '';
        el.style.transform = '';
      }
    };
    // The swipe is over, by its own settling or because something else changed
    // the tab: the leaving page is hidden and every page put back in one frame.
    const finish = () => flushSync(() => nav.getState().endSwipe());
    const unsubscribe = nav.subscribe((s, prev) => {
      if (!prev.swipe || s.swipe) return;
      clear();
      if (g?.mine && !g.mine.still) g = null;
    });

    const onStart = (e: TouchEvent) => {
      if (g?.mine) return;
      g = null;
      const t = e.touches[0];
      const page = e.target instanceof Element ? e.target.closest('[data-tab-page]') : null;
      if (e.touches.length !== 1 || !page) return;
      if (!isStandaloneHere() && (t.clientX < TAB_SWIPE_EDGE_PX || t.clientX > window.innerWidth - TAB_SWIPE_EDGE_PX)) return;
      // A keyboard is up: the finger is on its way to close it or to the text.
      if (ground.hasAttribute('data-keyboard')) return;
      const now = performance.now();
      g = { id: t.identifier, x: t.clientX, y: t.clientY, t: now, page, target: e.target, mine: null, samples: [] };
    };

    const claim = (gesture: NonNullable<typeof g>, x: number): boolean => {
      const dir: SwipeDir = x < gesture.x ? 1 : -1;
      if (useDragStore.getState().activeId || usePeekStore.getState().target) return false;
      if (keepsSideSwipe(gesture.target, gesture.page, dir)) return false;
      // A second swipe before the first has settled starts from where that one
      // was going.
      if (nav.getState().swipe) finish();
      const from = live.current.current;
      if (from === 'chat' && dir === -1 && live.current.canGoBack()) return false;
      const to = neighbourTab(from, dir, live.current.askShown);
      if (!to) return false;
      const still = prefersReducedMotion();
      if (!still) {
        flushSync(() => nav.getState().beginSwipe(from, to));
        place(from, dir, 0, 'none');
      }
      gesture.mine = { from, to, dir, x, dx: 0, still };
      return true;
    };

    const onMove = (e: TouchEvent) => {
      if (!g) return;
      const id = g.id;
      const t = [...e.touches].find((touch) => touch.identifier === id);
      if (!t) return;
      if (!g.mine) {
        if (e.touches.length !== 1) {
          g = null;
          return;
        }
        const intent = firstMoveIntent(t.clientX - g.x, t.clientY - g.y, performance.now() - g.t);
        if (intent === 'pending') return;
        if (intent !== 'swipe' || !e.cancelable || !claim(g, t.clientX)) {
          g = null;
          return;
        }
      }
      const mine = g.mine;
      if (!mine) return;
      if (e.cancelable) e.preventDefault();
      // Only toward the tab it set out for: back past the start stops there.
      const along = Math.max(0, Math.min(ground.clientWidth, (mine.x - t.clientX) * mine.dir));
      mine.dx = along === 0 ? 0 : -mine.dir * along;
      if (!mine.still) place(mine.from, mine.dir, mine.dx, 'none');
      g.samples.push({ x: t.clientX, t: performance.now() });
      if (g.samples.length > 5) g.samples.shift();
    };

    const lift = (e: TouchEvent, cancelled: boolean) => {
      if (!g) return;
      const id = g.id;
      if (![...e.changedTouches].some((t) => t.identifier === id)) return;
      const { mine, samples } = g;
      g = null;
      if (!mine) return;
      const width = ground.clientWidth;
      const first = samples[0];
      const last = samples.at(-1);
      // A finger that stopped before it lifted has no speed left.
      const resting = !last || performance.now() - last.t > 80;
      const speed = first && last && !resting && last.t > first.t ? ((first.x - last.x) * mine.dir) / (last.t - first.t) : 0;
      const go = !cancelled && tabSwipeCommits(-mine.dx * mine.dir, speed, width);
      if (mine.still) {
        if (go) nav.getState().landSwipe(mine.to);
        return;
      }
      place(
        mine.from,
        mine.dir,
        go ? -mine.dir * width : 0,
        `transform ${TAB_SWIPE_SETTLE_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`
      );
      settle = setTimeout(finish, TAB_SWIPE_SETTLE_MS);
      // The bar follows at once; the page left behind stays until it is off.
      if (go) nav.getState().landSwipe(mine.to);
    };
    const onEnd = (e: TouchEvent) => lift(e, false);
    const onCancel = (e: TouchEvent) => lift(e, true);

    // Capture: while the cached planner shows, its press gate
    // (lib/preview-edit-gate.ts) stops a touchstart before it bubbles here.
    ground.addEventListener('touchstart', onStart, { passive: true, capture: true });
    ground.addEventListener('touchmove', onMove, { passive: false });
    ground.addEventListener('touchend', onEnd);
    ground.addEventListener('touchcancel', onCancel);
    return () => {
      ground.removeEventListener('touchstart', onStart, { capture: true });
      ground.removeEventListener('touchmove', onMove);
      ground.removeEventListener('touchend', onEnd);
      ground.removeEventListener('touchcancel', onCancel);
      unsubscribe();
      clear();
      // Hidden mid-swipe (the planner kept behind a page): nothing left half way.
      if (nav.getState().swipe) nav.getState().endSwipe();
    };
  }, [groundRef]);
}
