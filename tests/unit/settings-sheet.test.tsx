/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Settings as a sheet on the phone (components/settings/settings-sheet.tsx):
 * ✕ leaves to where it was opened from, over every pane visited in it, and a
 * pane has Back beside it. jsdom has no Navigation API, so one is stood in.
 */
const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));

import { SettingsSheet, SHEET_LEAVE_MS } from '@/components/settings/settings-sheet';
import { __resetPhonePagesForTests, startPageCount } from '@/lib/phone-pages';

const at = (index: number) =>
  Object.defineProperty(window, 'navigation', { configurable: true, value: { currentEntry: { index } } });

let go: ReturnType<typeof vi.spyOn>;
let back: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
  back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
  at(3);
  startPageCount('/');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  nav.push.mockClear();
  __resetPhonePagesForTests();
  window.history.replaceState(null, '', '/');
  delete (window as unknown as { navigation?: unknown }).navigation;
});

const leave = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  act(() => void vi.advanceTimersByTime(SHEET_LEAVE_MS + 1));
};

describe('SettingsSheet', () => {
  // How far down it is pushed, before a frame has run.
  const pushed = () => screen.getByTestId('settings-sheet').style.transform;

  it('rises when opened from the planner, whose address is still the one showing', () => {
    // As on a real tap: Next moves the address and the page count after this renders.
    render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    expect(pushed()).not.toBe('');
  });

  it('is just there on a fresh load', () => {
    window.history.replaceState(null, '', '/settings');
    render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    expect(pushed()).toBe('');
  });

  it('steps back to the page it was opened from', () => {
    at(4);
    render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    expect(screen.getByText('Settings')).toBeInTheDocument();
    leave();
    expect(go).toHaveBeenCalledWith(-1);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('steps back over the panes visited in it', () => {
    at(4);
    const { rerender } = render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    at(5);
    rerender(<SettingsSheet pane="look">rows</SettingsSheet>);
    fireEvent.click(screen.getByTestId('settings-sheet-back'));
    expect(back).toHaveBeenCalledTimes(1);
    at(6);
    rerender(<SettingsSheet pane={null}>rows</SettingsSheet>);
    leave();
    expect(go).toHaveBeenCalledWith(-3);
  });

  it('closes from inside a pane too, over the ones before it', () => {
    at(4);
    const { rerender } = render(<SettingsSheet pane={null}>rows</SettingsSheet>);
    expect(screen.queryByTestId('settings-sheet-back')).toBeNull();
    at(5);
    rerender(<SettingsSheet pane="look">rows</SettingsSheet>);
    expect(screen.getByTestId('settings-sheet-back')).toBeInTheDocument();
    leave();
    expect(go).toHaveBeenCalledWith(-2);
  });

  it('goes home from a fresh load, and Back from a pane opened straight is the first page', () => {
    at(3);
    window.history.replaceState(null, '', '/settings/look');
    const { rerender } = render(<SettingsSheet pane="look">rows</SettingsSheet>);
    fireEvent.click(screen.getByTestId('settings-sheet-back'));
    expect(back).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/settings');
    rerender(<SettingsSheet pane={null}>rows</SettingsSheet>);
    leave();
    expect(go).not.toHaveBeenCalled();
    expect(nav.push).toHaveBeenCalledWith('/');
  });
});
