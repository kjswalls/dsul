/**
 * The aurora tiles on Ask's blank page (components/ai/ask/ask-blank.tsx): where
 * they sit, how they move, and their colours. Pure, and ported to the iPhone
 * (ios/DsulCore/Sources/DsulCore/AskTiles.swift): change one, change both.
 *
 * The movement is Kirby's pick, 2027-01-01: a slow swell drifting up the band
 * all the time, and one ripple, the relay field's own pulse, when Ask opens.
 */

/** The tiles' grid, px. */
const PITCH = 20;
/** The faintest tile drawn at rest; the swell lifts fainter ones into sight. */
const REST_FLOOR = 0.05;
const MOVING_FLOOR = 0.025;

export type AskTile = {
  /** At rest: the corner, the side, and how much of its colour is in it. */
  x: number;
  y: number;
  size: number;
  strength: number;
  /** From the accent (0) to its aurora partner (1). One value per column. */
  t: number;
  col: number;
  /** What moves it: its centre, its weight in the band, its own jitter, how far up the band and how far from the middle it is. */
  cx: number;
  cy: number;
  v: number;
  grain: number;
  along: number;
  dist: number;
};

const tenth = (n: number) => Math.round(n * 10) / 10;

/**
 * A diagonal band, low left to high right as in the app icon, `rx` thick:
 * tiles shrink and pale toward its edges, with a fixed jitter so it reads as
 * grain, not a gradient. Fixed numbers, so the server and the browser agree.
 */
export function askTileBand(width: number, height: number, rx: number): AskTile[] {
  const tiles: AskTile[] = [];
  for (let row = 0; row * PITCH < height; row++) {
    for (let col = 0; col * PITCH < width; col++) {
      const cx = col * PITCH + PITCH / 2;
      const cy = row * PITCH + PITCH / 2;
      const dx = cx - width / 2;
      const dy = cy - height / 2;
      const across = Math.abs(dx * 0.72 + dy) / rx;
      const along = (dx - dy * 0.72) / (width * 0.56);
      const grain = Math.abs(Math.sin(col * 12.9898 + row * 78.233) * 43758.5453) % 1;
      const v = Math.max(0, 1 - across) * Math.max(0, 1 - Math.abs(along) ** 2.4) * (0.45 + 0.55 * grain);
      if (v < MOVING_FLOOR) continue;
      const size = tenth(5 + 11 * v);
      tiles.push({
        x: tenth(cx - size / 2),
        y: tenth(cy - size / 2),
        size,
        strength: Math.min(1, v * 1.15),
        t: Math.min(1, Math.max(0, (cx / width - 0.24) / 0.52)),
        col,
        cx,
        cy,
        v,
        grain,
        along,
        dist: Math.hypot(dx, dy) / 260,
      });
    }
  }
  return tiles;
}

/** The tiles drawn at rest. */
export const atRest = (tiles: readonly AskTile[]) => tiles.filter((tile) => tile.v >= REST_FLOOR);

/** Seconds for one swell to pass, and for one ripple's pulse. */
export const WAVE_PERIOD = 9;
export const RIPPLE_PERIOD = 7.2;
/** Seconds the swell takes to come up from the tiles at rest. */
const EASE_IN = 1.2;

/** The ripple on one tile: a quick rise, a slower fall, then nothing. */
function pulse(r: number): number {
  if (r <= 0 || r >= 0.5) return 0;
  if (r < 0.14) {
    const u = r / 0.14;
    return u * u * (3 - 2 * u);
  }
  return (1 - (r - 0.14) / 0.36) ** 2;
}

/**
 * A tile's weight `time` seconds after Ask opened, which is when the ripple
 * starts. At 0 it is the tile at rest, so the movement never begins with a jump.
 */
export function askTileWeight(tile: AskTile, time: number): number {
  const swell = Math.sin(2 * Math.PI * (time / WAVE_PERIOD - tile.along * 0.55 - tile.grain * 0.06));
  const ease = Math.min(1, Math.max(0, time / EASE_IN));
  const ripple = pulse(time / RIPPLE_PERIOD - tile.dist * 0.3 - tile.grain * 0.02);
  return Math.min(1, tile.v * (1 + ease * (0.36 * swell - 0.2) + 0.55 * ripple));
}

/** A weight as what is drawn: the side, and how much colour. Null under the floor; it pales in over it, never pops. */
export function askTileFace(weight: number): { size: number; strength: number } | null {
  const over = weight - 0.04;
  if (over <= 0) return null;
  return { size: 5 + 11 * weight, strength: Math.min(1, weight * 1.15) * Math.min(1, over / 0.01) };
}

/** How much of their colour the tiles keep while the phone's keyboard is up (Kirby's "Soft", 2027-01-01). */
export const QUIET_STRENGTH = 0.55;
/** Over how much height above the page's cut edge they thin out, px. */
const QUIET_FALL = 100;

/**
 * A tile as drawn while someone types under it: paler, and thinned to nothing
 * before `edge`, where the keyboard cuts the page off, so no row is sliced.
 * `quiet` runs from 0 (the page at rest) to 1.
 */
export function askTileQuietFace(tile: AskTile, weight: number, quiet: number, edge: number) {
  const u = Math.min(1, Math.max(0, (tile.cy - (edge - QUIET_FALL)) / (QUIET_FALL - 10)));
  const face = askTileFace(weight * (1 - quiet * u * u * (3 - 2 * u)));
  return face && { size: face.size, strength: face.strength * (1 - quiet * (1 - QUIET_STRENGTH)) };
}

/** sRGB, each 0 to 1. */
export type Rgb = readonly [number, number, number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => {
  const v = Math.min(1, Math.max(0, c));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
};

function toOklab(rgb: Rgb): [number, number, number] {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab(L: number, a: number, b: number): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Steps from the page (0) to a tile's full colour (1). */
export const SHADE_STEPS = 48;

/**
 * Every shade of the tiles at `t`, page first: the accent to its partner the
 * short way round in oklch, then into the page in oklab, as the still tiles'
 * `color-mix` does. Solid colours, so a lime is never see-through (CLAUDE.md).
 */
export function askTileShades(near: Rgb, far: Rgb, ground: Rgb, t: number): Rgb[] {
  const [L1, a1, b1] = toOklab(near);
  const [L2, a2, b2] = toOklab(far);
  const h1 = Math.atan2(b1, a1);
  let turn = Math.atan2(b2, a2) - h1;
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn < -Math.PI) turn += 2 * Math.PI;
  const chroma = lerp(Math.hypot(a1, b1), Math.hypot(a2, b2), t);
  const hue = h1 + turn * t;
  const full = [lerp(L1, L2, t), chroma * Math.cos(hue), chroma * Math.sin(hue)];
  const page = toOklab(ground);
  return Array.from({ length: SHADE_STEPS + 1 }, (_, i) => {
    const k = i / SHADE_STEPS;
    return fromOklab(lerp(page[0], full[0], k), lerp(page[1], full[1], k), lerp(page[2], full[2], k));
  });
}
