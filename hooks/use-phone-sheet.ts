'use client';

import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

import { DODGE_PX, KEYBOARD_MIN_PX, KEYBOARD_WAIT_MS } from '@/hooks/use-keyboard-frame';
import { useDragStore } from '@/lib/drag-store';
import { HOLD_MS } from '@/lib/mobile-gestures';
import {
  isCalm,
  posAt,
  releaseSpeed,
  rubber,
  settleAt,
  sheetFrame,
  sheetRests,
  sheetTrack,
  stepBackAt,
  stepPx,
  stepSpring,
  topAt,
  type SheetRests,
  type Spring,
} from '@/lib/phone-sheet';
import { pushPageBack } from '@/lib/phone-step-back';
import { safariBarUnder } from '@/lib/phone-web';
import { isStandaloneHere } from '@/lib/reminders/reach';

/**
 * Moves a phone sheet (components/ui/drawer.tsx) the way iOS moves one: it
 * rises on a spring, follows the finger, keeps the finger's speed when let go,
 * can be caught mid-flight, rises with the keyboard, and, while its contents
 * fit, resizes to them. lib/phone-sheet.ts holds the numbers.
 *
 * Styles are written straight onto the elements, never through React: a drag
 * is sixty writes a second and nothing else on the sheet depends on them.
 *
 * Touch events, not pointer events: once the browser starts a native scroll it
 * cancels the pointer, and a non-passive touchmove is the one way to keep a
 * pull that is the sheet's from also scrolling its list. The sheet takes a
 * pull down when the list is at its top and a push up while it can still grow;
 * at full, the same push goes on to scroll the list. Anything else is the
 * list's, and sideways moves and a held row (a drag) stay theirs.
 */

/** The last keyboard seen, so the next focus can rise with it rather than after it. */
let lastKeyboard = 0;

const reducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-reduce-motion');

const NO_KEYBOARD = /^(checkbox|radio|range|color|file|button|submit|reset|image|hidden)$/;
const raisesKeyboard = (el: Element | null): el is HTMLElement =>
  (el instanceof HTMLTextAreaElement && !el.readOnly) ||
  (el instanceof HTMLInputElement && !el.readOnly && !NO_KEYBOARD.test(el.type)) ||
  (el instanceof HTMLElement && el.isContentEditable);

