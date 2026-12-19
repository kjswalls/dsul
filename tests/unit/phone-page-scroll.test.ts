import { afterEach, describe, expect, it } from 'vitest';

import { isDocumentPort, pageScrollsAt, portRect, scrollEventsOf, scrollPortOf } from '@/lib/phone-page-scroll';

/** A phone view's ScrollArea, as the shell's [data-m-view] holds it. */
function view() {
  const shell = document.createElement('div');
  shell.setAttribute('data-m-view', '');
  const viewport = document.createElement('div');
  viewport.setAttribute('data-slot', 'scroll-area-viewport');
  const row = document.createElement('div');
  viewport.appendChild(row);
  shell.appendChild(viewport);
  document.body.appendChild(shell);
  return { shell, viewport, row };
}

afterEach(() => {
  document.documentElement.removeAttribute('data-m-page-scroll');
  document.body.innerHTML = '';
});

describe('the phone view’s scroll port', () => {
  it('is the ScrollArea’s viewport while the box scrolls', () => {
    const { viewport, row } = view();
    expect(pageScrollsAt(row)).toBe(false);
    expect(scrollPortOf(row)).toBe(viewport);
    expect(scrollEventsOf(viewport)).toBe(viewport);
  });

  it('is the document while the page scrolls', () => {
    const { row } = view();
    document.documentElement.setAttribute('data-m-page-scroll', '');
    const port = scrollPortOf(row);
    expect(isDocumentPort(port)).toBe(true);
    expect(scrollEventsOf(port!)).toBe(window);
    expect(portRect(port!)).toMatchObject({ top: 0, bottom: window.innerHeight, height: window.innerHeight });
  });

  it('leaves a ScrollArea outside the phone view to its own box', () => {
    document.documentElement.setAttribute('data-m-page-scroll', '');
    const viewport = document.createElement('div');
    viewport.setAttribute('data-slot', 'scroll-area-viewport');
    const row = document.createElement('div');
    viewport.appendChild(row);
    document.body.appendChild(viewport);
    expect(scrollPortOf(row)).toBe(viewport);
  });

  it('has none for an element in no ScrollArea', () => {
    expect(scrollPortOf(document.createElement('div'))).toBe(null);
  });
});
