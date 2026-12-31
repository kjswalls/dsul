import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, onTestFinished } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act, within } from '@testing-library/react';

/**
 * The AI gate on the phone and on the item surfaces.
 *
 * Nothing AI-related renders unless something can answer (lib/ai-registry.ts),
 * and on these surfaces "renders" covers more than a button: the phone's chat
 * TAB is a place you can be, reached by the sheet and by a swipe, and the
 * item's thread is a field. Each has to disappear without leaving a hole — a
 * sheet entry, a swipe stop, an empty second column — and the one thing that
 * needs no model, catch-up, has to keep a place to answer on the phone even
 * while the gate's own read is pending or failed.
 *
 * The phone's chat tab is the one exception to "only while something
 * answers": while the gate invites (`askInvite`) or offers the fix
 * (`askFix`) it is there too, holding the setup page or the fix home in Ask's
 * place (components/mobile/setup-tab.tsx), so the phone has a way into
 * setup. Three surfaces then, two once the account has said No AI or while
 * the gate has not answered.
 */

const swipe = vi.hoisted(() => ({
  handlers: null as null | { onSwipedLeft?: () => void; onSwipedRight?: () => void },
}));

// The shell's swipe is the one with an onSwipedRight (the braindump sheet's
// is a swipe down, and Today's rows are stubbed).
vi.mock('react-swipeable', () => ({
  useSwipeable: (handlers: { onSwipedLeft?: () => void; onSwipedRight?: () => void }) => {
    if (handlers.onSwipedRight) swipe.handlers = handlers;
    return {};
  },
}));

const events = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  fetchItems: vi.fn(async () => []),
  fetchProjects: vi.fn(async () => []),
  fetchItemTypes: vi.fn(async () => []),
  fetchRoutines: vi.fn(async () => []),
  fetchSeasons: vi.fn(async () => []),
  fetchGoals: vi.fn(async () => []),
  fetchItemEvents: vi.fn(async () => events.rows),
  getItemEventsAvailable: () => true,
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
const nudgeSaves = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock('@/lib/nudges/service', () => ({
  loadDismissedNudges: vi.fn(async () => null),
  saveDismissedNudges: vi.fn(async (_user: string, ids: string[]) => {
    nudgeSaves.calls.push(ids);
  }),
  appendDismissedNudges: vi.fn(async (_user: string, _ids: string[], wholeSet: string[]) => {
    nudgeSaves.calls.push(wholeSet);
    return null;
  }),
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
  useSearchParams: () => new URLSearchParams(),
}));
// The item page reads its id from the address (lib/use-detail-id.ts); the rest
// of this file wants the planner's '/'.
vi.mock('@/lib/use-detail-id', () => ({ useDetailId: () => 'item-1' }));
// The item page's editor is a dynamic chunk; the gate is about the columns
// beside it, so it stands in as nothing.
vi.mock('next/dynamic', () => ({
  default: () =>
    function DynamicStub() {
      return null;
    },
}));

// The shell's surfaces, stubbed to a name: what is under test is which one is
// mounted, not what each draws.
vi.mock('@/components/mobile/mobile-header', () => ({
  MobileHeader: () => null,
  AvatarKey: () => <a data-testid="mobile-avatar-key" aria-label="Settings" href="/settings" />,
}));
vi.mock('@/components/planner/user-profile-dropdown', () => ({ UserProfileDropdown: () => null }));
vi.mock('@/components/mobile/schedule-sheet', () => ({ ScheduleSheet: () => null }));
vi.mock('@/components/mobile/mobile-view-router', () => ({
  MobileViewRouter: () => <div data-testid="surface-today" />,
}));
vi.mock('@/components/sidebar/braindump', () => ({
  Braindump: () => <div data-testid="surface-braindump" />,
}));
vi.mock('@/components/mobile/ask-tab', () => ({
  AskTab: () => <div data-testid="surface-chat" />,
}));
vi.mock('@/components/mobile/setup-tab', () => ({
  SetupTab: () => <div data-testid="surface-setup" />,
}));

import { HistoryChip } from '@/components/planner/item-history';
import { MobileShell } from '@/components/shell/mobile-shell';
import { MobileBottomDock } from '@/components/mobile/mobile-bottom-dock';
import { ItemDetailSections } from '@/components/planner/item-detail-sections';
import { SINK_HOLD_MS } from '@/hooks/use-sink-hold';
import ItemPage from '@/app/item/[id]/page';
import { mobileTabOrder, useMobileNavStore, type MobileTab } from '@/lib/mobile-nav-store';
import { useAIConnectionStore } from '@/lib/ai-connection-store';
import { usePlannerStore } from '@/lib/planner-store';
import { useProposalStore } from '@/lib/proposal-store';
import { useRailStore } from '@/lib/rail-store';
import { useNudgeStore } from '@/lib/nudge-store';
import { NUDGE_BREAK_IT_DOWN_OFFER } from '@/lib/nudges/registry';
import type { Item, TaskItem } from '@/lib/planner-types';
import { toDateStr } from '@/lib/recurrence';
import { addDays } from 'date-fns';
import {
  AI_HIDDEN,
  CONNECTED_MODEL,
  KEY_TURNED_DOWN,
  NOTHING_CONNECTED,
  OPENCLAW_CHAT,
  seedAI,
  type SeedAI,
} from './helpers/ai-fixtures';

