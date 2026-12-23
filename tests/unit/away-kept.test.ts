import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Trips with no network (lib/away-store.ts): the last ones read, and what was added on one is not lost. */

vi.mock('@/lib/db', () => ({
  fetchAwayPeriods: vi.fn(),
  updateAwayPeriod: vi.fn(async () => {}),
  createAwayPeriod: vi.fn(async () => {}),
  deleteAwayPeriod: vi.fn(async () => {}),
}));

import * as db from '@/lib/db';
import { clearKeptPeriods, useAwayStore } from '@/lib/away-store';
import type { AwayPeriod } from '@/lib/away';

const U = 'user-1';
const trip = (itemIds: string[] = []) =>
  ({ id: 't1', startsOn: '2026-12-20', endsOn: '2026-12-30', keep: { itemIds, routineIds: [] }, returns: {}, fromTrip: {} }) as unknown as AwayPeriod;
const away = () => useAwayStore.getState();
const kept = () => away().periods[0]?.keep.itemIds;

beforeEach(async () => {
  window.localStorage.clear();
  away().reset();
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(db.fetchAwayPeriods).mockResolvedValue([trip()]);
  await away().load(U);
  away().reset();
  vi.mocked(db.fetchAwayPeriods).mockRejectedValue(new Error('gone'));
  vi.mocked(db.updateAwayPeriod).mockRejectedValue(new Error('gone'));
});

describe('trips with no network', () => {
  it('are the ones last read, with their controls hidden', async () => {
    await away().load(U);
    expect(away()).toMatchObject({ available: false, loaded: true });
    expect(away().periods).toHaveLength(1);
  });

  it('keep what was added on the trip, through a reload, and tell the server once', async () => {
    await away().load(U);
    away().keepItem('new', '2026-12-23');
    away().reset();
    await away().load(U);
    expect(kept()).toEqual(['new']);

    vi.mocked(db.updateAwayPeriod).mockReset().mockResolvedValue(undefined);
    vi.mocked(db.fetchAwayPeriods).mockResolvedValue([trip(['theirs'])]);
    await away().load(U);
    expect(kept()).toEqual(['theirs', 'new']);
    expect(db.updateAwayPeriod).toHaveBeenCalledWith(U, 't1', { keep: expect.objectContaining({ itemIds: ['theirs', 'new'] }) });
    await away().load(U);
    expect(db.updateAwayPeriod).toHaveBeenCalledTimes(1);
  });

  it('are nobody else’s', async () => {
    await away().load('user-2');
    expect(away().periods).toEqual([]);
    clearKeptPeriods();
    await away().load(U);
    expect(away().periods).toEqual([]);
  });
});
