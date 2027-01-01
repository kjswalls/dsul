'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useShallow } from 'zustand/react/shallow';
import { ChevronRight, List, type LucideIcon, MoreHorizontal, Plus } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { KindTabs, type KindTabOption } from '@/components/mobile/kind-tabs';
import { PHONE_MORE_KEY, PhonePage } from '@/components/mobile/phone-page';
import { OrganizeGlyph } from '@/components/mobile/tab-glyphs';
import { SECTION_IDENTITY } from '@/components/planner/organize/console-rail';
import { CategoryIcon } from '@/lib/category-icons';
import { usePlannerStore } from '@/lib/planner-store';
import { useAwayStore } from '@/lib/away-store';
import { useToday } from '@/lib/collections';
import { deriveDayItems } from '@/lib/day-items';
import { inactiveItemIdsOn } from '@/lib/active';
import { pausedShelf } from '@/lib/paused-shelf';
import { useGoalsEnabled, useGoalsForDisplay, useOrganizeEnabled } from '@/lib/extension-gates';
import { openContainer } from '@/lib/open-container';
import { organizeHref } from '@/lib/console-door';
import {
  ORGANIZE_KIND_ORDER,
  ORGANIZE_TODAY_COPY,
  kindLabelPlural,
  organizeToday,
  type OrganizeEntry,
  type OrganizeKind,
} from '@/lib/organize-today';
import { cn } from '@/lib/utils';

/** Each kind's console section: its fixed glyph, and where its New lands. */
export const KIND_SECTION: Record<OrganizeKind, 'routines' | 'goals' | 'projects' | 'seasons'> = {
  routine: 'routines',
  goal: 'goals',
  project: 'projects',
  season: 'seasons',
};

const NONE: readonly never[] = [];

/**
 * Which kinds this account may see on the phone's Organize: the rule the
 * container pages open by (components/ai/rail/container-rail.tsx
 * useContainerView `kindShown`), so a row never opens onto "switched off".
 * A project is always there; routines and seasons ride the Organize
 * extension and their tables; a goal also rides Goals.
 */
export function useOrganizeKinds(): Record<OrganizeKind, boolean> {
  const organizeOn = useOrganizeEnabled();
  const goalsOn = useGoalsEnabled();
  const collectionsAvailable = usePlannerStore((s) => s.collectionsAvailable);
  const goalsAvailable = usePlannerStore((s) => s.goalsAvailable);
  return {
    routine: organizeOn && collectionsAvailable,
    season: organizeOn && collectionsAvailable,
    goal: organizeOn && goalsOn && goalsAvailable,
    project: true,
  };
}

/**
 * How many things are set aside today: the Paused page's own count
 * (lib/paused-shelf.ts). Its own component, so it is counted when the ⋯ menu
 * opens and not each time the page does.
 */
function PausedCount() {
  const { items, routines, seasons } = usePlannerStore(
    useShallow((s) => ({ items: s.items, routines: s.routines, seasons: s.seasons }))
  );
  const away = useAwayStore((s) => s.periods);
  const { todayStr, tz } = useToday();
  const count = useMemo(
    () => pausedShelf(items, todayStr, { userTimezone: tz, routines, seasons, away }).count,
    [items, todayStr, tz, routines, seasons, away]
  );
  return <span className="ml-auto tabular-nums text-muted-foreground">{count}</span>;
}

/**
 * The page's two groups. TODAY's day list in the account's zone (never the
 * browsed day), from the same pipeline Today draws with (deriveDayItems), but
 * with none of Today's view filters: a filter narrows what Today shows, not
 * what is moving.
 */
