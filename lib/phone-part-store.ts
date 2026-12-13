'use client';

import { create } from 'zustand';
import type { PhonePart } from './phone-today';

/**
 * Which part of the day the phone's Buckets is on (mobile overhaul phase 2,
 * B3 + S1). Memory only, and tied to the day it was picked on: a new day
 * opens where `openingPart` says (the part it is now on today, All on any
 * other day, All whenever All was the last choice), so nobody comes back
 * tomorrow to Evening because that is where they left off last night.
 *
 * The header's part track and the view under it both read this, which is why
 * it is a store and not a component's state.
 */
interface PhonePartState {
  part: PhonePart | null;
  /** The calendar day `part` was picked on (Date.toDateString()). */
  day: string | null;
  pick: (part: PhonePart, day: string) => void;
}

export const usePhonePartStore = create<PhonePartState>()((set) => ({
  part: null,
  day: null,
  pick: (part, day) => set({ part, day }),
}));
