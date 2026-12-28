'use client';

import { useEffect, useRef, useState, type ComponentType, type SVGProps } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { addDays, addMonths, differenceInCalendarDays, format, startOfMonth } from 'date-fns';
import {
  ArrowDown,
  ArrowLeftToLine,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ListChecks,
  Pause,
  Play,
  SkipForward,
  Trash2,
  Undo2,
} from 'lucide-react';

import { GrowMenu, type GrowMenuHandle } from '@/components/mobile/grow-menu';
import { MonthSheetCalendar } from '@/components/mobile/month-sheet-calendar';
import { SheetBar, SheetBody } from '@/components/mobile/sheet-parts';
import { MonthGrabber, WeekStrip } from '@/components/mobile/week-strip';
import { Drawer, DrawerContent } from '@/components/ui/drawer';
import { suppressionLabel, suppressionReason } from '@/lib/active';
import { useAwayStore } from '@/lib/away-store';
import { cadenceLabel } from '@/lib/cadence';
import { addDaysStr } from '@/lib/container-schedule';
import { BUCKET_ORDER } from '@/lib/day-items';
import { repeatPatch } from '@/lib/item-edit';
import { getItemTypeConfig, itemTypeName } from '@/lib/item-registry';
import { ITEM_VERBS, deleteConfirmRequest } from '@/lib/item-verbs';
import { moveWords, phoneVerbContext, pickPhoneDay } from '@/lib/phone-moves';
import { weekStartIndex } from '@/lib/phone-today';
import type { Item, TimeBucket } from '@/lib/planner-types';
import { usePlannerStore } from '@/lib/planner-store';
import { isRecurring } from '@/lib/recurrence';
import { DAY_SHORT, REPEAT_PRESETS, ruleFor, weekOrder } from '@/lib/repeat-days';
import { formatTargetDay } from '@/lib/row-moves';
import { DAY_LONG, dayPhrase, daysOf, noonOf, repeatPhrase, timePhrase, TIME_WORDS } from '@/lib/row-sentence';
import { useScheduleSheet } from '@/lib/schedule-sheet-store';
import { useSelectionStore } from '@/lib/selection-store';
import { useUIStore } from '@/lib/ui-store';
import { cn } from '@/lib/utils';

type Icon = ComponentType<SVGProps<SVGSVGElement> & { strokeWidth?: number | string }>;
type MenuId = 'day' | 'time' | 'repeat';

/** How long a pick shows its check before the menu folds away. */
const PICKED_MS = 130;

/**
 * What a planner row's ⋯ (or a held row's More) opens on the phone: when the
 * item is, as a sentence whose words grow into menus, over the days to tap
 * (Kirby's pick, 2026-12-27; mock row-actions-r4, "Mixed").
 *
 * Choosing a day, a time or a repeat keeps the sheet open, since the planner
 * behind it changes as you choose. The days swipe, scrub and open into a month
 * as the header's do, but swiping only looks: the item moves when a day is
 * tapped, or when a scrub lets go, so a scrub is one Undo. Everything under the days does one thing
 * and closes. A repeating item, habit or task, trades the next seven days for
 * the weekdays it falls on: moving one of those by a day would move the series.
 *
 * Every write is one the rest of the app makes, so each is one Undo.
 */
