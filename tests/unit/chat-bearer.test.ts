// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';

/**
 * The iPhone app's chat (mobile overhaul R2-4): /api/chat, a turn save and a
 * conversation PATCH take the app's Bearer Supabase access token through one
 * guard (app/api/ai/_shared/guard.ts requireCaller), beside the browser's
 * cookie session, which must behave exactly as before.
 *
 * What is pinned:
 *   - a live Bearer token is accepted, and everything that reads the user's
 *     rows gets THAT token's client (anon key plus JWT, so RLS), never the
 *     cookie client and never the service role;
 *   - a bad, expired or revoked token is a 401; Auth unreachable is a 503,
 *     never a 401; an Authorization header never falls back to a cookie;
 *   - the planner context for a Bearer caller is the server's, never the body's;
 *   - another user's conversation is refused;
 *   - the cookie path is unchanged, and cookie-only methods stay cookie-only.
 */

const USER = '6f1c2a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b';
const OTHER = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const CONV = '2f1d7c1e-8a4b-4c1e-9f0a-3b2c1d0e9f8a';
const MSG = '11111111-1111-4111-8111-111111111111';
const REPLY = '22222222-2222-4222-8222-222222222222';

const h = vi.hoisted(() => ({
  /** The cookie session's user, or null. */
  cookieUser: null as { id: string } | null,
  cookieClients: [] as unknown[],
  /** What Auth answers about a Bearer token. */
  getUser: vi.fn(),
  bearerClients: [] as unknown[],
  /** What a read of user_settings answers ("No AI, thanks"), and which client asked. */
  settings: { data: null, error: null } as { data: unknown; error: unknown },
  settingsReads: [] as string[],
}));

/** A client that answers nothing; `kind` says which path built it. */
const fakeDb = vi.hoisted(() => (kind: string) => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'is', 'order', 'limit', 'maybeSingle', 'single']) {
    chain[m] = () => chain;
  }
  chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok);
  const settings: Record<string, unknown> = {};
  for (const m of ['select', 'eq']) settings[m] = () => settings;
  settings.maybeSingle = () => {
    h.settingsReads.push(kind);
    return Promise.resolve(h.settings);
  };
  return {
    kind,
    from: (table: string) => (table === 'user_settings' ? settings : chain),
    rpc: () => Promise.resolve({ data: null, error: null }),
  };
});

// The Bearer path's client (lib/app-auth.ts builds it with supabase-js).
vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
  createClient: vi.fn(() => {
    const client = { ...fakeDb('bearer'), auth: { getUser: h.getUser } };
    h.bearerClients.push(client);
    return client;
  }),
}));

// The cookie path's client.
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

vi.mock('@/lib/openclaw-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/openclaw-registry')>()),
  notifyPlugins: vi.fn(),
}));

vi.mock('@/lib/ai-server/connections', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai-server/connections')>()),
  openModelConnection: vi.fn(),
  setConnectionStatus: vi.fn(async () => true),
  setConnectionLimit: vi.fn(async () => true),
}));

const toolsOn = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/ai-server/tool-support', () => ({ supportsTools: vi.fn(async () => toolsOn.value) }));

const adapter = vi.hoisted(() => ({ openStream: vi.fn(), completeWithTools: vi.fn() }));
vi.mock('@/lib/ai-server/providers', () => ({ getAdapter: vi.fn(() => adapter), credentialsFor: vi.fn() }));

/** Every client a planner read was handed. */
const reads = vi.hoisted(() => ({ clients: [] as unknown[] }));
vi.mock('@/lib/db', () => {
  const read =
    (value: unknown) =>
    async (...args: unknown[]) => {
      reads.clients.push(args.at(-1));
      return value;
    };
  return {
    fetchItems: vi.fn(async (_uid: string, _type: unknown, client: unknown) => {
      reads.clients.push(client);
      return [];
    }),
    fetchProjects: vi.fn(read([])),
    fetchRoutines: vi.fn(read([])),
    fetchSeasons: vi.fn(read([])),
    fetchGoals: vi.fn(read([])),
    fetchItemEvents: vi.fn(read([])),
    fetchItemTypes: vi.fn(read([{ name: 'book', label: 'Book', labelPlural: 'Books' }])),
    fetchAwayPeriods: vi.fn(read([])),
    fetchUserExtensions: vi.fn(read({})),
  };
});
vi.mock('@/lib/app-http', () => ({
  pauseZone: vi.fn(async (client: unknown) => {
    reads.clients.push(client);
    return 'Europe/London';
  }),
}));

