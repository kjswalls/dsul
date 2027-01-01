import { describe, expect, it } from 'vitest';
import { askTileBand, askTileFace, askTileQuietFace, askTileShades, askTileWeight, atRest, SHADE_STEPS } from '@/lib/ask-tiles';

/**
 * The aurora tiles' movement. The same numbers are pinned on the iPhone
 * (ios/DsulCore/Tests/DsulCoreTests/AskOpenersTests.swift), so the two can't drift.
 */
const band = askTileBand(375, 380, 108);

describe('the tiles on Ask', () => {
  it('rests on the picture the page has always had', () => {
    expect(atRest(band)).toHaveLength(124);
    expect(atRest(band)[0]).toMatchObject({ x: 267.2, y: 47.2, size: 5.7 });
  });

  it('starts from rest, so the movement never begins with a jump', () => {
    for (const tile of band) expect(askTileWeight(tile, 0)).toBeCloseTo(tile.v, 10);
  });

  it('swells gently for ever, and ripples once', () => {
    for (let time = 9; time < 40; time += 0.37) {
      for (const tile of band) {
        const m = askTileWeight(tile, time) / tile.v;
        expect(m).toBeGreaterThan(0.43);
        expect(m).toBeLessThan(1.17);
      }
    }
    const middle = band.reduce((a, b) => (b.dist < a.dist ? b : a));
    expect(askTileWeight(middle, 1.2) / middle.v).toBeGreaterThan(1.17);
  });

  it('moves as the iPhone does', () => {
    expect(band).toHaveLength(135);
    const sum = (time: number) => band.reduce((total, tile) => total + askTileWeight(tile, time), 0);
    expect([0, 1, 2.5, 20].map((time) => Number(sum(time).toFixed(4)))).toEqual([37.8303, 38.5637, 43.278, 32.6805]);
    const half = askTileShades([0.7, 0.9, 0.3], [0.16, 0.62, 0.62], [0.98, 0.98, 0.98], 0.5)[24];
    expect(half.map((c) => Number(c.toFixed(4)))).toEqual([0.6685, 0.8873, 0.7674]);
  });

  it('pales a tile in from nothing', () => {
    expect(askTileFace(0.04)).toBeNull();
    expect(askTileFace(0.041)!.strength).toBeLessThan(0.006);
    expect(askTileFace(1)).toEqual({ size: 16, strength: 1 });
  });

  it('goes quiet under a keyboard: paler, and gone before the cut', () => {
    for (const tile of band) {
      expect(askTileQuietFace(tile, tile.v, 0, 240)).toEqual(askTileFace(tile.v));
      const quiet = askTileQuietFace(tile, tile.v, 1, 240);
      if (tile.cy >= 230) expect(quiet).toBeNull();
      else if (tile.cy <= 140 && tile.v > 0.04) {
        expect(quiet!.size).toBe(askTileFace(tile.v)!.size);
        expect(quiet!.strength).toBeCloseTo(askTileFace(tile.v)!.strength * 0.55, 10);
      }
    }
    const drawn = band.flatMap((tile) => askTileQuietFace(tile, tile.v, 1, 240) ?? []);
    expect([drawn.length, Number(drawn.reduce((n, f) => n + f.strength, 0).toFixed(4))]).toEqual([77, 10.9647]);
  });

  it('runs from the page to the full colour', () => {
    const lime = [0.7, 0.9, 0.3] as const;
    const teal = [0.16, 0.62, 0.62] as const;
    const page = [0.98, 0.98, 0.98] as const;
    const near = askTileShades(lime, teal, page, 0);
    expect(near).toHaveLength(SHADE_STEPS + 1);
    near[0].forEach((c, i) => expect(c).toBeCloseTo(page[i], 3));
    near[SHADE_STEPS].forEach((c, i) => expect(c).toBeCloseTo(lime[i], 3));
    askTileShades(lime, teal, page, 1)[SHADE_STEPS].forEach((c, i) => expect(c).toBeCloseTo(teal[i], 3));
  });
});
