import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { StepProgress } from '@/components/primitives/step-progress';
import { usePlannerStore } from '@/lib/planner-store';
import type { Item } from '@/lib/planner-types';

// A habit row's steps: one dash a step, no "1/3" text (Kirby, 2026-12-10)
// unless there are too many steps for dashes.

const DAY = '2026-12-09';
const step = (id: string, done: string[], parent = 'h-1'): Item =>
  ({
    type: 'task',
    id,
    title: id,
    status: 'completed', // never read for a step
    isScheduled: false,
    order: 0,
    completedDates: done,
    parentItemId: parent,
  }) as Item;

const draw = (compact = false) =>
  render(
    <TooltipProvider>
      <StepProgress habitId="h-1" dateStr={DAY} compact={compact} />
    </TooltipProvider>
  );

beforeEach(() => {
  usePlannerStore.setState({
    items: [step('a', [DAY]), step('b', []), step('c', ['2026-12-08']), step('d', [], 'other')],
  });
});
afterEach(cleanup);

describe('StepProgress', () => {
  it('counts the row’s day, by date and never by status', () => {
    draw();
    const el = screen.getByTestId('habit-step-progress');
    expect(el).toHaveAttribute('data-done', '1');
    expect(el).toHaveAttribute('data-total', '3');
    expect(el).not.toHaveTextContent('1/3');
    expect(el).toHaveTextContent('1 of 3 steps done'); // screen readers only
    expect(el.querySelectorAll('[aria-hidden] > span')).toHaveLength(3);
  });

  it('keeps the dashes, shorter, on the week views’ narrow rows', () => {
    draw(true);
    const el = screen.getByTestId('habit-step-progress');
    expect(el).not.toHaveTextContent('1/3');
    expect(el.querySelectorAll('[aria-hidden] > span')).toHaveLength(3);
  });

  it('says the count instead past eight steps', () => {
    usePlannerStore.setState({ items: Array.from({ length: 9 }, (_, n) => step(`s${n}`, n < 2 ? [DAY] : [])) });
    draw();
    const el = screen.getByTestId('habit-step-progress');
    expect(el).toHaveTextContent('2/9');
    expect(el.querySelectorAll('[aria-hidden] > span')).toHaveLength(0);
  });

  it('draws nothing for a habit with no steps', () => {
    usePlannerStore.setState({ items: [] });
    draw();
    expect(screen.queryByTestId('habit-step-progress')).toBeNull();
  });
});
