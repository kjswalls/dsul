'use client';

import { useShallow } from 'zustand/react/shallow';
import { ArrowDown, ArrowUp, Clock, Sunrise, Sun, Sunset, ArrowLeftToLine, Redo2, SkipForward, Trash2, Undo2, ListChecks, Pause, Play } from 'lucide-react';
import { SheetAction, SheetBar, SheetBody, SheetGroup } from '@/components/mobile/sheet-parts';
import { Drawer, DrawerContent } from '@/components/ui/drawer';
import { usePlannerStore } from '@/lib/planner-store';
import { useAwayStore } from '@/lib/away-store';
import { useUIStore } from '@/lib/ui-store';
import { useScheduleSheet } from '@/lib/schedule-sheet-store';
import { useSelectionStore } from '@/lib/selection-store';
import { getItemTypeConfig, isPausable } from '@/lib/item-registry';
import { deleteConfirmRequest } from '@/lib/item-verbs';
import { BUCKET_ORDER } from '@/lib/day-items';
import { isRecurring, isSkippedOnDate, toDateStr } from '@/lib/recurrence';
import { isPausedOn, suppressionReason, suppressionLabel } from '@/lib/active';
import { milestoneItemIds } from '@/lib/goals';
import { canMoveToNextDay, canSendToBraindump, nextDayLabel, nextDayTarget } from '@/lib/row-moves';
import type { TimeBucket, Task } from '@/lib/planner-types';

const BUCKET_META: Record<TimeBucket, { label: string; icon: typeof Clock }> = {
  anytime: { label: 'Anytime', icon: Clock },
  morning: { label: 'Morning', icon: Sunrise },
  afternoon: { label: 'Afternoon', icon: Sun },
  evening: { label: 'Evening', icon: Sunset },
};

/**
 * Mobile tap-to-schedule sheet. A row's ellipsis opens it; picking a bucket
 * schedules the item for the currently selected day (tasks) or assigns its
 * bucket (habits) — the same store commands a drop emits, so undo works. Also
 * offers skip/unskip (recurring items of a skippable type), unschedule
 * (scheduled tasks) and delete.
 */
