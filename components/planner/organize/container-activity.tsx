'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Clock } from 'lucide-react';
import { PERSISTED_FOLD_KEYS, useViewStore } from '@/lib/view-store';
import { fetchItemEventsFor } from '@/lib/db';
import { formatShort, useToday } from '@/lib/collections';
import { addDaysStr } from '@/lib/container-schedule';
import { ACTIVITY_DAYS, activityDays, deriveActivity, type ActivityDay, type ActivityEvent } from '@/lib/container-activity';
import { usePlannerStore } from '@/lib/planner-store';
import { cn } from '@/lib/utils';
import type { Item } from '@/lib/planner-types';

/** Open or shut, one answer for every container on this device (view-store's fold list). */
// Kept across reloads: view-store's PERSISTED_FOLD_KEYS names it.
const ACTIVITY_FOLD_KEY = PERSISTED_FOLD_KEYS[0];

/**
 * Activity for a list of member ids, resolved against the store. For surfaces
 * (the sidebar panel, the goal page) that hold ids rather than items.
 */
export function ContainerActivityOf({ ids, testId }: { ids: readonly string[]; testId: string }) {
  const items = usePlannerStore((s) => s.items);
  const members = useMemo(() => {
    const byId = new Map(items.map((i) => [i.id, i]));
    return ids.map((id) => byId.get(id)).filter((i): i is Item => !!i);
  }, [ids, items]);
  return <ContainerActivity members={members} testId={testId} />;
}

/**
 * A container pane's Activity — what happened to its members lately, newest
 * first (lib/container-activity.ts says what counts and why it is only days).
 *
 * Recurring completions come from the store, so ticking a habit shows at once.
 * Creates and one-off completions come from `item_events`, re-read whenever
 * the member set or a member's status changes — and read twice: those rows are
 * written fire-and-forget AFTER the item write resolves, so a read at the
 * instant the store changed usually beats them there. A failed or absent fetch
 * leaves only the store's completions — never an error.
 * Nothing to show, no section: an empty "Activity" heading says nothing.
 *
 * Folded to one line (Kirby's pick B, 2026-12-12): "Activity · 24 done, 2
 * added in 2 weeks" with a tiny strip of the fortnight. Open, the strip is a
 * bar a day; a day picked shows what happened on it as chips. Open or shut is
 * remembered on this device for every container alike.
 */
