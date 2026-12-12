'use client';

import { useMemo, useRef } from 'react';
import { usePlannerStore } from '@/lib/planner-store';
import { useToday, formatShort } from '@/lib/collections';
import {
  goalCountdown,
  goalProgress,
  isAchieved,
  milestoneItemIds,
  milestoneTimeline,
  newMemberTaskShape,
  timeElapsed,
  type MilestoneRow,
} from '@/lib/goals';
import { isCheckinEligible, isCollectible, isMilestoneEligible } from '@/lib/item-registry';
import { isCancelled, isDoneOn } from '@/lib/verb-gates';
import { cn } from '@/lib/utils';
import { animateItemCheck } from '@/components/primitives/item-check';
import { InlineAddRow, daysToCopy } from '@/components/primitives/organizer-chips';
import { useWeekDotsFor, TodayGlyph } from '@/components/planner/schedule/schedule-views';
import { ItemMemberList, MEMBER_ROW_TRAILING_PAD_ROOMY } from '@/components/planner/organize/member-list';
import { useMemberActions } from '@/components/planner/organize/member-row-actions';
import { heldElsewhere } from '@/components/planner/organize/container-fields';
import { TodayBox, useTodayColumn } from '@/components/planner/routine-habits';
import { TaskBox } from '@/components/planner/project-tasks';
import type { Goal, GoalRole, Item } from '@/lib/planner-types';

const NOTHING_HIDDEN: ReadonlySet<string> = new Set();

type RoleKey = 'memberIds' | 'milestoneIds' | 'checkinIds';

/**
 * A goal's body, the path (Kirby's pick A, 2026-12-11): a time line (how far
 * through its dates, and how many milestones are behind it), the milestones
 * as dots on one line with the next one bold, then the check-ins with their
 * week's columns, as a routine's habits have, and the goal's tasks. Each list
 * has "Link existing" by its heading and an add row at its foot. The same body
 * in the rail's panel, Organize's pane and the goal's page.
 *
 * Membership writes always carry all three arrays: the write is then the same
 * whichever list was touched, and the same as create sends.
 */
