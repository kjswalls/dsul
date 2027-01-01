'use client';

import { AlignJustify } from 'lucide-react';
import { BUCKET_META } from '@/components/primitives/bucket-card';
import { KindTabs } from '@/components/mobile/kind-tabs';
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
 * The phone's parts of the day: All then the four parts, on the same bare tabs
 * as Organize's kinds (components/mobile/kind-tabs.tsx), the part it is now
 * over a short lime rule. It hangs under the title while Day × Buckets is on
 * screen and stays there as the list scrolls.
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
      <KindTabs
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
