'use client';

import { useShallow } from 'zustand/react/shallow';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDays, format, isAfter, startOfDay, startOfWeek, subWeeks } from 'date-fns';
import { ChevronLeft, ChevronRight, Split, X } from 'lucide-react';
import { AskMark } from '@/components/ai/ask-mark';
import { RelayRow } from '@/components/ai/ai-work-badge';
import { Input } from '@/components/ui/input';
import { usePlannerStore } from '@/lib/planner-store';
import { answerAgentQuestion } from '@/lib/agent-question';
import { useAgentQuestion } from '@/hooks/use-agent-question';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { assigneeLabel } from '@/lib/chat-utils';
import { AgentChip } from '@/components/primitives/pills';
import { PackInPanel } from '@/components/sidebar/prep-pack';
import { AgentExchangeFor } from '@/components/ai/agent-exchange';
import { useProposalStore } from '@/lib/proposal-store';
import { BREAK_DOWN_LABEL, canBreakDown, canOfferBreakDown } from '@/lib/item-asks';
import { ChipLabel, quietChip } from '@/components/ai/quiet-chip';
import { openSetup } from '@/lib/open-chat';
import { NUDGE_BREAK_IT_DOWN_OFFER } from '@/lib/nudges/registry';
import { useOneTimeNudge } from '@/hooks/use-one-time-nudge';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSinkHold } from '@/hooks/use-sink-hold';
import { DraftedSteps, useStepDraftsShowing } from '@/components/planner/drafted-steps';
import { ItemConversation } from '@/components/ai/item-conversation';
import { ItemFilesSection } from '@/components/planner/item-files';
import { ItemTimeline } from '@/components/planner/item-timeline';
import { HistoryWell } from '@/components/planner/item-history';
import { useExtensionsStore } from '@/lib/extensions-store';
import { EXT_HABIT_HEATMAP, EXT_X_EFFECT, resolveEnabled } from '@/lib/extension-registry';
import { XEffectSection } from '@/components/planner/x-effect-card';
import { getItemTypeConfig, itemTypeName, subtaskTicksPerDay } from '@/lib/item-registry';
import { agentStatusView, showsAgentChip } from '@/lib/agent-status';
import { isAppAssignee } from '@/lib/handoff-wake';
import { BandLabel } from '@/components/planner/item-bands';
import { isBulkPaste, splitBulkLinesWithMeta } from '@/lib/bulk-add';
import { EDIT_COPY } from '@/lib/item-edit';
import { toast } from 'sonner';
import type { Item, TaskItem } from '@/lib/planner-types';
import { cn } from '@/lib/utils';
import { isRecurring, toDateStr } from '@/lib/recurrence';
import { occurrenceOn } from '@/lib/verb-gates';
import { suppressionReason } from '@/lib/active';
import { useAwayStore } from '@/lib/away-store';
import { animateItemCheck } from '@/components/primitives/item-check';
import { QUICK_ADD_INPUT, QuickAddBox, QuickAddEnter, QuickAddRow } from '@/components/primitives/quick-add-row';
import { hoveredItem, setHoveredItemRef } from '@/lib/hovered-item';
import { SubtaskRow, type SubtaskDragHandlers, type SubtaskMove } from '@/components/planner/subtask-row';
import { isSubtaskDone, moveToSlot, slotAt, sortSubtasks, STEP_COPY, stepTo, SUBTASK_COPY } from '@/lib/subtasks';
import { InlinePrompt } from '@/components/primitives/inline-prompt';

/**
 * The item detail sections — what the dialog never had room for. One component
 * serves both sizes of the surface: stacked inside the edit panel, and
 * re-parented into columns on /item/[id] (memory/plans/item-surface-growth.md).
 *
 * Which sections render is registry capability config (`subtasks`,
 * `agentAssignable`), the same way chips are — a custom type opts in with
 * zero work here.
 */

/**
 * The sections' heading is the BAND label — one component, so a section heading
 * and a band label are one typographic voice rather than two that happen to look
 * alike. See components/planner/item-bands.tsx.
 *
 * It was originally shared with the chips above, which were bands too. They are
 * not any more — every editing surface renders them as one label-less field — so
 * on the dialog these headings are now the only labels in the stack, which is
 * the point: the properties are chips you read by their values, the sections are
 * areas you read by their names. The bands themselves live on at /item/[id],
 * where this heading still sits directly beneath them.
 */
const SectionLabel = BandLabel;

// ── Subtasks ─────────────────────────────────────────────────────────────────

/** How far back a habit's Steps go: a month of history. */
const STEP_DAYS_BACK = 30;

