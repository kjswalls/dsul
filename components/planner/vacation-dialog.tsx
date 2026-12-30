'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SheetBar, SheetBody } from '@/components/mobile/sheet-parts';
import { VacationPass, type PassPart } from '@/components/planner/vacation-pass';
import { Button, ButtonKey } from '@/components/ui/button';
import { DECK_DIALOG } from '@/components/ui/deck-dialog';
import { Drawer, DrawerContent, DrawerDescription } from '@/components/ui/drawer';
import { Checkbox } from '@/components/ui/checkbox';
import { useIsMobile } from '@/hooks/use-mobile';
import { usePlannerStore } from '@/lib/planner-store';
import { useAwayStore } from '@/lib/away-store';
import { EMPTY_KEEP, type AwayKeep, type AwayPeriod } from '@/lib/away';
import {
  activeTrip,
  awayInputsNow,
  beeminderHeld,
  defaultKeep,
  endVacation,
  keepChoices,
  keepNames,
  startVacation,
} from '@/lib/away-actions';
import { toDateStr } from '@/lib/recurrence';
import { prefersReducedMotion } from '@/lib/zen-transition';

const WHAT_IT_DOES = 'Pauses your habits and dated tasks while you’re away, then brings them back gently.';
/** How long the stub takes to tear off (.vac-pass in globals.css). */
const TEAR_MS = 520;

