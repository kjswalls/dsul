import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

/**
 * GET /api/app/planner — what the iPhone app reads, and the payload fixture
 * the Swift side decodes.
 *
 * The rows below are snake_case, the way load_planner (migration 050) answers,
 * and they go through the real loader and the real itemFromRow. The route's
 * answer is written to tests/fixtures/app/planner-response.json, which
 * DsulCore's PlannerPayloadTests.swift decodes: a change to the payload that
 * the Swift decoder doesn't make turns CI red there, and a change to the rows
 * or the mapping that isn't regenerated turns it red here. Regenerate with:
 *
 *   UPDATE_FIXTURES=1 pnpm test tests/unit/app-planner.test.ts
 *
 * and commit the JSON with the Swift change. Never hand-edit it.
 *
 * The rows deliberately carry the awkward cases a decoder meets in prod: a
 * Postgres timestamptz with microseconds and `+00:00`, a free-text bucket the
 * app has no case for ('noon'), a NULL repeat_frequency, a habit whose
 * container is only in the frozen `group` column, a custom type, a subtask.
 * And what the item sheet shows: notes with a line break, priorities, a
 * reminder with an anchor and one without, and the custom type's own label
 * (item_types), which the sheet words that item by. The user has turned
 * Streaks off and Goals on (user_extensions), saved rows rather than the
 * defaults, and Habit reminders on, the one value of
 * `remindersEnabled` no default can (a missing row is false, a retry null).
 * And what Organize lists: a routine and a season with an icon, a colour and
 * notes beside a routine with none, a project with notes, and two goals, one
 * active (a why, a window, a done milestone, an undated one, a check-in and a
 * member) and one achieved with no members.
 */

const FIXTURE = path.resolve(__dirname, '../fixtures/app/planner-response.json');
const NOW = '2026-10-02T15:04:05.000Z';

const USER = '6f1c2a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b';
const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const PROJECT_ADMIN = '22222222-2222-4222-8222-000000000001';
const PROJECT_HEALTH = '22222222-2222-4222-8222-000000000002';
const ROUTINE_MORNING = '33333333-3333-4333-8333-000000000001';
const ROUTINE_EVENING = '33333333-3333-4333-8333-000000000002';
const SEASON_AUTUMN = '44444444-4444-4444-8444-000000000001';
const GOAL_SPANISH = '66666666-6666-4666-8666-000000000001';
const GOAL_COOK = '66666666-6666-4666-8666-000000000002';

// ── The fake Supabase ─────────────────────────────────────────────────────────

type Result = { data?: unknown; error?: unknown; count?: number | null };
interface Query {
  table: string;
  calls: [string, unknown[]][];
}

const h = vi.hoisted(() => ({
  createClient: vi.fn(),
  notifyPlugins: vi.fn(),
  readPhoneChat: vi.fn(),
}));

vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
  createClient: h.createClient,
}));
// The AI answer has its own test (app-ai-chat.test.ts); here it is a yes.
vi.mock('@/lib/ai-server/connection-answer', () => ({ readPhoneChat: h.readPhoneChat }));
vi.mock('@/lib/openclaw-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/openclaw-registry')>()),
  notifyPlugins: h.notifyPlugins,
}));

let queries: Query[] = [];
let respond: (q: Query) => Result = () => ({ data: null, error: null });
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

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = () =>
  [b64({ alg: 'HS256' }), b64({ sub: USER, role: 'authenticated', exp: Date.now() / 1000 + 3600 }), 'sig'].join('.');

import { GET } from '@/app/api/app/planner/route';

const get = () =>
  GET(new Request('https://do.dsul.app/api/app/planner', { headers: { authorization: `Bearer ${token()}` } }));

// ── The rows ──────────────────────────────────────────────────────────────────

/** Columns every items_windowed row carries that itemFromRow never reads. */
const rowBase = (n: number) => ({
  id: id(n),
  user_id: USER,
  created_at: `2026-09-${String(n).padStart(2, '0')}T08:00:00.000000+00:00`,
  updated_at: `2026-09-${String(n).padStart(2, '0')}T08:00:00.000000+00:00`,
  deleted_at: null,
  notes: null,
  completed_dates: [],
  skipped_dates: [],
});

