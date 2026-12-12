'use client';

import { useMemo } from 'react';
import { PropertyChip } from '@/components/primitives/property-chip';
import { ColorSwatchGrid } from '@/components/primitives/color-swatch-picker';
import { IconPicker } from '@/components/primitives/icon-picker';
import { DateRangeChip } from '@/components/primitives/organizer-chips';
import { BufferedTextarea } from '@/components/planner/organize/detail-parts';
import { ContainerNameField, FillBox } from '@/components/ai/rail/routine-head';
import { usePlannerStore } from '@/lib/planner-store';
import { goalProgress } from '@/lib/goals';
import type { Goal } from '@/lib/planner-types';

/**
 * A goal's kind chip in the rail's top row, the routine's and project's twin:
 * the identity square and the noun, filled, its menu the colour.
 */
export function GoalKindChip({ goal, color }: { goal: Goal; color: string }) {
  const updateGoal = usePlannerStore((s) => s.updateGoal);
  return (
    <PropertyChip
      label="Goal"
      value="Goal"
      swatch={color}
      swatchShape="square"
      ariaLabel="Goal colour"
      alwaysChevron
      testId="container-rail-kind"
      className="font-medium"
      contentClassName="w-auto p-2"
    >
      {(close) => (
        <ColorSwatchGrid
          value={goal.color}
          onPick={(next) => {
            updateGoal(goal.id, { color: next });
            close();
          }}
        />
      )}
    </PropertyChip>
  );
}

/** Milestones reached of milestones set, the fill box's and the path's count. */
export function useGoalProgress(goal: Goal) {
  const items = usePlannerStore((s) => s.items);
  return useMemo(() => goalProgress(goal, new Map(items.map((i) => [i.id, i]))), [goal, items]);
}

/**
 * The goal's title line, the item panel's (Kirby's pick A, 2026-12-11): a box
 * that fills as milestones are reached, then the name as the serif title
 * field. Shared by the rail's panel, Organize's pane and the goal's page.
 */
export function GoalTitle({ goal, testId, large = false }: { goal: Goal; testId: string; large?: boolean }) {
  const updateGoal = usePlannerStore((s) => s.updateGoal);
  const { achieved, total } = useGoalProgress(goal);
  return (
    <div className="flex items-center gap-2.5">
      <FillBox
        through={achieved}
        of={total}
        label={total > 0 ? `${achieved} of ${total} ${total === 1 ? 'milestone' : 'milestones'} reached` : 'No milestones yet'}
      />
      <ContainerNameField
        id={goal.id}
        name={goal.name}
        ariaLabel="Goal name"
        testId={testId}
        large={large}
        onRename={(name) => updateGoal(goal.id, { name })}
      />
    </div>
  );
}

/**
 * The why, as the notes under the title. A first-class field, not a note: it
 * is the line a goal survives on, and the one the AI is handed. Emptying it
 * removes it.
 */
export function GoalWhy({ goal, testId }: { goal: Goal; testId: string }) {
  const updateGoal = usePlannerStore((s) => s.updateGoal);
  return (
    <BufferedTextarea
      value={goal.why ?? ''}
      onCommit={(next) => updateGoal(goal.id, { why: next.trim() || undefined })}
      placeholder="Why this matters…"
      ariaLabel="Why this goal matters"
      testId={testId}
      className="text-foreground/80"
    />
  );
}

/** The goal's window as a deadline chip, "By Mar 1 · 80 days"; the start is set inside. */
export function GoalTargetChip({ goal, testIdPrefix }: { goal: Goal; testIdPrefix: string }) {
  const updateGoal = usePlannerStore((s) => s.updateGoal);
  return (
    <DateRangeChip
      start={goal.startsOn}
      end={goal.targetOn}
      startLabel="Started"
      endLabel="Target"
      emptyLabel="Target"
      byTarget
      testIdPrefix={testIdPrefix}
      onChange={(startsOn, targetOn) => updateGoal(goal.id, { startsOn, targetOn })}
    />
  );
}

/** The goal's glyph as a chip-sized key. */
export function GoalIconChip({ goal, testId }: { goal: Goal; testId: string }) {
  const updateGoal = usePlannerStore((s) => s.updateGoal);
  return (
    <span data-testid={testId} className="contents">
      <IconPicker
        value={goal.icon}
        name={goal.name}
        variant="ghost"
        label="Icon"
        onSelect={(icon) => updateGoal(goal.id, { icon })}
        className="bg-secondary hover-wash size-7 rounded-sm [&_svg]:size-3.5"
      />
    </span>
  );
}

/**
 * The top of a goal's panel in the item panel's grammar, the routine's and
 * project's twin: title with its fill box, the why, then the target and icon
 * as chips. Status lives in the panel's ⋯, as a routine's Pause does.
 */
export function GoalHead({ goal }: { goal: Goal }) {
  return (
    <>
      <GoalTitle goal={goal} testId="container-rail-title" />
      <GoalWhy goal={goal} testId="container-rail-notes" />
      <div className="flex flex-wrap items-center gap-1.5" data-testid="container-rail-props">
        <GoalTargetChip goal={goal} testIdPrefix="container-rail-target" />
        <GoalIconChip goal={goal} testId="container-rail-goal-icon" />
      </div>
    </>
  );
}
