import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * The phone's field adds where it says it will (Kirby, 2026-12-21: "Add to
 * Today" filed to the Braindump). Not the label: the row that lands in the
 * planner, after the ways a person actually adds: ↵ on the keyboard, the ↵
 * key in the field, and the add row in the panel.
 */

vi.mock('@/lib/db', () => ({
  fetchItems: vi.fn(async () => []),
  fetchProjects: vi.fn(async () => []),
  fetchItemTypes: vi.fn(async () => []),
  fetchRoutines: vi.fn(async () => []),
  fetchSeasons: vi.fn(async () => []),
  fetchGoals: vi.fn(async () => []),
  listDeleted: vi.fn(async () => []),
  createItem: vi.fn(async () => {}),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({
  createClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  })),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

import { MobileBottomDock } from '@/components/mobile/mobile-bottom-dock';
import { usePlannerStore } from '@/lib/planner-store';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { toDateStr } from '@/lib/recurrence';
import { __resetHeldCapturesForTests } from '@/lib/held-captures';
import { useItemFilesStore } from '@/lib/item-files-store';

const getTodayStr = () => toDateStr(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);

beforeAll(() => {
  if (!('PointerEvent' in globalThis)) {
    (globalThis as unknown as { PointerEvent: unknown }).PointerEvent = MouseEvent;
  }
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
  if (!('ResizeObserver' in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const pristine = usePlannerStore.getState();
const navPristine = useMobileNavStore.getState();

beforeEach(() => {
  __resetHeldCapturesForTests();
  usePlannerStore.setState({ userId: 'u1', isLoading: false, isPreview: false, error: null });
});
afterEach(() => {
  cleanup();
  __resetHeldCapturesForTests();
  usePlannerStore.setState(pristine, true);
  useMobileNavStore.setState(navPristine, true);
});

const input = () => screen.getByTestId('omnibar-input') as HTMLInputElement;
const type = (text: string) => {
  fireEvent.focus(input());
  fireEvent.change(input(), { target: { value: text } });
};
const landed = (title: string) => {
  const rows = usePlannerStore.getState().items.filter((i) => i.title === title);
  expect(rows).toHaveLength(1);
  return rows[0];
};
/** Where a row lives: on today, or in the braindump (no day). */
const place = (title: string) => (landed(title).startDate === getTodayStr() ? 'today' : landed(title).startDate ? 'other day' : 'braindump');

const ways: [string, () => void][] = [
  ['↵ on the keyboard', () => fireEvent.keyDown(input(), { key: 'Enter' })],
  ['the ↵ key in the field', () => fireEvent.click(screen.getByTestId('omnibar-enter-key'))],
  ['the add row', () => fireEvent.click(screen.getByTestId('omnibar-add-row'))],
];

describe('the phone field adds where its label says', () => {
  for (const [how, add] of ways) {
    it(`"Add to Today" puts it on today, by ${how}`, () => {
      render(<MobileBottomDock />);
      expect(input()).toHaveAttribute('placeholder', 'Add to Today or search');
      type('Call the dentist');
      act(add);
      expect(place('Call the dentist')).toBe('today');
    });

    it(`"Add to Braindump" puts it in the braindump, by ${how}`, () => {
      useMobileNavStore.setState({ braindumpOpen: true });
      render(<MobileBottomDock />);
      expect(input()).toHaveAttribute('placeholder', 'Add to Braindump or search');
      type('Call the dentist');
      act(add);
      expect(place('Call the dentist')).toBe('braindump');
    });
  }

  for (const [how, add] of ways) {
    it(`on another day, the field names it and adds there, by ${how}`, () => {
      const day = new Date();
      day.setDate(day.getDate() + 2);
      usePlannerStore.setState({ selectedDate: day });
      const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      render(<MobileBottomDock />);
      expect(input()).toHaveAttribute('placeholder', `Add to ${days[day.getDay()]} or search`);
      expect(screen.getByTestId('omnibar-dest-chip')).toHaveTextContent(days[day.getDay()]);
      type('Pick up the cake');
      act(add);
      const ymd = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      expect(landed('Pick up the cake').startDate).toBe(ymd);
    });
  }

  it('the other place, from the row under the first', () => {
    render(<MobileBottomDock />);
    type('Buy stamps');
    fireEvent.click(screen.getByTestId('omnibar-add-other-row'));
    expect(place('Buy stamps')).toBe('braindump');
  });

  it('a match in the panel does not take ↵ away from the add', () => {
    usePlannerStore.setState({
      items: [
        ...usePlannerStore.getState().items,
        { id: 'x1', type: 'task', title: 'Call the bank', status: 'pending' } as never,
      ],
    });
    render(<MobileBottomDock />);
    type('Call the');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(place('Call the')).toBe('today');
  });
});

// The case that shipped broken: the planner still loading (the cached preview
// on screen, or a slow load), so the add is held until the data lands. It was
// held with no day, so "Add to Today" landed in the braindump.
describe('the phone field while the planner is still loading', () => {
  const loading = () => usePlannerStore.setState({ userId: 'u1', isLoading: true, isPreview: true, error: null });
  const land = () =>
    act(async () => {
      usePlannerStore.setState({ isLoading: false, isPreview: false });
      await Promise.resolve();
    });

  for (const [how, add] of ways) {
    it(`"Add to Today" still lands on today, by ${how}`, async () => {
      loading();
      render(<MobileBottomDock />);
      type('Call the dentist');
      act(add);
      await land();
      expect(place('Call the dentist')).toBe('today');
    });

    it(`"Add to Braindump" still lands in the braindump, by ${how}`, async () => {
      loading();
      useMobileNavStore.setState({ braindumpOpen: true });
      render(<MobileBottomDock />);
      type('Call the dentist');
      act(add);
      await land();
      expect(place('Call the dentist')).toBe('braindump');
    });
  }
});

// P2 (Kirby, 2026-12-26): the + key's menu sets what goes with the next add.
describe('the + menu', () => {
  const project = { id: 'p1', name: 'Move house', emoji: '📦' };
  beforeEach(() => {
    usePlannerStore.setState({ projects: [project as never] });
  });

  it('a project and a repeat picked from it go on the item, and are cleared after', () => {
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-plus-key'));
    fireEvent.click(screen.getByTestId('plus-menu-project'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Move house/ }));
    expect(screen.queryByTestId('plus-menu')).toBeNull();
    expect(screen.getByTestId('add-details-project')).toHaveTextContent('Move house');
    fireEvent.click(screen.getByTestId('mobile-plus-key'));
    fireEvent.click(screen.getByTestId('plus-menu-repeat'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Daily' }));
    type('Water the plants');
    fireEvent.keyDown(input(), { key: 'Enter' });
    const row = landed('Water the plants') as { project?: string; repeatFrequency?: string; startDate?: string };
    expect(row.project).toBe('Move house');
    expect(row.repeatFrequency).toBe('daily');
    expect(row.startDate).toBe(getTodayStr());
    expect(screen.queryByTestId('add-details-strip')).toBeNull();
  });

  it('a time goes on an add to Today', () => {
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-plus-key'));
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '15:00' } });
    type('Return the jacket');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect((landed('Return the jacket') as { startTime?: string }).startTime).toBe('15:00');
  });

  it('on the Braindump it offers only a file and a project, and keeps only the project', () => {
    useMobileNavStore.setState({ braindumpOpen: true });
    render(<MobileBottomDock />);
    fireEvent.click(screen.getByTestId('mobile-plus-key'));
    expect(screen.queryByTestId('plus-menu-time')).toBeNull();
    expect(screen.queryByTestId('plus-menu-repeat')).toBeNull();
    fireEvent.click(screen.getByTestId('plus-menu-project'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Move house/ }));
    type('Sort the garage');
    fireEvent.keyDown(input(), { key: 'Enter' });
    const row = landed('Sort the garage') as { project?: string; startDate?: string };
    expect(row.project).toBe('Move house');
    expect(row.startDate).toBeUndefined();
  });

  it('a file picked from it is put on the new item once its insert has been tried', async () => {
    const add = vi.fn(async () => {});
    const real = useItemFilesStore.getState().add;
    useItemFilesStore.setState({ add });
    try {
      render(<MobileBottomDock />);
      fireEvent.click(screen.getByTestId('mobile-plus-key'));
      const file = new File(['x'], 'receipt.pdf', { type: 'application/pdf' });
      const picker = screen.getByTestId('plus-menu-files').querySelector('input[type=file]') as HTMLInputElement;
      fireEvent.change(picker, { target: { files: [file] } });
      expect(screen.getByTestId('add-details-file')).toBeInTheDocument();
      type('Return the jacket');
      fireEvent.keyDown(input(), { key: 'Enter' });
      const row = landed('Return the jacket');
      await vi.waitFor(() => expect(add).toHaveBeenCalledWith(row.id, [file]));
      expect(screen.queryByTestId('add-details-file')).toBeNull();
    } finally {
      useItemFilesStore.setState({ add: real });
    }
  });

  it('waits for the planner: the key does nothing while it loads', () => {
    usePlannerStore.setState({ isLoading: true, isPreview: true });
    render(<MobileBottomDock />);
    expect(screen.getByTestId('mobile-plus-key')).toBeDisabled();
  });
});
