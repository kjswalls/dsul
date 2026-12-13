import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { REWRAP_ATTR, REWRAP_SHIMMER_MS, useCanvasEaseHold } from '@/hooks/use-canvas-ease-hold';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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
  container.dataset.canvasHold = '';
  // A canvas-container inside: the box is held whole, never per container.
  const inner = document.createElement('div');
  inner.className = 'canvas-container';
  container.append(inner);
  main.append(container);
  const column = document.createElement('div');
  root.append(main, column);
  document.body.append(root);
  let width = from;
  container.getBoundingClientRect = () => ({ width }) as DOMRect;
  const anim = new FakeTransition(column, 'width', (t) => {
    width = from + ((to - from) * t) / 300;
  });
  // The column has already moved a frame when transitionrun is heard.
  anim.currentTime = 16;
  const insideMain = new FakeTransition(main, 'width', () => {});
  root.getAnimations = () => [anim, insideMain] as unknown as Animation[];
  return { root, main, container, inner, column, anim };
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
      const { root, main, container, inner, column, anim } = shell(from, to);
      const { unmount } = renderHook(() => useCanvasEaseHold({ current: root }, { current: main }));
      column.dispatchEvent(Object.assign(new Event('transitionrun', { bubbles: true }), { propertyName: 'width' }));
      await flush();
      expect(container.style.width).toBe(`${Math.min(from, to)}px`);
      // Seeked back to where it was, so the ease carries on.
      expect(anim.currentTime).toBe(16);
      expect(inner.style.width).toBe('');
      anim.finish();
      await flush();
      expect(container.style.width).toBe('');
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
    expect(container.style.width).toBe('');
  });

  it('shimmers only the open titles whose wrapping the hold changed, and clears the mark when the pass ends', async () => {
    const { root, main, container, inner, column, anim } = shell(996, 656);
    // Two titles: one takes a second line at the narrow width, one fits either way.
    const rewraps = document.createElement('p');
    rewraps.dataset.rowTitle = 'open';
    const holds = document.createElement('p');
    holds.dataset.rowTitle = 'open';
    const muted = document.createElement('p');
    muted.dataset.rowTitle = 'muted';
    inner.append(rewraps, holds, muted);
    const narrow = () => container.style.width !== '';
    rewraps.getBoundingClientRect = () => ({ top: 0, left: 120, width: 500, height: narrow() ? 40 : 20 }) as DOMRect;
    holds.getBoundingClientRect = () => ({ top: 50, left: 120, width: 300, height: 20 }) as DOMRect;
    muted.getBoundingClientRect = () => ({ top: 80, left: 120, width: 500, height: narrow() ? 40 : 20 }) as DOMRect;
    inner.getBoundingClientRect = () => ({ top: 0, left: 120, width: 500, height: 100 }) as DOMRect;
    const fakeAnimation = () => ({ finished: new Promise(() => {}), cancel() {} }) as unknown as Animation;
    for (const el of [container, inner, rewraps, holds, muted]) el.animate = fakeAnimation;

    renderHook(() => useCanvasEaseHold({ current: root }, { current: main }));
    column.dispatchEvent(Object.assign(new Event('transitionrun', { bubbles: true }), { propertyName: 'width' }));
    await flush();
    expect(narrow()).toBe(true);
    expect(rewraps.hasAttribute(REWRAP_ATTR)).toBe(true);
    expect(rewraps.style.getPropertyValue('--planner-shimmer-x')).toBe('120px');
    expect(holds.hasAttribute(REWRAP_ATTR)).toBe(false);
    expect(muted.hasAttribute(REWRAP_ATTR)).toBe(false);

    rewraps.dispatchEvent(Object.assign(new Event('animationend'), { animationName: 'planner-rewrap-ink' }));
    expect(rewraps.hasAttribute(REWRAP_ATTR)).toBe(false);
    expect(rewraps.style.getPropertyValue('--planner-shimmer-x')).toBe('');

    // Closing again lets the hold go, the title unwraps, and it shimmers once more.
    anim.finish();
    await flush();
    expect(narrow()).toBe(false);
    expect(rewraps.hasAttribute(REWRAP_ATTR)).toBe(true);
  });

  it('keeps the CSS pass the same length as the module, gated on both motion vetoes and the preview shimmer', () => {
    const css = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');
    const at = css.indexOf('/* ── Rewrap shimmer');
    const section = css.slice(at, css.indexOf('/* ──', at + 10)).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(section).toContain(`planner-rewrap-ink ${REWRAP_SHIMMER_MS}ms`);
    expect(section).toContain(`planner-rewrap-sweep ${REWRAP_SHIMMER_MS}ms`);
    expect(section).toContain('@media (prefers-reduced-motion: no-preference) and (forced-colors: none)');
    expect(section).toContain(`:root:not([data-reduce-motion='true']):not([data-planner-shimmer]) [data-row-title='open'][${REWRAP_ATTR}]`);
    expect(section).not.toMatch(/(^|[\s;{])(transition[a-z-]*|opacity)\s*:/m);
    expect(section).not.toContain('muted\'');
  });
});
