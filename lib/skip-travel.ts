import { useDragStore } from '@/lib/drag-store';
import { usePlannerStore } from '@/lib/planner-store';
import { EASE_SETTLE } from '@/lib/settle-plan';
import { SETTLING_ATTR } from '@/lib/settle';
import { prefersReducedMotion } from '@/lib/zen-transition';

/**
 * skip-travel.ts — the walk a skipped item takes to the day's Skipped line.
 *
 * A skip takes a loose row out of its section and puts it on the shelf at the
 * foot of the day (components/planner/skipped-shelf.tsx) as a small chip. Done
 * in one frame, the row blinks out, the list jumps up a row and a chip pops in
 * somewhere below. Instead, one FLIP over the canvas:
 *
 *  - The TRAVELLER (the chip of the item just skipped) starts where the row's
 *    title was, at the row's type size, and glides down to its place on the
 *    shelf while it shrinks to chip size and comes up to full ink. The title
 *    reads as being set down on the shelf rather than swapped for a chip.
 *  - Everything else on the canvas that the change moved (the rows under the
 *    gap, the shelf itself, chips beside the new one) glides from where it
 *    was on the settle curve, a beat after the chip lifts out, so the gap
 *    closes behind it.
 *  - An unskip parts the rows below for the returning row, which types in
 *    where it lands (the settle conductor's appear: a 4px rise and a clip
 *    uncovering left to right). It does not fly up from the shelf: a row has
 *    no ground of its own, and crossing the day it overprinted every title in
 *    its way and slid under the cards between.
 *  - A Skipped line that is new fades its label and hairline in under the
 *    arriving chip, so the shelf does not appear before what lands on it.
 *
 * VIEW-LEVEL, like the completed-sinks hold: a skip reaches the store from the
 * row, the right-click menu, ⌘K, the item panel, recipes and mods, so this
 * watches what changed in the store rather than any one surface. FIRST is read
 * inside the planner set() (React has not committed; the DOM still shows the
 * old day), LAST in the next frame, after the commit and before its paint.
 *
 * Transform and clip-path on rows, opacity only on the chip and the shelf's
 * label (neither carries lime): the accent is never faded (CLAUDE.md). Nothing
 * outlives the run (no `forwards` fill). Reduced motion, a drag, the nav slide,
 * a preview landing and a settle run all veto it, and the change lands at once.
 */

/** The list's glide: every box the change moved, on the settle curve. */
export const SKIP_TRAVEL_MS = 480;
/**
 * The chip's walk to the shelf: longer, and on a curve that eases out of the
 * row as well as into the shelf. The settle curve covers three quarters of a
 * move in its first quarter, which suits a row arriving next door; across the
 * day it read as the chip popping to the shelf rather than being carried.
 */
export const SKIP_WALK_MS = 620;
const WALK_EASE = 'cubic-bezier(0.3, 0, 0.15, 1)';
/**
 * On a skip the list waits this long before it closes the gap, so the chip has
 * lifted out of the row's place before the next row slides into it; at once,
 * the rising row ran through the chip's first frames.
 */
const CLOSE_DELAY_MS = 90;
/** An unskipped row waits this long for its gap to open, then types in. */
const HOME_DELAY_MS = 120;
const HOME_RISE_PX = 4;
/** At most this many items travel; past it (a bulk skip) the rest just glide with the list. */
const MAX_TRAVELLERS = 6;
/** At most this many boxes are measured or moved. */
const MAX_BOXES = 400;
/** Measured this far beyond the viewport, so a row arriving from just off screen still glides. */
const VIEWPORT_SLACK = 200;
/** A chip starts at most this much larger than it rests (a row title over an 11px chip). */
const MAX_SCALE = 1.6;
/** The chip's starting ink; it comes up to full over the first part of the walk. */
const CHIP_FROM_OPACITY = 0.5;
/** Under a pixel is rounding, not motion. */
const PX = 1;
const BLEED = '-8px';
const KEYED = '[data-settle-key], [data-skip-shelf]';

type PlannerState = ReturnType<typeof usePlannerStore.getState>;

export interface SkipChange {
  id: string;
  dateStr: string;
  skipped: boolean;
}

