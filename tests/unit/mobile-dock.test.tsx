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

import { useToastBottom } from '@/hooks/use-toast-anchor';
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
    expect(order).toEqual(['mobile-tab-braindump', 'mobile-tab-today', 'mobile-tab-chat']);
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
    // The plate snaps onto the tab it was lifted over.
    expect(screen.getByTestId('mobile-tab-plate')).not.toHaveAttribute('data-scrub');
    expect(screen.getByTestId('mobile-tab-plate').style.transform).toContain('220px');
  });

  it('snaps the plate back onto the tab it was lifted over, even the one on screen', () => {
    render(<MobileBottomDock />);
    const nav = pill();
    const today = screen.getByTestId('mobile-tab-today') as HTMLElement;
    Object.defineProperty(today, 'offsetLeft', { configurable: true, value: 140 });
    Object.defineProperty(today, 'offsetWidth', { configurable: true, value: 56 });
    nav.getBoundingClientRect = () => ({ left: 0, top: 0, right: 320, bottom: 52, width: 320, height: 52, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(today, { isPrimary: true, pointerId: 1, clientX: 150 });
    fireEvent.pointerMove(nav, { isPrimary: true, pointerId: 1, clientX: 170 });
    fireEvent.pointerUp(nav, { isPrimary: true, pointerId: 1, clientX: 170 });
    expect(screen.getByTestId('mobile-tab-plate').style.transform).toContain('translate(140px');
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
    expect(screen.getByTestId('omnibar-input')).toHaveAttribute('placeholder', 'Add to Today or search');
    expect(document.querySelector('[data-omnibar-variant="dock"]')).not.toBeNull();
    act(() => useMobileNavStore.getState().setBraindumpOpen(true));
    expect(screen.getByTestId('omnibar-input')).toHaveAttribute('placeholder', 'Add to Braindump or search');
  });

  it('opens no panel on focus alone, only from the first letter (P1)', () => {
    render(<MobileBottomDock />);
    fireEvent.focus(screen.getByTestId('omnibar-input'));
    expect(screen.queryByTestId('omnibar-panel')).toBeNull();
    fireEvent.change(screen.getByTestId('omnibar-input'), { target: { value: 'd' } });
    expect(screen.getByTestId('omnibar-panel')).toBeInTheDocument();
  });

  it('opens commands from the / key, and takes them back out from the chip', () => {
    render(<MobileBottomDock />);
    const input = screen.getByTestId('omnibar-input') as HTMLInputElement;
    const chip = () => screen.getByTestId('omnibar-commands-chip');
    fireEvent.click(screen.getByTestId('omnibar-slash-key'));
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('/');
    expect(screen.getByTestId('omnibar-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('omnibar-slash-key')).toBeNull();
    expect(chip()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip());
    expect(input.value).toBe('');
    expect(chip()).toHaveAttribute('aria-pressed', 'false');
    // Ordinary words are never replaced: the chip is out of reach.
    fireEvent.change(input, { target: { value: 'dentist' } });
    expect(chip().parentElement).toHaveAttribute('inert');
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
    act(() => screen.getByTestId('omnibar-input').focus());
    expect(dockEl).toHaveAttribute('data-typing');
    act(() => screen.getByTestId('omnibar-input').blur());
    expect(dockEl).not.toHaveAttribute('data-typing');
  });

  it('leads with the grey + key, and lights the ↵ keycap only while there is text', () => {
    render(<MobileBottomDock />);
    expect(screen.getByTestId('mobile-plus-key')).toBeInTheDocument();
    // Quiet with nothing typed: there, so the open field's keys keep one
    // line (Kirby, 2026-12-25), but it does nothing and is hidden at rest.
    const idle = screen.getByTestId('omnibar-enter-key');
    expect(idle).toBeDisabled();
    expect(idle).toHaveAttribute('data-idle');

    const input = screen.getByTestId('omnibar-input');
    fireEvent.change(input, { target: { value: 'call the bank' } });
    const key = screen.getByTestId('omnibar-enter-key');
    expect(key).toBeEnabled();
    expect(key).not.toHaveAttribute('data-idle');
    expect(key).toHaveAccessibleName('Enter');
    // Desktop's raised keycap on its lime skirt.
    expect(key.className).toContain('key-main');

    // A tap on it is Enter, on the field itself.
    const heard = vi.fn();
    input.addEventListener('keydown', (e) => heard((e as KeyboardEvent).key));
    fireEvent.click(key);
    expect(heard).toHaveBeenCalledWith('Enter');
  });

  it('says where ↵ adds in a chip, and a tap sends this add to the other place', () => {
    render(<MobileBottomDock />);
    const input = screen.getByTestId('omnibar-input');
    act(() => input.focus());
    const chip = screen.getByTestId('omnibar-dest-chip');
    expect(chip).toHaveTextContent('Today');
    expect(input).toHaveAttribute('placeholder', 'Add to Today or search');
    // Nothing spins on mount; the flip spins the new glyph in (C4).
    expect(chip.querySelector('[data-chip-in]')).toBeNull();
    fireEvent.click(chip);
    expect(screen.getByTestId('omnibar-dest-chip')).toHaveTextContent('Braindump');
    expect(screen.getByTestId('omnibar-dest-chip').querySelector('[data-chip-in="glyph"]')).not.toBeNull();
    expect(input).toHaveAttribute('placeholder', 'Add to Braindump or search');
    // Letting go of the caret gives the field back to its tab.
    act(() => input.blur());
    expect(screen.getByTestId('omnibar-dest-chip')).toHaveTextContent('Today');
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

  // With iOS's suggestion bar over the keyboard, each tap on the box while it
  // held the caret slid the page up and back; Today's field has no bar and
  // never moved (Kirby's trace, 2026-12-31).
  it('asks for no suggestion bar, as the capture field does', () => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);

    const box = screen.getByTestId('chat-dock-input');
    expect(box).toHaveAttribute('autocorrect', 'off');
    expect(box).toHaveAttribute('spellcheck', 'false');
  });

  it('names the field after whoever is answering, and says who that is inside it', () => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);

    expect(screen.getByTestId('chat-dock-input')).toHaveAttribute(
      'placeholder',
      'Ask about your day'
    );
    // Inside the field, on its line of keys, shown only while it has the
    // caret (app/globals.css [data-m-grow-mid]; Kirby, 2026-12-21).
    const meta = screen.getByTestId('chat-dock-meta');
    expect(meta).toHaveAttribute('data-m-grow-mid');
    expect(meta.closest('[data-chat-dock-field]')).not.toBeNull();
    expect(meta).toContainElement(screen.getByTestId('answerer-label'));
    expect(screen.getByTestId('answerer-label')).toHaveTextContent('GPT-4o mini');
  });

  it('grows the field as it takes the caret, text over a line of keys', () => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    const { unmount } = render(<MobileBottomDock />);
    const field = document.querySelector('[data-chat-dock-field]')!;
    expect(field).toHaveAttribute('data-m-grow', 'auto');
    expect(screen.getByTestId('chat-dock-input')).toHaveAttribute('data-m-grow-text');
    unmount();

    useMobileNavStore.setState({ activeTab: 'today' });
    render(<MobileBottomDock />);
    expect(document.querySelector('[data-omnibar-pill]')).toHaveAttribute('data-m-grow', 'fixed');
    expect(screen.getByTestId('omnibar-input')).toHaveAttribute('data-m-grow-text');
  });

  it('keeps the caret when who answers is pressed inside the field', () => {
    useMobileNavStore.setState({ activeTab: 'chat' });
    render(<MobileBottomDock />);
    const box = screen.getByTestId('chat-dock-input');
    box.focus();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    screen.getByTestId('chat-dock-meta').dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(box);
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
      // Open while it listens, with ↵ beside the stop key: no need to stop first.
      const field = document.querySelector('[data-chat-dock-field]')!;
      expect(field).toHaveAttribute('data-m-live');
      expect(screen.getByTestId('chat-heard')).toHaveTextContent('move gym to Friday');
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();

      // Stop keeps the words, open to fix or add to.
      fireEvent.click(screen.getByRole('button', { name: 'Stop listening' }));
      expect(input().value).toBe('move gym to Friday');
      expect(screen.queryByTestId('chat-heard')).toBeNull();
      expect(field).toHaveAttribute('data-m-live');
      expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();

      // More speech goes after them, and × drops only that.
      fireEvent.click(screen.getByRole('button', { name: 'Keep speaking' }));
      act(() => {
        FakeRecognition.last!.onresult!({ results: [{ isFinal: false, 0: { transcript: 'or not' } }] });
      });
      expect(input().value).toBe('move gym to Friday or not');
      fireEvent.click(screen.getByRole('button', { name: 'Drop what you said' }));
      expect(input().value).toBe('move gym to Friday');
      expect(field).not.toHaveAttribute('data-m-live');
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
  function Reader() {
    useToastBottom();
    return null;
  }

  it('publishes nothing while nothing reads it: the whole page would restyle', () => {
    render(<MobileBottomDock />);
    expect(document.documentElement.style.getPropertyValue('--toast-bottom')).toBe('');
  });

  it('publishes the dock’s own top edge, not an inner row’s', () => {
    render(
      <>
        <MobileBottomDock />
        <Reader />
      </>
    );

    // innerHeight − top + 8. Measured rather than assumed is the whole point:
    // this dock shed ~55px in the redesign and the toast followed it for free.
    expect(document.documentElement.style.getPropertyValue('--toast-bottom')).toBe(
      `${VIEWPORT_HEIGHT - DOCK_TOP + 8}px`
    );
  });
});

describe('the field, always there (Kirby, 2026-12-21)', () => {
  const dock = () => screen.getByTestId('mobile-dock');

  it('shows the field at rest on Today, with no + key in the tab row', () => {
    render(<MobileBottomDock />);
    expect(dock()).not.toHaveAttribute('data-folded');
    expect(screen.getByTestId('mobile-field-fold')).not.toHaveAttribute('inert');
    expect(screen.queryByTestId('mobile-tab-add')).toBeNull();
  });

  it('shows the field on the Braindump page, adding there', () => {
    useMobileNavStore.setState({ braindumpOpen: true });
    render(<MobileBottomDock />);
    expect(screen.getByTestId('mobile-field-fold')).not.toHaveAttribute('inert');
    expect(screen.getByTestId('omnibar-input')).toHaveAttribute('placeholder', 'Add to Braindump or search');
  });

  it('takes a focus request from elsewhere', () => {
    render(<MobileBottomDock />);
    act(() => useUIStore.getState().focusOmnibar());
    expect(document.activeElement).toBe(screen.getByTestId('omnibar-input'));
  });
});
