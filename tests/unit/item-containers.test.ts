import { describe, it, expect } from 'vitest';
import { itemContainers, type ItemContainerSources } from '@/lib/item-containers';

/** The containers an item is in, as the item menu and the item panel's path line list them. */
const src = (over: Partial<ItemContainerSources> = {}): ItemContainerSources => ({
  projects: [{ id: 'p1', name: 'Work' }],
  routines: [
    { id: 'r1', name: 'Mornings', itemIds: ['a'] },
    { id: 'r2', name: 'Evenings', itemIds: ['b'] },
  ],
  seasons: [{ id: 's1', name: 'Winter term', itemIds: ['a'] }],
  goals: [{ id: 'g1', name: 'Half marathon', memberIds: [], milestoneIds: ['a'], checkinIds: [] }],
  show: { routines: true, seasons: true, goals: true },
  ...over,
});

describe('itemContainers', () => {
  it('lists project, routines, goals, then seasons, each once', () => {
    expect(itemContainers({ id: 'a', project: 'work' }, src()).map((c) => `${c.kind}:${c.id}`)).toEqual([
      'project:p1',
      'routine:r1',
      'goal:g1',
      'season:s1',
    ]);
  });

  it('leaves out a kind whose extension is off', () => {
    const out = itemContainers({ id: 'a', project: 'Work' }, src({ show: { routines: false, seasons: false, goals: false } }));
    expect(out.map((c) => c.kind)).toEqual(['project']);
  });

  it('names no project that does not exist, and nothing for a loose item', () => {
    expect(itemContainers({ id: 'z', project: 'Gone' }, src())).toEqual([]);
    expect(itemContainers({ id: 'z' }, src())).toEqual([]);
  });
});
