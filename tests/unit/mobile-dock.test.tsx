import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

/**
 * The phone dock as the iPhone app lays it out (mobile web round 3): the
 * capture bar (the dock's omnibar as a capsule, with the braindump count that
 * opens the braindump sheet), the Today · Ask · Organize tab pill, the Search
 * circle, and the fold to one row.
 *
 * The tab pill carries `data-tour="mode-card"`, the onboarding tour's phone
 * spotlight, and `data-surface`, which the e2e helper `switchMobileTab` reads.
 *
 * The toast anchor is here for the other reason a dock change could go quietly
 * wrong: the undo toast is placed from a measurement of the dock.
 */

vi.mock('@/lib/db', () => ({
  fetchItems: vi.fn(async () => []),
  fetchProjects: vi.fn(async () => []),
  fetchItemTypes: vi.fn(async () => []),
  fetchRoutines: vi.fn(async () => []),
  fetchSeasons: vi.fn(async () => []),
  fetchGoals: vi.fn(async () => []),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({
  createClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  })),
}));
// The omnibar's command context reaches for the router.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

import { MobileBottomDock } from '@/components/mobile/mobile-bottom-dock';
import { Omnibar } from '@/components/sidebar/omnibar';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { chatTransport } from '@/lib/chat-transport';
import { httpConversationsApi } from '@/lib/conversations-api';
import {
  clearChatState,
  configureConversations,
  conversationsSettled,
  useConversationsStore,
} from '@/lib/conversations-store';
import { useRailStore } from '@/lib/rail-store';
import { useUIStore } from '@/lib/ui-store';
import {
  AI_HIDDEN,
  CONNECTED_MODEL,
  KEY_TURNED_DOWN,
  NOTHING_CONNECTED,
  OPENCLAW_CHAT,
  seedAI,
  type SeedAI,
} from './helpers/ai-fixtures';
import { fakeApi, fakeTransport, flush, hangs, type FakeTransport } from './helpers/conversations-fakes';

/** Where the stubbed layout puts the dock's top edge, in a 800px-tall viewport. */
const DOCK_TOP = 724;
const VIEWPORT_HEIGHT = 800;

const realGetBoundingClientRect = Element.prototype.getBoundingClientRect;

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

  window.innerHeight = VIEWPORT_HEIGHT;
  // jsdom lays nothing out, so every rect is zero. Giving ONLY the dock's outer
  // box a top is what makes the anchor assertion below meaningful: if the ref
  // ever slides onto an inner element, the published value changes.
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
    const top = this.getAttribute('data-testid') === 'mobile-dock' ? DOCK_TOP : 0;
    return { top, bottom: VIEWPORT_HEIGHT, left: 0, right: 0, width: 0, height: 0, x: 0, y: top };
  } as Element['getBoundingClientRect'];
});

// Restored rather than left patched: vitest's per-file environment contains the
// blast radius today, but a prototype this broad outliving its file is the kind
// of thing that makes an unrelated suite fail mysteriously once environments are
// ever shared.
afterAll(() => {
  Element.prototype.getBoundingClientRect = realGetBoundingClientRect;
});

/**
 * A connected model by default: most of this file is about the chat tab and
 * the routes to it, which exist only while something can answer. The cases
 * about the gate itself re-seed.
 */
let unseed: () => void = () => {};
beforeEach(() => {
  useMobileNavStore.setState({ activeTab: 'today', braindumpOpen: false });
  useRailStore.getState().reset();
  unseed = seedAI(CONNECTED_MODEL);
  document.documentElement.style.removeProperty('--toast-bottom');
});
afterEach(() => {
  cleanup();
  unseed();
});

const pill = () => screen.getByTestId('mobile-tab-pill');
const askKey = () => screen.queryByTestId('mobile-tab-chat');
/** The AI's mark on the Ask key (components/ai/ask-mark.tsx). */
const askMark = () => askKey()?.querySelector('[data-ask-mark]') ?? null;

