'use client';

import { CalendarRange, Flag, LayoutGrid, MoreHorizontal, Pause, Play } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { PHONE_MORE_KEY, PhonePage } from '@/components/mobile/phone-page';
import { RoutineWeeksStrip } from '@/components/mobile/routine-weeks-strip';
import {
  ContainerViewBody,
  GOAL_STATE_VERBS,
  SEASON_STATES_ORDER,
  openItemHere,
  useContainerView,
} from '@/components/ai/rail/container-rail';
import { RoutineKindChip } from '@/components/ai/rail/routine-head';
import { ProjectKindChip } from '@/components/ai/rail/project-head';
import { GoalKindChip } from '@/components/ai/rail/goal-head';
import { SEASON_STATE_VERBS, SeasonKindChip } from '@/components/ai/rail/season-head';
import { GOAL_STATES } from '@/components/planner/organize/container-fields';
import { usePlannerStore } from '@/lib/planner-store';
import { useOpenConsole } from '@/lib/console-door';
import { useOrganizeEnabled } from '@/lib/extension-gates';
import { isPausedOn } from '@/lib/active';
import { ATLAS_COPY } from '@/lib/atlas-copy';
import type { ContainerKind } from '@/lib/open-container';
import { CONTAINER_KINDS } from '@/lib/container-registry';
import { CategoryIcon, makeIconToken } from '@/lib/category-icons';

/** Organize's section for each kind (lib/console-door.ts opens it). */
const SECTION: Record<ContainerKind, string> = {
  project: 'projects',
  routine: 'routines',
  season: 'seasons',
  goal: 'goals',
};

/** Each kind's icon on the top line: the one its own "new" picker starts on. */
const KIND_GLYPH: Record<ContainerKind, string> = {
  project: makeIconToken('Briefcase'),
  routine: makeIconToken('Repeat'),
  season: makeIconToken('CalendarRange'),
  goal: makeIconToken('Target'),
};

/**
 * A routine, project, goal or season as a page on the phone (mobile overhaul
 * phase 4, mock #d-r18 "P1 Full page"): the desktop rail panel's own parts in
 * the phone frame, so a container reads the same wherever it opens. The kind
 * chip leads (tap for colour), then ContainerViewBody: the head (title with
 * its fill box, notes, chips) and the members (RoutineHabits' week table,
 * ProjectTasks, GoalPath, SeasonPath), each row opening its item as the next
 * page. A routine adds the phone's own "Last 4 weeks" strip under its habits
 * (RoutineWeeksStrip, mock #d-r18 P1); the desktop panel has none. The ⋯ key carries what the rail's ⋯ does: pause or resume a routine, a
 * goal's or season's state, and Open in Organize.
 *
 * Its caller has already waited for the planner and found the container, and
 * shows the extension-off and not-found states itself.
 */
export function PhoneContainerPage({ kind, id }: { kind: ContainerKind; id: string }) {
  const { card, routine, todayStr, milestoneIds } = useContainerView({ kind, id });
  const project = usePlannerStore((s) => (kind === 'project' ? s.projects.find((p) => p.id === id) : undefined));
  const goal = usePlannerStore((s) => (kind === 'goal' ? s.goals.find((g) => g.id === id) : undefined));
  const season = usePlannerStore((s) => (kind === 'season' ? s.seasons.find((p) => p.id === id) : undefined));
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const organizeOn = useOrganizeEnabled();
  const openConsole = useOpenConsole();

  const routinePaused = routine
    ? isPausedOn(routine, todayStr, userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
    : false;
  const canOrganize = kind === 'project' || organizeOn;

  const chip =
    card && routine ? (
      <RoutineKindChip routine={routine} color={card.color} />
    ) : card && project ? (
      <ProjectKindChip project={project} color={card.color} />
    ) : card && goal ? (
      <GoalKindChip goal={goal} color={card.color} />
    ) : card && season ? (
      <SeasonKindChip season={season} color={card.color} />
    ) : null;

  const more = canOrganize ? (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" data-testid="phone-page-more" aria-label="More" className={PHONE_MORE_KEY}>
          <MoreHorizontal className="size-[19px]" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="m-menu">
        {routine && (
          <DropdownMenuItem
            data-testid="phone-page-pause"
            onSelect={() => usePlannerStore.getState().setRoutinePaused(routine.id, !routinePaused)}
          >
            {routinePaused ? <Play className="size-3.5" aria-hidden /> : <Pause className="size-3.5" aria-hidden />}
            {routinePaused ? 'Resume routine' : 'Pause routine'}
          </DropdownMenuItem>
        )}
        {goal &&
          GOAL_STATES.filter((o) => o.value !== goal.state).map((o) => (
            <DropdownMenuItem
              key={o.value}
              data-testid={`phone-page-goal-${o.value}`}
              onSelect={() => usePlannerStore.getState().setGoalState(goal.id, o.value)}
            >
              <Flag className="size-3.5" aria-hidden />
              {GOAL_STATE_VERBS[o.value]}
            </DropdownMenuItem>
          ))}
        {season &&
          SEASON_STATES_ORDER.filter((st) => st !== season.state).map((st) => (
            <DropdownMenuItem
              key={st}
              data-testid={`phone-page-season-${st}`}
              onSelect={() => usePlannerStore.getState().setSeasonState(season.id, st)}
            >
              <CalendarRange className="size-3.5" aria-hidden />
              {SEASON_STATE_VERBS[st]}
            </DropdownMenuItem>
          ))}
        <DropdownMenuItem
          data-testid="phone-page-organize"
          // The phone's Organize on this kind (G2's track), not a focus: on the
          // phone a focus opens this very page (phone-organize-page.tsx).
          onSelect={() => openConsole({ section: SECTION[kind] })}
        >
          <LayoutGrid className="size-3.5" aria-hidden />
          {ATLAS_COPY.openInOrganize}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : undefined;

  return (
    <PhonePage
      testId={`phone-${kind}-page`}
      more={more}
      kind={CONTAINER_KINDS[kind].label}
      icon={<CategoryIcon glyph={KIND_GLYPH[kind]} name={kind} className="text-foreground" />}
      title={card?.name}
    >
      <div className="flex flex-col gap-3.5" data-testid="phone-container-body">
        {chip && <div className="flex">{chip}</div>}
        {card && (
          <ContainerViewBody
            card={card}
            routine={routine}
            todayStr={todayStr}
            milestoneIds={milestoneIds}
            onOpenItem={openItemHere}
            routineFoot={routine ? <RoutineWeeksStrip routine={routine} /> : undefined}
          />
        )}
      </div>
    </PhonePage>
  );
}
