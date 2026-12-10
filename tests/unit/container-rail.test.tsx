// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * A container in the right rail (components/ai/rail/container-rail.tsx,
 * Kirby's pick A, 2026-12-09): a routine shows its habits list, a project the
 * Atlas sheet's groups; a title opens the item over the panel; Back goes to
 * the item it was opened from; a container that is gone closes the panel.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useParams: () => ({}),
}));

import { ContainerRail } from '@/components/ai/rail/container-rail';
import { usePlannerStore } from '@/lib/planner-store';
import { useRailStore } from '@/lib/rail-store';
import { useUIStore } from '@/lib/ui-store';
import { EXT_ORGANIZE } from '@/lib/extension-registry';
import { disableExtensions, enableExtensions } from './support/extensions';
import type { Item } from '@/lib/planner-types';

const TODAY = '2026-09-26';
const pristine = usePlannerStore.getState();

const habit = (id: string, title: string): Item =>
  ({
    id,
    type: 'habit',
    title,
    status: 'pending',
    repeatFrequency: 'daily',
    timeBucket: 'morning',
    completedDates: [],
    skippedDates: [],
    streak: 0,
  }) as unknown as Item;
const task = (id: string, title: string, project: string): Item =>
  ({
    id,
    type: 'task',
    title,
    status: 'pending',
    project,
    isScheduled: false,
    timeBucket: 'anytime',
    order: 0,
    startDate: TODAY,
    completedDates: [],
    skippedDates: [],
  }) as unknown as Item;

function seed(items: Item[]) {
  usePlannerStore.setState({
    items,
    tasks: items.filter((i) => i.type === 'task'),
    habits: items.filter((i) => i.type === 'habit'),
    projects: [{ id: 'p1', name: 'Work', emoji: '' }],
    routines: [{ id: 'r1', name: 'Morning', itemIds: ['h1', 'h2'] }],
    seasons: [],
    goals: [],
    userTimezone: 'UTC',
    weekStartDay: 'sunday',
    timeFormat: '12h',
    userId: null,
    isLoading: false,
    collectionsAvailable: true,
  } as never);
}

beforeEach(() => {
  usePlannerStore.setState(pristine, true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  enableExtensions(EXT_ORGANIZE);
  seed([habit('h1', 'Water'), habit('h2', 'Stretch'), task('t1', 'Draft the plan', 'Work')]);
  useUIStore.setState({ activeDialog: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  disableExtensions(EXT_ORGANIZE);
  useRailStore.getState().reset();
});

describe('ContainerRail', () => {
  it("shows a routine's habits, and a title opens the habit over the panel", () => {
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'routine', id: 'r1' }} />);
    expect(screen.getByTestId('container-rail-title').textContent).toBe('Morning');
    expect(screen.getByTestId('container-rail-kind')).toBeTruthy();
    fireEvent.click(screen.getByText('Stretch'));
    const d = useUIStore.getState().activeDialog;
    expect(d?.type === 'edit-item' && d.item.id).toBe('h2');
  });

  it("shows a project's open work in the Atlas sheet's groups", () => {
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'p1' }} />);
    expect(screen.getByTestId('container-rail-title').textContent).toBe('Work');
    expect(screen.getByText('Draft the plan')).toBeTruthy();
  });

  it('goes back to the item it was opened from', () => {
    useRailStore.getState().openContainerPanel({ kind: 'project', id: 'p1', returnTo: { itemId: 't1' } });
    render(
      <ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'p1', returnTo: { itemId: 't1' } }} />
    );
    const back = screen.getByTestId('rail-back');
    expect(back.getAttribute('aria-label')).toBe('Back to Draft the plan');
    fireEvent.click(back);
    expect(useRailStore.getState().containerPanel).toBeNull();
    const d = useUIStore.getState().activeDialog;
    expect(d?.type === 'edit-item' && d.item.id).toBe('t1');
  });

  it('closes when the container is gone, once the planner has settled', () => {
    usePlannerStore.setState({ userId: 'u1' } as never);
    useRailStore.getState().openContainerPanel({ kind: 'project', id: 'gone' });
    render(<ContainerRail visible overlays={false} panelRef={{ kind: 'project', id: 'gone' }} />);
    expect(useRailStore.getState().containerPanel).toBeNull();
  });
});
