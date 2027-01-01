import { describe, expect, it } from 'vitest';
import { rowName, typedCommandName, typedLength, typedNamesFirst } from '@/lib/commands/names';
import type { CommandRow } from '@/lib/commands/match';

const row = (aliases: string[] | undefined, extra: Partial<CommandRow> = {}) =>
  ({ value: 'x', label: 'X', disabled: false, command: { id: 'x', aliases }, ...extra }) as unknown as CommandRow;
const today = row(['today']);
const tomorrow = row(['tomorrow']);

describe('rowName', () => {
  it('leads with the first name, or the one being typed', () => {
    const braindump = row(['braindump', 'inbox']);
    expect(rowName(braindump, '')).toBe('braindump');
    expect(rowName(braindump, 'in')).toBe('inbox');
    expect(rowName(braindump, 'go to')).toBe('braindump');
  });
  it('answers with the option, and nothing for a command with no name', () => {
    const dark = { value: 'dark', label: 'Dark', aliases: ['dark'] } as CommandRow['arg'];
    expect(rowName(row(['theme'], { arg: dark }), 'da')).toBe('dark');
    expect(rowName(row(undefined), 'rou')).toBeUndefined();
  });
});

describe('typedLength', () => {
  it('counts only letters typed from the front of the name', () => {
    expect(typedLength('today', 'To')).toBe(2);
    expect(typedLength('skip', 'today')).toBe(0);
    expect(typedLength('vacation', 'vacation until tue')).toBe(8);
  });
});

describe('typedCommandName', () => {
  it('marks a name on its way, then whole', () => {
    expect(typedCommandName('/to', [today, tomorrow])).toEqual({ start: 0, end: 3, whole: false });
    expect(typedCommandName('/today', [tomorrow, today])).toEqual({ start: 0, end: 6, whole: true });
    expect(typedCommandName(' / today ', [today])).toEqual({ start: 1, end: 8, whole: true });
  });
  it('stops at the name when a value follows', () => {
    const away = row(['vacation'], { inlineArg: 'until tue' });
    expect(typedCommandName('/vacation until tue', [away])).toEqual({ start: 0, end: 9, whole: true });
  });
  it('marks nothing for the bare slash, plain words, or a name that cannot run', () => {
    expect(typedCommandName('/', [today])).toBeNull();
    expect(typedCommandName('today', [today])).toBeNull();
    expect(typedCommandName('/go to', [today])).toBeNull();
    expect(typedCommandName('/today', [row(['today'], { disabled: true })])).toBeNull();
  });
});

describe('typedNamesFirst', () => {
  it('moves the names being typed up and keeps both halves in order', () => {
    const toggle = row(['motion']);
    const unnamed = row(undefined);
    expect(typedNamesFirst([toggle, tomorrow, unnamed, today], 'to')).toEqual([tomorrow, today, toggle, unnamed]);
    expect(typedNamesFirst([toggle, today], '')).toEqual([toggle, today]);
  });
});
