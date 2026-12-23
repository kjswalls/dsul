import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signOut = vi.fn(async () => ({ error: null as unknown }));
vi.mock('@/lib/supabase', () => ({
  createClient: () => ({ auth: { signOut, getSession: async () => ({ data: { session: null } }) } }),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}), flushSettings: vi.fn(async () => {}) }));

vi.mock('@/lib/unsaved', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/unsaved')),
  sendUnsaved: vi.fn(async () => {}),
  discardUnsaved: vi.fn(async () => {}),
  unsavedIds: () => new Set(ids),
}));
const ids: string[] = [];
const disk: string[] = [];
vi.mock('@/lib/unsaved-disk', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/unsaved-disk')),
  unsavedOnDisk: async () => new Set(disk),
}));

import { SavedHereLine } from '@/components/shell/saved-here-line';
import { UnsavedSignOut } from '@/components/providers/unsaved-sign-out';
import { SAVED_HERE_AFTER_MS, SYNCING_MIN_MS } from '@/hooks/use-saved-here';
import { signOutOnPurpose } from '@/lib/sign-out';
import { usePlannerStore } from '@/lib/planner-store';
import { discardUnsaved, useUnsaved } from '@/lib/unsaved';

const put = (s: Partial<ReturnType<typeof useUnsaved.getState>>) => act(() => useUnsaved.setState(s));
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const said = () => screen.queryByTestId('saved-here')?.textContent ?? null;

beforeEach(() => {
  ids.length = disk.length = 0;
  vi.useFakeTimers();
  signOut.mockClear();
  vi.mocked(discardUnsaved).mockClear();
  usePlannerStore.setState({ userId: 'user-a' });
  useUnsaved.setState({ waiting: 0, since: null, sending: 0, onDisk: true });
});
afterEach(() => vi.useRealTimers());

describe('the line for waiting changes', () => {
  it('says nothing for a short drop', async () => {
    render(<SavedHereLine />);
    put({ waiting: 1, since: Date.now() });
    await later(SAVED_HERE_AFTER_MS - 1);
    expect(said()).toBeNull();
    put({ sending: 1 });
    put({ waiting: 0, since: null, sending: 0 });
    await later(60_000);
    expect(said()).toBeNull();
  });

  it('says saved, then syncing, then goes', async () => {
    render(<SavedHereLine />);
    put({ waiting: 3, since: Date.now() });
    await later(SAVED_HERE_AFTER_MS);
    expect(said()).toBe('Saved on this device');
    put({ waiting: 2, sending: 3 });
    expect(said()).toBe('Syncing 3 changes');
    put({ waiting: 0, since: null, sending: 0 });
    expect(said()).toBe('Syncing 3 changes');
    await later(SYNCING_MIN_MS);
    expect(said()).toBeNull();
  });

  it('says to keep dsul open when the device would not keep them', async () => {
    render(<SavedHereLine />);
    put({ waiting: 1, since: Date.now(), onDisk: false });
    await later(SAVED_HERE_AFTER_MS);
    expect(said()).toBe('Not saved yet. Keep dsul open.');
  });

  it('puts the words before the cloud', async () => {
    render(<SavedHereLine />);
    put({ waiting: 1, since: Date.now() - SAVED_HERE_AFTER_MS });
    await later(0);
    expect(screen.getByTestId('saved-here').lastElementChild?.tagName.toLowerCase()).toBe('svg');
  });
});

describe('signing out on purpose', () => {
  it('asks nothing when nothing waits', async () => {
    await expect(signOutOnPurpose()).resolves.toBe(true);
  });

  it('asks when something waits, and stays or leaves as told', async () => {
    render(<UnsavedSignOut />);
    useUnsaved.setState({ waiting: 1, since: Date.now() });
    // One here, and one that only another tab, or an earlier page, is keeping.
    ids.push('a');
    disk.push('b');
    let left = signOutOnPurpose();
    await later(3_000);
    expect(screen.getByText('2 changes haven’t synced yet')).toBeTruthy();
    fireEvent.click(screen.getByText('Stay signed in'));
    await expect(left).resolves.toBe(false);
    expect(signOut).not.toHaveBeenCalled();

    disk.length = 0;
    left = signOutOnPurpose();
    await later(3_000);
    fireEvent.click(screen.getByText('Sign out and lose it'));
    await later(0);
    await expect(left).resolves.toBe(true);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(discardUnsaved).toHaveBeenCalledWith('user-a');
  });

  it('a sign-out that fails keeps the person where they are', async () => {
    signOut.mockResolvedValueOnce({ error: { message: 'offline' } });
    await expect(signOutOnPurpose()).resolves.toBe(false);
    expect(discardUnsaved).not.toHaveBeenCalled();
  });
});
