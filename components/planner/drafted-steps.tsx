'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, CircleAlert, X } from 'lucide-react';
import { AskMark } from '@/components/ai/ask-mark';
import { DraftSwipeRow } from '@/components/mobile/draft-swipe-row';
import { TuckedNotice, useLeaving, type TuckedNoticeProps } from '@/components/notices/tucked-notice';
import { withoutUndoToast } from '@/hooks/use-undo-toast';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { redoPrompt, useDraftRedoStore } from '@/lib/drafted-steps-redo';
import { useFootSlotStore } from '@/lib/foot-slot';
import { usePlannerStore } from '@/lib/planner-store';
import { useProposalStore } from '@/lib/proposal-store';
import { UNDO_MS, usePrepPacksStore } from '@/lib/prep-packs-store';
import { packIsStale, packIsSteps, packSteps } from '@/lib/prep-packs';
import { useHandOffTargets } from '@/lib/agents-store';
import { sameAssignee } from '@/lib/agent-assignees';
import { handOffItem } from '@/lib/agent-handoff';
import { useDoStuffStore } from '@/lib/do-stuff';
import type { Item } from '@/lib/planner-types';
import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';

/**
 * The steps the AI drafted for an item, as rows in its Subtasks (Kirby's pick
 * A, "drafted rows", 2026-10-23): subtasks you haven't kept yet. A dashed box
 * and softer words set them apart; one aurora label holds Keep all and Clear;
 * each row keeps, hands off or drops itself, and its words edit in place.
 * Since pick F (2026-11-21) the label and Keep all · Redo · Clear are words in
 * a note beside the Subtasks heading, and the rows sit on the kept rows' grid.
 *
 * The one home for every way steps reach an item (the same pick's "one
 * home"): the panel's Draft steps (a breakdown, proposal-store `item:<id>`),
 * a prep pack of steps or subtasks (lib/prep-packs.ts), and first steps from
 * Do stuff or the item menu, which open the item here. A breakdown asked for
 * wins over a pack while it is up, since it is the newer ask.
 *
 * Nothing is added until a row is kept. Edits stay in the rows and shape what
 * is kept; they are never written back to the pack. What a gesture did is
 * said in that note, with its Undo, never in a toast.
 *
 * On the phone (Kirby, 2026-12-31) a row is a dashed box and its words: a tap
 * on the box or a swipe right keeps it, a swipe left discards it, and an ✕
 * shows on the row being edited. The note's words are the tab tucked on the
 * field instead of the heading's, marked with the AI's own aurora mark, and
 * Redo is typed into that field (lib/drafted-steps-redo.ts).
 */

type Source = { key: string; titles: string[]; from: 'pack' | 'proposal' };
type Note = { id: number; text: string; undo?: () => void; gone: boolean };

const surfaceOf = (id: string) => `item:${id}` as const;

/** Is a draft from either source showing for this item, or being drafted? */
export function useStepDraftsShowing(itemId: string, title: string): boolean {
  const pack = usePrepPacksStore((s) => {
    const stored = s.packs[itemId];
    return !!stored && !packIsStale(stored, title) && packIsSteps(stored.pack);
  });
  const asked = useProposalStore(
    (s) =>
      s.lastRequest?.surface === surfaceOf(itemId) &&
      s.lastRequest.intent === 'breakdown' &&
      (s.status === 'loading' || s.status === 'ready' || s.status === 'empty' || s.status === 'error')
  );
  return pack || asked;
}

/**
 * `head` is the Subtasks heading's slot, where the note and its words go
 * (pick F); null while that slot mounts, and left out to draw it in place.
 * `phone` draws the phone's rows, and the note as the tab on the field.
 */
