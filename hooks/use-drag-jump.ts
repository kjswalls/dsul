'use client';

import { useEffect } from 'react';
import { useDragStore } from '@/lib/drag-store';
import { createDwell, DRAG_JUMP_DWELL_MS } from '@/lib/mobile-gestures';

/**
 * While a row is dragged by a finger on the phone, resting it over a jump
 * target opens that target (mobile overhaul phase 3: "hovering a Buckets
 * part's tab jumps to it"). A jump target is any element marked
 * `data-drag-jump="<id>"`; it is opened by a click, so it needs no handler of
 * its own beyond the one a tap already runs.
 *
 * The HOOK for phase 2's Buckets part tabs (the segmented track, S1): each tab
 * carries `data-drag-jump={part}`, and resting a dragged row on it for
 * DRAG_JUMP_DWELL_MS switches the part, the way a tap does. Until those tabs
 * land, nothing on the phone carries the attribute and this does nothing.
 *
 * Reads the finger from the window's own touchmove (a dnd-kit touch drag keeps
 * them coming), only while the drag store says a touch drag is on.
 */
export function useDragJump(enabled: boolean): void {
  const dragging = useDragStore((s) => s.activeId !== null && s.input === 'touch');

  useEffect(() => {
    if (!enabled || !dragging) return;
    const dwell = createDwell();
    let el: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const fire = (id: string | null) => {
      if (id && el?.dataset.dragJump === id) el.click();
    };

    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      const hit =
        document
          .elementsFromPoint(t.clientX, t.clientY)
          .map((n) => (n as HTMLElement).closest<HTMLElement>('[data-drag-jump]'))
          .find((n): n is HTMLElement => !!n) ?? null;
      const id = hit?.dataset.dragJump ?? null;
      if (hit !== el) {
        if (timer) clearTimeout(timer);
        timer = null;
        el = hit;
        // A finger resting still sends no moves: the dwell is also checked
        // once its time is up.
        if (hit) timer = setTimeout(() => fire(dwell.over(id, performance.now())), DRAG_JUMP_DWELL_MS + 10);
      }
      fire(dwell.over(id, performance.now()));
    };

    window.addEventListener('touchmove', onMove, { passive: true });
    return () => {
      window.removeEventListener('touchmove', onMove);
      if (timer) clearTimeout(timer);
    };
  }, [enabled, dragging]);
}
