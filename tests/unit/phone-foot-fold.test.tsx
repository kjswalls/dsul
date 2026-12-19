import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * The phone page's foot (components/mobile/phone-page.tsx): the item page's
 * moves sit bare on the frosted tray and fold as the page scrolls down
 * (Kirby's F2, 2026-12-19). Up a little, near the top or at the very end
 * opens them again.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));

import { PhoneFootKeys, PhonePage } from '@/components/mobile/phone-page';

afterEach(cleanup);

const keys = ['braindump', 'tomorrow', 'pick', 'skip'].map((id) => ({
  id,
  label: id,
  icon: <span />,
  onPress: vi.fn(),
}));

function setup() {
  const { container } = render(
    <PhonePage foot={<PhoneFootKeys keys={keys} label="Moves" />}>
      <p>body</p>
    </PhonePage>
  );
  const scroller = container.querySelector<HTMLElement>('[data-phone-page-scroll]')!;
  Object.defineProperty(scroller, 'clientHeight', { value: 700, configurable: true });
  Object.defineProperty(scroller, 'scrollHeight', { value: 2000, configurable: true });
  const foot = container.querySelector<HTMLElement>('[data-phone-foot]')!;
  const scrollTo = (y: number) =>
    act(() => {
      scroller.scrollTop = y;
      fireEvent.scroll(scroller);
    });
  return { foot, scrollTo };
}

describe('phone page foot fold', () => {
  it('keeps the moves in order, each named even while its word is hidden', () => {
    setup();
    const ids = screen.getAllByRole('button', { name: /braindump|tomorrow|pick|skip/ }).map((b) => b.dataset.testid);
    expect(ids).toEqual(['phone-foot-braindump', 'phone-foot-tomorrow', 'phone-foot-pick', 'phone-foot-skip']);
  });

  it('folds on scrolling down and opens on scrolling up', () => {
    const { foot, scrollTo } = setup();
    expect(foot.hasAttribute('data-folded')).toBe(false);
    scrollTo(100);
    expect(foot.hasAttribute('data-folded')).toBe(true);
    scrollTo(300);
    expect(foot.hasAttribute('data-folded')).toBe(true);
    scrollTo(280);
    expect(foot.hasAttribute('data-folded')).toBe(false);
  });

  it('opens near the top and at the very end', () => {
    const { foot, scrollTo } = setup();
    scrollTo(400);
    expect(foot.hasAttribute('data-folded')).toBe(true);
    scrollTo(1300);
    expect(foot.hasAttribute('data-folded')).toBe(false);
    scrollTo(600);
    scrollTo(700);
    expect(foot.hasAttribute('data-folded')).toBe(true);
    scrollTo(5);
    expect(foot.hasAttribute('data-folded')).toBe(false);
  });
});
