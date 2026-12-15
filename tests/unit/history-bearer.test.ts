// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';

/**
 * History on the iPhone app (mobile overhaul R3): the conversation list, one
 * thread, its DELETE and search take the app's Bearer token through the same
 * guard as /api/chat, a turn save and PATCH (app/api/ai/_shared/guard.ts
 * requireCaller; chat-bearer.test.ts pins those).
 *
 * What is pinned, per route:
 *   - a live Bearer token is accepted, and the read or delete runs through
 *     THAT token's client (anon key plus JWT, so RLS) scoped to the token's
 *     user, never the cookie client and never the service role;
 *   - another user's conversation is a 404 (the real lib code over a client
 *     that, like RLS, answers nothing that is not the caller's);
 *   - a bad token is a 401, Auth unreachable a 503 auth_unavailable, an
 *     Authorization header never falls back to a cookie;
 *   - a cross-site request is a 403 on either path;
 *   - the cookie path still answers a browser.
 */

const USER = '6f1c2a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b';
const OTHER = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const CONV = '2f1d7c1e-8a4b-4c1e-9f0a-3b2c1d0e9f8a';

const h = vi.hoisted(() => ({
  cookieUser: null as { id: string } | null,
  cookieClients: [] as unknown[],
  getUser: vi.fn(),
  bearerClients: [] as unknown[],
  /** Every `.eq(col, value)` a query made, per client kind. */
  filters: [] as Array<{ kind: string; table: string; col: string; value: unknown }>,
}));

/**
 * A client that, like RLS plus the code's own user filter, holds one
 * conversation owned by OTHER and answers nothing to anyone else: every read
 * comes back empty for USER, so a request for that conversation is a 404.
 */
const fakeDb = vi.hoisted(() => (kind: string) => {
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'insert', 'update', 'delete', 'is', 'or', 'lt', 'order', 'limit', 'maybeSingle', 'single']) {
      chain[m] = () => chain;
    }
    chain.eq = (col: string, value: unknown) => {
      h.filters.push({ kind, table, col, value });
      return chain;
    };
    // maybeSingle reads answer null; list / delete reads answer [].
    let single = false;
    chain.maybeSingle = () => {
      single = true;
      return chain;
    };
    chain.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({ data: single ? null : [], error: null }).then(ok);
    return chain;
  };
  return { kind, from, rpc: () => Promise.resolve({ data: [], error: null }) };
});

vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
  createClient: vi.fn(() => {
    const client = { ...fakeDb('bearer'), auth: { getUser: h.getUser } };
    h.bearerClients.push(client);
    return client;
  }),
}));

vi.mock('@/lib/supabase-server', () => ({
  createClient: vi.fn(async () => {
    const client = {
      ...fakeDb('cookie'),
      auth: {
        getUser: vi.fn(async () => ({ data: { user: h.cookieUser }, error: h.cookieUser ? null : { message: 'no' } })),
      },
    };
    h.cookieClients.push(client);
    return client;
  }),
}));

vi.mock('@/lib/supabase-service', () => ({
  createServiceClient: vi.fn(() => {
    throw new Error('the service role is never used on these paths');
  }),
}));

// The real reads and writes, wrapped so a test can see the client and user
// they were handed, or stand in an answer.
vi.mock('@/lib/ai-server/conversations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai-server/conversations')>();
  return {
    ...actual,
    listConversations: vi.fn(actual.listConversations),
    conversationForItem: vi.fn(actual.conversationForItem),
    getThread: vi.fn(actual.getThread),
    deleteConversation: vi.fn(actual.deleteConversation),
    searchConversations: vi.fn(actual.searchConversations),
  };
});

import { GET as listGet } from '@/app/api/ai/conversations/route';
import { DELETE as oneDelete, GET as oneGet } from '@/app/api/ai/conversations/[id]/route';
import { POST as searchPost } from '@/app/api/ai/conversations/search/route';
import {
  conversationForItem,
  deleteConversation,
  getThread,
  listConversations,
  searchConversations,
} from '@/lib/ai-server/conversations';
import { __resetRateLimits } from '@/lib/ai-server/rate-limit';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const token = (claims: Record<string, unknown> = {}) =>
  [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: USER, role: 'authenticated', exp: now() + 3600, ...claims }), 'c2ln'].join('.');