describe('the icon tabs', () => {
  it('shows Braindump, Today and Ask as label-less icons, with the one you are on selected', () => {
    render(<MobileBottomDock />);
    expect(pill()).toHaveAttribute('data-surface', 'today');
    expect(pill()).toHaveAttribute('data-tabs', '3');
    const order = [...pill().querySelectorAll('[data-testid^="mobile-tab-"]:not([data-testid="mobile-tab-plate"])')].map((e) => e.getAttribute('data-testid'));
    expect(order).toEqual(['mobile-tab-add', 'mobile-tab-braindump', 'mobile-tab-today', 'mobile-tab-chat']);
    expect(screen.getByTestId('mobile-tab-today')).toHaveAttribute('aria-current', 'page');
    // Named for assistive tech, but no words on screen: the bar is icons only.
    expect(askKey()).toHaveAccessibleName('Ask');
    expect(askKey()).toHaveTextContent('');
    expect(askKey()).not.toHaveAttribute('aria-current');
    expect(screen.getByTestId('mobile-tab-braindump')).toHaveAccessibleName('Braindump');
    // Search and Organize have no tab: the field searches, Organize is a top key.
    expect(screen.queryByTestId('mobile-tab-search')).toBeNull();
    expect(screen.queryByTestId('mobile-tab-organize')).toBeNull();
  });

  it('opens the Braindump page from its tab, and lights it while it is up', () => {
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-tab-braindump'));
    expect(useMobileNavStore.getState().braindumpOpen).toBe(true);
    expect(screen.getByTestId('mobile-tab-braindump')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('mobile-tab-today')).not.toHaveAttribute('aria-current');
    fireEvent.click(screen.getByTestId('mobile-tab-today'));
    expect(useMobileNavStore.getState().braindumpOpen).toBe(false);
  });

  it('switches tab when a finger scrubs along the bar and lifts', () => {
    render(<MobileBottomDock />);
    const nav = pill();
    const at = (id: string) => {
      const el = screen.getByTestId(`mobile-tab-${id}`) as HTMLElement;
      Object.defineProperty(el, 'offsetLeft', { configurable: true, value: { braindump: 60, today: 140, chat: 220 }[id] });
      Object.defineProperty(el, 'offsetWidth', { configurable: true, value: 56 });
    };
    ['braindump', 'today', 'chat'].forEach(at);
    nav.getBoundingClientRect = () => ({ left: 0, top: 0, right: 320, bottom: 52, width: 320, height: 52, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(screen.getByTestId('mobile-tab-today'), { isPrimary: true, pointerId: 1, clientX: 168 });
    fireEvent.pointerMove(nav, { isPrimary: true, pointerId: 1, clientX: 210 });
    fireEvent.pointerMove(nav, { isPrimary: true, pointerId: 1, clientX: 248 });
    expect(screen.getByTestId('mobile-tab-chat')).toHaveAttribute('aria-current', 'page');
    fireEvent.pointerUp(nav, { isPrimary: true, pointerId: 1, clientX: 248 });
    expect(useMobileNavStore.getState().activeTab).toBe('chat');
  });

  it("is the tour's spotlight on the phone, at every mobile step", () => {
    // onboarding-tour.tsx `tourSpotlightSelector`: renamed, every phone step
    // would draw a plain scrim with nothing lit, the AI card's included.
    render(<MobileBottomDock />);
    expect(pill()).toHaveAttribute('data-tour', 'mode-card');
    expect(document.querySelectorAll('[data-tour="mode-card"]')).toHaveLength(1);
  });

  it('switches tab on a tap, and says the braindump sheet is on screen while it is', () => {
    render(<MobileBottomDock />);
    fireEvent.click(askKey()!);
    expect(useMobileNavStore.getState().activeTab).toBe('chat');
    expect(pill()).toHaveAttribute('data-surface', 'chat');

    fireEvent.click(screen.getByTestId('mobile-tab-today'));
    act(() => useMobileNavStore.getState().setBraindumpOpen(true));
    expect(pill()).toHaveAttribute('data-surface', 'braindump');
  });

  it('calls it Ask whoever answers: the label under the bar names the answerer (D11)', () => {
    unseed();
    unseed = seedAI(OPENCLAW_CHAT);
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);

    expect(askKey()).toHaveAccessibleName('Ask');
    expect(screen.getByTestId('answerer-label')).toHaveTextContent('OpenClaw · kirby-1');
  });

  it("wears Ask's one-ink mark on the Ask key, not the lit aurora", () => {
    render(<MobileBottomDock />);
    expect(askMark()).toHaveAttribute('data-tone', 'ink');
    expect(askMark()).not.toHaveAttribute('data-lit');
  });

  it.each<[string, SeedAI | undefined]>([
    ['the account has said No AI', AI_HIDDEN],
    ['the gate has not answered', undefined],
  ])('has no Ask key, and never says it is on Ask, while it is not offered: %s', (_, s) => {
    unseed();
    unseed = seedAI(s);
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);

    // The shell shows Today for this stored tab in the same frame; the pill
    // and the bar agree with what is on screen, not with the stale store.
    expect(pill()).toHaveAttribute('data-surface', 'today');
    expect(askKey()).toBeNull();
    expect(screen.queryByTestId('chat-dock-input')).toBeNull();
    expect(screen.getByTestId('omnibar-input')).toBeInTheDocument();
  });

  // No model connected (the gate only invites): the phone stays quiet, with
  // three tabs, centered, and no Ask. Settings is where a model is connected.
  it('has two tabs and no Ask while no model is connected', () => {
    unseed();
    unseed = seedAI(NOTHING_CONNECTED);
    render(<MobileBottomDock />);

    expect(pill()).toHaveAttribute('data-tabs', '2');
    expect(askKey()).toBeNull();
    expect(screen.getByTestId('mobile-tab-braindump')).toBeInTheDocument();
  });

  // A model is connected but its key was turned down: the Ask tab holds the
  // fix home, named for it, in the unlit mark the desktop's key wears. The bar
  // stays the omnibar: there is no conversation to type into, and capture
  // still belongs to it.
  it('names the fix home while the gate offers the fix, and keeps the omnibar there', () => {
    unseed();
    unseed = seedAI(KEY_TURNED_DOWN);
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);

    expect(pill()).toHaveAttribute('data-surface', 'chat');
    expect(askKey()).toHaveAccessibleName('Fix AI');
    expect(askMark()).toHaveAttribute('data-tone', 'aurora');
    expect(askMark()).toHaveAttribute('data-lit', 'false');
    expect(screen.getByTestId('omnibar-input')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-dock-input')).toBeNull();
    expect(screen.queryByTestId('answerer-label')).toBeNull();
  });
});

