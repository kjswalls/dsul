'use client';

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowRight,
  Ban,
  CalendarDays,
  Check,
  ChevronRight,
  Inbox,
  MoreHorizontal,
  Pause,
  SkipForward,
  Sun,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { ItemTick, animateItemCheck } from '@/components/primitives/item-check';
import { ProgressBox } from '@/components/planner/routine-fold';
import { NotesProse } from '@/components/planner/notes-markdown';
import { formatDuration } from '@/components/primitives/pills';
import { usePeekStore, usePickDayStore, type PeekTarget } from '@/lib/peek-store';
import { usePlannerStore } from '@/lib/planner-store';
import { ITEM_VERBS, isDoneOn, isSkippedOn, occurrenceOn } from '@/lib/item-verbs';
import { canBraindump, canPickDay, canToday, canTomorrow, moveWords, phoneVerbContext, runPhoneMove } from '@/lib/phone-moves';
import { openEditFor } from '@/lib/ui-store';
import { openContainer } from '@/lib/open-container';
import { setGateOn } from '@/lib/gate-toggle';
import { routineStandingOn } from '@/lib/active';
import { accentColorForName } from '@/lib/accent-colors';
import { cadenceLabel } from '@/lib/cadence';
import { formatClock } from '@/lib/time-text';
import { formatTargetDay } from '@/lib/row-moves';
import { addDaysStr, weekStartOf, weekdayOf } from '@/lib/container-schedule';
import { createdDayOf } from '@/lib/item-created';
import { foldProgress } from '@/lib/routine-fold';
import { isRecurring, toDateStr } from '@/lib/recurrence';
import { prefersReducedMotion } from '@/lib/zen-transition';
import type { HabitItem, Item, Routine, Task } from '@/lib/planner-types';
import { cn } from '@/lib/utils';

/**
 * The peek (mobile overhaul phase 3, mock #d-r19; the lift and the keys are
 * Kirby's pick of 2026-12-28, mock peek-r1 "Keys"): a still long-hold on a row
 * softens the day and the row itself grows into a preview card where it sits,
 * with a row of keys under it. Tap the card to open what it shows; tap
 * anywhere else, or Escape, and it drops back into its row.
 *
 * Item keys: Today (a Braindump row), Tomorrow, Braindump, Pick a day, More
 * (the row's action sheet, which holds Delete). A habit, which can't be carried, gets Skip today in
 * Tomorrow's place, and a row with no such sheet (a Schedule
 * block) keeps Delete as its last key. Routine fold: Tick next, Skip today,
 * Pause. Each key is offered only where its item verb is (lib/item-verbs.ts,
 * through lib/phone-moves.ts), and each write re-reads the item from the store.
 *
 * The card grows to fit its subtasks and notes. Once it and the keys fill the
 * screen its own body scrolls, so the title and the keys always stay in view.
 *
 * Keys carry `data-peek-action`, so the finger that opened the peek can be
 * lifted straight onto one (hooks/use-peek-hold.ts).
 *
 * The blur is a backdrop filter on its own layer, never an opacity on the day,
 * and the card moves and grows but never fades: the lime ticks in both would
 * be faded through a parent. Only what holds no lime fades: the keys, the
 * card's words, and its paper as it lands.
 *
 * The card and each key keep a layer of their own the whole time
 * (will-change). A key that gave its layer up as its rise ended, a beat before
 * the card did, sat under the card's shadow for two frames (Kirby, 2026-12-28).
 */