export function ScheduleSheet() {
  const row = useScheduleSheet((s) => s.row);
  const dateStr = useScheduleSheet((s) => s.dateStr);
  const moves = useScheduleSheet((s) => s.moves);
  const close = useScheduleSheet((s) => s.close);

  // Held past the close, so the sheet does not empty as it slides away.
  const [shown, setShown] = useState({ row, dateStr, moves });
  const [menu, setMenu] = useState<MenuId | null>(null);
  /** The month the days have opened into, or null for the strip. */
  const [month, setMonth] = useState<Date | null>(null);
  /** The seven days swiped to, counted in weeks from today; null follows the item's day. */
  const [page, setPage] = useState<number | null>(null);
  /** The day under a scrubbing finger, not yet written. */
  const [scrub, setScrub] = useState<string | null>(null);
  if (row && (row !== shown.row || dateStr !== shown.dateStr || moves !== shown.moves)) {
    setShown({ row, dateStr, moves });
    setMenu(null);
    setMonth(null);
    setPage(null);
    setScrub(null);
  }

  const { items, routines, seasons, weekStartDay, timeFormat } = usePlannerStore(
    useShallow((s) => ({
      items: s.items,
      routines: s.routines,
      seasons: s.seasons,
      weekStartDay: s.weekStartDay,
      timeFormat: s.timeFormat,
    }))
  );
  const away = useAwayStore((s) => s.periods);
  const confirm = useUIStore((s) => s.confirm);
  // Selecting starts here on touch: holding a row lifts it. From then on a tap
  // on a row adds or removes it (lib/selection-store.ts `selecting`).
  const isSelected = useSelectionStore((s) => s.selecting && !!shown.row && s.selectedIds.has(shown.row.item.id));

  const bodyRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<GrowMenuHandle>(null);
  const picked = useRef(0);
  useEffect(() => () => window.clearTimeout(picked.current), []);
  const opener = (id: MenuId) => bodyRef.current?.querySelector<HTMLElement>(`[data-opens="${id}"]`) ?? null;

  // A menu that folds hands focus back to what it grew from, once that is live again.
  const lastMenu = useRef<MenuId | null>(null);
  useEffect(() => {
    const previous = lastMenu.current;
    lastMenu.current = menu;
    if (row && previous && !menu) opener(previous)?.focus({ preventScroll: true });
  }, [menu, row]);

  if (!shown.row) return null;

  // The row is a snapshot from the moment it was tapped, and it is what the
  // changed words are measured against. The item is the store's own.
  const before = shown.row.item as Item;
  const item = items.find((i) => i.id === before.id) ?? before;
  const isHabit = shown.row.itemType === 'habit';
  const ctx = phoneVerbContext(item, shown.dateStr);
  const { todayStr, tz } = ctx;
  const repeats = isHabit || isRecurring(item);
  const startDate = item.type === 'habit' ? undefined : item.startDate;
  const can = (id: 'reschedule' | 'braindump' | 'skip' | 'unskip' | 'pause' | 'resume') => ITEM_VERBS[id].eligible(item, ctx);
  const canDay = !repeats && can('reschedule');

  // Pause above is the item's own. When a container hides it instead, Resume
  // would do nothing, so the sheet says who is holding it.
  const reason = suppressionReason(item, todayStr, { userTimezone: tz, routines, seasons, away });
  const containerReason = reason && reason.kind !== 'paused' ? reason : null;

  // What the sheet says while a finger is still choosing.
  const day = scrub ?? startDate;
  const today = noonOf(todayStr);
  // Seven days from today, not a calendar week: on a Saturday that would be six
  // days gone. An item on another day opens on the seven that hold it.
  const shownPage = page ?? Math.floor(differenceInCalendarDays(noonOf(startDate ?? todayStr), today) / 7);
  const from = addDays(today, shownPage * 7);
  const toggleMonth = (open: boolean) => setMonth(open ? startOfMonth(day && page === null ? noonOf(day) : addDays(from, 3)) : null);

  const next = Array.from({ length: 7 }, (_, i) => addDaysStr(todayStr, i));
  const order = weekOrder(weekStartDay);
  const daysOn = daysOf(item);

  const openMenu = (id: MenuId) => {
    window.clearTimeout(picked.current);
    setMenu(id);
  };
  /** One pick is the whole choice: let the check show, then fold. */
  const settle = () => {
    window.clearTimeout(picked.current);
    picked.current = window.setTimeout(() => menuRef.current?.close(), PICKED_MS);
  };
  /** Escape, or a tap off the sheet, puts away the menu before the sheet. */
  const menuFirst = (e: Event) => {
    if (!menu) return;
    e.preventDefault();
    menuRef.current?.close();
  };

  const setDay = (day: string) => {
    setPage(null);
    setScrub(null);
    if (day !== startDate) pickPhoneDay(item.id, shown.dateStr, day);
  };
  const setTime = (bucket: TimeBucket) => {
    if (bucket === (item.timeBucket ?? 'anytime') && !item.startTime) return;
    const s = usePlannerStore.getState();
    if (isHabit) s.assignHabitToBucket(item.id, bucket);
    // No date: a time of day leaves the item, or its series, on the day it has.
    else s.scheduleTask(item.id, bucket, undefined, undefined, { landsOn: ctx.dateStr });
  };
  const setDays = (days: number[]) => {
    const rule = ruleFor(days);
    const patch = repeatPatch('habit', rule.frequency, rule.days ?? [], 1);
    const s = usePlannerStore.getState();
    if (isHabit) s.updateHabit(item.id, patch);
    else s.updateTask(item.id, patch);
  };
  /** Do it, and close. */
  const act = (run: () => void) => () => {
    run();
    close();
  };

  const word = (id: MenuId, label: string, phrase: string, set: boolean, after = '') => (
    // The full stop is held to its word, so no line starts with one.
    <span className="inline-flex max-w-full whitespace-nowrap align-bottom">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={menu === id}
        aria-label={`${label}: ${phrase}`}
        data-opens={id}
        data-testid={`sheet-word-${id}`}
        data-set={set || undefined}
        onClick={() => openMenu(id)}
        className={cn(
          // 44px to press on a 40px line: the 2px each side falls between lines.
          '-my-0.5 min-h-11 truncate rounded-md font-semibold text-foreground underline underline-offset-[6px] active:bg-accent',
          set ? 'decoration-primary decoration-[3px]' : 'decoration-foreground/25 decoration-[1.5px]'
        )}
      >
        {phrase}
      </button>
      {after}
    </span>
  );

  const wasDate = isHabit ? undefined : (before as { startDate?: string }).startDate;
  const timeWord = word(
    'time',
    'Time of day',
    timePhrase(item, timeFormat, repeats ? undefined : day, todayStr),
    // Asked without the day, which changes how a time is said but not the time.
    timePhrase(item, timeFormat) !== timePhrase(before, timeFormat),
    '.'
  );
  const when = repeats
    ? word('repeat', 'Repeat', repeatPhrase(item, order), repeatPhrase(item, order) !== repeatPhrase(before, order))
    : canDay
      ? word('day', 'Day', dayPhrase(day, todayStr), day !== wasDate, startDate ? '' : '.')
      : dayPhrase(startDate, todayStr);

  const project = item.project && item.project !== 'none' ? item.project : null;
  const dayNote = !day ? 'Braindump' : day === todayStr ? 'Today' : day === next[1] ? 'Tomorrow' : formatTargetDay(day);
  const note = [repeats ? cadenceLabel(item) : dayNote, project].filter(Boolean).join(', ');

  // Move up and Move down were asked of the list the row was in when tapped.
  const placed =
    startDate === wasDate && item.timeBucket === before.timeBucket && item.startTime === before.startTime && daysOn.join() === daysOf(before).join();

  const skipped = can('unskip');
  const paused = can('resume');
  const pausable = paused || can('pause');
  const pause = {
    icon: paused ? Play : Pause,
    label: paused ? 'Resume' : 'Pause',
    testId: paused ? 'sheet-resume-button' : 'sheet-pause-button',
    onClick: act(() => ITEM_VERBS[paused ? 'resume' : 'pause'].run(item, ctx)),
  };

  const onDelete = () => {
    close();
    // The type's own title and words, as every other delete prompt: to the Trash, not gone.
    confirm(
      deleteConfirmRequest(item, itemTypeName(item), () => {
        const s = usePlannerStore.getState();
        if (isHabit) s.deleteHabit(item.id);
        else s.deleteTask(item.id);
      })
    );
  };

  const tiles = [
    canDay && (
      <Tile key="calendar" icon={CalendarDays} label="Another day" testId="sheet-another-day" expanded={!!month} onClick={() => toggleMonth(!month)} />
    ),
    !repeats && can('braindump') && (
      <Tile key="braindump" icon={ArrowLeftToLine} label="Braindump" testId="sheet-braindump-button" onClick={act(() => ITEM_VERBS.braindump.run(item, ctx))} />
    ),
    repeats && getItemTypeConfig(itemTypeName(item)).skippable && (
      <Tile
        key="skip"
        icon={skipped ? Undo2 : SkipForward}
        label={skipped ? 'Unskip' : moveWords(item, ctx).skip}
        testId={skipped ? 'sheet-unskip-button' : 'sheet-skip-button'}
        // Done already, or no longer on this day: it keeps its place and rests.
        disabled={!skipped && !can('skip')}
        onClick={act(() => ITEM_VERBS[skipped ? 'unskip' : 'skip'].run(item, ctx))}
      />
    ),
    repeats && pausable && <Tile key="pause" {...pause} />,
  ].filter(Boolean);

  return (
    <Drawer open={!!row} onOpenChange={(o) => !o && close()}>
      <DrawerContent
        aria-describedby={undefined}
        data-testid="row-actions-sheet"
        grouped
        hug
        onEscapeKeyDown={menuFirst}
        onInteractOutside={menuFirst}
      >
        <div inert={!!menu} className="flex min-h-0 flex-1 flex-col">
          <SheetBar title={item.title} note={note} />
          <SheetBody ref={bodyRef} className="gap-0">
            <p className="shrink-0 text-pretty px-1.5 text-[clamp(20px,5.9vw,23px)] font-medium leading-10 tracking-[-0.015em] text-muted-foreground">
              Do it {when}
              {(repeats || startDate) && <> {timeWord}</>}
              {!repeats && !startDate && !canDay && '.'}
            </p>

            {canDay && (
              // The one part that gives: as the sheet grows or shrinks to the month
              // it unrolls and folds, and what is under it stays where it was.
              <div
                className="mt-4 flex min-h-[122px] flex-auto flex-col overflow-hidden rounded-[20px] bg-[var(--paper-3)] px-1.5 pt-1"
                data-testid="sheet-days"
              >
                <div className="flex h-10 shrink-0 items-center">
                  <button
                    type="button"
                    aria-expanded={!!month}
                    data-testid="sheet-month-line"
                    onClick={() => toggleMonth(!month)}
                    className="flex h-10 items-center gap-1 rounded-xl px-2 text-[13px] font-semibold active:bg-accent"
                  >
                    {format(month ?? addDays(from, 3), 'MMMM yyyy')}
                    <ChevronDown
                      aria-hidden
                      strokeWidth={2.25}
                      className={cn(
                        'size-3 text-muted-foreground transition-transform duration-300 motion-reduce:transition-none',
                        month && 'rotate-180'
                      )}
                    />
                  </button>
                  {month && (
                    <div className="ml-auto flex">
                      <MonthKey icon={ChevronLeft} name="Go to the Previous Month" onClick={() => setMonth(addMonths(month, -1))} />
                      <MonthKey icon={ChevronRight} name="Go to the Next Month" onClick={() => setMonth(addMonths(month, 1))} />
                    </div>
                  )}
                </div>
                {month ? (
                  <div data-testid="sheet-calendar" className="min-h-0 flex-auto overflow-y-auto overscroll-contain">
                    <MonthSheetCalendar
                      header={false}
                      selected={startDate ? noonOf(startDate) : undefined}
                      weekStartsOn={weekStartIndex(weekStartDay)}
                      month={month}
                      onMonthChange={setMonth}
                      onPick={(d) => {
                        setDay(format(d, 'yyyy-MM-dd'));
                        setMonth(null);
                      }}
                    />
                  </div>
                ) : (
                  <WeekStrip
                    tone="ink"
                    from={from}
                    selectedDate={day ? noonOf(day) : undefined}
                    onPick={(d) => setDay(format(d, 'yyyy-MM-dd'))}
                    onPage={(delta) => setPage(shownPage + delta)}
                    onScrub={(d) => setScrub(format(d, 'yyyy-MM-dd'))}
                    onScrubEnd={() => scrub && setDay(scrub)}
                  />
                )}
                {/* The grabber keeps to the card's foot, under the finger that pulls it. */}
                <span className="flex-auto" />
                <MonthGrabber open={!!month} onOpen={toggleMonth} />
              </div>
            )}
            {repeats && (
              <div role="group" aria-label="Repeats on" className="m-day-strip mt-4 grid shrink-0 grid-cols-7 gap-[3px]">
                {order.map((d) => {
                  const on = daysOn.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={DAY_LONG[d]}
                      // Something that repeats keeps at least one day.
                      aria-disabled={on && daysOn.length === 1}
                      data-testid={`sheet-repeat-${d}`}
                      onClick={() => {
                        if (!on) setDays([...daysOn, d]);
                        else if (daysOn.length > 1) setDays(daysOn.filter((x) => x !== d));
                      }}
                      className="h-11 text-sm"
                    >
                      {DAY_SHORT[d]}
                    </button>
                  );
                })}
              </div>
            )}

            {tiles.length > 0 && <div className="mt-2 grid shrink-0 auto-cols-fr grid-flow-col gap-2">{tiles}</div>}

            {containerReason && (
              <p className="shrink-0 px-1.5 pt-3 text-xs text-muted-foreground" data-testid="sheet-suppression-note">
                {suppressionLabel(containerReason, { long: true })}
              </p>
            )}

            <div className="m-key-row mt-3 flex shrink-0 gap-2">
              {shown.moves && (
                <div>
                  <Key icon={ArrowUp} name="Move up" testId="sheet-move-up-button" disabled={!placed || !shown.moves.up} onClick={act(() => shown.moves?.up?.())} />
                  <Key
                    icon={ArrowDown}
                    name="Move down"
                    testId="sheet-move-down-button"
                    disabled={!placed || !shown.moves.down}
                    onClick={act(() => shown.moves?.down?.())}
                  />
                </div>
              )}
              <div>
                <Key
                  icon={ListChecks}
                  label={isSelected ? 'Deselect' : 'Select'}
                  testId="sheet-select-button"
                  onClick={act(() => {
                    const s = useSelectionStore.getState();
                    if (s.selecting) s.toggle(item.id);
                    else s.startSelecting(item.id);
                  })}
                />
                {!repeats && pausable && <Key {...pause} />}
              </div>
              <div>
                <Key icon={Trash2} label="Delete" testId="sheet-delete-button" danger onClick={onDelete} />
              </div>
            </div>
          </SheetBody>
        </div>

        {menu && (
          <GrowMenu
            key={menu}
            ref={menuRef}
            from={() => opener(menu)}
            title={{ day: 'Day', time: 'Time of day', repeat: 'Repeat' }[menu]}
            value={{ day: dayNote, time: item.startTime ? timePhrase(item, timeFormat) : TIME_WORDS[item.timeBucket ?? 'anytime'].name, repeat: cadenceLabel(item) }[menu]}
            testId="sheet-word-menu"
            onClose={() => setMenu(null)}
          >
            {menu === 'day' &&
              next.map((day, i) => (
                <Pick
                  key={day}
                  label={i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : DAY_LONG[noonOf(day).getDay()]}
                  rail={i > 1 ? format(noonOf(day), 'MMM d') : undefined}
                  on={day === startDate}
                  onClick={() => setDay(day)}
                  onPicked={settle}
                />
              ))}
            {menu === 'time' &&
              BUCKET_ORDER.map((b) => (
                <Pick
                  key={b}
                  label={TIME_WORDS[b].name}
                  on={!item.startTime && b === (item.timeBucket ?? 'anytime')}
                  onClick={() => setTime(b)}
                  onPicked={settle}
                />
              ))}
            {menu === 'repeat' &&
              REPEAT_PRESETS.map((p) => (
                <Pick
                  key={p.value}
                  label={p.value === 'daily' ? 'Every day' : p.label}
                  on={daysOn.join() === p.days.join()}
                  onClick={() => {
                    if (daysOn.join() !== p.days.join()) setDays(p.days);
                  }}
                  onPicked={settle}
                />
              ))}
          </GrowMenu>
        )}
      </DrawerContent>
    </Drawer>
  );
}

