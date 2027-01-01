import { useDragStore } from '@/lib/drag-store';
import { usePlannerStore } from '@/lib/planner-store';
import { EASE_SETTLE } from '@/lib/settle-plan';
import { SETTLING_ATTR } from '@/lib/settle';
import { prefersReducedMotion } from '@/lib/zen-transition';

/**
 * skip-travel.ts — how a skipped item leaves the list for the day's Skipped line.
 *
 * Kirby's pick B, "fade, then a soft landing" (2026-12-15; it replaced #797's
 * fall, which carried the title down to the shelf and read as cheesy). Nothing
 * travels: the item leaves here and is there.
 *
 *  1. The row FADES OUT where it was, with a soft 2px blur. React has already
 *     taken it out, so what fades is a GHOST: a copy cloned inside the planner
 *     set(), before the commit, laid over the row's old place. Any lime in it
 *     (a completion tick, the AI dot) is hidden in the copy rather than faded,
 *     so the accent is never dimmed (CLAUDE.md). A row covered by something
 *     (the item panel's overlay) gets no ghost: it just goes.
 *  2. The list CLOSES THE GAP a beat later: every box the change moved glides
 *     from where it was, on the settle curve, by transform only.
 *  3. The chip FADES UP on the Skipped line (blur to sharp), then takes one
 *     gentle WASH: its ground lifts a shade and settles, so the eye can find
 *     where it went (`data-shelf-wash`, rule in app/globals.css). A Skipped line
 *     that is new fades its label and hairline in with it.
 *  On the phone, where the shelf folds to "2 skipped · 1 paused ›", the skipped
 *  count fades up in step 3 and the folded line takes the wash.
 *
 *  An unskip parts the rows below for the returning row, which types in where
 *  it lands (the settle conductor's appear: a 4px rise and a clip uncovering
 *  left to right).
 *
 * VIEW-LEVEL, like the completed-sinks hold: a skip reaches the store from the
 * row, the right-click menu, ⌘K, the item panel, recipes and mods, so this
 * watches what changed in the store rather than any one surface. FIRST is read
 * inside the planner set() (React has not committed; the DOM still shows the
 * old day), LAST in the next frame, after the commit and before its paint.
 *
 * Rows move by transform and clip-path; opacity only on the ghost (lime
 * hidden), the chip, the shelf's label and the folded count, none of which
 * carries lime. Nothing outlives the run (no `forwards` fill on a live box).
 * Reduced motion, a drag, the nav slide, a preview landing and a settle run all
 * veto it, and the change lands at once.
 */

/** The list's glide: every box the change moved, on the settle curve. */
export const SKIP_TRAVEL_MS = 420;
/** The row's fade out. */
const OUT_MS = 160;
/**
 * The list waits until the row has fully faded before the gap closes over it.
 * Started any sooner, the row below rose through the still-fading text and the
 * two titles overprinted for a moment (Kirby, 2026-12-16).
 */
const CLOSE_DELAY_MS = OUT_MS;
/** The chip (or the folded count) fades up this long after the skip, as the gap finishes closing. */
const IN_DELAY_MS = 340;
const IN_MS = 280;
const BLUR = 'blur(2px)';
/** An unskipped row waits this long for its gap to open, then types in. */
const HOME_DELAY_MS = 120;
const HOME_RISE_PX = 4;
/** At most this many items fade; past it (a bulk skip) the rest just leave with the list's glide. */
const MAX_TRAVELLERS = 6;
/** At most this many boxes are measured or moved. */
const MAX_BOXES = 400;
/** Measured this far beyond the viewport, so a row arriving from just off screen still glides. */
const VIEWPORT_SLACK = 200;
/** Under a pixel is rounding, not motion. */
const PX = 1;
const BLEED = '-8px';
const KEYED = '[data-settle-key], [data-skip-shelf]';
/** The wash's attribute; app/globals.css runs it, and it comes off at animationend. */
export const SHELF_WASH_ATTR = 'data-shelf-wash';

type PlannerState = ReturnType<typeof usePlannerStore.getState>;

export interface SkipChange {
  id: string;
  dateStr: string;
  /** It left the day's rows: skipped, or moved to another day. False: it came to them. */
  skipped: boolean;
  /** A move, not a skip: its chip is on the Moved line. */
  moved?: true;
}

interface Box {
  el: HTMLElement;
  rect: DOMRect;
  variant: string | null;
}

/** A skipped row's copy, cloned before React takes the row out, to fade where it was. */
interface Ghost {
  key: string;
  node: HTMLElement;
  rect: DOMRect;
}

