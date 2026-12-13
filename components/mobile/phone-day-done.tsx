'use client';

import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { addDays, format } from 'date-fns';
import { ChevronDown } from 'lucide-react';

import { RelayField } from '@/components/primitives/relay-field';
import { useAwayStore } from '@/lib/away-store';
import { parseDay, useToday } from '@/lib/collections';
import {
  PHONE_DAY_DONE_TITLE,
  dayItemCount,
  phoneDayDoneFold,
  phoneDayDoneLine,
} from '@/lib/phone-day-done';
import { usePlannerStore } from '@/lib/planner-store';
import { RELAY } from '@/lib/relay-config';
import { cn } from '@/lib/utils';

/**
 * Today on the phone once it is cleared (lib/phone-day-done.ts): the relay
 * field behind the top of the day under frost (bg 74%, blur 12, app/
 * globals.css `.m-day-done-glow`), the serif "That's the day.", the count and
 * tomorrow's, and the day's rows folded under "Done · N" (tap to see them).
 *
 * Drawn by Day × List and Day × Buckets (components/views/day-list.tsx,
 * day-buckets.tsx) in their own scroll column, and by Day × Schedule through
 * PhoneDayDoneHead (below), so the glow sits behind the floating header and
 * scrolls away with the day. The field holds still under reduced motion or with dsul's
 * animations off; nothing here fades through an opacity.
 */
export function PhoneDayDone({
  count,
  children,
  bodyClassName = 'space-y-5',
  bodyStyle,
}: {
  count: number;
  children: ReactNode;
  /** How the folded rows lay out once open: the list's spacing by default, the buckets' gap for Day × Buckets. */
  bodyClassName?: string;
  bodyStyle?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div data-testid="phone-day-done">
      <PhoneDayDoneHead count={count} open={open} onToggle={() => setOpen((o) => !o)} />
      {open && (
        <div className={cn('relative z-[1]', bodyClassName)} style={bodyStyle}>
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * The day-done glow, title, line and fold button, for a view that keeps its
 * own folded body: Day × Schedule hides its hour grid rather than unmounting
 * it, because the grid measures itself through refs taken once and a block
 * being dragged must not remount mid-drag.
 */
export function PhoneDayDoneHead({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  const animationsEnabled = usePlannerStore((s) => s.animationsEnabled);
  const items = usePlannerStore((s) => s.items);
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const away = useAwayStore((s) => s.periods);
  const { todayStr, tz } = useToday();
  const tomorrow = useMemo(() => {
    const day = parseDay(todayStr);
    if (!day) return 0;
    return dayItemCount(items, format(addDays(day, 1), 'yyyy-MM-dd'), { userTimezone: tz, routines, seasons, away });
  }, [items, todayStr, tz, routines, seasons, away]);

  return (
    <>
      {RELAY.dock && (
        <div aria-hidden className="m-day-done-glow pointer-events-none absolute inset-x-0 top-0 -z-10 overflow-hidden">
          <RelayField
            className="absolute inset-0"
            lightPalette="night"
            focalY={0.15}
            pitch={20}
            period={7}
            idleIntensity={0.8}
            idleIntensityLight={0.95}
            maxFps={20}
            still={!animationsEnabled}
          />
          <span className="m-day-done-frost absolute inset-0" />
        </div>
      )}
      <div className="relative z-[1] px-4 pt-[18px]">
        <h2 className="mb-2 font-serif text-[26px] font-medium leading-[1.15] tracking-[-0.01em] text-foreground">
          {PHONE_DAY_DONE_TITLE}
        </h2>
        <p data-testid="phone-day-done-line" className="text-[14.5px] leading-[1.45] text-muted-foreground">
          {phoneDayDoneLine(count, tomorrow)}
        </p>
      </div>
      <button
        type="button"
        data-testid="phone-day-done-fold"
        aria-expanded={open}
        onClick={onToggle}
        className="relative z-[1] mt-3.5 flex w-full items-center justify-between px-4 py-3 text-[14px] text-muted-foreground"
      >
        <span>{phoneDayDoneFold(count)}</span>
        <ChevronDown aria-hidden className={cn('size-4 transition-transform motion-reduce:transition-none', open && 'rotate-180')} />
      </button>
    </>
  );
}
