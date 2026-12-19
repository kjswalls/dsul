'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useDetailId } from '@/lib/use-detail-id';
import Link from 'next/link';
import { ChevronLeft, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GoalIconChip, GoalTargetChip, GoalTitle, GoalWhy } from '@/components/ai/rail/goal-head';
import { GoalPath } from '@/components/planner/goal-path';
import { ContainerActivityOf } from '@/components/planner/organize/container-activity';
import { usePlannerStore } from '@/lib/planner-store';
import { usePlannerSettled } from '@/lib/planner-ready';
import { GOAL_STATES } from '@/components/planner/organize/container-fields';
import { ChoiceChip, ColorChip } from '@/components/primitives/organizer-chips';
import { useUIStore } from '@/lib/ui-store';
import { isGoalActive } from '@/lib/goals';
import { useGoalsEnabled } from '@/lib/extension-gates';
import { GOALS_OFF, goalEndedNote } from '@/lib/organize-copy';
import { accentColorForName } from '@/lib/accent-colors';
import { useIsMobile } from '@/hooks/use-mobile';
import { PhoneOrDesktopFrame } from '@/components/mobile/phone-page';
import { DetailPageLoading } from '@/components/primitives/detail-page-loading';
import { PhoneContainerPage } from '@/components/mobile/phone-container-page';

/**
 * The goal page — a goal's reading surface, and the one container detail that
 * is a destination rather than a settings screen.
 *
 * Follows /item/[id]'s model exactly: a client route, deep-linkable so Beacon
 * can answer with a URL, with the same client-side auth posture (the root
 * layout hydrates the store when a session exists and sends the page to /login
 * when none is stored; a stored one it cannot use leaves this page with no
 * goals, on the not-found state). Its fields — name, why, status, window,
 * colour — edit in place with the console pane's own controls (Kirby,
 * 2026-09-27); membership still lives in the Organize console.
 *
 * See memory/plans/long-term-goals.md, Phase 2.
 */

function Square({ color }: { color: string }) {
  return (
    <span
      className="inline-block size-[9px] shrink-0 rounded-[3px]"
      style={{ background: color }}
      aria-hidden
    />
  );
}

