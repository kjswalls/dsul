// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

/**
 * /api/app/items/:id/files[/:fileId] (lib/app-item-files.ts): the iPhone's
 * item files. Every statement runs on the caller's own client (RLS is the
 * guard), the row never names a user or an agent, and the bytes never pass
 * through the route: row, then the phone's own upload, then ready.
 */

const USER = '22222222-0000-4000-8000-000000000002';
const ITEM = '11111111-0000-4000-8000-000000000001';
const FILE = '33333333-0000-4000-8000-000000000003';

type Result = { data: unknown; error: { code?: string; message?: string } | null };

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  calls: [] as unknown[][],
  results: {} as Record<string, Result>,
  info: { data: { size: 1234, contentType: 'image/jpeg' }, error: null } as {
    data: { size?: number; contentType?: string } | null;
    error: unknown;
  },
}));

vi.mock('@/lib/app-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/app-auth')>()),
  authenticateAppRequest: h.auth,
}));

/** A chain whose awaited result is h.results[<op>] (select, insert, update, delete, maybeSingle). */
function client() {
  const query = (table: string) => {
    let op = 'select';
    const chain: Record<string, unknown> = {};
    const record = (name: string) => (...args: unknown[]) => {
      h.calls.push([table, name, ...args]);
      if (name === 'insert' || name === 'update' || name === 'delete') op = name;
      return chain;
    };
    for (const name of ['select', 'insert', 'update', 'delete', 'eq', 'order']) chain[name] = record(name);
    chain.single = () => Promise.resolve(h.results[op] ?? { data: {}, error: null });
    chain.maybeSingle = () => Promise.resolve(h.results.maybeSingle ?? { data: null, error: null });
    chain.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(h.results[op] ?? { data: [], error: null }).then(resolve, reject);
    return chain;
  };
  return {
    from: (t: string) => query(t),
    storage: {
      from: (bucket: string) => ({
        info: (p: string) => (h.calls.push(['storage', bucket, 'info', p]), Promise.resolve(h.info)),
        remove: (p: string[]) => (h.calls.push(['storage', bucket, 'remove', ...p]), Promise.resolve({ error: null })),
        createSignedUrl: (p: string, ttl: number, opts?: unknown) => (
          h.calls.push(['storage', bucket, 'sign', p, ttl, opts]),
          Promise.resolve({ data: { signedUrl: `https://x/${p}` }, error: null })
        ),
        createSignedUrls: (paths: string[]) =>
          Promise.resolve({ data: paths.map((p) => ({ path: p, signedUrl: `https://t/${p}`, error: null })), error: null }),
      }),
    },
  };
}

const lib = await import('@/lib/app-item-files');

const req = (body?: unknown, method = body === undefined ? 'GET' : 'POST') =>
  new Request('https://do.dsul.app/api/app/items/x/files', {
    method,
    headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const row = (over: Record<string, unknown> = {}) => ({
  id: FILE,
  item_id: ITEM,
  name: 'receipt.jpg',
  mime: 'image/jpeg',
  size: 1234,
  path: `${USER}/${FILE}`,
  ready: false,
  created_at: '2026-12-27T00:00:00Z',
  ...over,
});

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ref.supabase.co/');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  h.calls.length = 0;
  h.results = {};
  h.info = { data: { size: 1234, contentType: 'image/jpeg' }, error: null };
  h.auth.mockResolvedValue({ userId: USER, client: client() });
});

describe('who may call', () => {
  it('answers the auth check’s own refusal', async () => {
    h.auth.mockResolvedValue(NextResponse.json({ error: 'unauthorized' }, { status: 401 }));
    for (const res of [
      await lib.listAppItemFiles(req(), ITEM),
      await lib.startAppItemFile(req({ name: 'a', size: 1 }), ITEM),
      await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE),
      await lib.linkAppItemFile(req(), ITEM, FILE),
      await lib.deleteAppItemFile(req(undefined, 'DELETE'), ITEM, FILE),
    ]) {
      expect(res.status).toBe(401);
    }
    expect(h.calls).toEqual([]);
  });

  it('a malformed id is not found, and asks nothing', async () => {
    expect((await lib.listAppItemFiles(req(), 'nope')).status).toBe(404);
    expect((await lib.linkAppItemFile(req(), ITEM, 'nope')).status).toBe(404);
    expect(h.calls).toEqual([]);
  });
});

