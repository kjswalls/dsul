import { describe, it, expect } from 'vitest';
import {
  dayPart,
  greeting,
  greetingName,
  needsYou,
} from '@/lib/ask-home';
import { clockTime } from '@/lib/format-chat-timestamp';
import type { Item } from '@/lib/planner-types';

/**
 * Ask home's words (lib/ask-home.ts). What is pinned here is what a glance at
 * the rail must never get wrong: the greeting turns at the right minute, and
 * what waits on the user is in the order it has waited.
 */

const TODAY = '2026-10-02';
const NOW = Date.parse('2026-10-02T15:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

function task(id: string, over: Record<string, unknown> = {}): Item {
  return {
    type: 'task',
    id,
    title: id,
    status: 'pending',
    isScheduled: false,
    order: 0,
    completedDates: [],
    startDate: TODAY,
    ...over,
  } as Item;
}

/* ── greeting ──────────────────────────────────────────────────────────── */

describe('dayPart', () => {
  it.each([
    [0, 'evening'],
    [3 * 60 + 59, 'evening'],
    [4 * 60, 'morning'],
    [11 * 60 + 59, 'morning'],
    [12 * 60, 'afternoon'],
    [16 * 60 + 59, 'afternoon'],
    [17 * 60, 'evening'],
    [23 * 60 + 59, 'evening'],
  ])('%i minutes is %s', (minutes, part) => {
    expect(dayPart(minutes)).toBe(part);
  });
});

describe('greeting', () => {
  it('is the day part and the first word of the name', () => {
    expect(greeting(9 * 60, 'Kirby Example')).toBe('Morning, Kirby');
    expect(greeting(13 * 60, 'Kirby')).toBe('Afternoon, Kirby');
    expect(greeting(20 * 60, '  Kirby  ')).toBe('Evening, Kirby');
  });

  it('is just the day part with no name, and "Hello" before the clock is known', () => {
    expect(greeting(9 * 60, null)).toBe('Morning');
    expect(greeting(9 * 60, '   ')).toBe('Morning');
    expect(greeting(null, 'Kirby')).toBe('Hello, Kirby');
    expect(greeting(null, null)).toBe('Hello');
  });

  it('leaves out a "first name" too long to be one', () => {
    expect(greetingName('a'.repeat(24))).toBe('a'.repeat(24));
    expect(greetingName('a'.repeat(25))).toBeNull();
    expect(greeting(9 * 60, 'itstoughbeingkirby@example.com')).toBe('Morning');
  });
});

describe('needsYou', () => {
  it('lists what an agent is waiting on, longest-waiting first, unstamped leading', () => {
    const items = [
      task('recent', { assignee: 'openclaw', aiStatus: 'blocked', aiStatusAt: ago(5 * MIN) }),
      task('old', { assignee: 'openclaw', aiStatus: 'blocked', aiStatusAt: ago(3 * HOUR) }),
      task('unstamped', { assignee: 'beacon', aiStatus: 'blocked' }),
      task('working', { assignee: 'openclaw', aiStatus: 'working', aiStatusAt: ago(MIN) }),
      task('nobody', { aiStatus: 'blocked' }),
      { type: 'habit', id: 'habit', title: 'h', assignee: 'openclaw', aiStatus: 'blocked' } as unknown as Item,
    ];
    expect(needsYou(items).map((i) => i.id)).toEqual(['unstamped', 'old', 'recent']);
  });
});

/* ── the clock ─────────────────────────────────────────────────────────── */

describe('clockTime', () => {
  const at = (iso: string) => Date.parse(iso);

  it('reads the clock with no am/pm, by the time setting', () => {
    expect(clockTime(at('2026-10-02T08:02:00Z'), 'UTC', '12h')).toBe('8:02');
    expect(clockTime(at('2026-10-02T08:02:00Z'), 'UTC', '24h')).toBe('08:02');
    expect(clockTime(at('2026-10-02T20:05:00Z'), 'UTC', '12h')).toBe('8:05');
    expect(clockTime(at('2026-10-02T20:05:00Z'), 'UTC', '24h')).toBe('20:05');
    expect(clockTime(at('2026-10-02T00:05:00Z'), 'UTC', '12h')).toBe('12:05');
    expect(clockTime(at('2026-10-02T00:05:00Z'), 'UTC', '24h')).toBe('00:05');
  });

  it('reads it in the user’s timezone', () => {
    expect(clockTime(at('2026-10-02T12:00:00Z'), 'America/New_York', '12h')).toBe('8:00');
  });
});
