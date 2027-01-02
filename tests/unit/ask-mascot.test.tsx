// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskBlank, DOZE_MS } from '@/components/ai/ask/ask-blank';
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

  it('does what it is told from outside, over a tap', () => {
    render(<Mascot look="frost" playful mood="writing" />);
    const mascot = screen.getByTestId('mascot');
    fireEvent.click(mascot);
    expect(mascot.dataset.mood).toBe('writing');
    expect(mascot.querySelector('[data-prop="writing"]')).not.toBeNull();
  });

  it('draws its props only in frost, and drops the plate detail when small', () => {
    const { rerender } = render(<Mascot size={60} mood="thinking" />);
    expect(screen.getByTestId('mascot').querySelector('.mascot-props')).toBeNull();
    rerender(<Mascot look="frost" size={28} mood="thinking" />);
    expect(screen.getByTestId('mascot').querySelector('.mascot-props')).not.toBeNull();
    expect(screen.getByTestId('mascot').dataset.small).toBe('');
    rerender(<Mascot look="frost" size={60} />);
    expect(screen.getByTestId('mascot').dataset.small).toBeUndefined();
  });

  it('dozes into its power light on a page left alone, and the next press wakes it', () => {
    vi.useFakeTimers();
    render(<AskBlank phone />);
    const mascot = screen.getByTestId('mascot');
    act(() => void vi.advanceTimersByTime(DOZE_MS - 1000));
    fireEvent.keyDown(window, { key: 'a' });
    act(() => void vi.advanceTimersByTime(DOZE_MS - 1000));
    expect(mascot.dataset.mood).toBeUndefined();
    act(() => void vi.advanceTimersByTime(1000));
    expect(mascot.dataset.mood).toBe('asleep');
    fireEvent.pointerDown(window);
    expect(mascot.dataset.mood).toBeUndefined();
  });
});
