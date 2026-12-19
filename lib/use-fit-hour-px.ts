'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { HOUR_PX } from '@/lib/schedule-constants';
import { portRect, scrollPortOf } from '@/lib/phone-page-scroll';

/**
 * Adaptive hour height for the schedule grids. Shrinks each hour row so the
 * whole day's grid fits the ScrollArea viewport, but never grows past HOUR_PX —
 * so a day that already fits renders pixel-identical to before, and only a day
 * that would otherwise scroll gets compressed (down to MIN_HOUR_PX, below which
 * it scrolls rather than becoming illegible).
 *
 * The math is one-directional: available height depends only on the chrome
 * ABOVE the grid (Anytime strip + paddings), which never depends on hourPx, so
 * there's no measure -> resize -> measure loop. Attach `anchorRef` to the top of
 * the hour-rows region; the hook walks up to the Radix viewport to measure.
 *
 * `freeze` holds the current hourPx (skips re-measuring) — used while a block is
 * being drag-resized so widening the visible range doesn't rescale the grid
 * mid-gesture (which would make the dragged edge drift off the cursor).
 */

const MIN_HOUR_PX = 40;
const BOTTOM_RESERVE = 24; // breathing room kept below the grid

export function useFitHourPx(rowCount: number, freeze = false) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [hourPx, setHourPx] = useState(HOUR_PX);
  const freezeRef = useRef(freeze);
  // Latest-ref sync for `freeze`. It lives in a ref (not a `measure` dep) so a
  // freeze toggle doesn't tear down and re-create the ResizeObserver mid-drag.
  // Assigning during render trips react-hooks/refs, so it syncs in a LAYOUT
  // effect declared ABOVE the measure effect: React runs effects in declaration
  // order within a commit, and ResizeObserver callbacks are always async, so
  // the ref is guaranteed current before any measure() call can read it. The
  // useRef seed keeps the first render correct.
  useLayoutEffect(() => {
    freezeRef.current = freeze;
  }, [freeze]);

  const measure = useCallback(() => {
    const anchor = anchorRef.current;
    if (freezeRef.current || !anchor || rowCount <= 0) return;
    // The ScrollArea's viewport, or the document when the phone page scrolls
    // (lib/phone-page-scroll.ts): either way, what shows is the port's box.
    const port = scrollPortOf(anchor);
    if (!port) return;
    const box = portRect(port);
    if (!box.height) return;
    // Anchor top relative to the scroll CONTENT (scroll-independent), so the
    // measurement holds even if the grid is currently scrolled.
    const anchorTop = anchor.getBoundingClientRect().top - box.top + port.scrollTop;
    const available = box.height - anchorTop - BOTTOM_RESERVE;
    const next = Math.max(MIN_HOUR_PX, Math.min(HOUR_PX, Math.floor(available / rowCount)));
    setHourPx((prev) => (prev === next ? prev : next));
  }, [rowCount]);

  useEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const viewport = anchor.closest('[data-slot="scroll-area-viewport"]') as HTMLElement | null;
    if (!viewport) return;
    measure();
    // Observe the viewport (window/pane resize) and its content wrapper (Anytime
    // strip growing/shrinking pushes the anchor without changing viewport size).
    const ro = new ResizeObserver(() => measure());
    ro.observe(viewport);
    if (viewport.firstElementChild) ro.observe(viewport.firstElementChild);
    // When the phone page scrolls, the viewport grows with its content and
    // only the window's own size says how much shows.
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  return { hourPx, anchorRef };
}

/**
 * Measured width of the events layer, for the overlap pass.
 *
 * The pass emits PERCENTAGE bands — deliberately, so it needs no measurement to
 * position anything — but a floor expressed in pixels (MIN_CHANNEL_PX) cannot be
 * enforced against a percentage without knowing what the percentages are of. So
 * day measures its field once and on resize, and the pass turns that into "as
 * many channels as actually fit".
 *
 * Measured in a LAYOUT effect so the first paint already has the real width;
 * seeding from state would flash a full set of columns before capping them.
 *
 * There is no measure → resize → measure loop here: the events layer is
 * absolutely positioned against the grid, so its width depends on the viewport
 * and never on what this hook reports.
 */
export function useFieldWidth(freeze = false) {
  const fieldRef = useRef<HTMLDivElement>(null);
  /** What the observer sees. Never frozen — the element really is this wide. */
  const [measured, setMeasured] = useState<number | null>(null);
  /** What callers see. Stops tracking `measured` while a gesture is in flight. */
  const [fieldWidth, setFieldWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setMeasured((prev) => (prev === w ? prev : w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /**
   * The freeze, held here rather than inside the observer.
   *
   * A ref written during render is the obvious way to do this and is exactly
   * what React forbids; gating the observer on a dep would tear it down and
   * re-attach it, which fires an immediate measurement — the one thing the
   * freeze exists to prevent. Holding the EXPOSED value instead leaves the
   * observer untouched and costs one render when a gesture ends.
   *
   * `fieldWidth === null` overrides the freeze: with no width at all the lane
   * planner cannot divide, so a component mounting mid-gesture would otherwise
   * be locked into focus mode until the gesture ended.
   */
  useEffect(() => {
    if (!freeze || fieldWidth === null) setFieldWidth(measured);
  }, [freeze, measured, fieldWidth]);

  return { fieldWidth, fieldRef };
}

/**
 * Keeps the grid visually anchored when `gridStartHour` changes while `active`
 * (a resize is in progress). Expanding the window to the full day at resize-start
 * adds rows above the content, which would shove every block — and the edge under
 * the cursor — downward. Counter-scrolling by the exact shift (added-hours ×
 * hourPx) before paint keeps the block where it was; the newly-added earlier rows
 * sit just above the fold, revealed by auto-scroll only when you drag up to them.
 */
export function useResizeScrollCompensation(
  gridStartHour: number,
  hourPx: number,
  active: boolean,
  anchorRef: RefObject<HTMLDivElement | null>
) {
  const prevStartRef = useRef(gridStartHour);
  useLayoutEffect(() => {
    const prevStart = prevStartRef.current;
    prevStartRef.current = gridStartHour;
    if (!active || prevStart === gridStartHour) return;
    const port = scrollPortOf(anchorRef.current);
    if (port) port.scrollTop += (prevStart - gridStartHour) * hourPx;
  }, [gridStartHour, hourPx, active, anchorRef]);
}