export function ContainerActivity({
  members,
  testId,
}: {
  members: readonly Item[];
  testId: string;
}) {
  const { todayStr, tz } = useToday();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const ids = members.map((m) => m.id).join(',');
  const key = `${ids}|${members.map((m) => m.status).join(',')}`;

  useEffect(() => {
    let live = true;
    const list = ids ? ids.split(',') : [];
    // A day of slack past the window: deriveActivity cuts by the user's date.
    const since = new Date(Date.now() - (ACTIVITY_DAYS + 1) * 86_400_000).toISOString();
    const read = () =>
      Promise.resolve()
        .then(() => fetchItemEventsFor(list, since))
        .then((rows) => {
          if (live) setEvents(rows);
        })
        .catch(() => {
          // The feed is a courtesy — a failed read is a shorter feed.
        });
    void read();
    const again = setTimeout(() => void read(), 2000);
    return () => {
      live = false;
      clearTimeout(again);
    };
    // `key` carries the statuses; `ids` alone would miss a one-off ticked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const entries = useMemo(
    () => deriveActivity({ members, events, todayStr, tz, limit: Infinity }),
    [members, events, todayStr, tz]
  );
  const days = useMemo(() => activityDays(entries, todayStr), [entries, todayStr]);
  const open = useViewStore((s) => s.openRoutineFolds.includes(ACTIVITY_FOLD_KEY));
  const setOpen = useViewStore((s) => s.setRoutineFoldOpen);
  // The pick belongs to this member set: another container (the rail and the
  // goal page reuse one instance) starts again on its own latest busy day.
  const [pick, setPick] = useState<{ ids: string; date: string } | null>(null);
  const picked = pick?.ids === ids ? pick.date : null;
  const setPicked = (date: string) => setPick({ ids, date });
  if (entries.length === 0) return null;

  const done = entries.filter((e) => e.kind === 'completed').length;
  const added = entries.length - done;
  const summary = [done > 0 ? `${done} done` : null, added > 0 ? `${added} added` : null].filter(Boolean).join(', ');
  const most = Math.max(1, ...days.map((d) => d.completed.length + d.added.length));
  // The picked day, else the latest day anything happened.
  const latest = [...days].reverse().find((d) => d.completed.length + d.added.length > 0);
  const day = days.find((d) => d.date === picked) ?? latest ?? days[days.length - 1];

  const dayLabel = (d: string) =>
    d === todayStr ? 'Today' : d === addDaysStr(todayStr, -1) ? 'Yesterday' : formatShort(d);

  return (
    <section className="flex flex-col gap-2" data-testid={testId} data-open={open ? 'true' : 'false'}>
      <button
        type="button"
        aria-expanded={open}
        data-testid={`${testId}-toggle`}
        onClick={() => setOpen(ACTIVITY_FOLD_KEY, !open)}
        className="hover:bg-accent text-muted-foreground -mx-[7px] flex h-8 items-center gap-2 rounded-[6px] px-[7px] text-left text-xs"
      >
        <Clock className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          <span className="text-foreground font-medium">Activity</span>
          {' · '}
          {open ? 'last 2 weeks' : `${summary} in 2 weeks`}
        </span>
        {!open && <MiniStrip days={days} most={most} />}
        {open ? <ChevronDown className="size-3.5 shrink-0" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0" aria-hidden />}
      </button>

      {open && (
        <div className="flex flex-col gap-2">
          <div className="grid h-11 grid-cols-14 items-end gap-1" role="group" aria-label="Last 2 weeks">
            {days.map((d) => {
              const n = d.completed.length + d.added.length;
              const selected = d.date === day.date;
              return (
                <button
                  key={d.date}
                  type="button"
                  data-testid={`${testId}-day`}
                  data-date={d.date}
                  aria-pressed={selected}
                  aria-label={`${dayLabel(d.date)}: ${n === 0 ? 'nothing recorded' : `${n} ${n === 1 ? 'thing' : 'things'}`}`}
                  title={dayLabel(d.date)}
                  onClick={() => setPicked(d.date)}
                  className="group/day flex h-full items-end rounded-[3px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {/* Its own element for the lime, never a parent's opacity (the accent rule). */}
                  <span
                    aria-hidden
                    className={cn(
                      'block w-full rounded-[3px] transition-[height]',
                      n === 0 ? 'bg-muted h-1' : 'bg-primary group-hover/day:brightness-95',
                      selected && 'ring-foreground ring-[1.5px] ring-offset-1 ring-offset-background'
                    )}
                    style={n === 0 ? undefined : { height: `${Math.max(12, Math.round((n / most) * 100))}%` }}
                  />
                </button>
              );
            })}
          </div>
          <div className="text-muted-foreground flex justify-between text-2xs">
            <span>{formatShort(days[0].date)}</span>
            <span>Today</span>
          </div>
          <div className="border-border flex gap-2.5 border-t pt-2" data-testid={`${testId}-picked`}>
            <span className="text-muted-foreground w-[68px] shrink-0 pt-0.5 text-2xs">{dayLabel(day.date)}</span>
            <span className="flex min-w-0 flex-1 flex-wrap gap-1">
              {day.completed.length + day.added.length === 0 ? (
                <span className="text-muted-foreground pt-0.5 text-xs">Nothing recorded.</span>
              ) : (
                [...day.completed, ...day.added].map((e) => (
                  <span
                    key={`${e.kind}:${e.itemId}`}
                    data-testid={`${testId}-entry`}
                    data-kind={e.kind}
                    title={e.kind === 'completed' ? `Completed ${e.title}` : `Added ${e.title}`}
                    className="bg-secondary text-foreground inline-flex h-5 max-w-full items-center gap-1.5 rounded-[5px] px-1.5 text-2xs"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        e.kind === 'completed' ? 'bg-primary' : 'shadow-[inset_0_0_0_1.2px_var(--muted-foreground)]'
                      )}
                    />
                    <span className="truncate">{e.title}</span>
                    <span className="sr-only">{e.kind === 'completed' ? ', done' : ', added'}</span>
                  </span>
                ))
              )}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

/** The folded line's two weeks, a 2px bar a day: just enough to see a rhythm. */
function MiniStrip({ days, most }: { days: ActivityDay[]; most: number }) {
  return (
    <span aria-hidden className="hidden h-3.5 shrink-0 items-end gap-[2px] sm:flex">
      {days.map((d) => {
        const n = d.completed.length + d.added.length;
        return (
          <span
            key={d.date}
            className={cn('block w-1 rounded-[1px]', n === 0 ? 'bg-muted h-[2px]' : 'bg-primary')}
            style={n === 0 ? undefined : { height: `${Math.max(25, Math.round((n / most) * 100))}%` }}
          />
        );
      })}
    </span>
  );
}