/**
 * Vacation mode's card: the trip as a boarding pass (vacation-pass.tsx) over one
 * button. Both days are optional: no first day is today, no day back is until
 * you say so. A sheet on the phone, a dialog on a computer, the same pass in
 * both. Opened from the user menu, the ⌘K line's chip, the toast and the line
 * beside the date.
 *
 * Before a trip it starts one; on a trip it counts the days and ends it. The
 * keep list it starts with is the month's every-day habits (suggestKeeps), and
 * anything added in the app while away keeps going on its own (planner-store's
 * persistNewItem), which is why the list says so instead of asking.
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
  const isMobile = useIsMobile();
  const items = usePlannerStore((s) => s.items);
  const routines = usePlannerStore((s) => s.routines);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const weekStartDay = usePlannerStore((s) => s.weekStartDay);
  const periods = useAwayStore((s) => s.periods);
  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const todayStr = toDateStr(new Date(), tz);

  // '' in either is a real answer: leaving today, and no day back yet.
  const [leaveOn, setLeaveOn] = useState('');
  const [backOn, setBackOn] = useState('');
  const [keep, setKeep] = useState<AwayKeep>(EMPTY_KEEP);
  const [part, setPart] = useState<PassPart | null>(null);
  /** The trip as it was when the button was pressed, so the card doesn't turn into the next one as it leaves. */
  const [done, setDone] = useState<{ trip?: AwayPeriod; tearing: boolean } | null>(null);

  // Seeded each time the card opens, from the trip if there is one.
  useEffect(() => {
    if (!open) return;
    const now = awayInputsNow();
    const t = activeTrip(useAwayStore.getState().periods, now.todayStr);
    setLeaveOn(t && t.startsOn > now.todayStr ? t.startsOn : '');
    setBackOn(t?.endsOn ?? '');
    setKeep(t?.keep ?? defaultKeep(now.items, now.todayStr));
    setPart(editKeep ? 'keep' : null);
    setDone(null);
  }, [open, editKeep]);

  const closeRef = useRef(onOpenChange);
  useEffect(() => {
    closeRef.current = onOpenChange;
  });
  const tearing = !!done?.tearing;
  /** The start itself, held until the stub is off so its notice doesn't land on the tear. */
  const startRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!tearing || !open) return;
    const start = () => {
      const run = startRef.current;
      startRef.current = null;
      run?.();
    };
    const t = window.setTimeout(() => {
      start();
      closeRef.current(false);
    }, TEAR_MS);
    return () => {
      window.clearTimeout(t);
      // Swiped away or left mid-tear: it was still asked for.
      start();
    };
  }, [tearing, open]);

  const trip = done ? done.trip : activeTrip(periods, todayStr);
  const choices = useMemo(() => keepChoices(items), [items]);
  const names = keepNames(keep, items, routines);
  const staked = useMemo(() => beeminderHeld(keep, items, routines), [keep, items, routines]);
  // A trip that is under way keeps its first day; only its end can move.
  const underWay = !!trip && trip.startsOn < todayStr;
  // A day left behind by midnight, with the card open, is today or no day at all.
  const startsOn = underWay ? trip.startsOn : leaveOn > todayStr ? leaveOn : todayStr;
  const endsOn = backOn > startsOn && backOn > todayStr ? backOn : undefined;
  const changed =
    !!trip &&
    (trip.startsOn !== startsOn ||
      trip.endsOn !== endsOn ||
      JSON.stringify(trip.keep.itemIds) !== JSON.stringify(keep.itemIds) ||
      JSON.stringify(trip.keep.routineIds) !== JSON.stringify(keep.routineIds));
  const onTrip = !!trip && startsOn <= todayStr;

  const toggle = (field: 'itemIds' | 'routineIds', id: string, on: boolean) =>
    setKeep((k) => ({ ...k, [field]: on ? [...k[field], id] : k[field].filter((x) => x !== id) }));

  const ref = useRef<HTMLDivElement>(null);
  const startKeyRef = useRef<HTMLButtonElement>(null);
  /** Folds the days away and hands focus back to the half they were for, or to Start, where Enter goes on a computer. */
  const picked = (which: 'leave' | 'back') => {
    setPart(null);
    if (!trip && !isMobile) startKeyRef.current?.focus({ preventScroll: true });
    else ref.current?.querySelector<HTMLElement>(`[data-testid="vacation-${which}-on"]`)?.focus({ preventScroll: true });
  };

  const ends = !!trip && !changed;
  const press = () => {
    if (done) return;
    const tear = !trip && !prefersReducedMotion();
    setPart(null);
    setDone({ trip, tearing: tear });
    const start = () => startVacation({ startsOn, endsOn, keep });
    if (tear) {
      startRef.current = start;
      return;
    }
    if (ends) endVacation();
    else start();
    onOpenChange(false);
  };
  const label = !trip
    ? startsOn > todayStr
      ? 'Schedule vacation'
      : 'Start vacation'
    : changed
      ? 'Save'
      : trip.startsOn > todayStr
        ? 'Cancel vacation'
        : 'I’m back';
  const title = trip && trip.startsOn <= todayStr ? 'On vacation' : 'Vacation mode';

  const pass = (
    <VacationPass
      todayStr={todayStr}
      startsOn={startsOn}
      endsOn={endsOn}
      onTrip={onTrip}
      fixedStart={underWay}
      part={part}
      onPart={setPart}
      weekStartDay={weekStartDay}
      onLeave={(d) => {
        setLeaveOn(d);
        if (backOn && backOn <= d) setBackOn('');
        picked('leave');
      }}
      onBack={(d) => {
        setBackOn(d ?? '');
        picked('back');
      }}
      keepLabel={
        <>
          <span className="truncate">{names[0] ?? 'Nothing'}</span>
          {names.length > 1 && <span className="shrink-0">+{names.length - 1}</span>}
        </>
      }
      keepList={
        <div className="px-2 pb-3" data-testid="vacation-keep-picker">
          <div className="max-h-60 overflow-y-auto overscroll-contain">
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
              <p className="px-2 text-sm text-muted-foreground">No habits yet. Everything rests.</p>
            )}
          </div>
          <p className="px-2 pt-2 text-xs text-muted-foreground">
            Everything else rests, then comes back gently. Anything you add while you’re away keeps going.
          </p>
        </div>
      }
      torn={tearing}
    />
  );

  const beeminder = staked.length > 0 && (
    <p className="shrink-0 px-1 text-xs text-muted-foreground" data-testid="vacation-beeminder">
      {staked.length === 1 ? `${staked[0]} is` : `${staked.length} paused habits are`} on Beeminder, which needs 7 days’
      notice for a break. Schedule one there, or keep {staked.length === 1 ? 'it' : 'them'} going.
    </p>
  );

  const shell = {
    'data-testid': 'vacation-dialog',
    // On a computer Enter starts a trip as it stands. On a trip it would end it,
    // and on a phone the focus ring is only noise: the card itself is focused.
    onOpenAutoFocus: (e: Event) => {
      e.preventDefault();
      const card = e.currentTarget as HTMLElement;
      const start = trip || isMobile ? null : card.querySelector<HTMLElement>('[data-testid="vacation-submit"]');
      (start ?? card).focus({ preventScroll: true });
    },
    // Escape folds the days or the list before it closes the card.
    onEscapeKeyDown: (e: KeyboardEvent) => {
      if (!part) return;
      e.preventDefault();
      setPart(null);
    },
  };

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent grouped hug {...shell}>
          <SheetBar title={title} />
          <DrawerDescription className="sr-only">{WHAT_IT_DOES}</DrawerDescription>
          <SheetBody ref={ref}>
            {pass}
            {beeminder}
            <Button
              type="button"
              onClick={press}
              className="h-12 w-full rounded-[16px_16px_22px_22px] text-base"
              data-testid="vacation-submit"
            >
              {label}
            </Button>
          </SheetBody>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={DECK_DIALOG.content} {...shell}>
        <div ref={ref} className={DECK_DIALOG.body}>
          <DialogHeader className="gap-2 text-left">
            <DialogTitle className={DECK_DIALOG.title}>{title}</DialogTitle>
            <DialogDescription>{WHAT_IT_DOES}</DialogDescription>
          </DialogHeader>
          {pass}
          {beeminder}
        </div>
        <div data-dialog-deck className={DECK_DIALOG.deck}>
          <Button ref={startKeyRef} type="button" onClick={press} data-testid="vacation-submit">
            {label}
            {!trip && <ButtonKey />}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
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
    <label htmlFor={id} className="hover-wash flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 md:min-h-8">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <span className="min-w-0 flex-1 truncate font-content text-sm text-foreground">{label}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}
