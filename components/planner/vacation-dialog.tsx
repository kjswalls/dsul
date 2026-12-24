'use client';

import { useEffect, useMemo, useState } from 'react';
import { Palmtree } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button, ButtonKey } from '@/components/ui/button';
import { DECK_DIALOG } from '@/components/ui/deck-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePlannerStore } from '@/lib/planner-store';
import { useAwayStore } from '@/lib/away-store';
import { addDays, EMPTY_KEEP, type AwayKeep } from '@/lib/away';
import { formatAwayDay, shortAwayDay } from '@/lib/away-dates';
import {
  activeTrip,
  awayInputsNow,
  beeminderHeld,
  defaultKeep,
  endVacation,
  keepChoices,
  keepSentence,
  startVacation,
} from '@/lib/away-actions';
import { toDateStr } from '@/lib/recurrence';
import { cn } from '@/lib/utils';

/**
 * Vacation mode's card: two optional dates (no first day = today, no day back =
 * until you say so), one sentence about what keeps going, and a
 * picker behind "Change what's paused". Opened from the user menu, the ⌘K
 * line's chip, the toast and the line beside the date.
 *
 * Before a trip it starts one; on a trip it says until when and ends it. The
 * keep list it starts with is the month's every-day habits (suggestKeeps), and
 * anything added in the app while away keeps going on its own (planner-store's
 * persistNewItem), which is why the picker says so instead of asking.
 */
