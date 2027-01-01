import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Edits made to the cached planner while the fresh load is in flight
 * (lib/preview-intents.ts, memory/plans/interactive-preview.md).
 *
 * A queued verb runs twice: once on the cached rows, sending nothing, and once
 * more on the fresh rows after the landing, which is the only pass that
 * writes. The replay goes ahead only when the row still reads as the cache
 * did; a field another device changed since wins, and a deleted row drops the
 * intent. The real store, with the load held open by hand.
 */

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const pendingLoads: Deferred<unknown>[] = [];

vi.mock('@/lib/db', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/lib/db');
  const mocked: Record<string, unknown> = { ...actual };
  for (const [name, value] of Object.entries(actual)) {
    if (typeof value !== 'function' || name === 'itemDbType') continue;
    mocked[name] = vi.fn(async () => (name.startsWith('fetch') ? [] : undefined));
  }
  mocked.loadPlannerData = vi.fn(() => {
    const d = deferred<unknown>();
    pendingLoads.push(d);
    return d.promise;
  });
  mocked.plannerRequestsSent = vi.fn(async () => {});
  return mocked;
});
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/completion-confetti', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/lib/completion-confetti');
  return { ...actual, celebrateCompletion: vi.fn() };
});
vi.mock('@/lib/planner-snapshot', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/lib/planner-snapshot');
  return { ...actual, readPlannerSnapshot: vi.fn(async () => null), markPreviewPending: vi.fn() };
});

import * as db from '@/lib/db';
import { celebrateCompletion } from '@/lib/completion-confetti';
import { readPlannerSnapshot, type PlannerSnapshotRead } from '@/lib/planner-snapshot';
import { getHistoryInfo, usePlannerStore } from '@/lib/planner-store';
import {
  QUEUED_VERB_NAMES,
  QUEUED_EDIT_FIELDS,
  facetsEqual,
  judgeIntent,
  pinTarget,
  usePreviewIntents,
  __resetPreviewIntentsForTests,
} from '@/lib/preview-intents';
import { PREVIEW_ALLOWED_ACTIONS } from '@/lib/preview-write-guard';
import { LANDING_HOLD_CAP_MS, __resetLandingHoldsForTests, holdLanding } from '@/lib/landing-hold';
import { toDateStr } from '@/lib/recurrence';
import type { Item } from '@/lib/planner-types';

const A = 'user-a';
const B = 'user-b';
const DAY = new Date(2026, 11, 17, 12);
const DAY_STR = toDateStr(DAY, Intl.DateTimeFormat().resolvedOptions().timeZone);

const task = (id: string, title: string, extra: Partial<Item> = {}): Item =>
  ({
    type: 'task',
    id,
    title,
    status: 'pending',
    isScheduled: false,
    order: 0,
    completedDates: [],
    ...extra,
  }) as Item;

const habit = (id: string, title: string, extra: Partial<Item> = {}): Item =>
  ({
    type: 'habit',
    id,
    title,
    streak: 3,
    status: 'pending',
    completedDates: [],
    skippedDates: [],
    dailyCounts: {},
    repeatFrequency: 'daily',
    ...extra,
  }) as Item;

const rows = (): Item[] => [
  task('t1', 'Write tests'),
  habit('h1', 'Stretch'),
  task('t2', 'Water plants', { repeatFrequency: 'daily', startDate: '2026-12-01' } as Partial<Item>),
];

const bundle = (items: Item[]) => ({ items, projects: [], itemTypes: [], routines: [], seasons: [], goals: [] });

const CACHED = (items = rows(), baseAt = Date.now() - 60_000): PlannerSnapshotRead => ({
  ...bundle(items),
  itemTypesAvailable: true,
  collectionsAvailable: true,
  goalsAvailable: true,
  baseAt,
});

const store = () => usePlannerStore.getState();
const item = (id: string) => store().items.find((i) => i.id === id) as Item & Record<string, unknown>;
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const dbWrites = () =>
  Object.entries(db)
    .filter(
      ([name, value]) =>
        typeof value === 'function' &&
        vi.isMockFunction(value) &&
        !name.startsWith('fetch') &&
        !['loadPlannerData', 'plannerRequestsSent'].includes(name) &&
        (value as ReturnType<typeof vi.fn>).mock.calls.length > 0
    )
    .map(([name]) => name);

