'use client';

import { useEffect, useState } from 'react';

/**
 * The phone shell's frame while a soft keyboard is up (components/shell/mobile-shell.tsx).
 *
 * `100dvh` is the LAYOUT viewport, which the keyboard does not shrink on iOS and
 * shrinks only under `interactive-widget=resizes-content` on Android, so a
 * bottom-docked input is the first thing the keyboard covers, and a shell that
 * cannot scroll has no way to bring it back. Clamping the column to the VISUAL
 * viewport lands the dock on top of the keyboard instead, for the omnibar and
 * the chat composer alike.
 *
 * The 120px floor is what separates a keyboard from a URL bar: Safari's chrome
 * costs the visual viewport ~60–90px whenever it is expanded, and reacting to
 * that would resize the shell every time the page is scrolled up.
 *
 * The occlusion is measured against `vv.height * vv.scale`, not `vv.height`:
 * pinch-zoom shrinks the visual viewport by the scale factor for a reason that
 * has nothing to do with anything covering it. Raw heights made a 1.2× pinch
 * read as a 133px keyboard and collapsed the whole column.
 *
 * What Kirby asked of the field and the keyboard (2026-12-21), each pinned by
 * tests/unit/keyboard-frame.test.ts:
 * - The field rises WITH the keyboard, not after it: on focus the frame takes
 *   the last keyboard's height at once and the shell's height moves on the
 *   keyboard's curve (app/globals.css); the visual viewport corrects any guess.
 * - Dismissing the keyboard ends typing, as it does in a native app: iOS's
 *   (and Edge's blue) dismiss key drops the keyboard but leaves the caret in
 *   the field, which kept the tab row folded and made the next tap raise a
 *   keyboard with no focus event to follow. Here the field is blurred.
 * - The window never stays scrolled: iOS scrolls it to bring a focused field
 *   into view and leaves it there, which slid the header off and opened a gap
 *   between the list and the field (Edge). It is put back every time.
 * - A guess that no keyboard follows (a hardware keyboard) is let go.
 * - `keyboard` is true while the frame is (or is about to be) above a
 *   keyboard: the shell marks itself so the bar sits just above the keys
 *   instead of above where Safari's own bar would be.
 */
export interface KeyboardFrame {
  /** The shell's height in px, or null for the full screen. */
  height: number | null;
  /** A keyboard is up, or a focus has just asked for one. */
  keyboard: boolean;
}

/** What separates a keyboard from a browser bar (see above). */
export const KEYBOARD_MIN_PX = 120;
/** How long a focus waits for its keyboard before the guess is let go. */
export const KEYBOARD_WAIT_MS = 900;

const REST: KeyboardFrame = { height: null, keyboard: false };

const isField = (t: EventTarget | null): t is HTMLElement =>
  t instanceof HTMLElement && (t.matches('input, textarea, select') || t.isContentEditable);

export function useKeyboardFrame(): KeyboardFrame {
  const [frame, setFrame] = useState<KeyboardFrame>(REST);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let lastKeyboard = 0;
    let up = false;
    let guessing = false;
    let guessTimer: ReturnType<typeof setTimeout> | null = null;
    const set = (next: KeyboardFrame) =>
      setFrame((cur) => (cur.height === next.height && cur.keyboard === next.keyboard ? cur : next));
    const occluded = () => window.innerHeight - vv.height * vv.scale;
    const pin = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    };
    const stopGuess = () => {
      guessing = false;
      if (guessTimer) clearTimeout(guessTimer);
      guessTimer = null;
    };
    const sync = () => {
      const kb = occluded();
      const wasUp = up;
      up = kb > KEYBOARD_MIN_PX;
      if (up) {
        lastKeyboard = kb;
        stopGuess();
        set({ height: vv.height, keyboard: true });
      } else if (!guessing) {
        set(REST);
      }
      // The keyboard went down by its own dismiss key, with the caret still in
      // a field: end the typing, as a native field does.
      if (wasUp && !up) {
        const el = document.activeElement;
        if (isField(el)) el.blur();
      }
      pin();
    };
    const guess = () => {
      if (up || lastKeyboard === 0) return;
      if (!window.matchMedia('(pointer: coarse)').matches) return;
      guessing = true;
      set({ height: window.innerHeight - lastKeyboard, keyboard: true });
      if (guessTimer) clearTimeout(guessTimer);
      guessTimer = setTimeout(() => {
        // No keyboard came (a hardware keyboard, or a focus the system
        // refused): the frame goes back to the full screen.
        guessTimer = null;
        if (!guessing) return;
        guessing = false;
        sync();
      }, KEYBOARD_WAIT_MS);
    };
    const onFocusIn = (e: FocusEvent) => {
      if (isField(e.target)) guess();
    };
    const onFocusOut = (e: FocusEvent) => {
      if (isField(e.relatedTarget)) return;
      // The keyboard is going down with this blur: the field goes with it.
      // Also a guess no keyboard followed yet: its timer is cancelled here.
      const wasGuessing = guessing;
      stopGuess();
      if (up || wasGuessing) set(REST);
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', pin);
    window.addEventListener('scroll', pin);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      stopGuess();
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', pin);
      window.removeEventListener('scroll', pin);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  return frame;
}
