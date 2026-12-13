'use client';

import { useMemo } from 'react';
import { Moon } from 'lucide-react';
import { usePlannerStore } from '@/lib/planner-store';
import { useOrganizeEnabled } from '@/lib/extension-gates';
import { useViewStore } from '@/lib/view-store';
import { seasonSuppressionOn } from '@/lib/season-boundaries';
import { toDateStr } from '@/lib/recurrence';
import { cn } from '@/lib/utils';
import { openContainer } from '@/lib/open-container';

/**
 * NOT MOUNTED since 2026-12-10: the date capsule dropped the season's line
 * (Kirby's pick B for paused things) and an off season now shows as a dashed
 * chip in the planner's season band (components/planner/planner-bands.tsx).
 * Kept, with its tests, until the band has been lived with.
 *
 * The day's suppression, or null when there is nothing to say: no season off
 * that hides anything on the selected date, or not in day scope. Shared by the
 * line below and by the date capsule's icon (components/notices/day-messages.tsx),
 * which shows a moon while this is non-null.
 *
 * `scope` overrides the view store for the phone, whose router draws a
 * clamped subset of the store's scopes (lib/phone-today.ts phoneView).
 */
export function useSeasonSuppression(scopeOverride?: 'day' | 'week') {
  const items = usePlannerStore((s) => s.items);
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const selectedDate = usePlannerStore((s) => s.selectedDate);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const storeScope = useViewStore((s) => s.scope);
  const scope = scopeOverride ?? storeScope;

  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateStr = toDateStr(selectedDate, tz);

  const suppression = useMemo(() => {
    if (seasons.length === 0) return null;
    return seasonSuppressionOn(dateStr, items, { userTimezone: tz, routines, seasons });
  }, [dateStr, items, routines, seasons, tz]);

  // Day scope only. In a week view `selectedDate` is one column of seven, so a
  // line reporting its suppression sits above six other days it is not about —
  // and those views already have the honest form of this, a boundary marker
  // drawn between the columns where the change actually happens.
  if (scope !== 'day' || !suppression) return null;
  return { dateStr, ...suppression };
}

/**
 * The day view's answer to "where did everything go?"
 *
 * The week grid can show a boundary, because it renders the days on either side
 * of it. A day view renders one column, so the change has nothing on screen to
 * be a change *from* — the honest thing it can say is the consequence rather
 * than the transition: this many items are not here, and this is what is
 * holding them.
 *
 * It renders on NO other day, which is the point. A season that is off and
 * hiding nothing gets no line; a paused item gets no line either, because that
 * was the user's own decision about that row and it already has a home in the
 * Paused section in Organize. Only work that vanished because of a decision
 * made somewhere ELSE — in the manager, weeks ago, or by a date rolling over —
 * earns an explanation here.
 *
 * Guilt-free law (overlap-blocks decision 1): muted, a moon, no warning colour,
 * no border, no count badge. It is a statement of where things are, not a
 * backlog notification.
 *
 * WHY IT IS NOT A DOCK NOTICE. The dock holds things the user has to ANSWER
 * (lib/dock-notices.ts). This is bound to a date — it changes as you arrow
 * through the week and means nothing without the date it is about — so it
 * belongs with the date. It lives in the date capsule's popover
 * (components/notices/day-messages.tsx), which shows a moon while there is
 * something to say. It used to be a line beside the capsule AND a line at the
 * top of the Schedule and List day views at once; Kirby asked for one place,
 * quiet until opened (2026-10-17).
 *
 * The words lead with the cause and end on the consequence: "Devlog is off,
 * so 5 items are hidden". They used to say the items were "away with" the
 * season, which read as a trip and named the effect before anyone knew why
 * (Kirby, 2026-10-23).
 *
 * Turning a scope back on lives on the group-header switch
 * (components/primitives/gate-switch.tsx) and in Organize's Paused section.
 */
export function SeasonNotice({
  className,
  scope,
}: {
  className?: string;
  scope?: 'day' | 'week';
}) {
  const organizeOn = useOrganizeEnabled();
  const suppression = useSeasonSuppression(scope);
  if (!suppression) return null;

  const { dateStr, seasons: off, hidden } = suppression;
  const names = off.map((p) => p.name).join(' and ');

  return (
    <button
      type="button"
      // The console is where this is undone, so the sentence that reports the
      // consequence is also the way back to the control that caused it — and it
      // lands on the season actually doing the hiding rather than on the list.
      // With several off, the first named is the one the sentence leads with.
      // The way back is the console, so with the console off this sentence
      // still REPORTS the suppression — which is the part that matters, since
      // rows are hidden either way — and simply stops being a button. The
      // season is unpaused from its own scope-rail entry meanwhile.
      //
      // It opens that season where containers open (Kirby, 2026-12-09:
      // Organize is the backup): the desktop's rail, whose ⋯ still reaches the
      // console, or the phone's container sheet.
      onClick={() => {
        if (organizeOn && off[0]) openContainer({ kind: 'season', id: off[0].id });
      }}
      data-container-opener={off[0] ? `season:${off[0].id}` : undefined}
      disabled={!organizeOn}
      data-testid="season-notice"
      data-date={dateStr}
      data-hidden-count={hidden}
      className={cn(
        'text-muted-foreground hover:text-foreground flex items-start gap-1.5 text-xs transition-colors',
        className
      )}
    >
      <Moon className="mt-px h-3 w-3 shrink-0" aria-hidden />
      {/* Wraps rather than truncating, like the Back today line beside it: the
          names are the message, and the popover has the height. */}
      <span className="min-w-0">
        {names} {off.length === 1 ? 'is' : 'are'} off, so {hidden}{' '}
        {hidden === 1 ? 'item is' : 'items are'} hidden
      </span>
    </button>
  );
}
