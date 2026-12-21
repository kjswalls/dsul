'use client';

import { useEffect, type RefObject } from 'react';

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
    const measure = () => {
      frame = 0;
      // Over a keyboard Safari's bar is not at the bottom, and the shell's
      // height is still moving: nothing to clear (use-keyboard-frame.ts).
      const under = el.hasAttribute('data-keyboard') ? 0 : safariBarUnder({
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
    const onSettle = (e: TransitionEvent) => {
      if (e.target === el) schedule();
    };
    el.addEventListener('transitionend', onSettle);
    const marks = new MutationObserver(schedule);
    marks.observe(el, { attributes: true, attributeFilter: ['data-keyboard'] });
    return () => {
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
