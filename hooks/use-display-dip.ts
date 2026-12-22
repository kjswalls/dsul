'use client';

import { useEffect, type RefObject } from 'react';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { prefersReducedMotion } from '@/lib/zen-transition';
import type { DisplaySurface } from '@/lib/display-summary';

/**
 * The Display dip: when a Display setting changes, the list it reshapes comes
 * back from faint instead of jumping into its new arrangement.
 *
 * Kirby's pick B "Dip" (2026-12-17, mock
 * https://claude.ai/artifact/XKsKKDateQpjaSbbFsjvgs): over A Glide, C Glide and
 * settle and D Cascade. Nothing travels: the rows are drawn in their new places
 * at once, faint and 3px low, and fade up into them, so a regroup or a filter
 * reads as one calm redraw rather than a jump.
 *
 * The mock's dip also faded the OLD list out first (90ms). That half is left
 * out on purpose: a Display row writes the store the instant it is clicked, and
 * the menu stays open for most rows (keepOpen), so holding the write back for
 * the fade would make the checkmark lag the click. The list starts at the dip's
 * floor instead, on the frame the new arrangement is first painted.
 *
 * What counts as a Display change is read from the stores, not hooked at each
 * control: the menu, the shelf's ✕ and Reset, and ⌘K commands all write the
 * same fields, so every one of them dips and no surface has to remember to.
 * Only Display state for this surface: a tick, a drag, a catch-up from another
 * device or a scope/layout switch never dips.
 *
 * Opacity on the list fades its lime with it, for the dip's 220ms. It is the
 * third transient exception to the accent rule (CLAUDE.md), taken with Kirby's
 * pick: the mock said so on its face. Never at rest (fill none, so nothing
 * outlives the animation), and off under reduced motion.
 *
 * Runs on the frame after the write: a store write commits in a microtask, so
 * by the next animation frame the new arrangement is in the DOM and not yet
 * painted. The targets are the element's children when `children` is set (the
 * view routers' root is `display: contents` and cannot be faded itself).
 */

/** How the dip runs. Exported for the test. */
export const DISPLAY_DIP = {
  durationMs: 220,
  /** The dip's floor: faint, not gone, so the list never blinks out. */
  fromOpacity: 0.08,
  risePx: 3,
  /** --ease-fade in app/globals.css: something appearing in place. */
  easing: 'cubic-bezier(0.3, 0.5, 0.4, 1)',
} as const;

/** The id every dip animation carries, so a second change can find and cancel the first. */
export const DIP_ID = 'display-dip';

type ViewState = ReturnType<typeof useViewStore.getState>;

/** The fields each surface's Display menu writes. A change to any one dips. */
function viewKeys(surface: DisplaySurface): (keyof ViewState)[] {
  return surface === 'canvas'
    ? ['typeFilter', 'canvasGroupBy', 'canvasSortBy', 'canvasFilters', 'plannerShows']
    : ['braindumpGroupBy', 'braindumpSortBy', 'braindumpFilters'];
}

function dip(el: HTMLElement, children: boolean) {
  if (prefersReducedMotion()) return;
  const targets = children ? (Array.from(el.children) as HTMLElement[]) : [el];
  for (const t of targets) {
    if (typeof t.animate !== 'function') continue;
    // A second change mid-dip starts again from the floor rather than stacking.
    for (const a of t.getAnimations()) if (a.id === DIP_ID) a.cancel();
    const anim = t.animate(
      [
        { opacity: DISPLAY_DIP.fromOpacity, transform: `translateY(${DISPLAY_DIP.risePx}px)` },
        { opacity: 1, transform: 'none' },
      ],
      { duration: DISPLAY_DIP.durationMs, easing: DISPLAY_DIP.easing }
    );
    anim.id = DIP_ID;
  }
}

export function useDisplayDip(
  surface: DisplaySurface,
  ref: RefObject<HTMLElement | null>,
  { children = false }: { children?: boolean } = {}
) {
  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = ref.current;
        if (el) dip(el, children);
      });
    };
    const keys = viewKeys(surface);
    const offView = useViewStore.subscribe((s, prev) => {
      if (keys.some((k) => !Object.is(s[k], prev[k]))) schedule();
    });
    // Show paused and Show skipped live on the planner store, but they are Display rows too.
    const offPlanner =
      surface === 'canvas'
        ? usePlannerStore.subscribe((s, prev) => {
            if (s.showPausedOnGrid !== prev.showPausedOnGrid || s.showSkippedOnGrid !== prev.showSkippedOnGrid) schedule();
          })
        : () => {};
    return () => {
      cancelAnimationFrame(frame);
      offView();
      offPlanner();
    };
  }, [surface, ref, children]);
}
