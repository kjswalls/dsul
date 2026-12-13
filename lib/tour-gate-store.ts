'use client';

import { create } from 'zustand';

/**
 * Whose first-run tour is settled: its answer has come back for this account
 * and it is not showing now. AppShell owns the tour (its own state) and
 * mirrors that one fact here, so a hint deep in a view can wait for "never
 * before the tour is done" without a prop through every layer (the phone's
 * home-screen hint, components/mobile/home-screen-hint.tsx).
 *
 * Memory only: the answer is re-read on every sign-in (lib/onboarding-watch.ts).
 */
interface TourGateStore {
  settledFor: string | null;
  setSettledFor: (userId: string | null) => void;
}

export const useTourGateStore = create<TourGateStore>((set) => ({
  settledFor: null,
  setSettledFor: (userId) => set({ settledFor: userId }),
}));

/** True once `userId`'s tour has answered and is not on screen. */
export function useTourSettled(userId: string | null): boolean {
  const settledFor = useTourGateStore((s) => s.settledFor);
  return !!userId && settledFor === userId;
}