export function PeekOverlay() {
  const target = usePeekStore((s) => s.target);
  const close = usePeekStore((s) => s.close);
  // What is drawn. It outlives the target by the drop back into the row.
  const [shown, setShown] = useState<PeekTarget | null>(target);
  if (target && target !== shown) setShown(target);
  const leaving = shown !== null && target === null;

  const layerRef = useRef<HTMLDivElement>(null);
  const boundsRef = useRef<HTMLDivElement>(null);
  /** The held row's top in the layer, taken as the peek opened. */
  const rowTop = useRef<number | null>(null);

  // Sit where the row is, pushed up only as far as the keys need. Every commit
  // may change the card's height (a tick, a catch-up), so it is asked each time.
  useLayoutEffect(() => {
    if (!shown || leaving) return;
    const layer = layerRef.current;
    if (rowTop.current === null && layer && shown.from?.isConnected) {
      rowTop.current = shown.from.getBoundingClientRect().top - layer.getBoundingClientRect().top;
    }
    sit(boundsRef.current, rowTop.current);
  });

  // The lift. The row is hidden while the card stands in for it.
  useLayoutEffect(() => {
    if (!shown) return;
    const row = shown.from;
    const stopLift = lift(layerRef.current, row);
    row?.setAttribute('data-peeked', '');
    const onResize = () => sit(boundsRef.current, rowTop.current);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      stopLift();
      row?.removeAttribute('data-peeked');
      rowTop.current = null;
    };
  }, [shown]);

  // The drop, then gone. In place of it, nothing: `at once`, reduced motion.
  useLayoutEffect(() => {
    if (!leaving) return;
    const gone = () => setShown(null);
    const row = shown?.from;
    const ms = usePeekStore.getState().atOnce ? 0 : drop(layerRef.current, row);
    if (ms === 0) {
      gone();
      return;
    }
    const timers = [setTimeout(gone, ms)];
    // The row is back under the card before the card clears off it: at once
    // where the card hides it the whole way down, else as it lands.
    if (ms > SETTLE_AT && row) {
      const back = () => row.removeAttribute('data-peeked');
      if (covers(layerRef.current, row)) back();
      else timers.push(setTimeout(back, SETTLE_AT));
    }
    return () => timers.forEach(clearTimeout);
  }, [leaving, shown]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, close]);

  if (!shown) return null;

  return (
    <div
      ref={layerRef}
      data-testid="peek-overlay"
      data-peek-kind={shown.kind}
      data-leaving={leaving ? '' : undefined}
      className={cn('absolute inset-0 z-[45]', leaving && 'pointer-events-none')}
    >
      {/* The softened day: tapping it closes the peek. */}
      <button
        type="button"
        aria-label="Close preview"
        data-testid="peek-backdrop"
        data-peek-back=""
        onClick={() => close()}
        className="absolute inset-0 touch-none bg-[color-mix(in_oklab,var(--background)_46%,transparent)] backdrop-blur-[5px]"
      />
      {/* The room the peek may use: under the status bar, over the home bar. */}
      <div
        ref={boundsRef}
        className="pointer-events-none absolute inset-x-3.5 top-[calc(var(--m-keys-top,10px)+4px)] bottom-[var(--m-bar-bottom,16px)]"
      >
        <div data-peek-stack="" className="absolute inset-x-0 top-0 flex max-h-full flex-col gap-2.5">
          {shown.kind === 'item' ? <ItemPeek target={shown} /> : <RoutinePeek target={shown} />}
        </div>
      </div>
    </div>
  );
}

/* ── the lift and the drop ────────────────────────────────────────────── */

const LIFT_MS = 380;
/** The way back to the row, then the card clearing off it, which starts just before it lands. */
const DROP_MS = 230;
const SETTLE_AT = 185;
const SETTLE_MS = 115;
/** Where a row marks neither its box nor its title: about the row's text against the card's. */
const TITLE_SCALE = 0.68;
/** How far above the row's top the card's is, so the title stays by the finger. */
const RISE_PX = 9;

const parts = (layer: HTMLElement | null) => {
  const one = (name: string) => layer?.querySelector<HTMLElement>(`[data-peek-${name}]`) ?? null;
  return {
    back: one('back'),
    card: one('card'),
    paper: one('paper'),
    inside: one('inside'),
    box: one('box'),
    title: one('title'),
    body: one('body'),
    keys: one('keys'),
    /** What the row has none of: the quiet line and the chevron. */
    extras: [...(layer?.querySelectorAll<HTMLElement>('[data-peek-extra]') ?? [])],
  };
};

const canMove = (el: HTMLElement | null): el is HTMLElement =>
  !!el && typeof el.animate === 'function' && !prefersReducedMotion();

/** Put the stack at its row, or as low as still leaves the keys on screen. */
function sit(bounds: HTMLElement | null, rowTop: number | null): void {
  const stack = bounds?.querySelector<HTMLElement>('[data-peek-stack]');
  if (!bounds || !stack) return;
  const want = rowTop === null ? 0 : rowTop - bounds.offsetTop - RISE_PX;
  const room = bounds.clientHeight - stack.offsetHeight;
  // Whole pixels: text drawn between two shifts a hair as the lift ends.
  stack.style.top = `${Math.round(Math.max(0, Math.min(want, room)))}px`;
}

