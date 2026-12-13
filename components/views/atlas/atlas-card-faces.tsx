'use client';

import type { AtlasCard } from '@/lib/atlas-model';
import { ATLAS_COPY } from '@/lib/atlas-copy';
import { formatDay } from '@/lib/active';
import { addDaysStr, daysBetween, weekdayOf } from '@/lib/container-schedule';
import { cn } from '@/lib/utils';

/**
 * The parts of an Atlas card that are shaped by its kind (Kirby's picks,
 * 2026-12-07 to 12-12, on the "Atlas cards and saved views" canvas):
 *
 * - project P2: a progress ring in the header and its dated steps;
 * - goal G1: a milestone path with the next milestone's date under it;
 * - routine R3: this week's days, one small column of bars a day;
 * - season S3: a strip of months with the season's span shaded and today marked.
 *
 * Information only: nothing here ticks, drags or opens. No opacity anywhere,
 * so the accent never dims (design D8); a mark that is "not yet" is a hollow
 * ring or a well, never a faded fill.
 */

const RING_R = 12;
const RING_C = 2 * Math.PI * RING_R;

/** P2's ring: lit out of total. Thinner while the card rests (its hollow square's job). */
export function AtlasProgressRing({ card, resting }: { card: AtlasCard; resting: boolean }) {
  const pct = card.total > 0 ? Math.min(1, card.lit / card.total) : 0;
  const width = resting ? 2 : 4;
  return (
    <svg
      width={30}
      height={30}
      viewBox="0 0 30 30"
      role="img"
      aria-label={ATLAS_COPY.ringLabel(card.lit, card.total)}
      data-testid="atlas-card-ring"
      className="flex-none"
    >
      <circle cx={15} cy={15} r={RING_R} fill="none" stroke="var(--border)" strokeWidth={width} />
      {pct > 0 && (
        <circle
          cx={15}
          cy={15}
          r={RING_R}
          fill="none"
          stroke={card.color}
          strokeWidth={width}
          strokeLinecap="round"
          strokeDasharray={`${RING_C * pct} ${RING_C}`}
          transform="rotate(-90 15 15)"
        />
      )}
    </svg>
  );
}

/** G1's path: one diamond per milestone, done ones filled, the next one ringed. */
export function AtlasGoalPath({ card }: { card: AtlasCard }) {
  const list = (card.milestones ?? []).slice(0, 8);
  if (list.length === 0) return null;
  const at = (i: number) => (list.length === 1 ? 50 : (i / (list.length - 1)) * 100);
  let lastDone = -1;
  list.forEach((m, i) => {
    if (m.done) lastDone = i;
  });
  const nextIndex = list.findIndex((m) => m.next);
  const next = nextIndex >= 0 ? list[nextIndex] : null;
  return (
    <div className="relative h-[30px]" data-testid="atlas-milestones" aria-label={ATLAS_COPY.milestonePath}>
      <i aria-hidden className="absolute inset-x-[5px] top-[5px] h-0.5 rounded-full bg-border" />
      {lastDone > 0 && (
        <i
          aria-hidden
          className="absolute left-[5px] top-[5px] h-0.5 rounded-full"
          style={{ width: `calc((100% - 10px) * ${at(lastDone) / 100})`, background: card.color }}
        />
      )}
      <ol className={cn('absolute inset-x-0 top-0 flex', list.length === 1 ? 'justify-center' : 'justify-between')}>
        {list.map((m) => (
          <li key={m.id} data-milestone-next={m.next ? 'true' : undefined} data-milestone-done={m.done ? 'true' : undefined}>
            <i
              aria-hidden
              className="block size-2.5 rotate-45 rounded-[2px] bg-card"
              style={
                m.done
                  ? { background: card.color }
                  : { boxShadow: `inset 0 0 0 ${m.next ? 2 : 1.5}px ${m.next ? card.color : 'var(--muted-foreground)'}` }
              }
            />
            <span className="sr-only">
              {m.title}
              {m.day ? `, ${formatDay(m.day)}` : ''}
            </span>
          </li>
        ))}
      </ol>
      {next?.day && (
        <span
          aria-hidden
          className="absolute top-[16px] whitespace-nowrap text-2xs tabular-nums text-muted-foreground"
          style={{ left: `clamp(0px, calc(${at(nextIndex)}% - 18px), calc(100% - 36px))` }}
        >
          {formatDay(next.day)}
        </span>
      )}
    </div>
  );
}

