import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * POST /api/app/settings — the iPhone's Settings page writes Habit reminders,
 * the last call and its time, and Leftovers on Today: the columns the web's
 * own stores write (lib/reminder-store.ts, lib/morning-store.ts), upserted on
 * the user's own row through RLS, and nothing else. Since mobile overhaul
 * phase 6 it also ends the first-run tour (onboarding_completed, true only)
 * and appends the phone's hints to dismissed_nudges, keeping what is there.
 */

const USER = '6f1c2a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b';

type Result = { data?: unknown; error?: unknown };
interface Query {
  table: string;
  calls: [string, unknown[]][];
}

const h = vi.hoisted(() => ({ createClient: vi.fn() }));

vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
  createClient: h.createClient,
}));

let queries: Query[] = [];
let upsertResult: Result;
/**
 * What each read of the stored dismissed set answers, in turn (the last one
 * repeats), and what each guarded update answers: rows hit, or none when the
 * set moved under it.
 */
let selectResults: Result[];
let updateResults: Result[];
let reads = 0;
let updates = 0;
/** What the append RPC (migration 093) answers; missing unless a test says so. */
let rpcResult: Result & { status?: number };
const rpc = vi.fn(async (...args: [string, unknown]) => (void args, rpcResult));
const RPC_MISSING = { data: null, status: 404, error: { code: 'PGRST202', message: 'Could not find the function' } };

/** A query's answer, by the call that started it. */
function answer(q: Query): Result {
  const first = q.calls[0]?.[0];
  if (first === 'select') return selectResults[Math.min(reads++, selectResults.length - 1)];
  if (first === 'update') return updateResults[Math.min(updates++, updateResults.length - 1)];
  return upsertResult;
}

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
              .then(() => answer(q))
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

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = () =>
  [b64({ alg: 'HS256' }), b64({ sub: USER, role: 'authenticated', exp: Date.now() / 1000 + 3600 }), 'sig'].join('.');

import { POST } from '@/app/api/app/settings/route';
import { PHONE_HINT_NUDGES, SETTINGS_WRITES } from '@/lib/app-api';
import { PHONE_HINTS } from '@/lib/phone-hint-keys';

const post = (body: unknown) =>
  POST(
    new Request('https://do.dsul.app/api/app/settings', {
      method: 'POST',
      headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ref.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  queries = [];
  upsertResult = { data: null, error: null };
  selectResults = [{ data: null, error: null }];
  updateResults = [{ data: [{ user_id: USER }], error: null }];
  reads = 0;
  updates = 0;
  rpcResult = RPC_MISSING;
  h.createClient.mockImplementation(() => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER } }, error: null })) },
    from,
    rpc,
  }));
});