describe('the capture bar', () => {
  it('is the dock omnibar, as the capsule, naming the tab it adds to', () => {
    render(<MobileBottomDock />);
    expect(screen.getByTestId('omnibar-input')).toHaveAttribute('placeholder', 'Add to Today');
    expect(document.querySelector('[data-omnibar-variant="dock"]')).not.toBeNull();
    act(() => useMobileNavStore.getState().setBraindumpOpen(true));
    expect(screen.getByTestId('omnibar-input')).toHaveAttribute('placeholder', 'Add to Braindump');
  });

  it('opens no panel on focus alone, only from the first letter (P1)', () => {
    render(<MobileBottomDock />);
    fireEvent.focus(screen.getByTestId('omnibar-input'));
    expect(screen.queryByTestId('omnibar-panel')).toBeNull();
    fireEvent.change(screen.getByTestId('omnibar-input'), { target: { value: 'd' } });
    expect(screen.getByTestId('omnibar-panel')).toBeInTheDocument();
  });

  it('adds to the tab it is on, and offers the other one under it', () => {
    render(<MobileBottomDock />);
    const input = screen.getByTestId('omnibar-input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'dentist' } });
    expect(screen.getByTestId('omnibar-add-row')).toHaveTextContent('Add to Today “dentist”');
    expect(screen.getByTestId('omnibar-add-other-row')).toHaveTextContent('Add to Braindump');
  });

  it('folds the tab row away while the field has the caret (K1)', () => {
    render(<MobileBottomDock />);
    const dockEl = screen.getByTestId('mobile-dock');
    fireEvent.click(screen.getByTestId('mobile-tab-add'));
    expect(dockEl).toHaveAttribute('data-typing');
    act(() => screen.getByTestId('omnibar-input').blur());
    expect(dockEl).not.toHaveAttribute('data-typing');
  });

  it('leads with the grey + key, and shows the ↵ keycap only while there is text', () => {
    render(<MobileBottomDock />);
    expect(screen.getByTestId('mobile-plus-key')).toBeInTheDocument();
    expect(screen.queryByTestId('omnibar-enter-key')).toBeNull();

    const input = screen.getByTestId('omnibar-input');
    fireEvent.change(input, { target: { value: 'call the bank' } });
    const key = screen.getByTestId('omnibar-enter-key');
    expect(key).toHaveAccessibleName('Enter');
    // Desktop's raised keycap on its lime skirt.
    expect(key.className).toContain('key-main');

    // A tap on it is Enter, on the field itself.
    const heard = vi.fn();
    input.addEventListener('keydown', (e) => heard((e as KeyboardEvent).key));
    fireEvent.click(key);
    expect(heard).toHaveBeenCalledWith('Enter');
  });

  it('no longer carries the braindump count, which moved to the top-left key', () => {
    render(<MobileBottomDock />);
    expect(screen.queryByTestId('mobile-braindump-count')).toBeNull();
  });
});

describe('the omnibar in the dock', () => {
  /** The phone's panel opens from the first letter (P1). */
  const openPanel = () => fireEvent.focus(screen.getByTestId('omnibar-input'));

  it('keeps the route to chat that a phone still has', async () => {
    render(<MobileBottomDock />);
    openPanel();
    fireEvent.change(screen.getByTestId('omnibar-input'), { target: { value: 'plan my day' } });

    // The row is the only route from typed text to chat on a phone: there is
    // no ⌘Enter, and the mode card carries no query.
    expect(await screen.findByText(/Ask AI/)).toBeInTheDocument();
  });

  it('offers neither route while nothing can answer', async () => {
    unseed();
    unseed = seedAI(NOTHING_CONNECTED);
    render(<MobileBottomDock />);
    openPanel();

    fireEvent.change(screen.getByTestId('omnibar-input'), { target: { value: 'plan my day' } });

    // Something renders for the typed text (the add row), so an absent Ask row
    // is the gate, not an empty panel.
    await waitFor(() => expect(screen.queryAllByText(/plan my day/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/Ask AI|Ask OpenClaw/)).toBeNull();
  });

  it('is the same panel desktop gets', async () => {
    render(<Omnibar />);
    openPanel();

    expect(await screen.findByText(/\? chat/)).toBeInTheDocument();
  });

  it('hands the bar to the chat composer on the chat tab', () => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);

    // Swapped, not removed. Phase 2 gated the omnibar off this tab and left the
    // well holding a 44px card and ~300px of nothing, which read as chrome that
    // had failed to load; the composer that used to sit at the foot of the
    // conversation fills the row instead.
    expect(screen.queryByTestId('omnibar-input')).toBeNull();
    expect(screen.getByTestId('chat-dock-input')).toBeInTheDocument();
    expect(document.querySelector('[data-dock-surface]')?.className).not.toContain('w-fit');
  });

  it('names the field after whoever is answering, and says who that is under it', () => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);

    expect(screen.getByTestId('chat-dock-input')).toHaveAttribute(
      'placeholder',
      'Ask about your day'
    );
    expect(screen.getByTestId('answerer-label')).toHaveTextContent('GPT-4o mini');
  });

  it('shows no answerer label off the Ask tab', () => {
    render(<MobileBottomDock />);
    expect(screen.queryByTestId('answerer-label')).toBeNull();
  });
});

