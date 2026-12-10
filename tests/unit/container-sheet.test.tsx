// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * The phone's container sheet (components/mobile/container-sheet.tsx, Kirby's
 * pick, 2026-12-10): openContainer shows it while the mobile shell hosts the
 * sheet, never the desktop rail; an item opened from it closes it first; a
 * container that is gone closes it.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useParams: () => ({}),
}));

import { ContainerSheet } from '@/components/mobile/container-sheet';
import { useContainerSheet } from '@/lib/container-sheet-store';
import { openContainer } from '@/lib/open-container';
import { __resetModSheetHostsForTests, openModPanel, setModSheetHost } from '@/lib/mods/ui/open-panel';
import { useModSheet } from '@/lib/mods/ui/sheet-store';
import { usePlannerStore } from '@/lib/planner-store';
import { useRailStore } from '@/lib/rail-store';
import { useUIStore } from '@/lib/ui-store';
import { EXT_ORGANIZE } from '@/lib/extension-registry';
import { disableExtensions, enableExtensions } from './support/extensions';
import type { Item } from '@/lib/planner-types';

const TODAY = '2026-09-26';
const pristine = usePlannerStore.getState();

const task = (id: string, title: string): Item =>
  ({
    id,
    type: 'task',
    title,
    status: 'pending',
    project: 'Work',
    isScheduled: false,
    timeBucket: 'anytime',
    order: 0,
    startDate: TODAY,
    completedDates: [],
    skippedDates: [],
  }) as unknown as Item;

beforeEach(() => {
  usePlannerStore.setState(pristine, true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  enableExtensions(EXT_ORGANIZE);
  const items = [task('t1', 'Draft the plan')];
  usePlannerStore.setState({
    items,
    tasks: items,
    habits: [],
    projects: [{ id: 'p1', name: 'Work', emoji: '' }],
    routines: [],
    seasons: [],
    goals: [],
    userTimezone: 'UTC',
    weekStartDay: 'sunday',
    timeFormat: '12h',
    userId: null,
    isLoading: false,
    collectionsAvailable: true,
  } as never);
  useUIStore.setState({ activeDialog: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  disableExtensions(EXT_ORGANIZE);
  __resetModSheetHostsForTests();
  useContainerSheet.getState().close();
  useModSheet.getState().close();
  useRailStore.getState().reset();
});

describe('openContainer on the phone', () => {
  it('shows the sheet, not the rail, while the mobile shell hosts it', () => {
    setModSheetHost();
    openContainer({ kind: 'project', id: 'p1' });
    expect(useContainerSheet.getState().ref).toEqual({ kind: 'project', id: 'p1' });
    expect(useRailStore.getState().containerPanel).toBeNull();
  });

  it('opens the rail on the desktop', () => {
    openContainer({ kind: 'project', id: 'p1' });
    expect(useContainerSheet.getState().ref).toBeNull();
    expect(useRailStore.getState().containerPanel?.id).toBe('p1');
  });

  it('closes an open item first, so two drawers never stack', () => {
    setModSheetHost();
    useUIStore.getState().openDialog({ type: 'edit-item', item: task('t1', 'Draft the plan') } as never);
    openContainer({ kind: 'project', id: 'p1' });
    expect(useUIStore.getState().activeDialog).toBeNull();
    expect(useContainerSheet.getState().ref?.id).toBe('p1');
  });

  it("one sheet at a time: a container and a mod's panel replace each other", () => {
    setModSheetHost();
    openModPanel({ modId: 'm1', panelId: 'main' } as never);
    openContainer({ kind: 'project', id: 'p1' });
    expect(useModSheet.getState().ref).toBeNull();
    expect(useContainerSheet.getState().ref?.id).toBe('p1');
    openModPanel({ modId: 'm1', panelId: 'main' } as never);
    expect(useContainerSheet.getState().ref).toBeNull();
    expect(useModSheet.getState().ref).toBeTruthy();
  });
});

describe('ContainerSheet', () => {
  it('closes when an item replaces the one already on the Ask tab', () => {
    useRailStore.getState().push('phone', { kind: 'item', itemId: 't1' } as never);
    render(<ContainerSheet />);
    act(() => useContainerSheet.getState().show({ kind: 'project', id: 'p1' }));
    act(() => useRailStore.getState().push('phone', { kind: 'item', itemId: 't2' } as never));
    expect(useContainerSheet.getState().ref).toBeNull();
  });

  it('closes when its kind is switched off', () => {
    usePlannerStore.setState({ userId: 'u1', routines: [{ id: 'r1', name: 'Morning', itemIds: [] }] } as never);
    disableExtensions(EXT_ORGANIZE);
    render(<ContainerSheet />);
    act(() => useContainerSheet.getState().show({ kind: 'routine', id: 'r1' }));
    expect(useContainerSheet.getState().ref).toBeNull();
  });

  it("shows the container's work, and an item opened from it closes it", () => {
    render(<ContainerSheet />);
    act(() => useContainerSheet.getState().show({ kind: 'project', id: 'p1' }));
    expect(screen.getByTestId('container-sheet-kind')).toBeTruthy();
    expect(screen.getByTestId('container-sheet-page').getAttribute('href')).toBe('/project/p1');
    fireEvent.click(screen.getByText('Draft the plan'));
    expect(useContainerSheet.getState().ref).toBeNull();
    const d = useUIStore.getState().activeDialog;
    expect(d?.type === 'edit-item' && d.item.id).toBe('t1');
  });

  it('closes when the container is gone, once the planner has settled', () => {
    usePlannerStore.setState({ userId: 'u1' } as never);
    render(<ContainerSheet />);
    act(() => useContainerSheet.getState().show({ kind: 'project', id: 'gone' }));
    expect(useContainerSheet.getState().ref).toBeNull();
  });

  it('closes on unmount, so nothing springs open on the next mount', () => {
    const { unmount } = render(<ContainerSheet />);
    act(() => useContainerSheet.getState().show({ kind: 'project', id: 'p1' }));
    unmount();
    expect(useContainerSheet.getState().ref).toBeNull();
  });
});
