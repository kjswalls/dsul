'use client';

import { useCallback, useState } from 'react';
import { usePlannerStore } from '@/lib/planner-store';
import { useDragStore } from '@/lib/drag-store';
import { placementOf } from '@/lib/dnd/handle-drag-end';
import type { Task } from '@/lib/planner-types';

/**
 * Where a row dragged out of the phone's Braindump drawer will land on the
 * day's list (mobile overhaul phase 3: "desktop's glowing lime drop line
 * shows where it lands on the day").
 *
 * The list's drop zone reports the drag it is lit for (ListDropZone's
 * `onLit`, lit only where the drop would write). When that is a finger drag of
 * a braindump task, this answers the task AS IT WILL BE once dropped (the
 * drop's own write: `anytime`, on this day, no time). The list runs it through
 * its usual grouping and order and draws the braindump's landing slot (the
 * lime `.drop-line` over a faded row) where it sorts, so the line is honest
 * about the place the row takes. Null otherwise, and always off the phone, so
 * the desktop list is unchanged.
 *
 * The zone reports at enter and leave only, never per move.
 */
export function usePhoneListLanding(dateStr: string, enabled: boolean) {
  const [litId, setLitId] = useState<string | null>(null);
  const onLit = useCallback((id: string | null) => setLitId(id), []);

  const task = usePlannerStore((s) => (litId ? s.tasks.find((t) => t.id === litId) : undefined));
  const touch = useDragStore((s) => s.input === 'touch');
  const landing: Task | null =
    enabled && touch && task && !placementOf(task).placed
      ? { ...task, isScheduled: true, timeBucket: 'anytime', startDate: dateStr, startTime: undefined }
      : null;
  return { landing, onLit: enabled ? onLit : undefined };
}
