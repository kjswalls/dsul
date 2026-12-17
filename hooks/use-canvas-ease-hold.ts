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
 * So for the length of the ease, the canvas box inside <main> (DesktopShell's
 * `data-canvas-hold`: the header row and the view, and the @container/canvas
 * they compress against) is laid out at the width the ease will leave it,
 * from its first frame, and the hold lets go when the ease ends. So the rows
 * take their new wraps once, with the click, and re-wrap during the column's
 * slide both ways (Kirby, 2026-12-13: closing used to keep the narrow wraps
 * until the column was gone and then unwrap, so the settle came a beat after
 * the slide). Closing, the box is wider than <main> until the column is gone;
 * <main> clips it, so the rows' right ends are uncovered as the column slides
 * away. <main>'s own edge still eases; only the reflow is moved to the start of
 * the ease. Nothing slides <main> to show the wider box meanwhile: focus
 * coming back to a row as the column closes would have (the row runs past
 * <main>'s edge, so the browser and useFocusOnlyScroll both brought its start
 * to the edge), and the rows jumped left by their own inset and crept back as
 * <main> widened (Kirby's recording, 2026-12-16). useFocusOnlyScroll keeps
 * <main> at rest while the box is held. It is the whole box and not each `.canvas-container` because the
 * rows' trailing rail answers a container query: held per container, the
 * query still read <main>'s easing width and flipped the rail to its wide
 * form mid-close, which squeezed the held titles to a sliver (Kirby's
 * recording, 2026-12-11). The week column views, which size their columns
 * from the scrollport in JS, are held with everything else.
 *
 * Where the ease ends is read, not worked out: on `transitionrun` from a box
 * outside <main> (the column, the braindump), every layout transition running
 * in the shell is seeked to its end, the containers are measured, and the
 * transitions are seeked back (to their start for the other end, as the event
 * is heard a frame in), all in one task, so nothing paints in between
 * and no transition event fires. Arithmetic would have had to know every
 * layout's gaps, margins, borders and the braindump's yield.
 *
 * And the rows GLIDE to where the new wraps put them (Kirby's pick B,
 * 2026-12-11, mock https://claude.ai/artifact/MhtW18kmtzCZFSYRGcWVrZ): the
 * moment a container's width changes (the hold going on as the column opens,
 * coming off once it has closed), every box in it is measured before and after
 * and played back from where it was (a FLIP), over the column's own ease. A
 * row that took a second line grows into it, its new line revealed as the rows
 * under it slide down; one that lost its line closes up the same way. Vertical
 * only: what moves sideways (the meta on the right) moves at once, as before.
 *
 * And a title that took or lost a line fades up from soft and faint over
 * the glide (Kirby, 2026-12-13), so its words jumping to new lines reads as
 * the text settling: `data-rewrap-settle` on each title whose height the
 * glide changed, with the glide's length as `--rewrap-settle-ms`, both
 * cleared when it ends. The paint is all CSS ("Rewrap settle" in
 * app/globals.css). A row whose wrapping held is never marked.
 *
 * Reduced motion has no transitions, so it never holds.
 */

/** The properties whose transitions move <main>'s edge. */
const LAYOUT_PROPERTY = /^(width|min-width|max-width|flex-basis|margin|padding)/;

/** On the canvas box while the hold sizes it (hooks/use-focus-only-scroll.ts reads it). */
export const HELD_ATTR = 'data-ease-held';

function isLayoutTransition(anim: Animation, main: HTMLElement): anim is CSSTransition {
  if (typeof CSSTransition === 'undefined' || !(anim instanceof CSSTransition)) return false;
  if (!LAYOUT_PROPERTY.test(anim.transitionProperty)) return false;
  const target = (anim.effect as KeyframeEffect | null)?.target;
  return !!target && !main.contains(target) && !target.contains(main);
}

function containersOf(main: HTMLElement): HTMLElement[] {
  return Array.from(main.querySelectorAll<HTMLElement>('[data-canvas-hold]'));
}

function release(main: HTMLElement) {
  for (const el of main.querySelectorAll<HTMLElement>(`[${HELD_ATTR}]`)) {
    el.style.width = '';
    el.removeAttribute(HELD_ATTR);
  }
}

/** The glide's animations in flight, cancelled before any new measure. */
const gliding = new Set<Animation>();

function stopGliding() {
  for (const a of gliding) a.cancel();
  gliding.clear();
}

type Box = { top: number; height: number };

/** On a row title that re-wrapped, for the length of its settle (app/globals.css). */
export const REWRAP_ATTR = 'data-rewrap-settle';
export const REWRAP_ANIMATION = 'planner-rewrap-settle';
const TITLE = '[data-row-title]';
const DURATION_PROPERTY = '--rewrap-settle-ms';

/** Each marked title's settle: its restart (a newer ease re-wrapping it again) and its end. */
const settling = new WeakMap<HTMLElement, { restart: () => void; end: () => void }>();

/**
 * Marks every row title whose height changed between `before` and `after` (a
 * line taken or lost) to settle over `duration`. One still settling from an
 * ease this one follows starts again.
 */
function settleRewraps(before: Map<HTMLElement, Box>, after: Map<HTMLElement, Box>, duration: number) {
  // The preview's own shimmer owns the titles while it runs, and its CSS turns this off.
  if (document.documentElement.hasAttribute('data-planner-shimmer')) return;
  for (const [el, now] of after) {
    const was = before.get(el);
    if (!was || Math.abs(now.height - was.height) < 1 || !el.matches(TITLE)) continue;
    el.style.setProperty(DURATION_PROPERTY, `${Math.round(duration)}ms`);
    const running = settling.get(el);
    if (running) {
      running.restart();
      continue;
    }
    let timer = 0;
    // A backstop: a title hidden mid-settle (display: none) may never end it.
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(end, duration * 2 + 100);
    };
    const onEnd = (e: AnimationEvent) => {
      if (e.target === el && e.animationName === REWRAP_ANIMATION) end();
    };
    function end() {
      window.clearTimeout(timer);
      el.removeEventListener('animationend', onEnd);
      // The motion switch or a preview phase taking the rule away mid-settle.
      el.removeEventListener('animationcancel', onEnd);
      settling.delete(el);
      el.removeAttribute(REWRAP_ATTR);
      el.style.removeProperty(DURATION_PROPERTY);
    }
    const restart = () => {
      // Still styled (the mark never came off), so the same animation runs:
      // put it back to its start.
      for (const anim of el.getAnimations?.() ?? []) {
        if ((anim as CSSAnimation).animationName === REWRAP_ANIMATION) anim.currentTime = 0;
      }
      arm();
    };
    el.addEventListener('animationend', onEnd);
    el.addEventListener('animationcancel', onEnd);
    el.setAttribute(REWRAP_ATTR, '');
    settling.set(el, { restart, end });
    arm();
  }
}

