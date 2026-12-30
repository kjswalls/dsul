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
import { IconTrack, type IconTrackOption } from '@/components/mobile/icon-track';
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
 * handoffs/organize-g2.md): a kind track, then what is moving today, then
 * everything else. Each row opens its container's page. The ⋯ key holds New,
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

  const options: IconTrackOption<TrackValue>[] = [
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
      <DropdownMenuContent align="end" className="min-w-[190px]">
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

  return (
    <PhonePage testId="organize-page" icon={<OrganizeGlyph />} title={ORGANIZE_TODAY_COPY.title} more={more} tabs>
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
          {present.length > 1 && (
            <IconTrack
              label={ORGANIZE_TODAY_COPY.kindTrack}
              options={options}
              value={kind}
              onChange={setPicked}
              testIdPrefix="organize-kind-"
            />
          )}
          {movingShown.length > 0 && (
            <EntryGroup testId="organize-moving" title={ORGANIZE_TODAY_COPY.moving} entries={movingShown} />
          )}
          {restShown.length > 0 && (
            <EntryGroup testId="organize-rest" title={ORGANIZE_TODAY_COPY.rest} entries={restShown} />
          )}
        </div>
      )}
    </PhonePage>
  );
}

function EntryGroup({ title, entries, testId }: { title: string; entries: OrganizeEntry[]; testId: string }) {
  return (
    <section data-testid={testId} aria-label={title}>
      <h2 className="mx-1 mt-5 mb-1.5 flex justify-between text-2xs font-medium text-muted-foreground">
        <span>{title}</span>
        <span className="tabular-nums">{entries.length}</span>
      </h2>
      <ul className="rounded-[16px] bg-[var(--paper-well)] px-3">
        {entries.map((e) => (
          <li key={`${e.kind}:${e.id}`} className="border-t-[0.5px] border-border first:border-t-0">
            <EntryRow entry={e} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One container: its tile (accent wash, glyph at full strength on it, the
 * container page's look), its name, the second line, the trail, a chevron.
 */
export function EntryRow({
  entry,
  icon,
  onPress,
}: {
  entry: Pick<OrganizeEntry, 'kind' | 'id' | 'name' | 'sub' | 'trail' | 'color' | 'glyph'>;
  /** A fixed glyph in place of the container's own (the New page's kinds). */
  icon?: LucideIcon;
  onPress?: () => void;
}) {
  return (
    <button
      type="button"
      data-testid="organize-row"
      data-kind={entry.kind}
      onClick={onPress ?? (() => openContainer({ kind: entry.kind, id: entry.id }))}
      className="flex min-h-[48px] w-full items-center gap-2.5 py-[7px] text-left"
    >
      <ContainerTile color={entry.color} glyph={entry.glyph} name={entry.name} icon={icon} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{entry.name}</span>
        {entry.sub && <span className="truncate text-xs text-muted-foreground">{entry.sub}</span>}
      </span>
      {entry.trail && <span className="flex-none text-xs tabular-nums text-muted-foreground">{entry.trail}</span>}
      <ChevronRight className="size-4 flex-none text-muted-foreground/60" aria-hidden />
    </button>
  );
}

/** A rounded square washed with the accent, the glyph over it at full strength (never faded through a parent). */
export function ContainerTile({
  color,
  glyph,
  name,
  icon: Icon,
  className,
}: {
  color: string;
  glyph?: string;
  name: string;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn('grid size-7 flex-none place-items-center rounded-[8px]', className)}
      style={{ background: `color-mix(in oklab, ${color} 18%, transparent)`, color }}
    >
      {Icon ? (
        <Icon className="size-[15px]" strokeWidth={1.9} />
      ) : (
        <CategoryIcon glyph={glyph} name={name} className="size-[15px] text-current" />
      )}
    </span>
  );
}
