import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';

/**
 * POST /api/app/items/:id — the iPhone's verbs on an item.
 *
 * `complete` has to do exactly what the web's tick does for the same row, and
 * the three kinds of row do three different things (lib/item-toggle.ts and the
 * store's toggleHabitStatus / toggleTaskStatus):
 *   - a habit: the per-date RPC with the streak, then a status/tally update and
 *     its event; a counted habit's tally is merged one date at a time;
 *   - a recurring task: the per-date RPC and nothing else;
 *   - a one-off: the scalar status, and its event.
 * Every per-date completion is reported to a live stake after the response.
 *
 * `schedule` is the web's drop of a braindump row onto an hour.
 *
 * `skip` is the store's setItemSkipped: on a habit, toggleHabitStatus to
 * skipped or pending (the completion cleared either way, the skip RPC only on
 * a change, the status snapshot); on a task-like row, the two per-date RPCs and
 * nothing else. `move` is moveTaskToDate, behind lib/row-moves.ts's Reschedule gate.
 * `pause` is setItemPaused, resolved by lib/item-pause.ts in the user's zone.
 *
 * `title` and `notes` are the item panel's typed fields, one key each, through
 * lib/item-edit.ts; `delete` is deleteTask (the subtasks read first, then one
 * deleteItem each, parent first) or deleteHabit, and answers 200 for a row
 * already in the Trash. tests/fixtures/day/edit-writes.json, which the web's
 * own gestures wrote, is replayed through the route: every write it records is
 * the row update the route makes, column for column.
 *
 * `addSubtask` is the panel's subtask field, addTask under the item: a new
 * task row with capture's `order`, idempotent by the phone's id, and taken
 * back to the Trash when the parent went while it was added. `resetStreak` is
 * resetHabitStreak, the counter alone, and nothing at 0. Both replay from the
 * same fixture.
 *
 * `priority`, `timesPerDay` and `reminder` are the panel's chips, one column
 * each but the reminder's two, which are written together as the dialog writes
 * them; never reminder_sent_key or a snooze. They replay from the fixture too.
 *
 * `time` is the panel's Time chip, the dialog's commitEdit over the keys sent
 * (lib/item-edit.ts timeEditPatch): one update where the web makes up to two,
 * a project block released only when the part of day moves, and never the
 * date. It replays from the fixture as well.
 *
 * `repeat` is the panel's Repeat chip (lib/item-edit.ts repeatEditPatch): its
 * three columns together, or nothing when the row already says it, and then
 * any goal role the new rule left untrue taken back (lib/goal-roles.ts), on
 * the user's own client, a failure there logged and the answer still 200. It
 * replays from the fixture too; the demotion is pinned here, since the
 * fixture's store holds no goals.
 *
 * `project` is the panel's project chip, written as the bulk Move to project
 * writes it (lib/item-edit.ts projectRefilePatch) for the project the route
 * reads first, under RLS: its own name and id, a parked task released from
 * the block it leaves, nothing when it is already there by folded name and
 * id, and 409 `project_gone` for a project missing, trashed or another
 * user's. It replays from the fixture too, whose store files the item by the
 * name the route reads here.
 *
 * `collect` is the routine and season chips' toggle (the store's
 * setItemsCollected) for one item, written as ONE join-table row (lib/db.ts
 * addContainerMember / removeContainerMember), never the container's list: an
 * add goes last in a routine's order, a member already is a 23505 answered
 * 200, and a routine or season missing, trashed or another user's is 409
 * `container_gone`. No item row, no event. It replays from the fixture too,
 * whose `member` lists are the store's.
 *
 * `unschedule` is Move to Braindump, the store's unscheduleTask:
 * UNSCHEDULE_TASK_PATCH's four columns and its event, behind lib/row-moves.ts
 * canSendToBraindump asked of the row on its own day and a live goal's
 * milestones (goal_items, then goals not in the Trash), each refusal a 409
 * `not_unschedulable`; 200 with no write for a row already in the braindump's
 * shape, so a retry lands once. tests/fixtures/day/verb-writes.json's
 * `unschedule` cases, the store's own writes, replay through it.
 *
 * And nothing here reaches the OpenClaw webhook, which the browser never does.
 */

const USER = '6f1c2a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b';
const ITEM = '0b7e4a52-9c1d-4f3e-8a2b-5d6c7e8f9a0b';
const PARENT = '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a';
const PROJECT = '3c9e1d7a-5b2f-4e8c-9a1d-2f4b6c8e0a13';
const ROUTINE = '9e4b2c6a-1d3f-4a5b-8c7d-0e2f4a6b8c1d';
const DATE = '2026-10-02';
const TOMORROW = '2026-10-03';
/**
 * 8pm on Oct 2 in Los Angeles, the stored zone, and already Oct 3 in UTC: a
 * pause resolved in the wrong zone writes the wrong day.
 */
const NOW = '2026-10-03T03:00:00.000Z';

type Result = { data?: unknown; error?: unknown; count?: number | null };
interface Query {
  table: string;
  calls: [string, unknown[]][];
}

const h = vi.hoisted(() => ({
  createClient: vi.fn(),
  notifyPlugins: vi.fn(),
  after: vi.fn(),
  reportLiveCompletion: vi.fn(),
  serviceClient: { service: true },
  afterItemWrite: vi.fn(),
}));

vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
  createClient: h.createClient,
}));
vi.mock('@/lib/openclaw-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/openclaw-registry')>()),
  notifyPlugins: h.notifyPlugins,
}));
// after() throws outside a request scope, and the report is the thing under
// test: the mock collects the callback so a test can run it.
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: h.after,
}));
vi.mock('@/lib/stakes/live', () => ({ reportLiveCompletion: h.reportLiveCompletion }));
// The recipe runner's one door (lib/recipes/server). Its own tests run it; here
// it is only the listener the route hands the handler.
vi.mock('@/lib/recipes/server', () => ({ afterItemWrite: h.afterItemWrite }));
vi.mock('@/lib/supabase-service', () => ({
  createServiceClient: () => h.serviceClient,
  resolveUserIdFromApiKey: vi.fn(),
}));

let queries: Query[] = [];
let respond: (q: Query) => Result;
let rpc: ReturnType<typeof vi.fn>;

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
const op = (q: Query) => (['insert', 'update', 'delete', 'select'] as const).find((m) => called(q, m).length > 0);
/** complete's snooze clear (clearSnooze), which `writes` leaves out: its own describe pins it. */
const isSnoozeClear = (q: Query) =>
  q.table === 'items' &&
  op(q) === 'update' &&
  JSON.stringify(called(q, 'update')[0][0]) === JSON.stringify({ reminder_snooze_until: null, reminder_snooze_date: null });
const snoozeClears = () => queries.filter(isSnoozeClear);
const writes = (table: string, method: 'insert' | 'update') =>
  queries
    .filter((q) => q.table === table && op(q) === method && !isSnoozeClear(q))
    .map((q) => called(q, method)[0][0] as Record<string, unknown>);

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = () =>
  [b64({ alg: 'HS256' }), b64({ sub: USER, role: 'authenticated', exp: Date.now() / 1000 + 3600 }), 'sig'].join('.');

import { POST } from '@/app/api/app/items/[id]/route';
import { postItemWrite } from '@/lib/app-api';
import { updatesToRow } from '@/lib/db';
import { UNSCHEDULE_TASK_PATCH } from '@/lib/item-edit';
import { itemTypeName } from '@/lib/item-registry';
import type { Item } from '@/lib/planner-types';

