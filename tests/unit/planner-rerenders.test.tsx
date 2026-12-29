import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

import { ReorderSection, useMovable } from '@/components/primitives/reorder-section';
import { useMediaQuery } from '@/hooks/use-media-query';
import { usePlannerStore } from '@/lib/planner-store';
import type { SortableRow } from '@/lib/sort-rows';

/**
 * What a change to one row costs the others. A tick, an undo and a list whose
 * peers changed each used to redraw every row on the planner.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('undo', () => {
  beforeEach(() => act(() => usePlannerStore.setState({ items: [], tasks: [], habits: [], userId: null })));

  it('keeps every row it does not change, and the arrays it does not touch', () => {
    const { addTask, updateTask, undo } = usePlannerStore.getState();
    act(() => {
      addTask({ title: 'Stays' });
      addTask({ title: 'Changes' });
    });
    const [stays, changes] = usePlannerStore.getState().items;
    act(() => updateTask(changes.id, { title: 'Changed' }));
    const { projects, goals, routines, seasons } = usePlannerStore.getState();

    act(() => undo());

    const after = usePlannerStore.getState();
    expect(after.items.find((i) => i.id === stays.id)).toBe(stays);
    expect(after.items.find((i) => i.id === changes.id)?.title).toBe('Changes');
    expect(after.projects).toBe(projects);
    expect(after.goals).toBe(goals);
    expect(after.routines).toBe(routines);
    expect(after.seasons).toBe(seasons);
  });
});

describe('a reorderable list', () => {
  const task = (id: string): SortableRow =>
    ({ itemType: 'task', item: { id, title: id, status: 'pending', completedDates: [] } }) as unknown as SortableRow;
  const draws: Record<string, number> = {};
  const seen: Record<string, ReturnType<typeof useMovable>> = {};
  function Row({ id }: { id: string }) {
    draws[id] = (draws[id] ?? 0) + 1;
    seen[id] = useMovable(id);
    return null;
  }
  const a = <Row id="a" />;
  const b = <Row id="b" />;
  const list = (rows: SortableRow[]) => (
    <ReorderSection id="list" rows={rows} dateStr={null} enabled>
      {a}
      {b}
    </ReorderSection>
  );

  it('tells only the rows whose answer changed when its peers do', () => {
    const { rerender } = render(list([task('a'), task('b'), task('c')]));
    expect(seen.a).toEqual({ movable: true, hasPeers: true });
    const before = { ...draws };

    rerender(list([task('a'), task('c')]));

    expect(seen.a).toEqual({ movable: true, hasPeers: true });
    expect(seen.b).toEqual({ movable: false, hasPeers: false });
    expect(draws.a).toBe(before.a);
    expect(draws.b).toBe(before.b + 1);

    rerender(list([task('a')]));
    expect(seen.a).toEqual({ movable: true, hasPeers: false });
  });
});

describe('useMediaQuery', () => {
  it('keeps one listener for a query, however many ask, and drops it with the last', () => {
    let matches = false;
    const heard = new Set<() => void>();
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return matches;
      },
      addEventListener: (_: string, f: () => void) => heard.add(f),
      removeEventListener: (_: string, f: () => void) => heard.delete(f),
    }));
    function Asks() {
      return <i>{String(useMediaQuery('(pointer: coarse)'))}</i>;
    }
    const { container, unmount } = render(
      <>
        <Asks />
        <Asks />
      </>
    );
    expect(heard.size).toBe(1);
    matches = true;
    act(() => heard.forEach((f) => f()));
    expect(container.textContent).toBe('truetrue');
    unmount();
    expect(heard.size).toBe(0);
  });
});
