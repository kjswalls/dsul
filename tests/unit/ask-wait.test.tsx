import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * The phone's Ask while the AI gate still owes an answer (lib/ask-wait.ts,
 * Kirby's pick C, 2026-12-23): the field says it is looking, an early send
 * waits for the answer, and no answer offers Try again.
 */
const sendFrom = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/lib/open-chat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/open-chat')>()),
  sendFrom,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

import { MobileBottomDock } from '@/components/mobile/mobile-bottom-dock';
import { useAskWaitClock } from '@/lib/ask-wait';
import { useAIConnectionStore } from '@/lib/ai-connection-store';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { useRailStore } from '@/lib/rail-store';
import { AI_HIDDEN, CONNECTED_MODEL, seedAI, type SeedAI } from './helpers/ai-fixtures';

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', NoopResizeObserver);

let unseed = () => {};
const answer = (s?: SeedAI) =>
  act(() => {
    unseed();
    unseed = seedAI(s);
  });
function Phone() {
  useAskWaitClock();
  return <MobileBottomDock />;
}
const field = () => screen.getByTestId('chat-dock-input') as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const enter = () => fireEvent.keyDown(field(), { key: 'Enter' });

beforeEach(() => {
  vi.useFakeTimers();
  sendFrom.mockClear();
  useRailStore.setState({ drafts: {} });
  useMobileNavStore.setState({ activeTab: 'chat', braindumpOpen: false });
  unseed = seedAI();
});
afterEach(() => {
  cleanup();
  unseed();
  vi.useRealTimers();
});

describe('finding your AI', () => {
  it('says so in the field, then says still, then turns back into the question', () => {
    render(<Phone />);
    expect(field().placeholder).toBe('Finding your AI…');
    act(() => void vi.advanceTimersByTime(3_000));
    expect(field().placeholder).toBe('Still finding your AI…');
    const same = field();
    answer(CONNECTED_MODEL);
    expect(field()).toBe(same);
    expect(field().placeholder).toBe('Ask about your day');
    expect(screen.getByTestId('ask-wait')).toBeEmptyDOMElement();
  });

  it('holds an early send and sends it once, when something answers', () => {
    render(<Phone />);
    type('what can wait?');
    enter();
    enter();
    expect(sendFrom).not.toHaveBeenCalled();
    expect(field().value).toBe('what can wait?');
    expect(screen.getByTestId('chat-dock-held')).toBeInTheDocument();
    answer(CONNECTED_MODEL);
    expect(sendFrom).toHaveBeenCalledTimes(1);
    expect(sendFrom).toHaveBeenCalledWith({ kind: 'home' }, 'what can wait?', expect.anything());
    expect(field().value).toBe('');
  });

  it('an edit takes the held send back', () => {
    render(<Phone />);
    type('what can wait?');
    enter();
    type('what can wait until');
    answer(CONNECTED_MODEL);
    expect(sendFrom).not.toHaveBeenCalled();
    expect(field().value).toBe('what can wait until');
  });

  it('never sends a held question when the answer is no', () => {
    render(<Phone />);
    type('what can wait?');
    enter();
    answer(AI_HIDDEN);
    expect(sendFrom).not.toHaveBeenCalled();
    expect(screen.queryByTestId('chat-dock-input')).toBeNull();
  });
});

describe('no answer', () => {
  it('a hung read says so after fifteen seconds, and Ask still lights if it lands', () => {
    render(<Phone />);
    act(() => void vi.advanceTimersByTime(15_000));
    expect(screen.getByTestId('ask-wait')).toHaveTextContent("Can't reach your AI right now.");
    expect(field().placeholder).not.toMatch(/finding/i);
    answer(CONNECTED_MODEL);
    expect(screen.queryByTestId('ask-wait-retry')).toBeNull();
  });

  it('Try again looks again, and says so again when that fails too', async () => {
    answer({ phase: 'error' });
    let settle = () => {};
    const serverChanged = vi.fn(() => new Promise<void>((r) => (settle = r)));
    act(() => useAIConnectionStore.setState({ serverChanged }));
    render(<Phone />);
    fireEvent.click(screen.getByTestId('ask-wait-retry'));
    expect(serverChanged).toHaveBeenCalledTimes(1);
    expect(field().placeholder).toBe('Finding your AI…');
    await act(async () => settle());
    expect(screen.getByTestId('ask-wait-retry')).toBeInTheDocument();
  });
});