const ITEM_ROWS = [
  {
    // A habit with a daily target: three of eight glasses so far today.
    ...rowBase(1),
    type: 'habit',
    title: 'Drink water',
    status: 'pending',
    project: 'Health',
    project_id: PROJECT_HEALTH,
    group: null,
    streak: 4,
    completed_dates: ['2026-09-30', '2026-10-01'],
    daily_counts: { '2026-10-01': 8, '2026-10-02': 3 },
    times_per_day: 8,
    current_day_count: 3,
    repeat_frequency: 'daily',
    time_bucket: 'morning',
    start_time: null,
    duration: null,
  },
  {
    // NULL repeat_frequency (the registry default, daily) and a container that
    // only the frozen `group` column still names.
    ...rowBase(2),
    type: 'habit',
    title: 'Stretch',
    status: 'skipped',
    project: null,
    group: 'Fitness',
    streak: 0,
    skipped_dates: ['2026-10-02'],
    daily_counts: null,
    times_per_day: null,
    current_day_count: null,
    repeat_frequency: null,
    time_bucket: 'evening',
    start_time: '21:30',
    duration: 15,
  },
  {
    // A recurring task, anchored, done once and skipped once.
    ...rowBase(3),
    type: 'task',
    title: 'Water the plants',
    status: 'pending',
    priority: 'low',
    project: null,
    start_date: '2026-09-01',
    repeat_frequency: 'custom',
    repeat_days: [1, 4],
    repeat_month_day: null,
    completed_dates: ['2026-09-28'],
    skipped_dates: ['2026-10-01'],
    time_bucket: 'evening',
    start_time: '18:00',
    duration: 20,
    is_scheduled: true,
    order: 0,
  },
  {
    // A one-off task, timed today, with notes and a reminder at a clock time.
    ...rowBase(4),
    type: 'task',
    title: 'Call the bank',
    status: 'pending',
    priority: 'high',
    notes: 'Ask about the wire fee.\nHave the card ready.',
    reminder_time: '14:15',
    reminder_anchor: null,
    project: 'Admin',
    project_id: PROJECT_ADMIN,
    start_date: '2026-10-02',
    repeat_frequency: null,
    time_bucket: 'afternoon',
    start_time: '14:30',
    duration: 30,
    is_scheduled: true,
    order: 1,
  },
  {
    // A custom type, unscheduled: braindump material.
    ...rowBase(5),
    type: 'book',
    title: 'Read Dune',
    status: 'pending',
    start_date: null,
    repeat_frequency: null,
    time_bucket: null,
    start_time: null,
    is_scheduled: false,
    order: 2,
  },
  {
    // A subtask of the bank call, already done.
    ...rowBase(6),
    type: 'task',
    title: 'Find the account number',
    status: 'completed',
    parent_item_id: id(4),
    start_date: null,
    time_bucket: null,
    is_scheduled: false,
    order: 3,
  },
  {
    // Plain braindump: no bucket, not scheduled.
    ...rowBase(7),
    type: 'task',
    title: 'Buy stamps',
    status: 'pending',
    start_date: null,
    time_bucket: null,
    is_scheduled: false,
    order: 4,
  },
  {
    // Paused, with the timestamptz exactly as Postgres's to_jsonb spells it,
    // and an exclusive end date.
    ...rowBase(8),
    type: 'task',
    title: 'Learn Spanish',
    status: 'pending',
    start_date: '2026-08-01',
    repeat_frequency: 'daily',
    time_bucket: 'morning',
    start_time: '07:30',
    duration: 25,
    is_scheduled: true,
    order: 5,
    paused_at: '2026-09-30T14:03:22.123456+00:00',
    paused_until: '2026-10-15',
  },
  {
    // A bucket the app has no case for. items.time_bucket is free text, and
    // the agent API can write it.
    ...rowBase(9),
    type: 'task',
    title: 'Lunch walk',
    status: 'pending',
    start_date: '2026-10-02',
    time_bucket: 'noon',
    is_scheduled: true,
    order: 6,
  },
  {
    // Drawn inside its project's block, at the block's time, its own slot
    // stashed as moveTasksToProjectBlock stashes it (a parked task always has
    // one), to come back to when it leaves the block.
    ...rowBase(10),
    type: 'task',
    title: 'Inbox zero',
    status: 'pending',
    project: 'Admin',
    project_id: PROJECT_ADMIN,
    start_date: '2026-10-02',
    time_bucket: 'morning',
    in_project_block: true,
    previous_start_time: '16:00',
    previous_start_date: '2026-10-01',
    is_scheduled: true,
    order: 7,
  },
  {
    // A routine member, done today, cued after something rather than at a time.
    ...rowBase(11),
    type: 'habit',
    title: 'Meditate',
    status: 'done',
    notes: 'Ten minutes, eyes closed.',
    reminder_time: '06:30',
    reminder_anchor: 'I pour my coffee',
    project: null,
    group: null,
    streak: 12,
    completed_dates: ['2026-10-01', '2026-10-02'],
    daily_counts: {},
    repeat_frequency: 'weekdays',
    time_bucket: 'morning',
    start_time: '06:30',
    duration: 10,
  },
  {
    // A goal's reached milestone: a one-off done on a past day, so on no
    // column of the fixture's day.
    ...rowBase(12),
    type: 'task',
    title: 'Book a tutor',
    status: 'completed',
    start_date: '2026-09-15',
    repeat_frequency: null,
    time_bucket: 'morning',
    is_scheduled: true,
    order: 8,
  },
  {
    // A goal's check-in: a review every Sunday, done last week. Sundays only,
    // so not on the fixture's Friday.
    ...rowBase(13),
    type: 'task',
    title: 'Spanish check-in',
    status: 'pending',
    start_date: '2026-09-06',
    repeat_frequency: 'custom',
    repeat_days: [0],
    repeat_month_day: null,
    completed_dates: ['2026-09-27'],
    time_bucket: 'evening',
    start_time: null,
    is_scheduled: true,
    order: 9,
  },
];

const PROJECT_ROWS = [
  {
    // A recurring block: weekday mornings, 9-10.
    id: PROJECT_ADMIN,
    user_id: USER,
    name: 'Admin',
    emoji: '📋',
    color: 'blue',
    repeat_frequency: 'weekdays',
    repeat_days: null,
    repeat_month_day: null,
    time_bucket: 'morning',
    start_time: '09:00',
    duration: 60,
    notes: 'Bills, forms and calls.',
  },
  {
    // A monthly block with no month day: the two rules answer differently.
    id: PROJECT_HEALTH,
    user_id: USER,
    name: 'Health',
    emoji: '🌿',
    color: null,
    repeat_frequency: 'monthly',
    repeat_days: null,
    repeat_month_day: null,
    time_bucket: 'evening',
    start_time: '19:00',
    duration: null,
    notes: null,
  },
];

const ROUTINE_ROWS = [
  {
    id: ROUTINE_MORNING,
    user_id: USER,
    name: 'Morning routine',
    // A picked glyph and the lime, which the phone draws at full strength.
    icon: 'icon:Sunrise',
    color: 'var(--accent-8)',
    paused_at: null,
    paused_until: null,
    sort_order: 0,
    usual_time: '06:30',
    notes: 'Before the phone.',
  },
  {
    id: ROUTINE_EVENING,
    user_id: USER,
    name: 'Wind-down',
    icon: null,
    color: null,
    paused_at: '2026-09-20T21:00:00+00:00',
    paused_until: null,
    sort_order: 1,
    usual_time: null,
    notes: null,
  },
];

// In the fetch order both loaders guarantee (sort_order nulls last, item_id).
const ROUTINE_ITEM_ROWS = [
  { routine_id: ROUTINE_MORNING, item_id: id(11), sort_order: 0 },
  { routine_id: ROUTINE_MORNING, item_id: id(1), sort_order: 1 },
  { routine_id: ROUTINE_EVENING, item_id: id(2), sort_order: 0 },
];

const SEASON_ROWS = [
  {
    // An active season holding the morning routine and the plants.
    id: SEASON_AUTUMN,
    user_id: USER,
    name: 'Autumn',
    icon: 'icon:Leaf',
    color: 'var(--accent-6)',
    state: 'active',
    starts_on: '2026-09-01',
    ends_on: '2026-11-30',
    sort_order: 0,
    updated_at: '2026-09-01T08:00:00.5+00:00',
    notes: 'Until the clocks change.',
  },
];
const SEASON_ITEM_ROWS = [{ season_id: SEASON_AUTUMN, item_id: id(3) }];
const SEASON_ROUTINE_ROWS = [{ season_id: SEASON_AUTUMN, routine_id: ROUTINE_MORNING }];

const GOAL_ROWS = [
  {
    // Live work: a why, a window, a picked glyph and no colour (the name hash).
    id: GOAL_SPANISH,
    user_id: USER,
    name: 'Speak Spanish by spring',
    why: 'For the trip to Madrid in April.',
    icon: 'icon:Globe',
    color: null,
    state: 'active',
    starts_on: '2026-08-01',
    target_on: '2027-04-01',
    achieved_at: null,
    sort_order: 0,
    created_at: '2026-08-01T08:00:00.000000+00:00',
    updated_at: '2026-09-15T08:00:00.000000+00:00',
    deleted_at: null,
  },
  {
    // The record: achieved, stamped, with no members and no window.
    id: GOAL_COOK,
    user_id: USER,
    name: 'Cook five dishes',
    why: null,
    icon: null,
    color: 'var(--accent-5)',
    state: 'achieved',
    starts_on: null,
    target_on: null,
    achieved_at: '2026-09-20T18:00:00.123456+00:00',
    sort_order: 1,
    created_at: '2026-06-01T08:00:00.000000+00:00',
    updated_at: '2026-09-20T18:00:00.123456+00:00',
    deleted_at: null,
  },
];