/** The planner builder, wrapped so a test can see which item it was told to focus. */
vi.mock('@/lib/ai-context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai-context')>();
  return { ...actual, buildDsulContextParts: vi.fn(actual.buildDsulContextParts) };
});

vi.mock('@/lib/ai-server/conversations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai-server/conversations')>()),
  appendTurn: vi.fn(),
  patchConversation: vi.fn(),
  getThread: vi.fn(),
  deleteConversation: vi.fn(),
}));

import { POST as chat } from '@/app/api/chat/route';
import { POST as saveTurn } from '@/app/api/ai/conversations/[id]/turns/route';
import { DELETE as deleteConv, GET as getConv, PATCH as patchConv } from '@/app/api/ai/conversations/[id]/route';
import { openModelConnection } from '@/lib/ai-server/connections';
import { appendTurn, deleteConversation, getThread, patchConversation } from '@/lib/ai-server/conversations';
import { convFailure } from '@/app/api/ai/_shared/conversations';
import { __resetRateLimits, takeToken } from '@/lib/ai-server/rate-limit';
import { buildDsulContextParts } from '@/lib/ai-context';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const token = (claims: Record<string, unknown> = {}) =>
  [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: USER, role: 'authenticated', exp: now() + 3600, ...claims }), 'c2ln'].join('.');
const bearer = (jwt = token()) => ({ authorization: `Bearer ${jwt}` });

const ROW = {
  user_id: USER,
  provider: 'openai' as const,
  base_url: null,
  model: 'gpt-4o-mini',
  model_meta: {},
  auth_method: 'key' as const,
  key_ciphertext: 'v1:sealed',
  status: 'ok' as const,
  last_error: null,
  checked_at: null,
  limited_until: null,
};
const CREDS = { provider: 'openai' as const, apiKey: 'sk-secret-key-value', baseUrl: 'https://api.openai.com/v1' };

