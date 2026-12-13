'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Publish an element's height as a custom property on the phone shell
 * (`.mobile-ground`), for the views and sheets that have to clear it. On the
 * shell, not <html>: it is the phone's number and dies with the shell.
 */
export function useShellVar(ref: RefObject<HTMLElement | null>, name: string) {
  useEffect(() => {
    const el = ref.current;
    const shell = el?.closest<HTMLElement>('.mobile-ground');
    if (!el || !shell) return;
    const update = () => shell.style.setProperty(name, `${Math.round(el.getBoundingClientRect().height)}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, name]);
}
