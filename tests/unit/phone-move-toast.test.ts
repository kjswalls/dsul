import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The phone's Undo line after a move (lib/phone-move-toast.ts): the words, and
 * that it is tied to the one history entry the move wrote.
 */
const log: { id: string; label: string }[] = [];
vi.mock('@/lib/planner-store', () => ({ getActionLog: () => [...log] }));

import { phoneMoveLabel, sayPhoneMove, takePhoneMoveLabel } from '@/lib/phone-move-toast';

const TODAY = '2026-12-13';

describe('phoneMoveLabel', () => {
  it('words each move', () => {
    expect(phoneMoveLabel('braindump', null, TODAY)).toBe('Back in Braindump');
    expect(phoneMoveLabel('moved', '2026-12-14', TODAY)).toBe('Moved to Tomorrow');
    expect(phoneMoveLabel('moved', TODAY, TODAY)).toBe('Moved to Today');
    expect(phoneMoveLabel('moved', '2026-12-18', TODAY)).toBe('Moved to Fri, Dec 18');
    expect(phoneMoveLabel('skipped', TODAY, TODAY)).toBe('Skipped today');
    expect(phoneMoveLabel('skipped', '2026-12-17', TODAY)).toBe('Skipped Thu, Dec 17');
  });

  it('uses no em dash', () => {
    for (const l of [phoneMoveLabel('moved', '2026-12-20', TODAY), phoneMoveLabel('skipped', '2026-12-20', TODAY)]) {
      expect(l).not.toContain('—');
    }
  });
});

describe('sayPhoneMove', () => {
  beforeEach(() => {
    log.length = 0;
    log.push({ id: 'a0', label: 'Earlier' });
  });

  it('words the entry the write made, once', () => {
    sayPhoneMove(
      () => log.unshift({ id: 'a1', label: 'Move task to 2026-12-14: Swim' }),
      () => 'Moved to Tomorrow'
    );
    expect(takePhoneMoveLabel('a0')).toBeUndefined();
    expect(takePhoneMoveLabel('a1')).toBe('Moved to Tomorrow');
    expect(takePhoneMoveLabel('a1')).toBeUndefined();
  });

  it('says nothing for a write that made no entry', () => {
    const label = vi.fn(() => 'Moved to Tomorrow');
    sayPhoneMove(() => {}, label);
    expect(label).not.toHaveBeenCalled();
    expect(takePhoneMoveLabel('a0')).toBeUndefined();
  });

  it('a newer move replaces the older one', () => {
    sayPhoneMove(() => log.unshift({ id: 'a1', label: 'x' }), () => 'Moved to Tomorrow');
    sayPhoneMove(() => log.unshift({ id: 'a2', label: 'y' }), () => 'Back in Braindump');
    expect(takePhoneMoveLabel('a1')).toBeUndefined();
    expect(takePhoneMoveLabel('a2')).toBe('Back in Braindump');
  });
});
