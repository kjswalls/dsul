import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useCanvasEaseHold } from '@/hooks/use-canvas-ease-hold';

// jsdom has no Web Animations, so the shell is faked: one column whose width
// transition, seeked, moves the canvas container between 996px and 656px.
class FakeTransition {
  transitionProperty: string;
  effect: { target: Element; getComputedTiming: () => { endTime: number }; getTiming: () => { easing: string } };
  private t = 0;
  finished: Promise<void>;
  finish!: () => void;
  constructor(
    target: Element,
    prop: string,
    private onSeek: (t: number) => void
  ) {
    this.transitionProperty = prop;
    this.effect = { target, getComputedTiming: () => ({ endTime: 300 }), getTiming: () => ({ easing: 'ease-out' }) };
    this.finished = new Promise((res) => (this.finish = res));
  }
  get currentTime() {
    return this.t;
  }
  set currentTime(v: number) {
    this.t = v;
    this.onSeek(v);
  }
}

function shell(from: number, to: number) {
  const root = document.createElement('div');
  const main = document.createElement('main');
  const container = document.createElement('div');
  container.className = 'canvas-container';
  const wide = document.createElement('div');
  wide.className = 'canvas-container';
  wide.dataset.wide = 'true';
  main.append(container, wide);
  const column = document.createElement('div');
  root.append(main, column);
  document.body.append(root);
  let width = from;
  container.getBoundingClientRect = () => ({ width }) as DOMRect;
  wide.getBoundingClientRect = () => ({ width }) as DOMRect;
  const anim = new FakeTransition(column, 'width', (t) => {
    width = from + ((to - from) * t) / 300;
  });
  // The column has already moved a frame when transitionrun is heard.
  anim.currentTime = 16;
  const inner = new FakeTransition(main, 'width', () => {});
  root.getAnimations = () => [anim, inner] as unknown as Animation[];
  return { root, main, container, wide, column, anim };
}

beforeEach(() => {
  (globalThis as Record<string, unknown>).CSSTransition = FakeTransition;
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>).CSSTransition;
  document.body.innerHTML = '';
});

const flush = () => new Promise((r) => setTimeout(r, 40));

describe('useCanvasEaseHold', () => {
  it('holds the canvas at the narrower end of an ease, and lets go when it ends', async () => {
    for (const [from, to] of [
      [996, 656],
      [656, 996],
    ]) {
      const { root, main, container, wide, column, anim } = shell(from, to);
      const { unmount } = renderHook(() => useCanvasEaseHold({ current: root }, { current: main }));
      column.dispatchEvent(Object.assign(new Event('transitionrun', { bubbles: true }), { propertyName: 'width' }));
      await flush();
      expect(container.style.maxWidth).toBe(`${Math.min(from, to)}px`);
      // Seeked back to where it was, so the ease carries on.
      expect(anim.currentTime).toBe(16);
      // The week columns size themselves; never capped.
      expect(wide.style.maxWidth).toBe('');
      anim.finish();
      await flush();
      expect(container.style.maxWidth).toBe('');
      unmount();
      document.body.innerHTML = '';
    }
  });

  it('ignores transitions inside the canvas and non-layout properties', async () => {
    const { root, main, container, column } = shell(996, 656);
    renderHook(() => useCanvasEaseHold({ current: root }, { current: main }));
    main.dispatchEvent(Object.assign(new Event('transitionrun', { bubbles: true }), { propertyName: 'width' }));
    column.dispatchEvent(Object.assign(new Event('transitionrun', { bubbles: true }), { propertyName: 'opacity' }));
    await flush();
    expect(container.style.maxWidth).toBe('');
  });
});
