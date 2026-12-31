import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

/**
 * The desktop right rail (PR-2 "Move", checkpoint C2): DesktopShell's
 * RailColumn, with the item panel and Ask in one 420px column.
 *
 * The shell is real down to the column: the item panel is the real ItemDialog
 * and Ask is the real RightRail, over the real stores. Only the canvas is
 * stubbed (a bare area to click away on) and the left column (a render
 * counter), so what is asserted is the column's own contract:
 *
 *  - With AI, the item wears the rail's header ("‹ Ask", ✕) and has no Done;
 *    ✕ closes the item AND the rail; Back shows Ask, as it was.
 *  - Escape and click-away give an overlay back and leave a docked Ask alone;
 *    `<main>` is inert exactly while an overlay covers it, never at boot.
 *  - Ctrl+J is the one flushing close: the row lets go, the title is saved now.
 *  - Closed, the column draws nothing, in every layout.
 *  - With no AI, the item is today's panel, Done included, and Ctrl+J is inert.
 *
 * Pieces of the rail's behaviour that need other views (History rows, Needs
 * you, a conversation's delete confirm) are asserted in those views' tests.
 */

const counters = vi.hoisted(() => ({ sidebar: 0, view: 0 }));

vi.mock('@/components/sidebar/sidebar', () => ({
  Sidebar: () => {
    counters.sidebar += 1;
    return null;
  },
}));
// Bare canvas to click away on, with two rows' worth of focusable controls.
vi.mock('@/components/views/view-router', () => ({
  ViewRouter: () => (
    counters.view++,
    <div data-testid="canvas-empty">
      <button type="button" data-testid="row-a">
        A
      </button>
      <button type="button" data-testid="row-b">
        B
      </button>
    </div>
  ),
}));
vi.mock('@/components/views/season-notice', () => ({ SeasonNotice: () => null }));
vi.mock('@/components/notices/notice-slot', () => ({ DayHeaderNotice: () => null }));
vi.mock('@/components/canvas/week-scale', () => ({ WeekScale: () => null }));
vi.mock('@/components/canvas/header-capsule', () => ({ HeaderCapsule: () => null }));
// The other layouts' panes: the braindump on the right, the dock along the foot.
vi.mock('@/components/shell/braindump-pane', () => ({ BraindumpPane: () => null }));
vi.mock('@/components/sidebar/sidebar-dock', () => ({ SidebarDock: () => null }));
vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  fetchTrashedNames: vi.fn(async () => ({ projects: [] })),
  fetchItemEvents: vi.fn(async () => []),
  getItemEventsAvailable: () => false,
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}), flushSettings: vi.fn() }));
vi.mock('sonner', () => ({
  toast: Object.assign(() => 'id', { error: vi.fn(), dismiss: vi.fn(), success: vi.fn() }),
}));
vi.mock('@/lib/supabase', () => ({
  createClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  })),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

import { DesktopShell } from '@/components/shell/desktop-shell';
import { BulkActionBar } from '@/components/shell/bulk-action-bar';
import { AskHome } from '@/components/ai/ask/ask-home';
import { RailHeader } from '@/components/ai/rail/rail-header';
import { ChatComposer } from '@/components/ai/chat-composer';
import { useCommandShortcuts } from '@/hooks/use-command-shortcuts';
import type { CommandContext } from '@/lib/commands';
import {
  PANEL_OVERLAY_QUERY,
  RAIL_HANDBACK_WAIT_MS,
  RAIL_HEADER_HOLD_MS,
  RAIL_RESERVE_PX,
  holdRailHeader,
  useRailStore,
  type AskView,
} from '@/lib/rail-store';
import { openEditFor, useUIStore } from '@/lib/ui-store';
import { addDays } from 'date-fns';
import { toDateStr } from '@/lib/recurrence';
import { useSelectionStore } from '@/lib/selection-store';
import { useSidebarStore } from '@/lib/sidebar-store';
import { usePlannerStore } from '@/lib/planner-store';
import { useLookStore } from '@/lib/look-store';
import { useViewStore } from '@/lib/view-store';
import { LAYOUTS } from '@/lib/layout-themes';
import { useProposalStore } from '@/lib/proposal-store';
import { chatTransport } from '@/lib/chat-transport';
import { httpConversationsApi } from '@/lib/conversations-api';
import {
  clearChatState,
  configureConversations,
  conversationsSettled,
  useConversationsStore,
} from '@/lib/conversations-store';
import { seedAI, AI_HIDDEN, CONNECTED_MODEL, KEY_TURNED_DOWN, NOTHING_CONNECTED, type SeedAI } from './helpers/ai-fixtures';
import { fakeApi, fakeTransport, flush, hangs, summary, type FakeTransport } from './helpers/conversations-fakes';
import { askFromCommandBar } from '@/lib/open-chat';
import { useModsStore } from '@/lib/mods-store';
import type { UserMod } from '@/lib/mods/schema';
import type { TaskItem } from '@/lib/planner-types';

/* ── fixtures ────────────────────────────────────────────────────────── */

const task = (over: Partial<TaskItem> = {}): TaskItem => ({
  type: 'task',
  id: 't1',
  title: 'Book the dentist',
  status: 'pending',
  isScheduled: false,
  order: 0,
  ...over,
});
const DENTIST = task();
const PLANTS = task({ id: 't2', title: 'Water the plants', order: 1 });

const ctx: CommandContext = {
  theme: { resolved: 'light', value: 'light', set: () => {} },
  openChat: () => {},
  userId: 'u1',
  isMobile: false,
};

/** A catch-up card with lines to review. */
const REVIEW = {
  id: 'plan-1',
  summary: 'Three things slipped',
  operations: ['Call the bank', 'File the receipts', 'Water the plants'].map((title) => ({
    kind: 'create' as const,
    itemType: 'task',
    title,
  })),
  createdAt: '2026-10-01T00:00:00.000Z',
};

/* ── environment ─────────────────────────────────────────────────────── */

