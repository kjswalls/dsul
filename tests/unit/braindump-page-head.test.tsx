// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/components/sidebar/braindump', () => ({ Braindump: () => <div /> }));
vi.mock('@/components/mobile/mobile-header', () => ({ AvatarKey: () => <span /> }));

import { BraindumpSheet } from '@/components/mobile/braindump-sheet';
import { useMobileNavStore } from '@/lib/mobile-nav-store';

/**
 * The list starts under the page's floating title by the title's measured
 * height. The page is made ready in a hidden <Activity> behind Today, where
 * there is nothing to measure, so it has to be measured when it opens.
 */
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(52);
  useMobileNavStore.setState({ braindumpOpen: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useMobileNavStore.setState({ braindumpOpen: false });
});

const headHeight = () => screen.getByTestId('braindump-sheet').style.getPropertyValue('--m-page-head-h');

it('measures its title when it opens after being made ready behind Today', async () => {
  render(<BraindumpSheet />);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByTestId('braindump-sheet')).toBeTruthy();
  await act(async () => { useMobileNavStore.setState({ braindumpOpen: true }); });
  expect(headHeight()).toBe('52px');
});

it('measures its title when it opens before it was made ready', async () => {
  render(<BraindumpSheet />);
  await act(async () => { useMobileNavStore.setState({ braindumpOpen: true }); });
  expect(headHeight()).toBe('52px');
});