describe('the list', () => {
  it('serves ready files and links for the pictures', async () => {
    h.results.select = { data: [row({ ready: true })], error: null };
    const res = await lib.listAppItemFiles(req(), ITEM);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body.available).toBe(true);
    expect(body.files).toEqual([
      { id: FILE, name: 'receipt.jpg', mime: 'image/jpeg', size: 1234, createdAt: '2026-12-27T00:00:00Z', addedBy: null },
    ]);
    expect(body.thumbs[FILE]).toBe(`https://t/${USER}/${FILE}`);
    expect(h.calls).toContainEqual(['item_files', 'eq', 'ready', true]);
  });

  it('says files are not available before 073', async () => {
    h.results.select = { data: null, error: { code: '42P01' } };
    expect(await (await lib.listAppItemFiles(req(), ITEM)).json()).toEqual({ files: [], thumbs: {}, available: false });
  });
});

describe('starting an upload', () => {
  it('writes the row the browser would, under the caller’s own path', async () => {
    const res = await lib.startAppItemFile(req({ name: '../../Receipt\u0007.jpg', mime: 'Image/JPEG; q=1', size: 1234 }), ITEM);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.bucket).toBe('item-files');
    expect(body.path).toBe(`${USER}/${body.fileId}`);
    expect(body.upload).toEqual({
      url: `https://ref.supabase.co/storage/v1/object/item-files/${USER}/${body.fileId}`,
      apikey: 'anon',
    });
    const insert = h.calls.find((c) => c[1] === 'insert')!;
    expect(insert[2]).toEqual({
      id: body.fileId,
      item_id: ITEM,
      name: 'Receipt.jpg',
      mime: 'image/jpeg',
      size: 1234,
      path: `${USER}/${body.fileId}`,
    });
    // Never the columns only the service role sends.
    expect(insert[2]).not.toHaveProperty('user_id');
    expect(insert[2]).not.toHaveProperty('added_by');
  });

  it('a deploy with no Supabase address writes no row', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    expect((await lib.startAppItemFile(req({ name: 'a', size: 1 }), ITEM)).status).toBe(503);
    expect(h.calls).toEqual([]);
  });

  it('refuses a size the bucket would, before writing', async () => {
    expect((await lib.startAppItemFile(req({ name: 'a', size: 10 * 1024 * 1024 + 1 }), ITEM)).status).toBe(400);
    expect((await lib.startAppItemFile(req({ name: 'a', size: 0 }), ITEM)).status).toBe(400);
    expect(h.calls).toEqual([]);
  });

  it('words the caps and another account’s item as codes', async () => {
    h.results.insert = { data: null, error: { code: 'P0001', message: 'item_files_limit_item' } };
    let res = await lib.startAppItemFile(req({ name: 'a', size: 1 }), ITEM);
    expect([res.status, await res.json()]).toEqual([409, { error: 'item_full' }]);
    h.results.insert = { data: null, error: { code: 'P0001', message: 'item_files_limit_bytes' } };
    res = await lib.startAppItemFile(req({ name: 'a', size: 1 }), ITEM);
    expect([res.status, await res.json()]).toEqual([409, { error: 'account_full' }]);
    h.results.insert = { data: null, error: { code: '42501', message: 'new row violates row-level security' } };
    expect((await lib.startAppItemFile(req({ name: 'a', size: 1 }), ITEM)).status).toBe(404);
  });
});

