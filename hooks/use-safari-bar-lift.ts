'use client';

import { useEffect, type RefObject } from 'react';

import { STEPPED_BACK } from '@/lib/phone-step-back';
import { safariBarUnder } from '@/lib/phone-web';
import { isStandaloneHere } from '@/lib/reminders/reach';

/**
 * Keeps a phone surface's `--m-safari-under` at how many px of its bottom the
 * browser's own bar covers (lib/phone-web.ts safariBarUnder), so bar D and the
 * item page's foot keys sit above Safari's floating bar and follow it as it
 * compacts and grows (mobile overhaul phase 7). app/globals.css does the rest:
 * in a browser tab the bottom keys sit 16pt above max(safe-area inset, this).
 *
 * Installed (standalone), it does nothing: the app's layout is exactly as it
 * was. Where the bar never covers the page (it sits below the layout
 * viewport, as on most browsers) the answer is 0 and the CSS alone places the
 * keys.
 *
 * Cheap on purpose: no React state (the value goes straight onto the element,
 * so nothing re-renders), one rAF per burst of viewport events, one rect read
 * per frame, and a write only when the whole-px answer changes.
 */
/**
 * The longest the shell's height can take to land after a keyboard: its
 * curve (--m-kb-dur, 0.32s) with room to spare, for when no transitionend
 * comes.
 */
export const SHELL_LAND_MS = 600;

export function useSafariBarLift(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    const vv = typeof window === 'undefined' ? null : window.visualViewport;
    if (isStandaloneHere()) {
      // For app/globals.css's standalone rule on an iOS that answers only
      // through navigator.standalone, not the display-mode query.
      document.documentElement.dataset.standalone = '';
      return;
    }
    if (!el || !vv) return;

    let frame = 0;
    let last = -1;
    // The shell's height is on its way back to the full screen after a
    // keyboard (use-keyboard-frame.ts): set when data-keyboard comes off,
    // cleared when the height lands.
    let moving = false;
    let moveTimer: ReturnType<typeof setTimeout> | null = null;
    let keyboardMark = el.hasAttribute('data-keyboard');
    const noteMark = () => {
      const now = el.hasAttribute('data-keyboard');
      if (keyboardMark && !now) {
        // The keyboard is going: hold the reading until the shell lands. The
        // timer is for a height that never transitions (reduced motion).
        moving = true;
        if (moveTimer) clearTimeout(moveTimer);
        moveTimer = setTimeout(landed, SHELL_LAND_MS);
      }
      keyboardMark = now;
    };
    const measure = () => {
      frame = 0;
      // Over a keyboard the CSS clears the lift on its own (app/globals.css,
      // .mobile-ground[data-keyboard]), and while the shell grows back its
      // bottom and the viewport are both mid-move. A reading then is wrong
      // both ways: its bottom is still above Safari's bar, so it reads 0,
      // and what is left of the keyboard can read as a bar. Writing either
      // moved the bar's foot away from where the keyboard's curve was taking
      // it and back again once the shell landed: the field jumped as the
      // keyboard went down (Kirby, 2026-12-25). The resting reading is kept
      // instead, so the bar settles straight onto it, and it is read again
      // once the shell has landed.
      noteMark();
      if (moving || keyboardMark) return;
      // Shrunk behind a full sheet: its foot is not where it will be. Read again
      // when it is back (the observer below).
      if (el.hasAttribute(STEPPED_BACK)) return;
      const under = safariBarUnder({
        surfaceBottom: el.getBoundingClientRect().bottom,
        viewportTop: vv.offsetTop,
        viewportHeight: vv.height,
        scale: vv.scale,
      });
      if (under === last) return;
      last = under;
      el.style.setProperty('--m-safari-under', `${under}px`);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    // The browser's bar animates as it grows back and the events can stop
    // before it lands, so each burst is read once more after it settles.
    // Coming back from another page (Settings) was the case that stuck: a
    // bar compacted by that page's scroll grew back while this surface was
    // hidden, leaving a gap under the tabs (Kirby, Edge, 2026-12-21).
    let settle: ReturnType<typeof setTimeout> | null = null;
    const burst = () => {
      schedule();
      if (settle) clearTimeout(settle);
      settle = setTimeout(() => {
        settle = null;
        schedule();
      }, 400);
    };

    burst();
    vv.addEventListener('resize', burst);
    vv.addEventListener('scroll', burst);
    window.addEventListener('resize', burst);
    // Shown again after being kept hidden behind another page (the planner
    // keeper's display: none), or resized by the keyboard frame: its box
    // changes, so it is read again.
    const box = new ResizeObserver(burst);
    box.observe(el);
    window.addEventListener('pageshow', burst);
    // Measured again once the shell's height has settled (it moves on a
    // curve), so a reading taken mid-move never sticks.
    const landed = () => {
      if (moveTimer) clearTimeout(moveTimer);
      moveTimer = null;
      if (!moving) return;
      moving = false;
      burst();
    };
    const onSettle = (e: TransitionEvent) => {
      if (e.target !== el) return;
      if (moving && e.propertyName === 'height') landed();
      else schedule();
    };
    el.addEventListener('transitionend', onSettle);
    const marks = new MutationObserver(() => {
      noteMark();
      schedule();
    });
    marks.observe(el, { attributes: true, attributeFilter: ['data-keyboard', STEPPED_BACK] });
    return () => {
      if (moveTimer) clearTimeout(moveTimer);
      el.removeEventListener('transitionend', onSettle);
      marks.disconnect();
      if (frame) cancelAnimationFrame(frame);
      if (settle) clearTimeout(settle);
      box.disconnect();
      window.removeEventListener('pageshow', burst);
      vv.removeEventListener('resize', burst);
      vv.removeEventListener('scroll', burst);
      window.removeEventListener('resize', burst);
      el.style.removeProperty('--m-safari-under');
    };
  }, [ref]);
}
