'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent } from 'react';
import type { Item } from '@/lib/planner-types';
import { DRAG_START_PX, HOLD_MS, HOLD_TOLERANCE_PX } from '@/lib/mobile-gestures';
import { cn } from '@/lib/utils';
import { landsBefore, partRows, restRows, restingRect } from '@/lib/dnd/part-rows';

/**
 * Drag to reorder an Organize member list (a routine's habits, a goal's
 * milestones), by the grip in the row's left gutter.
 *
 * Its own pointer tracking, not dnd-kit. The console renders inside the
 * shell's DndContext, and a sortable list here would need a nested one whose
 * sensors compete with the item drag for the same press. This listens only to
 * presses that start on a grip, so the planner's drag never sees them.
 *
 * On a touch screen the row itself is the handle (Kirby, 2026-12-20: no
 * visible grips on the phone): hold it still for HOLD_MS and it lifts, then
 * follows the finger once it travels DRAG_START_PX; let go before that and it
 * was a tap (a slow one still opens the item). A finger that moves before the
 * hold is a scroll and is left alone. Once lifted, the list stops the page
 * scrolling under it (a non-passive touchmove on the list only).
 *
 * Keys: Up/Down on the focused grip, or Alt+Up/Down anywhere in the row (the
 * planner's reorder keys), move one step.
 *
 * A row never crosses the divider (a routine's "Not on today"): the rows
 * either side of it are not neighbours in the stored order.
 */

/** Drag starts after this much travel, so a press that only clicks moves nothing. */
const DRAG_SLOP = 4;

/**
 * The stored order after one visible run of rows is redrawn as `next`.
 *
 * The run's ids keep the SLOTS they held in `memberIds` and are dealt back in
 * the new order. Ids not on screen (a trashed member, whose join row survives a
 * soft delete) never move, and neither does anything outside the run.
 */
export function reorderRun(memberIds: string[], run: string[], next: string[]): string[] {
  const slots = run.map((id) => memberIds.indexOf(id));
  if (slots.some((s) => s < 0) || run.length !== next.length) return memberIds;
  slots.sort((a, b) => a - b);
  const out = [...memberIds];
  slots.forEach((slot, n) => {
    out[slot] = next[n];
  });
  return out;
}

/** `ids` with `id` moved to sit before index `to` (to === length: the end). */
export function moveTo(ids: string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return ids;
  const out = ids.filter((x) => x !== id);
  out.splice(to > from ? to - 1 : to, 0, id);
  return out;
}

/** Eats the click that follows a lifted row's release, if one comes. */
function swallowNextClick() {
  const eat = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('click', eat, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 400);
}

const rowEls = (list: HTMLElement) => Array.from(list.querySelectorAll<HTMLElement>('[data-member-index]'));

interface Press {
  id: string;
  pointerId: number;
  startY: number;
  started: boolean;
  lo: number;
  hi: number;
  to: number | null;
  /** Lifted by a held touch on the row, not the grip. */
  held?: boolean;
  /** Where on the row it was grabbed (pointer y less the row's top), set as the drag starts. */
  grab?: number;
}

