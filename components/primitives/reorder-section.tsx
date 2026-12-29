'use client';

import { createContext, useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useDragStore } from '@/lib/drag-store';
import { registerReorderSection, rowIn } from '@/lib/dnd/reorder-sections';
import { partRows, restRows } from '@/lib/dnd/part-rows';
import { expandUnits, isFoldKey, peerListsOf, stepPeers, unitsOf, type ReorderEntry } from '@/lib/reorder';
import type { CompletedAs, SortableRow } from '@/lib/sort-rows';
import { usePlannerStore } from '@/lib/planner-store';

/**
 * One list of rows that can be put in order by hand (lib/reorder.ts): it works
 * out who may move, registers itself for the drag's hit test, draws the
 * insertion line while a drag would land in it, and tells each TaskRow inside
 * whether it shows a grip and how it steps up or down.
 *
 * `enabled` false renders the rows plainly: a list under another Ordering, or a
 * grouping with an order of its own, is not in the user's order.
 */

interface ReorderContextValue {
  /** This list's id: a fold's key is scoped by it (lib/reorder.ts foldKey). */
  sectionId: string;
  /** How many rows `id` moves among, itself included; 0 when it can't move.
   *  `id`: a row's item id, or a fold's key (lib/reorder.ts foldKey). */
  peersOf: (id: string) => number;
  subscribe: (notify: () => void) => () => void;
  /** One step up (-1) or down (+1); null at that end. */
  step: (id: string, dir: -1 | 1) => (() => void) | null;
}

const ReorderContext = createContext<ReorderContextValue | null>(null);

export function useReorder(): ReorderContextValue | null {
  return useContext(ReorderContext);
}

const NOTHING_TO_HEAR = () => () => {};

/**
 * Whether this row can be put in order, and whether there is anywhere for it
 * to go. A subscription, not part of the context's value: ticking one row
 * changes who its list's peers are, and a value that changed with them
 * re-rendered every row of the list for it.
 */
export function useMovable(id: string): { movable: boolean; hasPeers: boolean } {
  const reorder = useReorder();
  const read = () => Math.min(2, reorder?.peersOf(id) ?? 0);
  const n = useSyncExternalStore(reorder?.subscribe ?? NOTHING_TO_HEAR, read, read);
  return { movable: n > 0, hasPeers: n > 1 };
}

interface ReorderSectionProps {
  /** Unique among the lists on screen, e.g. `list:2026-10-24:Tasks`. */
  id: string;
  rows?: readonly SortableRow[];
  /**
   * The list as drawn, folds included, in place of `rows`: a routine's or a
   * project's fold then moves among the rows as one (lib/reorder.ts unitsOf).
   */
  entries?: readonly ReorderEntry[];
  /** The day the rows are drawn for; null in the braindump. */
  dateStr: string | null;
  completedAs?: CompletedAs;
  enabled: boolean;
  /**
   * Tasks and habits move among each other, one list of peers: a list the
   * user asked to be flat (lib/reorder.ts peersOf).
   */
  mixed?: boolean;
  /**
   * Writes a new order (a drag's or a Move up/down's). Omitted means the
   * items' own order (reorderItems); a routine's fold passes one that writes
   * the routine's.
   */
  onReorder?: (sequence: string[], label: string) => void;
  className?: string;
  children: ReactNode;
}