// In the fetch order both loaders guarantee (sort_order nulls last, item_id):
// the two milestones in timeline order, the reached one first and the
// undated book after it, then the member and the check-in.
const GOAL_ITEM_ROWS = [
  { goal_id: GOAL_SPANISH, item_id: id(12), role: 'milestone', sort_order: 0 },
  { goal_id: GOAL_SPANISH, item_id: id(5), role: 'milestone', sort_order: 1 },
  { goal_id: GOAL_SPANISH, item_id: id(8), role: 'member', sort_order: null },
  { goal_id: GOAL_SPANISH, item_id: id(13), role: 'checkin', sort_order: null },
];

/**
 * The custom type 'book', labelled as its owner named it, which is not the
 * capitalised slug the phone falls back to. The row carries more than the
 * payload sends (icon, colour, config), so the test proves the route names it.
 */
const ITEM_TYPE_ROWS = [
  {
    id: '55555555-5555-4555-8555-000000000001',
    user_id: USER,
    name: 'book',
    label: 'Book to read',
    label_plural: 'Books to read',
    icon: 'icon:BookOpen',
    color: 'var(--accent-3)',
    config: {},
    created_at: '2026-09-01T08:00:00.000000+00:00',
    updated_at: '2026-09-01T08:00:00.000000+00:00',
  },
];

const BUNDLE = {
  v: 1,
  uid: USER,
  items: ITEM_ROWS,
  projects: PROJECT_ROWS,
  item_types: ITEM_TYPE_ROWS,
  routines: ROUTINE_ROWS,
  routine_items: ROUTINE_ITEM_ROWS,
  seasons: SEASON_ROWS,
  season_items: SEASON_ITEM_ROWS,
  season_routines: SEASON_ROUTINE_ROWS,
  goals: GOAL_ROWS,
  goal_items: GOAL_ITEM_ROWS,
};

/**
 * The settings row as a careless `select('*')` would return it — the agent key
 * included — so the test proves the route names its columns rather than
 * trusting the mock to have left the key out.
 */
const SETTINGS_ROW = {
  timezone: 'America/Los_Angeles',
  show_completed_tasks: true,
  week_start_day: 'monday',
  time_format: '24h',
  app_icon: 'lime',
  habit_reminders_enabled: true,
  // The last call on, at an hour no default gives.
  habit_last_call_enabled: true,
  habit_last_call_time: '20:45',
  // The leftovers off, which no default gives (a new account's are on).
  morning_check_enabled: false,
  // The tour done on the web, and two nudges dismissed (one of them the
  // phone's), beside a stray non-string the reader drops.
  onboarding_completed: true,
  dismissed_nudges: ['streaks-on', 'phone.hint.tick', 7],
  // The retired review's columns stay in the table; the route never reads them.
  eod_review_enabled: true,
  eod_review_time: '21:30',
  last_eod_review_date: '2026-10-01',
  openclaw_api_key: `dsul_${'ab'.repeat(32)}`,
  openclaw_webhook_url: 'https://hooks.example.com',
};

/**
 * Answers each table from `tables`, and anything else as an error. The quiet
 * defaults are user_extensions, items (the snooze read) and away_periods,
 * which every load reads: no rows, the manifest's defaults, no snoozes and no
 * trips. A test that wants one of those reads to fail names it.
 */
/** The created_at read (calm Today) asks `items` for two columns; it answers as `items#created`. */
const isCreatedRead = (q: Query) =>
  q.table === 'items' && q.calls.some(([method, args]) => method === 'select' && args[0] === 'id, created_at');

/**
 * The created_at read's answer: every repeating row's id and stamp, as
 * Postgres writes a timestamptz.
 */
const CREATED: Result = {
  data: ITEM_ROWS.filter((row) => (row as { repeat_frequency?: string | null }).repeat_frequency).map((row) => ({
    id: row.id,
    created_at: row.created_at,
  })),
  error: null,
};

function respondWith(tables: Record<string, Result>) {
  respond = (q) => {
    if (isCreatedRead(q)) return tables['items#created'] ?? CREATED;
    return (
      tables[q.table] ??
      (q.table === 'user_extensions' || q.table === 'items' || q.table === 'away_periods'
        ? { data: [], error: null }
        : { data: null, error: { code: 'XX000', message: `unexpected ${q.table}` } })
    );
  };
}

/**
 * The items read for snoozes: a habit snoozed this afternoon, as Postgres
 * stamps a timestamptz, and a row with no day, which the plan couldn't gate
 * and the route leaves out.
 */
const SNOOZE_ROWS = [
  { id: id(1), reminder_snooze_until: '2026-10-02T15:19:05.123456+00:00', reminder_snooze_date: '2026-10-02' },
  { id: id(3), reminder_snooze_until: '2026-10-02T15:30:00+00:00', reminder_snooze_date: null },
];
const SNOOZES: Result = { data: SNOOZE_ROWS, error: null };

/**
 * The trips (away_periods, migration 071), newest first as the query orders
 * them: an open-ended one from December, its jsonb columns null, as a row
 * written before the columns had defaults would read, and a week away later
 * this month with a keep list and an easing wave. Neither has begun on the
 * fixture's day, so Today's answers in PlannerPayloadTests stand.
 */
const AWAY_ROWS = [
  {
    id: '55555555-5555-4555-8555-000000000002',
    starts_on: '2026-12-20',
    ends_on: null,
    keep: null,
    returns: null,
    from_trip: null,
    settled_at: null,
  },
  {
    id: '55555555-5555-4555-8555-000000000001',
    starts_on: '2026-10-10',
    ends_on: '2026-10-17',
    keep: { itemIds: [id(1)], routineIds: [ROUTINE_MORNING], projectIds: [PROJECT_HEALTH] },
    returns: { [id(2)]: '2026-10-19' },
    from_trip: {},
    settled_at: null,
  },
];
const AWAY: Result = { data: AWAY_ROWS, error: null };

/** The user turned Streaks off on the web (Settings → Extensions). */
const STREAKS_OFF: Result = { data: [{ slug: 'streaks', enabled: false }], error: null };

/** The fixture's switches: Streaks off and Goals on, both away from their defaults; Organize unset, so on. */
const EXTENSIONS: Result = {
  data: [
    { slug: 'streaks', enabled: false },
    { slug: 'goals', enabled: true },
  ],
  error: null,
};

const serialize = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

/** Every key at every depth, so a leak is found wherever it nests. */
function allKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => allKeys(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      allKeys(v, out);
    }
  }
  return out;
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterAll(() => {
  vi.useRealTimers();
});