describe('POST /api/app/settings', () => {
  it('lists the writes it takes', () => {
    expect([...SETTINGS_WRITES]).toEqual([
      'remindersEnabled',
      'lastCallEnabled',
      'lastCallTime',
      'leftoversOnToday',
      'weekStartDay',
      'timeFormat',
      'onboardingCompleted',
      'dismissNudges',
    ]);
  });

  it('names the phone hints the web uses too (permanent ids)', () => {
    expect([...PHONE_HINT_NUDGES]).toEqual(['phone.hint.tick', 'phone.hint.swipe', 'phone.hint.drawer']);
    // Each one the phone web's own key (lib/phone-hint-keys.ts), so a hint
    // seen on one never shows on the other.
    for (const id of PHONE_HINT_NUDGES) expect(PHONE_HINTS).toContain(id);
  });

  it("writes the week's first day and the clock, and only the values the web has", async () => {
    const res = await post({ weekStartDay: 'monday', timeFormat: '24h' });
    expect(res.status).toBe(200);
    expect(queries.map((q) => q.calls)).toEqual([
      [['upsert', [{ user_id: USER, week_start_day: 'monday', time_format: '24h' }, { onConflict: 'user_id' }]]],
    ]);
    queries = [];
    expect((await post({ weekStartDay: 'friday' })).status).toBe(400);
    expect((await post({ timeFormat: '36h' })).status).toBe(400);
    expect(queries).toEqual([]);
  });

  it('marks the tour done, and nothing else', async () => {
    const res = await post({ onboardingCompleted: true });
    expect(res.status).toBe(200);
    expect(queries.map((q) => [q.table, q.calls])).toEqual([
      ['user_settings', [['upsert', [{ user_id: USER, onboarding_completed: true }, { onConflict: 'user_id' }]]]],
    ]);
  });

  it('appends hints in one statement through the RPC when 093 is applied', async () => {
    rpcResult = { data: ['streaks-on', 'phone.hint.tick'], error: null, status: 200 };
    const res = await post({ dismissNudges: ['phone.hint.tick'] });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('append_dismissed_nudges', { ids: ['phone.hint.tick'] });
    // No read, no compare-and-swap.
    expect(queries).toEqual([]);
  });

  it('writes the other columns beside an RPC append', async () => {
    rpcResult = { data: ['phone.hint.drawer'], error: null, status: 200 };
    const res = await post({ dismissNudges: ['phone.hint.drawer'], onboardingCompleted: true });
    expect(res.status).toBe(200);
    expect(queries.map((q) => [q.table, q.calls])).toEqual([
      ['user_settings', [['upsert', [{ user_id: USER, onboarding_completed: true }, { onConflict: 'user_id' }]]]],
    ]);
  });

  it('answers an error, writing nothing else, when the RPC exists and fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    rpcResult = { data: null, status: 500, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const res = await post({ dismissNudges: ['phone.hint.tick'], onboardingCompleted: true });
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(queries).toEqual([]);
    spy.mockRestore();
  });

  it('falls back to the compare-and-swap below while the RPC is missing (PGRST202)', async () => {
    selectResults = [{ data: { dismissed_nudges: [] }, error: null }];
    const res = await post({ dismissNudges: ['phone.hint.tick'] });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(queries.map((q) => q.calls[0][0])).toEqual(['select', 'update']);
  });

  it('appends hints to the stored set, keeping the web’s own dismissals and never repeating one', async () => {
    selectResults = [{ data: { dismissed_nudges: ['streaks-on', 'phone.hint.tick', 7] }, error: null }];
    const res = await post({ dismissNudges: ['phone.hint.tick', 'phone.hint.swipe', 'phone.hint.swipe'] });
    expect(res.status).toBe(200);
    expect(queries.map((q) => [q.table, q.calls])).toEqual([
      ['user_settings', [['select', ['dismissed_nudges']], ['eq', ['user_id', USER]], ['maybeSingle', []]]],
      [
        'user_settings',
        [
          ['update', [{ dismissed_nudges: ['streaks-on', 'phone.hint.tick', 'phone.hint.swipe'] }]],
          ['eq', ['user_id', USER]],
          // Only while the column still holds what was read.
          ['eq', ['dismissed_nudges', JSON.stringify(['streaks-on', 'phone.hint.tick', 7])]],
          ['select', ['user_id']],
        ],
      ],
    ]);
  });

  it('reads again when another dismissal moved the set, so neither is lost', async () => {
    selectResults = [
      { data: { dismissed_nudges: ['streaks-on'] }, error: null },
      // The web (or another phone) added the drawer hint in between.
      { data: { dismissed_nudges: ['streaks-on', 'phone.hint.drawer'] }, error: null },
    ];
    updateResults = [
      { data: [], error: null },
      { data: [{ user_id: USER }], error: null },
    ];
    const res = await post({ dismissNudges: ['phone.hint.tick'] });
    expect(res.status).toBe(200);
    const writes = queries.filter((q) => q.calls[0][0] === 'update').map((q) => q.calls[0][1][0]);
    expect(writes).toEqual([
      { dismissed_nudges: ['streaks-on', 'phone.hint.tick'] },
      { dismissed_nudges: ['streaks-on', 'phone.hint.drawer', 'phone.hint.tick'] },
    ]);
  });

  it('answers 409 when the set keeps moving', async () => {
    selectResults = [{ data: { dismissed_nudges: [] }, error: null }];
    updateResults = [{ data: [], error: null }];
    const res = await post({ dismissNudges: ['phone.hint.tick'] });
    expect(res.status).toBe(409);
    expect(queries.filter((q) => q.calls[0][0] === 'update')).toHaveLength(4);
  });

  it('writes nothing when every id is already stored', async () => {
    selectResults = [{ data: { dismissed_nudges: ['phone.hint.tick'] }, error: null }];
    const res = await post({ dismissNudges: ['phone.hint.tick'] });
    expect(res.status).toBe(200);
    expect(queries).toHaveLength(1);
  });

  it('starts the set for an account with no row yet, beside another write, yielding to a row made meanwhile', async () => {
    upsertResult = { data: [{ user_id: USER }], error: null };
    const res = await post({ dismissNudges: ['phone.hint.drawer'], onboardingCompleted: true });
    expect(res.status).toBe(200);
    expect(queries[1].calls).toEqual([
      [
        'upsert',
        [
          { user_id: USER, onboarding_completed: true, dismissed_nudges: ['phone.hint.drawer'] },
          { onConflict: 'user_id', ignoreDuplicates: true },
        ],
      ],
      ['select', ['user_id']],
    ]);
  });

  it('goes round again when the row appeared between the read and the insert', async () => {
    upsertResult = { data: [], error: null };
    selectResults = [{ data: null, error: null }, { data: { dismissed_nudges: ['streaks-on'] }, error: null }];
    const res = await post({ dismissNudges: ['phone.hint.drawer'] });
    expect(res.status).toBe(200);
    expect(queries.map((q) => q.calls[0][0])).toEqual(['select', 'upsert', 'select', 'update']);
    expect(queries[3].calls[0][1][0]).toEqual({ dismissed_nudges: ['streaks-on', 'phone.hint.drawer'] });
  });

  it('writes nothing when the stored set can’t be read', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    selectResults = [{ data: null, error: { code: '42703', message: 'column user_settings.dismissed_nudges does not exist' } }];
    const res = await post({ dismissNudges: ['phone.hint.tick'] });
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(queries.filter((q) => q.calls.some(([m]) => m === 'upsert' || m === 'update'))).toEqual([]);
    spy.mockRestore();
  });

  it('upserts each named switch to its column, on the user’s own row', async () => {
    const res = await post({ remindersEnabled: true, lastCallEnabled: false, lastCallTime: '21:15', leftoversOnToday: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(queries.map((q) => [q.table, q.calls])).toEqual([
      [
        'user_settings',
        [
          [
            'upsert',
            [
              {
                user_id: USER,
                habit_reminders_enabled: true,
                habit_last_call_enabled: false,
                habit_last_call_time: '21:15',
                morning_check_enabled: false,
              },
              { onConflict: 'user_id' },
            ],
          ],
        ],
      ],
    ]);
  });

  it('writes only what was sent', async () => {
    await post({ leftoversOnToday: true });
    expect(queries[0].calls[0][1][0]).toEqual({ user_id: USER, morning_check_enabled: true });
  });

  it('400s an empty body, an unknown key, a wrong type, a bad time and bad JSON, writing nothing', async () => {
    for (const body of [
      {},
      { theme: 'night' },
      { user_id: 'someone-else', remindersEnabled: true },
      { remindersEnabled: 'yes' },
      { lastCallTime: '25:00' },
      { lastCallTime: '9pm' },
      { onboardingCompleted: false },
      { dismissNudges: [] },
      { dismissNudges: ['streaks-on'] },
      { dismissNudges: 'phone.hint.tick' },
      { dismissed_nudges: ['phone.hint.tick'] },
      'not json',
      'null',
    ]) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await res.json()).error).toBe('invalid');
    }
    expect(queries).toEqual([]);
  });

  it('500s a failed write without the database’s words', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    upsertResult = { data: null, error: { code: 'XX000', message: 'disk full on node 7' } };
    const res = await post({ remindersEnabled: false });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('disk full');
    spy.mockRestore();
  });

  it('401s a token PostgREST rejects, so the phone refreshes', async () => {
    upsertResult = { data: null, error: { code: 'PGRST301', message: 'JWT expired' } };
    expect((await post({ remindersEnabled: true })).status).toBe(401);
  });
});
