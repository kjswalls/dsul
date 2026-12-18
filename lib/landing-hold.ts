/**
 * landing-hold — the fresh load waits for a gesture in flight on the cached
 * planner (memory/plans/interactive-preview.md, phase 3).
 *
 * A drag or a resize started on the cached rows ends in a queued move. If the
 * fresh data landed mid-gesture, the rows would be swapped under the person's
 * hand (and the settle would glide the row they are holding). So a gesture holds
 * the landing, and initializeStore waits until every hold is released, or
 * LANDING_HOLD_CAP_MS passes, whichever comes first. The cap keeps a stuck
 * gesture (a lost pointerup) from keeping the fresh data out for good.
 *
 * Plain module state: planner-store imports this, and nothing here imports a store.
 */

export const LANDING_HOLD_CAP_MS = 10_000;

let holds = 0;
const waiters = new Set<() => void>();

/** Hold the landing until the returned release is called. Releasing twice is harmless. */
export function holdLanding(): () => void {
  holds++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds = Math.max(0, holds - 1);
    if (holds === 0) for (const w of [...waiters]) w();
  };
}

export function isLandingHeld(): boolean {
  return holds > 0;
}

/** Resolves once nothing holds the landing, or after `capMs`. */
export function landingFree(capMs = LANDING_HOLD_CAP_MS): Promise<void> {
  if (holds === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      waiters.delete(done);
      resolve();
    };
    const timer = setTimeout(done, capMs);
    waiters.add(done);
  });
}

/** Tests only. */
export function __resetLandingHoldsForTests(): void {
  holds = 0;
  for (const w of [...waiters]) w();
}