/** A signed-in user whose load_planner answers BUNDLE. */
function setUp() {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ref.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  queries = [];
  rpc = vi.fn(async () => ({ data: BUNDLE, error: null }));
  h.readPhoneChat.mockResolvedValue({ chat: true, target: 'model' });
  respondWith({
    user_settings: { data: SETTINGS_ROW, error: null },
    user_extensions: EXTENSIONS,
    items: SNOOZES,
    away_periods: AWAY,
  });
  h.createClient.mockImplementation(() => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER } }, error: null })) },
    from,
    rpc,
  }));
}

beforeEach(setUp);

describe('the payload fixture shared with DsulCore', () => {
  let generated: Record<string, unknown>;

  // beforeAll runs ahead of the file's beforeEach, so it sets up for itself.
  beforeAll(async () => {
    setUp();
    const res = await get();
    expect(res.status).toBe(200);
    generated = (await res.json()) as Record<string, unknown>;
    if (process.env.UPDATE_FIXTURES) {
      mkdirSync(path.dirname(FIXTURE), { recursive: true });
      writeFileSync(FIXTURE, serialize(generated));
    }
  });

  it('the committed file exists', () => {
    expect(existsSync(FIXTURE), `missing ${FIXTURE}; run with UPDATE_FIXTURES=1`).toBe(true);
  });

  it('the committed payload is what the route answers today', () => {
    // On drift: if the change is intended, regenerate with UPDATE_FIXTURES=1
    // and make the same change in ios/DsulCore (Item.swift's decoder).
    expect(JSON.parse(readFileSync(FIXTURE, 'utf8'))).toEqual(generated);
  });

  it('has the documented top-level shape', () => {
    expect(Object.keys(generated).sort()).toEqual(
      [
        'ai',
        'awayPeriods',
        'containerWrites',
        'fetchedAt',
        'goals',
        'itemTypes',
        'items',
        'projects',
        'routines',
        'seasons',
        'settings',
        'settingsWrites',
        'snoozes',
        'trashWrites',
        'userId',
        'v',
        'writes',
      ].sort(),
    );
    expect(generated.v).toBe(1);
    expect(generated.userId).toBe(USER);
    expect(generated.fetchedAt).toBe(NOW);
    expect(generated.settings).toEqual({
      timezone: 'America/Los_Angeles',
      showCompletedTasks: true,
      weekStartDay: 'monday',
      timeFormat: '24h',
      appIcon: 'lime',
      streaksEnabled: false,
      organizeEnabled: true,
      goalsEnabled: true,
      remindersEnabled: true,
      lastCallEnabled: true,
      lastCallTime: '20:45',
      leftoversOnToday: false,
      onboardingCompleted: true,
      dismissedNudges: ['streaks-on', 'phone.hint.tick'],
      reminderGraceMinutes: 30,
    });
    // Each live snooze as plan.ts's PlanSnooze, the instant as Postgres wrote it;
    // the row with no day is left out.
    expect(generated.snoozes).toEqual([{ itemId: id(1), until: '2026-10-02T15:19:05.123456+00:00', date: '2026-10-02' }]);
    // The intents the item route takes. Additive: an older server sends no
    // list, which the phone reads as ['complete', 'schedule'].
    expect(generated.writes).toEqual([
      'complete',
      'schedule',
      'skip',
      'move',
      'pause',
      'title',
      'notes',
      'delete',
      'addSubtask',
      'resetStreak',
      'priority',
      'timesPerDay',
      'reminder',
      'time',
      'repeat',
      'project',
      'collect',
      'goal',
      'snooze',
      'unschedule',
      'letGo',
    ]);
    // What the Trash routes take (lib/app-containers.ts). Additive too: an
    // older server sends no list, and the phone then offers no Trash.
    expect(generated.trashWrites).toEqual(['list', 'restore']);
    // The Settings page's switches (POST /api/app/settings). An older server
    // sends no list, and the phone draws each as a plain value.
    expect(generated.settingsWrites).toEqual([
      'remindersEnabled',
      'lastCallEnabled',
      'lastCallTime',
      'leftoversOnToday',
      'onboardingCompleted',
      'dismissNudges',
    ]);
    // Whether chat is available, and nothing else of the AI.
    expect(generated.ai).toEqual({ chat: true, target: 'model' });
    // The field intents the container route takes, per kind (O8a: a routine's
    // pause and a season's state; O8b the other fields; O9 rename, icon and
    // colour), then its delete (O10) and, last, `create` for a kind the create
    // route takes (O11, the + menu's rows). A kind with none would list none;
    // an older server sends no key, and the phone then hides every container
    // editor. Each editor shows only while its own action is listed.
    expect(generated.containerWrites).toEqual({
      routine: ['pause', 'usualTime', 'notes', 'rename', 'icon', 'color', 'moveMember', 'addHabit', 'delete', 'create'],
      season: ['state', 'dates', 'notes', 'rename', 'icon', 'color', 'holdRoutine', 'delete', 'create'],
      goal: ['state', 'window', 'why', 'rename', 'icon', 'color', 'delete', 'create'],
      project: ['notes', 'rename', 'icon', 'color', 'delete', 'create'],
    });
    // The custom type's names, and nothing else of its row.
    expect(generated.itemTypes).toEqual([{ name: 'book', label: 'Book to read', labelPlural: 'Books to read' }]);
    // The trips, as lib/away.ts's AwayPeriod (awayPeriodFromRow): an
    // open-ended one has no endsOn, and null jsonb reads as empty.
    expect(generated.awayPeriods).toEqual([
      {
        id: AWAY_ROWS[0].id,
        startsOn: '2026-12-20',
        keep: { itemIds: [], routineIds: [], projectIds: [] },
        returns: {},
        fromTrip: {},
      },
      {
        id: AWAY_ROWS[1].id,
        startsOn: '2026-10-10',
        endsOn: '2026-10-17',
        keep: { itemIds: [id(1)], routineIds: [ROUTINE_MORNING], projectIds: [PROJECT_HEALTH] },
        returns: { [id(2)]: '2026-10-19' },
        fromTrip: {},
      },
    ]);
  });

  it('carries every case the Swift decoder has to meet', () => {
    const items = generated.items as Record<string, unknown>[];
    const byTitle = (title: string) => items.find((i) => i.title === title)!;
    expect(items).toHaveLength(ITEM_ROWS.length);

    // camelCase Item, as itemFromRow maps it.
    expect(byTitle('Drink water')).toMatchObject({
      type: 'habit',
      timesPerDay: 8,
      dailyCounts: { '2026-10-01': 8, '2026-10-02': 3 },
      currentDayCount: 3,
      streak: 4,
    });
    expect(byTitle('Stretch')).toMatchObject({ type: 'habit', repeatFrequency: 'daily', project: 'Fitness' });
    expect(byTitle('Water the plants')).toMatchObject({
      type: 'task',
      repeatFrequency: 'custom',
      repeatDays: [1, 4],
      skippedDates: ['2026-10-01'],
    });
    expect(byTitle('Call the bank')).toMatchObject({
      type: 'task',
      status: 'pending',
      startTime: '14:30',
      priority: 'high',
      notes: 'Ask about the wire fee.\nHave the card ready.',
      reminderTime: '14:15',
    });
    expect(byTitle('Call the bank')).not.toHaveProperty('repeatFrequency');
    expect(byTitle('Call the bank')).not.toHaveProperty('reminderAnchor');
    expect(byTitle('Water the plants')).toMatchObject({ priority: 'low' });
    expect(byTitle('Buy stamps')).not.toHaveProperty('priority');
    expect(byTitle('Buy stamps')).not.toHaveProperty('notes');
    expect(byTitle('Meditate')).toMatchObject({
      notes: 'Ten minutes, eyes closed.',
      reminderTime: '06:30',
      reminderAnchor: 'I pour my coffee',
    });
    // The custom-type envelope: the slug travels as customType.
    expect(byTitle('Read Dune')).toMatchObject({ type: 'custom', customType: 'book', isScheduled: false });
    expect(byTitle('Find the account number')).toMatchObject({ parentItemId: id(4) });
    expect(byTitle('Learn Spanish')).toMatchObject({
      pausedAt: '2026-09-30T14:03:22.123456+00:00',
      pausedUntil: '2026-10-15',
    });
    expect(byTitle('Lunch walk')).toMatchObject({ timeBucket: 'noon' });
    expect(byTitle('Inbox zero')).toMatchObject({ inProjectBlock: true, project: 'Admin' });

    expect(generated.projects).toContainEqual(
      expect.objectContaining({ name: 'Admin', repeatFrequency: 'weekdays', startTime: '09:00', duration: 60 }),
    );
    expect(generated.routines).toContainEqual(
      expect.objectContaining({ name: 'Morning routine', itemIds: [id(11), id(1)] }),
    );
    expect(generated.seasons).toEqual([
      expect.objectContaining({ name: 'Autumn', itemIds: [id(3)], routineIds: [ROUTINE_MORNING] }),
    ]);
  });

  it('carries what Organize lists: the containers whole, and the goals', () => {
    // Every field a routine row has, the absent ones left out rather than null.
    expect(generated.routines).toEqual([
      {
        id: ROUTINE_MORNING,
        name: 'Morning routine',
        icon: 'icon:Sunrise',
        color: 'var(--accent-8)',
        sortOrder: 0,
        usualTime: '06:30',
        notes: 'Before the phone.',
        itemIds: [id(11), id(1)],
      },
      {
        id: ROUTINE_EVENING,
        name: 'Wind-down',
        pausedAt: '2026-09-20T21:00:00+00:00',
        sortOrder: 1,
        itemIds: [id(2)],
      },
    ]);
    expect(generated.seasons).toEqual([
      {
        id: SEASON_AUTUMN,
        name: 'Autumn',
        icon: 'icon:Leaf',
        color: 'var(--accent-6)',
        state: 'active',
        startsOn: '2026-09-01',
        endsOn: '2026-11-30',
        sortOrder: 0,
        itemIds: [id(3)],
        routineIds: [ROUTINE_MORNING],
        updatedAt: '2026-09-01T08:00:00.5+00:00',
        notes: 'Until the clocks change.',
      },
    ]);
    expect(generated.projects).toContainEqual(expect.objectContaining({ name: 'Admin', notes: 'Bills, forms and calls.' }));
    expect(generated.projects).toContainEqual(expect.not.objectContaining({ notes: expect.anything() }));
    // The goals, as assembleGoals maps them: the role arrays in fetch order,
    // and the achieved goal with three empty arrays rather than none.
    expect(generated.goals).toEqual([
      {
        id: GOAL_SPANISH,
        name: 'Speak Spanish by spring',
        why: 'For the trip to Madrid in April.',
        icon: 'icon:Globe',
        state: 'active',
        startsOn: '2026-08-01',
        targetOn: '2027-04-01',
        sortOrder: 0,
        memberIds: [id(8)],
        milestoneIds: [id(12), id(5)],
        checkinIds: [id(13)],
      },
      {
        id: GOAL_COOK,
        name: 'Cook five dishes',
        color: 'var(--accent-5)',
        state: 'achieved',
        achievedAt: '2026-09-20T18:00:00.123456+00:00',
        sortOrder: 1,
        memberIds: [],
        milestoneIds: [],
        checkinIds: [],
      },
    ]);
    // Every goal member is an item the payload holds.
    const itemIds = new Set((generated.items as { id: string }[]).map((i) => i.id));
    for (const goal of generated.goals as { memberIds: string[]; milestoneIds: string[]; checkinIds: string[] }[]) {
      for (const member of [...goal.memberIds, ...goal.milestoneIds, ...goal.checkinIds]) {
        expect(itemIds.has(member), member).toBe(true);
      }
    }
  });

  it('leaks no openclaw_* key, at any depth', () => {
    expect(allKeys(generated).filter((k) => k.toLowerCase().startsWith('openclaw'))).toEqual([]);
    expect(JSON.stringify(generated)).not.toContain(SETTINGS_ROW.openclaw_api_key);
  });
});

