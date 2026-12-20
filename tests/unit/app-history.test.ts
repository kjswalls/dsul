import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import type { ItemEvent } from '@/lib/db';
import { buildHistory } from '@/lib/item-history';

/**
 * GET /api/app/items/:id/history (lib/app-history.ts): the iPhone's History,
 * the web chip's own rows (buildHistory), flat and newest first.
 *
 * The route's answer over the events below is written to
 * tests/fixtures/app/item-history-response.json, which DsulCore's decoder reads
 * (ItemHistoryTests.swift):
 *
 *   UPDATE_FIXTURES=1 pnpm test tests/unit/app-history.test.ts
 */

const FIXTURE = path.resolve(__dirname, '../fixtures/app/item-history-response.json');
const ITEM = '11111111-0000-4000-8000-000000000001';

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  result: { data: [] as unknown[] | null, error: null as { code?: string } | null },
  calls: [] as string[][],
}));

vi.mock('@/lib/app-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/app-auth')>()),
  authenticateAppRequest: h.auth,
}));

function client() {
  const chain = {
    from: (t: string) => (h.calls.push(['from', t]), chain),
    select: (c: string) => (h.calls.push(['select', c]), chain),
    eq: (k: string, v: string) => (h.calls.push(['eq', k, v]), chain),
    order: (k: string) => (h.calls.push(['order', k]), chain),
    limit: () => Promise.resolve(h.result),
  };
  return chain;
}

/** Fixed instants, so the fixture never changes from run to run. */
const row = (id: string, action: string, payload: Record<string, unknown>, created: string) => ({
  id,
  item_id: ITEM,
  item_type: 'task',
  action,
  payload,
  created_at: created,
});
const ROWS = [
  row('e5', 'update', { status: 'completed' }, '2026-12-17T18:30:00.123456+00:00'),
  row('e4', 'update', { title: 'Call the dentist', by: 'ai' }, '2026-12-17T17:00:00+00:00'),
  row('e3', 'update', { notes: 'a note' }, '2026-12-16T16:00:00+00:00'),
  row('e2', 'update', { startDate: '2026-12-18' }, '2026-12-15T15:00:00+00:00'),
  row('e1', 'create', { title: 'Call' }, '2026-12-10T09:00:00+00:00'),
];

const get = async (id = ITEM) => {
  const { GET } = await import('@/app/api/app/items/[id]/history/route');
  return GET(new Request(`http://x/api/app/items/${id}/history`), { params: Promise.resolve({ id }) });
};

beforeEach(() => {
  h.calls = [];
  h.result = { data: ROWS, error: null };
  h.auth.mockResolvedValue({ userId: 'u1', client: client() });
});

describe('GET /api/app/items/:id/history', () => {
  it('answers the web chip’s rows, flat and newest first, on the caller’s client', async () => {
    const res = await get(ITEM.toUpperCase());
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = await res.json();
    expect(h.calls).toContainEqual(['from', 'item_events']);
    expect(h.calls).toContainEqual(['eq', 'item_id', ITEM]);

    const events = ROWS.map(
      (r) =>
        ({
          id: r.id,
          itemId: r.item_id,
          itemType: r.item_type,
          action: r.action,
          payload: r.payload,
          createdAt: r.created_at,
        }) as ItemEvent
    );
    const expected = buildHistory(events, new Date()).flatMap((d) => d.rows);
    expect(body.rows.map((r: { key: string }) => r.key)).toEqual(expected.map((r) => r.key));
    const ats = body.rows.map((r: { at: string }) => Date.parse(r.at));
    expect(ats).toEqual([...ats].sort((a, b) => b - a));
    expect(body.rows[0]).toMatchObject({ icon: 'done', text: 'Marked done', by: null, happened: true });
    expect(body.rows.find((r: { actor: string }) => r.actor === 'ai')).toMatchObject({ by: 'AI', happened: true });
    expect(body.rows.find((r: { text: string }) => r.text === 'Edited the notes')).toMatchObject({ happened: false });
    expect(body.rows.at(-1)).toMatchObject({ icon: 'added', at: '2026-12-10T09:00:00.000Z' });

    const json = JSON.stringify(body, null, 2) + '\n';
    if (process.env.UPDATE_FIXTURES === '1' || !existsSync(FIXTURE)) writeFileSync(FIXTURE, json);
    expect(readFileSync(FIXTURE, 'utf8')).toBe(json);
  });

  it('refuses a caller the auth refuses, before any read', async () => {
    h.auth.mockResolvedValue(NextResponse.json({ error: 'unauthorized' }, { status: 401 }));
    expect((await get()).status).toBe(401);
    expect(h.calls).toEqual([]);
  });

  it('refuses an id that is not a uuid', async () => {
    expect((await get('nope')).status).toBe(400);
    expect(h.calls).toEqual([]);
  });

  it('answers no rows when the table is missing, and 500 on any other failure', async () => {
    h.result = { data: null, error: { code: '42P01' } };
    expect(await (await get()).json()).toEqual({ rows: [] });
    h.result = { data: null, error: { code: 'XX000' } };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await get()).status).toBe(500);
  });

  it('answers no rows for an item with no events (or not the caller’s)', async () => {
    h.result = { data: [], error: null };
    expect(await (await get()).json()).toEqual({ rows: [] });
  });
});
