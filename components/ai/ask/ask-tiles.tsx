'use client';

import { useEffect, useRef } from 'react';
import {
  askTileFace,
  askTileShades,
  askTileWeight,
  atRest,
  SHADE_STEPS,
  type AskTile,
  type Rgb,
} from '@/lib/ask-tiles';
import { usePlannerStore } from '@/lib/planner-store';

export type AskTileField = { width: number; height: number; top: number; greetingAt: number; tiles: AskTile[] };

/** The swell is slow, so thirty frames a second reads the same as sixty. */
const FRAME_MS = 1000 / 30;

/** What on <html> can change the colours (components/primitives/relay-field.tsx reads the same). */
const THEME_ATTRIBUTES = ['class', 'style', 'data-theme', 'data-look-light', 'data-look-dark', 'data-user-themes-rev'];

/** The look's two ends and the page, as the browser would paint them. */
function readColours(el: Element, ctx: CanvasRenderingContext2D): { near: Rgb; far: Rgb; ground: Rgb } {
  const cs = getComputedStyle(el);
  const read = (...names: string[]): Rgb => {
    const value = names.map((name) => cs.getPropertyValue(name).trim()).find(Boolean) ?? '#000';
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return [r / 255, g / 255, b / 255];
  };
  return {
    near: read('--ask-icon-accent'),
    far: read('--ask-icon-pair'),
    ground: read('--ask-tiles-ground', '--background'),
  };
}

/**
 * The aurora tiles: a slow swell up the band, and one ripple each time they
 * come on screen, which is when Ask opens (lib/ask-tiles.ts has the movement).
 *
 * The SVG is the picture at rest. It is all there is under reduced motion and
 * dsul's own animations switch; otherwise a canvas takes its place, starting
 * from that same picture. The canvas stops while it is off screen or the tab
 * is hidden.
 *
 * Each tile is a solid mix of its colour with the page (`--ask-tiles-ground`),
 * never a lime at half opacity (CLAUDE.md, the lime accent). The two ends are
 * the look's own accent and its aurora partner (globals.css `--ask-icon-*`).
 */
export function AskTiles({ field }: { field: AskTileField }) {
  const still = !usePlannerStore((s) => s.animationsEnabled);
  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const svg = svgRef.current;
    const canvas = canvasRef.current;
    if (!root || !svg || !canvas || still) return;
    if (typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!ctx || !probe) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = field.width * dpr;
    canvas.height = field.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let shades: string[][] = [];
    const mix = () => {
      const { near, far, ground } = readColours(root, probe);
      shades = [];
      for (const tile of field.tiles) {
        shades[tile.col] ??= askTileShades(near, far, ground, tile.t).map(
          (rgb) => `rgb(${rgb.map((c) => Math.round(c * 255)).join(' ')})`
        );
      }
    };

    let frame = 0;
    let onScreen = false;
    let opened = 0;
    let painted = 0;

    const paint = (now: number) => {
      const time = Math.max(0, (now - opened) / 1000);
      ctx.clearRect(0, 0, field.width, field.height);
      for (const tile of field.tiles) {
        const face = askTileFace(askTileWeight(tile, time));
        if (!face) continue;
        ctx.fillStyle = shades[tile.col][Math.round(face.strength * SHADE_STEPS)];
        ctx.beginPath();
        ctx.roundRect(tile.cx - face.size / 2, tile.cy - face.size / 2, face.size, face.size, face.size * 0.26);
        ctx.fill();
      }
    };
    const loop = (now: number) => {
      // A few ms of slack, so a 60Hz screen lands on every second frame.
      if (now - painted >= FRAME_MS - 4) {
        painted = now;
        paint(now);
        svg.style.visibility = 'hidden';
        canvas.style.visibility = 'visible';
      }
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      if (!frame && onScreen && !document.hidden) frame = requestAnimationFrame(loop);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };

    const seen = new IntersectionObserver((entries) => {
      const now = entries[entries.length - 1].isIntersecting;
      if (now === onScreen) return;
      onScreen = now;
      if (!now) return stop();
      // Ask opened: its colours now, and the ripple from the middle.
      mix();
      opened = performance.now();
      start();
    });
    seen.observe(root);

    const onVisibility = () => (document.hidden ? stop() : start());
    document.addEventListener('visibilitychange', onVisibility);

    // Read after the frame paints, and once for a burst of writes.
    let themeTimer: ReturnType<typeof setTimeout> | undefined;
    const theme = new MutationObserver(() => {
      clearTimeout(themeTimer);
      themeTimer = setTimeout(() => onScreen && mix(), 30);
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: THEME_ATTRIBUTES });

    return () => {
      stop();
      seen.disconnect();
      theme.disconnect();
      clearTimeout(themeTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      svg.style.visibility = '';
      canvas.style.visibility = 'hidden';
    };
  }, [field, still]);

  return (
    <div
      ref={rootRef}
      data-ask-tiles=""
      aria-hidden
      className="pointer-events-none absolute left-1/2 -translate-x-1/2"
      style={{ top: field.top, width: field.width, height: field.height }}
    >
      <svg
        ref={svgRef}
        width={field.width}
        height={field.height}
        viewBox={`0 0 ${field.width} ${field.height}`}
        className="absolute inset-0 max-w-none"
      >
        {atRest(field.tiles).map((tile) => (
          <rect
            key={`${tile.x}:${tile.y}`}
            x={tile.x}
            y={tile.y}
            width={tile.size}
            height={tile.size}
            rx={Math.round(tile.size * 2.6) / 10}
            style={{
              fill: `color-mix(in oklab, color-mix(in oklch, var(--ask-icon-accent), var(--ask-icon-pair) ${Math.round(tile.t * 100)}%) ${Math.round(tile.strength * 100)}%, var(--ask-tiles-ground, var(--background)))`,
            }}
          />
        ))}
      </svg>
      <canvas ref={canvasRef} className="absolute inset-0 size-full max-w-none" style={{ visibility: 'hidden' }} />
    </div>
  );
}
