'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Flag, Maximize2, Trash2 } from 'lucide-react';
import { ContainerContextMenu } from '@/components/planner/container-context-menu';
import { ChoiceChip, ColorChip } from '@/components/primitives/organizer-chips';
import { usePlannerStore } from '@/lib/planner-store';
import { useUIStore } from '@/lib/ui-store';
import {
  goalProgress,
  isGoalActive,
  sortGoalsForDisplay,
  windDownMembers,
} from '@/lib/goals';
import {
  DELETE_CONFIRM_LABELS,
  deleteConsequence,
  deleteTitle,
  windDownSentence,
} from '@/lib/organize-copy';
import {
  byName,
  countLive,
  matching,
  useLiveItemIds,
} from '@/lib/collections';
import { Eyebrow, ObjectRow } from '../primitives';
import {
  DetailColumn,
  DetailHead,
  ListColumn,
  SectionWelcome,
  StatusStrip,
} from '../detail-parts';
import { ContainerActivity } from '../container-activity';
import { ContainerCreateForm } from '../container-create-form';
import { GOAL_STATES } from '../container-fields';
import { GoalIconChip, GoalTargetChip, GoalTitle, GoalWhy } from '@/components/ai/rail/goal-head';
import { GoalPath } from '@/components/planner/goal-path';
import type { Goal, Item } from '@/lib/planner-types';

/**
 * GOALS — the console's aspire section.
 *
 * The one container whose list row has something to SAY beyond its name: a
 * goal's whole point is that it is going somewhere, so the row carries the
 * milestone fraction and the detail carries the two readings side by side.
 *
 * See memory/plans/long-term-goals.md.
 */

/* ── the section ──────────────────────────────────────────────────────────── */

