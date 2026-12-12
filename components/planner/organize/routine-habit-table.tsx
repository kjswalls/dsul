'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Link2, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ChipOption, ChipSectionLabel } from '@/components/primitives/property-chip';
import { QUICK_ADD_INPUT, QuickAddBox, QuickAddEnter, QuickAddRow } from '@/components/primitives/quick-add-row';
import { TimeList } from '@/components/ui/time-picker';
import { useWeekStartDay } from '@/components/planner/schedule/schedule-views';
import { MemberGrip, useMemberReorder } from '@/components/planner/organize/member-reorder';
import { usePlannerStore } from '@/lib/planner-store';
import { isBulkPaste, splitBulkLinesWithMeta } from '@/lib/bulk-add';
import { weekdayOf } from '@/lib/container-schedule';
import { formatClock } from '@/lib/time-text';
import { getBucketForTime } from '@/lib/time-bucket';
import { TIME_BUCKET_RANGES, type HabitItem, type Item, type TimeBucket } from '@/lib/planner-types';
import { defaultWhen, type NewItemWhen, type RepeatWhen } from '@/lib/new-item-shape';
import { cn } from '@/lib/utils';
import {
  routineRowKeys,
  type ContainerDraft,
  type LinkedHabitEdit,
  type NewHabitExtras,
  type NewItemDraft,
} from './container-fields';

/**
 * A NEW ROUTINE'S HABITS AS A TABLE (Kirby's pick "C", 2026-12-05; mock at
 * /mnt/project-files/routine-dialog/mock-r2.html).
 *
 * One 40px row per habit, every property it can have at birth in its own
 * column: name, days, part of day or time, length, times a day, reminder. The
 * desktop add dialog only; the phone's drawer and the Organize console keep
 * the member list.
 *
 * The day dots are a WEEKDAY PICKER, not a schedule: a dot says "this habit
 * repeats on Mondays", in the user's own week order (Settings, week starts on),
 * so a click toggles that weekday. Nothing is written until Add: a new row is
 * a draft, and a linked habit's changes wait in `linkedEdits`, applied with
 * the create as one ⌘Z.
 */

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_PLURAL = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const PRESETS: { value: RepeatWhen; label: string; days: number[] }[] = [
  { value: 'daily', label: 'Daily', days: ALL_DAYS },
  { value: 'weekdays', label: 'Weekdays', days: [1, 2, 3, 4, 5] },
  { value: 'weekends', label: 'Weekends', days: [0, 6] },
];
const BUCKETS = Object.keys(TIME_BUCKET_RANGES) as TimeBucket[];
const LENGTHS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
const MAX_PER_DAY = 12;

/** Fixed columns, so a short value never moves the ones after it. */
const COLS = 'grid-cols-[20px_minmax(0,1fr)_160px_80px_56px_44px_64px_56px]';

/** The week as the user starts it: Sunday, Monday or Saturday first. */
function weekOrder(start: 'sunday' | 'monday' | 'saturday'): number[] {
  const first = start === 'monday' ? 1 : start === 'saturday' ? 6 : 0;
  return ALL_DAYS.map((i) => (first + i) % 7);
}

/** Days on → the repeat rule the item stores ('custom' only when no preset fits). */
function ruleFor(days: number[]): { frequency: RepeatWhen; days?: number[] } {
  const key = [...days].sort((a, b) => a - b).join();
  const preset = PRESETS.find((p) => p.days.join() === key);
  return preset ? { frequency: preset.value } : { frequency: 'custom', days: [...days].sort((a, b) => a - b) };
}

function daysOf(frequency: string | undefined, days: number[] | undefined): number[] {
  if (frequency === 'custom') return days ?? [];
  return PRESETS.find((p) => p.value === frequency)?.days ?? [];
}