export function ScheduleSheet() {
  const row = useScheduleSheet((s) => s.row);
  const close = useScheduleSheet((s) => s.close);
  const rowDateStr = useScheduleSheet((s) => s.dateStr);
  const moves = useScheduleSheet((s) => s.moves);
  const {
    scheduleTask,
    assignHabitToBucket,
    unscheduleTask,
    moveTaskToDate,
    setItemSkipped,
    setItemPaused,
    deleteTask,
    deleteHabit,
    selectedDate,
    userTimezone,
    items,
    routines,
    seasons,
    goals,
  } = usePlannerStore(useShallow((s) => ({ scheduleTask: s.scheduleTask, assignHabitToBucket: s.assignHabitToBucket, unscheduleTask: s.unscheduleTask, moveTaskToDate: s.moveTaskToDate, setItemSkipped: s.setItemSkipped, setItemPaused: s.setItemPaused, deleteTask: s.deleteTask, deleteHabit: s.deleteHabit, selectedDate: s.selectedDate, userTimezone: s.userTimezone, items: s.items, routines: s.routines, seasons: s.seasons, goals: s.goals })));
  const away = useAwayStore((s) => s.periods);
  const confirm = useUIStore((s) => s.confirm);
  // Mobile multi-select entry: no long-press (that gesture belongs to dnd-kit's
  // TouchSensor drag), so selection is toggled here from the action sheet. Two+
  // selected raises the same bulk bar as desktop.
  const isMultiSelected = useSelectionStore((s) => (row ? s.selectedIds.has(row.item.id) : false));

  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const task = row?.itemType === 'task' ? (row.item as Task) : null;
  const taskScheduled = !!task && (task.isScheduled || !!task.timeBucket);

  // Skip/unskip lives here because touch has no hover: the row's control
  // cluster is desktop-only, so without this the capability simply does not
  // exist on mobile (#195). Same registry gate the row uses.
  const dateStr = toDateStr(selectedDate, tz);
  const projected = row?.item as { type?: string; customType?: string } | undefined;
  const typeName = projected?.type === 'custom' ? projected.customType! : row?.itemType;
  const canSkip =
    !!row && !!typeName && getItemTypeConfig(typeName).skippable && isRecurring(row.item);
  const isSkipped = canSkip && isSkippedOnDate(row.item, dateStr);

  // Pause, same parity reasoning as skip above. Two deliberate differences:
  //
  // The live item is re-resolved from the store rather than read off `row`,
  // which is a snapshot taken when the sheet opened and never refreshed. Every
  // other row here closes the sheet immediately so nobody notices; pause state
  // has to be right the moment it is read.
  //
  // And it resolves at TODAY, not `dateStr`. That variable is the navigated
  // day, which is correct for a per-occurrence skip and wrong for a pause —
  // Resume would disappear whenever the user walked to a day outside the pause
  // interval, and the sheet also opens from braindump rows, which have no date
  // at all.
  const liveItem = row ? items.find((i) => i.id === row.item.id) : undefined;
  const todayStr = toDateStr(new Date(), tz);
  const canPause = !!liveItem && isPausable(liveItem);
  const isPaused = !!liveItem && isPausedOn(liveItem, todayStr, tz);
  // The button above stays ITEM-level on purpose — it is what Pause/Resume can
  // actually act on, and offering Resume for a container-caused hide would be a
  // genuine no-op. But the sheet is the only place a paused row is reachable on
  // touch, so when the cause is a container it has to SAY so: otherwise the
  // user taps Resume, the row stays hidden, and nothing anywhere explains it.
  const reason = liveItem
    ? suppressionReason(liveItem, todayStr, { userTimezone: tz, routines, seasons, away })
    : null;
  const containerReason = reason && reason.kind !== 'paused' ? reason : null;

  // Put-it-off verbs, gated exactly as the desktop row's (lib/row-moves.ts),
  // off the live item. The next day is only offered for a dated row: a
  // braindump row opens with no date, and has no day to put off.
  // Asked at the row's own day (a week column's, not the selected one) — the
  // same date the desktop row carries from.
  const moveDateStr = rowDateStr ?? dateStr;
  const nextDay = nextDayTarget(moveDateStr, todayStr);
  const canNextDay =
    !!rowDateStr && !!liveItem && !!row && canMoveToNextDay(liveItem, row.itemType, moveDateStr);
  const canBraindump =
    taskScheduled &&
    !!liveItem &&
    !!row &&
    canSendToBraindump(liveItem, row.itemType, moveDateStr, milestoneItemIds(goals ?? []));

  const schedule = (bucket: TimeBucket) => {
    if (!row) return;
    if (row.itemType === 'task') scheduleTask(row.item.id, bucket, undefined, toDateStr(selectedDate, tz));
    else assignHabitToBucket(row.item.id, bucket);
    close();
  };

  /** Do it, and close. */
  const act = (run: () => void) => () => {
    run();
    close();
  };

  const onDelete = () => {
    if (!row) return;
    const { id } = row.item;
    const isTask = row.itemType === 'task';
    close();
    // The type's own title and words, as every other delete prompt: to the Trash, not gone.
    confirm(
      deleteConfirmRequest(row.item, typeName ?? row.itemType, () => (isTask ? deleteTask(id) : deleteHabit(id)))
    );
  };

  return (
    <Drawer open={!!row} onOpenChange={(o) => !o && close()}>
      <DrawerContent aria-describedby={undefined} grouped>
        <SheetBar title={row?.item.title} />
        <SheetBody>
          <div className="grid shrink-0 grid-cols-4 gap-2">
            {BUCKET_ORDER.map((b) => {
              const { label, icon: Icon } = BUCKET_META[b];
              return (
                <button
                  key={b}
                  type="button"
                  className="m-sheet-group flex h-[68px] flex-col items-center justify-center gap-1.5 text-[13px] font-medium text-foreground transition-colors active:bg-accent"
                  onClick={() => schedule(b)}
                >
                  <Icon className="size-[18px] text-muted-foreground" strokeWidth={1.75} aria-hidden />
                  {label}
                </button>
              );
            })}
          </div>

          <SheetGroup>
            {canNextDay && (
              <SheetAction
                icon={Redo2}
                label={nextDayLabel(nextDay, todayStr)}
                testId="sheet-tomorrow-button"
                onClick={act(() => row && moveTaskToDate(row.item.id, nextDay))}
              />
            )}
            {canBraindump && (
              <SheetAction
                icon={ArrowLeftToLine}
                label="Move to Braindump"
                onClick={act(() => row && unscheduleTask(row.item.id))}
              />
            )}
            {moves?.up && <SheetAction icon={ArrowUp} label="Move up" testId="sheet-move-up-button" onClick={act(moves.up)} />}
            {moves?.down && (
              <SheetAction icon={ArrowDown} label="Move down" testId="sheet-move-down-button" onClick={act(moves.down)} />
            )}
            <SheetAction
              icon={ListChecks}
              label={isMultiSelected ? 'Deselect' : 'Select'}
              onClick={act(() => row && useSelectionStore.getState().toggle(row.item.id))}
            />
          </SheetGroup>

          {(canSkip || canPause) && (
            <SheetGroup>
              {canSkip && (
                <SheetAction
                  icon={isSkipped ? Undo2 : SkipForward}
                  label={isSkipped ? 'Unskip today' : 'Skip today'}
                  testId={isSkipped ? 'sheet-unskip-button' : 'sheet-skip-button'}
                  onClick={act(() => row && setItemSkipped(row.item.id, !isSkipped, selectedDate))}
                />
              )}
              {canPause && (
                <SheetAction
                  icon={isPaused ? Play : Pause}
                  label={isPaused ? 'Resume' : 'Pause'}
                  testId={isPaused ? 'sheet-resume-button' : 'sheet-pause-button'}
                  onClick={act(() => row && setItemPaused(row.item.id, !isPaused))}
                />
              )}
            </SheetGroup>
          )}
          {containerReason && (
            <p className="shrink-0 px-3.5 text-xs text-muted-foreground" data-testid="sheet-suppression-note">
              {suppressionLabel(containerReason, { long: true })}
            </p>
          )}

          <SheetGroup>
            <SheetAction icon={Trash2} label="Delete" danger onClick={onDelete} />
          </SheetGroup>
        </SheetBody>
      </DrawerContent>
    </Drawer>
  );
}
