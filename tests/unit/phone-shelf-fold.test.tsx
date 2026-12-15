import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const mobile = vi.hoisted(() => ({ value: true }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mobile.value }));

import { SkippedShelf } from '@/components/planner/skipped-shelf';
import { useViewStore } from '@/lib/view-store';
import type { Routine } from '@/lib/planner-types';

const routine = { id: 'r1', name: 'Stretch' } as unknown as Routine;
const paused = { items: [], routines: [routine, { ...routine, id: 'r2', name: 'Journal' }], seasons: [] };
const day = new Date(2026, 11, 15);

const renderShelf = () => render(<SkippedShelf rows={[]} paused={paused} dateStr="2026-12-15" date={day} />);

beforeEach(() => {
  mobile.value = true;
  useViewStore.setState({ phoneShelfOpen: false });
});
afterEach(cleanup);

describe("the phone's folded shelf (Kirby's Folded line)", () => {
  it('starts as one quiet line that counts what is there', () => {
    renderShelf();
    const fold = screen.getByTestId('shelf-fold');
    expect(fold).toHaveTextContent('2 paused');
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('paused-shelf')).toBeNull();
  });

  it('unfolds on a tap and remembers it', () => {
    renderShelf();
    fireEvent.click(screen.getByTestId('shelf-fold'));
    expect(useViewStore.getState().phoneShelfOpen).toBe(true);
    expect(screen.getByTestId('paused-shelf')).toBeInTheDocument();
    expect(screen.getAllByTestId('paused-chip')).toHaveLength(2);
  });

  it('never folds on the computer', () => {
    mobile.value = false;
    renderShelf();
    expect(screen.queryByTestId('shelf-fold')).toBeNull();
    expect(screen.getByTestId('paused-shelf')).toBeInTheDocument();
  });
});
