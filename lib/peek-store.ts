'use client';

import { create } from 'zustand';
import { setPeekProbe } from './dnd/hold-touch-sensor';

/**
 * The phone's peek (mobile overhaul phase 3): a still long-hold on a row blurs
 * the day and shows a preview card with a short menu
 * (components/mobile/peek-overlay.tsx). One at a time; memory only.
 *
 * `dateStr` is the day the row was drawn for, which every verb in the menu
 * acts on (lib/item-verbs.ts takes the day as an argument, never a lookup).
 */
export type PeekTarget = (
  /**
   * `more`: the row's own action sheet (bucket, Select, Pause, Move up and
   * down), which the phone's day rows no longer carry a ⋯ key for.
   */
  | { kind: 'item'; id: string; dateStr: string | null; more?: () => void }
  /** `memberIds`: the routine's members drawn on that day, in its order (the fold's rows). */
  | { kind: 'routine'; id: string; dateStr: string; memberIds: string[] }
) & {
  /** The held row's own box: the card grows out of it and drops back into it. */
  from?: HTMLElement | null;
};

interface PeekStore {
  target: PeekTarget | null;
  open: (target: PeekTarget) => void;
  /**
   * `at once`: no drop back into the row, for a close that opens something
   * else over the day (a page, a sheet).
   */
  close: (how?: 'at once') => void;
  /** How the last peek closed, read as it leaves. */
  atOnce: boolean;
}

export const usePeekStore = create<PeekStore>((set) => ({
  target: null,
  atOnce: false,
  open: (target) => set({ target }),
  close: (how) => set({ target: null, atOnce: how === 'at once' }),
}));

// A held finger that moves after the peek opened must not start a drag under it.
setPeekProbe(() => usePeekStore.getState().target !== null);

/**
 * Pick a day, on the phone: the swipe's far pull and the peek's menu row open
 * one small sheet (components/mobile/pick-day-sheet.tsx) that writes through
 * the reschedule verb.
 */
interface PickDayStore {
  itemId: string | null;
  /** The day the row was drawn for, the verb's context. */
  dateStr: string | null;
  open: (itemId: string, dateStr: string | null) => void;
  close: () => void;
}

export const usePickDayStore = create<PickDayStore>((set) => ({
  itemId: null,
  dateStr: null,
  open: (itemId, dateStr) => set({ itemId, dateStr }),
  close: () => set({ itemId: null, dateStr: null }),
}));
