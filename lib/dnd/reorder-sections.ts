import { expandUnits, movePeers } from '../reorder';
import type { ReorderTarget } from '../drag-store';
import type { DragInput } from './sensors';
import { landsBefore, restingRect } from './part-rows';

/**
 * The lists that can be reordered by drag, as mounted right now, and the hit
 * test a drag asks on every move.
 *
 * Not droppables. A reorder is decided by where the pointer is among the row's
 * own peers, read off the DOM, and only ever inside the section the row is
 * already in — so it never competes with the drop grammar in CONTRACT.md for
 * the pointer. A drop that reorders is one that would otherwise have landed the
 * row where it already is (its own day, bucket or braindump).
 */

interface Section {
  el: HTMLElement;
  /** The lists a row or fold moves within, by unit key (lib/reorder.ts peerListsOf). */
  peers: readonly string[][];
  /** A fold's key to the items it moves as a block; a row's key is its own id. */
  units?: ReadonlyMap<string, readonly string[]>;
  /**
   * Where a new order is written. Omitted means the items' own `order`
   * (planner-store reorderItems); a routine's fold writes the ROUTINE's
   * order instead (components/planner/routine-fold.tsx).
   */
  commit?: (sequence: string[]) => void;
}

const sections = new Map<string, Section>();

/**
 * How far left of a section the pointer still counts as inside it. The row's
 * grip (components/primitives/task-row.tsx) sits in the gutter left of the
 * rows, so a drag started on the grip begins outside the section's box, and
 * without this it could never land a reorder. Left only: on the right is the
 * Ask rail, and a row dragged there is not being put in order.
 */
const GRIP_GUTTER_PX = 24;

export function registerReorderSection(id: string, section: Section): () => void {
  sections.set(id, section);
  return () => {
    if (sections.get(id) === section) sections.delete(id);
  };
}

/** A unit's element: a row by its item id, a fold by its key (`data-reorder-key`). */
export function rowIn(el: HTMLElement, id: string): HTMLElement | null {
  const q = CSS.escape(id);
  return el.querySelector<HTMLElement>(`[data-item-id="${q}"], [data-reorder-key="${q}"]`);
}

/**
 * What releasing here would do as a reorder, or null.
 *
 * `moving` is the dragged row, or the selection it belongs to; a selection
 * reorders as a block only when every selected row is a peer in this section
 * (otherwise the drag is a group MOVE, as before). A finger never reorders:
 * on a phone long press is a move, and Move up / Move down are in the row's
 * menu (Kirby, 2026-10-24).
 */
/**
 * Write a reorder the drag decided, through the section it landed in. False
 * when that section has no writer of its own, and the caller writes the
 * items' order as it always has.
 */
export function commitReorderIn(sectionId: string, sequence: string[]): boolean {
  const commit = sections.get(sectionId)?.commit;
  if (!commit) return false;
  commit(sequence);
  return true;
}

export function reorderTargetAt(
  activeId: string,
  moving: readonly string[],
  point: { x: number; y: number },
  input: DragInput | null,
  /** The dragged row's box where the drag has carried it (dnd-kit's translated rect). */
  dragged?: { top: number; height: number } | null,
  /**
   * The place the drag is over when that place is somewhere else, such as the
   * braindump with a planner row over it: only a list inside it can still
   * reorder. Without this a row grabbed near its right end reached the
   * braindump while the pointer was still in the planner list's grip gutter,
   * and both places lit, the planner one winning the drop (Kirby, 2026-12-21).
   */
  within?: Element | null
): ReorderTarget | null {
  if (input === 'touch') return null;
  for (const [sectionId, { el, peers, units }] of sections) {
    const list = peers.find((l) => l.includes(activeId)) ?? null;
    if (!list) continue;
    if (within && !within.contains(el)) return null;
    if (!moving.every((id) => list.includes(id))) return null;
    const box = el.getBoundingClientRect();
    if (point.x < box.left - GRIP_GUTTER_PX || point.x > box.right || point.y < box.top || point.y > box.bottom) continue;

    // The moving rows are left out of the hit test: the one being dragged may
    // be riding the pointer, and its own midpoint means nothing.
    const movingSet = new Set(moving);
    const rows = list
      .filter((id) => !movingSet.has(id))
      .map((id) => ({ id, el: rowIn(el, id) }))
      .filter((r): r is { id: string; el: HTMLElement } => !!r.el);
    if (rows.length === 0) return null;
    // One row: its edges, carried by the pointer from where it was grabbed,
    // decide (a third of the way into a neighbour, part-rows.ts landsBefore).
    // A selection, or no box to measure: the pointer at a row's middle.
    const box1 = moving.length === 1 ? dragged : null;
    const srcAt = list.indexOf(activeId);
    const before = rows.find((r) => {
      // Where the row rests: a row slid aside to open the gap (part-rows.ts)
      // must not move the landing it is showing.
      const b = restingRect(r.el);
      if (!box1) return point.y < b.top + b.height / 2;
      return landsBefore(b, list.indexOf(r.id) < srcAt, box1.top, box1.top + box1.height);
    });
    const order = movePeers(list, moving, before?.id ?? null);
    if (!order) {
      // Over its own place: one row lands where it is, and the list shows
      // that, its faded copy back on its own spot (Kirby, 2026-12-21). Letting
      // go writes nothing. A selection over itself keeps no mark, as before.
      const own = moving.length === 1 ? rowIn(el, activeId) : null;
      if (!own) return null;
      const next = list[srcAt + 1] ?? null;
      const sequence = units ? expandUnits(list, units) : [...list];
      return { sectionId, sequence, lineY: restingRect(own).top - box.top, moving, before: next, home: true };
    }
    const edge = before ? restingRect(before.el).top : restingRect(rows[rows.length - 1].el).bottom;
    // The items it writes: a fold's members as a block, in its place.
    const sequence = units ? expandUnits(order, units) : order;
    return { sectionId, sequence, lineY: edge - box.top, moving, before: before?.id ?? null };
  }
  return null;
}