describe('the chat composer in the dock', () => {
  const input = () => screen.getByTestId('chat-dock-input') as HTMLTextAreaElement;
  /** The real conversations store over fakes: a send is a turn this sees. */
  let transport: FakeTransport;

  beforeEach(() => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    transport = fakeTransport();
    configureConversations({ api: fakeApi().api, transport: transport.transport });
    clearChatState();
  });

  afterEach(async () => {
    await conversationsSettled();
    configureConversations({ api: httpConversationsApi, transport: chatTransport });
  });

  it('sends on Enter and clears, and newlines on Shift+Enter', async () => {
    render(<MobileBottomDock />);

    fireEvent.change(input(), { target: { value: 'plan my afternoon' } });
    fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true });
    await act(() => flush());
    expect(transport.inputs).toEqual([]);
    expect(input().value).toBe('plan my afternoon');

    fireEvent.keyDown(input(), { key: 'Enter' });
    await act(() => flush());
    // At Ask home: a new conversation, pushed on the phone's stack.
    expect(transport.inputs.map((i) => i.message)).toEqual(['plan my afternoon']);
    const top = useRailStore.getState().stacks.phone.at(-1);
    expect(top).toEqual({ kind: 'conversation', id: transport.inputs[0].conversationId });
    expect(useRailStore.getState().stacks.desktop).toEqual([]);
    expect(input().value).toBe('');
  });

  it('lets an IME keep Enter for committing its candidate', async () => {
    render(<MobileBottomDock />);

    fireEvent.change(input(), { target: { value: 'こんにち' } });
    fireEvent.keyDown(input(), { key: 'Enter', isComposing: true });
    await act(() => flush());

    expect(transport.inputs).toEqual([]);
    expect(input().value).toBe('こんにち');
  });

  it('will not send whitespace, and stands down mid-stream', async () => {
    // A reply still arriving in the conversation the dock is bound to.
    const reply = hangs();
    transport.next = reply.run;
    const id = useConversationsStore.getState().newDraft();
    useRailStore.getState().push('phone', { kind: 'conversation', id });
    void useConversationsStore.getState().send(id, 'earlier');
    render(<MobileBottomDock />);

    fireEvent.change(input(), { target: { value: '   ' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    await act(() => flush());
    expect(transport.inputs.map((i) => i.message)).toEqual(['earlier']);
    expect(input()).toBeDisabled();

    await act(async () => {
      reply.release('done');
      await flush();
    });
    expect(input()).not.toBeDisabled();
  });

  it('shows the send button only once there is something to send', () => {
    render(<MobileBottomDock />);
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();

    fireEvent.change(input(), { target: { value: 'hi' } });
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('offers a mic key while the field is empty, where the browser can listen', () => {
    class FakeRecognition {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      static last: FakeRecognition | null = null;
      constructor() {
        FakeRecognition.last = this;
      }
      start() {}
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    const w = window as unknown as { webkitSpeechRecognition?: unknown };
    w.webkitSpeechRecognition = FakeRecognition;
    try {
      render(<MobileBottomDock />);
      fireEvent.change(input(), { target: { value: 'what is' } });
      // Text wins the slot: ↵, no mic.
      expect(screen.queryByTestId('chat-mic')).toBeNull();
      fireEvent.change(input(), { target: { value: '' } });
      fireEvent.click(screen.getByRole('button', { name: 'Speak your question' }));
      expect(screen.getByRole('button', { name: 'Stop listening' })).toHaveAttribute('aria-pressed', 'true');

      act(() => {
        FakeRecognition.last!.onresult!({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'move gym to Friday' } }] });
      });
      expect(input().value).toBe('move gym to Friday');
      // Still listening, so the key stays the stop key rather than ↵.
      expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Stop listening' }));
      expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
    } finally {
      delete w.webkitSpeechRecognition;
    }
  });

  it('shows no mic key where the browser cannot listen', () => {
    render(<MobileBottomDock />);
    expect(screen.queryByTestId('chat-mic')).toBeNull();
  });

  // A connect on the setup page lights the gate before it pops the phone's
  // stack home (connect-ai.tsx's `succeed` runs after the store's write), so
  // for that moment the dock sees Ask over whatever the stack kept from
  // before. Nobody arrived: no caret, no keyboard over "It works.".
  it('takes no caret when the setup page turns into Ask under it, whatever the stack kept', async () => {
    unseed();
    unseed = seedAI(NOTHING_CONNECTED);
    const id = useConversationsStore.getState().newDraft();
    useRailStore.getState().push('phone', { kind: 'conversation', id });
    render(<MobileBottomDock />);
    expect(screen.queryByTestId('chat-dock-input')).toBeNull();

    act(() => {
      seedAI(CONNECTED_MODEL);
    });
    await act(() => new Promise((r) => setTimeout(r, 0)));

    expect(input()).toBeInTheDocument();
    expect(document.activeElement).not.toBe(input());
    expect(useRailStore.getState().pendingFocus).toBeNull();
  });

  it('still takes it arriving on Ask from another tab over that stack', async () => {
    useMobileNavStore.setState({ activeTab: 'today' });
    const id = useConversationsStore.getState().newDraft();
    useRailStore.getState().push('phone', { kind: 'conversation', id });
    render(<MobileBottomDock />);

    act(() => useMobileNavStore.getState().setActiveTab('chat'));
    await waitFor(() => expect(document.activeElement).toBe(input()));
  });

  it("follows the top of the phone's stack: the binding, its wording, and its own half-typed text", () => {
    const rail = () => useRailStore.getState();
    render(<MobileBottomDock />);
    fireEvent.change(input(), { target: { value: 'for home' } });

    const id = useConversationsStore.getState().newDraft();
    act(() => rail().push('phone', { kind: 'conversation', id }));
    // A new chat has nothing to reply to yet.
    expect(input()).toHaveAttribute('placeholder', 'Ask anything…');
    expect(input().value).toBe('');
    fireEvent.change(input(), { target: { value: 'for the chat' } });

    act(() => rail().push('phone', { kind: 'item', itemId: 'i1' }));
    expect(input()).toHaveAttribute('placeholder', 'Ask about this item…');
    expect(input().value).toBe('');

    act(() => rail().back('phone'));
    expect(input().value).toBe('for the chat');
    act(() => rail().back('phone'));
    expect(input().value).toBe('for home');
    expect(input()).toHaveAttribute('placeholder', 'Ask about your day');
  });

  it('keeps every draft through a trip to Today, which swaps the bar for the omnibar', () => {
    const id = useConversationsStore.getState().newDraft();
    useRailStore.getState().push('phone', { kind: 'conversation', id });
    render(<MobileBottomDock />);
    fireEvent.change(input(), { target: { value: 'half a thought' } });

    act(() => useMobileNavStore.setState({ activeTab: 'today' }));
    expect(screen.queryByTestId('chat-dock-input')).toBeNull();
    act(() => useMobileNavStore.setState({ activeTab: 'chat' }));
    expect(input().value).toBe('half a thought');
    expect(useRailStore.getState().stacks.phone).toEqual([{ kind: 'conversation', id }]);
  });

  it("says Reply… under a conversation that has something to reply to", async () => {
    const id = useConversationsStore.getState().newDraft();
    await useConversationsStore.getState().send(id, 'earlier');
    useRailStore.getState().push('phone', { kind: 'conversation', id });
    render(<MobileBottomDock />);
    expect(input()).toHaveAttribute('placeholder', 'Reply…');
    expect(screen.getByTestId('answerer-label')).toHaveTextContent('GPT-4o mini');
  });
});

describe('the toast anchor', () => {
  it('publishes the dock’s own top edge, not an inner row’s', () => {
    render(<MobileBottomDock />);

    // innerHeight − top + 8. Measured rather than assumed is the whole point:
    // this dock shed ~55px in the redesign and the toast followed it for free.
    expect(document.documentElement.style.getPropertyValue('--toast-bottom')).toBe(
      `${VIEWPORT_HEIGHT - DOCK_TOP + 8}px`
    );
  });
});

describe('the field tucked behind the + key', () => {
  const dock = () => screen.getByTestId('mobile-dock');
  const field = () => screen.getByTestId('omnibar-input');

  it('rests tucked on Today, with the + key in the tab row', () => {
    render(<MobileBottomDock />);
    expect(dock()).toHaveAttribute('data-folded');
    expect(screen.getByTestId('mobile-field-fold')).toHaveAttribute('inert');
    expect(screen.getByTestId('mobile-tab-add')).not.toHaveAttribute('aria-hidden');
  });

  it('stays tucked as Today scrolls', () => {
    render(<MobileBottomDock />);
    const under = document.createElement('div');
    under.setAttribute('data-m-under', '');
    document.body.appendChild(under);
    for (const y of [0, 160, 20]) {
      act(() => {
        under.scrollTop = y;
        under.dispatchEvent(new Event('scroll'));
      });
      expect(dock()).toHaveAttribute('data-folded');
    }
    under.remove();
  });

  it('opens the field with the caret in it from the + key', () => {
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-tab-add'));
    expect(dock()).not.toHaveAttribute('data-folded');
    expect(document.activeElement).toBe(field());
  });

  it('keeps the + key in the row, filled, while the field is open', () => {
    render(<MobileBottomDock />);
    const add = screen.getByTestId('mobile-tab-add');
    expect(add).not.toHaveAttribute('data-lit');
    fireEvent.click(add);
    expect(add).not.toHaveAttribute('aria-hidden');
    expect(add).toHaveAttribute('data-lit');
    expect(add).toHaveAttribute('aria-pressed', 'true');
  });

  it('tucks an empty field away from the filled + key', () => {
    render(<MobileBottomDock />);
    const add = screen.getByTestId('mobile-tab-add');
    fireEvent.click(add);
    fireEvent.click(add);
    expect(dock()).toHaveAttribute('data-folded');
    expect(add).not.toHaveAttribute('data-lit');
  });

  it('puts the caret back, never tucking, when the field holds text', () => {
    render(<MobileBottomDock />);
    const add = screen.getByTestId('mobile-tab-add');
    fireEvent.click(add);
    fireEvent.change(field(), { target: { value: 'half a thought' } });
    act(() => field().blur());
    fireEvent.click(add);
    expect(dock()).not.toHaveAttribute('data-folded');
    expect(document.activeElement).toBe(field());
  });

  it('does not clip the open field, where the results panel opens upward out of it', () => {
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-tab-add'));
    const fold = screen.getByTestId('mobile-field-fold');
    expect(fold.firstElementChild).not.toHaveClass('overflow-hidden');
    expect(fold.firstElementChild).toHaveClass('m-field-clip');
  });

  it('tucks away again when a finger lands outside it with the field empty', () => {
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-tab-add'));
    fireEvent.pointerDown(document.body);
    expect(dock()).toHaveAttribute('data-folded');
  });

  it('keeps the field open while a press lands inside the dock', () => {
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-tab-add'));
    fireEvent.pointerDown(field());
    expect(dock()).not.toHaveAttribute('data-folded');
  });

  it('never tucks away text in the field', () => {
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-tab-add'));
    fireEvent.change(field(), { target: { value: 'half a thought' } });
    fireEvent.pointerDown(document.body);
    act(() => field().blur());
    expect(dock()).not.toHaveAttribute('data-folded');
  });

  it('keeps text it held when the Braindump sheet closes over it', () => {
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-tab-add'));
    fireEvent.change(field(), { target: { value: 'half a thought' } });
    act(() => useMobileNavStore.setState({ braindumpOpen: true }));
    act(() => useMobileNavStore.setState({ braindumpOpen: false }));
    expect(dock()).not.toHaveAttribute('data-folded');
  });

  it('tucks back an empty field when the Braindump sheet closes', () => {
    useMobileNavStore.setState({ braindumpOpen: true });
    render(<MobileBottomDock />);
    act(() => useMobileNavStore.setState({ braindumpOpen: false }));
    expect(dock()).toHaveAttribute('data-folded');
  });

  it('opens for a focus request from elsewhere', () => {
    render(<MobileBottomDock />);
    act(() => useUIStore.getState().focusOmnibar());
    expect(dock()).not.toHaveAttribute('data-folded');
    expect(document.activeElement).toBe(field());
  });

  it('shows the field on the Ask tab', () => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);
    expect(dock()).not.toHaveAttribute('data-folded');
  });

  it('tucks the field on the Braindump page as on Today', () => {
    useMobileNavStore.setState({ braindumpOpen: true });
    render(<MobileBottomDock />);
    expect(dock()).toHaveAttribute('data-folded');
  });

  it('keeps the + on Ask, lit, and puts the caret in the composer from it', async () => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);
    const add = screen.getByTestId('mobile-tab-add');
    expect(add).toHaveAttribute('data-lit');
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.click(add);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('chat-dock-input')));
  });
});
