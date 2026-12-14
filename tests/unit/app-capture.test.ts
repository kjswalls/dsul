import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * POST /api/app/items — capture from the iPhone into the braindump.
 *
 * Three things matter beyond "a row lands":
 *   - it is the web's own capture (addTask with no bucket): same fields, same
 *     `order` rule, same `create` event, and the same silence toward the
 *     OpenClaw webhook, which the browser never reaches;
 *   - it is idempotent by the phone's id, so a retry after a lost response is
 *     a 200 and not a 500 on the primary key;
 *   - a collision with a row that is not this user's live task says nothing
 *     about that row.
 */

const USER = '6f1c2a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b';
const ITEM = '0b7e4a52-9c1d-4f3e-8a2b-5d6c7e8f9a0b';

type Result = { data?: unknown; error?: unknown; count?: number | null };
interface Query {
  table: string;
  calls: [string, unknown[]][];
}

const h = vi.hoisted(() => ({
  createClient: vi.fn(),
  notifyPlugins: vi.fn(),
  afterItemWrite: vi.fn(),
}));
// The recipe runner's one door: here only the listener the route passes.
vi.mock('@/lib/recipes/server', () => ({ afterItemWrite: h.afterItemWrite }));

vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
  createClient: h.createClient,
}));
vi.mock('@/lib/openclaw-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/openclaw-registry')>()),
  notifyPlugins: h.notifyPlugins,
}));

let queries: Query[] = [];
let respond: (q: Query) => Result;

/** A query builder: every method chains, and awaiting it asks `respond`. */
function from(table: string) {
  const q: Query = { table, calls: [] };
  queries.push(q);
  const builder: unknown = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
            Promise.resolve()
              .then(() => respond(q))
              .then(resolve, reject);
        }
        return (...args: unknown[]) => {
          q.calls.push([String(prop), args]);
          return builder;
        };
      },
    },
  );
  return builder;
}

const called = (q: Query, method: string) => q.calls.filter(([m]) => m === method).map(([, args]) => args);
const op = (q: Query) => (['insert', 'update', 'select'] as const).find((m) => called(q, m).length > 0);
const inserts = (table: string) =>
  queries.filter((q) => q.table === table && op(q) === 'insert').map((q) => called(q, 'insert')[0][0] as Record<string, unknown>);

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = () =>
  [b64({ alg: 'HS256' }), b64({ sub: USER, role: 'authenticated', exp: Date.now() / 1000 + 3600 }), 'sig'].join('.');

import { POST } from '@/app/api/app/items/route';

