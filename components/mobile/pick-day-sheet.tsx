'use client';

import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Calendar } from '@/components/ui/calendar';
import { usePickDayStore } from '@/lib/peek-store';
import { usePlannerStore } from '@/lib/planner-store';
import { ITEM_VERBS } from '@/lib/item-verbs';
import { phoneVerbContext } from '@/lib/phone-moves';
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

  const pick = (day: string) => {
    const it = usePlannerStore.getState().items.find((i) => i.id === itemId);
    if (it) {
      const c = phoneVerbContext(it, rowDateStr);
      if (ITEM_VERBS.reschedule.eligible(it, c)) ITEM_VERBS.reschedule.run(it, c, day);
    }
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
      <DrawerContent data-testid="pick-day-sheet">
        <DrawerHeader>
          <DrawerTitle className="text-left">Pick a day</DrawerTitle>
          <DrawerDescription className="truncate text-left">{item?.title}</DrawerDescription>
        </DrawerHeader>
        <div className="flex gap-2 px-4">
          {quick.map((q) => (
            <button
              key={q.label}
              type="button"
              data-testid={`pick-day-${q.label.toLowerCase().replace(' ', '-')}`}
              onClick={() => pick(q.day)}
              className="h-10 flex-1 rounded-[10px] bg-muted text-[14.5px] font-medium text-foreground"
            >
              {q.label}
            </button>
          ))}
        </div>
        <div className="flex justify-center pt-2 pb-[max(16px,env(safe-area-inset-bottom))]">
          <Calendar
            mode="single"
            selected={parseDay(startDate)}
            defaultMonth={parseDay(startDate) ?? parseDay(today)}
            weekStartsOn={weekStartIndex(weekStartDay)}
            onSelect={(d) => d && pick(dayStr(d))}
          />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
