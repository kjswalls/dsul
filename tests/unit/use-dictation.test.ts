import { describe, expect, it } from 'vitest';
import { joinDictation } from '@/hooks/use-dictation';

describe('joinDictation', () => {
  it('puts what was heard after what was typed, one space between', () => {
    expect(joinDictation('', ' hello ')).toBe('hello');
    expect(joinDictation('move', 'gym')).toBe('move gym');
    expect(joinDictation('move ', 'gym')).toBe('move gym');
    expect(joinDictation('move', '  ')).toBe('move');
  });
});
