import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';

/**
 * "Move to tomorrow" and "Move to Braindump" on a day row and on a schedule
 * block: who gets them, where they send the item, and that they answer with the
 * rail tooltip rather than a native title.
 *
 * The gates live in lib/row-moves.ts (row-moves.test.ts pins them as pure
 * functions); this pins that the row and the block both ask them, and that the
 * write lands on the right day.
 */

vi.mock('@/lib/db', () => ({
  fetchItems: vi.fn(async () => []),
  fetchProjects: vi.fn(async () => []),
  fetchItemTypes: vi.fn(async () => []),
  createItemType: vi.fn(async () => {}),
  updateItemType: vi.fn(async () => {}),
  deleteItemType: vi.fn(async () => {}),
  createItem: vi.fn(async () => {}),
  updateItem: vi.fn(async () => {}),
  deleteItem: vi.fn(async () => {}),
  restoreItem: vi.fn(async () => {}),
  setItemCompletion: vi.fn(async () => {}),
  setItemSkip: vi.fn(async () => {}),
  setItemMove: vi.fn(async () => {}),
  createProject: vi.fn(async () => {}),
  updateProject: vi.fn(async () => {}),
  deleteProject: vi.fn(async () => {}),
  restoreProject: vi.fn(async () => {}),
  fetchRoutines: vi.fn(async () => []),
  createRoutine: vi.fn(async () => {}),
  updateRoutine: vi.fn(async () => {}),
  deleteRoutine: vi.fn(async () => {}),
  restoreRoutine: vi.fn(async () => {}),
  fetchSeasons: vi.fn(async () => []),
  createSeason: vi.fn(async () => {}),
  updateSeason: vi.fn(async () => {}),
  deleteSeason: vi.fn(async () => {}),
  restoreSeason: vi.fn(async () => {}),
  fetchGoals: vi.fn(async () => []),
  // No RPC: the per-table fallback, started synchronously (the fetchers above).
  loadPlannerData: vi.fn((_u: string, perTable: () => Promise<unknown>) => perTable()),
  createGoal: vi.fn(async () => {}),
  updateGoal: vi.fn(async () => {}),
  deleteGoal: vi.fn(async () => {}),
  restoreGoal: vi.fn(async () => {}),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));

vi.mock('@/lib/ui-store', async (orig) => {
  const real = await orig<typeof import('@/lib/ui-store')>();
  return { ...real, openEditFor: vi.fn() };
});

import { TaskRow, type RowItem } from '@/components/primitives/task-row';
import { forgetTabbing } from '@/hooks/use-reached';
import { ScheduleBlock, type TimedEntry } from '@/components/views/day-schedule';
import { usePlannerStore } from '@/lib/planner-store';
import { openEditFor } from '@/lib/ui-store';
import * as db from '@/lib/db';
import type { HabitItem, Item, Task, TaskItem } from '@/lib/planner-types';

const USER = 'user-1';
/** The real "today" for every test here. */
const TODAY = '2026-07-14';
const TOMORROW = '2026-07-15';
/** A future week column (Thursday) and two overdue days. */
const THURSDAY = '2026-07-16';
const YESTERDAY = '2026-07-13';
const LAST_WEEK = '2026-07-07';

const asDate = (ymd: string) => new Date(`${ymd}T12:00:00Z`);
const store = () => usePlannerStore.getState();
const taskById = (id: string) => store().items.find((i) => i.id === id) as TaskItem;

const task = (id: string, extra: Partial<TaskItem> = {}): Item =>
  ({
    type: 'task',
    id,
    title: id,
    status: 'pending',
    isScheduled: false,
    timeBucket: 'anytime',
    order: 0,
    startDate: TODAY,
    completedDates: [],
    skippedDates: [],
    ...extra,
  }) as Item;

const fixtures = (): Item[] => [
  task('one-off'),
  task('timed', { isScheduled: true, startTime: '10:00', duration: 60, timeBucket: 'morning' }),
  task('daily', { repeatFrequency: 'daily', startDate: '2026-07-01' }),
  task('done', { status: 'completed' }),
  task('cancelled', { status: 'cancelled' }),
  task('milestone'),
  task('in-block', { inProjectBlock: true, project: 'Work' }),
  {
    type: 'habit',
    id: 'habit',
    title: 'Stretch',
    streak: 0,
    status: 'pending',
    completedDates: [],
    skippedDates: [],
    dailyCounts: {},
    repeatFrequency: 'daily',
  } as Item,
  // Tuesdays (today) and Fridays.
  task('weekly', { repeatFrequency: 'custom', repeatDays: [2, 5], startDate: '2026-07-01', startTime: '10:00', duration: 60 }),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T15:00:00Z`));
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
});
afterEach(() => {
  cleanup();
  forgetTabbing();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

beforeEach(async () => {
  store().clearStore();
  vi.clearAllMocks();
  vi.mocked(db.fetchItems).mockResolvedValue(fixtures());
  await store().initializeStore(USER);
  usePlannerStore.setState({
    selectedDate: asDate(TODAY),
    userTimezone: 'UTC',
    goals: [{ id: 'g1', title: 'Ship', milestoneIds: ['milestone'], memberIds: [], checkInIds: [] }] as never,
  });
});

function LiveRow({ id, date, context }: { id: string; date?: Date; context?: 'braindump' | 'bucket' }) {
  const item = usePlannerStore((s) => s.items.find((i) => i.id === id))!;
  const row: RowItem =
    item.type === 'habit'
      ? { itemType: 'habit', item: item as unknown as HabitItem }
      : { itemType: 'task', item: item as unknown as Task };
  return <TaskRow row={row} date={date} context={context} />;
}
/** The controls are drawn when a row or block is first reached (hooks/use-reached.ts). */
const hover = () => {
  const el = screen.queryByTestId('item-card') ?? document.querySelector('[data-slot="pane"]')!;
  fireEvent.mouseEnter(el);
  fireEvent.pointerEnter(el);
};
const renderRow = (id: string, date?: Date) => {
  render(<LiveRow id={id} date={date} />);
  hover();
};

const tomorrowBtn = () => screen.queryByTestId('item-tomorrow-button');
const braindumpBtn = () => screen.queryByTestId('item-unschedule-button');

describe('day row: who gets the controls', () => {
  it('a one-off open task gets both', () => {
    renderRow('one-off');
    expect(tomorrowBtn()).not.toBeNull();
    expect(braindumpBtn()).not.toBeNull();
  });

  it('a daily task gets neither: Skip today is its answer', () => {
    renderRow('daily');
    expect(tomorrowBtn()).toBeNull();
    expect(braindumpBtn()).toBeNull();
    expect(screen.getByTestId('item-skip-button')).toBeInTheDocument();
  });

  it.each(['done', 'cancelled', 'in-block', 'habit'])('%s gets neither', (id) => {
    renderRow(id);
    expect(tomorrowBtn()).toBeNull();
    expect(braindumpBtn()).toBeNull();
  });

  it('a milestone may be carried a day but never unscheduled (it would lose its target date)', () => {
    renderRow('milestone');
    expect(tomorrowBtn()).not.toBeNull();
    expect(braindumpBtn()).toBeNull();
  });
});

describe('day row: where the item goes', () => {
  it('today → tomorrow', () => {
    renderRow('one-off');
    fireEvent.click(tomorrowBtn()!);
    expect(taskById('one-off').startDate).toBe(TOMORROW);
    expect(taskById('one-off').timeBucket).toBe('anytime');
  });

  it("a future week column → that column's next day", () => {
    renderRow('one-off', asDate(THURSDAY));
    fireEvent.click(tomorrowBtn()!);
    expect(taskById('one-off').startDate).toBe('2026-07-17');
  });

  it("yesterday → today, the day after it", () => {
    renderRow('one-off', asDate(YESTERDAY));
    fireEvent.click(tomorrowBtn()!);
    expect(taskById('one-off').startDate).toBe(TODAY);
  });

  it('an older overdue day → today, never another past day', () => {
    renderRow('one-off', asDate(LAST_WEEK));
    fireEvent.click(tomorrowBtn()!);
    expect(taskById('one-off').startDate).toBe(TODAY);
  });

  it('braindump clears the date and the slot', () => {
    renderRow('timed');
    fireEvent.click(braindumpBtn()!);
    const t = taskById('timed');
    expect(t.startDate).toBeUndefined();
    expect(t.startTime).toBeUndefined();
    expect(t.isScheduled).toBe(false);
  });

  it('clicking a control does not open the editor', () => {
    renderRow('one-off');
    fireEvent.click(tomorrowBtn()!);
    expect(openEditFor).not.toHaveBeenCalled();
  });
});

describe('reschedule: pick any day', () => {
  const rescheduleBtn = () => screen.queryByTestId('item-reschedule-button');
  const pick = (name: RegExp) => {
    fireEvent.click(rescheduleBtn()!);
    const popover = screen.getByTestId('item-reschedule-popover');
    fireEvent.click(within(popover).getByRole('button', { name }));
  };

  it('a one-off and a task with a free day get it; the rest are refused', () => {
    for (const id of ['one-off', 'weekly']) {
      renderRow(id);
      expect(rescheduleBtn()).not.toBeNull();
      cleanup();
    }
    for (const id of ['done', 'cancelled', 'in-block', 'habit', 'daily']) {
      renderRow(id);
      expect(rescheduleBtn()).toBeNull();
      cleanup();
    }
  });

  it('moves a day row to the picked day, without opening the editor', () => {
    renderRow('one-off');
    pick(/July 20/);
    expect(taskById('one-off').startDate).toBe('2026-07-20');
    expect(taskById('one-off').timeBucket).toBe('anytime');
    expect(openEditFor).not.toHaveBeenCalled();
    expect(screen.queryByTestId('item-reschedule-popover')).toBeNull();
  });

  it('moves just the one occurrence of a repeating task, and only to a free day', () => {
    renderRow('weekly');
    fireEvent.click(rescheduleBtn()!);
    const popover = screen.getByTestId('item-reschedule-popover');
    // Its own Friday, and a day gone by.
    expect(within(popover).getByRole('button', { name: /July 17/ })).toBeDisabled();
    expect(within(popover).getByRole('button', { name: /July 13/ })).toBeDisabled();
    expect(within(popover).getByTestId('move-taken-key').textContent).toBe('Already has weekly');
    fireEvent.click(within(popover).getByRole('button', { name: /July 20/ }));
    expect(taskById('weekly').movedDates).toEqual({ [TODAY]: '2026-07-20' });
    expect(taskById('weekly').startDate).toBe('2026-07-01');
    expect(screen.queryByTestId('item-reschedule-popover')).toBeNull();
  });

  it('carries the one occurrence to tomorrow', () => {
    renderRow('weekly');
    fireEvent.click(tomorrowBtn()!);
    expect(taskById('weekly').movedDates).toEqual({ [TODAY]: TOMORROW });
    expect(taskById('weekly').startDate).toBe('2026-07-01');
  });

  it('a braindump row keeps Schedule and Delete in one capsule, like the planner rows', () => {
    store().unscheduleTask('one-off');
    render(<LiveRow id="one-off" context="braindump" />);
    // RowControlGroup's capsule: one shadowed span around both, at its gap-px.
    const capsule = rescheduleBtn()!.closest('span.shadow-sm');
    expect(capsule).not.toBeNull();
    expect(capsule).toBe(screen.getByTestId('item-delete-button').closest('span.shadow-sm'));
  });

  it('schedules a braindump row onto a day, taking it out of the braindump', () => {
    store().unscheduleTask('one-off');
    render(<LiveRow id="one-off" context="braindump" />);
    expect(rescheduleBtn()).toHaveAttribute('aria-label', 'Schedule');
    pick(/July 22/);
    const t = taskById('one-off');
    expect(t.startDate).toBe('2026-07-22');
    expect(t.timeBucket).toBe('anytime');
  });

  it('Today sits beside Schedule on a braindump row and lands it on today', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    store().unscheduleTask('one-off');
    render(<LiveRow id="one-off" context="braindump" />);
    const today = screen.getByTestId('item-today-button');
    expect(today).toHaveAttribute('aria-label', 'Move to today');
    expect(today.closest('span.shadow-sm')).toBe(rescheduleBtn()!.closest('span.shadow-sm'));
    fireEvent.click(today);
    const t = taskById('one-off');
    expect(t.startDate).toBe(TODAY);
    expect(t.timeBucket).toBe('anytime');
  });

  it('the day rows keep Move to tomorrow and get no Today button', () => {
    renderRow('one-off');
    expect(tomorrowBtn()).not.toBeNull();
    expect(screen.queryByTestId('item-today-button')).toBeNull();
  });

  it('a timed block keeps its clock time', () => {
    render(<LiveBlock id="timed" />);
    hover();
    pick(/July 21/);
    const t = taskById('timed');
    expect(t.startDate).toBe('2026-07-21');
    expect(t.startTime).toBe('10:00');
    expect(openEditFor).not.toHaveBeenCalled();
  });
});

describe('title under the hover controls', () => {
  /** Lay the row out the way a browser would: the title box ends at x=500,
   *  the capsule starts at x=400, and the title's text ends at `textRight`. */
  function layout(textRight: number) {
    const rect = (left: number, right: number) =>
      ({ left, right, top: 0, bottom: 20, width: right - left, height: 20, x: left, y: 0, toJSON() {} }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.tagName === 'P') return rect(40, 500);
      if (this.querySelector?.('[data-testid="item-delete-button"]') && this.tagName === 'SPAN') return rect(400, 480);
      return rect(0, 0);
    });
    rangeProto.getClientRects = () => [rect(40, textRight)];
  }
  const rangeProto = Range.prototype as unknown as { getClientRects?: () => DOMRect[] };
  const realRects = rangeProto.getClientRects;
  afterEach(() => {
    vi.restoreAllMocks();
    rangeProto.getClientRects = realRects;
  });

  const title = (text: string) => screen.getByText(text, { selector: 'p' });

  it('fades out before the controls, measured per row', () => {
    layout(480);
    renderRow('one-off');
    fireEvent.mouseEnter(screen.getByTestId('item-card'));
    // 500 - 400 + 6px of air = 106px hidden, then a 24px fade.
    expect(title('one-off').style.getPropertyValue('--title-mask')).toBe(
      'linear-gradient(to left, transparent 106px, black 130px)'
    );
  });

  it('shows the full title on hover when the controls cover some of it', async () => {
    layout(480);
    renderRow('one-off');
    fireEvent.mouseEnter(screen.getByTestId('item-card'));
    const p = title('one-off');
    fireEvent.pointerEnter(p);
    fireEvent.pointerMove(p);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('one-off');
  });

  it('gives a title that fits no tooltip', async () => {
    layout(200);
    renderRow('one-off');
    fireEvent.mouseEnter(screen.getByTestId('item-card'));
    const p = title('one-off');
    fireEvent.pointerEnter(p);
    fireEvent.pointerMove(p);
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(p).not.toHaveAttribute('title');
  });

  it('does not latch open while gated off and spring open later', async () => {
    layout(200);
    renderRow('one-off');
    const card = screen.getByTestId('item-card');
    fireEvent.mouseEnter(card);
    const p = title('one-off');
    fireEvent.pointerEnter(p);
    fireEvent.pointerMove(p);
    await new Promise((r) => setTimeout(r, 400));
    fireEvent.pointerLeave(p);
    fireEvent.mouseLeave(card);
    // The title grows under the controls; entering the row elsewhere must
    // not pop the tip open with the pointer nowhere near the title.
    layout(480);
    fireEvent.mouseEnter(card);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('row controls: tooltips', () => {
  it('answer with the rail tooltip, naming the day', async () => {
    renderRow('one-off');
    const btn = tomorrowBtn()!;
    expect(btn).not.toHaveAttribute('title');
    fireEvent.pointerEnter(btn);
    fireEvent.pointerMove(btn);
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent(/Move to tomorrow/);
    expect(tip).toHaveTextContent(/Wed, Jul 15/);
  });

  it('say "next day" when the next day is not tomorrow', async () => {
    renderRow('one-off', asDate(THURSDAY));
    const btn = tomorrowBtn()!;
    fireEvent.pointerEnter(btn);
    fireEvent.pointerMove(btn);
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent(/Move to next day/);
    expect(tip).toHaveTextContent(/Fri, Jul 17/);
  });

  it('no control in the cluster carries a native title', () => {
    renderRow('one-off');
    for (const id of ['item-tomorrow-button', 'item-unschedule-button', 'item-delete-button']) {
      expect(screen.getByTestId(id)).not.toHaveAttribute('title');
    }
  });
});

function LiveBlock({ id, variant = 'day' }: { id: string; variant?: 'day' | 'week' }) {
  const item = usePlannerStore((s) => s.items.find((i) => i.id === id))!;
  const entry: TimedEntry = {
    itemType: 'task',
    item: item as unknown as Task,
    startMin: 600,
    duration: 60,
  };
  return (
    <DndContext>
      <ScheduleBlock entry={entry} gridStartMin={480} hourPx={60} variant={variant} fieldWidth={900} />
    </DndContext>
  );
}

describe('schedule block controls', () => {
  it('a one-off timed block carries both controls', () => {
    render(<LiveBlock id="timed" />);
    hover();
    const controls = screen.getByTestId('block-controls');
    expect(within(controls).getByTestId('item-tomorrow-button')).toBeInTheDocument();
    expect(within(controls).getByTestId('item-unschedule-button')).toBeInTheDocument();
  });

  it('moves to tomorrow at the same clock time, without opening the editor', () => {
    render(<LiveBlock id="timed" />);
    hover();
    fireEvent.pointerDown(screen.getByTestId('item-tomorrow-button'));
    fireEvent.click(screen.getByTestId('item-tomorrow-button'));
    const t = taskById('timed');
    expect(t.startDate).toBe(TOMORROW);
    expect(t.startTime).toBe('10:00');
    expect(t.isScheduled).toBe(true);
    expect(openEditFor).not.toHaveBeenCalled();
  });

  it('a week block mounts them too (its own hover row; visibility is CSS, not asserted here)', () => {
    render(<LiveBlock id="timed" variant="week" />);
    hover();
    expect(screen.getByTestId('block-controls')).toBeInTheDocument();
  });

  it('a repeating block moves its one occurrence, never to the braindump', () => {
    render(<LiveBlock id="weekly" />);
    hover();
    const controls = screen.getByTestId('block-controls');
    expect(within(controls).getByTestId('item-reschedule-button')).toBeInTheDocument();
    expect(within(controls).queryByTestId('item-unschedule-button')).toBeNull();
    fireEvent.click(within(controls).getByTestId('item-tomorrow-button'));
    expect(taskById('weekly').movedDates).toEqual({ [TODAY]: TOMORROW });
  });

  it.each(['done', 'in-block'])('%s renders no empty capsule', (id) => {
    render(<LiveBlock id={id} />);
    hover();
    expect(screen.queryByTestId('block-controls')).toBeNull();
  });
});

/**
 * The day row's trailing rail keys off the day's own width (<main> is the
 * `canvas` size container, desktop-shell.tsx), in two steps: the week dots go
 * below a 640px canvas, the tag's name below 540. jsdom evaluates neither the
 * breakpoint nor the container query, so the classes are what is pinned;
 * dropping the `/canvas` half brings back the wraps and the clipped cards
 * beside a docked right rail (task-row.tsx, the rail's note).
 */
describe('day row: the trailing rail on a narrow canvas', () => {
  it('drops the week dots below a 640px canvas, the first of the rail to go', () => {
    renderRow('daily');
    const dots = screen.getByRole('img', { name: 'Repeats every day' });
    expect(dots).toHaveClass('hidden', 'lg:@min-[640px]/canvas:flex');
    expect(dots.className).not.toMatch(/@min-\[540px\]/);
  });

  it("keeps the tag's 96px name down to a 540px canvas, then only its dot", () => {
    renderRow('in-block');
    const name = screen.getByText('Work');
    expect(name).toHaveClass('hidden', 'lg:@min-[540px]/canvas:block');
    expect(name.parentElement).toHaveClass('w-1.5', 'lg:@min-[540px]/canvas:w-24');
  });

  it('holds the same 96px slot on a row with no tag, so the column stays straight', () => {
    renderRow('one-off');
    const slot = document.querySelector('[data-testid="item-card"] span.lg\\:\\@min-\\[540px\\]\\/canvas\\:w-24');
    expect(slot).not.toBeNull();
    expect(slot).toHaveClass('w-1.5', 'flex-shrink-0');
  });
});

describe('the hover controls wait for the row to be reached', () => {
  it('are not drawn at rest, and stay once the pointer has been over the row', () => {
    render(<LiveRow id="one-off" />);
    expect(tomorrowBtn()).toBeNull();
    hover();
    expect(tomorrowBtn()).not.toBeNull();
    fireEvent.mouseLeave(screen.getByTestId('item-card'));
    expect(tomorrowBtn()).not.toBeNull();
  });

  it('are drawn when focus lands in the row or the block', () => {
    render(<LiveRow id="one-off" />);
    fireEvent.focus(screen.getByTestId('item-complete-button'));
    expect(tomorrowBtn()).not.toBeNull();
    cleanup();
    render(<LiveBlock id="timed" />);
    expect(screen.queryByTestId('block-controls')).toBeNull();
    fireEvent.focus(document.querySelector('[data-slot="pane"]')!);
    expect(screen.queryByTestId('block-controls')).not.toBeNull();
  });

  it('are on every row from the first Tab, so the keyboard never skips them', () => {
    render(<LiveRow id="one-off" />);
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(tomorrowBtn()).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(tomorrowBtn()).not.toBeNull();
    cleanup();
    render(<LiveRow id="one-off" />);
    expect(tomorrowBtn()).not.toBeNull();
  });
});