/** One of the two things most often done to a row. */
function Tile({
  icon: Icon,
  label,
  testId,
  expanded,
  disabled,
  onClick,
}: {
  icon: Icon;
  label: string;
  testId: string;
  /** For the one that opens the month above it. */
  expanded?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
      className="flex h-12 min-w-0 items-center justify-center gap-2 rounded-2xl bg-[var(--paper-3)] px-2 text-[15px] font-medium text-foreground transition-colors active:bg-accent disabled:text-muted-foreground disabled:opacity-60"
    >
      <Icon className="size-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
      <span className="truncate">{label}</span>
    </button>
  );
}

/** A key in the bottom row: a small icon and its word, or the icon alone. */
function Key({
  icon: Icon,
  label,
  name,
  testId,
  danger,
  disabled,
  onClick,
}: {
  icon: Icon;
  label?: string;
  /** What a screen reader says for an icon alone. */
  name?: string;
  testId: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={name}
      disabled={disabled}
      onClick={onClick}
      className={cn(danger ? 'text-destructive' : 'text-muted-foreground', label ? 'gap-[5px] px-2' : 'px-3')}
    >
      <Icon className={label ? 'size-3.5' : 'size-[17px]'} strokeWidth={label ? 1.9 : 1.75} aria-hidden />
      {label}
    </button>
  );
}

function MonthKey({ icon: Icon, name, onClick }: { icon: Icon; name: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={name} onClick={onClick} className="flex size-10 items-center justify-center rounded-full text-foreground active:bg-accent">
      <Icon className="size-5" aria-hidden />
    </button>
  );
}

/** A line in a word's menu. Picking it is the whole choice, so the menu then folds. */
function Pick({
  label,
  rail,
  on,
  onClick,
  onPicked,
}: {
  label: string;
  rail?: string;
  on: boolean;
  onClick: () => void;
  onPicked: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={on}
      onClick={() => {
        onClick();
        onPicked();
      }}
      className={cn('flex min-h-11 w-full items-center gap-3 px-3.5 text-left text-[15px] text-foreground active:bg-accent', on && 'font-medium')}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {rail && <span className="shrink-0 text-xs text-muted-foreground">{rail}</span>}
      {on && <Check className="size-4 shrink-0" aria-hidden />}
    </button>
  );
}
