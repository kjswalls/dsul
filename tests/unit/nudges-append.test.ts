import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * lib/nudges/service.ts appendDismissedNudges: the append RPC (migration 093)
 * first, and the old whole-set upsert while the function is missing, latched
 * for the page. It never throws, whatever the database says.
 */
const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  upsert: vi.fn(async (...args: [unknown, unknown]) => (void args, { error: null as null | { message: string } })),
}));
vi.mock('@/lib/supabase', () => ({
  createClient: () => ({
    rpc: db.rpc,
    from: () => ({ upsert: db.upsert }),
  }),
}));

import { __resetAppendRpcForTests, appendDismissedNudges, isMissingAppendRpc } from '@/lib/nudges/service';

const missing = { data: null, status: 404, error: { code: 'PGRST202', message: 'Could not find the function' } };

beforeEach(() => {
  db.rpc.mockReset();
  db.upsert.mockClear();
  __resetAppendRpcForTests();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('appendDismissedNudges', () => {
  it('appends through the RPC and answers the stored set', async () => {
    db.rpc.mockResolvedValueOnce({ data: ['x', 'a'], error: null, status: 200 });
    await expect(appendDismissedNudges('u1', ['a'], ['a'])).resolves.toEqual(['x', 'a']);
    expect(db.rpc).toHaveBeenCalledWith('append_dismissed_nudges', { ids: ['a'] });
    expect(db.upsert).not.toHaveBeenCalled();
  });

  it('falls back to the whole-set upsert when the RPC is missing, and stops asking', async () => {
    db.rpc.mockResolvedValue(missing);
    await expect(appendDismissedNudges('u1', ['b'], ['a', 'b'])).resolves.toBeNull();
    expect(db.upsert).toHaveBeenCalledWith({ user_id: 'u1', dismissed_nudges: ['a', 'b'] }, { onConflict: 'user_id' });

    await appendDismissedNudges('u1', ['c'], ['a', 'b', 'c']);
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(db.upsert).toHaveBeenLastCalledWith({ user_id: 'u1', dismissed_nudges: ['a', 'b', 'c'] }, { onConflict: 'user_id' });
  });

  it('treats a bare 404 or 42883 as missing too', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, status: 404, error: { message: 'Not Found' } });
    await appendDismissedNudges('u1', ['a'], ['a']);
    expect(db.upsert).toHaveBeenCalledTimes(1);
    expect(isMissingAppendRpc({ code: '42883' })).toBe(true);
    expect(isMissingAppendRpc({ code: '42501', status: 401 })).toBe(false);
    expect(isMissingAppendRpc(null)).toBe(false);
  });

  it('logs any other failure and writes nothing (no replace over a real error)', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, status: 500, error: { code: '57014', message: 'timeout' } });
    await expect(appendDismissedNudges('u1', ['a'], ['a'])).resolves.toBeNull();
    expect(db.upsert).not.toHaveBeenCalled();
    // Still available: the next dismissal tries the RPC again.
    db.rpc.mockResolvedValueOnce({ data: ['a'], error: null, status: 200 });
    await expect(appendDismissedNudges('u1', ['a'], ['a'])).resolves.toEqual(['a']);
  });

  it('never throws, even when the client does', async () => {
    db.rpc.mockRejectedValueOnce(new Error('offline'));
    await expect(appendDismissedNudges('u1', ['a'], ['a'])).resolves.toBeNull();
  });

  it('keeps only strings from the answer', async () => {
    db.rpc.mockResolvedValueOnce({ data: ['a', 3, null], error: null, status: 200 });
    await expect(appendDismissedNudges('u1', ['a'], ['a'])).resolves.toEqual(['a']);
  });
});
