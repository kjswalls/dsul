'use client';

import { useEffect, useState, type RefObject } from 'react';

/**
 * A tap trace for the phone keyboard, off unless asked for (Kirby,
 * 2026-12-31: tapping Ask's box while it already has the caret slides the
 * whole page up about 7pt and back, and Today's field does not; no browser
 * here can open an iPhone keyboard). Opening the app with `?kbtrace=1` turns
 * it on for this browser, `?kbtrace=0` turns it off. While on, every touch
 * records 3s of frames: the window's scroll, the visual and layout viewports,
 * the document's height, the shell's top, and where the field with the caret
 * sits, shown in a strip at the top of the screen to be screenshotted.
 * Temporary: it goes once the shake is found, as the first one did (#905).
 */
const KEY = 'dsul.kbtrace';
const SPAN_MS = 3000;
const MAX_ROWS = 44;

function readOn(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('kbtrace');
    if (q === '1') localStorage.setItem(KEY, '1');
    if (q === '0') localStorage.removeItem(KEY);
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function KbTrace({ groundRef }: { groundRef: RefObject<HTMLElement | null> }) {
  const [on, setOn] = useState(false);
  const [rows, setRows] = useState<string[]>([]);

  useEffect(() => {
    setOn(readOn());
  }, []);

  useEffect(() => {
    if (!on) return;
    const vv = window.visualViewport;
    let raf = 0;
    let start = 0;
    let lastKick = 0;
    let events: string[] = [];
    let out: string[] = [];
    let last = '';
    const r = (n: number) => Math.round(n);
    const sample = (label: string) => {
      const t = r(performance.now() - start);
      const g = groundRef.current?.getBoundingClientRect();
      const a = document.activeElement;
      const field = a instanceof HTMLElement && a.matches('input, textarea') ? a : null;
      const fr = field?.getBoundingClientRect();
      const box = field?.closest('[data-m-grow]')?.getBoundingClientRect();
      const body = [
        `sY${r(window.scrollY)}`,
        `vT${vv ? r(vv.offsetTop) : '-'}`,
        `vH${vv ? r(vv.height) : '-'}`,
        `iH${window.innerHeight}`,
        `dS${document.documentElement.scrollHeight}`,
        `gT${g ? r(g.top) : '-'}`,
        // The field with the caret: its tag, top and bottom, and the bottom
        // of the box drawn around it.
        field ? `${field.tagName === 'TEXTAREA' ? 'A' : 'I'}${r(fr!.top)}-${r(fr!.bottom)}` : 'f-',
        `b${box ? r(box.bottom) : '-'}`,
        `kb${groundRef.current?.hasAttribute('data-keyboard') ? 1 : 0}`,
      ].join(' ');
      // Only frames where something moved, so a burst fits on one screen.
      if (body === last && !label) return;
      last = body;
      out.push(`${String(t).padStart(4)} ${body} ${label}`);
    };
    const note = (name: string) => () => {
      if (start) events.push(name);
    };
    const tick = () => {
      const label = events.join(',');
      events = [];
      sample(label);
      if (out.length > MAX_ROWS) out = out.slice(-MAX_ROWS);
      setRows(out.slice());
      if (performance.now() - lastKick < SPAN_MS) raf = requestAnimationFrame(tick);
      else raf = 0;
    };
    // Sampling runs for SPAN_MS after the last touch, focus or blur, and the
    // rows of one burst of taps stay together, so a second tap shows beside
    // the first.
    const kick = (name: string) => {
      const now = performance.now();
      if (!start || now - lastKick > SPAN_MS + 2000) {
        start = now;
        out = [];
        last = '';
      }
      lastKick = now;
      events.push(name);
      if (!raf) tick();
    };
    // Where the touch landed: the field itself (`ts`), or the box around it
    // (`tsBox`), or anything else (`tsX`).
    const onTouchStart = (e: TouchEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && t.matches('input, textarea')) kick('ts');
      else if (t instanceof HTMLElement && t.closest('[data-m-grow]')) kick('tsBox');
      else kick('tsX');
    };
    const onTouchEnd = () => kick('te');
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && t.matches('input, textarea')) kick('focus');
    };
    const onFocusOut = () => kick('out');
    const listeners: Array<[EventTarget, string, () => void]> = [
      [window, 'scroll', note('wS')],
      [window, 'resize', note('wR')],
      [document, 'selectionchange', note('sel')],
      [document, 'mousedown', note('md')],
      [document, 'click', note('ck')],
    ];
    if (vv) listeners.push([vv, 'scroll', note('vS')], [vv, 'resize', note('vR')]);
    listeners.forEach(([t, n, f]) => t.addEventListener(n, f));
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      listeners.forEach(([t, n, f]) => t.removeEventListener(n, f));
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [on, groundRef]);

  if (!on) return null;
  return (
    <pre
      data-testid="kb-trace"
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-[9999] max-h-[60vh] overflow-hidden bg-black/80 p-1 font-mono text-[8px] leading-[10px] text-white"
    >
      {rows.length ? rows.join('\n') : 'kbtrace on: tap a field'}
    </pre>
  );
}