const bearer = (jwt = token()) => ({ authorization: `Bearer ${jwt}` });
const isBearer = (c: unknown) => (c as { kind?: string })?.kind === 'bearer';
const params = (id = CONV) => ({ params: Promise.resolve({ id }) });
const BASE = 'https://do.dsul.app/api/ai/conversations';

const list = (headers: Record<string, string> = {}, query = '') => listGet(new Request(`${BASE}${query}`, { headers }));
const thread = (headers: Record<string, string> = {}, id = CONV) => oneGet(new Request(`${BASE}/${id}`, { headers }), params(id));
const del = (headers: Record<string, string> = {}, id = CONV) =>
  oneDelete(new Request(`${BASE}/${id}`, { method: 'DELETE', headers }), params(id));
const search = (headers: Record<string, string> = {}, body: unknown = { q: 'groceries' }) =>
  searchPost(
    new Request(`${BASE}/search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  );

/** Each History route, with the lib call that does its work. */
const ROUTES: Array<[string, (headers?: Record<string, string>) => Promise<Response>, () => unknown]> = [
  ['list GET', (hd) => list(hd), () => listConversations],
  ['item GET', (hd) => list(hd, `?itemId=${CONV}`), () => conversationForItem],
  ['thread GET', (hd) => thread(hd), () => getThread],
  ['DELETE', (hd) => del(hd), () => deleteConversation],
  ['search POST', (hd) => search(hd), () => searchConversations],
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ref.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  h.cookieUser = null;
  h.cookieClients = [];
  h.bearerClients = [];
  h.filters = [];
  __resetRateLimits();
  h.getUser.mockResolvedValue({ data: { user: { id: USER } }, error: null });
});

describe('History routes with a Bearer token', () => {
  it.each(ROUTES)('%s runs through the token\'s client, as the token\'s user', async (_, call, fn) => {
    const res = await call(bearer());
    // Nothing of USER's in the fake: a list is empty, one conversation a 404.
    expect([200, 404]).toContain(res.status);
    const mock = vi.mocked(fn() as (...a: unknown[]) => unknown);
    expect(mock).toHaveBeenCalledTimes(1);
    const [db, uid] = mock.mock.calls[0];
    expect(isBearer(db)).toBe(true);
    expect(uid).toBe(USER);
    expect(h.getUser).toHaveBeenCalledTimes(1);
    expect(h.cookieClients).toEqual([]);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('lists through the token\'s client and filters on the token\'s user', async () => {
    const res = await list(bearer());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ conversations: [], starred: [], nextCursor: null });
    const userFilters = h.filters.filter((f) => f.col === 'user_id');
    expect(userFilters.length).toBeGreaterThan(0);
    expect(userFilters.every((f) => f.kind === 'bearer' && f.value === USER)).toBe(true);
  });

  it('answers 404 for a conversation that is not the caller\'s, read or delete', async () => {
    const read = await thread(bearer());
    expect(read.status).toBe(404);
    expect(await read.json()).toEqual({ error: 'not_found' });
    const gone = await del(bearer());
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: 'not_found' });
    // Both asked only for the caller's own row.
    const convFilters = h.filters.filter((f) => f.table === 'chat_conversations' && f.col === 'user_id');
    expect(convFilters.length).toBeGreaterThan(0);
    expect(convFilters.every((f) => f.value === USER)).toBe(true);
  });

  it('serves a thread the caller owns', async () => {
    vi.mocked(getThread).mockResolvedValueOnce({
      ok: true,
      value: { conversation: { id: CONV } as never, messages: [], hasEarlier: false },
    });
    const res = await thread(bearer());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ conversation: { id: CONV }, messages: [], hasEarlier: false });
  });

  it('deletes a conversation the caller owns', async () => {
    vi.mocked(deleteConversation).mockResolvedValueOnce({ ok: true, value: true });
    const res = await del(bearer());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('searches as the caller (chat_search scopes itself to auth.uid())', async () => {
    const res = await search(bearer());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ results: [] });
    expect(isBearer(vi.mocked(searchConversations).mock.calls[0][0])).toBe(true);
  });

  it.each(ROUTES)('%s refuses an expired, anon, service_role or agent token with 401, before Auth', async (_, call, fn) => {
    for (const headers of [
      bearer(token({ exp: now() - 60 })),
      bearer(token({ role: 'anon' })),
      bearer(token({ role: 'service_role' })),
      { authorization: `Bearer dsul_${'ab'.repeat(32)}` },
      { authorization: '' },
    ]) {
      const res = await call(headers);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
    expect(h.getUser).not.toHaveBeenCalled();
    expect(fn()).not.toHaveBeenCalled();
  });

  it.each(ROUTES)('%s never falls back to a live cookie when the token fails', async (_, call, fn) => {
    h.cookieUser = { id: USER };
    h.getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    const res = await call({ ...bearer(), cookie: 'sb-ref-auth-token=x' });
    expect(res.status).toBe(401);
    expect(h.cookieClients).toEqual([]);
    expect(fn()).not.toHaveBeenCalled();
  });

  it.each(ROUTES)('%s takes the Bearer user when another user\'s cookie rides along', async (_, call, fn) => {
    h.cookieUser = { id: OTHER };
    await call({ ...bearer(), cookie: 'sb-ref-auth-token=x' });
    const [db, uid] = vi.mocked(fn() as (...a: unknown[]) => unknown).mock.calls[0];
    expect(isBearer(db)).toBe(true);
    expect(uid).toBe(USER);
    expect(h.cookieClients).toEqual([]);
  });

  it.each(ROUTES)('%s refuses a token whose subject Auth does not vouch for', async (_, call, fn) => {
    h.getUser.mockResolvedValue({ data: { user: { id: OTHER } }, error: null });
    expect((await call(bearer())).status).toBe(401);
    expect(fn()).not.toHaveBeenCalled();
  });

  it.each(ROUTES)('%s answers an Auth blip with 503 auth_unavailable and Retry-After', async (_, call, fn) => {
    h.getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError('down', 503) });
    const res = await call(bearer());
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    expect(await res.json()).toEqual({ error: 'auth_unavailable' });
    expect(fn()).not.toHaveBeenCalled();
  });

  it.each(ROUTES)('%s refuses a cross-site request carrying a token with 403', async (_, call, fn) => {
    const res = await call({ ...bearer(), origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
    expect(res.status).toBe(403);
    expect(fn()).not.toHaveBeenCalled();
  });

  it.each(ROUTES)('%s answers a token PostgREST rejects with 401, so the phone refreshes', async (_, call, fn) => {
    vi.mocked(fn() as (...a: unknown[]) => Promise<unknown>).mockResolvedValueOnce({ ok: false, reason: 'db', code: 'PGRST303' });
    expect((await call(bearer())).status).toBe(401);
    vi.mocked(fn() as (...a: unknown[]) => Promise<unknown>).mockRejectedValueOnce(
      Object.assign(new Error('JWT expired'), { code: 'PGRST301' })
    );
    expect((await call(bearer())).status).toBe(401);
  });
});

describe('History routes with the cookie session', () => {
  it.each(ROUTES)('%s still answers a signed-in browser, through the cookie client', async (_, call, fn) => {
    h.cookieUser = { id: USER };
    const res = await call({ 'sec-fetch-site': 'same-origin', origin: 'https://do.dsul.app' });
    expect([200, 404]).toContain(res.status);
    const [db, uid] = vi.mocked(fn() as (...a: unknown[]) => unknown).mock.calls[0];
    expect((db as { kind: string }).kind).toBe('cookie');
    expect(uid).toBe(USER);
    expect(h.bearerClients).toEqual([]);
  });

  it.each(ROUTES)('%s 401s no session and 403s a cross-site request', async (_, call, fn) => {
    expect((await call()).status).toBe(401);
    h.cookieUser = { id: USER };
    expect((await call({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect(fn()).not.toHaveBeenCalled();
  });

  it('keeps a cookie caller\'s PGRST303 a 500 (only a token\'s expiry is a 401)', async () => {
    h.cookieUser = { id: USER };
    vi.mocked(getThread).mockResolvedValueOnce({ ok: false, reason: 'db', code: 'PGRST303' });
    expect((await thread()).status).toBe(500);
  });
});
