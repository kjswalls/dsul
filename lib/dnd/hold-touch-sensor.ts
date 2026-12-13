import { TouchSensor } from '@dnd-kit/core';
import { DRAG_START_PX } from '@/lib/mobile-gestures';

/**
 * The finger's drag sensor: dnd-kit's TouchSensor, except that on the phone
 * shell a hold only ARMS the drag, and the drag starts when the held finger
 * then moves (mobile overhaul phase 3: "a hold that moves becomes a drag").
 *
 * Why: a still hold on a phone row now opens the peek (hooks/use-peek-hold.ts,
 * at lib/mobile-gestures.ts PEEK_MS). With the stock sensor the row lifted at
 * 250ms and the peek would have had to cancel a drag that was already flying.
 * Here nothing lifts until the finger says it wants to move the row, so the
 * peek opens over a still list, and once it is open a later move cancels the
 * pending drag instead of starting one under the card.
 *
 * Only while the phone shell says so (`setPhoneHoldMode`, the shell's own
 * effect, the way it hosts the mod sheet). Everywhere else, a touchscreen on
 * the desktop layout included, the sensor is the stock one, so nothing off the
 * phone changes. lib/dnd/sensors.ts says why fingers get a sensor of their own.
 *
 * dnd-kit declares the methods this overrides as private, so the overrides are
 * installed on the prototype below rather than written as class members: the
 * base constructor binds `this.handleStart` / `this.handleMove` through the
 * prototype chain, so it binds these.
 */
let phoneHoldMode = false;
let peekOpenNow: () => boolean = () => false;

/** The phone shell turns the hold-then-move rule on while it is mounted. Returns the undo. */
export function setPhoneHoldMode(on = true): () => void {
  phoneHoldMode = on;
  return () => {
    phoneHoldMode = false;
  };
}

/** Whether a peek is up, asked on each move of a pending hold (lib/peek-store.ts registers it). */
export function setPeekProbe(probe: () => boolean): void {
  peekOpenNow = probe;
}

export function phoneHoldModeOn(): boolean {
  return phoneHoldMode;
}

interface SensorInternals {
  activated: boolean;
  initialCoordinates: { x: number; y: number } | null;
  /** Ours: the hold is up and the sensor is waiting for the finger to move. */
  __armed?: boolean;
  handleCancel: () => void;
}

type Handler = (this: unknown, ...args: unknown[]) => void;
const base = TouchSensor.prototype as unknown as { handleStart: Handler; handleMove: Handler };
const baseStart = base.handleStart;
const baseMove = base.handleMove;

function touchPoint(event: Event): { x: number; y: number } | null {
  const t = (event as TouchEvent).touches?.[0] ?? (event as TouchEvent).changedTouches?.[0];
  return t ? { x: t.clientX, y: t.clientY } : null;
}

export class HoldTouchSensor extends TouchSensor {}

Object.defineProperty(HoldTouchSensor.prototype, 'handleStart', {
  configurable: true,
  writable: true,
  value: function handleStart(this: SensorInternals) {
    // Off the phone, or a second call once armed (the move below starts it):
    // the stock behaviour.
    if (!phoneHoldMode || this.__armed) return baseStart.call(this);
    this.__armed = true;
  },
});

Object.defineProperty(HoldTouchSensor.prototype, 'handleMove', {
  configurable: true,
  writable: true,
  value: function handleMove(this: SensorInternals, event: Event) {
    if (!phoneHoldMode || this.activated || !this.__armed) return baseMove.call(this, event);
    // Armed: the hold is up. A peek that opened meanwhile owns the finger.
    if (peekOpenNow()) return this.handleCancel();
    const at = touchPoint(event);
    const from = this.initialCoordinates;
    if (!at || !from) return;
    // Held, so the page must not scroll under the finger while it decides.
    if (event.cancelable) event.preventDefault();
    if (Math.hypot(at.x - from.x, at.y - from.y) < DRAG_START_PX) return;
    baseStart.call(this);
    baseMove.call(this, event);
  },
});
