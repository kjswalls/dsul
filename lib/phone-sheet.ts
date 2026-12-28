/**
 * The phone sheet's numbers and decisions (Kirby's picks, 2026-12-25: sheets
 * that look and move like iOS's, floating). Pure, so they are tested without a
 * finger or a frame; hooks/use-phone-sheet.ts drives them.
 *
 * One number says where a sheet is: 0 closed, 1 resting ("mini", a card
 * floating clear of the screen's edges), 2 full (attached to the sides and the
 * bottom). Everything drawn is read off it, so a drag, a fling, a keyboard and
 * a change of contents can all meet halfway without a jump.
 *
 * A sheet whose contents fit rests at their height and has no full height, as
 * an iOS sheet with one detent. A longer one has two, and opens at full
 * (Kirby, 2026-12-27); a pull down takes it to about half. Once a sheet has two
 * heights it keeps them for that opening, so a short page inside a long sheet
 * never resizes it, as an iOS sheet keeps its detent through a push and a pop.
 */

/** The gap round a floating sheet. */
export const SHEET_INSET = 8;
/** The tallest a sheet that fits its contents may be, as a share of the screen. */
export const SHEET_FIT_MAX = 0.8;
/** A longer sheet's lower rest, as a share of the screen. */
export const SHEET_MINI = 0.56;
/** What a full sheet leaves above itself, under the status bar. */
export const SHEET_TOP_GAP = 10;
/** Past the bottom edge, so a closed sheet's shadow is off the screen too. */
const OFF = 12;
/** Top corners at rest and full; bottom ones follow the screen's, less the inset. */
const R_TOP = 34;
const R_FULL = 38;
const R_BOTTOM = 40;

export interface SheetBox {
  /** The screen the sheet is laid out in. */
  height: number;
  /** The status bar's inset. */
  safeTop: number;
  /** What covers the foot of it: a keyboard, or the browser's own floating bar. */
  under: number;
  /** The height the contents would take, uncapped. */
  natural: number;
  /** Always its contents' height, however tall: a card that opens a part of itself and folds it again. */
  hug?: boolean;
}

export interface SheetRests {
  /** The floating card's height. */
  mini: number;
  /** The full sheet's top. */
  full: number;
  canFull: boolean;
}

export function sheetRests({ height, safeTop, under, natural, hug = false }: SheetBox): SheetRests {
  const full = safeTop + SHEET_TOP_GAP;
  const canFull = !hug && natural > height * SHEET_FIT_MAX;
  const want = canFull ? height * SHEET_MINI : natural;
  // Never above full: over a keyboard a card is what is left between them.
  const room = Math.max(0, height - under - SHEET_INSET - full);
  return { mini: Math.min(want, room), full, canFull };
}

export interface SheetTrack {
  /** The top at 0, 1 and 2. A sheet with no full height has a short give there. */
  off: number;
  mini: number;
  full: number;
}

export function sheetTrack(height: number, under: number, miniHeight: number, rests: Pick<SheetRests, 'full' | 'canFull'>): SheetTrack {
  const mini = height - under - SHEET_INSET - miniHeight;
  return { off: height + OFF, mini, full: rests.canFull ? Math.min(rests.full, mini - 40) : mini - 300 };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** The sheet's top at a position, and back. */
export const topAt = (q: number, t: SheetTrack) => (q <= 1 ? lerp(t.off, t.mini, q) : lerp(t.mini, t.full, q - 1));
export const posAt = (top: number, t: SheetTrack) =>
  top >= t.mini ? (t.off - top) / (t.off - t.mini) : 1 + (t.mini - top) / (t.mini - t.full);
/** Px a whole step covers at a position: turns a finger's speed into the spring's. */
export const stepPx = (q: number, t: SheetTrack) => (q <= 1 ? t.off - t.mini : t.mini - t.full);

export interface SheetFrame {
  bottom: number;
  inset: number;
  height: number;
  /** How far down the card is pushed: below its rest it slides, never shrinks. */
  y: number;
  radius: string;
  /** Room kept clear at the foot of a full sheet, which runs under what covers it. */
  pad: number;
  scrim: number;
}

export function sheetFrame(q: number, height: number, under: number, miniHeight: number, t: SheetTrack, canFull: boolean): SheetFrame {
  const p = canFull ? clamp(q - 1, 0, 1) : 0;
  const bottom = lerp(under + SHEET_INSET, 0, p);
  const top = topAt(q, t);
  const foot = lerp(R_BOTTOM, 0, p);
  const head = lerp(R_TOP, R_FULL, p);
  return {
    bottom,
    inset: lerp(SHEET_INSET, 0, p),
    height: q <= 1 ? miniHeight : height - bottom - top,
    y: q < 1 ? top - t.mini : 0,
    radius: `${head}px ${head}px ${foot}px ${foot}px`,
    pad: under * p,
    scrim: clamp(q, 0, 1),
  };
}

/** How small the page behind a full sheet gets, and how much of it shows over the sheet's top. */
const BACK_SCALE = 0.93;
const BACK_PEEK = 8;
const BACK_RADIUS = 30;

/**
 * How far back the page behind stands, 0 to 1. Only a full sheet pushes it: one
 * that is only ever full does so all the way up, one with a lower rest only
 * past that rest, and a floating card leaves the page alone.
 */
export function stepBackAt(q: number, canFull: boolean, fullOnly: boolean): number {
  if (!canFull) return 0;
  return fullOnly ? clamp(q / 2, 0, 1) : clamp(q - 1, 0, 1);
}

export function stepBackFrame(amount: number, sheetTop: number): { y: number; scale: number; radius: number } {
  return { y: Math.max(0, sheetTop - BACK_PEEK) * amount, scale: lerp(1, BACK_SCALE, amount), radius: BACK_RADIUS * amount };
}

/** A pull past the last rest gives a little, and less the further it goes. */
export const rubber = (over: number) => (over * 0.55) / (1 + over / 160);

/** How far a let-go sheet would carry on, in ms of its speed. */
const CARRY_MS = 170;

/**
 * Where a let-go sheet settles: the rest nearest to where its own speed would
 * carry it. `v` is the finger's speed as it lifts, px/ms, down positive. A
 * sheet that is only ever full (`fullOnly`) has no rest between.
 */
export function settleAt(top: number, v: number, height: number, t: SheetTrack, canFull: boolean, fullOnly = false): 0 | 1 | 2 {
  const aim = top + v * CARRY_MS;
  const rests: [0 | 1 | 2, number][] = [[0, height]];
  if (!fullOnly) rests.push([1, t.mini]);
  if (canFull) rests.push([2, t.full]);
  return rests.reduce((best, r) => (Math.abs(r[1] - aim) < Math.abs(best[1] - aim) ? r : best))[0];
}

/** The finger's speed as it lifts: the last 90ms, and none at all once it has paused. */
export function releaseSpeed(samples: readonly { y: number; t: number }[], now: number): number {
  const last = samples[samples.length - 1];
  if (!last || now - last.t > 70) return 0;
  const first = samples.find((s) => now - s.t < 90) ?? last;
  return last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
}

/** A value on a spring. */
export interface Spring {
  x: number;
  v: number;
  to: number;
}

export function stepSpring(s: Spring, dt: number, damping = 1): void {
  const w = 17;
  const n = 4;
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    s.v += (-w * w * (s.x - s.to) - 2 * damping * w * s.v) * h;
    s.x += s.v * h;
  }
}

export const isCalm = (s: Spring, eps: number) => Math.abs(s.x - s.to) < eps && Math.abs(s.v) < eps * 20;