/** Start a load with a preview of `cached` up; the load stays open. */
async function previewing(userId: string, cached: PlannerSnapshotRead = CACHED()) {
  vi.mocked(readPlannerSnapshot).mockImplementationOnce(async () => cached);
  store().identifyUser(userId);
  const loading = store().initializeStore(userId, { preview: () => true });
  await flush();
  expect(store().isPreview).toBe(true);
  store().setSelectedDate(DAY);
  vi.clearAllMocks();
  // Boxed: returned bare, the caller's await would wait out the whole load.
  return { loading };
}

const land = async (loading: Promise<void>, items: Item[] = rows()) => {
  pendingLoads.shift()!.resolve(bundle(items));
  await loading;
  await flush();
};

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  pendingLoads.length = 0;
  store().clearStore();
  __resetPreviewIntentsForTests();
  vi.clearAllMocks();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  error.mockRestore();
});

describe('the queued verbs', () => {
  it('are exactly these, and none is on the plain allowlist', () => {
    // A literal: queuing a verb is a decision that its facet captures its whole
    // effect and every write it makes goes through the held item doors.
    expect([...QUEUED_VERB_NAMES].sort()).toEqual(
      [
        'setItemSkipped',
        'moveItemDay',
        'toggleHabitStatus',
        'toggleTaskStatus',
        'updateHabit',
        'updateTask',
        'scheduleTask',
        'assignTaskToBucket',
        'unscheduleTask',
        'moveTaskToDate',
        'scheduleHabit',
        'assignHabitToBucket',
        'reorderItems',
      ].sort()
    );
    for (const name of QUEUED_VERB_NAMES) expect(PREVIEW_ALLOWED_ACTIONS.has(name), name).toBe(false);
    expect([...QUEUED_EDIT_FIELDS]).toEqual(['title', 'project', 'startTime', 'duration', 'timeBucket']);
  });
});

describe('judging an intent', () => {
  const ctx = { perDay: (row: Item) => row.type === 'habit' || !!(row as { repeatFrequency?: string }).repeatFrequency, rowOf: () => undefined, isMilestone: () => false };
  const intent = {
    key: 'h1|day:' + DAY_STR,
    itemId: 'h1',
    title: 'Stretch',
    day: DAY_STR,
    facetVerb: 'toggleHabitStatus',
    steps: [{ verb: 'toggleHabitStatus', args: ['h1', 'done', undefined, DAY] }],
    before: { kind: 'habit', perDay: true, day: DAY_STR, done: false, skipped: false, count: null },
    target: { kind: 'habit', perDay: true, day: DAY_STR, done: true, skipped: false, count: null },
    at: Date.now(),
  };

  it('replays on a row that still reads as the cache did', () => {
    expect(judgeIntent(intent, habit('h1', 'Stretch'), ctx)).toBe('applied');
  });
  it('does nothing when the row is already where the verb put it', () => {
    expect(judgeIntent(intent, habit('h1', 'Stretch', { completedDates: [DAY_STR], status: 'done' } as Partial<Item>), ctx)).toBe('already');
  });
  it('lets another device win', () => {
    expect(judgeIntent(intent, habit('h1', 'Stretch', { skippedDates: [DAY_STR] } as Partial<Item>), ctx)).toBe('changed');
  });
  it("ignores a habit's scalar status, which another day's tick moves", () => {
    expect(judgeIntent(intent, habit('h1', 'Stretch', { status: 'done', completedDates: ['2026-12-16'] } as Partial<Item>), ctx)).toBe('applied');
  });
  it('reads a type changed elsewhere as changed', () => {
    expect(judgeIntent(intent, task('h1', 'Stretch', { repeatFrequency: 'daily' } as Partial<Item>), ctx)).toBe('changed');
  });
  it('drops an intent for a row that is gone', () => {
    expect(judgeIntent(intent, undefined, ctx)).toBe('gone');
  });
  it('expires an intent past the edit max age', () => {
    expect(judgeIntent({ ...intent, at: 0 }, habit('h1', 'Stretch'), ctx, { maxAgeMs: 1000, now: 5000 })).toBe('expired');
  });
  it('reads null and undefined as the same "not set"', () => {
    expect(facetsEqual({ a: null }, { a: undefined })).toBe(true);
    expect(facetsEqual({ a: null }, {})).toBe(true);
    expect(facetsEqual({ a: [1] }, { a: [1] })).toBe(true);
    expect(facetsEqual({ a: 1 }, { a: 2 })).toBe(false);
  });
  it("pins a one-off's toggle to the status it reached", () => {
    expect(pinTarget('toggleTaskStatus', ['t1', undefined, undefined], { status: 'pending' }, { status: 'completed' })).toEqual([
      't1',
      'completed',
      undefined,
    ]);
    // A per-day facet has no status to pin, and an explicit one stays as given.
    expect(pinTarget('toggleTaskStatus', ['t2', undefined, DAY], { done: false }, { done: true })).toEqual(['t2', undefined, DAY]);
  });
});

