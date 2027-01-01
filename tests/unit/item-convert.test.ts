import { describe, it, expect } from 'vitest';
import {
  conversionBlock,
  conversionHint,
  convertItem,
  summarizeConversion,
} from '@/lib/item-convert';
import type { HabitItem, Item, TaskItem } from '@/lib/planner-types';

const habit = (over: Partial<HabitItem> = {}): HabitItem => ({
  type: 'habit',
  id: 'h1',
  title: 'Plan a date for next week',
  project: 'Relationship',
  projectId: 'p-rel',
  streak: 3,
  status: 'pending',
  completedDates: ['2026-09-11', '2026-09-18'],
  skippedDates: [],
  dailyCounts: {},
  repeatFrequency: 'custom',
  repeatDays: [4],
  timeBucket: 'anytime',
  duration: 30,
  ...over,
});

const task = (over: Partial<TaskItem> = {}): TaskItem => ({
  type: 'task',
  id: 't1',
  title: 'Renew passport',
  status: 'pending',
  isScheduled: true,
  order: 4,
  startDate: '2026-09-25',
  timeBucket: 'morning',
  startTime: '10:00',
  completedDates: [],
  ...over,
});

const ctx = (items: Item[] = [], milestones: string[] = []) => ({
  items,
  milestoneIds: new Set(milestones),
});

const opts = { todayStr: '2026-09-25' };

describe('convertItem', () => {
  it('habit → task keeps the repeat, project and history, anchored at the first check-off', () => {
    const out = convertItem(habit(), 'task', { ...opts, nextOrder: 9 });
    expect(out).toMatchObject({
      type: 'task',
      id: 'h1',
      title: 'Plan a date for next week',
      project: 'Relationship',
      projectId: 'p-rel',
      repeatFrequency: 'custom',
      repeatDays: [4],
      completedDates: ['2026-09-11', '2026-09-18'],
      startDate: '2026-09-11',
      isScheduled: true,
      timeBucket: 'anytime',
      order: 9,
      status: 'pending',
    });
    expect(out).not.toHaveProperty('streak');
  });

  it('a Thursday habit switched on a Friday still shows on this week\u2019s Thursday', () => {
    // Reported: anchored at today (Fri 2026-09-25), the series started after the
    // Thursday already on screen, so the week column lost it.
    const out = convertItem(habit({ completedDates: [] }), 'task', {
      todayStr: '2026-09-25',
      anchorFloor: '2026-09-20',
    });
    // Snapped to that week's Thursday: the start date is itself an occurrence,
    // so anchoring on the Sunday would have put it on Sunday too.
    expect(out).toMatchObject({ startDate: '2026-09-24' });
  });

  it('keeps an occurrence moved out of a week already gone', () => {
    const out = convertItem(habit({ completedDates: [], movedDates: { '2026-09-17': '2026-09-26' } }), 'task', {
      todayStr: '2026-09-25',
      anchorFloor: '2026-09-20',
    });
    expect(out).toMatchObject({ startDate: '2026-09-17', movedDates: { '2026-09-17': '2026-09-26' } });
  });

  it('habit → task anchors at its next repeat day when it has no history, in anytime when unbucketed', () => {
    const out = convertItem(habit({ completedDates: [], timeBucket: undefined }), 'task', opts);
    expect(out).toMatchObject({ startDate: '2026-10-01', timeBucket: 'anytime' });
  });

  it('task → habit resets the streak, takes the given repeat, and leaves a missing project unset', () => {
    const out = convertItem(task({ project: undefined }), 'habit', {
      ...opts,
      repeat: 'weekdays',
      projectIdFor: (n) => (n === 'Personal' ? 'p-personal' : undefined),
    });
    expect(out).toMatchObject({
      type: 'habit',
      streak: 0,
      dailyCounts: {},
      repeatFrequency: 'weekdays',
      startTime: '10:00',
    });
    expect(out.project).toBeUndefined();
    expect(out.projectId).toBeUndefined();
    expect(out).not.toHaveProperty('startDate');
    expect(out).not.toHaveProperty('isScheduled');
  });

  it('a braindump task → habit lands in anytime, so the day views show it', () => {
    const braindump = task({ isScheduled: false, startDate: undefined, timeBucket: undefined, startTime: undefined });
    const out = convertItem(braindump, 'habit', { ...opts, repeat: 'daily' });
    expect(out).toMatchObject({ type: 'habit', repeatFrequency: 'daily', timeBucket: 'anytime' });
    // And it keeps a bucket it already had.
    expect(convertItem(task(), 'habit', opts)).toMatchObject({ timeBucket: 'morning' });
  });

  it('never carries a stale scalar status into a recurring item', () => {
    // A habit ticked today holds 'done'; as a task that would read 'completed'
    // for the whole series. Both directions through a habit start at pending.
    expect(convertItem(habit({ status: 'done' }), 'task', opts).status).toBe('pending');
    expect(convertItem(habit({ status: 'skipped' }), 'task', opts).status).toBe('pending');
    expect(convertItem(task({ status: 'completed' }), 'habit', opts).status).toBe('pending');
    // Task-like to task-like shares one vocabulary, so a finished one-off stays finished.
    expect(convertItem(task({ status: 'completed' }), 'errand', opts).status).toBe('completed');
  });

  it('task ↔ custom type is a rename of the envelope, with no stray slug left behind', () => {
    const custom = convertItem(task(), 'errand', opts);
    expect(custom).toMatchObject({ type: 'custom', customType: 'errand', startDate: '2026-09-25', order: 4 });
    const back = convertItem(custom, 'task', opts);
    expect(back.type).toBe('task');
    expect(back).not.toHaveProperty('customType');
  });
});