beforeAll(() => {
  if (!('PointerEvent' in globalThis)) {
    (globalThis as unknown as { PointerEvent: unknown }).PointerEvent = MouseEvent;
  }
  if (!('ResizeObserver' in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const TASK = {
  type: 'task',
  id: 'item-1',
  title: 'Book the dentist',
  status: 'pending',
  isScheduled: false,
  order: 0,
  completedDates: [],
} as unknown as TaskItem;

const updateTask = vi.fn();

let unseed: () => void = () => {};
beforeEach(() => {
  useMobileNavStore.setState({ activeTab: 'today' });
  useRailStore.getState().reset();
  useProposalStore.getState().dismiss();
  usePlannerStore.setState({
    userId: 'user-1',
    userTimezone: 'UTC',
    isLoading: false,
    items: [TASK],
    tasks: [],
    habits: [],
    projects: [],
    routines: [],
    seasons: [],
    updateTask,
  });
  updateTask.mockClear();
  events.rows = [];
  swipe.handlers = null;
});
afterEach(() => {
  cleanup();
  unseed();
  unseed = () => {};
});

const seed = (o?: Parameters<typeof seedAI>[0]) => {
  unseed = seedAI(o);
};

// ── The phone ────────────────────────────────────────────────────────────────

describe('mobileTabOrder', () => {
  it('drops chat, and only chat, while it is not offered', () => {
    expect(mobileTabOrder(true)).toEqual(['today', 'chat']);
    expect(mobileTabOrder(false)).toEqual(['today']);
  });
});

describe("the tab pill's Ask key", () => {
  const askKey = () => screen.queryByTestId('mobile-tab-chat');

  // The icon tabs have no words: the key is named for assistive tech.
  it('is there while the gate is offering the fix, named for the page it holds', () => {
    seed(KEY_TURNED_DOWN);
    render(<MobileBottomDock />);
    expect(askKey()).toHaveAccessibleName('Fix AI');
  });

  // No model connected: the phone stays quiet (mobile overhaul, phase 1), with
  // three tabs and no Ask. Set up AI waits in Settings and the launcher.
  it('is gone while the gate only invites: no model, no Ask tab', () => {
    seed(NOTHING_CONNECTED);
    render(<MobileBottomDock />);
    expect(askKey()).toBeNull();
    expect(screen.getByTestId('mobile-tab-pill')).toHaveAttribute('data-tabs', '2');
  });

  // Drawn from the first frame while the answer is on its way (Kirby,
  // 2026-12-22), so the bar never grows a tab after it has settled.
  it('is drawn while the gate has not answered yet, and goes once it says no', () => {
    seed();
    render(<MobileBottomDock />);
    expect(askKey()).toBeInTheDocument();
    expect(screen.getByTestId('mobile-tab-pill')).toHaveAttribute('data-tabs', '3');
    act(() => {
      unseed();
      unseed = seedAI(NOTHING_CONNECTED);
    });
    expect(askKey()).toBeNull();
    expect(screen.getByTestId('mobile-tab-pill')).toHaveAttribute('data-tabs', '2');
  });

  it('is gone while the account has said No AI (fail closed)', () => {
    seed(AI_HIDDEN);
    render(<MobileBottomDock />);
    expect(askKey()).toBeNull();
    expect(screen.getByTestId('mobile-tab-today')).toBeInTheDocument();
  });

  it('stays while the gate could not be read: that is no answer, and Ask offers Try again', () => {
    seed({ phase: 'error' });
    render(<MobileBottomDock />);
    expect(askKey()).toBeInTheDocument();
  });

  it('is named Ask with a model', () => {
    seed(CONNECTED_MODEL);
    render(<MobileBottomDock />);
    expect(askKey()).toHaveAccessibleName('Ask');
  });
});

describe('the shell', () => {
  const tab = () => useMobileNavStore.getState().activeTab;
  const phone = () => useRailStore.getState().stacks.phone;
  /** Today is kept behind the chat tab, hidden, never beside it. */
  const expectTodayHidden = () => {
    const today = screen.queryByTestId('surface-today');
    if (today) expect(today).not.toBeVisible();
  };
  /** Let the shell's effects (the bounce among them) run. */
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

  it('bounces off the chat tab once nothing is offered there', async () => {
    seed(CONNECTED_MODEL);
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileShell />);
    expect(screen.getByTestId('surface-chat')).toBeInTheDocument();

    // "No AI, thanks", here or on another device: the gate answers again.
    act(() => {
      seed(AI_HIDDEN);
    });

    expect(screen.queryByTestId('surface-chat')).toBeNull();
    expect(screen.queryByTestId('surface-setup')).toBeNull();
    expect(screen.getByTestId('surface-today')).toBeVisible();
    await waitFor(() => expect(tab()).toBe('today'));
  });

  it('keeps the chat tab when Ask goes but setup is offered: the setup page in its place', async () => {
    seed(CONNECTED_MODEL);
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileShell />);

    // Disconnected in Settings, OpenClaw unpaired: nothing answers, and the
    // gate invites.
    act(() => {
      seed(NOTHING_CONNECTED);
    });

    expect(screen.queryByTestId('surface-chat')).toBeNull();
    expectTodayHidden();
    expect(screen.getByTestId('surface-setup')).toBeInTheDocument();
    await settle();
    expect(tab()).toBe('chat');
  });

  it.each<[string, SeedAI]>([
    ['invited', NOTHING_CONNECTED],
    ['offering the fix', KEY_TURNED_DOWN],
  ])('shows the setup page on a stored chat tab while the gate is %s, never Ask', async (_, s) => {
    seed(s);
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileShell />);

    expect(screen.getByTestId('surface-setup')).toBeInTheDocument();
    expect(screen.queryByTestId('surface-chat')).toBeNull();
    expectTodayHidden();
    await settle();
    expect(tab()).toBe('chat');
  });

  it("shows Ask's own page while the gate is unknown, and the answer does not remount it", () => {
    seed();
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileShell />);
    const page = screen.getByTestId('surface-chat');
    expectTodayHidden();
    act(() => {
      unseed();
      unseed = seedAI(CONNECTED_MODEL);
    });
    expect(screen.getByTestId('surface-chat')).toBe(page);
    expect(tab()).toBe('chat');
  });

  it('moves a stored chat tab to Today once the gate answers that nothing is offered', () => {
    seed();
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileShell />);
    act(() => {
      unseed();
      unseed = seedAI(AI_HIDDEN);
    });
    expect(screen.queryByTestId('surface-chat')).toBeNull();
    expect(screen.getByTestId('surface-today')).toBeVisible();
    expect(tab()).toBe('today');
  });

  it('takes a tap made while pending back to Today when the answer draws no tab (no model)', () => {
    seed();
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileShell />);
    act(() => {
      unseed();
      unseed = seedAI(NOTHING_CONNECTED);
    });
    expect(tab()).toBe('today');
    expect(screen.getByTestId('surface-today')).toBeVisible();
  });

  it('stays on Ask when the gate could not be read, and says so', () => {
    seed({ phase: 'error' });
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileShell />);
    expect(screen.getByTestId('surface-chat')).toBeInTheDocument();
    expect(screen.getByTestId('ask-wait')).toHaveTextContent("Can't reach your AI right now.");
    expect(tab()).toBe('chat');
  });

  it('changes no tab on a swipe: tabs are keys in the pill', () => {
    seed(CONNECTED_MODEL);
    render(<MobileShell />);
    act(() => swipe.handlers?.onSwipedRight?.());
    expect(tab()).toBe('today');
    expect(swipe.handlers?.onSwipedLeft).toBeUndefined();
  });

  it("keeps the preview's sync line outside the keyed tab, so a tab change neither remounts nor fades it", () => {
    seed(KEY_TURNED_DOWN);
    usePlannerStore.setState({ isLoading: true, isPreview: true });
    onTestFinished(() => {
      usePlannerStore.setState({ isLoading: false, isPreview: false });
    });
    render(<MobileShell />);
    const line = screen.getByTestId('planner-sync-line');
    const content = line.parentElement!;
    expect(content).toHaveClass('relative');
    expect(content.firstElementChild).toBe(line);
    expect(within(content).getByTestId('surface-today')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mobile-tab-chat'));
    expect(tab()).toBe('chat');
    expect(screen.getByTestId('planner-sync-line')).toBe(line);
  });

  it('goes to Ask from its key when something can answer', () => {
    seed(CONNECTED_MODEL);
    render(<MobileShell />);

    fireEvent.click(screen.getByTestId('mobile-tab-chat'));
    expect(tab()).toBe('chat');
    expect(screen.getByTestId('surface-chat')).toBeInTheDocument();
  });

  it('goes to the fix home from the Ask key while the gate offers the fix', () => {
    seed(KEY_TURNED_DOWN);
    render(<MobileShell />);

    fireEvent.click(screen.getByTestId('mobile-tab-chat'));
    expect(tab()).toBe('chat');
    expect(screen.getByTestId('surface-setup')).toBeInTheDocument();
  });

  // The phone's stack outlives the gate: a conversation from before the key
  // went is still on it, under a page with no Back. A swipe right that popped
  // it would change nothing on screen.
  it.each<[string, SeedAI]>([
    ['the setup page', NOTHING_CONNECTED],
    ['the fix home', KEY_TURNED_DOWN],
  ])('takes no Back swipe on %s, leaving the stack it does not show alone', (_, s) => {
    seed(s);
    useMobileNavStore.setState({ activeTab: 'chat' });
    useRailStore.getState().push('phone', { kind: 'history' });
    useRailStore.getState().push('phone', { kind: 'conversation', id: 'c1' });
    render(<MobileShell />);

    act(() => swipe.handlers?.onSwipedRight?.());
    expect(tab()).toBe('chat');
    expect(phone()).toEqual([{ kind: 'history' }, { kind: 'conversation', id: 'c1' }]);
  });

  it('turns a conversation whose key is turned down into the fix home in place, and gives it back when the fix lands', async () => {
    seed(CONNECTED_MODEL);
    useMobileNavStore.setState({ activeTab: 'chat' });
    useRailStore.getState().push('phone', { kind: 'history' });
    useRailStore.getState().push('phone', { kind: 'conversation', id: 'c1' });
    useRailStore.getState().setDraft('conv:c1', 'and after lunch?');
    render(<MobileShell />);
    expect(screen.getByTestId('surface-chat')).toBeInTheDocument();

    // A chat call comes back `auth`: the store marks the key failing where it
    // stands (ai-connection-store's noteCallFailure), and the gate offers the fix.
    const model = useAIConnectionStore.getState().model!;
    act(() => {
      useAIConnectionStore.setState({ model: { ...model, status: 'failing', problem: 'key_rejected' } });
    });

    expect(screen.queryByTestId('surface-chat')).toBeNull();
    expect(screen.getByTestId('surface-setup')).toBeInTheDocument();
    await settle();
    expect(tab()).toBe('chat');
    expect(phone()).toEqual([{ kind: 'history' }, { kind: 'conversation', id: 'c1' }]);
    expect(useRailStore.getState().drafts['conv:c1']).toBe('and after lunch?');

    // The fix lands (a new key, the old one checked again): Ask picks up
    // where it left off, nothing popped.
    act(() => {
      useAIConnectionStore.setState({ model: { ...model, status: 'ok', problem: null } });
    });

    expect(screen.getByTestId('surface-chat')).toBeInTheDocument();
    expect(screen.queryByTestId('surface-setup')).toBeNull();
    expect(phone()).toEqual([{ kind: 'history' }, { kind: 'conversation', id: 'c1' }]);
    expect(useRailStore.getState().drafts['conv:c1']).toBe('and after lunch?');
  });

  // Ask home can carry the lime accent, which never fades through a parent's
  // opacity; the setup page has none, so it fades in as Braindump and Today
  // do. The tab keeps its key when the page turns into Ask, so the fade has
  // to be gone in that same commit, not merely finished.
  it('fades the setup page in, and never Ask, even when the page turns into Ask in place', () => {
    const fadesAround = (el: HTMLElement) => {
      for (let p = el.parentElement; p; p = p.parentElement) if (/fade-|opacity-/.test(p.className)) return true;
      return false;
    };
    seed(NOTHING_CONNECTED);
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileShell />);
    expect(fadesAround(screen.getByTestId('surface-setup'))).toBe(true);

    act(() => {
      seed(CONNECTED_MODEL);
    });
    expect(fadesAround(screen.getByTestId('surface-chat'))).toBe(false);
  });
});

