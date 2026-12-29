'use client';

import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { useMovable, useReorder } from '@/components/primitives/reorder-section';
import { useIsMobile } from '@/hooks/use-mobile';
import { foldKey } from '@/lib/reorder';

/**
 * A routine's or a project's fold, put in order among the rows of its list
 * (Kirby, 2026-12-17). The fold is one unit of its list's ReorderSection
 * (lib/reorder.ts unitsOf): dragged by its head on a pointer, or Alt+↑/↓ with
 * focus inside the head, and a move writes its members' `order` as a block.
 *
 * Pointer-only, like a row's reorder: on a phone a long hold on the head is
 * its peek, and a fold has no day to be moved to.
 */
export function useFoldReorder(kind: 'routine' | 'project', id: string, dateStr: string) {
  const reorder = useReorder();
  // Scoped by the list it is drawn in: one routine can fold in two sections.
  const key = foldKey(kind, id, dateStr, reorder?.sectionId);
  const isMobile = useIsMobile();
  const { movable: canMove } = useMovable(key);
  const movable = !isMobile && canMove;
  const drag = useDraggable({ id: key, disabled: !movable });

  // After a drop the browser fires a click on the head: swallow it so a drag
  // never folds or unfolds it (TaskRow's rule, task-row.tsx).
  const wasDragged = useRef(false);
  useEffect(() => {
    if (drag.isDragging) {
      wasDragged.current = true;
      return;
    }
    if (wasDragged.current) {
      const t = setTimeout(() => {
        wasDragged.current = false;
      }, 0);
      return () => clearTimeout(t);
    }
  }, [drag.isDragging]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!movable || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    reorder!.step(key, dir)?.();
  };

  return {
    /** The fold's unit key: its draggable id and its `data-reorder-key`. */
    key,
    movable,
    isDragging: drag.isDragging,
    /** The fold's whole box: what the ghost clones and the hit test measures. */
    setNodeRef: drag.setNodeRef,
    /** On the head: what starts a drag, and Alt+↑/↓. */
    headProps: movable ? { ...drag.listeners, onKeyDown } : {},
    /** True for the click that ends a drag. */
    justDragged: () => wasDragged.current,
  };
}

/** The reorder grip in the gutter left of a fold's head, as a row has. */
export function FoldGrip() {
  return (
    <span
      aria-hidden
      data-testid="fold-reorder-grip"
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-y-0 -left-3.5 flex w-3.5 cursor-grab items-center justify-center pr-0.5 text-muted-foreground/60 opacity-0 transition-opacity group-hover:opacity-100 max-md:hidden"
    >
      <svg viewBox="0 0 6 10" className="h-2.5 w-1.5" fill="currentColor">
        <circle cx="1" cy="1" r="1" /><circle cx="5" cy="1" r="1" />
        <circle cx="1" cy="5" r="1" /><circle cx="5" cy="5" r="1" />
        <circle cx="1" cy="9" r="1" /><circle cx="5" cy="9" r="1" />
      </svg>
    </span>
  );
}
