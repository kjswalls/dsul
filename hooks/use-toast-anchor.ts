'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Publishes a dock's top edge as `--toast-bottom`, in px from the viewport
 * bottom, so the onboarding tour's cards sit exactly above it instead of above
 * an estimate of it (components/onboarding/onboarding-tour.tsx). The name is
 * from the toasts that once floated there; those are tucked behind the dock now
 * (components/notices/app-notices.tsx).
 *
 * Both shells call this and only one shell is ever mounted (app-shell.tsx
 * renders exactly one), so there is never a fight over the variable. It is
 * deliberately NOT cleared on unmount: during a shell swap the outgoing dock's
 * value is a better guess for one frame than a fallback, and the incoming dock
 * overwrites it on mount anyway. Measured, because the dock's height moves with
 * the notice stack, the safe-area inset and the composer.
 */
export function useToastAnchor(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const top = el.getBoundingClientRect().top;
      document.documentElement.style.setProperty(
        '--toast-bottom',
        `${Math.max(16, Math.round(window.innerHeight - top + 8))}px`
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    // The soft keyboard MOVES the mobile dock without resizing it — the shell
    // clamps to the visual viewport (mobile-shell.tsx) and the content area
    // absorbs the whole delta — so neither the observer nor `resize` (which
    // iOS Safari and Android Chrome do not fire for the keyboard) hears about
    // it. Without this the keyboard-down offset is kept.
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
      vv?.removeEventListener('resize', update);
    };
  }, [ref]);
}