function useOrganizeToday() {
  const { items, tasks, habits, projects, routines, seasons, goals, timeFormat } = usePlannerStore(
    useShallow((s) => ({
      items: s.items,
      tasks: s.tasks,
      habits: s.habits,
      projects: s.projects,
      routines: s.routines,
      seasons: s.seasons,
      goals: s.goals,
      timeFormat: s.timeFormat,
    }))
  );
  const away = useAwayStore((s) => s.periods);
  const kinds = useOrganizeKinds();
  const shownGoals = useGoalsForDisplay(goals ?? NONE);
  const { todayStr, tz } = useToday();
  return useMemo(() => {
    const ctx = { userTimezone: tz, routines, seasons, away };
    const inactive = inactiveItemIdsOn(items, todayStr, ctx);
    const day = deriveDayItems({
      tasks,
      habits,
      projects,
      dateStr: todayStr,
      timezone: tz,
      typeFilter: 'all',
      showCompletedTasks: true,
      inactiveItemIds: inactive,
    });
    return organizeToday({
      day,
      items,
      routines: kinds.routine ? routines : NONE,
      seasons: kinds.season ? seasons : NONE,
      goals: kinds.goal ? shownGoals : NONE,
      projects,
      inactive,
      todayStr,
      tz,
      timeFormat,
    });
  }, [items, tasks, habits, projects, routines, seasons, shownGoals, away, todayStr, tz, timeFormat, kinds.routine, kinds.season, kinds.goal]);
}

type TrackValue = 'all' | OrganizeKind;

/** A kind's track icon: the console's fixed glyph for its section. */
const KIND_ICON: Record<OrganizeKind, LucideIcon> = {
  routine: SECTION_IDENTITY.routines.icon,
  goal: SECTION_IDENTITY.goals.icon,
  project: SECTION_IDENTITY.projects.icon,
  season: SECTION_IDENTITY.seasons.icon,
};

/**
 * Organize on the phone, G2 "Today first" (Kirby's pick, 2026-12-15;
 * handoffs/organize-g2.md): the kind tabs, pinned under the top line, then what
 * is moving today, then everything else. Rows sit on the page with no box (his
 * B1, 2027-01-01): on All an icon, a name and any progress, and a kind's own
 * tab adds one short fact. Each row opens its container's page. The ⋯ key holds New,
 * Paused, Item types and Trash, each a page of its own (?new=1, ?section=).
 * The computer keeps its console.
 */