interface Box {
  el: HTMLElement;
  rect: DOMRect;
  /** The title's rect and type size, for a traveller. */
  title: DOMRect | null;
  fontPx: number;
  variant: string | null;
}

interface Captured {
  root: Element;
  changes: SkipChange[];
  boxes: Map<string, Box>;
  lines: Set<string>;
}

let hosts = 0;
let unsubscribe: (() => void) | null = null;
let pending: Captured | null = null;
let raf: number | null = null;
let live: Animation[] = [];
let restores: (() => void)[] = [];

/**
 * Which items changed skip on which dates between two item lists. Pure; a
 * skippedDates array that is the same reference (or an item that is) is
 * skipped without a look.
 */
export function skipChanges(
  prev: readonly { id: string; skippedDates?: string[] }[],
  next: readonly { id: string; skippedDates?: string[] }[],
): SkipChange[] {
  if (prev === next) return [];
  const before = new Map<string, readonly string[] | undefined>();
  for (const item of prev) before.set(item.id, item.skippedDates);
  const out: SkipChange[] = [];
  for (const item of next) {
    if (!before.has(item.id)) continue;
    const was = before.get(item.id);
    const now = item.skippedDates;
    if (was === now) continue;
    const a = new Set(was ?? []);
    const b = new Set(now ?? []);
    for (const d of b) if (!a.has(d)) out.push({ id: item.id, dateStr: d, skipped: true });
    for (const d of a) if (!b.has(d)) out.push({ id: item.id, dateStr: d, skipped: false });
  }
  return out;
}

/** Mounted with the planner (SettleHost); the subscription lives from the first host to the last. */
export function registerSkipTravel(): () => void {
  hosts += 1;
  if (hosts === 1) unsubscribe = usePlannerStore.subscribe?.(onPlannerChange) ?? null;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    hosts = Math.max(0, hosts - 1);
    if (hosts > 0) return;
    unsubscribe?.();
    unsubscribe = null;
    pending = null;
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    stopLive();
  };
}

function motionAllowed(): boolean {
  return (
    typeof document !== 'undefined' &&
    !prefersReducedMotion() &&
    document.visibilityState === 'visible' &&
    typeof HTMLElement.prototype.animate === 'function' &&
    !document.documentElement.hasAttribute(SETTLING_ATTR) &&
    !useDragStore.getState?.()?.activeId &&
    (usePlannerStore.getState?.()?.navDirection ?? null) === null
  );
}

/** Runs INSIDE every planner set(), so nothing may escape it. */
function onPlannerChange(s: PlannerState, prev: PlannerState): void {
  try {
    if (s.items === prev.items || s.isPreview || prev.isPreview) return;
    const changes = skipChanges(prev.items, s.items).slice(0, MAX_TRAVELLERS);
    if (changes.length === 0 || !motionAllowed()) return;
    const root = document.querySelector('[data-settle-scope="canvas"]');
    if (!root) return;
    // A second change inside the same frame folds into the first capture:
    // its FIRST is still what is on screen.
    if (pending && pending.root === root) {
      pending.changes.push(...changes);
    } else {
      pending = { root, changes, ...measure(root) };
    }
    if (raf === null) raf = requestAnimationFrame(() => play(0));
  } catch (err) {
    pending = null;
    console.warn('[skip-travel] capture skipped', err);
  }
}

const keyOf = (el: Element) => el.getAttribute('data-settle-key') ?? `shelf:${el.getAttribute('data-skip-shelf')}`;

