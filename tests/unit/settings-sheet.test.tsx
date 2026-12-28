/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Settings as a sheet on the phone (components/settings/settings-sheet.tsx):
 * ✕ leaves to where it was opened from, over every pane visited in it, and a
 * pane has Back beside it. jsdom has no Navigation API, so one is stood in.
 */
const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));

import { SettingsSheet, SHEET_LEAVE_MS } from '@/components/settings/settings-sheet';
import { __resetPhonePagesForTests, startPageCount } from '@/lib/phone-pages';

const at = (index: number) =>
  Object.defineProperty(window, 'navigation', { configurable: true, value: { currentEntry: { index } } });

let go: ReturnType<typeof vi.spyOn>;
let back: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
  back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
  at(3);
  startPageCount('/');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  nav.push.mockClear();
  __resetPhonePagesForTests();
  window.history.replaceState(null, '', '/');
  delete (window as unknown as { navigation?: unknown }).navigation;
});

const leave = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  act(() => void vi.advanceTimersByTime(SHEET_LEAVE_MS + 1));
};

describe('SettingsSheet', () => {
  // How far down it is pushed, before a frame has run.
  const pushed = () => screen.getByTestId('settings-sheet').style.transform;

  it('rises when opened from the planner, whose address is still the one showing', () => {
    // As on a real tap: Next moves the address and the page count after this renders.
    render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    expect(pushed()).not.toBe('');
  });

  it('is just there on a fresh load', () => {
    window.history.replaceState(null, '', '/settings');
    render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    expect(pushed()).toBe('');
  });

  it('steps back to the page it was opened from', () => {
    at(4);
    render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    expect(screen.getByText('Settings')).toBeInTheDocument();
    leave();
    expect(go).toHaveBeenCalledWith(-1);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('steps back over the panes visited in it', () => {
    at(4);
    const { rerender } = render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    at(5);
    rerender(<SettingsSheet pane="look">rows</SettingsSheet>);
    fireEvent.click(screen.getByTestId('settings-sheet-back'));
    expect(back).toHaveBeenCalledTimes(1);
    at(6);
    rerender(<SettingsSheet pane={null}>rows</SettingsSheet>);
    leave();
    expect(go).toHaveBeenCalledWith(-3);
  });

  it('closes from inside a pane too, over the ones before it', () => {
    at(4);
    const { rerender } = render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    expect(screen.queryByTestId('settings-sheet-back')).toBeNull();
    at(5);
    rerender(<SettingsSheet pane="look">rows</SettingsSheet>);
    expect(screen.getByTestId('settings-sheet-back')).toBeInTheDocument();
    leave();
    expect(go).toHaveBeenCalledWith(-2);
  });

  it('goes home from a fresh load, and Back from a pane opened straight is the first page', () => {
    at(3);
    window.history.replaceState(null, '', '/settings/look');
    const { rerender } = render(<SettingsSheet pane="look">rows</SettingsSheet>);
    fireEvent.click(screen.getByTestId('settings-sheet-back'));
    expect(back).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/settings');
    rerender(<SettingsSheet pane={null}>rows</SettingsSheet>);
    leave();
    expect(go).not.toHaveBeenCalled();
    expect(nav.push).toHaveBeenCalledWith('/');
  });
});

describe('pages in a sheet', () => {
  // jsdom has no Web Animations, so each move is written down instead.
  let moves: { el: Element; from: string; to: string; end: () => void }[];
  const real = Element.prototype.animate;
  beforeEach(() => {
    moves = [];
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('DOMMatrix', class { m41 = 0; });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(390);
    Element.prototype.animate = function (this: Element, frames: Keyframe[]) {
      const a = { onfinish: null as null | (() => void) };
      moves.push({ el: this, from: String(frames[0].transform), to: String(frames[1].transform), end: () => a.onfinish?.() });
      return a as unknown as Animation;
    } as typeof real;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (real) Element.prototype.animate = real;
    else delete (Element.prototype as { animate?: unknown }).animate;
  });

  const list = () => screen.getByTestId('settings-sheet-scroll');
  const listMoves = () => {
    const come = moves.find((m) => m.el === list());
    const go = moves[moves.indexOf(come!) + 1];
    return [come, go].map((m) => m && [m.from, m.to].map((t) => /-?\d+/.exec(t.replace('translate3d', ''))?.[0]));
  };
  const show = (pane: 'look' | null) => <SettingsSheet pane={pane}>{pane ?? 'rows'}</SettingsSheet>;

  it('comes in from the right going deeper, and out the same way going back', () => {
    const { rerender } = render(show(null));
    expect(moves).toHaveLength(0);
    rerender(show('look'));
    expect(listMoves()).toEqual([['390', '0'], ['0', '-390']]);
    moves.length = 0;
    rerender(show(null));
    expect(listMoves()).toEqual([['-390', '0'], ['0', '390']]);
  });

  it('keeps the old page out of reach, and drops it once it has gone', () => {
    const { rerender } = render(show(null));
    rerender(show('look'));
    const left = document.querySelector<HTMLElement>('[data-sheet-leaving=page]');
    expect(left?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelectorAll('[data-testid=settings-sheet-scroll]')).toHaveLength(1);
    moves.forEach((m) => m.end());
    expect(document.querySelector('[data-sheet-leaving]')).toBeNull();
  });

  it('takes the glow behind the list away with the list, not before it', () => {
    const { rerender } = render(<SettingsSheet pane={null} backdrop={<i data-glow="" />}>rows</SettingsSheet>);
    rerender(<SettingsSheet pane="look">look</SettingsSheet>);
    expect(document.querySelectorAll('[data-sheet-leaving=page]')).toHaveLength(2);
    expect(document.querySelector('[data-sheet-leaving=page] [data-glow]')).not.toBeNull();
    // Back before it has gone: the ones overtaken go, one each is left.
    rerender(<SettingsSheet pane={null} backdrop={<i data-glow="" />}>rows</SettingsSheet>);
    expect(document.querySelectorAll('[data-sheet-leaving=page]')).toHaveLength(2);
  });

  it('leaves the slide to a browser that drew its own, as an edge swipe does', () => {
    const { rerender } = render(show('look'));
    act(() => void window.dispatchEvent(Object.assign(new PopStateEvent('popstate'), { hasUAVisualTransition: true })));
    rerender(show(null));
    expect(moves).toHaveLength(0);
  });

  it('is still with animations off', () => {
    document.documentElement.setAttribute('data-reduce-motion', 'true');
    const { rerender } = render(show(null));
    rerender(show('look'));
    expect(moves).toHaveLength(0);
    document.documentElement.removeAttribute('data-reduce-motion');
  });
});