export function GoalPath({
  goal,
  testPrefix,
  onOpenItem,
  band = true,
}: {
  goal: Goal;
  testPrefix: string;
  /** Where a title's plain click opens the item (the rail's container panel); else its page. */
  onOpenItem?: (item: Item) => void;
  /** The headings in the item panel's band dress, "Link existing" as an icon. */
  band?: boolean;
}) {
  const items = usePlannerStore((s) => s.items);
  const goals = usePlannerStore((s) => s.goals);
  const updateGoal = usePlannerStore((s) => s.updateGoal);
  const addTask = usePlannerStore((s) => s.addTask);
  const toggleTaskStatus = usePlannerStore((s) => s.toggleTaskStatus);
  const { todayStr } = useToday();
  const p = testPrefix;

  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const milestoneIds = useMemo(() => milestoneItemIds(goals ?? []), [goals]);
  const { achieved, total } = goalProgress(goal, itemsById);
  const timeline = milestoneTimeline(goal, itemsById, todayStr);
  const rowOf = new Map<string, MilestoneRow>(timeline.map((r) => [r.item.id, r]));

  const members = (patch: Partial<Record<RoleKey, string[]>>) =>
    updateGoal(goal.id, {
      memberIds: goal.memberIds,
      milestoneIds: goal.milestoneIds,
      checkinIds: goal.checkinIds,
      ...patch,
    });
  const without = (key: RoleKey) => (id: string) => members({ [key]: goal[key].filter((m) => m !== id) });
  const create = (role: GoalRole) => (title: string) =>
    addTask(newMemberTaskShape(role, title, todayStr) as never, { goalIds: [goal.id], goalRole: role });

  const week = useWeekDotsFor([...goal.checkinIds, ...goal.memberIds]);
  const milestoneControls = useMemberActions({
    ownerName: goal.name,
    onRemove: without('milestoneIds'),
    todayState: week.todayState,
    inline: true,
  });
  const checkinControls = useMemberActions({
    ownerName: goal.name,
    onRemove: without('checkinIds'),
    todayState: week.todayState,
    inline: true,
  });
  const memberControls = useMemberActions({
    ownerName: goal.name,
    onRemove: without('memberIds'),
    todayState: week.todayState,
    inline: true,
  });

  // Check-ins: today's first, each with its box; the week's columns beside.
  const checkins = goal.checkinIds.map((id) => itemsById.get(id)).filter((i): i is Item => !!i);
  const dueToday = checkins.filter((i) => week.todayState(i.id) !== undefined);
  const doneToday = dueToday.filter((i) => week.todayState(i.id) !== 'due').length;
  const wrapRef = useRef<HTMLDivElement>(null);
  const well = useTodayColumn(wrapRef, band, `${p}-checkin-member-rows`, checkins.map((c) => c.id).join(','));

  // Tasks: open first, as stored; done under a quiet line.
  const work = goal.memberIds.map((id) => itemsById.get(id)).filter((i): i is Item => !!i);
  const finished = (i: Item) => isDoneOn(i, todayStr) || isCancelled(i);
  const openWork = work.filter((i) => !finished(i));
  const doneWork = work.filter(finished);
  const live = work.filter((i) => !isCancelled(i));
  const liveDone = live.filter((i) => isDoneOn(i, todayStr)).length;

  return (
    <div className="flex flex-col gap-5">
      <GoalTimeLine goal={goal} achieved={achieved} total={total} todayStr={todayStr} testId={`${p}-time`} />

      <ItemMemberList
        openItems
        band={band}
        onOpenItem={onOpenItem}
        capped={false}
        label="Milestones"
        count={total > 0 ? `${achieved} of ${total}` : undefined}
        pickerHint="One-time items only. A repeating item never finishes."
        ownerId={goal.id}
        ownerName={goal.name}
        memberIds={goal.milestoneIds}
        members={timeline.map((r) => r.item)}
        hiddenIds={NOTHING_HIDDEN}
        testPrefix={`${p}-milestone`}
        eligible={(i) => isMilestoneEligible(i) && !heldElsewhere(goal, 'milestoneIds', i.id)}
        emptyPoolLabel="Nothing eligible yet. A milestone is a one-shot item."
        row={{
          leading: (item) => {
            const row = rowOf.get(item.id);
            const done = isAchieved(item);
            return (
              <button
                type="button"
                onClick={(e) => {
                  animateItemCheck(e.currentTarget, done);
                  toggleTaskStatus(item.id);
                }}
                data-testid={`${p}-milestone-check`}
                data-state={row?.state}
                aria-pressed={done}
                aria-label={done ? `Mark ${item.title} not reached` : `Mark ${item.title} reached`}
                title={done ? 'Milestone reached. Click to undo.' : 'Click to mark it reached.'}
                className="group/ms grid size-[18px] place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden
                  className={cn(
                    'block size-[9px] rounded-full transition-[background-color,box-shadow,transform] group-hover/ms:scale-125',
                    row?.state === 'achieved'
                      ? 'bg-primary'
                      : row?.state === 'next'
                        ? 'bg-foreground'
                        : 'bg-background shadow-[inset_0_0_0_1.5px_var(--muted-foreground)] opacity-80'
                  )}
                />
              </button>
            );
          },
          sub: (item) => milestoneSub(rowOf.get(item.id), todayStr),
          meta: () => ({ text: '', numeric: false }),
          metaWidth: 0,
          path: true,
          roomy: true,
          done: (item) => isAchieved(item) || isCancelled(item),
          ...milestoneControls,
        }}
        onChange={(ids) => members({ milestoneIds: ids })}
        footer={<InlineAddRow placeholder="Add milestone…" testIdPrefix={`${p}-new-milestone`} onAdd={create('milestone')} />}
      />

      <div ref={wrapRef} className="relative isolate">
        {well && (
          <div
            aria-hidden
            data-testid={`${p}-checkin-today-column`}
            className="bg-muted pointer-events-none absolute -z-10 rounded-[5px]"
            style={well}
          />
        )}
        <ItemMemberList
          openItems
          band={band}
          onOpenItem={onOpenItem}
          capped={false}
          label="Check-ins"
          count={dueToday.length > 0 ? `${doneToday} of ${dueToday.length} today` : undefined}
          pickerHint="Repeating items only. A check-in comes round again."
          ownerId={goal.id}
          ownerName={goal.name}
          memberIds={goal.checkinIds}
          members={checkins}
          hiddenIds={NOTHING_HIDDEN}
          testPrefix={`${p}-checkin`}
          eligible={(i) => isCheckinEligible(i) && !heldElsewhere(goal, 'checkinIds', i.id)}
          emptyPoolLabel="Nothing eligible yet. A check-in is a repeating item."
          lead={checkins.length > 0 ? week.header(MEMBER_ROW_TRAILING_PAD_ROOMY, { scrolls: false }) : undefined}
          row={{
            leading: (item) => {
              const state = week.todayState(item.id);
              return state ? (
                <TodayBox item={item} state={state} todayStr={todayStr} milestoneIds={milestoneIds} testPrefix={`${p}-checkin`} />
              ) : (
                <TodayGlyph item={item} state={state} todayStr={todayStr} />
              );
            },
            trailing: week.trailing,
            metaInTooltip: true,
            roomy: true,
            done: (item) => week.todayState(item.id) === 'done',
            ...checkinControls,
          }}
          onChange={(ids) => members({ checkinIds: ids })}
          footer={<InlineAddRow placeholder="Add weekly check-in…" testIdPrefix={`${p}-new-checkin`} onAdd={create('checkin')} />}
        />
      </div>

      <ItemMemberList
        openItems
        band={band}
        onOpenItem={onOpenItem}
        capped={false}
        label="Tasks"
        count={live.length > 0 ? `${liveDone} of ${live.length} done` : undefined}
        ownerId={goal.id}
        ownerName={goal.name}
        memberIds={goal.memberIds}
        members={[...openWork, ...doneWork]}
        hiddenIds={NOTHING_HIDDEN}
        testPrefix={`${p}-member`}
        // isCollectible AND not held in another of the goal's lists: a custom
        // `eligible` replaces the picker's default, so both are asked here.
        eligible={(i) => isCollectible(i) && !heldElsewhere(goal, 'memberIds', i.id)}
        divider={openWork.length > 0 && doneWork.length > 0 ? { beforeId: doneWork[0].id, label: 'Done' } : undefined}
        row={{
          leading: (item) => (
            <TaskBox
              item={item}
              state={week.todayState(item.id)}
              done={isDoneOn(item, todayStr)}
              todayStr={todayStr}
              milestoneIds={milestoneIds}
              testPrefix={`${p}-member`}
            />
          ),
          meta: (item) => {
            const day = (item as { startDate?: string }).startDate;
            if (!day) return { text: '', numeric: false };
            return { text: day === todayStr ? 'Today' : formatShort(day), numeric: day !== todayStr };
          },
          roomy: true,
          done: finished,
          ...memberControls,
        }}
        onChange={(ids) => members({ memberIds: ids })}
        footer={<InlineAddRow placeholder="Add task…" testIdPrefix={`${p}-new-member`} onAdd={create('member')} />}
      />
    </div>
  );
}

