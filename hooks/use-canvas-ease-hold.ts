'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Holds the canvas's rows still while a column beside <main> eases its width.
 *
 * Opening the right column (an item, Ask, a container) eases it to 420px over
 * 300ms, and the braindump yields over the same ease. <main> is the flex-1
 * between them, so it narrowed a little every frame, and every title near the
 * edge re-wrapped on the frame its line stopped fitting: each one that went to
 * two lines pushed every row under it down a line, at a different frame, so
 * the list jumped several times while the column slid in (Kirby, 2026-12-11).
 * Closing did the same in reverse.
 *
 * So for the length of the ease, each `.canvas-container` in <main> is laid out
 * at the NARROWER of where it is and where the ease will leave it, and the
 * hold lets go when the ease ends. Opening, the rows take their new wraps
 * once, on the first frame, with the click; closing, they keep the narrow
 * wraps until the column is gone and then unwrap once. <main>'s own edge still
 * eases, and the capped container is still centred in it, so the canvas
 * glides; only the reflow is moved to one end of the ease.
 *
 * Where the ease ends is read, not worked out: on `transitionrun` from a box
 * outside <main> (the column, the braindump), every layout transition running
 * in the shell is seeked to its end, the containers are measured, and the
 * transitions are seeked back (to their start for the other end, as the event
 * is heard a frame in), all in one task, so nothing paints in between
 * and no transition event fires. Arithmetic would have had to know every
 * layout's gaps, margins, borders and the braindump's yield.
 *
 * A container with `data-wide="true"` (the week column views) is left alone:
 * its columns are sized in JS from the scrollport (lib/week-columns.ts), and a
 * cap they do not know about would split the grid from its header. Reduced
 * motion has no transitions, so it never holds.
 */

/** The properties whose transitions move <main>'s edge. */
const LAYOUT_PROPERTY = /^(width|min-width|max-width|flex-basis|margin|padding)/;

const HELD_ATTR = 'data-ease-held';

function isLayoutTransition(anim: Animation, main: HTMLElement): anim is CSSTransition {
  if (typeof CSSTransition === 'undefined' || !(anim instanceof CSSTransition)) return false;
  if (!LAYOUT_PROPERTY.test(anim.transitionProperty)) return false;
  const target = (anim.effect as KeyframeEffect | null)?.target;
  return !!target && !main.contains(target) && !target.contains(main);
}

function containersOf(main: HTMLElement): HTMLElement[] {
  return Array.from(main.querySelectorAll<HTMLElement>('.canvas-container')).filter(
    (el) => el.dataset.wide !== 'true'
  );
}

function release(main: HTMLElement) {
  for (const el of main.querySelectorAll<HTMLElement>(`[${HELD_ATTR}]`)) {
    el.style.maxWidth = '';
    el.removeAttribute(HELD_ATTR);
  }
}

export function useCanvasEaseHold(
  rootRef: RefObject<HTMLElement | null>,
  mainRef: RefObject<HTMLElement | null>
) {
  useEffect(() => {
    const root = rootRef.current;
    const main = mainRef.current;
    if (!root || !main || typeof root.getAnimations !== 'function') return;

    let token = 0;
    let queued = false;

    const hold = () => {
      queued = false;
      const anims = root.getAnimations({ subtree: true }).filter((a) => isLayoutTransition(a, main));
      // Measure from the unheld layout, or a hold still in place from an ease
      // this one reverses would read as where the containers are now.
      release(main);
      if (anims.length === 0) return;
      const containers = containersOf(main);
      if (containers.length === 0) return;

      // From the ease's first frame, not from now: transitionrun is heard a
      // frame in, when the column has already moved a step.
      const saved = anims.map((a) => a.currentTime);
      let now: number[];
      let end: number[];
      try {
        for (const a of anims) a.currentTime = 0;
        now = containers.map((el) => el.getBoundingClientRect().width);
        for (const a of anims) {
          const endTime = a.effect?.getComputedTiming().endTime;
          if (typeof endTime === 'number') a.currentTime = endTime;
        }
        end = containers.map((el) => el.getBoundingClientRect().width);
      } finally {
        anims.forEach((a, i) => {
          a.currentTime = saved[i] ?? 0;
        });
      }

      const mine = ++token;
      containers.forEach((el, i) => {
        const px = Math.min(now[i], end[i]);
        // Already at the narrower end (closing past the 1100px cap, say):
        // nothing would re-wrap, so nothing to hold.
        if (!(px > 0) || Math.abs(now[i] - end[i]) < 0.5) return;
        el.style.maxWidth = `${px}px`;
        el.setAttribute(HELD_ATTR, '');
      });
      // Let go once every ease has ended. A reversal cancels the old
      // transitions (rejecting `finished`) and starts new ones, whose own
      // transitionrun takes a newer token, so this one stands down.
      void Promise.allSettled(anims.map((a) => a.finished)).then(() => {
        if (token === mine) release(main);
      });
    };

    const onRun = (e: TransitionEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || main.contains(target)) return;
      if (!LAYOUT_PROPERTY.test(e.propertyName)) return;
      // One ease starts several transitions in the same frame (the column's
      // width and margin, the braindump's width); one measure covers them all.
      if (queued) return;
      queued = true;
      queueMicrotask(hold);
    };

    root.addEventListener('transitionrun', onRun);
    return () => {
      root.removeEventListener('transitionrun', onRun);
      token++;
      release(main);
    };
  }, [rootRef, mainRef]);
}
