'use client';

import { useState, type ComponentProps } from 'react';
import { format } from 'date-fns';
import { CalendarDays, CheckCircle2, ChevronDown, Circle, Inbox, SlidersHorizontal, Trash2, X, type LucideIcon } from 'lucide-react';
import { BulkEditMenu, PHONE_POP } from '@/components/shell/bulk-edit-menu';
import { MonthSheetCalendar } from '@/components/mobile/month-sheet-calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useBulkSelection } from '@/hooks/use-bulk-selection';
import { addDaysStr } from '@/lib/container-schedule';
import { weekStartIndex } from '@/lib/phone-today';
import { usePlannerStore } from '@/lib/planner-store';
import { toDateStr } from '@/lib/recurrence';
import { useSelectionStore } from '@/lib/selection-store';
import { cn } from '@/lib/utils';

/**
 * Whether the phone shows what to do with the selected rows: from the first one
 * while selecting, or from two however they were picked. One row outside the
 * mode is only the row last opened.
 */
export function usePhoneSelectionShown(): boolean {
  return useSelectionStore((s) => s.selectedIds.size >= (s.selecting ? 1 : 2));
}

/** One action: icon over word. `reach` is how many it can touch, when not all. */
function SelectKey({
  icon: Icon,
  label,
  reach,
  of,
  className,
  ...props
}: { icon: LucideIcon; label: string; reach?: number; of?: number } & ComponentProps<'button'>) {
  const partial = !!reach && !!of && reach < of;
  return (
    <button
      type="button"
      aria-label={partial ? `${label}, ${reach} of ${of}` : label}
      className={cn(
        'm-select-key relative flex min-w-10 flex-col items-center justify-center gap-[3px] px-[3px] text-[11px] leading-[14px] font-medium whitespace-nowrap text-foreground disabled:opacity-35',
        className
      )}
      {...props}
    >
      <Icon aria-hidden className="size-5" strokeWidth={1.7} />
      {label}
      {partial && (
        <span
          aria-hidden
          className="absolute top-[3px] left-[calc(50%+8px)] h-3.5 min-w-3.5 rounded-full bg-foreground px-[3px] text-center text-[10.5px] leading-[14px] font-semibold text-background tabular-nums"
        >
          {reach}
        </span>
      )}
    </button>
  );
}

/**
 * The phone's bulk actions, in the add field's place and shape (Kirby's
 * "Corners", 2026-12-28; the pill used to float over the field and scroll off
 * the side). Mounted by the bottom dock while rows are selected.
 *
 * Everything but Edit finishes the job and ends the selection; Edit keeps it,
 * so several properties can be set in a row. Each is one Undo.
 */
