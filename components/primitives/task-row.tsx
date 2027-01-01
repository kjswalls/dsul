'use client';

import { useShallow } from 'zustand/react/shallow';
import { memo, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, useMemo } from 'react';
import { ArrowDown, ArrowUp, Trash2, Minus, Plus, SkipForward, Redo2, Undo2,
  Flag,
  Repeat,
} from 'lucide-react';
import { useDraggable, type DraggableAttributes, type DraggableSyntheticListeners } from '@dnd-kit/core';
import { ItemContextMenu, ItemMenuRow } from '@/components/planner/item-context-menu';
import { useToday } from '@/lib/collections';
import { useMovable, useReorder } from '@/components/primitives/reorder-section';
import { isApplePlatform } from '@/lib/commands/keys';
import { DoStuffMark } from '@/components/sidebar/do-stuff-mark';
import { Button } from '@/components/ui/button';
import { usePlannerStore } from '@/lib/planner-store';
import { openContainer } from '@/lib/open-container';
import { sameContainerName } from '@/lib/container-registry';
import { useAwayStore } from '@/lib/away-store';
import { goalRolesByItem, milestoneItemIds } from '@/lib/goals';
import { canMoveToNextDay, canReschedule as canRescheduleItem, canSendToBraindump, formatTargetDay, dayWord, movedFrom, movesByOccurrence, occurrenceMove, nextDayLabel, nextDayTarget } from '@/lib/row-moves';
import { RowControl, RowControlDivider, RowControlGroup } from '@/components/primitives/row-control';
import { RescheduleControl } from '@/components/primitives/reschedule-control';
import { RowTitleText } from '@/components/primitives/row-title-text';
import { StepProgress } from '@/components/primitives/step-progress';
import { RowRenameInput } from '@/components/primitives/row-rename-input';
import { isRenaming, startRename, useRenameStore } from '@/lib/item-rename';
import { useGoalsForDisplay, useStreaksEnabled } from '@/lib/extension-gates';
import { getItemTypeConfig } from '@/lib/item-registry';
import { deleteConfirmRequest } from '@/lib/item-verbs';
import { useUIStore, openEditFor } from '@/lib/ui-store';
import { useSelectionStore, rangeIds } from '@/lib/selection-store';
import { useScheduleSheet } from '@/lib/schedule-sheet-store';
import { useIsMobile } from '@/hooks/use-mobile';
import { useReached } from '@/hooks/use-reached';
import { useBraindumpArrows } from '@/hooks/use-braindump-arrows';
import { SwipeRow } from '@/components/mobile/swipe-row';
import { SelectMark } from '@/components/mobile/select-mark';
import { RowReplayNote, useRowReplayNote } from '@/components/primitives/row-replay-note';
import { isRecurring, isCompletedOnDate, isSkippedOnDate, toDateStr } from '@/lib/recurrence';
import { suppressionLabel, suppressionReason } from '@/lib/active';
import { setHoveredItemRef } from '@/lib/hovered-item';
// One definition of what a tick means, shared with the Zen room — see lib/item-toggle.ts.
import { toggleHabitDone, toggleTaskDone } from '@/lib/item-toggle';
import {
  AgentPill,
  PrepDot,
  PriorityGlyph,
  RailTooltip,
  useQuietTip,
  StreakFlame,
  MetaText,
  ROW_META,
  TagDot,
  DayDots,
  formatDuration,
  formatDurationLong,
} from '@/components/primitives/pills';
import { PrepWorking } from '@/components/ai/ai-work-badge';
import type { Task, HabitItem, HabitStatus, Item } from '@/lib/planner-types';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { ItemTick, animateItemCheck } from '@/components/primitives/item-check';

/**
 * Canonical item row (components/primitives): checkbox + Inter Medium title +
 * trailing pills + hover controls. Contexts:
 *   braindump — minimal metadata, tasks draggable
 *   bucket    — full pills + unschedule/skip controls, date-aware completion
 * Draggable id = item id per lib/dnd/CONTRACT.md; habits are not drag
 * sources (parity with the old timeline).
 *
 * (History: the waiting tray's triage list, deleted in ghost rows phase 2, shipped a THIRD row shape.)
 * It couldn't reuse this one — it needs a date/age column this rail doesn't
 * have, a fixed 30px height (this row's py-1.5 + line-clamp-2 is taller, and
 * height is the entire point of that feature), no useDraggable (it renders in a
 * portal), and title-only click-to-edit (whole-row click competes with the
 * triage gesture). The convergence is a `context: 'triage'` variant here:
 * optional age column, single-line title, drag opt-out, click target on the
 * title. Owed, not done.
 */

// `HabitItem`, not the legacy `Habit`: the store holds items, and since 039 the
// two shapes disagree about the container field (`project` vs `group`).
export type RowItem = { itemType: 'task'; item: Task } | { itemType: 'habit'; item: HabitItem };

interface TaskRowProps {
  row: RowItem;
  context?: 'braindump' | 'bucket';
  density?: 'default' | 'compact';
  /** The day this row is rendered for (week columns); defaults to the selected day. */
  date?: Date;
  /**
   * The braindump's own trailing control, at the row's right edge after the
   * hover capsule: Do stuff's lane chip (components/sidebar/do-stuff.tsx), or the
   * day a vacation task was due (braindump.tsx).
   * Drawn only in the braindump, where the quiet rail is gated off and the
   * edge is free.
   */
  trailing?: React.ReactNode;
}

/** How long the title's fade runs before the hover controls, in px. */
const TITLE_FADE_PX = 24;

/**
 * Move up / Move down in the row's right-click menu (drag to reorder's
 * no-drag twin). A component so the platform is read when the menu opens,
 * never during a server render.
 */
function MoveMenuRows({ id }: { id: string }) {
  const reorder = useReorder();
  const up = reorder?.step(id, -1);
  const down = reorder?.step(id, 1);
  const alt = isApplePlatform() ? '⌥' : 'Alt+';
  return (
    <>
      {up && <ItemMenuRow icon={<ArrowUp className="size-3.5" />} label="Move up" detail={`${alt}↑`} testId="item-menu-move-up" onSelect={up} />}
      {down && <ItemMenuRow icon={<ArrowDown className="size-3.5" />} label="Move down" detail={`${alt}↓`} testId="item-menu-move-down" onSelect={down} />}
    </>
  );
}

type RowDrag = ReturnType<typeof useDraggable>;

/**
 * The drag source, and nothing else. dnd-kit re-renders every useDraggable
 * caller whenever its context changes: once more as the planner mounts (the
 * droppables registering) and at every move of a drag. In the row itself that
 * re-rendered every row's whole subtree, menus and tooltips included, a second
 * full pass over the list each time the planner opened (Kirby, 2026-12-11,
 * "going back to the planner is slow"). Here it costs this shell, and the row
 * below re-renders only when its own props change: dnd-kit keeps attributes,
 * listeners and setNodeRef stable, and transform is null until it is dragged.
 */
export function TaskRow(props: TaskRowProps) {
  const drag: RowDrag = useDraggable({ id: props.row.item.id });
  // The day on screen, for a row that was not handed one. A braindump row takes
  // it a beat late: it draws the same on nearly every day, and a hundred of
  // them redrawn in the same breath held up the day being turned to.
  const selected = usePlannerStore((s) => (props.date ? null : s.selectedDate));
  const settled = useDeferredValue(selected);
  // Asked on every render of the list, and handed down, so a row left on screen
  // past midnight still learns the day turned.
  const { todayStr } = useToday();
  const rowDate = props.date ?? (props.context === 'braindump' ? settled : selected) ?? selected!;
  return (
    <TaskRowBody
      {...props}
      rowDate={rowDate}
      todayStr={todayStr}
      dragAttributes={drag.attributes}
      dragListeners={drag.listeners}
      setDragNodeRef={drag.setNodeRef}
      dragTransform={drag.transform}
      isDragging={drag.isDragging}
    />
  );
}

