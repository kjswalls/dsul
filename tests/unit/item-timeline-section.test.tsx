import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const fetchItemEvents = vi.fn();
const eventsAvailable = vi.hoisted(() => ({ value: true }));
vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  fetchItemEvents: (...args: unknown[]) => fetchItemEvents(...args),
  getItemEventsAvailable: () => eventsAvailable.value,
}));

// The session client, as the item's files read it: rows for a list, a signed
// URL per picture.
const filesDb = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], signed: [] as unknown[] }));
// The item's notes (082): null is a database without the table, as before 082 is applied.
const notesDb = vi.hoisted(() => ({ rows: null as Record<string, unknown>[] | null }));
vi.mock('@/lib/supabase', () => ({
  createClient: () => {
    const b = {
      select: () => b,
      eq: () => b,
      order: () => b,
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: filesDb.rows, error: null }).then(resolve),
    };
    const n = {
      select: () => n,
      eq: () => n,
      order: () => n,
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve(
          notesDb.rows ? { data: notesDb.rows, error: null } : { data: null, error: { code: '42P01' } }
        ).then(resolve),
    };
    return {
      from: (table: string) => (table === 'item_notes' ? n : b),
      storage: {
        from: () => ({
          createSignedUrls: async (paths: string[], ttl: number) => (
            filesDb.signed.push([paths, ttl]),
            { data: paths.map((path) => ({ path, signedUrl: `https://files.test/${path}`, error: null })), error: null }
          ),
        }),
      },
    };
  },
}));

import { ItemTimeline } from '@/components/planner/item-timeline';
import { ItemConversation } from '@/components/ai/item-conversation';
import { HistoryChip } from '@/components/planner/item-history';
import { useConversationsStore, clearChatState } from '@/lib/conversations-store';
import { useItemFilesStore } from '@/lib/item-files-store';
import { clearItemNotesState } from '@/lib/item-notes-store';
import { useRailStore } from '@/lib/rail-store';
import { usePlannerStore } from '@/lib/planner-store';
import { seedAI, CONNECTED_MODEL, NOTHING_CONNECTED } from './helpers/ai-fixtures';
import type { TaskItem } from '@/lib/planner-types';

/**
 * The item's timeline in the panel: changes with who made them, a day's talk
 * as one line with AI on, a day's changes in a row folded to one line, and
 * nothing at all for an item with no history.
 */

const ITEM: TaskItem = { type: 'task', id: 'i1', title: 'Call the dentist', status: 'pending', isScheduled: false, order: 0 };
const today = (h: number) => new Date(new Date().setHours(h, 0, 0, 0));

let unseed = () => {};
afterEach(() => {
  cleanup();
  unseed();
  fetchItemEvents.mockReset();
  clearChatState();
  eventsAvailable.value = true;
  filesDb.rows = [];
  filesDb.signed = [];
  notesDb.rows = null;
  clearItemNotesState();
  useRailStore.getState().reset();
  usePlannerStore.setState({ items: [] } as never);
  useItemFilesStore.setState({ available: null, byItem: {}, uploading: {}, placedAt: {}, thumbs: {}, thumbFails: {} });
});

const fileRow = (id: string, at: Date, over: Record<string, unknown> = {}) => ({
  id,
  item_id: 'i1',
  name: `${id}.pdf`,
  mime: 'application/pdf',
  size: 2048,
  created_at: at.toISOString(),
  added_by: null,
  ...over,
});

function withThread() {
  useConversationsStore.setState((s) => ({
    itemIndex: { ...s.itemIndex, i1: 'c1' },
    threads: {
      ...s.threads,
      c1: {
        id: 'c1',
        itemId: 'i1',
        messages: [
          { id: 'm1', role: 'user', content: 'hi', createdAt: today(9).getTime(), answerer: null },
          { id: 'm2', role: 'assistant', content: 'hello', createdAt: today(9).getTime() + 1000, answerer: 'model' },
        ],
      },
    } as never,
  }));
}

const events = [
  { id: 'e1', itemId: 'i1', itemType: 'task', action: 'create', payload: { title: 'x' }, createdAt: today(8).toISOString() },
  { id: 'e2', itemId: 'i1', itemType: 'task', action: 'update', payload: { title: 'Call the dentist', by: 'ai' }, createdAt: today(10).toISOString() },
];

