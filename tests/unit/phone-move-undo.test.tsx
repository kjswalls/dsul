import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';

/**
 * The phone's Undo line after a move, end to end through the real store: the
 * move writes its history entry, the strip says it in the phone's words, and
 * Undo takes that entry back (lib/phone-move-toast.ts, hooks/use-undo-toast.ts).
 */

vi.mock('@/lib/db', () => ({
  fetchItems: vi.fn(async () => []),
  fetchProjects: vi.fn(async () => []),
  fetchItemTypes: vi.fn(async () => []),
  fetchRoutines: vi.fn(async () => []),
  fetchSeasons: vi.fn(async () => []),
  fetchGoals: vi.fn(async () => []),
  // No RPC: the per-table fallback, started synchronously (the fetchers above).
  loadPlannerData: vi.fn((_u: string, perTable: () => Promise<unknown>) => perTable()),
  createItem: vi.fn(async () => {}),
  updateItem: vi.fn(async () => {}),
  deleteItem: vi.fn(async () => {}),
  createProject: vi.fn(async () => {}),
  updateProject: vi.fn(async () => {}),
  deleteProject: vi.fn(async () => {}),
  renameContainerMembers: vi.fn(async () => {}),
  itemDbType: (item: { type: string; customType?: string }) =>
    item.type === 'custom' ? item.customType : item.type,
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));

// sonner is still mocked: the planner store reaches for toast.error on a failed
// write, and this file makes one fail on purpose.
vi.mock('sonner', () => ({
  useSonner: ((none) => () => none)({ toasts: [] }),
  toast: Object.assign(() => 'toast-id', { error: vi.fn(), dismiss: vi.fn() }),
}));


import { usePlannerStore } from '@/lib/planner-store';
import { useUndoStripStore } from '@/lib/undo-strip-store';
import { useUndoToast } from '@/hooks/use-undo-toast';
import { AppNotices } from '@/components/notices/app-notices';
import { FootSlot } from '@/components/notices/tucked-notice';
import { runPhoneMove } from '@/lib/phone-moves';
import { toDateStr } from '@/lib/recurrence';
import { addDaysStr } from '@/lib/container-schedule';

const store = () => usePlannerStore.getState();
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  store().clearStore();
  vi.clearAllMocks();
  await store().initializeStore('user-1');
  useUndoStripStore.setState({ entry: null });
});

afterEach(cleanup);

describe('a phone move', () => {
  it('says "Moved to Tomorrow" and Undo puts it back', async () => {
    const today = toDateStr(new Date(), store().userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
    const id = store().addTask({ title: 'Swim', startDate: today, timeBucket: 'anytime', completedDates: [] } as never);
    await settle();
    const { rerender } = renderHook(() => useUndoToast());
    rerender();

    act(() => runPhoneMove('tomorrow', id, today));
    rerender();

    const entry = useUndoStripStore.getState().entry;
    expect(entry?.label).toBe('Moved to Tomorrow');
    expect(entry?.durationMs).toBe(5000);
    const moved = store().items.find((i) => i.id === id) as { startDate?: string };
    expect(moved.startDate).toBe(addDaysStr(today, 1));

    render(
      <>
        <FootSlot />
        <AppNotices />
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    const back = store().items.find((i) => i.id === id) as { startDate?: string };
    expect(back.startDate).toBe(today);
    expect(useUndoStripStore.getState().entry).toBeNull();
  });

  it('a second move replaces the line', async () => {
    const today = toDateStr(new Date(), store().userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
    const id = store().addTask({ title: 'Swim', startDate: today, timeBucket: 'anytime', completedDates: [] } as never);
    await settle();
    const { rerender } = renderHook(() => useUndoToast());
    rerender();
    act(() => runPhoneMove('tomorrow', id, today));
    rerender();
    act(() => runPhoneMove('braindump', id, addDaysStr(today, 1)));
    rerender();
    expect(useUndoStripStore.getState().entry?.label).toBe('Back in Braindump');
  });
});
