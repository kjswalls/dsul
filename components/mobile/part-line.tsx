'use client';

import { addDays, format } from 'date-fns';
import { BUCKET_META } from '@/components/primitives/bucket-card';
import { goToDate } from '@/lib/nav-commands';
import { usePhonePartStore } from '@/lib/phone-part-store';
import { partAfter, partPassed, type PhonePart } from '@/lib/phone-today';
import type { TimeBucket } from '@/lib/planner-types';
import { cn } from '@/lib/utils';

/**
 * One stop on the All view's day line (B2, mock #d-r7 "All, from T3"): the
 * part's icon in a ring on a rail down the left, the part's card beside it.
 * The rail is lime through the parts already behind you and the stop of the
 * part it is now is ringed lime; tapping a stop goes back to that one part.
 *
 * `gap` is the column's flex gap below this stop, which the rail reaches
 * across so the line runs unbroken from Anytime to Evening.
 */
export function PartStop({
  bucket,
  nowPart,
  last,
  gap,
  onPick,
  children,
}: {
  bucket: TimeBucket;
  nowPart: TimeBucket | null;
  last: boolean;
  gap: number;
  onPick: (part: PhonePart) => void;
  children: React.ReactNode;
}) {
  const meta = BUCKET_META[bucket];
  const Icon = meta.icon;
  const now = bucket === nowPart;
  const passed = partPassed(bucket, nowPart);
  return (
    <div data-part-stop={bucket} className="flex gap-2">
      <div className="relative w-[22px] flex-none">
        {!last && (
          <span
            aria-hidden
            className={cn('absolute left-1/2 top-[24px] w-px -translate-x-1/2', passed ? 'w-[2px] bg-primary' : 'bg-border')}
            style={{ bottom: -gap }}
          />
        )}
        <button
          type="button"
          data-testid={`phone-part-stop-${bucket}`}
          aria-label={`Show only ${meta.label}`}
          onClick={() => onPick(bucket)}
          className={cn(
            'relative grid size-[22px] place-items-center rounded-full bg-background text-muted-foreground',
            now ? 'shadow-[inset_0_0_0_1.5px_var(--primary)]' : passed ? 'shadow-[inset_0_0_0_1px_var(--primary)]' : 'shadow-[inset_0_0_0_1px_var(--border)]'
          )}
        >
          <Icon className="size-3" />
        </button>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/**
 * The foot of one part (B3, mock #d-r8): what comes next, as a quiet dashed
 * card. "Next: Afternoon" over its first row and how many more; after Evening,
 * "Next: Tomorrow" over tomorrow's date. A tap goes there (tomorrow on its
 * first part, so the day reads on).
 */
export function PartNext({
  bucket,
  preview,
  date,
  onPick,
}: {
  bucket: TimeBucket;
  /** The next part's preview line (lib/phone-today.ts partPreview); '' when it is empty. */
  preview: string;
  date: Date;
  onPick: (part: PhonePart) => void;
}) {
  const next = partAfter(bucket);
  const tomorrow = addDays(date, 1);
  const label = next ? BUCKET_META[next].label : 'Tomorrow';
  const sub = next ? preview || 'Nothing planned' : format(tomorrow, 'EEE, MMM d');
  return (
    <button
      type="button"
      data-testid="phone-part-next"
      onClick={() => {
        if (next) return onPick(next);
        // Tomorrow from the end of today reads on: its first part, not All.
        usePhonePartStore.getState().pick('anytime', tomorrow.toDateString());
        goToDate(tomorrow, 'right');
      }}
      className="flex w-full flex-col items-start gap-0.5 rounded-[12px] border border-dashed border-border px-3.5 py-2.5 text-left"
    >
      <span className="text-(length:--text-xs) text-muted-foreground">Next: {label}</span>
      <span className="max-w-full truncate text-xs text-muted-foreground/70">{sub}</span>
    </button>
  );
}
