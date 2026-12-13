import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * Search on the phone (mobile overhaul phase 5): the launcher drawn as a page,
 * the field at its foot carrying the relay field, and a query nothing answers
 * saying so over "Add <q> to today", which puts the words on today. With no
 * model connected the phone stays quiet: `?` is search text, and no row offers
 * to set AI up (Settings holds Connect a model).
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
// A phone.
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }));

import { OmniLauncher } from '@/components/shell/omni-launcher';
import { projectItems, usePlannerStore } from '@/lib/planner-store';
import { useUIStore } from '@/lib/ui-store';
import { toDateStr } from '@/lib/recurrence';
import type { Item } from '@/lib/planner-types';
import { seedAI, NOTHING_CONNECTED } from './helpers/ai-fixtures';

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
const row = (title: string): Item =>
  ({ type: 'task', id: `id-${title}`, title, status: 'pending', isScheduled: false, order: 0, completedDates: [] }) as unknown as Item;

let unseed: () => void = () => {};
beforeEach(() => {
  usePlannerStore.setState(pristine, true);
  usePlannerStore.setState({
    userId: 'u1',
    isLoading: false,
    isPreview: false,
    error: null,
    userTimezone: 'UTC',
    ...projectItems([row('Dentist checkup')]),
  });
  useUIStore.setState({ activeDialog: { type: 'launcher' }, deferredDialog: null, confirmRequest: null });
});
afterEach(() => {
  cleanup();
  unseed();
  unseed = () => {};
  usePlannerStore.setState(pristine, true);
  useUIStore.setState({ activeDialog: null });
});

const input = () => screen.getByTestId('omnibar-input') as HTMLInputElement;
const type = (text: string) => {
  fireEvent.focus(input());
  fireEvent.change(input(), { target: { value: text } });
};

describe('Search on the phone', () => {
  it('is a page: a Search title, the results, and the field at the foot carrying the relay field', () => {
    render(<OmniLauncher />);
    expect(screen.getByTestId('omni-launcher')).toHaveAttribute('data-launcher-page');
    expect(screen.getByText('Search', { selector: 'h2' })).toBeInTheDocument();
    expect(document.querySelector('[data-omnibar-page]')).not.toBeNull();
    expect(screen.queryByTestId('omnibar-launcher-footer')).toBeNull();
    expect(input()).toHaveAttribute('placeholder', 'Search');
  });

  it('finds what is there and says nothing about a miss', () => {
    render(<OmniLauncher />);
    type('dent');
    expect(screen.getByText('Dentist checkup')).toBeInTheDocument();
    expect(screen.queryByTestId('omnibar-no-match')).toBeNull();
  });

  it('says a miss plainly, and adds the words to today', () => {
    render(<OmniLauncher />);
    type('dentst');
    expect(screen.getByTestId('omnibar-no-match')).toHaveTextContent('Nothing matches “dentst”.');
    const add = screen.getByTestId('omnibar-add-row');
    expect(add).toHaveTextContent('Add dentst to today');

    act(() => {
      fireEvent.click(add);
    });
    const added = usePlannerStore.getState().items.find((i) => i.title === 'dentst') as
      | (Item & { startDate?: string })
      | undefined;
    expect(added?.startDate).toBe(toDateStr(new Date(), 'UTC'));
    expect(useUIStore.getState().activeDialog).toBeNull();
  });

  it('offers no AI setup with no model connected: `?` is search text', () => {
    unseed = seedAI(NOTHING_CONNECTED);
    render(<OmniLauncher />);
    expect(screen.queryByText('Set up AI')).toBeNull();
    type('?what now');
    expect(screen.queryByText(/Set up AI/)).toBeNull();
    expect(screen.getByTestId('omnibar-no-match')).toBeInTheDocument();
  });
});
