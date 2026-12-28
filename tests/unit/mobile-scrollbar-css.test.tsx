import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { ScrollArea } from '@/components/ui/scroll-area';

/**
 * The phone draws no scroll bar (Kirby, 2026-12-28). Its lists are held one
 * pixel taller than their view so they bounce, and Radix drew a thumb the
 * whole height of the screen for that pixel. jsdom applies the rules as
 * written, against the real component's markup.
 */
const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');
const RULE = /\.mobile-ground \[data-slot='scroll-area-scrollbar'\]\[data-orientation='vertical'\]\s*\{[^}]*\}/;

function bar(ground: string) {
  const { container } = render(
    <div className={ground}>
      <ScrollArea type="always">
        <p>row</p>
      </ScrollArea>
    </div>
  );
  return container.querySelector('[data-slot="scroll-area-scrollbar"]')!;
}

// jsdom has no ResizeObserver, which Radix's bar measures itself with.
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe('the phone lists’ scroll bar', () => {
  it('is hidden on the phone and still drawn on the desktop', () => {
    const style = document.createElement('style');
    style.textContent = css.match(RULE)![0];
    document.head.append(style);
    expect(getComputedStyle(bar('mobile-ground')).display).toBe('none');
    expect(getComputedStyle(bar('desktop')).display).not.toBe('none');
    style.remove();
  });

  it('drops the sideways bar only under a finger', () => {
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*\.mobile-ground \[data-slot='scroll-area-scrollbar'\] \{\s*display: none;/
    );
  });
});