describe('an editable preview', () => {
  it('shows a tick at once, writes nothing, and writes it once the fresh rows land', async () => {
    const { loading } = await previewing(A);
    expect(store().previewEditable).toBe(true);

    store().toggleHabitStatus('h1', 'done', undefined, DAY);
    expect(item('h1').completedDates).toEqual([DAY_STR]);
    expect(dbWrites()).toEqual([]);
    expect(celebrateCompletion).toHaveBeenCalledTimes(1);
    expect(usePreviewIntents.getState().intents).toHaveLength(1);
    expect(getHistoryInfo().actionLog).toHaveLength(0);

    await land(loading);
    expect(store().isPreview).toBe(false);
    expect(item('h1').completedDates).toEqual([DAY_STR]);
    expect(db.setItemCompletion).toHaveBeenCalledTimes(1);
    expect(db.setItemCompletion).toHaveBeenCalledWith('h1', 'habit', DAY_STR, true);
    // Played on the display pass; the replay is silent.
    expect(celebrateCompletion).toHaveBeenCalledTimes(1);
    expect(usePreviewIntents.getState().intents).toEqual([]);
    expect(usePreviewIntents.getState().lastReplay).toMatchObject({ userId: A, applied: 1, skipped: [] });
    // The replay is an ordinary action: it can be undone.
    expect(getHistoryInfo().actionLog.map((e) => e.label)).toContain('Complete habit: Stretch');
    expect(store().canUndo).toBe(true);
  });

  it('pins the day the tick was made on, whatever is selected by the landing', async () => {
    const { loading } = await previewing(A);
    store().toggleTaskStatus('t2');
    store().setSelectedDate(new Date(2026, 11, 20, 12));
    await land(loading);
    expect(db.setItemCompletion).toHaveBeenCalledWith('t2', 'task', DAY_STR, true);
    expect(item('t2').completedDates).toEqual([DAY_STR]);
  });

  it('ticks the day it showed, though the saved timezone lands in between', async () => {
    const { loading } = await previewing(A);
    store().toggleHabitStatus('h1', 'done', undefined, DAY);
    // Fourteen hours ahead: the same Date now names the next day.
    usePlannerStore.setState({ userTimezone: 'Pacific/Kiritimati' });
    expect(toDateStr(DAY, 'Pacific/Kiritimati')).not.toBe(DAY_STR);
    await land(loading);
    expect(db.setItemCompletion).toHaveBeenCalledWith('h1', 'habit', DAY_STR, true);
    expect(item('h1').completedDates).toEqual([DAY_STR]);
  });

  it('does nothing when the fresh row already has it', async () => {
    const { loading } = await previewing(A);
    store().toggleHabitStatus('h1', 'done', undefined, DAY);
    await land(loading, [habit('h1', 'Stretch', { completedDates: [DAY_STR], status: 'done' } as Partial<Item>)]);
    expect(dbWrites()).toEqual([]);
    expect(usePreviewIntents.getState().lastReplay).toMatchObject({ applied: 0, skipped: [] });
  });

  it('lets a change made elsewhere win, and says so', async () => {
    const { loading } = await previewing(A);
    store().toggleHabitStatus('h1', 'done', undefined, DAY);
    await land(loading, [habit('h1', 'Stretch', { skippedDates: [DAY_STR], status: 'skipped' } as Partial<Item>)]);
    expect(dbWrites()).toEqual([]);
    expect(item('h1').completedDates).toEqual([]);
    expect(usePreviewIntents.getState().lastReplay?.skipped).toEqual([
      { itemId: 'h1', title: 'Stretch', reason: 'changed', what: 'tick' },
    ]);
  });

  it('drops an intent whose row was deleted elsewhere', async () => {
    const { loading } = await previewing(A);
    store().updateTask('t1', { title: 'Write more tests' });
    await land(loading, [habit('h1', 'Stretch')]);
    expect(dbWrites()).toEqual([]);
    expect(usePreviewIntents.getState().lastReplay?.skipped).toEqual([
      { itemId: 't1', title: 'Write tests', reason: 'gone', what: 'rename' },
    ]);
  });

  it('replays a rename, and keeps a rename made on another device', async () => {
    let { loading } = await previewing(A);
    store().updateTask('t1', { title: 'Write more tests' });
    expect(item('t1').title).toBe('Write more tests');
    await land(loading);
    expect(db.updateItem).toHaveBeenCalledTimes(1);
    expect(vi.mocked(db.updateItem).mock.calls[0][2]).toEqual({ title: 'Write more tests' });

    store().clearStore();
    ({ loading } = await previewing(A));
    store().updateTask('t1', { title: 'Mine' });
    await land(loading, [task('t1', 'Theirs')]);
    expect(item('t1').title).toBe('Theirs');
    expect(dbWrites()).toEqual([]);
  });

  it('refuses an edit to any field but the title, notes above all', async () => {
    const { loading } = await previewing(A);
    store().updateTask('t1', { notes: 'typed in the first second' });
    store().updateTask('t1', { title: 'x', notes: 'y' });
    expect(item('t1').title).toBe('Write tests');
    expect(usePreviewIntents.getState().intents).toEqual([]);
    expect(warn).toHaveBeenCalledWith('[preview] updateTask refused while previewing');
    await land(loading);
    expect(dbWrites()).toEqual([]);
  });

  it("replays a one-off's toggle as the status it reached, never as another flip", async () => {
    const { loading } = await previewing(A);
    store().toggleTaskStatus('t1');
    expect(item('t1').status).toBe('completed');
    expect(usePreviewIntents.getState().intents[0].steps[0].args).toEqual(['t1', 'completed', undefined]);
    await land(loading);
    expect(vi.mocked(db.updateItem).mock.calls[0][2]).toEqual({ status: 'completed' });
    expect(item('t1').status).toBe('completed');
  });

  it("queues a habit's skip once, though it runs on through the habit toggle", async () => {
    const { loading } = await previewing(A);
    store().setItemSkipped('h1', true, DAY);
    expect(usePreviewIntents.getState().intents.flatMap((i) => i.steps.map((st) => st.verb))).toEqual(['setItemSkipped']);
    expect(item('h1').skippedDates).toEqual([DAY_STR]);
    await land(loading);
    expect(db.setItemSkip).toHaveBeenCalledWith('h1', 'habit', DAY_STR, true);
  });

  it('drops a chain that ends where it began: nothing to replay', async () => {
    const { loading } = await previewing(A);
    store().toggleHabitStatus('h1', 'done', undefined, DAY);
    store().toggleHabitStatus('h1', 'pending', undefined, DAY);
    expect(usePreviewIntents.getState().intents).toEqual([]);
    await land(loading);
    expect(item('h1').completedDates).toEqual([]);
    expect(dbWrites()).toEqual([]);
  });

  it("never reverts another device's change through a chain", async () => {
    // Tick, untick, tick on a one-off: the first two cancel out, leaving one
    // intent, pending to completed. The phone completed it: already there.
    let { loading } = await previewing(A);
    store().toggleTaskStatus('t1');
    store().toggleTaskStatus('t1');
    store().toggleTaskStatus('t1');
    expect(usePreviewIntents.getState().intents).toHaveLength(1);
    expect(usePreviewIntents.getState().intents[0].steps).toHaveLength(1);
    await land(loading, [task('t1', 'Write tests', { status: 'completed' } as Partial<Item>)]);
    expect(item('t1').status).toBe('completed');
    expect(dbWrites()).toEqual([]);

    // Rename A to B to C, where the phone renamed it to B: theirs stands.
    store().clearStore();
    ({ loading } = await previewing(A));
    store().updateTask('t1', { title: 'B' });
    store().updateTask('t1', { title: 'C' });
    await land(loading, [task('t1', 'B')]);
    expect(item('t1').title).toBe('B');
    expect(usePreviewIntents.getState().lastReplay?.skipped).toEqual([{ itemId: 't1', title: 'Write tests', reason: 'changed', what: 'rename' }]);
  });

  it('replays every step of a chain, in order', async () => {
    const { loading } = await previewing(A);
    store().updateTask('t1', { title: 'B' });
    store().updateTask('t1', { title: 'C' });
    await land(loading);
    expect(vi.mocked(db.updateItem).mock.calls.map((c) => (c[2] as { title: string }).title)).toEqual(['B', 'C']);
    expect(item('t1').title).toBe('C');
  });

  it('leaves no label armed when a replayed verb finds nothing to do', async () => {
    // The phone made the task a habit, keeping its id and title: judged changed,
    // never run. And a label left by a refused display pass names nothing.
    const { loading } = await previewing(A);
    store().updateTask('t1', { title: 'Renamed' });
    await land(loading, [habit('t1', 'Write tests')]);
    expect(dbWrites()).toEqual([]);
    store().updateHabit('t1', { title: 'Later edit' });
    expect(getHistoryInfo().actionLog[0].label).toBe('Edit habit: Write tests');
  });

  it('clears the last replay at a landing that replayed nothing', async () => {
    usePreviewIntents.setState({ lastReplay: { userId: A, at: 1, applied: 1, skipped: [] } });
    const { loading } = await previewing(A);
    await land(loading);
    expect(usePreviewIntents.getState().lastReplay).toBeNull();
  });

  it('keeps the queue over a failed load and replays it when a later load lands', async () => {
    const { loading } = await previewing(A);
    store().toggleHabitStatus('h1', 'done', undefined, DAY);
    pendingLoads.shift()!.reject({ message: 'boom', code: '42501' });
    await loading;
    await flush();
    expect(store().isPreview).toBe(false);
    expect(store().previewEditable).toBe(false);
    expect(usePreviewIntents.getState().intents).toHaveLength(1);
    expect(dbWrites()).toEqual([]);

    const retry = store().initializeStore(A);
    await land(retry);
    expect(db.setItemCompletion).toHaveBeenCalledWith('h1', 'habit', DAY_STR, true);
  });

  it('never carries a queue to another account', async () => {
    const { loading } = await previewing(A);
    store().toggleHabitStatus('h1', 'done', undefined, DAY);
    store().identifyUser(B);
    expect(usePreviewIntents.getState().intents).toEqual([]);
    const loadingB = store().initializeStore(B);
    pendingLoads.shift()!.resolve(bundle(rows()));
    await loading;
    await land(loadingB);
    expect(dbWrites()).toEqual([]);
  });

  it('empties the queue on sign-out', async () => {
    await previewing(A);
    store().toggleHabitStatus('h1', 'done', undefined, DAY);
    store().clearStore();
    expect(usePreviewIntents.getState().intents).toEqual([]);
  });
});

