import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  LINE_NOTE_MS,
  ROW_NOTE_MS,
  __resetReplayNotesForTests,
  dismissLineNote,
  installReplayNotes,
  lineNoteText,
  placeNotes,
  putMineBackOnLine,
  putMineBackOnRow,
  rowNoteText,
  useReplayNotes,
} from '@/lib/preview-replay-notes';
import { reportNotKept, usePreviewIntents, USE_MINE_MS, type ReplayResult, type ReplaySkip } from '@/lib/preview-intents';
import { ROW_NOTE_OUT_MS, useRowReplayNote } from '@/components/primitives/row-replay-note';

/**
 * Where an edit made on the cached planner that was not kept is said
 * (lib/preview-replay-notes.ts): on its row when the row is on screen (A1),
 * else in the line under the header (B).
 */
const skip = (over: Partial<ReplaySkip> = {}): ReplaySkip => ({
  itemId: 'a',
  title: 'Call bank',
  reason: 'changed',
  what: 'tick',
  ...over,
});
const replay = (skipped: ReplaySkip[], at = 1000): ReplayResult => ({ userId: 'u1', at, applied: 0, skipped });

describe('copy', () => {
  it('says on the row what was not kept and why, without the title', () => {
    expect(rowNoteText(skip())).toBe('Your tick wasn’t kept: it changed on another device');
    expect(rowNoteText(skip({ what: 'rename' }))).toBe('Your rename wasn’t kept: it was renamed on another device');
    expect(rowNoteText(skip({ reason: 'expired', what: 'untick' }))).toBe('Your untick wasn’t kept: it waited too long to save');
  });

  it('names the item in the header line', () => {
    expect(lineNoteText([skip({ reason: 'gone', what: 'rename' })])).toBe(
      'Your rename of “Call bank” wasn’t kept: it was deleted on another device'
    );
    expect(lineNoteText([skip()])).toBe('Your tick on “Call bank” wasn’t kept: it changed on another device');
  });

  it('counts several', () => {
    expect(lineNoteText([skip(), skip({ itemId: 'b' })])).toBe('2 changes weren’t kept: another device got to them first');
    expect(lineNoteText([skip({ reason: 'gone' }), skip({ itemId: 'b', reason: 'gone' })])).toBe(
      '2 changes weren’t kept: they were deleted on another device'
    );
  });

  it('has no em dashes', () => {
    for (const s of [rowNoteText(skip()), lineNoteText([skip()]), lineNoteText([skip(), skip({ itemId: 'b' })])]) {
      expect(s).not.toContain('—');
    }
  });
});

describe('placeNotes', () => {
  it('puts a note on a row that is on screen', () => {
    const placed = placeNotes(replay([skip()]), (id) => (id === 'a' ? '2026-12-18|a' : null));
    expect(placed.rows.a).toEqual({ at: 1000, settleKey: '2026-12-18|a', text: rowNoteText(skip()) });
    expect(placed.line).toBeNull();
  });

  it('sends a row off screen to the line, with Show', () => {
    const placed = placeNotes(replay([skip()]), () => null);
    expect(placed.rows).toEqual({});
    expect(placed.line).toEqual({ at: 1000, text: lineNoteText([skip()]), showId: 'a' });
  });

  it('sends a deleted item to the line without asking for its row, and offers no Show', () => {
    const findRow = vi.fn(() => 'k');
    const placed = placeNotes(replay([skip({ reason: 'gone' })]), findRow);
    expect(findRow).not.toHaveBeenCalled();
    expect(placed.line?.showId).toBeNull();
  });

  it('splits rows and line, and gives the line no Show over several', () => {
    const placed = placeNotes(replay([skip(), skip({ itemId: 'b' }), skip({ itemId: 'c', reason: 'gone' })]), (id) =>
      id === 'a' ? 'k:a' : null
    );
    expect(Object.keys(placed.rows)).toEqual(['a']);
    expect(placed.line?.text).toBe(lineNoteText([skip({ itemId: 'b' }), skip({ itemId: 'c', reason: 'gone' })]));
    expect(placed.line?.showId).toBeNull();
  });

  it('says one thing per row', () => {
    const placed = placeNotes(replay([skip(), skip({ what: 'rename' })]), () => 'k:a');
    expect(placed.rows.a.text).toBe(rowNoteText(skip()));
    expect(placed.line).toBeNull();
  });
});

