'use client';

import { useBraindumpOpenCount } from '@/hooks/use-braindump-open-count';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { PHONE_EMPTY_DAY, phoneEmptyDayAction } from '@/lib/phone-empty';

/**
 * An empty day on the phone, Q1 (lib/phone-empty.ts): "Nothing planned." and
 * one link, which opens the Braindump drawer, where a row can be dragged up
 * onto the day.
 */
export function PhoneEmptyDay() {
  const count = useBraindumpOpenCount();
  const { before, link, after } = phoneEmptyDayAction(count);
  return (
    <div data-testid="phone-empty-day" className="px-3 pt-4 text-(length:--text-sm) leading-[1.45] text-muted-foreground">
      <p className="mb-[3px] font-semibold text-foreground/85">{PHONE_EMPTY_DAY}</p>
      <p>
        {before}
        {link && (
          <button
            type="button"
            data-testid="phone-empty-braindump"
            onClick={() => useMobileNavStore.getState().setBraindumpOpen(true)}
            className="font-semibold text-foreground underline decoration-border decoration-1 underline-offset-[3px]"
          >
            {link}
          </button>
        )}
        {after}
      </p>
    </div>
  );
}
