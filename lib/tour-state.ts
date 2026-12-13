'use client';

import { create } from 'zustand';
import { usePlannerStore } from './planner-store';

/**
 * Whose first-run tour is behind them, for the things that must wait for it
 * (the phone's one-time hints, lib/phone-hints.ts, and the home-screen hint).
 *
 * The tour itself still lives on AppShell's state and the onboarding flag path
 * (lib/onboarding-watch.ts, user_settings.onboarding_completed); this only
 * mirrors its answer so a reader outside AppShell can ask it. AppShell writes
 * it: an account whose tour is already complete, or one that has just
 * finished it, is stamped here; an account the tour is about to show for
 * clears it. The stamp names the account, so a previous account's answer on a
 * shared browser never reads as the current one's. Memory only: the server is
 * truth, and the watcher asks it once per sign-in.
 */
interface TourState {
  /** The account whose tour is done, or null while unknown or still to come. */
  doneFor: string | null;
  setDoneFor: (userId: string | null) => void;
}

export const useTourStateStore = create<TourState>((set) => ({
  doneFor: null,
  setDoneFor: (userId) => set({ doneFor: userId }),
}));

/** True once the signed-in account's tour is done (answered complete, or finished here). */
export function useTourDone(): boolean {
  const userId = usePlannerStore((s) => s.userId);
  const doneFor = useTourStateStore((s) => s.doneFor);
  return !!userId && doneFor === userId;
}
