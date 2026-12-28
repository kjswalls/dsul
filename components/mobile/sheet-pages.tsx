'use client';

import { useEffect, useLayoutEffect, useRef, type ComponentProps, type RefObject } from 'react';

/**
 * Pages inside a phone sheet (Settings and its panes, a leftover's calendar)
 * change as iOS changes them: the new one comes in from the right and pushes
 * the old one off to the left, and Back runs it the other way (Kirby,
 * 2026-12-28).
 *
 * The two travel edge to edge rather than one over the other: a sheet's pages
 * have no ground of their own to cover with, and a page is never faded, since
 * it is the parent of every lime switch on it. The bar's title and Back key
 * carry no lime, so those cross-fade.
 *
 * The page that leaves is its own old node, put back once React has let go of
 * it, so it is exactly what was on screen. usePhoneSheet doesn't count it
 * (`data-sheet-float`).
 */
type Kind = 'page' | 'title' | 'key';

const SLIDE: KeyframeAnimationOptions = { duration: 380, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
/** How far a title drifts as it fades. */
const TITLE_PX = 56;
/** A page that changes this soon after Back or Forward was changed by it. */
const POP_MS = 600;

const still = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-reduce-motion');

interface Gone {
  el: HTMLElement;
  parent: HTMLElement;
  depth: number;
  scroll: number;
  /** Where a slide cut short had got to. */
  x: number;
  box: { left: number; top: number; width: number; height: number };
}
interface Pop {
  at: number;
  /** The browser drew the change itself, as Safari's edge swipe does. */
  drawn: boolean;
}

export function SheetPage({
  page,
  depth,
  kind = 'page',
  ...props
}: {
  /** Which page this is. A change of it is a slide. */
  page: string;
  /** How many levels in: deeper comes from the right. */
  depth: number;
  kind?: Kind;
} & ComponentProps<'div'>) {
  const goneRef = useRef<Gone | null>(null);
  const popRef = useRef<Pop | null>(null);
  const frameRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      popRef.current = { at: performance.now(), drawn: !!e.hasUAVisualTransition };
    };
    // Captured, to be heard before the router acts on it.
    window.addEventListener('popstate', onPop, true);
    return () => window.removeEventListener('popstate', onPop, true);
  }, []);
  return <Leaf key={page} depth={depth} kind={kind} goneRef={goneRef} popRef={popRef} frameRef={frameRef} {...props} />;
}

function Leaf({
  depth,
  kind,
  goneRef,
  popRef,
  frameRef,
  ...props
}: { depth: number; kind: Kind; goneRef: RefObject<Gone | null>; popRef: RefObject<Pop | null>; frameRef: RefObject<HTMLElement | null> } & ComponentProps<'div'>) {
  const ref = useRef<HTMLDivElement>(null);
  const at = useRef(depth);
  useLayoutEffect(() => {
    at.current = depth;
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const was = goneRef.current;
    goneRef.current = null;
    if (was && !was.el.isConnected && 'animate' in el && !still()) {
      const popped = popRef.current && performance.now() - popRef.current.at < POP_MS ? popRef.current : null;
      // One that was already on its way out has been overtaken. Its own only: the
      // glow behind Settings and the list on it leave the same sheet together.
      frameRef.current?.remove();
      if (!popped?.drawn) frameRef.current = slide(was, el, kind, at.current === was.depth ? !popped : at.current > was.depth);
    }
    // Runs while the old page is still in the document, just before React takes it out.
    return () => {
      const parent = el.parentElement;
      if (!parent) return;
      goneRef.current = {
        el,
        parent,
        depth: at.current,
        scroll: el.scrollTop,
        x: kind === 'page' && el.getAnimations?.().length ? new DOMMatrix(getComputedStyle(el).transform).m41 : 0,
        box: { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight },
      };
    };
  }, [frameRef, goneRef, kind, popRef]);

  return <div ref={ref} {...props} />;
}

function slide(was: Gone, el: HTMLElement, kind: Kind, forward: boolean): HTMLElement {
  const { parent, box } = was;
  const old = was.el;
  for (const n of [old, ...old.querySelectorAll('*')]) {
    for (const attr of ['id', 'data-testid', 'role']) n.removeAttribute(attr);
  }
  const frame = document.createElement('div');
  frame.dataset.sheetLeaving = kind;
  frame.dataset.sheetFloat = '';
  frame.inert = true;
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, {
    position: 'absolute',
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    // Never past the sheet's foot, or the sheet itself would scroll.
    maxHeight: `calc(100% - ${box.top}px)`,
    overflow: kind === 'page' ? 'hidden' : 'visible',
    pointerEvents: 'none',
    zIndex: getComputedStyle(el).zIndex,
  });
  Object.assign(old.style, { position: 'absolute', inset: 'auto', left: '0', top: '0', width: `${box.width}px`, height: `${box.height}px`, margin: '0' });
  frame.append(old);
  parent.append(frame);
  old.scrollTop = was.scroll;

  const dir = forward ? 1 : -1;
  const at = (x: number) => `translate3d(${x}px, 0, 0)`;
  let leaving: Animation;
  if (kind === 'page') {
    // Side by side the whole way, from wherever a slide cut short had got to.
    el.animate([{ transform: at(was.x + dir * box.width) }, { transform: at(0) }], SLIDE);
    leaving = old.animate([{ transform: at(was.x) }, { transform: at(-dir * box.width) }], { ...SLIDE, fill: 'forwards' });
  } else {
    const px = kind === 'title' ? TITLE_PX * dir : 0;
    el.animate([{ transform: at(px), opacity: 0 }, { transform: at(0), opacity: 1 }], SLIDE);
    leaving = old.animate([{ opacity: 1 }, { transform: at(-px), opacity: 0 }], { ...SLIDE, duration: 220, fill: 'forwards' });
  }
  leaving.onfinish = leaving.oncancel = () => frame.remove();
  return frame;
}
