import { create } from 'zustand';

/**
 * The one transient row: what the app just did on your say-so, and the offer to
 * take it back. Drawn as the tucked notice, with a line that runs out as its
 * time does (components/notices/app-notices.tsx).
 *
 * That drawing owns the clock, so nothing here or in what raises a row sets a
 * timer: the time stops while the row is held, hovered or covered by a newer
 * notice, and only the drawing knows when that is.
 *
 * A store rather than component state because the raiser and the renderer are
 * far apart: hooks/use-undo-toast.ts watches the action log from AppShell, and
 * the row is drawn on whichever foot is on screen.
 */
export type UndoStripEntry = {
  /** The action-log id. Identity of the row, and what a stale timer checks. */
  id: string;
  /** The sentence — 'Delete task: Swim'. */
  label: string;
  /** Decision 11's receipt, when the store attached one. */
  receipt?: string;
  /** How long this row lives, in ms. */
  durationMs: number;
  /**
   * What Undo takes back, for a row that is not the planner's (the default
   * reverses the planner's last action, which is every action-log row). A row
   * with its own Undo never touches the planner's history.
   */
  onUndo?: () => void;
  /**
   * Put focus on Undo as the row appears: the control the user just pressed
   * went away with what it did ("No AI, thanks" closes the column it sat in),
   * so the take-back is where focus lands rather than <body>.
   */
  focusUndo?: boolean;
};

type UndoStripState = {
  entry: UndoStripEntry | null;
  show: (entry: UndoStripEntry) => void;
  /**
   * Take the row down. Pass an id to make it conditional: a clock that runs out
   * after a newer row has replaced this one must not clear the newer one.
   */
  dismiss: (id?: string) => void;
};

/**
 * A row that took focus (`focusUndo`) and leaves with it still inside would
 * drop it to <body>, where the next Tab starts over at the top of the page.
 * Hand it to the dock first (`[data-dock-surface]`, focused with tabIndex -1
 * and preventScroll, as the retired waiting line's dismissal did): moved before the
 * row is torn down, so the removal never has a focused node to orphan. Only
 * such a row: an action-log row's Undo, clicked, leaves focus to <body> as
 * it always has, where Escape still closes the item panel and the rail.
 */
function releaseFocus(): void {
  if (typeof document === 'undefined') return;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !active.closest('[data-undo-id]')) return;
  const host = document.querySelector<HTMLElement>('[data-dock-surface]');
  if (!host) return;
  host.tabIndex = -1;
  host.focus({ preventScroll: true });
}

export const useUndoStripStore = create<UndoStripState>((set, get) => ({
  entry: null,
  show: (entry) => set({ entry }),
  dismiss: (id) => {
    const entry = get().entry;
    if (!entry || (id !== undefined && entry.id !== id)) return;
    if (entry.focusUndo) releaseFocus();
    set({ entry: null });
  },
}));
