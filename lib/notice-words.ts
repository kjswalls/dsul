/**
 * An action-log label as the tucked notice says it: a short word for
 * what happened, then what it happened to ("Done  Call the dentist"), with the
 * glyph and the colour of its countdown line. The colour says what happened
 * (Kirby, 2026-12-27): lime for done, red for a delete or something wrong,
 * grey for everything else.
 *
 * Only the wording changes. The log keeps its own labels, which are matched by
 * prefix elsewhere (hooks/use-undo-toast.ts), and a label no rule knows is
 * said whole.
 */
export type NoticeTone = 'done' | 'bad' | 'quiet';
export type NoticeGlyph = 'check' | 'trash' | 'move' | 'skip' | 'undo';

export type NoticeWords = {
  word: string;
  /** What it happened to: an item's title, a count. */
  name?: string;
  tone: NoticeTone;
  glyph: NoticeGlyph;
};

type Rule = [RegExp, Omit<NoticeWords, 'name'>];

/** Each pattern's one group is the name. `[^:]*` never reaches into a title. */
const RULES: Rule[] = [
  [/^Complete (?:task|habit)(?: on [\d-]+)?: ([\s\S]+)$/, { word: 'Done', tone: 'done', glyph: 'check' }],
  [/^Uncomplete (?:task|habit)(?: on [\d-]+)?: ([\s\S]+)$/, { word: 'Not done', tone: 'quiet', glyph: 'undo' }],
  [/^Complete items \((\d+)\)$/, { word: 'Done', tone: 'done', glyph: 'check' }],
  [/^Uncomplete items \((\d+)\)$/, { word: 'Not done', tone: 'quiet', glyph: 'undo' }],
  [/^Skip habit: ([\s\S]+)$/, { word: 'Skipped', tone: 'quiet', glyph: 'skip' }],
  [/^Delete (?:task|habit|project): ([\s\S]+)$/, { word: 'Deleted', tone: 'bad', glyph: 'trash' }],
  [/^Delete items \((\d+)\)$/, { word: 'Deleted', tone: 'bad', glyph: 'trash' }],
  [/^Reset habit: ([\s\S]+)$/, { word: 'Reset', tone: 'quiet', glyph: 'undo' }],
  [/^Pause habit: ([\s\S]+)$/, { word: 'Paused', tone: 'quiet', glyph: 'skip' }],
  [/^Unschedule task: ([\s\S]+)$/, { word: 'Unscheduled', tone: 'quiet', glyph: 'move' }],
  [/^Schedule (?:task|habit|items): ([\s\S]+)$/, { word: 'Scheduled', tone: 'quiet', glyph: 'move' }],
  [/^Move (?:task|habit) to [^:]*: ([\s\S]+)$/, { word: 'Moved', tone: 'quiet', glyph: 'move' }],
  [/^Move one day (?:back )?to [^:]*: ([\s\S]+)$/, { word: 'Moved', tone: 'quiet', glyph: 'move' }],
  [/^Move task (?:into|out of) project block: ([\s\S]+)$/, { word: 'Moved', tone: 'quiet', glyph: 'move' }],
  [/^Reset streak: ([\s\S]+)$/, { word: 'Streak reset', tone: 'quiet', glyph: 'undo' }],
  [/^Bulk add: ([\s\S]+)$/, { word: 'Added', tone: 'done', glyph: 'check' }],
  [/^Let go: ([\s\S]+)$/, { word: 'Let go', tone: 'quiet', glyph: 'move' }],
];

export function noticeWords(label: string): NoticeWords {
  for (const [pattern, words] of RULES) {
    const name = pattern.exec(label)?.[1];
    if (name === undefined) continue;
    return { ...words, name: /^\d+$/.test(name) && pattern.source.includes('items') ? `${name} items` : name };
  }
  // The phone's own sentences (lib/phone-move-toast.ts) are already short.
  if (/^Skipped /.test(label)) return { word: label, tone: 'quiet', glyph: 'skip' };
  if (/^(Moved |Move |Back in )/.test(label)) return { word: label, tone: 'quiet', glyph: 'move' };
  return { word: label, tone: 'quiet', glyph: 'undo' };
}
