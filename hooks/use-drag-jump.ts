'use client';

import { useEffect } from 'react';
import { useDragStore } from '@/lib/drag-store';
import { createDwell, DRAG_JUMP_DWELL_MS, DRAG_JUMP_EVENT } from '@/lib/mobile-gestures';

/**
 * While a row is dragged by a finger on the phone, resting it over a jump
 * target opens that target (mobile overhaul phase 3: "hovering a Buckets
 * part's tab jumps to it"). A jump target is any element marked
 * `data-drag-jump="<id>"` that listens for DRAG_JUMP_EVENT
 * (lib/mobile-gestures.ts) and runs what its tap runs. Not a click: a dnd-kit
 * drag in flight stops every click at the document, so `el.click()` would
 * never arrive.
 *
 * Phase 2's Buckets part tabs (the S1 track, components/mobile/part-track.tsx)
 * are the targets: each tab carries `data-drag-jump={part}`, and resting a
 * dragged row on it for DRAG_JUMP_DWELL_MS switches the part, the way a tap
 * does.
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
      if (id && el?.dataset.dragJump === id) el.dispatchEvent(new CustomEvent(DRAG_JUMP_EVENT));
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