describe('conversionBlock', () => {
  it('refuses to make a parent or a subtask into a habit', () => {
    const parent = task();
    const child = task({ id: 't2', parentItemId: 't1' });
    expect(conversionBlock(parent, 'habit', ctx([parent, child]))).toMatch(/subtasks/);
    expect(conversionBlock(child, 'habit', ctx([parent, child]))).toMatch(/subtask/);
    expect(conversionBlock(parent, 'errand', ctx([parent, child]))).toBeNull();
  });

  it('refuses milestones, project-block tasks and agent assignments for habits', () => {
    expect(conversionBlock(task(), 'habit', ctx([], ['t1']))).toMatch(/milestone/);
    expect(conversionBlock(task({ inProjectBlock: true }), 'habit', ctx())).toMatch(/project block/);
    expect(conversionBlock(task({ assignee: 'beacon' }), 'habit', ctx())).toMatch(
      /assigned to (AI|OpenClaw)/
    );
    expect(conversionBlock(task(), 'habit', ctx())).toBeNull();
  });

  it('names the assignee the way the item panel does', () => {
    // A stored `beacon` predates the AI losing its name; it reads as "AI" and
    // the value itself is never rewritten.
    expect(conversionBlock(task({ assignee: 'beacon' }), 'habit', ctx())).toBe(
      'It’s assigned to AI'
    );
    expect(conversionBlock(task({ assignee: 'openclaw' }), 'habit', ctx())).toBe(
      'It’s assigned to OpenClaw'
    );
  });

  it('lets any habit become a task', () => {
    expect(conversionBlock(habit(), 'task', ctx())).toBeNull();
  });
});

describe('summarizeConversion / conversionHint', () => {
  it('habit → task names the streak it drops', () => {
    const s = summarizeConversion(habit(), 'task');
    expect(s.drops).toEqual(['The 3 day streak']);
    expect(s.needsRepeat).toBe(false);
    expect(conversionHint(habit(), 'task')).toBe('Drops the 3 day streak');
  });

  it('a one-off task → habit asks for a repeat', () => {
    const s = summarizeConversion(task(), 'habit');
    expect(s.needsRepeat).toBe(true);
    expect(s.changes[0]).toMatch(/follows its repeat/);
  });

  it('task → custom type costs nothing, so it switches without a confirm', () => {
    const s = summarizeConversion(task({ project: 'Errands' }), 'errand');
    expect(s).toEqual({ drops: [], changes: [], needsRepeat: false });
    expect(conversionHint(task(), 'errand')).toBe('Keeps everything');
  });
});
