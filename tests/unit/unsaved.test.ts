/**
 * lib/unsaved.ts: a change the server never answered is kept and sent again,
 * once, saying what is on screen now. Run against a small fake server that can
 * stop answering, or land a write and lose the reply.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@/lib/planner-types';
import {
  clearUnsaved,
  configureUnsaved,
  resumeUnsaved,
  sendChange,
  sendUnsaved,
  unsavedIds,
  useUnsaved,
  withUnsaved,
  SETTLE_MS,
  type Change,
  type UnsavedWriters,
} from '@/lib/unsaved';

const OFFLINE = { message: 'TypeError: Failed to fetch', code: '' };
const REFUSED = { message: 'violates check constraint', code: '23514' };
const USER = 'u1';

let user: string | null;
let session: string | null;
let ready: boolean;
let screen: Map<string, Item>;
let calls: string[];
/** What the next writes do; empty is success. */
let answers: (unknown | undefined)[];

const task = (id: string, extra: Partial<Item> = {}): Item =>
  ({ id, type: 'task', title: id, status: 'pending', order: 0, completedDates: [], skippedDates: [], ...extra }) as Item;

const say = async (line: string) => {
  calls.push(line);
  const answer = answers.shift();
  if (answer) throw answer;
};
const under = (row: Item) => ('parentItemId' in row && row.parentItemId ? ` under ${row.parentItemId}` : '');
const writers: UnsavedWriters = {
  create: (_u, row) => say(`create ${row.id} ${row.title}${row.project ? ` in ${row.project}` : ''}${under(row)}`),
  update: (id, _t, fields) => say(`update ${id} ${JSON.stringify(fields)}`),
  complete: (id, _t, date, on, streak) => say(`complete ${id} ${date} ${on} ${streak}`),
  skip: (id, _t, date, on) => say(`skip ${id} ${date} ${on}`),
  remove: (id) => say(`remove ${id}`),
  restore: (id) => say(`restore ${id}`),
  retype: (id, from, row) => say(`retype ${id} ${from} ${row.type}`),
};

const fields = (f: Record<string, unknown>): Change => ({ kind: 'fields', type: 'task', fields: f });
const tick = (date: string, on: boolean): Change => ({
  kind: 'date', type: 'habit', list: 'completed', date, on, adjustStreak: true,
});
const live = (on: boolean): Change => ({ kind: 'live', type: 'task', live: on });
const ok = () => Promise.resolve();
const offline = () => Promise.reject(OFFLINE);
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  user = session = USER;
  ready = true;
  screen = new Map();
  calls = [];
  answers = [];
  configureUnsaved({
    writers,
    userId: () => user,
    ready: () => ready,
    sessionUserId: async () => session,
    itemOf: (id) => screen.get(id),
  });
  clearUnsaved();
});
afterEach(() => {
  clearUnsaved();
  vi.useRealTimers();
});

describe('an ordinary write', () => {
  it('leaves in the same tick and is not kept', async () => {
    const write = vi.fn(ok);
    const done = sendChange('a', fields({ title: 'x' }), write);
    expect(write).toHaveBeenCalledTimes(1);
    await done;
    expect(unsavedIds().size).toBe(0);
  });

  it('rejects to its caller when the database refuses it', async () => {
    await expect(sendChange('a', fields({ title: 'x' }), () => Promise.reject(REFUSED))).rejects.toBe(REFUSED);
    expect(unsavedIds().size).toBe(0);
  });
});

