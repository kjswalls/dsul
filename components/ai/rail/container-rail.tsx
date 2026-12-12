'use client';

import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { CalendarCheck, ExternalLink, Flag, LayoutGrid, MoreHorizontal, Pause, Play } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { RailHeader } from '@/components/ai/rail/rail-header';
import { ContainerSections, SHEET_BUTTON, useSheetHold } from '@/components/views/atlas/container-sections';
import { AtlasTileStrip } from '@/components/views/atlas/atlas-tile-strip';
import { atlasSheetSections, type AtlasCard } from '@/lib/atlas-model';
import { canPutOnToday, putNextOnToday } from '@/lib/atlas-verbs';
import { prefersReducedMotion } from '@/lib/zen-transition';
import { touchLine } from '@/components/views/atlas/atlas-card';
import { useAtlasCards } from '@/components/views/atlas/use-atlas-cards';
import { RoutineHabits } from '@/components/planner/routine-habits';
import { RoutineHead, RoutineKindChip } from '@/components/ai/rail/routine-head';
import { ProjectHead, ProjectKindChip } from '@/components/ai/rail/project-head';
import { ProjectTasks } from '@/components/planner/project-tasks';
import { GoalPath } from '@/components/planner/goal-path';
import { GoalHead, GoalKindChip } from '@/components/ai/rail/goal-head';
import { GOAL_STATES } from '@/components/planner/organize/container-fields';
import { goalEndedNote } from '@/lib/organize-copy';
import { useRailStore, railMode, type ContainerPanelRef } from '@/lib/rail-store';
import { askOpenOf, useSidebarStore } from '@/lib/sidebar-store';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { usePlannerStore } from '@/lib/planner-store';
import { usePlannerSettled } from '@/lib/planner-ready';
import { openEditFor } from '@/lib/ui-store';
import { useViewStore } from '@/lib/view-store';
import { useOpenConsole } from '@/lib/console-door';
import { useGoalsEnabled, useOrganizeEnabled } from '@/lib/extension-gates';
import { containerHref } from '@/lib/open-container';
import { ATLAS_COPY } from '@/lib/atlas-copy';
import { formatDay, isPausedOn } from '@/lib/active';
import { formatCueTime } from '@/lib/reminders/copy';
import { isPopperUp } from '@/lib/popper-up';
import type { Goal, Item, Routine, Task } from '@/lib/planner-types';

/** Organize's section for each kind (lib/console-door.ts opens it). */
const SECTION: Record<ContainerPanelRef['kind'], string> = {
  project: 'projects',
  routine: 'routines',
  season: 'seasons',
  goal: 'goals',
};

const close = () => useRailStore.getState().closeContainerPanel();

function openItemHere(item: Item): void {
  openEditFor(item as unknown as Task, item.type === 'habit' ? 'habit' : 'task');
}

/** A field that keeps its own Escape: anything typed into. */
function ownsEscape(el: HTMLElement): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    el.isContentEditable
  );
}

/**
 * A container in the right column (rail-store's 'container' mode, Kirby's pick
 * A, 2026-12-09): the item panel's header, the container's name and a line of
 * what it is, then its members. A routine shows RoutineHabits, the list its
 * page and Organize pane use; a project, goal or season shows the groups of
 * Atlas's focus sheet (ContainerSections), so a container reads the same
 * wherever it opens. Opened only through lib/open-container.ts.
 *
 * An item opened from it shows over it, mounted beneath as Ask and a mod's
 * panel are, and the item's Back names this container (DesktopShell's
 * railChrome). A routine edits in place, in the item panel's grammar
 * (routine-head.tsx, Kirby's pick C, 2026-12-11); the other kinds' own fields
 * stay on their page and in Organize, both a click away in the header.
 *
 * A container that is gone (deleted, or its extension switched off) closes
 * the panel once the planner has settled.
 */
