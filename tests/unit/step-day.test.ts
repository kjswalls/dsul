import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays } from 'date-fns';

import { __resetPhonePagesForTests, registerPhoneNavigator } from '@/lib/phone-pages';
import { usePlannerStore } from '@/lib/planner-store';
import type { HabitItem, Task } from '@/lib/planner-types';
import { toDateStr } from '@/lib/recurrence';
import { itemPageHref, parseStepDay } from '@/lib/step-day';
import { openEditFor, useUIStore } from '@/lib/ui-store';

const TZ = 'UTC';
const day = (n: number) => toDateStr(addDays(new Date(), n), TZ);
const habit = { id: 'h1', type: 'habit', title: 'Practice Spanish' } as unknown as HabitItem;
const slot = () => useUIStore.getState().activeDialog as { type: string; stepDay?: string } | null;
const width = window.innerWidth;

beforeEach(() => {
  usePlannerStore.setState({ userTimezone: TZ, isPreview: false });
  useUIStore.setState({ activeDialog: null, deferredDialog: null });
});
afterEach(() => {
  window.innerWidth = width;
  __resetPhonePagesForTests();
});

describe('the day a habit is opened from', () => {
  it('rides the slot on the desktop', () => {
    window.innerWidth = 1280;
    openEditFor(habit, 'habit', day(-2));
    expect(slot()).toMatchObject({ type: 'edit-item', stepDay: day(-2) });
  });

  it('is dropped for today, for no day, and for anything but a habit', () => {
    window.innerWidth = 1280;
    openEditFor(habit, 'habit', day(-2));
    openEditFor(habit, 'habit', day(0));
    expect(slot()!.stepDay).toBeUndefined();
    openEditFor(habit, 'habit');
    expect(slot()!.stepDay).toBeUndefined();
    openEditFor({ id: 't1', title: 'Call' } as unknown as Task, 'task', day(-2));
    expect(slot()!.stepDay).toBeUndefined();
  });

  it('is the page’s ?day= on the phone', () => {
    window.innerWidth = 390;
    const push = vi.fn();
    registerPhoneNavigator(push);
    openEditFor(habit, 'habit', day(-1));
    expect(push).toHaveBeenLastCalledWith(`/item/h1?day=${day(-1)}`);
    openEditFor(habit, 'habit', day(0));
    expect(push).toHaveBeenLastCalledWith('/item/h1');
  });

  it('reads only a real-looking day back', () => {
    expect(itemPageHref('a b', '2026-12-30')).toBe('/item/a%20b?day=2026-12-30');
    expect(parseStepDay('2026-12-30')).toBe('2026-12-30');
    for (const bad of [null, '', 'yesterday', '2026-13-01', '2026-12-30T00:00']) expect(parseStepDay(bad)).toBeUndefined();
  });
});
