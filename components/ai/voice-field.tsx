'use client';

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { Heard } from '@/hooks/use-dictation';

/**
 * What the phone's Ask field shows while it listens (Kirby's pick "Bars",
 * 2026-12-31): the words fading in letter by letter, and bars that scroll in
 * from the right with the newest ones lime, as the caret is. The iPhone app's
 * twin is ios/Dsul/App/Shell/VoiceField.swift.
 */

/** Words further back than this are drawn whole: only the newest ones fade in or get corrected. */
const LETTERED_WORDS = 24;
const LETTER_STAGGER_MS = 38;

/**
 * The words so far, over the textarea and measured as it is (`.m-heard` in
 * app/globals.css). Each letter is keyed by its place and itself, so when the
 * recognizer changes its mind only the letters that changed fade in again.
 */
export function HeardWords({ heard }: { heard: Heard }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Past the field's tallest, the newest line is the one in view.
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [heard]);
  const words = heard.text.split(/\s+/).filter(Boolean);
  const from = Math.max(0, words.length - LETTERED_WORDS);
  const gap = heard.base && !/\s$/.test(heard.base) && words.length > 0 ? ' ' : '';
  return (
    <div ref={ref} className="m-heard" aria-hidden data-testid="chat-heard">
      {heard.base}
      {gap}
      {from > 0 && <span className="m-heard-word">{words.slice(0, from).join(' ')} </span>}
      {words.slice(from).map((word, i) => (
        <span key={from + i} className="m-heard-word">
          {i > 0 && ' '}
          {Array.from(word).map((letter, n) => (
            <i key={`${n}${letter}`} style={{ animationDelay: `${n * LETTER_STAGGER_MS}ms` }}>
              {letter}
            </i>
          ))}
        </span>
      ))}
    </div>
  );
}

const PITCH = 6;
const BAR = 3;
/** Seconds per bar: Claude's pace, about 18 a second. */
const RATE = 0.055;
/** Lime for this many bars, then to ink over the next few. */
const LIME_BARS = 7;
const LIME_FADE = 5;
/** A bar under this is quiet, drawn as a dot. */
const QUIET = 0.1;

/**
 * How tall the bar at `t` seconds is, 0 to 1. The phone's browsers can't
 * listen and measure loudness at once (in Safari a second microphone stream
 * can leave the recognizer deaf, WebKit bug 321436), so the wave is made up:
 * it swells as words arrive and rests as dots once they stop.
 */
export function voiceLevel(t: number, sinceHeard: number): number {
  const talking = Math.min(1, Math.max(0, 1 - (sinceHeard - 0.35) / 0.45));
  return 0.04 + talking * (0.36 + 0.2 * Math.sin(t * 9) + 0.14 * Math.sin(t * 15.7 + 1));
}

const reducedMotion = () =>
  (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
  document.querySelector('[data-reduce-motion="true"]') !== null;

/** The bars. When `live` ends they shrink away, then `onRest` says they are gone. */
export function VoiceBars({
  live,
  heardAt,
  onRest,
}: {
  live: boolean;
  heardAt: RefObject<number>;
  onRest: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef(live);
  const onRestRef = useRef(onRest);
  useEffect(() => {
    liveRef.current = live;
    onRestRef.current = onRest;
  }, [live, onRest]);

  // No canvas to shrink (or no motion wanted): gone at once.
  const still = useRef(false);
  useEffect(() => {
    if (!live && still.current) onRestRef.current();
  }, [live]);

  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g) {
      still.current = true;
      return;
    }
    const style = getComputedStyle(canvas);
    const ink = style.getPropertyValue('--foreground').trim() || 'black';
    const lime = style.getPropertyValue('--primary').trim() || ink;
    // Solid mixes, never opacity: the lime does not dim.
    const ramp = Array.from({ length: LIME_FADE + 1 }, (_, i) =>
      i === 0 ? lime : i === LIME_FADE ? ink : `color-mix(in oklab, ${ink} ${(i / LIME_FADE) * 100}%, ${lime})`
    );
    const bars: number[] = [];

    const draw = (part: number, size: number) => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const d = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) {
        canvas.width = Math.round(w * d);
        canvas.height = Math.round(h * d);
      }
      g.setTransform(d, 0, 0, d, 0, 0);
      g.clearRect(0, 0, w, h);
      for (let i = bars.length - 1; i >= 0; i--) {
        const age = bars.length - 1 - i + part;
        const x = w - BAR - age * PITCH;
        if (x < 2) break;
        // In at the right and out at the left by size.
        const edge = Math.min(1, age / 1.6, (x - 2) / 14) * size;
        const bw = BAR * edge;
        const bh = Math.max(bw, (BAR + bars[i] * 21) * edge);
        const step = Math.min(LIME_FADE, Math.max(0, Math.round(age - LIME_BARS)));
        g.fillStyle = ramp[step];
        g.globalAlpha = step === LIME_FADE && bars[i] < QUIET ? 0.6 : 1;
        g.beginPath();
        g.roundRect(x - bw / 2, h / 2 - bh / 2, bw, bh, bw / 2);
        g.fill();
      }
      g.globalAlpha = 1;
    };

    if (reducedMotion()) {
      still.current = true;
      for (let i = 0; i < 90; i++) bars.push(voiceLevel(i * RATE, 0));
      draw(1.6, 1);
      return;
    }

    const t0 = performance.now();
    let last = 0;
    let size = 1;
    let prev = t0;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.max(0, (now - t0) / 1000);
      if (liveRef.current) {
        size = 1;
        // A tab that slept has a long gap to fill; only what fits is drawn.
        if (t - last > 5) last = t - 5;
        while (last + RATE <= t) {
          last += RATE;
          bars.push(voiceLevel(last, (now - heardAt.current) / 1000));
          if (bars.length > 120) bars.shift();
        }
        draw((t - last) / RATE, 1);
      } else {
        size = Math.max(0, size - (now - prev) / 230);
        draw(1, size);
        if (size === 0) {
          onRestRef.current();
          return;
        }
      }
      prev = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [heardAt]);

  return <canvas ref={ref} aria-hidden data-testid="chat-voice-bars" className="h-full w-full" />;
}