function lengthLabel(min: number): string {
  return min < 60 ? `${min} min` : `${min / 60} hr`;
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

/** One row as the table reads it, whichever kind it is. */
interface RowView {
  key: string;
  linked: boolean;
  /** False for a linked item that is not a habit: shown, never edited here. */
  editable: boolean;
  title: string;
  frequency?: string;
  days: number[];
  monthDay?: number;
  bucket: TimeBucket;
  startTime?: string;
  duration?: number;
  timesPerDay: number;
  reminderTime?: string;
}

/** What a cell writes, in the item's own field names. */
type RowPatch = LinkedHabitEdit;

function viewOfNew(n: NewItemDraft): RowView {
  const w = n.when.kind === 'repeat' ? n.when : undefined;
  return {
    key: n.key,
    linked: false,
    editable: true,
    title: n.title,
    frequency: w?.frequency ?? 'daily',
    days: daysOf(w?.frequency ?? 'daily', w?.days),
    monthDay: w?.monthDay,
    bucket: n.bucket,
    startTime: n.extra?.startTime,
    duration: n.extra?.duration,
    timesPerDay: n.extra?.timesPerDay ?? 1,
    reminderTime: n.extra?.reminderTime,
  };
}

function viewOfLinked(item: Item, edit: LinkedHabitEdit | undefined): RowView {
  const merged = { ...item, ...edit } as Item & Partial<HabitItem>;
  return {
    key: item.id,
    linked: true,
    editable: item.type === 'habit',
    title: merged.title,
    frequency: merged.repeatFrequency ?? undefined,
    days: daysOf(merged.repeatFrequency ?? undefined, merged.repeatDays ?? undefined),
    monthDay: merged.repeatMonthDay ?? undefined,
    bucket: merged.timeBucket ?? 'anytime',
    startTime: merged.startTime || undefined,
    duration: merged.duration || undefined,
    timesPerDay: merged.type === 'habit' ? merged.timesPerDay || 1 : 1,
    reminderTime: merged.reminderTime || undefined,
  };
}

/** A new row's draft after a cell's patch (the item fields mapped back onto the draft's). */
function applyToNew(n: NewItemDraft, patch: RowPatch): NewItemDraft {
  let when: NewItemWhen = n.when;
  if ('repeatFrequency' in patch) {
    const f = patch.repeatFrequency as RepeatWhen;
    when = {
      kind: 'repeat',
      frequency: f,
      days: f === 'custom' ? (patch.repeatDays ?? []) : undefined,
      monthDay: f === 'monthly' ? patch.repeatMonthDay : undefined,
    };
  }
  const extra: NewHabitExtras = { ...n.extra };
  if ('startTime' in patch) extra.startTime = patch.startTime || undefined;
  if ('duration' in patch) extra.duration = patch.duration || undefined;
  if ('timesPerDay' in patch) extra.timesPerDay = patch.timesPerDay || undefined;
  if ('reminderTime' in patch) extra.reminderTime = patch.reminderTime || undefined;
  return {
    ...n,
    title: patch.title ?? n.title,
    when,
    bucket: patch.timeBucket ?? n.bucket,
    extra,
  };
}

export function RoutineHabitTable({
  draft,
  onChange,
  todayStr,
  testPrefix,
  autoFocus,
}: {
  draft: ContainerDraft;
  onChange: (patch: Partial<ContainerDraft>) => void;
  todayStr: string;
  testPrefix: string;
  autoFocus?: boolean;
}) {
  const items = usePlannerStore((s) => s.items);
  const timeFormat = usePlannerStore((s) => s.timeFormat);
  const weekStart = useWeekStartDay();
  const order = useMemo(() => weekOrder(weekStart), [weekStart]);
  const today = weekdayOf(todayStr);
  const todayOfMonth = Number(todayStr.slice(8, 10));

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const newByKey = new Map(draft.newItems.map((n) => [n.key, n]));
  const keys = routineRowKeys(draft).filter((k) => newByKey.has(k) || byId.has(k));
  const rows: RowView[] = keys.map((k) => {
    const n = newByKey.get(k);
    return n ? viewOfNew(n) : viewOfLinked(byId.get(k)!, draft.linkedEdits?.[k]);
  });
  const anyLinkedEdited = Object.keys(draft.linkedEdits ?? {}).some((id) => draft.itemIds.includes(id));

  const patchRow = (row: RowView, patch: RowPatch) => {
    if (!row.editable) return;
    if (row.linked) {
      onChange({ linkedEdits: { ...draft.linkedEdits, [row.key]: { ...draft.linkedEdits?.[row.key], ...patch } } });
    } else {
      onChange({ newItems: draft.newItems.map((n) => (n.key === row.key ? applyToNew(n, patch) : n)) });
    }
  };

  const setDays = (row: RowView, days: number[]) => {
    if (days.length === 0) return; // a habit repeats on at least one day
    const rule = ruleFor(days);
    patchRow(row, {
      repeatFrequency: rule.frequency,
      repeatDays: rule.days,
      repeatMonthDay: undefined,
    } as RowPatch);
  };
  const toggleDay = (row: RowView, d: number) =>
    setDays(row, row.days.includes(d) ? row.days.filter((x) => x !== d) : [...row.days, d]);

  const remove = (row: RowView) => {
    if (row.linked) {
      const rest = { ...draft.linkedEdits };
      delete rest[row.key];
      onChange({ itemIds: draft.itemIds.filter((id) => id !== row.key), linkedEdits: rest });
    } else {
      onChange({ newItems: draft.newItems.filter((n) => n.key !== row.key) });
    }
  };
  // Drag by the grip in the left gutter, or Up/Down on it (Alt+Up/Down
  // anywhere in the row): Organize's own reorder, keyed by the row's key.
  const { listRef, draggingId, lineY, onGripDown, onRowKey } = useMemberReorder({
    members: rows.map((r) => ({ id: r.key }) as Item),
    memberIds: keys,
    onChange: (next) => onChange({ rowOrder: next }),
    enabled: rows.length > 1,
  });

  // One write for any number of titles: a pasted list calls this once, since
  // each onChange merges over the same `draft` and a write per line would keep
  // only the last.
  const add = (titles: string[]) =>
    onChange({
      newItems: [
        ...draft.newItems,
        ...titles.map(
          (title): NewItemDraft => ({
            key: crypto.randomUUID(),
            title,
            role: 'items',
            when: defaultWhen({ container: 'routine', role: 'items' }),
            bucket: 'anytime',
          })
        ),
      ],
    });

  const setAll = (days: number[]) => {
    const rule = ruleFor(days);
    const patch = { repeatFrequency: rule.frequency, repeatDays: rule.days, repeatMonthDay: undefined } as RowPatch;
    const linkedEdits = { ...draft.linkedEdits };
    for (const row of rows) {
      if (row.linked && row.editable) linkedEdits[row.key] = { ...linkedEdits[row.key], ...patch };
    }
    onChange({
      linkedEdits,
      newItems: draft.newItems.map((n) => (n.role === 'items' ? applyToNew(n, patch) : n)),
    });
  };

  const p = `${testPrefix}-habits`;
  const hasRows = rows.length > 0;
  const [keepTyping, setKeepTyping] = useState(false);

  return (
    <div
      ref={listRef}
      className="relative flex flex-col"
      data-testid={`${p}-table`}
      // The dialog widens to fit the columns while there is a row to lay out.
      data-routine-table={hasRows ? '' : undefined}
    >
      {hasRows && (
        <div
          className={cn('grid h-8 items-center gap-x-1.5 px-2', COLS)}
          data-testid={`${p}-head`}
        >
          <span />
          <HeadLabel>Habit</HeadLabel>
          <span className="flex items-center">
            <span className="grid grid-cols-7">
              {order.map((d) => (
                <span
                  key={d}
                  className={cn(
                    'w-5 text-center text-[10.5px] font-semibold',
                    d === today ? 'text-foreground' : 'text-muted-foreground/70'
                  )}
                  title={d === today ? 'Today' : undefined}
                >
                  {DAY_LETTER[d]}
                </span>
              ))}
            </span>
            <CellPopover
              ariaLabel="Set the days for every habit"
              testId={`${p}-all-days`}
              trigger={<ChevronDown className="size-3" />}
              triggerClassName="text-muted-foreground ml-0.5 grid size-5 place-items-center px-0"
            >
              {(close) => (
                <>
                  <ChipSectionLabel>Every habit</ChipSectionLabel>
                  {PRESETS.map((o) => (
                    <ChipOption
                      key={o.value}
                      value={o.value}
                      onSelect={() => {
                        setAll(o.days);
                        close();
                      }}
                    >
                      {o.label}
                    </ChipOption>
                  ))}
                </>
              )}
            </CellPopover>
          </span>
          <HeadLabel>When</HeadLabel>
          <HeadLabel>Length</HeadLabel>
          <HeadLabel>Per day</HeadLabel>
          <HeadLabel>Remind</HeadLabel>
          <span />
        </div>
      )}

      {rows.map((row, i) => (
        <div
          key={row.key}
          data-testid={`${p}-row`}
          data-linked={row.linked || undefined}
          data-item-id={row.key}
          data-member-index={i}
          data-dragging={draggingId === row.key || undefined}
          onKeyDown={(e) => onRowKey(e, row.key)}
          className={cn(
            'group/hrow group hover:bg-accent relative grid h-10 items-center gap-x-1.5 rounded-[5px] border-t px-2 data-[dragging]:opacity-50',
            COLS
          )}
        >
          {rows.length > 1 && (
            <MemberGrip
              label={`Reorder ${row.title || 'habit'}`}
              testId={`${p}-grip`}
              onPointerDown={(e) => onGripDown(e, row.key)}
            />
          )}
          <span aria-hidden className="border-muted-foreground/60 size-4 rounded-full border-[1.5px]" />

          <span className="flex min-w-0 items-center gap-1.5">
            <NameField
              value={row.title}
              readOnly={!row.editable}
              testId={`${p}-name`}
              onCommit={(title) => patchRow(row, { title })}
            />
            {row.linked && (
              <span
                className="text-muted-foreground/70 shrink-0"
                title={
                  row.editable
                    ? 'Already in your planner: changes here show everywhere it appears.'
                    : 'Already in your planner. Open it to change it.'
                }
              >
                <Link2 className="size-3" aria-label="Linked" />
              </span>
            )}
          </span>

          {/* Days */}
          <span className="flex items-center">
            {row.frequency === 'monthly' ? (
              <span className="text-muted-foreground w-[140px] text-xs">
                Monthly on the {ordinal(row.monthDay ?? todayOfMonth)}
              </span>
            ) : row.frequency ? (
              <span className="grid grid-cols-7" role="group" aria-label={`Days for ${row.title}`}>
                {order.map((d) => {
                  const on = row.days.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={!row.editable}
                      aria-pressed={on}
                      aria-label={`${row.title} on ${DAY_PLURAL[d]}`}
                      title={row.editable ? `${on ? 'Turn off' : 'Turn on'} ${DAY_PLURAL[d]}` : DAY_PLURAL[d]}
                      data-testid={`${p}-day`}
                      data-day={d}
                      onClick={() => toggleDay(row, d)}
                      className="hover:bg-accent grid h-6 w-5 place-items-center rounded-[4px] disabled:pointer-events-none focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <span
                        className={cn(
                          'rounded-full transition-all',
                          on ? 'border-foreground/70 size-2 border-[1.5px]' : 'bg-muted-foreground/40 size-1'
                        )}
                      />
                    </button>
                  );
                })}
              </span>
            ) : (
              <span className="text-muted-foreground w-[140px] text-xs">Doesn&apos;t repeat</span>
            )}
            {row.editable && (
              <CellPopover
                ariaLabel={`How often ${row.title} repeats`}
                testId={`${p}-repeat`}
                trigger={<ChevronDown className="size-3" />}
                triggerClassName="text-muted-foreground ml-0.5 grid size-5 place-items-center px-0 opacity-0 group-hover/hrow:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
              >
                {(close) => (
                  <>
                    {PRESETS.map((o) => (
                      <ChipOption
                        key={o.value}
                        value={o.value}
                        selected={row.frequency === o.value}
                        onSelect={() => {
                          setDays(row, o.days);
                          close();
                        }}
                      >
                        {o.label}
                      </ChipOption>
                    ))}
                    <ChipOption
                      value="monthly"
                      selected={row.frequency === 'monthly'}
                      onSelect={() => {
                        patchRow(row, {
                          repeatFrequency: 'monthly',
                          repeatDays: undefined,
                          repeatMonthDay: row.monthDay ?? todayOfMonth,
                        } as RowPatch);
                        close();
                      }}
                    >
                      Monthly on the {ordinal(row.monthDay ?? todayOfMonth)}
                    </ChipOption>
                  </>
                )}
              </CellPopover>
            )}
          </span>

          {/* When */}
          <CellPopover
            ariaLabel={`When: ${row.title}`}
            testId={`${p}-when`}
            disabled={!row.editable}
            trigger={row.startTime ? formatClock(row.startTime, timeFormat) : TIME_BUCKET_RANGES[row.bucket].label}
            contentClassName="w-56"
          >
            {(close) => (
              <>
                {BUCKETS.map((b) => (
                  <ChipOption
                    key={b}
                    value={b}
                    selected={!row.startTime && row.bucket === b}
                    onSelect={() => {
                      patchRow(row, { timeBucket: b, startTime: undefined });
                      close();
                    }}
                  >
                    {TIME_BUCKET_RANGES[b].label}
                  </ChipOption>
                ))}
                <ChipSectionLabel>At a time</ChipSectionLabel>
                <TimeList
                  value={row.startTime ?? ''}
                  onPick={(hhmm) => {
                    patchRow(row, { startTime: hhmm, timeBucket: getBucketForTime(hhmm) });
                    close();
                  }}
                  ariaLabel={`Time for ${row.title}`}
                  listClassName="max-h-36"
                />
              </>
            )}
          </CellPopover>

          {/* Length */}
          <CellPopover
            ariaLabel={`Length: ${row.title}`}
            testId={`${p}-length`}
            disabled={!row.editable}
            muted={!row.duration}
            trigger={row.duration ? lengthLabel(row.duration) : 'None'}
          >
            {(close) => (
              <>
                <ChipOption
                  value="none"
                  selected={!row.duration}
                  onSelect={() => {
                    patchRow(row, { duration: undefined });
                    close();
                  }}
                >
                  None
                </ChipOption>
                {LENGTHS.map((m) => (
                  <ChipOption
                    key={m}
                    value={String(m)}
                    selected={row.duration === m}
                    onSelect={() => {
                      patchRow(row, { duration: m });
                      close();
                    }}
                  >
                    {lengthLabel(m)}
                  </ChipOption>
                ))}
              </>
            )}
          </CellPopover>

          {/* Per day */}
          <CellPopover
            ariaLabel={`Times a day: ${row.title}`}
            testId={`${p}-per-day`}
            disabled={!row.editable}
            trigger={`${row.timesPerDay}×`}
            contentClassName="w-auto"
          >
            {() => (
              <div className="flex items-center gap-3 px-2 py-1.5">
                <span className="text-muted-foreground text-xs">Times a day</span>
                <span className="flex items-center rounded-[6px] border">
                  <StepButton
                    label="Fewer"
                    disabled={row.timesPerDay <= 1}
                    onClick={() => patchRow(row, { timesPerDay: row.timesPerDay - 1 })}
                  >
                    −
                  </StepButton>
                  <span className="font-num w-6 text-center text-sm" data-testid={`${p}-per-day-value`}>
                    {row.timesPerDay}
                  </span>
                  <StepButton
                    label="More"
                    disabled={row.timesPerDay >= MAX_PER_DAY}
                    onClick={() => patchRow(row, { timesPerDay: row.timesPerDay + 1 })}
                  >
                    +
                  </StepButton>
                </span>
              </div>
            )}
          </CellPopover>

          {/* Remind */}
          <CellPopover
            ariaLabel={`Reminder: ${row.title}`}
            testId={`${p}-remind`}
            disabled={!row.editable}
            muted={!row.reminderTime}
            trigger={row.reminderTime ? formatClock(row.reminderTime, timeFormat) : 'Off'}
            contentClassName="w-56"
          >
            {(close) => (
              <>
                <ChipSectionLabel>Nudge me at</ChipSectionLabel>
                <TimeList
                  value={row.reminderTime ?? ''}
                  onPick={(hhmm) => {
                    patchRow(row, { reminderTime: hhmm });
                    close();
                  }}
                  ariaLabel={`Reminder time for ${row.title}`}
                  listClassName="max-h-36"
                />
                {row.reminderTime && (
                  <ChipOption
                    value="off"
                    tone="muted"
                    onSelect={() => {
                      // No time turns the cue off and clears its words too, as
                      // reminderPatch does (lib/item-edit.ts): both keys, always.
                      patchRow(row, { reminderTime: undefined, reminderAnchor: undefined });
                      close();
                    }}
                  >
                    No reminder
                  </ChipOption>
                )}
              </>
            )}
          </CellPopover>

          {/* Remove. Order is the grip in the gutter. */}
          <span className="flex items-center justify-end opacity-0 group-hover/hrow:opacity-100 focus-within:opacity-100">
            <RailButton
              label={`Take ${row.title} out of the routine`}
              onClick={() => remove(row)}
              // The member list's and the new rows' own ids, kept for the tests that drive both.
              testId={row.linked ? `${testPrefix}-items-member-remove` : `${testPrefix}-create-item-remove`}
            >
              <X className="size-3.5" />
            </RailButton>
          </span>
        </div>
      ))}

      {lineY !== null && (
        <div
          aria-hidden
          data-testid={`${p}-drop-line`}
          className="bg-primary pointer-events-none absolute inset-x-1 z-10 h-0.5 -translate-y-1/2 rounded-full"
          style={{ top: lineY }}
        >
          <span className="bg-primary absolute -left-1 top-1/2 size-2 -translate-y-1/2 rounded-full" />
        </div>
      )}

      <AddRow
        // The empty table's row gives way to the table's own once a habit is
        // in, a new element: keep typing in it, as the one it replaced.
        onAdd={(titles) => {
          if (!hasRows) setKeepTyping(true);
          add(titles);
        }}
        autoFocus={autoFocus || keepTyping}
        testId={`${testPrefix}-create-item`}
        withBorder={hasRows}
        wide={hasRows}
      />

      {anyLinkedEdited && (
        <p className="text-muted-foreground mt-1.5 px-2 text-xs" data-testid={`${p}-linked-note`}>
          Changes to linked habits show everywhere they appear.
        </p>
      )}
    </div>
  );
}

