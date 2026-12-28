'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Publish an element's height as a custom property on the phone shell
 * (`.mobile-ground`), for the views and sheets that have to clear it. On the
 * shell, not <html>: it is the phone's number and dies with the shell.
 *
 * `hold` keeps the last published value while it is true (the phone bar
 * folding, whose views must not lose the column end they scrolled on).
 */
export function useShellVar(ref: RefObject<HTMLElement | null>, name: string, hold = false) {
  useEffect(() => {
    const el = ref.current;
    const shell = el?.closest<HTMLElement>('.mobile-ground');
    if (!el || !shell || hold) return;
    // Its laid-out height, which a page stepped back behind a sheet doesn't shrink.
    const update = () => shell.style.setProperty(name, `${el.offsetHeight}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, name, hold]);
}
