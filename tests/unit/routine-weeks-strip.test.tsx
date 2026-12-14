// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

/**
 * The routine page's "Last 4 weeks" strip on the phone (mobile overhaul R2-2,
 * mock #d-r18 P1): 28 squares, today last, lime where every habit that day was
 * done. Not the Activity line's 14-day strip (container-activity-fold.test.tsx
 * pins that one at 14), which every container shows on every surface.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/routine/r1',
  useParams: () => ({}),
}));

import { RoutineWeeksStrip } from '@/components/mobile/routine-weeks-strip';
import { ROUTINE_STRIP_DAYS, routineStripDays, routineStripFrom, routineStripSummary } from '@/lib/routine-weeks';
import { ACTIVITY_DAYS } from '@/lib/container-activity';
import { usePlannerStore } from '@/lib/planner-store';
import type { Item, Routine } from '@/lib/planner-types';

// 2026-09-26 is a Saturday.
const TODAY = '2026-09-26';

describe('routineStripDays', () => {
  it('is four weeks ending today, longer than the Activity fortnight', () => {
    expect(ROUTINE_STRIP_DAYS).toBe(28);
    expect(ACTIVITY_DAYS).toBe(14);
    const days = routineStripDays(new Map(), TODAY);
    expect(days).toHaveLength(28);
    expect(days[0].date).toBe(routineStripFrom(TODAY));
    expect(days[0].date).toBe('2026-08-30');
    expect(days[27].date).toBe(TODAY);
  });

  it('reads each day from the merged occurrence', () => {
    const merged = new Map([
      ['2026-09-20', { state: 'done' as const }],
      ['2026-09-21', { state: 'open' as const }],
      ['2026-09-22', { state: 'skipped' as const }],
      [TODAY, { state: 'due' as const }],
    ]);
    const by = Object.fromEntries(routineStripDays(merged, TODAY).map((d) => [d.date, d.state]));
    expect(by['2026-09-20']).toBe('done');
    expect(by['2026-09-21']).toBe('open');
    expect(by['2026-09-22']).toBe('skipped');
    expect(by['2026-09-23']).toBe('none');
    expect(by[TODAY]).toBe('today');
  });

  it('lights today once it is done', () => {
    const days = routineStripDays(new Map([[TODAY, { state: 'done' as const }]]), TODAY);
    expect(days[27].state).toBe('done');
  });

  it('says what it shows in words', () => {
    expect(routineStripSummary(routineStripDays(new Map(), TODAY))).toBe(
      'Last 4 weeks: no day with every habit done yet'
    );
    const two = new Map([
      ['2026-09-20', { state: 'done' as const }],
      ['2026-09-21', { state: 'done' as const }],
    ]);
    expect(routineStripSummary(routineStripDays(two, TODAY))).toBe('Last 4 weeks: every habit done on 2 of 28 days');
  });
});

const habit = (id: string, extra: Record<string, unknown> = {}): Item =>
  ({
    id,
    type: 'habit',
    title: id,
    status: 'pending',
    repeatFrequency: 'daily',
    timeBucket: 'morning',
    startDate: '2026-08-01',
    completedDates: [],
    skippedDates: [],
    streak: 0,
    ...extra,
  }) as unknown as Item;

const pristine = usePlannerStore.getState();

function seed(items: Item[], routine: Routine) {
  usePlannerStore.setState({
    items,
    tasks: [],
    habits: items,
    routines: [routine],
    seasons: [],
    goals: [],
    userTimezone: 'UTC',
    weekStartDay: 'sunday',
    userId: null,
    isLoading: false,
    collectionsAvailable: true,
  } as never);
}

describe('RoutineWeeksStrip', () => {
  beforeEach(() => {
    usePlannerStore.setState(pristine, true);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('lights a day only when every habit that day was done', () => {
    const water = habit('h1', { completedDates: ['2026-09-24', '2026-09-25'] });
    const stretch = habit('h2', { completedDates: ['2026-09-24'] });
    seed([water, stretch], { id: 'r1', name: 'Morning', itemIds: ['h1', 'h2'] });
    render(<RoutineWeeksStrip routine={usePlannerStore.getState().routines[0]} />);

    const cells = screen.getAllByTestId('routine-weeks-day');
    expect(cells).toHaveLength(28);
    const state = (date: string) => cells.find((c) => c.getAttribute('data-date') === date)?.getAttribute('data-state');
    expect(state('2026-09-24')).toBe('done');
    expect(state('2026-09-25')).toBe('open');
    expect(state(TODAY)).toBe('today');
    // Lime is the cell's own fill, never a parent's opacity.
    const lit = cells.find((c) => c.getAttribute('data-date') === '2026-09-24')!;
    expect(lit.className).toContain('bg-primary');
    expect(lit.className).not.toMatch(/opacity/);
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('Last 4 weeks: every habit done on 1 of 28 days');
  });

  it('draws nothing for a routine with no habits', () => {
    seed([], { id: 'r1', name: 'Empty', itemIds: [] });
    render(<RoutineWeeksStrip routine={usePlannerStore.getState().routines[0]} />);
    expect(screen.queryByTestId('routine-weeks-strip')).toBeNull();
  });
});

describe('the phone routine page', () => {
  const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

  it('puts the strip under the habits on the phone page only', () => {
    expect(src('components/mobile/phone-container-page.tsx')).toMatch(/routineFoot=\{routine \? <RoutineWeeksStrip/);
    // The desktop rail and its other callers pass no foot.
    expect(src('components/ai/rail/container-rail.tsx')).not.toMatch(/RoutineWeeksStrip/);
  });

  it("hides the add row's day word there, leaving the letters, which a finger can hit", () => {
    const css = src('app/globals.css');
    expect(css).toMatch(/\[data-phone-page\] \[data-new-habit-days-label\]/);
    expect(css).toMatch(/\[data-phone-page\] \[data-new-habit-days\] > button \{[^}]*width: 20px/);
    expect(src('components/planner/routine-habits.tsx')).toMatch(/data-new-habit-days-label/);
  });
});