describe('the catch-up host in the phone dock', () => {
  const host = () => screen.queryByTestId('mobile-catch-up-host');
  const catchUp = async () => {
    await act(async () => {
      await useProposalStore.getState().request('catch-up');
    });
  };

  it('takes no space while there is nothing to show', () => {
    seed(NOTHING_CONNECTED);
    render(<MobileBottomDock />);
    expect(host()).toBeNull();
    expect(screen.queryByTestId('proposal-card')).toBeNull();
  });

  it('answers catch-up when there is no chat tab to answer on', async () => {
    seed(AI_HIDDEN);
    render(<MobileBottomDock />);
    await catchUp();

    expect(within(host() as HTMLElement).getByTestId('proposal-card')).toBeInTheDocument();
  });

  // The setup page is the chat tab, but not Ask home: it has no card host.
  it.each<[string, MobileTab]>([
    ['on Today', 'today'],
    ['on the setup page itself', 'chat'],
  ])('answers catch-up in the dock while the gate invites, %s', async (_, at) => {
    seed(NOTHING_CONNECTED);
    useMobileNavStore.setState({ activeTab: at });
    render(<MobileBottomDock />);
    await catchUp();

    expect(within(host() as HTMLElement).getByTestId('proposal-card')).toBeInTheDocument();
  });

  it('still answers while the gate read has failed', async () => {
    // Catch-up needs no model, and the gate is closed while its read is
    // failing — a `known` term here would leave it nowhere to land.
    seed({ phase: 'error' });
    render(<MobileBottomDock />);
    expect(host()).toBeNull();

    await catchUp();
    expect(within(host() as HTMLElement).getByTestId('proposal-card')).toBeInTheDocument();
  });

  it('keeps the card on Today when the gate opens mid-review', async () => {
    seed({ phase: 'error' });
    render(<MobileBottomDock />);
    await catchUp();
    act(() => {
      useProposalStore.setState({
        status: 'ready',
        error: null,
        proposal: {
          id: 'catch-up-1',
          summary: 'Two things slipped',
          operations: ['Call the bank', 'Water the plants'].map((title) => ({
            kind: 'create' as const,
            itemType: 'task',
            title,
          })),
          createdAt: '2026-10-01T00:00:00.000Z',
        },
      });
    });
    fireEvent.click(within(host() as HTMLElement).getAllByTestId('proposal-line')[0]);

    // A retried status read lands on a working model: chat is the card's
    // home now, on a tab the user is not on.
    act(() => seed(CONNECTED_MODEL));

    expect(within(host() as HTMLElement).getByTestId('proposal-card')).toBeInTheDocument();
    // The same card, not a remount: the dropped line is still dropped.
    expect(screen.getAllByTestId('proposal-line')[0]).toHaveAttribute('data-dropped', 'true');

    // Going to the chat tab hands it over, so it never shows twice.
    act(() => useMobileNavStore.getState().setActiveTab('chat'));
    expect(host()).toBeNull();
  });

  it('leaves the card to the chat surface when there is one', async () => {
    seed(CONNECTED_MODEL);
    render(<MobileBottomDock />);
    await catchUp();

    expect(host()).toBeNull();
  });

  it("carries the Ask tab's conversation's plan when the key is turned down mid-review", () => {
    seed(CONNECTED_MODEL);
    useMobileNavStore.setState({ activeTab: 'chat' });
    useRailStore.getState().push('phone', { kind: 'conversation', id: 'c1' });
    render(<MobileBottomDock />);
    act(() => {
      useProposalStore.setState({
        status: 'ready',
        error: null,
        proposal: {
          id: 'plan-1',
          summary: 'A lighter week',
          operations: [{ kind: 'create' as const, itemType: 'task', title: 'Call the bank' }],
          createdAt: '2026-10-01T00:00:00.000Z',
        },
        lastRequest: { intent: 'ask', prompt: 'plan it', surface: 'conv:c1' },
      });
    });
    // The conversation on the Ask tab carries it while there is one.
    expect(host()).toBeNull();

    act(() => {
      unseed();
      seed({ ...CONNECTED_MODEL, model: { provider: 'openai', model: 'gpt-4o-mini', status: 'failing', problem: 'key_rejected' } });
    });
    expect(within(host() as HTMLElement).getByTestId('proposal-card')).toBeInTheDocument();
    expect(screen.getAllByTestId('proposal-card')).toHaveLength(1);
  });
});

