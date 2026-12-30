/**
 * The phone's row gestures, as numbers and decisions (mobile overhaul phase 3,
 * spec in /mnt/project-files/handoffs/mobile-overhaul-build.md, "Braindump,
 * swipes, drag and peek"). Pure, so the thresholds are tested once and the
 * three places that read them (components/mobile/swipe-row.tsx, the peek hold
 * in hooks/use-peek-hold.ts and the touch sensor in
 * lib/dnd/hold-touch-sensor.ts) cannot drift apart.
 *
 * One finger on a row can mean four things, told apart by WHEN it moves:
 *
 *  · it moves before the hold is up: a scroll (mostly up or down) or a
 *    sorting swipe (mostly sideways);
 *  · it stays still past the hold and then moves: a drag;
 *  · it stays still past the peek: the peek (preview card and menu);
 *  · it lifts before any of that: a tap, which the row's own click handles.
 */
import { TOUCH_ACTIVATION_DELAY_MS, TOUCH_ACTIVATION_TOLERANCE_PX } from './dnd/sensors';

/** A still finger for this long arms a drag (the touch sensor's own delay). */
export const HOLD_MS = TOUCH_ACTIVATION_DELAY_MS;
/** How far a finger may drift during the hold before it is a scroll or a swipe. */
export const HOLD_TOLERANCE_PX = TOUCH_ACTIVATION_TOLERANCE_PX;
/** A still finger for this long opens the peek. */
export const PEEK_MS = 500;
/** After the hold, this much travel turns the hold into a drag. */
export const DRAG_START_PX = 8;
/** Sideways travel before a row claims a swipe (react-swipeable's old delta). */
export const SWIPE_SLOP_PX = 10;

export type FirstMove = 'pending' | 'swipe' | 'scroll' | 'hold';

/**
 * What a finger's movement means for the row's swipe, asked on every move
 * until it answers something other than `pending`. A finger that has already
 * held still for {@link HOLD_MS} belongs to the drag (or the peek), never to a
 * swipe, so a drag that happens to go sideways does not also slide the row.
 */
export function firstMoveIntent(dx: number, dy: number, elapsedMs: number): FirstMove {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (elapsedMs >= HOLD_MS && Math.max(ax, ay) <= HOLD_TOLERANCE_PX) return 'hold';
  if (ax > SWIPE_SLOP_PX && ax > ay) return elapsedMs >= HOLD_MS ? 'hold' : 'swipe';
  if (ay > SWIPE_SLOP_PX && ay >= ax) return elapsedMs >= HOLD_MS ? 'hold' : 'scroll';
  return 'pending';
}

export type HoldPhase = 'pending' | 'free' | 'held' | 'drag' | 'peek';

/**
 * Where a press stands, from how long it has been down and how far it has
 * travelled from where it started (straight-line distance, px):
 *
 *  · `free`: it moved before the hold was up, so it is a scroll or a swipe and
 *    neither the drag nor the peek will claim it;
 *  · `pending`: still, and the hold is not up yet;
 *  · `held`: still past the hold, waiting to see if it moves;
 *  · `drag`: it moved after the hold;
 *  · `peek`: still past {@link PEEK_MS}.
 *
 * `wasHeld` says whether the press was ever still past the hold. A press that
 * was held and then moved is a drag even if it later passes the peek time.
 */
export function holdPhase(elapsedMs: number, travelPx: number, wasHeld: boolean): HoldPhase {
  if (!wasHeld && elapsedMs < HOLD_MS) return travelPx > HOLD_TOLERANCE_PX ? 'free' : 'pending';
  if (!wasHeld && travelPx > HOLD_TOLERANCE_PX) return 'free';
  if (travelPx >= DRAG_START_PX) return 'drag';
  return elapsedMs >= PEEK_MS ? 'peek' : 'held';
}

/* ── sorting swipes ───────────────────────────────────────────────────── */

export type SwipeAction = 'braindump' | 'today' | 'tomorrow' | 'skip' | 'pick';