const scrolls = (el: Element) => {
  const oy = getComputedStyle(el).overflowY;
  return (oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1;
};

interface Drag {
  x: number;
  y: number;
  t0: number;
  target: Element;
  mode: 'undecided' | 'sheet' | 'native';
  /** Finger to sheet top, held through the drag. */
  grab: number;
  far: number;
  scroller: HTMLElement | null;
  /** How far the push has gone past full, scrolling the list instead. */
  over: number;
  samples: { y: number; t: number }[];
}

export function usePhoneSheet({
  sheetRef,
  scrimRef,
  open,
  instant,
  full = false,
  hug = false,
  onClose,
}: {
  sheetRef: RefObject<HTMLElement | null>;
  scrimRef: RefObject<HTMLElement | null>;
  open: boolean;
  /** Take over from a sheet already on screen: no rise. */
  instant: boolean;
  /** Full is its only height: it opens there, and a pull down closes it. */
  full?: boolean;
  /** Follow the contents at any height, never growing to full. */
  hug?: boolean;
  onClose: () => void;
}): { toggleHeight: () => void } {
  const live = useRef({ onClose });
  const engine = useRef<{ setOpen: (open: boolean) => void; toggle: () => void } | null>(null);
  useLayoutEffect(() => {
    live.current = { onClose };
  });

  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    const scrim = scrimRef.current;
    if (!sheet || !scrim) return;
    const vv = window.visualViewport;
    const standalone = isStandaloneHere();

    const q: Spring = { x: 0, v: 0, to: 0 };
    const under: Spring = { x: 0, v: 0, to: 0 };
    const mini: Spring = { x: 0, v: 0, to: 0 };
    let height = 0;
    let rests: SheetRests = { mini: 0, full: 0, canFull: false };
    /** Its contents have outgrown a card this opening: two heights until it closes. */
    let tall = false;
    let isOpen = false;
    let settled = false;
    let raf = 0;
    let last = 0;
    let drag: Drag | null = null;
    let glide = 0;
    let swallowUntil = 0;
    let keyboard = 0;
    let guessTimer = 0;
    let backTimer = 0;
    const startScroll = window.scrollY;

    const track = () => sheetTrack(height, under.x, mini.x, rests);

    const draw = () => {
      const f = sheetFrame(q.x, height, under.x, mini.x, track(), rests.canFull);
      const s = sheet.style;
      s.bottom = `${f.bottom}px`;
      s.left = s.right = `${f.inset}px`;
      s.height = `${f.height}px`;
      s.transform = f.y ? `translate3d(0, ${f.y}px, 0)` : '';
      s.borderRadius = f.radius;
      s.paddingBottom = `${f.pad}px`;
      scrim.style.opacity = `${f.scrim}`;
      pushPageBack(q, reducedMotion() ? 0 : stepBackAt(q.x, rests.canFull, full), rests.full);
    };

    /** The contents' own height. A list that is scrolled is read, never reset. */
    const natural = () => {
      const scrolled: HTMLElement[] = [];
      for (const el of [sheet, ...sheet.querySelectorAll<HTMLElement>('*')]) {
        // A menu floating over the contents (grow-menu.tsx) is no part of their height.
        if (el.scrollTop > 0 && !(el instanceof HTMLTextAreaElement) && scrolls(el) && !el.closest('[data-sheet-float]')) scrolled.push(el);
      }
      if (scrolled.length > 0) {
        const pad = parseFloat(sheet.style.paddingBottom) || 0;
        return scrolled.reduce((h, el) => h + el.scrollHeight - el.clientHeight, sheet.offsetHeight - pad);
      }
      const { height: h, paddingBottom } = sheet.style;
      sheet.style.paddingBottom = '0px';
      // Laid out at nothing first. WebKit remembers how tall the parts were the
      // last time the height was auto, and answers with that after they change.
      sheet.style.height = '0px';
      void sheet.offsetHeight;
      sheet.style.height = 'auto';
      const n = sheet.offsetHeight;
      sheet.style.height = h;
      sheet.style.paddingBottom = paddingBottom;
      return n;
    };

    /** On its way to full the lower rest waits, or the sheet would dip first. */
    const aimMini = () => {
      mini.to = q.to === 2 && settled ? mini.x : rests.mini;
    };

    const measure = (jump = false) => {
      height = scrim.clientHeight;
      const safeTop = parseFloat(getComputedStyle(scrim).paddingTop) || 0;
      rests = sheetRests({ height, safeTop, under: under.to, natural: full || tall ? Infinity : natural(), hug });
      const grew = rests.canFull && !tall;
      tall = rests.canFull;
      // Outgrown while open: up to full from where it stands.
      if (grew && settled && q.to === 1) q.to = 2;
      if (jump) mini.x = rests.mini;
      aimMini();
      sheet.toggleAttribute('data-resizable', rests.canFull && !full);
    };

    const tick = (now: number) => {
      // A frame is stamped when it began, so one that was busy before the move
      // started reads as time gone backwards, and would throw the sheet about.
      const dt = Math.min(0.032, Math.max(0, now - last) / 1000 || 0.016);
      last = now;
      const dragging = drag?.mode === 'sheet';
      if (reducedMotion()) {
        for (const s of dragging ? [under, mini] : [q, under, mini]) {
          s.x = s.to;
          s.v = 0;
        }
      } else {
        if (!dragging) stepSpring(q, dt, q.to === 0 ? 1 : 0.9);
        stepSpring(under, dt);
        stepSpring(mini, dt);
      }
      const calm = (dragging || isCalm(q, 0.0008)) && isCalm(under, 0.3) && isCalm(mini, 0.3);
      if (calm) {
        if (!dragging) q.x = q.to;
        // Full: nothing drawn reads the lower rest, so it can catch up unseen.
        if (q.x === 2) mini.to = rests.mini;
        under.x = under.to;
        mini.x = mini.to;
      }
      draw();
      raf = calm ? 0 : requestAnimationFrame(tick);
    };
    const run = () => {
      aimMini();
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };

    /* ── what covers the foot: a keyboard, or the browser's bar ─────────── */
    // Same rules as the shell's (hooks/use-keyboard-frame.ts): a keyboard is
    // more than a browser bar's worth of screen gone, with a field to type in.
    const typing = () => (sheet.contains(document.activeElement) ? raisesKeyboard(document.activeElement) : false);
    const setUnder = (px: number) => {
      if (Math.abs(under.to - px) < 1) return;
      under.to = px;
      measure();
      if (!settled) under.x = under.to;
      run();
    };
    const readUnder = () => {
      if (!vv) return;
      const seen = vv.height * vv.scale;
      const covered = Math.max(window.innerHeight, height) - seen;
      if (typing() && covered > KEYBOARD_MIN_PX) {
        window.clearTimeout(guessTimer);
        guessTimer = 0;
        // On its way down: go with it, not after it.
        const dropping = keyboard > 0 && covered < keyboard * 0.6;
        keyboard = lastKeyboard = Math.max(covered, dropping ? keyboard : 0);
        return setUnder(dropping ? 0 : covered);
      }
      if (guessTimer) return;
      // Put away by its own key: the typing is over, as in a native field.
      if (keyboard && typing()) (document.activeElement as HTMLElement).blur();
      keyboard = 0;
      setUnder(
        standalone || covered > KEYBOARD_MIN_PX
          ? 0
          : safariBarUnder({
              surfaceBottom: scrim.getBoundingClientRect().bottom,
              viewportTop: vv.offsetTop,
              viewportHeight: vv.height,
              scale: vv.scale,
            })
      );
    };
    // iOS scrolls the window to show a focused field, and leaves it there.
    const pin = () => {
      if (typing() && window.scrollY !== startScroll) window.scrollTo(0, startScroll);
    };
    const onViewport = () => {
      readUnder();
      pin();
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!raisesKeyboard(el) || !window.matchMedia('(pointer: coarse)').matches) return;
      // Off-screen for the one frame WebKit decides whether to scroll to it.
      const before = el.style.transform;
      el.style.transform = `translateY(-${DODGE_PX}px)`;
      requestAnimationFrame(() => {
        el.style.transform = before;
      });
      if (keyboard || !lastKeyboard) return;
      window.clearTimeout(guessTimer);
      guessTimer = window.setTimeout(() => {
        guessTimer = 0;
        readUnder();
      }, KEYBOARD_WAIT_MS);
      setUnder(lastKeyboard);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (raisesKeyboard(e.relatedTarget as Element | null)) return;
      window.clearTimeout(guessTimer);
      guessTimer = 0;
      if (!keyboard && under.to < KEYBOARD_MIN_PX) return;
      keyboard = 0;
      setUnder(0);
    };

    /* ── the drag ───────────────────────────────────────────────────────── */
    const requestClose = () => {
      live.current.onClose();
      // Whoever owns it may say no (unsaved words): then it goes back.
      window.clearTimeout(backTimer);
      backTimer = window.setTimeout(() => {
        if (!isOpen) return;
        q.to = Math.max(1, q.to);
        run();
      }, 80);
    };

    const scrollerOf = (from: Element): HTMLElement | null => {
      for (let el: Element | null = from; el; el = el === sheet ? null : el.parentElement) {
        if (scrolls(el)) return el as HTMLElement;
      }
      return null;
    };

    const onStart = (e: TouchEvent) => {
      cancelAnimationFrame(glide);
      if (drag?.mode === 'sheet') return;
      drag = null;
      if (e.touches.length !== 1 || !isOpen || !(e.target instanceof Element)) return;
      const { clientX: x, clientY: y } = e.touches[0];
      drag = {
        x,
        y,
        t0: performance.now(),
        target: e.target,
        mode: 'undecided',
        grab: 0,
        far: 0,
        scroller: scrollerOf(e.target),
        over: 0,
        samples: [{ y, t: performance.now() }],
      };
    };

    const onMove = (e: TouchEvent) => {
      const d = drag;
      if (!d || d.mode === 'native') return;
      const { clientX: x, clientY: y } = e.touches[0];
      const handle = !!d.target.closest('[data-sheet-handle]');
      if (d.mode === 'undecided') {
        const dx = x - d.x;
        const dy = y - d.y;
        if (!dx && !dy) return;
        const grow = rests.canFull && q.x < 1.98;
        const mine =
          // The browser has already begun scrolling: it can't be taken back.
          e.cancelable &&
          !e.defaultPrevented &&
          Math.abs(dy) > Math.abs(dx) &&
          performance.now() - d.t0 < HOLD_MS &&
          useDragStore.getState().activeId === null &&
          // A field being typed in keeps its own moves (the caret).
          !(raisesKeyboard(d.target) && d.target === document.activeElement) &&
          !d.target.closest('[data-sheet-no-drag]') &&
          (handle || (dy > 0 ? !d.scroller || d.scroller.scrollTop <= 0 : grow || !d.scroller));
        if (!mine) {
          d.mode = 'native';
          return;
        }
        d.mode = 'sheet';
        window.clearTimeout(backTimer);
        d.grab = y - topAt(q.x, track());
        q.v = 0;
        run();
      }
      e.preventDefault();
      const t = track();
      const ceiling = rests.canFull ? t.full : t.mini;
      let top = y - d.grab;
      d.far = Math.max(d.far, Math.abs(y - d.y));
      const past = ceiling - top;
      if (past > 0 && rests.canFull && d.scroller && !handle) {
        // Full: the rest of the same push scrolls the list.
        d.over = past;
        d.scroller.scrollTop = past;
        top = ceiling;
      } else if (past > 0) {
        top = ceiling - rubber(past);
      } else if (d.over && d.scroller) {
        d.over = 0;
        d.scroller.scrollTop = 0;
      }
      q.x = posAt(top, t);
      d.samples.push({ y, t: performance.now() });
      if (d.samples.length > 6) d.samples.shift();
      draw();
    };

    const onEnd = (e: TouchEvent) => {
      const d = drag;
      if (d?.mode === 'sheet' && e.touches.length > 0) return;
      drag = null;
      if (!d || d.mode !== 'sheet') return;
      if (d.far > 6) swallowUntil = performance.now() + 350;
      const v = e.type === 'touchcancel' ? 0 : releaseSpeed(d.samples, performance.now());
      const t = track();
      if (d.over && d.scroller) {
        q.x = q.to = 2;
        // The list carries on at the finger's speed, as a native one does.
        const list = d.scroller;
        let step = reducedMotion() ? 0 : -v * 16;
        const roll = () => {
          if (step < 0.3) return;
          list.scrollTop += step;
          step *= 0.967;
          glide = requestAnimationFrame(roll);
        };
        roll();
        return run();
      }
      const to = settleAt(topAt(q.x, t), v, height, t, rests.canFull, full);
      q.v = Math.max(-14, Math.min(14, (-v * 1000) / stepPx(q.x, t)));
      if (to === 0) requestClose();
      else q.to = to;
      run();
    };

    // A drag that ends over a button is not a tap on it.
    const onClick = (e: MouseEvent) => {
      if (performance.now() >= swallowUntil) return;
      swallowUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    };

    /* ── the contents ───────────────────────────────────────────────────── */
    let remeasure = 0;
    const onContents = () => {
      if (remeasure) return;
      remeasure = requestAnimationFrame(() => {
        remeasure = 0;
        if (!isOpen || drag?.mode === 'sheet') return;
        const before = rests;
        measure();
        if (rests.mini !== before.mini || rests.canFull !== before.canFull) run();
      });
    };
    const onResize = () => {
      measure();
      readUnder();
      run();
    };
    // The sheet's own style is written every frame, so it is not watched.
    const contents = new MutationObserver((records) => {
      if (records.some((r) => r.target !== sheet || r.type !== 'attributes')) onContents();
    });
    contents.observe(sheet, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'data-state', 'rows'] });
    sheet.addEventListener('transitionend', onContents);

    sheet.addEventListener('touchstart', onStart, { passive: true });
    sheet.addEventListener('touchmove', onMove, { passive: false });
    sheet.addEventListener('touchend', onEnd);
    sheet.addEventListener('touchcancel', onEnd);
    sheet.addEventListener('click', onClick, true);
    sheet.addEventListener('focusin', onFocusIn);
    sheet.addEventListener('focusout', onFocusOut);
    vv?.addEventListener('resize', onViewport);
    vv?.addEventListener('scroll', onViewport);
    window.addEventListener('scroll', pin);
    window.addEventListener('resize', onResize);

    engine.current = {
      setOpen: (next) => {
        isOpen = next;
        window.clearTimeout(backTimer);
        if (next) {
          tall = false;
          measure(!settled);
          readUnder();
          q.to = rests.canFull ? 2 : 1;
          if (instant && !settled) q.x = q.to;
          // A field that took focus as the sheet mounted was heard by nobody.
          if (typing() && lastKeyboard && window.matchMedia('(pointer: coarse)').matches) setUnder(lastKeyboard);
          settled = true;
        } else {
          drag = null;
          q.to = 0;
        }
        draw();
        run();
      },
      toggle: () => {
        if (!isOpen || !rests.canFull || full) return;
        q.to = q.to === 2 ? 1 : 2;
        run();
      },
    };

    return () => {
      engine.current = null;
      pushPageBack(q, 0, 0);
      cancelAnimationFrame(raf);
      cancelAnimationFrame(glide);
      cancelAnimationFrame(remeasure);
      window.clearTimeout(guessTimer);
      window.clearTimeout(backTimer);
      contents.disconnect();
      sheet.removeEventListener('transitionend', onContents);
      sheet.removeEventListener('touchstart', onStart);
      sheet.removeEventListener('touchmove', onMove);
      sheet.removeEventListener('touchend', onEnd);
      sheet.removeEventListener('touchcancel', onEnd);
      sheet.removeEventListener('click', onClick, true);
      sheet.removeEventListener('focusin', onFocusIn);
      sheet.removeEventListener('focusout', onFocusOut);
      vv?.removeEventListener('resize', onViewport);
      vv?.removeEventListener('scroll', onViewport);
      window.removeEventListener('scroll', pin);
      window.removeEventListener('resize', onResize);
    };
    // The refs never change identity, and `instant`, `full` and `hug` are latched at the mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    engine.current?.setOpen(open);
  }, [open]);

  return { toggleHeight: useCallback(() => engine.current?.toggle(), []) };
}
