'use client';

import { useRef } from 'react';
import { CalendarDays } from 'lucide-react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { MoveCalendar } from '@/components/primitives/move-calendar';
import { RowControl } from '@/components/primitives/row-control';
import type { OccurrenceMove } from '@/lib/row-moves';

/**
 * "Put it on a day I choose" — the open-ended sibling of the next-day carry: a
 * RowControl that opens a calendar. One component for every surface that
 * offers it (day rows, schedule blocks, braindump rows, console member rows),
 * so the picker can't drift between them. WHICH items may take it is the
 * `reschedule` verb's gate (lib/item-verbs.ts); callers ask that, this only
 * renders. A repeating item passes `move`, its one occurrence.
 *
 * Controlled, because every host reveals its controls on hover: the host keeps
 * the capsule pinned visible while `open`, or the trigger would fade out from
 * under the calendar the moment the pointer moves onto it.
 *
 * The calendar portals out, but React events still bubble through the portal
 * to the host — every host already swallows click/pointerdown on its control
 * capsule (so a click in the calendar can't open the editor or start a drag).
 */
export function RescheduleControl({
  open,
  onOpenChange,
  value,
  todayStr,
  onPick,
  move,
  title,
  label = value || move ? 'Reschedule' : 'Schedule',
  testId,
  popoverTestId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The item's current day (YYYY-MM-DD), selected in the calendar. */
  value?: string;
  /** Where the calendar opens when there is no `value`. Passed in rather than
   *  read here: every row would otherwise subscribe to the store for it. */
  todayStr: string;
  onPick: (dateStr: string) => void;
  /** The one occurrence that moves, for a repeating item. */
  move?: OccurrenceMove | null;
  /** The item's title, named under the days that already have it. */
  title?: string;
  label?: string;
  testId?: string;
  popoverTestId?: string;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        {/* Works on the cached planner: its pick is a queued move (lib/preview-edit-gate.ts). */}
        <span ref={anchorRef} className="flex">
          <RowControl
            icon={CalendarDays}
            label={label}
            testId={testId}
            onClick={() => onOpenChange(!open)}
            data-preview-ok="tap"
          />
        </span>
      </PopoverAnchor>
      <PopoverContent
        className="w-auto p-0"
        align="end"
        data-testid={popoverTestId}
        // A press on the control itself is its own toggle; without this the
        // outside-press closes the calendar and the click then reopens it.
        onInteractOutside={(e) => {
          if (anchorRef.current?.contains(e.target as Node)) e.preventDefault();
        }}
      >
        <MoveCalendar
          value={value}
          todayStr={todayStr}
          move={move}
          title={title}
          onPick={(day) => {
            onPick(day);
            onOpenChange(false);
          }}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}
