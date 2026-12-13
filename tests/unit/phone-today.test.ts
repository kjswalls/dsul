import { describe, it, expect } from 'vitest';
import {
  openingPart,
  partAfter,
  partPassed,
  partPreview,
  phoneLayouts,
  phoneView,
  stepPart,
  weekOf,
  weekRangeLabel,
} from '@/lib/phone-today';

/**
 * The phone's Today and Week rules (mobile overhaul phase 2): which part of
 * the day Buckets opens on and how a swipe walks the track, what the phone
 * draws for a stored scope and layout, and the Week title's words.
 */

describe('openingPart', () => {
  it('opens today on the part it is now', () => {
    expect(openingPart({ onToday: true, nowPart: 'afternoon', allChosen: false })).toBe('afternoon');
  });
  it('opens any other day on All', () => {
    expect(openingPart({ onToday: false, nowPart: null, allChosen: false })).toBe('all');
  });
  it('keeps All for someone who chose it last', () => {
    expect(openingPart({ onToday: true, nowPart: 'morning', allChosen: true })).toBe('all');
  });
  it('waits on All until the clock has been read', () => {
    expect(openingPart({ onToday: true, nowPart: null, allChosen: false })).toBe('all');
  });
});

describe('stepPart', () => {
  it('walks the track in order', () => {
    expect(stepPart('all', 1)).toBe('anytime');
    expect(stepPart('morning', 1)).toBe('afternoon');
    expect(stepPart('afternoon', -1)).toBe('morning');
  });
  it('stops at both ends instead of wrapping', () => {
    expect(stepPart('evening', 1)).toBe('evening');
    expect(stepPart('all', -1)).toBe('all');
  });
});

describe('partAfter and partPassed', () => {
  it('names the next part, and none after Evening', () => {
    expect(partAfter('anytime')).toBe('morning');
    expect(partAfter('afternoon')).toBe('evening');
    expect(partAfter('evening')).toBeNull();
  });
  it('marks the timed parts before now as passed, never Anytime or now itself', () => {
    expect(partPassed('morning', 'evening')).toBe(true);
    expect(partPassed('afternoon', 'evening')).toBe(true);
    expect(partPassed('evening', 'evening')).toBe(false);
    expect(partPassed('anytime', 'evening')).toBe(false);
    expect(partPassed('morning', null)).toBe(false);
  });
});

describe('partPreview', () => {
  it('reads the first row with its time and counts the rest', () => {
    expect(
      partPreview([
        { title: 'Lunch with Priya', time: '12:30' },
        { title: 'Email the landlord' },
        { title: 'Record the intro take', time: '3:00' },
      ])
    ).toBe('Lunch with Priya 12:30, +2');
  });
  it('has nothing to say about an empty part', () => {
    expect(partPreview([])).toBe('');
    expect(partPreview([{ title: 'Groceries' }])).toBe('Groceries');
  });
});

describe('phoneView', () => {
  it('draws Day as stored', () => {
    expect(phoneView('day', 'buckets')).toEqual({ scope: 'day', layout: 'buckets' });
    expect(phoneView('day', 'schedule')).toEqual({ scope: 'day', layout: 'schedule' });
  });
  it('draws Week Buckets, which is computer only, as Week List', () => {
    expect(phoneView('week', 'buckets')).toEqual({ scope: 'week', layout: 'list' });
    expect(phoneView('week', 'schedule')).toEqual({ scope: 'week', layout: 'schedule' });
  });
  it('draws Atlas as Day', () => {
    expect(phoneView('atlas', 'list')).toEqual({ scope: 'day', layout: 'list' });
  });
  it('offers List and Schedule on Week, all three on Day', () => {
    expect(phoneLayouts('week')).toEqual(['list', 'schedule']);
    expect(phoneLayouts('day')).toEqual(['list', 'buckets', 'schedule']);
  });
});

describe('the Week title', () => {
  it('writes a range inside one month as "Dec 6 to 12"', () => {
    expect(weekRangeLabel(new Date(2026, 11, 6), new Date(2026, 11, 12))).toBe('Dec 6 to 12');
  });
  it('names both months across a month end', () => {
    expect(weekRangeLabel(new Date(2026, 10, 29), new Date(2026, 11, 5))).toBe('Nov 29 to Dec 5');
  });
  it('names both years across New Year', () => {
    expect(weekRangeLabel(new Date(2026, 11, 27), new Date(2027, 0, 2))).toBe('Dec 27, 2026 to Jan 2, 2027');
  });
  it('builds the week from the user’s week start', () => {
    const sat = new Date(2026, 11, 12);
    expect(weekOf(sat, 'sunday')[0].getDate()).toBe(6);
    expect(weekOf(sat, 'monday')[0].getDate()).toBe(7);
    expect(weekOf(sat, 'saturday')[0].getDate()).toBe(12);
    expect(weekOf(sat, 'sunday')).toHaveLength(7);
  });
});