describe('the decider', () => {
  let uninstall: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    __resetReplayNotesForTests();
    usePreviewIntents.setState({ userId: null, intents: [], lastReplay: null });
    uninstall = installReplayNotes();
  });
  afterEach(() => {
    uninstall();
    __resetReplayNotesForTests();
    vi.useRealTimers();
  });

  it('decides after the landing settles, then takes the line down by itself', () => {
    usePreviewIntents.setState({ lastReplay: replay([skip()]) });
    expect(useReplayNotes.getState().line).toBeNull();
    vi.advanceTimersByTime(500);
    // jsdom draws no row on screen, so it goes to the line.
    expect(useReplayNotes.getState().line?.text).toBe(lineNoteText([skip()]));
    vi.advanceTimersByTime(LINE_NOTE_MS);
    expect(useReplayNotes.getState().line).toBeNull();
  });

  it('says nothing about a replay that kept everything', () => {
    usePreviewIntents.setState({ lastReplay: replay([]) });
    vi.advanceTimersByTime(500);
    expect(useReplayNotes.getState()).toEqual({ rows: {}, line: null });
  });

  it('decides once when two shells install it', () => {
    const second = installReplayNotes();
    try {
      usePreviewIntents.setState({ lastReplay: replay([skip()]) });
      vi.advanceTimersByTime(500);
      expect(useReplayNotes.getState().line).not.toBeNull();
    } finally {
      second();
    }
  });

  it('clears what it said when the queue is cleared (sign-out, another account)', () => {
    usePreviewIntents.setState({ lastReplay: replay([skip()]) });
    vi.advanceTimersByTime(500);
    usePreviewIntents.setState({ lastReplay: null });
    expect(useReplayNotes.getState().line).toBeNull();
  });

  it('drops a decision still waiting when the queue is cleared', () => {
    usePreviewIntents.setState({ lastReplay: replay([skip()]) });
    usePreviewIntents.setState({ lastReplay: null });
    vi.advanceTimersByTime(5000);
    expect(useReplayNotes.getState().line).toBeNull();
  });
});

