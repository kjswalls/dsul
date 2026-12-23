/**
 * preview-replay-notes — telling the person an edit made on the cached planner
 * was not kept (memory/plans/interactive-preview.md, phase 2).
 *
 * At the landing the replay (lib/planner-store.ts) drops any intent whose row
 * changed on another device since the cache was saved, or was deleted, or
 * waited too long; it lists them in `usePreviewIntents.lastReplay.skipped`.
 * This module decides WHERE each one is said (Kirby's pick, 2026-12-17):
 *
 *  - A1, on the row: a muted line under the row's title, the row growing by
 *    one line for about six seconds (components/primitives/task-row.tsx, the
 *    motion in app/globals.css). Only for a row that is on screen when the
 *    landing's settle has finished.
 *  - B, the line under the header (components/shell/preview-replay-line.tsx):
 *    everything else, a deleted item, a row off screen, a schedule block, in
 *    one short sentence that fades after about eight seconds.
 *
 * A change that waited to be saved and gave way to another device's
 * (lib/unsaved.ts, memory/plans/offline.md) is said in the same two places, and
 * offers "Use mine": its note stays USE_MINE_MS, since what it holds is nowhere
 * else, and is not placed while the page is out of sight.
 *
 * One decider, once per replay: it waits for the settle (rows have stopped
 * moving, so "on screen" means what the person sees), looks the rows up in the
 * view, and hands each note to exactly one place.
 */
import { create } from 'zustand';
import { SETTLING_ATTR } from './settle';
import { answerSkips, isOpenSkip, usePreviewIntents, USE_MINE_MS, type IntentWhat, type ReplayResult, type ReplaySkip } from './preview-intents';

/** How long a row note stays (the in and out motion are on top of it). */
export const ROW_NOTE_MS = 6000;
/** How long the header line stays, unless dismissed. */
export const LINE_NOTE_MS = 8000;
/** The longest the decider waits for a settle to finish before deciding anyway. */
export const DECIDE_CAP_MS = 3000;
/**
 * Air after the settle before a row grows: the conductor watches a landing's
 * follow-up commits for a few frames (lib/settle.ts), and a row growing inside
 * that window would be taken for one and glided.
 */
export const AFTER_SETTLE_MS = 160;
/** A replay this recent is still said when the planner comes back into view. */
export const LATE_NOTE_MS = 30_000;

export interface RowNote {
  /** The replay it belongs to (ReplayResult.at): a newer replay replaces it. */
  at: number;
  /** The settle key of the one row that shows it (an item can be drawn twice). */
  settleKey: string;
  text: string;
  /** Put the person's own back, where that is offered. */
  useMine?: () => void;
}

export interface LineNote {
  at: number;
  text: string;
  /** The item "Show" opens, when the note names exactly one that still exists. */
  showId: string | null;
  /** Put the person's own back, all of them, where that is offered. */
  useMine?: () => void;
}

interface ReplayNotesState {
  rows: Record<string, RowNote>;
  line: LineNote | null;
}

export const useReplayNotes = create<ReplayNotesState>(() => ({ rows: {}, line: null }));

// ── Copy ────────────────────────────────────────────────────────────────────

const NOUN: Record<IntentWhat, string> = {
  tick: 'tick',
  untick: 'untick',
  skip: 'skip',
  unskip: 'unskip',
  rename: 'rename',
  move: 'move',
  resize: 'resize',
  reorder: 'new order',
  change: 'change',
};

function why(skip: ReplaySkip): string {
  if (skip.reason === 'gone') return 'it was deleted on another device';
  if (skip.reason === 'expired') return 'it waited too long to save';
  if (skip.what === 'rename') return 'it was renamed on another device';
  if (skip.what === 'reorder') return 'the list changed on another device';
  return 'it changed on another device';
}

/** The row's own note: the row is right there, so it names no title. */
export function rowNoteText(skip: ReplaySkip): string {
  return `Your ${NOUN[skip.what]} wasn’t kept: ${why(skip)}`;
}

/** The header line: names the item, since it is not beside it. */
export function lineNoteText(skips: readonly ReplaySkip[]): string {
  if (skips.length === 1) {
    const s = skips[0];
    const on = s.what === 'rename' || s.what === 'move' || s.what === 'resize' ? 'of' : 'on';
    return `Your ${NOUN[s.what]} ${on} “${s.title}” wasn’t kept: ${why(s)}`;
  }
  const gone = skips.every((s) => s.reason === 'gone');
  const tail = gone ? 'they were deleted on another device' : 'another device got to them first';
  return `${skips.length} changes weren’t kept: ${tail}`;
}