export function GoalsSection({
  selectedId,
  onSelect,
  creating,
  onNew,
  onCreated,
}: {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** The console's "opened straight into making one" signal — see its callers. */
  creating: boolean;
  onNew: () => void;
  onCreated: (id: string | null) => void;
}) {
  const goals = usePlannerStore((s) => s.goals);
  const items = usePlannerStore((s) => s.items);
  const deleteTask = usePlannerStore((s) => s.deleteTask);
  const deleteHabit = usePlannerStore((s) => s.deleteHabit);
  const updateGoal = usePlannerStore((s) => s.updateGoal);
  const removeGoal = usePlannerStore((s) => s.removeGoal);
  const setGoalState = usePlannerStore((s) => s.setGoalState);
  const goalsAvailable = usePlannerStore((s) => s.goalsAvailable);
  const userId = usePlannerStore((s) => s.userId);
  const isLoading = usePlannerStore((s) => s.isLoading);
  const confirm = useUIStore((s) => s.confirm);

  // Same three-part gate the other container sections use, and the third part
  // is the one that is easy to miss: creating before the fetch has landed lets
  // initializeStore's set() overwrite `goals` with what came back, erasing the
  // row the user just made while its INSERT usually succeeds — so they make it
  // again and own two. That is the trap the scope rail shipped once.
  const canCreate = goalsAvailable && !!userId && !isLoading;
  const showCreate = canCreate && (creating || goals.length === 0);

  const [query, setQuery] = useState('');
  const liveItemIds = useLiveItemIds();

  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  // Ended goals sink below the live ones rather than interleaving by
  // sort_order. Over the horizon a goal actually spans, a mixed list reads as
  // clutter by year two — and this list is the only place they are browsable.
  const ordered = useMemo(() => sortGoalsForDisplay(goals), [goals]);
  const shown = matching(ordered, query, byName);
  const selected = goals.find((g) => g.id === selectedId) ?? null;

  const firstEndedIndex = shown.findIndex((g) => !isGoalActive(g));

  // BOTH columns, always — the console's contract (organize-console.tsx: "Each
  // section owns both columns"). This used to early-return one or the other,
  // which on desktop unmounted the list, the filter and the create row the
  // moment a goal was clicked; BackRow is `md:hidden`, so above `md` there was
  // then no way back to the list at all without changing rail sections.
  return (
    <>
      <ListColumn
        eyebrow="GOALS"
        count={shown.length}
        hasSelection={!!selected || showCreate}
        filter={{
          value: query,
          onChange: setQuery,
          placeholder: 'Filter goals…',
          testId: 'goals-filter',
        }}
        onNew={{ onClick: onNew, label: 'New goal', testId: 'goal-new', disabled: !canCreate }}
      >
        {!goalsAvailable ? (
          <p className="text-muted-foreground px-[7px] pt-2 text-xs" data-testid="goals-unavailable">
            Goals aren&apos;t available on this account yet.
          </p>
        ) : goals.length === 0 ? (
          <p className="text-muted-foreground px-[7px] pt-2 text-xs">No goals yet.</p>
        ) : (
          shown.map((goal, i) => {
            const { achieved, total } = goalProgress(goal, itemsById);
            return (
              <div key={goal.id}>
                {i === firstEndedIndex && i > 0 && (
                  <div
                    className="my-1.5 flex items-center gap-2 px-1"
                    data-testid="goals-ended-divider"
                  >
                    <span className="bg-border h-px flex-1" />
                    <Eyebrow>ENDED</Eyebrow>
                    <span className="bg-border h-px flex-1" />
                  </div>
                )}
                <ObjectRow
                  testId="goal-row"
                  idAttr={{ 'data-goal-id': goal.id }}
                  wrap={(row) => (
                    <ContainerContextMenu kind="goal" id={goal.id} inConsole>
                      {row}
                    </ContainerContextMenu>
                  )}
                  icon={goal.icon}
                  color={goal.color}
                  name={goal.name}
                  selected={selectedId === goal.id}
                  // The pill carries the quiet progress fraction while a goal is
                  // running, and its state once it is not. The numeral column
                  // beside it means "how much is in here" in every other
                  // section, so it counts MEMBERS — a goal holding five habits
                  // and no milestones read "0" there when it counted only
                  // milestones.
                  pill={
                    goal.state === 'achieved'
                      ? 'Achieved'
                      : goal.state === 'abandoned'
                        ? 'Set aside'
                        : total > 0
                          ? `${achieved}/${total}`
                          : null
                  }
                  pillTestId="goal-state-pill"
                  count={countLive(
                    [...goal.memberIds, ...goal.milestoneIds, ...goal.checkinIds],
                    liveItemIds,
                  )}
                  onSelect={() => onSelect(goal.id)}
                />
              </div>
            );
          })
        )}
      </ListColumn>

      <DetailColumn hasSelection={!!selected || showCreate}>
        {showCreate ? (
          <ContainerCreateForm
            kind="goal"
            autoFocus={creating}
            onCreated={onCreated}
            onCancel={goals.length > 0 ? () => onCreated(null) : undefined}
          />
        ) : selected ? (
          <GoalDetail
            goal={selected}
            itemsById={itemsById}
            onBack={() => onSelect(null)}
            onChange={(updates) => updateGoal(selected.id, updates)}
            onState={(state) => setGoalState(selected.id, state)}
            onRetire={(item) =>
              confirm({
                title: `Delete ${item.title}?`,
                description:
                  'It stops repeating and moves to the trash for 30 days. Its history goes ' +
                  'with it. To keep the history and just pause it, open the item and put it ' +
                  'in a season instead.',
                confirmLabel: 'Delete',
                destructive: true,
                onConfirm: () =>
                  item.type === 'habit' ? deleteHabit(item.id) : deleteTask(item.id),
              })
            }
            onDelete={() =>
              confirm({
                title: deleteTitle('goal', selected.name),
                // The sentence that has to be here. "Delete Learn Chinese"
                // sounds like it takes a year of work with it, and it does not.
                description: deleteConsequence({ kind: 'goal' }, 'web'),
                confirmLabel: DELETE_CONFIRM_LABELS.goal,
                destructive: true,
                onConfirm: () => {
                  removeGoal(selected.id);
                  onSelect(null);
                },
              })
            }
          />
        ) : (
          <SectionWelcome section="goals">
            A goal is the reason a stretch of work exists, like learning a language or building
            something over years. It holds the habits and tasks that serve it, the checkpoints
            along the way, and a recurring check-in. It never hides anything.
          </SectionWelcome>
        )}
      </DetailColumn>
    </>
  );
}

/**
 * The goal, in the item edit pane's grammar (2026-09-25): a whisper and ⋯, a
 * serif title, one row of chips (status, window, colour), the why as serif
 * notes, then one section per role. Making a goal in the "new" dialog and
 * editing it here are the same body, so the two read as one object.
 */
