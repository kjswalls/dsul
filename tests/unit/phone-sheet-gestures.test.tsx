import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useRef, useState } from 'react';

import { useTapOutsideCloses } from '@/hooks/use-tap-outside-closes';
import { useSheetDrag, type SheetDetent } from '@/hooks/use-sheet-drag';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function OutsideHost({ onClose, onRow }: { onClose: () => void; onRow: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(true);
  useTapOutsideCloses(ref, open, () => {
    setOpen(false);
    onClose();
  });
  return (
    <div>
      <button data-testid="row" onPointerDown={onRow} onClick={onRow}>
        row
      </button>
      <div data-testid="mobile-dock">
        <button data-testid="dock-key" onClick={onRow}>
          key
        </button>
      </div>
      {open && (
        <div ref={ref} data-testid="sheet">
          <button data-testid="inside" onClick={onRow}>
            inside
          </button>
        </div>
      )}
    </div>
  );
}

const tap = (el: Element, at = { clientX: 5, clientY: 5 }) => {
  fireEvent.pointerDown(el, { isPrimary: true, button: 0, pointerType: 'touch', ...at });
  fireEvent.pointerUp(el, { isPrimary: true, button: 0, pointerType: 'touch', ...at });
  fireEvent.click(el);
};

describe('the first tap outside a sheet', () => {
  it('only closes the sheet: the row under the finger never hears it', () => {
    const onClose = vi.fn();
    const onRow = vi.fn();
    const { getByTestId, queryByTestId } = render(<OutsideHost onClose={onClose} onRow={onRow} />);
    tap(getByTestId('row'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRow).not.toHaveBeenCalled();
    expect(queryByTestId('sheet')).toBeNull();
  });

  it('lets the next tap through once the sheet is closed', () => {
    vi.useFakeTimers();
    const onRow = vi.fn();
    const { getByTestId } = render(<OutsideHost onClose={() => {}} onRow={onRow} />);
    tap(getByTestId('row'));
    act(() => vi.advanceTimersByTime(500));
    tap(getByTestId('row'));
    expect(onRow).toHaveBeenCalled();
  });

  it('leaves taps inside the sheet and on the bar alone', () => {
    const onClose = vi.fn();
    const onRow = vi.fn();
    const { getByTestId } = render(<OutsideHost onClose={onClose} onRow={onRow} />);
    tap(getByTestId('inside'));
    tap(getByTestId('dock-key'));
    expect(onClose).not.toHaveBeenCalled();
    expect(onRow).toHaveBeenCalledTimes(2);
  });

  it('does not close for a drag across the page behind it', () => {
    const onClose = vi.fn();
    const { getByTestId } = render(<OutsideHost onClose={onClose} onRow={() => {}} />);
    const row = getByTestId('row');
    fireEvent.pointerDown(row, { isPrimary: true, button: 0, pointerType: 'touch', clientX: 5, clientY: 5 });
    fireEvent.pointerMove(row, { isPrimary: true, pointerType: 'touch', clientX: 5, clientY: 60 });
    fireEvent.pointerUp(row, { isPrimary: true, button: 0, pointerType: 'touch', clientX: 5, clientY: 60 });
    expect(onClose).not.toHaveBeenCalled();
  });
});

function DragHost({ onClose, onDetent, detent = 'half' }: { onClose: () => void; onDetent: (d: SheetDetent) => void; detent?: SheetDetent }) {
  const ref = useRef<HTMLDivElement>(null);
  useSheetDrag(ref, {
    enabled: true,
    detent,
    stops: () => ({ half: 400, full: 40 }),
    onDetent,
    onClose,
  });
  return (
    <div ref={ref} data-testid="sheet">
      <div data-sheet-handle="" data-testid="handle" />
      <div data-testid="body" />
    </div>
  );
}

function drag(el: Element, ys: number[], stepMs = 16) {
  let t = 1000;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => t);
  fireEvent.touchStart(el, { touches: [{ clientX: 100, clientY: ys[0] }] });
  for (const y of ys.slice(1)) {
    t += stepMs;
    fireEvent.touchMove(el, { touches: [{ clientX: 100, clientY: y }] });
  }
  fireEvent.touchEnd(el, { touches: [] });
  now.mockRestore();
}

describe('a sheet that follows the finger', () => {
  it('closes on a fling down from half', () => {
    const onClose = vi.fn();
    const { getByTestId } = render(<DragHost onClose={onClose} onDetent={() => {}} />);
    drag(getByTestId('handle'), [410, 430, 470, 520]);
    fireEvent.transitionEnd(getByTestId('sheet'), { propertyName: 'transform' });
    expect(onClose).toHaveBeenCalled();
  });

  it('rises to full on a push up from the list at half', () => {
    const onDetent = vi.fn();
    const { getByTestId } = render(<DragHost onClose={() => {}} onDetent={onDetent} />);
    drag(getByTestId('body'), [600, 580, 540, 480]);
    fireEvent.transitionEnd(getByTestId('sheet'), { propertyName: 'transform' });
    expect(onDetent).toHaveBeenCalledWith('full');
  });

  it('settles back where it was after a small slow pull', () => {
    const onDetent = vi.fn();
    const onClose = vi.fn();
    const { getByTestId } = render(<DragHost onClose={onClose} onDetent={onDetent} />);
    drag(getByTestId('handle'), [410, 418, 426, 430], 200);
    fireEvent.transitionEnd(getByTestId('sheet'), { propertyName: 'transform' });
    expect(onDetent).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect((getByTestId('sheet') as HTMLElement).style.transform).toBe('');
  });

  it('drops to half, not closed, on a gentle fling down from full', () => {
    const onDetent = vi.fn();
    const onClose = vi.fn();
    const { getByTestId } = render(<DragHost detent="full" onClose={onClose} onDetent={onDetent} />);
    drag(getByTestId('handle'), [50, 60, 75, 90]);
    fireEvent.transitionEnd(getByTestId('sheet'), { propertyName: 'transform' });
    expect(onDetent).toHaveBeenCalledWith('half');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves a finger held still first to the row under it (its drag or peek)', () => {
    const onClose = vi.fn();
    const { getByTestId } = render(<DragHost onClose={onClose} onDetent={() => {}} />);
    const body = getByTestId('body');
    let t = 1000;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => t);
    fireEvent.touchStart(body, { touches: [{ clientX: 100, clientY: 500 }] });
    t += 900;
    fireEvent.touchMove(body, { touches: [{ clientX: 100, clientY: 560 }] });
    fireEvent.touchEnd(body, { touches: [] });
    now.mockRestore();
    expect((getByTestId('sheet') as HTMLElement).style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves a move the browser is already scrolling to the list', () => {
    const onClose = vi.fn();
    const { getByTestId } = render(<DragHost onClose={onClose} onDetent={() => {}} />);
    const handle = getByTestId('handle');
    fireEvent.touchStart(handle, { touches: [{ clientX: 100, clientY: 410 }] });
    // Past the browser's own slop, a touchmove can no longer be cancelled.
    const move = new Event('touchmove', { bubbles: true, cancelable: false });
    Object.defineProperty(move, 'touches', { value: [{ clientX: 100, clientY: 470 }] });
    handle.dispatchEvent(move);
    fireEvent.touchEnd(handle, { touches: [] });
    expect((getByTestId('sheet') as HTMLElement).style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves a sideways move to the row', () => {
    const onClose = vi.fn();
    const onDetent = vi.fn();
    const { getByTestId } = render(<DragHost onClose={onClose} onDetent={onDetent} />);
    const body = getByTestId('body');
    fireEvent.touchStart(body, { touches: [{ clientX: 100, clientY: 500 }] });
    fireEvent.touchMove(body, { touches: [{ clientX: 160, clientY: 505 }] });
    fireEvent.touchEnd(body, { touches: [] });
    expect((getByTestId('sheet') as HTMLElement).style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
    expect(onDetent).not.toHaveBeenCalled();
  });
});
