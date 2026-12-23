import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Projects, routines, seasons and goals over lib/unsaved-containers.ts, against
 * a small server that holds rows: what was changed while it was silent is kept,
 * goes out once it answers with whatever it points at first, and gives way or
 * not to what another device did meanwhile.
 */
type Kind = 'project' | 'routine' | 'season' | 'goal' | 'item';
type Row = { id: string } & Record<string, unknown>;
const OFFLINE = { message: 'TypeError: Failed to fetch', code: '' };
const LISTS = ['itemIds', 'routineIds'];

const net = { down: false, /** Writes land, and their answers are lost. */ deaf: false };
const tables = {} as Record<Kind, Map<string, { row: Row; deleted: boolean; updatedAt: number }>>;
const log: string[] = [];

const answer = () => {
  if (net.deaf) throw OFFLINE;
};
const named = (row: Row) => String(row.name ?? row.title ?? row.id);
function insert(kind: Kind, row: Row) {
  if (net.down) throw OFFLINE;
  if (tables[kind].has(row.id)) throw { code: '23505', message: `duplicate key value violates "${kind}s_pkey"` };
  if (kind === 'project' && [...tables.project.values()].some((p) => p.row.name === row.name)) {
    throw { code: '23505', message: 'duplicate key value violates "projects_user_id_name_key"' };
  }
  if (kind === 'item' && row.projectId && !tables.project.has(row.projectId as string)) {
    throw { code: '23503', message: 'items_project_id_fkey' };
  }
  log.push(`create ${kind} ${named(row)}`);
  tables[kind].set(row.id, { row: structuredClone(row), deleted: false, updatedAt: Date.now() });
  answer();
}
function update(kind: Kind, id: string, fields: Record<string, unknown>, known?: Record<string, string[]>) {
  if (net.down) throw OFFLINE;
  const at = tables[kind].get(id);
  log.push(`update ${kind} ${Object.keys(fields).join()}`);
  if (!at) return answer();
  if (kind === 'project' && [...tables.project.values()].some((p) => p !== at && p.row.name === fields.name)) {
    throw { code: '23505', message: 'duplicate key value violates "projects_user_id_name_key"' };
  }
  for (const [k, v] of Object.entries(fields)) {
    const was = known?.[k];
    if (LISTS.includes(k) && was) {
      const [mine, held] = [v as string[], at.row[k] as string[]];
      at.row[k] = [
        ...held.filter((m) => !was.includes(m) || mine.includes(m)),
        ...mine.filter((m) => !was.includes(m) && !held.includes(m)),
      ];
    } else at.row[k] = v;
  }
  at.updatedAt = Date.now();
  answer();
}
function live(kind: Kind, id: string, deleted: boolean) {
  if (net.down) throw OFFLINE;
  log.push(`${deleted ? 'delete' : 'restore'} ${kind}`);
  const at = tables[kind].get(id);
  if (at) at.deleted = deleted;
  answer();
}
const liveRows = (kind: Kind) => [...tables[kind].values()].filter((r) => !r.deleted).map((r) => structuredClone(r.row));

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/supabase', () => ({
  createClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: 'user-a' } } } }) } }),
}));
vi.mock('@/lib/db', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/lib/db');
  const mocked: Record<string, unknown> = { ...actual };
  for (const [kind, Name] of [['project', 'Project'], ['routine', 'Routine'], ['season', 'Season'], ['goal', 'Goal']] as const) {
    mocked[`create${Name}`] = vi.fn(async (_u: string, row: Row) => insert(kind, row));
    mocked[`update${Name}`] = vi.fn(async (_u: string, id: string, f: Record<string, unknown>, _c?: unknown, known?: Record<string, string[]>) =>
      update(kind, id, f, known));
    mocked[`delete${Name}`] = vi.fn(async (_u: string, id: string) => live(kind, id, true));
    mocked[`restore${Name}`] = vi.fn(async (_u: string, id: string) => live(kind, id, false));
  }
  mocked.renameContainerMembers = vi.fn(async (_u: string, id: string, name: string) => {
    if (net.down) throw OFFLINE;
    for (const { row } of tables.item.values()) if (row.projectId === id) row.project = name;
  });
  mocked.findLiveProjectByName = vi.fn(async (_u: string, name: string, _c: unknown, except?: string) => {
    if (net.down) throw OFFLINE;
    return liveRows('project').find((p) => p.id !== except && String(p.name).toLowerCase() === name.toLowerCase()) ?? null;
  });
  mocked.createItem = vi.fn(async (_u: string, row: Row) => insert('item', row));
  mocked.updateItem = vi.fn(async (id: string, _t: string, f: Record<string, unknown>) => update('item', id, f));
  mocked.deleteItem = vi.fn(async (id: string) => live('item', id, true));
  const read = (kind: Kind, ids: string[]) => {
    if (net.down) throw OFFLINE;
    return ids.flatMap((id) => (tables[kind].has(id) ? [structuredClone(tables[kind].get(id)!)] : []));
  };
  mocked.fetchItemsAnyState = vi.fn(async (_u: string, ids: string[]) =>
    read('item', ids).map(({ row, ...rest }) => ({ item: row, ...rest })));
  mocked.fetchContainersAnyState = vi.fn(async (_u: string, kind: Kind, ids: string[]) =>
    new Map(read(kind, ids).map((r) => [r.row.id, r])));
  mocked.loadPlannerData = vi.fn(async () => {
    if (net.down) throw OFFLINE;
    return {
      items: liveRows('item'), projects: liveRows('project'), routines: liveRows('routine'),
      seasons: liveRows('season'), goals: liveRows('goal'), itemTypes: [],
    };
  });
  return mocked;
});
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/planner-snapshot', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@/lib/planner-snapshot')),
  readPlannerSnapshot: vi.fn(async () => null),
  markPreviewPending: vi.fn(),
}));

