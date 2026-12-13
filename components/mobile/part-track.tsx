'use client';

import { AlignJustify } from 'lucide-react';
import { BUCKET_META } from '@/components/primitives/bucket-card';
import { IconTrack } from '@/components/mobile/icon-track';
import { PHONE_PARTS, type PhonePart } from '@/lib/phone-today';
import type { TimeBucket } from '@/lib/planner-types';

const PART_META: Record<PhonePart, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  all: { label: 'All', icon: AlignJustify },
  anytime: BUCKET_META.anytime,
  morning: BUCKET_META.morning,
  afternoon: BUCKET_META.afternoon,
  evening: BUCKET_META.evening,
};

/**
 * S1, the phone's part track (mobile overhaul phase 2, mock #d-r8): All then
 * the four parts of the day on the icon track, the part it is now wearing
 * N3's lime skirt (components/mobile/icon-track.tsx). It hangs under the
 * title while Day × Buckets is on screen and stays there as the list scrolls.
 *
 * Its tabs are drag-jump targets: a row dragged out of the Braindump drawer
 * and rested on a tab opens that part (hooks/use-drag-jump.ts), so it can be
 * dropped into a part that is not on screen.
 */
export function PartTrack({
  part,
  nowPart,
  onPick,
  className,
}: {
  part: PhonePart;
  nowPart: TimeBucket | null;
  onPick: (part: PhonePart) => void;
  className?: string;
}) {
  return (
    <div data-testid="phone-part-track" className={className}>
      <IconTrack
        label="Part of the day"
        testIdPrefix="phone-part-"
        dragJump
        value={part}
        onChange={onPick}
        options={PHONE_PARTS.map((p) => ({ value: p, ...PART_META[p], now: p !== 'all' && p === nowPart }))}
      />
    </div>
  );
}
