'use client';

import { create } from 'zustand';
import type { DragInput } from './dnd/sensors';
import { holdLanding } from './landing-hold';

/**
 * Where a drag would REORDER if released now (lib/dnd/reorder-sections.ts):
 * the section, the peers' new order, and the insertion line's offset from the
 * section's top. Null while the pointer is outside the row's own section, or a
 * selection's drop would change nothing, or the drag is a finger's; one row
 * over its own place is a `home` target, which a drop does not write.
 */
export interface ReorderTarget {
  sectionId: string;
  sequence: string[];
  lineY: number;
  /** The rows being moved (one, or a selection moving as a block). */
  moving?: readonly string[];
  /** The peer the moving rows land before; null at the end of the list. */
  before?: string | null;
  /** The row is over its own place: the list shows it there, and a drop writes nothing. */
  home?: boolean;
}

/**
 * Active-drag state, isolated from React state in AppShell on purpose:
 * a useState there re-rendered the ENTIRE app tree (desktop + both mobile
 * panels + dialogs) on every drag start/end, which is what made the drag
 * ghost feel laggy. Only components that render drag affordances subscribe
 * here (view-router for drop hints, DragGhost for the overlay).
 */
interface DragStore {
  activeId: string | null;
  /**
   * What is driving the drag in progress — a finger or a cursor — decided once,
   * from the event that activated it (`dragInputOf`, lib/dnd/sensors.ts).
   *
   * It lives beside `activeId` and is written in the SAME `set`, because the
   * two are one fact: a view asking "is a drag happening, and can this input
   * reach my drop target?" must never see one of them from this gesture and the
   * other from the last. `lib/dnd/drop-targets.ts` is what reads it.
   */
  input: DragInput | null;
  reorder: ReorderTarget | null;
  setReorder: (target: ReorderTarget | null) => void;
  startDrag: (id: string, input: DragInput) => void;
  endDrag: () => void;
}

let releaseLanding: (() => void) | null = null;

export const useDragStore = create<DragStore>((set) => ({
  activeId: null,
  input: null,
  reorder: null,
  setReorder: (reorder) => set({ reorder }),
  startDrag: (id, input) => {
    // A drag holds a fresh load's landing until it ends (lib/landing-hold.ts),
    // so cached rows are never swapped under the hand that holds one.
    releaseLanding?.();
    releaseLanding = holdLanding();
    set({ activeId: id, input, reorder: null });
  },
  endDrag: () => {
    releaseLanding?.();
    releaseLanding = null;
    set({ activeId: null, input: null, reorder: null });
  },
}));
