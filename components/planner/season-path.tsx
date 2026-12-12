'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { usePlannerStore } from '@/lib/planner-store';
import { useUIStore } from '@/lib/ui-store';
import { useToday } from '@/lib/collections';
import { milestoneItemIds } from '@/lib/goals';
import { inactiveItemIdsOn } from '@/lib/active';
import { containerMemberIds } from '@/lib/container-schedule';
import { defaultWhen, newItemPayload } from '@/lib/new-item-shape';
import { wouldHideAttaching } from '@/lib/organize';
import { ATTACH_CONFIRM_LABEL, attachConfirmDescription, attachConfirmTitle } from '@/lib/organize-copy';
import { containerHref } from '@/lib/open-container';
import { cn } from '@/lib/utils';
import { InlineAddRow, LinkExistingPill, OrganizerSection } from '@/components/primitives/organizer-chips';
import { CategoryIcon } from '@/lib/category-icons';
import { useWeekDotsFor, TodayGlyph, SeasonHeatmap } from '@/components/planner/schedule/schedule-views';
import { ItemMemberList, MEMBER_ROW_TRAILING_PAD_ROOMY, PickerPopover } from '@/components/planner/organize/member-list';
import { useMemberActions } from '@/components/planner/organize/member-row-actions';
import { TodayBox, useTodayColumn } from '@/components/planner/routine-habits';
import { ProgressBox } from '@/components/planner/routine-fold';
import type { Item, Routine, Season } from '@/lib/planner-types';

/**
 * A season's body (Kirby's pick A, 2026-12-12): its routines as the planner's
 * fold rows, each with one row of week dots for the whole routine and its
 * habits underneath when opened; then the habits it holds on its own, with
 * their week columns; then the calendar of its run. The same body in the
 * rail's panel, Organize's pane and the season's page. Its head (switch card
 * included) is season-head.tsx.
 */
