import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Settings with no network: as last known, and what was changed goes later (lib/settings-kept.ts). */

const db = { read: vi.fn(), write: vi.fn() };
vi.mock('@/lib/supabase', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => db.read() }) }),
      upsert: (row: unknown) => db.write(row),
    }),
  }),
}));

import { flushSettings, loadSettings, saveSettings } from '@/lib/settings-service';
import { clearKeptSettings, readKept } from '@/lib/settings-kept';

const U = 'user-1';
const GONE = { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } };

beforeEach(async () => {
  window.localStorage.clear();
  db.read.mockReset().mockResolvedValue({ data: { theme: 'dark', time_format: '24h' }, error: null });
  db.write.mockReset().mockResolvedValue({ error: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('settings with no network', () => {
  it('are the ones last read, never the defaults, and say so', async () => {
    const stale = vi.fn();
    await loadSettings(U, stale);
    expect(stale).not.toHaveBeenCalled();
    db.read.mockResolvedValue(GONE);
    expect(await loadSettings(U, stale)).toMatchObject({ theme: 'dark', time_format: '24h' });
    expect(stale).toHaveBeenCalledTimes(1);
  });

  it('keep a change that never got there and send it at the next read that does', async () => {
    await loadSettings(U);
    db.write.mockResolvedValue({ error: GONE.error });
    saveSettings(U, { time_format: '12h', stakes_enabled: true });
    await flushSettings();
    // The pledge settings are not sent late.
    expect(readKept(U)?.unsent).toEqual({ time_format: '12h' });

    db.write.mockReset().mockResolvedValue({ error: null });
    expect(await loadSettings(U)).toMatchObject({ theme: 'dark', time_format: '12h' });
    await flushSettings();
    expect(db.write).toHaveBeenCalledWith({ user_id: U, time_format: '12h' });
    expect(readKept(U)?.unsent).toBeUndefined();
  });

  it('never put back a change made while a slow read was out', async () => {
    let answer!: (v: unknown) => void;
    db.read.mockReturnValue(new Promise((r) => (answer = r)));
    const read = loadSettings(U);
    saveSettings(U, { time_format: '12h' });
    await flushSettings();
    answer({ data: { time_format: '24h' }, error: null });
    expect((await read).time_format).toBe('12h');
  });

  it('are not written back by a read that lands after a sign-out', async () => {
    let answer!: (v: unknown) => void;
    db.read.mockReturnValue(new Promise((r) => (answer = r)));
    const read = loadSettings(U);
    clearKeptSettings();
    answer({ data: { theme: 'dark' }, error: null });
    await read;
    expect(readKept(U)).toBeNull();
  });

  it('are nobody else’s', async () => {
    await loadSettings(U);
    expect(readKept('user-2')).toBeNull();
    clearKeptSettings();
    expect(readKept(U)).toBeNull();
  });
});
