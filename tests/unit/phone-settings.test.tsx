import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * The phone's Settings page (mobile overhaul phase 5, A4 + H1b): a short page
 * of what the phone is for, drawn from the manifest's own records (never a
 * second copy of a setting), with everything else named in one line.
 */

vi.mock('@/lib/supabase', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      upsert: async () => ({ error: null }),
    }),
    auth: { getUser: async () => ({ data: { user: null } }) },
  }),
}));
const saveSettings = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/settings-service', () => ({ saveSettings, flushSettings: vi.fn(async () => {}) }));
const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/settings',
  useSearchParams: () => new URLSearchParams(),
}));

import { PhoneSettings } from '@/components/settings/phone-settings';
import type { SettingCtx } from '@/lib/settings/manifest';
import { useMorningStore } from '@/lib/morning-store';
import { useAwayStore } from '@/lib/away-store';
import { useUIStore } from '@/lib/ui-store';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { seedAI, CONNECTED_MODEL, NOTHING_CONNECTED } from './helpers/ai-fixtures';

let unseed: () => void = () => {};
afterEach(() => {
  cleanup();
  unseed();
  unseed = () => {};
  nav.push.mockClear();
});

const ctxWith = (over: Partial<SettingCtx> = {}): SettingCtx => ({
  theme: 'light',
  resolvedTheme: 'light',
  setTheme: vi.fn(),
  userId: 'u1',
  actions: {
    openBugReport: vi.fn(),
    replayTour: vi.fn(),
    signOut: vi.fn(),
    openLedger: vi.fn(),
    deleteAccount: vi.fn(),
    sendTestPush: vi.fn(),
    openSite: vi.fn(),
  },
  ...over,
});

describe('the phone Settings page', () => {
  it('holds the phone sections and names the rest in one line', () => {
    unseed = seedAI(CONNECTED_MODEL);
    render(<PhoneSettings ctx={ctxWith()} />);
    expect(screen.getByTestId('phone-settings-account')).toHaveAttribute('href', '/settings/account');
    expect(screen.getByText('Look')).toBeInTheDocument();
    expect(screen.getByText('Reminders')).toBeInTheDocument();
    expect(screen.getByText('Habit reminders')).toBeInTheDocument();
    expect(screen.getByText('Leftovers on Today')).toBeInTheDocument();
    expect(screen.getByTestId('phone-settings-ai')).toHaveAttribute('href', '/settings/ai');
    expect(screen.getByTestId('phone-settings-help')).toBeInTheDocument();
    expect(screen.getByTestId('phone-settings-sign-out')).toBeInTheDocument();
    expect(screen.getByTestId('phone-settings-elsewhere')).toHaveTextContent('on the computer');
    expect(screen.getByTestId('phone-settings-back')).toHaveAttribute('href', '/');
  });

  it('is where the phone offers to connect a model: the setup page on the Ask tab, at home', () => {
    unseed = seedAI(NOTHING_CONNECTED);
    useMobileNavStore.setState({ activeTab: 'today' });
    render(<PhoneSettings ctx={ctxWith()} />);
    const row = screen.getByTestId('phone-settings-ai');
    expect(row).toHaveTextContent('Connect a model');
    fireEvent.click(row);
    expect(useMobileNavStore.getState().activeTab).toBe('chat');
    expect(nav.push).toHaveBeenCalledWith('/');
  });

  it('writes through the manifest record: Leftovers on Today', () => {
    useMorningStore.setState({ morningCheckEnabled: true });
    render(<PhoneSettings ctx={ctxWith()} />);
    const row = document.querySelector('[data-setting-row="rituals.morningCheck"]')!;
    fireEvent.click(row.querySelector('[role="switch"]')!);
    expect(useMorningStore.getState().morningCheckEnabled).toBe(false);
  });

  it('Match the phone follows the device; off pins what shows', () => {
    const ctx = ctxWith();
    const { rerender } = render(<PhoneSettings ctx={ctx} />);
    // What shows does not change, so the write skips the eased path (as the
    // Look pane's picker does); the record still saves the choice.
    fireEvent.click(screen.getByTestId('phone-look-match'));
    expect(saveSettings).toHaveBeenCalledWith('u1', { theme: 'system' });

    const following = ctxWith({ theme: 'system', resolvedTheme: 'dark' });
    rerender(<PhoneSettings ctx={following} />);
    expect(screen.getByTestId('phone-look-match')).toHaveAttribute('data-state', 'checked');
    fireEvent.click(screen.getByTestId('phone-look-match'));
    expect(saveSettings).toHaveBeenCalledWith('u1', { theme: 'dark' });
  });

  it('a dark tile picked while pinned light shows it: the dark mode is pinned', () => {
    const ctx = ctxWith();
    render(<PhoneSettings ctx={ctx} />);
    fireEvent.click(screen.getByTestId('phone-look-night'));
    expect(ctx.setTheme).toHaveBeenCalledWith('dark');
  });

  it('Vacation mode arms the card and goes home, where it lives', () => {
    useAwayStore.setState({ available: true, periods: [] });
    render(<PhoneSettings ctx={ctxWith()} />);
    fireEvent.click(screen.getByTestId('phone-settings-vacation'));
    expect(useUIStore.getState().activeDialog).toMatchObject({ type: 'vacation' });
    expect(nav.push).toHaveBeenCalledWith('/');
    useUIStore.setState({ activeDialog: null });
  });
});
