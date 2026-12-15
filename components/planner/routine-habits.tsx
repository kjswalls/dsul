'use client';

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { SkipForward } from 'lucide-react';
import { usePlannerStore } from '@/lib/planner-store';
import { useToday } from '@/lib/collections';
import { milestoneItemIds } from '@/lib/goals';
import { inactiveItemIdsOn } from '@/lib/active';
import { defaultWhen, newItemPayload } from '@/lib/new-item-shape';
import { foldBucket } from '@/lib/routine-fold';
import { ALL_DAYS, DAY_LETTER, DAY_PLURAL, daysLabel, ruleFor, weekOrder } from '@/lib/repeat-days';
import { cn } from '@/lib/utils';
import { ItemTick, animateItemCheck } from '@/components/primitives/item-check';
import { InlineAddRow } from '@/components/primitives/organizer-chips';
import { useWeekDotsFor, TodayGlyph } from '@/components/planner/schedule/schedule-views';
import { ItemMemberList, MEMBER_ROW_TRAILING_PAD_ROOMY } from '@/components/planner/organize/member-list';
import { useMemberActions, useVerbs } from '@/components/planner/organize/member-row-actions';
import { ROUTINE_TODAY_NEXT } from '@/lib/organize-copy';
import type { OccurrenceState } from '@/lib/container-schedule';
import type { Item, Routine } from '@/lib/planner-types';

/**
 * A routine's habits, in ONE list (Kirby's pick A, 2026-12-07).
 *
 * The routine page and the Organize pane used to draw every habit twice: a
 * "Today, in order" checklist to run through, and an "Items" list to manage
 * (week dots, reorder, pause, remove, Link existing). This is both: today's
 * habits first, in the routine's order, each with its checkbox and the first
 * open one marked "next"; the rest under a quiet "Not on today" line; and an
 * add row at the foot that makes a new habit already in the routine.
 *
 * Reordering still writes the routine's own order (`swapMembers` swaps two ids
 * in `routine.itemIds`, never positions in the list drawn), and only within one
 * side of the divider: two rows either side of it are not stored neighbours,
 * so swapping them would move each the wrong way once the list re-splits.
 */
