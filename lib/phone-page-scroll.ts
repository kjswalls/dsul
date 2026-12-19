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
 * overlays are pinned to the screen (`[data-m-pin]`) instead.
 *
 * Never installed (no browser bar to shrink, and the fixed box keeps the page
 * from bouncing past its ends), never while the keyboard is up or the
 * braindump sheet is open, and never for Week × Schedule, whose grid also
 * scrolls sideways (a box cannot scroll on one axis and not the other).
 *
 * Code that scrolls a view, or measures what of it shows, asks here for its
 * scroll port instead of taking the ScrollArea's viewport for granted.
 */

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
  if (viewport && pageScrollsAt(viewport)) {
    return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
  }
  return viewport;
}

/** Whether a port from scrollPortOf is the document. */
export function isDocumentPort(port: Element | null | undefined): boolean {
  return !!port && typeof document !== 'undefined' && (port === document.scrollingElement || port === document.documentElement);
}

/** What of a port shows on screen: the window for the document, else its box. */
export function portRect(port: Element): { top: number; bottom: number; left: number; right: number; height: number } {
  if (isDocumentPort(port)) {
    return { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight, height: window.innerHeight };
  }
  const r = port.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: port.clientHeight };
}

/** Where a port's scroll events land: the window for the document (they never fire on <html>). */
export function scrollEventsOf(port: HTMLElement): HTMLElement | Window {
  return isDocumentPort(port) ? window : port;
}