import { toast } from 'sonner';
import { catchUpPlanner, usePlannerStore } from '@/lib/planner-store';
import { clearUnsaved, sendUnsaved, SETTLE_MS, unsavedIds, useUnsaved } from '@/lib/unsaved';
import { adoptContainers, mergeLists, type ContainerEntry } from '@/lib/unsaved-containers';
import { clearPreviewIntents, usePreviewIntents } from '@/lib/preview-intents';
import * as db from '@/lib/db';

const A = 'user-a';
const store = () => usePlannerStore.getState();
const flush = async () => {
  for (let i = 0; i < 80; i++) await Promise.resolve();
};
const put = (kind: Kind, row: Row, updatedAt = 0) => tables[kind].set(row.id, { row, deleted: false, updatedAt });
const held = (kind: Kind, id: string) => tables[kind].get(id)!.row;
/** Another device writes. */
const elsewhere = (kind: Kind, id: string, fields: Record<string, unknown>, updatedAt = Date.now() + 60_000) => {
  Object.assign(tables[kind].get(id)!.row, fields);
  tables[kind].get(id)!.updatedAt = updatedAt;
};
const item = (id: string, over: Record<string, unknown> = {}): Row =>
  ({ id, type: 'task', title: id, status: 'pending', order: 0, completedDates: [], skippedDates: [], isScheduled: false, ...over });
const reload = async () => {
  store().clearStore();
  store().identifyUser(A);
  await store().initializeStore(A);
};
const comeBack = async () => {
  net.down = net.deaf = false;
  await sendUnsaved();
  await flush();
};
const notes = () => usePreviewIntents.getState().lastReplay?.skipped ?? [];

