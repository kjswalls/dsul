'use client';

import { useEffect, useRef, type RefObject } from 'react';

/**
 * Over the phone's sheets the first tap outside only closes the sheet
 * (Kirby, 2026-12-20, "make mobile web feel native"), as a native sheet's
 * does: the row, key or date under the finger never hears it. A sheet with no
 * scrim (the Braindump drawer, which leaves the day live so a thought can be
 * dragged onto it) needs this by hand.
 *
 * A gesture that starts outside is held for its whole length at the window's
 * capture phase, ahead of React's root listeners: no pointer, touch, mouse or
 * click event reaches the page (Radix opens its menus on pointerdown, so the
 * down has to be held as well as the click). Nothing is prevented, so a
 * scroll of the day behind still scrolls; only a tap (up within 10px, not
 * cancelled by a scroll) closes the sheet.
 *
 * Outside means not in the sheet, and not in what stays live over it: the
 * phone bar (`[data-testid="mobile-dock"]`), anything a sheet's own row opened
 * on top (a dialog, a menu, a popover, a vaul sheet, the peek), a toast, and
 * anything marked `[data-keep-sheet]`. Mount it with the sheet's host, which
 * stays mounted while the sheet is closed.
 */
const KEEP = [
  '[data-testid="mobile-dock"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-radix-popper-content-wrapper]',
  '[data-vaul-drawer]',
  '[data-vaul-overlay]',
  '[data-testid="peek-overlay"]',
  '[data-sonner-toaster]',
  '[data-keep-sheet]',
].join(',');

const HELD = ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'contextmenu', 'pointermove', 'pointercancel'] as const;

export function useTapOutsideCloses(ref: RefObject<HTMLElement | null>, enabled: boolean, onClose: () => void) {
  const close = useRef(onClose);
  // Read at each down, not by re-subscribing: the click after the tap that
  // closes the sheet still has to be held once it is closed.
  const on = useRef(enabled);
  useEffect(() => {
    close.current = onClose;
    on.current = enabled;
  });

  useEffect(() => {
    let held: { x: number; y: number; moved: boolean } | null = null;
    let release = 0;

    const outside = (t: EventTarget | null) =>
      t instanceof Element && !ref.current?.contains(t) && t.closest(KEEP) === null;

    const endSoon = () => {
      window.clearTimeout(release);
      // The click comes after the up; held until it lands, or briefly if none.
      release = window.setTimeout(() => (held = null), 450);
    };

    const onDown = (e: PointerEvent) => {
      if (!on.current || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (!outside(e.target)) return;
      window.clearTimeout(release);
      held = { x: e.clientX, y: e.clientY, moved: false };
      e.stopPropagation();
    };
    const onHeld = (e: Event) => {
      if (!held) return;
      e.stopPropagation();
      if (e.type === 'pointermove') {
        const p = e as PointerEvent;
        if (Math.hypot(p.clientX - held.x, p.clientY - held.y) > 10) held.moved = true;
      } else if (e.type === 'pointercancel') {
        held.moved = true;
        endSoon();
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!held) return;
      e.stopPropagation();
      if (!held.moved && Math.hypot(e.clientX - held.x, e.clientY - held.y) <= 10) close.current();
      endSoon();
    };
    const onClick = (e: MouseEvent) => {
      if (!held) return;
      e.preventDefault();
      e.stopPropagation();
      window.clearTimeout(release);
      held = null;
    };

    const opts = { capture: true } as const;
    window.addEventListener('pointerdown', onDown, opts);
    window.addEventListener('pointerup', onUp, opts);
    window.addEventListener('click', onClick, opts);
    for (const type of HELD) window.addEventListener(type, onHeld, opts);
    return () => {
      window.clearTimeout(release);
      window.removeEventListener('pointerdown', onDown, opts);
      window.removeEventListener('pointerup', onUp, opts);
      window.removeEventListener('click', onClick, opts);
      for (const type of HELD) window.removeEventListener(type, onHeld, opts);
    };
  }, [ref]);
}
