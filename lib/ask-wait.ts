'use client';

import { useEffect } from 'react';
import { create } from 'zustand';
import { useAIConnectionStore } from './ai-connection-store';
import { askPending } from './mobile-nav-store';

/**
 * What the phone's Ask says while the AI gate still owes an answer (Kirby's
 * pick C, 2026-12-23): the real Ask page is there from the first frame and the
 * field does the talking.
 *
 *  - first   "Finding your AI…"
 *  - still   three seconds in, "Still finding your AI…"
 *  - failed  the read failed, or has hung for fifteen seconds: "Can't reach
 *            your AI right now." with Try again. A hung read may still land,
 *            and then Ask simply lights.
 *
 * This is only what is SAID. Whether anything may be sent is the gate's alone
 * (lib/ai-registry.ts), which stays shut the whole time.
 */
export type AskWaitStep = 'first' | 'still' | 'failed';

export const ASK_STILL_AFTER_MS = 3_000;
export const ASK_FAILED_AFTER_MS = 15_000;

export const ASK_WAIT_COPY = {
  first: 'Finding your AI…',
  still: 'Still finding your AI…',
  failed: "Can't reach your AI right now.",
  retry: 'Try again',
  /** A question sent early, held in the box until something can answer it. */
  queued: 'Sends once your AI is here',
} as const;

const useAskWaitStore = create<{ step: AskWaitStep; attempt: number; retrying: boolean }>(() => ({
  step: 'first',
  attempt: 0,
  retrying: false,
}));

/** The step to show, or null once the gate has answered. */
export function useAskWait(): AskWaitStep | null {
  const pending = useAIConnectionStore((s) => askPending(s.phase));
  const step = useAskWaitStore((s) => s.step);
  return pending ? step : null;
}

/** Runs the steps. Mounted once, by the phone's shell. */
export function useAskWaitClock(): void {
  const phase = useAIConnectionStore((s) => s.phase);
  const attempt = useAskWaitStore((s) => s.attempt);
  const retrying = useAskWaitStore((s) => s.retrying);
  useEffect(() => {
    const say = (step: AskWaitStep) => useAskWaitStore.setState({ step });
    if (phase === 'ready') return;
    if (phase === 'error' && !retrying) {
      say('failed');
      return;
    }
    say('first');
    const still = setTimeout(() => say('still'), ASK_STILL_AFTER_MS);
    const failed = setTimeout(() => say('failed'), ASK_FAILED_AFTER_MS);
    return () => {
      clearTimeout(still);
      clearTimeout(failed);
    };
  }, [phase, attempt, retrying]);
}

/** Try again: a fresh read, never one that has already hung (`serverChanged` joins none). */
export function retryAskWait(): void {
  const attempt = useAskWaitStore.getState().attempt + 1;
  useAskWaitStore.setState({ attempt, retrying: true, step: 'first' });
  void useAIConnectionStore
    .getState()
    .serverChanged()
    .finally(() => {
      // A newer press owns the flag now.
      if (useAskWaitStore.getState().attempt === attempt) useAskWaitStore.setState({ retrying: false });
    });
}
