import { describe, it, expect, afterEach, vi } from 'vitest';
import { flushSync } from 'react-dom';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { HeaderCapsule } from '@/components/canvas/header-capsule';
import { useViewStore } from '@/lib/view-store';

/**
 * The Layout and Scope menus are not modal (a modal menu restyles the whole
 * page around every view switch), so what modality gave them is held here.
 */
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const openScope = () => {
  render(
    <>
      <input aria-label="elsewhere" />
      <HeaderCapsule />
    </>
  );
  fireEvent.keyDown(screen.getByRole('button', { name: 'Scope' }), { key: 'Enter' });
  expect(screen.getByRole('menu')).toBeInTheDocument();
};
const shield = () => document.querySelector('[data-select-shield]');

describe('the header Layout and Scope menus', () => {
  it('leave <body> alone, and cover the page while open', () => {
    openScope();
    expect(document.body.style.pointerEvents).toBe('');
    expect(shield()).not.toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(shield()).toBeNull();
  });

  it('stay open when focus lands elsewhere', () => {
    openScope();
    act(() => screen.getByLabelText('elsewhere').focus());
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('switch the view and close', () => {
    useViewStore.setState({ scope: 'day' });
    openScope();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Week' }));
    expect(useViewStore.getState().scope).toBe('week');
    expect(shield()).toBeNull();
  });

  it('open again while the last pick is still fading out', async () => {
    // jsdom runs no animations, so name one: Radix then keeps the closing menu
    // mounted, as a browser does for the length of the fade.
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      const state = el.getAttribute('data-state');
      if (el.getAttribute('role') !== 'menu') return style;
      return new Proxy(style, {
        get: (t, k) => {
          if (k === 'animationName') return state === 'open' ? 'enter' : 'exit';
          const v = Reflect.get(t, k, t);
          return typeof v === 'function' ? v.bind(t) : v;
        },
      });
    });
    openScope();
    // The menu listens for outside presses a tick after it mounts.
    await act(() => new Promise((r) => setTimeout(r, 5)));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Week' }));
    const menu = () => document.querySelector('[role="menu"]');
    expect(menu()).toHaveAttribute('data-state', 'closed');
    // A browser lets React draw between the button's handler and the document's
    // listener; act() would hold that back and hide the second one's close.
    const drawBetween = () => flushSync(() => {});
    document.body.addEventListener('pointerdown', drawBetween);
    fireEvent.pointerDown(document.querySelector('[aria-label="Scope"]')!, { button: 0 });
    document.body.removeEventListener('pointerdown', drawBetween);
    expect(menu()).toHaveAttribute('data-state', 'open');
  });
});
