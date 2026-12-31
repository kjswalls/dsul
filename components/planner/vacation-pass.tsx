'use client';

import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { addDays } from '@/lib/away';
import { formatAwayDay } from '@/lib/away-dates';
import { weekStartOf } from '@/lib/container-schedule';
import { cn } from '@/lib/utils';

/**
 * A trip drawn as a boarding pass (Kirby's pick, 2026-12-30: "like if Linear
 * made a boarding pass", mock vacation-dialog/mock-r3, "Ticket"). One inset and
 * two equal halves: its length along the top, the two days under it, a dotted
 * tear line, and a stub saying what doesn't pause. The days and the keep list
 * open in the stub's place, so the halves never move. Starting a trip tears the
 * stub off (`torn`). The look is `.vac-pass` in globals.css.
 */
export type PassPart = 'leave' | 'back' | 'keep';

const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const gap = (a: string, b: string) => Math.round((utc(b) - utc(a)) / 864e5);
const say = (d: string, opts: Intl.DateTimeFormatOptions) => new Date(utc(d)).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
const monthOf = (d: string) => say(d, { month: 'short' });

/** Five weeks on show, and how far an arrow goes: one week stays in view. */
const WEEKS = 5;
const STEP = 4;

export function VacationPass({
  todayStr,
  startsOn,
  endsOn,
  onTrip,
  fixedStart,
  part,
  onPart,
  weekStartDay,
  onLeave,
  onBack,
  keepLabel,
  keepList,
  torn,
}: {
  todayStr: string;
  startsOn: string;
  /** The day you're back, or none for "until I'm back". */
  endsOn?: string;
  /** The trip is on, so the line along the top counts its days. */
  onTrip: boolean;
  /** Its first day has passed, and can't move. */
  fixedStart: boolean;
  part: PassPart | null;
  onPart: (part: PassPart | null) => void;
  weekStartDay: 'sunday' | 'monday' | 'saturday';
  onLeave: (day: string) => void;
  onBack: (day: string | null) => void;
  keepLabel: ReactNode;
  keepList: ReactNode;
  torn: boolean;
}) {
  const days = endsOn ? gap(startsOn, endsOn) : 0;
  const day = gap(startsOn, todayStr) + 1;
  const length = onTrip ? `Day ${day}${days ? ` of ${days}` : ''}` : days ? `${days} ${days === 1 ? 'day' : 'days'}` : 'Open ended';
  // Two lines with the words between them: each holds half the trip.
  const along = !onTrip ? 0 : days ? Math.min(1, day / days) * 2 : 0.25;
  const picking = part === 'leave' || part === 'back';

  const half = (id: 'leave' | 'back', label: string, date: string | undefined) => {
    const today = date === todayStr;
    const body = (
      <>
        <span className={cn('block text-[13px] text-muted-foreground', part === id && 'font-medium text-foreground')}>{label}</span>
        <span
          className={cn(
            'block truncate text-[29px] leading-[1.2] font-semibold tracking-[-0.035em] tabular-nums transition-colors',
            !date && 'font-medium',
            (!date || (picking && part !== id)) && 'text-muted-foreground'
          )}
        >
          {!date ? 'Open' : today ? 'Today' : say(date, { month: 'short', day: 'numeric' })}
        </span>
        <span className="block truncate text-[13px] text-muted-foreground">
          {!date ? 'Until you’re back' : today ? formatAwayDay(date) : say(date, { weekday: 'long' })}
        </span>
      </>
    );
    const box = cn('block min-w-0 pt-3.5 pb-3 text-left', id === 'leave' ? 'pl-4' : 'pr-4');
    if (id === 'leave' && fixedStart) return <div className={box}>{body}</div>;
    return (
      <button
        type="button"
        aria-expanded={part === id}
        data-testid={`vacation-${id}-on`}
        onClick={() => onPart(part === id ? null : id)}
        className={box}
      >
        {body}
      </button>
    );
  };

  return (
    <div className="vac-pass shrink-0" data-torn={torn || undefined} data-testid="vacation-pass">
      <div className="vac-pass-top">
        <div className="vac-rail" data-on={onTrip || undefined} data-open={!endsOn || undefined} data-testid="vacation-length">
          <i>{onTrip && <b style={{ width: `${Math.min(1, along) * 100}%` }} />}</i>
          <span>{length}</span>
          <i>{along > 1 && <b style={{ width: `${(along - 1) * 100}%` }} />}</i>
        </div>
        <div className="grid grid-cols-2">
          {half('leave', fixedStart ? 'Left' : 'Leaving', startsOn)}
          {half('back', 'Back on', endsOn)}
        </div>
      </div>
      <span aria-hidden className="vac-notch" data-side="left" />
      <span aria-hidden className="vac-notch" data-side="right" />
      <div className="vac-pass-low">
        {picking ? (
          <PassDays
            key={part}
            which={part}
            todayStr={todayStr}
            startsOn={startsOn}
            endsOn={endsOn}
            weekStartDay={weekStartDay}
            onPick={(d) => (part === 'leave' ? onLeave(d) : onBack(d))}
            onNone={() => onBack(null)}
          />
        ) : (
          <>
            <button
              type="button"
              aria-expanded={part === 'keep'}
              onClick={() => onPart(part === 'keep' ? null : 'keep')}
              className="flex min-h-[46px] w-full items-center gap-3 px-4 text-left text-sm text-muted-foreground"
              data-testid="vacation-change-paused"
            >
              <span className="shrink-0">Doesn’t pause</span>
              <span className="ml-auto flex min-w-0 items-center gap-1.5 font-medium text-foreground" data-testid="vacation-keeps">
                {keepLabel}
              </span>
              <ChevronRight
                aria-hidden
                className={cn('-ml-1.5 size-3.5 shrink-0 transition-transform motion-reduce:transition-none', part === 'keep' && 'rotate-90')}
                strokeWidth={2}
              />
            </button>
            {part === 'keep' && keepList}
          </>
        )}
      </div>
    </div>
  );
}