export function RoutineHabits({
  routine,
  testPrefix = 'routine',
  onOpenItem,
  rail = false,
}: {
  routine: Routine;
  testPrefix?: string;
  /** Where a title's plain click opens the habit (the rail's container panel); else its page. */
  onOpenItem?: (item: Item) => void;
  /**
   * The rail's container panel (Kirby's pick C, 2026-12-11): the item panel's
   * dress. The heading is a band label with "Link existing" as an icon, today's
   * column of week dots sits in one soft well from the letters down, and there
   * is no progress bar, since the panel's title box fills as the habits do.
   */
  rail?: boolean;
}) {
  const items = usePlannerStore((s) => s.items);
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const goals = usePlannerStore((s) => s.goals);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const updateRoutine = usePlannerStore((s) => s.updateRoutine);
  const addHabit = usePlannerStore((s) => s.addHabit);
  const { todayStr } = useToday();
  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const milestoneIds = useMemo(() => milestoneItemIds(goals ?? []), [goals]);

  const week = useWeekDotsFor(routine.itemIds);
  const controls = useMemberActions({
    ownerName: routine.name,
    onRemove: (id) => updateRoutine(routine.id, { itemIds: routine.itemIds.filter((m) => m !== id) }),
    todayState: week.todayState,
    inline: true,
  });

  const byId = new Map(items.map((i) => [i.id, i]));
  const inOrder = routine.itemIds.map((id) => byId.get(id)).filter((i): i is Item => !!i);
  const onToday = inOrder.filter((i) => week.todayState(i.id) !== undefined);
  const offToday = inOrder.filter((i) => week.todayState(i.id) === undefined);
  const members = [...onToday, ...offToday];
  const nextId = onToday.find((i) => week.todayState(i.id) === 'due')?.id;
  const through = onToday.filter((i) => week.todayState(i.id) !== 'due').length;

  // Greyed: members not on the user's day right now, the resolver's own answer.
  const hiddenIds = inactiveItemIdsOn(items, todayStr, { userTimezone: tz, routines, seasons });

  const wrapRef = useRef<HTMLDivElement>(null);
  const well = useTodayColumn(wrapRef, rail, `${testPrefix}-member-rows`, members.map((m) => m.id).join(','));

  // The new habit's days (Kirby's pick C, 2026-12-12): daily unless the day
  // letters on the add row, shown only while it is in use, say otherwise.
  // Back to daily after each add, so a pick never lingers into the next one.
  const weekStart = usePlannerStore((s) => s.weekStartDay);
  const [newDays, setNewDays] = useState<number[]>(ALL_DAYS);
  const addNew = (title: string) => {
    const ctx = { container: 'routine' as const, role: 'items' as const };
    const daily = newDays.length === 7;
    const when = daily ? defaultWhen(ctx) : { kind: 'repeat' as const, ...ruleFor(newDays) };
    const payload = newItemPayload(ctx, title, when, foldBucket(routine), todayStr);
    addHabit(payload.data as never, { routineIds: [routine.id] });
  };

  return (
    <div ref={wrapRef} className="relative isolate">
      {well && (
        <div
          aria-hidden
          data-testid={`${testPrefix}-today-column`}
          className="bg-muted pointer-events-none absolute -z-10 rounded-[5px]"
          style={well}
        />
      )}
      <ItemMemberList
        openItems
        band={rail}
        onOpenItem={onOpenItem}
        capped={false}
        label="Habits"
        ownerId={routine.id}
        ownerName={routine.name}
        memberIds={routine.itemIds}
        members={members}
        hiddenIds={hiddenIds}
        testPrefix={testPrefix}
        orderable
        count={onToday.length > 0 ? `${through} of ${onToday.length} today` : undefined}
        lead={
          members.length > 0 ? (
            <>
              {onToday.length > 0 && !rail && (
                // Its own element, never a parent's opacity: the lime fill stays
                // at full strength (CLAUDE.md, the accent rule).
                <div className="bg-muted mb-1.5 h-1 overflow-hidden rounded-full" aria-hidden>
                  <div
                    data-testid={`${testPrefix}-habits-progress`}
                    className="bg-primary h-full rounded-full transition-[width] duration-200"
                    style={{ width: `${(through / onToday.length) * 100}%` }}
                  />
                </div>
              )}
              {week.header(MEMBER_ROW_TRAILING_PAD_ROOMY, { scrolls: false })}
            </>
          ) : undefined
        }
        divider={onToday.length > 0 && offToday.length > 0 ? { beforeId: offToday[0].id, label: 'Not on today' } : undefined}
        row={{
          leading: (item) => {
            const state = week.todayState(item.id);
            return state ? (
              <TodayBox item={item} state={state} todayStr={todayStr} milestoneIds={milestoneIds} testPrefix={testPrefix} />
            ) : (
              <TodayGlyph item={item} state={state} todayStr={todayStr} />
            );
          },
          badge: (item) =>
            item.id === nextId ? (
              <span data-testid={`${testPrefix}-habit-next`} className="text-muted-foreground shrink-0 text-2xs">
                {ROUTINE_TODAY_NEXT}
              </span>
            ) : null,
          trailing: week.trailing,
          metaInTooltip: true,
          roomy: true,
          done: (item) => week.todayState(item.id) === 'done',
          ...controls,
        }}
        onChange={(itemIds) => updateRoutine(routine.id, { itemIds })}
        footer={
          <InlineAddRow
            placeholder={rail ? 'Add habit…' : `Add a habit to ${routine.name}`}
            testIdPrefix={`${testPrefix}-new-habit`}
            onAdd={addNew}
            onCommitted={() => setNewDays(ALL_DAYS)}
            accessory={
              <NewHabitDays
                days={newDays}
                order={weekOrder(weekStart)}
                onChange={setNewDays}
                testId={`${testPrefix}-new-habit-days`}
              />
            }
          />
        }
      />
    </div>
  );
}

/**
 * Today's column of week dots as one soft well, from the day letters to the
 * last row (the rail's container panel). Measured, not laid out: the dots ride
 * each row's end and the letters a padded header, so the column's x is only
 * known once both are drawn. Nothing when the dots are hidden (a phone's width)
 * or the list is empty. A plain fill behind the rows, never an opacity over
 * them: a ticked box and a done dot are lime (CLAUDE.md, the accent rule).
 */