function HeadLabel({ children }: { children: ReactNode }) {
  return (
    <span className="text-muted-foreground/80 truncate text-[10.5px] font-semibold tracking-wide uppercase">
      {children}
    </span>
  );
}

/** The habit's name, edited in place; committed on blur or Enter, never empty. */
function NameField({
  value,
  onCommit,
  readOnly,
  testId,
}: {
  value: string;
  onCommit: (title: string) => void;
  readOnly?: boolean;
  testId: string;
}) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(value);
  }
  const commit = () => {
    const t = text.trim();
    if (!t) setText(value);
    else if (t !== value) onCommit(t);
  };
  return (
    <input
      value={text}
      readOnly={readOnly}
      aria-label="Habit name"
      title={text}
      data-testid={testId}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          // The dialog's Enter adds the routine; here it only sets the name.
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.blur();
        } else if (e.key === 'Escape' && text !== value) {
          e.preventDefault();
          e.stopPropagation();
          setText(value);
        }
      }}
      className={cn(
        'font-content text-content text-foreground -ml-1.5 min-w-0 flex-1 truncate rounded-[4px] bg-transparent px-1.5 py-1 outline-none',
        !readOnly && 'hover:bg-accent focus:bg-card focus:shadow-[inset_0_-1px_0_var(--border)]'
      )}
    />
  );
}

