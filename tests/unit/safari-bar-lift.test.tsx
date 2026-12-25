/**
 * The bar's lift over Safari's (and Edge's) own bar while a keyboard goes
 * down (Kirby, 2026-12-25: "it still jumps a bit when revealing stuff that
 * was underneath it"). The shell grows back to the full screen on a curve;
 * read mid-curve, its bottom is still above the browser's bar, so the lift
 * read 0 and then the real height once the shell landed, and the bar's foot
 * moved twice. These fake the browser: a visual viewport, the shell's box,
 * and the marks use-keyboard-frame puts on it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, cleanup } from '@testing-library/react';
import { useRef } from 'react';
import { useSafariBarLift, SHELL_LAND_MS } from '@/hooks/use-safari-bar-lift';

const SCREEN = 800;
/** How much of the page the browser's bar covers at rest. */
const BAR = 60;
const KEYBOARD = 336;

class FakeViewport extends EventTarget {
  height = SCREEN - BAR;
  scale = 1;
  offsetTop = 0;
}

let vv: FakeViewport;
let shellBottom = SCREEN;
let observers: Array<() => void> = [];

function Shell() {
  const ref = useRef<HTMLDivElement>(null);
  useSafariBarLift(ref);
  return <div ref={ref} data-testid="shell" />;
}

const shell = () => document.querySelector<HTMLElement>('[data-testid="shell"]')!;
const lift = () => shell().style.getPropertyValue('--m-safari-under');
/** A frame of the shell's height moving: its box changes, the observer hears. */
function frame(bottom: number, vvHeight = vv.height) {
  act(() => {
    shellBottom = bottom;
    vv.height = vvHeight;
    observers.forEach((f) => f());
    vi.advanceTimersByTime(20);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vv = new FakeViewport();
  shellBottom = SCREEN;
  observers = [];
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: () => void) {}
      observe() {
        observers.push(this.cb);
      }
      disconnect() {}
    }
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ bottom: shellBottom, top: 0, left: 0, right: 390, width: 390, height: shellBottom, x: 0, y: 0 }) as DOMRect
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the lift while a keyboard goes down', () => {
  it('reads the bar at rest', () => {
    render(<Shell />);
    act(() => vi.advanceTimersByTime(20));
    expect(lift()).toBe(`${BAR}px`);
  });

  it('keeps the resting lift while the keyboard is up and while the shell grows back', () => {
    render(<Shell />);
    act(() => vi.advanceTimersByTime(20));
    // The keyboard comes up: the shell is clamped above it.
    act(() => shell().setAttribute('data-keyboard', ''));
    frame(SCREEN - KEYBOARD, SCREEN - KEYBOARD);
    expect(lift()).toBe(`${BAR}px`);

    // It goes down: the mark comes off and the shell grows back on a curve
    // while the viewport gives the keyboard back. Every frame on the way, the
    // lift stays where the bar will land.
    act(() => shell().removeAttribute('data-keyboard'));
    const seen = new Set<string>();
    for (let i = 1; i <= 8; i++) {
      const t = i / 8;
      frame(SCREEN - KEYBOARD + KEYBOARD * t, SCREEN - KEYBOARD + (KEYBOARD - BAR) * t);
      seen.add(lift());
    }
    expect([...seen]).toEqual([`${BAR}px`]);
  });

  it('reads again once the shell has landed', () => {
    render(<Shell />);
    act(() => vi.advanceTimersByTime(20));
    act(() => shell().setAttribute('data-keyboard', ''));
    frame(SCREEN - KEYBOARD, SCREEN - KEYBOARD);
    act(() => shell().removeAttribute('data-keyboard'));
    // The browser's bar came back shorter than it left (it compacted).
    frame(SCREEN, SCREEN - 40);
    expect(lift()).toBe(`${BAR}px`);
    act(() => {
      shell().dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'height' }));
      vi.advanceTimersByTime(20);
    });
    expect(lift()).toBe('40px');
  });

  it('lands without a transitionend too (reduced motion)', () => {
    render(<Shell />);
    act(() => vi.advanceTimersByTime(20));
    act(() => shell().setAttribute('data-keyboard', ''));
    frame(SCREEN - KEYBOARD, SCREEN - KEYBOARD);
    act(() => shell().removeAttribute('data-keyboard'));
    frame(SCREEN, SCREEN - 40);
    expect(lift()).toBe(`${BAR}px`);
    act(() => vi.advanceTimersByTime(SHELL_LAND_MS + 20));
    expect(lift()).toBe('40px');
  });
});
