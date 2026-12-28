'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Check,
  CircleAlert,
  Copy,
  Info,
  LoaderCircle,
  Redo2,
  Trash2,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import { toast, useSonner, type Action, type ToastT } from 'sonner';

import { TuckedNotice, useLeaving, type NoticeButton, type TuckedNoticeProps } from '@/components/notices/tucked-notice';
import { useHydrated } from '@/hooks/use-hydrated';
import { chordLabel, isApplePlatform } from '@/lib/commands/keys';
import { useShortcutKeys } from '@/lib/keyboard-shortcuts-store';
import { useFootSlotStore } from '@/lib/foot-slot';
import { noticeWords, type NoticeGlyph } from '@/lib/notice-words';
import { usePlannerStore } from '@/lib/planner-store';
import { useUndoStripStore, type UndoStripEntry } from '@/lib/undo-strip-store';

/**
 * Everything the app says for a moment, drawn one at a time as the tucked
 * notice (tucked-notice.tsx): the undo row (lib/undo-strip-store.ts) and every
 * `toast()` in the app. The sonner package is still where a toast is raised,
 * updated and dismissed; its own cards are not drawn. Mounted once, in the
 * root layout, so it holds the clocks of whatever is up on every page.
 *
 * WHERE: on the foot that is on screen (lib/foot-slot.ts). With no foot (a
 * settings page), or a dialog or sheet over it, it is a small card of its own
 * at the bottom of the window.
 *
 * WHICH: the newest one that leaves by itself, and behind those the newest one
 * that stays until it is answered. A notice that gets covered comes back for
 * the rest of its time if there is still something in it for you (a button, an
 * error, or it was never seen); a plain "Copied" that was already up just goes.
 */
type Live = {
  key: string;
  notice: Omit<TuckedNoticeProps, 'loose' | 'leaving' | 'spentMs' | 'onPause'>;
  /** Covered part way through, there is nothing left in it for anyone. */
  spendable: boolean;
};

const GLYPHS: Record<NoticeGlyph, LucideIcon> = {
  check: Check,
  trash: Trash2,
  move: ArrowRight,
  skip: Redo2,
  undo: Undo2,
};

/** How much of each live notice's time has gone, for one that is redrawn. */
const spent = new Map<string, number>();

/** The row's Undo, on either shell. */
function takeBack(entry: UndoStripEntry): void {
  const { dismiss } = useUndoStripStore.getState();
  // A row with its own take-back never touches the planner's history.
  if (entry.onUndo) {
    dismiss(entry.id);
    entry.onUndo();
    return;
  }
  // Read fresh at click time: between the row appearing and the press,
  // the stack can have moved under it.
  const state = usePlannerStore.getState();
  if (state.canUndo) state.undo();
  dismiss(entry.id);
}

function fromEntry(entry: UndoStripEntry, chord: string): Live {
  const words = noticeWords(entry.label);
  const Glyph = GLYPHS[words.glyph];
  const gone = () => useUndoStripStore.getState().dismiss(entry.id);
  return {
    key: `undo:${entry.id}`,
    spendable: false,
    notice: {
      icon: <Glyph />,
      word: words.word,
      name: [words.name, entry.receipt].filter(Boolean).join(' · ') || undefined,
      tone: words.tone,
      // A sentence of prose is read whole; a title is cut short.
      wraps: !words.name && !entry.receipt && !!entry.onUndo,
      // No `title` on it: tests/e2e/undo-redo.spec.ts addresses the history
      // control as getByTitle('Undo'), and Playwright matches by substring.
      actions: [{ label: 'Undo', onPress: () => takeBack(entry) }],
      chord,
      durationMs: entry.durationMs,
      onExpire: gone,
      onDismiss: gone,
      focusAction: entry.focusUndo,
      attrs: { 'data-testid': 'undo-strip', 'data-undo-id': entry.id },
    },
  };
}

const isAction = (a: ToastT['action']): a is Action =>
  !!a && typeof a === 'object' && 'label' in a && 'onClick' in a;

const said = (node: ToastT['title']): ReactNode => (typeof node === 'function' ? node() : node);

function toastIcon(t: ToastT, word: ReactNode): ReactNode {
  if (t.icon) return t.icon;
  if (t.type === 'error' || t.type === 'warning') return <CircleAlert />;
  if (t.type === 'success') return <Check />;
  if (t.type === 'loading') return <LoaderCircle className="animate-spin" />;
  if (typeof word === 'string' && /\bcopied$/i.test(word)) return <Copy />;
  return <Info />;
}

function fromToast(t: ToastT): Live {
  const word = said(t.title);
  const more = said(t.description);
  const close = () => toast.dismiss(t.id);
  const press = (a: Action) => (e: MouseEvent<HTMLButtonElement>) => {
    a.onClick(e);
    if (!e.defaultPrevented) close();
  };
  const actions: NoticeButton[] = [t.cancel, t.action]
    .filter(isAction)
    .map((a) => ({ label: a.label, onPress: press(a) }));
  const bad = t.type === 'error';
  // An error, or something to press, wants longer than a glance.
  const lasts = t.duration ?? (bad || actions.length ? 8000 : more ? 6000 : 4000);
  return {
    key: `toast:${t.id}`,
    spendable: !bad && actions.length === 0,
    notice: {
      icon: toastIcon(t, word),
      word,
      name: more,
      tone: bad ? 'bad' : t.type === 'success' ? 'done' : 'quiet',
      wraps: true,
      actions,
      durationMs: t.type === 'loading' || !Number.isFinite(lasts) ? null : lasts,
      onExpire: () => {
        t.onAutoClose?.(t);
        close();
      },
      onDismiss: () => {
        t.onDismiss?.(t);
        close();
      },
      // Never sonner's own `data-sonner-toast`: the package still injects its
      // stylesheet, which hides anything wearing that without its state.
      attrs: { 'data-toast': '' },
    },
  };
}

