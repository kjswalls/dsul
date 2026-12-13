import { describe, it, expect } from 'vitest';
import {
  DEAD_SIDE_PX,
  DRAG_START_PX,
  HOLD_MS,
  PEEK_MS,
  commitPx,
  createDwell,
  firstMoveIntent,
  holdPhase,
  pickPx,
  swipeState,
  type SwipeSides,
} from '@/lib/mobile-gestures';

const ALL: SwipeSides = { right: 'braindump', left: 'tomorrow', pick: true };
const W = 370;

describe('firstMoveIntent', () => {
  it('reads a quick sideways move as a swipe and a vertical one as a scroll', () => {
    expect(firstMoveIntent(14, 3, 40)).toBe('swipe');
    expect(firstMoveIntent(-14, 3, 40)).toBe('swipe');
    expect(firstMoveIntent(3, 14, 40)).toBe('scroll');
  });
  it('waits inside the slop', () => {
    expect(firstMoveIntent(6, 2, 40)).toBe('pending');
  });
  it('hands a finger that held still to the drag or the peek, never the swipe', () => {
    expect(firstMoveIntent(1, 1, HOLD_MS)).toBe('hold');
    expect(firstMoveIntent(20, 0, HOLD_MS + 10)).toBe('hold');
  });
});

describe('holdPhase', () => {
  it('frees a press that moved before the hold (a scroll or a swipe)', () => {
    expect(holdPhase(100, 6, false)).toBe('free');
    expect(holdPhase(100, 4, false)).toBe('pending');
  });
  it('arms at the hold, drags on a move after it, peeks when still', () => {
    expect(holdPhase(HOLD_MS, 0, true)).toBe('held');
    expect(holdPhase(HOLD_MS + 50, DRAG_START_PX, true)).toBe('drag');
    expect(holdPhase(PEEK_MS, 2, true)).toBe('peek');
  });
  it('keeps a held press that moved a drag past the peek time', () => {
    expect(holdPhase(PEEK_MS + 100, 20, true)).toBe('drag');
  });
});

describe('swipeState', () => {
  it('shows the word grey until the commit point, then ink', () => {
    const c = commitPx(W);
    expect(swipeState(c - 1, W, ALL)).toMatchObject({ action: 'braindump', committed: false });
    expect(swipeState(c, W, ALL)).toMatchObject({ action: 'braindump', committed: true });
    expect(swipeState(-(c - 1), W, ALL)).toMatchObject({ action: 'tomorrow', committed: false });
    expect(swipeState(-c, W, ALL)).toMatchObject({ action: 'tomorrow', committed: true });
  });
  it('turns a further left pull into Pick a day', () => {
    expect(swipeState(-pickPx(W), W, ALL)).toMatchObject({ action: 'pick', committed: true });
    expect(pickPx(W)).toBeGreaterThan(commitPx(W));
  });
  it('lets a side with nothing to do give a little, with no word', () => {
    const none: SwipeSides = { right: null, left: null, pick: false };
    expect(swipeState(200, W, none)).toEqual({ action: null, committed: false, dx: DEAD_SIDE_PX });
    expect(swipeState(-200, W, none)).toEqual({ action: null, committed: false, dx: -DEAD_SIDE_PX });
  });
  it('offers only Pick a day on the left when Tomorrow is not allowed', () => {
    const pickOnly: SwipeSides = { right: null, left: null, pick: true };
    expect(swipeState(-commitPx(W), W, pickOnly)).toMatchObject({ action: 'pick', committed: false });
    expect(swipeState(-pickPx(W), W, pickOnly)).toMatchObject({ action: 'pick', committed: true });
  });
  it('a habit swipes left to Skip today', () => {
    const habit: SwipeSides = { right: null, left: 'skip', pick: false };
    expect(swipeState(-commitPx(W), W, habit)).toMatchObject({ action: 'skip', committed: true });
    expect(swipeState(-W, W, habit).action).toBe('skip');
  });
  it('scales its points with the row but keeps them in reach', () => {
    expect(commitPx(200)).toBe(72);
    expect(commitPx(1000)).toBe(120);
  });
});

describe('createDwell', () => {
  it('opens a target once the drag has rested on it long enough, once per visit', () => {
    const d = createDwell(400);
    expect(d.over('evening', 0)).toBeNull();
    expect(d.over('evening', 399)).toBeNull();
    expect(d.over('evening', 400)).toBe('evening');
    expect(d.over('evening', 900)).toBeNull();
    expect(d.over(null, 950)).toBeNull();
    expect(d.over('evening', 1000)).toBeNull();
    expect(d.over('evening', 1400)).toBe('evening');
  });
});