beforeAll(() => {
  if (!('PointerEvent' in globalThis)) {
    (globalThis as unknown as { PointerEvent: unknown }).PointerEvent = MouseEvent;
  }
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
  if (!('ResizeObserver' in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

/** PANEL_OVERLAY_QUERY, switchable: the rest of the queries never match. */
const viewport = { narrow: false, listeners: new Set<() => void>() };
const realMatchMedia = window.matchMedia;
function installViewport() {
  window.matchMedia = ((query: string) =>
    ({
      matches: query === PANEL_OVERLAY_QUERY && viewport.narrow,
      media: query,
      onchange: null,
      addEventListener: (_: string, fn: () => void) => viewport.listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => viewport.listeners.delete(fn),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList) as typeof window.matchMedia;
}
function setNarrow(narrow: boolean) {
  act(() => {
    viewport.narrow = narrow;
    for (const fn of [...viewport.listeners]) fn();
  });
}

let unseed: () => void = () => {};
const seed = (o?: SeedAI) => {
  unseed();
  unseed = seedAI(o);
};

let transport: FakeTransport;
const updateTask = vi.fn();
const originalUpdateTask = usePlannerStore.getState().updateTask;

beforeEach(() => {
  installViewport();
  viewport.narrow = false;
  transport = fakeTransport();
  configureConversations({ api: fakeApi().api, transport: transport.transport });
  clearChatState();
  updateTask.mockClear();
  usePlannerStore.setState({
    items: [DENTIST, PLANTS],
    projects: [],
    routines: [],
    seasons: [],
    goals: [],
    itemTypes: [],
    userTimezone: 'UTC',
    isLoading: false,
    userId: 'u1',
    // The write the panel's autosave makes, observed rather than sent.
    updateTask,
  } as never);
  useUIStore.setState({ activeDialog: null, displacedItemId: null });
  useSelectionStore.getState().clear();
  useSidebarStore.setState({ askOpen: true, leftSidebarOpen: true });
  useLookStore.setState({ layout: 'classic' });
  useProposalStore.getState().dismiss();
  counters.sidebar = 0;
  counters.view = 0;
  seed(CONNECTED_MODEL);
});

afterEach(async () => {
  cleanup();
  await conversationsSettled();
  unseed();
  unseed = () => {};
  window.matchMedia = realMatchMedia;
  viewport.listeners.clear();
  usePlannerStore.setState({ updateTask: originalUpdateTask });
  configureConversations({ api: httpConversationsApi, transport: chatTransport });
  useProposalStore.getState().dismiss();
  useUIStore.setState({ activeDialog: null, displacedItemId: null });
});

/* ── helpers ─────────────────────────────────────────────────────────── */

function ShortcutHarness() {
  useCommandShortcuts(ctx);
  return null;
}

const renderShell = () =>
  render(
    <>
      <DesktopShell />
      <ShortcutHarness />
    </>
  );

const column = () => document.querySelector('[data-rail]') as HTMLElement;
const askView = () => document.querySelector<HTMLElement>('[data-rail-view]');
const main = () => document.querySelector('main') as HTMLElement;
const dialog = () => screen.getByTestId('item-dialog');
const itemOpen = () => useUIStore.getState().activeDialog?.type === 'edit-item';

/** A plain row click: it selects the row and opens it (the grid's own gesture). */
function openRow(item: TaskItem = DENTIST) {
  act(() => {
    useSelectionStore.getState().replace([item.id]);
    openEditFor(item as never, 'task');
  });
}

/** A click on bare canvas: a press and a click that start and end on nothing. */
function clickAway() {
  const empty = screen.getByTestId('canvas-empty');
  fireEvent.pointerDown(empty, { button: 0 });
  fireEvent.click(empty, { button: 0, detail: 1 });
}

/** Ctrl+J at the window; true when something claimed it. */
function pressCtrlJ(): boolean {
  const event = new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true, cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', bubbles: true }));
  return event.defaultPrevented;
}

const push = (view: AskView) => act(() => useRailStore.getState().push('desktop', view));

/** Every timer queued so far (a deferred focus, a hand-back) has run. */
const timers = () => act(() => new Promise((r) => setTimeout(r, 10)));
const row = (name: 'a' | 'b') => screen.getByTestId(`row-${name}`);
const askBox = () => (askView() as HTMLElement).querySelector('[data-ask-composer] textarea') as HTMLTextAreaElement;
const itemBox = () => dialog().querySelector('[data-ask-composer] textarea') as HTMLTextAreaElement;

/** Ctrl+J from wherever focus is, as a real keypress bubbles from there. */
function pressCtrlJHere() {
  const event = new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true, cancelable: true });
  act(() => {
    (document.activeElement ?? window).dispatchEvent(event);
  });
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', bubbles: true }));
}

/** Escape from wherever focus is. */
function pressEscapeHere() {
  act(() => {
    (document.activeElement ?? window).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
}

/** Open an item the way a click on its row does: the row takes focus first. */
function openFromRow(name: 'a' | 'b', item: TaskItem = DENTIST) {
  row(name).focus();
  openRow(item);
}

/** Conversations as History's first page brings them, fresh: Ask home and History list these. */
function listConversations(...rows: ReturnType<typeof summary>[]) {
  act(() =>
    useConversationsStore.setState((s) => ({
      summaries: { ...s.summaries, ...Object.fromEntries(rows.map((r) => [r.id, r])) },
      list: { ...s.list, ids: rows.map((r) => r.id), status: 'loaded', fetchedAt: Date.now() },
    }))
  );
}

/** A conversation's saved title, as History's first page would bring it. */
function nameConversation(id: string, title: string) {
  act(() =>
    useConversationsStore.setState((s) => ({
      summaries: { ...s.summaries, [id]: { id, title } as never },
    }))
  );
}

/* ── the item, with AI ───────────────────────────────────────────────── */

describe('an item in the rail, with AI', () => {
  it('wears the rail header, "‹ Ask … ✕", and has no Done', () => {
    renderShell();
    openRow();

    const back = within(dialog()).getByTestId('rail-back');
    expect(back).toHaveTextContent(/^Ask$/);
    expect(back).toHaveAccessibleName('Back to Ask');
    // ✕ names the binding that does the same thing, never a hard-coded key.
    expect(within(dialog()).getByTestId('item-dialog-close')).toHaveAttribute('title', 'Close (Ctrl+J)');
    expect(within(dialog()).queryByTestId('item-dialog-submit')).toBeNull();
    // Its box is pinned at the foot, says what it is about, and does not
    // take focus for mounting.
    const box = dialog().querySelector('[data-ask-composer] textarea');
    expect(box).not.toBeNull();
    expect(box).toHaveAttribute('placeholder', 'Ask about this item…');
    expect(askBox()).toHaveAttribute('placeholder', 'Ask anything…');
    expect(document.activeElement).not.toBe(box);
    // Ask stays mounted beneath it, hidden and out of the tab order.
    expect(askView()).not.toBeVisible();
    expect(askView()).toHaveAttribute('inert');
    // The column is the item's direct host, in the drag band's hole.
    expect(dialog().parentElement).toBe(column());
    expect(column()).toHaveClass('titlebar-hole', 'w-[420px]');
  });

  it('names the view beneath on its back control, by its live title', () => {
    push({ kind: 'history' });
    renderShell();
    openRow();
    expect(within(dialog()).getByTestId('rail-back')).toHaveTextContent(/^History$/);

    act(() => useUIStore.getState().closeDialog());
    push({ kind: 'conversation', id: 'c1' });
    nameConversation('c1', 'Trip plans');
    openRow();
    expect(within(dialog()).getByTestId('rail-back')).toHaveTextContent(/^Trip plans$/);

    // A rename shows at once.
    nameConversation('c1', 'Lisbon in May');
    expect(within(dialog()).getByTestId('rail-back')).toHaveTextContent(/^Lisbon in May$/);
  });

  it("names a conversation's item by its live title, and the view beneath once the item is gone", () => {
    push({ kind: 'history' });
    push({ kind: 'conversation', id: 'c2', returnTo: { itemId: 't1' } });
    renderShell();
    const back = () => within(askView() as HTMLElement).getByTestId('rail-back');
    expect(back()).toHaveTextContent(/^Book the dentist$/);

    act(() => usePlannerStore.setState({ items: [task({ title: 'Call the dentist' }), PLANTS] }));
    expect(back()).toHaveTextContent(/^Call the dentist$/);

    // Deleted: Back cannot reopen it, so the label never promises it.
    act(() => usePlannerStore.setState({ items: [PLANTS] }));
    expect(back()).toHaveTextContent(/^History$/);
  });

  it('closes the item AND the rail on ✕', () => {
    renderShell();
    openRow();
    fireEvent.click(within(dialog()).getByTestId('item-dialog-close'));

    expect(itemOpen()).toBe(false);
    expect(useSidebarStore.getState().askOpen).toBe(false);
    expect(useRailStore.getState().summoned).toBe(false);
    // The row the click selected lets go with it (the shell's one close).
    expect(useSelectionStore.getState().selectedIds.size).toBe(0);
    expect(column()).toHaveClass('w-0');
    expect(askView()).toBeNull();
  });

  it('goes back to Ask on Back, with a card and its ticks as they were', () => {
    push({ kind: 'conversation', id: 'c1' });
    act(() =>
      useProposalStore.setState({
        status: 'ready',
        error: null,
        proposal: REVIEW,
        lastRequest: { intent: 'ask', prompt: 'plan it', surface: 'conv:c1' },
      })
    );
    renderShell();
    fireEvent.click(screen.getAllByTestId('proposal-line')[1]);
    expect(screen.getAllByTestId('proposal-line')[1]).toHaveAttribute('data-dropped', 'true');

    // An item over the conversation: the card is out of sight, not gone.
    openRow();
    expect(askView()).not.toBeVisible();
    expect(useProposalStore.getState().status).toBe('ready');

    fireEvent.click(within(dialog()).getByTestId('rail-back'));
    expect(itemOpen()).toBe(false);
    expect(askView()).toBeVisible();
    expect(within(askView() as HTMLElement).getByTestId('proposal-card')).toBeInTheDocument();
    expect(screen.getAllByTestId('proposal-line')[1]).toHaveAttribute('data-dropped', 'true');
    expect(useRailStore.getState().stacks.desktop).toEqual([{ kind: 'conversation', id: 'c1' }]);
  });

  it('names Atlas on Atlas only when nothing is beneath the item, and Back closes only the item onto the map', () => {
    act(() => useViewStore.setState({ scope: 'atlas' }));
    try {
      push({ kind: 'conversation', id: 'c1' });
      nameConversation('c1', 'Trip plans');
      renderShell();

      // Ask open beneath: Back names the conversation and goes there, never "Atlas".
      openRow();
      let back = within(dialog()).getByTestId('rail-back');
      expect(back).toHaveTextContent(/Trip plans/);
      expect(back).not.toHaveTextContent(/^Atlas$/);
      fireEvent.click(back);
      expect(itemOpen()).toBe(false);
      expect(askView()).toBeVisible();
      expect(useRailStore.getState().stacks.desktop).toEqual([{ kind: 'conversation', id: 'c1' }]);

      // Ask closed: the map is beneath, so Back names Atlas and leaves nothing over it.
      act(() => useSidebarStore.setState({ askOpen: false }));
      act(() => useRailStore.setState({ summoned: false }));
      openRow();
      back = within(dialog()).getByTestId('rail-back');
      expect(back).toHaveTextContent(/^Atlas$/);
      expect(back).toHaveAccessibleName('Back to Atlas');
      fireEvent.click(back);
      expect(itemOpen()).toBe(false);
      expect(useRailStore.getState().summoned).toBe(false);
      expect(useSidebarStore.getState().askOpen).not.toBe(true);
      expect(column()).toHaveClass('w-0');
    } finally {
      act(() => useViewStore.setState({ scope: 'day' }));
    }
  });

  it('keeps the item open for an IME commit in its box, and sends on a real Enter', async () => {
    renderShell();
    openRow();
    const box = dialog().querySelector('[data-ask-composer] textarea') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'いつがいい' } });

    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(itemOpen()).toBe(true);
    expect(transport.inputs).toEqual([]);

    fireEvent.keyDown(box, { key: 'Enter' });
    await act(() => flush());
    expect(itemOpen()).toBe(true);
    expect(transport.inputs.map((i) => i.message)).toEqual(['いつがいい']);
  });

  it('keeps the same title field focused when the gate flips under it', () => {
    seed(NOTHING_CONNECTED);
    renderShell();
    openRow();
    const title = screen.getByDisplayValue('Book the dentist');
    title.focus();
    expect(within(dialog()).queryByTestId('rail-back')).toBeNull();
    expect(within(dialog()).getByTestId('item-dialog-close')).toBeInTheDocument();

    act(() => seed(CONNECTED_MODEL));
    expect(within(dialog()).getByTestId('rail-back')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Book the dentist')).toBe(title);
    expect(document.activeElement).toBe(title);

    act(() => seed(NOTHING_CONNECTED));
    expect(within(dialog()).queryByTestId('rail-back')).toBeNull();
    expect(within(dialog()).queryByTestId('item-dialog-submit')).toBeNull();
    expect(document.activeElement).toBe(title);
  });
});

/* ── Escape, click-away, overlay ─────────────────────────────────────── */

describe('giving the planner back', () => {
  it('blurs a box with text on Escape, and does nothing else', () => {
    push({ kind: 'history' });
    renderShell();
    const home = askView() as HTMLElement;
    const box = home.querySelector('[data-ask-composer] textarea') as HTMLTextAreaElement | null;
    // History has no box; Back first, to Ask home's.
    expect(box).toBeNull();
    act(() => useRailStore.getState().back('desktop'));

    const homeBox = (askView() as HTMLElement).querySelector(
      '[data-ask-composer] textarea'
    ) as HTMLTextAreaElement;
    homeBox.focus();
    fireEvent.change(homeBox, { target: { value: 'half a thought' } });
    fireEvent.keyDown(homeBox, { key: 'Escape' });
    expect(document.activeElement).not.toBe(homeBox);
    expect(homeBox.value).toBe('half a thought');
    expect(useSidebarStore.getState().askOpen).toBe(true);

    // The same in the item's box: the draft is kept and the item stays.
    openRow();
    const itemBox = dialog().querySelector('[data-ask-composer] textarea') as HTMLTextAreaElement;
    itemBox.focus();
    fireEvent.change(itemBox, { target: { value: 'move it to Friday?' } });
    fireEvent.keyDown(itemBox, { key: 'Escape' });
    expect(document.activeElement).not.toBe(itemBox);
    expect(itemOpen()).toBe(true);

    // A second Escape, from nowhere, is the item's: it closes, and Ask shows.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(itemOpen()).toBe(false);
    expect(askView()).toBeVisible();
  });

  it('goes back a view on Escape, and leaves a docked Ask home where it is', () => {
    push({ kind: 'history' });
    renderShell();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useRailStore.getState().stacks.desktop).toEqual([]);

    // Docked, home is a resting surface.
    act(() => useRailStore.getState().summon());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useRailStore.getState().summoned).toBe(true);
    expect(askView()).toBeVisible();
  });

  it('parks an overlay on click-away and on Escape, and never a docked Ask', () => {
    renderShell();
    act(() => useRailStore.getState().summon());
    clickAway();
    expect(useRailStore.getState().summoned).toBe(true);
    expect(askView()).toBeVisible();

    // Narrowing into overlay parks it, so the planner stays usable.
    setNarrow(true);
    expect(useRailStore.getState().summoned).toBe(false);
    expect(askView()).not.toBeVisible();
    expect(main()).not.toHaveAttribute('inert');

    act(() => useRailStore.getState().summon());
    expect(askView()).toBeVisible();
    expect(main()).toHaveAttribute('inert');
    clickAway();
    expect(useRailStore.getState().summoned).toBe(false);
    expect(main()).not.toHaveAttribute('inert');
    // Parked, not closed: the choice to keep Ask is the user's.
    expect(useSidebarStore.getState().askOpen).toBe(true);

    act(() => useRailStore.getState().summon());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useRailStore.getState().summoned).toBe(false);
    expect(main()).not.toHaveAttribute('inert');
  });

  it('makes <main> inert under an overlay only: never at boot, with Ask summoned, with an item', () => {
    viewport.narrow = true;
    renderShell();
    // Ask was left open, but a persisted choice never raises an overlay.
    expect(main()).not.toHaveAttribute('inert');
    expect(column()).toHaveClass('w-0');
    expect(askView()).not.toBeVisible();

    act(() => useRailStore.getState().summon());
    expect(main()).toHaveAttribute('inert');
    act(() => useRailStore.getState().park());
    expect(main()).not.toHaveAttribute('inert');

    openRow();
    expect(main()).toHaveAttribute('inert');
  });

  it('shows Ask on Back from an overlaid item; click-away on an item gives the planner back', () => {
    viewport.narrow = true;
    renderShell();
    openRow();
    fireEvent.click(within(dialog()).getByTestId('rail-back'));
    expect(itemOpen()).toBe(false);
    expect(askView()).toBeVisible();
    expect(main()).toHaveAttribute('inert');

    openRow();
    clickAway();
    expect(itemOpen()).toBe(false);
    expect(useRailStore.getState().summoned).toBe(false);
    expect(askView()).not.toBeVisible();
    expect(main()).not.toHaveAttribute('inert');
  });
});

/* ── Ctrl+J and focus ────────────────────────────────────────────────── */

describe('Ctrl+J', () => {
  it('lets a selected, opened row go and saves its typed title before it closes', () => {
    renderShell();
    openRow();
    fireEvent.change(screen.getByDisplayValue('Book the dentist'), {
      target: { value: 'Book the dentist for Friday' },
    });
    // Queued, not sent: the autosave waits for a pause.
    expect(updateTask).not.toHaveBeenCalled();

    expect(pressCtrlJ()).toBe(true);
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ title: 'Book the dentist for Friday' }));
    expect(useSelectionStore.getState().selectedIds.size).toBe(0);
    expect(itemOpen()).toBe(false);
    expect(useSidebarStore.getState().askOpen).toBe(false);
    expect(column()).toHaveClass('w-0');
  });

  it('focuses the box from hidden, and a row clicked after it does not focus the item’s box', async () => {
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    expect(pressCtrlJ()).toBe(true);
    await act(() => flush());
    const home = (askView() as HTMLElement).querySelector('[data-ask-composer] textarea');
    expect(document.activeElement).toBe(home);

    openRow();
    await act(() => flush());
    const itemBox = dialog().querySelector('[data-ask-composer] textarea');
    expect(itemBox).not.toBeNull();
    expect(document.activeElement).not.toBe(itemBox);
  });
});

/*
 * History has no box. Closing Ask keeps its stack, so a summon can bring
 * History back; a box request then had nothing to take it and waited for the
 * next composer to mount anywhere (an item's, a conversation's).
 */
