import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));

import { seasonsAsleepOn } from '@/components/planner/planner-bands';
import type { Item, Season } from '@dsul/types';

/**
 * A season that is off keeps its place in the planner's season band, asleep,
 * saying how many things it alone is holding on the day (Kirby's pick B,
 * 2026-12-10). This is the count behind that chip.
 */

const D = '2026-09-02';
const season = (over: Partial<Season> = {}): Season => ({
  id: 's', name: 'Devlog', state: 'paused', itemIds: [], routineIds: [], ...over,
});
const task = (id: string): Item =>
  ({ type: 'task', id, title: id, status: 'pending', isScheduled: false, order: 0, completedDates: [], skippedDates: [] }) as Item;
const ctx = (seasons: Season[]) => ({ userTimezone: 'UTC', routines: [], seasons });

describe('seasonsAsleepOn', () => {
  it('counts what each off season alone hides on the day', () => {
    const items = [task('a'), task('b'), task('c')];
    const devlog = season({ itemIds: ['a', 'b'] });
    const summer = season({ id: 'x', name: 'Summer', state: 'active', itemIds: ['c'] });
    expect(seasonsAsleepOn(D, items, ctx([devlog, summer]))).toEqual([{ season: devlog, hidden: 2 }]);
  });

  it('says nothing for a season that is off and hides nothing', () => {
    expect(seasonsAsleepOn(D, [task('a')], ctx([season({ itemIds: [] })]))).toEqual([]);
  });

  it('leaves an item another live season carries out of the count', () => {
    const items = [task('a'), task('b')];
    const devlog = season({ itemIds: ['a', 'b'] });
    const summer = season({ id: 'x', name: 'Summer', state: 'active', itemIds: ['a'] });
    expect(seasonsAsleepOn(D, items, ctx([devlog, summer]))).toEqual([{ season: devlog, hidden: 1 }]);
  });
});
