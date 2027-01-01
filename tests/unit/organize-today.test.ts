import { describe, expect, it } from 'vitest';
import {
  organizeToday,
  routineRestFact,
  seasonFact,
  type OrganizeTodayInput,
} from '@/lib/organize-today';
import { deriveDayItems } from '@/lib/day-items';
import { inactiveItemIdsOn } from '@/lib/active';
import type { Goal, HabitItem, Item, Project, Routine, Season, Task } from '@/lib/planner-types';

/** A Tuesday. */
const TODAY = '2026-03-10';
const TZ = 'UTC';

const task = (over: Partial<Item> & { id: string }) =>
  ({
    type: 'task',
    title: over.id,
    status: 'pending',
    isScheduled: false,
    order: 0,
    completedDates: [],
    timeBucket: 'anytime',
    ...over,
  }) as Item;

const habit = (over: Partial<Item> & { id: string }) =>
  ({
    type: 'habit',
    title: over.id,
    streak: 0,
    status: 'pending',
    completedDates: [],
    skippedDates: [],
    dailyCounts: {},
    repeatFrequency: 'daily',
    timeBucket: 'anytime',
    ...over,
  }) as Item;

const project = (name: string, over: Partial<Project> = {}) =>
  ({ id: `p-${name}`, name, emoji: '', ...over }) as Project;
const routine = (id: string, itemIds: string[], over: Partial<Routine> = {}) =>
  ({ id, name: id, itemIds, ...over }) as Routine;
const season = (id: string, over: Partial<Season> = {}) =>
  ({ id, name: id, state: 'active', itemIds: [], routineIds: [], ...over }) as Season;
const goal = (id: string, over: Partial<Goal> = {}) =>
  ({ id, name: id, state: 'active', memberIds: [], milestoneIds: [], checkinIds: [], ...over }) as Goal;

/** Today's day list from the real pipeline, as the page derives it. */
function build(over: Partial<Omit<OrganizeTodayInput, 'day'>> & { items: Item[] }) {
  const items = over.items;
  const routines = over.routines ?? [];
  const seasons = over.seasons ?? [];
  const projects = over.projects ?? [];
  const inactive = inactiveItemIdsOn(items, TODAY, { userTimezone: TZ, routines, seasons });
  const day = deriveDayItems({
    tasks: items.filter((i) => i.type !== 'habit') as unknown as Task[],
    habits: items.filter((i) => i.type === 'habit') as unknown as HabitItem[],
    projects: [...projects],
    dateStr: TODAY,
    timezone: TZ,
    typeFilter: 'all',
    showCompletedTasks: true,
    inactiveItemIds: inactive,
  });
  return organizeToday({
    day,
    routines,
    seasons,
    projects,
    goals: [],
    inactive,
    todayStr: TODAY,
    tz: TZ,
    timeFormat: '12h',
    ...over,
  });
}

const names = (entries: { name: string }[]) => entries.map((e) => e.name);

describe('organizeToday: routines', () => {
  it('a routine with habits due and undone is moving, next in routine order', () => {
    const items = [
      habit({ id: 'a', title: 'Stretch', completedDates: [TODAY] }),
      habit({ id: 'b', title: 'Pimsleur', duration: 30 }),
      habit({ id: 'c', title: 'Flashcards' }),
    ];
    const { moving, rest } = build({ items, routines: [routine('Chinese', ['a', 'b', 'c'])] });
    expect(rest).toEqual([]);
    expect(moving).toHaveLength(1);
    expect(moving[0]).toMatchObject({ kind: 'routine', sub: 'Pimsleur', trail: '1 of 3' });
  });

  it('all done today goes to Everything else as "Done today"', () => {
    const items = [habit({ id: 'a', completedDates: [TODAY] })];
    const { moving, rest } = build({ items, routines: [routine('R', ['a'])] });
    expect(moving).toEqual([]);
    expect(rest[0]).toMatchObject({ fact: 'Done today' });
    expect(rest[0].sub).toBeUndefined();
  });

  it('a skip is neither due nor done', () => {
    const items = [habit({ id: 'a', skippedDates: [TODAY] }), habit({ id: 'b' })];
    const { moving } = build({ items, routines: [routine('R', ['a', 'b'])] });
    expect(moving[0].trail).toBe('0 of 1');
  });

  it('not due today says its usual time alone', () => {
    const items = [
      habit({ id: 'a', repeatFrequency: 'custom', repeatDays: [0] } as Partial<Item> & { id: string }),
      habit({ id: 'b', repeatFrequency: 'custom', repeatDays: [0] } as Partial<Item> & { id: string }),
    ];
    const { rest } = build({ items, routines: [routine('R', ['a', 'b'], { usualTime: '07:00' })] });
    expect(rest[0].fact).toBe('7:00 am');
  });

  it('a paused routine is not listed', () => {
    const items = [habit({ id: 'a' })];
    const { moving, rest } = build({
      items,
      routines: [routine('R', ['a'], { pausedAt: '2026-03-01T00:00:00Z' } as Partial<Routine>)],
    });
    expect([...moving, ...rest]).toEqual([]);
  });

  it('routineRestFact words mixed members as items, and an empty routine before its time', () => {
    expect(routineRestFact(undefined, [task({ id: 'x' }), habit({ id: 'y' })])).toBe('2 items');
    expect(routineRestFact(undefined, [habit({ id: 'y' })])).toBe('1 habit');
    expect(routineRestFact(undefined, [])).toBe('Nothing in it yet');
    expect(routineRestFact('7:00 am', [])).toBe('Nothing in it yet');
  });
});

