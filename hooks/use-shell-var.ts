'use client';

import { useLayoutEffect, type RefObject } from 'react';

/**
 * Publish an element's height as a custom property on the phone shell
 * (`.mobile-ground`), for the views and sheets that have to clear it. On the
 * shell, not <html>: it is the phone's number and dies with the shell.
 *
 * `hold` keeps the last published value while it is true (the phone bar
 * folding, whose views must not lose the column end they scrolled on).
 *
 * `shown`: an owner that stays mounted while it draws nothing passes whether
 * the element is there. Without it the hook keeps watching the element that
 * left, publishes its 0, and never finds the one that came back. Before paint,
 * so neither number is ever seen.
 */
export function useShellVar(ref: RefObject<HTMLElement | null>, name: string, hold = false, shown = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    const shell = el?.closest<HTMLElement>('.mobile-ground');
    if (!el || !shell || hold) return;
    // Its laid-out height, which a page stepped back behind a sheet doesn't shrink.
    // Written only when it moved: everything in the shell inherits it, so a
    // write restyles every row, even one that says what was already there.
    const update = () => {
      const next = `${el.offsetHeight}px`;
      if (shell.style.getPropertyValue(name) !== next) shell.style.setProperty(name, next);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, name, hold, shown]);
}
