import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * Ask home's content (PR-2 checkpoint C3), rendered: the blank page, the
 * line about what waits on you, the two chips and the static label. The
 * words themselves are pinned in ask-home.test.ts; this pins what the user
 * sees and what a tap does, over the real stores, with only the db layer and
 * the conversation API faked.
 *
 * The clock is fixed (Date only, so timers stay real): 10:00 UTC on
 * 2026-10-02, a morning.
 */

type Ev = { action: string; payload: Record<string, unknown>; createdAt: string };
const hoisted = vi.hoisted(() => ({
  events: {} as Record<string, Ev[]>,
  recordAgentReply: vi.fn(),
}));

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  fetchItemEvents: vi.fn(async (id: string) => hoisted.events[id] ?? []),
  getItemEventsAvailable: () => true,
  recordAgentReply: (...args: unknown[]) => hoisted.recordAgentReply(...args),
  updateItem: vi.fn(async () => {}),
  fetchAgentStates: vi.fn(async () => []),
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

import { AskHome } from '@/components/ai/ask/ask-home';
import { QuestionHintDock } from '@/components/ai/ask/question-hint';
import { AskGreeting } from '@/components/ai/ask/ask-greeting';
import { usePlannerStore } from '@/lib/planner-store';
import { useSessionUserStore } from '@/lib/session-user-store';
import { useRailStore } from '@/lib/rail-store';
import { useAISettingsStore } from '@/lib/ai-settings-store';
import { useUIStore } from '@/lib/ui-store';
import { useNeedsYouStore } from '@/lib/needs-you-store';
import { useProposalStore } from '@/lib/proposal-store';
import { chatTransport } from '@/lib/chat-transport';
import { httpConversationsApi } from '@/lib/conversations-api';
import {
  clearChatState,
  configureConversations,
  conversationsSettled,
} from '@/lib/conversations-store';
import { resetAgentFreshness } from '@/hooks/use-agent-freshness';
import { answerAgentQuestion } from '@/lib/agent-question';
import { seedAI, CONNECTED_MODEL } from './helpers/ai-fixtures';
import { fakeApi, fakeTransport } from './helpers/conversations-fakes';
import type { Item } from '@/lib/planner-types';

