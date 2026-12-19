import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The detail pages' loading state (components/primitives/detail-page-loading.tsx):
 * the page's outline in bars, never lime, no "If nothing loads" line, a real
 * crumb home, and the stuck notice (stuck-notice.tsx) only after five seconds,
 * with Sign in only when no account is known.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => '/item/x',
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

import { DetailPageLoading, type DetailShape } from '@/components/primitives/detail-page-loading';

const reload = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  reload.mockReset();
});

const draw = (userId: string | null, shape: DetailShape = 'item') =>
  render(
    <DetailPageLoading
      shape={shape}
      userId={userId}
      line="This item hasn't come through yet."
      signInHref="/login?redirect=%2Fitem%2Fx"
    />
  );

describe('DetailPageLoading', () => {
  it('draws bars, a heading for the outline, and a real way home, with no sign-in nag', () => {
    draw('u1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Loading…');
    expect(screen.getAllByRole('link', { name: /dsul/ })[0]).toHaveAttribute('href', '/');
    expect(screen.queryByText(/If nothing loads/)).toBeNull();
    expect(screen.queryByText('Taking longer than usual')).toBeNull();
  });

  it.each<DetailShape>(['item', 'container', 'chat'])('never puts lime on a %s skeleton', (shape) => {
    const { container } = draw('u1', shape);
    expect(container.innerHTML).not.toMatch(/lime|accent|success/);
  });

  it('shows the stuck notice after five seconds; Reload and Enter reload', () => {
    draw('u1');
    act(() => vi.advanceTimersByTime(4999));
    expect(screen.queryByText('Taking longer than usual')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getAllByText('Taking longer than usual').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/This item hasn't come through yet\. Reloading usually fixes it\./).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /Reload/ })[0]);
    expect(reload).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('offers Sign in when no account is known', () => {
    draw(null);
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute('href', '/login?redirect=%2Fitem%2Fx');
  });
});