export function DraftedSteps({
  item,
  head,
  phone = false,
}: {
  item: Item;
  head?: HTMLElement | null;
  phone?: boolean;
}) {
  const surface = surfaceOf(item.id);
  const stored = usePrepPacksStore((s) => s.packs[item.id]);
  const mine = useProposalStore((s) => s.lastRequest?.surface === surface && s.lastRequest.intent === 'breakdown');
  const status = useProposalStore((s) => s.status);
  const proposal = useProposalStore((s) => s.proposal);
  const emptyMessage = useProposalStore((s) => s.emptyMessage);
  const error = useProposalStore((s) => s.error);
  const targets = useHandOffTargets();
  const handTo = useDoStuffStore((s) => s.handTo);
  const target = targets.find((t) => sameAssignee(t.assignee, handTo)) ?? targets[0] ?? null;

  const packSource: Source | null =
    stored && !packIsStale(stored, item.title) && packIsSteps(stored.pack)
      ? { key: `k:${stored.updatedAt}`, titles: packSteps(stored.pack), from: 'pack' }
      : null;
  const proposalSource: Source | null =
    mine && status === 'ready' && proposal
      ? {
          key: `p:${proposal.id}`,
          titles: proposal.operations.flatMap((op) => (op.kind === 'create' ? [op.title] : [])),
          from: 'proposal',
        }
      : null;
  const drafting = mine && status === 'loading';
  const source = drafting ? null : proposalSource ?? packSource;

  // The rows, editable, tagged with the source they came from. A new source
  // (a fresh pack, a redo's answer) starts them over, derived during render
  // rather than synced by an effect a paint late. 'local' is rows an Undo put
  // back after their source had already gone.
  // `ids` name the rows beside `titles`, so one leaving takes its own element
  // (and its swipe) with it.
  const [rows, setRows] = useState<{ key: string | null; titles: string[]; ids: string[]; seen: string | null }>({
    key: null,
    titles: [],
    ids: [],
    seen: null,
  });
  if (source && rows.seen !== source.key) {
    setRows({
      key: source.key,
      titles: source.titles,
      ids: source.titles.map((_, i) => `${source.key}:${i}`),
      seen: source.key,
    });
  }
  const showing = rows.titles.length > 0 && (rows.key === 'local' || rows.key === source?.key);

  const [note, setNote] = useState<Note | null>(null);
  const count = useRef(0);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (noteTimer.current) clearTimeout(noteTimer.current);
  }, []);
  const say = (text: string, undo?: () => void, gone = false) => {
    if (noteTimer.current) clearTimeout(noteTimer.current);
    setNote({ id: ++count.current, text, undo, gone });
    // The phone's tab keeps its own clock, which waits while it is held.
    if (!phone) noteTimer.current = setTimeout(() => setNote(null), UNDO_MS);
  };

  const [redo, setRedo] = useState<string | null>(null);

  // Like ProposalCard's: a breakdown this panel owns never outlives it, or it
  // would land on a panel nobody has open (components/ai/proposal-card.tsx).
  useEffect(
    () => () => {
      const store = useProposalStore.getState();
      if (store.lastRequest?.surface === surface) store.dismiss();
    },
    [surface]
  );

  /** Lets the sources go once no row is left: the rows were the offer. */
  const settle = () => {
    const proposals = useProposalStore.getState();
    if (proposals.lastRequest?.surface === surface) proposals.dismiss();
    usePrepPacksStore.getState().settle(item.id);
  };

  /** Puts rows back, under their source while it is still up. */
  const restore = (was: Pick<typeof rows, 'titles' | 'ids' | 'key'>) => () => {
    setNote(null);
    setRows((r) => ({ ...was, seen: r.seen, key: was.key && was.key === sourceKeyNow() ? was.key : 'local' }));
  };
  const sourceKeyNow = () => {
    const p = useProposalStore.getState();
    if (p.lastRequest?.surface === surface && p.status === 'ready' && p.proposal) return `p:${p.proposal.id}`;
    const k = usePrepPacksStore.getState().packs[item.id];
    return k ? `k:${k.updatedAt}` : null;
  };

  /** Removes rows; settles the sources when none are left. */
  const leave = (index: number | 'all') => {
    const stays = (_: string, i: number) => index !== 'all' && i !== index;
    const titles = rows.titles.filter(stays);
    setRows((r) => ({ ...r, titles, ids: r.ids.filter(stays) }));
    if (titles.length === 0) settle();
  };

  // The phone's tab says each of these with its own Undo, on the very spot the
  // undo row would come up over it.
  const write = <T,>(fn: () => T): T => (phone ? withoutUndoToast(fn) : fn());

  const add = (titles: string[]): string[] => {
    const planner = usePlannerStore.getState();
    const before = new Set(planner.items.map((i) => i.id));
    write(() =>
      planner.addTasksBulk(
        'task',
        titles.map((title) => ({ title, parentItemId: item.id }))
      )
    );
    return usePlannerStore
      .getState()
      .items.filter((i) => !before.has(i.id))
      .map((i) => i.id);
  };
  const unadd = (ids: string[]) => {
    if (ids.length > 0) write(() => usePlannerStore.getState().deleteItems(ids));
  };

  const keep = (index: number, handOff = false) => {
    const title = rows.titles[index]?.trim();
    if (!title) return;
    const ids = add([title]);
    const kid = usePlannerStore.getState().items.find((i) => i.id === ids[0]);
    if (handOff && target && kid) handOffItem(kid, target.assignee);
    leave(index);
    const back = restore(rows);
    say(handOff && target ? `Handed to ${target.name}` : 'Subtask added', () => {
      unadd(ids);
      back();
    });
  };

  const keepAll = () => {
    const titles = rows.titles.map((t) => t.trim()).filter(Boolean);
    if (titles.length === 0) return;
    const ids = add(titles);
    leave('all');
    const back = restore(rows);
    say(titles.length === 1 ? '1 subtask added' : `${titles.length} subtasks added`, () => {
      unadd(ids);
      back();
    });
  };

  const drop = (index: number) => {
    leave(index);
    say(phone ? 'Discarded' : 'Dropped', restore(rows), true);
  };

  const clear = () => {
    const { titles, ids, key } = rows;
    setRows((r) => ({ ...r, titles: [], ids: [] }));
    const proposals = useProposalStore.getState();
    if (proposals.lastRequest?.surface === surface) proposals.dismiss();
    // A pack's Not needed holds its delete for the undo (prep-packs-store).
    const packBack = usePrepPacksStore.getState().dismiss(item.id);
    say('Cleared', () => {
      packBack?.();
      setNote(null);
      setRows((r) => ({ ...r, key: packBack && key?.startsWith('k:') ? key : 'local', titles, ids }));
    }, true);
  };

  const ask = (known: string) => {
    setRedo(null);
    setNote(null);
    const text = known.trim();
    void useProposalStore
      .getState()
      .request(
        'breakdown',
        text ? `Break this into a few concrete steps. Something to know first: ${text}` : undefined,
        item.id
      );
  };

  const edit = (index: number, title: string) =>
    setRows((r) => ({ ...r, titles: r.titles.map((t, i) => (i === index ? title : t)) }));

  // The phone's Redo: the field takes what to change while the rows are up.
  const { canPropose } = useAICapabilities();
  const canRedo = phone && canPropose && showing && !drafting;
  const redoWith = useRef<(what: string) => void>(() => {});
  useEffect(() => {
    redoWith.current = (what) => {
      setNote(null);
      void useProposalStore.getState().request('breakdown', redoPrompt(rows.titles, what), item.id);
    };
  });
  useEffect(
    () =>
      canRedo
        ? useDraftRedoStore.getState().set({ itemId: item.id, redo: (what) => redoWith.current(what) })
        : undefined,
    [canRedo, item.id]
  );

  // The heading note (Kirby's pick F, 2026-11-21): what the draft is and what
  // to do with it, as quiet words beside the Subtasks heading, so nothing sits
  // between the last row and the add row. Portalled into the heading's slot;
  // with no slot given (a test, a host with no heading) it draws in place.
  const atHead = (node: React.ReactNode) =>
    head === undefined ? node : head ? createPortal(node, head) : null;

  const headNote = (children: React.ReactNode, testId = 'drafted-steps-label', role?: 'status') => (
    <span
      role={role}
      className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] leading-4"
      data-testid={testId}
    >
      {children}
    </span>
  );
  const mark = <AskMark className="size-2.5 shrink-0" />;
  const dot = (
    <span aria-hidden className="text-muted-foreground/60">
      ·
    </span>
  );

  const noteHead =
    note &&
    headNote(
      <>
        <Check aria-hidden className="text-muted-foreground size-3" />
        <span className="text-muted-foreground">{note.text}</span>
        {note.undo && (
          <>
            {dot}
            <HeadWord onClick={note.undo} testId="drafted-steps-undo" ink>
              Undo
            </HeadWord>
          </>
        )}
      </>,
      'drafted-steps-note',
      'status'
    );

  if (phone) {
    const steps = useProposalStore.getState;
    const keepWord = { label: 'Keep all', onPress: keepAll };
    const failed = !showing && mine && (status === 'empty' || status === 'error');
    const tab: StepsTab | null = drafting
      ? { key: 'drafting', word: 'Drafting subtasks…', actions: [{ label: 'Stop', onPress: () => steps().dismiss() }] }
      : note
        ? {
            key: `note:${note.id}`,
            icon: note.gone ? <X /> : <Check />,
            word: note.text,
            actions: [...(note.undo ? [{ label: 'Undo', onPress: note.undo }] : []), ...(showing ? [keepWord] : [])],
            durationMs: UNDO_MS,
          }
        : showing
          ? {
              key: 'ready',
              word: rows.titles.length === 1 ? '1 step to keep?' : `${rows.titles.length} steps to keep?`,
              actions: [{ label: 'Clear', onPress: clear }, keepWord],
            }
          : failed
            ? {
                key: 'failed',
                icon: status === 'error' ? <CircleAlert /> : undefined,
                word:
                  status === 'empty'
                    ? emptyMessage || 'This one is small enough to just do.'
                    : error || "Couldn't draft steps.",
                wraps: true,
                actions: [
                  { label: 'Close', onPress: () => steps().dismiss() },
                  ...(status === 'error' ? [{ label: 'Try again', onPress: () => void steps().retry() }] : []),
                ],
              }
            : null;
    return (
      <>
        <StepsTabOnField tab={tab} onExpire={() => setNote(null)} />
        {drafting && <DraftingRows />}
        {showing && (
          <div className="flex flex-col" data-testid="drafted-steps" data-state="ready">
            {rows.titles.map((title, i) => (
              <DraftSwipeRow key={rows.ids[i]} onKeep={() => keep(i)} onDiscard={() => drop(i)}>
                <div
                  data-testid="drafted-step"
                  data-subtask-line=""
                  className="group/draft flex items-start gap-2.5 px-1.5 py-[5px]"
                >
                  <button
                    type="button"
                    aria-label={`Keep: ${title}`}
                    onClick={() => keep(i)}
                    data-testid="drafted-step-keep"
                    // The ::before is a thumb's reach round a small box.
                    className="relative flex h-5 shrink-0 items-center rounded-[5px] before:absolute before:-inset-x-2.5 before:-inset-y-2.5 focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <span aria-hidden data-drafted-box="" className="size-4 rounded-[5px] border-[1.5px] border-dashed" />
                  </button>
                  <StepField
                    value={title}
                    first
                    phone
                    label={`Step ${i + 1}`}
                    onChange={(next) => edit(i, next)}
                    // Emptied and left: it was thrown away.
                    onBlur={() => {
                      if (!title.trim()) drop(i);
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
                      e.preventDefault();
                      e.currentTarget.blur();
                    }}
                  />
                  <button
                    type="button"
                    aria-label={`Discard: ${title}`}
                    // The caret stays, or the key would hide before the tap lands.
                    onPointerDown={(e) => e.preventDefault()}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => drop(i)}
                    data-testid="drafted-step-drop"
                    className="text-muted-foreground pointer-events-none relative flex size-5 shrink-0 items-center justify-center opacity-0 before:absolute before:-inset-2.5 group-focus-within/draft:pointer-events-auto group-focus-within/draft:opacity-100"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </DraftSwipeRow>
            ))}
          </div>
        )}
      </>
    );
  }

  if (drafting) {
    return (
      <>
        {atHead(
          headNote(
            <>
              {mark}
              <span data-steps-label="drafting" className="font-medium">
                Drafting steps…
              </span>
              {dot}
              <HeadWord onClick={() => useProposalStore.getState().dismiss()}>Stop</HeadWord>
            </>
          )
        )}
        <DraftingRows />
      </>
    );
  }

  if (!showing && mine && (status === 'empty' || status === 'error')) {
    return (
      <>
        {atHead(
          headNote(
            <>
              {mark}
              <span className={cn(status === 'error' ? 'text-muted-foreground' : 'text-foreground')}>
                {status === 'empty' ? emptyMessage || 'This one is small enough to just do.' : error || "Couldn't draft steps."}
              </span>
              {status === 'error' && (
                <>
                  {dot}
                  <HeadWord onClick={() => void useProposalStore.getState().retry()}>Try again</HeadWord>
                </>
              )}
              {dot}
              <HeadWord onClick={() => useProposalStore.getState().dismiss()}>Close</HeadWord>
            </>
          )
        )}
      </>
    );
  }

  if (!showing) return noteHead ? atHead(noteHead) : null;

  return (
    <>
      {atHead(
        noteHead ||
          headNote(
            <>
              {mark}
              <span data-steps-label="" className="font-medium">
                {rows.titles.length} drafted
              </span>
              {dot}
              <HeadWord onClick={keepAll} testId="drafted-steps-keep-all" keys="Meta+Enter" ink>
                Keep all
              </HeadWord>
              {dot}
              <HeadWord onClick={() => setRedo(redo === null ? '' : null)} testId="drafted-steps-redo" expanded={redo !== null}>
                Redo
              </HeadWord>
              {dot}
              <HeadWord onClick={clear} testId="drafted-steps-clear">
                Clear
              </HeadWord>
            </>
          )
      )}
      <div className="flex flex-col" data-testid="drafted-steps" data-state="ready">
        {redo !== null && (
          <form
            className="mb-1 flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              ask(redo);
            }}
          >
            <input
              autoFocus
              value={redo}
              onChange={(e) => setRedo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return;
                e.preventDefault();
                e.stopPropagation();
                setRedo(null);
              }}
              placeholder="What should it know? (we already have dates)"
              aria-label="A note for the redo"
              data-testid="drafted-steps-redo-note"
              className="h-7 min-w-0 flex-1 rounded-[8px] border border-input bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
            <button type="submit" className={buttonVariants({ size: 'sm' })}>
              Redo
            </button>
          </form>
        )}
        {rows.titles.map((title, i) => (
          <div
            key={rows.ids[i]}
            data-testid="drafted-step"
            data-subtask-line=""
            data-first={i === 0 ? 'true' : undefined}
            // The kept rows' own grid (subtask-row.tsx): a 16px box column,
            // 10px to the words, 5px above and below a 20px line.
            className="group/draft relative -mx-1.5 flex items-start gap-2.5 rounded-md px-1.5 py-[5px] focus-within:bg-accent hover:bg-accent"
          >
            <span className="flex h-5 shrink-0 items-center">
              <span aria-hidden data-drafted-box="" className="size-4 rounded-[5px] border-[1.5px] border-dashed" />
            </span>
            <StepField
              value={title}
              first={i === 0}
              label={`Step ${i + 1}`}
              onChange={(next) => edit(i, next)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  keepAll();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  keep(i);
                } else if (e.key === 'Backspace' && title === '') {
                  e.preventDefault();
                  drop(i);
                } else if (e.key === 'Escape') {
                  e.currentTarget.blur();
                }
              }}
            />
            <span className="pointer-events-none flex h-5 items-center gap-0.5 opacity-0 group-focus-within/draft:pointer-events-auto group-focus-within/draft:opacity-100 group-hover/draft:pointer-events-auto group-hover/draft:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
              <RowButton label="Keep" onClick={() => keep(i)} testId="drafted-step-keep">
                <Check className="size-3.5" />
              </RowButton>
              {target && (
                <RowButton label={`Hand to ${target.name}`} onClick={() => keep(i, true)} testId="drafted-step-hand-off">
                  <ArrowRight className="size-3.5" />
                </RowButton>
              )}
              <RowButton label="Drop" onClick={() => drop(i)} testId="drafted-step-drop">
                <X className="size-3.5" />
              </RowButton>
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

type StepsTab = Pick<TuckedNoticeProps, 'icon' | 'word' | 'wraps' | 'actions'> & { key: string; durationMs?: number };

/**
 * The phone's note, as the tab tucked on the field (components/notices/
 * tucked-notice.tsx). It stays until it is answered, wearing the AI's mark, the
 * one thing here in the aurora; what a gesture did says so on it with its Undo,
 * and then it is the question again. It steps aside while the app says something.
 */
function StepsTabOnField({ tab, onExpire }: { tab: StepsTab | null; onExpire: () => void }) {
  const { shown, leaving } = useLeaving(tab);
  const saying = useFootSlotStore((s) => s.up);
  const slot = useFootSlotStore((s) => s.slots.at(-1) ?? null);
  if (!shown || !slot || saying) return null;
  const { key, icon, durationMs = null, ...rest } = shown;
  return createPortal(
    <TuckedNotice
      // The clock starts over with each thing said; the question's own words change in place.
      key={key}
      {...rest}
      icon={icon ?? <AskMark />}
      tone="quiet"
      fixed
      durationMs={durationMs}
      onExpire={onExpire}
      onDismiss={onExpire}
      leaving={leaving}
      attrs={{ 'data-testid': 'drafted-steps-tab' }}
    />,
    slot
  );
}

/** The rows on their way. */
function DraftingRows() {
  return (
    <div className="flex flex-col" data-testid="drafted-steps" data-state="drafting">
      {[0, 1, 2].map((i) => (
        <div key={i} data-subtask-line="" className="flex items-center gap-2.5 py-[5px]" aria-hidden>
          <span className="flex h-5 shrink-0 items-center">
            <span className="size-4 rounded-[5px] border border-dashed border-muted-foreground/30" />
          </span>
          <span className="h-2 flex-1 animate-pulse rounded-full bg-surface-2" style={{ maxWidth: `${80 - i * 15}%` }} />
        </div>
      ))}
    </div>
  );
}

/**
 * A step's words: one line tall, growing as they wrap, so a long step reads
 * whole instead of being cut off. Measured, so every browser grows it the
 * same way. A step is one line of text, so a pasted line break becomes a space.
 */
function StepField({
  value,
  first,
  label,
  phone = false,
  onChange,
  onBlur,
  onKeyDown,
}: {
  value: string;
  first: boolean;
  phone?: boolean;
  onBlur?: () => void;
  label: string;
  onChange: (next: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      enterKeyHint={phone ? 'done' : undefined}
      aria-label={label}
      className={cn(
        '-mx-1 block min-w-0 flex-1 resize-none overflow-hidden bg-transparent px-1 py-0 text-sm leading-5 outline-none',
        // A swipe that starts on the words is the row's, not the field's.
        phone && 'touch-pan-y',
        first ? 'text-foreground' : 'text-muted-foreground focus:text-foreground'
      )}
    />
  );
}

/** A word in the heading note: quiet, full ink under the pointer; Keep all leads in ink. */
function HeadWord({
  onClick,
  testId,
  keys,
  ink,
  expanded,
  children,
}: {
  onClick: () => void;
  testId?: string;
  keys?: string;
  ink?: boolean;
  expanded?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      aria-keyshortcuts={keys}
      aria-expanded={expanded}
      className={cn(
        'rounded-[4px] underline decoration-transparent decoration-dashed underline-offset-[3px] transition-colors hover:text-foreground hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        ink ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground',
        expanded && 'text-foreground'
      )}
    >
      {children}
    </button>
  );
}

function RowButton({
  label,
  onClick,
  testId,
  children,
}: {
  label: string;
  onClick: () => void;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      data-testid={testId}
      className="flex size-6 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      {children}
    </button>
  );
}
