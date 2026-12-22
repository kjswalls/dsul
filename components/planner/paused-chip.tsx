'use client';

import { Moon, Play } from 'lucide-react';

import { PropertyChip } from '@/components/primitives/property-chip';
import { Button } from '@/components/ui/button';
import { formatDay, suppressionLabel, type SuppressionReason } from '@/lib/active';

/**
 * Why an item you can see is on none of your days, as the first property chip
 * (Kirby's pick, 2026-12-22: "C, but the first chip in the row"). It replaced
 * the grey note between the title and the chips.
 *
 * Without it, a paused item found through search opens, edits and schedules
 * normally while never appearing on the grid, every gesture a silent no-op
 * with nothing on screen to explain it. Muted, no warning colour: it states a
 * fact, it doesn't scold.
 *
 * The play beside it resumes, and only for the item's own pause: an item a
 * routine or season set aside comes back with its container, so its chip says
 * which one and offers nothing it cannot do (the ⋯ menu offers Pause there,
 * not Resume, for the same reason).
 */
export function PausedChip({
  reason,
  since,
  onResume,
}: {
  reason: SuppressionReason;
  /** The day its own pause began, yyyy-MM-dd in the user's zone. */
  since?: string;
  /** Present only when the pause is the item's own. */
  onResume?: () => void;
}) {
  // suppressionLabel, never a local ternary: every cause the resolver learns
  // reaches this chip without anyone remembering to come.
  const short = suppressionLabel(reason);
  const long = suppressionLabel(reason, { long: true });
  const detail =
    reason.kind === 'paused'
      ? reason.until
        ? `Off your days until ${formatDay(reason.until)}`
        : since
          ? `Off your days since ${formatDay(since)}`
          : 'Off your days until you resume it'
      : null;

  return (
    <PropertyChip
      icon={Moon}
      label="Paused"
      value={short}
      ariaLabel={long}
      testId="item-dialog-paused-chip"
      contentClassName="w-64"
      onClear={onResume}
      clearIcon={Play}
      clearLabel="Resume"
    >
      {(close) => (
        <div className="flex flex-col gap-2 p-1" data-testid="item-dialog-paused-note" data-reason={reason.kind}>
          <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Moon className="size-4 text-muted-foreground" aria-hidden />
            {long}
          </p>
          {detail && <p className="text-xs leading-snug text-muted-foreground">{detail}</p>}
          {onResume && (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => {
                close();
                onResume();
              }}
            >
              <Play className="size-3" aria-hidden />
              Resume
            </Button>
          )}
        </div>
      )}
    </PropertyChip>
  );
}