/** A cell that opens its own picker. `children` closes it on choose. */
function CellPopover({
  trigger,
  ariaLabel,
  testId,
  disabled,
  muted,
  triggerClassName,
  contentClassName,
  children,
}: {
  trigger: ReactNode;
  ariaLabel: string;
  testId: string;
  disabled?: boolean;
  muted?: boolean;
  triggerClassName?: string;
  contentClassName?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={ariaLabel}
          data-testid={testId}
          className={cn(
            '-ml-1.5 inline-flex h-7 max-w-full items-center justify-self-start truncate rounded-[5px] px-1.5 text-xs whitespace-nowrap transition-colors',
            'hover:bg-secondary hover:text-foreground focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
            'disabled:pointer-events-none',
            muted ? 'text-muted-foreground/70' : 'text-muted-foreground',
            triggerClassName
          )}
        >
          {trigger}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={cn('w-44 p-1', contentClassName)} data-testid={`${testId}-menu`}>
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

function StepButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="text-muted-foreground hover:text-foreground grid size-7 place-items-center disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function RailButton({
  label,
  disabled,
  onClick,
  testId,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className="text-muted-foreground hover:text-foreground hover:bg-secondary focus-visible:ring-ring grid size-[18px] place-items-center rounded-[4px] focus-visible:ring-2 focus-visible:outline-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}

/**
 * The add row as a row of the table: the + in the tick column, the words where
 * names start, the same 40px. Flush under the last habit, as quick add is
 * everywhere (#715). While a name is typed it shows what Enter makes.
 *
 * Until the first habit is in, the dialog keeps its narrow width (it widens
 * only for a row to lay out), and the table's fixed columns would leave the
 * name none at all: a bare + with no words. So the empty table's add row is
 * the dialog's ordinary quick-add row (InlineAddRow), sized like every other.
 */
function AddRow({
  onAdd,
  autoFocus,
  testId,
  withBorder,
  wide,
}: {
  onAdd: (titles: string[]) => void;
  autoFocus?: boolean;
  testId: string;
  withBorder: boolean;
  /** Lay out in the table's columns (there are rows above to line up with). */
  wide: boolean;
}) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onAdd([t]);
    setText('');
  };
  const typing = !!text.trim();
  const box = (
    <QuickAddBox
      aria-label="Add a habit"
      title="Add a habit"
      onClick={() => (typing ? submit() : ref.current?.focus())}
      className={wide ? 'ml-px' : undefined}
    />
  );
  const field = (
    <input
      ref={ref}
      value={text}
      autoFocus={autoFocus}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          submit();
        } else if (e.key === 'Escape' && text) {
          e.preventDefault();
          e.stopPropagation();
          setText('');
        }
      }}
      onPaste={(e) => {
        const pasted = e.clipboardData.getData('text/plain');
        if (!isBulkPaste(pasted)) return;
        e.preventDefault();
        onAdd(splitBulkLinesWithMeta(pasted).titles);
        setText('');
      }}
      placeholder="Add a habit…"
      aria-label="Add a habit"
      data-testid={`${testId}-new-name`}
      className={cn(QUICK_ADD_INPUT, '-mx-1 px-1 text-[13.5px]')}
    />
  );
  if (!wide) {
    // The dialog's ordinary quick-add row (InlineAddRow's look): its 30px, its
    // type and its raised draft, on the section's own inset. Its own handlers,
    // not InlineAddRow's: a pasted list must land as one change.
    return (
      <div className="px-2" data-testid={`${testId}-row`}>
        <QuickAddRow className="-mx-1.5 h-[30px] gap-2 px-1.5">
          {box}
          {field}
          {typing && <QuickAddEnter onClick={submit} data-testid={`${testId}-add`} />}
        </QuickAddRow>
      </div>
    );
  }
  return (
    <div
      data-quick-add=""
      className={cn(
        'group/qa hover:bg-accent grid h-10 items-center gap-x-1.5 rounded-[5px] px-2',
        withBorder && 'border-t',
        COLS
      )}
      data-testid={`${testId}-row`}
    >
      {box}
      {field}
      {/* What a new habit starts as, in the columns it lands in. */}
      <span aria-hidden className={cn('text-muted-foreground/60 text-xs', !typing && 'invisible')}>
        Daily
      </span>
      <span aria-hidden className={cn('text-muted-foreground/60 text-xs', !typing && 'invisible')}>
        Anytime
      </span>
      <span />
      <span />
      <span />
      <span className="flex justify-end">
        {typing && <QuickAddEnter onClick={submit} data-testid={`${testId}-add`} />}
      </span>
    </div>
  );
}