function GoalDetail({
  goal,
  itemsById,
  onBack,
  onChange,
  onState,
  onRetire,
  onDelete,
}: {
  goal: Goal;
  itemsById: Map<string, Item>;
  onBack: () => void;
  onRetire: (item: Item) => void;
  onChange: (updates: Partial<Goal>) => void;
  onState: (state: Goal['state']) => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex flex-col gap-4" data-testid="goal-detail" data-goal-id={goal.id}>
      <DetailHead
        kind="Goal"
        color={goal.color}
        name={goal.name}
        testPrefix="goal"
        back={{ label: 'Goals', testId: 'goal-back', onBack }}
        actions={
          /* The console EDITS a goal; the page READS one. On a phone this is the
             only link to the page from inside the console, so it is a plain,
             always-visible link rather than a hover affordance. next/link, not a bare <a>: a hard document load would
             tear down the hydrated store and re-run every fetch. */
          <Link
            href={`/goal/${goal.id}`}
            data-testid="goal-open-page"
            /* Shuts the console on the way out. These links are the console's
               own EXITS, and they leave the route that mounts it — so without
               this the dialog slot stays armed at a console that no longer
               exists, and the breadcrumb back to dsul springs it open unasked.
               That is the same stale-slot ambush lib/console-door.ts exists to
               end, arriving from the other direction.

               `onNavigate`, NOT `onClick`: next/link runs an onClick handler
               first and unconditionally, before it has decided whether this
               click is a navigation at all — so ⌘-clicking to read the goal in
               a background tab would slam the console shut in this one,
               selection and all. onNavigate fires only once a real client-side
               navigation is going ahead. */
            onNavigate={() => useUIStore.getState().closeDialog()}
            className="text-muted-foreground hover:text-foreground inline-flex shrink-0 items-center gap-1 text-(length:--text-xs) transition-colors"
          >
            <Maximize2 className="size-3" aria-hidden />
            Open as page
          </Link>
        }
        menu={[
          /* The delete, one tap behind ⋯ — no filled red zone. A goal goes to
             the trash and its members stay put, so it is not the console's one
             irreversible delete (that is the item type's). */
          {
            label: 'Delete goal',
            icon: <Trash2 className="size-3.5" />,
            testId: 'delete-goal',
            destructive: true,
            onSelect: onDelete,
          },
        ]}
      />

      <GoalTitle goal={goal} testId="goal-name-input" />
      <GoalWhy goal={goal} testId="goal-why" />

      {goal.state !== 'active' && (
        <EndedNotice goal={goal} itemsById={itemsById} onDelete={onRetire} />
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <ChoiceChip
          label="Status"
          value={goal.state}
          options={GOAL_STATES}
          testIdPrefix="goal-state"
          onChange={onState}
        />
        {/* One range, fenced so start ≤ target, read as a deadline. */}
        <GoalTargetChip goal={goal} testIdPrefix="goal-window" />
        <ColorChip
          value={goal.color}
          testId="goal-color"
          onChange={(color) => onChange({ color })}
        />
        <GoalIconChip goal={goal} testId="goal-icon" />
      </div>

      {/* The path (Kirby's pick A, 2026-12-11): the same body as the rail's
          panel and the goal's page. */}
      <div className="mt-1.5 flex flex-col gap-5">
        <GoalPath goal={goal} testPrefix="goal" />
        <ContainerActivity
          members={[...goal.milestoneIds, ...goal.checkinIds, ...goal.memberIds]
            .map((id) => itemsById.get(id))
            .filter((m): m is Item => !!m)}
          testId="goal-activity"
        />
      </div>
    </div>
  );
}

/**
 * The wind-down (decision 5).
 *
 * An ended goal stops appearing in chips and lists, but its RECURRING members
 * do not stop: the weekly check-in it created keeps arriving in every Sunday
 * EOD with the reason stripped away, and nothing else in the app will ever
 * mention the goal again. Naming them here — at the moment the state was
 * changed — is the only point where the connection is still obvious.
 *
 * It names them and offers the two verbs that actually end a recurrence, and it
 * performs NEITHER on the goal's behalf: the goal writes nothing to its members
 * ever, so Delete is the ordinary store action and "Open" is the ordinary item
 * surface, where the Season chip is how you park something without losing it.
 * A goal that quietly deleted a year of habits because you marked it achieved
 * would be the single worst thing this feature could do.
 *
 * It sits where the item pane puts its paused note, above the chips.
 */
function EndedNotice({
  goal,
  itemsById,
  onDelete,
}: {
  goal: Goal;
  itemsById: Map<string, Item>;
  onDelete: (item: Item) => void;
}) {
  const recurring = windDownMembers(goal, itemsById);
  const sentence = windDownSentence(goal, recurring.length);
  if (!sentence) return null;

  return (
    <StatusStrip testId="goal-wind-down" icon={<Flag className="size-3.5" aria-hidden />}>
      <p className="max-w-[58ch]">{sentence}</p>
      <div className="mt-2 flex flex-col gap-1">
        {recurring.map((item) => (
          <div
            key={item.id}
            className="text-foreground flex items-center gap-2 text-[13px]"
            data-testid="goal-wind-down-row"
          >
            <span className="min-w-0 flex-1 truncate">{item.title}</span>
            {/* LABELLED. Decision 5's third affordance — park it in a season
                rather than end it — used to be prose inside the DELETE confirm,
                which meant discovering the non-destructive option required
                opening a dialog whose button says Delete. */}
            <Link
              href={`/item/${item.id}`}
              data-testid="goal-wind-down-open"
              /* Shuts the console behind you — see `goal-open-page` above,
                 including why this is onNavigate and not onClick. */
              onNavigate={() => useUIStore.getState().closeDialog()}
              className="text-muted-foreground hover:text-foreground shrink-0 text-(length:--text-xs) transition-colors"
            >
              Open
            </Link>
            <button
              type="button"
              onClick={() => onDelete(item)}
              data-testid="goal-wind-down-delete"
              className="text-muted-foreground hover:text-destructive shrink-0 text-(length:--text-xs) transition-colors"
            >
              Delete
            </button>
          </div>
        ))}
      </div>
    </StatusStrip>
  );
}
