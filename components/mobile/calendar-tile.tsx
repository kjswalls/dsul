import { cn } from '@/lib/utils';

/**
 * D4s's date icon (round 9, Kirby's pick 2026-12-28): a tiny calendar page
 * at the bar icons' 18pt, a solid band across the top and the day's number
 * under it, as Apple's own calendar symbol draws it at this size (the month
 * can't be read here, so it isn't written). On today a lime square sits on
 * its corner, as in the dsul wordmark; any other day has none. Lime at full
 * strength, its own element, never faded.
 */
export function CalendarTile({ day, today, className }: { day: number; today: boolean; className?: string }) {
  return (
    <span aria-hidden data-today={today ? '' : undefined} className={cn('m-cal-tile', className)}>
      <span className="m-cal-tile-band" />
      <span className="m-cal-tile-day">{day}</span>
      {today && <span data-testid="calendar-tile-today" className="m-cal-tile-today" />}
    </span>
  );
}