describe('the timeline', () => {
  it('lists changes with who made them, and folds the day’s talk to one line', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue(events);
    withThread();
    render(<ItemTimeline item={ITEM} />);
    await act(async () => {});
    const changes = screen.getAllByTestId('item-timeline-change');
    expect(changes.map((c) => c.getAttribute('data-by'))).toEqual(['you', 'ai']);
    expect(changes[1]).toHaveTextContent('AI renamed it “Call the dentist”');
    expect(screen.getByTestId('item-timeline-talk')).toHaveTextContent('You and the AI talked it through · 2 messages');
    expect(screen.queryByTestId('item-timeline-filter')).toBeNull();
  });

  it('shows changes alone, with no filter and no talk, without AI', async () => {
    unseed = seedAI(NOTHING_CONNECTED);
    fetchItemEvents.mockResolvedValue(events);
    withThread();
    render(<ItemTimeline item={ITEM} />);
    await act(async () => {});
    // With no talk between them, the day's two changes fold to the newest.
    expect(screen.getByTestId('item-timeline-run')).toHaveTextContent('AI renamed it “Call the dentist” · 1 more');
    fireEvent.click(screen.getByTestId('item-timeline-run'));
    expect(screen.getAllByTestId('item-timeline-change')).toHaveLength(2);
    expect(screen.queryByTestId('item-timeline-talk')).toBeNull();
    expect(screen.queryByTestId('item-timeline-filter-all')).toBeNull();
  });

  it('draws nothing for an item with no history', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue([]);
    const { container } = render(<ItemTimeline item={ITEM} />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it('folds a day’s run of changes to its newest line, and opens it again', async () => {
    unseed = seedAI(NOTHING_CONNECTED);
    fetchItemEvents.mockResolvedValue(
      ['high', 'low', 'medium', 'high', 'low', 'none'].map((priority, n) => ({
        id: `p${n}`,
        itemId: 'i1',
        itemType: 'task',
        action: 'update',
        payload: { priority },
        createdAt: today(1 + 2 * n).toISOString(),
      }))
    );
    render(<ItemTimeline item={ITEM} />);
    await act(async () => {});
    expect(screen.queryAllByTestId('item-timeline-change')).toHaveLength(0);
    expect(screen.getByTestId('item-timeline-run')).toHaveTextContent('· 5 more');
    fireEvent.click(screen.getByTestId('item-timeline-run'));
    expect(screen.getAllByTestId('item-timeline-change')).toHaveLength(6);
    expect(screen.queryByTestId('item-timeline-run')).toBeNull();
  });
});

describe('the timeline inside the conversation', () => {
  it('is chat only in the desktop rail: its changes are in History, never between the messages', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue(events);
    withThread();
    useConversationsStore.setState({ resolveItemThread: async () => 'c1', openThread: async () => {} } as never);
    render(<ItemConversation item={ITEM} mode="pinned" />);
    await act(async () => {});
    const section = screen.getByTestId('item-conversation');
    expect(section).toHaveTextContent('Chat');
    expect(section).not.toHaveTextContent('Timeline');
    const text = section.textContent ?? '';
    const order = ['hi', 'hello'].map((t) => text.indexOf(t));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).not.toContain('You added it');
    expect(screen.queryAllByTestId('item-timeline-change')).toHaveLength(0);
    expect(fetchItemEvents).not.toHaveBeenCalled();
  });

  it('keeps changes out of every other shape too: they live in the History chip', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue(events);
    withThread();
    useConversationsStore.setState({ resolveItemThread: async () => 'c1', openThread: async () => {} } as never);
    render(<ItemConversation item={ITEM} mode="inline" />);
    await act(async () => {});
    const section = screen.getByTestId('item-thread');
    const text = section.textContent ?? '';
    expect(text).toContain('hi');
    expect(text).not.toContain('You added it');
    expect(screen.queryAllByTestId('item-timeline-change')).toHaveLength(0);
    expect(fetchItemEvents).not.toHaveBeenCalled();
  });
});