export default function GoalPage() {
  const id = useDetailId();
  const goals = usePlannerStore((s) => s.goals);
  const userId = usePlannerStore((s) => s.userId);
  const openDialog = useUIStore((s) => s.openDialog);
  const updateGoal = usePlannerStore((s) => s.updateGoal);
  const setGoalState = usePlannerStore((s) => s.setGoalState);
  const router = useRouter();

  const goalsOn = useGoalsEnabled();
  // The phone opens the goal in its own frame (mobile overhaul phase 4).
  const isMobile = useIsMobile();
  // Before hydration both frames are drawn and the width picks (PhoneOrDesktopFrame).
  const framed = (node: ReactNode) => <PhoneOrDesktopFrame>{node}</PhoneOrDesktopFrame>;

  // Only once SETTLED: during the look-only preview (reached by client
  // navigation from `/`) `goals` is cached, and every field here writes.
  const settled = usePlannerSettled();
  const goal = settled ? goals.find((g) => g.id === id) : undefined;

  /**
   * Goals switched off — INERT, and deliberately not the not-found state below.
   *
   * "Goal not found" would be a lie about the data (the goal is right there in
   * the store, untouched) and would teach the user that a link they saved is
   * dead. This says what is actually true and points at the one switch that
   * changes it, which is the whole "extension store" posture: off is a thing
   * you can see and undo, not a thing that vanished. Nothing here reads the
   * goal, so an inert page cannot leak one either.
   */
  if (!goalsOn) {
    return framed(
      <main
        className="mx-auto flex max-w-lg flex-col items-start gap-4 px-6 py-16"
        data-testid="goal-page-extension-off"
      >
        <h1 className="text-foreground text-lg font-semibold">{GOALS_OFF.title}</h1>
        <p className="text-muted-foreground text-sm">{GOALS_OFF.body}</p>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/extensions/goals">Open the setting</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/">Open dsul</Link>
          </Button>
        </div>
      </main>
    );
  }

  if (!goal && !settled) {
    return (
      <DetailPageLoading
        shape="container"
        userId={userId}
        line="This goal hasn't come through yet."
        signInHref={`/login?redirect=${encodeURIComponent(`/goal/${id ?? ''}`)}`}
      />
    );
  }

  if (!goal) {
    // Same reasoning as the item page: initializeStore stamps userId BEFORE the
    // fetches resolve, so "signed in" alone is not "loaded" — without the
    // settled check a valid deep link flashes not-found for the whole fetch.
    return framed(
      <main className="mx-auto flex max-w-lg flex-col items-start gap-4 px-6 py-16">
        <h1 className="text-foreground text-lg font-semibold">Goal not found</h1>
        <p className="text-muted-foreground text-sm">
          It may have been deleted, or the link is from another account.
        </p>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/">Open dsul</Link>
          </Button>
          {!userId && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/login?redirect=${encodeURIComponent(`/goal/${id ?? ''}`)}`}>
                Sign in
              </Link>
            </Button>
          )}
        </div>
      </main>
    );
  }

  if (isMobile) return <PhoneContainerPage kind="goal" id={goal.id} />;

  const accent = goal.color ?? accentColorForName(goal.name);

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-8 px-6 py-8 pt-[max(2rem,env(titlebar-area-height,0px))]">
      <nav className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Link
          href="/"
          className="hover:text-foreground inline-flex items-center gap-1 transition-colors"
        >
          <ChevronLeft className="size-3.5" />
          dsul
        </Link>
        <span>/</span>
        <span className="text-foreground inline-flex items-center gap-1.5 font-medium">
          <Square color={accent} />
          Goal
        </span>
      </nav>

      <header className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {/* The title is a field now; the heading stays for the outline. */}
            <h1 className="sr-only">{goal.name}</h1>
            <GoalTitle goal={goal} testId="goal-page-name-input" large />
            <GoalWhy goal={goal} testId="goal-page-why" />
            <div className="flex flex-wrap items-center gap-1.5" data-testid="goal-page-properties">
              {/* setGoalState directly — it stamps achievedAt and its own label. */}
              <ChoiceChip
                label="Status"
                value={goal.state}
                options={GOAL_STATES}
                testIdPrefix="goal-page-state"
                onChange={(state) => setGoalState(goal.id, state)}
              />
              <GoalTargetChip goal={goal} testIdPrefix="goal-page-window" />
              <ColorChip
                value={goal.color}
                testId="goal-page-color"
                onChange={(color) => updateGoal(goal.id, { color })}
              />
              <GoalIconChip goal={goal} testId="goal-page-icon" />
            </div>
          </div>
          {/* Editing lives in one place, and getting there means NAVIGATING
              there: OrganizeConsole is mounted once, in AppShell, which this
              route deliberately does not render — so arming the dialog alone
              set a field nothing here reads. Worse than a no-op, because
              ui-store is a module singleton: the armed dialog survived, and the
              breadcrumb home then sprang the console open unasked. Arm, then
              push, exactly as the settings page does. */}
          <Button
            variant="outline"
            size="sm"
            data-testid="goal-page-organize"
            onClick={() => {
              openDialog({ type: 'organize', section: 'goals', focusId: goal.id });
              router.push('/');
            }}
          >
            <Settings2 className="size-3.5" />
            Organize
          </Button>
        </div>

        {!isGoalActive(goal) && (
          <p
            className="text-muted-foreground bg-muted/50 rounded-md px-3 py-2 text-sm"
            data-testid="goal-page-state"
          >
            {goalEndedNote(goal)}
          </p>
        )}

      </header>

      {/* The path (Kirby's pick A, 2026-12-11): the same body as the rail's
          panel and Organize's pane. */}
      <div className="flex max-w-2xl flex-col gap-6" data-testid="goal-page-path">
        <GoalPath goal={goal} testPrefix="goal-page" />
        <ContainerActivityOf
          ids={[...goal.milestoneIds, ...goal.checkinIds, ...goal.memberIds]}
          testId="goal-page-activity"
        />
      </div>
    </main>
  );
}
