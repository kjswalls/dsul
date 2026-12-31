'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';

import { useFootSlotStore } from '@/lib/foot-slot';
import type { NoticeTone } from '@/lib/notice-words';
import { cn } from '@/lib/utils';

/**
 * The app's one notice: a slim frosted tab tucked behind the top edge of
 * whatever is at the foot (the phone's add field, the desktop's dock), with a
 * line along the seam that runs out as its time does (Kirby's pick,
 * 2026-12-27). Undo, toasts and errors draw it (app-notices.tsx), and so do
 * the phone's first-time tips (components/mobile/phone-hints.tsx).
 *
 * Hold it, or rest the pointer on it, and the clock waits; flick it down, or
 * press its ✕, and it goes. The line's colour is what happened: lime for done,
 * red for a delete or something wrong, grey for the rest. It is its own element
 * and moves by scale alone, so nothing ever fades the lime (CLAUDE.md), and the
 * tab arrives and leaves by sliding, never by opacity. The clip that hides it
 * behind the foot sits on the tab itself: on a parent it would cut the frost
 * off from the rows it blurs.
 */
export type NoticeButton = { label: ReactNode; onPress: (e: MouseEvent<HTMLButtonElement>) => void };

export type TuckedNoticeProps = {
  icon?: ReactNode;
  /** What happened, said first. */
  word: ReactNode;
  /** What it happened to, quieter; cut short rather than wrapped. */
  name?: ReactNode;
  tone: NoticeTone;
  /** Let a sentence run to a few lines (an error, a tip). */
  wraps?: boolean;
  /** Left to right, the main one last. */
  actions?: NoticeButton[];
  /** The key that does the same as the last action, on a computer. */
  chord?: string;
  /** How long it stays. Null stays until it is answered, and has no line. */
  durationMs: number | null;
  /** How much of that had already gone when this copy was drawn. */
  spentMs?: number;
  /** The clock stopped (held, covered, redrawn elsewhere) with this much gone. */
  onPause?: (spentMs: number) => void;
  onExpire: () => void;
  /** Flicked away, or its ✕. */
  onDismiss: () => void;
  /** A tap anywhere on it closes it (a tip). */
  tapCloses?: boolean;
  /** A question that is answered with its own buttons: no flick, no ✕. */
  fixed?: boolean;
  /** Put focus on the last action as it appears (the undo row's `focusUndo`). */
  focusAction?: boolean;
  /** With no foot to tuck behind: a small card of its own. */
  loose?: boolean;
  /** On its way out: drawn, but no longer there for anyone to use. */
  leaving?: boolean;
  attrs?: Record<`data-${string}`, string | undefined>;
};

/** Past this many px down, letting go sends it away. */
const FLICK_PX = 18;
/** The slide back behind the foot, as globals.css `.tuck[data-leaving]` has it. */
export const TUCK_LEAVE_MS = 200;