// ── The item surfaces ────────────────────────────────────────────────────────

describe('the item panel', () => {
  const renderSections = (item: TaskItem = TASK) => {
    usePlannerStore.setState({ items: [item] });
    return render(<ItemDetailSections item={item} conversation="inline" />);
  };

  it('has no thread, no breakdown and no assignment while the gate is unknown', () => {
    seed();
    renderSections();

    expect(screen.queryByTestId('item-thread')).toBeNull();
    expect(screen.queryByTestId('break-it-down')).toBeNull();
    expect(screen.queryByTestId('assign-agent')).toBeNull();
    expect(screen.queryByText(/Assign to/)).toBeNull();
  });

  it('offers the thread and the breakdown with a model, and no assignment without an agent', () => {
    seed(CONNECTED_MODEL);
    renderSections();

    expect(screen.getByTestId('item-thread-input')).toHaveAttribute(
      'placeholder',
      'Ask about this item…'
    );
    expect(screen.getByTestId('break-it-down')).toBeInTheDocument();
    expect(screen.queryByTestId('assign-agent')).toBeNull();
  });

  describe('the Break it down offer before AI is set up', () => {
    const renderPanel = (item: TaskItem = TASK) => {
      usePlannerStore.setState({ items: [item] });
      return render(<ItemDetailSections item={item} conversation="inline" offerSetup />);
    };
    const hydrateNudges = (dismissed: string[] = []) =>
      useNudgeStore.setState({ dismissed, hydratedUserId: 'user-1' });

    beforeEach(() => {
      useNudgeStore.getState().reset();
      nudgeSaves.calls = [];
    });

    it('is offered unlit while the gate invites, and opens setup instead of asking', () => {
      seed(NOTHING_CONNECTED);
      hydrateNudges();
      renderPanel();

      expect(screen.queryByTestId('break-it-down')).toBeNull();
      const offer = screen.getByTestId('break-it-down-offer');
      // Nothing is lime while nothing answers.
      expect(offer.innerHTML).not.toMatch(/text-ai|lime|accent/);

      fireEvent.click(screen.getByTestId('break-it-down-setup'));
      expect(useRailStore.getState().summoned).toBe(true);
      expect(useProposalStore.getState().status).toBe('idle');
    });

    it('closes for good with its ✕, as a one-time nudge', () => {
      seed(NOTHING_CONNECTED);
      hydrateNudges(['streaks-on']);
      renderPanel();

      fireEvent.click(screen.getByTestId('break-it-down-offer-close'));
      expect(screen.queryByTestId('break-it-down-offer')).toBeNull();
      expect(nudgeSaves.calls).toEqual([['streaks-on', NUDGE_BREAK_IT_DOWN_OFFER]]);
    });

    it('stays away until the dismissals load, once closed, and after No AI', () => {
      seed(NOTHING_CONNECTED);
      renderPanel();
      expect(screen.queryByTestId('break-it-down-offer')).toBeNull();
      cleanup();

      hydrateNudges([NUDGE_BREAK_IT_DOWN_OFFER]);
      renderPanel();
      expect(screen.queryByTestId('break-it-down-offer')).toBeNull();
      cleanup();
      unseed();

      seed(AI_HIDDEN);
      hydrateNudges();
      renderPanel();
      expect(screen.queryByTestId('break-it-down-offer')).toBeNull();
    });

    it('gives way to the real button once something answers, and is never on /item/[id]', () => {
      seed(CONNECTED_MODEL);
      hydrateNudges();
      renderPanel();
      expect(screen.getByTestId('break-it-down')).toBeInTheDocument();
      expect(screen.queryByTestId('break-it-down-offer')).toBeNull();
      cleanup();
      unseed();

      seed(NOTHING_CONNECTED);
      renderSections();
      expect(screen.queryByTestId('break-it-down-offer')).toBeNull();
    });

    it('follows the real button\'s item rule: no offer on a subtask or a finished task', () => {
      seed(NOTHING_CONNECTED);
      hydrateNudges();
      renderPanel({ ...TASK, parentItemId: 'parent-1' } as TaskItem);
      expect(screen.queryByTestId('break-it-down-offer')).toBeNull();
      cleanup();

      renderPanel({ ...TASK, status: 'completed' } as TaskItem);
      expect(screen.queryByTestId('break-it-down-offer')).toBeNull();
    });
  });

  it('assigns to OpenClaw, and only to OpenClaw, when an agent is paired', () => {
    seed(OPENCLAW_CHAT);
    renderSections();

    const assign = screen.getByTestId('assign-agent');
    expect(assign).toHaveTextContent('Assign to OpenClaw');
    fireEvent.click(assign);
    expect(updateTask).toHaveBeenCalledWith('item-1', { assignee: 'openclaw', aiStatus: 'queued' });

    // The browser link has no proposal transport, so no breakdown; its
    // thread is named after the agent.
    expect(screen.queryByTestId('break-it-down')).toBeNull();
    expect(screen.getByTestId('item-thread-input')).toHaveAttribute(
      'placeholder',
      'Ask OpenClaw about this item…'
    );
  });

  it('writes openclaw even when a model answers chat', () => {
    seed({ ...CONNECTED_MODEL, openclaw: { agent: true } });
    renderSections();

    fireEvent.click(screen.getByTestId('assign-agent'));
    expect(updateTask).toHaveBeenCalledWith('item-1', { assignee: 'openclaw', aiStatus: 'queued' });
  });

  it('renames a subtask in place: a click opens the field, Enter saves, Escape keeps the old title', () => {
    seed();
    const child = { ...TASK, id: 'sub-1', title: 'Call them', parentItemId: 'item-1' } as TaskItem;
    usePlannerStore.setState({ items: [TASK, child] });
    render(<ItemDetailSections item={TASK} conversation="inline" />);

    fireEvent.click(screen.getByTestId('subtask-title'));
    const field = screen.getByTestId('item-rename-input');
    expect(field).toHaveValue('Call them');
    fireEvent.change(field, { target: { value: 'Call the dentist' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(updateTask).toHaveBeenCalledWith(
      'sub-1',
      { title: 'Call the dentist' },
      { label: 'Rename: Call them' }
    );
    expect(screen.queryByTestId('item-rename-input')).toBeNull();

    updateTask.mockClear();
    fireEvent.keyDown(screen.getByTestId('subtask-title'), { key: 'F2' });
    const again = screen.getByTestId('item-rename-input');
    fireEvent.change(again, { target: { value: 'Nope' } });
    fireEvent.keyDown(again, { key: 'Escape' });
    expect(updateTask).not.toHaveBeenCalled();
    expect(screen.getByTestId('subtask-title')).toHaveTextContent('Call them');
  });

  it('lists subtasks in their order, and Alt+Down moves one through reorderItems', () => {
    seed();
    const reorderItems = vi.fn();
    const sub = (id: string, title: string, order: number) =>
      ({ ...TASK, id, title, order, parentItemId: 'item-1' }) as TaskItem;
    usePlannerStore.setState({
      items: [TASK, sub('s-b', 'Second', 2), sub('s-a', 'First', 1), sub('s-c', 'Third', 3)],
      reorderItems,
    });
    render(<ItemDetailSections item={TASK} conversation="inline" />);

    const titles = screen.getAllByTestId('subtask-title').map((el) => el.textContent);
    expect(titles).toEqual(['First', 'Second', 'Third']);

    fireEvent.keyDown(screen.getAllByTestId('subtask-title')[0], { key: 'ArrowDown', altKey: true });
    expect(reorderItems).toHaveBeenCalledWith(['s-b', 's-a', 's-c'], 'Move down');

    // The last row has nowhere further down to go.
    reorderItems.mockClear();
    fireEvent.keyDown(screen.getAllByTestId('subtask-title')[2], { key: 'ArrowDown', altKey: true });
    expect(reorderItems).not.toHaveBeenCalled();
  });

  it('holds a ticked subtask in place, then folds it into the count without opening it', () => {
    vi.useFakeTimers();
    try {
      seed();
      const sub = (id: string, title: string, order: number) =>
        ({ ...TASK, id, title, order, parentItemId: 'item-1', status: 'pending' }) as TaskItem;
      const toggleTaskStatus = vi.fn((id: string) => {
        usePlannerStore.setState({
          items: usePlannerStore
            .getState()
            .items.map((i) => (i.id === id ? ({ ...i, status: (i as TaskItem).status === 'completed' ? 'pending' : 'completed' } as TaskItem) : i)),
        });
      });
      usePlannerStore.setState({ items: [TASK, sub('s-a', 'First', 1), sub('s-b', 'Second', 2)], toggleTaskStatus });
      render(<ItemDetailSections item={TASK} conversation="inline" />);

      fireEvent.click(screen.getAllByRole('button', { name: 'Mark done' })[0]);
      // Ticked, but still where it was clicked; no fold yet.
      expect(screen.getAllByTestId('subtask-title').map((el) => el.textContent)).toEqual(['First', 'Second']);
      expect(screen.queryByTestId('subtask-done-fold')).toBeNull();

      act(() => {
        vi.advanceTimersByTime(SINK_HOLD_MS + 10);
      });
      // The count is the fold (D1). It stays shut: the finished ones sit above
      // the open ones, and opening would push those down from under the finger.
      const fold = () => screen.getByTestId('subtask-done-fold');
      const titles = () => screen.getAllByTestId('subtask-title').map((el) => el.textContent);
      expect(fold()).toHaveAttribute('aria-expanded', 'false');
      expect(fold()).toHaveTextContent('1/2');
      expect(fold()).toHaveAccessibleName('1 of 2 done, show finished');
      expect(titles()).toEqual(['Second']);

      // Open: finished over open, and Add subtask last of all.
      fireEvent.click(fold());
      expect(fold()).toHaveAttribute('aria-expanded', 'true');
      expect(titles()).toEqual(['First', 'Second']);
      expect(screen.getByTestId('subtask-list').lastElementChild).toBe(screen.getByTestId('subtask-add'));

      // Unticked in the fold: it stays open while the row waits out its hold.
      fireEvent.click(screen.getByRole('button', { name: 'Mark not done' }));
      expect(titles()).toEqual(['First', 'Second']);
      fireEvent.click(screen.getAllByRole('button', { name: 'Mark done' })[0]);

      fireEvent.click(fold());
      expect(fold()).toHaveAttribute('aria-expanded', 'false');
      expect(titles()).toEqual(['Second']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks once to finish the task after its last subtask is ticked, and never ticks it unasked', () => {
    seed();
    const child = { ...TASK, id: 'sub-1', title: 'Call them', parentItemId: 'item-1', status: 'pending' } as TaskItem;
    const toggleTaskStatus = vi.fn((id: string) => {
      usePlannerStore.setState({
        items: usePlannerStore
          .getState()
          .items.map((i) => (i.id === id ? ({ ...i, status: 'completed' } as TaskItem) : i)),
      });
    });
    usePlannerStore.setState({ items: [TASK, child], toggleTaskStatus });
    render(<ItemDetailSections item={TASK} conversation="inline" />);

    expect(screen.queryByTestId('subtask-finish-offer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    expect(toggleTaskStatus).toHaveBeenCalledTimes(1);
    expect(toggleTaskStatus).toHaveBeenCalledWith('sub-1');
    expect(screen.getByTestId('subtask-finish-offer')).toHaveTextContent('Last one doneFinish the task too?');

    fireEvent.click(screen.getByTestId('subtask-finish-parent'));
    expect(toggleTaskStatus).toHaveBeenLastCalledWith('item-1', 'completed');
    expect(screen.queryByTestId('subtask-finish-offer')).toBeNull();
  });

  it('shows a habit’s steps for one day, ticks them per day, and offers to tick the habit', () => {
    seed();
    const today = toDateStr(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
    const yesterday = toDateStr(addDays(new Date(), -1), Intl.DateTimeFormat().resolvedOptions().timeZone);
    const habit = {
      type: 'habit',
      id: 'habit-1',
      title: 'Morning stretch',
      status: 'pending',
      repeatFrequency: 'daily',
      completedDates: [],
      skippedDates: [],
      streak: 3,
    } as unknown as Item;
    // Done yesterday, never by status: a step's status is not read.
    const step = (id: string, title: string, done: string[]) =>
      ({ ...TASK, id, title, parentItemId: 'habit-1', status: 'pending', completedDates: done }) as TaskItem;
    const toggleTaskStatus = vi.fn((id: string, _status?: string, date?: Date) => {
      const day = toDateStr(date!, Intl.DateTimeFormat().resolvedOptions().timeZone);
      usePlannerStore.setState({
        items: usePlannerStore
          .getState()
          .items.map((i) => (i.id === id ? ({ ...i, completedDates: [...(i as TaskItem).completedDates!, day] } as TaskItem) : i)),
      });
    });
    const toggleHabitStatus = vi.fn();
    usePlannerStore.setState({
      items: [habit, step('s-1', 'Neck rolls', [today]), step('s-2', 'Hip openers', [yesterday])],
      toggleTaskStatus,
      toggleHabitStatus,
    });
    render(<ItemDetailSections item={habit} conversation="inline" />);

    expect(screen.getByText('Steps')).toBeInTheDocument();
    // Today goes unsaid, and the heading holds no day switcher.
    expect(screen.queryByTestId('step-day-label')).toBeNull();
    expect(screen.queryByTestId('step-day-back')).toBeNull();
    expect(screen.getByTestId('subtask-count')).toHaveTextContent('1/2');

    // Ticking the last open step today writes today's date, never the status.
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    expect(toggleTaskStatus).toHaveBeenCalledWith('s-2', undefined, expect.any(Date));
    expect(toDateStr(toggleTaskStatus.mock.calls[0][2]!, Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(today);
    expect(screen.getByTestId('subtask-count')).toHaveTextContent('2/2');
    expect(screen.getByTestId('subtask-finish-offer')).toHaveTextContent('Last step doneTick Morning stretch for today?');
    expect(toggleHabitStatus).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('subtask-finish-parent'));
    expect(toggleHabitStatus).toHaveBeenCalledWith('habit-1', 'done', undefined, expect.any(Date));
    expect(screen.queryByTestId('subtask-finish-offer')).toBeNull();
  });

  it('shows and ticks the steps of the planner day the habit was opened from', () => {
    seed();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const at = (n: number) => toDateStr(addDays(new Date(), n), tz);
    const habit = {
      type: 'habit',
      id: 'habit-3',
      title: 'Practice Spanish',
      status: 'pending',
      repeatFrequency: 'daily',
      completedDates: [],
      skippedDates: [],
      streak: 0,
    } as unknown as Item;
    const only = { ...TASK, id: 's-7', title: '30 min lesson', parentItemId: 'habit-3', completedDates: [at(0)] } as TaskItem;
    const toggleTaskStatus = vi.fn();
    usePlannerStore.setState({ items: [habit, only], toggleTaskStatus, toggleHabitStatus: vi.fn() });
    const { rerender } = render(<ItemDetailSections item={habit} stepDay={at(-1)} conversation="inline" />);
    expect(screen.getByTestId('step-day-label')).toHaveTextContent('Yesterday');
    expect(screen.getByTestId('subtask-count')).toHaveTextContent('0/1');
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    expect(toDateStr(toggleTaskStatus.mock.calls[0][2]!, tz)).toBe(at(-1));

    // Opened again from today, in the same panel.
    rerender(<ItemDetailSections item={habit} conversation="inline" />);
    expect(screen.queryByTestId('step-day-label')).toBeNull();
    expect(screen.getByTestId('subtask-count')).toHaveTextContent('1/1');
  });

  it('shows a habit’s steps on the days it falls on, opening on its last one', () => {
    seed();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const notToday = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== new Date().getDay());
    const habit = {
      type: 'habit',
      id: 'habit-2',
      title: 'Long run',
      status: 'pending',
      repeatFrequency: 'custom',
      repeatDays: notToday,
      completedDates: [],
      skippedDates: [],
      streak: 0,
    } as unknown as Item;
    const only = { ...TASK, id: 's-9', title: 'Lace up', parentItemId: 'habit-2', completedDates: [] } as TaskItem;
    const toggleTaskStatus = vi.fn((id: string, _s?: string, date?: Date) => {
      usePlannerStore.setState({
        items: usePlannerStore
          .getState()
          .items.map((i) => (i.id === id ? ({ ...i, completedDates: [toDateStr(date!, tz)] } as TaskItem) : i)),
      });
    });
    usePlannerStore.setState({ items: [habit, only], toggleTaskStatus, toggleHabitStatus: vi.fn() });
    render(<ItemDetailSections item={habit} conversation="inline" />);
    // Not today, which it skips: yesterday, its last day.
    expect(screen.getByTestId('step-day-label')).toHaveTextContent('Yesterday');

    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    const ticked = toggleTaskStatus.mock.calls[0][2]!;
    expect(toDateStr(ticked, tz)).toBe(toDateStr(addDays(new Date(), -1), tz));
    expect(screen.getByTestId('subtask-count')).toHaveTextContent('1/1');
    expect(screen.getByTestId('subtask-finish-offer')).toHaveTextContent('Tick Long run for that day?');
  });

  it('reads a stored beacon assignee as AI, in the chip and in the timeline', async () => {
    seed();
    events.rows = [
      {
        id: 'e1',
        itemId: 'item-1',
        itemType: 'task',
        action: 'update',
        payload: { assignee: 'beacon' },
        createdAt: '2026-09-30T10:00:00.000Z',
      },
    ];
    renderSections({ ...TASK, assignee: 'beacon', aiStatus: 'queued' } as TaskItem);

    const block = screen.getByTestId('agent-block');
    expect(within(block).getByText('AI')).toBeInTheDocument();
    expect(within(block).queryByText(/beacon/i)).toBeNull();
    // Changes live in the History chip (Kirby's pick M2), beside the
    // properties rather than in these sections: open it to read them.
    render(<HistoryChip item={{ ...TASK, assignee: 'beacon', aiStatus: 'queued' } as TaskItem} />);
    fireEvent.click(await screen.findByTestId('item-history-chip'));
    expect(await screen.findByText('Assigned to AI')).toBeInTheDocument();
  });
});

describe('the item page', () => {
  it('is one column with no thread while nothing can answer', () => {
    seed(NOTHING_CONNECTED);
    render(<ItemPage />);

    expect(screen.queryByTestId('item-thread')).toBeNull();
    const grid = screen.getByTestId('item-page-editor').nextElementSibling as HTMLElement;
    expect(grid.className).not.toContain('lg:grid-cols');
  });

  it('gives the thread its own column when something can answer', () => {
    seed(CONNECTED_MODEL);
    render(<ItemPage />);

    expect(screen.getByTestId('item-thread')).toBeInTheDocument();
    const grid = screen.getByTestId('item-page-editor').nextElementSibling as HTMLElement;
    expect(grid.className).toContain('lg:grid-cols');
  });
});
