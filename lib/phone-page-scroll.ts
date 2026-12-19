/**
 * Phone web in a browser tab: Today's view scrolls the PAGE, not a box.
 *
 * Edge and Safari on iPhone shrink their own toolbars only when the document
 * scrolls (Kirby tried both on a test page, 2026-12-19). The phone shell used
 * to be one screen-tall box with the view's ScrollArea scrolling inside it, so
 * the browser bar never moved. In a browser tab, while Today shows a view that
 * scrolls one way only, components/shell/mobile-shell.tsx stamps
 * `data-m-page-scroll` on <html> and app/globals.css lets the view's column
 * grow to its content: the document scrolls, and the header, the bar and the
 * overlays are pinned to the screen (`.m-pin`) instead.
 *
 * Never installed (no browser bar to shrink, and the fixed box keeps the page
 * from bouncing past its ends), never without touch (a narrow desktop window
 * or the desktop app keeps its box), never while the keyboard is up or the
 * braindump sheet is open, and never for Week × Schedule, whose grid also
 * scrolls sideways (a box cannot scroll on one axis and not the other).
 *
 * Code that scrolls a view, or measures what of it shows, asks here for its
 * scroll port instead of taking the ScrollArea's viewport for granted.
 */

import { useSyncExternalStore } from 'react';

export const PAGE_SCROLL_ATTR = 'data-m-page-scroll';

const VIEWPORT = '[data-slot="scroll-area-viewport"]';

/** Whether `el` is in a phone view that scrolls the page right now. */
export function pageScrollsAt(el: Element | null | undefined): boolean {
  if (!el || typeof document === 'undefined') return false;
  return document.documentElement.hasAttribute(PAGE_SCROLL_ATTR) && el.closest('[data-m-view]') !== null;
}

/**
 * The element whose scrollTop moves `el`'s view: its ScrollArea's viewport,
 * or the document's scrolling element when the phone page scrolls.
 */
export function scrollPortOf(el: Element | null | undefined): HTMLElement | null {
  const viewport = el?.closest<HTMLElement>(VIEWPORT) ?? null;
  // Only the view's outer ScrollArea stops scrolling (app/globals.css); one
  // nested in it keeps its own box.
  if (viewport && pageScrollsAt(viewport) && !viewport.parentElement?.closest(VIEWPORT)) {
    return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
  }
  return viewport;
}

/** Whether a port from scrollPortOf is the document. */
export function isDocumentPort(port: Element | null | undefined): boolean {
  return !!port && typeof document !== 'undefined' && (port === document.scrollingElement || port === document.documentElement);
}

/**
 * What of a port shows on screen: its box, or for the document the screen
 * with the browser's bars out (the small viewport, <html>'s clientHeight).
 * That height holds still while Safari or Edge folds its bar on scroll, which
 * is the scroll this whole mode exists for, so nothing fitted to it (Day ×
 * Schedule's hour height) jumps under the finger.
 */
export function portRect(port: Element): { top: number; bottom: number; left: number; right: number; height: number } {
  if (isDocumentPort(port)) {
    const h = document.documentElement.clientHeight || window.innerHeight;
    return { top: 0, left: 0, right: window.innerWidth, bottom: h, height: h };
  }
  const r = port.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: port.clientHeight };
}

/** When a field last took focus (focusin, captured once per page). */
let focusedAt = -Infinity;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', () => (focusedAt = performance.now()), { capture: true, passive: true } as AddEventListenerOptions);
}

/**
 * Whether a scroll of the page right now is the user's: not while a sheet is
 * open (vaul's drawers pin <body> and move the page to 0 on open, back on
 * close), nor just after a field took focus (iOS scrolls the page to show a
 * field in a pinned bar). A field that keeps focus with the keyboard down (a
 * hardware keyboard, Android's Back) does not stop the user's own scrolls.
 */
export function pageScrollIsUsers(): boolean {
  if (document.querySelector('[data-vaul-drawer]')) return false;
  return performance.now() - focusedAt > 600;
}

function subscribePageScroll(onChange: () => void): () => void {
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: [PAGE_SCROLL_ATTR] });
  return () => mo.disconnect();
}

/** Whether Today scrolls the page right now, for an effect that must re-run when it flips. */
export function usePageScrollOn(): boolean {
  return useSyncExternalStore(
    subscribePageScroll,
    () => document.documentElement.hasAttribute(PAGE_SCROLL_ATTR),
    () => false
  );
}