export function TuckedNotice({
  icon,
  word,
  name,
  tone,
  wraps,
  actions = [],
  chord,
  durationMs,
  spentMs = 0,
  onPause,
  onExpire,
  onDismiss,
  tapCloses,
  fixed,
  focusAction,
  loose,
  leaving,
  attrs,
}: TuckedNoticeProps) {
  const sayId = useId();
  const mainRef = useRef<HTMLButtonElement>(null);
  const press = useRef<{ id: number; y: number } | null>(null);
  const [pressed, setPressed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [dy, setDy] = useState(0);
  // Read once: the line picks up where the last copy of this notice left it.
  const [startedWith] = useState(spentMs);
  const held = pressed || hovered;

  const spent = useRef(spentMs);
  const latest = useRef({ onExpire, onPause });
  useEffect(() => {
    latest.current = { onExpire, onPause };
  });
  const runs = durationMs !== null;
  useEffect(() => {
    if (durationMs === null || held || leaving) return;
    const from = Date.now();
    const t = window.setTimeout(() => latest.current.onExpire(), Math.max(0, durationMs - spent.current));
    return () => {
      window.clearTimeout(t);
      spent.current += Date.now() - from;
      latest.current.onPause?.(spent.current);
    };
  }, [durationMs, held, leaving]);

  // A layout effect, so focus is on Undo in the commit that draws it, before
  // anything deferred (a column's focus hand-back) looks for lost focus.
  useLayoutEffect(() => {
    if (focusAction) mainRef.current?.focus({ preventScroll: true });
  }, [focusAction]);

  const letGo = (away: boolean) => {
    if (!press.current) return;
    press.current = null;
    if (away && dy > FLICK_PX) {
      onDismiss();
      return;
    }
    setDy(0);
    setPressed(false);
  };

  return (
    <div
      {...(leaving ? null : attrs)}
      role={tone === 'bad' && actions.length === 0 ? 'alert' : 'status'}
      aria-hidden={leaving || undefined}
      inert={leaving || undefined}
      data-loose={loose ? '' : undefined}
      data-leaving={leaving ? '' : undefined}
      data-held={held ? '' : undefined}
      data-stays={runs ? undefined : ''}
      className="tuck"
      style={dy > 0 ? { transform: `translateY(${dy}px)`, ['--tuck-cut' as string]: `${dy}px` } : undefined}
      // A press here never takes the caret from the field under it.
      onMouseDown={(e) => e.preventDefault()}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setHovered(true);
      }}
      onPointerDown={(e) => {
        if (fixed || !e.isPrimary || e.button > 0) return;
        press.current = { id: e.pointerId, y: e.clientY };
        setPressed(true);
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        const down = e.clientY - p.y;
        if (down > 6) {
          // Past a tap's wobble the tab keeps the finger, wherever it goes.
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // A pointer the browser has already let go of.
          }
        }
        setDy(Math.max(0, down));
      }}
      onPointerUp={() => letGo(true)}
      onPointerCancel={() => letGo(false)}
      onPointerLeave={(e) => {
        setHovered(false);
        if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) letGo(false);
      }}
      onClick={tapCloses ? onDismiss : undefined}
    >
      {icon && (
        <span aria-hidden className="tuck-icon" data-tone={tone}>
          {icon}
        </span>
      )}
      <span id={sayId} className="tuck-words" data-wraps={wraps ? '' : undefined}>
        <span className="tuck-word">{word}</span>
        {/* The space is for a reader and a search; the gap is the layout's. */}
        {name && ' '}
        {name && <span className="tuck-name">{name}</span>}
      </span>
      {actions.map((action, i) => {
        const main = i === actions.length - 1;
        return (
          <button
            key={i}
            ref={main ? mainRef : undefined}
            type="button"
            aria-describedby={focusAction && main ? sayId : undefined}
            onClick={(e) => {
              e.stopPropagation();
              action.onPress(e);
            }}
            className="tuck-action"
            data-main={main ? '' : undefined}
          >
            {action.label}
          </button>
        );
      })}
      {chord && (
        <span aria-hidden className="tuck-chord">
          {chord}
        </span>
      )}
      {!tapCloses && !fixed && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
          className="tuck-close"
        >
          <X className="size-3" />
        </button>
      )}
      {runs && (
        <span
          aria-hidden
          data-testid="notice-line"
          data-tone={tone}
          className="tuck-line"
          style={{ animationDuration: `${durationMs}ms`, animationDelay: `${-startedWith}ms` }}
        />
      )}
    </div>
  );
}

/**
 * Keeps a notice drawn for the moment it takes to slide back behind the foot
 * after it has gone. The copy on its way out says and does nothing.
 */
export function useLeaving<T extends { key: string }>(now: T | null): { shown: T | null; leaving: boolean } {
  const [last, setLast] = useState<T | null>(now);
  if (now && now !== last) setLast(now);
  const gone = !now;
  const lastKey = last?.key;
  useEffect(() => {
    if (!gone || lastKey === undefined) return;
    const t = window.setTimeout(() => setLast(null), TUCK_LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [gone, lastKey]);
  return { shown: now ?? last, leaving: gone };
}

/** A foot's place for the notice: no height, its bottom on the foot's top edge. */
export function FootSlot({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? useFootSlotStore.getState().add(ref.current) : undefined), []);
  return <div ref={ref} data-foot-slot="" className={cn('tuck-slot', className)} />;
}
