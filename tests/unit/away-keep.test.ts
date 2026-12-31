import { describe, expect, it } from 'vitest';

import { EMPTY_KEEP } from '@/lib/away';
import { groupState, keepGroup, keepGroups, keepItem, keepNames, sameKeep } from '@/lib/away-keep';
import type { Item, Routine } from '@/lib/planner-types';

const habit = (id: string, project?: string) =>
  ({ type: 'habit', id, title: id, status: 'pending', repeatFrequency: 'daily', project }) as unknown as Item;
const routine = (id: string, itemIds: string[]) => ({ id, name: id, itemIds }) as unknown as Routine;

// b is in both routines and in Home; "work" and "Work" are one project.
const items = [habit('d'), habit('c', 'work'), habit('b', 'Home'), habit('a'), habit('e', 'Work')];
const routines = [routine('am', ['b', 'a', 'a-task']), routine('pm', ['b']), routine('empty', [])];
const { groups, loose } = keepGroups(items, routines);
const by = (name: string) => groups.find((g) => g.name === name)!;
const states = (keep: typeof EMPTY_KEEP) => Object.fromEntries(groups.map((g) => [g.name, groupState(g, keep, routines).state]));

describe('the "Doesn\'t pause" list', () => {
  it('groups by routine, then project folding case, then the rest', () => {
    expect(groups.map((g) => [g.name, g.items.map((i) => i.id)])).toEqual([
      ['am', ['b', 'a']],
      ['pm', ['b']],
      ['empty', []],
      ['Home', ['b']],
      ['work', ['c', 'e']],
    ]);
    expect(loose.map((i) => i.id)).toEqual(['d']);
  });

  it('ticks a routine as itself and a project as its habits', () => {
    const am = keepGroup(EMPTY_KEEP, by('am'), true, routines);
    expect(am).toEqual({ ...EMPTY_KEEP, routineIds: ['am'] });
    expect(states(am)).toEqual({ am: 'on', pm: 'on', empty: 'off', Home: 'on', work: 'off' });
    expect(keepGroup(EMPTY_KEEP, by('work'), true, routines).itemIds).toEqual(['c', 'e']);
    expect(states(keepItem(EMPTY_KEEP, 'c', true, routines)).work).toBe('some');
  });

  it('unticks a habit wherever a routine holds it, and keeps that routine\'s other members', () => {
    const both = { ...EMPTY_KEEP, routineIds: ['am', 'pm'] };
    expect(keepItem(both, 'b', false, routines)).toEqual({ ...EMPTY_KEEP, itemIds: ['a', 'a-task'] });
    // Unticking a group always leaves its box empty, whatever else kept its habits.
    for (const name of ['am', 'pm', 'Home']) {
      expect(states(keepGroup(both, by(name), false, routines))[name]).toBe('off');
    }
    const empty = keepGroup(EMPTY_KEEP, by('empty'), true, routines);
    expect(states(empty).empty).toBe('on');
    expect(keepGroup(empty, by('empty'), false, routines)).toEqual(EMPTY_KEEP);
  });

  it('names a whole routine or project once, and single habits by title', () => {
    expect(keepNames({ ...EMPTY_KEEP, routineIds: ['am'], itemIds: ['d'] }, items, routines)).toEqual(['am', 'd']);
    expect(keepNames({ ...EMPTY_KEEP, itemIds: ['c', 'e', 'b'] }, items, routines)).toEqual(['work', 'b']);
  });

  it('reads the same list in another order as unchanged', () => {
    expect(sameKeep({ ...EMPTY_KEEP, itemIds: ['a', 'b'] }, { ...EMPTY_KEEP, itemIds: ['b', 'a'] })).toBe(true);
    expect(sameKeep({ ...EMPTY_KEEP, itemIds: ['a'] }, { ...EMPTY_KEEP, itemIds: ['b'] })).toBe(false);
  });
});