const write = (body: unknown, id = ITEM) =>
  POST(
    new Request(`https://do.dsul.app/api/app/items/${id}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

/** Wait out the fire-and-forget event insert. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Run what the route handed to after(), the way Next would once it answered. */
async function runAfter() {
  for (const [callback] of h.after.mock.calls) await (callback as () => Promise<void>)();
}

/** WRITE_ROW_COLUMNS: what every intent reads. */
const BASE_COLUMNS =
  'id, type, parent_item_id, repeat_frequency, status, start_date, time_bucket, in_project_block, ' +
  'skipped_dates, daily_counts, current_day_count, paused_at, paused_until';

const HABIT = {
  id: ITEM,
  type: 'habit',
  parent_item_id: null,
  repeat_frequency: 'daily',
  status: 'pending',
  start_date: null,
  time_bucket: 'morning',
  in_project_block: null,
  skipped_dates: ['2026-09-30'],
  daily_counts: { '2026-10-01': 3 },
  current_day_count: 1,
  paused_at: null,
  paused_until: null,
};
const RECURRING_TASK = {
  id: ITEM,
  type: 'task',
  parent_item_id: null,
  repeat_frequency: 'weekdays',
  status: 'pending',
  start_date: '2026-09-01',
  time_bucket: 'afternoon',
  in_project_block: false,
  skipped_dates: [] as string[],
  daily_counts: null,
  current_day_count: null,
  paused_at: null,
  paused_until: null,
};
const ONE_OFF = { ...RECURRING_TASK, repeat_frequency: null, start_date: DATE };
/** Paused since Sep 30 with no end: the ordinary "paused indefinitely" row. */
const PAUSED = { ...ONE_OFF, paused_at: '2026-09-30T14:03:22.123456+00:00' };

let row: Record<string, unknown> | null;
let updateResult: Result;
let settingsResult: Result;
/** What every goal_items query answers: the demotion's select of held roles, and its update. */
let goalItemsResult: Result;
/** What the project edit's read of `projects` answers. */
let projectsResult: Result;
/** What a collect's read of its routine or season answers. */
let containerResult: Result;
/** What a collect's insert into routine_items or season_items answers. */
let insertResult: Result;
/** What a routine add's read of the last place answers. */
let lastOrderResult: Result;
/** What a collect's delete from routine_items or season_items answers. */
let memberDeleteResult: Result;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterAll(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ref.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  queries = [];
  row = HABIT;
  updateResult = { data: null, error: null };
  settingsResult = { data: { timezone: 'America/Los_Angeles' }, error: null };
  goalItemsResult = { data: [], error: null };
  projectsResult = { data: { id: PROJECT, name: 'Work' }, error: null };
  containerResult = { data: { id: ROUTINE }, error: null };
  insertResult = { data: null, error: null };
  lastOrderResult = { data: [{ sort_order: 3 }], error: null };
  memberDeleteResult = { data: null, error: null };
  rpc = vi.fn(async () => ({ data: null, error: null }));
  h.reportLiveCompletion.mockResolvedValue({ ok: true, skipped: true });
  respond = (q) => {
    if (q.table === 'item_events') return { data: null, error: null };
    if (q.table === 'user_settings') return settingsResult;
    if (q.table === 'goal_items') return goalItemsResult;
    if (q.table === 'projects') return projectsResult;
    if (q.table === 'routines' || q.table === 'seasons') return containerResult;
    if (q.table === 'routine_items' || q.table === 'season_items') {
      if (op(q) === 'insert') return insertResult;
      if (op(q) === 'delete') return memberDeleteResult;
      return lastOrderResult;
    }
    if (q.table !== 'items') return { data: null, error: { code: 'XX000', message: `unexpected ${q.table}` } };
    if (op(q) === 'update') return updateResult;
    // A delete's child read (every type grows subtasks): none, unless a test says.
    if (selected(q) === 'id, type') return { data: [], error: null };
    return { data: row, error: null };
  };
  h.createClient.mockImplementation(() => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER } }, error: null })) },
    from,
    rpc,
  }));
});

describe('reading the row first', () => {
  it('selects the row as the user, live only, and nothing more', async () => {
    await write({ action: 'complete', date: DATE, done: true });
    const read = queries[0];
    expect(read.table).toBe('items');
    // Never completed_dates: no intent decides on it, and it grows without bound.
    expect(called(read, 'select')).toEqual([
      [
        'id, type, parent_item_id, repeat_frequency, status, start_date, time_bucket, in_project_block, ' +
          'skipped_dates, daily_counts, current_day_count, paused_at, paused_until',
      ],
    ]);
    expect(read.calls).toEqual(
      expect.arrayContaining([
        ['eq', ['id', ITEM]],
        ['eq', ['user_id', USER]],
        ['is', ['deleted_at', null]],
      ]),
    );
  });

  it.each([
    ['complete', { action: 'complete', date: DATE, done: true }],
    ['schedule', { action: 'schedule', date: DATE, startTime: '09:15' }],
    ['skip', { action: 'skip', date: DATE, skipped: true }],
    ['move', { action: 'move', date: TOMORROW }],
    ['pause', { action: 'pause', paused: true }],
    ['title', { action: 'title', title: 'Mine now' }],
    ['notes', { action: 'notes', notes: null }],
    ['addSubtask', { action: 'addSubtask', id: '22222222-2222-4222-8222-222222222222', title: 'Eggs' }],
    ['resetStreak', { action: 'resetStreak' }],
    ['priority', { action: 'priority', priority: 'high' }],
    ['timesPerDay', { action: 'timesPerDay', timesPerDay: 2 }],
    ['reminder', { action: 'reminder', time: '08:00' }],
    ['time', { action: 'time', duration: 45 }],
    ['repeat', { action: 'repeat', frequency: 'daily' }],
    ['project', { action: 'project', projectId: PROJECT }],
    ['collect', { action: 'collect', kind: 'routine', containerId: ROUTINE, member: true }],
    ['unschedule', { action: 'unschedule' }],
    ['letGo', { action: 'letGo' }],
  ])('404s another user’s id for %s, invisible under RLS, and writes nothing', async (_, body) => {
    // Load-bearing: set_item_completion, set_item_skip and updateItem filter
    // on id and type only, so without this read a foreign (or deleted) id
    // would be a silent no-op answered 200.
    row = null;
    const res = await write(body);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
    expect(rpc).not.toHaveBeenCalled();
    expect(writes('items', 'update')).toEqual([]);
    expect(h.after).not.toHaveBeenCalled();
    // Nothing past the row: not even the pause's zone, or a new subtask's
    // count and insert.
    expect(queries.map((q) => q.table)).toEqual(['items']);
  });

  it('404s an id that is not a uuid without asking the database', async () => {
    expect((await write({ action: 'complete', date: DATE, done: true }, 'not-a-uuid')).status).toBe(404);
    expect(queries).toEqual([]);
  });

  it('reads an uppercase id as the lowercase row', async () => {
    await write({ action: 'complete', date: DATE, done: true }, ITEM.toUpperCase());
    expect(queries[0].calls).toContainEqual(['eq', ['id', ITEM]]);
  });

  it.each([
    ['title', { action: 'title', title: 'Renamed' }, `${BASE_COLUMNS}, title`],
    ['notes', { action: 'notes', notes: 'Noted.' }, `${BASE_COLUMNS}, notes`],
    ['resetStreak', { action: 'resetStreak' }, `${BASE_COLUMNS}, streak`],
    ['priority', { action: 'priority', priority: 'high' }, `${BASE_COLUMNS}, priority`],
    ['timesPerDay', { action: 'timesPerDay', timesPerDay: 2 }, `${BASE_COLUMNS}, times_per_day`],
    ['reminder', { action: 'reminder', time: '08:00' }, `${BASE_COLUMNS}, reminder_time, reminder_anchor`],
    // start_date, time_bucket and in_project_block are in every read.
    ['time', { action: 'time', duration: 45 }, `${BASE_COLUMNS}, start_time, is_scheduled, duration`],
    // repeat_frequency is in every read.
    ['repeat', { action: 'repeat', frequency: 'daily' }, `${BASE_COLUMNS}, repeat_days, repeat_month_day`],
    // in_project_block is in every read.
    [
      'project',
      { action: 'project', projectId: PROJECT },
      `${BASE_COLUMNS}, project, project_id, previous_start_time, previous_start_date`,
    ],
    ['complete', { action: 'complete', date: DATE, done: true }, BASE_COLUMNS],
    // The type and the parent decide it, and both are in every read.
    ['addSubtask', { action: 'addSubtask', id: '22222222-2222-4222-8222-222222222222', title: 'Eggs' }, BASE_COLUMNS],
    // isCollectible asks the type and the parent too.
    ['collect', { action: 'collect', kind: 'routine', containerId: ROUTINE, member: true }, BASE_COLUMNS],
    // "Already in the braindump" asks all four; start_date and time_bucket are in every read.
    ['unschedule', { action: 'unschedule' }, `${BASE_COLUMNS}, start_time, is_scheduled`],
    // The type, the status and the frequency decide it, and all three are in every read.
    ['letGo', { action: 'letGo' }, BASE_COLUMNS],
  ])('reads for %s only the column it decides on', async (_, body, columns) => {
    // A tick never reads the notes, which can run to 200,000 characters.
    row = {
      ...ONE_OFF,
      title: 'Call the bank',
      notes: null,
      start_time: null,
      is_scheduled: true,
      duration: null,
      repeat_days: [],
      repeat_month_day: null,
      project: null,
      project_id: null,
      previous_start_time: null,
      previous_start_date: null,
    };
    await write(body);
    expect(called(queries[0], 'select')).toEqual([[columns]]);
  });
});

describe('complete, on a habit', () => {
  it('ticks through the RPC with the streak, then writes the status snapshot', async () => {
    const res = await write({ action: 'complete', date: DATE, done: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    expect(rpc).toHaveBeenCalledExactlyOnceWith('set_item_completion', {
      item_id: ITEM,
      item_type: 'habit',
      date_str: DATE,
      completed: true,
      adjust_streak: true,
    });
    // The store's companion update: no arrays, no streak, and no tally when
    // none was sent, so the stored map is left exactly as it is.
    expect(writes('items', 'update')).toEqual([{ status: 'done', current_day_count: 1 }]);
    await settle();
    expect(writes('item_events', 'insert')).toEqual([
      {
        item_id: ITEM,
        item_type: 'habit',
        action: 'update',
        payload: { status: 'done', currentDayCount: 1 },
      },
    ]);
  });

  it('reports the completion to a live stake once the response is out', async () => {
    await write({ action: 'complete', date: DATE, done: true });
    expect(h.after).toHaveBeenCalledTimes(1);
    expect(h.reportLiveCompletion).not.toHaveBeenCalled();
    await runAfter();
    expect(h.reportLiveCompletion).toHaveBeenCalledExactlyOnceWith(h.serviceClient, {
      userId: USER,
      itemId: ITEM,
      dateStr: DATE,
      completed: true,
    });
  });

  it('reports an untick too, which withdraws the datapoint', async () => {
    await write({ action: 'complete', date: DATE, done: false });
    expect(rpc.mock.calls[0][1]).toMatchObject({ completed: false, adjust_streak: true });
    expect(writes('items', 'update')).toEqual([{ status: 'pending', current_day_count: 1 }]);
    await runAfter();
    expect(h.reportLiveCompletion.mock.calls[0][1]).toMatchObject({ completed: false });
  });

  it('merges a counted habit’s tally one date at a time', async () => {
    // Two of three: not done yet. dailyCounts is written whole by the column,
    // so yesterday's 3 has to survive today's 2.
    await write({ action: 'complete', date: DATE, done: false, count: 2 });
    expect(rpc.mock.calls[0][1]).toMatchObject({ completed: false });
    expect(writes('items', 'update')).toEqual([
      { status: 'pending', daily_counts: { '2026-10-01': 3, [DATE]: 2 }, current_day_count: 2 },
    ]);
    await settle();
    expect(writes('item_events', 'insert')[0].payload).toEqual({
      status: 'pending',
      dailyCounts: { '2026-10-01': 3, [DATE]: 2 },
      currentDayCount: 2,
    });
  });

  it('marks a counted habit done at its target', async () => {
    await write({ action: 'complete', date: DATE, done: true, count: 3 });
    expect(rpc.mock.calls[0][1]).toMatchObject({ completed: true });
    expect(writes('items', 'update')).toEqual([
      { status: 'done', daily_counts: { '2026-10-01': 3, [DATE]: 3 }, current_day_count: 3 },
    ]);
  });

  it('clears the day to 0 on an untick, rather than leaving 3/3 with an empty box', async () => {
    row = { ...HABIT, daily_counts: { [DATE]: 3 }, current_day_count: 3 };
    await write({ action: 'complete', date: DATE, done: false, count: 0 });
    expect(rpc.mock.calls[0][1]).toMatchObject({ completed: false });
    expect(writes('items', 'update')).toEqual([
      { status: 'pending', daily_counts: { [DATE]: 0 }, current_day_count: 0 },
    ]);
  });

  it('starts from an empty tally when the row has none', async () => {
    row = { ...HABIT, daily_counts: null, current_day_count: null };
    await write({ action: 'complete', date: DATE, done: true });
    expect(writes('items', 'update')).toEqual([{ status: 'done', current_day_count: 0 }]);
    await write({ action: 'complete', date: DATE, done: false, count: 1 });
    expect(writes('items', 'update').at(-1)).toEqual({
      status: 'pending',
      daily_counts: { [DATE]: 1 },
      current_day_count: 1,
    });
  });

  it('409s a skipped date and writes nothing', async () => {
    // Ticking a skip would turn a deliberate skip back into an open loop,
    // which the nightly settlement counts as a miss.
    const res = await write({ action: 'complete', date: '2026-09-30', done: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'skipped' });
    expect(rpc).not.toHaveBeenCalled();
    expect(writes('items', 'update')).toEqual([]);
    expect(h.after).not.toHaveBeenCalled();
  });
});

describe('complete, on a recurring task', () => {
  beforeEach(() => {
    row = RECURRING_TASK;
  });

  it('is the per-date RPC and nothing else: no status, no event', async () => {
    const res = await write({ action: 'complete', date: DATE, done: true });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('set_item_completion', {
      item_id: ITEM,
      item_type: 'task',
      date_str: DATE,
      completed: true,
      adjust_streak: true,
    });
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
    await runAfter();
    expect(h.reportLiveCompletion).toHaveBeenCalledExactlyOnceWith(h.serviceClient, {
      userId: USER,
      itemId: ITEM,
      dateStr: DATE,
      completed: true,
    });
  });

  it('counts a custom type with a frequency as recurring, by its stored slug', async () => {
    row = { ...RECURRING_TASK, type: 'book' };
    await write({ action: 'complete', date: DATE, done: false });
    expect(rpc.mock.calls[0][1]).toMatchObject({ item_type: 'book', completed: false });
  });

  it('409s a skipped date', async () => {
    row = { ...RECURRING_TASK, skipped_dates: [DATE] };
    expect((await write({ action: 'complete', date: DATE, done: true })).status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('400s a count, which only a habit has', async () => {
    expect((await write({ action: 'complete', date: DATE, done: true, count: 2 })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('complete, on a one-off', () => {
  beforeEach(() => {
    row = ONE_OFF;
  });

  it('writes the scalar status and its event, and nothing per-date', async () => {
    const res = await write({ action: 'complete', date: DATE, done: true });
    expect(res.status).toBe(200);
    expect(rpc).not.toHaveBeenCalled();
    expect(writes('items', 'update')).toEqual([{ status: 'completed' }]);
    await settle();
    expect(writes('item_events', 'insert')).toEqual([
      { item_id: ITEM, item_type: 'task', action: 'update', payload: { status: 'completed' } },
    ]);
    // A one-off is not stake-eligible, and the web does not report it.
    expect(h.after).not.toHaveBeenCalled();
  });

  it('unticks back to pending', async () => {
    await write({ action: 'complete', date: DATE, done: false });
    expect(writes('items', 'update')).toEqual([{ status: 'pending' }]);
  });

  it('uses the custom type’s own done status', async () => {
    row = { ...ONE_OFF, type: 'book' };
    await write({ action: 'complete', date: DATE, done: true });
    const update = queries.find((q) => op(q) === 'update')!;
    expect(called(update, 'update')).toEqual([[{ status: 'completed' }]]);
    expect(update.calls).toContainEqual(['eq', ['type', 'book']]);
  });
});

describe('complete, on a habit’s step', () => {
  const STEP = { ...ONE_OFF, start_date: null, parent_item_id: PARENT };
  let parentType: string;
  beforeEach(() => {
    row = STEP;
    parentType = 'habit';
    const base = respond;
    // The parent read: the one items select of `type` alone.
    respond = (q) => (q.table === 'items' && selected(q) === 'type' ? { data: { type: parentType }, error: null } : base(q));
  });

  it('is the per-date RPC, as a recurring row’s tick, and never the status', async () => {
    const res = await write({ action: 'complete', date: DATE, done: true });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('set_item_completion', {
      item_id: ITEM,
      item_type: 'task',
      date_str: DATE,
      completed: true,
      adjust_streak: true,
    });
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    const parentRead = queries.find((q) => selected(q) === 'type')!;
    expect(parentRead.calls).toContainEqual(['eq', ['id', PARENT]]);
  });

  it('stays a one-off under a task: the status, once', async () => {
    parentType = 'task';
    await write({ action: 'complete', date: DATE, done: true });
    expect(rpc).not.toHaveBeenCalled();
    expect(writes('items', 'update')).toEqual([{ status: 'completed' }]);
  });

  it('asks no parent of a row that has none', async () => {
    row = ONE_OFF;
    await write({ action: 'complete', date: DATE, done: true });
    expect(queries.some((q) => selected(q) === 'type')).toBe(false);
  });
});

describe('complete clears a snooze', () => {
  it('on a habit, the snooze belonging to the day ticked, by owner, only where one is set', async () => {
    await write({ action: 'complete', date: DATE, done: true });
    const [clear] = snoozeClears();
    expect(clear.calls).toEqual([
      ['update', [{ reminder_snooze_until: null, reminder_snooze_date: null }]],
      ['eq', ['id', ITEM]],
      ['eq', ['user_id', USER]],
      ['not', ['reminder_snooze_until', 'is', null]],
      ['eq', ['reminder_snooze_date', DATE]],
    ]);
    expect(snoozeClears()).toHaveLength(1);
  });

  it('on a recurring task, likewise only the day ticked', async () => {
    row = RECURRING_TASK;
    await write({ action: 'complete', date: DATE, done: true });
    expect(snoozeClears()[0].calls).toContainEqual(['eq', ['reminder_snooze_date', DATE]]);
  });

  it('on a one-off, whatever day it names: it has one occurrence', async () => {
    row = ONE_OFF;
    await write({ action: 'complete', date: TOMORROW, done: true });
    expect(snoozeClears()).toHaveLength(1);
    expect(called(snoozeClears()[0], 'eq')).toEqual([
      ['id', ITEM],
      ['user_id', USER],
    ]);
  });

  it('not on an untick, nor on a refused tick', async () => {
    await write({ action: 'complete', date: DATE, done: false });
    await write({ action: 'complete', date: '2026-09-30', done: true });
    expect(snoozeClears()).toEqual([]);
  });

  it('a failed clear is logged and the tick still answers 200', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    respond = ((base) => (q: Query) =>
      isSnoozeClear(q) ? { data: null, error: { code: 'XX000', message: 'boom' } } : base(q))(respond);
    const res = await write({ action: 'complete', date: DATE, done: true });
    expect(res.status).toBe(200);
    expect(error).toHaveBeenCalledWith('[app/items] snooze clear failed:', 'boom');
    error.mockRestore();
  });
});

describe('snooze', () => {
  // NOW is 20:00 on Oct 2 in Los Angeles, the stored zone.
  const snoozeWrites = () =>
    queries.filter((q) => q.table === 'items' && op(q) === 'update').map((q) => q.calls);

  it('writes the tap plus fifteen minutes, and the day the notification was about', async () => {
    const res = await write({ action: 'snooze', date: DATE });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, snoozedUntil: '2026-10-03T03:15:00.000Z' });
    expect(snoozeWrites()).toEqual([
      [
        ['update', [{ reminder_snooze_until: '2026-10-03T03:15:00.000Z', reminder_snooze_date: DATE }]],
        ['eq', ['id', ITEM]],
        ['eq', ['user_id', USER]],
      ],
    ]);
    // A snooze is no completion: no stake, no event.
    expect(rpc).not.toHaveBeenCalled();
    expect(h.after).not.toHaveBeenCalled();
    await settle();
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('takes the minutes asked for', async () => {
    const res = await write({ action: 'snooze', date: DATE, minutes: 60 });
    expect((await res.json()).snoozedUntil).toBe('2026-10-03T04:00:00.000Z');
  });

  it('writes nothing past the day’s local midnight, and answers snoozedUntil null', async () => {
    // 20:00 plus four hours is past midnight in Los Angeles.
    const res = await write({ action: 'snooze', date: DATE, minutes: 240 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, snoozedUntil: null });
    expect(snoozeWrites()).toEqual([]);
  });

  it('writes nothing for a notification about another day, still in the shade', async () => {
    const res = await write({ action: 'snooze', date: '2026-10-01' });
    expect(await res.json()).toEqual({ ok: true, snoozedUntil: null });
    expect(snoozeWrites()).toEqual([]);
  });

  it('holds the day in the stored zone, not UTC, where it is already Oct 3', async () => {
    expect((await (await write({ action: 'snooze', date: TOMORROW })).json()).snoozedUntil).toBeNull();
  });

  it('uses the device’s zone only when the account has none', async () => {
    settingsResult = { data: { timezone: null }, error: null };
    // Oct 3, 05:00 in Paris.
    const res = await write({ action: 'snooze', date: TOMORROW, timeZone: 'Europe/Paris' });
    expect((await res.json()).snoozedUntil).toBe('2026-10-03T03:15:00.000Z');
  });

  it('snoozes a task with no cue of its own, as a last call’s Snooze does', async () => {
    row = ONE_OFF;
    expect((await (await write({ action: 'snooze', date: DATE })).json()).snoozedUntil).not.toBeNull();
  });

  it('refuses a subtask, which takes no reminder', async () => {
    row = { ...ONE_OFF, parent_item_id: PARENT };
    const res = await write({ action: 'snooze', date: DATE });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_remindable' });
    expect(snoozeWrites()).toEqual([]);
  });

  it('400s minutes out of bounds, a bad day, or a key it does not know', async () => {
    for (const body of [
      { action: 'snooze', date: DATE, minutes: 0 },
      { action: 'snooze', date: DATE, minutes: 241 },
      { action: 'snooze', date: DATE, minutes: 1.5 },
      { action: 'snooze', date: '2026-02-31' },
      { action: 'snooze' },
      { action: 'snooze', date: DATE, until: '2026-10-03T03:15:00.000Z' },
    ]) {
      expect((await write(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(snoozeWrites()).toEqual([]);
  });

  it('404s an item that is not the user’s', async () => {
    row = null;
    expect((await write({ action: 'snooze', date: DATE })).status).toBe(404);
    expect(snoozeWrites()).toEqual([]);
  });
});

describe('schedule', () => {
  beforeEach(() => {
    row = ONE_OFF;
  });

  it('writes the web’s hour-drop field set, dated to the day it landed on', async () => {
    const res = await write({ action: 'schedule', date: DATE, startTime: '09:15' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(writes('items', 'update')).toEqual([
      {
        is_scheduled: true,
        time_bucket: 'morning',
        start_time: '09:15',
        in_project_block: false,
        previous_start_time: null,
        previous_start_date: null,
        start_date: DATE,
      },
    ]);
    expect(rpc).not.toHaveBeenCalled();
    expect(h.after).not.toHaveBeenCalled();
  });

  it.each([
    ['00:30', 'morning'],
    ['12:00', 'afternoon'],
    ['18:45', 'evening'],
  ])('files %s under %s', async (startTime, bucket) => {
    await write({ action: 'schedule', date: DATE, startTime });
    expect(writes('items', 'update')[0].time_bucket).toBe(bucket);
  });

  it('400s a habit, which has no start date to set', async () => {
    row = HABIT;
    const res = await write({ action: 'schedule', date: DATE, startTime: '09:15' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_schedulable' });
    expect(writes('items', 'update')).toEqual([]);
  });
});

describe('moveDay: one occurrence of a repeating item', () => {
  // DATE, 2026-10-02, is a Friday, and today in the stored zone (UTC says the 3rd).
  const GYM = {
    ...HABIT, repeat_frequency: 'custom', repeat_days: [1, 5], repeat_month_day: null,
    skipped_dates: [], moved_dates: null, completed_dates: [] as string[],
  };
  const SUNDAY = '2026-10-04';
  const moveRpc = (from: string, to: string | null, type = 'habit') => [
    'set_item_move',
    { item_id: ITEM, item_type: type, from_date: from, to_date: to },
  ];

  it('sets the one key, and writes nothing else', async () => {
    row = GYM;
    const res = await write({ action: 'moveDay', from: DATE, to: SUNDAY });
    expect(res.status).toBe(200);
    expect(rpc.mock.calls).toEqual([moveRpc(DATE, SUNDAY)]);
    expect(writes('items', 'update')).toEqual([]);
    expect(called(queries[0], 'select')).toEqual([
      [`${BASE_COLUMNS}, repeat_days, repeat_month_day, moved_dates, completed_dates`],
    ]);
  });

  it('moves a repeating task the same way, and never its start', async () => {
    row = { ...GYM, type: 'task', start_date: '2026-09-01' };
    expect((await write({ action: 'moveDay', from: DATE, to: SUNDAY })).status).toBe(200);
    expect(rpc.mock.calls).toEqual([moveRpc(DATE, SUNDAY, 'task')]);
    expect(writes('items', 'update')).toEqual([]);
  });

  it('puts it back, whether the body says null or its own day', async () => {
    for (const to of [null, DATE]) {
      rpc.mockClear();
      row = { ...GYM, moved_dates: { [DATE]: SUNDAY } };
      expect((await write({ action: 'moveDay', from: DATE, to })).status).toBe(200);
      expect(rpc.mock.calls).toEqual([moveRpc(DATE, null)]);
    }
  });

  it('a retry of a move that landed is 200 with no write', async () => {
    row = { ...GYM, moved_dates: { [DATE]: SUNDAY } };
    expect((await write({ action: 'moveDay', from: DATE, to: SUNDAY })).status).toBe(200);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['onto a day it already has', GYM, DATE, '2026-10-05'],
    ['onto a day already ticked', { ...GYM, completed_dates: [SUNDAY] }, DATE, SUNDAY],
    ['into the past', GYM, DATE, '2026-10-01'],
    ['from a day it does not fall on', GYM, '2026-10-06', '2026-10-07'],
    ['a day already done', { ...GYM, completed_dates: [DATE] }, DATE, SUNDAY],
    ['a daily habit', { ...GYM, repeat_frequency: null, repeat_days: null }, DATE, SUNDAY],
    ['a one-off', { ...GYM, type: 'task', repeat_frequency: null, start_date: DATE }, DATE, SUNDAY],
    ['a habit step', { ...GYM, parent_item_id: PARENT }, DATE, SUNDAY],
  ])('refuses %s', async (_label, stored, from, to) => {
    row = stored;
    const res = await write({ action: 'moveDay', from, to });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'not_movable' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('takes a move that waited on the phone past midnight, as of the day it was made', async () => {
    const WED = '2026-09-30';
    const stored = { ...GYM, repeat_days: [3] };
    row = stored;
    expect((await write({ action: 'moveDay', from: WED, to: SUNDAY })).status).toBe(409);
    row = stored;
    expect((await write({ action: 'moveDay', from: WED, to: SUNDAY, madeOn: WED })).status).toBe(200);
    expect(rpc.mock.calls).toEqual([moveRpc(WED, SUNDAY)]);
    // Only for so long, and a day still to come is not a day it was made on.
    rpc.mockClear();
    row = stored;
    expect((await write({ action: 'moveDay', from: '2026-08-26', to: SUNDAY, madeOn: '2026-08-26' })).status).toBe(409);
    row = stored;
    expect((await write({ action: 'moveDay', from: WED, to: SUNDAY, madeOn: SUNDAY })).status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses a body with a stray key', async () => {
    expect((await write({ action: 'moveDay', from: DATE, to: SUNDAY, date: DATE })).status).toBe(400);
  });
});

describe('skip, on a habit', () => {
  // HABIT is skipped on Sep 30 and open on DATE.
  const completion = (date: string) => [
    'set_item_completion',
    { item_id: ITEM, item_type: 'habit', date_str: date, completed: false, adjust_streak: true },
  ];
  const skipRpc = (date: string, skipped: boolean) => [
    'set_item_skip',
    { item_id: ITEM, item_type: 'habit', date_str: date, skipped },
  ];

  it('clears the day’s completion, skips it, then writes the status snapshot', async () => {
    const res = await write({ action: 'skip', date: DATE, skipped: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    // Completion first: a failure between the two leaves the day open,
    // never skipped-and-done.
    expect(rpc.mock.calls).toEqual([completion(DATE), skipRpc(DATE, true)]);
    // toggleHabitStatus's companion update, without the client's dailyCounts
    // the web sends along: the stored map is left exactly as it is.
    expect(writes('items', 'update')).toEqual([{ status: 'skipped', current_day_count: 1 }]);
    await settle();
    expect(writes('item_events', 'insert')).toEqual([
      {
        item_id: ITEM,
        item_type: 'habit',
        action: 'update',
        payload: { status: 'skipped', currentDayCount: 1 },
      },
    ]);
  });

  it('tells a live stake the day is not done, once the completion has landed', async () => {
    // A skip on a day already posted to Beeminder retracts the datapoint, as
    // the browser's own set_item_completion reports it.
    await write({ action: 'skip', date: DATE, skipped: true });
    expect(h.after).toHaveBeenCalledTimes(1);
    const [completed, skipped] = rpc.mock.invocationCallOrder;
    const reported = h.after.mock.invocationCallOrder[0];
    expect(completed).toBeLessThan(reported);
    expect(reported).toBeLessThan(skipped);
    expect(h.reportLiveCompletion).not.toHaveBeenCalled();
    await runAfter();
    expect(h.reportLiveCompletion).toHaveBeenCalledExactlyOnceWith(h.serviceClient, {
      userId: USER,
      itemId: ITEM,
      dateStr: DATE,
      completed: false,
    });
  });

  it('on a day already skipped, still clears the completion and the status, without a second skip', async () => {
    expect((await write({ action: 'skip', date: '2026-09-30', skipped: true })).status).toBe(200);
    expect(rpc.mock.calls).toEqual([completion('2026-09-30')]);
    expect(writes('items', 'update')).toEqual([{ status: 'skipped', current_day_count: 1 }]);
  });

  it('unskips: clears the completion, lifts the skip, and sets the status back to pending', async () => {
    expect((await write({ action: 'skip', date: '2026-09-30', skipped: false })).status).toBe(200);
    expect(rpc.mock.calls).toEqual([completion('2026-09-30'), skipRpc('2026-09-30', false)]);
    expect(writes('items', 'update')).toEqual([{ status: 'pending', current_day_count: 1 }]);
    await runAfter();
    expect(h.reportLiveCompletion.mock.calls[0][1]).toMatchObject({ dateStr: '2026-09-30', completed: false });
  });

  it('unskipping a day never skipped is toggleHabitStatus(pending): it unticks, and lifts nothing', async () => {
    await write({ action: 'skip', date: DATE, skipped: false });
    expect(rpc.mock.calls).toEqual([completion(DATE)]);
    expect(writes('items', 'update')).toEqual([{ status: 'pending', current_day_count: 1 }]);
  });

  it('starts the tally at 0 when the row has none', async () => {
    row = { ...HABIT, current_day_count: null, daily_counts: null };
    await write({ action: 'skip', date: DATE, skipped: true });
    expect(writes('items', 'update')).toEqual([{ status: 'skipped', current_day_count: 0 }]);
  });

  it('reads a NULL frequency as the habit default, daily, so the habit can still skip', async () => {
    row = { ...HABIT, repeat_frequency: null };
    expect((await write({ action: 'skip', date: DATE, skipped: true })).status).toBe(200);
    expect(rpc.mock.calls).toEqual([completion(DATE), skipRpc(DATE, true)]);
  });
});

describe('skip, on a recurring task', () => {
  beforeEach(() => {
    row = RECURRING_TASK;
  });

  it('clears the completion, then skips: no status, no update, no event', async () => {
    const res = await write({ action: 'skip', date: DATE, skipped: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(rpc.mock.calls).toEqual([
      [
        'set_item_completion',
        { item_id: ITEM, item_type: 'task', date_str: DATE, completed: false, adjust_streak: true },
      ],
      ['set_item_skip', { item_id: ITEM, item_type: 'task', date_str: DATE, skipped: true }],
    ]);
    await settle();
    // `pending|completed|cancelled` has no skip in it, and is a contract.
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
    await runAfter();
    expect(h.reportLiveCompletion).toHaveBeenCalledExactlyOnceWith(h.serviceClient, {
      userId: USER,
      itemId: ITEM,
      dateStr: DATE,
      completed: false,
    });
  });

  it('unskips with the skip RPC alone', async () => {
    row = { ...RECURRING_TASK, skipped_dates: [DATE] };
    expect((await write({ action: 'skip', date: DATE, skipped: false })).status).toBe(200);
    expect(rpc.mock.calls).toEqual([
      ['set_item_skip', { item_id: ITEM, item_type: 'task', date_str: DATE, skipped: false }],
    ]);
    expect(writes('items', 'update')).toEqual([]);
    expect(h.after).not.toHaveBeenCalled();
  });

  it.each([
    ['a skip of a day already skipped', [DATE], true],
    ['an unskip of a day never skipped', [], false],
  ])('writes nothing for %s', async (_, skippedDates, skipped) => {
    row = { ...RECURRING_TASK, skipped_dates: skippedDates };
    const res = await write({ action: 'skip', date: DATE, skipped });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(rpc).not.toHaveBeenCalled();
    expect(writes('items', 'update')).toEqual([]);
    expect(h.after).not.toHaveBeenCalled();
  });

  it('skips a custom type by its stored slug', async () => {
    row = { ...RECURRING_TASK, type: 'book' };
    await write({ action: 'skip', date: DATE, skipped: true });
    expect(rpc.mock.calls.map(([, args]) => (args as { item_type: string }).item_type)).toEqual(['book', 'book']);
  });

  it('a completion that fails stops there: no report, no skip', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout' } });
    expect((await write({ action: 'skip', date: DATE, skipped: true })).status).toBe(503);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['set_item_completion']);
    expect(h.after).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('a skip that fails after the completion landed still reports the day as not done', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    rpc
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout' } });
    expect((await write({ action: 'skip', date: DATE, skipped: true })).status).toBe(503);
    await runAfter();
    expect(h.reportLiveCompletion.mock.calls[0][1]).toMatchObject({ completed: false });
    spy.mockRestore();
  });
});

describe('skip, refused', () => {
  it.each([
    ['a one-off task', ONE_OFF],
    ['a one-off custom type', { ...ONE_OFF, type: 'book' }],
    ['a subtask', { ...RECURRING_TASK, parent_item_id: PARENT }],
  ])('400s %s, which has no occurrence of its own to skip, and writes nothing', async (_, r) => {
    row = r;
    const res = await write({ action: 'skip', date: DATE, skipped: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_skippable' });
    expect(rpc).not.toHaveBeenCalled();
    expect(writes('items', 'update')).toEqual([]);
    expect(h.after).not.toHaveBeenCalled();
  });
});

describe('move', () => {
  beforeEach(() => {
    row = ONE_OFF;
  });

  it('writes moveTaskToDate’s two fields, keeping the bucket and the time', async () => {
    const res = await write({ action: 'move', date: TOMORROW });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    // Not isScheduled, not startTime: the carry is not the date chip.
    expect(writes('items', 'update')).toEqual([{ start_date: TOMORROW, time_bucket: 'afternoon' }]);
    expect(rpc).not.toHaveBeenCalled();
    expect(h.after).not.toHaveBeenCalled();
    await settle();
    expect(writes('item_events', 'insert')).toEqual([
      {
        item_id: ITEM,
        item_type: 'task',
        action: 'update',
        payload: { startDate: TOMORROW, timeBucket: 'afternoon' },
      },
    ]);
  });

  it('files an undated, unbucketed row under anytime, so a day view lists it', async () => {
    row = { ...ONE_OFF, start_date: null, time_bucket: null };
    await write({ action: 'move', date: TOMORROW });
    expect(writes('items', 'update')).toEqual([{ start_date: TOMORROW, time_bucket: 'anytime' }]);
  });

  it('reads a task’s NULL frequency as its type’s default, one-shot, so it moves', async () => {
    expect(ONE_OFF.repeat_frequency).toBeNull();
    expect((await write({ action: 'move', date: TOMORROW })).status).toBe(200);
  });

  it('moves a custom type by its stored slug', async () => {
    row = { ...ONE_OFF, type: 'book' };
    expect((await write({ action: 'move', date: TOMORROW })).status).toBe(200);
    const update = queries.find((q) => op(q) === 'update')!;
    expect(update.calls).toContainEqual(['eq', ['type', 'book']]);
  });

  it('never asks a one-off about its completed dates', async () => {
    await write({ action: 'move', date: TOMORROW });
    expect(queries.filter((q) => called(q, 'contains').length > 0)).toEqual([]);
  });

  describe('a recurring task (Reschedule, lib/row-moves.ts canReschedule)', () => {
    /** Whether the series' own day is done, as the one-date read answers it. */
    let doneOnStart: boolean;
    beforeEach(() => {
      row = RECURRING_TASK;
      doneOnStart = false;
      const base = respond;
      respond = (q) =>
        q.table === 'items' && called(q, 'contains').length > 0
          ? { data: doneOnStart ? { id: ITEM } : null, error: null }
          : base(q);
    });

    it('moves its series start to the picked day, keeping its bucket', async () => {
      const res = await write({ action: 'move', date: TOMORROW });
      expect(res.status).toBe(200);
      expect(writes('items', 'update')).toEqual([{ start_date: TOMORROW, time_bucket: 'afternoon' }]);
    });

    it('asks about its own start day alone, as the user, never reading the column', async () => {
      await write({ action: 'move', date: TOMORROW });
      const asked = queries.filter((q) => called(q, 'contains').length > 0);
      expect(asked).toHaveLength(1);
      expect(called(asked[0], 'select')).toEqual([['id']]);
      expect(asked[0].calls).toEqual(
        expect.arrayContaining([
          ['eq', ['id', ITEM]],
          ['eq', ['user_id', USER]],
          ['contains', ['completed_dates', [RECURRING_TASK.start_date]]],
        ]),
      );
    });

    it('moves a recurring custom type by its stored slug', async () => {
      row = { ...RECURRING_TASK, type: 'book' };
      expect((await write({ action: 'move', date: TOMORROW })).status).toBe(200);
    });

    it('409s a series whose own day is done, as the web gate refuses it', async () => {
      doneOnStart = true;
      const res = await write({ action: 'move', date: TOMORROW });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'not_movable' });
      expect(writes('items', 'update')).toEqual([]);
    });

    it.each([
      ['inside its project block', { in_project_block: true }],
      ['cancelled', { status: 'cancelled' }],
      ['a subtask', { parent_item_id: PARENT }],
    ])('409s one %s and writes nothing', async (_, over) => {
      row = { ...RECURRING_TASK, ...over };
      expect((await write({ action: 'move', date: TOMORROW })).status).toBe(409);
      expect(writes('items', 'update')).toEqual([]);
    });
  });

  it.each([
    ['a habit', HABIT],
    ['a habit with a NULL frequency', { ...HABIT, repeat_frequency: null }],
    ['a task inside its project block', { ...ONE_OFF, in_project_block: true }],
    ['a completed task', { ...ONE_OFF, status: 'completed' }],
    ['a cancelled task', { ...ONE_OFF, status: 'cancelled' }],
    ['a subtask', { ...ONE_OFF, parent_item_id: PARENT }],
  ])('409s %s and writes nothing', async (_, r) => {
    row = r;
    const res = await write({ action: 'move', date: TOMORROW });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'not_movable' });
    expect(writes('items', 'update')).toEqual([]);
  });
});

describe('unschedule', () => {
  /** A dated one-off block at 14:00: what Move to Braindump is offered on. Its NULL frequency is one-shot. */
  const BLOCK = { ...ONE_OFF, start_time: '14:00', is_scheduled: true };
  /** The braindump's shape: not scheduled, and no date, time or part of day. */
  const LISTED = { ...BLOCK, start_date: null, time_bucket: null, start_time: null, is_scheduled: false };
  /** UNSCHEDULE_TASK_PATCH as the row update lib/db.ts sends. */
  const UNSCHEDULED = { start_date: null, time_bucket: null, start_time: null, is_scheduled: false };
  const GOAL = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  /** What the read of live goals answers, once goal_items named one. */
  let goalsResult: Result;
  const goalReads = () => queries.filter((q) => q.table === 'goal_items' || q.table === 'goals');

  beforeEach(() => {
    row = BLOCK;
    goalsResult = { data: [], error: null };
    const base = respond;
    respond = (q) => (q.table === 'goals' ? goalsResult : base(q));
  });

  it('writes unscheduleTask’s four columns and its event, the row the web’s Move to Braindump leaves', async () => {
    const res = await write({ action: 'unschedule' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    // The store's own patch through the store's own mapper. No order, length,
    // project or block flag: the row shows in the braindump at its stored place.
    expect(writes('items', 'update')).toEqual([UNSCHEDULED]);
    expect(writes('items', 'update')).toEqual([updatesToRow('task', { ...UNSCHEDULE_TASK_PATCH })]);
    const update = queries.find((q) => q.table === 'items' && op(q) === 'update')!;
    expect(update.calls).toEqual(expect.arrayContaining([['eq', ['id', ITEM]], ['eq', ['type', 'task']]]));
    expect(rpc).not.toHaveBeenCalled();
    expect(h.after).not.toHaveBeenCalled();
    await settle();
    expect(writes('item_events', 'insert')).toEqual([
      {
        item_id: ITEM,
        item_type: 'task',
        action: 'update',
        payload: { isScheduled: false, timeBucket: null, startTime: null, startDate: null },
      },
    ]);
  });

  it('moves a custom type by its stored slug', async () => {
    row = { ...BLOCK, type: 'book' };
    expect((await write({ action: 'unschedule' })).status).toBe(200);
    const update = queries.find((q) => q.table === 'items' && op(q) === 'update')!;
    expect(update.calls).toContainEqual(['eq', ['type', 'book']]);
    expect(writes('items', 'update')).toEqual([UNSCHEDULED]);
  });

  it.each([
    // The braindump already lists it, so the phone's surfaces hide the verb; the web's verb takes it.
    ['a dated one-off with no part of day loses its date', { ...BLOCK, time_bucket: null, start_time: null, is_scheduled: false }],
    ['an overdue one-off', { ...BLOCK, start_date: '2026-09-28' }],
    ['a one-off in a part of day with no time', { ...BLOCK, start_time: null }],
    ['a paused one-off, which the web’s verb lets go too', PAUSED],
    ['a one-off with repeat none', { ...BLOCK, repeat_frequency: 'none' }],
  ])('takes %s', async (_, r) => {
    row = r;
    expect((await write({ action: 'unschedule' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([UNSCHEDULED]);
  });

  describe('a row already in the braindump’s shape (a retry of a write that landed)', () => {
    it('answers 200 and writes nothing, no event, no goal read', async () => {
      row = LISTED;
      const res = await write({ action: 'unschedule' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      await settle();
      expect(writes('items', 'update')).toEqual([]);
      expect(writes('item_events', 'insert')).toEqual([]);
      expect(goalReads()).toEqual([]);
    });

    it('reads a NULL is_scheduled as not scheduled, as itemFromRow reads it', async () => {
      row = { ...LISTED, is_scheduled: null };
      expect((await write({ action: 'unschedule' })).status).toBe(200);
      expect(writes('items', 'update')).toEqual([]);
    });

    it('sent twice, writes once', async () => {
      expect((await write({ action: 'unschedule' })).status).toBe(200);
      // The row as the first write left it, which the retry reads.
      row = { ...BLOCK, ...UNSCHEDULED };
      expect((await write({ action: 'unschedule' })).status).toBe(200);
      expect(writes('items', 'update')).toEqual([UNSCHEDULED]);
    });

    it.each([
      ['a task marked scheduled with nothing else', { ...LISTED, is_scheduled: true }],
      ['a task with a time and nothing else', { ...LISTED, start_time: '09:00' }],
      ['an undated task in a part of day', { ...LISTED, time_bucket: 'morning' }],
    ])('is not %s, which has no day and is refused', async (_, r) => {
      row = r;
      const res = await write({ action: 'unschedule' });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'not_unschedulable' });
      expect(writes('items', 'update')).toEqual([]);
    });
  });

  it.each([
    ['a habit', HABIT],
    // The type gate comes first: a habit with no bucket is not "already there".
    ['a habit with no part of day', { ...HABIT, time_bucket: null, start_time: null, is_scheduled: null }],
    ['a habit with a NULL frequency', { ...HABIT, repeat_frequency: null }],
    ['a subtask', { ...BLOCK, parent_item_id: PARENT }],
    ['a subtask in the braindump’s shape', { ...LISTED, parent_item_id: PARENT }],
    ['a recurring task', { ...RECURRING_TASK, start_time: null, is_scheduled: true }],
    ['a recurring custom type', { ...RECURRING_TASK, type: 'book', start_time: null, is_scheduled: true }],
    ['a task inside its project block', { ...BLOCK, in_project_block: true }],
    ['a completed task', { ...BLOCK, status: 'completed' }],
    ['a cancelled task', { ...BLOCK, status: 'cancelled' }],
  ])('409s %s and writes nothing, asking no goal', async (_, r) => {
    row = r;
    const res = await write({ action: 'unschedule' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'not_unschedulable' });
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
    // Refused before the milestone read, which runs only for a row every other check let through.
    expect(goalReads()).toEqual([]);
  });

  describe('a milestone keeps its date', () => {
    it('asks goal_items for its milestone roles, as the user, and reads no goal when it holds none', async () => {
      expect((await write({ action: 'unschedule' })).status).toBe(200);
      const reads = goalReads();
      expect(reads.map((q) => q.table)).toEqual(['goal_items']);
      expect(called(reads[0], 'select')).toEqual([['goal_id']]);
      expect(reads[0].calls).toEqual(
        expect.arrayContaining([
          ['eq', ['user_id', USER]],
          ['eq', ['item_id', ITEM]],
          ['eq', ['role', 'milestone']],
        ]),
      );
    });

    it('409s a milestone of a live goal and writes nothing', async () => {
      goalItemsResult = { data: [{ goal_id: GOAL }], error: null };
      goalsResult = { data: [{ id: GOAL }], error: null };
      const res = await write({ action: 'unschedule' });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'not_unschedulable' });
      expect(writes('items', 'update')).toEqual([]);
      // Live means not in the Trash, the web's fetchGoals predicate; a goal's state is not asked,
      // so an abandoned or achieved goal's milestone keeps its date too.
      const live = queries.filter((q) => q.table === 'goals');
      expect(live).toHaveLength(1);
      expect(live[0].calls).toEqual(
        expect.arrayContaining([
          ['eq', ['user_id', USER]],
          ['in', ['id', [GOAL]]],
          ['is', ['deleted_at', null]],
        ]),
      );
      expect(live[0].calls.some(([, args]) => args[0] === 'state')).toBe(false);
    });

    it('200s a milestone of a goal in the Trash, which the web lets go', async () => {
      goalItemsResult = { data: [{ goal_id: GOAL }], error: null };
      goalsResult = { data: [], error: null };
      expect((await write({ action: 'unschedule' })).status).toBe(200);
      expect(writes('items', 'update')).toEqual([UNSCHEDULED]);
    });

    it('200s a member or a check-in of a live goal, which the read never names', async () => {
      // The read asks for milestone roles only; another role answers no row.
      goalItemsResult = { data: [], error: null };
      goalsResult = { data: [{ id: GOAL }], error: null };
      expect((await write({ action: 'unschedule' })).status).toBe(200);
      expect(queries.filter((q) => q.table === 'goals')).toEqual([]);
    });

    it.each([['42P01'], ['PGRST205']])(
      'reads no milestone without the goals tables (%s), as the web’s store reads a missing 036',
      async (code) => {
        goalItemsResult = { data: null, error: { code, message: 'relation "goal_items" does not exist' } };
        expect((await write({ action: 'unschedule' })).status).toBe(200);
        expect(writes('items', 'update')).toEqual([UNSCHEDULED]);
      },
    );

    it('503s any other failed read, and writes nothing', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      goalItemsResult = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
      const res = await write({ action: 'unschedule' });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'unavailable' });
      expect(writes('items', 'update')).toEqual([]);
      spy.mockRestore();
    });

    it('503s a failed read of the goals, and writes nothing', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      goalItemsResult = { data: [{ goal_id: GOAL }], error: null };
      goalsResult = { data: null, error: { code: '57014', message: 'timeout' } };
      expect((await write({ action: 'unschedule' })).status).toBe(503);
      expect(writes('items', 'update')).toEqual([]);
      spy.mockRestore();
    });
  });

  it('500s a failed write without the database’s words', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    updateResult = { data: null, error: { code: '23514', message: 'violates check constraint "items_status_check"' } };
    const res = await write({ action: 'unschedule' });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('items_status_check');
    spy.mockRestore();
  });
});

describe('Move to Braindump, the store’s own writes replayed through the route (verb-writes.json)', () => {
  type UnscheduleCase = {
    name: string;
    item: Item;
    gate: boolean;
    expected: { item: Item; calls: { fn: string; id: string; type: string; updates?: Record<string, unknown> }[] };
  };
  const CASES = (
    JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/day/verb-writes.json'), 'utf8')) as {
      unschedule: UnscheduleCase[];
    }
  ).unschedule;

  it('has cases to replay', () => {
    expect(CASES.length).toBeGreaterThan(0);
  });

  for (const c of CASES) {
    it(c.name, async () => {
      row = rowFor(c.item);
      const res = await write({ action: 'unschedule' }, c.item.id);
      await settle();
      if (!c.gate) {
        // The store's own refusal (a habit), which the route refuses too.
        expect(res.status).toBe(409);
        expect(writes('items', 'update')).toEqual([]);
        return;
      }
      expect(res.status).toBe(200);
      const i = c.item as unknown as Record<string, unknown>;
      if (!i.isScheduled && !i.startDate && !i.startTime && !i.timeBucket) {
        // Already there: the store writes the same four columns again and ends where it began;
        // the route, finding them so, writes nothing.
        expect(c.expected.item).toEqual(c.item);
        expect(writes('items', 'update')).toEqual([]);
        expect(writes('item_events', 'insert')).toEqual([]);
        return;
      }
      const type = itemTypeName(c.item);
      expect(c.expected.calls).toHaveLength(1);
      const [call] = c.expected.calls;
      expect(call.type).toBe(type);
      const update = queries.filter((q) => q.table === 'items' && op(q) === 'update');
      expect(update).toHaveLength(1);
      expect(called(update[0], 'update')[0][0]).toEqual(updatesToRow(type, call.updates!));
      expect(update[0].calls).toEqual(expect.arrayContaining([['eq', ['id', c.item.id]], ['eq', ['type', type]]]));
      expect(writes('item_events', 'insert')).toEqual([
        { item_id: c.item.id, item_type: type, action: 'update', payload: call.updates },
      ]);
    });
  }
});

describe('pause', () => {
  beforeEach(() => {
    row = ONE_OFF;
  });

  it('pauses from now, with no end, and records the web’s event', async () => {
    const res = await write({ action: 'pause', paused: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    // The pause columns and nothing else: status, dates and bucket stay put,
    // so a resume finds the item where it was.
    expect(writes('items', 'update')).toEqual([{ paused_at: NOW, paused_until: null }]);
    expect(rpc).not.toHaveBeenCalled();
    await settle();
    expect(writes('item_events', 'insert')).toEqual([
      { item_id: ITEM, item_type: 'task', action: 'update', payload: { pausedAt: NOW, pausedUntil: null } },
    ]);
  });

  it('pauses until a day, which is live again on that day', async () => {
    await write({ action: 'pause', paused: true, pausedUntil: '2026-10-09' });
    expect(writes('items', 'update')).toEqual([{ paused_at: NOW, paused_until: '2026-10-09' }]);
  });

  it('takes Oct 3 as a resume day: already today in UTC, but tomorrow where the user is', async () => {
    expect((await write({ action: 'pause', paused: true, pausedUntil: TOMORROW })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ paused_at: NOW, paused_until: TOMORROW }]);
  });

  it.each([DATE, '2026-09-30'])('409s a resume day of %s, which is not after today, and writes nothing', async (until) => {
    const res = await write({ action: 'pause', paused: true, pausedUntil: until });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'pause_refused' });
    expect(writes('items', 'update')).toEqual([]);
  });

  it('resumes as of today in the user’s zone, keeping the interval on the row', async () => {
    row = PAUSED;
    await write({ action: 'pause', paused: false });
    expect(writes('items', 'update')).toEqual([{ paused_until: DATE }]);
  });

  it('moves the end of a pause already running, and leaves its start', async () => {
    row = PAUSED;
    await write({ action: 'pause', paused: true, pausedUntil: '2026-10-20' });
    expect(writes('items', 'update')).toEqual([{ paused_until: '2026-10-20' }]);
  });

  it.each([
    ['a resume of a live item', ONE_OFF, { paused: false }],
    // Restamping would drag the interval's start forward and un-hide the days between.
    ['a pause of a paused item', PAUSED, { paused: true }],
  ])('writes nothing for %s', async (_, r, verb) => {
    row = r;
    const res = await write({ action: 'pause', ...verb });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('pauses again, from now, an item whose last pause has ended', async () => {
    row = { ...ONE_OFF, paused_at: '2026-09-01T09:00:00+00:00', paused_until: '2026-09-15' };
    await write({ action: 'pause', paused: true });
    expect(writes('items', 'update')).toEqual([{ paused_at: NOW, paused_until: null }]);
  });

  it.each([
    ['a habit', HABIT, 'habit'],
    ['a custom type', { ...ONE_OFF, type: 'book' }, 'book'],
  ])('pauses %s by its stored slug', async (_, r, slug) => {
    row = r;
    expect((await write({ action: 'pause', paused: true })).status).toBe(200);
    const update = queries.find((q) => op(q) === 'update')!;
    expect(called(update, 'update')).toEqual([[{ paused_at: NOW, paused_until: null }]]);
    expect(update.calls).toContainEqual(['eq', ['type', slug]]);
  });

  it('400s a subtask, which follows its parent, before reading anything else', async () => {
    row = { ...ONE_OFF, parent_item_id: PARENT };
    const res = await write({ action: 'pause', paused: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_pausable' });
    expect(queries.map((q) => q.table)).toEqual(['items']);
  });
});

describe('pause: the zone "today" is read in', () => {
  beforeEach(() => {
    row = PAUSED;
  });

  /** The day a resume writes, which is today in the zone the route chose. */
  async function resumeDay(extra: Record<string, unknown> = {}) {
    expect((await write({ action: 'pause', paused: false, ...extra })).status).toBe(200);
    return writes('items', 'update')[0]?.paused_until;
  }

  it('reads the user’s stored zone, by its one column, as the user', async () => {
    expect(await resumeDay()).toBe(DATE);
    const settings = queries.filter((q) => q.table === 'user_settings');
    expect(settings).toHaveLength(1);
    expect(called(settings[0], 'select')).toEqual([['timezone']]);
    expect(settings[0].calls).toContainEqual(['eq', ['user_id', USER]]);
  });

  it('prefers the stored zone to the device’s', async () => {
    expect(await resumeDay({ timeZone: 'Asia/Tokyo' })).toBe(DATE);
  });

  it.each([
    ['no settings row', { data: null, error: null }],
    ['no stored zone', { data: { timezone: null }, error: null }],
    ['a blank stored zone', { data: { timezone: '  ' }, error: null }],
    ['a stored zone Intl does not know', { data: { timezone: 'Mars/Olympus' }, error: null }],
  ])('falls back to the device’s zone with %s', async (_, result) => {
    settingsResult = result;
    expect(await resumeDay({ timeZone: 'America/New_York' })).toBe(DATE);
  });

  it('falls back to UTC with neither', async () => {
    settingsResult = { data: { timezone: null }, error: null };
    expect(await resumeDay()).toBe(TOMORROW);
  });

  it('passes over a device zone Intl does not know', async () => {
    settingsResult = { data: null, error: null };
    expect(await resumeDay({ timeZone: 'Not/AZone' })).toBe(TOMORROW);
  });

  it('answers a failed settings read as an error, and writes nothing', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    settingsResult = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const res = await write({ action: 'pause', paused: false, timeZone: 'America/New_York' });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'unavailable' });
    settingsResult = { data: null, error: { code: 'PGRST303', message: 'JWT expired' } };
    expect((await write({ action: 'pause', paused: false })).status).toBe(401);
    expect(writes('items', 'update')).toEqual([]);
    spy.mockRestore();
  });
});

// ── title, notes, delete, addSubtask and resetStreak ─────────────────────────

type EditCase = {
  name: string;
  item: Item;
  children: Item[];
  edit: Record<string, unknown>;
  refusal: string | null;
  updates: Record<string, unknown> | null;
  removed: string[];
  created: Item | null;
  /** A collect case's container, its `itemIds` before and after the store's toggle. */
  member?: { kind: 'routine' | 'season'; containerId: string; before: string[]; after: string[] };
};

const EDIT_WRITES = JSON.parse(
  readFileSync(path.resolve(__dirname, '../fixtures/day/edit-writes.json'), 'utf8'),
) as { projects: { id: string; name: string }[]; cases: EditCase[] };

/**
 * The row the route reads for `item`: every WRITE_ROW_COLUMNS key plus the
 * edit columns, snake_case, as Postgres holds what itemFromRow mapped.
 */
function rowFor(item: Item): Record<string, unknown> {
  const i = item as unknown as Record<string, unknown>;
  return {
    id: item.id,
    type: itemTypeName(item),
    parent_item_id: i.parentItemId ?? null,
    repeat_frequency: i.repeatFrequency ?? null,
    status: i.status ?? null,
    start_date: i.startDate ?? null,
    time_bucket: i.timeBucket ?? null,
    in_project_block: i.inProjectBlock ?? null,
    skipped_dates: i.skippedDates ?? [],
    daily_counts: i.dailyCounts ?? null,
    current_day_count: i.currentDayCount ?? null,
    paused_at: i.pausedAt ?? null,
    paused_until: i.pausedUntil ?? null,
    title: item.title,
    notes: i.notes ?? null,
    streak: i.streak ?? null,
    priority: i.priority ?? null,
    times_per_day: i.timesPerDay ?? null,
    reminder_time: i.reminderTime ?? null,
    reminder_anchor: i.reminderAnchor ?? null,
    start_time: i.startTime ?? null,
    is_scheduled: i.isScheduled ?? null,
    duration: i.duration ?? null,
    repeat_days: i.repeatDays ?? null,
    repeat_month_day: i.repeatMonthDay ?? null,
    // An unfiled habit is '' in the store and NULL in the row.
    project: i.project || null,
    project_id: i.projectId ?? null,
    previous_start_time: i.previousStartTime ?? null,
    previous_start_date: i.previousStartDate ?? null,
  };
}

const selected = (q: Query) => String(called(q, 'select')[0]?.[0] ?? '');
/** The read of a parent's last subtask, as nextSubtaskOrder asks it. */
const isLastOrder = (q: Query) => selected(q) === 'order';
/** What a refusal code answers: the row saying no to a well-formed body is a 409, anything else a 400. */
const REFUSAL_STATUS: Record<string, number> = { nested: 409, not_dated: 409 };
/** The ids the route stamped deleted_at on, by id: the cascade's parent_item_id updates aside. */
const deletedIds = () =>
  queries
    .filter((q) => q.table === 'items' && op(q) === 'update' && 'deleted_at' in (called(q, 'update')[0][0] as object))
    .flatMap((q) => called(q, 'eq').filter(([column]) => column === 'id').map(([, value]) => value));
const deleteEvents = () =>
  writes('item_events', 'insert')
    .filter((e) => e.action === 'delete')
    .map((e) => e.item_id);

describe('the web’s own edits, replayed through the route (edit-writes.json)', () => {
  /** What a delete's child read finds. */
  let children: { id: string; type: string }[];
  /** The highest order among the item's subtasks, none for the first. */
  let lastOrders: { order: number }[];
  /** The item, which a new subtask's re-check finds still live. */
  let parentId: string;

  beforeEach(() => {
    children = [];
    lastOrders = [];
    parentId = ITEM;
    const base = respond;
    respond = (q) => {
      if (q.table !== 'items' || op(q) !== 'select') return base(q);
      if (isLastOrder(q)) return { data: lastOrders, error: null };
      if (selected(q) === 'id, type') return { data: children, error: null };
      if (selected(q) === 'id') return { data: { id: parentId }, error: null };
      return base(q);
    };
  });

  it('has cases to replay', () => {
    expect(EDIT_WRITES.cases.length).toBeGreaterThan(0);
  });

  for (const c of EDIT_WRITES.cases) {
    it(c.name, async () => {
      row = rowFor(c.item);
      // What the child read finds: the live task-like rows naming the item.
      children = c.children
        .filter((ch) => (ch as { parentItemId?: string }).parentItemId === c.item.id && ch.type !== 'habit')
        .map((ch) => ({ id: ch.id, type: itemTypeName(ch) }));
      lastOrders = c.children
        .filter((ch) => (ch as { parentItemId?: string }).parentItemId === c.item.id)
        .map((ch) => ({ order: ch.order ?? 0 }))
        .sort((a, b) => b.order - a.order)
        .slice(0, 1);
      parentId = c.item.id;
      // The project a project edit names, as the route reads it: the one the store filed under.
      if (c.edit.action === 'project' && typeof c.edit.projectId === 'string') {
        const project = EDIT_WRITES.projects.find((p) => p.id === c.edit.projectId);
        projectsResult = { data: project ?? null, error: null };
      }
      // A collect's container as the store held it: live, its members at places 0 to n-1, and
      // the join table's key refusing an add of one that is in it already.
      if (c.member) {
        containerResult = { data: { id: c.member.containerId }, error: null };
        const { before } = c.member;
        lastOrderResult = { data: before.length > 0 ? [{ sort_order: before.length - 1 }] : [], error: null };
        if (before.includes(c.item.id)) insertResult = { data: null, error: { code: '23505', message: 'duplicate key' } };
      }
      const res = await write(c.edit, c.item.id);
      await settle();

      if (c.refusal) {
        // A refusal is the row's: a cap, a missing field or capability (400),
        // a subtask under a subtask or a time on an undated item (409). Or the
        // schema's, for the bodies it refuses (cue words with no time, a time
        // beside Anytime, a time edit with nothing in it), which also carry
        // `details`. Nothing is written or created.
        expect(res.status).toBe(REFUSAL_STATUS[c.refusal] ?? 400);
        expect((await res.json()).error).toBe(c.refusal);
        expect(writes('items', 'update')).toEqual([]);
        expect(writes('items', 'insert')).toEqual([]);
        expect(queries.filter((q) => q.table === 'routine_items' || q.table === 'season_items')).toEqual([]);
        return;
      }

      if (c.edit.action === 'addSubtask') {
        // The store's new row, column for column, under the item, and its
        // 'create' event, which carries the user (createItem passes it on).
        const created = c.created!;
        expect(res.status).toBe(201);
        expect(await res.json()).toEqual({ ok: true, id: created.id });
        const inserted = writes('items', 'insert');
        expect(inserted).toHaveLength(1);
        expect(inserted[0]).toMatchObject({
          id: created.id,
          user_id: USER,
          type: 'task',
          title: created.title,
          status: 'pending',
          is_scheduled: false,
          order: (created as { order?: number }).order,
          parent_item_id: c.item.id,
        });
        expect(writes('item_events', 'insert')).toEqual([
          { user_id: USER, item_id: created.id, item_type: 'task', action: 'create', payload: { title: created.title } },
        ]);
        expect(writes('items', 'update')).toEqual([]);
        return;
      }
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });

      if (c.edit.action === 'collect') {
        // One join-table row, the store's change to the list: an add inserted at the place the
        // store's list puts it (a member already answered by the key, then nothing else), a
        // remove deleted. The item row is never written, and no event.
        const { kind, containerId, before, after } = c.member!;
        const table = kind === 'routine' ? 'routine_items' : 'season_items';
        const owner = kind === 'routine' ? 'routine_id' : 'season_id';
        const joins = queries.filter((q) => q.table === table && op(q) !== 'select');
        expect(joins, c.name).toHaveLength(1);
        if (c.edit.member) {
          // The next place, which is where the store's list puts a new member.
          if (!before.includes(c.item.id)) expect(after.indexOf(c.item.id), c.name).toBe(before.length);
          expect(op(joins[0]), c.name).toBe('insert');
          expect(called(joins[0], 'insert')[0][0], c.name).toEqual({
            [owner]: containerId,
            item_id: c.item.id,
            user_id: USER,
            ...(kind === 'routine' ? { sort_order: before.length } : {}),
          });
        } else {
          expect(op(joins[0]), c.name).toBe('delete');
          expect(joins[0].calls, c.name).toEqual([
            ['delete', []],
            ['eq', [owner, containerId]],
            ['eq', ['item_id', c.item.id]],
            ['eq', ['user_id', USER]],
          ]);
        }
        expect(writes('items', 'update')).toEqual([]);
        expect(writes('item_events', 'insert')).toEqual([]);
        return;
      }

      if (c.edit.action === 'delete') {
        // One deleted_at stamp and one 'delete' event per id, in the store's order.
        expect(deletedIds()).toEqual(c.removed);
        expect(deleteEvents()).toEqual(c.removed);
        // Every type grows subtasks now (a habit's are its steps), so every delete reads them.
        expect(queries.filter((q) => selected(q) === 'id, type').length).toBe(1);
        return;
      }

      const type = itemTypeName(c.item);
      if (Object.keys(c.updates!).length === 0) {
        // Already so: no write, no event, so a retry leaves no trace.
        expect(writes('items', 'update')).toEqual([]);
        expect(writes('item_events', 'insert')).toEqual([]);
        return;
      }
      const update = queries.filter((q) => q.table === 'items' && op(q) === 'update');
      expect(update).toHaveLength(1);
      const sent = called(update[0], 'update')[0][0];
      expect(sent).toEqual(updatesToRow(type, c.updates!));
      expect(Object.keys(sent as object).length).toBeGreaterThan(0);
      expect(update[0].calls).toEqual(expect.arrayContaining([['eq', ['id', c.item.id]], ['eq', ['type', type]]]));
      expect(writes('item_events', 'insert')).toEqual([
        { item_id: c.item.id, item_type: type, action: 'update', payload: c.updates },
      ]);
    });
  }
});

describe('title', () => {
  beforeEach(() => {
    row = { ...ONE_OFF, title: 'Call the bank', notes: null };
  });

  it('trims what it is sent, as the dialog trims its draft', async () => {
    expect((await write({ action: 'title', title: '  Call the bank today  ' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ title: 'Call the bank today' }]);
  });

  it('answers a title that trims to the stored one with no write', async () => {
    expect((await write({ action: 'title', title: ' Call the bank ' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([]);
  });

  it('lets a title already over 500 characters keep its length, and never grow', async () => {
    row = { ...ONE_OFF, title: 'a'.repeat(700), notes: null };
    expect((await write({ action: 'title', title: 'b'.repeat(700) })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ title: 'b'.repeat(700) }]);
    const res = await write({ action: 'title', title: 'b'.repeat(701) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid' });
    expect(writes('items', 'update')).toHaveLength(1);
  });

  it('takes 500 characters on a short title, and refuses 501', async () => {
    expect((await write({ action: 'title', title: 'd'.repeat(500) })).status).toBe(200);
    expect((await write({ action: 'title', title: 'd'.repeat(501) })).status).toBe(400);
    expect(writes('items', 'update')).toEqual([{ title: 'd'.repeat(500) }]);
  });

  it('retitles a habit through the habit allowlist, by its type', async () => {
    row = { ...HABIT, title: 'Stretch', notes: null };
    expect((await write({ action: 'title', title: 'Stretch twice' })).status).toBe(200);
    const update = queries.find((q) => op(q) === 'update')!;
    expect(called(update, 'update')).toEqual([[{ title: 'Stretch twice' }]]);
    expect(update.calls).toContainEqual(['eq', ['type', 'habit']]);
  });
});

describe('notes', () => {
  beforeEach(() => {
    row = { ...ONE_OFF, title: 'Call the bank', notes: 'Ask about the wire fee.' };
  });

  it.each([
    ['null', null],
    ['blank text', ' \n\t '],
  ])('clears them to NULL for %s, as the dialog saves an empty draft', async (_, notes) => {
    expect((await write({ action: 'notes', notes })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ notes: null }]);
  });

  it('answers a clear of notes already empty with no write', async () => {
    row = { ...ONE_OFF, title: 'Call the bank', notes: null };
    expect((await write({ action: 'notes', notes: null })).status).toBe(200);
    expect((await write({ action: 'notes', notes: '  ' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([]);
  });

  it('lets notes already over 50,000 characters be edited at their own length', async () => {
    row = { ...ONE_OFF, title: 'Call the bank', notes: 'm'.repeat(60_000) };
    expect((await write({ action: 'notes', notes: 'k'.repeat(60_000) })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ notes: 'k'.repeat(60_000) }]);
    expect((await write({ action: 'notes', notes: 'k'.repeat(60_001) })).status).toBe(400);
    expect(writes('items', 'update')).toHaveLength(1);
  });

  it('measures the cap after the trim, so whitespace around 50,000 characters still saves', async () => {
    expect((await write({ action: 'notes', notes: ` ${'k'.repeat(50_000)}\n` })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ notes: 'k'.repeat(50_000) }]);
  });
});

describe('delete', () => {
  /** What the database says to the child read and to the second, trashed-row read. */
  let children: { id: string; type: string }[];
  let trashed: Record<string, unknown> | null;
  const CHILD_A = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const CHILD_B = '8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e';

  beforeEach(() => {
    row = ONE_OFF;
    children = [];
    trashed = null;
    const base = respond;
    respond = (q) => {
      if (q.table !== 'items' || op(q) !== 'select') return base(q);
      if (selected(q) === 'id, type') return { data: children, error: null };
      if (selected(q) === 'id, type, deleted_at') return { data: trashed, error: null };
      return base(q);
    };
  });

  it('reads the live subtasks first, then deletes the parent and each child, with an event each', async () => {
    children = [
      { id: CHILD_A, type: 'task' },
      { id: CHILD_B, type: 'task' },
    ];
    const res = await write({ action: 'delete' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();

    // The row, then the children, then the writes: deleteTask takes its
    // children before it removes anything.
    const childRead = queries.findIndex((q) => selected(q) === 'id, type');
    const firstUpdate = queries.findIndex((q) => op(q) === 'update');
    expect(childRead).toBe(1);
    expect(firstUpdate).toBeGreaterThan(childRead);
    expect(queries[childRead].calls).toEqual([
      ['select', ['id, type']],
      ['eq', ['parent_item_id', ITEM]],
      ['eq', ['user_id', USER]],
      ['is', ['deleted_at', null]],
      ['neq', ['type', 'habit']],
      ['order', ['order', { ascending: true, nullsFirst: false }]],
      ['order', ['created_at', { ascending: true }]],
    ]);

    // To the Trash, stamped now: soft, as the web's delete is.
    expect(deletedIds()).toEqual([ITEM, CHILD_A, CHILD_B]);
    for (const update of writes('items', 'update')) expect(update).toEqual({ deleted_at: NOW });
    expect(writes('item_events', 'insert')).toEqual(
      [ITEM, CHILD_A, CHILD_B].map((id) => ({ item_id: id, item_type: 'task', action: 'delete', payload: {} })),
    );
  });

  it('deletes a habit with its steps, as deleteHabit does', async () => {
    row = HABIT;
    children = [{ id: CHILD_A, type: 'task' }];
    expect((await write({ action: 'delete' })).status).toBe(200);
    await settle();
    expect(queries.some((q) => selected(q) === 'id, type')).toBe(true);
    expect(deletedIds()).toEqual([ITEM, CHILD_A]);
    expect(deleteEvents()).toEqual([ITEM, CHILD_A]);
    for (const update of writes('items', 'update')) expect(update).toEqual({ deleted_at: NOW });
  });

  it('deletes a custom type by its stored slug', async () => {
    row = { ...ONE_OFF, type: 'errand' };
    expect((await write({ action: 'delete' })).status).toBe(200);
    expect(queries.find((q) => op(q) === 'update')!.calls).toContainEqual(['eq', ['type', 'errand']]);
  });

  describe('when the item has no live row', () => {
    beforeEach(() => {
      row = null;
    });

    it('answers 200 for one already in the Trash, finishing its subtasks', async () => {
      // deleteItem's own cascade only logs a failure, so a parent can reach
      // the Trash with children left behind; a retry is what repairs it.
      trashed = { id: ITEM, type: 'task', deleted_at: '2026-10-02T21:00:00+00:00' };
      children = [{ id: CHILD_A, type: 'task' }];
      const res = await write({ action: 'delete' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      await settle();
      const second = queries.find((q) => selected(q) === 'id, type, deleted_at')!;
      expect(second.calls).toEqual(
        expect.arrayContaining([
          ['eq', ['id', ITEM]],
          ['eq', ['user_id', USER]],
        ]),
      );
      // The second read is the one without the deleted_at filter.
      expect(second.calls.some(([m]) => m === 'is')).toBe(false);
      expect(deletedIds()).toEqual([CHILD_A]);
      expect(deleteEvents()).toEqual([CHILD_A]);
    });

    it('answers 200 with no write for one in the Trash with nothing left under it', async () => {
      trashed = { id: ITEM, type: 'task', deleted_at: '2026-10-02T21:00:00+00:00' };
      expect((await write({ action: 'delete' })).status).toBe(200);
      await settle();
      expect(writes('items', 'update')).toEqual([]);
      expect(writes('item_events', 'insert')).toEqual([]);
    });

    it('finishes a trashed habit’s steps too', async () => {
      trashed = { id: ITEM, type: 'habit', deleted_at: '2026-10-02T21:00:00+00:00' };
      children = [{ id: CHILD_A, type: 'task' }];
      expect((await write({ action: 'delete' })).status).toBe(200);
      await settle();
      expect(queries.map(selected).slice(0, 3)).toEqual([BASE_COLUMNS, 'id, type, deleted_at', 'id, type']);
      expect(deletedIds()).toEqual([CHILD_A]);
    });

    it('deletes one restored between the two reads, since it is live again', async () => {
      trashed = { id: ITEM, type: 'task', deleted_at: null };
      expect((await write({ action: 'delete' })).status).toBe(200);
      await settle();
      expect(deletedIds()).toEqual([ITEM]);
    });

    it('404s `not_found` for no row of this user’s at all, which the phone counts as landed', async () => {
      const res = await write({ action: 'delete' });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
      expect(queries.map(selected)).toEqual([BASE_COLUMNS, 'id, type, deleted_at']);
      expect(writes('items', 'update')).toEqual([]);
    });

    it('answers a failed second read as an error, not as a 404 the phone would count as landed', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const base = respond;
      respond = (q) =>
        selected(q) === 'id, type, deleted_at'
          ? { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
          : base(q);
      const res = await write({ action: 'delete' });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'unavailable' });
      spy.mockRestore();
    });
  });

  it('stops at a failed child read, before anything is deleted', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = respond;
    respond = (q) =>
      selected(q) === 'id, type' ? { data: null, error: { code: '57014', message: 'timeout' } } : base(q);
    expect((await write({ action: 'delete' })).status).toBe(503);
    expect(writes('items', 'update')).toEqual([]);
    spy.mockRestore();
  });
});

describe('addSubtask', () => {
  const CHILD = '9c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f';
  const ADD = { action: 'addSubtask', id: CHILD, title: 'Eggs' };
  const DUPLICATE = { code: '23505', message: 'duplicate key value violates unique constraint "items_pkey"' };
  /** The last sibling, the insert, the retry's read by id and the parent's re-check. */
  let siblingResult: Result;
  let insertResult: Result;
  let existing: Record<string, unknown> | null;
  let recheck: Result;

  const siblingQuery = () => queries.find(isLastOrder);
  const recheckQuery = () => queries.find((q) => q.table === 'items' && op(q) === 'select' && selected(q) === 'id');

  beforeEach(() => {
    row = ONE_OFF;
    siblingResult = { data: [{ order: 3 }], error: null };
    insertResult = { data: null, error: null };
    existing = null;
    recheck = { data: { id: ITEM }, error: null };
    const base = respond;
    respond = (q) => {
      if (q.table !== 'items') return base(q);
      if (op(q) === 'insert') return insertResult;
      if (op(q) !== 'select') return base(q);
      if (isLastOrder(q)) return siblingResult;
      if (selected(q) === 'id') return recheck;
      if (selected(q) === 'id, type, parent_item_id, deleted_at') return { data: existing, error: null };
      return base(q);
    };
  });

  it('creates the web’s new subtask under the item, and answers 201 with its id', async () => {
    const res = await write(ADD);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, id: CHILD });
    await settle();
    expect(writes('items', 'insert')).toEqual([
      expect.objectContaining({
        id: CHILD,
        user_id: USER,
        type: 'task',
        title: 'Eggs',
        status: 'pending',
        is_scheduled: false,
        time_bucket: null,
        start_date: null,
        start_time: null,
        parent_item_id: ITEM,
        order: 4,
        completed_dates: [],
        skipped_dates: [],
      }),
    ]);
    // The parent is never written; the child's 'create' event is the only one.
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([
      { user_id: USER, item_id: CHILD, item_type: 'task', action: 'create', payload: { title: 'Eggs' } },
    ]);
    expect(h.notifyPlugins).not.toHaveBeenCalled();
  });

  it('trims the title, as the panel does before addTask', async () => {
    expect((await write({ ...ADD, title: '  Eggs \n' })).status).toBe(201);
    expect(writes('items', 'insert')[0].title).toBe('Eggs');
  });

  it('stores the phone’s uppercase uuid in Postgres’s lowercase', async () => {
    const res = await write({ ...ADD, id: CHILD.toUpperCase() });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, id: CHILD });
    expect(writes('items', 'insert')[0].id).toBe(CHILD);
  });

  it('makes a task even under a custom item', async () => {
    row = { ...ONE_OFF, type: 'errand' };
    expect((await write(ADD)).status).toBe(201);
    expect(writes('items', 'insert')[0]).toMatchObject({ type: 'task', parent_item_id: ITEM });
  });

  it('goes after its last live sibling, and first when there is none', async () => {
    await write(ADD);
    expect(siblingQuery()!.calls).toEqual([
      ['select', ['order']],
      ['eq', ['user_id', USER]],
      ['eq', ['parent_item_id', ITEM]],
      ['is', ['deleted_at', null]],
      ['order', ['order', { ascending: false, nullsFirst: false }]],
      ['limit', [1]],
    ]);
    siblingResult = { data: [], error: null };
    await write(ADD);
    expect(writes('items', 'insert').map((r) => r.order)).toEqual([4, 0]);
  });

  it('reads the parent again once the child is in, as the user, live only', async () => {
    await write(ADD);
    const insert = queries.findIndex((q) => q.table === 'items' && op(q) === 'insert');
    const again = recheckQuery()!;
    expect(queries.indexOf(again)).toBeGreaterThan(insert);
    expect(again.calls).toEqual([
      ['select', ['id']],
      ['eq', ['id', ITEM]],
      ['eq', ['user_id', USER]],
      ['is', ['deleted_at', null]],
      ['maybeSingle', []],
    ]);
  });

  it.each([
    ['a subtask, since one level is all there is', { ...ONE_OFF, parent_item_id: PARENT }, 409, 'nested'],
  ])('refuses %s, and counts and writes nothing', async (_, r, status, error) => {
    row = r;
    const res = await write(ADD);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(queries.map((q) => q.table)).toEqual(['items']);
  });

  it('500s a sibling read that fails, before anything is inserted', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    siblingResult = { data: null, error: { code: 'XX000', message: 'internal error' } };
    const res = await write(ADD);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'failed' });
    expect(writes('items', 'insert')).toEqual([]);
    spy.mockRestore();
  });

  describe('a retry', () => {
    beforeEach(() => {
      insertResult = { data: null, error: DUPLICATE };
    });

    it('of a subtask that landed answers 200 with the same body', async () => {
      existing = { id: CHILD, type: 'task', parent_item_id: ITEM, deleted_at: null };
      const res = await write(ADD);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, id: CHILD });
      // Read by id under the user's client, which is what makes "visible" mean "theirs".
      const read = queries.find((q) => selected(q) === 'id, type, parent_item_id, deleted_at')!;
      expect(read.calls).toEqual([
        ['select', ['id, type, parent_item_id, deleted_at']],
        ['eq', ['id', CHILD]],
        ['maybeSingle', []],
      ]);
      expect(writes('items', 'update')).toEqual([]);
    });

    it.each([
      ['someone else’s row, invisible under RLS', null],
      ['a subtask of another item', { id: CHILD, type: 'task', parent_item_id: PARENT, deleted_at: null }],
      ['a trashed subtask', { id: CHILD, type: 'task', parent_item_id: ITEM, deleted_at: '2026-10-02T21:00:00+00:00' }],
      ['a row of another type', { id: CHILD, type: 'habit', parent_item_id: null, deleted_at: null }],
    ])('against %s is a 409 that says nothing about it', async (_, r) => {
      existing = r;
      const res = await write(ADD);
      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: 'conflict' });
      expect(text).not.toMatch(/duplicate|items_pkey|habit|deleted/);
    });

    it('is only for the primary key: any other insert failure is a 500', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      insertResult = { data: null, error: { code: '23514', message: 'new row violates check constraint "items_status_check"' } };
      const res = await write(ADD);
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'failed' });
      expect(queries.some((q) => selected(q) === 'id, type, parent_item_id, deleted_at')).toBe(false);
      spy.mockRestore();
    });
  });

  it('sends the child to the Trash, and answers parent_gone, when the parent went while it was added', async () => {
    // Deleted on another device between the row read and the insert: a live
    // child under a parent in the Trash would be out of every view.
    recheck = { data: null, error: null };
    const res = await write(ADD);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'parent_gone' });
    await settle();
    expect(deletedIds()).toEqual([CHILD]);
    // deleteItem gets no user, as the web's delete doesn't, so its event has none.
    expect(writes('item_events', 'insert').filter((e) => e.action === 'delete')).toEqual([
      { item_id: CHILD, item_type: 'task', action: 'delete', payload: {} },
    ]);
  });

  it('answers a failed re-check as an error, and leaves the child for the next fetch to show', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    recheck = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const res = await write(ADD);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'unavailable' });
    expect(writes('items', 'insert')).toHaveLength(1);
    expect(deletedIds()).toEqual([]);
    spy.mockRestore();
  });
});

describe('resetStreak', () => {
  beforeEach(() => {
    row = { ...HABIT, streak: 41 };
  });

  it('reads the streak, and never the completion history', async () => {
    await write({ action: 'resetStreak' });
    expect(called(queries[0], 'select')).toEqual([[`${BASE_COLUMNS}, streak`]]);
    expect(selected(queries[0])).not.toContain('completed_dates');
  });

  it('writes the counter alone, back to 0, with the web’s event', async () => {
    const res = await write({ action: 'resetStreak' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    // No daily_counts, no status, no per-date RPC: days already ticked stay ticked.
    expect(writes('items', 'update')).toEqual([{ streak: 0 }]);
    expect(queries.find((q) => op(q) === 'update')!.calls).toContainEqual(['eq', ['type', 'habit']]);
    expect(rpc).not.toHaveBeenCalled();
    expect(writes('item_events', 'insert')).toEqual([
      { item_id: ITEM, item_type: 'habit', action: 'update', payload: { streak: 0 } },
    ]);
  });

  it.each([0, null])('answers a streak of %s with no write and no event', async (streak) => {
    row = { ...HABIT, streak };
    const res = await write({ action: 'resetStreak' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('400s a task, which has no streak', async () => {
    row = { ...ONE_OFF, streak: null };
    const res = await write({ action: 'resetStreak' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'no_streak' });
    expect(writes('items', 'update')).toEqual([]);
  });
});

describe('priority', () => {
  beforeEach(() => {
    row = { ...ONE_OFF, priority: null };
  });

  it('writes the priority alone, with the web’s event', async () => {
    const res = await write({ action: 'priority', priority: 'high' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([{ priority: 'high' }]);
    expect(writes('item_events', 'insert')).toEqual([
      { item_id: ITEM, item_type: 'task', action: 'update', payload: { priority: 'high' } },
    ]);
  });

  it('clears it to NULL with null, the chip’s None', async () => {
    row = { ...ONE_OFF, priority: 'high' };
    expect((await write({ action: 'priority', priority: null })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ priority: null }]);
  });

  it('answers the priority the row already has with no write and no event', async () => {
    row = { ...ONE_OFF, priority: 'high' };
    const res = await write({ action: 'priority', priority: 'high' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('400s a habit, whose schema has no priority, and writes nothing', async () => {
    row = { ...HABIT, priority: null };
    const res = await write({ action: 'priority', priority: 'high' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'no_priority' });
    expect(writes('items', 'update')).toEqual([]);
  });

  it('takes a subtask’s', async () => {
    row = { ...ONE_OFF, parent_item_id: PARENT, priority: null };
    expect((await write({ action: 'priority', priority: 'low' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ priority: 'low' }]);
  });
});

describe('timesPerDay', () => {
  beforeEach(() => {
    row = { ...HABIT, times_per_day: 3 };
  });

  it('writes the count alone, through the habit allowlist, never the tallies', async () => {
    const res = await write({ action: 'timesPerDay', timesPerDay: 5 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([{ times_per_day: 5 }]);
    expect(queries.find((q) => op(q) === 'update')!.calls).toContainEqual(['eq', ['type', 'habit']]);
    expect(rpc).not.toHaveBeenCalled();
    expect(writes('item_events', 'insert')).toEqual([
      { item_id: ITEM, item_type: 'habit', action: 'update', payload: { timesPerDay: 5 } },
    ]);
  });

  it('answers 1 on a habit with none stored with no write, since none counts once', async () => {
    row = { ...HABIT, times_per_day: null };
    const res = await write({ action: 'timesPerDay', timesPerDay: 1 });
    expect(res.status).toBe(200);
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('400s a task, which counts nothing', async () => {
    row = { ...ONE_OFF, times_per_day: null };
    const res = await write({ action: 'timesPerDay', timesPerDay: 2 });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'no_count' });
    expect(writes('items', 'update')).toEqual([]);
  });
});

describe('reminder', () => {
  beforeEach(() => {
    row = { ...HABIT, reminder_time: '08:00', reminder_anchor: 'I pour my coffee' };
  });

  /** Every update the route made names the reminder's two columns and nothing else. */
  const onlyTheTwoColumns = () => {
    for (const update of writes('items', 'update')) {
      expect(Object.keys(update).sort()).toEqual(['reminder_anchor', 'reminder_time']);
    }
  };

  it('keeps the stored words on a time sent alone, and writes both columns', async () => {
    const res = await write({ action: 'reminder', time: '07:30' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([{ reminder_time: '07:30', reminder_anchor: 'I pour my coffee' }]);
    expect(writes('item_events', 'insert')).toEqual([
      {
        item_id: ITEM,
        item_type: 'habit',
        action: 'update',
        payload: { reminderTime: '07:30', reminderAnchor: 'I pour my coffee' },
      },
    ]);
    onlyTheTwoColumns();
  });

  it('turns it off with a null time, clearing both', async () => {
    expect((await write({ action: 'reminder', time: null })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ reminder_time: null, reminder_anchor: null }]);
    onlyTheTwoColumns();
  });

  it('clears the words with a null anchor, and keeps the time', async () => {
    expect((await write({ action: 'reminder', time: '08:00', anchor: null })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ reminder_time: '08:00', reminder_anchor: null }]);
    onlyTheTwoColumns();
  });

  it('answers what the row already says with no write and no event', async () => {
    const res = await write({ action: 'reminder', time: '08:00', anchor: 'I pour my coffee' });
    expect(res.status).toBe(200);
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('never writes the sent stamp or a snooze, so a new time re-arms itself', async () => {
    for (const body of [
      { action: 'reminder', time: '07:30' },
      { action: 'reminder', time: '09:00', anchor: 'I make the bed' },
      { action: 'reminder', time: '08:00', anchor: null },
      { action: 'reminder', time: null },
    ]) {
      expect((await write(body)).status, JSON.stringify(body)).toBe(200);
    }
    expect(writes('items', 'update')).toHaveLength(4);
    onlyTheTwoColumns();
  });

  it('400s a subtask, which the scan never reminds', async () => {
    row = { ...ONE_OFF, parent_item_id: PARENT, reminder_time: null, reminder_anchor: null };
    const res = await write({ action: 'reminder', time: '08:00' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_remindable' });
    expect(writes('items', 'update')).toEqual([]);
  });

  it('refuses words growing past 500, and lets stored words of 700 be rewritten at 650', async () => {
    const res = await write({ action: 'reminder', time: '08:00', anchor: 'w'.repeat(501) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid' });
    expect(writes('items', 'update')).toEqual([]);

    row = { ...HABIT, reminder_time: '21:00', reminder_anchor: 'a'.repeat(700) };
    expect((await write({ action: 'reminder', time: '21:00', anchor: 'b'.repeat(650) })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ reminder_time: '21:00', reminder_anchor: 'b'.repeat(650) }]);
  });
});

describe('time', () => {
  /** A dated one-off in the Afternoon, no time and no length stored, the Time chip's columns read. */
  const DATED = { ...ONE_OFF, start_time: null, is_scheduled: true, duration: null };
  /** The same, in a project block. */
  const BLOCK = { ...DATED, in_project_block: true };

  beforeEach(() => {
    row = DATED;
  });

  it('writes a new time in its own part of day alone, with the web’s event', async () => {
    const res = await write({ action: 'time', startTime: '15:30' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([{ start_time: '15:30' }]);
    expect(writes('item_events', 'insert')).toEqual([
      { item_id: ITEM, item_type: 'task', action: 'update', payload: { startTime: '15:30' } },
    ]);
  });

  it('files a time from another part of day there, as the mapper’s auto-correct does', async () => {
    expect((await write({ action: 'time', startTime: '09:00' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ start_time: '09:00', time_bucket: 'morning' }]);
  });

  it('writes a length alone, and nothing for the default length with none stored', async () => {
    expect((await write({ action: 'time', duration: 90 })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ duration: 90 }]);

    queries = [];
    const res = await write({ action: 'time', duration: 30 });
    expect(res.status).toBe(200);
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('releases a project block when the part of day moves', async () => {
    row = BLOCK;
    expect((await write({ action: 'time', timeBucket: 'evening' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([
      {
        is_scheduled: true,
        time_bucket: 'evening',
        start_time: null,
        in_project_block: false,
        previous_start_time: null,
        previous_start_date: null,
      },
    ]);
  });

  it('keeps a project block when only the time moves', async () => {
    row = BLOCK;
    expect((await write({ action: 'time', startTime: '13:00' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ start_time: '13:00' }]);
  });

  it('drops the time with Anytime, which is a new part of day: the whole schedule write', async () => {
    row = { ...DATED, start_time: '12:30' };
    expect((await write({ action: 'time', timeBucket: 'anytime', startTime: null })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([
      updatesToRow('task', {
        isScheduled: true,
        timeBucket: 'anytime',
        startTime: undefined,
        inProjectBlock: false,
        previousStartTime: undefined,
        previousStartDate: undefined,
      }),
    ]);
    expect(Object.keys(writes('items', 'update')[0])).toHaveLength(6);
  });

  it('409s an undated item, and 400s a subtask, writing nothing', async () => {
    row = { ...DATED, start_date: null };
    let res = await write({ action: 'time', duration: 45 });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'not_dated' });

    row = { ...DATED, parent_item_id: PARENT };
    res = await write({ action: 'time', duration: 45 });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_for_subtask' });
    expect(writes('items', 'update')).toEqual([]);
  });

  it.each([
    ['Anytime', 'anytime'],
    ['no part of day', null],
  ])('400s a time sent alone on %s, which holds none', async (_, bucket) => {
    row = { ...DATED, time_bucket: bucket };
    const res = await write({ action: 'time', startTime: '09:00' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid' });
    expect(writes('items', 'update')).toEqual([]);
  });

  it('clears a habit’s part of day and time with both null, through the habit allowlist', async () => {
    row = { ...HABIT, start_time: '07:00', is_scheduled: null, duration: 15 };
    expect((await write({ action: 'time', timeBucket: null, startTime: null })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ time_bucket: null, start_time: null }]);
  });

  it('writes a habit’s part of day the time overrules back as it was, as the web does', async () => {
    row = { ...HABIT, start_time: '07:00', is_scheduled: null, duration: 15 };
    expect((await write({ action: 'time', timeBucket: 'evening' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ time_bucket: 'morning', start_time: '07:00' }]);
  });

  it('never writes the date', async () => {
    for (const [r, body] of [
      [DATED, { action: 'time', startTime: '15:30' }],
      [DATED, { action: 'time', startTime: '09:00', timeBucket: 'morning' }],
      [{ ...DATED, is_scheduled: false }, { action: 'time', startTime: '10:00' }],
      [BLOCK, { action: 'time', timeBucket: 'evening' }],
      [DATED, { action: 'time', duration: 60, timeBucket: 'evening' }],
      [{ ...HABIT, start_time: '07:00', is_scheduled: null, duration: 15 }, { action: 'time', startTime: '21:00' }],
    ] as const) {
      row = r;
      expect((await write(body)).status, JSON.stringify(body)).toBe(200);
    }
    const updates = writes('items', 'update');
    expect(updates).toHaveLength(6);
    for (const update of updates) expect(update).not.toHaveProperty('start_date');
  });
});

describe('repeat', () => {
  /** A one-off with the Repeat chip's columns read: no repeat stored. */
  const PLAIN = { ...ONE_OFF, repeat_days: null, repeat_month_day: null };
  /** The demotion's read of the item, after the write: the four columns a role is judged on. */
  const ROLE_COLUMNS = 'id, type, parent_item_id, repeat_frequency';
  /** What that read finds: the row as the write left it. */
  let written: Record<string, unknown> | null;
  const goalItems = () => queries.filter((q) => q.table === 'goal_items');

  beforeEach(() => {
    row = PLAIN;
    written = null;
    const base = respond;
    respond = (q) =>
      q.table === 'items' && op(q) === 'select' && selected(q) === ROLE_COLUMNS ? { data: written, error: null } : base(q);
  });

  it('writes its three columns together, with the web’s event', async () => {
    const res = await write({ action: 'repeat', frequency: 'weekdays' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([{ repeat_frequency: 'weekdays', repeat_days: null, repeat_month_day: null }]);
    expect(writes('item_events', 'insert')).toEqual([
      {
        item_id: ITEM,
        item_type: 'task',
        action: 'update',
        payload: { repeatFrequency: 'weekdays', repeatDays: null, repeatMonthDay: null },
      },
    ]);
  });

  it('writes the days with Custom days and the day with Monthly', async () => {
    expect((await write({ action: 'repeat', frequency: 'custom', days: [1, 3, 5] })).status).toBe(200);
    expect((await write({ action: 'repeat', frequency: 'monthly', monthDay: 31 })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([
      { repeat_frequency: 'custom', repeat_days: [1, 3, 5], repeat_month_day: null },
      { repeat_frequency: 'monthly', repeat_days: null, repeat_month_day: 31 },
    ]);
  });

  it('writes nothing for No repeat on a one-off, but still asks after its goal roles', async () => {
    const res = await write({ action: 'repeat', frequency: 'none' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
    expect(goalItems().map(op)).toEqual(['select']);
  });

  it('refuses No repeat on a habit, and writes and asks nothing', async () => {
    row = { ...HABIT, repeat_days: null, repeat_month_day: null };
    const res = await write({ action: 'repeat', frequency: 'none' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'frequency_not_allowed' });
    expect(writes('items', 'update')).toEqual([]);
    expect(goalItems()).toEqual([]);
  });

  it('writes a habit’s frequency through the habit allowlist', async () => {
    row = { ...HABIT, repeat_days: null, repeat_month_day: null };
    expect((await write({ action: 'repeat', frequency: 'weekdays' })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ repeat_frequency: 'weekdays', repeat_days: null, repeat_month_day: null }]);
  });

  it('400s a subtask, writing nothing', async () => {
    row = { ...PLAIN, parent_item_id: PARENT };
    const res = await write({ action: 'repeat', frequency: 'daily' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_for_subtask' });
    expect(writes('items', 'update')).toEqual([]);
    expect(goalItems()).toEqual([]);
  });

  describe('a goal role the new rule left untrue', () => {
    it('is taken back once the write has landed, on the user’s own client', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      row = { ...RECURRING_TASK, repeat_days: null, repeat_month_day: null };
      goalItemsResult = { data: [{ goal_id: 'g1', role: 'checkin' }], error: null };
      written = { id: ITEM, type: 'task', parent_item_id: null, repeat_frequency: null };
      const res = await write({ action: 'repeat', frequency: 'none' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(writes('items', 'update')).toEqual([{ repeat_frequency: null, repeat_days: null, repeat_month_day: null }]);
      // The roles read, then the one update: both through the session client's `from`, the only
      // one that fills `queries` (the service client has none, and a demotion run on it would
      // throw and be logged).
      expect(goalItems().map(op)).toEqual(['select', 'update']);
      const demoted = goalItems()[1];
      expect(called(demoted, 'update')).toEqual([[{ role: 'member', sort_order: null }]]);
      expect(called(demoted, 'eq')).toEqual([
        ['user_id', USER],
        ['item_id', ITEM],
      ]);
      expect(called(demoted, 'in')).toEqual([['goal_id', ['g1']]]);
      // After the item write, never before it.
      const order = queries.map((q) => `${q.table}:${op(q)}`);
      expect(order.indexOf('items:update')).toBeLessThan(order.indexOf('goal_items:update'));
      expect(error).not.toHaveBeenCalled();
      error.mockRestore();
    });

    it('is put right by an edit that changes nothing', async () => {
      // The repair: a held check-in on a one-off already at No repeat, left by an earlier write
      // whose demotion failed.
      goalItemsResult = { data: [{ goal_id: 'g1', role: 'checkin' }], error: null };
      written = { id: ITEM, type: 'task', parent_item_id: null, repeat_frequency: null };
      expect((await write({ action: 'repeat', frequency: 'none' })).status).toBe(200);
      expect(writes('items', 'update')).toEqual([]);
      expect(goalItems().map(op)).toEqual(['select', 'update']);
    });

    it('is logged and swallowed when it fails: the write landed, and the answer stays ok', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      goalItemsResult = { data: null, error: { message: 'boom' } };
      const res = await write({ action: 'repeat', frequency: 'weekdays' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(writes('items', 'update')).toHaveLength(1);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0][0]).toBe('[app/items] goal role demotion failed:');
      error.mockRestore();
    });
  });

  it('is the only action that asks after goal roles', async () => {
    for (const [r, body] of [
      [{ ...ONE_OFF, title: 'Call the bank', notes: null }, { action: 'title', title: 'Call the bank today' }],
      [ONE_OFF, { action: 'priority', priority: 'high' }],
      [{ ...ONE_OFF, start_time: null, is_scheduled: true, duration: null }, { action: 'time', duration: 45 }],
    ] as const) {
      row = r;
      expect((await write(body)).status, body.action).toBe(200);
    }
    expect(writes('items', 'update')).toHaveLength(3);
    expect(goalItems()).toEqual([]);
  });
});

describe('project', () => {
  /** A one-off with the project chip's columns read: unfiled, and in no block. */
  const UNFILED = { ...ONE_OFF, project: null, project_id: null, previous_start_time: null, previous_start_date: null };
  /** Another project's id: Health, where a parked task sits before it is moved to Work. */
  const HEALTH = '7d2a4f6c-8e1b-4c3d-9f5a-1b3c5d7e9f20';
  const projectReads = () => queries.filter((q) => q.table === 'projects');

  beforeEach(() => {
    row = UNFILED;
  });

  it('files it under the project it reads, by that project’s own name, with the web’s event', async () => {
    const res = await write({ action: 'project', projectId: PROJECT });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    // Read live, as the user: one live project of theirs, by id.
    expect(projectReads()).toHaveLength(1);
    const read = projectReads()[0];
    expect(called(read, 'select')).toEqual([['id, name']]);
    expect(read.calls).toEqual(
      expect.arrayContaining([
        ['eq', ['id', PROJECT]],
        ['eq', ['user_id', USER]],
        ['is', ['deleted_at', null]],
      ]),
    );
    expect(writes('items', 'update')).toEqual([{ project: 'Work', project_id: PROJECT }]);
    expect(writes('item_events', 'insert')).toEqual([
      { item_id: ITEM, item_type: 'task', action: 'update', payload: { project: 'Work', projectId: PROJECT } },
    ]);
  });

  it('reads an uppercase id as the lowercase project', async () => {
    expect((await write({ action: 'project', projectId: PROJECT.toUpperCase() })).status).toBe(200);
    expect(projectReads()[0].calls).toContainEqual(['eq', ['id', PROJECT]]);
    expect(writes('items', 'update')).toEqual([{ project: 'Work', project_id: PROJECT }]);
  });

  it('writes nothing when the item is already there by folded name and id', async () => {
    row = { ...UNFILED, project: 'work', project_id: PROJECT };
    const res = await write({ action: 'project', projectId: PROJECT });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('links a text-only name to its project', async () => {
    row = { ...UNFILED, project: 'Work', project_id: null };
    expect((await write({ action: 'project', projectId: PROJECT })).status).toBe(200);
    expect(writes('items', 'update')).toEqual([{ project: 'Work', project_id: PROJECT }]);
  });

  it('takes a parked task out of the block it leaves, its own slot back and its part of day kept', async () => {
    row = {
      ...UNFILED,
      project: 'Health',
      project_id: HEALTH,
      time_bucket: 'morning',
      in_project_block: true,
      previous_start_time: '14:00',
      previous_start_date: '2026-09-30',
    };
    expect((await write({ action: 'project', projectId: PROJECT })).status).toBe(200);
    const [update] = writes('items', 'update');
    expect(update).toEqual({
      project: 'Work',
      project_id: PROJECT,
      in_project_block: false,
      start_time: '14:00',
      start_date: '2026-09-30',
      previous_start_time: null,
      previous_start_date: null,
    });
    expect(update).not.toHaveProperty('time_bucket');
  });

  it('clears both for No project, and reads no project', async () => {
    row = { ...UNFILED, project: 'Work', project_id: PROJECT };
    expect((await write({ action: 'project', projectId: null })).status).toBe(200);
    expect(projectReads()).toEqual([]);
    expect(writes('items', 'update')).toEqual([{ project: null, project_id: null }]);
  });

  it('writes a habit’s clear even when it is unfiled, the frozen group with it, as the web’s always does', async () => {
    row = { ...HABIT, project: null, project_id: null, previous_start_time: null, previous_start_date: null };
    expect((await write({ action: 'project', projectId: null })).status).toBe(200);
    await settle();
    expect(writes('items', 'update')).toEqual([{ project: null, group: null, project_id: null }]);
    expect(writes('item_events', 'insert')).toHaveLength(1);
  });

  it('409s a project that is missing, in the Trash or another user’s, which all read as no row', async () => {
    projectsResult = { data: null, error: null };
    const res = await write({ action: 'project', projectId: PROJECT });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'project_gone' });
    await settle();
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('409s a project purged between the read and the write', async () => {
    updateResult = { data: null, error: { code: '23503', message: 'violates foreign key constraint' } };
    const res = await write({ action: 'project', projectId: PROJECT });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'project_gone' });
  });

  it('503s a failed read of the project, when the database stalls', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    projectsResult = { data: null, error: { code: '57014', message: 'timeout' } };
    const res = await write({ action: 'project', projectId: PROJECT });
    expect(res.status).toBe(503);
    expect(writes('items', 'update')).toEqual([]);
    spy.mockRestore();
  });

  it('400s a subtask, and reads no project', async () => {
    row = { ...UNFILED, parent_item_id: PARENT };
    const res = await write({ action: 'project', projectId: PROJECT });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_for_subtask' });
    expect(projectReads()).toEqual([]);
    expect(writes('items', 'update')).toEqual([]);
  });
});

describe('collect', () => {
  const SEASON = '4a6c8e0b-2d4f-4b6a-9c8e-1f3a5c7e9b2d';
  const reads = (table: string) => queries.filter((q) => q.table === table);
  const joins = (table: string) => queries.filter((q) => q.table === table && op(q) !== 'select');

  beforeEach(() => {
    row = ONE_OFF;
  });

  it('adds it last in the routine it reads, one row, and writes nothing else', async () => {
    const res = await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    // Read live, as the user: one live routine of theirs, by id.
    expect(reads('routines')).toHaveLength(1);
    expect(reads('routines')[0].calls).toEqual([
      ['select', ['id']],
      ['eq', ['id', ROUTINE]],
      ['eq', ['user_id', USER]],
      ['is', ['deleted_at', null]],
      ['maybeSingle', []],
    ]);
    // The last place, nulls first, then one insert after it.
    const [place, insert] = reads('routine_items');
    expect(place.calls).toEqual([
      ['select', ['sort_order']],
      ['eq', ['routine_id', ROUTINE]],
      ['eq', ['user_id', USER]],
      ['order', ['sort_order', { ascending: false, nullsFirst: true }]],
      ['limit', [1]],
    ]);
    expect(insert.calls).toEqual([
      ['insert', [{ routine_id: ROUTINE, item_id: ITEM, user_id: USER, sort_order: 4 }]],
    ]);
    expect(reads('routine_items')).toHaveLength(2);
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('reads an uppercase id as the lowercase routine', async () => {
    const res = await write({ action: 'collect', kind: 'routine', containerId: ROUTINE.toUpperCase(), member: true });
    expect(res.status).toBe(200);
    expect(reads('routines')[0].calls).toContainEqual(['eq', ['id', ROUTINE]]);
    expect(called(joins('routine_items')[0], 'insert')[0][0]).toMatchObject({ routine_id: ROUTINE });
  });

  it('is first, at 0, in an empty routine, and takes no place where a member has none', async () => {
    lastOrderResult = { data: [], error: null };
    expect((await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member: true })).status).toBe(200);
    expect(called(joins('routine_items')[0], 'insert')[0][0]).toEqual({
      routine_id: ROUTINE,
      item_id: ITEM,
      user_id: USER,
      sort_order: 0,
    });

    queries = [];
    lastOrderResult = { data: [{ sort_order: null }], error: null };
    expect((await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member: true })).status).toBe(200);
    expect(called(joins('routine_items')[0], 'insert')[0][0]).toEqual({
      routine_id: ROUTINE,
      item_id: ITEM,
      user_id: USER,
      sort_order: null,
    });
  });

  it('answers 200 for a member already, and writes nothing else', async () => {
    insertResult = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
    const res = await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(joins('routine_items')).toHaveLength(1);
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
  });

  it('takes it out with one delete of that row, and reads no place', async () => {
    const res = await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member: false });
    expect(res.status).toBe(200);
    expect(reads('routine_items')).toHaveLength(1);
    expect(reads('routine_items')[0].calls).toEqual([
      ['delete', []],
      ['eq', ['routine_id', ROUTINE]],
      ['eq', ['item_id', ITEM]],
      ['eq', ['user_id', USER]],
    ]);
    expect(writes('items', 'update')).toEqual([]);
  });

  it('adds it to a season with no sort_order, and reads no place', async () => {
    containerResult = { data: { id: SEASON }, error: null };
    const res = await write({ action: 'collect', kind: 'season', containerId: SEASON, member: true });
    expect(res.status).toBe(200);
    expect(reads('seasons')).toHaveLength(1);
    expect(reads('seasons')[0].calls).toContainEqual(['eq', ['id', SEASON]]);
    expect(reads('routines')).toEqual([]);
    expect(reads('season_items')).toHaveLength(1);
    expect(reads('season_items')[0].calls).toEqual([
      ['insert', [{ season_id: SEASON, item_id: ITEM, user_id: USER }]],
    ]);
    expect(reads('routine_items')).toEqual([]);
  });

  it('409s a routine missing, in the Trash or another user’s, which all read as no row', async () => {
    containerResult = { data: null, error: null };
    const res = await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'container_gone' });
    expect(reads('routine_items')).toEqual([]);
  });

  it.each([
    ['the insert', true],
    ['the delete', false],
  ])('409s a container purged between the read and %s', async (_, member) => {
    const purged = { data: null, error: { code: '23503', message: 'violates foreign key constraint' } };
    if (member) insertResult = purged;
    else memberDeleteResult = purged;
    const res = await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'container_gone' });
  });

  it('503s a failed read of the container, when the database stalls', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    containerResult = { data: null, error: { code: '57014', message: 'timeout' } };
    const res = await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member: true });
    expect(res.status).toBe(503);
    expect(reads('routine_items')).toEqual([]);
    spy.mockRestore();
  });

  it('400s a subtask, and reads no container', async () => {
    row = { ...ONE_OFF, parent_item_id: PARENT };
    const res = await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_collectible' });
    expect(reads('routines')).toEqual([]);
    expect(reads('routine_items')).toEqual([]);
  });

  it('takes a habit and a custom item, as the web’s chips do', async () => {
    for (const r of [HABIT, { ...ONE_OFF, type: 'errand' }]) {
      queries = [];
      row = r;
      expect((await write({ action: 'collect', kind: 'routine', containerId: ROUTINE, member: true })).status).toBe(200);
      expect(joins('routine_items')).toHaveLength(1);
    }
  });
});

/**
 * `goal` (R3): an AI card's goal membership row on the phone. One goal_items
 * row upserted (role, place) or deleted, never the goal's lists and never the
 * item's own fields; the role granted only as the goal pane grants it
 * (lib/item-registry.ts isMilestoneEligible / isCheckinEligible).
 */
describe('goal', () => {
  const GOAL = '7d1f3b5a-9c2e-4d6f-8a0b-1c3e5f7a9b2d';
  const OTHER_ITEM = '8e2a4c6e-0b1d-4f3a-9c5e-7a9b1d3f5c7e';
  const reads = (table: string) => queries.filter((q) => q.table === table);
  let goalResult: Result;
  let heldResult: Result;
  let upsertResult: Result;

  beforeEach(() => {
    row = ONE_OFF;
    goalResult = { data: { id: GOAL }, error: null };
    heldResult = { data: [], error: null };
    upsertResult = { data: null, error: null };
    const base = respond;
    respond = (q) => {
      if (q.table === 'goals') return goalResult;
      if (q.table === 'goal_items') {
        if (called(q, 'upsert').length > 0) return upsertResult;
        if (op(q) === 'delete') return { data: null, error: null };
        return heldResult;
      }
      return base(q);
    };
  });
  const upserts = () =>
    reads('goal_items')
      .filter((q) => called(q, 'upsert').length > 0)
      .map((q) => called(q, 'upsert')[0]);

  it('adds a plain member: reads the goal live as the user, upserts one row, and writes nothing else', async () => {
    const res = await write({ action: 'goal', goalId: GOAL, member: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await settle();
    expect(reads('goals')[0].calls).toEqual([
      ['select', ['id']],
      ['eq', ['id', GOAL]],
      ['eq', ['user_id', USER]],
      ['is', ['deleted_at', null]],
      ['maybeSingle', []],
    ]);
    expect(upserts()).toEqual([
      [{ goal_id: GOAL, item_id: ITEM, user_id: USER, role: 'member', sort_order: null }, { onConflict: 'goal_id,item_id' }],
    ]);
    expect(writes('items', 'update')).toEqual([]);
    expect(writes('item_events', 'insert')).toEqual([]);
    expect(h.notifyPlugins).not.toHaveBeenCalled();
  });

  it('reads an uppercase goal id as the lowercase goal', async () => {
    expect((await write({ action: 'goal', goalId: GOAL.toUpperCase(), member: true })).status).toBe(200);
    expect(reads('goals')[0].calls).toContainEqual(['eq', ['id', GOAL]]);
  });

  it('makes a one-off a milestone, last among the goal’s milestones, and never touches its date', async () => {
    heldResult = {
      data: [
        { item_id: OTHER_ITEM, role: 'milestone', sort_order: 2 },
        { item_id: PARENT, role: 'member', sort_order: null },
      ],
      error: null,
    };
    expect((await write({ action: 'goal', goalId: GOAL, member: true, role: 'milestone' })).status).toBe(200);
    expect(upserts()[0][0]).toEqual({ goal_id: GOAL, item_id: ITEM, user_id: USER, role: 'milestone', sort_order: 3 });
    // A milestone's startDate is its target date: no item write at all.
    expect(writes('items', 'update')).toEqual([]);
  });

  it('a goal’s first milestone is place 0', async () => {
    expect((await write({ action: 'goal', goalId: GOAL, member: true, role: 'milestone' })).status).toBe(200);
    expect(upserts()[0][0]).toMatchObject({ role: 'milestone', sort_order: 0 });
  });

  it('re-roles a member to a milestone in place (one upsert on the PK)', async () => {
    heldResult = { data: [{ item_id: ITEM, role: 'member', sort_order: null }], error: null };
    expect((await write({ action: 'goal', goalId: GOAL, member: true, role: 'milestone' })).status).toBe(200);
    expect(upserts()).toHaveLength(1);
    expect(upserts()[0][0]).toMatchObject({ role: 'milestone', sort_order: 0 });
  });

  it('re-roles a milestone to a member with its place cleared', async () => {
    heldResult = { data: [{ item_id: ITEM, role: 'milestone', sort_order: 0 }], error: null };
    expect((await write({ action: 'goal', goalId: GOAL, member: true })).status).toBe(200);
    expect(upserts()[0][0]).toMatchObject({ role: 'member', sort_order: null });
  });

  it('makes a repeating item a check-in, habits included', async () => {
    row = RECURRING_TASK;
    expect((await write({ action: 'goal', goalId: GOAL, member: true, role: 'checkin' })).status).toBe(200);
    expect(upserts()[0][0]).toMatchObject({ role: 'checkin', sort_order: null });

    queries = [];
    row = HABIT;
    expect((await write({ action: 'goal', goalId: GOAL, member: true, role: 'checkin' })).status).toBe(200);
    expect(upserts()[0][0]).toMatchObject({ role: 'checkin' });
  });

  it('treats a habit with no stored frequency as daily, so a check-in (roleShape)', async () => {
    row = { ...HABIT, repeat_frequency: null };
    expect((await write({ action: 'goal', goalId: GOAL, member: true, role: 'checkin' })).status).toBe(200);
  });

  it.each([
    ['a repeating task as a milestone', () => RECURRING_TASK, 'milestone'],
    ['a habit as a milestone', () => HABIT, 'milestone'],
    ['a one-off as a check-in', () => ONE_OFF, 'checkin'],
  ])('refuses %s with role_not_allowed, writing nothing', async (_, pick, role) => {
    row = pick();
    const res = await write({ action: 'goal', goalId: GOAL, member: true, role });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'role_not_allowed' });
    expect(upserts()).toEqual([]);
  });

  it('answers 200 with nothing written when it already holds that role (a retry keeps its place)', async () => {
    heldResult = { data: [{ item_id: ITEM, role: 'milestone', sort_order: 5 }], error: null };
    const res = await write({ action: 'goal', goalId: GOAL, member: true, role: 'milestone' });
    expect(res.status).toBe(200);
    expect(upserts()).toEqual([]);
  });

  it('takes it out with one delete of that row', async () => {
    const res = await write({ action: 'goal', goalId: GOAL, member: false });
    expect(res.status).toBe(200);
    const gi = reads('goal_items');
    expect(gi).toHaveLength(1);
    expect(gi[0].calls).toEqual([
      ['delete', []],
      ['eq', ['goal_id', GOAL]],
      ['eq', ['item_id', ITEM]],
      ['eq', ['user_id', USER]],
    ]);
    expect(writes('items', 'update')).toEqual([]);
  });

  it('404s a goal missing, in the Trash or another user’s, and writes nothing', async () => {
    goalResult = { data: null, error: null };
    for (const body of [
      { action: 'goal', goalId: GOAL, member: true },
      { action: 'goal', goalId: GOAL, member: false },
    ]) {
      const res = await write(body);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
    expect(reads('goal_items')).toEqual([]);
  });

  it('404s a goal purged between the read and the upsert (23503)', async () => {
    upsertResult = { data: null, error: { code: '23503', message: 'violates foreign key constraint' } };
    const res = await write({ action: 'goal', goalId: GOAL, member: true });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('404s another user’s item before reading any goal', async () => {
    row = null;
    expect((await write({ action: 'goal', goalId: GOAL, member: true })).status).toBe(404);
    expect(queries.map((q) => q.table)).toEqual(['items']);
  });

  it('refuses a subtask with not_collectible', async () => {
    row = { ...ONE_OFF, parent_item_id: PARENT };
    const res = await write({ action: 'goal', goalId: GOAL, member: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_collectible' });
    expect(reads('goals')).toEqual([]);
  });

  it('500s a failed goal read without the database’s words', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    goalResult = { data: null, error: { code: 'XX000', message: 'secret internals' } };
    const res = await write({ action: 'goal', goalId: GOAL, member: true });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
    spy.mockRestore();
  });

  it.each([
    ['a role with member: false', { goalId: GOAL, member: false, role: 'milestone' }],
    ['an unknown role', { goalId: GOAL, member: true, role: 'owner' }],
    ['a goal id that is not a uuid', { goalId: 'abc', member: true }],
    ['no member', { goalId: GOAL }],
    ['an extra key', { goalId: GOAL, member: true, sortOrder: 1 }],
  ])('400s %s, before any read', async (_, extra) => {
    const res = await write({ action: 'goal', ...extra });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid');
    expect(queries).toEqual([]);
  });

  it('is not an agent action', async () => {
    const { AGENT_ITEM_ACTIONS } = await import('@/lib/app-api');
    expect(AGENT_ITEM_ACTIONS as readonly string[]).not.toContain('goal');
  });
});

describe('letGo', () => {
  /** An overdue one-off: what the leftovers on Today offer Let it go on. */
  const LEFTOVER = { ...ONE_OFF, start_date: '2026-09-28' };

  beforeEach(() => {
    row = LEFTOVER;
  });

  it('cancels a pending one-off, the row the web’s letGoItems leaves', async () => {
    const res = await write({ action: 'letGo' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(writes('items', 'update')).toEqual([{ status: 'cancelled' }]);
    const update = queries.find((q) => q.table === 'items' && op(q) === 'update')!;
    expect(update.calls).toEqual(expect.arrayContaining([['eq', ['id', ITEM]], ['eq', ['type', 'task']]]));
    expect(rpc).not.toHaveBeenCalled();
  });

  it('lets a custom type go by its stored slug', async () => {
    row = { ...LEFTOVER, type: 'book' };
    expect((await write({ action: 'letGo' })).status).toBe(200);
    const update = queries.find((q) => q.table === 'items' && op(q) === 'update')!;
    expect(update.calls).toContainEqual(['eq', ['type', 'book']]);
    expect(writes('items', 'update')).toEqual([{ status: 'cancelled' }]);
  });

  it('answers 200 and writes nothing for a row already let go (a retry of a write that landed)', async () => {
    row = { ...LEFTOVER, status: 'cancelled' };
    const res = await write({ action: 'letGo' });
    expect(res.status).toBe(200);
    expect(writes('items', 'update')).toEqual([]);
  });

  it.each([
    ['a recurring task', RECURRING_TASK],
    ['a completed one-off', { ...LEFTOVER, status: 'completed' }],
    ['a habit, which has no cancelled status', HABIT],
  ])('409s %s and writes nothing', async (_, r) => {
    row = r;
    const res = await write({ action: 'letGo' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'not_let_go' });
    expect(writes('items', 'update')).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('validation', () => {
  it.each([
    ['invalid JSON', '{'],
    ['no action', { date: DATE, done: true }],
    ['an action that never existed', { action: 'explode', date: DATE }],
    ['a date that is not on the calendar', { action: 'complete', date: '2026-02-31', done: true }],
    ['a date in another shape', { action: 'complete', date: '2026-10-2', done: true }],
    ['no date', { action: 'complete', done: true }],
    ['done as a string', { action: 'complete', date: DATE, done: 'true' }],
    ['a negative count', { action: 'complete', date: DATE, done: false, count: -1 }],
    ['a count over 1000', { action: 'complete', date: DATE, done: false, count: 1001 }],
    ['a fractional count', { action: 'complete', date: DATE, done: false, count: 1.5 }],
    ['24:00', { action: 'schedule', date: DATE, startTime: '24:00' }],
    ['a time without minutes', { action: 'schedule', date: DATE, startTime: '9' }],
    ['a schedule with no date', { action: 'schedule', startTime: '09:15' }],
    ['a skip with no skipped', { action: 'skip', date: DATE }],
    ['skipped as a string', { action: 'skip', date: DATE, skipped: 'true' }],
    ['a skip with no date', { action: 'skip', skipped: true }],
    ['a move with no date', { action: 'move' }],
    ['a move to a day not on the calendar', { action: 'move', date: '2026-09-31' }],
    ['a pause with no paused', { action: 'pause' }],
    ['a resume with a resume day', { action: 'pause', paused: false, pausedUntil: '2026-10-09' }],
    ['a null resume day', { action: 'pause', paused: true, pausedUntil: null }],
    ['a resume day in another shape', { action: 'pause', paused: true, pausedUntil: 'Oct 9' }],
    ['a zone that is not a string', { action: 'pause', paused: true, timeZone: 5 }],
    // The edits are strict: a key a newer phone adds is refused, never dropped.
    ['a title with a key it does not take', { action: 'title', title: 'Renamed', notes: 'x' }],
    ['no title', { action: 'title' }],
    ['a blank title', { action: 'title', title: ' \n ' }],
    ['a title that is not a string', { action: 'title', title: 5 }],
    ['a title over 10,000 characters', { action: 'title', title: 'x'.repeat(10_001) }],
    ['notes left out, which is not a clear', { action: 'notes' }],
    ['notes that are not a string', { action: 'notes', notes: 5 }],
    ['notes over 200,000 characters', { action: 'notes', notes: 'x'.repeat(200_001) }],
    ['notes with a key they do not take', { action: 'notes', notes: 'x', title: 'y' }],
    ['a delete with anything else in it', { action: 'delete', cascade: false }],
    ['a new subtask with a key it does not take', { action: 'addSubtask', id: ITEM, title: 'Eggs', notes: 'x' }],
    ['a new subtask with no id', { action: 'addSubtask', title: 'Eggs' }],
    ['a new subtask whose id is not a uuid', { action: 'addSubtask', id: 'eggs', title: 'Eggs' }],
    ['a new subtask with no title', { action: 'addSubtask', id: ITEM }],
    ['a new subtask with a blank title', { action: 'addSubtask', id: ITEM, title: ' \n ' }],
    ['a new subtask over 500 characters', { action: 'addSubtask', id: ITEM, title: 'x'.repeat(501) }],
    ['a reset with anything else in it', { action: 'resetStreak', streak: 0 }],
    ['a priority that is not one of the three', { action: 'priority', priority: 'urgent' }],
    ['priority left out, which is not a clear', { action: 'priority' }],
    ['a priority with a key it does not take', { action: 'priority', priority: 'high', notes: 'x' }],
    ['a times a day of 0', { action: 'timesPerDay', timesPerDay: 0 }],
    ['a times a day of 6', { action: 'timesPerDay', timesPerDay: 6 }],
    ['a fractional times a day', { action: 'timesPerDay', timesPerDay: 1.5 }],
    ['a times a day as a string', { action: 'timesPerDay', timesPerDay: '3' }],
    ['times a day left out', { action: 'timesPerDay' }],
    ['a times a day with a key it does not take', { action: 'timesPerDay', timesPerDay: 2, dailyCounts: {} }],
    ['a reminder with no time key, which is not off', { action: 'reminder' }],
    ['a reminder at 24:00', { action: 'reminder', time: '24:00' }],
    ['a reminder time without its leading zero', { action: 'reminder', time: '8:00' }],
    ['cue words with no time, which off would drop', { action: 'reminder', time: null, anchor: 'I pour my coffee' }],
    ['cue words over 10,000 characters', { action: 'reminder', time: '08:00', anchor: 'x'.repeat(10_001) }],
    ['cue words that are not a string', { action: 'reminder', time: '08:00', anchor: 5 }],
    ['a reminder with a key it does not take', { action: 'reminder', time: '08:00', snooze: null }],
    ['a time edit with nothing in it', { action: 'time' }],
    ['a time at 24:00', { action: 'time', startTime: '24:00' }],
    ['a time without its leading zero', { action: 'time', startTime: '9:00' }],
    ['a part of day that is not one of the four', { action: 'time', timeBucket: 'noon' }],
    ['a time beside Anytime', { action: 'time', timeBucket: 'anytime', startTime: '09:00' }],
    ['a time beside no part of day', { action: 'time', timeBucket: null, startTime: '09:00' }],
    ['a length of 0', { action: 'time', duration: 0 }],
    ['a length over a day', { action: 'time', duration: 1441 }],
    ['a fractional length', { action: 'time', duration: 1.5 }],
    ['a length as a string', { action: 'time', duration: '30' }],
    ['a time edit with a date in it', { action: 'time', duration: 30, startDate: DATE }],
    ['a repeat with no frequency', { action: 'repeat' }],
    ['the legacy weekly, which is not rewritten', { action: 'repeat', frequency: 'weekly' }],
    ['a frequency that never existed', { action: 'repeat', frequency: 'fortnightly' }],
    ['days beside Daily', { action: 'repeat', frequency: 'daily', days: [1] }],
    ['Custom days with no days', { action: 'repeat', frequency: 'custom' }],
    ['Custom days with an empty list', { action: 'repeat', frequency: 'custom', days: [] }],
    ['days out of order, which are refused, never sorted', { action: 'repeat', frequency: 'custom', days: [3, 1] }],
    ['a day twice', { action: 'repeat', frequency: 'custom', days: [1, 1] }],
    ['a day past Saturday', { action: 'repeat', frequency: 'custom', days: [7] }],
    ['a day of the month beside Daily', { action: 'repeat', frequency: 'daily', monthDay: 1 }],
    ['Monthly with no day', { action: 'repeat', frequency: 'monthly' }],
    ['a day of the month past 31', { action: 'repeat', frequency: 'monthly', monthDay: 32 }],
    ['a day as a string', { action: 'repeat', frequency: 'custom', days: ['1'] }],
    ['a fractional day', { action: 'repeat', frequency: 'custom', days: [1.5] }],
    ['a day of the month as a string', { action: 'repeat', frequency: 'monthly', monthDay: '1' }],
    ['a day of the month of 0', { action: 'repeat', frequency: 'monthly', monthDay: 0 }],
    ['a repeat with a date in it', { action: 'repeat', frequency: 'daily', startDate: DATE }],
    ['a project edit with no projectId, which is not a clear', { action: 'project' }],
    ['a project named, not by its id', { action: 'project', projectId: 'work' }],
    ['a project id that is a number', { action: 'project', projectId: 5 }],
    ['a project edit with a name in it', { action: 'project', projectId: PROJECT, name: 'Work' }],
    ['a goal, which the phone never collects into', { action: 'collect', kind: 'goal', containerId: ROUTINE, member: true }],
    ['a project, which is a field, not a membership', { action: 'collect', kind: 'project', containerId: ROUTINE, member: true }],
    ['a container named, not by its id', { action: 'collect', kind: 'routine', containerId: 'morning', member: true }],
    ['member as a string', { action: 'collect', kind: 'routine', containerId: ROUTINE, member: 'yes' }],
    ['a collect with no member', { action: 'collect', kind: 'routine', containerId: ROUTINE }],
    ['a collect with a list in it', { action: 'collect', kind: 'routine', containerId: ROUTINE, member: true, itemIds: [ITEM] }],
    ['an unschedule with a date in it', { action: 'unschedule', date: DATE }],
    ['an unschedule with a list in it', { action: 'unschedule', ids: [ITEM] }],
  ])('400s %s before touching the row', async (_, body) => {
    const res = await write(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid');
    expect(queries).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('takes a leap day', async () => {
    expect((await write({ action: 'complete', date: '2028-02-29', done: true })).status).toBe(200);
  });
});

describe('failures', () => {
  it('401s a JWT PostgREST rejects mid-write', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST303', message: 'JWT expired' } });
    expect((await write({ action: 'complete', date: DATE, done: true })).status).toBe(401);
    expect(h.after).not.toHaveBeenCalled();
  });

  it('500s anything else without the database’s words', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    updateResult = { data: null, error: { code: '23514', message: 'violates check constraint "items_status_check"' } };
    row = ONE_OFF;
    const res = await write({ action: 'complete', date: DATE, done: true });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: 'failed' });
    expect(text).not.toContain('items_status_check');
    spy.mockRestore();
  });

  it('still reports a habit completion whose companion update failed', async () => {
    // The RPC landed, so the day IS complete; the report is about that.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    updateResult = { data: null, error: { code: '57014', message: 'timeout' } };
    expect((await write({ action: 'complete', date: DATE, done: true })).status).toBe(503);
    await runAfter();
    expect(h.reportLiveCompletion).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe('webhooks', () => {
  it('none of it reaches OpenClaw, as none of the browser’s writes do', async () => {
    for (const [r, body] of [
      [HABIT, { action: 'complete', date: DATE, done: true, count: 1 }],
      [RECURRING_TASK, { action: 'complete', date: DATE, done: true }],
      [ONE_OFF, { action: 'complete', date: DATE, done: true }],
      [ONE_OFF, { action: 'schedule', date: DATE, startTime: '09:15' }],
      [HABIT, { action: 'skip', date: DATE, skipped: true }],
      [RECURRING_TASK, { action: 'skip', date: DATE, skipped: true }],
      [ONE_OFF, { action: 'move', date: TOMORROW }],
      [ONE_OFF, { action: 'pause', paused: true }],
      [PAUSED, { action: 'pause', paused: false }],
      [{ ...ONE_OFF, title: 'Call the bank', notes: null }, { action: 'title', title: 'Call the bank today' }],
      [{ ...ONE_OFF, title: 'Call the bank', notes: null }, { action: 'notes', notes: 'Wire fee.' }],
      [{ ...HABIT, title: 'Stretch', notes: null }, { action: 'delete' }],
      [ONE_OFF, { action: 'addSubtask', id: '22222222-2222-4222-8222-222222222222', title: 'Eggs' }],
      [{ ...HABIT, streak: 3 }, { action: 'resetStreak' }],
      [ONE_OFF, { action: 'priority', priority: 'high' }],
      [{ ...HABIT, times_per_day: 3 }, { action: 'timesPerDay', timesPerDay: 2 }],
      [ONE_OFF, { action: 'reminder', time: '08:00' }],
      [{ ...ONE_OFF, start_time: null, is_scheduled: true, duration: null }, { action: 'time', duration: 45 }],
      [{ ...ONE_OFF, repeat_days: null, repeat_month_day: null }, { action: 'repeat', frequency: 'daily' }],
      [
        { ...ONE_OFF, project: null, project_id: null, previous_start_time: null, previous_start_date: null },
        { action: 'project', projectId: PROJECT },
      ],
      [ONE_OFF, { action: 'collect', kind: 'routine', containerId: ROUTINE, member: true }],
      [{ ...ONE_OFF, start_time: '14:00', is_scheduled: true }, { action: 'unschedule' }],
    ] as const) {
      row = r;
      // A new subtask is a created row: 201, as a capture is.
      expect((await write(body)).status).toBe(body.action === 'addSubtask' ? 201 : 200);
    }
    await settle();
    expect(h.notifyPlugins).not.toHaveBeenCalled();
  });
});

/**
 * Recipes for a phone tick (memory/plans/mods.md, build order 6). The route
 * hands the handler a listener, and the handler calls it once per REAL
 * transition, after the write committed, as the web's store raises
 * (lib/mod-events.ts): never for a repeat `done`, an unskip, a move or a
 * schedule. Whether the day was done is read before the write, and only when
 * a listener is passed.
 */
describe('item events for recipes', () => {
  /** What the one-date read of completed_dates answers. */
  let doneBefore: boolean;
  beforeEach(() => {
    doneBefore = false;
    const base = respond;
    respond = (q) =>
      q.table === 'items' && called(q, 'contains').length > 0
        ? { data: doneBefore ? { id: ITEM } : null, error: null }
        : base(q);
  });

  const events = () => h.afterItemWrite.mock.calls.map(([e]) => e);
  const containsReads = () => queries.filter((q) => called(q, 'contains').length > 0);

  it('a habit ticked on a day not done raises item.completed, with the user, after the write', async () => {
    expect((await write({ action: 'complete', date: DATE, done: true })).status).toBe(200);
    expect(events()).toEqual([{ kind: 'item.completed', userId: USER, itemId: ITEM, type: 'habit', date: DATE }]);
    expect(h.afterItemWrite.mock.invocationCallOrder[0]).toBeGreaterThan(rpc.mock.invocationCallOrder[0]);
    // The day asked about, as the user, before the RPC.
    expect(containsReads()).toHaveLength(1);
    expect(containsReads()[0].calls).toEqual(
      expect.arrayContaining([
        ['eq', ['user_id', USER]],
        ['contains', ['completed_dates', [DATE]]],
      ]),
    );
  });

  it('a repeat done (a retry, a stale phone) raises nothing', async () => {
    doneBefore = true;
    expect((await write({ action: 'complete', date: DATE, done: true })).status).toBe(200);
    expect(events()).toEqual([]);
  });

  it('an untick of a done day raises item.uncompleted; an untick of an open one, nothing', async () => {
    doneBefore = true;
    await write({ action: 'complete', date: DATE, done: false });
    expect(events()).toEqual([{ kind: 'item.uncompleted', userId: USER, itemId: ITEM, type: 'habit', date: DATE }]);
    h.afterItemWrite.mockClear();
    doneBefore = false;
    await write({ action: 'complete', date: DATE, done: false });
    expect(events()).toEqual([]);
  });

  it('a recurring task: the same, by its stored slug', async () => {
    row = { ...RECURRING_TASK, type: 'book' };
    await write({ action: 'complete', date: DATE, done: true });
    expect(events()).toEqual([{ kind: 'item.completed', userId: USER, itemId: ITEM, type: 'book', date: DATE }]);
  });

  it('a one-off decides on its status, with no extra read, and its date is its own day', async () => {
    row = ONE_OFF;
    await write({ action: 'complete', date: TOMORROW, done: true });
    expect(events()).toEqual([{ kind: 'item.completed', userId: USER, itemId: ITEM, type: 'task', date: DATE }]);
    expect(containsReads()).toEqual([]);
    h.afterItemWrite.mockClear();
    row = { ...ONE_OFF, status: 'completed' };
    await write({ action: 'complete', date: DATE, done: true });
    expect(events()).toEqual([]);
  });

  it('a refused tick raises nothing and reads nothing more', async () => {
    row = { ...HABIT, skipped_dates: [DATE] };
    expect((await write({ action: 'complete', date: DATE, done: true })).status).toBe(409);
    expect(events()).toEqual([]);
    expect(containsReads()).toEqual([]);
  });

  it('a skip that changed the day raises item.skipped; a repeat skip and an unskip raise nothing', async () => {
    await write({ action: 'skip', date: DATE, skipped: true });
    expect(events()).toEqual([{ kind: 'item.skipped', userId: USER, itemId: ITEM, type: 'habit', date: DATE }]);
    h.afterItemWrite.mockClear();
    row = { ...HABIT, skipped_dates: [DATE] };
    await write({ action: 'skip', date: DATE, skipped: true });
    await write({ action: 'skip', date: DATE, skipped: false });
    expect(events()).toEqual([]);
  });

  it.each([
    ['move', ONE_OFF, { action: 'move', date: TOMORROW }],
    ['schedule', ONE_OFF, { action: 'schedule', date: DATE, startTime: '09:15' }],
    ['title', ONE_OFF, { action: 'title', title: 'Renamed' }],
    ['unschedule', { ...ONE_OFF, start_time: null, is_scheduled: true }, { action: 'unschedule' }],
  ])('%s raises nothing, as on the web', async (_, r, body) => {
    row = { ...r, title: 'Call the bank' };
    expect((await write(body)).status).toBe(200);
    expect(events()).toEqual([]);
  });

  it('a 404 raises nothing', async () => {
    row = null;
    await write({ action: 'complete', date: DATE, done: true });
    expect(events()).toEqual([]);
  });

  it('a listener that throws still answers 200, the write kept', async () => {
    h.afterItemWrite.mockImplementation(() => {
      throw new Error('recipes down');
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await write({ action: 'complete', date: DATE, done: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    error.mockRestore();
    h.afterItemWrite.mockReset();
  });

  it('a failed read of the day answers 200, keeps the write, and raises nothing either way', async () => {
    const base = respond;
    respond = (q) =>
      q.table === 'items' && called(q, 'contains').length > 0 ? { data: null, error: { message: 'timeout' } } : base(q);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const done = await write({ action: 'complete', date: DATE, done: true });
    expect(done.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    const undone = await write({ action: 'complete', date: DATE, done: false });
    expect(undone.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(events()).toEqual([]);
    error.mockRestore();
  });

  it('without a listener the call sequence is the one it always was: no extra read', async () => {
    const req = new Request(`https://do.dsul.app/api/app/items/${ITEM}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'complete', date: DATE, done: true }),
    });
    expect((await postItemWrite(req, ITEM)).status).toBe(200);
    expect(containsReads()).toEqual([]);
    // The row, the status snapshot, and the snooze clear (which matches no row without a snooze).
    expect(queries.filter((q) => q.table === 'items').map(op)).toEqual(['select', 'update', 'update']);
  });
});
