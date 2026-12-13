import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { PartTrack } from '@/components/mobile/part-track';
import { useDragJump } from '@/hooks/use-drag-jump';
import { useDragStore } from '@/lib/drag-store';
import { DRAG_JUMP_DWELL_MS } from '@/lib/mobile-gestures';

/**
 * A row dragged by a finger and rested on a Buckets part tab opens that part
 * (mobile overhaul phase 3 on phase 2's S1 track). The jump must arrive while
 * a dnd-kit drag is in flight, which stops every click at the document in the
 * capture phase: the test installs that same listener.
 */
function Harness({ onPick }: { onPick: (p: string) => void }) {
  useDragJump(true);
  return <PartTrack part="all" nowPart={null} onPick={onPick} />;
}

const stopClicks = (e: Event) => e.stopPropagation();

describe('drag jump onto the part track', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.addEventListener('click', stopClicks, { capture: true });
  });
  afterEach(() => {
    act(() => useDragStore.getState().endDrag());
    document.removeEventListener('click', stopClicks, { capture: true });
    vi.useRealTimers();
    cleanup();
  });

  it('marks every part tab as a jump target', () => {
    render(<Harness onPick={() => {}} />);
    for (const p of ['all', 'anytime', 'morning', 'afternoon', 'evening']) {
      expect(screen.getByTestId(`phone-part-${p}`)).toHaveAttribute('data-drag-jump', p);
    }
  });

  it('opens the part a dragged row rests on, past the dwell, while clicks are stopped', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const tab = screen.getByTestId('phone-part-evening');
    document.elementsFromPoint = () => [tab];
    act(() => useDragStore.getState().startDrag('t1', 'touch'));

    const move = () =>
      window.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [{ clientX: 10, clientY: 10 }] }));
    act(() => move());
    expect(onPick).not.toHaveBeenCalled();
    // A finger resting still sends no more moves: the timer fires the jump.
    act(() => vi.advanceTimersByTime(DRAG_JUMP_DWELL_MS + 20));
    expect(onPick).toHaveBeenCalledWith('evening');
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a touch drag', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const tab = screen.getByTestId('phone-part-morning');
    document.elementsFromPoint = () => [tab];
    act(() => {
      window.dispatchEvent(Object.assign(new Event('touchmove'), { touches: [{ clientX: 10, clientY: 10 }] }));
      vi.advanceTimersByTime(DRAG_JUMP_DWELL_MS + 20);
    });
    expect(onPick).not.toHaveBeenCalled();
  });
});
