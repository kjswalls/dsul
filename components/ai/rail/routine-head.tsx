'use client';

import { useMemo, useRef } from 'react';
import { Pencil } from 'lucide-react';
import { PropertyChip } from '@/components/primitives/property-chip';
import { ColorSwatchGrid } from '@/components/primitives/color-swatch-picker';
import { ChoiceChip } from '@/components/primitives/organizer-chips';
import { BufferedTextarea, DayChip, TimeChip } from '@/components/planner/organize/detail-parts';
import { ROUTINE_STATES } from '@/components/planner/organize/container-fields';
import { useWeekDotsFor } from '@/components/planner/schedule/schedule-views';
import { SERIF_TITLE_CLASS } from '@/components/planner/surface';
import { usePlannerStore } from '@/lib/planner-store';
import { parseDay, useNameDraft, useToday } from '@/lib/collections';
import { isPausedOn } from '@/lib/active';
import { openContainer } from '@/lib/open-container';
import { formatCueTime } from '@/lib/reminders/copy';
import { useEscapeRung } from '@/components/planner/organize/escape-ladder';
import { ItemTick } from '@/components/primitives/item-check';
import { IconPicker } from '@/components/primitives/icon-picker';
import { cn } from '@/lib/utils';
import type { Routine } from '@/lib/planner-types';

/**
 * A routine's kind chip in the rail's top row, dressed as the item panel's
 * type chip: the identity square and the noun, filled. A routine's kind never
 * changes, so its menu is the one thing the square stands for, the colour
 * (Kirby's pick C, 2026-12-11).
 */
export function RoutineKindChip({ routine, color }: { routine: Routine; color: string }) {
  const updateRoutine = usePlannerStore((s) => s.updateRoutine);
  return (
    <PropertyChip
      label="Routine"
      value="Routine"
      swatch={color}
      swatchShape="square"
      ariaLabel="Routine colour"
      alwaysChevron
      testId="container-rail-kind"
      className="font-medium"
      contentClassName="w-auto p-2"
    >
      {(close) => (
        <ColorSwatchGrid
          value={routine.color}
          onPick={(next) => {
            updateRoutine(routine.id, { color: next });
            close();
          }}
        />
      )}
    </PropertyChip>
  );
}

/**
 * The top of a routine's panel in the item panel's grammar (Kirby's pick C,
 * 2026-12-11): a box that fills as today's habits are done where an item has
 * its tick, the name as the serif title (a field, as an item's is), the notes
 * as plain text under it, then its properties as the item's chips, each
 * editing in place. The routine page and Organize stay a click away for the
 * rest.
 */
export function RoutineHead({ routine }: { routine: Routine }) {
  const updateRoutine = usePlannerStore((s) => s.updateRoutine);
  const setRoutinePaused = usePlannerStore((s) => s.setRoutinePaused);
  const seasons = usePlannerStore((s) => s.seasons);
  const timeFormat = usePlannerStore((s) => s.timeFormat);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const { todayStr } = useToday();
  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  const paused = isPausedOn(routine, todayStr, tz);
  const holders = useMemo(() => seasons.filter((p) => p.routineIds.includes(routine.id)), [seasons, routine.id]);
  // pausedUntil is EXCLUSIVE, so the resume picker's floor is tomorrow.
  const today = parseDay(todayStr)!;
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 12);

  return (
    <>
      <RoutineTitle routine={routine} testId="container-rail-title" />
      {/* Buffered, committed on blur, one undo per edit, as on the page.
          Emptying it removes the note. */}
      <BufferedTextarea
        value={routine.notes ?? ''}
        onCommit={(next) => updateRoutine(routine.id, { notes: next.trim() || undefined })}
        placeholder="Notes"
        ariaLabel="Routine note"
        testId="container-rail-notes"
        className="text-foreground/80"
      />
      <div className="flex flex-wrap items-center gap-1.5" data-testid="container-rail-props">
        {paused && (
          <>
            <ChoiceChip
              label="Status"
              value="paused"
              options={ROUTINE_STATES}
              testIdPrefix="container-rail-routine-state"
              onChange={(next) => setRoutinePaused(routine.id, next === 'paused')}
            />
            <DayChip
              label="Comes back"
              value={routine.pausedUntil}
              testId="container-rail-routine-resume"
              clearLabel="Clear resume date"
              disabledDays={{ before: tomorrow }}
              // `?? null`: clearing the date is a request; undefined is a no-op.
              onChange={(next) => setRoutinePaused(routine.id, true, next ?? null)}
            />
          </>
        )}
        <TimeChip
          label="Usually at"
          value={routine.usualTime}
          display={routine.usualTime ? formatCueTime(routine.usualTime, timeFormat) : undefined}
          testId="container-rail-routine-usual-time"
          clearLabel="Clear time"
          onChange={(usualTime) => updateRoutine(routine.id, { usualTime })}
        />
        <RoutineIconChip routine={routine} />
        {/* The seasons that hold it, each opening in the panel. */}
        {holders.map((p) => (
          <button
            key={p.id}
            type="button"
            data-testid="container-rail-routine-season"
            title={`Open ${p.name}`}
            onClick={() => openContainer({ kind: 'season', id: p.id })}
            className="bg-secondary text-foreground hover-wash focus-visible:ring-ring inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-sm px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <span
              aria-hidden
              className="size-[9px] shrink-0 rounded-[3px]"
              style={{ background: p.color ?? 'var(--muted-foreground)' }}
            />
            <span className="truncate">{p.name}</span>
          </button>
        ))}
      </div>
    </>
  );
}