describe('a look-only preview', () => {
  it('refuses the queued verbs on a copy more than a day old', async () => {
    const { loading } = await previewing(A, CACHED(rows(), Date.now() - 2 * 86_400_000));
    expect(store().previewEditable).toBe(false);
    store().toggleHabitStatus('h1', 'done', undefined, DAY);
    expect(item('h1').completedDates).toEqual([]);
    expect(usePreviewIntents.getState().intents).toEqual([]);
    await land(loading);
    expect(dbWrites()).toEqual([]);
  });

  it('refuses a verb on a row the cache does not have', async () => {
    const { loading } = await previewing(A);
    store().toggleHabitStatus('nope', 'done', undefined, DAY);
    expect(usePreviewIntents.getState().intents).toEqual([]);
    expect(warn).toHaveBeenCalledWith('[preview] toggleHabitStatus refused while previewing');
    await land(loading);
  });
});

describe('moving rows on the cached planner (phase 3)', () => {
  const placed = (extra: Partial<Item> = {}) =>
    rows().map((r) =>
      r.id === 't1'
        ? task('t1', 'Write tests', { isScheduled: true, startDate: '2026-12-17', timeBucket: 'morning', startTime: '09:00', duration: 30, ...extra } as Partial<Item>)
        : r
    );
  const CACHED_PLACED = () => CACHED(placed());

  it('replays a drop where the person left it, and sends nothing before', async () => {
    const { loading } = await previewing(A, CACHED_PLACED());
    store().scheduleTask('t1', 'afternoon', '14:00', '2026-12-18');
    expect(item('t1').startTime).toBe('14:00');
    expect(dbWrites()).toEqual([]);
    await land(loading, placed());
    expect(item('t1').startTime).toBe('14:00');
    expect(item('t1').startDate).toBe('2026-12-18');
    expect(db.updateItem).toHaveBeenCalledTimes(1);
  });

  it('judges a drag, a resize and another drag as one chain, ending where the person left it', async () => {
    const { loading } = await previewing(A, CACHED_PLACED());
    store().scheduleTask('t1', 'afternoon', '14:00');
    store().updateTask('t1', { duration: 60 });
    store().scheduleTask('t1', 'evening', '19:00');
    expect(usePreviewIntents.getState().intents).toHaveLength(1);
    await land(loading, placed());
    expect(item('t1').startTime).toBe('19:00');
    expect(item('t1').duration).toBe(60);
    expect(usePreviewIntents.getState().lastReplay?.skipped).toEqual([]);
  });

  it('keeps a move made on another device, and says the move was not kept', async () => {
    const { loading } = await previewing(A, CACHED_PLACED());
    store().moveTaskToDate('t1', '2026-12-19');
    await land(loading, placed({ startTime: '11:00' } as Partial<Item>));
    expect(item('t1').startDate).toBe('2026-12-17');
    expect(item('t1').startTime).toBe('11:00');
    expect(dbWrites()).toEqual([]);
    expect(usePreviewIntents.getState().lastReplay?.skipped).toEqual([
      { itemId: 't1', title: 'Write tests', reason: 'changed', what: 'move' },
    ]);
  });

  it('names a resize as a resize', async () => {
    const { loading } = await previewing(A, CACHED_PLACED());
    store().updateTask('t1', { duration: 45 });
    await land(loading, placed({ duration: 15 } as Partial<Item>));
    expect(usePreviewIntents.getState().lastReplay?.skipped[0]?.what).toBe('resize');
  });

  it('refuses an edit that mixes the title with where the row sits', async () => {
    const { loading } = await previewing(A, CACHED_PLACED());
    store().updateTask('t1', { title: 'x', duration: 60 });
    expect(item('t1').title).toBe('Write tests');
    expect(usePreviewIntents.getState().intents).toEqual([]);
    await land(loading, placed());
  });

  it("drops a Next day another device made ineligible (it finished the task), though its place didn't change", async () => {
    const { loading } = await previewing(A, CACHED_PLACED());
    store().moveTaskToDate('t1', '2026-12-18');
    await land(loading, placed({ status: 'completed' } as Partial<Item>));
    expect(item('t1').startDate).toBe('2026-12-17');
    expect(dbWrites()).toEqual([]);
    expect(usePreviewIntents.getState().lastReplay?.skipped[0]).toMatchObject({ reason: 'changed', what: 'move' });
  });

  it('does not take its own tick, replayed first, for a change elsewhere', async () => {
    const { loading } = await previewing(A, CACHED_PLACED());
    store().toggleTaskStatus('t1');
    store().updateTask('t1', { duration: 60 });
    await land(loading, placed());
    expect(item('t1').status).toBe('completed');
    expect(item('t1').duration).toBe(60);
    expect(usePreviewIntents.getState().lastReplay?.skipped).toEqual([]);
  });

  it('joins two reorders of one list into one chain', async () => {
    const three = () => [task('a', 'A', { order: 0 }), task('b', 'B', { order: 1 }), task('c', 'C', { order: 2 })];
    const { loading } = await previewing(A, CACHED(three()));
    store().reorderItems(['b', 'a', 'c']);
    store().reorderItems(['a', 'b', 'c']);
    expect(usePreviewIntents.getState().intents).toEqual([]);
    await land(loading, three());
    expect(dbWrites()).toEqual([]);
  });

  it('replays a reorder, and keeps an order changed elsewhere', async () => {
    const two = () => [task('a', 'A', { order: 0 }), task('b', 'B', { order: 1 })];
    let { loading } = await previewing(A, CACHED(two()));
    store().reorderItems(['b', 'a']);
    expect((item('b') as { order?: number }).order).toBeLessThan((item('a') as { order?: number }).order!);
    expect(dbWrites()).toEqual([]);
    await land(loading, two());
    expect((item('b') as { order?: number }).order).toBeLessThan((item('a') as { order?: number }).order!);
    expect(db.updateItem).toHaveBeenCalled();

    store().clearStore();
    ({ loading } = await previewing(A, CACHED(two())));
    store().reorderItems(['b', 'a']);
    await land(loading, [task('a', 'A', { order: 5 }), task('b', 'B', { order: 9 })]);
    expect((item('a') as { order?: number }).order).toBe(5);
    expect(dbWrites()).toEqual([]);
    expect(usePreviewIntents.getState().lastReplay?.skipped[0]?.what).toBe('reorder');
  });
});

