import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PausedChip } from '@/components/planner/paused-chip';

afterEach(cleanup);

describe('PausedChip', () => {
  it('says Paused and resumes from the play beside it', () => {
    const onResume = vi.fn();
    render(<PausedChip reason={{ kind: 'paused' }} since="2026-12-21" onResume={onResume} />);
    expect(screen.getByTestId('item-dialog-paused-chip').textContent).toContain('Paused');
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(onResume).toHaveBeenCalledOnce();
  });

  it('offers no resume for an item a routine set aside', () => {
    render(
      <PausedChip
        reason={{ kind: 'routine', routine: { id: 'r', name: 'Chores' } } as never}
      />
    );
    expect(screen.getByTestId('item-dialog-paused-chip').textContent).toContain('Hidden with Chores');
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
  });
});