export function ContainerRail({
  visible,
  leaving = false,
  overlays,
  panelRef,
}: {
  visible: boolean;
  leaving?: boolean;
  overlays: boolean;
  panelRef: ContainerPanelRef;
}) {
  const { card, routine, todayStr, milestoneIds, kindShown } = useContainerView(panelRef);
  const project = useProjectOf(card);
  const goal = useGoalOf(card);
  const setGoalState = usePlannerStore((s) => s.setGoalState);
  const returnItem = usePlannerStore((s) =>
    panelRef.returnTo ? s.items.find((i) => i.id === panelRef.returnTo?.itemId) : undefined
  );
  const settled = usePlannerSettled();
  const organizeOn = useOrganizeEnabled();
  const openConsole = useOpenConsole();
  const { canChat } = useAICapabilities();
  const askOpen = useSidebarStore(askOpenOf);
  const summoned = useRailStore((s) => s.summoned);
  const onAtlas = useViewStore((s) => s.scope === 'atlas');

  // Gone: deleted, or its kind's extension switched off.
  useEffect(() => {
    if (!settled || (card && kindShown)) return;
    const open = useRailStore.getState().containerPanel;
    if (open && open.kind === panelRef.kind && open.id === panelRef.id) close();
  }, [settled, card, kindShown, panelRef.kind, panelRef.id]);

  // Escape gives an overlay back, as a mod's panel does; a docked panel rests.
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (isPopperUp()) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && el !== document.body && (!el.closest('[data-rail]') || ownsEscape(el))) return;
      if (overlays) useRailStore.getState().parkOverlay(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, overlays]);

  // Back: to the item it was opened from, else to Ask showing beneath, else
  // (on Atlas) to the map. With none of those there is only ✕.
  const askBeneath = railMode({ itemOpen: false, askOpen, canChat, overlays, summoned }) === 'ask';
  const back = returnItem
    ? {
        label: returnItem.title,
        onBack: () => {
          close();
          openItemHere(returnItem);
        },
      }
    : askBeneath
      ? { label: 'Ask', onBack: close }
      : onAtlas
        ? { label: ATLAS_COPY.railBack, onBack: close }
        : undefined;

  const canOrganize = panelRef.kind === 'project' || organizeOn;
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const routinePaused = routine
    ? isPausedOn(routine, todayStr, userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
    : false;

  return (
    <aside
      data-container-rail=""
      tabIndex={-1}
      data-container-kind={panelRef.kind}
      aria-label={card ? `${card.kindLabel}: ${card.name}` : 'Container'}
      hidden={!visible && !leaving}
      inert={!visible}
      className="flex h-full w-[420px] flex-col overflow-hidden outline-none"
    >
      <RailHeader
        back={back}
        lead={
          card && routine ? (
            <RoutineKindChip routine={routine} color={card.color} />
          ) : card && project ? (
            <ProjectKindChip project={project} color={card.color} />
          ) : card && goal ? (
            <GoalKindChip goal={goal} color={card.color} />
          ) : card ? (
            <span
              data-testid="container-rail-kind"
              className="rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground"
            >
              {card.kindLabel}
            </span>
          ) : undefined
        }
        actions={
          <>
            <Link
              href={containerHref(panelRef.kind, panelRef.id)}
              data-testid="container-rail-page"
              aria-label={ATLAS_COPY.open}
              title={ATLAS_COPY.open}
              className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md transition-colors"
            >
              <ExternalLink className="size-3.5" aria-hidden />
            </Link>
            {canOrganize && (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    data-testid="container-rail-more"
                    aria-label="More"
                    title="More"
                    className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md transition-colors"
                  >
                    <MoreHorizontal className="size-4" aria-hidden />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {routine && (
                    <DropdownMenuItem
                      data-testid="container-rail-pause"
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
                        data-testid={`container-rail-goal-${o.value}`}
                        onSelect={() => setGoalState(goal.id, o.value)}
                      >
                        <Flag className="size-3.5" aria-hidden />
                        {GOAL_STATE_VERBS[o.value]}
                      </DropdownMenuItem>
                    ))}
                  <DropdownMenuItem
                    data-testid="container-rail-organize"
                    onSelect={() => openConsole({ section: SECTION[panelRef.kind], focusId: panelRef.id })}
                  >
                    <LayoutGrid className="size-3.5" aria-hidden />
                    {ATLAS_COPY.openInOrganize}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
        onClose={close}
        closeTestId="container-rail-close"
      />
      {card && (
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-5 pb-6 pt-2" data-testid="container-rail-body">
          <ContainerViewBody card={card} routine={routine} todayStr={todayStr} milestoneIds={milestoneIds} onOpenItem={openItemHere} />
        </div>
      )}
    </aside>
  );
}

/**
 * What a container panel shows, wherever it opens (the desktop's rail, the
 * phone's sheet): the card Atlas draws for it, its routine when it is one, and
 * whether its kind is switched on (routines and seasons need Organize, goals
 * Goals too). No card means gone, or not loaded yet.
 */
export function useContainerView(panelRef: Pick<ContainerPanelRef, 'kind' | 'id'>) {
  const { cards, todayStr, milestoneIds } = useAtlasCards();
  const card = useMemo(
    () => cards.find((c) => c.kind === panelRef.kind && c.id === panelRef.id),
    [cards, panelRef.kind, panelRef.id]
  );
  const routine = usePlannerStore((s) =>
    panelRef.kind === 'routine' ? s.routines.find((r) => r.id === panelRef.id) : undefined
  );
  const organizeOn = useOrganizeEnabled();
  const goalsOn = useGoalsEnabled();
  const kindShown = panelRef.kind === 'project' || (organizeOn && (panelRef.kind !== 'goal' || goalsOn));
  return { card, routine, todayStr, milestoneIds, kindShown };
}

/** A goal's status as the ⋯ menu's verbs, as a routine's Pause is there. */
const GOAL_STATE_VERBS: Record<Goal['state'], string> = {
  active: 'Make active again',
  achieved: 'Mark achieved',
  abandoned: 'Set aside',
};

/** The goal a card stands for, when it is one. */
function useGoalOf(card: AtlasCard | undefined) {
  return usePlannerStore((s) => (card?.kind === 'goal' ? s.goals.find((g) => g.id === card.id) : undefined));
}

/** The project a card stands for, when it is one. */
function useProjectOf(card: AtlasCard | undefined) {
  return usePlannerStore((s) =>
    card?.kind === 'project' ? s.projects.find((p) => p.id === card.id) : undefined
  );
}

/** The panel's body: the name, a line of what it is, then its members. */
export function ContainerViewBody({
  card,
  routine,
  todayStr,
  milestoneIds,
  onOpenItem,
}: {
  card: AtlasCard;
  routine: Routine | undefined;
  todayStr: string;
  milestoneIds: ReadonlySet<string>;
  onOpenItem: (item: Item) => void;
}) {
  const timeFormat = usePlannerStore((s) => s.timeFormat);
  const project = useProjectOf(card);
  const goal = useGoalOf(card);
  const touch = touchLine(card, timeFormat);
  const chips = [
    card.targetOn ? ATLAS_COPY.target(formatDay(card.targetOn)) : null,
    touch || (card.usualTime ? ATLAS_COPY.usually(formatCueTime(card.usualTime, timeFormat)) : null),
  ].filter((c): c is string => !!c);
  if (routine) {
    return (
      <>
        <RoutineHead routine={routine} />
        <div className="mt-2">
          <RoutineHabits routine={routine} testPrefix="container-rail" onOpenItem={onOpenItem} rail />
        </div>
      </>
    );
  }
  if (project) {
    return (
      <>
        <ProjectHead project={project} />
        <div className="mt-2">
          <ProjectTasks project={project} testPrefix="container-rail" onOpenItem={onOpenItem} />
        </div>
      </>
    );
  }
  if (goal) {
    return (
      <>
        <GoalHead goal={goal} />
        {goal.state !== 'active' && (
          <p data-testid="container-rail-goal-ended" className="text-muted-foreground bg-muted/50 rounded-md px-3 py-2 text-xs">
            {goalEndedNote(goal)}
          </p>
        )}
        <div className="mt-1">
          <GoalPath goal={goal} testPrefix="container-rail" onOpenItem={onOpenItem} />
        </div>
      </>
    );
  }
  return (
    <>
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="size-3 flex-none rounded-[4px]"
          style={
            card.resting
              ? { boxShadow: `inset 0 0 0 1.5px ${card.color}`, background: 'var(--card)' }
              : { background: card.color }
          }
        />
        <h2 data-testid="container-rail-title" className="font-content m-0 min-w-0 flex-1 truncate text-[22px] font-semibold tracking-[-0.01em]">
          {card.name}
        </h2>
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-testid="container-rail-props">
          {chips.map((c) => (
            <span key={c} className="rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground">
              {c}
            </span>
          ))}
        </div>
      )}
      <ContainerBody card={card} todayStr={todayStr} milestoneIds={milestoneIds} />
    </>
  );
}