/** The card as the row's box: how far off it is, and how big. */
function rowFrame(card: HTMLElement, row: HTMLElement): Keyframe {
  const c = card.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  return {
    transform: `translateY(${r.top - c.top}px)`,
    height: `${r.height}px`,
    marginLeft: `${Math.max(0, r.left - c.left)}px`,
    marginRight: `${Math.max(0, c.right - r.right)}px`,
    borderRadius: '8px',
    boxShadow: 'none',
  };
}

/** The card, before it moves, lies over all of the row; so it does at every step down to it. */
function covers(layer: HTMLElement | null, row: HTMLElement): boolean {
  const c = parts(layer).card?.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  return !!c && c.top <= r.top && c.bottom >= r.bottom;
}

/** Its own, as it is drawn this moment: at rest, or part way up. */
function cardFrame(card: HTMLElement): Keyframe {
  const s = getComputedStyle(card);
  return {
    transform: s.transform,
    height: s.height,
    marginLeft: s.marginLeft,
    marginRight: s.marginRight,
    borderRadius: s.borderRadius,
    boxShadow: s.boxShadow,
  };
}

/** The first line of an element's text. */
function firstLine(el: HTMLElement): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getClientRects()[0] ?? el.getBoundingClientRect();
}

/**
 * The transforms that put the card's title and its box exactly on the row's
 * own, measured with the card at rest. The box is inside what the first one
 * moves, so its own answers for the difference.
 */
function rowPlaces(card: HTMLElement, row: HTMLElement, title: HTMLElement | null, box: HTMLElement | null) {
  const plain = { inside: `translate(-6px,-6px) scale(${TITLE_SCALE})`, box: 'none' };
  const rowTitle = row.querySelector<HTMLElement>('[data-row-title], [data-testid="routine-fold-open"]');
  if (!title || !rowTitle) return plain;
  const c = card.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const from = firstLine(title);
  const to = firstLine(rowTitle);
  // A held row has given a little (hooks/use-peek-hold.ts), its text with it.
  const give = row.offsetWidth ? r.width / row.offsetWidth : 1;
  const k = (give * parseFloat(getComputedStyle(rowTitle).fontSize)) / parseFloat(getComputedStyle(title).fontSize);
  if (!(k > 0)) return plain;
  const x = to.left - r.left - (from.left - c.left) * k;
  const y = to.top + to.height / 2 - r.top - (from.top + from.height / 2 - c.top) * k;
  const inside = `translate(${x}px,${y}px) scale(${k})`;
  const rowBox = row.querySelector<HTMLElement>('[data-testid="item-complete-button"], [data-testid="routine-fold-mark"], [data-row-box]');
  if (!box || !rowBox) return { inside, box: 'none' };
  const b = box.getBoundingClientRect();
  const q = rowBox.getBoundingClientRect();
  if (!b.width || !q.width) return { inside, box: 'none' };
  const bx = (q.left - r.left - x) / k - (b.left - c.left);
  const by = (q.top - r.top - y) / k - (b.top - c.top);
  return { inside, box: `translate(${bx}px,${by}px) scale(${q.width / (b.width * k)})` };
}

/** Hold the card's contents at full size while the card's box moves, so they are uncovered, not re-wrapped. */
function pinInside(inside: HTMLElement | null, card: HTMLElement): () => void {
  if (!inside) return () => {};
  const { width, height } = card.getBoundingClientRect();
  inside.style.width = `${width}px`;
  // Rounded up: a part of a px short, and the body flashes a scroll bar.
  inside.style.height = `${Math.ceil(height)}px`;
  // The card is a flex column, which would squeeze it all the same.
  inside.style.flex = 'none';
  return () => {
    inside.style.flex = '';
    inside.style.width = '';
    inside.style.height = '';
  };
}

