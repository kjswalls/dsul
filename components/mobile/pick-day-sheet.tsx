'use client';

import { MonthSheetCalendar } from '@/components/mobile/month-sheet-calendar';
import { SheetBar, SheetBody, SheetGroup } from '@/components/mobile/sheet-parts';
import { Drawer, DrawerContent } from '@/components/ui/drawer';
import { TakenKey } from '@/components/primitives/move-calendar';
import { occurrenceToMove } from '@/lib/item-verbs';
import { usePickDayStore } from '@/lib/peek-store';
import { usePlannerStore } from '@/lib/planner-store';
import { phoneVerbContext, pickPhoneDay } from '@/lib/phone-moves';
import { addDaysStr, weekStartOf } from '@/lib/container-schedule';
import { weekStartIndex } from '@/lib/phone-today';

function parseDay(s: string | undefined): Date | undefined {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function dayStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Pick a day, on the phone (mobile overhaul phase 3): what a row's far left
 * pull and its peek's "Pick a day" open. Today, Tomorrow and Next week, then
 * the month. The write is the `reschedule` verb (lib/item-verbs.ts), the same
 * one the desktop row menu's Reschedule makes, re-gated at the pick.
 */
export function PickDaySheet() {
  const itemId = usePickDayStore((s) => s.itemId);
  const rowDateStr = usePickDayStore((s) => s.dateStr);
  const close = usePickDayStore((s) => s.close);
  const item = usePlannerStore((s) => (itemId ? s.items.find((i) => i.id === itemId) : undefined));
  const weekStartDay = usePlannerStore((s) => s.weekStartDay);

  const ctx = item ? phoneVerbContext(item, rowDateStr) : null;
  const today = ctx?.todayStr;
  const startDate = item && item.type !== 'habit' ? (item as { startDate?: string }).startDate : undefined;

  // A repeating item moves just the one on this day.
  const turn = item && ctx ? occurrenceToMove(item, ctx) : null;
  const off = (day: string) => !!turn && (day === turn.on || !turn.allows(day));

  const pick = (day: string) => {
    // Re-gated at the pick, and leaves the Undo line above bar D.
    if (itemId) pickPhoneDay(itemId, rowDateStr, day);
    close();
  };

  const quick = today
    ? [
        { label: 'Today', day: today },
        { label: 'Tomorrow', day: addDaysStr(today, 1) },
        { label: 'Next week', day: addDaysStr(weekStartOf(today, weekStartDay), 7) },
      ]
    : [];

  return (
    <Drawer open={!!item} onOpenChange={(o) => !o && close()}>
      <DrawerContent data-testid="pick-day-sheet" aria-describedby={undefined} grouped>
        <SheetBar title="Pick a day" note={turn ? `${item?.title}, just this one` : item?.title} />
        <SheetBody>
          <div className="flex shrink-0 gap-2">
            {quick.map((q) => (
              <button
                key={q.label}
                type="button"
                data-testid={`pick-day-${q.label.toLowerCase().replace(' ', '-')}`}
                disabled={off(q.day)}
                onClick={() => pick(q.day)}
                className="m-sheet-group h-11 flex-1 text-[14.5px] font-medium text-foreground disabled:text-muted-foreground/50"
              >
                {q.label}
              </button>
            ))}
          </div>
          <SheetGroup className="px-2 py-1">
            <MonthSheetCalendar
              selected={parseDay(turn ? turn.on : startDate)}
              move={turn}
              weekStartsOn={weekStartIndex(weekStartDay)}
              onPick={(d) => pick(dayStr(d))}
            />
            {turn && item && <TakenKey title={item.title} className="px-2 pt-1 pb-2" />}
          </SheetGroup>
        </SheetBody>
      </DrawerContent>
    </Drawer>
  );
}
