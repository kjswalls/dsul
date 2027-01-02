// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskBlank } from '@/components/ai/ask/ask-blank';
import { Mascot } from '@/components/primitives/mascot';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the mascot over Ask’s greeting', () => {
  it('stands on a blank page, and steps down when a card has something to say', () => {
    const { rerender } = render(<AskBlank phone />);
    expect(screen.getByTestId('mascot').dataset.look).toBe('frost');
    rerender(<AskBlank phone compact />);
    expect(screen.queryByTestId('mascot')).toBeNull();
  });

  it('is happy for a moment after a tap, and a second tap starts the moment over', () => {
    vi.useFakeTimers();
    render(<Mascot look="frost" playful />);
    const mascot = screen.getByTestId('mascot');
    expect(mascot.dataset.mood).toBeUndefined();
    fireEvent.click(mascot);
    act(() => void vi.advanceTimersByTime(2000));
    fireEvent.click(mascot);
    act(() => void vi.advanceTimersByTime(2000));
    expect(mascot.dataset.mood).toBe('happy');
    act(() => void vi.advanceTimersByTime(500));
    expect(mascot.dataset.mood).toBeUndefined();
  });

  it('on the sign-in screen stays lime and takes no taps', () => {
    render(<Mascot size={60} />);
    const mascot = screen.getByTestId('mascot');
    fireEvent.click(mascot);
    expect(mascot.dataset.look).toBe('lime');
    expect(mascot.dataset.mood).toBeUndefined();
  });
});
