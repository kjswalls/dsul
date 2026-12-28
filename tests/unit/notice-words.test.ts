import { describe, expect, it } from 'vitest';

import { noticeWords } from '@/lib/notice-words';

describe('what the tucked notice says for an action', () => {
  it.each([
    ['Complete task: Swim', 'Done', 'Swim', 'done'],
    ['Complete task on 2026-09-25: Swim', 'Done', 'Swim', 'done'],
    ['Complete items (3)', 'Done', '3 items', 'done'],
    ['Uncomplete habit: Read', 'Not done', 'Read', 'quiet'],
    ['Skip habit: Read', 'Skipped', 'Read', 'quiet'],
    ['Delete task: Swim', 'Deleted', 'Swim', 'bad'],
    ['Delete items (2)', 'Deleted', '2 items', 'bad'],
    ['Move task to 2026-12-28: Swim', 'Moved', 'Swim', 'quiet'],
    ['Move habit to morning: Read', 'Moved', 'Read', 'quiet'],
    ['Bulk add: 4 items', 'Added', '4 items', 'done'],
    ['Let go: Old idea', 'Let go', 'Old idea', 'quiet'],
  ])('%s', (label, word, name, tone) => {
    expect(noticeWords(label)).toMatchObject({ word, name, tone });
  });

  it('keeps a title whole, colons, numbers and all', () => {
    expect(noticeWords('Delete task: Buy: milk (2)').name).toBe('Buy: milk (2)');
    expect(noticeWords('Complete task: 1984').name).toBe('1984');
  });

  it('says a label it has no rule for whole, in grey', () => {
    expect(noticeWords('Hand off to OpenClaw: Swim')).toEqual({
      word: 'Hand off to OpenClaw: Swim',
      tone: 'quiet',
      glyph: 'undo',
    });
    expect(noticeWords('Moved to Tomorrow')).toMatchObject({ word: 'Moved to Tomorrow', glyph: 'move' });
  });
});