/** Every keyed box on screen (drawn, so a box mid-glide is read where it is seen), and the shelf lines that exist. */
function measure(root: Element): { boxes: Map<string, Box>; lines: Set<string> } {
  const boxes = new Map<string, Box>();
  const dupes = new Set<string>();
  const top = -VIEWPORT_SLACK;
  const bottom = window.innerHeight + VIEWPORT_SLACK;
  const els = root.querySelectorAll<HTMLElement>(KEYED);
  for (let i = 0; i < els.length && boxes.size < MAX_BOXES; i++) {
    const el = els[i];
    const key = keyOf(el);
    if (boxes.has(key)) {
      // The same item drawn twice (a project block's task and its bucket): nobody can tell which went where.
      dupes.add(key);
      continue;
    }
    // On the phone a row sits in SwipeRow's overflow-hidden strip, which would clip it mid-glide.
    const box = (el.closest('[data-sink-row]') as HTMLElement | null) ?? el;
    const rect = box.getBoundingClientRect();
    if (rect.height === 0 || rect.bottom < top || rect.top > bottom) continue;
    const title = el.querySelector('[data-row-title]');
    boxes.set(key, {
      el: box,
      rect,
      title: title ? title.getBoundingClientRect() : null,
      fontPx: title ? parseFloat(getComputedStyle(title).fontSize) || 0 : 0,
      variant: el.getAttribute('data-row-variant'),
    });
  }
  for (const key of dupes) boxes.delete(key);
  const lines = new Set<string>();
  root.querySelectorAll('[data-shelf-line]').forEach((el) => lines.add(el.getAttribute('data-shelf-line') ?? ''));
  return { boxes, lines };
}

function stopLive(): void {
  for (const a of live) {
    try {
      a.cancel();
    } catch {
      /* already gone */
    }
  }
  live = [];
  for (const r of restores) r();
  restores = [];
}

/** The frame after the change: React has committed and nothing has painted yet. */
function play(attempt: number): void {
  raf = null;
  const first = pending;
  if (!first) return;
  try {
    // A commit not on the DOM yet (a deferred render) has painted nothing new
    // either, so waiting a frame is safe. Past a few, let it land as is.
    if (!committed(first)) {
      if (attempt < 3) {
        raf = requestAnimationFrame(() => play(attempt + 1));
        return;
      }
      pending = null;
      return;
    }
    pending = null;
    if (!first.root.isConnected || !motionAllowed()) return;
    // The last run's boxes rest at their layout before LAST is read; FIRST was read where they were drawn.
    stopLive();
    const last = measure(first.root);
    animate(first, last);
  } catch (err) {
    pending = null;
    stopLive();
    console.warn('[skip-travel] skipped', err);
  }
}

function committed(first: Captured): boolean {
  for (const c of first.changes) {
    const key = `${c.dateStr}|${c.id}`;
    const was = first.boxes.get(key);
    const now = first.root.querySelector(`[data-settle-key="${CSS.escape(key)}"]`);
    if (!was) {
      if (now) return true;
      continue;
    }
    if (!was.el.isConnected || now?.getAttribute('data-row-variant') !== was.variant) return true;
  }
  // Nothing of the changed items was on screen before or after: nothing to wait for.
  return first.changes.every((c) => !first.boxes.has(`${c.dateStr}|${c.id}`));
}

interface Move {
  box: Box;
  dx: number;
  dy: number;
}