describe('a focus summon onto History', () => {
  const search = () => (askView() as HTMLElement).querySelector('[data-testid="history-search"]') as HTMLInputElement;
  const historyRow = (id: string) =>
    (askView() as HTMLElement).querySelector<HTMLElement>(`[data-testid="history-row"][data-ask-focus="conv:${id}"]`) as HTMLElement;
  /** Ctrl+\ at the window (focus_item_panel). */
  function pressCtrlBackslash() {
    act(() => {
      (document.activeElement ?? window).dispatchEvent(
        new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true, cancelable: true })
      );
    });
    window.dispatchEvent(new KeyboardEvent('keyup', { key: '\\', bubbles: true }));
  }

  it("Ctrl+J focuses History's search, and leaves no request for a row clicked later", async () => {
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    push({ kind: 'history' });
    row('a').focus();
    expect(pressCtrlJ()).toBe(true);
    await timers();
    expect(document.activeElement).toBe(search());
    expect(useRailStore.getState().pendingFocus).toBeNull();

    openFromRow('b');
    await timers();
    expect(itemBox()).not.toBeNull();
    expect(document.activeElement).not.toBe(itemBox());
  });

  it("the Ask button does the same: focus in History's search, not lost to <body>", async () => {
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    push({ kind: 'history' });
    const opener = document.querySelector<HTMLButtonElement>('[data-ask-opener]') as HTMLButtonElement;
    act(() => opener.focus());
    fireEvent.click(opener);
    await timers();
    expect(document.activeElement).toBe(search());
    expect(useRailStore.getState().pendingFocus).toBeNull();
  });

  it("a general conversation's History row after it is not a request to type", async () => {
    useSidebarStore.setState({ askOpen: false });
    listConversations(summary({ id: 'c1', title: 'Trip' }));
    renderShell();
    push({ kind: 'history' });
    row('a').focus();
    pressCtrlJ();
    await timers();
    act(() => historyRow('c1').focus());
    fireEvent.click(historyRow('c1'));
    await timers();
    expect(useRailStore.getState().stacks.desktop.at(-1)).toMatchObject({ kind: 'conversation', id: 'c1' });
    expect(document.activeElement).not.toBe(askBox());
    expect((askView() as HTMLElement).contains(document.activeElement)).toBe(true);
  });

  it('Ctrl+\\ over a History already showing focuses its search', async () => {
    renderShell();
    push({ kind: 'history' });
    await timers();
    row('a').focus();
    pressCtrlBackslash();
    await timers();
    expect(document.activeElement).toBe(search());
    expect(useRailStore.getState().pendingFocus).toBeNull();
  });

  it('drops any other box request while History shows, so no later composer takes it', async () => {
    renderShell();
    push({ kind: 'history' });
    await timers();
    // A request naming its box is not this one's to drop.
    act(() => useRailStore.getState().focusComposer({ kind: 'conversation', id: 'c1' }));
    await timers();
    expect(useRailStore.getState().pendingFocus).toEqual({ target: 'composer', binding: { kind: 'conversation', id: 'c1' } });

    act(() => useRailStore.getState().focusComposer());
    await timers();
    expect(useRailStore.getState().pendingFocus).toBeNull();
    openFromRow('b');
    await timers();
    expect(document.activeElement).not.toBe(itemBox());
  });
});

/* ── the box's height ────────────────────────────────────────────────── */

describe('the box, measured once it can be', () => {
  // jsdom lays nothing out, so a textarea measures as a browser would: 0
  // under a `hidden` ancestor (display:none), 48 once it shows.
  beforeAll(() => {
    Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
      configurable: true,
      get(this: HTMLTextAreaElement) {
        return this.closest('[hidden]') ? 0 : 48;
      },
    });
  });
  afterAll(() => {
    delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight;
  });

  it('keeps no 0px height while Ask is mounted hidden at boot, and measures when summoned', () => {
    viewport.narrow = true;
    renderShell();
    expect(askView()).not.toBeVisible();
    expect(askBox().style.height).not.toBe('0px');

    act(() => useRailStore.getState().summon());
    expect(askBox().style.height).toBe('48px');
  });

  it('measures Ask home mounted under an item once Back shows it', () => {
    openRow();
    renderShell();
    expect(askBox().style.height).not.toBe('0px');
    fireEvent.click(within(dialog()).getByTestId('rail-back'));
    expect(askView()).toBeVisible();
    expect(askBox().style.height).toBe('48px');
  });

  it('measures Ask home remounted under the item a "?" goes back to', () => {
    push({ kind: 'conversation', id: 'c1', returnTo: { itemId: 't1' } });
    renderShell();
    // Back pops to home and reopens the item in one go: home mounts hidden.
    fireEvent.click(within(askView() as HTMLElement).getByTestId('rail-back'));
    expect(itemOpen()).toBe(true);
    expect(askBox().style.height).not.toBe('0px');
    fireEvent.click(within(dialog()).getByTestId('rail-back'));
    expect(askBox().style.height).toBe('48px');
  });

  it('writes no height for a field with no box, whoever mounts it', () => {
    render(
      <div hidden>
        <ChatComposer variant="panel" binding={{ kind: 'home' }} />
      </div>
    );
    expect((document.querySelector('textarea') as HTMLTextAreaElement).style.height).toBe('');
  });
});

/* ── focus after a send ──────────────────────────────────────────────── */