describe('the landing waits for a gesture on the cached rows', () => {
  afterEach(() => __resetLandingHoldsForTests());

  it('lands once the drag ends, with the drop queued and replayed', async () => {
    const { loading } = await previewing(A);
    const release = holdLanding();
    pendingLoads.shift()!.resolve(bundle(rows()));
    await flush();
    expect(store().isPreview).toBe(true);
    store().scheduleTask('t1', 'evening', '19:00', '2026-12-17');
    release();
    await loading;
    await flush();
    expect(store().isPreview).toBe(false);
    expect(item('t1').startTime).toBe('19:00');
    expect(db.updateItem).toHaveBeenCalledTimes(1);
  });

  it('lands anyway after the cap, so a lost release never keeps the data out', async () => {
    vi.useFakeTimers();
    try {
      const { loading } = await previewing(A);
      holdLanding();
      pendingLoads.shift()!.resolve(bundle(rows()));
      await vi.advanceTimersByTimeAsync(LANDING_HOLD_CAP_MS + 10);
      await loading;
      expect(store().isPreview).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the item panel on the cached planner (phase 4)', () => {
  it('splits one autosave into the parts the queue judges', async () => {
    const { splitEditForPreview } = await import('@/lib/preview-intents');
    expect(splitEditForPreview({ title: 'x', duration: 30, startTime: '09:00', project: 'Home' })).toEqual([
      { title: 'x' },
      { project: 'Home' },
      { duration: 30, startTime: '09:00' },
    ]);
    expect(splitEditForPreview({ duration: 30 })).toEqual([{ duration: 30 }]);
  });

  it('queues a project change and keeps one made elsewhere', async () => {
    let { loading } = await previewing(A);
    store().updateTask('t1', { project: 'Home' });
    expect(item('t1').project).toBe('Home');
    await land(loading);
    expect(vi.mocked(db.updateItem).mock.calls[0][2]).toEqual({ project: 'Home' });

    store().clearStore();
    ({ loading } = await previewing(A));
    store().updateTask('t1', { project: 'Home' });
    await land(loading, [task('t1', 'Write tests', { project: 'Work' } as Partial<Item>), habit('h1', 'Stretch')]);
    expect(item('t1').project).toBe('Work');
    expect(dbWrites()).toEqual([]);
  });
});
