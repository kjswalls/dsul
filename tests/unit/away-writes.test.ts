import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A trip's writes against what the database lets a signed-in user write.
 * Migration 071 grants columns, not the table, and one ungranted column
 * refuses the whole statement (403). Starting a trip sent user_id, so no trip
 * was ever saved, and every other test mocks lib/db (2026-12-30).
 */

const toast = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast }));

import { createAwayPeriod, updateAwayPeriod } from '@/lib/db';
import { startVacation } from '@/lib/away-actions';
import { EMPTY_KEEP, type AwayPeriod } from '@/lib/away';
import { useAwayStore } from '@/lib/away-store';

const sql = readFileSync('supabase/migrations/071_away_periods.sql', 'utf8');
const granted = (verb: string) =>
  new RegExp(`grant ${verb} \\(([^)]+)\\) on public\\.away_periods`).exec(sql)![1].split(',').map((c) => c.trim());

const answer = vi.hoisted(() => ({ error: null as unknown }));
const sent = vi.hoisted(() => ({ insert: [] as string[], update: [] as string[] }));
const client = vi.hoisted(() => ({
  from: () => {
    const done = {
      eq: () => done,
      then: (resolve: (v: unknown) => void) => resolve({ error: answer.error }),
    };
    return {
      insert: (row: object) => ((sent.insert = Object.keys(row)), done),
      update: (row: object) => ((sent.update = Object.keys(row)), done),
    };
  },
}));
vi.mock('@/lib/supabase', async (orig) => ({ ...(await orig<typeof import('@/lib/supabase')>()), createClient: () => client }));

const trip: AwayPeriod = { id: 'p', startsOn: '2026-10-11', keep: EMPTY_KEEP, returns: {}, fromTrip: {} };
const periods = () => useAwayStore.getState().periods;

beforeEach(() => {
  toast.mockClear();
  answer.error = null;
  sent.insert = [];
  sent.update = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  useAwayStore.setState({ periods: [], loaded: true, available: true, userId: 'u' });
});

describe("a trip's writes", () => {
  it('insert only columns a signed-in user may insert', async () => {
    await createAwayPeriod(trip);
    expect(sent.insert).toContain('starts_on');
    expect(granted('insert')).toEqual(expect.arrayContaining(sent.insert));
  });

  it('update only columns a signed-in user may update', async () => {
    await updateAwayPeriod('u', 'p', { startsOn: '2026-10-11', endsOn: undefined, keep: EMPTY_KEEP, returns: {}, fromTrip: {} });
    expect(sent.update).toHaveLength(5);
    expect(granted('update')).toEqual(expect.arrayContaining(sent.update));
  });
});

describe('starting a trip', () => {
  it('stays on once saved, and says so once', async () => {
    startVacation();
    await vi.waitFor(() => expect(sent.insert).not.toEqual([]));
    await Promise.resolve();
    expect(periods()).toHaveLength(1);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('says so when the server refuses it, and shows no trip', async () => {
    answer.error = { code: '42501', message: 'permission denied for table away_periods' };
    startVacation();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(2));
    expect(toast.mock.calls[1][0]).toBe('Vacation mode didn’t save. Check your connection and try again.');
    expect(periods()).toHaveLength(0);
  });

  it('puts a refused change back', async () => {
    // Under way or coming, whatever today is.
    useAwayStore.setState({ periods: [{ ...trip, startsOn: '2999-01-01' }] });
    answer.error = { code: '500' };
    startVacation({ startsOn: '2999-02-01' });
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(2));
    expect(periods()[0].startsOn).toBe('2999-01-01');
  });
});