export function PhoneSelectionBar({ inBraindump = false }: { inBraindump?: boolean }) {
  const { selected, ids, count, movable, braindumpable, allDone, selectedDate, tz, clear, confirmDelete } =
    useBulkSelection();
  const setItemsCompleted = usePlannerStore((s) => s.setItemsCompleted);
  const moveTasksToDate = usePlannerStore((s) => s.moveTasksToDate);
  const unscheduleTasks = usePlannerStore((s) => s.unscheduleTasks);
  const [moveOpen, setMoveOpen] = useState(false);

  if (count === 0) return null;

  return (
    <div
      role="toolbar"
      aria-label="Bulk actions"
      data-testid="bulk-action-bar"
      className="m-select-bar absolute inset-x-0 bottom-0 z-20 flex items-center pr-[3px] pl-4 shadow-[0_1px_2px_rgb(0_0_0/6%),0_4px_14px_rgb(0_0_0/7%)] dark:shadow-[0_1px_2px_rgb(0_0_0/40%),0_6px_18px_rgb(0_0_0/35%)]"
    >
      <span role="status" data-testid="bulk-count" className="text-[14.5px] font-medium tabular-nums">
        {count}
        <span className="sr-only"> selected</span>
      </span>
      <span aria-hidden className="ml-3 h-5 w-px flex-none bg-border" />

      <div className="flex min-w-0 flex-1 items-center justify-between px-1.5">
        <SelectKey
          icon={allDone ? Circle : CheckCircle2}
          label={allDone ? 'Not done' : 'Done'}
          data-testid="bulk-complete"
          onClick={() => {
            setItemsCompleted(ids, !allDone, selectedDate);
            clear();
          }}
        />
        <Popover open={moveOpen} onOpenChange={setMoveOpen}>
          <PopoverTrigger asChild>
            <SelectKey
              icon={CalendarDays}
              label="Move"
              reach={movable.length}
              of={count}
              disabled={movable.length === 0}
              data-testid="bulk-move"
            />
          </PopoverTrigger>
          <PopoverContent
            side="top"
            sideOffset={10}
            collisionPadding={16}
            className={PHONE_POP}
            aria-label="Move to a day"
            data-testid="bulk-move-days"
          >
            <MoveDays
              today={toDateStr(new Date(), tz)}
              note={
                movable.length < count
                  ? `Moves ${movable.length} of ${count}. The rest stay put.`
                  : `Move ${count === 1 ? 'it' : `all ${count}`} to`
              }
              onPick={(day) => {
                moveTasksToDate(
                  movable.map((i) => i.id),
                  day
                );
                setMoveOpen(false);
                clear();
              }}
            />
          </PopoverContent>
        </Popover>
        <SelectKey
          icon={Inbox}
          label="Braindump"
          reach={braindumpable.length}
          of={count}
          // Already there.
          disabled={inBraindump || braindumpable.length === 0}
          data-testid="bulk-unschedule"
          onClick={() => {
            unscheduleTasks(braindumpable.map((i) => i.id));
            clear();
          }}
        />
        <BulkEditMenu
          selected={selected}
          trigger={<SelectKey icon={SlidersHorizontal} label="Edit" data-testid="bulk-edit" />}
        />
        <SelectKey icon={Trash2} label="Delete" data-testid="bulk-delete" onClick={confirmDelete} />
      </div>

      <span aria-hidden className="h-5 w-px flex-none bg-border" />
      <button
        type="button"
        aria-label="Clear selection"
        data-testid="bulk-clear"
        onClick={clear}
        className="m-select-key flex w-10 flex-none items-center justify-center text-muted-foreground"
      >
        <X aria-hidden className="size-[18px]" strokeWidth={1.8} />
      </button>
    </div>
  );
}

/** The next seven days, one tap each, and the month for any other. */
function MoveDays({ today, note, onPick }: { today: string; note: string; onPick: (day: string) => void }) {
  const weekStartDay = usePlannerStore((s) => s.weekStartDay);
  const [month, setMonth] = useState(false);
  return (
    <>
      <div className="flex items-center justify-between gap-2 pl-2.5">
        <p className="min-w-0 text-[13px] text-muted-foreground">{note}</p>
        <button
          type="button"
          aria-expanded={month}
          data-testid="bulk-move-month"
          onClick={() => setMonth((m) => !m)}
          className="flex h-11 flex-none items-center gap-1 rounded-xl px-2.5 text-[13px] font-medium active:bg-accent"
        >
          Any day
          <ChevronDown aria-hidden className={cn('size-3.5 text-muted-foreground', month && 'rotate-180')} />
        </button>
      </div>
      {month ? (
        <MonthSheetCalendar weekStartsOn={weekStartIndex(weekStartDay)} onPick={(d) => onPick(format(d, 'yyyy-MM-dd'))} />
      ) : (
        <div className="grid grid-cols-7 gap-0.5">
          {Array.from({ length: 7 }, (_, i) => addDaysStr(today, i)).map((day, i) => {
            const d = new Date(`${day}T12:00:00`);
            return (
              <button
                key={day}
                type="button"
                data-testid="bulk-move-day"
                data-day={day}
                aria-label={`${i === 0 ? 'Today, ' : i === 1 ? 'Tomorrow, ' : ''}${format(d, 'EEEE, MMMM d')}`}
                onClick={() => onPick(day)}
                className={cn(
                  'flex h-[50px] flex-col items-center justify-center gap-px rounded-xl text-[11.5px] text-muted-foreground active:bg-accent',
                  i === 0 && 'bg-[var(--row-selected)]'
                )}
              >
                {format(d, 'EEE')}
                <span className="text-[15.5px] font-medium text-foreground">{format(d, 'd')}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