/** Grow the card out of its row. Returns what stops it short. */
function lift(layer: HTMLElement | null, row: HTMLElement | null | undefined): () => void {
  const { back, card, inside, box, title, extras, keys } = parts(layer);
  if (!canMove(card)) return () => {};
  const running: Animation[] = [];
  const run = (el: HTMLElement | null, frames: Keyframe[], opts: KeyframeAnimationOptions) => {
    if (el) running.push(el.animate(frames, opts));
  };
  const ease = 'cubic-bezier(.22,1,.36,1)';
  run(back, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
  let unpin = () => {};
  if (row?.isConnected) {
    const from = rowFrame(card, row);
    const places = rowPlaces(card, row, title, box);
    unpin = pinInside(inside, card);
    const up = card.animate([from, cardFrame(card)], { duration: LIFT_MS, easing: 'cubic-bezier(.3,1.2,.45,1)' });
    up.onfinish = unpin;
    running.push(up);
    run(inside, [{ transform: places.inside }, { transform: 'none' }], { duration: LIFT_MS, easing: ease });
    run(box, [{ transform: places.box }, { transform: 'none' }], { duration: LIFT_MS, easing: ease });
    for (const el of extras) run(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
  } else {
    run(card, [{ transform: 'scale(.95)' }, { transform: 'none' }], { duration: 200, easing: ease });
  }
  [...(keys?.children ?? [])].forEach((k, i) =>
    run(k as HTMLElement, [{ opacity: 0, transform: 'translateY(-12px) scale(.92)' }, { opacity: 1, transform: 'none' }], {
      duration: 280,
      delay: 70 + i * 30,
      fill: 'backwards',
      easing: ease,
    })
  );
  return () => {
    running.forEach((a) => a.cancel());
    unpin();
  };
}

/**
 * Put the card back in its row. Answers how long that takes, 0 for not at all.
 *
 * It lands with its title and box on the row's own and no shadow left, then
 * its paper and words clear to the row showing under them, so nothing is
 * swapped in one frame. The box holds a lime tick, so it never fades: by then
 * it lies exactly over the row's.
 */
function drop(layer: HTMLElement | null, row: HTMLElement | null | undefined): number {
  const { back, card, paper, inside, box, title, body, extras, keys } = parts(layer);
  if (!canMove(card)) return 0;
  // Let go part way up, everything carries on from where it is.
  const now = {
    back: back && getComputedStyle(back).opacity,
    card: cardFrame(card),
    inside: inside && getComputedStyle(inside).transform,
    box: box && getComputedStyle(box).transform,
    extras: extras.map((el) => getComputedStyle(el).opacity),
  };
  for (const el of [back, card, inside, box, ...extras]) el?.getAnimations().forEach((a) => a.cancel());

  const opts: KeyframeAnimationOptions = { duration: DROP_MS, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' };
  back?.animate([{ opacity: now.back ?? 1 }, { opacity: 0 }], opts);
  // The verb behind a key may already have changed which keys apply, so they
  // go at once rather than reshuffle on their way out.
  if (keys) keys.style.visibility = 'hidden';
  // Hidden row or not there (moved to another day): no place to drop into.
  if (row?.isConnected && row.offsetHeight > 0) {
    const to = rowFrame(card, row);
    const places = rowPlaces(card, row, title, box);
    pinInside(inside, card);
    card.animate([now.card, to], opts);
    inside?.animate([{ transform: now.inside ?? 'none' }, { transform: places.inside }], opts);
    box?.animate([{ transform: now.box ?? 'none' }, { transform: places.box }], opts);
    // Rolled up, not faded: a subtask's tick is lime. A tall block would show it.
    body?.animate([{ clipPath: 'inset(0 0 0% 0)' }, { clipPath: 'inset(0 0 100% 0)' }], opts);
    extras.forEach((el, i) => el.animate([{ opacity: now.extras[i] }, { opacity: 0 }], { ...opts, duration: 150 }));
    const clear: KeyframeAnimationOptions = { duration: SETTLE_MS, delay: SETTLE_AT, easing: 'ease-in-out', fill: 'forwards' };
    paper?.animate([{ opacity: 1 }, { opacity: 0 }], clear);
    title?.animate([{ opacity: 1 }, { opacity: 0 }], clear);
    return SETTLE_AT + SETTLE_MS;
  }
  card.animate([{ transform: 'none' }, { transform: 'scale(.94)' }], { ...opts, duration: 110 });
  return 110;
}

/* ── shared parts ─────────────────────────────────────────────────────── */

const closePeek = (how?: 'at once') => usePeekStore.getState().close(how);

/**
 * The card: its head stays put, its body scrolls when it has to. Tapping it
 * anywhere but a box or a link opens what it shows; the title is the button
 * the keyboard and a screen reader get.
 */
function Card({
  onOpen,
  label,
  box,
  title,
  done,
  meta,
  children,
}: {
  onOpen: () => void;
  label: string;
  box: ReactNode;
  title: string;
  done?: boolean;
  meta: ReactNode[];
  children?: ReactNode;
}) {
  const open = () => {
    closePeek('at once');
    onOpen();
  };
  return (
    <div
      data-testid="peek-card"
      data-peek-card=""
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a, button')) open();
      }}
      className="pointer-events-auto relative flex min-h-0 cursor-pointer will-change-transform flex-col overflow-hidden rounded-[20px] text-left shadow-[0_0_0_0.5px_var(--border),0_18px_44px_rgb(0_0_0/18%)] dark:shadow-[0_0_0_0.5px_var(--border),0_18px_44px_rgb(0_0_0/50%)]"
    >
      {/* Its own layer, so it can clear without the ticks on it (`drop`). */}
      <span aria-hidden data-peek-paper="" className="absolute inset-0 bg-[var(--paper-3,var(--card))]" />
      <div data-peek-inside="" className="relative flex min-h-0 origin-top-left flex-col will-change-transform">
        <div className="flex flex-none items-start gap-3 pt-[15px] pr-4 pl-5">
          <span data-peek-box="" className="mt-[5px] flex h-[18px] origin-top-left items-center">{box}</span>
          <div className="min-w-0 flex-1 pb-[15px]">
            <button type="button" aria-label={label} data-testid="peek-open" onClick={open} className="block w-full text-left">
              <b
                data-peek-title=""
                className={cn(
                  'line-clamp-4 font-serif text-[21px] font-medium leading-[27px] break-words',
                  done && 'text-muted-foreground line-through'
                )}
              >
                {title}
              </b>
            </button>
            {meta.length > 0 && (
              <div data-testid="peek-meta" data-peek-extra="" className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[14px] leading-5 text-muted-foreground">
                {meta.map((m, i) => (
                  <Fragment key={i}>
                    {i > 0 && <span aria-hidden>·</span>}
                    {m}
                  </Fragment>
                ))}
              </div>
            )}
          </div>
          <ChevronRight aria-hidden data-peek-extra="" className="mt-1.5 size-4 flex-none text-muted-foreground" />
        </div>
        {children && <Body>{children}</Body>}
      </div>
    </div>
  );
}

/** The part that scrolls. A hairline shows at an edge with more past it (app/globals.css). */
function Body({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const mark = () => {
    const el = ref.current;
    if (!el) return;
    el.toggleAttribute('data-above', el.scrollTop > 2);
    el.toggleAttribute('data-more', el.scrollHeight - el.clientHeight - el.scrollTop > 2);
  };
  useLayoutEffect(mark);
  return (
    <div
      ref={ref}
      onScroll={mark}
      data-testid="peek-body"
      data-peek-body=""
      className="peek-body min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-2"
    >
      {children}
    </div>
  );
}

const Project = ({ name, color }: { name: string; color: string }) => (
  <span className="inline-flex min-w-0 items-center gap-1.5">
    <i aria-hidden className="size-[9px] flex-none rounded-[3px]" style={{ background: color }} />
    <span className="truncate">{name}</span>
  </span>
);

/** An item's own checkbox (item-check.tsx), ticked in place through the tick verb. */
function TickBox({ item, dateStr }: { item: Item; dateStr: string | null }) {
  const ctx = phoneVerbContext(item, dateStr);
  const done = isDoneOn(item, ctx.dateStr);
  const skipped = isSkippedOn(item, ctx.dateStr);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={item.title}
      disabled={!ITEM_VERBS.tick.eligible(item, ctx)}
      data-testid="peek-tick"
      onClick={(e) => {
        const it = usePlannerStore.getState().items.find((i) => i.id === item.id);
        if (!it) return;
        const c = phoneVerbContext(it, dateStr);
        if (!ITEM_VERBS.tick.eligible(it, c)) return;
        animateItemCheck(e.currentTarget.querySelector<HTMLElement>('[data-box]'), isDoneOn(it, c.dateStr));
        ITEM_VERBS.tick.run(it, c);
      }}
      // A finger-sized target round an 18px box, given back to the layout.
      className="-m-[11px] flex size-10 flex-none items-center justify-center"
    >
      <span
        data-box=""
        className={cn(
          'relative flex size-[18px] items-center justify-center overflow-hidden rounded-[5px] inset-ring',
          done ? 'inset-ring-check-fill bg-check-fill shadow-[var(--check-shadow)]' : 'inset-ring-muted-foreground/45 bg-surface-3'
        )}
      >
        {done && <ItemTick />}
        {skipped && <SkipForward className="size-2.5 text-muted-foreground" />}
      </span>
    </button>
  );
}

/** A subtask, or a routine's member. */
function Row({ item, dateStr, hint }: { item: Item; dateStr: string | null; hint?: string }) {
  const day = phoneVerbContext(item, dateStr).dateStr;
  const off = isDoneOn(item, day);
  return (
    <div data-testid="peek-row" className="flex min-h-9 items-center gap-3 text-[14.5px]">
      <TickBox item={item} dateStr={dateStr} />
      <span className={cn('min-w-0 flex-1 truncate', off && 'text-muted-foreground line-through')}>{item.title}</span>
      {hint && <em className="text-[12.5px] not-italic text-muted-foreground">{hint}</em>}
    </div>
  );
}

const Section = ({ children }: { children: ReactNode }) => (
  <div className="border-t-[0.5px] border-border py-1.5 last:pb-0">{children}</div>
);

interface PeekKey {
  id: string;
  /** Short enough for a quarter of the screen. */
  label: string;
  /** The whole of it, where the short one leaves something out. */
  name?: string;
  icon: LucideIcon;
  run: () => void;
  destructive?: boolean;
  /** It opens something else over the day, so the card doesn't drop first. */
  opens?: boolean;
}

function Keys({ keys }: { keys: PeekKey[] }) {
  if (keys.length === 0) return null;
  return (
    <div
      role="menu"
      data-testid="peek-menu"
      data-peek-keys=""
      className="pointer-events-auto grid flex-none auto-cols-fr grid-flow-col gap-2"
    >
      {keys.map(({ id, label, name, icon: Icon, run, destructive, opens }) => (
        <button
          key={id}
          type="button"
          role="menuitem"
          aria-label={name}
          data-peek-action={id}
          data-testid={`peek-${id}`}
          onClick={() => {
            closePeek(opens ? 'at once' : undefined);
            run();
          }}
          className={cn(
            'peek-key flex h-[62px] will-change-transform min-w-0 flex-col items-center justify-center gap-1.5 rounded-[14px] px-1 text-[13px] font-medium whitespace-nowrap first:rounded-bl-[20px] last:rounded-br-[20px]',
            'shadow-[0_0_0_0.5px_var(--border),0_8px_22px_rgb(0_0_0/14%)] dark:shadow-[0_0_0_0.5px_var(--border),0_8px_22px_rgb(0_0_0/45%)]',
            destructive ? 'text-destructive-text' : 'text-foreground'
          )}
        >
          <Icon aria-hidden className={cn('size-[18px]', !destructive && 'text-muted-foreground')} strokeWidth={1.8} />
          {label}
        </button>
      ))}
    </div>
  );
}

/* ── a repeating item's week ──────────────────────────────────────────── */

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * The week round the held day, one mark a day it falls on. A day before the
 * item was made, or one it doesn't repeat on, has no mark at all: an empty box
 * there would read as missed.
 */
function Week({ item, dateStr, todayStr, tz }: { item: Item; dateStr: string; todayStr: string; tz: string }) {
  const weekStartDay = usePlannerStore((s) => s.weekStartDay);
  const first = weekStartOf(dateStr, weekStartDay);
  const created = createdDayOf(item, tz, todayStr);
  return (
    <div data-testid="peek-week" className="-mx-2 grid grid-cols-7 pt-0.5 pb-2 text-center text-[12px] leading-4 text-muted-foreground">
      {Array.from({ length: 7 }, (_, i) => {
        const day = addDaysStr(first, i);
        const state = created && day < created && !isDoneOn(item, day) ? 'absent' : occurrenceOn(item, day, todayStr, tz);
        const name = DAY_NAMES[weekdayOf(day)];
        const here = day === dateStr;
        const on = state && state !== 'absent';
        return (
          <div key={day} className={cn('grid justify-items-center gap-1.5', here && 'font-semibold text-foreground')}>
            <span
              data-day={day}
              data-state={state}
              className={cn(
                'flex size-[18px] items-center justify-center rounded-[5px]',
                on && (here ? 'inset-ring inset-ring-muted-foreground' : 'bg-muted')
              )}
            >
              {state === 'done' && <Check aria-hidden strokeWidth={3} className="size-3 text-foreground" />}
              {state === 'skipped' && <SkipForward aria-hidden className="size-2.5 text-muted-foreground" />}
            </span>
            <span aria-hidden>{name[0]}</span>
            <span className="sr-only">
              {name}: {state === 'done' ? 'done' : state === 'skipped' ? 'skipped' : on ? 'not done' : 'not on this day'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/* ── item ─────────────────────────────────────────────────────────────── */

function ItemPeek({ target }: { target: Extract<PeekTarget, { kind: 'item' }> }) {
  const { items, projects, timeFormat } = usePlannerStore(
    useShallow((s) => ({ items: s.items, projects: s.projects, timeFormat: s.timeFormat }))
  );
  const item = items.find((i) => i.id === target.id);
  // Gone under the peek (deleted elsewhere, a catch-up): nothing to show.
  useEffect(() => {
    if (!item) closePeek();
  }, [item]);
  if (!item) return null;

  const ctx = phoneVerbContext(item, target.dateStr);
  const itemType = item.type === 'habit' ? 'habit' : 'task';
  const repeats = isRecurring(item as { repeatFrequency?: string });
  const project = item.project ? projects.find((p) => p.name.toLowerCase() === item.project!.toLowerCase()) : undefined;
  const subtasks = items.filter((i) => (i as { parentItemId?: string }).parentItemId === item.id);
  const notes = item.notes?.trim();
  const perDay = item.type === 'habit' ? ((item as HabitItem).timesPerDay ?? 1) : 1;

  const meta: ReactNode[] = [];
  const when = whenWords(item, ctx.todayStr);
  if (when) meta.push(<span>{when}</span>);
  if (item.startTime) meta.push(<span className="font-num">{formatClock(item.startTime, timeFormat)}</span>);
  if (item.duration) meta.push(<span>{formatDuration(item.duration)}</span>);
  if (perDay > 1) {
    const count = isDoneOn(item, ctx.dateStr) ? perDay : ((item as HabitItem).dailyCounts?.[ctx.dateStr] ?? 0);
    meta.push(<span>{count} of {perDay}</span>);
  }
  if (item.project) meta.push(<Project name={project?.name ?? item.project} color={project?.color ?? accentColorForName(item.project)} />);

  const words = moveWords(item, ctx);
  const keys: PeekKey[] = [];
  if (canToday(item, ctx)) {
    keys.push({ id: 'today', label: words.today, icon: Sun, run: () => runPhoneMove('today', target.id, target.dateStr) });
  }
  if (canTomorrow(item, ctx)) {
    // Re-gated in the write, which leaves the Undo line above bar D.
    keys.push({ id: 'tomorrow', label: words.tomorrow, icon: ArrowRight, run: () => runPhoneMove('tomorrow', target.id, target.dateStr) });
  } else if (ITEM_VERBS.skip.eligible(item, ctx)) {
    keys.push({ id: 'skip', label: words.skip, icon: Ban, run: () => runPhoneMove('skip', target.id, target.dateStr) });
  }
  if (canBraindump(item, ctx)) {
    keys.push({
      id: 'braindump',
      label: words.braindump,
      name: 'Back to Braindump',
      icon: Inbox,
      run: () => runPhoneMove('braindump', target.id, target.dateStr),
    });
  }
  if (canPickDay(item, ctx)) {
    keys.push({
      id: 'pick',
      label: words.pick,
      icon: CalendarDays,
      opens: true,
      run: () => usePickDayStore.getState().open(item.id, target.dateStr),
    });
  }
  // The rest of what the row's old ⋯ sheet held (its part of the day, Select,
  // Pause, Move up and down, Delete): the phone's rows carry no ⋯ key (C1
  // Quiet rows, 2026-12-15), so the peek is their way to it.
  if (target.more) {
    keys.push({ id: 'more', label: 'More', icon: MoreHorizontal, opens: true, run: target.more });
  } else {
    keys.push({
      id: 'delete',
      label: 'Delete',
      icon: Trash2,
      destructive: true,
      run: () => {
        // Re-read at click time: the peek may have been open a while.
        const it = usePlannerStore.getState().items.find((i) => i.id === target.id);
        if (it) ITEM_VERBS.delete.run(it, phoneVerbContext(it, target.dateStr));
      },
    });
  }

  return (
    <>
      <Card
        onOpen={() => openEditFor(item as Task | HabitItem, itemType, target.dateStr)}
        label={`Open ${item.title}`}
        box={<TickBox item={item} dateStr={target.dateStr} />}
        title={item.title}
        done={isDoneOn(item, ctx.dateStr)}
        meta={meta}
      >
        {(repeats || subtasks.length > 0 || notes) && (
          <>
            {repeats && <Week item={item} dateStr={ctx.dateStr} todayStr={ctx.todayStr} tz={ctx.tz} />}
            {subtasks.length > 0 && (
              <Section>
                {subtasks.map((s) => (
                  <Row key={s.id} item={s} dateStr={target.dateStr} />
                ))}
              </Section>
            )}
            {notes && (
              <Section>
                <NotesProse source={notes} className="py-1.5 text-[14.5px]" />
              </Section>
            )}
          </>
        )}
      </Card>
      <Keys keys={keys} />
    </>
  );
}

/** "Every day", "Mon, Wed", "Today", "Fri, Jan 9"; nothing for an item with no day. */
function whenWords(item: Item, todayStr: string): string | null {
  if (isRecurring(item as { repeatFrequency?: string })) {
    const words = cadenceLabel(item as Parameters<typeof cadenceLabel>[0]);
    return words === 'Daily' ? 'Every day' : words;
  }
  const day = (item as { startDate?: string }).startDate;
  if (!day) return null;
  if (day === todayStr) return 'Today';
  return day === addDaysStr(todayStr, 1) ? 'Tomorrow' : formatTargetDay(day);
}

/* ── routine fold ─────────────────────────────────────────────────────── */

function RoutinePeek({ target }: { target: Extract<PeekTarget, { kind: 'routine' }> }) {
  const { routines, seasons, items, timeFormat, userTimezone } = usePlannerStore(
    useShallow((s) => ({ routines: s.routines, seasons: s.seasons, items: s.items, timeFormat: s.timeFormat, userTimezone: s.userTimezone }))
  );
  const routine: Routine | undefined = routines.find((r) => r.id === target.id);
  useEffect(() => {
    if (!routine) closePeek();
  }, [routine]);
  if (!routine) return null;

  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = toDateStr(new Date(), tz);
  const byId = new Map(items.map((i) => [i.id, i]));
  const rows = target.memberIds.flatMap((id) => {
    const it = byId.get(id);
    return it ? [{ itemType: it.type === 'habit' ? ('habit' as const) : ('task' as const), item: it as Task | HabitItem }] : [];
  });
  const progress = foldProgress(rows, target.dateStr);
  const next = progress.next?.item as Item | undefined;
  const usual = routine.usualTime ? formatClock(routine.usualTime, timeFormat) : null;
  const on = routineStandingOn(routine, seasons, today, tz).localOn;

  const freshItem = (id: string) => usePlannerStore.getState().items.find((i) => i.id === id);

  const keys: PeekKey[] = [];
  if (next && ITEM_VERBS.tick.eligible(next, phoneVerbContext(next, target.dateStr))) {
    keys.push({
      id: 'tick',
      label: 'Tick next',
      name: `Tick ${next.title}`,
      icon: Check,
      run: () => {
        const it = freshItem(next.id);
        if (!it) return;
        const c = phoneVerbContext(it, target.dateStr);
        if (ITEM_VERBS.tick.eligible(it, c) && !isDoneOn(it, c.dateStr)) ITEM_VERBS.tick.run(it, c);
      },
    });
  }
  // Skip today: every member still open today that can take a skip.
  const skippable = rows.filter((r) => ITEM_VERBS.skip.eligible(r.item as Item, phoneVerbContext(r.item as Item, target.dateStr)));
  if (skippable.length > 0) {
    keys.push({
      id: 'skip',
      label: 'Skip today',
      icon: Ban,
      run: () => {
        for (const r of skippable) {
          const it = freshItem(r.item.id);
          if (!it) continue;
          const c = phoneVerbContext(it, target.dateStr);
          if (ITEM_VERBS.skip.eligible(it, c)) ITEM_VERBS.skip.run(it, c);
        }
      },
    });
  }
  if (on) {
    keys.push({
      id: 'pause',
      label: 'Pause',
      name: 'Pause routine',
      icon: Pause,
      run: () => setGateOn('routine', routine.id, false),
    });
  }

  return (
    <>
      <Card
        onOpen={() => openContainer({ kind: 'routine', id: routine.id })}
        label={`Open ${routine.name}`}
        box={<ProgressBox done={progress.done + progress.skipped} total={progress.total} finished={progress.finished} />}
        title={routine.name}
        meta={usual ? [<span key="usual">Usually at <span className="font-num">{usual}</span></span>] : []}
      >
        {rows.length > 0 && (
          <Section>
            {rows.map((r) => (
              <Row key={r.item.id} item={r.item as Item} dateStr={target.dateStr} hint={next?.id === r.item.id ? 'next' : undefined} />
            ))}
          </Section>
        )}
      </Card>
      <Keys keys={keys} />
    </>
  );
}