describe('organizeToday: projects', () => {
  it('an open member on today is moving, first by time, with a count when more than one', () => {
    const items = [
      task({ id: 't1', title: 'Wrap the presents', project: 'Christmas', startDate: TODAY, startTime: '14:00' }),
      task({ id: 't2', title: 'Cards', project: 'christmas', startDate: TODAY }),
      task({ id: 't3', title: 'Later', project: 'Christmas', startDate: '2026-03-20' }),
    ];
    const { moving } = build({ items, projects: [project('Christmas')] });
    expect(moving[0]).toMatchObject({ name: 'Christmas', sub: 'Wrap the presents', trail: '2 today' });
  });

  it('a block landing today makes it moving', () => {
    const p = project('Writing', { startTime: '18:00', duration: 60, timeBucket: 'evening', repeatFrequency: 'daily' });
    const { moving } = build({ items: [], projects: [p] });
    expect(moving[0]).toMatchObject({ sub: 'Block 6pm–7pm' });
    expect(moving[0].trail).toBeUndefined();
  });

  it('rest counts open one-offs, not done ones or habits', () => {
    const items = [
      task({ id: 'a', project: 'Health' }),
      task({ id: 'b', project: 'Health' }),
      task({ id: 'c', project: 'Health', status: 'completed' }),
      habit({ id: 'h', project: 'Health', repeatFrequency: 'custom', repeatDays: [0] } as Partial<Item> & { id: string }),
    ];
    const { rest } = build({ items, projects: [project('Health'), project('Empty')] });
    expect(rest.find((e) => e.name === 'Health')?.fact).toBe('2 open');
    expect(rest.find((e) => e.name === 'Empty')?.fact).toBeUndefined();
  });

  it('a done task on today does not make it moving', () => {
    const items = [task({ id: 'a', project: 'P', startDate: TODAY, status: 'completed' })];
    const { moving } = build({ items, projects: [project('P')] });
    expect(moving).toEqual([]);
  });
});

describe('organizeToday: goals', () => {
  it('a milestone on today is moving with progress', () => {
    const items = [
      task({ id: 'm1', title: '5K', status: 'completed' }),
      task({ id: 'm2', title: 'Tempo run', startDate: TODAY }),
      task({ id: 'm3', title: 'Half', startDate: '2026-04-14' }),
    ];
    const { moving } = build({ items, goals: [goal('Run', { milestoneIds: ['m1', 'm2', 'm3'] })] });
    expect(moving[0]).toMatchObject({ kind: 'goal', sub: 'Tempo run', trail: '1 of 3' });
  });

  it('rest says how far along, or its date with no milestones; ended goals are not listed', () => {
    const items = [task({ id: 'm', title: '10K', startDate: '2026-03-25' })];
    const { rest } = build({
      items,
      goals: [
        goal('Run', { milestoneIds: ['m'], targetOn: '2026-04-14' }),
        goal('Trip', { targetOn: '2026-05-01' }),
        goal('Old', { state: 'achieved' }),
      ],
    });
    expect(names(rest)).toEqual(['Run', 'Trip']);
    expect(rest[0]).toMatchObject({ trail: '0 of 1' });
    expect(rest[1]).toMatchObject({ fact: 'May 1' });
    expect(rest[1].trail).toBeUndefined();
  });
});

describe('organizeToday: seasons and order', () => {
  it('lists on and upcoming seasons, never off or over ones', () => {
    const seasons = [
      season('Winter', { state: 'auto', startsOn: '2026-01-01', endsOn: '2026-03-20' }),
      season('Summer', { state: 'auto', startsOn: '2026-06-01' }),
      season('Off', { state: 'paused' }),
      season('Over', { state: 'auto', endsOn: '2026-02-01' }),
      season('Always', { state: 'active' }),
    ];
    const { moving, rest } = build({ items: [], seasons });
    expect(moving).toEqual([]);
    expect(rest.map((e) => [e.name, e.fact])).toEqual([
      ['Always', 'On'],
      ['Summer', 'Starts Jun 1'],
      ['Winter', 'Until Mar 20'],
    ]);
  });

  it('seasonFact reads an always-on auto season as On', () => {
    expect(seasonFact(season('S', { state: 'auto' }), TODAY)).toBe('On');
  });

  it('moving is by time of day, untimed last; rest is by kind then name', () => {
    const items = [
      habit({ id: 'a' }),
      task({ id: 't', project: 'Zed', startDate: TODAY, startTime: '09:00' }),
      task({ id: 'u', project: 'Alpha', startDate: TODAY }),
      task({ id: 'o', project: 'Beta' }),
    ];
    const { moving, rest } = build({
      items,
      routines: [routine('Morning', ['a'], { usualTime: '07:00' })],
      projects: [project('Zed'), project('Alpha'), project('Beta')],
      seasons: [season('Spring')],
      goals: [goal('Aim')],
    });
    expect(names(moving)).toEqual(['Morning', 'Zed', 'Alpha']);
    expect(rest.map((e) => e.kind)).toEqual(['goal', 'project', 'season']);
  });
});
