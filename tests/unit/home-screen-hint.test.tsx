import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));
vi.mock('@/lib/nudges/service', () => ({
  loadDismissedNudges: vi.fn(async () => []),
  saveDismissedNudges: vi.fn(async () => {}),
  appendDismissedNudges: vi.fn(async () => null),
  resetDismissedNudges: vi.fn(async () => {}),
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));

import { HomeScreenHint } from '@/components/mobile/home-screen-hint';
import { usePlannerStore } from '@/lib/planner-store';
import { useNudgeStore } from '@/lib/nudge-store';
import { useTourStateStore } from '@/lib/tour-state';
import { usePhoneHintSlot, PHONE_HINT_SWIPE } from '@/lib/phone-hints';
import { NUDGE_PHONE_HOMESCREEN, VISITS_KEY, VISIT_COUNTED_KEY } from '@/lib/phone-web';
import { toDateStr } from '@/lib/recurrence';
import { appendDismissedNudges } from '@/lib/nudges/service';

/**
 * The home-screen hint as Today mounts it (phase 7): the gate's inputs come
 * from the real stores, the device's visit count and the browser.
 */
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15';
const today = () => toDateStr(new Date(), usePlannerStore.getState().userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);

describe('HomeScreenHint', () => {
  beforeEach(() => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE);
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia;
    localStorage.clear();
    sessionStorage.clear();
    usePlannerStore.setState({ userId: 'u1' });
    useNudgeStore.setState({ dismissed: [], hydratedUserId: 'u1' });
    useTourStateStore.setState({ doneFor: 'u1' });
    usePhoneHintSlot.setState({ showing: null });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows on the third visit, opens the steps, and ✕ hides it for good', () => {
    localStorage.setItem(VISITS_KEY, '2');
    render(<HomeScreenHint dateStr={today()} />);
    expect(screen.getByTestId('home-screen-hint').textContent).toContain('Add dsul to your home screen for reminders and full screen.');
    expect(screen.queryByTestId('home-screen-hint-steps')).toBeNull();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByTestId('home-screen-hint-steps').textContent).toBe('Share, then Add to Home Screen.');
    act(() => fireEvent.click(screen.getByTestId('home-screen-hint-close')));
    expect(screen.queryByTestId('home-screen-hint')).toBeNull();
    expect(appendDismissedNudges).toHaveBeenCalledWith('u1', [NUDGE_PHONE_HOMESCREEN], [NUDGE_PHONE_HOMESCREEN]);
  });

  it('not on the second visit, nor a reload of it', () => {
    localStorage.setItem(VISITS_KEY, '2');
    sessionStorage.setItem(VISIT_COUNTED_KEY, '1');
    render(<HomeScreenHint dateStr={today()} />);
    expect(screen.queryByTestId('home-screen-hint')).toBeNull();
  });

  it('not before the tour is done, not off today, not installed, not once dismissed', () => {
    localStorage.setItem(VISITS_KEY, '5');
    useTourStateStore.setState({ doneFor: null });
    const { rerender } = render(<HomeScreenHint dateStr={today()} />);
    expect(screen.queryByTestId('home-screen-hint')).toBeNull();

    act(() => useTourStateStore.setState({ doneFor: 'u1' }));
    rerender(<HomeScreenHint dateStr="2001-01-01" />);
    expect(screen.queryByTestId('home-screen-hint')).toBeNull();

    act(() => useNudgeStore.setState({ dismissed: [NUDGE_PHONE_HOMESCREEN] }));
    rerender(<HomeScreenHint dateStr={today()} />);
    expect(screen.queryByTestId('home-screen-hint')).toBeNull();
    cleanup();

    useNudgeStore.setState({ dismissed: [] });
    window.matchMedia = ((q: string) => ({ matches: q === '(display-mode: standalone)', media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia;
    render(<HomeScreenHint dateStr={today()} />);
    expect(screen.queryByTestId('home-screen-hint')).toBeNull();
  });

  it('steps aside while a row hint is on screen, and comes back after', () => {
    localStorage.setItem(VISITS_KEY, '5');
    usePhoneHintSlot.setState({ showing: PHONE_HINT_SWIPE });
    render(<HomeScreenHint dateStr={today()} />);
    expect(screen.queryByTestId('home-screen-hint')).toBeNull();
    act(() => usePhoneHintSlot.setState({ showing: null }));
    expect(screen.getByTestId('home-screen-hint')).toBeTruthy();
  });
});