export function ReorderSection({ id, rows, entries, dateStr, completedAs, enabled, mixed = false, onReorder, className, children }: ReorderSectionProps) {
  // Read through a ref so a new callback each render neither re-registers the
  // section nor rebuilds every row's context.
  const writeRef = useRef(onReorder);
  useLayoutEffect(() => {
    writeRef.current = onReorder;
  });
  const hasWriter = !!onReorder;
  const ref = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => {
    if (!enabled) return null;
    const list = entries ?? (rows ?? []).map((row) => ({ kind: 'row' as const, row }));
    const all = unitsOf(list, dateStr, completedAs, id);
    const units = new Map(all.filter((u) => isFoldKey(u.key)).map((u) => [u.key, u.ids]));
    return { peers: peerListsOf(all, mixed), units };
  }, [enabled, entries, rows, dateStr, completedAs, mixed, id]);
  const peers = layout?.peers ?? null;
  const units = layout?.units;

  useLayoutEffect(() => {
    if (!peers || !ref.current) return;
    return registerReorderSection(id, {
      el: ref.current,
      peers,
      units,
      commit: hasWriter ? (sequence) => writeRef.current?.(sequence, 'Reorder') : undefined,
    });
  }, [id, peers, units, hasWriter]);

  // Rows part where a drag would land (lib/dnd/part-rows.ts): a store
  // subscription, not a render, so no row re-renders as the pointer moves.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!peers || !el) return;
    const apply = (s: ReturnType<typeof useDragStore.getState>) => {
      const t = s.reorder;
      const key = t?.sectionId === id && t.moving?.length === 1 ? t.moving[0] : null;
      const list = key ? peers.find((l) => l.includes(key)) : undefined;
      if (!t || !key || !list) {
        // Still dragging: the rows slide home. Dropped: they snap, and the
        // new order draws them where they belong.
        restRows(el, s.activeId !== null);
        return;
      }
      const found = list.map((k) => ({ k, row: rowIn(el, k) })).filter((r): r is { k: string; row: HTMLElement } => !!r.row);
      const from = found.findIndex((r) => r.k === key);
      const at = t.before == null ? found.length : found.findIndex((r) => r.k === t.before);
      if (from < 0 || at < 0) {
        restRows(el, true);
        return;
      }
      partRows(el, found.map((r) => r.row), from, at);
    };
    const unsub = useDragStore.subscribe((s, prev) => {
      if (s.reorder !== prev.reorder || s.activeId !== prev.activeId) apply(s);
    });
    // A list that re-renders mid-drag (its rows change as the drag starts and
    // the drop slots open) put its rows back on the way out: show again what
    // the drag already says, rather than wait for the target to change.
    const now = useDragStore.getState();
    if (now.reorder?.sectionId === id) apply(now);
    return () => {
      unsub();
      restRows(el, false);
    };
  }, [id, peers]);

  // The latest list, for the rows to ask (useMovable) rather than be handed.
  const latest = useRef(layout);
  const askers = useRef(new Set<() => void>());
  useLayoutEffect(() => {
    latest.current = layout;
    for (const ask of askers.current) ask();
  }, [layout]);

  const value = useMemo<ReorderContextValue | null>(() => {
    if (!enabled) return null;
    const listOf = (rowId: string) => latest.current?.peers.find((l) => l.includes(rowId)) ?? null;
    return {
      sectionId: id,
      peersOf: (rowId) => listOf(rowId)?.length ?? 0,
      subscribe: (notify) => {
        const all = askers.current;
        all.add(notify);
        return () => all.delete(notify);
      },
      step: (rowId, dir) => {
        const list = listOf(rowId);
        const order = list ? stepPeers(list, rowId, dir) : null;
        if (!order) return null;
        // A fold's key stands for its members, written as a block.
        const units = latest.current?.units;
        const next = units ? expandUnits(order, units) : order;
        const label = dir < 0 ? 'Move up' : 'Move down';
        return () => {
          const write = writeRef.current;
          if (write) write(next, label);
          else usePlannerStore.getState().reorderItems(next, label);
        };
      },
    };
  }, [id, enabled]);

  return (
    <ReorderContext.Provider value={value}>
      <div ref={ref} className={className ? `relative ${className}` : 'relative'} data-reorder-section={peers ? id : undefined}>
        {children}
        {peers && <InsertionLine sectionId={id} />}
      </div>
    </ReorderContext.Provider>
  );
}

/** The lime line where a drag would land, drawn only in the section it would land in. */
function InsertionLine({ sectionId }: { sectionId: string }) {
  const lineY = useDragStore((s) => (s.reorder?.sectionId === sectionId ? s.reorder.lineY : null));
  if (lineY === null) return null;
  return (
    <div
      aria-hidden
      data-testid="reorder-line"
      data-part-line
      className="pointer-events-none absolute inset-x-1 z-10 h-0.5 -translate-y-1/2 rounded-full bg-primary"
      style={{ top: lineY }}
    >
      <span className="absolute -left-1 top-1/2 size-2 -translate-y-1/2 rounded-full bg-primary" />
    </div>
  );
}
