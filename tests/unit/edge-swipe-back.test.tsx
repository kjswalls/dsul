import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';

import { useEdgeSwipeBack } from '@/hooks/use-edge-swipe-back';

function Page({ onBack }: { onBack: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEdgeSwipeBack(ref, onBack);
  return <div ref={ref} data-testid="page" />;
}

let standalone = true;
beforeEach(() => {
  vi.useFakeTimers();
  standalone = true;
  window.matchMedia = ((q: string) => ({ matches: standalone && q.includes('standalone'), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function swipe(el: Element, xs: number[], startY = 300) {
  let t = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => t);
  fireEvent.touchStart(el, { touches: [{ clientX: xs[0], clientY: startY }] });
  for (const x of xs.slice(1)) {
    t += 16;
    fireEvent.touchMove(el, { touches: [{ clientX: x, clientY: startY }] });
  }
  fireEvent.touchEnd(el, { touches: [] });
  now.mockRestore();
  act(() => vi.advanceTimersByTime(300));
}

describe('swipe back from the left edge', () => {
  it('goes back on a swipe in from the edge, installed', () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Page onBack={onBack} />);
    swipe(getByTestId('page'), [8, 40, 120, 220]);
    expect(onBack).toHaveBeenCalled();
  });

  it('ignores a swipe that starts away from the edge', () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Page onBack={onBack} />);
    swipe(getByTestId('page'), [80, 120, 200, 300]);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('carries on through a second finger landing mid-swipe', () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Page onBack={onBack} />);
    const page = getByTestId('page');
    let t = 0;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => t);
    fireEvent.touchStart(page, { touches: [{ clientX: 8, clientY: 300 }] });
    t += 16;
    fireEvent.touchMove(page, { touches: [{ clientX: 60, clientY: 300 }] });
    fireEvent.touchStart(page, { touches: [{ clientX: 60, clientY: 300 }, { clientX: 200, clientY: 500 }] });
    fireEvent.touchEnd(page, { touches: [{ clientX: 60, clientY: 300 }] });
    t += 16;
    fireEvent.touchMove(page, { touches: [{ clientX: 160, clientY: 300 }] });
    t += 16;
    fireEvent.touchMove(page, { touches: [{ clientX: 260, clientY: 300 }] });
    fireEvent.touchEnd(page, { touches: [] });
    now.mockRestore();
    act(() => vi.advanceTimersByTime(300));
    expect(onBack).toHaveBeenCalled();
  });

  it('leaves it to the browser in a tab', () => {
    standalone = false;
    const onBack = vi.fn();
    const { getByTestId } = render(<Page onBack={onBack} />);
    swipe(getByTestId('page'), [8, 40, 120, 220]);
    expect(onBack).not.toHaveBeenCalled();
  });
});
