// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * A container chip's picker leads with "Open <name>" for each container of its
 * kind the item is in (Kirby's pick B, 2026-12-10), in place of the line of
 * links that sat over the title. It opens in the rail over the item, with Back
 * to it; an unset chip has no Open row.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  useParams: () => ({}),
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  fetchTrashedNames: vi.fn(async () => []),
  fetchItemEvents: vi.fn(async () => []),
  getItemEventsAvailable: () => false,
  createRoutine: vi.fn(async () => {}),
  updateRoutine: vi.fn(async () => {}),
  createSeason: vi.fn(async () => {}),
  updateSeason: vi.fn(async () => {}),
  createGoal: vi.fn(async () => {}),
  updateGoal: vi.fn(async () => {}),
}));

import { ItemDialog } from '@/components/planner/item-dialog';
import { usePlannerStore } from '@/lib/planner-store';
import { EXT_GOALS, EXT_ORGANIZE } from '@/lib/extension-registry';
import { enableExtensions } from './support/extensions';
import { useRailStore } from '@/lib/rail-store';
import { useUIStore } from '@/lib/ui-store';
import type { Item } from '@/lib/planner-types';


const ITEM: Item = {
  type: 'task',
  id: 't1',
  title: 'Pimsleur',
  status: 'pending',
  isScheduled: false,
  order: 0,
  project: 'Learning',
} as Item;

beforeEach(() => {
  enableExtensions(EXT_GOALS, EXT_ORGANIZE);
  usePlannerStore.setState({
    items: [ITEM],
    projects: [{ id: 'p1', name: 'Learning', emoji: '' }],
    routines: [{ id: 'r1', name: 'Learn Chinese', itemIds: ['t1'] }],
    seasons: [],
    goals: [],
    itemTypes: [],
    collectionsAvailable: true,
    goalsAvailable: true,
    itemTypesAvailable: true,
    userTimezone: 'UTC',
    isLoading: false,
    userId: 'u1',
  } as never);
  useUIStore.setState({ activeDialog: { type: 'edit-item', item: ITEM } } as never);
});

afterEach(() => {
  cleanup();
  useRailStore.getState().reset();
});

const openEdit = () =>
  render(
    <ItemDialog presentation="panel" state={{ mode: 'edit', item: ITEM }} onOpenChange={() => {}} withDetailSections={false} />
  );

describe("a container chip opens its container", () => {
  it('has no path line over the title any more', () => {
    openEdit();
    expect(screen.queryByTestId('item-dialog-containers')).toBeNull();
  });

  it("the project chip's picker opens the project in the rail, with Back to the item", () => {
    openEdit();
    fireEvent.click(screen.getByTestId('item-dialog-container-chip'));
    const open = screen.getByTestId('item-dialog-container-open');
    expect(open.getAttribute('data-value')).toBe('project:p1');
    expect(open.textContent).toContain('Open Learning');
    fireEvent.click(open);
    const panel = useRailStore.getState().containerPanel;
    expect(panel).toMatchObject({ kind: 'project', id: 'p1', returnTo: { itemId: 't1' } });
  });

  it("the routine chip's picker opens only routines", () => {
    openEdit();
    fireEvent.click(screen.getByTestId('item-dialog-routine-chip'));
    const rows = screen.getAllByTestId('item-dialog-container-open');
    expect(rows.map((r) => r.getAttribute('data-value'))).toEqual(['routine:r1']);
  });
});
