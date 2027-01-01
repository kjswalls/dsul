'use client';

import type { ComponentProps } from 'react';
import { Calendar } from '@/components/ui/calendar';
import { parseDay } from '@/lib/collections';
import { cn } from '@/lib/utils';
import type { OccurrenceMove } from '@/lib/row-moves';

/** yyyy-MM-dd of a calendar cell, from its own parts. */
export function cellDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** A small dot under the number: the day already has the item. */
const TAKEN_DAY =
  "relative after:pointer-events-none after:absolute after:bottom-[3px] after:left-1/2 after:size-[3px] after:-translate-x-1/2 after:rounded-full after:bg-current after:content-['']";

/** What a day picker takes to offer only the days one occurrence can go to. Nothing for an item with a date of its own. */
export function moveDays(move: OccurrenceMove | null | undefined): Pick<ComponentProps<typeof Calendar>, 'disabled' | 'modifiers' | 'modifiersClassNames'> {
  if (!move) return {};
  const allowed = (d: Date) => cellDay(d) === move.on || move.allows(cellDay(d));
  return {
    disabled: (d: Date) => !allowed(d),
    modifiers: { taken: (d: Date) => move.has(cellDay(d)) },
    modifiersClassNames: { taken: TAKEN_DAY },
  };
}

/** What the dots mean, under the calendar: "• Already has Gym". */
export function TakenKey({ title, className }: { title: string; className?: string }) {
  return (
    <p data-testid="move-taken-key" className={cn('text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs', className)}>
      <span aria-hidden className="size-[3px] shrink-0 rounded-full bg-current" />
      <span className="truncate">Already has {title}</span>
    </p>
  );
}

/**
 * The calendar every desktop Reschedule opens. An item with a date of its own
 * may go anywhere. A repeating item moves just the one occurrence, so the days
 * it can't go to are grey, and a dot marks the ones that already have it.
 */
export function MoveCalendar({
  value,
  todayStr,
  move,
  title,
  onPick,
  initialFocus,
}: {
  value?: string;
  todayStr: string;
  move?: OccurrenceMove | null;
  title?: string;
  onPick: (dateStr: string) => void;
  initialFocus?: boolean;
}) {
  const selected = parseDay(move ? move.on : value);
  return (
    <div className="w-fit">
      {move && <p className="text-muted-foreground px-3 pt-2.5 text-xs">Just this one. The rest stay put.</p>}
      <Calendar
        mode="single"
        selected={selected}
        defaultMonth={selected ?? parseDay(todayStr)}
        onSelect={(date) => date && onPick(cellDay(date))}
        initialFocus={initialFocus}
        {...moveDays(move)}
      />
      {move && title && <TakenKey title={title} className="max-w-[244px] px-3 pb-2.5" />}
    </div>
  );
}