function postChat(body: unknown, headers: Record<string, string> = {}) {
  return chat(
    new Request('https://do.dsul.app/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  );
}

const params = (id = CONV) => ({ params: Promise.resolve({ id }) });
const turnBody = (ownerId = USER) => ({
  ownerId,
  create: { itemId: null, title: '' },
  messages: [
    { id: MSG, role: 'user', content: 'hello' },
    { id: REPLY, role: 'assistant', content: 'hi', replyTo: MSG, answerer: 'model' },
  ],
});
function postTurn(body: unknown, headers: Record<string, string> = {}, id = CONV) {
  return saveTurn(
    new Request(`https://do.dsul.app/api/ai/conversations/${id}/turns`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
    params(id)
  );
}
function patch(body: unknown, headers: Record<string, string> = {}) {
  return patchConv(
    new Request(`https://do.dsul.app/api/ai/conversations/${CONV}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
    params()
  );
}

async function frames(res: Response) {
  return (await res.text())
    .split('\n\n')
    .filter(Boolean)
    .map((f) => f.replace(/^data: /, ''))
    .map((f) => (f === '[DONE]' ? '[DONE]' : JSON.parse(f)));
}

async function* deltas(...parts: string[]) {
  for (const p of parts) yield p;
}

const hi = { messages: [{ role: 'user', content: 'plan my day' }] };
const isBearer = (c: unknown) => (c as { kind?: string })?.kind === 'bearer';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ref.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  h.cookieUser = null;
  h.cookieClients = [];
  h.bearerClients = [];
  h.settings = { data: null, error: null };
  h.settingsReads = [];
  __resetRateLimits();
  h.getUser.mockResolvedValue({ data: { user: { id: USER } }, error: null });
  reads.clients = [];
  toolsOn.value = false;
  vi.mocked(openModelConnection).mockResolvedValue({ ok: true, row: ROW, creds: CREDS, model: 'gpt-4o-mini' });
  adapter.openStream.mockImplementation(async () => deltas('Two ', 'things.'));
  vi.mocked(appendTurn).mockResolvedValue({ ok: true, value: { conversation: { id: CONV } as never, inserted: 2 } });
  vi.mocked(patchConversation).mockResolvedValue({ ok: true, value: { id: CONV } as never });
});

describe('POST /api/chat with a Bearer token', () => {
  it('streams the reply from the user\'s own model, asked about the token\'s user', async () => {
    const res = await postChat(hi, bearer());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const body = await frames(res);
    expect(body).toEqual([{ content: 'Two ' }, { content: 'things.' }, '[DONE]']);
    expect(openModelConnection).toHaveBeenCalledWith(USER);
    // Auth was asked about this token: the revocation check.
    expect(h.getUser).toHaveBeenCalledTimes(1);
    // The cookie client is never built on the Bearer path.
    expect(h.cookieClients).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(CREDS.apiKey);
  });

  it('builds the planner context itself, through the token\'s client, and ignores the body\'s', async () => {
    await (
      await postChat(
        { ...hi, context: 'INJECTED CONTEXT', contextBeyond: 'INJECTED BEYOND', typeNouns: ['injected'], timeZone: 'Asia/Tokyo' },
        bearer()
      )
    ).text();
    const system = (adapter.openStream.mock.calls[0][1] as { system: string[] }).system.join('\n');
    expect(system).not.toContain('INJECTED');
    expect(system).toContain('## dsul Context');
    // The user's own type nouns, read through their client.
    expect(system).toContain('books');
    expect(reads.clients.length).toBeGreaterThan(5);
    expect(reads.clients.every(isBearer)).toBe(true);
    const { pauseZone } = await import('@/lib/app-http');
    expect(vi.mocked(pauseZone).mock.calls[0][2]).toBe('Asia/Tokyo');
  });

  it('reads nothing of the planner when no model is connected, and answers not_connected', async () => {
    vi.mocked(openModelConnection).mockResolvedValue({ ok: false, reason: 'none' } as never);
    const res = await postChat(hi, bearer());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'not_connected' });
    expect(reads.clients).toEqual([]);
  });

  it('fails closed on an unreadable key: no chat, the existing code', async () => {
    vi.mocked(openModelConnection).mockResolvedValue({ ok: false, reason: 'key_unreadable' } as never);
    const res = await postChat(hi, bearer());
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe('not_connected');
    expect(JSON.stringify(body)).not.toMatch(/sealed|key_unreadable/);
  });

  it('a failed context read is a 503 with our own words', async () => {
    const { fetchItems } = await import('@/lib/db');
    vi.mocked(fetchItems).mockRejectedValueOnce(new Error('Key (id)=(secret row) violates'));
    const res = await postChat(hi, bearer());
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('server');
    expect(JSON.stringify(body)).not.toContain('secret row');
  });

  it.each(['PGRST301', 'PGRST303'])('a token PostgREST rejects (%s) during the context build is a 401, not a 503', async (code) => {
    const { fetchItems } = await import('@/lib/db');
    vi.mocked(fetchItems).mockRejectedValueOnce(Object.assign(new Error('JWT expired'), { code }));
    const res = await postChat(hi, bearer());
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'unauthorized' });
  });

  it('takes the Bearer user and client when a valid cookie session rides along', async () => {
    h.cookieUser = { id: OTHER };
    await (await postChat(hi, { ...bearer(), cookie: 'sb-ref-auth-token=x' })).text();
    expect(openModelConnection).toHaveBeenCalledWith(USER);
    expect(h.cookieClients).toEqual([]);
    expect(reads.clients.every(isBearer)).toBe(true);
  });

  it.each([
    ['a non-uuid', 'not-a-uuid'],
    ['an item that is not one of theirs', OTHER],
  ])('ignores %s as focusItemId', async (_, focusItemId) => {
    await (await postChat({ ...hi, focusItemId }, bearer())).text();
    expect(vi.mocked(buildDsulContextParts).mock.calls[0][0].focusItemId).toBeUndefined();
  });

  it('a change arrives as a card frame; the lookups read through the token\'s client', async () => {
    toolsOn.value = true;
    adapter.completeWithTools
      .mockResolvedValueOnce({
        text: '',
        toolCalls: [{ id: 'c1', name: 'propose_changes', args: { summary: 'Add milk', operations: [{ kind: 'create', title: 'Milk' }] } }],
      })
      .mockResolvedValueOnce({ text: 'Tap Accept to add it.', toolCalls: [] });
    const body = await frames(await postChat(hi, bearer()));
    expect(body).toEqual([
      { action: 'Suggested "Add milk"' },
      { proposal: { summary: 'Add milk', operations: [{ kind: 'create', title: 'Milk', itemType: 'task' }] } },
      { content: 'Tap Accept to add it.' },
      '[DONE]',
    ]);
    expect(reads.clients.every(isBearer)).toBe(true);
    expect(h.cookieClients).toEqual([]);
  });

  it.each([
    ['an expired token', bearer(token({ exp: now() - 60 }))],
    ['role anon', bearer(token({ role: 'anon' }))],
    ['role service_role', bearer(token({ role: 'service_role' }))],
    ['a dsul_ agent key', { authorization: `Bearer dsul_${'ab'.repeat(32)}` }],
    ['a Basic scheme', { authorization: `Basic ${token()}` }],
    ['an empty header', { authorization: '' }],
  ])('refuses %s with 401, before Auth or the connection is asked', async (_, headers) => {
    const res = await postChat(hi, headers);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'unauthorized' });
    expect(h.getUser).not.toHaveBeenCalled();
    expect(openModelConnection).not.toHaveBeenCalled();
  });

  it('refuses a token Auth says is signed out, even with a live cookie session beside it', async () => {
    h.cookieUser = { id: USER };
    h.getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    const res = await postChat(hi, { ...bearer(), cookie: 'sb-ref-auth-token=x' });
    expect(res.status).toBe(401);
    // An explicit credential that fails never falls back to the ambient one.
    expect(h.cookieClients).toEqual([]);
    expect(openModelConnection).not.toHaveBeenCalled();
  });

  it('refuses a token whose subject Auth does not vouch for', async () => {
    h.getUser.mockResolvedValue({ data: { user: { id: OTHER } }, error: null });
    expect((await postChat(hi, bearer())).status).toBe(401);
    expect(openModelConnection).not.toHaveBeenCalled();
  });

  it('answers 503 with Retry-After, never 401, when Auth cannot be asked', async () => {
    h.getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError('down', 503) });
    const res = await postChat(hi, bearer());
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    expect(await res.json()).toMatchObject({ code: 'server' });
  });

  it('refuses a cross-site browser request carrying a token', async () => {
    const res = await postChat(hi, { ...bearer(), origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
    expect(res.status).toBe(403);
    expect(openModelConnection).not.toHaveBeenCalled();
  });

  it('keys an OpenClaw session on the verified user and the checked conversation id', async () => {
    const gateway = await import('@/lib/openclaw-gateway');
    const spyConfig = vi.spyOn(gateway, 'getGatewayConfig').mockResolvedValue({ baseUrl: 'https://gw.example', token: 't', agentId: null });
    const spyStream = vi.spyOn(gateway, 'streamGatewayChat').mockResolvedValue(new ReadableStream({ start: (c) => c.close() }));
    await postChat({ ...hi, target: 'openclaw', conversationId: CONV }, bearer());
    expect(spyConfig).toHaveBeenCalledWith(USER);
    expect(spyStream.mock.calls[0][0].sessionKey).toBe(gateway.conversationSessionKey(USER, CONV));
    spyConfig.mockRestore();
    spyStream.mockRestore();
  });
});

describe('POST /api/chat: "No AI, thanks" and the hourly bucket hold for both callers', () => {
  it('refuses a Bearer caller whose account said No AI, read through the token\'s client', async () => {
    h.settings = { data: { ai_hidden: true }, error: null };
    const res = await postChat(hi, bearer());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'not_connected' });
    expect(h.settingsReads).toEqual(['bearer']);
    expect(openModelConnection).not.toHaveBeenCalled();
    expect(reads.clients).toEqual([]);
  });

  it('refuses a cookie caller whose account said No AI, through the cookie client, on either answerer', async () => {
    h.cookieUser = { id: USER };
    h.settings = { data: { ai_hidden: true }, error: null };
    const res = await postChat(hi);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'not_connected' });
    const gw = await postChat({ ...hi, target: 'openclaw', conversationId: CONV });
    expect(gw.status).toBe(409);
    expect(await gw.json()).toMatchObject({ code: 'not_connected' });
    expect(h.settingsReads).toEqual(['cookie', 'cookie']);
    expect(openModelConnection).not.toHaveBeenCalled();
  });

  it('chats when the account has not hidden AI, or the column is missing (060 not applied)', async () => {
    h.settings = { data: { ai_hidden: false }, error: null };
    expect((await postChat(hi, bearer())).status).toBe(200);
    h.settings = { data: null, error: { code: '42703' } };
    expect((await postChat(hi, bearer())).status).toBe(200);
  });

  it('a hidden read the token fails is a 401 on the Bearer path; another failure is a 503', async () => {
    h.settings = { data: null, error: { code: 'PGRST303' } };
    expect((await postChat(hi, bearer())).status).toBe(401);
    h.settings = { data: null, error: { code: '57014' } };
    const res = await postChat(hi, bearer());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'server' });
  });

  it('refuses the 121st turn in an hour with 429 rate_limit, on the Bearer path', async () => {
    for (let i = 0; i < 119; i++) takeToken(USER, 'chat');
    expect((await postChat(hi, bearer())).status).toBe(200);
    const res = await postChat(hi, bearer());
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBeTruthy();
    expect(await res.json()).toMatchObject({ code: 'rate_limit' });
    expect(openModelConnection).toHaveBeenCalledTimes(1);
  });

  it('counts a browser\'s turns in the same bucket', async () => {
    h.cookieUser = { id: USER };
    for (let i = 0; i < 120; i++) takeToken(USER, 'chat');
    const res = await postChat(hi);
    expect(res.status).toBe(429);
    expect(openModelConnection).not.toHaveBeenCalled();
  });

  it('spends no token on a malformed body', async () => {
    for (let i = 0; i < 119; i++) takeToken(USER, 'chat');
    expect((await postChat({ messages: [] }, bearer())).status).toBe(400);
    expect((await postChat(hi, bearer())).status).toBe(200);
  });
});

describe('POST /api/chat with the cookie session (unchanged)', () => {
  it('answers a signed-in browser, with the body\'s context and the cookie client', async () => {
    h.cookieUser = { id: USER };
    await (await postChat({ ...hi, context: 'BROWSER CONTEXT' })).text();
    const system = (adapter.openStream.mock.calls[0][1] as { system: string[] }).system.join('\n');
    expect(system).toContain('BROWSER CONTEXT');
    expect(h.bearerClients).toEqual([]);
    // The server builds no context for a browser.
    expect(reads.clients).toEqual([]);
  });

  it('401s no session and 403s a cross-site request', async () => {
    expect((await postChat(hi)).status).toBe(401);
    h.cookieUser = { id: USER };
    expect((await postChat(hi, { origin: 'https://evil.example' })).status).toBe(403);
  });
});

describe('POST /api/ai/conversations/<id>/turns with a Bearer token', () => {
  it('saves through the token\'s client, scoped to the token\'s user', async () => {
    const res = await postTurn(turnBody(), bearer());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ conversation: { id: CONV }, inserted: 2 });
    const [db, uid, id] = vi.mocked(appendTurn).mock.calls[0];
    expect(isBearer(db)).toBe(true);
    expect(uid).toBe(USER);
    expect(id).toBe(CONV);
    expect(h.cookieClients).toEqual([]);
  });

  it('refuses a save queued under another account (403), before any write', async () => {
    const res = await postTurn(turnBody(OTHER), bearer());
    expect(res.status).toBe(403);
    expect(appendTurn).not.toHaveBeenCalled();
  });

  it('answers 404 for a conversation that is not this user\'s', async () => {
    vi.mocked(appendTurn).mockResolvedValue({ ok: false, reason: 'not_found' });
    const res = await postTurn({ ...turnBody(), create: undefined }, bearer());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('clips a long message rather than refusing it', async () => {
    const body = turnBody();
    body.messages[0].content = 'x'.repeat(9_000);
    expect((await postTurn(body, bearer())).status).toBe(200);
    const saved = vi.mocked(appendTurn).mock.calls[0][3].messages[0];
    expect(saved.content.length).toBe(8_000);
  });

  it.each([
    ['an expired token', bearer(token({ exp: now() - 60 })), 401],
    ['a dsul_ agent key', { authorization: `Bearer dsul_${'ab'.repeat(32)}` }, 401],
  ])('refuses %s', async (_, headers, status) => {
    expect((await postTurn(turnBody(), headers)).status).toBe(status);
    expect(appendTurn).not.toHaveBeenCalled();
  });

  it('answers 503 auth_unavailable with Retry-After when Auth cannot be asked, never the missing-schema body', async () => {
    h.getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError('down', 502) });
    const res = await postTurn(turnBody(), bearer());
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    const body = await res.json();
    expect(body).toEqual({ error: 'auth_unavailable' });
    // `unavailable` is migration 057 missing, which a client latches as
    // "saving off for the session": a blip must never read as that.
    const missing = await convFailure({ reason: 'missing_schema' }).json();
    expect(missing).toEqual({ error: 'unavailable' });
    expect(body).not.toEqual(missing);
    expect(appendTurn).not.toHaveBeenCalled();
  });

  it.each(['PGRST301', 'PGRST303'])('answers a token PostgREST rejects (%s) with 401, so the phone refreshes', async (code) => {
    vi.mocked(appendTurn).mockResolvedValue({ ok: false, reason: 'db', code });
    const res = await postTurn(turnBody(), bearer());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
  });

  it('answers a thrown rejected token with 401 too', async () => {
    vi.mocked(appendTurn).mockRejectedValue(Object.assign(new Error('JWT expired'), { code: 'PGRST303' }));
    expect((await postTurn(turnBody(), bearer())).status).toBe(401);
  });

  it('keeps any other database failure a 500, and the cookie path\'s PGRST303 a 500', async () => {
    vi.mocked(appendTurn).mockResolvedValue({ ok: false, reason: 'db', code: '57014' });
    expect((await postTurn(turnBody(), bearer())).status).toBe(500);
    h.cookieUser = { id: USER };
    vi.mocked(appendTurn).mockResolvedValue({ ok: false, reason: 'db', code: 'PGRST303' });
    expect((await postTurn(turnBody())).status).toBe(500);
  });

  it('takes the Bearer user and client when a valid cookie session rides along', async () => {
    h.cookieUser = { id: OTHER };
    const res = await postTurn(turnBody(), { ...bearer(), cookie: 'sb-ref-auth-token=x' });
    expect(res.status).toBe(200);
    const [db, uid] = vi.mocked(appendTurn).mock.calls[0];
    expect(isBearer(db)).toBe(true);
    expect(uid).toBe(USER);
    expect(h.cookieClients).toEqual([]);
  });

  it('keeps the cookie path: a browser saves with its own client', async () => {
    h.cookieUser = { id: USER };
    expect((await postTurn(turnBody())).status).toBe(200);
    expect((vi.mocked(appendTurn).mock.calls[0][0] as unknown as { kind: string }).kind).toBe('cookie');
    expect(h.bearerClients).toEqual([]);
  });
});

describe('/api/ai/conversations/<id>: PATCH takes a Bearer token; GET and DELETE stay cookie-only', () => {
  it('records a tally through the token\'s client', async () => {
    const res = await patch({ addChanges: { added: 1 } }, bearer());
    expect(res.status).toBe(200);
    const [db, uid] = vi.mocked(patchConversation).mock.calls[0];
    expect(isBearer(db)).toBe(true);
    expect(uid).toBe(USER);
  });

  it('refuses a bad token', async () => {
    expect((await patch({ addChanges: { added: 1 } }, bearer(token({ exp: now() - 1 })))).status).toBe(401);
    expect(patchConversation).not.toHaveBeenCalled();
  });

  it('takes a rename and a star from a Bearer caller, through the token\'s client', async () => {
    expect((await patch({ title: 'Groceries', starred: true }, bearer())).status).toBe(200);
    const [db, , , p] = vi.mocked(patchConversation).mock.calls[0];
    expect(isBearer(db)).toBe(true);
    expect(p).toEqual({ title: 'Groceries', starred: true });
  });

  it('answers an Auth blip with 503 auth_unavailable, never the missing-schema body', async () => {
    h.getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError('down', 503) });
    const res = await patch({ addChanges: { added: 1 } }, bearer());
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    expect(await res.json()).toEqual({ error: 'auth_unavailable' });
  });

  it('answers a token PostgREST rejects with 401', async () => {
    vi.mocked(patchConversation).mockResolvedValue({ ok: false, reason: 'db', code: 'PGRST301' });
    expect((await patch({ addChanges: { added: 1 } }, bearer())).status).toBe(401);
    vi.mocked(patchConversation).mockRejectedValue(Object.assign(new Error('x'), { code: 'PGRST303' }));
    expect((await patch({ addChanges: { added: 1 } }, bearer())).status).toBe(401);
  });

  it('GET and DELETE ignore a Bearer token', async () => {
    const get = await getConv(new Request(`https://do.dsul.app/api/ai/conversations/${CONV}`, { headers: bearer() }), params());
    const del = await deleteConv(
      new Request(`https://do.dsul.app/api/ai/conversations/${CONV}`, { method: 'DELETE', headers: bearer() }),
      params()
    );
    expect(get.status).toBe(401);
    expect(del.status).toBe(401);
    expect(getThread).not.toHaveBeenCalled();
    expect(deleteConversation).not.toHaveBeenCalled();
    expect(h.getUser).not.toHaveBeenCalled();
  });
});
