import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

/**
 * POST /api/app/vacation — the iPhone starts, changes and ends the one trip,
 * by the rules lib/away-store.ts follows for the web's card.
 */

const db = vi.hoisted(() => ({
  fetchAwayPeriods: vi.fn(),
  fetchItems: vi.fn(),
  fetchRoutines: vi.fn(),
  createAwayPeriod: vi.fn(),
  updateAwayPeriod: vi.fn(),
  deleteAwayPeriod: vi.fn(),
}));
const auth = vi.hoisted(() => ({ authenticateAppRequest: vi.fn() }));
const http = vi.hoisted(() => ({ pauseZone: vi.fn() }));

vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), ...db }));
vi.mock('@/lib/app-auth', async (orig) => ({ ...(await orig<typeof import('@/lib/app-auth')>()), ...auth }));
vi.mock('@/lib/app-http', async (orig) => ({ ...(await orig<typeof import('@/lib/app-http')>()), ...http }));

import { POST } from '@/app/api/app/vacation/route';
import type { AwayPeriod } from '@/lib/away';

const USER = 'u1';
const client = { the: 'client' };
const habit = (id: string, streak: number) => ({ id, type: 'habit', title: id, streak, status: 'pending', repeatFrequency: 'daily' });
const trip = (over: Partial<AwayPeriod> = {}): AwayPeriod => ({
  id: 'p', startsOn: '2026-10-05', keep: { itemIds: [], routineIds: [], projectIds: ['proj'] }, returns: {}, fromTrip: {}, ...over,
});
const post = (body: unknown) =>
  POST(new Request('https://do.dsul.app/api/app/vacation', { method: 'POST', body: JSON.stringify(body) }));
const start = (over: object = {}) =>
  post({ action: 'start', startsOn: '2026-10-11', keep: { itemIds: ['meds'], routineIds: [] }, ...over });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  // The 12th in UTC, still the 11th in Los Angeles.
  vi.setSystemTime(new Date('2026-10-12T03:00:00Z'));
  auth.authenticateAppRequest.mockResolvedValue({ userId: USER, client });
  http.pauseZone.mockResolvedValue('America/Los_Angeles');
  db.fetchAwayPeriods.mockResolvedValue([]);
  db.fetchItems.mockResolvedValue([habit('meds', 40), habit('gym', 9), habit('read', 2)]);
  db.fetchRoutines.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

describe('POST /api/app/vacation', () => {
  it("starts an open-ended trip today, in the user's zone, and answers every trip", async () => {
    db.fetchAwayPeriods.mockResolvedValueOnce([]).mockResolvedValueOnce([trip()]);
    const res = await start({ timeZone: 'Europe/Paris' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ awayPeriods: [trip()] });
    expect(http.pauseZone).toHaveBeenCalledWith(client, USER, 'Europe/Paris');
    expect(db.createAwayPeriod).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        startsOn: '2026-10-11', endsOn: undefined, returns: {}, keep: { itemIds: ['meds'], routineIds: [], projectIds: [] },
      }),
      client,
    );
  });

  it('plans the comeback from the stored items, leaving out what is kept', async () => {
    await start({ startsOn: '2026-10-16', endsOn: '2026-10-23' });
    // Gym leads (the longest streak left), so only Read waits.
    expect(db.createAwayPeriod.mock.calls[0][1].returns).toEqual({ read: '2026-10-25' });
  });

  it('changes the trip there is, keeping its projects, and never makes a second', async () => {
    db.fetchAwayPeriods.mockResolvedValue([trip()]);
    expect((await start({ startsOn: '2026-10-05' })).status).toBe(200);
    expect(db.createAwayPeriod).not.toHaveBeenCalled();
    expect(db.updateAwayPeriod).toHaveBeenCalledWith(
      USER, 'p',
      { startsOn: '2026-10-05', endsOn: undefined, keep: { itemIds: ['meds'], routineIds: [], projectIds: ['proj'] }, returns: {} },
      client,
    );
  });

  it.each([
    ['a first day in the past', { startsOn: '2026-10-10' }],
    ['a day back that is the first day', { endsOn: '2026-10-11' }],
    ['a day that does not exist', { startsOn: '2026-10-32' }],
    ['a key it does not know', { returns: {} }],
  ])('refuses %s', async (_what, over) => {
    expect((await start(over)).status).toBe(400);
    expect(db.createAwayPeriod).not.toHaveBeenCalled();
  });

  it('refuses a day back that has passed on a trip under way', async () => {
    db.fetchAwayPeriods.mockResolvedValue([trip()]);
    expect((await start({ startsOn: '2026-10-05', endsOn: '2026-10-11' })).status).toBe(400);
    expect(db.updateAwayPeriod).not.toHaveBeenCalled();
  });

  it('ends a trip under way today, with its waves', async () => {
    db.fetchAwayPeriods.mockResolvedValue([trip()]);
    expect((await post({ action: 'end' })).status).toBe(200);
    expect(db.updateAwayPeriod).toHaveBeenCalledWith(
      USER, 'p', { endsOn: '2026-10-11', returns: { gym: '2026-10-13', read: '2026-10-15' } }, client,
    );
  });

  it.each(['2026-10-11', '2026-10-20'])('removes a trip that starts %s', async (startsOn) => {
    db.fetchAwayPeriods.mockResolvedValue([trip({ startsOn })]);
    await post({ action: 'end' });
    expect(db.deleteAwayPeriod).toHaveBeenCalledWith(USER, 'p', client);
    expect(db.updateAwayPeriod).not.toHaveBeenCalled();
  });

  it('says so when there is nothing to end, or no table', async () => {
    const none = await post({ action: 'end' });
    expect([none.status, await none.json()]).toEqual([409, { error: 'no_trip' }]);
    db.fetchAwayPeriods.mockResolvedValue(null);
    expect((await start()).status).toBe(503);
  });

  it('asks for a sign-in first', async () => {
    auth.authenticateAppRequest.mockResolvedValue(new Response(null, { status: 401 }));
    expect((await start()).status).toBe(401);
    expect(db.fetchAwayPeriods).not.toHaveBeenCalled();
  });
});
