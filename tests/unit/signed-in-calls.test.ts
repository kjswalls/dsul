import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTransientDbError } from '@/lib/db-errors';

describe('signedInCalls', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('refuses only a database call under the public key, as an unreachable server', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://db.test');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'public');
    vi.resetModules();
    const sent = vi.fn(async () => new Response('[]'));
    vi.stubGlobal('fetch', sent);
    const { signedInCalls } = await import('@/lib/supabase');
    const call = (path: string, method: string, key: string) =>
      signedInCalls(`http://db.test${path}`, { method, headers: { Authorization: `Bearer ${key}` } });

    const err = await call('/rest/v1/items', 'PATCH', 'public').catch((e: unknown) => e);
    expect(isTransientDbError(err)).toBe(true);
    // A read too: it would answer empty, and read as an account with nothing in it.
    await expect(call('/rest/v1/items', 'GET', 'public')).rejects.toThrow();
    expect(sent).not.toHaveBeenCalled();

    await call('/rest/v1/items', 'PATCH', 'mine');
    await call('/rest/v1/items', 'GET', 'mine');
    await call('/auth/v1/token', 'POST', 'public');
    expect(sent).toHaveBeenCalledTimes(3);
  });
});