export function VacationDialog({
  open,
  editKeep,
  onOpenChange,
}: {
  open: boolean;
  editKeep?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const items = usePlannerStore((s) => s.items);
  const routines = usePlannerStore((s) => s.routines);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const periods = useAwayStore((s) => s.periods);
  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const todayStr = toDateStr(new Date(), tz);
  const trip = activeTrip(periods, todayStr);

  // '' in either is a real answer: leaving today, and no day back yet.
  const [leaveOn, setLeaveOn] = useState('');
  const [backOn, setBackOn] = useState('');
  const [keep, setKeep] = useState<AwayKeep>(EMPTY_KEEP);
  const [picking, setPicking] = useState(false);

  // Seeded each time the card opens, from the trip if there is one.
  useEffect(() => {
    if (!open) return;
    const now = awayInputsNow();
    const t = activeTrip(useAwayStore.getState().periods, now.todayStr);
    setLeaveOn(t && t.startsOn > now.todayStr ? t.startsOn : '');
    setBackOn(t?.endsOn ?? '');
    setKeep(t?.keep ?? defaultKeep(now.items, now.todayStr));
    setPicking(!!editKeep);
  }, [open, editKeep]);

  const choices = useMemo(() => keepChoices(items), [items]);
  const sentence = keepSentence(keep, items, routines);
  const staked = useMemo(() => beeminderHeld(keep, items, routines), [keep, items, routines]);
  // A trip that is under way keeps its first day; only its end can move.
  const underWay = !!trip && trip.startsOn < todayStr;
  const startsOn = underWay ? trip.startsOn : leaveOn || todayStr;
  const firstDay = startsOn > todayStr ? startsOn : todayStr;
  const dateError =
    !underWay && startsOn < todayStr
      ? 'The first day away can’t be in the past.'
      : backOn && backOn <= firstDay
        ? `The day you’re back needs to be after ${startsOn > todayStr ? 'you leave' : 'today'}.`
        : null;
  const changed =
    !!trip &&
    (trip.startsOn !== startsOn ||
      (trip.endsOn ?? '') !== backOn ||
      JSON.stringify(trip.keep.itemIds) !== JSON.stringify(keep.itemIds) ||
      JSON.stringify(trip.keep.routineIds) !== JSON.stringify(keep.routineIds));

  const toggle = (field: 'itemIds' | 'routineIds', id: string, on: boolean) =>
    setKeep((k) => ({ ...k, [field]: on ? [...k[field], id] : k[field].filter((x) => x !== id) }));

  const submit = () => {
    if (dateError) return;
    if (!trip || changed) startVacation({ startsOn, endsOn: backOn || undefined, keep });
    onOpenChange(false);
  };

  const title = trip
    ? trip.startsOn > todayStr
      ? `Vacation from ${formatAwayDay(trip.startsOn)}`
      : `Vacation until ${trip.endsOn ? shortAwayDay(trip.endsOn, todayStr) : 'you’re back'}`
    : 'Vacation mode';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={DECK_DIALOG.content}
        data-testid="vacation-dialog"
        // Never the first date: a caret there hides what empty means. Enter
        // starts a trip as it stands; on a trip there is nothing to save yet.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const card = e.currentTarget as HTMLElement;
          const start = trip ? null : card.querySelector<HTMLElement>('[data-testid="vacation-submit"]');
          (start ?? card).focus();
        }}
      >
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className={cn(DECK_DIALOG.body, 'gap-4')}>
            <DialogHeader className="gap-2 text-left">
              <DialogTitle className={DECK_DIALOG.title}>{title}</DialogTitle>
              <DialogDescription>
                Pauses your habits and dated tasks while you’re away, then brings them back gently.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              {/* One under the other on a phone: iOS gives a native date field a
                  width of its own that a half column can't hold. */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {!underWay && (
                  <OptionalDay
                    id="vacation-leave-on"
                    label="Leaving"
                    empty="Today"
                    value={leaveOn}
                    min={todayStr}
                    onChange={setLeaveOn}
                  />
                )}
                <OptionalDay
                  id="vacation-back-on"
                  label="Back on"
                  empty="Not sure yet"
                  value={backOn}
                  min={addDays(firstDay, 1)}
                  onChange={setBackOn}
                />
              </div>
              {(dateError || !backOn) && (
                <p
                  className={cn('text-xs', dateError ? 'text-destructive' : 'text-muted-foreground')}
                  role={dateError ? 'alert' : undefined}
                  data-testid="vacation-date-note"
                >
                  {dateError ?? 'With no day back, it stays on until you end it.'}
                </p>
              )}
            </div>

            <p className="text-sm text-foreground" data-testid="vacation-keep-sentence">
              {sentence}
              {!trip && ' It comes back gently after.'}
            </p>

            {picking ? (
              <div className="space-y-2" data-testid="vacation-keep-picker">
                <div>
                  <p className="text-sm font-medium text-foreground">What keeps going on vacation</p>
                  {!trip && (
                    <p className="text-xs text-muted-foreground">
                      Picked from what you’ve done every day this month.
                    </p>
                  )}
                </div>
                <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                  {routines.map((r) => (
                    <KeepRow
                      key={`r:${r.id}`}
                      id={`keep-r-${r.id}`}
                      label={r.name}
                      hint="Routine"
                      checked={keep.routineIds.includes(r.id)}
                      onChange={(on) => toggle('routineIds', r.id, on)}
                    />
                  ))}
                  {choices.map((i) => (
                    <KeepRow
                      key={i.id}
                      id={`keep-${i.id}`}
                      label={i.title}
                      checked={keep.itemIds.includes(i.id)}
                      onChange={(on) => toggle('itemIds', i.id, on)}
                    />
                  ))}
                  {choices.length === 0 && routines.length === 0 && (
                    <p className="text-sm text-muted-foreground">No habits yet. Everything rests.</p>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Anything you add while you’re away keeps going on its own.
                </p>
              </div>
            ) : null}

            {staked.length > 0 && (
              <p className="text-xs text-muted-foreground" data-testid="vacation-beeminder">
                {staked.length === 1 ? `${staked[0]} is` : `${staked.length} paused habits are`} on Beeminder, which
                needs 7 days’ notice for a break. Schedule one there, or keep {staked.length === 1 ? 'it' : 'them'} going.
              </p>
            )}
          </div>

          {/* The deck, as the add dialog's: the picker's chip on the left where
              that dialog keeps its property chips, the keys on the right. */}
          <div data-dialog-deck className={DECK_DIALOG.deck}>
            <div className={DECK_DIALOG.deckLead}>
              <button
                type="button"
                onClick={() => setPicking((p) => !p)}
                aria-expanded={picking}
                className={DECK_DIALOG.chip}
                data-testid="vacation-change-paused"
              >
                <Palmtree aria-hidden />
                Change what’s paused
              </button>
            </div>
            <div className="flex gap-2">
              {trip && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    endVacation();
                    onOpenChange(false);
                  }}
                  data-testid="vacation-end"
                >
                  {trip.startsOn > todayStr ? 'Cancel vacation' : 'End vacation'}
                </Button>
              )}
              <Button type="submit" disabled={!!dateError || (!!trip && !changed)} data-testid="vacation-submit">
                {trip ? 'Save' : 'Start vacation'}
                <ButtonKey />
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A date that may be left empty, saying in words what empty means. A browser
 * draws an empty date as "mm/dd/yyyy", and an iPhone draws nothing at all, so
 * the words sit over the field until it has a value or the caret.
 */
function OptionalDay({
  id,
  label,
  empty,
  value,
  min,
  onChange,
}: {
  id: string;
  label: string;
  empty: string;
  value: string;
  min: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id} className="text-sm">
          {label}
        </Label>
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label={`Clear ${label.toLowerCase()}`}
            className="relative text-xs text-muted-foreground after:absolute after:-inset-2 hover:text-foreground"
            data-testid={`${id}-clear`}
          >
            Clear
          </button>
        )}
      </div>
      <div className="relative">
        <Input
          id={id}
          type="date"
          value={value}
          min={min}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={value ? undefined : `${id}-empty`}
          className={cn('peer appearance-none text-sm [&::-webkit-date-and-time-value]:text-left', !value && 'not-focus:text-transparent')}
          data-testid={id}
        />
        {!value && (
          <span
            id={`${id}-empty`}
            className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground peer-focus:hidden"
          >
            {empty}
          </span>
        )}
      </div>
    </div>
  );
}

function KeepRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="hover-wash flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <span className="min-w-0 flex-1 truncate font-content text-sm text-foreground">{label}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}