/** Every live notice, newest first. */
function useLiveNotices(): Live[] {
  const { toasts } = useSonner();
  const entry = useUndoStripStore((s) => s.entry);
  const keys = useShortcutKeys('undo');
  // A row with its own take-back answers Ctrl+Z too (lib/commands/registry.ts).
  const chord = useMemo(() => chordLabel(keys, isApplePlatform()), [keys]);
  const live = useMemo(
    () => [...(entry ? [fromEntry(entry, chord)] : []), ...toasts.map(fromToast)],
    [entry, chord, toasts]
  );
  // The two sources share no clock, so the order they arrived in is kept here.
  const [order, setOrder] = useState<string[]>([]);
  const have = new Set(live.map((n) => n.key));
  const next = [...live.map((n) => n.key).filter((k) => !order.includes(k)), ...order.filter((k) => have.has(k))];
  if (next.length !== order.length || next.some((k, i) => k !== order[i])) setOrder(next);
  return next.map((k) => live.find((n) => n.key === k)!);
}

const OPEN_OVER =
  '[data-slot="dialog-content"][data-state="open"], [data-slot="alert-dialog-content"][data-state="open"], [data-slot="drawer-content"][data-state="open"]';

/** Whether a dialog or a sheet is open. Watched only while a notice is up. */
function useCoveredByDialog(watch: boolean): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!watch) return () => {};
      const seen = new MutationObserver(changed);
      // Each one is portalled straight into <body>, and leaves it when it closes.
      seen.observe(document.body, { childList: true });
      return () => seen.disconnect();
    },
    [watch]
  );
  return useSyncExternalStore(
    subscribe,
    () => watch && document.querySelector(OPEN_OVER) !== null,
    () => false
  );
}

/**
 * The home of a notice with no foot to sit on. A press in it stops here: a
 * dialog under it reads any press outside itself as "close me".
 */
function useLooseHome(wanted: boolean): HTMLElement | null {
  const [home, setHome] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const el = document.createElement('div');
    el.className = 'tuck-loose';
    // A live region is the one thing a modal dialog does not hide from readers.
    el.setAttribute('aria-live', 'polite');
    const keep = (e: Event) => e.stopPropagation();
    el.addEventListener('pointerdown', keep);
    // Clear of the keyboard, which covers the window's foot without resizing it.
    const vv = window.visualViewport;
    const lift = () => {
      const under = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
      el.style.setProperty('--tuck-lift', `${under}px`);
    };
    lift();
    vv?.addEventListener('resize', lift);
    vv?.addEventListener('scroll', lift);
    document.body.appendChild(el);
    setHome(el);
    return () => {
      vv?.removeEventListener('resize', lift);
      vv?.removeEventListener('scroll', lift);
      el.remove();
      setHome(null);
    };
  }, [wanted]);
  return home;
}

export function AppNotices() {
  const hydrated = useHydrated();
  const live = useLiveNotices();
  const now = live.find((n) => n.notice.durationMs !== null) ?? live[0] ?? null;
  const { shown, leaving } = useLeaving(now);

  // A plain word that was already up when something newer came is done, and so
  // is a second copy of what is being said now.
  const nowKey = now?.key;
  useEffect(() => {
    for (const key of [...spent.keys()]) if (!live.some((n) => n.key === key)) spent.delete(key);
    for (const n of live) {
      if (n.key === nowKey || n.notice.durationMs === null) continue;
      const repeats = n.notice.word === now?.notice.word && n.notice.name === now?.notice.name;
      if ((n.spendable && spent.has(n.key)) || (repeats && n.key.startsWith('toast:'))) n.notice.onExpire();
    }
  }, [live, nowKey, now]);

  const covered = useCoveredByDialog(!!shown);
  const slot = useFootSlotStore((s) => s.slots.at(-1) ?? null);
  // A foot under an overlaid column is inert with the planner.
  const foot = covered || slot?.closest('[inert]') ? null : slot;
  const loose = useLooseHome(!!shown && !foot);

  // The dock's standing questions (globals.css) and the phone's tips step
  // aside while one of these is on them.
  const up = !!shown && !!foot;
  useEffect(() => {
    if (!up) return;
    document.documentElement.setAttribute('data-notice-up', '');
    useFootSlotStore.setState({ up: true });
    return () => {
      document.documentElement.removeAttribute('data-notice-up');
      useFootSlotStore.setState({ up: false });
    };
  }, [up]);

  const home = foot ?? loose;
  if (!hydrated || !shown || !home) return null;
  return createPortal(
    <TuckedNotice
      // A notice that moves between a foot and its own card is drawn afresh.
      key={`${shown.key}:${foot ? 'foot' : 'loose'}`}
      {...shown.notice}
      spentMs={spent.get(shown.key)}
      onPause={(ms) => spent.set(shown.key, ms)}
      loose={!foot}
      leaving={leaving}
    />,
    home
  );
}
