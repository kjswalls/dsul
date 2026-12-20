import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

import { useMemberReorder, MemberGrip } from '@/components/planner/organize/member-reorder';
import { HOLD_MS } from '@/lib/mobile-gestures';
import type { Item } from '@/lib/planner-types';

const items = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }] as unknown as Item[];

function List({ onChange }: { onChange: (ids: string[]) => void }) {
  const { listRef, draggingId, onGripDown, onRowPointerDown } = useMemberReorder({
    members: items,
    memberIds: items.map((i) => i.id),
    onChange,
    enabled: true,
  });
  return (
    <div ref={listRef}>
      {items.map((it, i) => (
        <div
          key={it.id}
          data-testid={`row-${it.id}`}
          data-member-index={i}
          data-dragging={draggingId === it.id || undefined}
          onPointerDown={(e) => onRowPointerDown(e, it.id)}
        >
          <MemberGrip label={it.title} testId={`grip-${it.id}`} onPointerDown={(e) => onGripDown(e, it.id)} rowHolds />
          {it.title}
        </div>
      ))}
    </div>
  );
}

// Rows 0-30, 30-60, 60-90.
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const i = Number(this.getAttribute('data-member-index') ?? -1);
    const top = i < 0 ? 0 : i * 30;
    const h = i < 0 ? 90 : 30;
    return { top, bottom: top + h, height: h, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(() => {
  cleanup();
  // Lets a lift's click guard (400ms) run out before the next test.
  vi.advanceTimersByTime(1000);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const touch = { pointerType: 'touch', isPrimary: true, pointerId: 7, button: 0 };

describe('a member row held on a touch screen', () => {
  it('lifts after the hold and moves where the finger lets go', () => {
    const onChange = vi.fn();
    const { getByTestId } = render(<List onChange={onChange} />);
    fireEvent.pointerDown(getByTestId('row-a'), { ...touch, clientX: 10, clientY: 15 });
    act(() => vi.advanceTimersByTime(HOLD_MS + 10));
    expect(getByTestId('row-a')).toHaveAttribute('data-dragging');
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { ...touch, clientX: 10, clientY: 85 }));
      window.dispatchEvent(new PointerEvent('pointerup', { ...touch, clientX: 10, clientY: 85 }));
    });
    expect(onChange).toHaveBeenCalledWith(['b', 'c', 'a']);
  });

  it('is still a tap when let go after the hold without moving', () => {
    const onChange = vi.fn();
    const onClick = vi.fn();
    const { getByTestId } = render(<List onChange={onChange} />);
    getByTestId('row-a').addEventListener('click', onClick);
    fireEvent.pointerDown(getByTestId('row-a'), { ...touch, clientX: 10, clientY: 15 });
    act(() => vi.advanceTimersByTime(HOLD_MS + 10));
    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { ...touch, clientX: 10, clientY: 16 }));
    });
    fireEvent.click(getByTestId('row-a'));
    expect(onChange).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalled();
  });

  it('is a scroll, not a lift, when the finger moves first', () => {
    const onChange = vi.fn();
    const { getByTestId } = render(<List onChange={onChange} />);
    fireEvent.pointerDown(getByTestId('row-a'), { ...touch, clientX: 10, clientY: 15 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { ...touch, clientX: 10, clientY: 60 }));
    });
    act(() => vi.advanceTimersByTime(HOLD_MS + 10));
    expect(getByTestId('row-a')).not.toHaveAttribute('data-dragging');
  });

  it('leaves a mouse press on the row alone (the grip is the mouse’s handle)', () => {
    const { getByTestId } = render(<List onChange={() => {}} />);
    fireEvent.pointerDown(getByTestId('row-a'), { pointerType: 'mouse', isPrimary: true, pointerId: 1, button: 0, clientY: 15 });
    act(() => vi.advanceTimersByTime(HOLD_MS + 10));
    expect(getByTestId('row-a')).not.toHaveAttribute('data-dragging');
  });

  it('draws no grip on the phone', () => {
    const { getByTestId } = render(<List onChange={() => {}} />);
    expect(getByTestId('grip-a')).toHaveClass('max-md:hidden');
  });
});
