import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The canvas skeleton's slow-load words (planner-skeleton.tsx, SlowLoadNote):
 * nothing for 3s, then "Still fetching your day…" under the bars, then at 12s
 * the shared stuck notice with Reload. The braindump's skeleton says nothing.
 */

vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));

import { PlannerSkeleton } from '@/components/primitives/planner-skeleton';
import { usePlannerStore } from '@/lib/planner-store';

beforeEach(() => {
  vi.useFakeTimers();
  usePlannerStore.setState({ userId: 'u1' });
});
afterEach(() => {
  cleanup();
  usePlannerStore.setState({ userId: null });
  vi.useRealTimers();
});

describe('PlannerSkeleton slow load', () => {
  it('says it is still fetching after 3s, and offers Reload at 12s', () => {
    render(<PlannerSkeleton variant="list" scope="day" />);
    const line = screen.getByTestId('planner-slow-line');
    expect(line).toHaveAttribute('aria-hidden', 'true');
    expect(line.className).toContain('opacity-0');

    act(() => vi.advanceTimersByTime(3000));
    expect(line).toHaveAttribute('aria-hidden', 'false');
    expect(line.textContent).toBe('Still fetching your day…');
    expect(screen.queryByText('Still waiting for this to load…')).toBeNull();

    act(() => vi.advanceTimersByTime(9000));
    expect(screen.getByRole('dialog', { name: 'Still waiting for this to load…' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reload/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to planner' })).toHaveAttribute('href', '/');
    // Out of the canvas, so nothing that clips or stacks the canvas can cut it off.
    expect(screen.getByRole('dialog').parentElement).toBe(document.body);
  });

  it('names the week in week scope', () => {
    render(<PlannerSkeleton variant="schedule" scope="week" />);
    expect(screen.getByTestId('planner-slow-line').textContent).toBe('Still fetching your week…');
  });

  it('keeps the slow line out of the breathing bars, and puts none in the braindump', () => {
    const { container } = render(<PlannerSkeleton variant="list" scope="day" />);
    const bars = container.querySelector('[data-skeleton-bars]')!;
    expect(bars.querySelector('[data-testid="planner-slow-line"]')).toBeNull();
    cleanup();
    render(<PlannerSkeleton variant="braindump" />);
    expect(screen.queryByTestId('planner-slow-line')).toBeNull();
    expect(screen.queryByTestId('planner-stuck')).toBeNull();
  });
});