function SubtasksSection({
  item,
  offerSetup,
  asksElsewhere,
}: {
  item: Item;
  offerSetup: boolean;
  /** "Break it down" is a chip above the item's box instead (components/planner/item-box-asks.tsx). */
  asksElsewhere: boolean;
}) {
  const {
    items,
    addTask,
    addTasksBulk,
    deleteTask,
    toggleTaskStatus,
    toggleHabitStatus,
    updateTask,
    reorderItems,
    userTimezone,
    routines,
    seasons,
  } = usePlannerStore(useShallow((s) => ({ items: s.items, addTask: s.addTask, addTasksBulk: s.addTasksBulk, deleteTask: s.deleteTask, toggleTaskStatus: s.toggleTaskStatus, toggleHabitStatus: s.toggleHabitStatus, updateTask: s.updateTask, reorderItems: s.reorderItems, userTimezone: s.userTimezone, routines: s.routines, seasons: s.seasons })));
  const away = useAwayStore((s) => s.periods);
  const [title, setTitle] = useState('');
  const addInputRef = useRef<HTMLInputElement>(null);
  // The finished ones fold under "N done" (the panel tidy, round 3), held per
  // item so the next item opens folded.
  const [doneOpenFor, setDoneOpenFor] = useState<string | null>(null);
  const doneOpen = doneOpenFor === item.id;

  const { canPropose, askInvite } = useAICapabilities();
  const offerNudge = useOneTimeNudge(NUDGE_BREAK_IT_DOWN_OFFER);
  const isMobile = useIsMobile();
  const requestProposal = useProposalStore((s) => s.request);
  // Scoped to THIS item, not global. The spinner renders on the surface that
  // asked, so a breakdown loading for another item must not grey out this
  // one's button with no spinner in sight. Superseding another surface's
  // request is safe: the store drops the reply of any request no longer current.
  const proposalBusy = useProposalStore(
    (s) => s.status === 'loading' && s.lastRequest?.surface === `item:${item.id}`
  );

  // A breakdown asked from outside the section (the right-click menu's "Ask
  // AI") answers here, in a rail body that may be scrolled anywhere: the panel
  // keeps its scroll across items, and "Continue conversation" scrolls it down
  // to the conversation. So when this item's card starts loading out of view,
  // the rail body, and only it (never scrollIntoView, which would move <main>
  // too), brings the section to its top. Asked from the button, it is in view
  // already and nothing moves.
  const sectionRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const section = sectionRef.current;
    const body = section?.closest<HTMLElement>('[data-rail-body]');
    if (!proposalBusy || !section || !body) return;
    const top = section.getBoundingClientRect().top - body.getBoundingClientRect().top;
    if (top < 0 || top > body.clientHeight - 48) body.scrollTop += top;
  }, [proposalBusy]);

  // A habit's children are STEPS (lib/item-registry.ts `subtasksPerDay`):
  // every day starts with them open, so the list shows ONE day, today unless
  // the arrows in the heading went back. Held per item, so the next item
  // opens on today.
  const liveParent = items.find((i) => i.id === item.id);
  const perDay = subtaskTicksPerDay(liveParent ?? item);
  const timezone = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  // Steps reset on each day the habit FALLS ON, not every day: a Mon/Wed/Fri
  // habit's are fresh on Mon, Wed and Fri. So the arrows step between those
  // days, and a habit opened on a day it skips shows its last one.
  const todayStr = toDateStr(new Date(), timezone);
  const fallsOn = (n: number) =>
    !liveParent || occurrenceOn(liveParent, toDateStr(addDays(new Date(), -n), timezone), todayStr, timezone) !== 'absent';
  /** The next day back (dir 1) or forward (dir -1) from `n` that the habit falls on, or null. */
  const nextDay = (n: number, dir: 1 | -1): number | null => {
    for (let m = n + dir; m >= 0 && m <= STEP_DAYS_BACK; m += dir) if (fallsOn(m)) return m;
    return null;
  };
  const [back, setBack] = useState<{ for: string; days: number } | null>(null);
  const daysBack =
    back?.for === item.id ? back.days : !perDay || fallsOn(0) ? 0 : (nextDay(0, 1) ?? 0);
  const day = addDays(new Date(), -daysBack);
  const dayStr = toDateStr(day, timezone);

  // Live children — the edit dialog holds a SNAPSHOT of the parent, but the
  // subtask list must reflect toggles immediately.
  // In the user's order (`items.order`, lib/subtasks.ts), which a drag writes.
  // A step is drawn with its done-ness on the day shown read into `status`, so
  // the rows, the sink and the counts below ask one field either way. Only
  // the drawing: every write goes through the store by id.
  const children = sortSubtasks(
    items.filter((i): i is TaskItem => i.type !== 'habit' && i.parentItemId === item.id)
  ).map((c): TaskItem =>
    perDay ? { ...c, status: isSubtaskDone(c, true, dayStr) ? 'completed' : 'pending' } : c
  );

  // A panel that closes under the pointer gets no mouseleave: drop the ref so
  // E, F2 or Backspace never reach a subtask that is no longer on screen.
  useEffect(
    () => () => {
      const id = hoveredItem.id;
      const ours = usePlannerStore
        .getState()
        .items.some((i) => i.id === id && i.type !== 'habit' && i.parentItemId === item.id);
      if (ours) setHoveredItemRef(null, null);
    },
    [item.id]
  );

  const addSubtask = () => {
    const trimmed = title.trim();
    // (A step is added open on every day, the one shown included.)
    if (!trimmed) return;
    addTask({ title: trimmed, parentItemId: item.id });
    setTitle('');
  };

  // A row ticked here keeps its place for a moment, then slides into the done
  // list, the planner lists' sink (hooks/use-sink-hold.ts). The count and the
  // box are live; only where the row sits waits.
  const listRef = useRef<HTMLDivElement | null>(null);
  const setListEl = useCallback((el: HTMLDivElement | null) => {
    listRef.current = el;
  }, []);
  const { completedAs, rootRef: sinkRootRef } = useSinkHold(setListEl);
  const sunk = (c: TaskItem) => completedAs({ itemType: 'task', item: c }, perDay ? dayStr : null);
  const doneRows = children.filter(sunk);
  const openRows = children.filter((c) => !sunk(c));
  const liveOpen = children.filter((c) => c.status !== 'completed');
  const done = children.length - liveOpen.length;

  // Rows ticked here. The fold opens as one lands in the done list, so the
  // row you ticked is seen arriving rather than vanishing into a closed fold.
  // Folding it away clears them, and it stays folded until the next tick.
  const [sinking, setSinking] = useState<ReadonlySet<string>>(() => new Set());
  const showDone = doneOpen || doneRows.some((c) => sinking.has(c.id));

  /**
   * "This is too big" is the moment the assistant is most useful and the moment
   * the user is least able to phrase a request — so it is a button, not a
   * prompt. The card answers HERE rather than in the sidebar: this section
   * often renders inside a dialog, and a suggestion delivered behind it would
   * be invisible.
   *
   * Who may is asked of lib/item-asks.ts, which the right-click menu's "Ask AI"
   * asks too, so the two never disagree (it excludes subtasks: one level is
   * all this panel renders).
   */
  const breakable = canBreakDown(item, canPropose);
  // Drafts on screen (or coming) are the answer already: Redo lives in their note.
  const drafts = useStepDraftsShowing(item.id, item.title);
  const [draftHead, setDraftHead] = useState<HTMLSpanElement | null>(null);

  /**
   * The same moment before any AI is set up: while the gate invites, the
   * button is offered unlit and opens setup (the column, or the phone's setup
   * page) instead of asking. Nothing in it is lime, since nothing answers yet.
   * Its ✕ is a one-time nudge, so closing it once hides it on every item and
   * device; `active` stays false until this account's dismissals have loaded,
   * so it never flashes for someone who already closed it. Only where the
   * column or the Ask tab can open (the item panel), never on /item/[id].
   */
  const offered =
    offerSetup && !breakable && offerNudge.active && canOfferBreakDown(item, askInvite);

  // ── Moving a row: the grip, Alt+↑/↓ and the menu all end in one write ──
  const openIds = openRows.map((c) => c.id);
  const commitOrder = (sequence: string[] | null, label: string) => {
    if (sequence) reorderItems(sequence, label);
  };
  const moveRow = (id: string, where: SubtaskMove) =>
    commitOrder(stepTo(openIds, id, where), where === 'up' || where === 'top' ? 'Move up' : 'Move down');

  // Where every open row was when the drag began. Nothing moves while the row
  // is held (it stays in place, faded, and the lime line shows where it will
  // land), so one measurement serves the whole drag.
  const measured = useRef<{
    ids: string[];
    middles: number[];
    edges: number[];
    top: number;
    /** The gap the held row would land in now (null: back where it was). */
    slot: number | null;
  } | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    slot: number | null;
    /** The insertion line's y in the list, while the row would land somewhere new. */
    lineY: number | null;
  } | null>(null);

  const measure = () => {
    const list = listRef.current;
    if (!list) return null;
    const els = Array.from(list.querySelectorAll<HTMLElement>('[data-subtask-open]'));
    const rects = els.map((el) => el.getBoundingClientRect());
    return {
      ids: els.map((el) => el.dataset.subtaskId ?? ''),
      middles: rects.map((r) => r.top + r.height / 2),
      // The y of every gap: above each row, then below the last.
      edges: [...rects.map((r) => r.top), rects.length ? rects[rects.length - 1].bottom : 0],
      top: list.getBoundingClientRect().top,
      slot: null,
    };
  };

  // Escape puts a held row back where it was.
  useEffect(() => {
    if (!drag) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      measured.current = null;
      setDrag(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drag]);

  const dragHandlersFor = (id: string): SubtaskDragHandlers => ({
    onPointerDown: (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      measured.current = measure();
      setDrag({ id, slot: null, lineY: null });
    },
    onPointerMove: (e) => {
      const m = measured.current;
      if (!m) return;
      const at = slotAt(m.middles, e.clientY);
      const slot = moveToSlot(m.ids, id, at) ? at : null;
      m.slot = slot;
      setDrag((d) =>
        d && d.id === id
          ? { ...d, slot, lineY: slot === null ? null : m.edges[slot] - m.top }
          : d
      );
    },
    onPointerUp: () => {
      const m = measured.current;
      measured.current = null;
      setDrag(null);
      if (m && m.slot !== null) commitOrder(moveToSlot(m.ids, id, m.slot), 'Reorder subtasks');
    },
    onPointerCancel: () => {
      measured.current = null;
      setDrag(null);
    },
  });
  const lineY = drag?.lineY ?? null;

  // ── "Last one done. Finish the task too?" ──
  // Asked once, right after the user ticks the last open subtask HERE. It
  // never ticks the task itself, and a recurring task (done per day, with
  // steps that are not) is never asked. A habit's steps ARE per day, so its
  // last step offers to tick the habit for the day shown (Kirby, 2026-12-09),
  // and still never does it unasked: the streak is a counter nothing can
  // recompute, so a tick it did not mean would be hard to take back.
  const [finishOfferFor, setFinishOfferFor] = useState<string | null>(null);
  // Per day, the habit must be OWED that day, as its own tick asks
  // (lib/verb-gates.ts): falls on it, not done or skipped, and not set aside
  // by a pause, a routine, a season or Away. A step ticked on a day the habit
  // doesn't fall on is only a step.
  const parentOccurrence = liveParent && perDay ? occurrenceOn(liveParent, dayStr, todayStr, timezone) : undefined;
  const parentOpen = !liveParent
    ? false
    : perDay
      ? (parentOccurrence === 'due' || parentOccurrence === 'open') &&
        !suppressionReason(liveParent, dayStr, { userTimezone: timezone, routines, seasons, away })
      : liveParent.type !== 'habit' &&
        !isRecurring(liveParent as TaskItem) &&
        (liveParent as TaskItem).status !== 'completed';
  const offerKey = `${item.id}|${dayStr}`;
  const showFinishOffer = finishOfferFor === offerKey && liveOpen.length === 0 && done > 0 && parentOpen;
  const finishParent = () => {
    setFinishOfferFor(null);
    if (perDay) toggleHabitStatus(item.id, 'done', undefined, day);
    else toggleTaskStatus(item.id, 'completed');
  };
  const earlier = perDay ? nextDay(daysBack, 1) : null;
  const later = perDay ? nextDay(daysBack, -1) : null;
  const goBack = (days: number | null) => {
    if (days === null) return;
    setBack({ for: item.id, days });
    setFinishOfferFor(null);
    setSinking(new Set());
  };
  const dayLabel =
    daysBack === 0 ? STEP_COPY.today : daysBack === 1 ? 'Yesterday' : format(day, 'EEE, MMM d');

  const toggleRow = (child: TaskItem, box: HTMLElement | null) => {
    const finishing = child.status !== 'completed';
    if (box) animateItemCheck(box, !finishing);
    if (perDay) toggleTaskStatus(child.id, undefined, day);
    else toggleTaskStatus(child.id);
    // Unticked from a fold that opened for a landing: keep it open while the
    // row waits out its hold and slides back up, rather than shutting it on
    // a row that is still drawn there.
    if (!finishing && showDone) setDoneOpenFor(item.id);
    setSinking((prev) => {
      const next = new Set(prev);
      if (finishing) next.add(child.id);
      else next.delete(child.id);
      return next;
    });
    if (finishing && liveOpen.length === 1 && liveOpen[0].id === child.id) setFinishOfferFor(offerKey);
  };

  /** Out of the list and into the planner as a task of its own: its day if it has one, else the braindump. */
  const promote = (child: TaskItem) => {
    // A step's per-day ticks mean nothing on a task of its own: it leaves open.
    updateTask(
      child.id,
      { parentItemId: undefined, ...(perDay ? { completedDates: [] } : {}) },
      { label: 'Make this its own task' }
    );
    toast(child.startDate ? SUBTASK_COPY.promoted : SUBTASK_COPY.promotedToBraindump);
  };

  const renderRow = (child: TaskItem) => {
    const at = openIds.indexOf(child.id);
    const open = at >= 0;
    return (
      <SubtaskRow
        key={child.id}
        child={child}
        onToggle={(box) => toggleRow(child, box)}
        onDelete={() => deleteTask(child.id)}
        onPromote={() => promote(child)}
        move={(where) => moveRow(child.id, where)}
        canMove={open ? { up: at > 0, down: at < openIds.length - 1 } : null}
        // A pointer and two rows to move between; never on a phone.
        drag={open && !isMobile && openIds.length > 1 ? dragHandlersFor(child.id) : null}
        dragging={drag?.id === child.id}
      />
    );
  };

  return (
    <div ref={sectionRef} className="flex flex-col">
      <div className="mb-1.5 flex min-h-4 items-center gap-2">
        <SectionLabel>{perDay ? STEP_COPY.heading : 'Subtasks'}</SectionLabel>
        {children.length > 0 && (
          <span className="text-muted-foreground font-mono text-(length:--text-2xs) tabular-nums" data-testid="subtask-count">
            {done}/{children.length}
          </span>
        )}
        {/* Where the AI's draft says what it is and what to do with it (drafted-steps.tsx). */}
        <span ref={setDraftHead} className="flex min-w-0 items-center" data-testid="drafted-steps-head" />
        {perDay && children.length > 0 && (
          // The day the ticks are for: back through the history, never past today.
          <span className="text-muted-foreground ml-auto flex shrink-0 items-center gap-0.5 text-xs" data-testid="step-day">
            <button
              type="button"
              onClick={() => goBack(earlier)}
              disabled={earlier === null}
              aria-label={STEP_COPY.earlier}
              title={STEP_COPY.earlier}
              data-testid="step-day-back"
              className="hover:text-foreground flex size-5 items-center justify-center rounded transition-colors focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-30"
            >
              <ChevronLeft className="size-3.5" aria-hidden />
            </button>
            <span className="min-w-[4.5rem] text-center tabular-nums" data-testid="step-day-label">
              {dayLabel}
            </span>
            <button
              type="button"
              onClick={() => goBack(later)}
              disabled={later === null}
              aria-label={STEP_COPY.later}
              title={STEP_COPY.later}
              data-testid="step-day-forward"
              className="hover:text-foreground flex size-5 items-center justify-center rounded transition-colors focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-0"
            >
              <ChevronRight className="size-3.5" aria-hidden />
            </button>
          </span>
        )}
      </div>

      {/* One parent for every row, the add row and the fold, so a row that
          sinks or comes back up is the same element and can slide there. */}
      <div ref={sinkRootRef} className="relative flex flex-col" data-testid="subtask-list">
        {openRows.map(renderRow)}
        {/* What the AI drafted: rows not kept yet, after the kept ones. */}
        <DraftedSteps item={item} head={draftHead} />
        <QuickAddRow
          // rounded-md: the subtask rows' own corners (subtask-row.tsx).
          className="-mx-1.5 gap-[9px] rounded-md px-1.5 py-[5px]"
          data-testid="subtask-add"
          data-sink-row=""
        >
          <QuickAddBox
            aria-label={perDay ? STEP_COPY.add : 'Add subtask'}
            title={perDay ? STEP_COPY.add : 'Add subtask'}
            onClick={() => (title.trim() ? addSubtask() : addInputRef.current?.focus())}
          />
          <input
            ref={addInputRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={perDay ? STEP_COPY.placeholder : EDIT_COPY.subtaskPlaceholder}
            data-sub-input
            data-testid="subtask-add-input"
            className={cn(QUICK_ADD_INPUT, '-mx-1 px-1 text-sm leading-5')}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                addSubtask();
              } else if (e.key === 'Escape') {
                // Ours: clear what is typed, else leave the field. Never the
                // panel's Escape while there is text to drop.
                e.preventDefault();
                e.stopPropagation();
                if (title) setTitle('');
                else e.currentTarget.blur();
              }
            }}
            // A multi-line paste commits inline — every line becomes a subtask
            // of THIS parent, one set(), one ⌘Z. No bulk-add dialog hop here:
            // the dialog knows nothing of parents, and the rows land visibly in
            // the list right below the field.
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text/plain');
              if (!isBulkPaste(pasted)) return;
              e.preventDefault();
              const { titles, truncated } = splitBulkLinesWithMeta(pasted);
              addTasksBulk(
                'task',
                titles.map((line) => ({ title: line, parentItemId: item.id }))
              );
              // The parser's contract: a capped tail is surfaced, never silent.
              // This surface has no dialog to say it in, so the toast does.
              if (truncated) {
                toast(EDIT_COPY.subtaskPasteCapped);
              }
              setTitle('');
            }}
          />
          {title.trim() && <QuickAddEnter label={perDay ? STEP_COPY.add : 'Add subtask'} onClick={addSubtask} />}
        </QuickAddRow>
        {doneRows.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (!showDone) return setDoneOpenFor(item.id);
              setDoneOpenFor(null);
              setSinking(new Set());
            }}
            aria-expanded={showDone}
            data-testid="subtask-done-fold"
            data-sink-row=""
            // One row step under the add row, on the rows' own columns: the
            // chevron centred where the boxes sit, the words on the titles' edge.
            className="text-muted-foreground hover:text-foreground -mx-1.5 flex w-fit items-center gap-2.5 rounded-md px-1.5 py-[5px] text-xs leading-5 transition-colors focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none"
          >
            <span className="flex size-4 shrink-0 items-center justify-center">
              <ChevronRight className={cn('size-3.5 transition-transform', showDone && 'rotate-90')} aria-hidden />
            </span>
            {openRows.length === 0 ? `All ${doneRows.length} done` : `${doneRows.length} done`}
          </button>
        )}
        {showDone && doneRows.map(renderRow)}
        {lineY !== null && (
          // Where the held row would land: the planner's own insertion line
          // (components/primitives/reorder-section.tsx).
          <div
            aria-hidden
            data-testid="subtask-drop-line"
            className="pointer-events-none absolute -inset-x-0.5 z-20 h-0.5 -translate-y-1/2 rounded-full bg-primary"
            style={{ top: lineY }}
          >
            <span className="absolute -left-1 top-1/2 size-2 -translate-y-1/2 rounded-full bg-primary" />
          </div>
        )}
      </div>
      {/* Another way to fill the list, under it (Kirby, 2026-11-15): the quiet
          chip the Ask box uses (components/ai/quiet-chip.tsx). Where the item
          panel draws its own chips over the box, this one steps aside. */}
      {((breakable && !drafts && !asksElsewhere) || offered) && (
        <div className="-ml-2 mt-0.5 flex items-center">
          {breakable && !drafts && !asksElsewhere && (
            <button
              type="button"
              onClick={() => requestProposal('breakdown', undefined, item.id)}
              disabled={proposalBusy}
              data-testid="break-it-down"
              className={quietChip}
            >
              <Split className="size-3" aria-hidden />
              <ChipLabel>{BREAK_DOWN_LABEL}</ChipLabel>
            </button>
          )}
          {offered && (
            <span data-testid="break-it-down-offer" className="inline-flex items-center">
              <button
                type="button"
                onClick={() => openSetup(isMobile)}
                data-testid="break-it-down-setup"
                title="Set up AI to break this into small steps"
                className={quietChip}
              >
                <Split className="size-3" aria-hidden />
                <ChipLabel>{BREAK_DOWN_LABEL}</ChipLabel>
              </button>
              <button
                type="button"
                onClick={offerNudge.dismiss}
                data-testid="break-it-down-offer-close"
                aria-label="Hide Break this down into steps"
                className={cn(quietChip, 'px-1')}
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          )}
        </div>
      )}
      {showFinishOffer && (
        <InlinePrompt
          className="mt-2.5"
          testId="subtask-finish-offer"
          yesTestId="subtask-finish-parent"
          title={perDay ? STEP_COPY.finishTitle : SUBTASK_COPY.finishTitle}
          detail={
            perDay
              ? STEP_COPY.finishQuestion(liveParent?.title ?? item.title, daysBack === 0)
              : SUBTASK_COPY.finishQuestion
          }
          noLabel={perDay ? STEP_COPY.finishNo : SUBTASK_COPY.finishNo}
          onNo={() => setFinishOfferFor(null)}
          yesLabel={perDay ? STEP_COPY.finishYes : SUBTASK_COPY.finishYes}
          onYes={finishParent}
        />
      )}
    </div>
  );
}