describe('createdAt (calm Today: the routine strip counts a habit from the day it was made)', () => {
  it('rides on each repeating item, and never on a one-off', async () => {
    const body = (await (await get()).json()) as { items: { id: string; createdAt?: string; repeatFrequency?: string }[] };
    const made = body.items.filter((item) => item.createdAt);
    expect(made.length).toBeGreaterThan(0);
    expect(made.every((item) => item.repeatFrequency)).toBe(true);
    expect(body.items.find((item) => item.id === id(1))?.createdAt).toBe('2026-09-01T08:00:00.000000+00:00');
  });

  it('is left off, and the planner still loads, when the read fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    respondWith({
      user_settings: { data: SETTINGS_ROW, error: null },
      items: SNOOZES,
      'items#created': { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } },
    });
    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { createdAt?: string }[]; snoozes: unknown[] | null };
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.some((item) => 'createdAt' in item)).toBe(false);
    expect(body.snoozes).not.toBeNull();
    error.mockRestore();
  });
});

describe('GET /api/app/planner', () => {
  it('reads one RPC as the user, and the settings by named columns', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(rpc).toHaveBeenCalledExactlyOnceWith('load_planner');

    const settings = queries.filter((q) => q.table === 'user_settings');
    expect(settings).toHaveLength(1);
    expect(settings[0].calls).toContainEqual([
      'select',
      [
        'timezone, show_completed_tasks, week_start_day, time_format, morning_check_enabled, onboarding_completed, ' +
          'app_icon, habit_reminders_enabled, habit_last_call_enabled, habit_last_call_time, dismissed_nudges',
      ],
    ]);
    expect(settings[0].calls).toContainEqual(['eq', ['user_id', USER]]);
    // The three switches (Streaks, Organize, Goals) from ONE read, by its two
    // columns, as the user.
    const extensions = queries.filter((q) => q.table === 'user_extensions');
    expect(extensions).toHaveLength(1);
    expect(extensions[0].calls).toEqual([
      ['select', ['slug, enabled']],
      ['eq', ['user_id', USER]],
    ]);
    // The snoozes, by the columns that say them, live rows only, as the user.
    const snoozes = queries.filter((q) => q.table === 'items' && !isCreatedRead(q));
    expect(snoozes.map((q) => q.calls)).toEqual([
      [
        ['select', ['id, reminder_snooze_until, reminder_snooze_date']],
        ['eq', ['user_id', USER]],
        ['is', ['deleted_at', null]],
        ['not', ['reminder_snooze_until', 'is', null]],
      ],
    ]);
    // When each repeating item was made (calm Today), live rows only, as the user.
    expect(queries.filter(isCreatedRead).map((q) => q.calls)).toEqual([
      [
        ['select', ['id, created_at']],
        ['eq', ['user_id', USER]],
        ['is', ['deleted_at', null]],
        ['not', ['repeat_frequency', 'is', null]],
      ],
    ]);
    // Nothing else is read: no per-table burst on top of the RPC.
    expect(queries.map((q) => q.table)).toEqual(['user_settings', 'user_extensions', 'items', 'away_periods', 'items']);
  });

  it('falls back to the web’s defaults when there is no settings row', async () => {
    respondWith({ user_settings: { data: null, error: null } });
    const body = await (await get()).json();
    expect(body.settings).toEqual({
      timezone: null,
      showCompletedTasks: true,
      weekStartDay: 'sunday',
      timeFormat: '12h',
      appIcon: null,
      // No extension rows either: the manifest's defaults.
      streaksEnabled: false,
      organizeEnabled: true,
      goalsEnabled: false,
      // The column's default, and what the reminder scan reads a missing row as.
      remindersEnabled: false,
      lastCallEnabled: false,
      lastCallTime: null,
      // No row is settings-service's first-run seed: the leftovers on.
      leftoversOnToday: true,
      // A new account: the tour not yet seen, nothing dismissed.
      onboardingCompleted: false,
      dismissedNudges: [],
      reminderGraceMinutes: 30,
    });
  });

  it('answers a week start or time format the app has no case for as the default', async () => {
    respondWith({ user_settings: { data: { ...SETTINGS_ROW, week_start_day: 'friday', time_format: '12' }, error: null } });
    const settings = (await (await get()).json()).settings;
    expect(settings.weekStartDay).toBe('sunday');
    expect(settings.timeFormat).toBe('12h');
    respondWith({ user_settings: { data: { ...SETTINGS_ROW, week_start_day: 'saturday', time_format: null }, error: null } });
    const again = (await (await get()).json()).settings;
    expect(again.weekStartDay).toBe('saturday');
    expect(again.timeFormat).toBe('12h');
  });

  it('reads the settings again without app_icon on a database without migration 056', async () => {
    respond = (q) => {
      if (q.table === 'user_extensions' || q.table === 'away_periods') return { data: [], error: null };
      if (q.table !== 'user_settings') return { data: null, error: { code: 'XX000', message: `unexpected ${q.table}` } };
      const columns = String(q.calls.find(([m]) => m === 'select')?.[1][0]);
      return columns.includes('app_icon')
        ? { data: null, error: { code: '42703', message: 'column user_settings.app_icon does not exist' } }
        : {
            data: {
              timezone: 'Europe/Paris',
              show_completed_tasks: false,
              week_start_day: 'monday',
              time_format: '24h',
              morning_check_enabled: true,
            },
            error: null,
          };
    };
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).settings).toEqual({
      timezone: 'Europe/Paris',
      showCompletedTasks: false,
      weekStartDay: 'monday',
      timeFormat: '24h',
      appIcon: null,
      streaksEnabled: false,
      organizeEnabled: true,
      goalsEnabled: false,
      // Unread, so unknown: the phone says nothing rather than "off".
      remindersEnabled: null,
      lastCallEnabled: null,
      lastCallTime: null,
      // morning_check_enabled is older than 032, so it is read on the retry.
      leftoversOnToday: true,
      // onboarding_completed is 001, read on the retry (not in this row: not done);
      // dismissed_nudges went with the newer columns, so unknown, never "none".
      onboardingCompleted: false,
      dismissedNudges: null,
      reminderGraceMinutes: 30,
    });
    const selects = queries.filter((q) => q.table === 'user_settings').map((q) => q.calls.find(([m]) => m === 'select')?.[1][0]);
    const stable = 'timezone, show_completed_tasks, week_start_day, time_format, morning_check_enabled, onboarding_completed';
    expect(selects).toEqual([
      `${stable}, app_icon, habit_reminders_enabled, habit_last_call_enabled, habit_last_call_time, dismissed_nudges`,
      stable,
    ]);
  });

  it('answers app_icon as the web reads it: null stays unchosen, an unknown slug is Aurora', async () => {
    respondWith({ user_settings: { data: { ...SETTINGS_ROW, app_icon: null }, error: null } });
    expect((await (await get()).json()).settings.appIcon).toBeNull();
    respondWith({ user_settings: { data: { ...SETTINGS_ROW, app_icon: 'sunset' }, error: null } });
    expect((await (await get()).json()).settings.appIcon).toBe('aurora');
    respondWith({ user_settings: { data: { ...SETTINGS_ROW, app_icon: 'aurora' }, error: null } });
    expect((await (await get()).json()).settings.appIcon).toBe('aurora');
  });

  describe('streaksEnabled', () => {
    const settings = { data: SETTINGS_ROW, error: null };
    const streaksEnabled = async () => {
      const res = await get();
      expect(res.status).toBe(200);
      return (await res.json()).settings.streaksEnabled;
    };

    it('is off with no extension rows, the manifest’s default', async () => {
      respondWith({ user_settings: settings, user_extensions: { data: [], error: null } });
      expect(await streaksEnabled()).toBe(false);
    });

    it('is off for a streaks row turned off, and on for one turned on', async () => {
      respondWith({ user_settings: settings, user_extensions: STREAKS_OFF });
      expect(await streaksEnabled()).toBe(false);
      respondWith({
        user_settings: settings,
        user_extensions: {
          data: [
            { slug: 'streaks', enabled: true },
            { slug: 'goals', enabled: false },
          ],
          error: null,
        },
      });
      expect(await streaksEnabled()).toBe(true);
    });

    it('is off, the default, without the user_extensions table (migration 026)', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      respondWith({
        user_settings: settings,
        user_extensions: { data: null, error: { code: '42P01', message: 'relation "user_extensions" does not exist' } },
      });
      expect(await streaksEnabled()).toBe(false);
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('is off, the default, when the read fails, and the payload still answers', async () => {
      // A missing flame costs less than a planner that won't load.
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      respondWith({
        user_settings: settings,
        user_extensions: { data: null, error: { code: 'XX000', message: 'internal error' } },
      });
      const res = await get();
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.settings.streaksEnabled).toBe(false);
      expect(body.items).toHaveLength(ITEM_ROWS.length);
      expect(error).toHaveBeenCalled();
      error.mockRestore();
    });
  });

  describe('organizeEnabled and goalsEnabled', () => {
    const settings = { data: SETTINGS_ROW, error: null };
    const flags = async () => {
      const res = await get();
      expect(res.status).toBe(200);
      const body = await res.json();
      const { streaksEnabled, organizeEnabled, goalsEnabled } = body.settings;
      return { streaksEnabled, organizeEnabled, goalsEnabled };
    };

    it('are the manifest’s defaults with no extension rows: Organize on, Goals off', async () => {
      respondWith({ user_settings: settings, user_extensions: { data: [], error: null } });
      expect(await flags()).toEqual({ streaksEnabled: false, organizeEnabled: true, goalsEnabled: false });
    });

    it('follow the user’s rows, each switch on its own', async () => {
      respondWith({
        user_settings: settings,
        user_extensions: { data: [{ slug: 'organize', enabled: false }], error: null },
      });
      expect(await flags()).toEqual({ streaksEnabled: false, organizeEnabled: false, goalsEnabled: false });
      respondWith({
        user_settings: settings,
        user_extensions: {
          data: [
            { slug: 'goals', enabled: true },
            { slug: 'organize', enabled: true },
            { slug: 'streaks', enabled: true },
          ],
          error: null,
        },
      });
      expect(await flags()).toEqual({ streaksEnabled: true, organizeEnabled: true, goalsEnabled: true });
      respondWith({
        user_settings: settings,
        user_extensions: {
          data: [
            { slug: 'goals', enabled: true },
            { slug: 'organize', enabled: false },
          ],
          error: null,
        },
      });
      expect(await flags()).toEqual({ streaksEnabled: false, organizeEnabled: false, goalsEnabled: true });
    });

    it('are the defaults without the user_extensions table (migration 026)', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      respondWith({
        user_settings: settings,
        user_extensions: { data: null, error: { code: '42P01', message: 'relation "user_extensions" does not exist' } },
      });
      expect(await flags()).toEqual({ streaksEnabled: false, organizeEnabled: true, goalsEnabled: false });
      warn.mockRestore();
    });

    it('fall back each to its own default when the read fails, and the payload still answers', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      respondWith({
        user_settings: settings,
        user_extensions: { data: null, error: { code: 'XX000', message: 'internal error' } },
      });
      expect(await flags()).toEqual({ streaksEnabled: false, organizeEnabled: true, goalsEnabled: false });
      expect(error).toHaveBeenCalledWith('[app/planner] extensions read failed:', expect.objectContaining({ code: 'XX000' }));
      error.mockRestore();
    });

    it('gate nothing in the payload: goals arrive with Goals off, containers with Organize off', async () => {
      respondWith({
        user_settings: settings,
        user_extensions: {
          data: [
            { slug: 'goals', enabled: false },
            { slug: 'organize', enabled: false },
          ],
          error: null,
        },
      });
      const body = await (await get()).json();
      expect(body.goals).toHaveLength(GOAL_ROWS.length);
      expect(body.routines).toHaveLength(ROUTINE_ROWS.length);
      expect(body.seasons).toHaveLength(SEASON_ROWS.length);
      expect(body.projects).toHaveLength(PROJECT_ROWS.length);
    });
  });

  describe('remindersEnabled', () => {
    const remindersEnabled = async () => {
      const res = await get();
      expect(res.status).toBe(200);
      return (await res.json()).settings;
    };

    it('is false for the switch off, and for a null column, as the reminder scan counts only true', async () => {
      for (const value of [false, null]) {
        respondWith({ user_settings: { data: { ...SETTINGS_ROW, habit_reminders_enabled: value }, error: null } });
        expect((await remindersEnabled()).remindersEnabled, String(value)).toBe(false);
      }
    });

    it('is null on a database without migration 032, from the one retry, with appIcon unread too', async () => {
      respond = (q) => {
        if (q.table === 'user_extensions' || q.table === 'away_periods') return { data: [], error: null };
        if (q.table !== 'user_settings') return { data: null, error: { code: 'XX000', message: `unexpected ${q.table}` } };
        const columns = String(q.calls.find(([m]) => m === 'select')?.[1][0]);
        return columns.includes('habit_reminders_enabled')
          ? { data: null, error: { code: '42703', message: 'column user_settings.habit_reminders_enabled does not exist' } }
          : { data: { timezone: 'Europe/Paris', show_completed_tasks: true, week_start_day: 'sunday', time_format: '12h' }, error: null };
      };
      const settings = await remindersEnabled();
      expect(settings.remindersEnabled).toBeNull();
      expect(settings.appIcon).toBeNull();
      expect(queries.filter((q) => q.table === 'user_settings')).toHaveLength(2);
    });
  });

  describe('awayPeriods', () => {
    it('reads the trips as the user, newest first', async () => {
      await get();
      const trips = queries.filter((q) => q.table === 'away_periods');
      expect(trips.map((q) => q.calls)).toEqual([
        [
          ['select', ['id, starts_on, ends_on, keep, returns, from_trip, settled_at']],
          ['eq', ['user_id', USER]],
          ['order', ['starts_on', { ascending: false }]],
        ],
      ]);
    });

    it('is an empty list when there are none', async () => {
      respondWith({ user_settings: { data: SETTINGS_ROW, error: null }, away_periods: { data: [], error: null } });
      expect((await (await get()).json()).awayPeriods).toEqual([]);
    });

    it('is an empty list on a database without migration 071, and the planner still loads', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      respondWith({
        user_settings: { data: SETTINGS_ROW, error: null },
        away_periods: { data: null, error: { code: '42P01', message: 'relation "away_periods" does not exist' } },
      });
      const res = await get();
      warn.mockRestore();
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.awayPeriods).toEqual([]);
      expect(body.items).toHaveLength(ITEM_ROWS.length);
    });

    it('fails the load on any other failed read: a trip that vanished would wake every habit it held', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      respondWith({
        user_settings: { data: SETTINGS_ROW, error: null },
        away_periods: { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } },
      });
      const res = await get();
      error.mockRestore();
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'failed' });
    });
  });

  describe('snoozes', () => {
    it('is an empty list when nothing is snoozed', async () => {
      respondWith({ user_settings: { data: SETTINGS_ROW, error: null }, items: { data: [], error: null } });
      expect((await (await get()).json()).snoozes).toEqual([]);
    });

    it('is null on a database without migration 032, quietly, and the planner still loads', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      respondWith({
        user_settings: { data: SETTINGS_ROW, error: null },
        items: { data: null, error: { code: '42703', message: 'column items.reminder_snooze_until does not exist' } },
      });
      const res = await get();
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.snoozes).toBeNull();
      expect(body.items).toHaveLength(ITEM_ROWS.length);
      expect(error).not.toHaveBeenCalled();
      error.mockRestore();
    });

    it('is null, logged, on any other failed read, and the planner still loads', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      respondWith({
        user_settings: { data: SETTINGS_ROW, error: null },
        items: { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } },
      });
      const res = await get();
      expect(res.status).toBe(200);
      expect((await res.json()).snoozes).toBeNull();
      expect(error).toHaveBeenCalledWith('[app/planner] snooze read failed:', 'canceling statement due to statement timeout');
      error.mockRestore();
    });
  });

  it('answers the last call and the leftovers off as the web reads them: only true is on', async () => {
    respondWith({
      user_settings: {
        data: { ...SETTINGS_ROW, habit_last_call_enabled: null, morning_check_enabled: null, habit_last_call_time: '' },
        error: null,
      },
    });
    const settings = (await (await get()).json()).settings;
    expect(settings).toMatchObject({
      lastCallEnabled: false,
      lastCallTime: null,
      leftoversOnToday: false,
    });
    respondWith({ user_settings: { data: { ...SETTINGS_ROW, morning_check_enabled: true }, error: null } });
    expect((await (await get()).json()).settings.leftoversOnToday).toBe(true);
  });

  it('sends nothing of the retired end of day review', async () => {
    const settings = (await (await get()).json()).settings;
    expect(Object.keys(settings).filter((k) => /eod/i.test(k))).toEqual([]);
  });

  describe('ai', () => {
    it('asks the AI reader for this user, and carries its answer alone', async () => {
      h.readPhoneChat.mockResolvedValue({ chat: false, target: null, extra: 'never sent' });
      const body = await (await get()).json();
      expect(h.readPhoneChat).toHaveBeenCalledWith(USER);
      expect(body.ai).toEqual({ chat: false, target: null });
    });

    it('is null when the reader cannot say, and the planner still loads', async () => {
      h.readPhoneChat.mockResolvedValue(null);
      const res = await get();
      expect(res.status).toBe(200);
      expect((await res.json()).ai).toBeNull();
    });

    it('is null when the reader throws, and the planner still loads', async () => {
      h.readPhoneChat.mockRejectedValue(new Error('boom'));
      const res = await get();
      expect(res.status).toBe(200);
      expect((await res.json()).ai).toBeNull();
    });
  });

  it('401s a JWT PostgREST rejects, so the phone refreshes', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST301', message: 'JWT expired' } });
    expect((await get()).status).toBe(401);
  });

  it('500s anything else, without the database’s words', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    const res = await get();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'failed' });

    respondWith({ user_settings: { data: null, error: { code: '42501', message: 'permission denied for table user_settings' } } });
    rpc.mockResolvedValue({ data: BUNDLE, error: null });
    const settingsFailed = await get();
    expect(settingsFailed.status).toBe(500);
    expect(await settingsFailed.json()).toEqual({ error: 'failed' });
    spy.mockRestore();
  });

  it('refuses an answer for a different session', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    rpc.mockResolvedValue({ data: { ...BUNDLE, uid: '00000000-0000-4000-8000-000000000000' }, error: null });
    expect((await get()).status).toBe(500);
    spy.mockRestore();
  });

  // LAST in the file: a missing RPC flips db.ts's module-level latch, and every
  // later load in this module goes straight to the per-table path, so the
  // tests after this one run on it.
  const PER_TABLE: Record<string, Result> = {
    user_settings: { data: SETTINGS_ROW, error: null },
    user_extensions: EXTENSIONS,
    items: SNOOZES,
    away_periods: AWAY,
    items_windowed: { data: ITEM_ROWS, error: null },
    projects: { data: PROJECT_ROWS, error: null },
    item_types: { data: ITEM_TYPE_ROWS, error: null },
    routines: { data: ROUTINE_ROWS, error: null },
    routine_items: { data: ROUTINE_ITEM_ROWS, error: null },
    seasons: { data: SEASON_ROWS, error: null },
    season_items: { data: SEASON_ITEM_ROWS, error: null },
    season_routines: { data: SEASON_ROUTINE_ROWS, error: null },
    goals: { data: GOAL_ROWS, error: null },
    goal_items: { data: GOAL_ITEM_ROWS, error: null },
  };

  it('without load_planner, reads the tables as the user and answers the same payload', async () => {
    const viaRpc = await (await get()).json();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    queries = [];
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'no such function' } });
    respondWith(PER_TABLE);
    const res = await get();
    warn.mockRestore();

    expect(res.status).toBe(200);
    const viaTables = await res.json();
    // Item types and goals included: the sheet words a custom item by its
    // label, and Organize lists the goals.
    expect(viaTables).toEqual(viaRpc);
    expect(viaTables.goals).toHaveLength(GOAL_ROWS.length);
    const tables = queries.map((q) => q.table);
    expect(tables).toContain('item_types');
    expect(tables).toContain('goals');
    expect(tables).toContain('goal_items');
    // Live goals only.
    expect(queries.find((q) => q.table === 'goals')?.calls).toContainEqual(['is', ['deleted_at', null]]);
    // Every table read is scoped to the caller (RLS does it too).
    for (const q of queries) expect(q.calls, q.table).toContainEqual(['eq', ['user_id', USER]]);
  });

  it('answers itemTypes null, and still answers, when the item_types table is unreachable', async () => {
    // On the per-table path since the test above.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    respondWith({
      ...PER_TABLE,
      item_types: { data: null, error: { code: '42P01', message: 'relation "item_types" does not exist' } },
    });
    const res = await get();
    warn.mockRestore();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.itemTypes).toBeNull();
    expect(body.items).toHaveLength(ITEM_ROWS.length);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('answers goals null, and still answers, when the goals tables are unreachable', async () => {
    // On the per-table path. Null is "unreachable", which hides Goals; never "none".
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    respondWith({
      ...PER_TABLE,
      goals: { data: null, error: { code: '42P01', message: 'relation "goals" does not exist' } },
    });
    const res = await get();
    warn.mockRestore();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.goals).toBeNull();
    expect(body.routines).toHaveLength(ROUTINE_ROWS.length);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('answers goals [] when there are none', async () => {
    respondWith({ ...PER_TABLE, goals: { data: [], error: null }, goal_items: { data: [], error: null } });
    const body = await (await get()).json();
    expect(body.goals).toEqual([]);
  });
});

