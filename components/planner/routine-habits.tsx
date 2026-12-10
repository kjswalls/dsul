'use client';

import { useMemo } from 'react';
import { SkipForward } from 'lucide-react';
import { usePlannerStore } from '@/lib/planner-store';
import { useToday } from '@/lib/collections';
import { milestoneItemIds } from '@/lib/goals';
import { inactiveItemIdsOn } from '@/lib/active';
import { defaultWhen, newItemPayload } from '@/lib/new-item-shape';
import { foldBucket } from '@/lib/routine-fold';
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
}: {
  routine: Routine;
  testPrefix?: string;
  /** Where a title's plain click opens the habit (the rail's container panel); else its page. */
  onOpenItem?: (item: Item) => void;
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

  const addNew = (title: string) => {
    const ctx = { container: 'routine' as const, role: 'items' as const };
    const payload = newItemPayload(ctx, title, defaultWhen(ctx), foldBucket(routine), todayStr);
    addHabit(payload.data as never, { routineIds: [routine.id] });
  };

  return (
    <ItemMemberList
      openItems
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
            {onToday.length > 0 && (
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
            {week.header(MEMBER_ROW_TRAILING_PAD_ROOMY)}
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
          placeholder={`Add a habit to ${routine.name}`}
          testIdPrefix={`${testPrefix}-new-habit`}
          onAdd={addNew}
        />
      }
    />
  );
}

/**
 * Today's checkbox on a member row: the item's own tick (useVerbs, the console
 * row's verb), so a counted habit steps, a skipped day unskips, and a page left
 * open past midnight refuses to write to a day it did not show.
 */
function TodayBox({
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
