import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useTabSwipe } from '@/hooks/use-tab-swipe';
import { installPreviewEditGate } from '@/lib/preview-edit-gate';
import { tabPageDrawn, useMobileNavStore } from '@/lib/mobile-nav-store';
import { neighbourTab, tabSwipeCommits, TAB_SWIPE_SETTLE_MS, type TabPage } from '@/lib/tab-swipe';

const W = 400;
const pristine = useMobileNavStore.getState();
const nav = () => useMobileNavStore.getState();
const at = (): TabPage => (nav().activeTab === 'chat' ? 'chat' : nav().braindumpOpen ? 'braindump' : 'today');

let back = false;
let reduced = false;
let askShown = true;

function Shell() {
  const ref = useRef<HTMLDivElement>(null);
  const s = useMobileNavStore();
  useTabSwipe(ref, { current: at(), askShown, canGoBack: () => back });
  return (
    <div ref={ref} data-testid="ground">
      {(['braindump', 'today', 'chat'] as const).filter((p) => tabPageDrawn(p, s)).map((p) => (
        <div key={p} data-tab-page={p} data-testid={p}>
          <div data-testid={`${p}-open`} />
          <div data-phone-row="" data-testid={`${p}-row`} />
          <div data-testid={`${p}-wide`} style={{ overflowX: 'auto' }} />
          <div data-swipe-steps="1" data-testid={`${p}-parts`} />
        </div>
      ))}
    </div>
  );
}

let clock = 0;
beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  back = false;
  reduced = false;
  askShown = true;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => W });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: W });
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  useMobileNavStore.setState(pristine, true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

const touch = (x: number, y = 300) => ({ identifier: 1, clientX: x, clientY: y });
function drag(el: Element, xs: number[], { ms = 16, y = 300 } = {}) {
  act(() => void fireEvent.touchStart(el, { touches: [touch(xs[0])] }));
  for (const x of xs.slice(1)) {
    clock += ms;
    act(() => void fireEvent.touchMove(el, { touches: [touch(x, y)] }));
  }
}
const lift = (el: Element) => act(() => void fireEvent.touchEnd(el, { touches: [], changedTouches: [touch(0)] }));
const settle = () => act(() => void vi.advanceTimersByTime(TAB_SWIPE_SETTLE_MS + 20));
function swipe(el: Element, xs: number[], o?: { ms?: number; y?: number }) {
  drag(el, xs, o);
  lift(el);
  settle();
}

const LEFT = [300, 280, 200, 100];
const RIGHT = [100, 120, 200, 300];

describe('the order and the commit', () => {
  it('follows the bar, and stops at its ends', () => {
    expect(neighbourTab('today', 1, true)).toBe('chat');
    expect(neighbourTab('today', 1, false)).toBeNull();
    expect(neighbourTab('today', -1, true)).toBe('braindump');
    expect(neighbourTab('braindump', -1, true)).toBeNull();
    // The setup page, opened with no Ask tab in the bar, still has a way out.
    expect(neighbourTab('chat', -1, false)).toBe('today');
  });

  it('counts far enough or fast enough, and never one on its way back', () => {
    expect(tabSwipeCommits(160, 0, W)).toBe(true);
    expect(tabSwipeCommits(100, 0, W)).toBe(false);
    expect(tabSwipeCommits(40, 0.6, W)).toBe(true);
    expect(tabSwipeCommits(200, -0.5, W)).toBe(false);
    expect(tabSwipeCommits(0, 1, W)).toBe(false);
  });
});

describe('swiping between tabs', () => {
  it('moves left to Ask and right to Braindump, one tab at a time', () => {
    const r = render(<Shell />);
    swipe(r.getByTestId('today-open'), LEFT);
    expect(at()).toBe('chat');
    swipe(r.getByTestId('chat-open'), RIGHT);
    expect(at()).toBe('today');
    swipe(r.getByTestId('today-open'), RIGHT);
    expect(at()).toBe('braindump');
    swipe(r.getByTestId('braindump-open'), LEFT);
    expect(at()).toBe('today');
  });

  it('carries both pages with the finger, side by side, and leaves no transform behind', () => {
    const r = render(<Shell />);
    drag(r.getByTestId('today-open'), [300, 280, 230]);
    expect(r.getByTestId('today').style.transform).toBe('translate3d(-50px, 0, 0)');
    expect(r.getByTestId('chat').style.transform).toBe(`translate3d(${W - 50}px, 0, 0)`);
    expect(at()).toBe('today');
    clock += 200;
    lift(r.getByTestId('today-open'));
    settle();
    expect(at()).toBe('today');
    expect(r.queryByTestId('chat')).toBeNull();
    expect(r.getByTestId('today').style.transform).toBe('');
  });

  it('leaves a row, a box with more to scroll and a part of the day their own swipe', () => {
    const r = render(<Shell />);
    swipe(r.getByTestId('today-row'), LEFT);
    expect(at()).toBe('today');
    const wide = r.getByTestId('today-wide');
    Object.defineProperty(wide, 'scrollWidth', { configurable: true, value: 900 });
    swipe(wide, LEFT);
    expect(at()).toBe('today');
    swipe(r.getByTestId('today-parts'), LEFT);
    expect(at()).toBe('today');
    // The first part has none before it, and the box is at its start.
    swipe(wide, RIGHT);
    expect(at()).toBe('braindump');
  });

  it('works over the cached planner, whose press gate stops touches', () => {
    const r = render(<Shell />);
    const uninstall = installPreviewEditGate(r.getByTestId('today'));
    swipe(r.getByTestId('today-open'), LEFT);
    uninstall();
    expect(at()).toBe('chat');
  });

  it("leaves the browser's edge, a scroll and a held finger alone", () => {
    const r = render(<Shell />);
    const el = r.getByTestId('today-open');
    swipe(el, [10, 40, 150, 300]);
    swipe(el, [300, 290, 285], { y: 500 });
    swipe(el, LEFT, { ms: 400 });
    expect(at()).toBe('today');
    expect(nav().swipe).toBeNull();
  });

  it('in Ask, a swipe right is Back while there is somewhere to go back to', () => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    back = true;
    const r = render(<Shell />);
    swipe(r.getByTestId('chat-open'), RIGHT);
    expect(at()).toBe('chat');
  });

  it('a second swipe begun before the first settles goes on from where that one landed', () => {
    useMobileNavStore.setState({ braindumpOpen: true });
    const r = render(<Shell />);
    drag(r.getByTestId('braindump-open'), LEFT);
    lift(r.getByTestId('braindump-open'));
    expect(at()).toBe('today');
    swipe(r.getByTestId('today-open'), LEFT);
    expect(at()).toBe('chat');
  });

  it('a tab chosen mid-swipe wins, and nothing is left half way', () => {
    const r = render(<Shell />);
    drag(r.getByTestId('today-open'), [300, 280, 200]);
    act(() => nav().setBraindumpOpen(true));
    expect(nav().swipe).toBeNull();
    expect(r.getByTestId('today').style.transform).toBe('');
    lift(r.getByTestId('today-open'));
    settle();
    expect(at()).toBe('braindump');
  });

  it('under reduced motion changes as the finger lifts, with nothing moving', () => {
    reduced = true;
    const r = render(<Shell />);
    drag(r.getByTestId('today-open'), LEFT);
    expect(r.getByTestId('today').style.transform).toBe('');
    expect(r.queryByTestId('chat')).toBeNull();
    lift(r.getByTestId('today-open'));
    expect(at()).toBe('chat');
  });
});
