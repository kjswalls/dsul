import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * The phone's first run and empty screens (mobile overhaul phase 6): the F2
 * tour (components/onboarding/phone-tour.tsx, lib/phone-tour.ts), the
 * one-time hints (lib/phone-hints.ts, components/mobile/phone-hints.tsx), the
 * Q1 empty day (lib/phone-empty.ts) and day done (lib/phone-day-done.ts).
 */

vi.mock('@/lib/user-profile', () => ({ setOnboardingComplete: vi.fn(async () => {}) }));
vi.mock('@/components/primitives/relay-field', () => ({ RelayField: () => null }));
const openSetup = vi.hoisted(() => vi.fn<(m: boolean) => boolean>(() => true));
vi.mock('@/lib/open-chat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/open-chat')>()),
  openSetup,
}));

import { PhoneTour } from '@/components/onboarding/phone-tour';
import { PhoneHints } from '@/components/mobile/phone-hints';
import { FootSlot } from '@/components/notices/tucked-notice';
import { PhoneEmptyDay } from '@/components/mobile/phone-empty';
import {
  PHONE_TOUR_ASK,
  PHONE_TOUR_BRAINDUMP,
  PHONE_TOUR_BYO,
  PHONE_TOUR_CAPTURE,
  PHONE_TOUR_PROVIDERS,
  phoneTourAI,
  phoneTourCards,
} from '@/lib/phone-tour';
import {
  PHONE_HINT_COPY,
  PHONE_HINT_DRAWER,
  PHONE_HINT_SWIPE,
  PHONE_HINT_TICK,
  hintForCreated,
  swipeHintApplies,
} from '@/lib/phone-hints';
import { phoneEmptyDayAction, PHONE_EMPTY_DAY } from '@/lib/phone-empty';
import { phoneDayDoneLine, phoneDayDoneFold, PHONE_DAY_DONE_TITLE } from '@/lib/phone-day-done';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { useNudgeStore } from '@/lib/nudge-store';
import { projectItems, usePlannerStore } from '@/lib/planner-store';
import { useTourStateStore } from '@/lib/tour-state';
import { setOnboardingComplete } from '@/lib/user-profile';
import { raiseModEvent } from '@/lib/mod-events';
import { seedAI, CONNECTED_MODEL, NOTHING_CONNECTED, AI_HIDDEN } from './helpers/ai-fixtures';

const completeMock = vi.mocked(setOnboardingComplete);
let cleanupAI: (() => void) | null = null;

beforeEach(() => {
  completeMock.mockClear();
  openSetup.mockClear();
  useMobileNavStore.setState({ activeTab: 'today', braindumpOpen: true });
});

afterEach(() => {
  cleanup();
  cleanupAI?.();
  cleanupAI = null;
});

describe('F2 copy and cards', () => {
  it('uses the mock words, with no em dashes and no name for the AI', () => {
    expect(PHONE_TOUR_CAPTURE.title).toBe('Get it out of your head.');
    expect(PHONE_TOUR_BRAINDUMP.title).toBe('A place for the rest.');
    expect(PHONE_TOUR_ASK.title).toBe('Ask about your day.');
    expect(PHONE_TOUR_BYO.title).toBe('Bring your own AI.');
    expect([...PHONE_TOUR_PROVIDERS]).toEqual(['OpenAI', 'Anthropic', 'Google Gemini', 'OpenRouter', 'OpenClaw']);
    for (const c of [PHONE_TOUR_CAPTURE, PHONE_TOUR_BRAINDUMP, PHONE_TOUR_ASK, PHONE_TOUR_BYO]) {
      expect(c.title + c.body).not.toMatch(/—|Beacon/);
    }
  });

  it('picks the third card off the AI gate, and drops it when AI cannot be offered', () => {
    expect(phoneTourAI({ canChat: true, askInvite: false })).toBe('model');
    expect(phoneTourAI({ canChat: false, askInvite: true })).toBe('byo');
    expect(phoneTourAI({ canChat: false, askInvite: false })).toBeNull();
    expect(phoneTourCards('model').map((c) => c.id)).toEqual(['capture', 'braindump', 'ask']);
    expect(phoneTourCards('byo').map((c) => c.id)).toEqual(['capture', 'braindump', 'byo']);
    expect(phoneTourCards(null).map((c) => c.id)).toEqual(['capture', 'braindump']);
  });
});