const TODAY = '2026-10-02';
const NOW = Date.parse('2026-10-02T10:00:00.000Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

const task = (id: string, over: Record<string, unknown> = {}): Item =>
  ({
    type: 'task',
    id,
    title: id,
    status: 'pending',
    isScheduled: false,
    order: 0,
    completedDates: [],
    startDate: TODAY,
    ...over,
  }) as Item;

const blocked = (id: string, title: string, question: string, at: string) =>
  task(id, { title, assignee: 'openclaw', aiStatus: 'blocked', aiResult: question, aiStatusAt: at });

const ask = (q: string, options: unknown[]): Ev[] => [
  { action: 'agent_question', payload: { question: q, options }, createdAt: ago(5) },
];

function setItems(items: Item[]) {
  usePlannerStore.setState({ items, tasks: items.filter((i) => i.type !== 'habit') } as never);
}

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  if (!('ResizeObserver' in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

let unseed: () => void = () => {};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  configureConversations({ api: fakeApi().api, transport: fakeTransport().transport });
  clearChatState();
  resetAgentFreshness();
  hoisted.recordAgentReply.mockClear();
  for (const k of Object.keys(hoisted.events)) delete hoisted.events[k];
  usePlannerStore.setState({
    items: [],
    tasks: [],
    projects: [],
    routines: [],
    seasons: [],
    goals: [],
    itemTypes: [],
    userTimezone: 'UTC',
    timeFormat: '12h',
    isLoading: false,
    userId: 'u1',
  } as never);
  useSessionUserStore.setState({
    user: { id: 'u1', email: 'k@example.com', displayName: 'Kirby Example', avatarUrl: null },
  });
  useUIStore.setState({ activeDialog: null, displacedItemId: null });
  useRailStore.getState().reset();
  useProposalStore.getState().dismiss();
  unseed = seedAI(CONNECTED_MODEL);
});

afterEach(async () => {
  cleanup();
  await conversationsSettled();
  unseed();
  unseed = () => {};
  configureConversations({ api: httpConversationsApi, transport: chatTransport });
  useUIStore.setState({ activeDialog: null, displacedItemId: null });
  useSessionUserStore.setState({ user: null });
  vi.useRealTimers();
});

const home = () => document.querySelector('[data-ask-home]') as HTMLElement;
const greetingEl = () => home().querySelector('[data-ask-greeting]') as HTMLElement;

/* ── the blank page ──────────────────────────────────────────────────── */

describe('the page', () => {
  it.each(['rail', 'mobile'] as const)('is the frosted field and "Morning, Kirby", with no mark or period (%s)', (variant) => {
    setItems([task('a', { duration: 90 }), task('b')]);
    render(<AskHome variant={variant} />);
    expect(greetingEl()).toHaveTextContent(/^Morning, Kirby$/);
    expect(greetingEl()).toHaveClass('font-serif');
    expect(greetingEl().querySelector('svg')).toBeNull();
    expect(home().querySelector('[data-ask-glow]')).not.toBeNull();
    // Nothing else says anything: no load line, no list, no card.
    expect(home().querySelector('[data-ask-scroller]')).toHaveTextContent(/^Morning, Kirby$/);
  });

  it('drops the name when there is none, and turns at noon', () => {
    useSessionUserStore.setState({ user: null });
    vi.setSystemTime(Date.parse('2026-10-02T12:00:00.000Z'));
    render(<AskHome />);
    expect(greetingEl()).toHaveTextContent(/^Afternoon$/);
  });

  it('draws the relay field under frost, never under an opacity', () => {
    render(<AskHome />);
    const glow = home().querySelector('[data-ask-glow]') as HTMLElement;
    expect(glow.querySelector('[data-relay-field]')).not.toBeNull();
    expect(glow.querySelector('.ask-glow-frost')).not.toBeNull();
    expect(glow.outerHTML).not.toMatch(/opacity/);
  });

  it('keeps its setup-page size, with a period and no mark, where nothing answers yet', () => {
    render(<AskGreeting variant="home" />);
    const el = document.querySelector('[data-ask-greeting="home"]') as HTMLElement;
    expect(el).toHaveTextContent(/^Morning, Kirby\.$/);
    expect(el.querySelector('svg')).toBeNull();
  });
});

/* ── what waits on you ───────────────────────────────────────────────── */

describe('the question hint', () => {
  const DENTIST = blocked('dentist', 'Book the dentist', 'Tue 3pm or Thu 10am?', ago(30));
  const VET = blocked('vet', 'Call the vet', 'Which day?', ago(10));
  const hint = () => screen.queryByTestId('question-hint');
  const inbox = () => useNeedsYouStore.getState().inbox.open;

  afterEach(() => {
    act(() => useNeedsYouStore.setState({ pending: {}, inbox: { open: false, focus: null } }));
  });

  it('is not there while nothing waits', () => {
    render(<AskHome />);
    expect(hint()).toBeNull();
  });

  it('names the one item, or counts them', () => {
    setItems([DENTIST]);
    render(<AskHome />);
    expect(hint()).toHaveTextContent('A question about “Book the dentist”');
    act(() => setItems([DENTIST, VET]));
    expect(hint()).toHaveTextContent('2 questions for you');
  });

  it('waits for fresh data: none over the look-only preview', () => {
    setItems([DENTIST]);
    usePlannerStore.setState({ isLoading: true, isPreview: true } as never);
    try {
      render(<AskHome />);
      expect(hint()).toBeNull();
      act(() => usePlannerStore.setState({ isLoading: false, isPreview: false } as never));
      expect(hint()).not.toBeNull();
    } finally {
      usePlannerStore.setState({ isLoading: false, isPreview: false } as never);
    }
  });

  it.each([
    ['the rail', () => <AskHome />],
    ['the phone', () => <QuestionHintDock />],
  ])('opens the question card and takes an answer (%s)', async (_where, ui) => {
    hoisted.events.dentist = ask('Tue 3pm or Thu 10am?', ['Tue 3pm', 'Thu 10am']);
    setItems([DENTIST]);
    render(ui());
    fireEvent.click(hint()!);
    const card = within(await screen.findByTestId('needs-you-inbox'));
    await waitFor(() => expect(card.getAllByTestId('asker-card-option')).toHaveLength(2));
    const send = card.getByTestId('asker-card-submit');
    expect(send).toHaveAccessibleName('Send answer');
    expect(send).toBeDisabled();
    fireEvent.click(card.getAllByTestId('asker-card-option')[1]);
    expect(send).toBeEnabled();
    fireEvent.click(send);
    expect(useNeedsYouStore.getState().pending.dentist?.text).toBe('Thu 10am');
    // Up while the answer can be taken back.
    expect(card.getByTestId('asker-card-undo')).toBeInTheDocument();
    act(() => useNeedsYouStore.getState().flush());
    expect(hoisted.recordAgentReply).toHaveBeenCalledWith('dentist', 'task', 'Thu 10am');
    await waitFor(() => expect(inbox()).toBe(false));
    expect(hint()).toBeNull();
  });

  it('holds the inbox while it is up, and shuts it when Ask goes', async () => {
    setItems([DENTIST]);
    const { unmount } = render(<AskHome />);
    expect(useNeedsYouStore.getState().hosts).toBe(1);
    act(() => useNeedsYouStore.getState().openInbox('dentist'));
    unmount();
    await waitFor(() => expect(inbox()).toBe(false));
    expect(useNeedsYouStore.getState().hosts).toBe(0);
  });

  it('an answer made over the look-only preview writes nothing, not even the reply', () => {
    setItems([DENTIST]);
    usePlannerStore.setState({ isLoading: true, isPreview: true } as never);
    try {
      expect(answerAgentQuestion(DENTIST, 'Thu 10am')).toBe(false);
      expect(hoisted.recordAgentReply).not.toHaveBeenCalled();
    } finally {
      usePlannerStore.setState({ isLoading: false, isPreview: false } as never);
    }
    expect(answerAgentQuestion(DENTIST, 'Thu 10am')).toBe(true);
    expect(hoisted.recordAgentReply).toHaveBeenCalledWith('dentist', 'task', 'Thu 10am');
  });
});

/* ── chips, the box and its label ────────────────────────────────────── */

describe('the foot', () => {
  it("offers two of today's chips over the box, and the model's name under it", () => {
    setItems([task('old', { startDate: '2026-09-20' })]);
    render(<AskHome />);
    const chips = within(screen.getByTestId('chat-openers')).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['Plan my day', "What's been sitting?"]);
    expect(home().querySelector('[data-ask-composer] textarea')).not.toBeNull();
    expect(within(home()).getByTestId('answerer-label')).toHaveTextContent('GPT-4o mini');
  });

  it('switches between the model and OpenClaw from under the box when both answer', () => {
    unseed();
    unseed = seedAI({ ...CONNECTED_MODEL, openclaw: { gateway: true, agent: true, agentId: 'kirby-1' } });
    render(<AskHome />);
    const sw = within(home()).getByTestId('answerer-switch');
    const model = within(sw).getByTestId('answerer-switch-model');
    const claw = within(sw).getByTestId('answerer-switch-openclaw');
    expect(model).toHaveTextContent('GPT-4o mini');
    expect(model).toHaveAttribute('aria-pressed', 'true');
    expect(claw).toHaveTextContent('OpenClaw · kirby-1');
    fireEvent.click(claw);
    expect(useAISettingsStore.getState().chatTarget).toBe('openclaw');
    expect(within(home()).getByTestId('answerer-switch-openclaw')).toHaveAttribute('aria-pressed', 'true');
    expect(within(home()).queryByTestId('answerer-label')).toBeNull();
  });

  it('keeps a plain label when only one answers', () => {
    render(<AskHome />);
    expect(within(home()).queryByTestId('answerer-switch')).toBeNull();
  });

  it('turns to tomorrow in the evening', () => {
    vi.setSystemTime(Date.parse('2026-10-02T19:00:00.000Z'));
    render(<AskHome />);
    const chips = within(screen.getByTestId('chat-openers')).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['Plan tomorrow', 'Review today']);
  });

  // Both homes: the rail's foot (chips and box) and the phone's (chips only;
  // the dock's bar is its box) keep the same scroll cue.
  it.each(['rail', 'mobile'] as const)('rules its top only while something scrolls beneath it, with no mask or fade (%s)', (variant) => {
    // jsdom lays nothing out: the box's geometry is set by hand, and a
    // ResizeObserver that reports on demand stands in for the browser's.
    const RealRO = globalThis.ResizeObserver;
    const observers: (() => void)[] = [];
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        observers.push(() => cb([], this as unknown as ResizeObserver));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      render(<AskHome variant={variant} />);
      const scroller = home().querySelector('[data-ask-scroller]') as HTMLElement;
      const foot = home().querySelector('[data-ask-foot]') as HTMLElement;
      const geometry = { scrollHeight: 300, clientHeight: 400 };
      for (const key of ['scrollHeight', 'clientHeight'] as const) {
        Object.defineProperty(scroller, key, { configurable: true, get: () => geometry[key] });
      }
      const resized = () => act(() => observers.forEach((fire) => fire()));

      // Everything fits: no rule, but its 1px is there, so the chips never move.
      resized();
      expect(foot).not.toHaveAttribute('data-scrolls-beneath');
      expect(foot).toHaveClass('border-t', 'border-transparent');

      // A fifth card grows the sections past the box: the rule shows.
      geometry.scrollHeight = 700;
      resized();
      expect(foot).toHaveAttribute('data-scrolls-beneath', 'true');
      expect(foot).toHaveClass('border-t', 'border-border');

      // Scrolled to the end, nothing is beneath it any more; scrolled back, it is.
      scroller.scrollTop = 300;
      fireEvent.scroll(scroller);
      expect(foot).not.toHaveAttribute('data-scrolls-beneath');
      scroller.scrollTop = 120;
      fireEvent.scroll(scroller);
      expect(foot).toHaveAttribute('data-scrolls-beneath', 'true');

      // A rule, never a mask or an opacity: either would dim a lime mark under it.
      for (const el of [foot, scroller]) {
        expect(el.className).not.toMatch(/mask|opacity|fade/);
        expect(el.getAttribute('style') ?? '').not.toMatch(/mask|opacity/);
      }
    } finally {
      globalThis.ResizeObserver = RealRO;
    }
  });
});

/* ── freshness ───────────────────────────────────────────────────────── */

describe('freshness', () => {
  it('reads the agent states on showing', async () => {
    const db = await import('@/lib/db');
    vi.mocked(db.fetchAgentStates).mockClear();
    render(<AskHome />);
    expect(db.fetchAgentStates).toHaveBeenCalledTimes(1);
  });
});