beforeEach(async () => {
  net.down = net.deaf = false;
  for (const kind of ['project', 'routine', 'season', 'goal', 'item'] as const) tables[kind] = new Map();
  put('item', item('a', { project: 'Work', projectId: 'p1' }));
  put('item', item('b'));
  put('item', item('c'));
  put('project', { id: 'p1', name: 'Work', emoji: 'x' });
  put('project', { id: 'p2', name: 'Home', emoji: 'y' });
  put('routine', { id: 'r1', name: 'Morning', itemIds: ['a'] });
  put('season', { id: 's1', name: 'Summer', state: 'auto', itemIds: [], routineIds: ['r1'] });
  put('goal', { id: 'g1', name: 'Learn', state: 'active', memberIds: ['a'], milestoneIds: ['b'], checkinIds: [] });
  clearUnsaved();
  clearPreviewIntents();
  await reload();
  log.length = 0;
  vi.mocked(toast).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  clearUnsaved();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('while the server is silent', () => {
  it('keeps a change to each kind through a load, and sends it once', async () => {
    net.down = true;
    store().updateProject('p1', { name: 'Play' });
    store().updateRoutine('r1', { name: 'Dawn', itemIds: ['a', 'b'] });
    store().setSeasonState('s1', 'paused');
    store().removeGoal('g1');
    await flush();
    expect(useUnsaved.getState().waiting).toBe(4);

    net.down = false;
    await reload();
    expect(store().projects.find((p) => p.id === 'p1')!.name).toBe('Play');
    expect(store().items.find((i) => i.id === 'a')!.project).toBe('Play');
    expect(store().routines[0]).toMatchObject({ name: 'Dawn', itemIds: ['a', 'b'] });
    expect(store().seasons[0].state).toBe('paused');
    expect(store().goals).toEqual([]);

    await comeBack();
    expect(log.sort()).toEqual(['delete goal', 'update project name', 'update routine name,itemIds', 'update season state']);
    expect(held('item', 'a').project).toBe('Play');
    expect(held('routine', 'r1').itemIds).toEqual(['a', 'b']);
    expect(unsavedIds().size).toBe(0);
    expect(useUnsaved.getState().waiting).toBe(0);
  });

  it('sends a new project before what is filed in it, and a new routine after what it holds', async () => {
    net.down = true;
    const project = store().addProject('New', 'z')!;
    const added = store().addTask({ title: 'In it', project: 'New' } as never, { routineIds: ['r1'], goalIds: ['g1'] });
    const routine = store().addRoutine({ name: 'Evening', itemIds: [added] } as never, { seasonIds: ['s1'] });
    await flush();
    await comeBack();
    expect(unsavedIds().size).toBe(0);
    expect(log.slice(0, 2)).toEqual(['create project New', 'create item In it']);
    expect(held('item', added)).toMatchObject({ project: 'New', projectId: project });
    expect(held('routine', 'r1').itemIds).toEqual(['a', added]);
    expect(held('routine', routine).itemIds).toEqual([added]);
    expect(held('season', 's1').routineIds).toEqual(['r1', routine]);
    expect(held('goal', 'g1').memberIds).toEqual(['a', added]);
  });

  it('does not send an item filed into a project that still has to be saved', async () => {
    net.down = true;
    store().addProject('New', 'z');
    await flush();
    vi.mocked(db.createProject).mockRejectedValue(OFFLINE);
    net.down = false;
    store().setItemsProject(['b'], 'New');
    await flush();
    await sendUnsaved();
    expect(log).toEqual([]);
    vi.mocked(db.createProject).mockImplementation(async (_u, row) => insert('project', row as unknown as Row));
    await comeBack();
    expect(held('item', 'b').project).toBe('New');
  });

  it('files under the name a project has by the time it goes out', async () => {
    net.down = true;
    store().setItemsProject(['b'], 'Work');
    store().updateProject('p1', { name: 'Play' });
    await flush();
    await comeBack();
    expect(held('item', 'b')).toMatchObject({ projectId: 'p1', project: 'Play' });
  });

  it('keeps both of two quick changes to one list, whichever fails first', async () => {
    net.down = true;
    store().setItemsCollected(['b'], 'routine', 'r1', true);
    store().setItemsCollected(['c'], 'routine', 'r1', true);
    await flush();
    await comeBack();
    expect(held('routine', 'r1').itemIds).toEqual(['a', 'b', 'c']);
  });

  it('sends an undone change as it was put back', async () => {
    net.down = true;
    store().updateRoutine('r1', { name: 'Dawn' });
    await flush();
    store().undo();
    await flush();
    await comeBack();
    expect(held('routine', 'r1').name).toBe('Morning');
    expect(notes()).toEqual([]);
  });

  it('never makes a container that was made and deleted come back', async () => {
    net.down = true;
    const id = store().addGoal({ name: 'Brief', state: 'active', memberIds: [], milestoneIds: [], checkinIds: [] } as never);
    await flush();
    store().removeGoal(id);
    await flush();
    await comeBack();
    expect(liveRows('goal').map((g) => g.id)).toEqual(['g1']);
  });

  it('keeps an insert whose answer was lost, and changes it instead of making it twice', async () => {
    net.deaf = true;
    const id = store().addRoutine({ name: 'Evening', itemIds: [] } as never);
    await flush();
    net.down = true;
    store().updateRoutine(id, { name: 'Night', itemIds: ['c'] });
    await flush();
    await comeBack();
    expect(tables.routine.size).toBe(2);
    expect(held('routine', id)).toMatchObject({ name: 'Night', itemIds: ['c'] });
    expect(unsavedIds().size).toBe(0);
  });
});

describe('another device meanwhile', () => {
  it('adds to one list from both', async () => {
    net.down = true;
    store().setItemsCollected(['b'], 'routine', 'r1', true);
    store().setItemsGoal(['c'], 'g1', true);
    await flush();
    elsewhere('routine', 'r1', { itemIds: ['a', 'c'] });
    elsewhere('goal', 'g1', { memberIds: [], milestoneIds: ['a', 'b'] });
    await comeBack();
    expect(held('routine', 'r1').itemIds).toEqual(['a', 'c', 'b']);
    expect(held('goal', 'g1')).toMatchObject({ memberIds: ['c'], milestoneIds: ['a', 'b'] });
    expect(store().routines[0].itemIds).toEqual(['a', 'c', 'b']);
    expect(notes()).toEqual([]);
  });

  it('lets a later rename there stand, here and on the items, and offers ours back', async () => {
    net.down = true;
    store().updateProject('p1', { name: 'Play' });
    await flush();
    elsewhere('project', 'p1', { name: 'Office' });
    await comeBack();
    expect(held('project', 'p1').name).toBe('Office');
    expect(store().projects.find((p) => p.id === 'p1')!.name).toBe('Office');
    expect(store().items.find((i) => i.id === 'a')!.project).toBe('Office');
    expect(notes()).toMatchObject([{ itemId: 'p1', what: 'rename', reason: 'changed', title: 'Office', container: true }]);
    notes()[0].useMine!();
    await flush();
    expect(held('project', 'p1').name).toBe('Play');
  });

  it('puts ours over an earlier change there, and takes what only they changed', async () => {
    net.down = true;
    store().updateRoutine('r1', { name: 'Dawn' });
    await flush();
    elsewhere('routine', 'r1', { name: 'Early', icon: 'sun' }, Date.now() - 60_000);
    await comeBack();
    expect(held('routine', 'r1')).toMatchObject({ name: 'Dawn', icon: 'sun' });
    expect(store().routines[0]).toMatchObject({ name: 'Dawn', icon: 'sun' });
  });

  it('keeps both sets of notes', async () => {
    elsewhere('routine', 'r1', { notes: 'one' }, 0);
    await reload();
    net.down = true;
    store().updateRoutine('r1', { notes: 'one\nmine' });
    await flush();
    elsewhere('routine', 'r1', { notes: 'theirs\none' });
    await comeBack();
    expect(held('routine', 'r1').notes).toBe('theirs\none\nmine');
  });

  it('leaves a container deleted there deleted, and says so', async () => {
    net.down = true;
    store().updateGoal('g1', { name: 'Study' });
    await flush();
    tables.goal.get('g1')!.deleted = true;
    await comeBack();
    expect(store().goals).toEqual([]);
    expect(tables.goal.get('g1')!.deleted).toBe(true);
    expect(notes()).toMatchObject([{ itemId: 'g1', reason: 'gone', title: 'Study' }]);
    store().undo();
    expect(store().goals).toEqual([]);
  });

  it('gives a new project another name when theirs has it, in any case', async () => {
    net.down = true;
    const id = store().addProject('Garden', 'z')!;
    store().addTask({ title: 'Dig', project: 'Garden' } as never);
    await flush();
    put('project', { id: 'p9', name: 'garden', emoji: 'g' });
    await comeBack();
    expect(held('project', id).name).toBe('Garden 2');
    expect(store().items.find((i) => i.title === 'Dig')).toMatchObject({ project: 'Garden 2', projectId: id });
    expect([...tables.item.values()].find((r) => r.row.title === 'Dig')!.row.project).toBe('Garden 2');
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('puts the old name back when the new one is taken, and keeps the rest of the change', async () => {
    net.down = true;
    store().updateProject('p1', { name: 'Shed', emoji: 'q' });
    await flush();
    put('project', { id: 'p9', name: 'Shed', emoji: 'g' });
    await comeBack();
    expect(held('project', 'p1')).toMatchObject({ name: 'Work', emoji: 'q' });
    expect(store().projects.find((p) => p.id === 'p1')).toMatchObject({ name: 'Work', emoji: 'q' });
    expect(store().items.find((i) => i.id === 'a')!.project).toBe('Work');
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(unsavedIds().size).toBe(0);
  });
});

describe('a catch-up', () => {
  it('does not take back a change that waits, and takes the rest', async () => {
    net.down = true;
    store().updateProject('p1', { name: 'Play' });
    await flush();
    net.down = false;
    elsewhere('project', 'p1', { emoji: 'e' });
    elsewhere('project', 'p2', { name: 'House' });
    await catchUpPlanner();
    expect(store().projects.map((p) => p.name)).toEqual(['Play', 'House']);
  });

  it('does not put back a value saved while its read was out', async () => {
    let read!: () => void;
    const data = await db.loadPlannerData(A, async () => ({}) as never);
    vi.mocked(db.loadPlannerData).mockImplementationOnce(() => new Promise((r) => (read = () => r(data))));
    const catching = catchUpPlanner();
    store().updateRoutine('r1', { name: 'Dawn' });
    await flush();
    read();
    await catching;
    expect(store().routines[0].name).toBe('Dawn');
    await catchUpPlanner();
    expect(store().routines[0].name).toBe('Dawn');
  });
});

describe('a write that landed and was not heard', () => {
  /** The first change lands without an answer; the second is made with no network. */
  const twice = async (first: () => void, second: () => void) => {
    net.deaf = true;
    first();
    await flush();
    net.down = true;
    second();
    await flush();
    await comeBack();
    expect(unsavedIds().size).toBe(0);
    expect(notes()).toEqual([]);
  };

  it('does not bring back a member taken out since, or lose one put back', async () => {
    await twice(
      () => store().setItemsCollected(['b'], 'routine', 'r1', true),
      () => store().setItemsCollected(['b'], 'routine', 'r1', false),
    );
    expect(held('routine', 'r1').itemIds).toEqual(['a']);
    expect(store().routines[0].itemIds).toEqual(['a']);
    await twice(
      () => store().setItemsCollected(['a'], 'routine', 'r1', false),
      () => store().setItemsCollected(['a'], 'routine', 'r1', true),
    );
    expect(held('routine', 'r1').itemIds).toEqual(['a']);
    await twice(() => store().setItemsGoal(['c'], 'g1', true), () => store().undo());
    expect(held('goal', 'g1').memberIds).toEqual(['a']);
  });

  it('is not taken for another device', async () => {
    await twice(() => store().updateRoutine('r1', { name: 'Dawn', notes: 'one' }), () => store().updateRoutine('r1', { name: 'Dusk', notes: 'two' }));
    expect(held('routine', 'r1')).toMatchObject({ name: 'Dusk', notes: 'two' });
  });

  it('takes a member out again while the write that put it in is out', async () => {
    net.down = true;
    store().setItemsCollected(['b'], 'routine', 'r1', true);
    await flush();
    net.down = false;
    vi.mocked(db.updateRoutine).mockImplementationOnce(async (_u, id, f, _c, known) => {
      store().setItemsCollected(['b'], 'routine', 'r1', false);
      update('routine', id, f as never, known as never);
    });
    await sendUnsaved();
    await comeBack();
    expect(held('routine', 'r1').itemIds).toEqual(['a']);
  });

  it('keeps the name a project was given', async () => {
    net.down = true;
    const id = store().addProject('Garden', 'z')!;
    await flush();
    put('project', { id: 'p9', name: 'Garden', emoji: 'g' });
    net.down = false;
    net.deaf = true;
    await sendUnsaved();
    await comeBack();
    expect(held('project', id).name).toBe('Garden 2');
    expect(store().projects.find((p) => p.id === id)!.name).toBe('Garden 2');
    expect(toast.error).not.toHaveBeenCalled();
  });
});

it('undoes only its own change after a merge', async () => {
  net.down = true;
  store().setItemsCollected(['b'], 'routine', 'r1', true);
  await flush();
  elsewhere('routine', 'r1', { itemIds: ['a', 'c'] });
  await comeBack();
  store().undo();
  await flush();
  expect(held('routine', 'r1').itemIds).toEqual(['a', 'c']);
});

it('puts both of two tabs’ additions in', async () => {
  const left = (id: string, at: number): ContainerEntry => ({
    id: 'r1', userId: A, container: 'routine', since: at, notBefore: 0,
    fields: { itemIds: ['a', id] }, at: { 'field:itemIds': at }, known: { itemIds: [['a']] },
  });
  adoptContainers(A, [left('b', 5), left('c', 6)]);
  await comeBack();
  expect(held('routine', 'r1').itemIds).toEqual(['a', 'c', 'b']);

  store().updateRoutine('r1', { itemIds: ['a', 'c'] });
  await flush();
  // Older than what this tab has saved since, and about another member.
  adoptContainers(A, [left('b', 7)]);
  await comeBack();
  expect(held('routine', 'r1').itemIds).toEqual(['a', 'c', 'b']);
});

it('does not hold up everything behind projects that keep failing', async () => {
  net.down = true;
  for (const name of ['X', 'Y', 'Z']) store().addProject(name, 'z');
  store().updateTask('b', { title: 'Renamed' });
  store().updateProject('p1', { emoji: 'q' });
  await flush();
  vi.mocked(db.createProject).mockRejectedValue({ code: '57014', message: 'canceling statement due to statement timeout' });
  net.down = false;
  await sendUnsaved();
  expect(held('item', 'b').title).toBe('Renamed');
  await sendUnsaved();
  expect(held('project', 'p1').emoji).toBe('q');
  vi.mocked(db.createProject).mockImplementation(async (_u, row) => insert('project', row as unknown as Row));
  await comeBack();
  expect(unsavedIds().size).toBe(0);
});

it('sends what it cannot weigh when the rows will never be read', async () => {
  net.down = true;
  store().updateRoutine('r1', { name: 'Dawn' });
  await flush();
  net.down = false;
  vi.mocked(db.fetchContainersAnyState).mockRejectedValueOnce({ code: '42501', message: 'permission denied' });
  await sendUnsaved();
  expect(held('routine', 'r1').name).toBe('Dawn');
});

it('says nothing of a rename on something deleted here, or of a stamp that is the server’s', async () => {
  net.down = true;
  store().updateRoutine('r1', { name: 'Dawn' });
  store().removeRoutine('r1');
  store().setSeasonState('s1', 'paused');
  store().removeSeason('s1');
  store().undo();
  await flush();
  elsewhere('routine', 'r1', { name: 'Early' });
  elsewhere('season', 's1', { icon: 'sun', updatedAt: '2030-01-01T00:00:00Z' });
  await comeBack();
  expect(notes()).toEqual([]);
  expect(tables.routine.get('r1')!.deleted).toBe(true);
});

it('gives a name up before another takes it, and refuses one that differs only in case', async () => {
  net.down = true;
  const id = store().addProject('N', 'z')!;
  store().updateProject('p1', { name: 'Play' });
  store().updateProject(id, { name: 'Work' });
  store().updateProject('p2', { name: 'shed' });
  await flush();
  put('project', { id: 'p9', name: 'Shed', emoji: 'g' });
  await comeBack();
  expect([held('project', 'p1').name, held('project', id).name, held('project', 'p2').name]).toEqual(['Play', 'Work', 'Home']);
});

it('leaves a new name alone when the one it was made under turns out to be taken', async () => {
  net.down = true;
  const id = store().addProject('Garden', 'z')!;
  await flush();
  put('project', { id: 'p9', name: 'Garden', emoji: 'g' });
  net.down = false;
  vi.mocked(db.createProject).mockImplementationOnce(async (_u, row) => {
    store().updateProject(id, { name: 'Yard' });
    insert('project', row as unknown as Row);
  });
  await sendUnsaved();
  await comeBack();
  expect(held('project', id).name).toBe('Yard');
  expect(store().projects.find((p) => p.id === id)!.name).toBe('Yard');
});

it('waits out a write that may still land before sending anything newer', async () => {
  vi.useFakeTimers();
  vi.mocked(db.updateRoutine).mockImplementationOnce(
    () => new Promise((_, reject) => setTimeout(() => reject(OFFLINE), 3_000)),
  );
  store().updateRoutine('r1', { name: 'Dawn' });
  await vi.advanceTimersByTimeAsync(3_000);
  await sendUnsaved();
  expect(log).toEqual([]);
  await vi.advanceTimersByTimeAsync(SETTLE_MS + 5_000);
  expect(held('routine', 'r1').name).toBe('Dawn');
});

describe('mergeLists', () => {
  it('keeps our order with their additions after it, and our removals', () => {
    expect(mergeLists('routine', { itemIds: ['c', 'a'] }, { itemIds: [['a', 'b', 'c']] }, { itemIds: ['a', 'b', 'c', 'd'] }))
      .toEqual({ itemIds: ['c', 'a', 'd'] });
  });
  it('leaves an item in one list of a goal', () => {
    expect(
      mergeLists('goal', { memberIds: [], milestoneIds: ['a'] }, { memberIds: [['a']], milestoneIds: [[]] }, { memberIds: [], milestoneIds: [], checkinIds: ['a'] }),
    ).toEqual({ memberIds: [], milestoneIds: ['a'], checkinIds: [] });
  });
});