describe('a write that got no answer', () => {
  it('is sent again by itself, and its promise settles then', async () => {
    let done = false;
    void sendChange('a', fields({ title: 'x' }), offline).then(() => (done = true));
    await settle();
    expect(useUnsaved.getState().waiting).toBe(1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls).toEqual(['update a {"title":"x"}']);
    expect(done).toBe(true);
    expect(useUnsaved.getState()).toMatchObject({ waiting: 0, since: null, sending: 0 });
  });

  it('keeps a lapsed session and a gateway page too', async () => {
    void sendChange('a', fields({ title: 'x' }), () => Promise.reject({ code: 'PGRST303', message: 'JWT expired' }));
    void sendChange('b', fields({ title: 'x' }), () => Promise.reject({ message: 'Service unavailable' }));
    await settle();
    expect([...unsavedIds()]).toEqual(['a', 'b']);
  });

  it('sends only the last value of a field, in one write', async () => {
    void sendChange('a', fields({ title: 'x', duration: 5 }), offline);
    await settle();
    const direct = vi.fn(ok);
    void sendChange('a', fields({ title: 'y' }), direct);
    expect(direct).not.toHaveBeenCalled();
    await sendUnsaved();
    expect(calls).toEqual(['update a {"title":"y","duration":5}']);
  });

  it('gives way to a newer write that landed while it was failing', async () => {
    let fail!: (e: unknown) => void;
    void sendChange('a', fields({ title: 'old' }), () => new Promise((_, no) => (fail = no)));
    await sendChange('a', fields({ title: 'new' }), ok);
    fail(OFFLINE);
    await settle();
    expect(unsavedIds().size).toBe(0);
  });

  it('keeps a tick as a tick, last state only', async () => {
    void sendChange('h', tick('2026-12-23', true), offline);
    await settle();
    void sendChange('h', tick('2026-12-23', false), ok);
    void sendChange('h', tick('2026-12-22', true), ok);
    await sendUnsaved();
    expect(calls).toEqual(['complete h 2026-12-23 false true', 'complete h 2026-12-22 true true']);
  });

  it('puts a later tick into a whole list that is waiting', async () => {
    void sendChange('h', { kind: 'fields', type: 'habit', fields: { completedDates: ['2026-12-01'] } }, offline);
    await settle();
    void sendChange('h', tick('2026-12-02', true), ok);
    await sendUnsaved();
    expect(calls.at(-1)).toBe('update h {"completedDates":["2026-12-01","2026-12-02"]}');
  });

  it('stops at the first silence, and waits longer each time', async () => {
    void sendChange('a', fields({ title: 'x' }), offline);
    void sendChange('b', fields({ title: 'x' }), offline);
    await settle();
    answers = [OFFLINE, OFFLINE];
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(calls).toHaveLength(4);
    expect(unsavedIds().size).toBe(0);
  });

  it('a change made while its older value is being sent still goes', async () => {
    void sendChange('a', fields({ title: 'x' }), offline);
    await settle();
    let land!: () => void;
    const update = vi.spyOn(writers, 'update').mockImplementationOnce(() => new Promise<void>((yes) => (land = yes)));
    const sending = sendUnsaved();
    await settle();
    void sendChange('a', fields({ title: 'y' }), ok);
    land();
    await sending;
    expect(unsavedIds().size).toBe(1);
    await sendUnsaved();
    expect(update).toHaveBeenLastCalledWith('a', 'task', { title: 'y' }, undefined);
    expect(unsavedIds().size).toBe(0);
    update.mockRestore();
  });

  it('a refusal later on is told to its door and costs the others nothing', async () => {
    const refused = vi.fn();
    sendChange('a', fields({ title: 'x' }), offline).catch(refused);
    void sendChange('b', fields({ title: 'y' }), offline);
    await settle();
    answers = [REFUSED];
    await sendUnsaved();
    expect(refused).toHaveBeenCalledWith(REFUSED);
    expect(calls).toHaveLength(2);
    expect(unsavedIds().size).toBe(0);
  });

  it('sends what was typed before a delete, then the delete', async () => {
    void sendChange('a', fields({ title: 'typed' }), offline);
    await settle();
    void sendChange('a', live(false), ok);
    await sendUnsaved();
    expect(calls).toEqual(['update a {"title":"typed"}', 'remove a']);
  });

  it('a refused project does not take a typed title with it', async () => {
    const [titled, filed] = [vi.fn(), vi.fn()];
    void sendChange('a', fields({ title: 'typed' }), offline).then(titled);
    await settle();
    sendChange('a', fields({ project: 'P', projectId: 'p' }), ok).catch(filed);
    const fk = { code: '23503', message: 'items_project_id_fkey' };
    answers = [fk, undefined, fk];
    await sendUnsaved();
    expect(calls.slice(1)).toEqual(['update a {"title":"typed"}', 'update a {"project":"P","projectId":"p"}']);
    expect(titled).toHaveBeenCalled();
    expect(filed).toHaveBeenCalledWith(fk);
    expect(unsavedIds().size).toBe(0);
  });

  it('one item the server cannot save does not hold up the rest', async () => {
    void sendChange('a', fields({ title: 'x' }), offline);
    void sendChange('b', fields({ title: 'y' }), offline);
    await settle();
    answers = [{ code: '57014', message: 'statement timeout' }];
    await sendUnsaved();
    expect(calls).toHaveLength(2);
    expect([...unsavedIds()]).toEqual(['a']);
  });

  it('waits while the planner is loading', async () => {
    void sendChange('a', fields({ title: 'x' }), offline);
    await settle();
    ready = false;
    await sendUnsaved();
    expect(calls).toEqual([]);
    // What is added then is lib/held-captures.ts's to keep.
    await expect(sendChange('n', { kind: 'create', row: task('n') }, offline)).rejects.toBe(OFFLINE);
    expect([...unsavedIds()]).toEqual(['a']);
  });

  it('holds back while a write that reached the server may still land', async () => {
    void sendChange('a', fields({ title: 'x' }), () => new Promise((_, no) => setTimeout(() => no(OFFLINE), 8_000)));
    await vi.advanceTimersByTimeAsync(8_000);
    await sendUnsaved();
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(SETTLE_MS + 60_000);
    expect(calls).toEqual(['update a {"title":"x"}']);
  });
});