export function SeasonPath({
  season,
  testPrefix,
  onOpenItem,
  onOpenRoutine,
  band = true,
}: {
  season: Season;
  testPrefix: string;
  /** Where a habit title's plain click opens the item (the rail's container panel); else its page. */
  onOpenItem?: (item: Item) => void;
  /** Where a routine's name opens it (the rail's container panel); else its page. */
  onOpenRoutine?: (routine: Routine) => void;
  /** The headings in the item panel's band dress, "Link existing" as an icon. */
  band?: boolean;
}) {
  const items = usePlannerStore((s) => s.items);
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const updateSeason = usePlannerStore((s) => s.updateSeason);
  const addHabit = usePlannerStore((s) => s.addHabit);
  const addTask = usePlannerStore((s) => s.addTask);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const { todayStr } = useToday();
  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const p = testPrefix;

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const members = season.itemIds.map((id) => byId.get(id)).filter((i): i is Item => !!i);
  // Its routines' members ride along when it is on, so they are on its calendar.
  const calendarIds = containerMemberIds({ kind: 'season', season }, items, routines);
  const week = useWeekDotsFor(calendarIds);
  const controls = useMemberActions({
    ownerName: season.name,
    onRemove: (id) => updateSeason(season.id, { itemIds: season.itemIds.filter((m) => m !== id) }),
    todayState: week.todayState,
    inline: true,
  });
  // The resolver's per-item answer, never this season's state: an item can
  // have another way onto the day.
  const hiddenIds = inactiveItemIdsOn(items, todayStr, { userTimezone: tz, routines, seasons });

  const dueToday = members.filter((i) => week.todayState(i.id) !== undefined);
  const doneToday = dueToday.filter((i) => week.todayState(i.id) !== 'due').length;

  const wrapRef = useRef<HTMLDivElement>(null);
  const well = useTodayColumn(wrapRef, band, `${p}-member-rows`, members.map((m) => m.id).join(','));

  const addNew = (title: string) => {
    const ctx = { container: 'season' as const, role: 'items' as const };
    const payload = newItemPayload(ctx, title, defaultWhen(ctx), 'anytime', todayStr);
    if (payload.itemType === 'habit') addHabit(payload.data as never, { seasonIds: [season.id] });
    else addTask(payload.data as never, { seasonIds: [season.id] });
  };

  return (
    <div className="flex flex-col gap-5">
      <SeasonRoutines season={season} testPrefix={p} band={band} week={week} onOpenItem={onOpenItem} onOpenRoutine={onOpenRoutine} />

      <div ref={wrapRef} className="relative isolate">
        {well && (
          <div
            aria-hidden
            data-testid={`${p}-today-column`}
            className="bg-muted pointer-events-none absolute -z-10 rounded-[5px]"
            style={well}
          />
        )}
        {/* NOT orderable, and not a taste call: `routine_items` carries a
            `sort_order` column and `season_items` does not, so an order
            arranged here would survive until the next fetch and then reshuffle. */}
        <ItemMemberList
          openItems
          band={band}
          onOpenItem={onOpenItem}
          capped={false}
          label="Habits"
          count={dueToday.length > 0 ? `${doneToday} of ${dueToday.length} today` : undefined}
          ownerId={season.id}
          ownerName={season.name}
          memberIds={season.itemIds}
          members={members}
          hiddenIds={hiddenIds}
          testPrefix={p}
          lead={members.length > 0 ? week.header(MEMBER_ROW_TRAILING_PAD_ROOMY, { scrolls: false }) : undefined}
          row={{
            leading: (item) => <HabitLead item={item} week={week} todayStr={todayStr} testPrefix={p} />,
            trailing: week.trailing,
            metaInTooltip: true,
            roomy: true,
            done: (item) => week.todayState(item.id) === 'done',
            ...controls,
          }}
          onChange={(itemIds) => updateSeason(season.id, { itemIds })}
          footer={<InlineAddRow placeholder="Add habit…" testIdPrefix={`${p}-new-habit`} onAdd={addNew} />}
        />
      </div>

      {/* At the foot: the calendar is good to look at, not something to act on
          (Kirby, 2026-09-27), so the lists come first. */}
      <OrganizerSection label="Calendar" band={band} testId={`${p}-calendar`}>
        <SeasonHeatmap season={season} memberIds={calendarIds} />
      </OrganizerSection>
    </div>
  );
}

type Week = ReturnType<typeof useWeekDotsFor>;

/** Today's box on a habit that is on today; its quiet glyph otherwise. */
function HabitLead({ item, week, todayStr, testPrefix }: { item: Item; week: Week; todayStr: string; testPrefix: string }) {
  const goals = usePlannerStore((s) => s.goals);
  const milestoneIds = useMemo(() => milestoneItemIds(goals ?? []), [goals]);
  const state = week.todayState(item.id);
  return state ? (
    <TodayBox item={item} state={state} todayStr={todayStr} milestoneIds={milestoneIds} testPrefix={testPrefix} />
  ) : (
    <TodayGlyph item={item} state={state} todayStr={todayStr} />
  );
}

/**
 * Putting a routine in a season that would hide some of its items asks first
 * (programs-routines decision 3): a routine in no season answers for itself,
 * and its first season rescopes it, so joining an off season makes its items
 * vanish from today as a side effect. How many it would ACTUALLY hide is
 * wouldHideAttaching's answer; at 0 nothing is asked. The iPhone asks the same,
 * in the same words (lib/organize-copy.ts).
 */
export function useSeasonAttach(season: Season, testId: string) {
  const items = usePlannerStore((s) => s.items);
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const updateSeason = usePlannerStore((s) => s.updateSeason);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const confirm = useUIStore((s) => s.confirm);
  const { todayStr } = useToday();
  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (routine: Routine) => {
    const attach = () => updateSeason(season.id, { routineIds: [...season.routineIds, routine.id] });
    const hides = wouldHideAttaching(season.id, routine.id, items, { userTimezone: tz, routines, seasons }, todayStr);
    if (hides === 0) return attach();
    confirm({
      title: attachConfirmTitle(hides),
      description: attachConfirmDescription(routine.name, season, hides, todayStr),
      confirmLabel: ATTACH_CONFIRM_LABEL,
      testId,
      onConfirm: attach,
    });
  };
}