// ── Agent assignment ─────────────────────────────────────────────────────────

/**
 * Who has the item, its status chip (lit like the Ask key), and the way out.
 * What the agent and the user said is its exchange (components/ai/
 * agent-exchange.tsx): drawn here with its own answer box where the item has
 * no conversation on screen, else in the item's conversation, whose box
 * answers the agent while its question is open.
 */
function AgentSection({
  item,
  inConversation,
  statusElsewhere = false,
  asksElsewhere = false,
}: {
  item: Item;
  inConversation: boolean;
  /** "Give to OpenClaw" is a chip above the item's box instead (components/planner/item-box-asks.tsx). */
  asksElsewhere?: boolean;
  /** The agent's status is drawn under the item's title instead (ItemDialog's `AgentStatus`). */
  statusElsewhere?: boolean;
}) {
  const { items, updateTask } = usePlannerStore(useShallow((s) => ({ items: s.items, updateTask: s.updateTask })));
  const { canDelegate } = useAICapabilities();
  const live = (items.find((i) => i.id === item.id) ?? item) as TaskItem;

  // No type test here on purpose: the call site gates on the registry's
  // `agentAssignable`, which is the single answer to "may this be delegated"
  // (habit: no, custom: no while the agent write API cannot address it). A
  // second, hardcoded check in here is how the two drift apart.

  if (!live.assignee) {
    // Only an agent can DO background work. A connected model is a
    // request/response API with no worker behind it, and nothing in the app,
    // the agent API or any cron consumes a `beacon` assignment — a delegate
    // button that silently queues work nobody picks up is worse than no
    // button. So this asks one question: is an OpenClaw agent paired
    // (`canDelegate`, independent of who answers chat)? And it always writes
    // `openclaw`, the only assignee anything consumes.
    if (!canDelegate || asksElsewhere) return null;

    return (
      <button
        type="button"
        data-testid="assign-agent"
        onClick={() => updateTask(item.id, { assignee: 'openclaw', aiStatus: 'queued' })}
        className={cn(
          'inline-flex h-7 w-fit items-center gap-1.5 rounded-sm border border-dashed px-2.5',
          'border-input text-muted-foreground hover-wash text-xs transition-colors',
          'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none'
        )}
      >
        <AskMark tone="ink" className="size-3" />
        Assign to OpenClaw
      </button>
    );
  }

  // One status, one place: under the title, the exchange in the conversation.
  if (statusElsewhere && inConversation) return null;
  return (
    <div className="flex flex-col gap-3" data-testid="agent-block" data-agent-state={live.aiStatus}>
      {!statusElsewhere && <AgentStatus item={live} />}
      {!inConversation && <AgentExchangeFor item={live} withAnswerBox />}
    </div>
  );
}