describe('a new item that got no answer', () => {
  it('is inserted as it reads now, with nothing sent after', async () => {
    screen.set('a', task('a'));
    void sendChange('a', { kind: 'create', row: task('a') }, offline);
    await settle();
    screen.set('a', task('a', { title: 'renamed' }));
    const renamed = vi.fn();
    void sendChange('a', fields({ title: 'renamed' }), ok).then(renamed);
    await sendUnsaved();
    expect(calls).toEqual(['create a renamed']);
    expect(renamed).toHaveBeenCalled();
    expect(unsavedIds().size).toBe(0);
  });

  it('had landed after all: what changed since is sent over it, cleared fields too', async () => {
    screen.set('a', task('a', { title: 'renamed', completedDates: ['2026-12-23'] } as Partial<Item>));
    void sendChange('a', { kind: 'create', row: task('a') }, offline);
    await settle();
    void sendChange('a', fields({ title: 'renamed', notes: undefined }), ok);
    answers = [{ code: '23505', message: 'duplicate key' }];
    await sendUnsaved();
    expect(calls[1]).toBe('complete a 2026-12-23 true false');
    expect(calls[2]).toContain('"title":"renamed"');
    expect(unsavedIds().size).toBe(0);
  });

  it('is filed nowhere rather than lost when its project is not there', async () => {
    screen.set('a', task('a', { project: 'Work' } as Partial<Item>));
    void sendChange('a', { kind: 'create', row: task('a') }, offline);
    await settle();
    answers = [{ code: '23503', message: 'foreign key' }];
    await sendUnsaved();
    expect(calls).toEqual(['create a a in Work', 'create a a']);
    expect(unsavedIds().size).toBe(0);
  });

  it('deleted before it was saved is saved and then deleted, so an undo has a row to bring back', async () => {
    void sendChange('a', { kind: 'create', row: task('a') }, offline);
    await settle();
    void sendChange('a', live(false), ok);
    await sendUnsaved();
    expect(calls).toEqual(['create a a', 'remove a']);
    expect(unsavedIds().size).toBe(0);
  });

  it('deleted while its insert was failing does not come back', async () => {
    let fail!: (e: unknown) => void;
    void sendChange('a', { kind: 'create', row: task('a') }, () => new Promise((_, no) => (fail = no)));
    await sendChange('a', live(false), ok);
    fail(OFFLINE);
    await settle();
    await sendUnsaved();
    expect(calls).toEqual(['create a a', 'remove a']);
    expect(unsavedIds().size).toBe(0);
  });

  it('keeps what was changed while its insert was on the way', async () => {
    let fail!: (e: unknown) => void;
    void sendChange('a', { kind: 'create', row: task('a') }, () => new Promise((_, no) => (fail = no)));
    await sendChange('a', fields({ title: 'renamed' }), ok);
    void sendChange('a', live(false), offline);
    await settle();
    // The failed delete is not retried while the insert may still land.
    await sendUnsaved();
    expect(calls).toEqual([]);
    fail(OFFLINE);
    await settle();
    expect(withUnsaved(USER, [])).toEqual([]);
    await sendUnsaved();
    expect(calls).toEqual(['create a renamed', 'remove a']);
  });

  it('does not put an older tick back when its insert had landed', async () => {
    const day = '2026-12-23';
    screen.set('a', task('a', { completedDates: [day] } as Partial<Item>));
    void sendChange('a', { kind: 'create', row: task('a') }, offline);
    await settle();
    let answer!: (e: unknown) => void;
    vi.spyOn(writers, 'create').mockImplementationOnce(() => new Promise((_, no) => (answer = no)));
    const sending = sendUnsaved();
    await settle();
    screen.set('a', task('a'));
    void sendChange('a', tick(day, false), ok);
    answer({ code: '23505', message: 'duplicate key' });
    await sending;
    await sendUnsaved();
    expect(calls.filter((c) => c.startsWith('complete'))).toEqual([`complete a ${day} false true`]);
  });

  it('waits for a parent that is held back, instead of losing it', async () => {
    void sendChange('p', { kind: 'create', row: task('p') }, () => new Promise((_, no) => setTimeout(() => no(OFFLINE), 8_000)));
    await vi.advanceTimersByTimeAsync(8_000);
    const child = task('c', { parentItemId: 'p' } as Partial<Item>);
    void sendChange('c', { kind: 'create', row: child }, ok, { behind: ['p'] });
    await sendUnsaved();
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(SETTLE_MS + 60_000);
    expect(calls).toEqual(['create p p', 'create c c under p']);
  });

  it('keeps its subtasks behind it, in order', async () => {
    void sendChange('p', { kind: 'create', row: task('p') }, offline);
    await settle();
    const direct = vi.fn(ok);
    void sendChange('c', { kind: 'create', row: task('c') }, direct, { behind: ['p'] });
    expect(direct).not.toHaveBeenCalled();
    await sendUnsaved();
    expect(calls).toEqual(['create p p', 'create c c']);
  });
});