/**
 * A project, season or goal's body: what Atlas's focus sheet showed, now that
 * the rail is where a container opens (Kirby, 2026-12-09). The week's tiles
 * (not for a goal), the Next up / Later / Milestones / Done groups, and "Put on
 * today" for the Next up row. The tick hold lives here, so that button acts on
 * the row shown while a ticked one is still on its way out.
 */
function ContainerBody({
  card,
  todayStr,
  milestoneIds,
}: {
  card: AtlasCard;
  todayStr: string;
  milestoneIds: ReadonlySet<string>;
}) {
  const held = useSheetHold();
  const next = useMemo(() => held.apply(atlasSheetSections(card), card).next, [card, held]);
  const offerToday = !!next && card.nextOffersToday && canPutOnToday(next, todayStr, milestoneIds);
  return (
    <>
      {card.kind !== 'goal' && <AtlasTileStrip card={card} reduced={prefersReducedMotion()} />}
      <ContainerSections card={card} todayStr={todayStr} milestoneIds={milestoneIds} hold={held} />
      {offerToday && next && (
        <div className="flex">
          <button
            type="button"
            data-testid="container-rail-today"
            onClick={(e) => {
              // The button hides itself once the step is on Today: hand focus
              // to the panel so it never drops to <body>.
              e.currentTarget.closest<HTMLElement>('[data-container-rail]')?.focus({ preventScroll: true });
              putNextOnToday(next.item.id, todayStr, milestoneIds);
            }}
            className={SHEET_BUTTON}
          >
            <CalendarCheck className="size-3.5" aria-hidden />
            {ATLAS_COPY.putOnToday}
          </button>
        </div>
      )}
    </>
  );
}