interface Captured {
  root: Element;
  changes: SkipChange[];
  boxes: Map<string, Box>;
  lines: Set<string>;
  ghosts: Ghost[];
  /** The folded phone line's text, so a count that changed can fade up. */
  summary: string | null;
}

let hosts = 0;
let unsubscribe: (() => void) | null = null;
let pending: Captured | null = null;
let raf: number | null = null;
let live: Animation[] = [];
let restores: (() => void)[] = [];

interface Turns {
  id: string;
  skippedDates?: string[];
  movedDates?: Record<string, string>;
}

/** A changed move: the day it left and the days it came off and went to. */
function moveChanges(id: string, was: Record<string, string> = {}, now: Record<string, string> = {}): SkipChange[] {
  const out: SkipChange[] = [];
  for (const from of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (was[from] === now[from]) continue;
    out.push(was[from] === undefined ? { id, dateStr: from, skipped: true, moved: true } : { id, dateStr: was[from], skipped: true, moved: true });
    out.push({ id, dateStr: now[from] ?? from, skipped: false, moved: true });
  }
  return out;
}

/**
 * Which items changed skip, or moved, on which dates between two item lists. Pure; a
 * skippedDates array that is the same reference (or an item that is) is
 * skipped without a look.
 */
export function skipChanges(
  prev: readonly Turns[],
  next: readonly Turns[],
): SkipChange[] {
  if (prev === next) return [];
  const before = new Map<string, Turns>();
  for (const item of prev) before.set(item.id, item);
  const out: SkipChange[] = [];
  for (const item of next) {
    const old = before.get(item.id);
    if (!old || old === item) continue;
    if (old.movedDates !== item.movedDates) out.push(...moveChanges(item.id, old.movedDates, item.movedDates));
    const was = old.skippedDates;
    const now = item.skippedDates;
    if (was === now) continue;
    const a = new Set(was ?? []);
    const b = new Set(now ?? []);
    for (const d of b) if (!a.has(d)) out.push({ id: item.id, dateStr: d, skipped: true });
    for (const d of a) if (!b.has(d)) out.push({ id: item.id, dateStr: d, skipped: false });
  }
  return out;
}

/**
 * Is this computed colour the lime accent (or close to it)? A green-yellow hue
 * at high chroma, in any theme. Pure, so the ghost's lime test is unit tested.
 */
export function isLimeColor(color: string): boolean {
  const alphaOf = (v: string | undefined) => (v === undefined ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
  // Browsers report a colour as authored: the theme's tokens are oklch, mixes come back as oklab.
  const lch = color.match(/oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?/);
  if (lch) return alphaOf(lch[4]) >= 0.3 && Number(lch[2]) >= 0.1 && Number(lch[3]) >= 105 && Number(lch[3]) <= 140;
  const lab = color.match(/oklab\(\s*([\d.]+%?)\s+(-?[\d.]+)\s+(-?[\d.]+)(?:\s*\/\s*([\d.]+%?))?/);
  if (lab) {
    const [x, y] = [Number(lab[2]), Number(lab[3])];
    const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    return alphaOf(lab[4]) >= 0.3 && Math.hypot(x, y) >= 0.1 && hue >= 105 && hue <= 140;
  }
  const srgb = color.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?/);
  const rgb = color.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?/);
  const m = srgb ?? rgb;
  if (!m) return false;
  if (alphaOf(m[4]) < 0.3) return false;
  const k = srgb ? 255 : 1;
  const [r, g, b] = [Number(m[1]) * k, Number(m[2]) * k, Number(m[3]) * k];
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma < 90 || max !== g) return false;
  // Hue in degrees, green-dominant branch: 60 is yellow, 120 is green.
  const hue = 60 * ((b - r) / chroma + 2);
  return hue >= 65 && hue <= 110;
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
      pending.ghosts.push(...ghostsOf(pending.boxes, changes));
    } else {
      const m = measure(root);
      pending = { root, changes, ...m, ghosts: ghostsOf(m.boxes, changes) };
    }
    if (raf === null) raf = requestAnimationFrame(() => play(0));
  } catch (err) {
    pending = null;
    console.warn('[skip-travel] capture skipped', err);
  }
}

/** A chip at the day's foot, not a row. */
const onShelf = (box: Box) => box.variant === 'skipped' || box.variant === 'moved';
const keyOf = (el: Element) => el.getAttribute('data-settle-key') ?? `shelf:${el.getAttribute('data-skip-shelf')}`;
const summaryOf = (root: Element) => root.querySelector('[data-shelf-summary]')?.textContent ?? null;

