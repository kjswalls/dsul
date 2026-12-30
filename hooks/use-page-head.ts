import { useLayoutEffect, type RefObject } from 'react';

/**
 * A phone page whose top line floats over it, as Today's does (Braindump and
 * Ask, Kirby 2026-12-29): the line's laid-out height goes on the page root as
 * `--m-page-head-h`, which sizes the line's fade and pads the page's
 * scrollers (`[data-m-under-head]`, app/globals.css) so their first row
 * starts under the line and every row after passes beneath it.
 *
 * On the page's own root, never the shell: Braindump and Ask are both kept
 * mounted, and one shell-wide value would be whichever measured last. A line
 * that is hidden (the Braindump sunk to a strip under a drag) measures 0.
 */
export function usePageHead(
  head: RefObject<HTMLElement | null>,
  root: RefObject<HTMLElement | null>,
  /**
   * Anything that mounts, swaps or shows the two. A page in a hidden
   * <Activity> has no refs yet, so a caller outside it passes whether it is
   * shown: measured only while hidden, the line was never measured at all and
   * the page's first row sat under its title. Before paint, so it never shows.
   */
  key?: unknown
) {
  useLayoutEffect(() => {
    const el = head.current;
    const page = root.current;
    if (!el || !page || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const next = `${el.offsetHeight}px`;
      if (page.style.getPropertyValue('--m-page-head-h') !== next) page.style.setProperty('--m-page-head-h', next);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [head, root, key]);
}