/**
 * Who has the item and how it is going: the agent's name, the row's own
 * status chip, and the recoveries (Try again, Wake, Unassign). Drawn under the
 * title in the item panel and page (the item conversations design's "one
 * status, one place"), or at the top of the Agent section where there is no
 * title above it. Nothing for an item nobody holds.
 */
export function AgentStatus({ item }: { item: Item }) {
  const { items, updateTask } = usePlannerStore(useShallow((s) => ({ items: s.items, updateTask: s.updateTask })));
  const live = (items.find((i) => i.id === item.id) ?? item) as TaskItem;

  /**
   * A ticking clock, because "has this run gone quiet" is a question about
   * elapsed time and `Date.now()` may not be read during render.
   *
   * Coarser than the row's minute tick: nothing here changes until the quiet
   * threshold is crossed, so checking a few times an hour is plenty, and only
   * one detail panel is ever open. Hooks run before the unassigned early
   * return below — they cannot be conditional — which costs an idle interval
   * on a panel with no agent on it. One timer, while a panel is open.
   */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // A minute, matching the row's pill. A ten-minute tick meant the row could
    // flip to "Gone quiet" while the panel two inches away still showed a plain
    // "working" and no recovery — the same item, disagreeing with itself.
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const view = showsAgentChip(live) ? agentStatusView(live, now) : null;
  // A connected app that never picked the item up can be woken again: it runs
  // only when woken (lib/handoff-wake.ts), so a lost or refused wake leaves the
  // item queued forever. Re-queueing stamps it fresh and wakes the app (the
  // store's `requeues` path), and the wake route's cooldown and the agent's
  // own claim keep a double tap from starting two runs. OpenClaw listens on its
  // event feed instead, so there it would be a placebo and is not offered.
  const wakeable = !!view?.stalled && live.aiStatus === 'queued' && isAppAssignee(live.assignee);

  if (!live.assignee) return null;

  return (
    <div data-testid="agent-status">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          {/* A live run plays the relay where the mark sits (Kirby,
              2026-10-31): the rows no longer move, so the open item does. */}
          {view?.active && !view.stalled ? <RelayRow size="big" aria-hidden /> : <AskMark className="size-3.5" />}
          {/* assigneeLabel, not CSS capitalize: a stored `beacon` (from before
              the AI lost its name) has to read as "AI", and the stored value is
              a contract that is never rewritten. */}
          <span className="text-foreground text-xs font-semibold">
            {assigneeLabel(live.assignee)}
          </span>
          {/* The row's own chip (pills.tsx AgentChip), lit like the Ask key:
              the same view, so the panel and the row never disagree. */}
          {view && <AgentChip item={live} view={view} title={view.detail} />}
          {/* The LIGHT recovery, offered only once a run has actually gone quiet
              or failed.

              Unassign was the only way out, and it throws the delegation away —
              "this run died, have another go" is the far commoner want, and it
              keeps the assignee. Deliberately manual and deliberately gated:
              nothing claims work atomically, so a button that re-queued a run
              which was merely slow would put two workers on one task and let the
              second overwrite the first's report. The user seeing "Gone quiet" is
              the evidence that makes it safe. */}
          {view?.recoverable && (
            <button
              type="button"
              onClick={() => updateTask(item.id, { aiStatus: 'queued', aiResult: undefined })}
              data-testid="agent-requeue"
              className="text-foreground hover:text-muted-foreground ml-auto text-(length:--text-2xs) font-medium"
            >
              Try again
            </button>
          )}
          {wakeable && (
            <button
              type="button"
              onClick={() => updateTask(item.id, { aiStatus: 'queued' })}
              data-testid="agent-wake"
              className="text-foreground hover:text-muted-foreground ml-auto text-(length:--text-2xs) font-medium"
            >
              Wake {assigneeLabel(live.assignee)}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              updateTask(item.id, { assignee: undefined, aiStatus: undefined, aiResult: undefined })
            }
            className={cn(
              'text-muted-foreground hover:text-foreground text-(length:--text-2xs)',
              // Keeps its right-hand anchor when it is the only control.
              !view?.recoverable && !wakeable && 'ml-auto'
            )}
          >
            Unassign
          </button>
        </div>
        {/* Why the button is there, in words. */}
        {view?.stalled && <p className="text-muted-foreground text-xs leading-relaxed">{view.detail}</p>}
      </div>
    </div>
  );
}

/**
 * The answer half of `blocked`.
 *
 * Without this the agent can ask a question and nobody can answer it — the loop
 * is open at exactly the point where a human is needed. The options and the
 * answer are shared with Ask home's Needs-you card: which options belong to the
 * question on screen, and why they are tagged to it, is hooks/use-agent-
 * question.ts; what an answer writes (the reply on the trail, then the flip
 * back to `queued`, the load-bearing half) is lib/agent-question.ts.
 */
function AgentReply({ item }: { item: TaskItem }) {
  const [text, setText] = useState('');
  const { options, clear } = useAgentQuestion(item);

  const answer = (value: string) => {
    if (!answerAgentQuestion(item, value)) return;
    setText('');
    // The question is answered; the buttons would otherwise sit there inviting
    // a second reply to a queued item. (In the app the status flip unmounts
    // this whole section — but that is the CALLER's behaviour, not this
    // component's, and it should not be load-bearing here.)
    clear();
  };

  const send = () => answer(text);

  return (
    <div className="mt-1 flex flex-col gap-1.5">
      {options.length > 0 && (
        <div className="flex flex-wrap gap-1" data-testid="agent-options">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => answer(option)}
              className="rounded-full border border-border bg-surface-2 px-2 py-0.5 text-(length:--text-2xs) font-medium text-foreground transition-colors hover:border-ai/40 hover:bg-muted"
            >
              {option}
            </button>
          ))}
        </div>
      )}

      {/* data-sub-input so the dialog's Enter-to-submit guard leaves this alone
          — Enter here answers the agent, it does not save the item. The box
          stays even with options: an exhaustive-looking list often isn't. */}
      <div className="flex items-center gap-1.5" data-sub-input>
      <Input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            send();
          }
        }}
        placeholder="Answer…"
        data-testid="agent-reply-input"
        className="h-7 flex-1 text-xs"
      />
        <button
          type="button"
          onClick={send}
          disabled={!text.trim()}
          data-testid="agent-reply-send"
          className="text-warning-text hover:text-foreground disabled:opacity-40 text-(length:--text-2xs) font-medium"
        >
          Send
        </button>
      </div>
    </div>
  );
}