/** Every keyed box on screen (drawn, so a box mid-glide is read where it is seen), and the shelf lines that exist. */
function measure(root: Element): { boxes: Map<string, Box>; lines: Set<string>; summary: string | null } {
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
    boxes.set(key, { el: box, rect, variant: el.getAttribute('data-row-variant') });
  }
  for (const key of dupes) boxes.delete(key);
  const lines = new Set<string>();
  root.querySelectorAll('[data-shelf-line]').forEach((el) => lines.add(el.getAttribute('data-shelf-line') ?? ''));
  return { boxes, lines, summary: summaryOf(root) };
}

/**
 * A copy of each row being skipped, taken while it is still drawn. Only a row
 * the eye can see: one covered at its middle (an overlay, a sticky header) or
 * out of the viewport leaves no ghost (a menu closing with the skip does not count). Its lime is hidden in the copy.
 */
function ghostsOf(boxes: Map<string, Box>, changes: SkipChange[]): Ghost[] {
  const out: Ghost[] = [];
  let accent: Set<string> | null = null;
  for (const c of changes) {
    if (!c.skipped) continue;
    const key = `${c.dateStr}|${c.id}`;
    const box = boxes.get(key);
    if (!box || onShelf(box)) continue;
    const { rect } = box;
    if (rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
    // A menu that skipped it (the right-click menu, the row's ⋯) closes with the skip, so it does not cover the
    // row; while it is open Radix makes the page inert (pointer-events: none), which the hit test cannot see past.
    if (!menuOpen()) {
      const hit = document.elementFromPoint(rect.left + Math.min(rect.width / 2, 40), rect.top + rect.height / 2);
      if (!hit || !box.el.contains(hit)) continue;
    }
    const node = box.el.cloneNode(true) as HTMLElement;
    const src = [box.el, ...box.el.querySelectorAll<HTMLElement>('*')];
    const dst = [node, ...node.querySelectorAll<HTMLElement>('*')];
    accent ??= accentColors();
    const isAccent = (c: string) => accent!.has(c) || isLimeColor(c);
    for (let i = 0; i < src.length && i < dst.length; i++) {
      const cs = getComputedStyle(src[i]);
      if (isAccent(cs.backgroundColor) || isAccent(cs.color) || isAccent(cs.borderTopColor)) {
        dst[i].style.visibility = 'hidden';
      }
    }
    // The row's own type and ink, which it inherits from the canvas.
    const own = getComputedStyle(box.el);
    node.removeAttribute('data-testid');
    node.removeAttribute('data-settle-key');
    node.removeAttribute('id');
    node.setAttribute('aria-hidden', 'true');
    node.setAttribute('data-skip-ghost', '');
    Object.assign(node.style, {
      position: 'fixed',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      margin: '0',
      pointerEvents: 'none',
      zIndex: '5',
      color: own.color,
      font: own.font,
    });
    out.push({ key, node, rect });
  }
  return out;
}

const menuOpen = () =>
  getComputedStyle(document.body).pointerEvents === 'none' || !!document.querySelector('[role="menu"][data-state="open"]');

/**
 * The accent as this theme draws it: a theme re-points the lime tokens (Tint
 * makes them blue), so the hue test alone would miss it there.
 */
function accentColors(): Set<string> {
  const probe = document.createElement('span');
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const out = new Set<string>();
  for (const token of ['--lime-solid', '--lime-ink']) {
    probe.style.color = `var(${token})`;
    out.add(getComputedStyle(probe).color);
  }
  probe.remove();
  return out;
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
  if (summaryOf(first.root) !== first.summary) return true;
  // Nothing of the changed items was on screen before or after: nothing to wait for.
  return first.changes.every((c) => !first.boxes.has(`${c.dateStr}|${c.id}`));
}

const fadeUp = (el: Element, delay = IN_DELAY_MS): Animation =>
  el.animate(
    [
      { opacity: 0, filter: BLUR },
      { opacity: 1, filter: 'blur(0px)' },
    ],
    { duration: IN_MS, delay, easing: EASE_SETTLE, fill: 'backwards' },
  );

/** One gentle wash on a chip or the folded line, after it has faded up. */
function wash(el: HTMLElement): void {
  el.removeAttribute(SHELF_WASH_ATTR);
  // A fresh attribute restarts the CSS animation.
  void el.offsetWidth;
  el.setAttribute(SHELF_WASH_ATTR, '');
  const done = () => {
    el.removeEventListener('animationend', onEnd);
    clearTimeout(timer);
    el.removeAttribute(SHELF_WASH_ATTR);
  };
  const onEnd = (e: AnimationEvent) => {
    if (e.target === el) done();
  };
  el.addEventListener('animationend', onEnd);
  const timer = setTimeout(done, 2000);
  restores.push(done);
}

interface Move {
  box: Box;
  dx: number;
  dy: number;
}

function animate(first: Captured, last: { boxes: Map<string, Box>; lines: Set<string>; summary: string | null }): void {
  const travellers = new Map<string, SkipChange>();
  for (const c of first.changes) travellers.set(`${c.dateStr}|${c.id}`, c);

  // 1. The ghosts fade where their rows were, for a row that really left.
  let fading = false;
  for (const g of first.ghosts) {
    const now = last.boxes.get(g.key);
    if (now && !onShelf(now) && now.el.isConnected) continue;
    document.body.appendChild(g.node);
    const out = g.node.animate(
      [
        { opacity: 1, filter: 'blur(0px)' },
        { opacity: 0, filter: BLUR },
      ],
      { duration: OUT_MS, easing: 'ease-out', fill: 'forwards' },
    );
    const remove = () => g.node.remove();
    live.push(out);
    restores.push(remove);
    out.finished.then(remove, remove);
    fading = true;
  }

  // 2. Every box's absolute shift, then each net of the nearest moving box it sits in.
  const moves = new Map<HTMLElement, Move>();
  const arrivals: { change: SkipChange; to: Box }[] = [];
  for (const [key, to] of last.boxes) {
    const from = first.boxes.get(key);
    const change = travellers.get(key);
    if (change) {
      arrivals.push({ change, to });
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
  const timing: KeyframeAnimationOptions = {
    duration: SKIP_TRAVEL_MS,
    easing: EASE_SETTLE,
    delay: fading ? CLOSE_DELAY_MS : 0,
    fill: 'backwards',
  };
  for (const { box, dx, dy } of moves.values()) {
    const c = carriedBy(box.el);
    const x = dx - c.dx;
    const y = dy - c.dy;
    if (Math.abs(x) < PX && Math.abs(y) < PX) continue;
    live.push(box.el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], timing));
  }

  // 3. What arrives: a chip fades up and takes its wash; an unskipped row types in.
  for (const { change, to } of arrivals) {
    if (!change.skipped) {
      live.push(
        to.el.animate(
          [
            { transform: `translateY(${HOME_RISE_PX}px)`, clipPath: `inset(${BLEED} 100% ${BLEED} ${BLEED})` },
            { transform: 'none', clipPath: `inset(${BLEED})` },
          ],
          { duration: SKIP_TRAVEL_MS, delay: HOME_DELAY_MS, easing: EASE_SETTLE, fill: 'backwards' },
        ),
      );
      continue;
    }
    live.push(fadeUp(to.el, fading ? IN_DELAY_MS : 0));
    if (to.el.matches('[data-shelf-chip]')) wash(to.el);
  }

  // The folded phone line: the skipped count fades up and the line takes the wash.
  if (last.summary !== null && last.summary !== first.summary && first.changes.some((c) => c.skipped)) {
    const count = first.root.querySelector<HTMLElement>(
      `[data-shelf-count="${first.changes.some((c) => c.skipped && c.moved) ? 'moved' : 'skipped'}"]`,
    );
    const line = first.root.querySelector<HTMLElement>('[data-shelf-plate]');
    if (count) live.push(fadeUp(count));
    if (line) wash(line);
  }

  // A Skipped line that is new: its label and hairline come in with the chip.
  first.root.querySelectorAll<HTMLElement>('[data-shelf-line]').forEach((line) => {
    if (first.lines.has(line.getAttribute('data-shelf-line') ?? '')) return;
    const label = line.querySelector<HTMLElement>('[data-shelf-label]');
    if (label) live.push(fadeUp(label));
  });
  first.root.querySelectorAll<HTMLElement>('[data-skip-shelf]').forEach((shelf) => {
    if (first.boxes.has(keyOf(shelf))) return;
    const color = getComputedStyle(shelf).borderTopColor;
    live.push(
      shelf.animate([{ borderTopColor: 'transparent' }, { borderTopColor: color }], {
        duration: IN_MS,
        delay: IN_DELAY_MS,
        easing: EASE_SETTLE,
        fill: 'backwards',
      }),
    );
  });
}