export function PhoneOrganizeG2({ initialKind }: { initialKind?: OrganizeKind }) {
  const router = useRouter();
  const isLoading = usePlannerStore((s) => s.isLoading);
  const { moving, rest } = useOrganizeToday();
  const organizeOn = useOrganizeEnabled();
  const [picked, setPicked] = useState<TrackValue>(initialKind ?? 'all');

  const present = useMemo(() => {
    const has = new Set([...moving, ...rest].map((e) => e.kind));
    return ORGANIZE_KIND_ORDER.filter((k) => has.has(k));
  }, [moving, rest]);
  // A kind that has gone (its last one deleted, or switched off) reads as All.
  const kind: TrackValue = picked !== 'all' && present.includes(picked) ? picked : 'all';
  const shown = (list: OrganizeEntry[]) => (kind === 'all' ? list : list.filter((e) => e.kind === kind));
  const movingShown = shown(moving);
  const restShown = shown(rest);

  const options: KindTabOption<TrackValue>[] = [
    { value: 'all', label: ORGANIZE_TODAY_COPY.all, icon: List },
    ...present.map((k) => ({ value: k as TrackValue, label: kindLabelPlural(k), icon: KIND_ICON[k] })),
  ];

  const go = (href: string) => router.push(href);
  const newPage = organizeHref({ focusNew: true });

  const more = (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" data-testid="organize-more" aria-label="More" className={PHONE_MORE_KEY}>
          <MoreHorizontal className="size-[19px]" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="m-menu">
        <DropdownMenuItem data-testid="organize-menu-new" onSelect={() => go(newPage)}>
          {ORGANIZE_TODAY_COPY.newAction}
          <Plus className="ml-auto size-3.5 text-muted-foreground" aria-hidden />
        </DropdownMenuItem>
        <DropdownMenuItem data-testid="organize-menu-paused" onSelect={() => go(organizeHref({ section: 'paused' }))}>
          {ORGANIZE_TODAY_COPY.paused}
          <PausedCount />
        </DropdownMenuItem>
        {organizeOn && (
          <DropdownMenuItem data-testid="organize-menu-types" onSelect={() => go(organizeHref({ section: 'types' }))}>
            Item types
            <ChevronRight className="ml-auto size-3.5 text-muted-foreground" aria-hidden />
          </DropdownMenuItem>
        )}
        <DropdownMenuItem data-testid="organize-menu-trash" onSelect={() => go(organizeHref({ section: 'trash' }))}>
          Trash
          <ChevronRight className="ml-auto size-3.5 text-muted-foreground" aria-hidden />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const empty = !isLoading && moving.length === 0 && rest.length === 0;
  const detail = kind !== 'all';
  const bar =
    !isLoading && present.length > 1 ? (
      <KindTabs
        label={ORGANIZE_TODAY_COPY.kindTrack}
        options={options}
        value={kind}
        onChange={setPicked}
        testIdPrefix="organize-kind-"
      />
    ) : undefined;

  return (
    <PhonePage testId="organize-page" icon={<OrganizeGlyph />} title={ORGANIZE_TODAY_COPY.title} more={more} bar={bar} tabs>
      {empty ? (
        <div data-testid="organize-empty" className="flex flex-col items-start gap-3 pt-2">
          <p className="text-sm text-muted-foreground">{ORGANIZE_TODAY_COPY.empty}</p>
          <button
            type="button"
            onClick={() => go(newPage)}
            className="m-frost-key flex h-9 items-center gap-1.5 px-3 text-sm font-medium text-foreground"
          >
            <Plus className="size-4" aria-hidden />
            {ORGANIZE_TODAY_COPY.newAction}
          </button>
        </div>
      ) : isLoading ? null : (
        <div className="flex flex-col" data-testid="organize-g2">
          {movingShown.length > 0 && (
            <EntryGroup testId="organize-moving" title={ORGANIZE_TODAY_COPY.moving} entries={movingShown} detail={detail} />
          )}
          {restShown.length > 0 && (
            <EntryGroup testId="organize-rest" title={ORGANIZE_TODAY_COPY.rest} entries={restShown} detail={detail} />
          )}
        </div>
      )}
    </PhonePage>
  );
}

function EntryGroup({
  title,
  entries,
  testId,
  detail,
}: {
  title: string;
  entries: OrganizeEntry[];
  testId: string;
  detail: boolean;
}) {
  return (
    <section data-testid={testId} aria-label={title} className="mb-5">
      <h2 className="mx-1 mb-1 text-xs text-muted-foreground">{title}</h2>
      <ul>
        {entries.map((e) => (
          <li key={`${e.kind}:${e.id}`}>
            <EntryRow entry={e} detail={detail} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One container: its glyph in its accent, its name, and its progress. With
 * `detail` (a kind's own tab, and the New page) also the second line, or where
 * there is no progress the one fact it rests on.
 */
export function EntryRow({
  entry,
  icon: Icon,
  onPress,
  detail = true,
}: {
  entry: Pick<OrganizeEntry, 'kind' | 'id' | 'name' | 'sub' | 'trail' | 'fact' | 'color' | 'glyph'>;
  /** A fixed glyph in place of the container's own (the New page's kinds). */
  icon?: LucideIcon;
  onPress?: () => void;
  detail?: boolean;
}) {
  const sub = detail ? entry.sub : undefined;
  const trail = entry.trail ?? (detail ? entry.fact : undefined);
  return (
    <button
      type="button"
      data-testid="organize-row"
      data-kind={entry.kind}
      onClick={onPress ?? (() => openContainer({ kind: entry.kind, id: entry.id }))}
      className={cn(
        'flex w-full items-center gap-3 rounded-[12px] px-1 text-left active:bg-[color-mix(in_oklab,var(--foreground)_6%,transparent)]',
        sub ? 'min-h-[52px]' : 'min-h-[44px]'
      )}
    >
      <span aria-hidden className="grid size-[18px] flex-none place-items-center" style={{ color: entry.color }}>
        {Icon ? (
          <Icon className="size-[18px]" strokeWidth={1.75} />
        ) : (
          <CategoryIcon glyph={entry.glyph} name={entry.name} className="size-[18px] text-current" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{entry.name}</span>
        {sub && <span className="truncate text-xs text-muted-foreground">{sub}</span>}
      </span>
      {trail && <span className="flex-none text-xs tabular-nums text-muted-foreground">{trail}</span>}
    </button>
  );
}