/**
 * The routine's title line, the item panel's: the box that fills as today's
 * habits are done, then the name as the serif title field. Shared by the
 * rail's panel and Organize's routine pane, so the two read the same.
 */
export function RoutineTitle({
  routine,
  testId,
  large = false,
}: {
  routine: Routine;
  testId: string;
  /** The routine's page: the same line at a page heading's size. */
  large?: boolean;
}) {
  const updateRoutine = usePlannerStore((s) => s.updateRoutine);
  const week = useWeekDotsFor(routine.itemIds);
  const onToday = routine.itemIds.filter((id) => week.todayState(id) !== undefined);
  const through = onToday.filter((id) => week.todayState(id) !== 'due').length;
  return (
    <div className="flex items-center gap-2.5">
      <FillBox
        through={through}
        of={onToday.length}
        label={onToday.length > 0 ? `${through} of ${onToday.length} done today` : 'Nothing on today'}
      />
      <ContainerNameField
        id={routine.id}
        name={routine.name}
        ariaLabel="Routine name"
        testId={testId}
        large={large}
        onRename={(name) => updateRoutine(routine.id, { name })}
      />
    </div>
  );
}

/** The routine's glyph (the planner's routine row wears it) as a chip-sized key. */
export function RoutineIconChip({ routine, testId = 'routine-icon' }: { routine: Routine; testId?: string }) {
  const updateRoutine = usePlannerStore((s) => s.updateRoutine);
  return (
    <span data-testid={testId} className="contents">
      <IconPicker
        value={routine.icon}
        name={routine.name}
        variant="ghost"
        label="Icon"
        onSelect={(icon) => updateRoutine(routine.id, { icon })}
        className="bg-secondary hover-wash size-7 rounded-sm [&_svg]:size-3.5"
      />
    </span>
  );
}

/**
 * Where an item has its tick: a box that fills from the foot as a container's
 * members are done (a routine's habits today, a project's tasks), the item
 * panel's counted-habit fill, and ticks when all are. It is a reading, not a
 * control (the rows below are ticked one by one). Nothing to count: an empty,
 * quieter box.
 */
export function FillBox({ through, of, label }: { through: number; of: number; label: string }) {
  const done = of > 0 && through >= of;
  const part = of > 0 && !done ? through / of : 0;
  return (
    <span
      role="img"
      aria-label={label}
      data-testid="container-rail-today-fill"
      data-checked={done ? 'true' : part > 0 ? 'partial' : 'false'}
      className={cn(
        'relative flex size-[18px] shrink-0 items-center justify-center overflow-hidden rounded-[5px] inset-ring',
        done
          ? 'inset-ring-check-fill bg-check-fill shadow-[var(--check-shadow)]'
          : part > 0
            ? 'inset-ring-check-part bg-surface-3'
            : of > 0
              ? 'inset-ring-muted-foreground/45 bg-surface-3'
              : 'inset-ring-muted-foreground/25'
      )}
    >
      {part > 0 && (
        <span
          aria-hidden
          className="bg-check-part absolute inset-x-0 bottom-0 transition-[height] duration-150"
          style={{ height: `${Math.round(part * 100)}%` }}
        />
      )}
      {done && <ItemTick />}
    </span>
  );
}

/** A container's name as the item panel's serif title: a heading until hovered, a field. */
export function ContainerNameField({
  id,
  name,
  ariaLabel,
  testId,
  large = false,
  validate,
  problemTestId,
  onRename,
}: {
  id: string;
  name: string;
  ariaLabel: string;
  testId: string;
  large?: boolean;
  /** A sentence when the typed name cannot be used (a project's unique name), else null. */
  validate?: (next: string) => string | null;
  /** The refusal's line; defaults to `<testId>-problem`. */
  problemTestId?: string;
  onRename: (name: string) => void;
}) {
  const nameDraft = useNameDraft(id, name, onRename, validate);
  const ref = useRef<HTMLInputElement>(null);
  useEscapeRung(() => {
    if (nameDraft.draft === name || document.activeElement !== ref.current) return false;
    nameDraft.reset();
    return true;
  });
  return (
    <div className="group/title relative min-w-0 flex-1">
      <input
        ref={ref}
        value={nameDraft.draft}
        onChange={(e) => nameDraft.setDraft(e.target.value)}
        onBlur={nameDraft.commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (nameDraft.commit()) e.currentTarget.blur();
          }
        }}
        aria-label={ariaLabel}
        data-testid={testId}
        className={cn(
          SERIF_TITLE_CLASS,
          'text-foreground block truncate rounded-[4px] pl-1 pr-6 outline-none transition-colors hover:bg-accent focus-visible:bg-transparent',
          large && 'text-2xl md:text-2xl'
        )}
      />
      <Pencil
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute top-1/2 right-1 size-3.5 -translate-y-1/2 opacity-0 transition-opacity group-hover/title:opacity-100 group-focus-within/title:opacity-0"
      />
      {nameDraft.problem && (
        <p className="text-destructive mt-1 text-xs" data-testid={problemTestId ?? `${testId}-problem`}>
          {nameDraft.problem}
        </p>
      )}
    </div>
  );
}