describe('finishing an upload', () => {
  it('checks the bytes are there at the declared size, then marks it ready', async () => {
    h.results.maybeSingle = { data: row(), error: null };
    h.results.update = { data: [{ id: FILE }], error: null };
    const res = await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE);
    expect(res.status).toBe(200);
    expect((await res.json()).file.id).toBe(FILE);
    expect(h.calls).toContainEqual(['storage', 'item-files', 'info', `${USER}/${FILE}`]);
    expect(h.calls).toContainEqual(['item_files', 'update', { ready: true }]);
  });

  it('a file already ready answers again without asking Storage', async () => {
    h.results.maybeSingle = { data: row({ ready: true }), error: null };
    expect((await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE)).status).toBe(200);
    expect(h.calls.some((c) => c[0] === 'storage')).toBe(false);
  });

  it('bytes that never arrived are not_uploaded, and nothing is removed', async () => {
    h.results.maybeSingle = { data: row(), error: null };
    h.info = { data: null, error: { message: 'Object not found', status: 400 } };
    const res = await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE);
    expect([res.status, await res.json()]).toEqual([409, { error: 'not_uploaded' }]);
    expect(h.calls.some((c) => c[1] === 'update' || c[1] === 'delete' || c[2] === 'remove')).toBe(false);
  });

  it('bytes of another size than declared take the row and the bytes away', async () => {
    h.results.maybeSingle = { data: row(), error: null };
    h.info = { data: { size: 999_999, contentType: 'image/jpeg' }, error: null };
    const res = await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE);
    expect([res.status, await res.json()]).toEqual([409, { error: 'size_mismatch' }]);
    expect(h.calls).toContainEqual(['storage', 'item-files', 'remove', `${USER}/${FILE}`]);
    expect(h.calls).toContainEqual(['item_files', 'delete']);
    expect(h.calls.some((c) => c[1] === 'update')).toBe(false);
  });

  it('bytes stored under another type than declared are taken away too', async () => {
    h.results.maybeSingle = { data: row(), error: null };
    h.info = { data: { size: 1234, contentType: 'text/html' }, error: null };
    const res = await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE);
    expect([res.status, await res.json()]).toEqual([409, { error: 'type_mismatch' }]);
    expect(h.calls).toContainEqual(['storage', 'item-files', 'remove', `${USER}/${FILE}`]);
  });

  it('Storage being down, or answering no size, removes nothing', async () => {
    h.results.maybeSingle = { data: row(), error: null };
    h.info = { data: null, error: { message: 'bad gateway', status: 502 } };
    expect((await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE)).status).toBe(503);
    h.info = { data: { contentType: 'image/jpeg' }, error: null };
    expect((await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE)).status).toBe(503);
    expect(h.calls.some((c) => c[1] === 'update' || c[1] === 'delete' || c[2] === 'remove')).toBe(false);
  });

  it('a retried ready on an agent’s file says who added it', async () => {
    h.results.maybeSingle = { data: row({ ready: true, added_by: 'openclaw' }), error: null };
    const res = await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE);
    expect((await res.json()).file.addedBy).toBe('openclaw');
  });

  it('no row of yours is not found', async () => {
    h.results.maybeSingle = { data: null, error: null };
    expect((await lib.finishAppItemFile(req({ action: 'ready' }), ITEM, FILE)).status).toBe(404);
  });

  it('takes only the ready action', async () => {
    expect((await lib.finishAppItemFile(req({ action: 'rename' }), ITEM, FILE)).status).toBe(400);
  });
});

describe('opening and deleting', () => {
  it('a ready file opens through a one-minute link', async () => {
    h.results.maybeSingle = { data: row({ ready: true }), error: null };
    const res = await lib.linkAppItemFile(req(), ITEM, FILE);
    expect(await res.json()).toEqual({ url: `https://x/${USER}/${FILE}` });
    expect(h.calls).toContainEqual(['storage', 'item-files', 'sign', `${USER}/${FILE}`, 60, undefined]);
  });

  it('a file not ready yet has no link', async () => {
    h.results.maybeSingle = { data: row(), error: null };
    expect((await lib.linkAppItemFile(req(), ITEM, FILE)).status).toBe(404);
  });

  it('a delete removes the bytes, then the row', async () => {
    h.results.maybeSingle = { data: row({ ready: true }), error: null };
    const res = await lib.deleteAppItemFile(req(undefined, 'DELETE'), ITEM, FILE);
    expect(res.status).toBe(200);
    const removeAt = h.calls.findIndex((c) => c[2] === 'remove');
    const deleteAt = h.calls.findIndex((c) => c[1] === 'delete');
    expect(removeAt).toBeGreaterThan(-1);
    expect(deleteAt).toBeGreaterThan(removeAt);
  });
});

describe('cleanMime', () => {
  it('keeps a plain type and turns anything else into a download', () => {
    expect(lib.cleanMime('image/png')).toBe('image/png');
    expect(lib.cleanMime('Text/Plain; charset=utf-8')).toBe('text/plain');
    expect(lib.cleanMime(undefined)).toBe('application/octet-stream');
    expect(lib.cleanMime('<script>')).toBe('application/octet-stream');
    expect(lib.cleanMime('image/svg+xml')).toBe('image/svg+xml');
    expect(lib.cleanMime(`${'a'.repeat(100)}/${'b'.repeat(100)}`)).toBe('application/octet-stream');
  });
});
