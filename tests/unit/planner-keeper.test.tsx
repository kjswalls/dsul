import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { useEffect } from 'react';

/**
 * The planner kept alive behind other pages (components/shell/planner-keeper.tsx).
 *
 * Mounted the first time `/` shows, hidden (effects torn down, state kept) on
 * every other page, never mounted by a deep link that skips `/`, and dropped
 * on a signed-out page.
 */

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

const shell = vi.hoisted(() => ({ mounts: 0, effectsLive: 0 }));
vi.mock('@/components/shell/app-shell', () => ({
  AppShell: function FakeShell() {
    useEffect(() => {
      shell.effectsLive += 1;
      return () => {
        shell.effectsLive -= 1;
      };
    }, []);
    return <div data-testid="planner">planner</div>;
  },
}));
vi.mock('@/components/shell/preview-crash-boundary', () => ({
  PreviewCrashBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

import { PlannerKeeper } from '@/components/shell/planner-keeper';

afterEach(() => {
  cleanup();
  nav.pathname = '/';
  shell.effectsLive = 0;
});

function go(rerender: (ui: React.ReactElement) => void, path: string) {
  nav.pathname = path;
  act(() => rerender(<PlannerKeeper />));
}

describe('PlannerKeeper', () => {
  it('shows the planner on /', () => {
    const { getByTestId } = render(<PlannerKeeper />);
    expect(getByTestId('planner')).toBeTruthy();
    expect(shell.effectsLive).toBe(1);
  });

  it('keeps the same DOM hidden on another page, with its effects torn down', () => {
    const { getByTestId, rerender } = render(<PlannerKeeper />);
    const node = getByTestId('planner');
    go(rerender, '/item/abc');
    expect(node.isConnected).toBe(true);
    expect(node.style.display).toBe('none');
    expect(shell.effectsLive).toBe(0);
    go(rerender, '/');
    expect(getByTestId('planner')).toBe(node);
    expect(node.style.display).toBe('');
    expect(shell.effectsLive).toBe(1);
  });

  it('never mounts for a deep link that skips /', () => {
    nav.pathname = '/routine/r1';
    const { queryByTestId } = render(<PlannerKeeper />);
    expect(queryByTestId('planner')).toBeNull();
  });

  it('drops the kept planner on a signed-out page', () => {
    const { queryByTestId, rerender } = render(<PlannerKeeper />);
    go(rerender, '/login');
    expect(queryByTestId('planner')).toBeNull();
    go(rerender, '/settings');
    expect(queryByTestId('planner')).toBeNull();
  });
});