describe('PhoneTour', () => {
  function renderTour(seed: Parameters<typeof seedAI>[0]) {
    cleanupAI = seedAI(seed);
    const onComplete = vi.fn();
    render(<PhoneTour userId="u1" onComplete={onComplete} />);
    return onComplete;
  }
  const next = () => fireEvent.click(screen.getByTestId('phone-tour-next'));

  it('walks three cards with a model and ends on Today with the flag written', async () => {
    const onComplete = renderTour(CONNECTED_MODEL);
    expect(screen.getByRole('heading', { name: PHONE_TOUR_CAPTURE.title })).toBeTruthy();
    expect(screen.getByTestId('phone-tour-skip')).toBeTruthy();
    next();
    expect(screen.getByRole('heading', { name: PHONE_TOUR_BRAINDUMP.title })).toBeTruthy();
    next();
    expect(screen.getByRole('heading', { name: PHONE_TOUR_ASK.title })).toBeTruthy();
    expect(screen.queryByTestId('phone-tour-skip')).toBeNull();
    expect(screen.queryByTestId('phone-tour-setup')).toBeNull();
    expect(screen.getByTestId('phone-tour-next').textContent).toBe('Start');
    next();
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(completeMock).toHaveBeenCalledWith('u1');
    expect(useMobileNavStore.getState()).toMatchObject({ activeTab: 'today', braindumpOpen: false });
  });

  it('offers Start or Set up AI with nothing connected, and Set up AI opens the phone setup page', async () => {
    const onComplete = renderTour(NOTHING_CONNECTED);
    next();
    next();
    expect(screen.getByRole('heading', { name: PHONE_TOUR_BYO.title })).toBeTruthy();
    for (const p of PHONE_TOUR_PROVIDERS) expect(screen.getByText(p)).toBeTruthy();
    fireEvent.click(screen.getByTestId('phone-tour-setup'));
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(openSetup).toHaveBeenCalledWith(true);
    expect(completeMock).toHaveBeenCalledWith('u1');
  });

  it('is two cards when AI is off, and Skip ends it', async () => {
    const onComplete = renderTour(AI_HIDDEN);
    next();
    expect(screen.getByTestId('phone-tour-next').textContent).toBe('Start');
    expect(screen.queryByText(/AI/)).toBeNull();
    cleanup();
    const onComplete2 = renderTour(AI_HIDDEN);
    fireEvent.click(screen.getByTestId('phone-tour-skip'));
    await vi.waitFor(() => expect(onComplete2).toHaveBeenCalled());
    expect(onComplete).not.toHaveBeenCalled();
  });
});