describe('a type switch that got no answer', () => {
  const NONE = new Error('changeItemType: no task row');
  it('that had landed is not an error', async () => {
    const failed = vi.fn();
    sendChange('a', { kind: 'type', from: 'task', to: 'habit', row: task('a', { type: 'habit' } as Partial<Item>) }, offline).catch(failed);
    await settle();
    void sendChange('a', { kind: 'fields', type: 'habit', fields: { title: 'x' } }, ok);
    answers = [NONE];
    await sendUnsaved();
    expect(calls).toEqual(['retype a task habit', 'update a {"title":"x"}']);
    expect(failed).not.toHaveBeenCalled();
  });
});

describe('a type switch with changes around it', () => {
  const habit = task('a', { type: 'habit' } as Partial<Item>);
  it('does not send the fields from before it over the new type', async () => {
    void sendChange('a', fields({ timeBucket: undefined, status: 'completed' }), offline);
    await settle();
    void sendChange('a', { kind: 'type', from: 'task', to: 'habit', row: habit }, ok);
    void sendChange('a', { kind: 'fields', type: 'habit', fields: { title: 'after' } }, ok);
    await sendUnsaved();
    expect(calls).toEqual(['retype a task habit', 'update a {"title":"after"}']);
    expect(unsavedIds().size).toBe(0);
  });

  it('is sent before a delete, which then finds the row under its new type', async () => {
    const remove = vi.spyOn(writers, 'remove');
    void sendChange('a', { kind: 'type', from: 'task', to: 'habit', row: habit }, offline);
    await settle();
    void sendChange('a', { kind: 'live', type: 'habit', live: false }, ok);
    await sendUnsaved();
    expect(calls).toEqual(['retype a task habit', 'remove a']);
    expect(remove).toHaveBeenLastCalledWith('a', 'habit');
    remove.mockRestore();
  });
});

describe('whose change it is', () => {
  it('stops between two writes of one item when the account changes', async () => {
    void sendChange('h', tick('2026-12-23', true), offline);
    void sendChange('h', fields({ title: 'x' }), offline);
    await settle();
    const complete = vi.spyOn(writers, 'complete').mockImplementationOnce(async () => {
      session = 'u2';
    });
    await sendUnsaved();
    expect(calls).toEqual([]);
    session = USER;
    await sendUnsaved();
    expect(calls).toEqual(['update h {"title":"x"}']);
    complete.mockRestore();
  });

  it('is never sent under another account or session', async () => {
    void sendChange('a', fields({ title: 'x' }), offline);
    await settle();
    session = 'u2';
    await sendUnsaved();
    session = null;
    await sendUnsaved();
    user = 'u2';
    session = 'u2';
    resumeUnsaved();
    expect(useUnsaved.getState().waiting).toBe(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toEqual([]);
    user = session = USER;
    await sendUnsaved();
    expect(calls).toHaveLength(1);
  });

  it('is laid over fresh rows for its own account only', async () => {
    void sendChange('a', fields({ title: 'x' }), offline);
    void sendChange('b', live(false), offline);
    void sendChange('n', { kind: 'create', row: task('n') }, offline);
    await settle();
    const fresh = [task('a'), task('b'), task('c')];
    expect(withUnsaved(USER, fresh).map((i) => `${i.id}:${i.title}`)).toEqual(['a:x', 'c:c', 'n:n']);
    expect(withUnsaved('u2', fresh)).toBe(fresh);
  });
});
