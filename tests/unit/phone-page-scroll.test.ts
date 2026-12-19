import { afterEach, describe, expect, it } from 'vitest';

import { isDocumentPort, pageScrollIsUsers, pageScrollsAt, portRect, scrollPortOf } from '@/lib/phone-page-scroll';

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
  });

  it('is the document while the page scrolls', () => {
    const { row } = view();
    document.documentElement.setAttribute('data-m-page-scroll', '');
    const port = scrollPortOf(row);
    expect(isDocumentPort(port)).toBe(true);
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

  it('takes no page scroll as the user’s while a sheet is open or just after a field took focus', () => {
    expect(pageScrollIsUsers()).toBe(true);
    const sheet = document.createElement('div');
    sheet.setAttribute('data-vaul-drawer', '');
    document.body.appendChild(sheet);
    expect(pageScrollIsUsers()).toBe(false);
    sheet.remove();
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    expect(pageScrollIsUsers()).toBe(false);
  });

  it('sends a ScrollArea nested in the view to its own box', () => {
    document.documentElement.setAttribute('data-m-page-scroll', '');
    const { row } = view();
    const inner = document.createElement('div');
    inner.setAttribute('data-slot', 'scroll-area-viewport');
    const deep = document.createElement('div');
    inner.appendChild(deep);
    row.appendChild(inner);
    expect(scrollPortOf(deep)).toBe(inner);
  });
});