function boxesIn(containers: HTMLElement[]): Map<HTMLElement, Box> {
  const out = new Map<HTMLElement, Box>();
  for (const c of containers) {
    for (const el of [c, ...c.querySelectorAll<HTMLElement>('*')]) {
      if (!(el instanceof HTMLElement)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      out.set(el, { top: r.top, height: r.height });
    }
  }
  return out;
}

/**
 * Makes `change` (a width going on or off the containers) and plays every box
 * in them back from where it stood before it, over `duration`. Each box is
 * moved only by what its nearest moved ancestor does not already carry, so a
 * section that slides takes its rows with it in one animation. A box that grew
 * is clipped at its old bottom and opened up, so a new second line is revealed
 * rather than drawn over the row beneath it, which starts where it was.
 */
function glide(containers: HTMLElement[], change: () => void, duration: number, easing: string) {
  if (containers.length === 0 || !(duration > 0) || typeof containers[0].animate !== 'function') return change();
  const before = boxesIn(containers);
  change();
  const after = boxesIn(containers);
  settleRewraps(before, after, duration);
  // How far each box is already carried, by itself and its ancestors.
  const carried = new Map<Element, number>();
  for (const [el, now] of after) {
    const was = before.get(el);
    const inherited = (el.parentElement && carried.get(el.parentElement)) ?? 0;
    if (!was) {
      carried.set(el, inherited);
      continue;
    }
    const total = was.top - now.top;
    const own = total - inherited;
    const grew = now.height - was.height;
    const moves = Math.abs(own) >= 0.5;
    carried.set(el, moves ? total : inherited);
    if (moves) {
      const a = el.animate([{ transform: `translateY(${own}px)` }, { transform: 'translateY(0)' }], {
        duration,
        easing,
        composite: 'add',
      });
      gliding.add(a);
      void a.finished.then(() => gliding.delete(a), () => gliding.delete(a));
    }
    if (grew >= 1) {
      // Only the bottom edge is clipped: grips, focus rings and toolbars
      // that hang outside a row's sides stay drawn.
      const out = '-9999px';
      const a = el.animate(
        [{ clipPath: `inset(${out} ${out} ${grew}px ${out})` }, { clipPath: `inset(${out} ${out} 0px ${out})` }],
        { duration, easing }
      );
      gliding.add(a);
      void a.finished.then(() => gliding.delete(a), () => gliding.delete(a));
    }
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
    const seen = new WeakSet<Animation>();

    const hold = () => {
      queued = false;
      const anims = root.getAnimations({ subtree: true }).filter((a) => isLayoutTransition(a, main));
      if (anims.length === 0 || anims.every((a) => seen.has(a))) return;
      for (const a of anims) seen.add(a);
      // Measure from the unheld layout, or a hold still in place from an ease
      // this one reverses would read as where the containers are now; and with
      // no glide running, whose transforms the measure would read.
      stopGliding();
      const containers = containersOf(main);
      const heldBefore = containers.map((el) => el.style.width);
      release(main);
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
      // The column's own ease: how long and on what curve the rows glide.
      const timing = anims[0].effect?.getComputedTiming();
      const total = typeof timing?.endTime === 'number' ? timing.endTime : 300;
      const left = Math.max(...anims.map((a) => {
        const t = a.effect?.getComputedTiming();
        return typeof t?.endTime === 'number' ? t.endTime - Number(a.currentTime ?? 0) : 0;
      }));
      const easing = anims[0].effect?.getTiming().easing ?? 'ease-out';

      const holds = containers.map((_, i) => {
        const px = end[i];
        // No change in width (a transition that moves nothing here): nothing
        // would re-wrap, so nothing to hold.
        return !(px > 0) || Math.abs(now[i] - end[i]) < 0.5 ? '' : `${px}px`;
      });
      const apply = () =>
        containers.forEach((el, i) => {
          if (!holds[i]) return;
          el.style.width = holds[i];
          el.setAttribute(HELD_ATTR, '');
        });
      // Glide only where the width the rows lay out at changes: the hold going
      // on, either way. When it comes off at the end it is the width the
      // rows are already at, so that glide moves nothing.
      const changes = containers.filter((el, i) => holds[i] !== heldBefore[i] && (holds[i] || heldBefore[i]));
      if (changes.length > 0) {
        // Back to the unheld layout first: the glide plays from where the
        // rows stood before this ease, which is the held width if a reversed
        // ease left one.
        containers.forEach((el, i) => {
          if (!heldBefore[i]) return;
          el.style.width = heldBefore[i];
          el.setAttribute(HELD_ATTR, '');
        });
        glide(changes, () => {
          release(main);
          apply();
        }, left, easing);
      } else apply();

      // Let go once every ease has ended, gliding to the free width. A
      // reversal cancels the old transitions (rejecting `finished`) and starts
      // new ones, whose own transitionrun takes a newer token, so this one
      // stands down.
      void Promise.allSettled(anims.map((a) => a.finished)).then(() => {
        if (token !== mine) return;
        const held = Array.from(main.querySelectorAll<HTMLElement>(`[${HELD_ATTR}]`));
        stopGliding();
        glide(held, () => release(main), total, easing);
      });
    };

    const onRun = (e: TransitionEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || main.contains(target)) return;
      if (!LAYOUT_PROPERTY.test(e.propertyName)) return;
      // One ease starts several transitions in the same frame (the column's
      // width and margin, the braindump's width), and their events are sent
      // one listener call apart, with microtasks run between them. The first
      // measure already sees them all (they were made in one style pass), and
      // `hold` skips a run that finds none it has not seen: a second measure
      // would take the first's hold for the layout the rows start from, and
      // lose the glide. A microtask, not a frame callback, which lands a
      // frame late and paints that frame unheld.
      if (queued) return;
      queued = true;
      queueMicrotask(hold);
    };

    root.addEventListener('transitionrun', onRun);
    return () => {
      root.removeEventListener('transitionrun', onRun);
      token++;
      stopGliding();
      release(main);
    };
  }, [rootRef, mainRef]);
}
