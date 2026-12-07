'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Item } from '@/lib/planner-types';

/**
 * Drag to reorder an Organize member list (a routine's habits, a goal's
 * milestones), by the grip in the row's left gutter.
 *
 * Its own pointer tracking, not dnd-kit. The console renders inside the
 * shell's DndContext, and a sortable list here would need a nested one whose
 * sensors compete with the item drag for the same press. This listens only to
 * presses that start on a grip, so the planner's drag never sees them.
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

const rowEls = (list: HTMLElement) => Array.from(list.querySelectorAll<HTMLElement>('[data-member-index]'));

interface Press {
  id: string;
  pointerId: number;
  startY: number;
  started: boolean;
  lo: number;
  hi: number;
  to: number | null;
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
    press.current = null;
    setDraggingId(null);
    setLineY(null);
  }, []);

  // Window listeners, so a drag that leaves the list keeps tracking. Each
  // handler is a no-op unless a press began on one of this list's grips.
  useEffect(() => {
    if (!enabled) return;
    const move = (e: globalThis.PointerEvent) => {
      const p = press.current;
      const list = listRef.current;
      if (!p || !list || e.pointerId !== p.pointerId) return;
      if (!p.started) {
        if (Math.abs(e.clientY - p.startY) < DRAG_SLOP) return;
        p.started = true;
        setDraggingId(p.id);
      }
      const rows = rowEls(list);
      const box = list.getBoundingClientRect();
      // Insert before the first row in the run whose middle is below the pointer.
      let to = p.hi;
      for (let n = p.lo; n < p.hi; n++) {
        const r = rows[n]?.getBoundingClientRect();
        if (r && e.clientY < r.top + r.height / 2) {
          to = n;
          break;
        }
      }
      p.to = to;
      const edge =
        to < p.hi ? rows[to]?.getBoundingClientRect().top : rows[p.hi - 1]?.getBoundingClientRect().bottom;
      setLineY(edge === undefined ? null : edge - box.top + list.scrollTop);
    };
    const up = (e: globalThis.PointerEvent) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      if (p.started && p.to !== null) commit(p.id, p.lo, p.hi, p.to);
      end();
    };
    const cancel = (e: globalThis.PointerEvent) => {
      if (press.current && e.pointerId === press.current.pointerId) end();
    };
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
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
    };
  }, [enabled, commit, end]);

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

  return { listRef, draggingId, lineY, onGripDown, onRowKey };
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
}: {
  label: string;
  testId: string;
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-keyshortcuts="ArrowUp ArrowDown"
      data-testid={testId}
      data-member-grip=""
      onPointerDown={onPointerDown}
      className="text-muted-foreground/60 hover:text-foreground focus-visible:text-foreground absolute inset-y-0 -left-3.5 flex w-3.5 cursor-grab touch-none items-center justify-center pr-0.5 opacity-100 transition-opacity outline-none active:cursor-grabbing md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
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
