'use client';

import { useDeferredValue, useState, useSyncExternalStore } from 'react';

/**
 * Whether the keyboard has moved focus with Tab in this page yet. Hover
 * controls are drawn on a row only once it is reached, and Tab reaches a
 * button that is not there yet by skipping it, so from the first Tab on every
 * row carries its own, as they all once did.
 */
let tabbed = false;
const listeners = new Set<() => void>();

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Tab' || tabbed) return;
  tabbed = true;
  window.removeEventListener('keydown', onKeyDown, true);
  for (const notify of [...listeners]) notify();
}

function subscribe(notify: () => void) {
  if (listeners.size === 0 && !tabbed) window.addEventListener('keydown', onKeyDown, true);
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (listeners.size === 0) window.removeEventListener('keydown', onKeyDown, true);
  };
}

/** For tests, which must not inherit a Tab from a previous case. */
export function forgetTabbing(): void {
  tabbed = false;
}

/**
 * For the controls a row shows only under the pointer or the keyboard. They
 * are most of what a row is made of, and a week has a hundred rows, so a row
 * draws them when it is first reached and keeps them from then on. Call
 * `reach` on pointer enter and on focus.
 */
export function useReached(): { reached: boolean; reach: () => void } {
  const [reached, setReached] = useState(false);
  const byKeyboard = useDeferredValue(useSyncExternalStore(subscribe, () => tabbed, () => false));
  return { reached: reached || byKeyboard, reach: () => setReached(true) };
}