export function useMemberReorder({
  members,
  memberIds,
  divider,
  onChange,
  enabled,
}: {
  members: Item[];
  memberIds: string[];
  divider?: { beforeId: string };
  onChange: (ids: string[]) => void;
  enabled: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  /** A touch held on a row, waiting out HOLD_MS before it lifts. */
  const hold = useRef<{ id: string; pointerId: number; x: number; y: number; timer: number } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [lineY, setLineY] = useState<number | null>(null);

  // Read at commit time, so a re-render mid-drag (a sync landing) is honoured.
  const latest = useRef({ members, memberIds, divider, onChange });
  useEffect(() => {
    latest.current = { members, memberIds, divider, onChange };
  });

  /** The run of visible rows `index` may move within: [lo, hi). */
  const runOf = (index: number) => {
    const { members: ms, divider: d } = latest.current;
    const cut = d ? ms.findIndex((m) => m.id === d.beforeId) : -1;
    if (cut <= 0) return { lo: 0, hi: ms.length };
    return index < cut ? { lo: 0, hi: cut } : { lo: cut, hi: ms.length };
  };

  const commit = useCallback((id: string, lo: number, hi: number, to: number) => {
    const { members: ms, memberIds: ids, onChange: write } = latest.current;
    const run = ms.slice(lo, hi).map((m) => m.id);
    const next = moveTo(run, id, to - lo);
    if (next.every((x, n) => x === run[n])) return;
    write(reorderRun(ids, run, next));
  }, []);

  const end = useCallback(() => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
    press.current = null;
    // Snapped home: the new order, if any, draws the rows in place.
    restRows(listRef.current, false);
    setDraggingId(null);
    setLineY(null);
  }, []);

  const hasList = members.length > 0;
  // Window listeners, so a drag that leaves the list keeps tracking. Each
  // handler is a no-op unless a press began on one of this list's grips.
  useEffect(() => {
    if (!enabled) return;
    const move = (e: globalThis.PointerEvent) => {
      const h = hold.current;
      if (h && e.pointerId === h.pointerId && Math.hypot(e.clientX - h.x, e.clientY - h.y) > HOLD_TOLERANCE_PX) {
        // Moved before the hold: a scroll, not a lift.
        window.clearTimeout(h.timer);
        hold.current = null;
      }
      const p = press.current;
      const list = listRef.current;
      if (!p || !list || e.pointerId !== p.pointerId) return;
      if (!p.started) {
        if (Math.abs(e.clientY - p.startY) < (p.held ? DRAG_START_PX : DRAG_SLOP)) return;
        p.started = true;
        setDraggingId(p.id);
      }
      const rows = rowEls(list);
      const box = list.getBoundingClientRect();
      // Insert before the first row in the run the dragged row has reached a
      // third of the way into, its edges following the pointer from where it
      // was grabbed (part-rows.ts landsBefore). At rest: a row slid aside for
      // the gap must not move the landing.
      const from = latest.current.members.findIndex((m) => m.id === p.id);
      const src = rows[from] && restingRect(rows[from]);
      // Measured once: the list may scroll under the drag, the grab does not.
      if (p.grab === undefined && src) p.grab = p.startY - src.top;
      const top = src && p.grab !== undefined ? e.clientY - p.grab : e.clientY;
      const bottom = src ? top + src.height : e.clientY;
      let to = p.hi;
      for (let n = p.lo; n < p.hi; n++) {
        if (n === from) continue;
        const r = rows[n] && restingRect(rows[n]);
        if (r && landsBefore(r, n < from, top, bottom)) {
          to = n;
          break;
        }
      }
      p.to = to;
      const edge =
        to < p.hi ? rows[to] && restingRect(rows[to]).top : rows[p.hi - 1] && restingRect(rows[p.hi - 1]).bottom;
      // The rows part to open the gap, a faded copy in it (lib/dnd/part-rows.ts).
      partRows(list, rows.slice(p.lo, p.hi), from - p.lo, to - p.lo);
      setLineY(edge === undefined ? null : edge - box.top + list.scrollTop);
    };
    const up = (e: globalThis.PointerEvent) => {
      if (hold.current && e.pointerId === hold.current.pointerId) {
        window.clearTimeout(hold.current.timer);
        hold.current = null;
      }
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      if (p.started && p.to !== null) commit(p.id, p.lo, p.hi, p.to);
      // A row put down where it was lifted must not then open as a tap.
      if (p.started && p.held) swallowNextClick();
      end();
    };
    const cancel = (e: globalThis.PointerEvent) => {
      if (press.current && e.pointerId === press.current.pointerId) end();
      else if (hold.current && e.pointerId === hold.current.pointerId) end();
    };
    // A lifted row owns the finger: the page must not scroll under it, nor
    // the browser cancel the pointer to start a pan.
    const touchMove = (e: TouchEvent) => {
      if ((press.current?.started || press.current?.held) && e.cancelable) e.preventDefault();
    };
    const list = listRef.current;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || !press.current?.started) return;
      // Drops the drag only; the console stays open.
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    list?.addEventListener('touchmove', touchMove, { passive: false });
    return () => {
      list?.removeEventListener('touchmove', touchMove);
      if (hold.current) window.clearTimeout(hold.current.timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
    };
    // Re-bound when the list itself appears (it renders only with members).
  }, [enabled, commit, end, hasList]);

  const onGripDown = (e: PointerEvent<HTMLElement>, id: string) => {
    if (!enabled || e.button !== 0) return;
    const index = latest.current.members.findIndex((m) => m.id === id);
    if (index < 0) return;
    // No text selection, and no press reaching the planner's drag.
    e.preventDefault();
    e.stopPropagation();
    const { lo, hi } = runOf(index);
    press.current = { id, pointerId: e.pointerId, startY: e.clientY, started: false, lo, hi, to: null };
  };

  /** A touch on the row itself: held still, it lifts the row (see above). */
  const onRowPointerDown = (e: PointerEvent<HTMLElement>, id: string) => {
    if (!enabled || e.pointerType !== 'touch' || !e.isPrimary || press.current) return;
    // A press on a control in the row (its box, a field) is that control's.
    // (The title's link is the row's: holding it lifts the row too.)
    if ((e.target as HTMLElement).closest('button, input, textarea, select, [contenteditable="true"]')) return;
    if (!latest.current.members.some((m) => m.id === id)) return;
    const { pointerId, clientX: x, clientY: y } = e;
    if (hold.current) window.clearTimeout(hold.current.timer);
    const timer = window.setTimeout(() => {
      hold.current = null;
      // Looked up now: the list may have changed during the hold.
      const index = latest.current.members.findIndex((m) => m.id === id);
      if (index < 0) return;
      const { lo, hi } = runOf(index);
      press.current = { id, pointerId, startY: y, started: false, lo, hi, to: null, held: true };
      setDraggingId(id);
      navigator.vibrate?.(8);
    }, HOLD_MS);
    hold.current = { id, pointerId, x, y, timer };
  };

  const step = (id: string, dir: -1 | 1) => {
    const { members: ms } = latest.current;
    const index = ms.findIndex((m) => m.id === id);
    if (index < 0) return;
    const { lo, hi } = runOf(index);
    const to = dir < 0 ? index - 1 : index + 2;
    if (to < lo || to > hi) return;
    commit(id, lo, hi, to);
    // The row's node moves; put focus back on its grip.
    requestAnimationFrame(() => {
      listRef.current
        ?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"] [data-member-grip]`)
        ?.focus();
    });
  };

  const onRowKey = (e: KeyboardEvent<HTMLElement>, id: string) => {
    if (!enabled || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    const onGrip = (e.target as HTMLElement).hasAttribute('data-member-grip');
    if (!e.altKey && !onGrip) return;
    e.preventDefault();
    e.stopPropagation();
    step(id, e.key === 'ArrowUp' ? -1 : 1);
  };

  /** No browser long-press menu over a row being held or lifted. */
  const onRowContextMenu = (e: ReactMouseEvent<HTMLElement>) => {
    if (hold.current || press.current?.held) e.preventDefault();
  };

  return { listRef, draggingId, lineY, onGripDown, onRowPointerDown, onRowContextMenu, onRowKey };
}

/**
 * Six squares in the gutter left of the row, like the planner's grip. Shown on
 * hover or focus from `md` up; always shown below it, where the console is a
 * bottom sheet with no hover. A button, so a keyboard can reach it.
 */
export function MemberGrip({
  label,
  testId,
  onPointerDown,
  rowHolds = false,
}: {
  label: string;
  testId: string;
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  /**
   * The row lifts on a long press (onRowPointerDown), so below `md`, on the
   * phone, the grip is not drawn at all (Kirby, 2026-12-20).
   */
  rowHolds?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-keyshortcuts="ArrowUp ArrowDown"
      data-testid={testId}
      data-member-grip=""
      onPointerDown={onPointerDown}
      className={cn(
        'text-muted-foreground/60 hover:text-foreground focus-visible:text-foreground absolute inset-y-0 -left-3.5 flex w-3.5 cursor-grab touch-none items-center justify-center pr-0.5 opacity-100 transition-opacity outline-none active:cursor-grabbing md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100',
        rowHolds && 'max-md:hidden'
      )}
    >
      <svg viewBox="0 0 6 10" className="h-2.5 w-1.5" fill="currentColor" aria-hidden>
        <circle cx="1" cy="1" r="1" />
        <circle cx="5" cy="1" r="1" />
        <circle cx="1" cy="5" r="1" />
        <circle cx="5" cy="5" r="1" />
        <circle cx="1" cy="9" r="1" />
        <circle cx="5" cy="9" r="1" />
      </svg>
    </button>
  );
}
