import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

/**
 * Selecting on the phone (Kirby's "Corners", 2026-12-28): the bar stands in the
 * add field's place, names every action, and a tap on a row adds or removes it.
 */

vi.mock('@/lib/db', () => ({ fetchItems: vi.fn(async () => []) }));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));

import { PhoneSelectionBar, usePhoneSelectionShown } from '@/components/mobile/phone-selection-bar';
import { SwipeRow } from '@/components/mobile/swipe-row';
import { BulkActionBar } from '@/components/shell/bulk-action-bar';
import { usePlannerStore } from '@/lib/planner-store';
import { useSelectionStore } from '@/lib/selection-store';
import { useUIStore } from '@/lib/ui-store';
import type { Item } from '@/lib/planner-types';

const base = { status: 'pending', completedDates: [], skippedDates: [] };
const task = (id: string) =>
  ({ ...base, type: 'task', id, title: `Task ${id}`, isScheduled: false, order: 0 }) as unknown as Item;
const habit = (id: string) =>
  ({ ...base, type: 'habit', id, title: `Habit ${id}`, repeatFrequency: 'daily', streak: 0 }) as unknown as Item;

const setItemsCompleted = vi.fn();
const moveTasksToDate = vi.fn();
const unscheduleTasks = vi.fn();
const sel = () => useSelectionStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  usePlannerStore.setState({
    userId: 'u',
    userTimezone: 'UTC',
    items: [task('a'), task('b'), habit('h')],
    goals: [],
    setItemsCompleted,
    moveTasksToDate,
    unscheduleTasks,
  });
  sel().clear();
});
afterEach(cleanup);

describe('the selecting mode', () => {
  it('begins with one row alone, whatever an opened row left selected', () => {
    sel().replace(['a']);
    expect(sel().selecting).toBe(false);
    sel().startSelecting('b');
    expect([...sel().selectedIds]).toEqual(['b']);
    expect(sel().selecting).toBe(true);
  });

  it('ends with the last row: let go, cleared or deleted elsewhere', () => {
    sel().startSelecting('a');
    sel().toggle('b');
    sel().toggle('a');
    expect(sel().selecting).toBe(true);
    sel().toggle('b');
    expect(sel().selecting).toBe(false);
    sel().startSelecting('a');
    sel().prune(() => false);
    expect(sel().selecting).toBe(false);
    sel().startSelecting('a');
    sel().clear();
    expect(sel().selecting).toBe(false);
  });

  it('shows from the first row while selecting, and never for a row that was only opened', () => {
    const Shown = () => <>{usePhoneSelectionShown() ? 'shown' : 'hidden'}</>;
    sel().replace(['a']);
    const { rerender } = render(<Shown />);
    expect(screen.getByText('hidden')).toBeInTheDocument();
    sel().startSelecting('a');
    rerender(<Shown />);
    expect(screen.getByText('shown')).toBeInTheDocument();
  });
});

describe('a row while selecting', () => {
  it('is one switch: a tap on anything in it toggles it and reaches nothing else', () => {
    const inner = vi.fn();
    const row = (
      <SwipeRow item={task('b')} dateStr="2026-12-28">
        <button onClick={inner}>box</button>
      </SwipeRow>
    );
    const { rerender } = render(row);
    fireEvent.click(screen.getByText('box'));
    expect(inner).toHaveBeenCalledTimes(1);

    sel().startSelecting('a');
    rerender(row);
    fireEvent.click(screen.getByText('box'));
    expect(inner).toHaveBeenCalledTimes(1);
    expect(sel().selectedIds.has('b')).toBe(true);
    fireEvent.click(screen.getByText('box'));
    expect(sel().selectedIds.has('b')).toBe(false);
  });
});

describe('PhoneSelectionBar', () => {
  const select = (...ids: string[]) => {
    sel().startSelecting(ids[0]);
    ids.slice(1).forEach((id) => sel().toggle(id));
  };

  it('replaces the desktop pill on the phone', () => {
    select('a', 'b');
    render(<BulkActionBar />);
    expect(screen.queryByTestId('bulk-action-bar')).toBeNull();
  });

  it('names every action and says how many a partial one reaches', () => {
    select('a', 'h');
    render(<PhoneSelectionBar />);
    for (const w of ['Done', 'Move', 'Braindump', 'Edit', 'Delete']) expect(screen.getByText(w)).toBeInTheDocument();
    expect(screen.getByTestId('bulk-move')).toHaveAccessibleName('Move, 1 of 2');
    expect(screen.getByTestId('bulk-count')).toHaveTextContent('2 selected');
  });

  it('Done completes the rows and ends the selection', () => {
    select('a', 'h');
    render(<PhoneSelectionBar />);
    fireEvent.click(screen.getByTestId('bulk-complete'));
    expect(setItemsCompleted).toHaveBeenCalledWith(['a', 'h'], true, expect.any(Date));
    expect(sel().selecting).toBe(false);
  });

  it('Move opens the next seven days, and a day moves only what can move', () => {
    select('a', 'h');
    render(<PhoneSelectionBar />);
    fireEvent.click(screen.getByTestId('bulk-move'));
    expect(screen.getByText(/Moves 1 of 2/)).toBeInTheDocument();
    const days = screen.getAllByTestId('bulk-move-day');
    expect(days).toHaveLength(7);
    fireEvent.click(days[1]);
    expect(moveTasksToDate).toHaveBeenCalledWith(['a'], days[1].getAttribute('data-day'));
    expect(sel().selectedIds.size).toBe(0);
  });

  it('is disabled where it would do nothing', () => {
    select('h');
    const { rerender } = render(<PhoneSelectionBar />);
    expect(screen.getByTestId('bulk-move')).toBeDisabled();
    sel().startSelecting('a');
    rerender(<PhoneSelectionBar inBraindump />);
    expect(screen.getByTestId('bulk-unschedule')).toBeDisabled();
  });

  it('Delete asks first and keeps the selection until then', () => {
    select('a', 'b');
    render(<PhoneSelectionBar />);
    fireEvent.click(screen.getByTestId('bulk-delete'));
    expect(useUIStore.getState().confirmRequest?.title).toBe('Delete 2 items?');
    expect(sel().selectedIds.size).toBe(2);
    useUIStore.setState({ confirmRequest: null });
  });
});