const capture = (body: unknown) =>
  POST(
    new Request('https://do.dsul.app/api/app/items', {
      method: 'POST',
      headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

/** Wait out the fire-and-forget event insert. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let taskCount: number;
let insertResult: Result;
let existing: Record<string, unknown> | null;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ref.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  queries = [];
  taskCount = 5;
  insertResult = { data: null, error: null };
  existing = null;
  respond = (q) => {
    if (q.table === 'item_events') return { data: null, error: null };
    if (q.table !== 'items') return { data: null, error: { code: 'XX000', message: `unexpected ${q.table}` } };
    if (op(q) === 'insert') return insertResult;
    const select = called(q, 'select')[0];
    const head = (select?.[1] as { head?: boolean } | undefined)?.head;
    if (head) return { data: null, error: null, count: taskCount };
    return { data: existing, error: null };
  };
  h.createClient.mockImplementation(() => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER } }, error: null })) },
    from,
  }));
});

describe('POST /api/app/items', () => {
  it('creates the web’s braindump task, appended after every other task', async () => {
    const res = await capture({ id: ITEM, title: '  Buy stamps  ' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, id: ITEM });

    const [row] = inserts('items');
    expect(row).toMatchObject({
      id: ITEM,
      user_id: USER,
      type: 'task',
      title: 'Buy stamps',
      status: 'pending',
      is_scheduled: false,
      time_bucket: null,
      start_date: null,
      start_time: null,
      parent_item_id: null,
      order: 5,
      completed_dates: [],
      skipped_dates: [],
    });
  });

  it('counts `order` the way the store’s tasks.length does', async () => {
    await capture({ id: ITEM, title: 'Buy stamps' });
    const count = queries.find((q) => q.table === 'items' && op(q) === 'select')!;
    expect(called(count, 'select')).toEqual([['id', { count: 'exact', head: true }]]);
    // Every live task-like row that is not a subtask.
    expect(count.calls).toEqual(
      expect.arrayContaining([
        ['eq', ['user_id', USER]],
        ['neq', ['type', 'habit']],
        ['is', ['parent_item_id', null]],
        ['is', ['deleted_at', null]],
      ]),
    );
  });

  it('writes the create event, and fires no webhook', async () => {
    await capture({ id: ITEM, title: 'Buy stamps' });
    await settle();
    expect(inserts('item_events')).toEqual([
      { user_id: USER, item_id: ITEM, item_type: 'task', action: 'create', payload: { title: 'Buy stamps' } },
    ]);
    expect(h.notifyPlugins).not.toHaveBeenCalled();
  });

  it('stores the phone’s uppercase uuid in Postgres’s lowercase', async () => {
    const res = await capture({ id: ITEM.toUpperCase(), title: 'Buy stamps' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, id: ITEM });
    expect(inserts('items')[0].id).toBe(ITEM);
  });

  describe('a retry', () => {
    const duplicate = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "items_pkey"' } };

    it('of a capture that landed answers 200 with the same body', async () => {
      insertResult = duplicate;
      existing = { id: ITEM, type: 'task', deleted_at: null };
      const res = await capture({ id: ITEM, title: 'Buy stamps' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, id: ITEM });
      // Re-read by id under the user's client, which is what makes "visible"
      // mean "theirs".
      const reread = queries.filter((q) => q.table === 'items' && op(q) === 'select').at(-1)!;
      expect(reread.calls).toContainEqual(['eq', ['id', ITEM]]);
      expect(h.notifyPlugins).not.toHaveBeenCalled();
    });

    it('also lands after the title was edited in between', async () => {
      // Matched on owner, type and liveness, never on title: an edit made on
      // the web before the retry is not a different capture.
      insertResult = duplicate;
      existing = { id: ITEM, type: 'task', deleted_at: null, title: 'Buy stamps (2nd class)' };
      expect((await capture({ id: ITEM, title: 'Buy stamps' })).status).toBe(200);
    });

    it.each([
      ['someone else’s row, invisible under RLS', null],
      ['a trashed row', { id: ITEM, type: 'task', deleted_at: '2026-10-01T10:00:00+00:00' }],
      ['a row of another type', { id: ITEM, type: 'habit', deleted_at: null }],
    ])('against %s is a 409 that says nothing about it', async (_, row) => {
      insertResult = duplicate;
      existing = row;
      const res = await capture({ id: ITEM, title: 'Buy stamps' });
      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: 'conflict' });
      expect(text).not.toMatch(/duplicate|items_pkey|habit|deleted/);
    });
  });

  it('500s a count that fails, before anything is inserted', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = respond;
    respond = (q) =>
      q.table === 'items' && op(q) === 'select' && (called(q, 'select')[0]?.[1] as { head?: boolean } | undefined)?.head
        ? { data: null, error: { code: 'XX000', message: 'internal error' }, count: null }
        : base(q);
    const res = await capture({ id: ITEM, title: 'Buy stamps' });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'failed' });
    expect(inserts('items')).toEqual([]);
    spy.mockRestore();
  });

  it('500s any other insert failure without the database’s words', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    insertResult = { data: null, error: { code: '23514', message: 'new row violates check constraint "items_status_check"' } };
    const res = await capture({ id: ITEM, title: 'Buy stamps' });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'failed' });
    spy.mockRestore();
  });

  it.each([
    ['invalid JSON', '{'],
    ['no id', { title: 'Buy stamps' }],
    ['an id that is not a uuid', { id: 'abc', title: 'Buy stamps' }],
    ['no title', { id: ITEM }],
    ['a blank title', { id: ITEM, title: '   ' }],
    ['a title over 500 characters', { id: ITEM, title: 'x'.repeat(501) }],
    ['a title that is not a string', { id: ITEM, title: 42 }],
  ])('400s %s and writes nothing', async (_, body) => {
    const res = await capture(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid');
    expect(inserts('items')).toEqual([]);
  });

  it('takes a 500-character title', async () => {
    expect((await capture({ id: ITEM, title: 'x'.repeat(500) })).status).toBe(201);
  });
});

/** "I add an item" recipes run on the server for a phone capture (memory/plans/mods.md, build order 6). */
describe('POST /api/app/items: recipes', () => {
  it('a capture that made the row raises item.created once, after the insert', async () => {
    await capture({ id: ITEM, title: 'Buy stamps' });
    expect(h.afterItemWrite.mock.calls).toEqual([[{ kind: 'item.created', userId: USER, itemId: ITEM, type: 'task' }]]);
  });

  it('a retry that found the row raises nothing', async () => {
    insertResult = { data: null, error: { code: '23505', message: 'duplicate' } };
    existing = { id: ITEM, type: 'task', deleted_at: null };
    expect((await capture({ id: ITEM, title: 'Buy stamps' })).status).toBe(200);
    expect(h.afterItemWrite).not.toHaveBeenCalled();
  });

  it('a failed capture raises nothing', async () => {
    insertResult = { data: null, error: { code: 'XX000', message: 'nope' } };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await capture({ id: ITEM, title: 'Buy stamps' })).status).toBe(500);
    expect(h.afterItemWrite).not.toHaveBeenCalled();
  });

  it('a listener that throws still answers 201', async () => {
    h.afterItemWrite.mockImplementationOnce(() => {
      throw new Error('recipes down');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await capture({ id: ITEM, title: 'Buy stamps' })).status).toBe(201);
  });
});

/**
 * A typed capture (R3): an AI card's `create` row on the phone, made as the
 * web's card apply makes it (planner-store.ts applyProposal), with the type,
 * repeat and day decided by the registry.
 */
describe('POST /api/app/items with a type', () => {
  let ownedTypes: string[];
  let zone: string | null;
  let topHabitOrder: number | null;

  beforeEach(() => {
    ownedTypes = ['book'];
    zone = 'Pacific/Auckland';
    topHabitOrder = 7;
    const base = respond;
    respond = (q) => {
      if (q.table === 'item_types') {
        const name = called(q, 'eq').find(([col]) => col === 'name')?.[1] as string;
        return { data: ownedTypes.includes(name) ? [{ name }] : [], error: null };
      }
      if (q.table === 'user_settings') return { data: zone ? { timezone: zone } : null, error: null };
      // nextHabitOrder: the highest live habit's order.
      if (q.table === 'items' && called(q, 'select')[0]?.[0] === 'order') {
        return { data: topHabitOrder === null ? [] : [{ order: topHabitOrder }], error: null };
      }
      return base(q);
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    // 2026-12-14 22:30 UTC is already the 15th (a Tuesday) in Auckland.
    vi.setSystemTime(new Date('2026-12-14T22:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a habit with no repeat is the web’s new habit: daily, Anytime, no day, last among habits', async () => {
    const res = await capture({ id: ITEM, title: 'Stretch', itemType: 'habit' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, id: ITEM });
    const [row] = inserts('items');
    expect(row).toMatchObject({
      id: ITEM,
      type: 'habit',
      title: 'Stretch',
      status: 'pending',
      repeat_frequency: 'daily',
      repeat_days: null,
      repeat_month_day: null,
      time_bucket: 'anytime',
      streak: 0,
      completed_dates: [],
      skipped_dates: [],
      daily_counts: {},
      order: 8,
      project: null,
    });
    // Habits are date-blind: the row carries no start_date column at all.
    expect(row.start_date ?? null).toBeNull();
    expect(h.afterItemWrite.mock.calls).toEqual([[{ kind: 'item.created', userId: USER, itemId: ITEM, type: 'habit' }]]);
  });

  it('the first habit is order 0', async () => {
    topHabitOrder = null;
    await capture({ id: ITEM, title: 'Stretch', itemType: 'habit' });
    expect(inserts('items')[0].order).toBe(0);
  });

  it('a habit takes its repeat', async () => {
    await capture({ id: ITEM, title: 'Swim', itemType: 'habit', repeat: { frequency: 'custom', days: [1, 3, 5] } });
    expect(inserts('items')[0]).toMatchObject({ repeat_frequency: 'custom', repeat_days: [1, 3, 5], repeat_month_day: null });
  });

  it('drops a day sent for a habit, as a card’s create drops it (date-blind)', async () => {
    const res = await capture({ id: ITEM, title: 'Stretch', itemType: 'habit', startDate: '2026-12-20' });
    expect(res.status).toBe(201);
    expect(inserts('items')[0].start_date ?? null).toBeNull();
  });

  it('refuses a habit that never repeats with frequency_not_allowed', async () => {
    const res = await capture({ id: ITEM, title: 'Stretch', itemType: 'habit', repeat: { frequency: 'none' } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'frequency_not_allowed' });
    expect(inserts('items')).toEqual([]);
  });

  it('a task with a day lands on it, Anytime and scheduled', async () => {
    await capture({ id: ITEM, title: 'Dentist', startDate: '2026-12-21' });
    expect(inserts('items')[0]).toMatchObject({
      type: 'task',
      start_date: '2026-12-21',
      time_bucket: 'anytime',
      is_scheduled: true,
      order: 5,
    });
  });

  it('a repeating task with no day starts on its first repeat day from today in the account’s zone', async () => {
    // Today is Tue 15 Dec in Auckland; the first Saturday from it is the 19th.
    await capture({ id: ITEM, title: 'Clean', itemType: 'task', repeat: { frequency: 'custom', days: [6] } });
    expect(inserts('items')[0]).toMatchObject({
      start_date: '2026-12-19',
      repeat_frequency: 'custom',
      repeat_days: [6],
      time_bucket: 'anytime',
      is_scheduled: true,
    });
  });

  it('a daily task with no day starts today in the account’s zone, not the server’s', async () => {
    await capture({ id: ITEM, title: 'Water plants', repeat: { frequency: 'daily' } });
    expect(inserts('items')[0].start_date).toBe('2026-12-15');
  });

  it('falls back to UTC when the account has no zone', async () => {
    zone = null;
    await capture({ id: ITEM, title: 'Water plants', repeat: { frequency: 'daily' } });
    expect(inserts('items')[0].start_date).toBe('2026-12-14');
  });

  it('a monthly task keeps its day of the month', async () => {
    await capture({ id: ITEM, title: 'Rent', repeat: { frequency: 'monthly', monthDay: 1 }, startDate: '2027-01-01' });
    expect(inserts('items')[0]).toMatchObject({ repeat_frequency: 'monthly', repeat_month_day: 1, start_date: '2027-01-01' });
  });

  it('a task with repeat none is an undated braindump task', async () => {
    await capture({ id: ITEM, title: 'Buy stamps', repeat: { frequency: 'none' } });
    expect(inserts('items')[0]).toMatchObject({ start_date: null, time_bucket: null, is_scheduled: false, repeat_frequency: null });
  });

  it('a custom type the caller owns is stored under its bare slug, order 0', async () => {
    const res = await capture({ id: ITEM, title: 'Dune', itemType: 'book', startDate: '2026-12-20' });
    expect(res.status).toBe(201);
    expect(inserts('items')[0]).toMatchObject({ type: 'book', start_date: '2026-12-20', time_bucket: 'anytime', order: 0 });
    // Asked of the caller's own types, under their client.
    const typeRead = queries.find((q) => q.table === 'item_types')!;
    expect(typeRead.calls).toEqual(expect.arrayContaining([['eq', ['user_id', USER]], ['eq', ['name', 'book']]]));
    expect(h.afterItemWrite.mock.calls[0][0]).toMatchObject({ type: 'book', date: '2026-12-20' });
  });

  it('an undated custom-type item lands in the braindump', async () => {
    await capture({ id: ITEM, title: 'Dune', itemType: 'book' });
    expect(inserts('items')[0]).toMatchObject({ type: 'book', start_date: null, time_bucket: null, is_scheduled: false });
  });

  it.each([
    ['a slug the caller has no type for', 'movie'],
    ['another user’s slug, invisible under RLS', 'secret'],
    ['the envelope word itself', 'custom'],
  ])('refuses %s with unknown_type, writing nothing', async (_, itemType) => {
    const res = await capture({ id: ITEM, title: 'Dune', itemType });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'unknown_type' });
    expect(inserts('items')).toEqual([]);
  });

  it('500s a type read that fails, writing nothing', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = respond;
    respond = (q) => (q.table === 'item_types' ? { data: null, error: { code: 'XX000', message: 'down' } } : base(q));
    const res = await capture({ id: ITEM, title: 'Dune', itemType: 'book' });
    expect(res.status).toBe(500);
    expect(inserts('items')).toEqual([]);
    spy.mockRestore();
  });

  it.each([
    ['days beside daily', { frequency: 'daily', days: [1] }],
    ['custom with no days', { frequency: 'custom' }],
    ['days out of order', { frequency: 'custom', days: [3, 1] }],
    ['a day twice', { frequency: 'custom', days: [1, 1] }],
    ['monthly with no day', { frequency: 'monthly' }],
    ['a month day beside weekly', { frequency: 'weekdays', monthDay: 3 }],
    ['a month day of 32', { frequency: 'monthly', monthDay: 32 }],
    ['an unknown frequency', { frequency: 'hourly' }],
    ['an unknown key', { frequency: 'daily', every: 2 }],
  ])('400s a repeat with %s, as the repeat intent does', async (_, repeat) => {
    const res = await capture({ id: ITEM, title: 'Swim', itemType: 'habit', repeat });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid');
    expect(inserts('items')).toEqual([]);
  });

  it.each([
    ['a start date that is no day', { startDate: '2026-02-30' }],
    ['a start date with a time', { startDate: '2026-12-20T10:00' }],
    ['a type that is not a string', { itemType: 3 }],
    ['a blank type', { itemType: '  ' }],
  ])('400s %s', async (_, extra) => {
    const res = await capture({ id: ITEM, title: 'Swim', ...extra });
    expect(res.status).toBe(400);
    expect(inserts('items')).toEqual([]);
  });

  describe('a retry', () => {
    const duplicate = { data: null, error: { code: '23505', message: 'duplicate key' } };

    it('of a habit that landed answers 200 and raises nothing', async () => {
      insertResult = duplicate;
      existing = { id: ITEM, type: 'habit', deleted_at: null };
      const res = await capture({ id: ITEM, title: 'Stretch', itemType: 'habit' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, id: ITEM });
      expect(h.afterItemWrite).not.toHaveBeenCalled();
    });

    it('of a custom item that landed answers 200', async () => {
      insertResult = duplicate;
      existing = { id: ITEM, type: 'book', deleted_at: null };
      expect((await capture({ id: ITEM, title: 'Dune', itemType: 'book' })).status).toBe(200);
    });

    it('against a row of another type is a 409', async () => {
      insertResult = duplicate;
      existing = { id: ITEM, type: 'task', deleted_at: null };
      const res = await capture({ id: ITEM, title: 'Stretch', itemType: 'habit' });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'conflict' });
    });
  });
});
