import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Item } from '@/lib/planner-types';

vi.mock('@/lib/db', () => ({ fetchItemEventsFor: vi.fn(async () => []) }));
vi.mock('@/lib/collections', async (orig) => ({
  ...(await orig<typeof import('@/lib/collections')>()),
  useToday: () => ({ todayStr: '2026-09-26', tz: 'UTC' }),
}));

import { ContainerActivity } from '@/components/planner/organize/container-activity';
import { useViewStore } from '@/lib/view-store';

const habit = (id: string, title: string, completedDates: string[]): Item =>
  ({ id, title, type: 'habit', status: 'pending', repeatFrequency: 'daily', completedDates, skippedDates: [] }) as unknown as Item;

describe('ContainerActivity, folded two-week strip', () => {
  beforeEach(() => {
    act(() => useViewStore.getState().setRoutineFoldOpen('activity', false));
  });

  it('folds to one summary line and opens to a 14-day strip with a picked day', async () => {
    render(
      <ContainerActivity
        members={[habit('h1', 'Journal', ['2026-09-24', '2026-09-26']), habit('h2', 'Stretch', ['2026-09-26'])]}
        testId="act"
      />
    );
    const toggle = await screen.findByTestId('act-toggle');
    expect(toggle.textContent).toContain('3 done');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryAllByTestId('act-day')).toHaveLength(0);

    fireEvent.click(toggle);
    const days = screen.getAllByTestId('act-day');
    expect(days).toHaveLength(14);
    expect(days[13].getAttribute('data-date')).toBe('2026-09-26');
    // The latest busy day is picked by default: today, with two ticks.
    expect(screen.getAllByTestId('act-entry')).toHaveLength(2);

    fireEvent.click(days.find((d) => d.getAttribute('data-date') === '2026-09-24')!);
    const entries = screen.getAllByTestId('act-entry');
    expect(entries.map((e) => e.textContent)).toEqual(['Journal, done']);
    expect(useViewStore.getState().openRoutineFolds).toContain('activity');
  });

  it('starts a new member set on its own latest busy day, not the last pick', async () => {
    const { rerender } = render(<ContainerActivity members={[habit('h1', 'Journal', ['2026-09-24', '2026-09-26'])]} testId="act" />);
    fireEvent.click(await screen.findByTestId('act-toggle'));
    fireEvent.click(screen.getAllByTestId('act-day').find((d) => d.getAttribute('data-date') === '2026-09-24')!);
    rerender(<ContainerActivity members={[habit('h9', 'Run', ['2026-09-25'])]} testId="act" />);
    expect(screen.getAllByTestId('act-entry').map((e) => e.textContent)).toEqual(['Run, done']);
  });

  it('draws nothing when nothing happened', () => {
    const { container } = render(<ContainerActivity members={[habit('h1', 'Journal', [])]} testId="act" />);
    expect(container.innerHTML).toBe('');
  });
});