describe('focus after a send', () => {
  const conversationBox = () =>
    (askView() as HTMLElement).querySelector('[data-ask-conversation] [data-ask-composer] textarea') as HTMLTextAreaElement;

  it('moves to the pushed conversation’s box from Ask home, and stays through the reply', async () => {
    const turn = hangs('Su');
    transport.next = turn.run;
    renderShell();
    askBox().focus();
    fireEvent.change(askBox(), { target: { value: 'what is next' } });
    fireEvent.keyDown(askBox(), { key: 'Enter' });
    await timers();

    expect(useRailStore.getState().stacks.desktop.at(-1)?.kind).toBe('conversation');
    const box = conversationBox();
    expect(document.activeElement).toBe(box);
    // Busy, and still a field: read-only, never disabled, so focus holds.
    expect(box).toHaveAttribute('readonly');
    expect(box).toHaveAttribute('aria-busy', 'true');
    expect(box).not.toBeDisabled();

    act(() => turn.release('re.'));
    await timers();
    expect(document.activeElement).toBe(box);
    expect(box).not.toHaveAttribute('readonly');
  });

  it('moves to the box of the conversation a chip starts', async () => {
    transport.next = hangs('Su').run;
    renderShell();
    const chip = within(screen.getByTestId('chat-openers')).getAllByRole('button')[0];
    chip.focus();
    fireEvent.click(chip);
    await timers();
    expect(document.activeElement).toBe(conversationBox());
  });

  it('moves to the box of the conversation a "?" starts, from a closed rail', async () => {
    transport.next = hangs('Su').run;
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    row('a').focus();
    act(() => askFromCommandBar('what now', false));
    await timers();
    expect(document.activeElement).toBe(conversationBox());
  });

  it("stays in the item's box, with the item open, while it answers", async () => {
    transport.next = hangs('Su').run;
    renderShell();
    openRow();
    const box = itemBox();
    box.focus();
    fireEvent.change(box, { target: { value: 'move it to Friday?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await timers();
    expect(itemOpen()).toBe(true);
    expect(itemBox()).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(box).toHaveAttribute('readonly');
    expect(box).not.toBeDisabled();
  });
});

/* ── focus across a close ────────────────────────────────────────────── */

describe('focus across a close', () => {
  const heading = () => (askView() as HTMLElement).querySelector('[data-ask-heading]');

  it("leaves Ctrl+J's close to the item's own return, over an older summon", async () => {
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    row('a').focus();
    pressCtrlJHere();
    await timers();
    expect(document.activeElement).toBe(askBox());

    openFromRow('b');
    // Into the title from nowhere: nothing new is noted on the way in.
    (document.activeElement as HTMLElement).blur();
    screen.getByDisplayValue('Book the dentist').focus();
    pressCtrlJHere();
    await timers();
    expect(itemOpen()).toBe(false);
    expect(document.activeElement).toBe(row('b'));
  });

  it("does the same for the item's ✕", async () => {
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    row('a').focus();
    pressCtrlJHere();
    await timers();

    openFromRow('b');
    (document.activeElement as HTMLElement).blur();
    const close = within(dialog()).getByTestId('item-dialog-close');
    close.focus();
    fireEvent.click(close);
    await timers();
    expect(document.activeElement).toBe(row('b'));
  });

  it('hands focus back to the row an overlay was summoned from when Escape parks it', async () => {
    viewport.narrow = true;
    renderShell();
    row('a').focus();
    pressCtrlJHere();
    await timers();
    expect(document.activeElement).toBe(askBox());

    pressEscapeHere();
    await timers();
    expect(useRailStore.getState().summoned).toBe(false);
    expect(document.activeElement).toBe(row('a'));
  });

  it('hands focus back to where it came from into an Ask open since boot', async () => {
    renderShell();
    row('a').focus();
    askBox().focus();
    pressCtrlJHere();
    await timers();
    expect(useSidebarStore.getState().askOpen).toBe(false);
    expect(document.activeElement).toBe(row('a'));
  });

  it('gives the item the focus when Back reopens it, by click or by Escape', async () => {
    push({ kind: 'conversation', id: 'c1', returnTo: { itemId: 't1' } });
    renderShell();
    const back = within(askView() as HTMLElement).getByTestId('rail-back');
    back.focus();
    fireEvent.click(back);
    await timers();
    expect(itemOpen()).toBe(true);
    expect(document.activeElement).toBe(dialog());

    act(() => useUIStore.getState().closeDialog());
    push({ kind: 'conversation', id: 'c1', returnTo: { itemId: 't1' } });
    (heading() as HTMLElement).focus();
    pressEscapeHere();
    await timers();
    expect(itemOpen()).toBe(true);
    expect(document.activeElement).toBe(dialog());
  });

  it.each([
    ['Ask kept open', true],
    ['Ask closed, so it mounts on Back', false],
  ])('focuses the Ask heading on Back from an overlaid item (%s)', async (_label, askOpen) => {
    useSidebarStore.setState({ askOpen });
    viewport.narrow = true;
    renderShell();
    openFromRow('a');
    const back = within(dialog()).getByTestId('rail-back');
    back.focus();
    fireEvent.click(back);
    await timers();
    // The row it was opened from is under the inert canvas: no return there.
    expect(main()).toHaveAttribute('inert');
    expect(document.activeElement).toBe(heading());
  });

  it('acts on a request for the item panel’s focus once, not on every open after it', async () => {
    renderShell();
    openFromRow('a');
    act(() => {
      (document.activeElement ?? window).dispatchEvent(
        new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(document.activeElement).toBe(dialog());

    act(() => useUIStore.getState().closeDialog());
    await timers();
    // A later row click opens the item and leaves focus on the row.
    openFromRow('b');
    await timers();
    expect(document.activeElement).toBe(row('b'));
  });

  it('leaves the docked return to the row on Back from an item', async () => {
    renderShell();
    openFromRow('a');
    fireEvent.click(within(dialog()).getByTestId('rail-back'));
    await timers();
    expect(document.activeElement).toBe(row('a'));
  });

  it('forgets where focus came from once the column hides by another path', async () => {
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    // An item opened from row A, focus taken into it from there: noted.
    openFromRow('a');
    screen.getByDisplayValue('Book the dentist').focus();
    // Closed by Escape, not by a close that takes the record.
    pressEscapeHere();
    expect(itemOpen()).toBe(false);
    await timers();

    // Another item, entered from nowhere; its Back shows Ask (a summon from
    // inside the column keeps what its entry noted, which is nothing now).
    openFromRow('b', PLANTS);
    (document.activeElement as HTMLElement).blur();
    const back = within(dialog()).getByTestId('rail-back');
    back.focus();
    fireEvent.click(back);
    await timers();
    (document.activeElement as HTMLElement).blur();
    askBox().focus();
    pressCtrlJHere();
    await timers();
    expect(useSidebarStore.getState().askOpen).toBe(false);
    expect(document.activeElement).not.toBe(row('a'));
  });

  it('moves nothing when Ask shows at boot', async () => {
    renderShell();
    await timers();
    expect(document.activeElement).toBe(document.body);
  });
});

/* ── the pinned conversation ─────────────────────────────────────────── */

describe("the item's pinned conversation", () => {
  const msg = (id: string, i: number) => ({
    id: `${id}-${i}`,
    role: i % 2 ? ('assistant' as const) : ('user' as const),
    content: `${id} ${i}`,
    status: 'done' as never,
    errorCode: null,
    replyTo: null,
    answerer: null,
    model: null,
    createdAt: 0,
    pos: i,
    sync: 'saved' as const,
  });
  const loaded = (id: string, itemId: string, n: number) => ({
    id,
    itemId,
    draftTitle: null,
    saved: true,
    load: 'loaded' as const,
    hasEarlier: false,
    streaming: false,
    typing: false,
    fetchedAt: Date.now(),
    messages: Array.from({ length: n }, (_, i) => msg(id, i)),
  });

  it('lands a retargeted panel at the new item’s top, not at the end of its conversation', () => {
    act(() =>
      useConversationsStore.setState((s) => ({
        threads: { ...s.threads, ca: loaded('ca', 't1', 2), cb: loaded('cb', 't2', 6) } as never,
        itemIndex: { ...s.itemIndex, t1: 'ca', t2: 'cb' },
      }))
    );
    const writes: number[] = [];
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    Object.defineProperty(proto, 'scrollHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-rail-body') ? 999 : 0;
      },
    });
    Object.defineProperty(proto, 'scrollTop', {
      configurable: true,
      get: () => 0,
      set(this: HTMLElement, v: number) {
        if (this.hasAttribute('data-rail-body')) writes.push(v);
      },
    });
    try {
      renderShell();
      openRow();
      expect(within(dialog()).getByTestId('item-conversation')).toBeInTheDocument();
      openRow(PLANTS);
      expect(within(dialog()).getAllByText(/^cb \d$/)).toHaveLength(6);
      expect(writes).toEqual([]);
    } finally {
      delete proto.scrollHeight;
      delete proto.scrollTop;
    }
  });

  describe('folding the details into a rail while the chat has the panel', () => {
    const DATED = task({ project: 'Health', startDate: '2026-10-14', isScheduled: true } as Partial<TaskItem>);
    const steps = [
      task({ id: 's1', title: 'Find the number', parentItemId: 't1', status: 'completed', order: 2 }),
      task({ id: 's2', title: 'Call them', parentItemId: 't1', order: 3 }),
    ];
    const details = () => within(dialog()).getByTestId('item-details');
    const railRegion = () => within(dialog()).getByTestId('item-rail-region');
    const inertInside = (el: HTMLElement) => (el.firstElementChild as HTMLElement).hasAttribute('inert');

    beforeEach(() => {
      usePlannerStore.setState({ items: [DATED, PLANTS, ...steps] } as never);
    });

    it('opens with the details out, the type and Reschedule in the header, and no folded line', () => {
      renderShell();
      openRow(DATED);
      expect(details()).toHaveAttribute('data-open', 'true');
      expect(within(dialog()).queryByTestId('item-rail-region')).toBeNull();
      expect(inertInside(details())).toBe(false);
      const header = dialog().querySelector('[data-rail-header]') as HTMLElement;
      expect(within(header).getByTestId('item-dialog-type-switch')).toBeInTheDocument();
      expect(within(header).getByTestId('item-dialog-reschedule')).toBeInTheDocument();
    });

    it('folds when the box takes focus, keeping the conversation and naming the item in the rail', () => {
      act(() =>
        useConversationsStore.setState((s) => ({
          threads: { ...s.threads, ca: loaded('ca', 't1', 2) } as never,
          itemIndex: { ...s.itemIndex, t1: 'ca' },
        }))
      );
      renderShell();
      openRow(DATED);
      act(() => itemBox().focus());
      expect(details()).toHaveAttribute('data-open', 'false');
      expect(inertInside(details())).toBe(true);
      // The fold clips, never fades: the details hold lime, and lime is never dimmed through a parent.
      expect(details().className).not.toMatch(/opacity/);
      expect(railRegion().className).not.toMatch(/opacity/);
      // One row (D1): the tick and title take the header; the type and
      // Reschedule step aside, and the facts ride the title's tooltip.
      const header = dialog().querySelector('[data-rail-header]') as HTMLElement;
      expect(railRegion().closest('[data-rail-header]')).toBe(header);
      const rail = within(dialog()).getByTestId('item-rail');
      expect(rail.querySelector('[data-rail-title]')).toHaveTextContent('Book the dentist');
      expect(rail.querySelector('[data-rail-chip]')).toBeNull();
      expect(rail).toHaveAttribute('title', 'Health · Wed, Oct 14 · Anytime · 30 min · 1/2');
      // They lift away inside the row and go inert; they never fade (lime).
      expect(within(header).getByTestId('item-dialog-type-switch').closest('[inert]')).not.toBeNull();
      expect(within(header).getByTestId('item-dialog-reschedule').closest('[inert]')).not.toBeNull();
      expect(railRegion().closest('[inert]')).toBeNull();
      expect(header.querySelector('[data-rail-lift]')?.className).not.toMatch(/opacity/);
      expect(within(header).getByTestId('item-dialog-more')).toBeInTheDocument();
      expect(within(dialog()).getByTestId('rail-back')).toHaveTextContent(/^Ask$/);
      // The chat is outside the fold, so it is still there to read.
      const chat = within(dialog()).getByTestId('item-conversation');
      expect(chat.closest('[data-testid="item-details"]')).toBeNull();
    });

    it('opens the details again on a tap on the rail, and opens the next item unfolded', () => {
      renderShell();
      openRow(DATED);
      act(() => itemBox().focus());
      act(() => within(dialog()).getByTestId('item-rail').focus());
      fireEvent.click(within(dialog()).getByTestId('item-rail'));
      expect(details()).toHaveAttribute('data-open', 'true');
      act(() => itemBox().focus());
      expect(details()).toHaveAttribute('data-open', 'false');
      openRow(PLANTS);
      expect(details()).toHaveAttribute('data-open', 'true');
    });

    it('keeps ⋯ and Open as page in the header, which names no item', () => {
      renderShell();
      openRow(DATED);
      expect(within(dialog()).queryByTestId('item-rail-title')).toBeNull();
      expect(dialog().querySelector('[data-rail-header]')).not.toHaveTextContent('Book the dentist');
      const header = dialog().querySelector('[data-rail-header]') as HTMLElement;
      expect(within(header).getByTestId('item-dialog-more')).toBeInTheDocument();
      expect(within(header).getByTestId('item-dialog-open-page')).toBeInTheDocument();
      expect(within(dialog()).getAllByTestId('item-dialog-more')).toHaveLength(1);
    });

    it('draws the right-click menu’s AI ▸ and Copy ▸ in ⋯, above Delete', () => {
      renderShell();
      openRow(DATED);
      fireEvent.pointerDown(within(dialog()).getByTestId('item-dialog-more'), {
        button: 0,
        ctrlKey: false,
        pointerType: 'mouse',
      });
      const ask = screen.getByTestId('item-menu-ask');
      const copy = screen.getByTestId('item-menu-copy');
      const del = screen.getByTestId('item-dialog-delete');
      expect(ask.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(copy.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('offers the right-click menu’s carry, Reschedule ▸ and Move to Braindump under Reschedule', () => {
      renderShell();
      openRow(DATED);
      fireEvent.pointerDown(within(dialog()).getByTestId('item-dialog-reschedule'), {
        button: 0,
        ctrlKey: false,
        pointerType: 'mouse',
      });
      const carry = screen.getByTestId('item-dialog-tomorrow');
      const pick = screen.getByTestId('item-dialog-pick-day');
      const bd = screen.getByTestId('item-dialog-unschedule');
      expect(pick).toHaveTextContent('Reschedule');
      expect(carry.compareDocumentPosition(pick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(pick.compareDocumentPosition(bd) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('lets a braindump item be scheduled from the Reschedule button', () => {
      renderShell();
      openRow(PLANTS);
      fireEvent.pointerDown(within(dialog()).getByTestId('item-dialog-reschedule'), {
        button: 0,
        ctrlKey: false,
        pointerType: 'mouse',
      });
      expect(screen.getByTestId('item-dialog-pick-day')).toHaveTextContent('Schedule');
      expect(screen.queryByTestId('item-dialog-tomorrow')).toBeNull();
      expect(screen.queryByTestId('item-dialog-unschedule')).toBeNull();
    });

    it('folds for a send about this item from anywhere, and not for another item’s', () => {
      renderShell();
      openRow(DATED);
      act(() => useConversationsStore.setState((s) => ({ sending: { ...s.sending, 'item:t2': true } })));
      expect(details()).toHaveAttribute('data-open', 'true');
      act(() => useConversationsStore.setState((s) => ({ sending: { ...s.sending, 'item:t1': true } })));
      expect(details()).toHaveAttribute('data-open', 'false');
    });

    it('ticks the item beside its title, or beside the folded strip, and unticks it again', () => {
      renderShell();
      openRow(DATED);
      // Unfolded: one check, beside the title, in the details.
      const beside = within(dialog()).getAllByTestId('item-rail-check');
      expect(beside).toHaveLength(1);
      expect(beside[0].closest('[data-testid="item-details"]')).not.toBeNull();
      expect(beside[0].closest('[data-rail-header]')).toBeNull();
      act(() => itemBox().focus());
      const checks = within(dialog()).getAllByTestId('item-rail-check');
      expect(checks).toHaveLength(1);
      const check = checks[0];
      // Folded: beside the strip, never inside its button (a button in a button).
      expect(check.closest('[data-testid="item-rail-region"]')).not.toBeNull();
      expect(check.closest('[data-testid="item-rail"]')).toBeNull();
      expect(check.closest('[data-testid="item-details"]')).toBeNull();
      expect(check).toHaveAttribute('data-checked', 'false');
      expect(check).toHaveAccessibleName('Mark done');
      fireEvent.click(check);
      expect(usePlannerStore.getState().items.find((i) => i.id === 't1')?.status).toBe('completed');
      // A tick is not a tap on the title: the details stay folded.
      expect(details()).toHaveAttribute('data-open', 'false');
      const ticked = within(dialog()).getByTestId('item-rail-check');
      expect(ticked).toHaveAttribute('data-checked', 'true');
      expect(ticked).toHaveAccessibleName('Mark not done');
      fireEvent.click(ticked);
      expect(usePlannerStore.getState().items.find((i) => i.id === 't1')?.status).toBe('pending');
    });

    it('ticks a habit on the planner day it was opened from, and says which day', () => {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const at = (n: number) => toDateStr(addDays(new Date(), n), tz);
      const habit = {
        type: 'habit',
        id: 'h1',
        title: 'Practice Spanish',
        status: 'pending',
        repeatFrequency: 'daily',
        completedDates: [at(0)],
        skippedDates: [],
        dailyCounts: {},
        streak: 1,
        timeBucket: 'morning',
      };
      const toggleHabitStatus = vi.fn();
      usePlannerStore.setState({ items: [habit], userTimezone: tz, toggleHabitStatus } as never);
      renderShell();
      act(() => void openEditFor(habit as never, 'habit', at(-1)));
      const box = within(dialog()).getByTestId('item-rail-check');
      // Done today, not the day it was opened from.
      expect(box).toHaveAttribute('data-checked', 'false');
      expect(box).toHaveAccessibleName(/^Done, for /);
      expect(within(dialog()).getByTestId('item-tick-day')).toHaveTextContent(/^For /);
      fireEvent.click(box);
      expect(toggleHabitStatus).toHaveBeenCalledTimes(1);
      const date = toggleHabitStatus.mock.calls[0].find((a: unknown) => a instanceof Date) as Date;
      expect(toDateStr(date, tz)).toBe(at(-1));

      // From today it is today's box, with no day named.
      act(() => void openEditFor(habit as never, 'habit', at(0)));
      expect(within(dialog()).getByTestId('item-rail-check')).toHaveAttribute('data-checked', 'true');
      expect(within(dialog()).queryByTestId('item-tick-day')).toBeNull();
    });

    it('offers no check where the verb is not offered: a cancelled item', () => {
      usePlannerStore.setState({
        items: [{ ...DATED, status: 'cancelled' }, PLANTS, ...steps],
      } as never);
      renderShell();
      openRow(DATED);
      act(() => itemBox().focus());
      expect(details()).toHaveAttribute('data-open', 'false');
      expect(within(dialog()).queryByTestId('item-rail-check')).toBeNull();
    });

    it('has no rail with no AI: the details never fold', () => {
      seed(AI_HIDDEN);
      renderShell();
      openRow(DATED);
      expect(within(dialog()).queryByTestId('item-rail-region')).toBeNull();
      expect(details()).toHaveAttribute('data-open', 'true');
    });
  });
});

/* ── the column ──────────────────────────────────────────────────────── */

describe('the column', () => {
  it('re-renders on a push without re-rendering the sidebar', () => {
    renderShell();
    const before = counters.sidebar;
    push({ kind: 'history' });
    expect(within(askView() as HTMLElement).getByRole('heading', { name: 'History' })).toBeInTheDocument();
    push({ kind: 'conversation', id: 'c1' });
    act(() => useRailStore.getState().back('desktop'));
    expect(counters.sidebar).toBe(before);
  });

  it('holds back 432px while docked, for an item and for Ask alike, and nothing otherwise', () => {
    renderShell();
    const reserve = () => useRailStore.getState().reservePx;
    expect(reserve()).toBe(RAIL_RESERVE_PX);
    expect(RAIL_RESERVE_PX).toBe(432);

    act(() => useRailStore.getState().closeRail());
    expect(reserve()).toBe(0);
    openRow();
    expect(reserve()).toBe(432);

    // Overlaid it holds nothing back, and covers the canvas instead (the
    // bulk bar stands down for that).
    const covers = () => useRailStore.getState().covers;
    expect(covers()).toBe(false);
    setNarrow(true);
    expect(reserve()).toBe(0);
    expect(covers()).toBe(true);
    setNarrow(false);
    expect(reserve()).toBe(432);
    expect(covers()).toBe(false);

    setNarrow(true);
    cleanup();
    expect(reserve()).toBe(0);
    expect(covers()).toBe(false);
  });

  it('re-renders neither the braindump nor the day for a docked Ctrl+J, either way', () => {
    // DesktopShell's one rail read is the overlay (useRailCovers), constant
    // false while the column docks: the column re-renders alone. The left
    // column and the canvas here are plain counters, so any shell render
    // shows on them.
    renderShell();
    const before = { ...counters };
    expect(pressCtrlJ()).toBe(true);
    fireEvent.transitionEnd(column(), { propertyName: 'width' });
    expect(askView()).toBeNull();
    expect(pressCtrlJ()).toBe(true);
    expect(askView()).toBeVisible();
    expect(counters).toEqual(before);

    // An overlay is the shell's business (<main> goes inert), and only then.
    setNarrow(true);
    act(() => useRailStore.getState().summon());
    expect(main()).toHaveAttribute('inert');
    expect(counters.view).toBeGreaterThan(before.view);
  });

  it('lays out a braindump, a header capsule and a day that a shell render alone does not re-render', async () => {
    const memo = Symbol.for('react.memo');
    const real = {
      sidebar: await vi.importActual<typeof import('@/components/sidebar/sidebar')>('@/components/sidebar/sidebar'),
      capsule: await vi.importActual<typeof import('@/components/canvas/header-capsule')>(
        '@/components/canvas/header-capsule'
      ),
      router: await vi.importActual<typeof import('@/components/views/view-router')>('@/components/views/view-router'),
    };
    expect((real.sidebar.Sidebar as unknown as { $$typeof: symbol }).$$typeof).toBe(memo);
    expect((real.capsule.HeaderCapsule as unknown as { $$typeof: symbol }).$$typeof).toBe(memo);
    expect((real.router.ViewRouter as unknown as { $$typeof: symbol }).$$typeof).toBe(memo);
  });

  it('centres the bulk bar on the space left of a docked rail, as wide as that space allows', () => {
    // Never the canvas's width: beside the rail at 1280 the day can be ~380px,
    // and the full row of actions is ~590.
    render(
      <>
        <DesktopShell />
        <BulkActionBar />
      </>
    );
    act(() => useSelectionStore.getState().replace(['t1', 't2']));
    let bar = screen.getByTestId('bulk-action-bar');
    // Ask docked: centred on (100vw - 432px) / 2, capped 16px a side inside it.
    expect(bar.style.left).toBe('calc(50% - 216px)');
    expect(bar.style.maxWidth).toBe('calc(100vw - 464px)');

    // No AI: nothing docked, the window's centre. Then an item docks: the
    // same column, so the same place.
    act(() => seed(NOTHING_CONNECTED));
    expect(bar.style.left).toBe('');
    expect(bar.style.maxWidth).toBe('');
    openRow();
    act(() => useSelectionStore.getState().replace(['t1', 't2']));
    expect(itemOpen()).toBe(true);
    bar = screen.getByTestId('bulk-action-bar');
    expect(bar.style.left).toBe('calc(50% - 216px)');
    expect(bar.style.maxWidth).toBe('calc(100vw - 464px)');

    // An overlaid item covers the canvas: the bar stands down (the next test
    // has why). Once it closes, nothing is held back and the bar is the
    // window's, as it always was (the class list's left-1/2 and phone cap).
    setNarrow(true);
    expect(screen.queryByTestId('bulk-action-bar')).toBeNull();
    act(() => useUIStore.getState().closeDialog());
    bar = screen.getByTestId('bulk-action-bar');
    expect(bar.style.left).toBe('');
    expect(bar.style.maxWidth).toBe('');
    expect(bar).toHaveClass('left-1/2', 'max-w-[calc(100vw-32px)]');
  });

  it('takes the bulk bar away under an overlaid Ask, and gives it back, selection kept, when Ask parks', () => {
    // Below 1180px, centred on the window, the bar sat on the overlay's
    // card, over Ask's box, with live actions for rows under an inert canvas.
    setNarrow(true);
    render(
      <>
        <DesktopShell />
        <BulkActionBar />
        <ShortcutHarness />
      </>
    );
    act(() => useSelectionStore.getState().replace(['t1', 't2']));
    expect(screen.getByTestId('bulk-action-bar')).toBeInTheDocument();

    expect(pressCtrlJ()).toBe(true);
    expect(askView()).toBeVisible();
    expect(main()).toHaveAttribute('inert');
    expect(useRailStore.getState().covers).toBe(true);
    expect(screen.queryByTestId('bulk-action-bar')).toBeNull();

    // Escape gives the planner back and is the overlay's alone: the selection
    // the bar stood down for is still there, so the bar comes back with it.
    pressEscapeHere();
    expect(askView()).not.toBeVisible();
    expect(main()).not.toHaveAttribute('inert');
    expect(useRailStore.getState().covers).toBe(false);
    expect(useSelectionStore.getState().selectedIds.size).toBe(2);
    expect(screen.getByTestId('bulk-action-bar')).toBeInTheDocument();

    // Docked, the column covers nothing, so the bar stays (beside it).
    setNarrow(false);
    expect(pressCtrlJ()).toBe(true);
    expect(useRailStore.getState().covers).toBe(false);
    expect(screen.getByTestId('bulk-action-bar')).toBeInTheDocument();
  });

  it('lands at full width when the gate answers at boot, and slides on every reveal after', async () => {
    // The launch: Ask was left open, and the gate has not answered yet.
    seed(undefined);
    renderShell();
    expect(column()).toHaveClass('w-0');

    act(() => seed(CONNECTED_MODEL));
    expect(column()).toHaveClass('w-[420px]', 'transition-none');
    expect(column()).toHaveAttribute('data-instant');

    // One frame later the width transition is back, for good (Classic's
    // plate eases its -ml-3 gutter with it).
    await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(column()).not.toHaveAttribute('data-instant');
    expect(column()).toHaveClass('transition-[width,margin-left]');

    act(() => useRailStore.getState().closeRail());
    act(() => useRailStore.getState().summon());
    expect(column()).toHaveClass('w-[420px]', 'transition-[width,margin-left]');
    expect(column()).not.toHaveAttribute('data-instant');
  });

  it('keeps Ask painted while the column eases shut, and lets it go when the ease ends', () => {
    renderShell();
    const view = askView() as HTMLElement;
    expect(pressCtrlJ()).toBe(true);
    // The same ease both ways: the column narrows over its transition while
    // Ask stays on it, out of reach.
    expect(column()).toHaveClass('w-0', 'transition-[width,margin-left]', 'motion-reduce:transition-none');
    expect(askView()).toBe(view);
    expect(view).toBeVisible();
    expect(view).toHaveAttribute('inert');
    // Nothing but the column's own width ending lets it go…
    fireEvent.transitionEnd(view, { propertyName: 'width' });
    fireEvent.transitionEnd(column(), { propertyName: 'opacity' });
    expect(askView()).toBe(view);
    // …and that does.
    fireEvent.transitionEnd(column(), { propertyName: 'width' });
    expect(askView()).toBeNull();
    expect(useRailStore.getState().reservePx).toBe(0);

    // Opening again slides it back in on the same ease.
    expect(pressCtrlJ()).toBe(true);
    expect(column()).toHaveClass('w-[420px]', 'transition-[width,margin-left]');
    expect(askView()).toBeVisible();
    expect(askView()).not.toHaveAttribute('inert');
  });

  it('lets a leaving Ask go on its own when the ease never reports its end', async () => {
    renderShell();
    expect(pressCtrlJ()).toBe(true);
    expect(askView()).not.toBeNull();
    await act(() => new Promise((r) => setTimeout(r, 450)));
    expect(askView()).toBeNull();
  });

  it('closes Ask at once under reduced motion, where there is no ease to wait for', () => {
    document.documentElement.setAttribute('data-reduce-motion', '');
    try {
      renderShell();
      expect(pressCtrlJ()).toBe(true);
      expect(column()).toHaveClass('w-0');
      expect(askView()).toBeNull();
    } finally {
      document.documentElement.removeAttribute('data-reduce-motion');
    }
  });

  it('closes an overlaid Ask at once: its card goes with it', () => {
    setNarrow(true);
    renderShell();
    act(() => useRailStore.getState().summon());
    expect(askView()).toBeVisible();
    act(() => useRailStore.getState().closeRail());
    expect(askView()).toBeNull();
  });

  it('says when its reserve came with the instant boot reveal, so the braindump yields without a slide', async () => {
    seed(undefined);
    renderShell();
    expect(useRailStore.getState().reservePx).toBe(0);
    act(() => seed(CONNECTED_MODEL));
    expect(useRailStore.getState()).toMatchObject({ reservePx: 432, reserveInstant: true });
    await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))));

    act(() => useRailStore.getState().closeRail());
    expect(useRailStore.getState()).toMatchObject({ reservePx: 0, reserveInstant: false });
    act(() => useRailStore.getState().summon());
    expect(useRailStore.getState()).toMatchObject({ reservePx: 432, reserveInstant: false });
  });

  it('slides in for a summon, even the first', () => {
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    act(() => useRailStore.getState().summon());
    expect(column()).toHaveClass('w-[420px]', 'transition-[width,margin-left]');
    expect(column()).not.toHaveAttribute('data-instant');
  });

  it('keeps its dress on while Ask leaves, in every layout, and takes it off when the ease ends', () => {
    // Ask stays painted through the close (above); what it is painted ON must
    // stay too, or it sat bare on the desk (Notebook), the grey chrome (the
    // sheet) or the backdrop for the 300ms ease.
    for (const layout of LAYOUTS) {
      useLookStore.setState({ layout: layout.value });
      useSidebarStore.setState({ askOpen: true });
      const view = render(
        <>
          <DesktopShell />
          <ShortcutHarness />
        </>
      );
      const where = layout.value;
      const flat = layout.slots.canvas === 'flat' || layout.slots.canvas === 'sheet';
      const spread = layout.slots.canvas === 'spread';
      const dress = flat
        ? ['box-content', 'border-l', 'bg-canvas']
        : spread
          ? ['ml-12', 'rounded-[6px]', 'bg-[var(--nb-page)]', 'shadow-[var(--nb-sheet-shadow)]']
          : [];
      expect(column(), where).toHaveAttribute('data-rail-docked');
      for (const c of dress) expect(column(), `${where} ${c}`).toHaveClass(c);

      expect(pressCtrlJ()).toBe(true);
      // Leaving: the width has started its ease to 0; the dress has not gone.
      expect(column(), where).toHaveClass('w-0');
      expect(askView(), where).toBeVisible();
      expect(column(), where).toHaveAttribute('data-rail-docked');
      for (const c of dress) expect(column(), `${where} leaving ${c}`).toHaveClass(c);

      fireEvent.transitionEnd(column(), { propertyName: 'width' });
      expect(askView(), where).toBeNull();
      expect(column(), where).not.toHaveAttribute('data-rail-docked');
      for (const c of dress) expect(column(), `${where} closed ${c}`).not.toHaveClass(c);
      view.unmount();
    }
  });

  it('takes its dress off on the fallback when the ease never reports its end', async () => {
    useLookStore.setState({ layout: 'notebook' });
    renderShell();
    expect(pressCtrlJ()).toBe(true);
    expect(column()).toHaveClass('bg-[var(--nb-page)]');
    await act(() => new Promise((r) => setTimeout(r, 450)));
    expect(column()).not.toHaveClass('bg-[var(--nb-page)]');
    expect(column()).not.toHaveAttribute('data-rail-docked');
  });

  it("holds Notebook's page-tab room off the docked column's own mark, never an overlay's", () => {
    useLookStore.setState({ layout: 'notebook' });
    renderShell();
    const root = document.querySelector('[data-click-away-scope]') as HTMLElement;
    // pr-14 holds the page tabs; a column marked docked takes it to pr-5 (CSS
    // :has, so opening and closing re-render nothing out here).
    expect(root).toHaveClass('pr-14', 'has-[[data-rail-docked]]:pr-5');
    expect(column()).toHaveAttribute('data-rail-docked');
    act(() => useRailStore.getState().closeRail());
    fireEvent.transitionEnd(column(), { propertyName: 'width' });
    expect(column()).not.toHaveAttribute('data-rail-docked');
    // An overlay takes no width, so the book keeps its room.
    setNarrow(true);
    act(() => useRailStore.getState().summon());
    expect(askView()).toBeVisible();
    expect(column()).not.toHaveAttribute('data-rail-docked');
  });

  it("eases the plate's gutter with its width; no other layout has one to ease", () => {
    for (const layout of LAYOUTS) {
      useLookStore.setState({ layout: layout.value });
      useSidebarStore.setState({ askOpen: false });
      const view = render(<DesktopShell />);
      act(() => useRailStore.getState().summon());
      const plate = layout.slots.canvas === 'plate';
      expect(column().classList.contains('transition-[width,margin-left]'), layout.value).toBe(plate);
      expect(column().classList.contains('transition-[width]'), layout.value).toBe(!plate);
      act(() => useRailStore.getState().closeRail());
      expect(column().classList.contains('-ml-3'), layout.value).toBe(plate);
      view.unmount();
    }
  });

  it('measures what fits in the day by the canvas in <main>, not the window', () => {
    // The CSS half of the narrow canvas (app/globals.css, task-row.tsx,
    // header-capsule.tsx) keys off a container named `canvas`. Without it on
    // the canvas box, every one of those rules silently never matches. It is
    // the box the ease hold sizes (use-canvas-ease-hold.ts), not <main>, so
    // the queries hold with the rows while the column eases.
    renderShell();
    const canvas = main().querySelector('[data-canvas-hold]') as HTMLElement;
    expect(canvas).toHaveClass('@container/canvas');
    expect(main()).not.toHaveClass('@container/canvas');
    const headerRow = canvas.querySelector('.canvas-container') as HTMLElement;
    expect(headerRow).toHaveClass('@max-[640px]/canvas:flex-wrap');
  });

  it('puts the help bubble inside <main>', () => {
    renderShell();
    expect(main()).toContainElement(screen.getByLabelText('Help'));
  });

  it('draws nothing while closed, in every layout', () => {
    const states: Array<[string, SeedAI, boolean]> = [
      ['AI, Ask closed', CONNECTED_MODEL, false],
      ['no AI, Ask left open', NOTHING_CONNECTED, true],
    ];
    for (const layout of LAYOUTS) {
      for (const [label, state, askOpen] of states) {
        seed(state);
        useSidebarStore.setState({ askOpen });
        useLookStore.setState({ layout: layout.value });
        const view = render(<DesktopShell />);
        const cls = column().className;
        const where = `${layout.value}, ${label}`;
        expect(cls, where).toMatch(/\bw-0\b/);
        expect(cls, where).not.toMatch(/border|bg-canvas|shadow|bg-\[/);
        view.unmount();
      }
    }
  });

  it('is an opaque card over the canvas while it shows as an overlay', () => {
    renderShell();
    expect(column().className).toMatch(/max-\[1180px\]:bg-canvas/);
    expect(column().className).toMatch(/max-\[1180px\]:shadow-/);
    // Its border sits outside the 420px its children are sized to.
    expect(column().className).toMatch(/max-\[1180px\]:border\b/);
    expect(column()).toHaveClass('max-[1180px]:box-content');
  });

  it('draws the flat and sheet seam outside the 420px its children are sized to', () => {
    for (const layout of LAYOUTS) {
      useLookStore.setState({ layout: layout.value });
      const view = render(<DesktopShell />);
      const flat = layout.slots.canvas === 'flat' || layout.slots.canvas === 'sheet';
      const cls = column().className;
      expect(/(^|\s)border-l(\s|$)/.test(cls), layout.value).toBe(flat);
      // box-content wherever there is a seam, so it never eats the 420.
      expect(/(^|\s)box-content(\s|$)/.test(cls), layout.value).toBe(flat);
      view.unmount();
    }
  });

  it("puts the header's row on the date's line in every layout", () => {
    for (const layout of LAYOUTS) {
      useLookStore.setState({ layout: layout.value });
      const view = render(<DesktopShell />);
      const rowEl = (askView() as HTMLElement).querySelector('[data-rail-header-row]') as HTMLElement;
      const capsule = layout.slots.header === 'capsule';
      expect(rowEl.classList.contains('mt-2'), layout.value).toBe(capsule);
      expect(rowEl.classList.contains('mt-0'), layout.value).toBe(!capsule);
      view.unmount();
    }
  });

  it('is the tour’s Ask target only while something answers', () => {
    renderShell();
    expect(column()).toHaveAttribute('data-tour', 'right-sidebar');
    act(() => seed(NOTHING_CONNECTED));
    expect(column()).not.toHaveAttribute('data-tour');
  });
});

/* ── the Ask button ──────────────────────────────────────────────────── */

describe('the Ask button', () => {
  // Ask starts closed (sidebar-store ASK_OPEN_DEFAULT).
  beforeEach(() => useSidebarStore.setState({ askOpen: false }));
  afterEach(() => useViewStore.setState({ scope: 'day' }));

  const opener = () => document.querySelector<HTMLButtonElement>('[data-ask-opener]') as HTMLButtonElement;
  /** Its slot: the header row's child, the thing that hides. */
  const pill = () => opener().parentElement as HTMLElement;
  /** A pointer's click: the button takes focus, then the click. */
  const clickOpener = () => {
    act(() => opener().focus());
    fireEvent.click(opener());
  };
  /**
   * A mouse's press and click on `el`, carrying its click count (2: a
   * double-click's second). The press focuses what it lands on, as a browser's
   * does, unless something prevented its default.
   */
  const mouseClick = (el: HTMLElement, count = 1) => {
    if (fireEvent.pointerDown(el, { button: 0 }) && fireEvent.mouseDown(el, { button: 0, detail: count })) {
      act(() => el.focus());
    }
    fireEvent.mouseUp(el, { button: 0, detail: count });
    fireEvent.click(el, { button: 0, detail: count });
  };
  /**
   * Date.now stopped where the test starts, moved only by `skew.ms`: the hold
   * is read off it, so a slow run never walks a press "inside the hold" out
   * of it.
   */
  const skew = { ms: 0 };
  const clock = () => {
    skew.ms = 0;
    const base = Date.now();
    return vi.spyOn(Date, 'now').mockImplementation(() => base + skew.ms);
  };

  it("ends the canvas's header row, on the date's line: the far end in a day, past WeekScale in a week", () => {
    renderShell();
    const headerRow = main().querySelector('.canvas-container') as HTMLElement;
    expect(headerRow.lastElementChild).toBe(pill());
    expect(pill()).toHaveAttribute('data-ask-opener-slot');
    // Its key on the rail header's own line (Classic's capsule: its p-2, mt-2),
    // so Ask's row lands where it was: the 48px plate from the row's top, the
    // key 8px into it.
    expect(opener()).toHaveAttribute('data-form', 'full');
    expect(pill()).toHaveClass('mt-0', 'ml-auto');
    expect(opener()).toHaveClass('p-2');
    act(() => useViewStore.setState({ scope: 'week', layout: 'buckets' }));
    expect(headerRow).toHaveAttribute('data-wide', 'true');
    // WeekScale holds the far end there; two auto margins would split the room between them.
    expect(pill()).not.toHaveClass('ml-auto');
    // Atlas is wide too, but has no WeekScale: the Ask button keeps the far end
    // (useWeekScaleShown, design D7).
    act(() => useViewStore.setState({ scope: 'atlas' }));
    expect(headerRow).toHaveAttribute('data-wide', 'true');
    expect(pill()).toHaveClass('ml-auto');
    act(() => useViewStore.setState({ scope: 'week', layout: 'buckets' }));
    // Notepad's plain header: the rail row at the top (mt-0), the 40px plate
    // 4px above it and the key 4px into it.
    act(() => useLookStore.setState({ layout: 'notepad' }));
    expect(pill()).toHaveClass('-mt-1');
    expect(opener()).toHaveClass('p-1');
  });

  it('opens Ask with its box focused, as Ctrl+J does, and hides while the column shows', async () => {
    renderShell();
    expect(askView()).toBeNull();
    clickOpener();
    await timers();
    expect(useSidebarStore.getState().askOpen).toBe(true);
    expect(askView()).not.toHaveAttribute('hidden');
    expect(document.activeElement).toBe(askBox());
    expect(pill()).toHaveAttribute('hidden');
    // Kept mounted, so the hand-back has somewhere to land.
    expect(opener().isConnected).toBe(true);
  });

  // Ask's header row opens where the button was (railHeaderRowOffset), so
  // History, "+" and ✕ open under the pointer that clicked it.
  it("does nothing with a double-click's second click on Ask's header, and keeps the box focused", async () => {
    const now = clock();
    try {
      renderShell();
      mouseClick(opener());
      await timers();
      expect(document.activeElement).toBe(askBox());
      const header = within(askView()!.querySelector('[data-rail-header]') as HTMLElement);
      // The second click, on each thing in the row it can land on.
      mouseClick(header.getByTestId('ask-history'), 2);
      mouseClick(header.getByTestId('ask-new-chat'), 2);
      mouseClick(header.getByTestId('rail-close'), 2);
      mouseClick(header.getByRole('heading', { name: 'Ask' }), 2);
      // A quick second click is its own click, just as soon.
      mouseClick(header.getByTestId('rail-close'), 1);
      await timers();
      expect(useSidebarStore.getState().askOpen).toBe(true);
      expect(useRailStore.getState().stacks.desktop).toEqual([]);
      expect(header.getByRole('heading', { name: 'Ask' })).toBeInTheDocument();
      // No press moved focus: the box the summon asked for keeps it.
      expect(document.activeElement).toBe(askBox());
    } finally {
      now.mockRestore();
    }
  });

  it('holds the header against the pointer only for a moment, and never against the keyboard', async () => {
    const now = clock();
    try {
      renderShell();
      mouseClick(opener());
      await timers();
      // Inside the hold, Enter or Space on a header control (a click with no
      // click count) does what it always does.
      act(() => within(askView() as HTMLElement).getByTestId('ask-history').focus());
      fireEvent.click(within(askView() as HTMLElement).getByTestId('ask-history'));
      await timers();
      expect(useRailStore.getState().stacks.desktop.at(-1)?.kind).toBe('history');
      fireEvent.click(within(askView() as HTMLElement).getByTestId('rail-back'));
      await timers();
      expect(useRailStore.getState().stacks.desktop).toEqual([]);

      // Past it, the pointer works the header as ever.
      skew.ms = RAIL_HEADER_HOLD_MS;
      mouseClick(within(askView() as HTMLElement).getByTestId('ask-history'));
      await timers();
      expect(useRailStore.getState().stacks.desktop.at(-1)?.kind).toBe('history');
      mouseClick(within(askView() as HTMLElement).getByTestId('rail-close'));
      await timers();
      expect(useSidebarStore.getState().askOpen).toBe(false);
      // Closing by the pointer hands focus back to the button as by a key.
      expect(document.activeElement).toBe(opener());

      // A key's summon holds nothing (Ask comes back as it was left: History).
      fireEvent.click(opener());
      await timers();
      expect(useRailStore.getState().stacks.desktop.at(-1)?.kind).toBe('history');
      mouseClick(within(askView() as HTMLElement).getByTestId('rail-back'));
      await timers();
      expect(useRailStore.getState().stacks.desktop).toEqual([]);
    } finally {
      now.mockRestore();
    }
  });

  it('takes focus back when Ask closes by ✕ or by Ctrl+J from inside it', async () => {
    renderShell();
    clickOpener();
    await timers();
    expect(document.activeElement).toBe(askBox());
    const close = within(askView() as HTMLElement).getByTestId('rail-close');
    act(() => close.focus());
    fireEvent.click(close);
    await timers();
    expect(useSidebarStore.getState().askOpen).toBe(false);
    expect(pill()).not.toHaveAttribute('hidden');
    expect(document.activeElement).toBe(opener());

    // Enter on it (a button's Enter is its click), then Ctrl+J from the box.
    fireEvent.click(opener());
    await timers();
    expect(document.activeElement).toBe(askBox());
    pressCtrlJHere();
    await timers();
    expect(useSidebarStore.getState().askOpen).toBe(false);
    expect(document.activeElement).toBe(opener());
  });

  // Nothing to go back to: the summon came from <body>, or Ask was open since
  // boot and focus entered it from nowhere. The button is right there.
  it('takes focus when Ask closes with no record of where focus came from', async () => {
    renderShell();
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    pressCtrlJHere();
    await timers();
    expect(document.activeElement).toBe(askBox());
    pressCtrlJHere();
    await timers();
    expect(useSidebarStore.getState().askOpen).toBe(false);
    expect(document.activeElement).toBe(opener());

    // Open since boot (a reload), and clicked into from <body>: no summon, no entry noted.
    cleanup();
    useSidebarStore.setState({ askOpen: true });
    renderShell();
    act(() => askBox().focus());
    pressCtrlJHere();
    await timers();
    expect(useSidebarStore.getState().askOpen).toBe(false);
    expect(document.activeElement).toBe(opener());
  });

  // Settings' "Try it": the button that summoned Ask is gone with the page.
  it('takes focus when the control that summoned Ask has left the page', async () => {
    renderShell();
    const tryIt = document.createElement('button');
    document.body.appendChild(tryIt);
    tryIt.focus();
    act(() => useRailStore.getState().summon({ focus: true }));
    tryIt.remove();
    await timers();
    expect(document.activeElement).toBe(askBox());
    pressCtrlJHere();
    await timers();
    expect(document.activeElement).toBe(opener());
  });

  // At 1280 the closing column still holds its width when the button
  // measures its room, so it hides until the column has eased out; focus()
  // on it then would do nothing and leave focus on <body>.
  it('waits for the button to be drawn before handing focus to it', async () => {
    renderShell();
    clickOpener();
    await timers();
    expect(document.activeElement).toBe(askBox());
    const focusedWhileHidden: boolean[] = [];
    const realFocus = opener().focus.bind(opener());
    opener().focus = (o?: FocusOptions) => {
      focusedWhileHidden.push(pill().hasAttribute('hidden'));
      realFocus(o);
    };
    pressCtrlJHere();
    // Squeezed: no room yet (useHeaderFit's 'none').
    pill().setAttribute('hidden', '');
    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(focusedWhileHidden).toEqual([]);
    // The column has gone: there is room again.
    pill().removeAttribute('hidden');
    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(focusedWhileHidden).toEqual([false]);
    expect(document.activeElement).toBe(opener());
  });

  it('hides while an item is open, and is back when the item and the rail close', async () => {
    renderShell();
    openFromRow('a');
    expect(pill()).toHaveAttribute('hidden');
    fireEvent.click(screen.getByTestId('item-dialog-close'));
    await timers();
    expect(itemOpen()).toBe(false);
    expect(pill()).not.toHaveAttribute('hidden');
  });

  it('is not there with nothing offered: the column is only the item panel then', () => {
    seed(AI_HIDDEN);
    renderShell();
    expect(opener()).toBeNull();
  });

  // Unlit, the key opens the setup column the way it opens Ask: the column
  // takes the key's place, focus goes to the column's heading (the key hid),
  // and closing hands it back to the key.
  it.each([
    ['Set up AI', NOTHING_CONNECTED, 'invite'],
    ['Fix AI', KEY_TURNED_DOWN, 'fix'],
  ])('reads "%s" with nothing answering, and opens the setup column, focus and all', async (word, state, kind) => {
    seed(state);
    renderShell();
    expect(opener()).toHaveAccessibleName(word);
    clickOpener();
    await timers();
    const setup = document.querySelector<HTMLElement>(`[data-ask-setup="${kind}"]`) as HTMLElement;
    expect(setup).toBeInTheDocument();
    expect(column()).toHaveClass('w-[420px]');
    expect(pill()).toHaveAttribute('hidden');
    expect(document.activeElement).toBe(setup.querySelector('[data-ask-heading]'));
    expect(useSidebarStore.getState().askOpen).toBe(false);
    // ✕ closes it and hands focus back to the key.
    fireEvent.click(screen.getByTestId('setup-close'));
    await act(() => new Promise((r) => setTimeout(r, RAIL_HANDBACK_WAIT_MS)));
    expect(useRailStore.getState().summoned).toBe(false);
    expect(column()).toHaveClass('w-0');
    expect(document.activeElement).toBe(opener());
    // Ctrl+J from the key opens it again, and Ctrl+J from inside closes it.
    pressCtrlJHere();
    await timers();
    expect(document.querySelector(`[data-ask-setup="${kind}"]`)).toBeInTheDocument();
    pressCtrlJHere();
    await act(() => new Promise((r) => setTimeout(r, RAIL_HANDBACK_WAIT_MS)));
    expect(column()).toHaveClass('w-0');
    expect(document.activeElement).toBe(opener());
  });
});

/* ── no AI ───────────────────────────────────────────────────────────── */

describe('with no AI', () => {
  beforeEach(() => seed(NOTHING_CONNECTED));

  it('wears the rail header with only ✕: no Back, no Done, no box', () => {
    renderShell();
    expect(column()).toHaveClass('w-0');
    expect(askView()).toBeNull();

    openRow();
    // The same pinned header as with AI (Kirby, 2026-12-13), so it never swaps
    // from Done to ✕ while the AI status loads. Nothing is beneath, so no ‹.
    expect(dialog().querySelector('[data-rail-header]')).not.toBeNull();
    expect(dialog().querySelector('[data-rail-body]')).not.toBeNull();
    expect(within(dialog()).queryByTestId('rail-back')).toBeNull();
    expect(within(dialog()).queryByTestId('item-dialog-submit')).toBeNull();
    expect(dialog().querySelector('[data-ask-composer]')).toBeNull();

    // ✕ closes the item and leaves the stored Ask choice alone.
    const before = useSidebarStore.getState().askOpen;
    fireEvent.click(within(dialog()).getByTestId('item-dialog-close'));
    expect(itemOpen()).toBe(false);
    expect(useSidebarStore.getState().askOpen).toBe(before);
  });

  it('keeps Ctrl+J from the browser and does nothing with it, when nothing is offered', () => {
    seed(AI_HIDDEN);
    renderShell();
    openRow();
    expect(pressCtrlJ()).toBe(true);
    expect(itemOpen()).toBe(true);
    expect(useSidebarStore.getState().askOpen).toBe(true);
    expect(useRailStore.getState().summoned).toBe(false);
    act(() => useUIStore.getState().closeDialog());
    expect(pressCtrlJ()).toBe(true);
    expect(useRailStore.getState().summoned).toBe(false);
    expect(column()).toHaveClass('w-0');
  });
});

/* ── the setup column (nothing answers; setup or a fix offered) ──────── */

describe('the setup column', () => {
  beforeEach(() => {
    seed(NOTHING_CONNECTED);
    // Kept open from an earlier session: setup never reads it.
    useSidebarStore.setState({ askOpen: true });
  });
  const setup = () => document.querySelector<HTMLElement>('[data-ask-setup]');

  it('is not raised at boot by an Ask kept open, only by a summon', () => {
    renderShell();
    expect(setup()).toBeNull();
    expect(column()).toHaveClass('w-0');
    expect(pressCtrlJ()).toBe(true);
    expect(setup()).toHaveAttribute('data-ask-setup', 'invite');
  });

  it("an item opened over it is today's panel, and closing the item shows setup again", () => {
    renderShell();
    pressCtrlJ();
    openRow();
    // Still mounted under the item, as Ask is, but hidden and inert.
    expect(setup()).toBeInTheDocument();
    expect(setup()).not.toBeVisible();
    expect(setup()).toHaveAttribute('inert');
    // No "‹ Ask" (there is no Ask to go back to), only ✕.
    expect(within(dialog()).queryByTestId('rail-back')).toBeNull();
    expect(within(dialog()).getByTestId('item-dialog-close')).toBeInTheDocument();
    expect(dialog().querySelector('[data-ask-composer]')).toBeNull();
    act(() => useUIStore.getState().closeDialog());
    expect(setup()).toBeVisible();
    expect(setup()).not.toHaveAttribute('inert');
  });

  it('keeps a key left in its box, and the column itself, while an item is open over it', () => {
    renderShell();
    pressCtrlJ();
    const before = setup();
    const field = before!.querySelector<HTMLInputElement>('input');
    expect(field).not.toBeNull();
    // A sentinel, set on the DOM value as a paste leaves it (the box is uncontrolled).
    fireEvent.change(field!, { target: { value: 'AQ.sentinel-left-in-the-box' } });

    openRow();
    expect(setup()).toBe(before);
    act(() => useUIStore.getState().closeDialog());

    // The same column, not a fresh mount: the box still holds what was in it.
    expect(setup()).toBe(before);
    expect(field!.isConnected).toBe(true);
    expect(field!.value).toBe('AQ.sentinel-left-in-the-box');
  });

  it('goes when the summon does, under an item too', () => {
    renderShell();
    pressCtrlJ();
    openRow();
    expect(setup()).toBeInTheDocument();
    // Ctrl+J over the item closes both (lib/open-chat.ts toggleSetup).
    pressCtrlJ();
    expect(itemOpen()).toBe(false);
    expect(useRailStore.getState().summoned).toBe(false);
    expect(setup()).toBeNull();
  });

  it('Escape closes it, docked as well as overlaid: it is not a place to rest', () => {
    renderShell();
    pressCtrlJ();
    act(() => (setup()?.querySelector('[data-ask-heading]') as HTMLElement).focus());
    pressEscapeHere();
    expect(useRailStore.getState().summoned).toBe(false);
    expect(column()).toHaveClass('w-0');
  });

  it('becomes Ask in place when something answers under the same summon', () => {
    renderShell();
    pressCtrlJ();
    expect(setup()).toBeInTheDocument();
    act(() => seed(CONNECTED_MODEL));
    expect(setup()).toBeNull();
    expect(askView()).toBeInTheDocument();
    expect(column()).toHaveClass('w-[420px]');
  });

  it('wakes no conversation list: it is not Ask', () => {
    const ensureLoaded = vi.spyOn(useConversationsStore.getState(), 'ensureLoaded');
    try {
      renderShell();
      pressCtrlJ();
      expect(setup()).toBeInTheDocument();
      expect(ensureLoaded).not.toHaveBeenCalled();
    } finally {
      ensureLoaded.mockRestore();
    }
  });

  it('drops a composer request that would otherwise wait for the next box', () => {
    renderShell();
    pressCtrlJ();
    act(() => useRailStore.getState().focusComposer());
    expect(useRailStore.getState().pendingFocus).toBeNull();
  });
});

/* ── the pieces ──────────────────────────────────────────────────────── */

/* ── Ask home in the column ──────────────────────────────────────────── */

describe('Ask home in the column', () => {
  const WAITING = task({
    id: 't3',
    title: 'Pick a plumber',
    order: 2,
    assignee: 'openclaw',
    aiStatus: 'blocked',
    aiResult: 'Which one?',
  } as Partial<TaskItem>);
  const needsTitle = () => within(askView() as HTMLElement).getByTestId('needs-you-title');

  it.each([
    [
      'Back',
      () => {
        const back = within(dialog()).getByTestId('rail-back');
        back.focus();
        fireEvent.click(back);
      },
    ],
    ['Escape', () => pressEscapeHere()],
  ])('hands focus back to the Needs-you title an item was opened from (%s)', async (_how, leave) => {
    usePlannerStore.setState({ items: [DENTIST, PLANTS, WAITING] } as never);
    renderShell();
    needsTitle().focus();
    fireEvent.click(needsTitle());
    await timers();
    expect(itemOpen()).toBe(true);
    expect(within(dialog()).getByDisplayValue('Pick a plumber')).toBeInTheDocument();
    // Ask went hidden under the item, taking the title with it (a browser
    // drops focus to <body> then, and jsdom does not): the item takes it.
    expect(document.activeElement).toBe(dialog());

    leave();
    await timers();
    expect(itemOpen()).toBe(false);
    expect(document.activeElement).toBe(needsTitle());
  });

  it("opens an item's conversation from its activity row, on the Conversation", async () => {
    renderShell();
    await timers();
    const at = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
    listConversations(summary({ id: 'c9', itemId: 't1', title: 'dentist', lastMessageAt: at }));
    const row = (askView() as HTMLElement).querySelector('[data-ask-focus="conv:c9"]') as HTMLElement;
    expect(row).toHaveTextContent('Book the dentist');
    const reveals: unknown[] = [];
    const unsubscribe = useRailStore.subscribe((s) => void reveals.push(s.pendingReveal));
    row.focus();
    fireEvent.click(row);
    await timers();
    unsubscribe();

    expect(itemOpen()).toBe(true);
    expect(within(dialog()).getByDisplayValue('Book the dentist')).toBeInTheDocument();
    // Asked for, then taken by the item's pinned conversation (it is the one
    // that scrolls the rail body to itself once it has something to show).
    expect(reveals).toContainEqual({ itemId: 't1' });
    expect(useRailStore.getState().pendingReveal).toBeNull();
    // An item, not a push over Ask: Back from it shows Ask home.
    expect(useRailStore.getState().stacks.desktop).toEqual([]);
    // Opened by keyboard: the item has focus, not <body> under a hidden Ask.
    expect(document.activeElement).toBe(dialog());

    const back = within(dialog()).getByTestId('rail-back');
    back.focus();
    fireEvent.click(back);
    await timers();
    expect(itemOpen()).toBe(false);
    expect(document.activeElement).toBe(row);
  });

  it('opens an item from a History row by keyboard, and Back hands focus to that row', async () => {
    const at = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
    const general = summary({ id: 'c1', title: 'Plan my day', lastMessageAt: at });
    const api = fakeApi();
    api.answer.thread = (id) => (id === 'c1' ? { ok: true, value: { conversation: general, messages: [], hasEarlier: false } } : undefined);
    configureConversations({ api: api.api, transport: transport.transport });
    renderShell();
    await timers();
    listConversations(summary({ id: 'c9', itemId: 't1', title: 'dentist', lastMessageAt: at }), general);
    push({ kind: 'history', returnFocus: 'history' });
    await timers();
    const historyRow = (id: string) =>
      (askView() as HTMLElement).querySelector<HTMLElement>(`[data-testid="history-row"][data-ask-focus="conv:${id}"]`) as HTMLElement;

    historyRow('c9').focus();
    fireEvent.click(historyRow('c9'));
    await timers();
    expect(itemOpen()).toBe(true);
    expect(document.activeElement).toBe(dialog());
    pressEscapeHere();
    await timers();
    expect(itemOpen()).toBe(false);
    expect(document.activeElement).toBe(historyRow('c9'));

    // A general conversation pushes over History, and Back comes to its row.
    historyRow('c1').focus();
    fireEvent.click(historyRow('c1'));
    await timers();
    expect(useRailStore.getState().stacks.desktop.at(-1)).toMatchObject({ kind: 'conversation', id: 'c1' });
    fireEvent.click(within(askView() as HTMLElement).getByTestId('rail-back'));
    await timers();
    expect(document.activeElement).toBe(historyRow('c1'));
  });

  it("scrolls the rail body, and only it, to the item's Conversation when opened for it", async () => {
    const at = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
    act(() =>
      useConversationsStore.setState((s) => ({
        threads: {
          ...s.threads,
          c9: {
            id: 'c9',
            itemId: 't1',
            draftTitle: null,
            saved: true,
            load: 'loaded',
            hasEarlier: false,
            streaming: false,
            typing: false,
            fetchedAt: Date.now(),
            messages: [0, 1].map((i) => ({
              id: `c9-${i}`,
              role: i % 2 ? 'assistant' : 'user',
              content: `turn ${i}`,
              status: 'complete',
              errorCode: null,
              replyTo: null,
              answerer: 'model',
              model: null,
              createdAt: Date.now(),
              pos: i,
              sync: 'saved',
            })),
          },
        } as never,
        itemIndex: { ...s.itemIndex, t1: 'c9' },
      }))
    );
    const writes: number[] = [];
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const realRect = HTMLElement.prototype.getBoundingClientRect;
    // The section sits 600px down the rail body's box.
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const top = this.dataset.testid === 'item-conversation' ? 640 : this.hasAttribute('data-rail-body') ? 40 : null;
      return top === null ? realRect.call(this) : ({ top, bottom: top, left: 0, right: 0, height: 0, width: 0, x: 0, y: top } as DOMRect);
    };
    Object.defineProperty(proto, 'scrollTop', {
      configurable: true,
      get: () => 0,
      set(this: HTMLElement, v: number) {
        if (this.hasAttribute('data-rail-body')) writes.push(v);
      },
    });
    try {
      renderShell();
      await timers();
      listConversations(summary({ id: 'c9', itemId: 't1', title: 'dentist', lastMessageAt: at }));
      push({ kind: 'history' });
      await timers();
      fireEvent.click((askView() as HTMLElement).querySelector('[data-testid="history-row"]') as HTMLElement);
      await timers();
      expect(itemOpen()).toBe(true);
      expect(within(dialog()).getByTestId('item-conversation')).toBeInTheDocument();
      expect(writes).toEqual([600]);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = realRect;
      delete proto.scrollTop;
    }
  });

  it('keeps an overlay up on Escape in a Needs-you answer with text: the field takes the press', async () => {
    viewport.narrow = true;
    usePlannerStore.setState({ items: [DENTIST, PLANTS, WAITING] } as never);
    renderShell();
    act(() => useRailStore.getState().summon());
    await timers();
    const field = within(askView() as HTMLElement).getByTestId('needs-you-answer') as HTMLInputElement;
    act(() => field.focus());
    fireEvent.change(field, { target: { value: 'The cheaper one' } });

    // D8: the text clears and the press is consumed, so the overlay's own
    // Escape does not also park Ask out from under the card.
    const press = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => void field.dispatchEvent(press));
    expect(press.defaultPrevented).toBe(true);
    expect(useRailStore.getState().summoned).toBe(true);
    expect(askView()).toBeVisible();
    expect(field).toHaveValue('');
  });
});

describe('<AskHome/>, a brand-new account', () => {
  it("holds the catch-up card, the greeting, today's chips and the box, and nothing else", async () => {
    render(<AskHome />);
    const home = document.querySelector('[data-ask-home]') as HTMLElement;
    // Nothing to say yet about the day or the AI's work (ask-home-view.test.tsx
    // has those), so only the greeting.
    expect(home.querySelector('[data-ask-greeting]')).not.toBeNull();
    expect(within(home).queryByTestId('needs-you')).toBeNull();
    expect(within(home).queryByTestId('ai-activity')).toBeNull();
    expect(home.querySelector('[data-ask-composer] textarea')).not.toBeNull();
    expect(within(home).getByTestId('answerer-label')).toHaveTextContent('GPT-4o mini');
    expect(within(home).queryByTestId('proposal-card')).toBeNull();

    act(() => {
      void useProposalStore.getState().request('catch-up');
    });
    expect(within(home).getByTestId('proposal-card')).toBeInTheDocument();

    // A chip starts a fresh conversation, titled with its label, and pushes it.
    const chip = within(screen.getByTestId('chat-openers')).getAllByRole('button')[0];
    fireEvent.click(chip);
    await act(() => flush());
    const top = useRailStore.getState().stacks.desktop.at(-1);
    expect(top?.kind).toBe('conversation');
    expect(transport.inputs).toHaveLength(1);
  });
});

describe('<RailHeader/>', () => {
  it('heads Ask home with no way back', () => {
    render(<RailHeader home title="Ask" onClose={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Ask' })).toHaveAttribute('tabindex', '-1');
    expect(screen.queryByTestId('rail-back')).toBeNull();
  });

  it('names where Back goes, and calls each control once', () => {
    const onBack = vi.fn();
    const onClose = vi.fn();
    render(<RailHeader back={{ label: 'History', onBack }} title="Trip plans" onClose={onClose} />);
    const back = screen.getByRole('button', { name: 'Back to History' });
    expect(back).toHaveTextContent(/^History$/);
    fireEvent.click(back);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'Trip plans' })).toBeInTheDocument();
  });

  it('keeps the back label whole beside a long title, which truncates instead', () => {
    // A flex row shrinks both in proportion, and "‹ History" read "‹ H…".
    render(<RailHeader back={{ label: 'History', onBack: () => {} }} title={'Plan my day '.repeat(5)} onClose={() => {}} />);
    expect(screen.getByTestId('rail-back')).toHaveClass('shrink-0', 'max-w-[45%]');
    expect(screen.getByTestId('rail-back')).not.toHaveClass('min-w-0');
    expect(screen.getByRole('heading')).toHaveClass('min-w-0', 'flex-1');
  });

  // Held (rail-store holdRailHeader: the Ask button summoned Ask by the
  // pointer, and this row opened where it was).
  it("swallows the pointer's press and click while held, never a key's, and lets go after", () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const onBack = vi.fn();
      const onClose = vi.fn();
      const onPress = vi.fn();
      const onAction = vi.fn();
      render(
        <RailHeader
          back={{ label: 'History', onBack }}
          title="Trip plans"
          actions={
            <button type="button" onPointerDown={onPress} onClick={onAction}>
              Act
            </button>
          }
          onClose={onClose}
        />
      );
      const back = screen.getByTestId('rail-back');
      const close = screen.getByTestId('rail-close');
      const action = screen.getByRole('button', { name: 'Act' });
      holdRailHeader();

      // A press reaches nothing in the row (a Radix trigger opens on it) and
      // moves no focus: its default is prevented.
      expect(fireEvent.pointerDown(action, { button: 0 })).toBe(false);
      expect(fireEvent.mouseDown(close, { button: 0, detail: 2 })).toBe(false);
      expect(onPress).not.toHaveBeenCalled();
      // A click with a count (the pointer's) does nothing.
      fireEvent.click(close, { detail: 2 });
      fireEvent.click(back, { detail: 1 });
      fireEvent.click(action, { detail: 1 });
      expect(onClose).not.toHaveBeenCalled();
      expect(onBack).not.toHaveBeenCalled();
      expect(onAction).not.toHaveBeenCalled();

      // A key's click (Enter, Space) has no count, and is never held.
      fireEvent.click(close);
      expect(onClose).toHaveBeenCalledTimes(1);

      // A press the hold swallowed takes its click with it, even one that
      // lands after the hold.
      fireEvent.pointerDown(action, { button: 0 });
      now += RAIL_HEADER_HOLD_MS;
      fireEvent.click(action, { detail: 1 });
      expect(onAction).not.toHaveBeenCalled();

      // After it, the row is as ever.
      expect(fireEvent.pointerDown(action, { button: 0 })).toBe(true);
      expect(onPress).toHaveBeenCalledTimes(1);
      fireEvent.click(action, { detail: 1 });
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(fireEvent.mouseDown(close, { button: 0, detail: 1 })).toBe(true);
      fireEvent.click(close, { detail: 1 });
      fireEvent.click(back, { detail: 1 });
      expect(onClose).toHaveBeenCalledTimes(2);
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('with no heading (the item view), lets the label take the row', () => {
    render(<RailHeader back={{ label: 'Plan my day around the dentist', onBack: () => {} }} onClose={() => {}} />);
    expect(screen.getByTestId('rail-back')).toHaveClass('min-w-0');
    expect(screen.getByTestId('rail-back')).not.toHaveClass('shrink-0');
    expect(screen.getByTestId('rail-close')).toHaveClass('ml-auto');
  });
});

/* ── a mod's panel (build order 9) ───────────────────────────────────── */

describe("a mod's panel in the column", () => {
  const WATER_ROW: UserMod = {
    id: 'm1',
    userId: 'u1',
    kind: 'mod',
    slug: 'water',
    name: 'Water',
    enabled: true,
    manifest: { version: 1, uses: ['ui'], commands: [], panels: [{ id: 'water', label: 'Glasses' }] },
    disabledReason: null,
    createdAt: '2026-03-01T00:00:00Z',
    updatedAt: '2026-03-01T00:00:00Z',
  };
  const modRail = () => document.querySelector<HTMLElement>('[data-mod-rail]');
  const openWater = () => act(() => useRailStore.getState().openModPanel({ modId: 'm1', panelId: 'water' }));

  beforeEach(() => {
    useModsStore.setState({ available: true, loaded: true, safeMode: false, rows: [WATER_ROW] });
  });
  afterEach(() => {
    act(() => useRailStore.getState().reset());
    useModsStore.setState({ rows: [] });
  });

  it('shows with the host chrome, and Ask is not mounted under it while askOpen is false', () => {
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    openWater();
    expect(modRail()).toBeVisible();
    expect(within(modRail()!).getByTestId('mod-surface-chrome')).toHaveTextContent('Water');
    expect(within(modRail()!).getByTestId('mod-surface-chrome')).toHaveTextContent('Your mod');
    expect(askView()).toBeNull();
    expect(useRailStore.getState().reservePx).toBe(432);
    expect(main()).not.toHaveAttribute('inert');
  });

  it("is covered by an item, whose back reads \"Your mod · Water\" and returns to the panel", () => {
    useSidebarStore.setState({ askOpen: false });
    seed(NOTHING_CONNECTED);
    renderShell();
    openWater();
    openRow();
    expect(modRail()).not.toBeVisible();
    expect(modRail()).toHaveAttribute('inert');
    const back = within(dialog()).getByTestId('rail-back');
    expect(back).toHaveTextContent('Your mod · Water');
    fireEvent.click(back);
    expect(itemOpen()).toBe(false);
    expect(useRailStore.getState().modPanel).not.toBeNull();
    expect(modRail()).toBeVisible();
  });

  it('✕ over the item closes the item once, then the panel', () => {
    renderShell();
    openWater();
    const closes = vi.fn();
    const off = useUIStore.subscribe((s, prev) => {
      if (prev.activeDialog && !s.activeDialog) closes();
    });
    openRow();
    fireEvent.click(within(dialog()).getByTestId('item-dialog-close'));
    off();
    expect(closes).toHaveBeenCalledTimes(1);
    expect(itemOpen()).toBe(false);
    expect(useRailStore.getState().modPanel).toBeNull();
    // Ask was kept open, so it shows again; the panel never wrote askOpen.
    expect(useSidebarStore.getState().askOpen).toBe(true);
  });

  it('stays painted while the column eases shut, until its width transition ends', () => {
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    openWater();
    act(() => useRailStore.getState().closeModPanel());
    expect(modRail()).toBeVisible();
    expect(modRail()).toHaveAttribute('inert');
    fireEvent.transitionEnd(column(), { propertyName: 'width' });
    expect(modRail()).toBeNull();
  });

  it('as an overlay, a click on the canvas closes it', () => {
    viewport.narrow = true;
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    openWater();
    expect(modRail()).toBeVisible();
    expect(main()).toHaveAttribute('inert');
    clickAway();
    expect(useRailStore.getState().modPanel).toBeNull();
    expect(main()).not.toHaveAttribute('inert');
  });

  it('closes when its mod is deleted', () => {
    renderShell();
    openWater();
    act(() => useModsStore.setState({ rows: [] }));
    expect(useRailStore.getState().modPanel).toBeNull();
  });

  it('with no AI, the header key opens it and its ✕ closes it, handing focus back to the key', async () => {
    seed(AI_HIDDEN);
    useSidebarStore.setState({ askOpen: false });
    renderShell();
    const key = screen.getByRole('button', { name: 'Your mod panels' });
    fireEvent.click(key, { detail: 1 });
    expect(modRail()).toBeVisible();
    expect(key).toHaveAttribute('hidden');
    within(modRail()!).getByTestId('mod-rail-close').focus();
    act(() => useRailStore.getState().closeModPanel());
    expect(modRail()).toBeVisible();
    fireEvent.transitionEnd(column(), { propertyName: 'width' });
    await timers();
    expect(key).not.toHaveAttribute('hidden');
    expect(document.activeElement).toBe(key);
  });

  it('its header carries titlebar-hole', () => {
    renderShell();
    openWater();
    expect(within(modRail()!).getByTestId('mod-surface-chrome')).toHaveClass('titlebar-hole');
  });
});
