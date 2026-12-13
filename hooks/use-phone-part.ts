'use client';

import { useCallback } from 'react';
import { useCurrentBucket } from '@/hooks/use-current-bucket';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { usePhonePartStore } from '@/lib/phone-part-store';
import { openingPart, type PhonePart } from '@/lib/phone-today';

/**
 * The part on screen for the selected day, and the way to change it. A pick
 * also records whether it was All, which is the one choice that outlives the
 * day (view-store `phoneAllParts`).
 */
export function usePhonePart(): {
  part: PhonePart;
  nowPart: ReturnType<typeof useCurrentBucket>;
  pick: (part: PhonePart) => void;
} {
  const selectedDate = usePlannerStore((s) => s.selectedDate);
  const day = selectedDate.toDateString();
  const nowPart = useCurrentBucket(selectedDate);
  const allChosen = useViewStore((s) => s.phoneAllParts);
  const stored = usePhonePartStore((s) => (s.day === day ? s.part : null));
  const part = stored ?? openingPart({ onToday: nowPart !== null, nowPart, allChosen });
  const pick = useCallback(
    (next: PhonePart) => {
      usePhonePartStore.getState().pick(next, day);
      useViewStore.getState().setPhoneAllParts(next === 'all');
    },
    [day]
  );
  return { part, nowPart, pick };
}
