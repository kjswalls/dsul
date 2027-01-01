import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { addDays } from 'date-fns';

/**
 * The phone item page's foot (components/mobile/item-foot.tsx, Kirby's F3 and
 * N1, 2026-12-30): the moves as the tab row's icons, whose names come from the
 * finger, and the field over them that is there only while something answers.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/item/item-1',
}));

import { ItemFoot, ItemMoves, NAMES_MS, NAMES_OPENS } from '@/components/mobile/item-foot';
import { PhonePage } from '@/components/mobile/phone-page';
import { usePickDayStore } from '@/lib/peek-store';
import { usePlannerStore } from '@/lib/planner-store';
import type { Item } from '@/lib/planner-types';
import { toDateStr } from '@/lib/recurrence';
import { CONNECTED_MODEL, NOTHING_CONNECTED, seedAI } from './helpers/ai-fixtures';

const TZ = 'UTC';
const day = (n: number) => toDateStr(addDays(new Date(), n), TZ);
const task = (over: object = {}) =>
  ({
    type: 'task',
    id: 'item-1',
    title: 'Book the dentist',
    status: 'pending',
    isScheduled: false,
    order: 0,
    completedDates: [],
    startDate: day(0),
    ...over,
  }) as unknown as Item;

const moveTaskToDate = vi.fn();
let unseed = () => {};

function show(item: Item) {
  usePlannerStore.setState({ items: [item] });
  const view = render(<ItemMoves item={item} />);
  const row = screen.queryByTestId('phone-foot-keys');
  if (!row) return view;
  row.getBoundingClientRect = () => ({ top: 700, bottom: 744, left: 0, right: 390, width: 390, height: 44 }) as DOMRect;
  ['braindump', 'tomorrow', 'pick', 'skip'].forEach((id, i) => {
    const key = screen.queryByTestId(`phone-foot-${id}`);
    if (key) key.getBoundingClientRect = () => ({ top: 700, left: 20 + i * 90, width: 56, height: 38 }) as DOMRect;
  });
  return view;
}
const X = { braindump: 48, tomorrow: 138, pick: 228, skip: 318 };
const row = () => screen.getByTestId('phone-foot-keys');
const press = (type: 'Down' | 'Move' | 'Up', x: number, y = 715) =>
  fireEvent[`pointer${type}`](row(), { clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0 });
const name = () => screen.getByTestId('item-move-name').textContent;

beforeEach(() => {
  if (!('PointerEvent' in globalThis)) (globalThis as unknown as { PointerEvent: unknown }).PointerEvent = MouseEvent;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  localStorage.setItem('dsul-item-move-names', String(NAMES_OPENS));
  usePlannerStore.setState({ userId: 'u', userTimezone: TZ, isLoading: false, moveTaskToDate });
  moveTaskToDate.mockClear();
});
afterEach(() => {
  cleanup();
  unseed();
  unseed = () => {};
  vi.useRealTimers();
});

describe('the item page’s moves', () => {
  it('names the move under the finger, reads the others on a slide, and does the one it lifts on', () => {
    show(task());
    expect(name()).toBe('');
    press('Down', X.braindump);
    expect(name()).toBe('Braindump');
    press('Move', X.tomorrow);
    expect(name()).toBe('Tomorrow');
    expect(moveTaskToDate).not.toHaveBeenCalled();
    press('Up', X.tomorrow);
    expect(name()).toBe('');
    expect(moveTaskToDate).toHaveBeenCalledTimes(1);
    expect(moveTaskToDate).toHaveBeenCalledWith('item-1', day(1));
    // The click the browser sends after the lift is the same press.
    fireEvent.click(screen.getByTestId('phone-foot-tomorrow'));
    expect(moveTaskToDate).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the finger slides off the row', () => {
    show(task());
    press('Down', X.tomorrow);
    press('Move', X.tomorrow, 600);
    expect(name()).toBe('');
    press('Up', X.tomorrow, 600);
    expect(moveTaskToDate).not.toHaveBeenCalled();
  });

  it('works from the keyboard, by its name', () => {
    show(task());
    fireEvent.click(screen.getByRole('button', { name: 'Pick a day' }));
    expect(usePickDayStore.getState()).toMatchObject({ itemId: 'item-1' });
  });

  const DAILY = { timeBucket: 'anytime', repeatFrequency: 'daily' };
  const WEEKLY = { timeBucket: 'anytime', repeatFrequency: 'custom', repeatDays: [new Date(`${day(0)}T12:00:00Z`).getUTCDay()] };
  const HABIT = { type: 'habit', status: 'pending', startDate: undefined, streak: 0, ...DAILY };
  it.each([
    ['a task for today', {}, ['braindump', 'tomorrow', 'pick']],
    ['a task with no day', { startDate: undefined }, ['braindump', 'tomorrow', 'pick']],
    ['a finished task', { status: 'completed' }, ['braindump', 'tomorrow', 'pick']],
    // On every day there is nowhere to move it.
    ['a daily task', DAILY, ['skip']],
    ['a daily habit', HABIT, ['skip']],
    ['a weekly task', WEEKLY, ['tomorrow', 'pick', 'skip']],
    ['a weekly task done today', { ...WEEKLY, completedDates: [day(0)] }, ['tomorrow', 'pick', 'skip']],
    ['a weekly habit', { ...HABIT, ...WEEKLY, startDate: undefined }, ['tomorrow', 'pick', 'skip']],
    ['a habit skipped today', { ...HABIT, skippedDates: [day(0)] }, ['skip']],
    ['a task in a project block', { inProjectBlock: true }, []],
    ['a task in a project block next week', { inProjectBlock: true, startDate: day(6) }, []],
  ])('draws only the moves that apply: %s', (_, over, ids) => {
    show(task(over));
    const drawn = [...document.querySelectorAll('[data-move]')].map((k) => k.getAttribute('data-move'));
    expect(drawn).toEqual(ids);
    if (!ids.length) expect(screen.queryByTestId('phone-foot-keys')).toBeNull();
  });

  it('says why a move is off, and does not do it', () => {
    show(task({ ...DAILY, completedDates: [day(0)] }));
    expect(screen.getByRole('button', { name: 'Skip' })).toHaveAttribute('aria-disabled', 'true');
    press('Down', X.skip);
    expect(name()).toBe('Nothing to skip today');
    press('Up', X.skip);
    // Kept up a moment, so a quick tap can be read.
    expect(name()).toBe('Nothing to skip today');
  });

  it.each([
    ['today', { startDate: day(0) }, null],
    ['overdue', { startDate: day(-3) }, null],
    ['no day', { startDate: undefined }, 'braindump'],
    ['tomorrow', { startDate: day(1) }, 'tomorrow'],
    ['later', { startDate: day(6) }, 'pick'],
    ['a series', { startDate: day(1), repeatFrequency: 'daily' }, null],
  ])('marks where the item lives: %s', (_, over, id) => {
    show(task(over));
    const lit = [...row().querySelectorAll('[data-on][data-move]')].map((k) => k.getAttribute('data-move'));
    expect(lit).toEqual(id ? [id] : []);
  });

  it('brings one planned for later back to tomorrow, not a day further out', () => {
    show(task({ startDate: day(6) }));
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    expect(moveTaskToDate).toHaveBeenCalledWith('item-1', day(1));
  });

  it('shows the names for a moment on the first few opens only', () => {
    vi.useFakeTimers();
    localStorage.removeItem('dsul-item-move-names');
    for (let i = 0; i < NAMES_OPENS; i++) {
      const { unmount } = show(task());
      expect(row()).toHaveAttribute('data-names');
      act(() => void vi.advanceTimersByTime(NAMES_MS + 10));
      expect(row()).not.toHaveAttribute('data-names');
      unmount();
    }
    show(task());
    expect(row()).not.toHaveAttribute('data-names');
  });
});

describe('the item page’s field', () => {
  const foot = (item: Item) => {
    usePlannerStore.setState({ items: [item] });
    return render(
      <PhonePage title={item.title} titleInBody foot={<ItemFoot item={item} />}>
        <h2 data-page-title="">{item.title}</h2>
      </PhonePage>
    );
  };

  it('is there only while something can answer', () => {
    unseed = seedAI(NOTHING_CONNECTED);
    foot(task());
    expect(screen.queryByTestId('chat-dock-input')).toBeNull();
    expect(row()).toBeInTheDocument();
  });

  it('folds the moves and shows what to ask while it has the caret', () => {
    unseed = seedAI(CONNECTED_MODEL);
    foot(task());
    const box = screen.getByTestId('chat-dock-input');
    expect(box).toHaveAttribute('placeholder', 'Ask about this');
    expect(screen.queryByTestId('item-box-asks')).toBeNull();
    act(() => box.focus());
    expect(screen.getByTestId('item-foot')).toHaveAttribute('data-typing');
    expect(screen.getByTestId('break-it-down')).toBeInTheDocument();
    // A plan card lives in Ask, which this page is not.
    expect(screen.queryByTestId('item-box-ask-findTime')).toBeNull();
    act(() => box.blur());
    expect(screen.getByTestId('item-foot')).not.toHaveAttribute('data-typing');
  });

  it('names the page on its top line only once its title has gone under it', () => {
    const { container } = foot(task());
    const scroller = container.querySelector<HTMLElement>('[data-phone-page-scroll]')!;
    const title = container.querySelector<HTMLElement>('[data-page-title]')!;
    container.querySelector('header')!.getBoundingClientRect = () => ({ bottom: 60 }) as DOMRect;
    const at = (bottom: number) => {
      title.getBoundingClientRect = () => ({ bottom }) as DOMRect;
      fireEvent.scroll(scroller);
      return screen.getByTestId('phone-page-title').hasAttribute('data-name-shown');
    };
    expect(at(120)).toBe(false);
    expect(at(40)).toBe(true);
    expect(at(90)).toBe(false);
  });
});