// ── Deciding ────────────────────────────────────────────────────────────────

/** The first on-screen row in the view drawing `itemId`, as its settle key. */
export function visibleRowKey(itemId: string, doc: Document = document): string | null {
  const id = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(itemId) : itemId.replace(/"/g, '\\"');
  const rows = doc.querySelectorAll<HTMLElement>(
    `[data-testid="view-root"] [data-row-variant="default"][data-item-id="${id}"]`
  );
  const vh = doc.defaultView?.innerHeight ?? 0;
  const vw = doc.defaultView?.innerWidth ?? 0;
  for (const row of Array.from(rows)) {
    const key = row.getAttribute('data-settle-key');
    if (!key) continue;
    const r = row.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    // Whole row in view: a note on a row half under the header is a note missed.
    if (r.top < 0 || r.bottom > vh || r.right <= 0 || r.left >= vw) continue;
    // And not under the header or clipped by its scroller: what is drawn at the
    // row's middle must be the row.
    if (typeof doc.elementFromPoint === 'function') {
      const hit = doc.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2);
      if (!hit || !row.contains(hit)) continue;
    }
    return key;
  }
  return null;
}

/**
 * Split one replay's skips between rows and the line. Pure over `findRow`, so
 * the tests can say which rows are on screen.
 */
export function placeNotes(
  replay: ReplayResult,
  findRow: (itemId: string) => string | null
): ReplayNotesState {
  const rows: Record<string, RowNote> = {};
  const rest: ReplaySkip[] = [];
  for (const skip of replay.skipped) {
    // A deleted row is not there to carry it; one skip per row (the first).
    const key = skip.reason === 'gone' || skip.container || rows[skip.itemId] ? null : findRow(skip.itemId);
    if (key) rows[skip.itemId] = { at: replay.at, settleKey: key, text: rowNoteText(skip), useMine: skip.useMine };
    else if (!rows[skip.itemId]) rest.push(skip);
  }
  const showable = rest.length === 1 && rest[0].reason !== 'gone' && !rest[0].container ? rest[0].itemId : null;
  const offers = rest.flatMap((s) => (s.useMine ? [s.useMine] : []));
  const useMine = offers.length ? () => offers.forEach((put) => put()) : undefined;
  return {
    rows,
    line: rest.length ? { at: replay.at, text: lineNoteText(rest), showId: showable, useMine } : null,
  };
}

/** Run `fn` once the page is in sight: now, or when it next is. */
function whenSeen(fn: () => void): () => void {
  if (document.visibilityState !== 'hidden') {
    fn();
    return () => {};
  }
  const look = () => {
    if (document.visibilityState === 'hidden') return;
    document.removeEventListener('visibilitychange', look);
    fn();
  };
  document.addEventListener('visibilitychange', look);
  return () => document.removeEventListener('visibilitychange', look);
}

/** Run `fn` once the planner is not settling, a couple of frames on. */
function whenSettled(fn: () => void): () => void {
  let done = false;
  let observer: MutationObserver | null = null;
  const frames: number[] = [];
  let air: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    if (air === undefined) air = setTimeout(run, AFTER_SETTLE_MS);
  };
  const run = () => {
    if (done) return;
    done = true;
    observer?.disconnect();
    clearTimeout(cap);
    fn();
  };
  const settling = () => document.documentElement.hasAttribute(SETTLING_ATTR);
  // Two frames first: the landing's settle marks the root in the commit that
  // follows the replay, which has not happened yet when the replay reports.
  // Watched the whole way: a landing that changed nothing raises the mark only
  // when a follow-up moves something, which can come inside the air below. Then
  // the air starts over once the mark drops again.
  const check = () => {
    observer = new MutationObserver(() => {
      if (settling()) {
        clearTimeout(air);
        air = undefined;
      } else soon();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: [SETTLING_ATTR] });
    if (!settling()) soon();
  };
  frames.push(requestAnimationFrame(() => frames.push(requestAnimationFrame(check))));
  const cap = setTimeout(run, DECIDE_CAP_MS);
  return () => {
    done = true;
    observer?.disconnect();
    clearTimeout(cap);
    clearTimeout(air);
    for (const f of frames) cancelAnimationFrame(f);
  };
}

let decided = 0;
let cancelPending: (() => void) | null = null;
const timers = new Set<ReturnType<typeof setTimeout>>();