function animate(first: Captured, last: { boxes: Map<string, Box>; lines: Set<string> }): void {
  const travellers = new Map<string, SkipChange>();
  for (const c of first.changes) travellers.set(`${c.dateStr}|${c.id}`, c);

  // Every box's absolute shift, then each net of the nearest moving box it sits in.
  const moves = new Map<HTMLElement, Move>();
  const trips: { change: SkipChange; from: Box | undefined; to: Box }[] = [];
  for (const [key, to] of last.boxes) {
    const from = first.boxes.get(key);
    const change = travellers.get(key);
    if (change) {
      trips.push({ change, from, to });
      continue;
    }
    if (!from) continue;
    const dx = from.rect.left - to.rect.left;
    const dy = from.rect.top - to.rect.top;
    if (Math.abs(dx) < PX && Math.abs(dy) < PX) continue;
    moves.set(to.el, { box: to, dx, dy });
  }
  const carriedBy = (el: HTMLElement): { dx: number; dy: number } => {
    for (let p = el.parentElement; p && p !== first.root; p = p.parentElement) {
      const m = moves.get(p);
      if (m) return { dx: m.dx, dy: m.dy };
    }
    return { dx: 0, dy: 0 };
  };

  const walks = trips.some((t) => t.change.skipped && t.from);
  const timing: KeyframeAnimationOptions = {
    duration: SKIP_TRAVEL_MS,
    easing: EASE_SETTLE,
    delay: walks ? CLOSE_DELAY_MS : 0,
    fill: 'backwards',
  };
  for (const { box, dx, dy } of moves.values()) {
    const c = carriedBy(box.el);
    const x = dx - c.dx;
    const y = dy - c.dy;
    if (Math.abs(x) < PX && Math.abs(y) < PX) continue;
    live.push(box.el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], timing));
  }

  for (const { change, from, to } of trips) {
    if (!change.skipped) travelHome(to);
    else if (from) travelToShelf(from, to, carriedBy(to.el));
    // Skipped from somewhere its row was not on screen (the item panel, scrolled away): it just comes up on the shelf.
    else live.push(to.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SKIP_TRAVEL_MS * 0.6, easing: EASE_SETTLE }));
  }

  // A Skipped line that is new: its label and hairline come in under the chip, never ahead of it.
  first.root.querySelectorAll<HTMLElement>('[data-shelf-line]').forEach((line) => {
    if (first.lines.has(line.getAttribute('data-shelf-line') ?? '')) return;
    const label = line.querySelector<HTMLElement>('[data-shelf-label]');
    if (label) {
      live.push(
        label.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: SKIP_TRAVEL_MS * 0.6,
          delay: SKIP_TRAVEL_MS * 0.35,
          easing: EASE_SETTLE,
          fill: 'backwards',
        }),
      );
    }
    const shelf = line.closest<HTMLElement>('[data-skip-shelf]');
    if (shelf && !first.boxes.has(keyOf(shelf))) {
      const color = getComputedStyle(shelf).borderTopColor;
      live.push(
        shelf.animate([{ borderTopColor: 'transparent' }, { borderTopColor: color }], {
          duration: SKIP_TRAVEL_MS * 0.6,
          delay: SKIP_TRAVEL_MS * 0.35,
          easing: EASE_SETTLE,
          fill: 'backwards',
        }),
      );
    }
  });
}

/** Row → chip: the chip starts on the row's title, at its size, and is set down on the shelf. */
function travelToShelf(from: Box, to: Box, carried: { dx: number; dy: number }): void {
  const fromTitle = from.title ?? from.rect;
  const toTitle = to.title ?? to.rect;
  const scale = from.fontPx > 0 && to.fontPx > 0 ? Math.min(MAX_SCALE, Math.max(1, from.fontPx / to.fontPx)) : 1;
  // Scale about the chip's title start, on its midline, so that point is what travels.
  const ox = toTitle.left - to.rect.left;
  const oy = to.rect.height / 2;
  const dx = fromTitle.left - toTitle.left - carried.dx;
  const dy = fromTitle.top + fromTitle.height / 2 - (to.rect.top + oy) - carried.dy;
  const el = to.el;
  const prev = { origin: el.style.transformOrigin, position: el.style.position, z: el.style.zIndex };
  el.style.transformOrigin = `${ox}px ${oy}px`;
  // Above whatever it crosses on the way down (a schedule block is positioned).
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.style.zIndex = '30';
  const restore = () => {
    el.style.transformOrigin = prev.origin;
    el.style.position = prev.position;
    el.style.zIndex = prev.z;
  };
  const move = el.animate(
    [{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: 'none' }],
    { duration: SKIP_WALK_MS, easing: WALK_EASE },
  );
  const ink = el.animate([{ opacity: CHIP_FROM_OPACITY }, { opacity: 1 }], {
    duration: SKIP_WALK_MS * 0.6,
    easing: EASE_SETTLE,
  });
  live.push(move, ink);
  restores.push(restore);
  move.finished.then(
    () => {
      const at = restores.indexOf(restore);
      if (at >= 0) restores.splice(at, 1);
      restore();
    },
    () => {
      /* cancelled: stopLive restores it */
    },
  );
}

/** Chip → row: the row waits for its gap, then types in where it lands. */
function travelHome(to: Box): void {
  live.push(
    to.el.animate(
      [
        { transform: `translateY(${HOME_RISE_PX}px)`, clipPath: `inset(${BLEED} 100% ${BLEED} ${BLEED})` },
        { transform: 'none', clipPath: `inset(${BLEED})` },
      ],
      { duration: SKIP_TRAVEL_MS, delay: HOME_DELAY_MS, easing: EASE_SETTLE, fill: 'backwards' },
    ),
  );
}