describe('the History chip', () => {
  const withEdit = [
    ...events,
    { id: 'e3', itemId: 'i1', itemType: 'task', action: 'update', payload: { priority: 'high' }, createdAt: today(11).toISOString() },
  ];

  it('is a clock and the count, with the other properties', async () => {
    fetchItemEvents.mockResolvedValue(withEdit);
    render(<HistoryChip item={ITEM} />);
    await act(async () => {});
    const chip = screen.getByTestId('item-history-chip');
    expect(chip).toHaveAccessibleName('History, 3 changes');
    expect(chip).toHaveTextContent('3');
  });

  it('opens to a labelled two-week strip and what happened, your own edits behind Show all edits', async () => {
    fetchItemEvents.mockResolvedValue(withEdit);
    render(<HistoryChip item={ITEM} />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId('item-history-chip'));
    const strip = await screen.findByTestId('item-history-strip');
    expect(strip).toHaveTextContent('Last 2 weeks');
    expect(strip).toHaveTextContent('3 changes');
    expect(strip).toHaveTextContent('Today');
    const beads = screen.getAllByTestId('item-history-bead');
    expect(beads).toHaveLength(14);
    expect(beads[13]).toHaveAttribute('data-count', '3');
    expect(beads[13]).toHaveAccessibleName('Today · 3 changes');
    fireEvent.pointerEnter(beads[13]);
    expect(screen.getByTestId('item-history-bead-label')).toHaveTextContent('Today · 3 changes');
    fireEvent.pointerEnter(beads[0]);
    expect(screen.getByTestId('item-history-bead-label')).toHaveTextContent('· no changes');
    const shown = screen.getAllByTestId('item-history-row').length;
    fireEvent.click(screen.getByTestId('item-history-all'));
    expect(screen.getAllByTestId('item-history-row').length).toBeGreaterThan(shown);
  });

  it('holds its place while loading, so the chips beside it never move', async () => {
    let answer: (rows: typeof withEdit) => void = () => {};
    fetchItemEvents.mockReturnValue(new Promise((r) => (answer = r)));
    render(<HistoryChip item={ITEM} />);
    expect(screen.getByTestId('item-history-chip')).toHaveAccessibleName('History');
    expect(screen.getByTestId('item-history-chip-loading')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('item-history-chip'));
    expect(await screen.findByTestId('item-history-loading')).toHaveTextContent('Loading history…');
    await act(async () => answer(withEdit));
    expect(screen.getByTestId('item-history-chip')).toHaveAccessibleName('History, 3 changes');
    expect(screen.queryByTestId('item-history-chip-loading')).toBeNull();
    expect(screen.queryByTestId('item-history-loading')).toBeNull();
    expect(screen.getByTestId('item-history-strip')).toBeInTheDocument();
  });

  it('says 0 for an item with nothing recorded, and says so when opened', async () => {
    fetchItemEvents.mockResolvedValue([]);
    render(<HistoryChip item={ITEM} />);
    await act(async () => {});
    const chip = screen.getByTestId('item-history-chip');
    expect(chip).toHaveAccessibleName('History, 0 changes');
    fireEvent.click(chip);
    expect(await screen.findByTestId('item-history-empty')).toHaveTextContent('Nothing recorded yet.');
  });
});

describe('files on the timeline', () => {
  const pinned = async () => {
    useConversationsStore.setState({ resolveItemThread: async () => 'c1', openThread: async () => {} } as never);
    render(<ItemConversation item={ITEM} mode="pinned" />);
    await act(async () => {});
    await act(async () => {});
  };

  it('sets a file between the messages by time, as you attaching it', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue([]);
    filesDb.rows = [fileRow('a', new Date(today(9).getTime() + 500))];
    withThread();
    await pinned();
    const text = screen.getByTestId('item-conversation').textContent ?? '';
    const order = ['hi', 'You attached a.pdf', 'hello'].map((t) => text.indexOf(t));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(screen.getByTestId('item-file-card')).toHaveAttribute('data-kind', 'file');
    expect(screen.getByTestId('item-file-card')).toHaveTextContent('PDF · 2 KB');
    // Its own row, never counted as a change.
    expect(screen.queryAllByTestId('item-timeline-change')).toHaveLength(0);
  });

  it('shows the timeline for an item whose only history is a file', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue([]);
    filesDb.rows = [fileRow('a', today(9))];
    await pinned();
    expect(screen.getByTestId('item-conversation')).toBeInTheDocument();
    expect(screen.queryByTestId('item-timeline-empty')).toBeNull();
    expect(screen.getByTestId('item-timeline-file')).toBeInTheDocument();
  });

  it('names the agent that attached it', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue([]);
    filesDb.rows = [fileRow('Draft return', today(9), { added_by: 'openclaw' })];
    await pinned();
    expect(screen.getByTestId('item-timeline-file')).toHaveTextContent('OpenClaw attached Draft return.pdf');
    expect(screen.getByTestId('item-timeline-file')).toHaveAttribute('data-by', 'agent');
  });

  it('draws a picture through a short-lived signed link, and falls back to the card when it will not load', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    usePlannerStore.setState({ userId: 'u1' } as never);
    fetchItemEvents.mockResolvedValue([]);
    filesDb.rows = [fileRow('cat', today(9), { name: 'cat.png', mime: 'image/png' })];
    await pinned();
    const img = screen.getByRole('img', { name: 'cat.png' });
    expect(img).toHaveAttribute('src', 'https://files.test/u1/cat');
    expect(filesDb.signed[0]).toEqual([['u1/cat'], 600]);
    expect(screen.getByTestId('item-file-card')).toHaveAttribute('data-kind', 'image');
    // Signed again once, then the card.
    await act(async () => {
      fireEvent.error(img);
    });
    await act(async () => {
      fireEvent.error(screen.getByRole('img', { name: 'cat.png' }));
    });
    expect(screen.queryByRole('img', { name: 'cat.png' })).toBeNull();
    expect(screen.getByTestId('item-file-card')).toHaveAttribute('data-kind', 'file');
  });

  it('is on the timeline without AI, and still there when item_events is not', async () => {
    unseed = seedAI(NOTHING_CONNECTED);
    eventsAvailable.value = false;
    fetchItemEvents.mockResolvedValue([]);
    filesDb.rows = [fileRow('a', today(9))];
    render(<ItemTimeline item={ITEM} />);
    await act(async () => {});
    await act(async () => {});
    expect(screen.getByTestId('item-timeline-file')).toHaveTextContent('You attached a.pdf');
    expect(screen.getByTestId('item-file-card')).toBeInTheDocument();
  });
});

