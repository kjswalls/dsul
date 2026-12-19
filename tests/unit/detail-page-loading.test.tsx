import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The detail pages' loading state (components/primitives/detail-page-loading.tsx)
 * and the stuck card (stuck-notice.tsx), Kirby's pick D (first-load round 2):
 * the page's outline in bars, never lime, a real crumb home, the page's name
 * from this device's copy of the planner when it has one, and after five
 * seconds a card with Reload as the key (Enter presses it) and Back to planner
 * in words. With no account known, Sign in is the key instead.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => '/item/x',
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));
const snap = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/lib/planner-snapshot', async (orig) => ({
  ...(await orig<typeof import('@/lib/planner-snapshot')>()),
  readPlannerSnapshot: vi.fn(async () => snap.value),
}));

import { DetailPageLoading, type DetailShape } from '@/components/primitives/detail-page-loading';
import { usePlannerStore } from '@/lib/planner-store';

const reload = vi.fn();
const assign = vi.fn();
beforeEach(() => {
  snap.value = null;
  vi.stubGlobal('location', { ...window.location, reload, assign });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  reload.mockReset();
  assign.mockReset();
  usePlannerStore.setState({ userId: null });
});

const draw = (userId: string | null, shape: DetailShape = 'item', entity?: { kind: 'item' | 'project'; id: string }) =>
  render(
    <DetailPageLoading shape={shape} entity={entity} userId={userId} signInHref="/login?redirect=%2Fitem%2Fx" />
  );

describe('DetailPageLoading', () => {
  it('draws bars, a heading for the outline, and a real way home, with no sign-in nag', () => {
    draw('u1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Loading…');
    expect(screen.getAllByRole('link', { name: /dsul/ })[0]).toHaveAttribute('href', '/');
    expect(screen.queryByText(/If nothing loads/)).toBeNull();
    expect(screen.queryByText('Still waiting for this to load…')).toBeNull();
  });

  it.each<DetailShape>(['item', 'container', 'chat'])('never puts lime on a %s skeleton', (shape) => {
    const { container } = draw('u1', shape);
    expect(container.innerHTML).not.toMatch(/lime|accent|success/);
  });

  it("names the page from this device's copy of the planner", async () => {
    usePlannerStore.setState({ userId: 'u1' });
    snap.value = {
      items: [{ id: 'i1', type: 'task', title: 'Pick up birthday present' }],
      projects: [{ id: 'p1', name: 'Party', color: '#f80' }],
      routines: [],
      seasons: [],
      goals: [],
    };
    draw('u1', 'item', { kind: 'item', id: 'i1' });
    await waitFor(() =>
      expect(screen.getByTestId('detail-page-remembered-title').textContent).toBe('Pick up birthday present')
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Loading Pick up birthday present…');
    cleanup();
    draw('u1', 'container', { kind: 'project', id: 'p1' });
    await waitFor(() => expect(screen.getByTestId('detail-page-remembered-title').textContent).toBe('Party'));
    expect(screen.getByText('Projects')).toBeInTheDocument();
  });

  it('remembers nothing without an account, or for an id the copy does not hold', async () => {
    snap.value = { items: [{ id: 'i1', type: 'task', title: 'Secret' }], projects: [], routines: [], seasons: [], goals: [] };
    draw(null, 'item', { kind: 'item', id: 'i1' });
    await act(async () => {});
    expect(screen.queryByTestId('detail-page-remembered-title')).toBeNull();
    cleanup();
    usePlannerStore.setState({ userId: 'u1' });
    draw('u1', 'item', { kind: 'item', id: 'nope' });
    await act(async () => {});
    expect(screen.queryByTestId('detail-page-remembered-title')).toBeNull();
  });

  it('raises the stuck card after five seconds; Reload and Enter reload', () => {
    vi.useFakeTimers();
    draw('u1');
    act(() => vi.advanceTimersByTime(4999));
    expect(screen.queryByText('Still waiting for this to load…')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('dialog', { name: 'Still waiting for this to load…' })).toBeInTheDocument();
    expect(screen.getByText('Try reloading? That usually fixes things.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to planner' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('link', { name: /Sign in/ })).toBeNull();
    const key = screen.getByRole('button', { name: /Reload/ });
    expect(key.className).toContain('key-main');
    fireEvent.click(key);
    expect(reload).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('makes Sign in the key when no account is known, and Enter signs in', () => {
    vi.useFakeTimers();
    draw(null);
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByRole('dialog', { name: "Can't confirm it's you" })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Sign in/ });
    expect(link).toHaveAttribute('href', '/login?redirect=%2Fitem%2Fx');
    expect(link.className).toContain('key-main');
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(assign).toHaveBeenCalledWith('/login?redirect=%2Fitem%2Fx');
    expect(reload).not.toHaveBeenCalled();
  });
});