/** Five weeks from this one, not a month, so a trip over New Year is one stretch. */
function PassDays({
  which,
  todayStr,
  startsOn,
  endsOn,
  weekStartDay,
  onPick,
  onNone,
}: {
  which: 'leave' | 'back';
  todayStr: string;
  startsOn: string;
  endsOn?: string;
  weekStartDay: 'sunday' | 'monday' | 'saturday';
  onPick: (day: string) => void;
  onNone: () => void;
}) {
  const first = weekStartOf(todayStr, weekStartDay);
  const [week, setWeek] = useState(() => {
    const chosen = (which === 'back' && endsOn) || startsOn;
    const w = Math.floor(gap(first, chosen) / 7);
    return w < WEEKS ? 0 : w - 1;
  });
  const from = addDays(first, week * 7);
  const days = Array.from({ length: WEEKS * 7 }, (_, i) => addDays(from, i));
  const last = days[days.length - 1];
  const oneMonth = from.slice(0, 7) === last.slice(0, 7);
  const min = which === 'leave' ? todayStr : addDays(startsOn > todayStr ? startsOn : todayStr, 1);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const at = (e.target as HTMLElement).dataset.date;
    if (!by || !at) return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>(`[data-date="${addDays(at, by)}"]`)?.focus();
  };

  const arrow = 'flex h-11 w-10 items-center justify-center text-muted-foreground disabled:opacity-30';
  return (
    <div className="px-2.5 pb-2.5" data-testid="vacation-days">
      <div className="flex h-11 items-center pl-1.5">
        <span className="text-[15px] font-semibold" aria-live="polite">
          {oneMonth ? say(from, { month: 'long' }) : `${monthOf(from)} to ${monthOf(last)}`}
        </span>
        {which === 'back' && (
          <button
            type="button"
            aria-pressed={!endsOn}
            onClick={onNone}
            className="relative ml-auto h-8 rounded-[10px] px-2.5 text-[13.5px] font-medium text-muted-foreground after:absolute after:-inset-y-1.5 after:inset-x-0 aria-pressed:bg-foreground/[0.07] aria-pressed:text-foreground"
            data-testid="vacation-leave-open"
          >
            Leave open
          </button>
        )}
        <button type="button" aria-label="Earlier" disabled={week === 0} onClick={() => setWeek(Math.max(0, week - STEP))} className={cn(arrow, which === 'leave' && 'ml-auto')}>
          <ChevronLeft className="size-[18px]" strokeWidth={1.8} aria-hidden />
        </button>
        <button type="button" aria-label="Later" onClick={() => setWeek(week + STEP)} className={arrow}>
          <ChevronRight className="size-[18px]" strokeWidth={1.8} aria-hidden />
        </button>
      </div>
      <div aria-hidden className="grid grid-cols-7 pb-[3px] text-center text-xs text-muted-foreground">
        {days.slice(0, 7).map((d) => (
          <span key={d}>{say(d, { weekday: 'narrow' })}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 text-center tabular-nums" onKeyDown={onKeyDown}>
        {days.map((d, i) => {
          const start = d === startsOn;
          const end = d === endsOn;
          return (
            <button
              key={d}
              type="button"
              disabled={d < min}
              aria-label={say(d, { weekday: 'long', month: 'long', day: 'numeric' })}
              aria-pressed={start || end}
              data-date={d}
              data-testid={`vacation-day-${d}`}
              data-in={(endsOn && ((d > startsOn && d < endsOn) ? 'mid' : start && i % 7 < 6 ? 'start' : end && i % 7 > 0 ? 'end' : undefined)) || undefined}
              onClick={() => onPick(d)}
              className="vac-day"
            >
              <span>
                {(d.endsWith('-01') || (i === 0 && !oneMonth)) && <small>{monthOf(d)}</small>}
                {Number(d.slice(8))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
