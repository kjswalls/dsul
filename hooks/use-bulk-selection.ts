'use client';

import { useMemo } from 'react';
import { usePlannerStore } from '@/lib/planner-store';
import { milestoneItemIds } from '@/lib/goals';
import { useUIStore } from '@/lib/ui-store';
import { useSelectionStore } from '@/lib/selection-store';
import { getItemTypeConfig, itemTypeName } from '@/lib/item-registry';
import { isRecurring, isCompletedOnDate, toDateStr } from '@/lib/recurrence';
import type { Item } from '@/lib/planner-types';

function isItemDone(item: Item, dateStr: string): boolean {
  if (item.type === 'habit') return item.completedDates.includes(dateStr);
  if (isRecurring(item)) return isCompletedOnDate(item, dateStr);
  return item.status === getItemTypeConfig(itemTypeName(item)).doneStatus;
}

/**
 * What a selection holds and which of it each bulk action may touch, asked once
 * for both bars: the desktop's pill (components/shell/bulk-action-bar.tsx) and
 * the phone's, in the field's place (components/mobile/phone-selection-bar.tsx).
 */
export function useBulkSelection() {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const clear = useSelectionStore((s) => s.clear);
  const items = usePlannerStore((s) => s.items);
  const goals = usePlannerStore((s) => s.goals);
  const selectedDate = usePlannerStore((s) => s.selectedDate);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const deleteItems = usePlannerStore((s) => s.deleteItems);
  const confirm = useUIStore((s) => s.confirm);

  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateStr = toDateStr(selectedDate, tz);

  const selected = useMemo(
    () => (selectedIds.size === 0 ? [] : items.filter((i) => selectedIds.has(i.id))),
    [items, selectedIds]
  );
  const count = selected.length;

  // Movable = one-off (a recurring startDate is the recurrence anchor, not a
  // due date) task-likes whose type is date-addressable. Braindumpable = types
  // that can return to the sidebar. Both computed off the registry.
  //
  // Milestones are excluded from BOTH, because the store's bulk verbs now
  // refuse them — a milestone's startDate is a goal's target date, not a
  // scheduling intention. Counted here they would inflate the bar's own
  // honesty affordance ("Move to date · 2") with items it is about to fail to
  // move, and the sidebar drop would animate a success that wrote nothing.
  const milestones = useMemo(() => milestoneItemIds(goals), [goals]);
  const movable = useMemo(
    () =>
      selected.filter(
        (i) =>
          getItemTypeConfig(itemTypeName(i)).dateAddressable &&
          !isRecurring(i) &&
          !milestones.has(i.id)
      ),
    [selected, milestones]
  );
  const braindumpable = useMemo(
    () =>
      selected.filter(
        (i) => getItemTypeConfig(itemTypeName(i)).braindumpEligible && !milestones.has(i.id)
      ),
    [selected, milestones]
  );
  const allDone = count > 0 && selected.every((i) => isItemDone(i, dateStr));
  const ids = selected.map((i) => i.id);

  const confirmDelete = () => {
    confirm({
      title: `Delete ${count} ${count === 1 ? 'item' : 'items'}?`,
      description:
        'Moves the selected items (and any subtasks) to Trash for 30 days, then deletes them for good.',
      confirmLabel: 'Delete',
      destructive: true,
      onConfirm: () => {
        deleteItems(ids);
        clear();
      },
    });
  };

  return { selected, ids, count, movable, braindumpable, allDone, selectedDate, tz, clear, confirmDelete };
}