describe('one-time hints', () => {
  it('maps a new item to its hint', () => {
    expect(hintForCreated({ date: '2026-12-13', recurring: false }, '2026-12-13')).toBe(PHONE_HINT_TICK);
    expect(hintForCreated({ date: '2026-12-14', recurring: false }, '2026-12-13')).toBeNull();
    expect(hintForCreated({ date: null, recurring: false }, '2026-12-13')).toBe(PHONE_HINT_DRAWER);
    expect(hintForCreated({ date: null, recurring: true }, '2026-12-13')).toBeNull();
  });

  it('keeps every key namespaced', () => {
    for (const k of [PHONE_HINT_TICK, PHONE_HINT_SWIPE, PHONE_HINT_DRAWER]) expect(k).toMatch(/^phone\.hint\./);
  });

  it('applies the swipe hint only on a day list or buckets with two rows', () => {
    const base = { todayTab: true, scope: 'day' as const, layout: 'list', rows: 2 };
    expect(swipeHintApplies(base)).toBe(true);
    expect(swipeHintApplies({ ...base, rows: 1 })).toBe(false);
    expect(swipeHintApplies({ ...base, layout: 'schedule' })).toBe(false);
    expect(swipeHintApplies({ ...base, scope: 'week' })).toBe(false);
    expect(swipeHintApplies({ ...base, todayTab: false })).toBe(false);
  });

  function seedHints(tourDone: boolean) {
    usePlannerStore.setState({ ...projectItems([]), userId: 'u1', userTimezone: 'UTC' });
    useNudgeStore.setState({ dismissed: [], hydratedUserId: 'u1', dismiss: vi.fn() });
    useTourStateStore.setState({ doneFor: tourDone ? 'u1' : null });
  }

  async function addUndated() {
    const id = usePlannerStore.getState().addTask({ title: 'Renew passport' });
    // addTask raises item.created itself; make sure the bus has flushed.
    await act(async () => {
      raiseModEvent({ kind: 'item.created', itemId: id, type: 'task' });
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('shows the drawer hint for the first thing with no day, and records it', async () => {
    seedHints(true);
    render(
      <>
        <FootSlot />
        <PhoneHints />
      </>
    );
    await addUndated();
    const hint = await screen.findByTestId('phone-hint');
    expect(hint.textContent).toContain(PHONE_HINT_COPY[PHONE_HINT_DRAWER]);
    expect(useNudgeStore.getState().dismiss).toHaveBeenCalledWith('u1', PHONE_HINT_DRAWER);
    fireEvent.click(hint);
    expect(screen.queryByTestId('phone-hint')).toBeNull();
  });

  it('shows the swipe hint once two rows that swipe are on screen', async () => {
    seedHints(true);
    useMobileNavStore.setState({ activeTab: 'today', braindumpOpen: false });
    const { useViewStore } = await import('@/lib/view-store');
    useViewStore.setState({ scope: 'day', layout: 'list' });
    vi.useFakeTimers();
    try {
      render(
        <>
          <div data-testid="view-root">
            <div data-phone-row="" data-sink-row="" />
          </div>
          <FootSlot />
          <PhoneHints />
        </>
      );
      act(() => vi.advanceTimersByTime(1100));
      expect(screen.queryByTestId('phone-hint')).toBeNull();
      act(() => {
        const row = document.createElement('div');
        row.setAttribute('data-phone-row', '');
        row.setAttribute('data-sink-row', '');
        screen.getByTestId('view-root').appendChild(row);
      });
      act(() => vi.advanceTimersByTime(1100));
      expect(screen.getByTestId('phone-hint').getAttribute('data-hint')).toBe(PHONE_HINT_SWIPE);
      expect(useNudgeStore.getState().dismiss).toHaveBeenCalledWith('u1', PHONE_HINT_SWIPE);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never shows before the tour is done', async () => {
    seedHints(false);
    render(
      <>
        <FootSlot />
        <PhoneHints />
      </>
    );
    await addUndated();
    expect(screen.queryByTestId('phone-hint')).toBeNull();
  });
});

describe('Q1 empty day', () => {
  it('says one line and offers Braindump only when it holds something', () => {
    expect(PHONE_EMPTY_DAY).toBe('Nothing planned.');
    expect(phoneEmptyDayAction(5)).toEqual({ before: 'Type below, or ', link: 'bring 3 in from Braindump', after: '.' });
    expect(phoneEmptyDayAction(2).link).toBe('bring 2 in from Braindump');
    expect(phoneEmptyDayAction(0).link).toBeNull();
    expect(phoneEmptyDayAction(null).link).toBeNull();
  });

  it('opens the drawer from its link', () => {
    useMobileNavStore.setState({ braindumpOpen: false });
    usePlannerStore.setState({ ...projectItems([]), userId: 'u1', userTimezone: 'UTC', isLoading: false });
    usePlannerStore.getState().addTask({ title: 'Renew passport' });
    render(<PhoneEmptyDay />);
    expect(screen.getByText(PHONE_EMPTY_DAY)).toBeTruthy();
    fireEvent.click(screen.getByTestId('phone-empty-braindump'));
    expect(useMobileNavStore.getState().braindumpOpen).toBe(true);
  });
});

describe('day done on the phone', () => {
  it('says the day and the count, and folds the rows', () => {
    expect(PHONE_DAY_DONE_TITLE).toBe("That's the day.");
    expect(phoneDayDoneLine(9, 4)).toBe('All 9 done. Tomorrow has 4 so far.');
    expect(phoneDayDoneLine(1, 0)).toBe('The one thing is done. Nothing on tomorrow yet.');
    expect(phoneDayDoneFold(9)).toBe('Done · 9');
  });
});
