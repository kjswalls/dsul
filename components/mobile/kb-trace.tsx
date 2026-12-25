'use client';

import { useEffect, useState, type RefObject } from 'react';
import { DODGE_KEY } from '@/hooks/use-keyboard-frame';

/**
 * A field trace for the phone keyboard, off unless asked for (Kirby,
 * 2026-12-25: the page drops and glides back as the keyboard opens, in Edge
 * and Safari, and no browser here can open an iPhone keyboard). Opening the
 * app with `?kbtrace=1` turns it on for this browser, `?kbtrace=0` turns it
 * off. While on, every tap into a field records 3s of frames: the window's
 * scroll, the visual viewport, the layout viewport and the shell's box, and
 * shows them in a strip at the top of the screen to be screenshotted.
 * Temporary: it goes once the drop is found.
 */
const KEY = 'dsul.kbtrace';
const SPAN_MS = 3000;

type Row = string;

function readOn(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('kbtrace');
    if (q === '1') localStorage.setItem(KEY, '1');
    if (q === '0') localStorage.removeItem(KEY);
    // The drop fix on trial (hooks/use-keyboard-frame.ts, DODGE_KEY): a
    // preview can't be signed into, so it is tried on live, off for everyone
    // but a browser that asked.
    const d = new URLSearchParams(window.location.search).get('kbdodge');
    if (d === '1') localStorage.setItem(DODGE_KEY, '1');
    if (d === '0') localStorage.removeItem(DODGE_KEY);
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function KbTrace({ groundRef }: { groundRef: RefObject<HTMLElement | null> }) {
  const [on, setOn] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    setOn(readOn());
  }, []);

  useEffect(() => {
    if (!on) return;
    const vv = window.visualViewport;
    let raf = 0;
    let start = 0;
    let events: string[] = [];
    let out: Row[] = [];
    let last = '';
    const r = (n: number) => Math.round(n);
    const sample = (label: string) => {
      const t = r(performance.now() - start);
      const g = groundRef.current;
      const gr = g?.getBoundingClientRect();
      const doc = document.documentElement.getBoundingClientRect();
      const body = [
          `sY${r(window.scrollY)}`,
          `vT${vv ? r(vv.offsetTop) : '-'}`,
          `vH${vv ? r(vv.height) : '-'}`,
          `iH${window.innerHeight}`,
          `gT${gr ? r(gr.top) : '-'}`,
          `gH${gr ? r(gr.height) : '-'}`,
          `dT${r(doc.top)}`,
          `kb${g?.hasAttribute('data-keyboard') ? 1 : 0}`,
          `f${document.activeElement instanceof HTMLElement && document.activeElement.matches('input, textarea') ? 1 : 0}`,
        ].join(' ');
      // Only frames where something moved, so 1.2s fits on one screen.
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
      if (performance.now() - start < SPAN_MS) raf = requestAnimationFrame(tick);
      else {
        setRows(out);
        start = 0;
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || !t.matches('input, textarea')) return;
      cancelAnimationFrame(raf);
      start = performance.now();
      out = [];
      last = '';
      events = ['focus'];
      tick();
    };
    const listeners: Array<[EventTarget, string, () => void]> = [
      [window, 'scroll', note('wS')],
      [window, 'resize', note('wR')],
    ];
    if (vv) listeners.push([vv, 'scroll', note('vS')], [vv, 'resize', note('vR')]);
    listeners.forEach(([t, n, f]) => t.addEventListener(n, f));
    const onFocusOut = note('out');
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusout', onFocusOut);
      cancelAnimationFrame(raf);
      listeners.forEach(([t, n, f]) => t.removeEventListener(n, f));
      document.removeEventListener('focusin', onFocusIn);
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