export function useTodayColumn(
  wrap: RefObject<HTMLDivElement | null>,
  on: boolean,
  rowsTestId: string,
  rowsKey: string
): CSSProperties | null {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const root = wrap.current;
    if (!on || !root) return;
    const measure = () => {
      const letter = root.querySelector<HTMLElement>('[data-week-today]');
      const rows = root.querySelector<HTMLElement>(`[data-testid="${rowsTestId}"]`);
      const w = root.getBoundingClientRect();
      const l = letter?.getBoundingClientRect();
      const r = rows?.getBoundingClientRect();
      if (!l || !r || l.width === 0) {
        setStyle((prev) => (prev ? null : prev));
        return;
      }
      // In layout pixels: a surface still scaling in (Organize's zoom) draws
      // its rects scaled, and the well is laid out unscaled inside it.
      const k = root.offsetWidth > 0 ? w.width / root.offsetWidth || 1 : 1;
      const next = {
        left: Math.round((l.left - w.left) / k - 2),
        width: Math.round(l.width / k + 4),
        top: Math.round((l.top - w.top) / k - 4),
        height: Math.round((r.bottom - l.top) / k + 2),
      };
      setStyle((prev) =>
        prev && prev.left === next.left && prev.width === next.width && prev.top === next.top && prev.height === next.height
          ? prev
          : next
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => ro.disconnect();
  }, [wrap, on, rowsTestId, rowsKey]);
  return on ? style : null;
}

/**
 * Today's checkbox on a member row: the item's own tick (useVerbs, the console
 * row's verb), so a counted habit steps, a skipped day unskips, and a page left
 * open past midnight refuses to write to a day it did not show.
 */
export function TodayBox({
  item,
  state,
  todayStr,
  milestoneIds,
  testPrefix,
}: {
  item: Item;
  state: OccurrenceState;
  todayStr: string;
  milestoneIds: ReadonlySet<string>;
  testPrefix: string;
}) {
  const v = useVerbs(item, state, todayStr, milestoneIds);
  return (
    <button
      type="button"
      disabled={!v.tick}
      onClick={(e) => {
        animateItemCheck(e.currentTarget, state === 'done');
        v.tick?.run();
      }}
      aria-label={v.tick?.label ?? item.title}
      data-testid={`${testPrefix}-habit-tick`}
      data-state={state}
      className={cn(
        'relative flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] inset-ring transition-[background-color,box-shadow] disabled:cursor-default',
        state === 'done'
          ? 'inset-ring-check-fill bg-check-fill shadow-[var(--check-shadow)]'
          : 'inset-ring-muted-foreground/45 bg-surface-3 hover:inset-ring-muted-foreground'
      )}
    >
      {state === 'done' && <ItemTick />}
      {state === 'skipped' && <SkipForward className="text-muted-foreground h-2.5 w-2.5" />}
    </button>
  );
}

/**
 * The add row's day letters: one toggle per weekday in the user's week order,
 * all on for daily. A word after them says what a pick makes ("Weekdays",
 * "Thu only"), and nothing at all while it is still daily (Kirby, 2026-12-12:
 * "Daily" should not sit there every time). The last day on stays on, since a
 * habit repeats on at least one day. Mousedown keeps the field's focus, so the
 * letters stay drawn and Enter still adds.
 */
function NewHabitDays({
  days,
  order,
  onChange,
  testId,
}: {
  days: number[];
  order: number[];
  onChange: (days: number[]) => void;
  testId: string;
}) {
  const daily = days.length === 7;
  return (
    <span data-testid={testId} className="flex items-center gap-2">
      <span role="group" aria-label="Repeats on" data-new-habit-days className="flex items-center gap-[3px]">
        {order.map((d) => {
          const on = days.includes(d);
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              aria-label={DAY_PLURAL[d]}
              title={`${on ? 'Turn off' : 'Turn on'} ${DAY_PLURAL[d]}`}
              data-day={d}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (on && days.length === 1) return;
                onChange(on ? days.filter((x) => x !== d) : [...days, d]);
              }}
              className={cn(
                'flex h-4 w-3.5 items-center justify-center rounded-[4px] text-(length:--text-2xs) font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring',
                on
                  ? 'bg-muted text-foreground inset-ring inset-ring-border'
                  : 'text-muted-foreground/60 hover:text-foreground',
              )}
            >
              {DAY_LETTER[d]}
            </button>
          );
        })}
      </span>
      {!daily && (
        // data-new-habit-days-label: hidden on the phone's routine page, where the
        // row is too narrow for both the field and "Mon Tue Wed Thu Fri Sat"
        // (globals.css); the lit letters already say which days.
        <span
          data-testid={`${testId}-label`}
          data-new-habit-days-label
          className="text-muted-foreground whitespace-nowrap text-2xs"
        >
          {daysLabel(days, order)}
        </span>
      )}
    </span>
  );
}
