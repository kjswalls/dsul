import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { DISPLAY_DIP, DIP_ID, useDisplayDip } from '@/hooks/use-display-dip';
import { useViewStore } from '@/lib/view-store';
import { usePlannerStore } from '@/lib/planner-store';

// jsdom has no Web Animations: each element records what it was asked to play.
type Played = { keyframes: Keyframe[]; options: KeyframeAnimationOptions; anim: { id: string; cancel: () => void } };

function target() {
  const el = document.createElement('div');
  const played: Played[] = [];
  const live: Played['anim'][] = [];
  (el as unknown as { animate: unknown }).animate = (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
    const anim = { id: '', cancel: vi.fn(() => live.splice(live.indexOf(anim), 1)) };
    live.push(anim);
    played.push({ keyframes, options, anim });
    return anim;
  };
  (el as unknown as { getAnimations: unknown }).getAnimations = () => [...live];
  return { el, played };
}

let frames: FrameRequestCallback[] = [];
const flush = () => {
  const run = frames;
  frames = [];
  run.forEach((f) => f(0));
};

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useViewStore.setState({ canvasGroupBy: 'none', braindumpGroupBy: 'none' });
});

describe('useDisplayDip', () => {
  it('dips the canvas view from faint on a Display change, on the next frame', () => {
    const { el, played } = target();
    renderHook(() => useDisplayDip('canvas', { current: el }));
    useViewStore.getState().setCanvasGroupBy('project');
    expect(played).toHaveLength(0);
    flush();
    expect(played).toHaveLength(1);
    expect(played[0].keyframes[0]).toMatchObject({ opacity: DISPLAY_DIP.fromOpacity });
    expect(played[0].keyframes[1]).toMatchObject({ opacity: 1 });
    expect(played[0].options.duration).toBe(DISPLAY_DIP.durationMs);
    // Nothing outlives the dip: no fill, so lime is never faded at rest.
    expect(played[0].options.fill).toBeUndefined();
    expect(played[0].anim.id).toBe(DIP_ID);
  });

  it("answers Show paused, which lives on the planner store", () => {
    const { el, played } = target();
    renderHook(() => useDisplayDip('canvas', { current: el }));
    const was = usePlannerStore.getState().showPausedOnGrid;
    usePlannerStore.getState().setShowPausedOnGrid(!was);
    flush();
    usePlannerStore.getState().setShowPausedOnGrid(was);
    expect(played).toHaveLength(1);
  });

  it("answers Show skipped, which lives there too", () => {
    const { el, played } = target();
    renderHook(() => useDisplayDip('canvas', { current: el }));
    usePlannerStore.getState().setShowSkippedOnGrid(false);
    flush();
    usePlannerStore.getState().setShowSkippedOnGrid(true);
    expect(played).toHaveLength(1);
  });

  it("never dips for the other surface's settings or a scope switch", () => {
    const { el, played } = target();
    renderHook(() => useDisplayDip('braindump', { current: el }));
    useViewStore.getState().setCanvasGroupBy('project');
    useViewStore.getState().setScope('week');
    flush();
    useViewStore.getState().setScope('day');
    expect(played).toHaveLength(0);
    useViewStore.getState().setBraindumpGroupBy('project');
    flush();
    expect(played).toHaveLength(1);
  });

  it('fades the children of a display: contents root, and restarts a dip mid-dip', () => {
    const root = document.createElement('div');
    const a = target();
    root.append(a.el);
    renderHook(() => useDisplayDip('canvas', { current: root }, { children: true }));
    useViewStore.getState().setCanvasGroupBy('project');
    flush();
    useViewStore.getState().setCanvasGroupBy('none');
    flush();
    expect(a.played).toHaveLength(2);
    expect(a.played[0].anim.cancel).toHaveBeenCalled();
  });

  it('stays still under reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const { el, played } = target();
    renderHook(() => useDisplayDip('canvas', { current: el }));
    useViewStore.getState().setCanvasGroupBy('project');
    flush();
    expect(played).toHaveLength(0);
  });
});
