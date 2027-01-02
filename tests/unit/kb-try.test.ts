import { afterEach, describe, expect, it } from 'vitest';
import { kbTryAttrs, readKbTry } from '@/lib/kb-try';

describe('Ask box attribute trials', () => {
  afterEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('is off until a browser asks, and keeps what it asked for', () => {
    expect(readKbTry()).toBe(0);
    window.history.replaceState(null, '', '/?kbtry=12');
    expect(readKbTry()).toBe(12);
    window.history.replaceState(null, '', '/');
    expect(readKbTry()).toBe(12);
    window.history.replaceState(null, '', '/?kbtry=0');
    expect(readKbTry()).toBe(0);
  });

  it('turns autocorrect off only in the control trial', () => {
    for (const m of [0, 1, 2, 3, 4, 5] as const) expect(kbTryAttrs(m)).not.toHaveProperty('autocorrect');
    expect(kbTryAttrs(1)).toEqual({ writingsuggestions: 'false' });
    expect(kbTryAttrs(6)).toEqual({ autocorrect: 'off', spellcheck: 'false' });
  });

  it('marks the page for trial 5 and clears it for any other', async () => {
    const { markKbTry } = await import('@/lib/kb-try');
    markKbTry(5);
    expect(document.documentElement.dataset.kbtry).toBe('5');
    markKbTry(8);
    expect(document.documentElement.dataset.kbtry).toBe('8');
    markKbTry(1);
    expect(document.documentElement.dataset.kbtry).toBeUndefined();
  });
});