const noteRow = (id: string, at: Date, over: Record<string, unknown> = {}) => ({
  id,
  item_id: 'i1',
  body: `Note ${id}`,
  pinned_at: null,
  edited_at: null,
  created_at: at.toISOString(),
  ...over,
});

describe('notes on the timeline', () => {
  const conversation = async (mode: 'pinned' | 'inline' = 'pinned', extra: Record<string, unknown> = {}) => {
    useConversationsStore.setState({ resolveItemThread: async () => 'c1', openThread: async () => {} } as never);
    render(<ItemConversation item={ITEM} mode={mode} {...extra} />);
    await act(async () => {});
    await act(async () => {});
  };

  it('sets a note between the messages by time', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue([]);
    notesDb.rows = [noteRow('a', new Date(today(9).getTime() + 500))];
    withThread();
    await conversation();
    const text = screen.getByTestId('item-conversation').textContent ?? '';
    const order = ['hi', 'Note a', 'hello'].map((t) => text.indexOf(t));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(screen.getByTestId('item-timeline-note')).toHaveTextContent('You · note');
  });

  it('keeps a once-pinned note in the stream, with no card on top', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue([]);
    notesDb.rows = [noteRow('p', today(7), { pinned_at: today(8).toISOString() })];
    await conversation();
    expect(screen.getByTestId('item-conversation')).toBeInTheDocument();
    expect(screen.queryByTestId('item-note-pinned')).toBeNull();
    expect(screen.getByTestId('item-timeline-note')).toHaveTextContent('Note p');
  });

  it('shows a note with no messages, not the empty line', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue([]);
    notesDb.rows = [noteRow('a', today(9))];
    await conversation();
    expect(screen.queryByTestId('item-timeline-empty')).toBeNull();
    expect(screen.getByTestId('item-timeline-note')).toBeInTheDocument();
  });

  it('the inline box is Ask only: no Note switch, and the agent route line stays mid-reply', async () => {
    unseed = seedAI(CONNECTED_MODEL);
    fetchItemEvents.mockResolvedValue([]);
    notesDb.rows = [];
    const held = { ...ITEM, assignee: 'openclaw', aiStatus: 'blocked' } as TaskItem;
    usePlannerStore.setState({ items: [held] } as never);
    useConversationsStore.setState((s) => ({ sending: { ...s.sending, 'item:i1': true } }) as never);
    await conversation('inline');
    expect(screen.getByTestId('agent-route-line')).toBeInTheDocument();
    expect(screen.queryByTestId('box-mode-ask')).toBeNull();
    expect(screen.queryByTestId('box-mode-note')).toBeNull();
    expect(screen.getByTestId('item-thread-input')).not.toHaveAttribute('placeholder', 'Add a note…');
    expect(screen.queryByRole('button', { name: 'Save note' })).toBeNull();
  });
});
