import { describe, expect, it } from 'vitest';
import { seasonChip, seasonMonths } from '@/components/views/atlas/atlas-card-faces';
import type { AtlasCard } from '@/lib/atlas-model';

const card = (over: Partial<AtlasCard>) => ({ touch: { kind: 'unknown' }, ...over }) as AtlasCard;

describe('seasonMonths (S3)', () => {
  it('shows the span with a month either side, today marked in its month', () => {
    const m = seasonMonths('2026-12-01', '2027-02-28', '2026-12-12')!;
    expect(m.map((x) => x.label)).toEqual(['Nov', 'Dec', 'Jan', 'Feb', 'Mar']);
    expect(m.map((x) => !!x.inSpan)).toEqual([false, true, true, true, false]);
    expect(m[1].todayAt).toBeCloseTo(11.5 / 31);
    expect(m.filter((x) => x.todayAt !== undefined)).toHaveLength(1);
  });

  it('drops the padding when the span is long, and caps at twelve months', () => {
    expect(seasonMonths('2026-01-01', '2026-06-30', '2026-03-01')!.map((x) => x.label)).toEqual([
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    ]);
    expect(seasonMonths('2026-01-01', '2027-12-31', '2026-03-01')).toHaveLength(12);
  });

  it('has no strip for a season with no dates', () => {
    expect(seasonMonths(undefined, undefined, '2026-03-01')).toBeNull();
  });
});

describe('seasonChip (S3)', () => {
  const today = '2026-12-12';
  it('says how many weeks are left, then days, then the last day', () => {
    expect(seasonChip(card({ seasonOn: true, endsOn: '2027-02-28' }), today)).toBe('11 weeks left');
    expect(seasonChip(card({ seasonOn: true, endsOn: '2026-12-20' }), today)).toBe('8 days left');
    expect(seasonChip(card({ seasonOn: true, endsOn: today }), today)).toBe('last day');
  });

  it('says when a season starts, or that it is on or off', () => {
    expect(seasonChip(card({ seasonOn: false, startsOn: '2027-03-01' }), today)).toBe('starts Mar 1');
    expect(seasonChip(card({ seasonOn: true }), today)).toBe('on now');
    expect(seasonChip(card({ seasonOn: false }), today)).toBe('off');
    expect(seasonChip(card({ seasonOn: false, touch: { kind: 'ended', reason: 'seasonOver' } }), today)).toBeNull();
  });
});
