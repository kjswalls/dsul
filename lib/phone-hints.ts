'use client';

import { useCallback } from 'react';
import { create } from 'zustand';
import { useOneTimeNudge } from '@/hooks/use-one-time-nudge';
import { useTourDone } from './tour-state';
import { PHONE_HINT_DRAWER, PHONE_HINT_SWIPE, PHONE_HINT_TICK } from './phone-hint-keys';

/**
 * The phone's one-time hints (mobile overhaul phase 6, spec "Hints", mock
 * #d-r16 F1): a short dark line above the bar, shown once, the first time it
 * applies, and gone after a few seconds or a tap.
 *
 * Stored per account through the one-time nudge set (user_settings.
 * dismissed_nudges, migration 043; lib/nudge-store.ts), so a second phone
 * never repeats one. Never before the first-run tour is done
 * (lib/tour-state.ts). The keys are namespaced `phone.hint.<name>` so they
 * never meet a desktop nudge id; like every nudge id they are permanent (the
 * stored value), so add, never rename.
 *
 * Shared: anything on the phone that wants a once-only line asks
 * `usePhoneHint(key)` for whether it may show, and marks it seen when it does.
 */
export {
  PHONE_HINT_PREFIX,
  phoneHintKey,
  PHONE_HINT_TICK,
  PHONE_HINT_SWIPE,
  PHONE_HINT_DRAWER,
  PHONE_HINT_HOMESCREEN,
  PHONE_HINTS,
} from './phone-hint-keys';
export type RowHintKey = typeof PHONE_HINT_TICK | typeof PHONE_HINT_SWIPE | typeof PHONE_HINT_DRAWER;

export const PHONE_HINT_COPY: Record<RowHintKey, string> = {
  [PHONE_HINT_TICK]: "Tap the box when it's done",
  [PHONE_HINT_SWIPE]: 'Swipe a row right for Braindump, left for tomorrow',
  [PHONE_HINT_DRAWER]: 'No day yet, so it waits in Braindump, behind the top left key',
};

/** The hint's close word. */
export const PHONE_HINT_DISMISS = 'Got it';

/** How long a hint stays when nobody taps it. */
export const PHONE_HINT_MS = 6000;

/**
 * Which hint a newly created item calls for: tick when it lands on today, the
 * drawer when it has no day and no repeat (a braindump row). Anything else
 * (another day, a series) calls for none.
 */
export function hintForCreated(
  created: { date?: string | null; recurring: boolean },
  today: string,
): RowHintKey | null {
  if (created.date) return created.date === today ? PHONE_HINT_TICK : null;
  return created.recurring ? null : PHONE_HINT_DRAWER;
}

/**
 * Whether the swipe hint applies: Today on screen, a day drawn as a list or
 * buckets (the layouts whose rows swipe), and two rows or more on it.
 */
export function swipeHintApplies(s: {
  todayTab: boolean;
  scope: 'day' | 'week';
  layout: string;
  rows: number;
}): boolean {
  return s.todayTab && s.scope === 'day' && (s.layout === 'list' || s.layout === 'buckets') && s.rows >= 2;
}

export interface PhoneHintState {
  /** May show now: this account's set is loaded, the key is not in it, and the tour is done. */
  due: boolean;
  /** Record it as shown, for good. Idempotent. */
  markSeen: () => void;
}

export function usePhoneHint(key: string): PhoneHintState {
  const { active, dismiss } = useOneTimeNudge(key);
  const tourDone = useTourDone();
  const markSeen = useCallback(() => dismiss(), [dismiss]);
  return { due: active && tourDone, markSeen };
}

/**
 * Which row hint is on screen now, if any (components/mobile/phone-hints.tsx
 * writes it). The home-screen hint (components/mobile/home-screen-hint.tsx)
 * steps aside while one shows, so two hints are never on screen at once.
 */
interface PhoneHintSlot {
  showing: string | null;
  setShowing: (key: string | null) => void;
}

export const usePhoneHintSlot = create<PhoneHintSlot>((set) => ({
  showing: null,
  setShowing: (key) => set({ showing: key }),
}));