/**
 * The same row, though its wrapper is new: the views build `{itemType, item}`
 * and the week's dates afresh on every render, and compared by identity a tick
 * on one row redrew all of them.
 */
function sameRow(a: TaskRowBodyProps, b: TaskRowBodyProps): boolean {
  const keys = Object.keys({ ...a, ...b }) as (keyof TaskRowBodyProps)[];
  return keys.every((k) => {
    if (k === 'row') return a.row.item === b.row.item && a.row.itemType === b.row.itemType;
    if (k === 'rowDate') return a.rowDate.getTime() === b.rowDate.getTime();
    return Object.is(a[k], b[k]);
  });
}

type TaskRowBodyProps = Omit<TaskRowProps, 'date'> & TaskRowDragProps;

type TaskRowDragProps = {
  /** The day the row is drawn for. */
  rowDate: Date;
  todayStr: string;
  dragAttributes: DraggableAttributes;
  dragListeners: DraggableSyntheticListeners;
  setDragNodeRef: RowDrag['setNodeRef'];
  dragTransform: RowDrag['transform'];
  isDragging: boolean;
};

const TaskRowBody = memo(function TaskRowBody({
  row,
  context = 'bucket',
  density = 'default',
  rowDate,
  todayStr,
  trailing,
  dragAttributes: attributes,
  dragListeners: listeners,
  setDragNodeRef: setNodeRef,
  dragTransform: transform,
  isDragging,
}: TaskRowBodyProps) {
  const {
    toggleTaskStatus,
    toggleHabitStatus,
    setItemSkipped,
    deleteTask,
    deleteHabit,
    unscheduleTask,
    moveTaskToDate,
    moveItemDay,
    getProjectColor,
    userTimezone,
    routines,
    seasons,
    goals,
  } = usePlannerStore(
    // getProjectColor reads `projects`, so the pick carries it.
    useShallow((s) => ({ toggleTaskStatus: s.toggleTaskStatus, toggleHabitStatus: s.toggleHabitStatus, setItemSkipped: s.setItemSkipped, deleteTask: s.deleteTask, deleteHabit: s.deleteHabit, unscheduleTask: s.unscheduleTask, moveTaskToDate: s.moveTaskToDate, moveItemDay: s.moveItemDay, getProjectColor: s.getProjectColor, userTimezone: s.userTimezone, routines: s.routines, seasons: s.seasons, goals: s.goals, projects: s.projects }))
  );
  const away = useAwayStore((s) => s.periods);
  const confirm = useUIStore((s) => s.confirm);
  const isMobile = useIsMobile();
  const arrows = useBraindumpArrows();
  const { item, itemType } = row;
  const isTask = itemType === 'task';
  const task = isTask ? (item as Task) : null;
  const habit = !isTask ? (item as HabitItem) : null;
  const inBraindump = context === 'braindump';
  const compact = density === 'compact';

  // Selected == in the multi-select set. A plain click both opens the row in the
  // editor AND selects it (see handleRowClick), so the persistent highlight this
  // drives is also the "current / open row" indicator — it replaces the old
  // editor-open pulse dot. Boolean selector so only the toggled row re-renders.
  // (The pulse dot is deliberately gone for now; it will return as the signal
  // that OpenClaw/Beacon is working an item.)
  const isMultiSelected = useSelectionStore((s) => s.selectedIds.has(item.id));
  // The phone's selecting mode: the checkbox becomes a round select mark and a
  // tap anywhere adds or removes the row (SwipeRow takes the taps).
  const selecting = useSelectionStore((s) => s.selecting) && isMobile;
  // The list this row can be put in order within, if any (drag to reorder).
  const reorder = useReorder();
  const { movable, hasPeers } = useMovable(item.id);
  // The hover buttons are drawn when the row is first reached (hooks/use-reached.ts).
  const { reached: controlsIn, reach } = useReached();

  const timezone = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateStr = toDateStr(rowDate, timezone);
  // In-place rename (lib/item-rename.ts): only the row drawn for this day.
  const renaming = useRenameStore((s) => isRenaming(s, item.id, dateStr));

  /**
   * The date this row's SUPPRESSION is resolved at — not always `dateStr`.
   *
   * A grid column asks about its own day. The braindump asks about today and
   * nothing else: it carries no date of its own (locked decision 3 — every
   * non-date-scoped surface resolves at today, never at the navigable
   * selectedDate), and its own two passes already do exactly that.
   *
   * `date` is optional and every braindump call site omits it, so without this
   * the row fell through to `selectedDate` and disagreed with the section it was
   * sitting in: walk the canvas to a September the user is merely browsing and a
   * live task in the working list greys itself and claims "Hidden with your
   * Summer season", while a genuinely paused row under the Paused heading
   * brightens because its resume date has passed on the day being looked at.
   * Neither has anything to do with what the user did.
   */
  const suppressionDate = inBraindump ? todayStr : dateStr;

  /**
   * This row to the cached → fresh settle (lib/settle.ts): its day and its
   * item, so one habit in seven week columns is seven rows, and a row that
   * changed group is found again in its new one. Both variants carry it, so a
   * row skipped on another device swaps shape in place rather than leaving
   * and arriving. The braindump keys on the item alone: it has no day of its
   * own, and its `dateStr` is just the selected day, which says nothing about
   * the row.
   */
  const settleKey = `${inBraindump ? '' : dateStr}|${item.id}`;
  // An edit made on the cached planner that the fresh data did not keep: a
  // line under the title for a few seconds (components/primitives/row-replay-note.tsx).
  const replayNote = useRowReplayNote(item.id, settleKey);

  /**
   * Is this row's work set aside on the day it is rendered for?
   *
   * Asked per row rather than threaded down from a caller, because a week column
   * and the braindump ask different questions and only the row knows which one
   * it is. Cheap enough to ask per row: `isItemActiveOn` walks this item's
   * paths, not the whole store, and there are a handful of containers.
   *
   * The open-loop variant is deliberately NOT used: a habit ticked before its
   * routine was paused still renders (the history rule), and it is still set
   * aside. Greying it says so; hiding it would rewrite the past.
   *
   * Greyed and NOT struck through, which is the distinction the manager's member
   * list already draws: struck through means done, and this is not done, it is
   * put down.
   *
   * `suppressionReason` rather than `isItemActiveOn`: it returns null on exactly
   * the same condition, and the non-null answer is the tooltip.
   */
  const suppression = suppressionReason(item as Item, suppressionDate, {
    userTimezone: timezone,
    routines,
    seasons,
    away,
  });
  // A habit set aside in the braindump (lib/braindump-habits.ts) is a row of
  // that list like any other, not greyed (Kirby, 2026-12-21): opening it says
  // it is paused.
  const setAsideHere = inBraindump && suppression?.kind === 'paused' && !suppression.until;
  const suppressed = !!suppression && !setAsideHere;

  // The registry name + config for this item's type, resolved once. The
  // projected Task/Habit doesn't type its own discriminator — the store's
  // projections are filters, not maps, so `type`/`customType` survive at
  // runtime — hence the cast. This drives the delete-confirm copy, the
  // data-item-type attribute and the identity column's tooltip, all of which
  // used to resolve it separately.
  const projected = item as { type?: string; customType?: string };
  const typeName = projected.type === 'custom' ? projected.customType! : itemType;
  const typeConfig = getItemTypeConfig(typeName);

  // The goal roles this item holds, in LIVE goals only — an achieved goal's
  // milestone is history, and a row should not still wear a flag for work that
  // is finished. Built per row rather than threaded down: the index is O(goals)
  // over a handful of containers, and threading it would mean touching every
  // one of this row's callers for a glyph.
  //
  // Handed the goals the DISPLAY may read, which is an empty list while the
  // Goals extension is off — so the glyph disappears and the row itself is
  // untouched. That asymmetry is the aspire contract: a goal may add a mark to
  // a row and may never take the row away (lib/container-registry.ts).
  const displayGoals = useGoalsForDisplay(goals);
  const streaksOn = useStreaksEnabled();
  const roles = useMemo(
    () => goalRolesByItem(displayGoals).get(item.id)?.filter((r) => r.role !== 'member') ?? [],
    [displayGoals, item.id],
  );

  // Effective per-date status
  const taskRecurring = task ? isRecurring(task) : false;
  const taskDone = task ? (taskRecurring ? isCompletedOnDate(task, dateStr) : task.status === 'completed') : false;
  const habitDoneOnDate = habit ? habit.completedDates.includes(dateStr) : false;
  const habitSkipped = habit ? (habit.skippedDates ?? []).includes(dateStr) : false;
  const habitCount = habit ? ((habit.dailyCounts ?? {})[dateStr] ?? 0) : 0;
  const habitStatus: HabitStatus = habitSkipped ? 'skipped' : habitDoneOnDate ? 'done' : 'pending';
  const habitEffectiveCount = habitDoneOnDate ? habitCount || habit?.timesPerDay || 1 : habitCount;
  const completed = isTask ? taskDone : habitStatus === 'done';
  // Recurrence, not type — a recurring TASK reaches the braindump the same
  // way a recurring HABIT would (registry: habit.braindumpEligible is
  // false, so habits don't reach this list today, but tasks can and do
  // recur). `completed` above is already correctly per-date (completedDates,
  // never scalar status — see the CLAUDE.md note on recurring items), so
  // this isn't a data bug; it's that the braindump has no date column of its
  // own, so a recurring item's title going gray-and-struck-through there
  // reads as "permanently done" instead of "done today" (issue #181). The
  // grid views (context 'bucket') render each row under an explicit date,
  // where that same signal is unambiguous, so the suppression is scoped to
  // the sidebar only.
  const itemRecurring = isTask ? taskRecurring : habit ? isRecurring(habit) : false;
  const suppressCompletedLook = inBraindump && itemRecurring;

  // Skipping is a registry capability on a recurring occurrence, not a habit
  // privilege (#194). Habits satisfy both halves by construction, so this is
  // exactly the old `habit && skipped` test widened to recurring tasks and to
  // recurring custom types — no new branch, one predicate.
  const skippable = typeConfig.skippable && itemRecurring;
  const skipped = skippable && isSkippedOnDate(item, dateStr);
  /**
   * The date a skip is written against is the date the ROW is drawn for, not
   * the globally selected day. In a week column those differ, and using the
   * selected day there wrote the skip onto a day the user was not looking at —
   * so the row it was aimed at never minimized.
   *
   * Every per-date write in this row now uses `rowDate` for the same reason —
   * see handleTaskToggle / handleHabitToggle below.
   */
  const setSkipped = (next: boolean) => setItemSkipped(item.id, next, rowDate);

  // Put-it-off verbs (lib/row-moves.ts). Milestones from the RAW goals, not the
  // display list: that one is empty while the Goals extension is off, and this
  // is a write gate, not a mark.
  const milestoneIds = useMemo(() => milestoneItemIds(goals ?? []), [goals]);
  const nextDay = nextDayTarget(dateStr, todayStr);
  // A repeating item's put-off verbs move the one occurrence drawn here
  // (lib/day-moves.ts); a one-off's move its own date.
  const turn = inBraindump ? null : occurrenceMove(item, itemType, dateStr, todayStr);
  const canNextDay = !inBraindump && (turn ? turn.allows(nextDay) : canMoveToNextDay(item, itemType, dateStr));
  const moveRow = (day: string) => (turn ? moveItemDay(item.id, turn.from, day) : moveTaskToDate(item.id, day));
  const cameFrom = inBraindump ? null : movedFrom(item, itemType, dateStr);
  const canBraindump = !inBraindump && canSendToBraindump(item, itemType, dateStr, milestoneIds);
  // Reschedule is the next-day carry's gate with the day left open. Unlike the
  // carry it is offered in the braindump too, where it reads "Schedule".
  const canReschedule = movesByOccurrence(item, itemType)
    ? turn !== null
    : canRescheduleItem(item, itemType, dateStr);
  // The calendar is open: pins the hover cluster visible, or the trigger would
  // fade out from under the picker as the pointer crosses onto it.
  const [picking, setPicking] = useState(false);
  // The desktop hover cluster renders on every non-braindump row (Delete is
  // always in it), so this is also "does the title need its fade".
  const hasHoverControls = !inBraindump && !isMobile;
  // A quiet row: the phone's day rows show the box and the title, and
  // nothing else that only describes the item (Kirby's C1 "Quiet rows",
  // 2026-12-15). No ⋯ key (the long-hold peek and the swipes carry the verbs,
  // the peek's More opens the old action sheet), no project dot, no priority
  // bars, no length, no goal flag: the item's page shows all of those. What
  // the row's own state needs stays (a multi-count habit's n/target and its
  // stepper, a habit's steps, the agent's pill, the Streaks flame where that
  // extension is on).
  const quiet = isMobile && !inBraindump;

  // Multi-count habits (timesPerDay > 1). Progress reads as a fill rising
  // inside the 16px checkbox; the -/+ stepper lives in the trailing rail. The
  // leading slot therefore holds one 16px checkbox on EVERY row in EVERY state,
  // so hovering a habit never re-measures the row and the title never shifts.
  const multiTarget = habit?.timesPerDay && habit.timesPerDay > 1 ? habit.timesPerDay : 0;
  const multiPartial = multiTarget > 0 && habitEffectiveCount > 0 && !completed;
  const multiPct = multiTarget > 0 ? Math.min(100, Math.round((habitEffectiveCount / multiTarget) * 100)) : 0;

  // The CLASSIFY axis — one identity per item, whatever its type (039),
  // rendered as a color dot + name in the trailing rail.
  const tagName = item.project;
  const tagColor = tagName ? getProjectColor(tagName) : undefined;
  // The tag opens its project in the right rail (lib/open-container.ts), on
  // the desktop, where the rail is. Resolved by name, case folded.
  const tagProjectId = usePlannerStore((s) =>
    tagName && !isMobile ? s.projects.find((p) => sameContainerName('project', p.name, tagName))?.id : undefined
  );

  // Both tasks and habits are drag sources now (habits can be dropped onto
  // the schedule grid / buckets — see lib/dnd/CONTRACT.md).
  // useDraggable is the TaskRow shell's (above), passed in.
  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;

  // Full-row drag: after a drop, the browser fires a click on the row — swallow
  // it so a drag never opens the edit dialog. Cleared on a macrotask because a
  // drop outside the row fires no click at all (naive clear-in-onClick would
  // swallow the NEXT legitimate click).
  const wasDraggedRef = useRef(false);
  useEffect(() => {
    if (isDragging) {
      wasDraggedRef.current = true;
      return;
    }
    if (wasDraggedRef.current) {
      const t = setTimeout(() => {
        wasDraggedRef.current = false;
      }, 0);
      return () => clearTimeout(t);
    }
  }, [isDragging]);

  /**
   * Completion is written against `rowDate` — the day this row is DRAWN for —
   * not the store's selectedDate.
   *
   * The two are the same thing in day views (rowDate falls back to
   * selectedDate), but a week column passes its own `date`, and reading the
   * per-date state from one day while writing it to another is a straight
   * mismatch: the checkbox above already computes `taskDone` from
   * `dateStr` (= rowDate), so ticking Thursday's row used to mark Tuesday and
   * leave Thursday's box empty. Same rule the skip write follows (#194) and the
   * schedule block / project block already follow.
   *
   * `undefined` for a NON-recurring task is deliberate and unchanged: a one-off
   * task has no per-date dimension at all — it carries a scalar status — so the
   * store must not be handed a date it would resolve and ignore.
   */
  const handleTaskToggle = () =>
    task && toggleTaskDone(task, { date: rowDate, dateStr }, { toggleTaskStatus, toggleHabitStatus });

  /** One step up; landing on the target marks the habit done. */
  const handleHabitIncrement = () => {
    if (!habit || multiTarget === 0) return;
    const next = habitEffectiveCount + 1;
    if (next >= multiTarget) toggleHabitStatus(habit.id, 'done', multiTarget, rowDate);
    else toggleHabitStatus(habit.id, 'pending', next, rowDate);
  };

  /**
   * Checkbox semantics, which are binary: checked or not. Below target a click
   * counts up, but AT target a click clears the day entirely rather than
   * stepping down to target-1 — unchecking a box should mean "I didn't do this",
   * and landing on 2/3 means neither done nor undone. Stepping down by one is
   * what the trailing `−` control is for; the two affordances stay distinct.
   * The store logs this as "Reset habit", and it's undoable.
   */
  const handleHabitToggle = () => {
    if (!habit) return;
    toggleHabitDone(habit, { date: rowDate, dateStr }, { toggleTaskStatus, toggleHabitStatus });
  };

  const handleDelete = () => {
    // Registry copy so custom-type rows say "Delete goal?", not "Delete task?".
    confirm(
      deleteConfirmRequest(item, typeName, () => (isTask ? deleteTask(item.id) : deleteHabit(item.id)))
    );
  };

  // A plain click both SELECTS this row (replacing the selection) and opens it
  // in the editor — the persistent highlight is the "current row" indicator.
  // Cmd/Ctrl adds/removes a row from a multi-selection WITHOUT opening it, and
  // Shift extends a range from the anchor (DOM order == visual order, no
  // virtualization). The wasDragged guard keeps a drop from firing a click.
  /*
   * The title under the hover controls. The controls sit at one x on every row
   * (pinned to the rail's left edge) and overlap the end of a long title, so on
   * hover the title fades out just before them instead of running under the
   * capsule. How far it has to fade depends on this row's title width and how
   * many controls it has, so it is measured when the row is entered or focused
   * and handed to CSS as a mask (--title-mask); `none` when nothing overlaps.
   *
   * The same measurement answers "is any of the title hidden" — clamped, or
   * under the controls — which is when hovering the title shows it whole, the
   * way the Claude sidebar does. A title that fits gets no tooltip.
   */
  const titleRef = useRef<HTMLParagraphElement>(null);
  const clusterRef = useRef<HTMLSpanElement>(null);
  const [titleHidden, setTitleHidden] = useState(false);
  const titleTip = useQuietTip();
  const rowHovered = useRef(false);
  const measureTitle = () => {
    const p = titleRef.current;
    // Touch has no hover: no controls to fade under and no tip to offer.
    if (!p || isMobile) return;
    const pr = p.getBoundingClientRect();
    const cluster = clusterRef.current;
    // 6px of air between the faded text and the capsule.
    const cover = cluster ? Math.max(0, pr.right - cluster.getBoundingClientRect().left + 6) : 0;
    p.style.setProperty(
      '--title-mask',
      cover > 0
        ? `linear-gradient(to left, transparent ${cover}px, black ${cover + TITLE_FADE_PX}px)`
        : 'none'
    );
    const clamped = p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1;
    let covered = false;
    if (cover > 0 && typeof document.createRange === 'function') {
      const range = document.createRange();
      range.selectNodeContents(p);
      const rects = range.getClientRects?.() ?? [];
      for (const r of Array.from(rects)) if (r.right > pr.right - cover - TITLE_FADE_PX / 2) covered = true;
    }
    setTitleHidden(clamped || covered);
  };
  // Re-measure while hovered when anything that moves the capsule's edge or
  // changes the text does (a tick removes Skip, a stepper click, a rename):
  // otherwise the fade stays sized for the capsule as it was on entry.
  useLayoutEffect(() => {
    if (rowHovered.current) measureTitle();
  }, [controlsIn, item.title, completed, canNextDay, canReschedule, canBraindump, skippable, multiTarget, habitEffectiveCount]);
  const tipAllowed = !isMobile && !isDragging && (titleHidden || suppressed);

  const handleRowClick = (e: ReactMouseEvent) => {
    if (wasDraggedRef.current) return;
    const selection = useSelectionStore.getState();
    if (e.metaKey || e.ctrlKey || selecting) {
      selection.toggle(item.id);
      return;
    }
    if (e.shiftKey) {
      selection.selectRange(rangeIds(selection.anchorId, item.id));
      return;
    }
    selection.replace([item.id]);
    openEditFor(item, itemType, inBraindump ? null : dateStr);
  };

  // A skipped occurrence — of ANY skippable recurring type — collapses to a
  // slim strip with undo. This is the whole visual payload of #194/#195: the
  // treatment is keyed off the capability, so a recurring task and a recurring
  // custom type get it for free, on desktop and on mobile alike (the strip is
  // returned above the SwipeRow wrapper, so its Unskip button is the touch
  // affordance — there is no hover to hide behind).
  if (skipped && !inBraindump) {

    return (
      <ItemContextMenu item={item} date={rowDate}>
        <div
          data-testid="item-card"
          data-item-id={item.id}
          data-item-kind={itemType}
          data-item-type={typeName}
          data-settle-key={settleKey}
          // A skipped row is a COMPLETELY different DOM shape under the same
          // testid — no complete button, no rail. Tests must be able to tell the
          // two apart, or a drill to item-complete-button times out mysteriously.
          data-row-variant="skipped"
          // Selected == in the multi-select set; drives the persistent highlight.
          data-selected={isMultiSelected ? 'true' : 'false'}
          onClick={handleRowClick}
          // The strip keeps the default row's grid — same gap, padding, radius
          // and density — so its leading glyph sits in the checkbox column, its
          // title starts where every other title starts, and Unskip ends on the
          // rail's right edge instead of floating 10px inboard of it.
          className={cn(
            'group relative flex w-full cursor-pointer items-center gap-3 rounded-[5px] px-2',
            compact ? 'py-1' : 'py-1.5',
            // Selected keeps a latched wash, a notch above hover (its own indicator).
            isMultiSelected ? 'bg-[var(--row-selected)]' : 'bg-surface-3/60 hover-wash'
          )}
        >
          {/* A 16px slot, the checkbox's exact footprint, so the glyph centres on
              the leading column the other rows' boxes form. */}
          <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center">
            <SkipForward className="h-3.5 w-3.5 text-muted-foreground/60" />
          </span>
          {/* A muted title: it keeps its ink while the preview waits (app/globals.css). */}
          <span
            data-row-title="muted"
            className="min-w-0 flex-1 truncate font-content text-content text-muted-foreground/70"
          >
            {item.title}
          </span>
          {isMobile ? (
            <Button
              variant="ghost"
              size="sm"
              data-testid="item-unskip-button"
              data-preview-ok="tap"
              // Touch keeps the worded button: there is no hover to answer an
              // icon's tooltip, and the row's own tap opens the edit dialog, so
              // the only control on the strip needs a label and a thumb-sized
              // (32px) target.
              className="h-8 gap-1 px-3 text-xs text-muted-foreground hover:text-foreground has-[>svg]:px-3"
              onClick={(e) => {
                e.stopPropagation();
                setSkipped(false);
              }}
            >
              <Undo2 className="h-3 w-3" />
              Unskip
            </Button>
          ) : (
            // The same ghost icon control as the row's hover cluster, so it
            // shares their size, ink and tooltip. Its right edge lands on the
            // rail's right edge (the duration column), and the negative block
            // margin keeps its 20px box from making the strip taller than the
            // rows around it.
            <RowControl
              icon={Undo2}
              label="Unskip"
              testId="item-unskip-button"
              className="-my-0.5"
              onClick={() => setSkipped(false)}
              data-preview-ok="tap"
            />
          )}
        </div>
      </ItemContextMenu>
    );
  }

  const handleHabitDecrement = () => {
    if (!habit || habitEffectiveCount <= 0) return;
    toggleHabitStatus(habit.id, 'pending', habitEffectiveCount - 1, rowDate);
  };

  // Drag to reorder (lib/reorder.ts). The whole row already drags; the grip in
  // the gutter is how a list says its rows can be put in order, and Alt+↑/↓ and
  // the menu's Move up / Move down are the same step without a drag.
  // The old action sheet: the peek's More.
  const openSheet = () =>
    useScheduleSheet.getState().open(row, inBraindump ? null : dateStr, movable ? { up: reorder!.step(item.id, -1), down: reorder!.step(item.id, 1) } : null);
  const handleReorderKey = (e: React.KeyboardEvent) => {
    if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    // The row itself, focused: never a key typed into the rename field inside it.
    if (e.target !== e.currentTarget) return;
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    reorder?.step(item.id, dir)?.();
  };

  const rowContent = (
    // Right-click, on the row's own day (components/planner/item-context-menu.tsx).
    // Touch keeps the swipe and the held row's peek — the trigger is off there.
    <ItemContextMenu
      item={item}
      date={rowDate}
      renameInPlace
      extra={hasPeers ? <MoveMenuRows id={item.id} /> : undefined}
    >
      <div
        ref={setNodeRef}
        style={style}
        {...attributes}
        {...listeners}
        // Drags, hovers, its keys and a click work while the cached planner shows:
        // a click opens the item, whose panel takes a few fields (lib/preview-edit-gate.ts).
        data-preview-ok="drag open"
        suppressHydrationWarning
        // One testid for both kinds — the Phase 6 selector policy. Disambiguate
        // with data-item-kind / data-item-type rather than a second testid, so a
        // single helper can drive completion for any type.
        data-testid="item-card"
        // Identity, so assertions are id-based instead of hasText-based: a title
        // filter breaks on truncation and cannot tell apart the same item
        // rendered twice (a project-block task also renders in its bucket).
        data-item-id={item.id}
        data-item-kind={itemType}
        // Registry type name ('task' | 'habit' | custom slug) — the Phase 6
        // selector policy.
        data-item-type={typeName}
        data-settle-key={settleKey}
        data-row-variant="default"
        data-replay-note={replayNote?.phase}
        // Selected == in the multi-select set; drives the persistent highlight and
        // marks the current / open row.
        data-selected={isMultiSelected ? 'true' : 'false'}
        // Completion is otherwise observable only as Tailwind classes on the
        // title and the checkbox, which is exactly the coupling a restyle breaks.
        data-completed={completed ? 'true' : 'false'}
        // Same reasoning for "set aside": the treatment is a muted title, and a
        // spec that asserts a Tailwind class is asserting the wrong thing.
        data-suppressed={suppressed ? 'true' : 'false'}
        // A row's resolved slot. The visible start time is `hidden md:inline`, so
        // without these a drop's inferred time is unassertable on narrow/mobile
        // viewports — and these are what distinguish an untimed bucket drop from
        // a timed one.
        data-bucket={item.timeBucket ?? ''}
        data-start-time={item.startTime ?? ''}
        // While the hover buttons are up they cover the AI chip beside the
        // title, so it steps aside for the dot by the buttons (globals.css).
        data-row-ai-fold={hasHoverControls && !renaming ? (picking ? 'held' : '') : undefined}
        className={cn(
          // No transition on the hover bg — highlights land instantly, like the
          // omnibar's CommandItem. touch-manipulation (not touch-none) keeps
          // touch scrolling alive; TouchSensor's 250ms hold handles drags — which
          // is only true since the shell stopped letting PointerSensor claim touch
          // first (lib/dnd/sensors.ts). `touch-none` here would hand dnd-kit the
          // whole gesture again and take the scroll back off the user.
          // Hover cover: flat wash, Linear-style — no edge, no shadow. --accent is
          // the token defined for exactly this (a light gray in light mode, a
          // white 6% overlay in dark) so the highlight lifts off the card in dark
          // mode instead of darkening it, which bg-muted/60 did.
          'group relative flex w-full cursor-pointer touch-manipulation items-center gap-3 rounded-[5px] px-2',
          // Selected keeps a latched wash — the hover wash, one notch stronger
          // (--row-selected) so a selection reads a touch above a passing hover. It
          // marks the current / open row and every row in a multi-selection. A
          // background wash (not opacity) keeps the lime rule: nothing here dims
          // the lime completion mark through a parent's opacity.
          isMultiSelected ? 'bg-[var(--row-selected)]' : 'hover:bg-accent',
          compact ? 'py-1' : 'py-1.5',
          // The twin is away (components/shell/drag-ghost.tsx): the row it left
          // draws as a hollow slot, not a faded copy competing with the ghost.
          isDragging && 'drag-source'
          // The completed fade is NOT applied here. Opacity on the row composites
          // the checkbox too, and lime at 60% over the dark ramp turns olive — the
          // one mark that has to stay bright, since it's the confirmation the
          // click landed. The fade rides the title and the rail instead (below);
          // opacity only ever goes down a tree, so a child can't opt back out.
        )}
        onClick={handleRowClick}
        onMouseEnter={() => {
          setHoveredItemRef(item.id, itemType, dateStr);
          rowHovered.current = true;
          reach();
          measureTitle();
        }}
        onMouseLeave={() => {
          setHoveredItemRef(null, null);
          rowHovered.current = false;
          titleTip.reset();
        }}
        onPointerDownCapture={titleTip.reset}
        onFocusCapture={() => {
          reach();
          measureTitle();
        }}
        onKeyDown={movable ? handleReorderKey : undefined}
        data-movable={movable ? 'true' : undefined}
      >
        {/* The reorder grip, in the gutter left of the row, and pointer-only: a
            phone has no hover, and reorders through the peek's More. It takes the
            pointer and spans the row's height flush to its edge, so it is part
            of the row's hover area: moving onto it keeps the row hovered and the
            grip shown, and a press on it bubbles to the row's drag listeners.
            A click that never became a drag stops here rather than opening the
            item. */}
        {movable && !isMobile && (
          <span
            aria-hidden
            data-testid="reorder-grip"
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-y-0 -left-3.5 flex w-3.5 cursor-grab items-center justify-center pr-0.5 text-muted-foreground/60 opacity-0 transition-opacity group-hover:opacity-100"
          >
            <svg viewBox="0 0 6 10" className="h-2.5 w-1.5" fill="currentColor">
              <circle cx="1" cy="1" r="1" /><circle cx="5" cy="1" r="1" />
              <circle cx="1" cy="5" r="1" /><circle cx="5" cy="5" r="1" />
              <circle cx="1" cy="9" r="1" /><circle cx="5" cy="9" r="1" />
            </svg>
          </span>
        )}

        {/* Checkbox — 16px on EVERY row of both types in every state, so the
            leading edge is one straight column and nothing downstream of it can
            move. A multi-count habit shows its progress as a fill rising inside
            the box (clipped to the rounded corners by overflow-hidden) rather
            than by swapping in a wider stepper; the stepper itself lives in the
            trailing rail, where revealing it costs no width. Clicking still
            increments — handleHabitToggle counts up and lands on done at target. */}
        {selecting ? (
          <SelectMark on={isMultiSelected} />
        ) : (
        <button
          data-testid="item-complete-button"
          // Ticks while the cached planner shows (lib/preview-edit-gate.ts).
          data-preview-ok="tap"
          // Read by the `rows: 'text'` layout slot, which draws the tick as
          // [ ] / [~] / [x] (app/globals.css) — CSS cannot see `completed`.
          data-checked={completed ? 'true' : multiPartial ? 'partial' : 'false'}
          onClick={(e) => {
            e.stopPropagation();
            // Every press toward done animates; the press that clears it doesn't.
            animateItemCheck(e.currentTarget, completed);
            if (isTask) handleTaskToggle();
            else handleHabitToggle();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={
            multiTarget > 0
              ? // At target a click clears the day; below it a click counts up.
                `${completed ? 'Reset' : 'Increment'}, ${habitEffectiveCount} of ${multiTarget} complete`
              : completed
                ? 'Mark incomplete'
                : 'Mark complete'
          }
          className={cn(
            // An inset ring, not a border, so the rising fill reaches the corners
            // (item-check.tsx).
            'relative z-10 flex h-4 w-4 flex-shrink-0 items-center justify-center overflow-hidden rounded-[5px] inset-ring transition-[background-color,box-shadow]',
            completed
              ? 'inset-ring-check-fill bg-check-fill shadow-[var(--check-shadow)]'
              : multiPartial
                ? 'inset-ring-check-part bg-surface-3'
                : 'inset-ring-muted-foreground/45 bg-surface-3 hover:inset-ring-muted-foreground'
          )}
        >
          {multiPartial && (
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 bg-check-part transition-[height] duration-150"
              style={{ height: `${multiPct}%` }}
            />
          )}
          {completed && <ItemTick />}
        </button>
        )}

        {/* Title. The suppression reason used to ride a native `title` here;
            it now shares the rail tooltip with the full title (pills.tsx: no
            native titles). While renaming, a field takes its slot. */}
        {renaming ? (
          <RowRenameInput itemId={item.id} title={item.title} />
        ) : (
        <Tooltip
          // The gate goes into the state, not only the prop: Radix's delay timer
          // would otherwise latch `open` while the tip was gated off, and it
          // would spring open unasked the moment the title became hidden.
          open={titleTip.open && tipAllowed}
          onOpenChange={(next) => titleTip.onOpenChange(next && tipAllowed)}
        >
          <TooltipTrigger asChild {...titleTip.triggerProps}>
            <p
              ref={titleRef}
              // The waiting shimmer's mark (lib/planner-shimmer.ts): an open
              // title takes the muted ink and the band while the preview is up;
              // a muted one keeps its own ink, so it never outshines an open row.
              // Also where tests/e2e/helpers/dnd.ts presses to drag the row: the
              // row's centre is under the hover cluster, which stops pointerdown.
              data-row-title={suppressed || (completed && !suppressCompletedLook) ? 'muted' : 'open'}
              // Double-click renames while the cached planner shows, too.
              data-preview-ok={isMobile ? undefined : 'rename'}
              // Double-click renames in place. The two clicks before it have
              // already opened the panel, which follows the new title live.
              // Pointer only: on touch a double tap is the browser's zoom.
              onDoubleClick={
                isMobile
                  ? undefined
                  : (e) => {
                      e.stopPropagation();
                      startRename(item.id, dateStr);
                    }
              }
              className={cn(
                // Content typeface via tokens: sans = Inter Regular 11.5,
                // serif = Source Serif SemiBold 15. Flipped by data-type-mode.
                // flex-initial, not flex-1: the title is only as wide as its
                // words, so the marks after it (the goal role, the agent chip)
                // sit beside the text. The rail's ml-auto takes the slack
                // instead; with flex-1 here the chip landed wherever the title's
                // box ended, mid-row in front of a task's empty rail columns.
                'min-w-0 flex-initial font-content text-foreground',
                // Both densities take text-content: the week views render compact
                // rows and the day view default ones, and a title that changed size
                // between the two would break the token's whole purpose.
                compact ? 'line-clamp-1 text-content' : 'line-clamp-2 text-content',
                suppressed && 'text-muted-foreground',
                completed && !suppressCompletedLook && 'text-muted-foreground line-through opacity-60',
                // The fade under the hover controls (measureTitle). A mask, not an
                // opacity: nothing lime lives in the title, but the fade has to
                // fall off along the text, not dim all of it.
                hasHoverControls &&
                  'group-hover:[mask-image:var(--title-mask,none)] group-has-[:focus-visible]:[mask-image:var(--title-mask,none)]'
              )}
            >
              <RowTitleText text={item.title} />
            </p>
          </TooltipTrigger>
          {titleTip.used && (
            <TooltipContent side="bottom" align="start" className="max-w-sm">
              {(titleHidden || !suppression) && (
                <div className={cn('px-0.5 text-xs text-foreground', suppression && 'mb-1')}>{item.title}</div>
              )}
              {suppression && (
                <div className="px-0.5 text-2xs font-medium text-muted-foreground">
                  {suppressionLabel(suppression, { long: true })}
                </div>
              )}
            </TooltipContent>
          )}
        </Tooltip>
        )}
        {/* The tooltip only describes the title while it is open, so the reason
            a row is set aside stays readable to assistive tech here. */}
        {suppression && <span className="sr-only">{suppressionLabel(suppression, { long: true })}</span>}

        {/* The goal role — a sibling of the title, NOT inside it and NOT a rail
            column.

            Not inside: the title is `line-clamp`ed, which is `overflow: hidden`,
            so any title that filled its clamp hid the glyph entirely — and the
            week columns render compact one-line rows in narrow columns, which is
            exactly where titles overflow and where a week of checkpoints is most
            worth scanning. It also sat under the paragraph's `title` attribute on
            suppressed rows, firing a native tooltip on top of the Radix one that
            RailTooltip exists to replace.

            Not a rail column: the rail's five columns each reserve width on every
            row of both types, so a sixth would cost 20px on every row in the app
            to say something true of a handful of them.

            Muted ink, never honey — being a milestone is an identity, not a
            warning, and this is the row of a checkpoint that may well be late. On
            touch the tooltip never fires, so the glyphs are ones a reader can
            place unaided and the full attribution is one tap away in the edit
            sheet's Goal chip. The sr-only text is for the reader the tooltip
            never reaches at all. */}
        {roles.length > 0 && !quiet && (
          <RailTooltip
            label={roles[0].role === 'milestone' ? 'Milestone' : 'Check-in'}
            detail={
              roles.length === 1 ? roles[0].goalName : `${roles[0].goalName} +${roles.length - 1}`
            }
          >
            <span
              className="text-muted-foreground/70 -ml-0.5 flex flex-shrink-0 items-center"
              data-testid="item-goal-role"
              data-goal-role={roles[0].role}
            >
              {roles[0].role === 'milestone' ? (
                <Flag className="size-3" aria-hidden />
              ) : (
                <Repeat className="size-3" aria-hidden />
              )}
              <span className="sr-only">
                {roles[0].role === 'milestone' ? 'Milestone of ' : 'Check-in for '}
                {roles[0].goalName}
              </span>
            </span>
          </RailTooltip>
        )}

        {/* A habit's steps for this row's day (components/primitives/step-progress.tsx),
            a sibling of the title for the goal role's reasons. */}
        {habit && typeConfig.subtasksPerDay && (
          <StepProgress habitId={habit.id} dateStr={dateStr} compact={compact} />
        )}

        {/* What the agent is doing with this, and for how long — a sibling of the
            title for exactly the reasons the goal role above it is one, and
            registry-gated so a type that cannot be delegated never reserves the
            space. The pill returns null on its own for an unassigned or finished
            item, so most rows render nothing and start no timer. */}
        {task && typeConfig.agentAssignable && <AgentPill item={task} className="-ml-0.5" />}
        {/* The AI getting this row ready (a prep pack): the relay beside the
            title, and the title's sheen. The row is the one place that says
            it; what is ready the do stuff key counts, not the row. */}
        {task && <PrepWorking itemId={task.id} />}

        {/* Trailing metadata — the "quiet rail". Fixed order, innermost to the
            right edge: [occasional] → [days] → [identity] → [glyph] → [quantity].
            The last FOUR reserve width, and they do so on EVERY row of BOTH types,
            so a mixed task+habit list forms four straight vertical rails plus the
            row's own right edge:

              days     59px   weekday dots — empty slot when the item doesn't repeat
              identity 96px   tag dot + truncating name (6px, dot only, when narrow)
              glyph    36px   priority bars / streak flame + count
              quantity 48px   duration, right-aligned tabular figures, both types

            Every one of these columns is a de-chromed glyph or a bare numeral, and
            none of them carries a label — which is what buys the alignment and what
            costs the reader any way of knowing what they are looking at. Each one
            therefore answers on hover, through RailTooltip (pills.tsx): an eyebrow
            naming the column over the value in words. The native `title` attributes
            these used to carry are gone; they fired a second, unstyleable tooltip
            in a system font at the OS's own delay.

            Reserving the first two is a change of mind, and the reason is that the
            old rule ("only fixed-size things reserve") produced rails only at the
            two outermost columns — the tag sized to its name, so its dot landed at
            a different x on every row and the column read as debris rather than as
            a column. Reserving costs a void on rows that lack the datum; a straight
            edge down a dense list is worth more than those pixels. It stays cheap
            because the two new slots only exist where the day view has the room,
            at lg and above AND on a wide enough canvas (<main> is the `canvas`
            size container, desktop-shell.tsx), in two steps:

              canvas >= 640   the full rail, as at every no-rail 1440 window
              540 - 639       the day dots unmount; the tag keeps its 96px name
              below 540       the tag collapses to its 6px dot as well

            The window alone was the wrong proxy: beside a docked right rail a
            1280 window leaves the day ~480px, and the full rail's 331px left a
            title 60px to wrap in, or pushed the row past the card's edge. With
            Ask resting open at 1440-1512 the day is 540-673px, where the full
            rail still wrapped two or three titles a list at 121-178px; the dots
            are the first 59px to go, which ends that in every layout but
            Writer, whose wider face can still wrap one long title at ~250px.
            At 540 a card's title kept ~117px beside the full rail, and keeps
            that plus the dots' 59px and their 12px gap now; the narrow rail is
            114px, so down to a 380px canvas a title keeps ~120.
            The 640 step also reaches a no-rail window of 1024-1080 (a 580px day
            in Classic), which now drops the dots and stops wrapping there.

            Genuinely occasional metadata (start time, habit progress) is still NOT
            reserved and now sits INBOARD of the day dots. Because the rail is
            right-anchored, a variable item only moves what is to its left — so
            parking them innermost lets the title's elastic gap absorb them while
            every column outboard of them stays nailed down.

            Action controls stay absolutely pinned to the left of the rail and only
            fade in on hover/focus, so they reserve no space and shift nothing. */}
        {/* gap-3 (12px), not gap-2: several rail items are bare text with no
            container, and the day-letter run has its own 4px internal gap — at 8px
            between items the run ran straight into its neighbour. 12px is wide
            enough that the between-item gap clearly outranks the within-item one. */}
        <div
          className={cn(
            // ml-auto: the rail holds the right edge whatever the title's width.
            'relative z-10 ml-auto flex flex-shrink-0 items-center gap-3',
            completed && !suppressCompletedLook && 'opacity-60'
          )}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/* Action controls — one boxed cluster, absolutely positioned to the left
              of the columns so it reserves no space. pointer-events gate off until
              reveal so the invisible buttons aren't clickable while idle. */}
          {controlsIn && !inBraindump && !isMobile && !renaming && (
            <span
              ref={clusterRef}
              // While the cached planner takes edits, a key with no
              // data-preview-ok (Delete) is hidden (globals.css).
              data-row-actions=""
              className={cn(
                'pointer-events-none absolute inset-y-0 right-full mr-2 flex items-center group-hover:pointer-events-auto group-has-[:focus-visible]:pointer-events-auto',
                picking && 'pointer-events-auto'
              )}
            >
              {/* The AI chip's stand-in while the buttons cover it (Kirby's
                  pick C, 2026-10-31): a dot just left of them, the status in
                  its tooltip. Empty, and so gone, on a row with no AI news.
                  Shown by visibility, not the capsule's fade: the dot is lime,
                  and lime never goes through an opacity. */}
              <span
                className={cn(
                  'invisible mr-2 flex items-center gap-1 empty:hidden group-hover:visible group-has-[:focus-visible]:visible',
                  picking && 'visible'
                )}
              >
                {task && typeConfig.agentAssignable && <AgentPill item={task} dot />}
                {task && <PrepDot itemId={task.id} />}
              </span>
              <RowControlGroup
                className={cn(
                  // starting: they are drawn on the hover that shows them, and still fade in.
                  'opacity-0 transition-opacity group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 starting:opacity-0!',
                  picking && 'opacity-100'
                )}
              >
                {/* Multi-count stepper — leads the capsule, so the destructive
                    delete stays at the far end away from the one control here that
                    gets clicked repeatedly. A hairline separates the value editor
                    from the actions. The count it edits reads live as `n/target`
                    in the rail to the right. */}
                {multiTarget > 0 && (
                  <>
                    <RowControl
                      icon={Minus}
                      label="Decrease count"
                      testId="item-stepper-dec"
                      disabled={habitEffectiveCount <= 0}
                      onClick={handleHabitDecrement}
                      data-preview-ok="tap"
                    />
                    <RowControl
                      icon={Plus}
                      label="Increase count"
                      testId="item-stepper-inc"
                      disabled={habitEffectiveCount >= multiTarget}
                      onClick={handleHabitIncrement}
                      data-preview-ok="tap"
                    />
                    <RowControlDivider />
                  </>
                )}
                {/* Put it off: the next day, a picked day, or back to the
                    braindump. A repeating row moves just this one, and never to
                    the braindump. Gated in one place, lib/row-moves.ts, so the
                    blocks and the sheet agree. */}
                {canNextDay && (
                  <RowControl
                    icon={Redo2}
                    label={nextDayLabel(nextDay, todayStr)}
                    detail={formatTargetDay(nextDay)}
                    testId="item-tomorrow-button"
                    onClick={() => moveRow(nextDay)}
                    data-preview-ok="tap"
                  />
                )}
                {canReschedule && (
                  <RescheduleControl
                    open={picking}
                    onOpenChange={setPicking}
                    todayStr={todayStr}
                    value={task?.startDate}
                    move={turn}
                    title={item.title}
                    onPick={moveRow}
                    testId="item-reschedule-button"
                    popoverTestId="item-reschedule-popover"
                  />
                )}
                {canBraindump && (
                  <RowControl
                    icon={arrows.toBraindump}
                    label="Move to Braindump"
                    testId="item-unschedule-button"
                    onClick={() => unscheduleTask(item.id)}
                    data-preview-ok="tap"
                  />
                )}
                {skippable && !completed && (
                  <RowControl
                    icon={SkipForward}
                    label="Skip today"
                    testId="item-skip-button"
                    onClick={() => setSkipped(true)}
                    data-preview-ok="tap"
                  />
                )}
                <RowControl icon={Trash2} label="Delete" testId="item-delete-button" destructive onClick={handleDelete} />
              </RowControlGroup>
            </span>
          )}

          {/* Mobile: no hover, so the stepper can't hide behind one — it renders
              inline and always-on for multi-count habits (the leading checkbox
              still increments; this is the only way back DOWN). Always present,
              so it shifts nothing either. 28px to match the ellipsis beside it,
              since 20px is too small a touch target; no tooltips on touch. */}
          {!inBraindump && isMobile && multiTarget > 0 && (
            // -my-1: the 28px keys sit in the row's 20px line, so a stepper
            // row is as tall as its neighbours (the phone's 40pt rows).
            // Counts on the cached planner too, as the checkbox does
            // (lib/preview-edit-gate.ts).
            <RowControlGroup className="-my-1" data-preview-ok="tap">
              <RowControl
                icon={Minus}
                label="Decrease count"
                testId="item-stepper-dec"
                disabled={habitEffectiveCount <= 0}
                onClick={handleHabitDecrement}
                className="h-7 w-7"
                iconClassName="h-3.5 w-3.5"
                tooltip={false}
              />
              <RowControl
                icon={Plus}
                label="Increase count"
                testId="item-stepper-inc"
                disabled={habitEffectiveCount >= multiTarget}
                onClick={handleHabitIncrement}
                className="h-7 w-7"
                iconClassName="h-3.5 w-3.5"
                tooltip={false}
              />
            </RowControlGroup>
          )}

          {/* Braindump (sidebar) controls: Today and Schedule (the row's ways
              onto a day without a drag) and Delete, in the same capsule the planner rows
              use, so the two read at one spacing. Revealed on hover, pinned
              while the calendar is open.
              -my-1.5 is a height neutralizer, not spacing: the 24px capsule
              would be the tallest thing in a braindump row (the rail it would
              otherwise sit beside is gated off here), so it would set the line
              box and make every sidebar row looser than the body's. Flexbox sizes
              the line from items' OUTER hypothetical heights, so cancelling the
              row's own py-1.5 drops this to 12px and the 17px title takes the
              measurement back, exactly as it does in the body. The capsule still
              draws at its full 24px and overhangs the padding. Coupled to the
              row's py-1.5 above, like DAY_DOTS_HIT in pills.tsx. */}
          {inBraindump && !isMobile && (
            <span
              // While the cached planner shows, its unmarked keys (Delete) are
              // not drawn: the same rule as the day rows' cluster (globals.css).
              data-row-actions=""
              className={cn(
                '-my-1.5 flex flex-shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-has-[:focus-visible]:opacity-100',
                picking && 'opacity-100'
              )}
            >
              <RowControlGroup>
                {/* The braindump's one-tap carry, as Move to tomorrow is the
                    day rows': Reschedule's gate, so it shows exactly where
                    Schedule does, and its picked day is always today. Its arrow
                    is Move to Braindump's mirror (hooks/use-braindump-arrows.ts). */}
                {canReschedule && (
                  <RowControl
                    icon={arrows.toDay}
                    label="Move to today"
                    detail={formatTargetDay(todayStr)}
                    testId="item-today-button"
                    data-preview-ok="tap"
                    onClick={() => moveTaskToDate(item.id, todayStr)}
                  />
                )}
                {canReschedule && (
                  <RescheduleControl
                    open={picking}
                    onOpenChange={setPicking}
                    todayStr={todayStr}
                    onPick={(day) => moveTaskToDate(item.id, day)}
                    testId="item-reschedule-button"
                    popoverTestId="item-reschedule-popover"
                  />
                )}
                <RowControl icon={Trash2} label="Delete" testId="item-delete-button" destructive onClick={handleDelete} />
              </RowControlGroup>
            </span>
          )}

          {inBraindump && trailing}

          {/* While doing stuff, where today's row is going (do-stuff-mark.tsx). */}
          {!inBraindump && dateStr === todayStr && <DoStuffMark id={item.id} todayStr={todayStr} />}

          {/* One occurrence moved here from its own day (the phone's quiet rows too:
              it is why the row is on this day at all). */}
          {cameFrom && !compact && (
            <span data-testid="item-moved-from" className={cn(ROW_META, 'shrink-0 whitespace-nowrap')}>
              from {dayWord(cameFrom, dateStr)}
            </span>
          )}

          {!compact && !inBraindump && (
            <>
              {/* OCCASIONAL — unreserved and variable, so it sits innermost where
                  the title's elastic gap absorbs it and no rail outboard moves. */}
              {item.startTime && (
                <MetaText
                  testId="item-start-time"
                  className="hidden md:inline"
                  // Label only: the value is already the reading, so a body line
                  // would just print the same figure twice.
                  tooltip={{ label: 'Start time' }}
                >
                  {item.startTime}
                </MetaText>
              )}
              {habit && habit.timesPerDay && habit.timesPerDay > 1 && (
                <MetaText
                  testId="item-count"
                  tooltip={{
                    label: 'Times per day',
                    detail: `${habitEffectiveCount || 0} of ${habit.timesPerDay} done today`,
                  }}
                >
                  {habitEffectiveCount || 0}/{habit.timesPerDay}
                </MetaText>
              )}

              {/* DAYS — 59px on every row. Habits and recurring tasks plot their
                  weekdays; one-off tasks render the empty slot, which is what
                  holds the tag column to a straight edge in a mixed list. Hidden
                  below lg or on a canvas under 640px, the first of the rail to
                  go (see the rail's note above). */}
              <DayDots
                frequency={item.repeatFrequency}
                repeatDays={item.repeatDays}
                highlightDay={rowDate.getDay()}
                className="hidden lg:@min-[640px]/canvas:flex"
              />

              {/* IDENTITY — 96px at lg on a 540px canvas (dot + truncating name),
                  6px otherwise, where only the dot survives as a presence
                  indicator, name on hover. */}
              {quiet ? null : tagName ? (
                <TagDot
                  name={tagName}
                  color={tagColor}
                  // 'Project' or 'Group' from the registry — narrow, the name is
                  // hidden and this is the column's only reading.
                  label={typeConfig.form.containerLabel}
                  className="w-1.5 lg:@min-[540px]/canvas:w-24"
                  nameClassName="hidden lg:@min-[540px]/canvas:block"
                  onOpen={tagProjectId ? () => openContainer({ kind: 'project', id: tagProjectId }) : undefined}
                  openerKey={tagProjectId ? `project:${tagProjectId}` : undefined}
                />
              ) : (
                <span aria-hidden className="w-1.5 flex-shrink-0 lg:@min-[540px]/canvas:w-24" />
              )}

              {/* GLYPH — 36px, reserved on every row of both types. Priority bars
                  for tasks, flame + streak count for habits: the first shared
                  rail. It was 16px while the streak count lived outboard in the
                  quantity slot; the extra 20px is that count's room. Both types
                  start their ink on the slot's left edge — the priority bars
                  occupy exactly the first 16px, as before — so nothing that was
                  already here moved and the column is still one straight rail. */}
              {quiet ? (
                // The phone keeps the flame only where Streaks is switched on.
                !isTask && streaksOn && <StreakFlame streak={habit?.streak ?? 0} />
              ) : (
                <span className="flex w-9 flex-shrink-0 items-center">
                  {isTask
                    ? task?.priority && <PriorityGlyph priority={task.priority} />
                    : streaksOn && <StreakFlame streak={habit?.streak ?? 0} />}
                </span>
              )}

              {/* QUANTITY — 48px, right-aligned tabular figures: how long the item
                  takes, on EVERY type. This used to be duration for tasks and the
                  streak count for habits, which meant the app's most scannable
                  column held minutes on one row and days on the next — you could
                  read it as neither. Habits carry a real duration now (see
                  memory/plans/unified-items.md), so the column has one unit, and
                  the streak moved in beside its own flame. */}
              {!quiet && (
              <MetaText
                testId="item-duration"
                className="w-12 flex-shrink-0 text-right"
                tooltip={
                  item.duration
                    ? { label: 'Duration', detail: formatDurationLong(item.duration) }
                    : undefined
                }
              >
                {item.duration ? formatDuration(item.duration) : ''}
              </MetaText>
              )}
            </>
          )}
        </div>
        {replayNote && <RowReplayNote itemId={item.id} {...replayNote} />}
      </div>
    </ItemContextMenu>
  );

  // Phone: the sorting swipes (right to the Braindump, left to Tomorrow,
  // further left Pick a day) and the long-hold peek. Desktop returns the row
  // unchanged (hover controls + the ellipsis handle these actions).
  if (isMobile) {
    return (
      <SwipeRow item={item as Item} dateStr={inBraindump ? null : dateStr} onMore={openSheet}>
        {rowContent}
      </SwipeRow>
    );
  }
  return rowContent;
}, sameRow);
