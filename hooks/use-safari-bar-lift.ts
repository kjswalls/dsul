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
      const under = safariBarUnder({
        // The shell is a screen tall, or the whole page when the phone page
        // scrolls (lib/phone-page-scroll.ts); the bar is pinned to the
        // window's foot either way.
        surfaceBottom: Math.min(el.getBoundingClientRect().bottom, window.innerHeight),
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

    schedule();
    vv.addEventListener('resize', schedule);
    vv.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      vv.removeEventListener('resize', schedule);
      vv.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      el.style.removeProperty('--m-safari-under');
    };
  }, [ref]);
}
