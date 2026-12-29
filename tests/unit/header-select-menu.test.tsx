import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { HeaderCapsule } from '@/components/canvas/header-capsule';
import { useViewStore } from '@/lib/view-store';

/**
 * The Layout and Scope menus are not modal (a modal menu restyles the whole
 * page around every view switch), so what modality gave them is held here.
 */
afterEach(cleanup);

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
});