/** What each side of a row would do, or null where it does nothing. */
export interface SwipeSides {
  /** Swipe right: back to the Braindump, or from it onto Today. */
  right: Extract<SwipeAction, 'braindump' | 'today'> | null;
  /** Swipe left: Tomorrow (or Skip today, for a habit). */
  left: Extract<SwipeAction, 'tomorrow' | 'skip'> | null;
  /** Pull further left: Pick a day. */
  pick: boolean;
}

/** The travel, in px, at which letting go of a swipe counts. */
export function commitPx(width: number): number {
  return Math.round(Math.min(120, Math.max(72, width * 0.26)));
}

/** The travel, in px, at which a left swipe turns into Pick a day. */
export function pickPx(width: number): number {
  return Math.round(Math.max(commitPx(width) + 64, width * 0.55));
}

/** How far a side with nothing to do may give before it stops. */
export const DEAD_SIDE_PX = 24;

export interface SwipeState {
  /** Which word shows: the action under the finger, or null. */
  action: SwipeAction | null;
  /** Letting go now would do it (the word turns from grey to ink). */
  committed: boolean;
  /** The row's offset, clamped for a side that does nothing. */
  dx: number;
}

/**
 * What a swipe at `dx` shows and would do. Positive is right. A side with no
 * action gives a little and stops, so the row still answers the finger but
 * shows no word.
 */
export function swipeState(rawDx: number, width: number, sides: SwipeSides): SwipeState {
  if (rawDx > 0) {
    if (!sides.right) return { action: null, committed: false, dx: Math.min(rawDx, DEAD_SIDE_PX) };
    return { action: sides.right, committed: rawDx >= commitPx(width), dx: Math.min(rawDx, width) };
  }
  if (rawDx < 0) {
    const travel = -rawDx;
    if (!sides.left && !sides.pick) {
      return { action: null, committed: false, dx: -Math.min(travel, DEAD_SIDE_PX) };
    }
    if (sides.pick && travel >= pickPx(width)) return { action: 'pick', committed: true, dx: -Math.min(travel, width) };
    if (!sides.left) {
      // Only Pick a day on this side: the word shows from the start and
      // counts once the pull reaches its own point.
      return { action: 'pick', committed: false, dx: -Math.min(travel, width) };
    }
    return { action: sides.left, committed: travel >= commitPx(width), dx: -Math.min(travel, width) };
  }
  return { action: null, committed: false, dx: 0 };
}

/** The swipe's word, as the mock writes it. */
export const SWIPE_WORDS: Readonly<Record<SwipeAction, string>> = {
  braindump: 'Braindump',
  today: 'Today',
  tomorrow: 'Tomorrow',
  skip: 'Skip today',
  pick: 'Pick a day',
};

/* ── drag hover: a tab you hold a row over opens ──────────────────────── */

/**
 * The event a jump target is opened with (hooks/use-drag-jump.ts dispatches
 * it on the `[data-drag-jump]` element; the target listens for it). Not a
 * click: while a dnd-kit drag is active its sensor stops every click at the
 * document in the capture phase, so a synthetic click never reaches the tab.
 */
export const DRAG_JUMP_EVENT = 'dsul:drag-jump';

/** How long a dragged row rests over a jump target before it opens. */
export const DRAG_JUMP_DWELL_MS = 450;

/**
 * Tracks which jump target (a Buckets part tab, `[data-drag-jump]`) a drag is
 * resting over, and says when it has rested long enough to open. Fed the
 * target under the finger on every move; answers the target to open at most
 * once per visit.
 */
export function createDwell(dwellMs = DRAG_JUMP_DWELL_MS) {
  let current: string | null = null;
  let since = 0;
  let fired = false;
  return {
    /** The target under the finger now (null for none), at time `now`. Returns a target to open, or null. */
    over(target: string | null, now: number): string | null {
      if (target !== current) {
        current = target;
        since = now;
        fired = false;
        return null;
      }
      if (current === null || fired || now - since < dwellMs) return null;
      fired = true;
      return current;
    },
    reset() {
      current = null;
      fired = false;
    },
  };
}
