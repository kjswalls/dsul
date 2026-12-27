'use client';

import { useCallback, useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import { ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * What was tapped becomes its own menu (Kirby's pick F, 2026-12-27, after the
 * Claude app's submenus): it grows from the tapped word or row, which turns
 * into the menu's title, while the rest of the sheet steps back. Nothing
 * else moves, so the eye stays where the finger was.
 *
 * It lives inside the sheet, never in a portal: the sheet traps focus, and
 * the menu follows the sheet if that is dragged. It is held by its bottom
 * edge, as the sheet is, so a sheet that grows a line under it does not
 * carry it along. usePhoneSheet leaves it out of the sheet's own height
 * (`data-sheet-float`) and never takes its touches for a drag.
 */
export interface GrowMenuHandle {
  /** Fold back into whatever it grew from, then `onClose`. */
  close(): void;
}

/** Clear of the sheet's edges, as its contents are. */
const SIDE = 16;
const TOP = 12;
/** A long list opening low on the sheet moves up rather than show less than this. */
const LEAST = 300;

const still = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-reduce-motion');

const boxIn = (el: HTMLElement, sheet: HTMLElement) => {
  const a = el.getBoundingClientRect();
  const s = sheet.getBoundingClientRect();
  return { left: a.left - s.left, width: a.width, bottom: s.bottom - a.bottom, height: a.height };
};
const px = (box: Record<string, number>) => Object.fromEntries(Object.entries(box).map(([k, v]) => [k, `${v}px`]));

export function GrowMenu({
  from,
  title,
  value,
  keys,
  onClose,
  children,
  testId,
  ref,
}: {
  /** What was tapped. Read again as the menu folds: it may have moved. */
  from: () => HTMLElement | null;
  title: string;
  /** What is chosen now, on the title's line. */
  value?: string;
  /** Buttons at the end of the title's line, like a month's arrows. */
  keys?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  ref?: Ref<GrowMenuHandle>;
}) {
  const veil = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const live = useRef({ from, onClose });
  useLayoutEffect(() => {
    live.current = { from, onClose };
  });

  useLayoutEffect(() => {
    const el = menu.current;
    const sheet = el?.offsetParent ?? el?.parentElement;
    const start = live.current.from();
    if (!el || !(sheet instanceof HTMLElement) || !start || !list.current) return;
    const a = boxIn(start, sheet);
    const tall = sheet.clientHeight;
    const top = tall - a.bottom - a.height;
    const want = el.offsetHeight - list.current.clientHeight + list.current.scrollHeight;
    const below = tall - top - SIDE;
    const height = Math.min(want, Math.max(below, LEAST), tall - SIDE - TOP);
    const bottom = Math.min(tall - top - height, tall - TOP - height);
    const end = { left: SIDE, width: sheet.clientWidth - SIDE * 2, bottom: Math.max(SIDE, bottom), height };
    el.style.bottom = `${end.bottom}px`;
    // The sheet may lose a line while this is open, and never cuts it off.
    el.style.height = `min(${height}px, calc(100% - ${end.bottom + TOP}px))`;

    // The value in force, else the first that can be picked.
    const rows = [...list.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
    (rows.find((r) => r.getAttribute('aria-checked') === 'true') ?? rows[0])?.focus({ preventScroll: true });

    if (still() || !('animate' in el)) return;
    el.animate([{ ...px(a), opacity: 0.3 }, { opacity: 1, offset: 0.35 }, { ...px(end), opacity: 1 }], {
      duration: 400,
      easing: 'cubic-bezier(0.25, 1.1, 0.4, 1)',
    });
    list.current.animate([{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }], {
      duration: 240,
      delay: 60,
      fill: 'backwards',
      easing: 'ease-out',
    });
    veil.current?.animate([{ opacity: 0 }, {}], { duration: 220 });
  }, []);

  const close = useCallback(() => {
    const el = menu.current;
    const back = live.current.from();
    const sheet = el?.offsetParent;
    // A copy folds away, so the sheet itself is ready for the next tap at once.
    if (el && back && sheet instanceof HTMLElement && 'animate' in el && !still()) {
      const ghost = el.cloneNode(true) as HTMLElement;
      const now = boxIn(el, sheet);
      for (const n of [ghost, ...ghost.querySelectorAll('*')]) {
        for (const attr of ['id', 'data-testid', 'role']) n.removeAttribute(attr);
      }
      ghost.inert = true;
      ghost.setAttribute('aria-hidden', 'true');
      Object.assign(ghost.style, px(now), { right: 'auto', pointerEvents: 'none' });
      const scrolled = list.current?.scrollTop ?? 0;
      sheet.append(ghost);
      if (ghost.lastElementChild) ghost.lastElementChild.scrollTop = scrolled;
      // Next frame: the pick may just have changed the words it goes back to.
      requestAnimationFrame(() => {
        const to = boxIn(live.current.from() ?? back, sheet);
        const fold = ghost.animate([{ ...px(now), opacity: 1 }, { opacity: 1, offset: 0.55 }, { ...px(to), opacity: 0 }], {
          duration: 260,
          easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
          fill: 'forwards',
        });
        fold.onfinish = fold.oncancel = () => ghost.remove();
      });
    }
    live.current.onClose();
  }, []);
  useImperativeHandle(ref, () => ({ close }), [close]);

  return (
    <>
      <div ref={veil} aria-hidden data-sheet-float="" data-sheet-no-drag="" data-testid="grow-menu-veil" onClick={close} className="m-grow-veil" />
      <div
        ref={menu}
        role="group"
        aria-label={title}
        data-testid={testId}
        data-sheet-float=""
        data-sheet-no-drag=""
        className="m-grow-menu absolute inset-x-4 z-30 flex flex-col overflow-hidden"
      >
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-expanded
            aria-label={`${title}, close`}
            data-testid="grow-menu-title"
            onClick={close}
            className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 px-3.5 text-left text-[15px]"
          >
            <span className={cn('truncate font-semibold', !keys && 'flex-1')}>{title}</span>
            {value && <span className="max-w-[60%] truncate text-sm text-muted-foreground">{value}</span>}
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          </button>
          {keys && <div className="flex shrink-0 pr-1">{keys}</div>}
        </div>
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t-[0.5px] border-border py-1">
          {children}
        </div>
      </div>
    </>
  );
}