const WEEK_BARS = 6;
const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** R3's week: a column of bars a day, the done share lit, today on a well. */
export function AtlasRoutineWeek({ card, todayStr, compact = false }: { card: AtlasCard; todayStr: string; compact?: boolean }) {
  const week = card.week ?? [];
  if (week.length === 0) return null;
  const most = Math.min(WEEK_BARS, Math.max(1, ...week.map((d) => d.total)));
  return (
    <div className="grid grid-cols-7 gap-1" data-testid="atlas-week" role="list" aria-label={ATLAS_COPY.thisWeek}>
      {week.map((d) => {
        const bars = d.total === 0 ? 0 : Math.min(most, d.total);
        const lit = d.total === 0 ? 0 : Math.round((d.done / d.total) * bars);
        const today = d.day === todayStr;
        return (
          <span
            key={d.day}
            role="listitem"
            aria-label={ATLAS_COPY.weekDay(formatDay(d.day), d.done, d.total)}
            data-week-day={d.day}
            data-today={today ? 'true' : undefined}
            data-done={d.done}
            className={cn(
              'flex flex-col items-center gap-1 rounded-[7px] pb-[5px] pt-1 text-2xs',
              today ? 'bg-accent text-foreground' : 'text-muted-foreground'
            )}
          >
            {!compact && <span aria-hidden>{DAY_LETTER[weekdayOf(d.day)]}</span>}
            <span aria-hidden className="flex flex-col-reverse gap-0.5" style={{ minHeight: most * 6 - 2 }}>
              {Array.from({ length: bars }, (_, i) => (
                <i
                  key={i}
                  className="block h-1 w-2 rounded-[1px]"
                  style={{ background: i < lit ? card.color : 'var(--border)' }}
                />
              ))}
            </span>
          </span>
        );
      })}
    </div>
  );
}

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface SeasonMonth {
  /** yyyy-MM. */
  key: string;
  label: string;
  inSpan: boolean;
  /** Where today falls in this month (0 to 1), when it does. */
  todayAt?: number;
}

