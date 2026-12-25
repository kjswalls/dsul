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
 * - The field is never left under the keyboard (Kirby, 2026-12-22, Edge:
 *   "sometimes the input is hidden when you focus it"). Two things missed a
 *   keyboard that was really up. The occlusion was measured against
 *   `innerHeight` alone, and a browser that shrinks the layout viewport with
 *   the keyboard (Edge's bar folding to its address strip) makes that a near
 *   zero; it is now measured against the tallest resting viewport too
 *   (`restHeight`). And a keyboard whose viewport resize came late, or not at
 *   all, after the guess was let go left the full-screen frame standing; a
 *   focused field now asks again a few times while the keyboard settles, and
 *   on the window's resize as well.
 * - The page never drops as the keyboard opens (Kirby, 2026-12-25, Edge and
 *   Safari: the whole view fell ~70pt and glided back). The trace (#900)
 *   showed the page itself never moved (scrollY, the viewport's offset and
 *   the shell's top all 0 in every frame) but the window scrolled and was
 *   pinned back as the keyboard rose: WebKit scrolls a field at the foot of
 *   the screen into view as it focuses, before the frame has moved it above
 *   the keyboard, and animates that scroll in its own layer. So a field is
 *   lifted off-screen for the one frame WebKit decides in (`dodge`, the trick
 *   react-aria's usePreventScroll uses): nothing to reveal, no scroll. A tap
 *   must be dodged before the focus event, so the tap's own focus is
 *   cancelled at touchend and the field is focused here instead.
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
/** When a focused field asks the viewport again while its keyboard settles. */
export const KEYBOARD_RECHECK_MS = [150, 400, 900, 1600] as const;
/** Less than this share of the keyboard left: it is on its way down. */
export const KEYBOARD_DROP_RATIO = 0.6;
/** How long a field that lost the caret is marked as settling (app/globals.css). */
export const FIELD_SETTLE_MS = 400;

const REST: KeyboardFrame = { height: null, keyboard: false };

const isField = (t: EventTarget | null): t is HTMLElement =>
  t instanceof HTMLElement && (t.matches('input, textarea, select') || t.isContentEditable);

/** A field whose focus raises the soft keyboard (a select or a checkbox does not). */
const NO_KEYBOARD_INPUTS = new Set(['checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'image', 'hidden']);
const opensKeyboard = (t: EventTarget | null): t is HTMLElement =>
  t instanceof HTMLElement &&
  (t instanceof HTMLTextAreaElement ||
    (t instanceof HTMLInputElement && !NO_KEYBOARD_INPUTS.has(t.type)) ||
    t.isContentEditable) &&
  !(t as HTMLInputElement).readOnly;

/** How far a field is lifted for the frame WebKit decides whether to scroll it into view. */
export const DODGE_PX = 2000;
/**
 * The dodge is on trial: on only in a browser opened once with `?kbdodge=1`
 * (components/mobile/kb-trace.tsx writes it), since a preview can't be
 * signed into. Goes, with the switch, once Kirby has tried it.
 */
export const DODGE_KEY = 'dsul.kbdodge';
/**
 * '1': a tap is taken over at touchend and the field focused here (the full
 * trick). '2': only the focus event lifts the field, and the tap focuses it
 * natively: Kirby, 2026-12-25, saw '1' sometimes focus the field with no
 * keyboard on a second tap (the trace: focus, the frame's guess, no viewport
 * change), which a native focus never does.
 */
const dodgeMode = (): '1' | '2' | null => {
  try {
    const v = window.localStorage.getItem(DODGE_KEY);
    return v === '1' || v === '2' ? v : null;
  } catch {
    return null;
  }
};

export function useKeyboardFrame(): KeyboardFrame {
  const [frame, setFrame] = useState<KeyboardFrame>(REST);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let lastKeyboard = 0;
    let up = false;
    let guessing = false;
    let guessTimer: ReturnType<typeof setTimeout> | null = null;
    let rechecks: ReturnType<typeof setTimeout>[] = [];
    let dropping = false;
    // The tallest the visual viewport has been with no keyboard and no field
    // focused, at this width: the screen as the page can have it. Reset when
    // the width changes (a rotation).
    let restWidth = window.innerWidth;
    let restHeight = window.innerHeight;
    const noteRest = () => {
      if (window.innerWidth !== restWidth) {
        restWidth = window.innerWidth;
        restHeight = 0;
      }
      if (up || isField(document.activeElement)) return;
      restHeight = Math.max(restHeight, window.innerHeight, vv.height * vv.scale);
    };
    const set = (next: KeyboardFrame) =>
      setFrame((cur) => (cur.height === next.height && cur.keyboard === next.keyboard ? cur : next));
    // Against the resting height only while a field has the caret: a keyboard
    // needs one, and at rest a browser bar unfolding (Edge's, after a scroll
    // elsewhere folded it) could cost more than the floor.
    const occluded = () => {
      const base = isField(document.activeElement)
        ? Math.max(window.innerHeight, restHeight)
        : window.innerHeight;
      return base - vv.height * vv.scale;
    };
    const pin = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    };
    const stopGuess = () => {
      guessing = false;
      if (guessTimer) clearTimeout(guessTimer);
      guessTimer = null;
    };
    const sync = () => {
      noteRest();
      const kb = occluded();
      const wasUp = up;
      // A keyboard on its way down: the viewport has given back most of it,
      // even if what is left still clears the floor. Settle now, on the same
      // curve as the keys, rather than after they have gone and the strip
      // they uncovered has sat empty (Kirby, 2026-12-24: the dismiss looked
      // jerky). Held until the keyboard is all the way down, so the frames
      // still in flight never raise the frame again.
      if (wasUp && kb < lastKeyboard * KEYBOARD_DROP_RATIO) dropping = true;
      if (kb <= KEYBOARD_MIN_PX) dropping = false;
      // A keyboard needs a field with the caret. With none, whatever the
      // viewport still reports is a keyboard on its way out (or a stale
      // reading), never a frame to hold: Kirby, 2026-12-25, saw the field
      // left lifted mid-screen at keyboard height with no keyboard and no
      // caret.
      up = kb > KEYBOARD_MIN_PX && !dropping && isField(document.activeElement);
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
    const clearRechecks = () => {
      rechecks.forEach(clearTimeout);
      rechecks = [];
    };
    // See "The page never drops" above. Only in the phone shell, only on touch.
    const coarse = () => window.matchMedia('(pointer: coarse)').matches;
    const inShell = (el: HTMLElement) => !!el.closest('.mobile-ground');
    const dodging = new WeakSet<HTMLElement>();
    const dodge = (el: HTMLElement) => {
      if (dodging.has(el)) return;
      dodging.add(el);
      const before = el.style.transform;
      el.style.transform = `translateY(-${DODGE_PX}px)`;
      requestAnimationFrame(() => {
        el.style.transform = before;
        dodging.delete(el);
      });
    };
    const onTouchEnd = (e: TouchEvent) => {
      const el = e.target;
      if (!opensKeyboard(el) || el === document.activeElement || !inShell(el) || dodgeMode() !== '1') return;
      // A tap that ended a drag or a long press is not a focus.
      if (e.cancelable === false) return;
      e.preventDefault();
      dodge(el);
      el.focus({ preventScroll: true });
    };
    const onFocusIn = (e: FocusEvent) => {
      if (!isField(e.target)) return;
      // A focus that did not come from a tap (the keyboard's next key, a key
      // that hands the caret back): lifting it in the focus event is enough.
      if (opensKeyboard(e.target) && inShell(e.target) && coarse() && dodgeMode() !== null) dodge(e.target);
      dropping = false;
      guess();
      // The viewport's own resize can come late or not at all: ask again
      // while the keyboard settles, for as long as a field has the caret.
      clearRechecks();
      rechecks = KEYBOARD_RECHECK_MS.map((ms) =>
        setTimeout(() => {
          if (isField(document.activeElement)) sync();
        }, ms)
      );
    };
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const onFocusOut = (e: FocusEvent) => {
      if (isField(e.relatedTarget)) return;
      // The growing field (data-m-grow) folds back from two rows to one: its
      // words cannot slide between the rows, so they are hidden for the move
      // and fade back in once it settles (app/globals.css). Marked only on
      // the way down, so a field drawn for the first time never fades.
      const grow = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-m-grow]') : null;
      if (grow) {
        grow.setAttribute('data-m-settle', '');
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
          settleTimer = null;
          grow.removeAttribute('data-m-settle');
        }, FIELD_SETTLE_MS);
      }
      // The keyboard is going down with this blur: the field goes with it.
      // Also a guess no keyboard followed yet: its timer is cancelled here.
      const wasGuessing = guessing;
      stopGuess();
      clearRechecks();
      if (up || wasGuessing) set(REST);
    };
    sync();
    vv.addEventListener('resize', sync);
    window.addEventListener('resize', sync);
    vv.addEventListener('scroll', pin);
    window.addEventListener('scroll', pin);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
    return () => {
      stopGuess();
      clearRechecks();
      if (settleTimer) clearTimeout(settleTimer);
      vv.removeEventListener('resize', sync);
      window.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', pin);
      window.removeEventListener('scroll', pin);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('touchend', onTouchEnd, { capture: true });
    };
  }, []);

  return frame;
}