/**
 * A milestone's second line: its day, then what it is on the path. "next, in
 * 30 days" for the one to aim at; a late one is "still ahead of you", never
 * overdue (the guilt-free law).
 */
function milestoneSub(row: MilestoneRow | undefined, todayStr: string): string {
  if (!row) return '';
  const parts = [row.dateLabel];
  if (row.state === 'achieved') parts.push('reached');
  else if (row.state === 'dropped') parts.push('dropped');
  else if (row.state === 'next') {
    if (row.date && !row.late) {
      const left = daysToCopy(row.date.slice(0, 10), todayStr);
      parts.push(left === 'today' ? 'next, today' : `next, in ${left}`);
    } else parts.push(row.late ? 'next, still ahead of you' : 'next up');
  } else if (row.state === 'overdue') parts.push('still ahead of you');
  return parts.join(' · ');
}

/**
 * How far along, in one line: the milestones reached as the fill, today's
 * place in the goal's window as a hairline on the same track (two readings,
 * never blended), "1 of 4 milestones" under it and the days left at its end.
 * "on pace" only when the milestones are at least as far along as the time;
 * nothing is said when they are not. Nothing at all with no milestones and no
 * target.
 */
export function GoalTimeLine({
  goal,
  achieved,
  total,
  todayStr,
  testId,
}: {
  goal: Goal;
  achieved: number;
  total: number;
  todayStr: string;
  testId: string;
}) {
  const elapsed = timeElapsed(goal, todayStr);
  const countdown = goalCountdown(goal, todayStr);
  if (total === 0 && !countdown) return null;
  const fraction = total > 0 ? achieved / total : (elapsed ?? 0);
  const onPace = total > 0 && elapsed !== null && achieved / total >= elapsed && achieved > 0;
  const left = goal.targetOn ? daysToCopy(goal.targetOn, todayStr) : null;
  return (
    <div data-testid={testId} className="flex flex-col gap-1.5">
      {/* Its own element for the lime, never a parent's opacity (the accent rule). */}
      <div className="bg-muted relative h-1 w-full rounded-full">
        <div
          data-testid={`${testId}-fill`}
          className="bg-primary h-full rounded-full transition-[width] duration-300"
          style={{ width: `${Math.round(fraction * 100)}%` }}
        />
        {elapsed !== null && total > 0 && (
          <span
            aria-hidden
            data-testid={`${testId}-marker`}
            className="bg-foreground/70 absolute -top-[3px] h-2.5 w-[1.5px] rounded-full"
            style={{ left: `${Math.round(elapsed * 100)}%`, transform: elapsed >= 0.99 ? 'translateX(-100%)' : undefined }}
          />
        )}
      </div>
      <div className="text-muted-foreground flex justify-between gap-3 text-2xs">
        <span>
          {total > 0
            ? `${achieved} of ${total} ${total === 1 ? 'milestone' : 'milestones'}${onPace ? ' · on pace' : ''}`
            : 'No milestones yet'}
        </span>
        {left && (
          <span className="tabular-nums">
            {left === 'today' ? 'Target is today' : left.endsWith('past') ? left : `${left} left`}
          </span>
        )}
      </div>
    </div>
  );
}