describe('Use mine', () => {
  let uninstall: () => void;
  const shown = () => vi.advanceTimersByTime(500);
  beforeEach(() => {
    vi.useFakeTimers();
    __resetReplayNotesForTests();
    usePreviewIntents.setState({ userId: null, intents: [], lastReplay: null });
    uninstall = installReplayNotes();
  });
  afterEach(() => {
    uninstall();
    __resetReplayNotesForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('puts back everything the line speaks of, and takes the line down', () => {
    const [a, b] = [vi.fn(), vi.fn()];
    reportNotKept('u1', [skip({ useMine: a }), skip({ itemId: 'b', useMine: b })]);
    shown();
    putMineBackOnLine();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(useReplayNotes.getState().line).toBeNull();
  });

  it('stays up longer than a note with nothing to press', () => {
    reportNotKept('u1', [skip({ useMine: vi.fn() })]);
    shown();
    vi.advanceTimersByTime(LINE_NOTE_MS + 1);
    expect(useReplayNotes.getState().line).not.toBeNull();
    vi.advanceTimersByTime(USE_MINE_MS);
    expect(useReplayNotes.getState().line).toBeNull();
  });

  it('an open offer is said again with a later one, an answered one is not', () => {
    const second = skip({ itemId: 'b', useMine: vi.fn() });
    reportNotKept('u1', [skip({ useMine: vi.fn() })]);
    shown();
    reportNotKept('u1', [second]);
    shown();
    expect(useReplayNotes.getState().line?.text).toMatch(/^2 changes/);
    dismissLineNote();
    reportNotKept('u1', [skip({ itemId: 'c', useMine: vi.fn() })]);
    shown();
    expect(useReplayNotes.getState().line?.text).toBe(lineNoteText([skip()]));
  });

  it('one nobody has seen is not lost to a later one, however late', () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    reportNotKept('u1', [skip({ useMine: vi.fn() }), skip({ itemId: 'g', reason: 'gone' })]);
    vi.advanceTimersByTime(USE_MINE_MS * 2);
    reportNotKept('u1', [skip({ itemId: 'b', useMine: vi.fn() })]);
    expect(usePreviewIntents.getState().lastReplay?.skipped.map((s) => s.itemId)).toEqual(['a', 'g', 'b']);
  });

  it('waits for the page to be in sight', () => {
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    reportNotKept('u1', [skip({ useMine: vi.fn() })]);
    vi.advanceTimersByTime(60_000);
    expect(useReplayNotes.getState().line).toBeNull();
    seen.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    shown();
    expect(useReplayNotes.getState().line).not.toBeNull();
  });

  it('on a row takes only that row’s note down', () => {
    const mine = vi.fn();
    useReplayNotes.setState({
      rows: { a: { at: 1, settleKey: 'k', text: 'x', useMine: mine }, b: { at: 1, settleKey: 'k2', text: 'y' } },
      line: null,
    });
    putMineBackOnRow('a');
    expect(mine).toHaveBeenCalledTimes(1);
    expect(Object.keys(useReplayNotes.getState().rows)).toEqual(['b']);
  });
});

describe('useRowReplayNote', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetReplayNotesForTests();
  });
  afterEach(() => {
    __resetReplayNotesForTests();
    vi.useRealTimers();
  });

  it('shows on the row it was placed on, then fades out before it goes', () => {
    const { result } = renderHook(() => useRowReplayNote('a', 'k:a'));
    expect(result.current).toBeNull();
    act(() => useReplayNotes.setState({ rows: { a: { at: 1, settleKey: 'k:a', text: 'hi' } } }));
    expect(result.current).toEqual({ text: 'hi', phase: 'in', offer: false });
    act(() => useReplayNotes.setState({ rows: {} }));
    expect(result.current).toEqual({ text: 'hi', phase: 'out', offer: false });
    act(() => vi.advanceTimersByTime(ROW_NOTE_OUT_MS));
    expect(result.current).toBeNull();
  });

  it('stays off the other drawing of the same item', () => {
    const { result } = renderHook(() => useRowReplayNote('a', 'other:a'));
    act(() => useReplayNotes.setState({ rows: { a: { at: 1, settleKey: 'k:a', text: 'hi' } } }));
    expect(result.current).toBeNull();
  });

  it('keeps the row note up for its time', () => {
    expect(ROW_NOTE_MS).toBeGreaterThanOrEqual(5000);
  });
});

describe('a replay that landed while nothing listened', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetReplayNotesForTests();
  });
  afterEach(() => {
    __resetReplayNotesForTests();
    usePreviewIntents.setState({ userId: null, intents: [], lastReplay: null });
    vi.useRealTimers();
  });

  it('is still said when the planner comes back, if recent', () => {
    usePreviewIntents.setState({ lastReplay: replay([skip()], Date.now()) });
    const uninstall = installReplayNotes();
    try {
      vi.advanceTimersByTime(500);
      expect(useReplayNotes.getState().line).not.toBeNull();
    } finally {
      uninstall();
    }
  });

  it('is not said once it is old', () => {
    usePreviewIntents.setState({ lastReplay: replay([skip()], Date.now() - 60_000) });
    const uninstall = installReplayNotes();
    try {
      vi.advanceTimersByTime(500);
      expect(useReplayNotes.getState().line).toBeNull();
    } finally {
      uninstall();
    }
  });
});

describe('copy for moves', () => {
  it('says a move, a resize and a new order plainly', () => {
    expect(rowNoteText(skip({ what: 'move' }))).toBe('Your move wasn’t kept: it changed on another device');
    expect(lineNoteText([skip({ what: 'resize' })])).toBe('Your resize of “Call bank” wasn’t kept: it changed on another device');
    expect(rowNoteText(skip({ what: 'reorder' }))).toBe('Your new order wasn’t kept: the list changed on another device');
  });
});