function decide(replay: ReplayResult) {
  if (replay.at === decided) return;
  decided = replay.at;
  cancelPending?.();
  const offers = replay.skipped.some((s) => s.useMine);
  const unread = replay.skipped.some(isOpenSkip);
  let stopSettling: (() => void) | null = null;
  const stopLooking = (unread ? whenSeen : (fn: () => void) => (fn(), () => {}))(() => {
    stopSettling = whenSettled(() => {
      cancelPending = null;
      useReplayNotes.setState(placeNotes(replay, (id) => visibleRowKey(id)));
      const later = (ms: number, fn: () => void) => {
        const t = setTimeout(() => {
          timers.delete(t);
          fn();
        }, ms);
        timers.add(t);
      };
      const rowsDone = (offered: boolean) => () => dropRowNotes((n) => n.at === replay.at && !!n.useMine === offered);
      later(ROW_NOTE_MS, rowsDone(false));
      if (offers) later(USE_MINE_MS, rowsDone(true));
      const line = useReplayNotes.getState().line;
      later(line?.useMine ? USE_MINE_MS : LINE_NOTE_MS, () => dismissLineNote(replay.at));
    });
  });
  cancelPending = () => {
    stopLooking();
    stopSettling?.();
  };
}

function dropRowNotes(which: (note: RowNote, itemId: string) => boolean): void {
  useReplayNotes.setState((s) => {
    for (const [id, n] of Object.entries(s.rows)) if (which(n, id)) answer(id);
    const rows = Object.fromEntries(Object.entries(s.rows).filter(([id, n]) => !which(n, id)));
    return Object.keys(rows).length === Object.keys(s.rows).length ? s : { rows };
  });
}

/** Offers answered one way or the other are not said again (reportNotKept). */
function answer(itemId?: string): void {
  const { rows } = useReplayNotes.getState();
  const skips = usePreviewIntents.getState().lastReplay?.skipped ?? [];
  answerSkips(skips.filter((s) => (itemId ? s.itemId === itemId : !rows[s.itemId])));
}

/** "Use mine" on a row: the person's own goes back, and the note is done. */
export function putMineBackOnRow(itemId: string): void {
  const note = useReplayNotes.getState().rows[itemId];
  dropRowNotes((_n, id) => id === itemId);
  note?.useMine?.();
}

/** The same on the line, for everything it speaks of. */
export function putMineBackOnLine(): void {
  const { line } = useReplayNotes.getState();
  dismissLineNote();
  line?.useMine?.();
}

/** Take the header line down (its ✕, a click away, or its clock). */
export function dismissLineNote(at?: number): void {
  const { line } = useReplayNotes.getState();
  if (line && (at === undefined || line.at === at)) answer();
  useReplayNotes.setState((s) => (s.line && (at === undefined || s.line.at === at) ? { line: null } : s));
}

let installed = 0;
let unsubscribe: (() => void) | null = null;

/**
 * Start deciding. Mounted by the header line in each shell; counted, so two
 * mounts decide once and the last unmount stops it.
 */
export function installReplayNotes(): () => void {
  installed++;
  if (installed === 1) {
    // A replay that landed while nothing listened (the planner hidden behind
    // another page, its effects torn down) is still said on return, if recent.
    const last = usePreviewIntents.getState().lastReplay;
    const open = last?.skipped.some(isOpenSkip);
    if (last && last.skipped.length > 0 && (open || Date.now() - last.at < LATE_NOTE_MS)) decide(last);
    unsubscribe = usePreviewIntents.subscribe((s, prev) => {
      const replay = s.lastReplay;
      if (replay === prev.lastReplay) return;
      // Cleared (sign-out, another account): nothing said about it stays up.
      if (!replay) {
        cancelPending?.();
        cancelPending = null;
        useReplayNotes.setState({ rows: {}, line: null });
        return;
      }
      if (replay.skipped.length > 0) decide(replay);
    });
  }
  return () => {
    installed--;
    if (installed > 0) return;
    // Not placed yet, so not said: for the next time the planner is up.
    if (cancelPending) {
      cancelPending();
      cancelPending = null;
      decided = 0;
    }
    unsubscribe?.();
    unsubscribe = null;
  };
}

/** Tests only. */
export function __resetReplayNotesForTests(): void {
  cancelPending?.();
  cancelPending = null;
  for (const t of timers) clearTimeout(t);
  timers.clear();
  decided = 0;
  useReplayNotes.setState({ rows: {}, line: null });
}