function monthKey(y: number, m: number): string {
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

function monthParts(day: string): [number, number] {
  const [y, m] = day.split('-').map(Number);
  return [y, m - 1];
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

/**
 * S3's months: the season's span with a month either side when it fits in
 * seven, else the span alone (at most twelve). A season with no dates has no
 * strip (null): one switched on by hand is a state, not a stretch of time.
 */
export function seasonMonths(startsOn: string | undefined, endsOn: string | undefined, todayStr: string): SeasonMonth[] | null {
  if (!startsOn && !endsOn) return null;
  const start = startsOn ?? addDaysStr(endsOn!, -60);
  const end = endsOn ?? addDaysStr(startsOn!, 60);
  if (end < start) return null;
  const [sy, sm] = monthParts(start);
  const [ey, em] = monthParts(end);
  const span = (ey - sy) * 12 + (em - sm) + 1;
  const pad = span + 2 <= 7 ? 1 : 0;
  const count = Math.min(12, span + pad * 2);
  const [ty, tm] = monthParts(todayStr);
  const out: SeasonMonth[] = [];
  for (let i = 0; i < count; i += 1) {
    const idx = sy * 12 + sm - pad + i;
    const y = Math.floor(idx / 12);
    const m = idx % 12;
    const key = monthKey(y, m);
    const inSpan = key >= monthKey(sy, sm) && key <= monthKey(ey, em);
    const todayAt =
      y === ty && m === tm ? (Number(todayStr.slice(8, 10)) - 0.5) / daysInMonth(y, m) : undefined;
    out.push({ key, label: MONTH[m], inSpan, ...(todayAt !== undefined ? { todayAt } : {}) });
  }
  return out;
}

/** S3's strip. Today's line is ink, never the accent. */
export function AtlasSeasonMonths({ card, todayStr, compact = false }: { card: AtlasCard; todayStr: string; compact?: boolean }) {
  const months = seasonMonths(card.startsOn, card.endsOn, todayStr);
  if (!months) return null;
  return (
    <div
      className="grid gap-1"
      style={{ gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` }}
      data-testid="atlas-season-months"
      role="list"
      aria-label={ATLAS_COPY.seasonMonths}
    >
      {months.map((m) => (
        <span
          key={m.key}
          role="listitem"
          data-month={m.key}
          data-in-span={m.inSpan ? 'true' : undefined}
          className={cn(
            'flex flex-col gap-1 text-center text-2xs',
            m.todayAt !== undefined ? 'text-foreground' : 'text-muted-foreground'
          )}
        >
          <i
            aria-hidden
            className={cn('relative block h-[22px] overflow-hidden rounded-[5px]', !m.inSpan && 'bg-surface-3')}
            style={m.inSpan ? { background: `color-mix(in oklch, ${card.color} 45%, var(--card))` } : undefined}
          >
            {m.todayAt !== undefined && (
              <i
                data-testid="atlas-season-today"
                className="absolute inset-y-0 w-0.5 bg-foreground"
                style={{ left: `calc(${(m.todayAt * 100).toFixed(1)}% - 1px)` }}
              />
            )}
          </i>
          {compact ? m.label.charAt(0) : m.label}
        </span>
      ))}
    </div>
  );
}

/** The header chip on a season: how long is left, or when it starts. */
export function seasonChip(card: AtlasCard, todayStr: string): string | null {
  if (card.seasonOn) {
    if (!card.endsOn) return ATLAS_COPY.seasonOnNow;
    const d = daysBetween(todayStr, card.endsOn);
    if (d <= 0) return ATLAS_COPY.lastDay;
    if (d < 14) return ATLAS_COPY.daysLeft(d);
    return ATLAS_COPY.weeksLeft(Math.floor(d / 7));
  }
  if (card.startsOn && card.startsOn > todayStr) return ATLAS_COPY.startsOn(formatDay(card.startsOn));
  if (card.touch.kind === 'ended') return null;
  return ATLAS_COPY.seasonOff;
}

/** S3's "turns on" lines: the season's routines, by colour and name. */
export function AtlasSeasonRoutines({ card, max }: { card: AtlasCard; max: number }) {
  const list = (card.routines ?? []).slice(0, max);
  if (list.length === 0) return null;
  return (
    <ul className="flex flex-col" data-testid="atlas-season-routines" aria-label={ATLAS_COPY.turnsOn}>
      {list.map((r) => (
        <li key={r.id} className="flex h-[26px] items-center gap-2 text-xs">
          <i aria-hidden className="size-2 flex-none rounded-[3px]" style={{ background: r.color }} />
          <span className="min-w-0 truncate">{r.name}</span>
        </li>
      ))}
    </ul>
  );
}

/** P2's footer: the soonest date among open steps not already on the card. */
export function nextDateAfter(card: AtlasCard, shownIds: ReadonlySet<string>, todayStr: string): string | null {
  let best: string | undefined;
  for (const m of card.openRows) {
    if (shownIds.has(m.item.id)) continue;
    const raw = 'startDate' in m.item ? (m.item as { startDate?: string }).startDate : undefined;
    const day = raw?.slice(0, 10);
    if (!day || day < todayStr) continue;
    if (!best || day < best) best = day;
  }
  return best ? ATLAS_COPY.cardNextDate(formatDay(best)) : null;
}
