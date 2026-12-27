import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * The phone's Settings (Kirby's "Short list", 2026-12-27): one screen of rows
 * that say how each thing is set, and a page behind each one, drawn from the
 * manifest's own records (never a second copy of a setting).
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

import { PhoneSettings, phoneSettingsPage } from '@/components/settings/phone-settings';
import { resolvePaneSlug, type SettingCtx } from '@/lib/settings/manifest';
import { useMorningStore } from '@/lib/morning-store';
import { useReminderStore } from '@/lib/reminder-store';
import { usePlannerStore } from '@/lib/planner-store';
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

/** The phone's page at an address, as app/settings/[[...pane]]/page.tsx draws it. */
const page = (path: string, ctx: SettingCtx) => {
  const { Page } = phoneSettingsPage(path)!;
  return <Page ctx={ctx} />;
};
const switchOf = (id: string) => document.querySelector(`[data-setting-row="${id}"] [role="switch"]`)!;

describe('the phone Settings page', () => {
  it('is a list of rows that say how each thing is set, and lead to its page', () => {
    unseed = seedAI(CONNECTED_MODEL);
    usePlannerStore.setState({ weekStartDay: 'monday', timeFormat: '24h' });
    useReminderStore.setState({ remindersEnabled: true, lastCallEnabled: true, lastCallTime: '20:30' });
    render(<PhoneSettings ctx={ctxWith({ theme: 'system' })} />);
    const row = (id: string) => screen.getByTestId(`phone-settings-${id}`);
    expect(row('account')).toHaveAttribute('href', '/settings/account');
    expect(row('look')).toHaveTextContent('Auto');
    expect(row('look')).toHaveAttribute('href', '/settings/look');
    expect(row('reminders')).toHaveTextContent('On, last call 20:30');
    expect(row('reminders')).toHaveAttribute('href', '/settings/notifications');
    expect(row('day')).toHaveTextContent('Mon, 24-hour');
    expect(row('ai')).toHaveAttribute('href', '/settings/ai');
    expect(row('connections')).toHaveAttribute('href', '/settings/connections');
    expect(row('help')).toHaveAttribute('href', '/settings/help');
    // The choices themselves are a page in, so the list stays one screen.
    expect(document.querySelector('[role="switch"], [role="radio"]')).toBeNull();
  });

  it('says Off, and nothing of a last call, while reminders are off', () => {
    useReminderStore.setState({ remindersEnabled: false, lastCallEnabled: true });
    render(<PhoneSettings ctx={ctxWith()} />);
    expect(screen.getByTestId('phone-settings-reminders')).toHaveTextContent(/^RemindersOff$/);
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

  it('has a page for each address its rows lead to, and leaves the rest to the full pane', () => {
    for (const path of ['look', 'notifications', 'day', 'account', 'dsul', 'help']) {
      expect(phoneSettingsPage(path), path).not.toBeNull();
      expect(resolvePaneSlug(path), path).not.toBeNull();
    }
    for (const path of [undefined, 'ai', 'connections', 'rituals', 'extensions/beemindr']) {
      expect(phoneSettingsPage(path), String(path)).toBeNull();
    }
  });

  it('Your day writes through the manifest records', () => {
    useMorningStore.setState({ morningCheckEnabled: true });
    usePlannerStore.setState({ weekStartDay: 'sunday' });
    render(page('day', ctxWith()));
    fireEvent.click(switchOf('rituals.morningCheck'));
    expect(useMorningStore.getState().morningCheckEnabled).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: 'Monday' }));
    expect(usePlannerStore.getState().weekStartDay).toBe('monday');
  });

  it('Reminders turned on asks for this phone too; turned off leaves its push alone', () => {
    useReminderStore.setState({ remindersEnabled: false, lastCallEnabled: false });
    const push = {
      isSupported: true,
      isSubscribed: false,
      permissionState: 'default',
      subscribe: vi.fn(async () => {}),
      unsubscribe: vi.fn(async () => {}),
    } as unknown as NonNullable<SettingCtx['push']>;
    const ctx = ctxWith({ push });
    const { rerender } = render(page('notifications', ctx));
    expect(document.querySelector('[data-setting-row="rituals.lastCall"]')).toBeNull();
    fireEvent.click(switchOf('rituals.reminders'));
    expect(useReminderStore.getState().remindersEnabled).toBe(true);
    expect(push.subscribe).toHaveBeenCalledTimes(1);
    rerender(page('notifications', { ...ctx, push: { ...push, isSubscribed: true } }));
    expect(document.querySelector('[data-setting-row="rituals.lastCall"]')).not.toBeNull();
    fireEvent.click(switchOf('rituals.reminders'));
    expect(push.unsubscribe).not.toHaveBeenCalled();
  });

  it('Look: Auto follows the device, a named mode pins it', () => {
    const { rerender } = render(page('look', ctxWith()));
    // What shows does not change, so the write skips the eased path (as the
    // Look pane's picker does); the record still saves the choice.
    fireEvent.click(screen.getByRole('radio', { name: 'Auto' }));
    expect(saveSettings).toHaveBeenCalledWith('u1', { theme: 'system' });

    rerender(page('look', ctxWith({ theme: 'system', resolvedTheme: 'dark' })));
    expect(screen.getByRole('radio', { name: 'Auto' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(saveSettings).toHaveBeenCalledWith('u1', { theme: 'dark' });
  });

  it('a dark tile picked while pinned light shows it: the dark mode is pinned', () => {
    const ctx = ctxWith();
    render(page('look', ctx));
    fireEvent.click(screen.getByTestId('phone-look-night'));
    expect(ctx.setTheme).toHaveBeenCalledWith('dark');
  });

  it('Account signs out and deletes; Help sends feedback and names the computer', () => {
    const ctx = ctxWith();
    const { rerender } = render(page('account', ctx));
    fireEvent.click(screen.getByTestId('phone-settings-sign-out'));
    expect(ctx.actions!.signOut).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('phone-settings-delete'));
    expect(ctx.actions!.deleteAccount).toHaveBeenCalled();
    rerender(page('help', ctx));
    fireEvent.click(screen.getByTestId('phone-settings-feedback'));
    expect(ctx.actions!.openBugReport).toHaveBeenCalled();
    expect(screen.getByTestId('phone-settings-elsewhere')).toHaveTextContent('on the computer');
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