/**
 * Exported for tests only.
 *
 * The reply box is reachable from the UI only through a `blocked` item inside a
 * dialog, which would mean standing up the whole panel to test three lines of
 * option logic — and that logic is where the cross-item bug lived.
 */
export { AgentReply as AgentReplyForTest };

// ── Habit heatmap (extension: habit-heatmap) ────────────────────────────────

const HEATMAP_WEEKS = 26;

/**
 * A six-month completion grid — the habit-heatmap extension's whole surface.
 * Columns are calendar weeks (aligned to the user's week start), rows are
 * days; the vocabulary is the dialog's streak strip scaled up: a done day is a
 * solid bead in the -text role (bright in dark), a missed day is a faint
 * day-off wash, the future is blank. Data is completedDates, already on the
 * client — no fetch, and quiet-null when there's nothing to draw (the
 * ActivitySection convention: a bonus surface, never an empty state).
 */
function HeatmapSection({ item }: { item: Item }) {
  const weekStartDay = usePlannerStore((s) => s.weekStartDay);
  const completedDates = (item as { completedDates?: string[] }).completedDates;

  const grid = useMemo(() => {
    if (!completedDates || completedDates.length === 0) return null;
    const done = new Set(completedDates);
    const today = startOfDay(new Date());
    const weekStartsOn = weekStartDay === 'monday' ? 1 : weekStartDay === 'saturday' ? 6 : 0;
    const start = startOfWeek(subWeeks(today, HEATMAP_WEEKS - 1), { weekStartsOn });
    let count = 0;
    const weeks = Array.from({ length: HEATMAP_WEEKS }, (_, w) =>
      Array.from({ length: 7 }, (_, d) => {
        const date = addDays(start, w * 7 + d);
        if (isAfter(date, today)) return 'future' as const;
        if (done.has(format(date, 'yyyy-MM-dd'))) {
          count += 1;
          return 'done' as const;
        }
        return 'miss' as const;
      })
    );
    return { weeks, count };
  }, [completedDates, weekStartDay]);

  if (!grid || grid.count === 0) return null;

  return (
    <div className="flex flex-col gap-1.5" data-testid="habit-heatmap">
      <div className="flex items-baseline justify-between">
        <SectionLabel>History</SectionLabel>
        <span className="text-muted-foreground/70 font-mono text-(length:--text-2xs)">
          {grid.count} in 6 months
        </span>
      </div>
      <div className="flex gap-[3px]">
        {grid.weeks.map((week, w) => (
          <div key={w} className="flex flex-col gap-[3px]">
            {week.map((day, d) => (
              <span
                key={d}
                className={cn(
                  'size-[5px] rounded-[1.5px]',
                  day === 'done' && 'bg-warning-text',
                  day === 'miss' && 'bg-day-off/25',
                  day === 'future' && 'opacity-0'
                )}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── The stack ────────────────────────────────────────────────────────────────

/** Subtasks + agent + timeline, gated by the type's capability config, then
 *  the item's conversation (components/ai/item-conversation.tsx) in the shape
 *  its host asks for, which carries the timeline itself when it is on screen.
 *  /item/[id] mounts that conversation as its own column and says so with
 *  `conversationElsewhere`. */
export function ItemDetailSections({
  item,
  conversation = 'none',
  // Clearing folds Activity into a footer disclosure (ClearingFooter), so the
  // body stack omits it to avoid rendering the same feed twice.
  withActivity = true,
  offerSetup = false,
  conversationElsewhere = false,
  agentStatusElsewhere = false,
  asksElsewhere = false,
}: {
  item: Item;
  /** The host draws Break it down and Give to OpenClaw as chips above its box (components/planner/item-box-asks.tsx). */
  asksElsewhere?: boolean;
  /** The host draws the agent's status under the item's title (`AgentStatus`). */
  agentStatusElsewhere?: boolean;
  /** The item's conversation is drawn by the host, outside these sections (the rail's pinned one). */
  conversationElsewhere?: boolean;
  /** True where AI setup can open from here (the item panel, on both shells),
   *  so an item that could be broken down offers it before AI is set up. */
  offerSetup?: boolean;
  /** ItemDialog's `conversation` prop: 'pinned' and 'transcript' draw the
   *  transcript only (the box is the host's), 'inline' brings its own box. */
  conversation?: 'pinned' | 'transcript' | 'inline' | 'none';
  withActivity?: boolean;
}) {
  const config = getItemTypeConfig(itemTypeName(item));
  // Extension gate + capability gate: the heatmap is opt-in (Settings →
  // Extensions) and only meaningful where the registry says a streak exists.
  const heatmapOn = useExtensionsStore((s) => resolveEnabled(s.enabled, EXT_HABIT_HEATMAP));
  const xEffectOn = useExtensionsStore((s) => resolveEnabled(s.enabled, EXT_X_EFFECT));
  // Where a conversation is on screen, the agent's exchange is drawn in it (ItemConversation).
  const { canChat } = useAICapabilities();
  return (
    // data-sub-input on the CONTAINER: the dialog's Enter-submit guard checks
    // closest('[data-sub-input]'), and everything in here — inputs AND buttons
    // (subtask toggles, assign/unassign, send) — handles its own Enter. Without
    // this, Enter on a focused subtask checkbox saves-and-closes the panel.
    <div className="flex flex-col gap-4" data-sub-input>
      {config.subtasks && <SubtasksSection item={item} offerSetup={offerSetup} asksElsewhere={asksElsewhere} />}
      {/* What the AI got ready for it (a prep pack): where a row's ready chip leads. */}
      {item.type === 'task' && <PackInPanel itemId={item.id} title={item.title} />}
      {config.agentAssignable && (
        <AgentSection
          item={item}
          inConversation={canChat && (conversation !== 'none' || conversationElsewhere)}
          statusElsewhere={agentStatusElsewhere}
          asksElsewhere={asksElsewhere}
        />
      )}
      <ItemFilesSection itemId={item.id} />
      {xEffectOn && config.counters.streak && <XEffectSection item={item} />}
      {heatmapOn && config.counters.streak && <HeatmapSection item={item} />}
      {/* Where the conversation is on screen, its files and notes are drawn inside it, as one stream. */}
      {withActivity && !(canChat && (conversation !== 'none' || conversationElsewhere)) && <ItemTimeline item={item} changes={false} />}
      {/* What changed lives in one folded well on every surface (Kirby's pick
          L3, 2026-12-19), never in a stream: under a habit's six-month grid it
          is that grid's changes, so it says so. */}
      {withActivity && (
        <HistoryWell item={item} label={heatmapOn && config.counters.streak ? 'Changes' : 'History'} />
      )}
      {/* Keyed by item: the panel retargets in place, and a message count
          carried over from the last item would read as new messages here and
          scroll the rail body to the bottom of a different conversation. */}
      {conversation !== 'none' && <ItemConversation key={item.id} item={item} mode={conversation} />}
    </div>
  );
}