/**
 * The season's routines as the planner's fold rows: the traced square filling
 * with today's habits, the name (it opens the routine), a chevron that folds
 * its habits open, and one row of week dots for the whole routine. A single
 * routine starts open. "Link existing" by the heading adds one; a hover ✕
 * takes one out (its habits stay in the routine).
 */
function SeasonRoutines({
  season,
  testPrefix: p,
  band,
  week,
  onOpenItem,
  onOpenRoutine,
}: {
  season: Season;
  testPrefix: string;
  band: boolean;
  week: Week;
  onOpenItem?: (item: Item) => void;
  onOpenRoutine?: (routine: Routine) => void;
}) {
  const routines = usePlannerStore((s) => s.routines);
  const items = usePlannerStore((s) => s.items);
  const updateSeason = usePlannerStore((s) => s.updateSeason);
  const closeDialog = useUIStore((s) => s.closeDialog);
  const { todayStr } = useToday();
  const requestAttach = useSeasonAttach(season, `${p}-routine-attach-confirm`);
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(() =>
    season.routineIds.length === 1 ? new Set(season.routineIds) : new Set()
  );

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const held = season.routineIds.map((id) => routines.find((r) => r.id === id)).filter((r): r is Routine => !!r);
  const candidates = routines.filter((r) => !season.routineIds.includes(r.id));
  const none = candidates.length === 0;

  const wrapRef = useRef<HTMLDivElement>(null);
  const rowsKey = held.map((r) => `${r.id}:${open.has(r.id) ? 1 : 0}`).join(',');
  const well = useTodayColumn(wrapRef, band, `${p}-routine-rows`, rowsKey);

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const pill = (
    <LinkExistingPill
      compact={band}
      testId={`${p}-routine-add`}
      label="Link a routine"
      aria-expanded={picking && !none}
      disabled={none}
      title={none ? 'Every routine is already here' : undefined}
      className="disabled:pointer-events-none disabled:opacity-50"
    />
  );

  return (
    <div ref={wrapRef} className="relative isolate">
      {well && (
        <div
          aria-hidden
          data-testid={`${p}-routine-today-column`}
          className="bg-muted pointer-events-none absolute -z-10 rounded-[5px]"
          style={well}
        />
      )}
      <OrganizerSection
        label="Routines"
        band={band}
        count={held.length > 0 ? held.length : undefined}
        testId={`${p}-routines`}
        action={
          <PickerPopover open={picking && !none} onOpenChange={setPicking} trigger={pill} testId={`${p}-routine-popover`} focusFirst>
            <div className="flex flex-col gap-px">
              {candidates.map((routine) => (
                <button
                  key={routine.id}
                  type="button"
                  onClick={() => {
                    setPicking(false);
                    requestAttach(routine);
                  }}
                  data-testid={`${p}-routine-candidate`}
                  data-routine-id={routine.id}
                  className="hover:bg-accent focus:bg-accent flex h-8 items-center gap-2 rounded-[5px] px-[7px] text-left text-sm outline-none"
                >
                  <CategoryIcon glyph={routine.icon} name={routine.name} className="h-3.5 w-3.5" />
                  <span className="truncate">{routine.name}</span>
                </button>
              ))}
            </div>
          </PickerPopover>
        }
      >
        {held.length > 0 && week.header(7, { scrolls: false })}
        <div data-testid={`${p}-routine-rows`} className="flex flex-col">
          {held.map((routine) => {
            const habits = routine.itemIds.map((id) => byId.get(id)).filter((i): i is Item => !!i);
            const onToday = habits.filter((i) => week.todayState(i.id) !== undefined);
            const through = onToday.filter((i) => week.todayState(i.id) !== 'due').length;
            const isOpen = open.has(routine.id);
            const nameClass = 'text-foreground min-w-0 truncate text-left text-sm font-medium hover:underline';
            return (
              <div key={routine.id} data-testid={`${p}-routine-member`} data-routine-id={routine.id} data-open={isOpen ? 'true' : 'false'}>
                <div className="hover:bg-accent group relative flex h-[34px] items-center gap-[9px] rounded-[5px] px-[7px]">
                  <span
                    className="flex w-[18px] shrink-0 justify-center"
                    title={onToday.length > 0 ? `${through} of ${onToday.length} done today` : 'Nothing on today'}
                  >
                    <ProgressBox done={through} total={onToday.length} finished={onToday.length > 0 && through === onToday.length} />
                  </span>
                  <span className="flex min-w-0 flex-1 items-center gap-1">
                    {onOpenRoutine ? (
                      <button type="button" data-testid={`${p}-routine-open`} onClick={() => onOpenRoutine(routine)} className={nameClass}>
                        {routine.name}
                      </button>
                    ) : (
                      <Link
                        href={containerHref('routine', routine.id)}
                        data-testid={`${p}-routine-open`}
                        onNavigate={() => closeDialog()}
                        className={nameClass}
                      >
                        {routine.name}
                      </Link>
                    )}
                    <button
                      type="button"
                      data-testid={`${p}-routine-fold`}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? `Fold ${routine.name}` : `Show ${routine.name}'s habits`}
                      onClick={() => toggle(routine.id)}
                      className="text-muted-foreground hover:text-foreground flex size-5 shrink-0 items-center justify-center rounded-[4px]"
                    >
                      {isOpen ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
                    </button>
                  </span>
                  {week.groupTrailing(routine.itemIds, routine.name)}
                  <button
                    type="button"
                    data-testid={`${p}-routine-remove`}
                    aria-label={`Take ${routine.name} out of ${season.name}`}
                    title={`Take out of ${season.name}`}
                    onClick={() => updateSeason(season.id, { routineIds: season.routineIds.filter((id) => id !== routine.id) })}
                    className="bg-accent text-muted-foreground hover:text-foreground absolute top-1/2 right-[7px] flex size-6 -translate-y-1/2 items-center justify-center rounded-[4px] opacity-100 transition-opacity md:pointer-events-none md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </div>
                {isOpen && (
                  <div className="border-border ml-[15px] border-l pl-[3px]" data-testid={`${p}-routine-habits`}>
                    {habits.length === 0 ? (
                      <p className="text-muted-foreground px-[7px] py-1.5 text-xs">No habits in this routine yet.</p>
                    ) : (
                      habits.map((item) => (
                        <FoldHabit key={item.id} item={item} week={week} todayStr={todayStr} testPrefix={p} onOpenItem={onOpenItem} />
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </OrganizerSection>
    </div>
  );
}

/** One habit inside an open routine fold: its box, its title (it opens), its week. */
function FoldHabit({
  item,
  week,
  todayStr,
  testPrefix: p,
  onOpenItem,
}: {
  item: Item;
  week: Week;
  todayStr: string;
  testPrefix: string;
  onOpenItem?: (item: Item) => void;
}) {
  const closeDialog = useUIStore((s) => s.closeDialog);
  const done = week.todayState(item.id) === 'done';
  const titleClass = cn('min-w-0 flex-1 truncate text-left text-sm hover:underline', done ? 'text-muted-foreground' : 'text-foreground');
  return (
    <div data-testid={`${p}-routine-habit`} data-item-id={item.id} className="hover:bg-accent flex h-[30px] items-center gap-[9px] rounded-[5px] px-[7px]">
      <span className="flex w-[18px] shrink-0 justify-center">
        <HabitLead item={item} week={week} todayStr={todayStr} testPrefix={`${p}-routine`} />
      </span>
      {onOpenItem ? (
        <button type="button" onClick={() => onOpenItem(item)} className={titleClass}>
          {item.title}
        </button>
      ) : (
        <Link href={`/item/${item.id}`} onNavigate={() => closeDialog()} className={titleClass}>
          {item.title}
        </Link>
      )}
      {week.trailing(item)}
    </div>
  );
}
