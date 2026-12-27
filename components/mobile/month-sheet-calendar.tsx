'use client';

import { useState } from 'react';
import { useSwipeable } from 'react-swipeable';
import { addMonths, format, isSameMonth, startOfMonth } from 'date-fns';
import { Calendar } from '@/components/ui/calendar';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Pick a month, sized for a thumb (Kirby, 2026-12-21: the desktop picker in a
 * phone sheet sat as a small grey box in the middle of the sheet).
 *
 * The month runs the sheet's full width on the paper, with no box of its own.
 * The month's name leads on the left at the sheet title's size, and the
 * arrows sit together on the right as 44px keys.
 * Every day is a 44px target. Six weeks always show, so the sheet never
 * changes height between months, and a sideways swipe across the days turns
 * the month as the arrows do. "This month" appears beside the name only while
 * you are away from it.
 */
export function MonthSheetCalendar({
  selected,
  weekStartsOn,
  onPick,
  month: shownMonth,
  onMonthChange,
  header = true,
  snug = false,
}: {
  /** None for a thing with no day yet: the month opens on today. */
  selected?: Date;
  weekStartsOn: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  onPick: (date: Date) => void;
  /** The month shown, when the caller holds it (the title menu's month line). */
  month?: Date;
  onMonthChange?: (month: Date) => void;
  /** False drops the name and arrows row, for a caller that draws its own. */
  header?: boolean;
  /** 36px rows, so six weeks fit in a menu grown inside a short sheet. */
  snug?: boolean;
}) {
  // Opens on the chosen day's month, not the current one (DayPicker takes
  // `today` as its first month otherwise).
  const [ownMonth, setOwnMonth] = useState(() => startOfMonth(selected ?? new Date()));
  const month = shownMonth ?? ownMonth;
  const setMonth = (next: Date | ((m: Date) => Date)) => {
    const value = typeof next === 'function' ? next(month) : next;
    if (onMonthChange) onMonthChange(value);
    else setOwnMonth(value);
  };
  const now = new Date();
  const away = !isSameMonth(month, now);

  const swipe = useSwipeable({
    onSwipedLeft: () => setMonth((m) => addMonths(m, 1)),
    onSwipedRight: () => setMonth((m) => addMonths(m, -1)),
    delta: 40,
    preventScrollOnSwipe: false,
    trackMouse: false,
  });

  return (
    <div className="w-full" {...swipe}>
      {header && (
        <div className="flex h-11 items-center">
          <span className="select-none pl-1 text-[17px] font-semibold tracking-tight" aria-live="polite">
            {format(month, 'MMMM yyyy')}
          </span>
          {away && (
            <button
              type="button"
              data-testid="mobile-calendar-this-month"
              onClick={() => setMonth(startOfMonth(now))}
              className="ml-1 flex h-11 items-center px-2 text-[13px] text-muted-foreground active:text-foreground"
            >
              This month
            </button>
          )}
          {/* Named as DayPicker names its own arrows, which these replace
              (tests/e2e/helpers/app.ts finds them by these words). */}
          <button
            type="button"
            aria-label="Go to the Previous Month"
            onClick={() => setMonth((m) => addMonths(m, -1))}
            className="ml-auto flex size-11 items-center justify-center rounded-full text-foreground active:bg-secondary"
          >
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            aria-label="Go to the Next Month"
            onClick={() => setMonth((m) => addMonths(m, 1))}
            className="flex size-11 items-center justify-center rounded-full text-foreground active:bg-secondary"
          >
            <ChevronRight className="size-5" />
          </button>
        </div>
      )}
      <Calendar
        mode="single"
        // A tap on the chosen day picks it again rather than clearing it.
        required
        selected={selected}
        month={month}
        onMonthChange={setMonth}
        weekStartsOn={weekStartsOn}
        fixedWeeks
        hideNavigation
        onSelect={(date) => {
          if (date) onPick(date);
        }}
        className="w-full bg-transparent p-0"
        classNames={{
          root: 'w-full',
          months: 'flex flex-col',
          month: 'flex w-full flex-col',
          month_caption: 'sr-only',
          weekdays: 'flex',
          weekday: 'flex-1 select-none pb-1 pt-1 text-center text-[12px] font-normal text-muted-foreground',
          week: 'flex w-full',
          day: cn('relative flex flex-1 select-none items-center justify-center p-0 text-center', snug ? 'h-9' : 'h-11'),
          day_button: cn('!min-w-0 !aspect-auto rounded-[10px] text-[15px] tabular-nums', snug ? '!h-9 !w-11' : '!size-10'),
          outside: 'text-muted-foreground/60 aria-selected:text-muted-foreground',
        }}
      />
    </div>
  );
}
