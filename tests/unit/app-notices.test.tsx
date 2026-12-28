// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';

import { AppNotices } from '@/components/notices/app-notices';
import { FootSlot } from '@/components/notices/tucked-notice';
import { useUndoStripStore } from '@/lib/undo-strip-store';

/** Every notice the app says, one at a time, on whichever foot is on screen. */

const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const tab = () => document.querySelector('.tuck:not([data-leaving])');
const undoRow = (id: string, label = 'Complete task: Swim') =>
  act(() => useUndoStripStore.getState().show({ id, label, durationMs: 5000 }));
const say = async (raise: () => void) => {
  act(raise);
  await tick(0);
};
const open = () =>
  render(
    <>
      <FootSlot />
      <AppNotices />
    </>
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  useUndoStripStore.setState({ entry: null });
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await tick(300);
  cleanup();
  vi.useRealTimers();
});

describe('one at a time', () => {
  it('an undo covered by a plain word comes back for the rest of its time', async () => {
    open();
    undoRow('a');
    await tick(2000);
    await say(() => toast('Copied'));
    expect(tab()).toHaveTextContent('Copied');
    expect(document.querySelectorAll('.tuck')).toHaveLength(1);
    // A moment more than its four seconds: sonner takes it out on a timer.
    await tick(4010);
    expect(tab()).toHaveTextContent('Done Swim');
    await tick(2900);
    expect(tab()).toHaveTextContent('Done Swim');
    await tick(200);
    expect(tab()).toBeNull();
    expect(useUndoStripStore.getState().entry).toBeNull();
  });

  it('a plain word already seen goes for good when something newer comes', async () => {
    open();
    await say(() => toast('Copied'));
    await tick(500);
    undoRow('a');
    await tick(5000);
    expect(tab()).toBeNull();
  });

  it('a standing notice waits behind one that leaves by itself', async () => {
    open();
    const onDismiss = vi.fn();
    await say(() => toast('Streaks are on', { duration: Infinity, onDismiss }));
    undoRow('a');
    expect(tab()).toHaveTextContent('Done Swim');
    await tick(5000);
    expect(tab()).toHaveTextContent('Streaks are on');
    expect(screen.queryByTestId('notice-line')).toBeNull();
    await tick(60_000);
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    await tick(300);
    expect(tab()).toBeNull();
  });
});

describe('the clock', () => {
  it('waits while the pointer rests on it, and runs on after', async () => {
    open();
    undoRow('a');
    await tick(4000);
    fireEvent.pointerEnter(tab()!, { pointerType: 'mouse' });
    await tick(20_000);
    expect(tab()).toHaveAttribute('data-held');
    fireEvent.pointerLeave(tab()!, { pointerType: 'mouse' });
    await tick(900);
    expect(tab()).not.toBeNull();
    await tick(200);
    expect(tab()).toBeNull();
  });

  it('a flick down sends it away', () => {
    open();
    undoRow('a');
    const el = tab()!;
    fireEvent.pointerDown(el, { isPrimary: true, pointerId: 1, clientY: 100, button: 0 });
    fireEvent.pointerMove(el, { isPrimary: true, pointerId: 1, clientY: 130 });
    fireEvent.pointerUp(el, { isPrimary: true, pointerId: 1, clientY: 130 });
    expect(useUndoStripStore.getState().entry).toBeNull();
  });
});

describe('a toast', () => {
  it('runs its buttons and goes, and an error is red', async () => {
    open();
    const note = vi.fn();
    const goal = vi.fn();
    await say(() =>
      toast.error('Checked in on Run', {
        action: { label: 'Add a note', onClick: note },
        cancel: { label: 'View goal', onClick: goal },
      })
    );
    expect(tab()).toHaveAttribute('data-toast');
    expect(screen.getByTestId('notice-line')).toHaveAttribute('data-tone', 'bad');
    expect(screen.getByRole('button', { name: 'View goal' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    await tick(300);
    expect(note).toHaveBeenCalledTimes(1);
    expect(goal).not.toHaveBeenCalled();
    expect(tab()).toBeNull();
  });
});

describe('where it sits', () => {
  it('is a card of its own with no foot, or with a dialog over the foot', async () => {
    const { rerender } = render(<AppNotices />);
    undoRow('a');
    expect(tab()).toHaveAttribute('data-loose');
    rerender(
      <>
        <AppNotices />
        <FootSlot />
      </>
    );
    expect(tab()).not.toHaveAttribute('data-loose');

    const dialog = document.createElement('div');
    dialog.dataset.slot = 'dialog-content';
    dialog.dataset.state = 'open';
    // jsdom's MutationObserver answers on a microtask.
    await act(async () => void document.body.appendChild(dialog));
    expect(tab()).toHaveAttribute('data-loose');
    // A press on it must not read as a press outside the dialog.
    const outside = vi.fn();
    document.addEventListener('pointerdown', outside);
    fireEvent.pointerDown(tab()!);
    expect(outside).not.toHaveBeenCalled();
    document.removeEventListener('pointerdown', outside);
    await act(async () => dialog.remove());
    expect(tab()).not.toHaveAttribute('data-loose');
  });
});
