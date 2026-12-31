import { afterEach, describe, expect, it } from 'vitest';
import { kbTryAttrs, readKbTry } from '@/lib/kb-try';

describe('Ask box attribute trials', () => {
  afterEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('is off until a browser asks, and keeps what it asked for', () => {
    expect(readKbTry()).toBe(0);
    window.history.replaceState(null, '', '/?kbtry=2');
    expect(readKbTry()).toBe(2);
    window.history.replaceState(null, '', '/');
    expect(readKbTry()).toBe(2);
    window.history.replaceState(null, '', '/?kbtry=0');
    expect(readKbTry()).toBe(0);
  });

  it('never turns autocorrect off', () => {
    for (const m of [0, 1, 2, 3, 4] as const) expect(kbTryAttrs(m)).not.toHaveProperty('autocorrect');
    expect(kbTryAttrs(1)).toEqual({ writingsuggestions: 'false' });
  });
});
