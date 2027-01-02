'use client';

import { useMemo, useRef, type ReactNode, type SyntheticEvent } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { AskMark } from '@/components/ai/ask-mark';
import { RelayField } from '@/components/primitives/relay-field';
import { RailTooltip } from '@/components/primitives/pills';
import { usePlannerStore } from '@/lib/planner-store';
import { resolveConversationId, useConversationsStore, type ConversationsState } from '@/lib/conversations-store';
import { deriveTitle } from '@/lib/conversation-types';
import { backLabel, railHeaderHeld, type AskView } from '@/lib/rail-store';
import { useShortcutKeys } from '@/lib/keyboard-shortcuts-store';
import { chordLabel, isApplePlatform } from '@/lib/commands/keys';
import { useLayoutDef } from '@/lib/look-store';
import { canvasHeaderPad, railHeaderRowOffset } from '@/lib/layout-themes';
import { RELAY } from '@/lib/relay-config';
import { cn } from '@/lib/utils';

/**
 * A conversation's name as this browser knows it: its saved title, else the
 * title it will be saved with (a chip's label), else what its first message
 * would make of it. Null for one with nothing said yet, which reads as a new
 * chat wherever it is named.
 */
function conversationTitleIn(s: ConversationsState, id: string): string | null {
  const rid = resolveConversationId(id);
  const saved = s.summaries[rid]?.title;
  if (saved) return saved;
  const thread = s.threads[rid];
  if (!thread) return null;
  if (thread.draftTitle) return thread.draftTitle;
  const first = thread.messages.find((m) => m.role === 'user')?.content;
  return first ? deriveTitle(first) : null;
}

/** A conversation's live title (a rename shows at once), or null. */
export function useConversationTitle(id: string | null | undefined): string | null {
  return useConversationsStore((s) => (id ? conversationTitleIn(s, id) : null));
}

/**
 * The label a back control shows, from the live stores: lib/rail-store.ts
 * `backLabel` over the planner's items and the conversations' titles. Both
 * selectors return strings, so a planner write re-renders the header only
 * when the label itself changes (an item renamed or deleted).
 */
export function useBackLabel(view: AskView | null, beneath: AskView | undefined): string {
  const beneathTitle = useConversationTitle(beneath?.kind === 'conversation' ? beneath.id : null);
  return usePlannerStore((s) => backLabel(view, beneath, s.items, () => beneathTitle));
}

/**
 * How a conversation's header reads, in the rail and on the phone's Ask tab
 * alike (one rule, so the two never drift):
 *   saved    its title is the ⌄ menu (Rename, Star, Delete), then "+"
 *   unsaved  its title plainly, then "+": a first turn on its way, or a
 *            conversation found deleted, has no row to rename or delete
 *   new      "New chat", then History: the draft has nothing
 *            to keep, and History replaces it (the level rule). Over History
 *            itself it offers none: "‹ History" is already the way there
 */
export type ConversationHeader = 'saved' | 'unsaved' | 'new';

/** The header a conversation on top reads with; null when the top is not a conversation. */
export function useConversationHeader(top: AskView | null | undefined): ConversationHeader | null {
  return useConversationsStore((s): ConversationHeader | null => {
    if (top?.kind !== 'conversation') return null;
    const id = resolveConversationId(top.id);
    if (s.summaries[id]) return 'saved';
    const t = s.threads[id];
    return t && (t.messages.length > 0 || t.load === 'gone' || t.saved) ? 'unsaved' : 'new';
  });
}

/** What a conversation's header offers beside its title, by ConversationHeader's rule. Pure. */
export function conversationHeaderAction(
  header: ConversationHeader | null,
  beneath: AskView | undefined
): 'new-chat' | 'history' | null {
  if (header !== 'new') return 'new-chat';
  return beneath?.kind === 'history' ? null : 'history';
}

/**
 * The rail's header row, the same for every view, the item included: a
 * breadcrumb, "<the view beneath> › <the view's heading>", then its icons and
 * ✕ (Claude Code's thread rail was the model, Kirby's pick on 2026-10-24).
 * The crumb names one step back, never a trail. With no heading the back
 * control reads "‹ <the view beneath>" instead, since a › would lead nowhere.
 *
 *  - It sits on the date's row (`canvasHeaderPad`, shared with the canvas
 *    header, then `railHeaderRowOffset` for the header's own inset: the
 *    capsule's p-2, or none for the masthead and plain headers), so in the
 *    desktop app it lands inside the column's titlebar hole, clickable.
 *  - ✕ closes the rail (closeRail, and the item first when one is open), and
 *    its title names the CURRENT binding for that ("Close (Ctrl+J)", "⌘J" on a
 *    Mac), never a hard-coded key.
 *  - The heading is a real heading that takes focus on request (tabIndex -1),
 *    which is where focus goes when a push removes what held it. It is ONE
 *    element whatever it holds: `heading` replaces only its contents, for a
 *    view whose title is a control (a saved conversation's ⌄ menu), so a
 *    conversation found deleted elsewhere, whose ⌄ goes, keeps the focused
 *    heading rather than dropping focus to <body> with it.
 *  - The back control keeps its words: it never shrinks, up to 45% of the row
 *    (a long item title as the label truncates there), and a long title
 *    truncates instead. Without a heading (the item view) it takes the row.
 *  - At Ask home the heading leads with the AI's mark, the one the Ask button
 *    carries (components/ai/ask-mark.tsx), so the button and the panel it
 *    opens match. The ground is the relay field, waking while any conversation
 *    streams (it was the old chat panel's; layouts with the relay off hide it).
 *  - `actions` sit before ✕: History and "+" in Ask's views.
 *  - `data-sub-input`: the item panel's Enter-to-submit covers its whole
 *    aside, and this row is inside it.
 *  - For a moment after the Ask button summons Ask by the pointer (rail-store
 *    `holdRailHeader`), it swallows the pointer: the row opens where that
 *    button was, and a double-click's second click would land on History,
 *    "+" or ✕. A swallowed press moves no focus (the box the summon focused
 *    keeps it) and takes its click with it, even one that lands after the
 *    hold. A key's click has no click count and is never swallowed.
 */
export function RailHeader({
  back,
  title,
  heading,
  actions,
  lead,
  divided = false,
  home = false,
  onClose,
  closeTestId = 'rail-close',
}: {
  back?: { label: string; onBack: () => void };
  title?: string;
  heading?: ReactNode;
  actions?: ReactNode;
  /**
   * Controls that ride the row right after Back, the actions then pushed to
   * the far end (the item panel's one top row: its type chip and Reschedule
   * button, 2026-11-06). Back then shrinks to its chevron, its words in the
   * label and the tooltip, so the row keeps room for them.
   */
  lead?: ReactNode;
  /**
   * Close the row off with a hairline a short step under it (the item panel
   * folded for its chat, where the header is the item's only line). The room
   * OVER the row is the canvas's date alignment and the desktop app's drag
   * band, so it is never mirrored below: mirroring it made the folded header
   * ~110px tall (Kirby, 2026-11-15).
   */
  divided?: boolean;
  /** Ask home: the mark (the Ask key's own, components/ai/ask-mark.tsx), and the relay ground. */
  home?: boolean;
  onClose: () => void;
  closeTestId?: string;
}) {
  const { slots } = useLayoutDef();
  const keys = useShortcutKeys('toggle_right_sidebar');
  const isMac = useMemo(() => isApplePlatform(), []);
  const streaming = useConversationsStore((s) => Object.values(s.threads).some((t) => t.streaming));
  const titled = !!heading || !!title;
  // The press the hold swallowed: its click goes with it.
  const swallowing = useRef(false);
  const swallow = (e: SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    // Capture phase, so nothing in the row (a Radix trigger opens on the
    // press) hears what the hold swallows.
    <div
      data-sub-input
      data-rail-header=""
      onPointerDownCapture={(e) => {
        swallowing.current = railHeaderHeld();
        if (swallowing.current) swallow(e);
      }}
      onMouseDownCapture={(e) => {
        if (swallowing.current || railHeaderHeld()) swallow(e);
      }}
      onClickCapture={(e) => {
        const held = e.detail > 0 && (swallowing.current || railHeaderHeld());
        swallowing.current = false;
        if (held) swallow(e);
      }}
      className={cn('relative isolate z-[1] shrink-0 px-5', canvasHeaderPad(slots), divided ? 'border-b border-border pb-3' : 'pb-2')}
    >
      {home && RELAY.beacon && (
        <RelayField
          className="absolute inset-0 -z-10"
          focalY={0.6}
          pitch={30}
          period={3.0}
          idleIntensity={0}
          activeIntensity={0.5}
          active={streaming}
          mask="linear-gradient(to right, transparent, black 15%, black 85%, transparent)"
        />
      )}
      <div data-rail-header-row="" className={cn('flex h-8 items-center gap-2', railHeaderRowOffset(slots))}>
        {back && lead && (
          <RailTooltip label={`Back to ${back.label}`} side="bottom">
            <button
              type="button"
              onClick={back.onBack}
              data-testid="rail-back"
              data-rail-back=""
              aria-label={`Back to ${back.label}`}
              className="-ml-1.5 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <ChevronLeft className="size-4" aria-hidden />
              <span className="sr-only">{back.label}</span>
            </button>
          </RailTooltip>
        )}
        {back && !lead && (
          <button
            type="button"
            onClick={back.onBack}
            data-testid="rail-back"
            data-rail-back=""
            aria-label={`Back to ${back.label}`}
            className={cn(
              'flex items-center gap-0.5 rounded-md py-1 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
              titled ? '-ml-1.5 px-1.5' : '-ml-1.5 pr-2 pl-0.5',
              titled ? 'max-w-[45%] shrink-0' : 'min-w-0'
            )}
          >
            {!titled && <ChevronLeft className="size-4 shrink-0" aria-hidden />}
            <span className="truncate">{back.label}</span>
          </button>
        )}
        {lead && <div className="flex min-w-0 flex-1 items-center gap-1">{lead}</div>}
        {back && titled && <ChevronRight className="-mx-1.5 size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />}
        {titled && (
          <h2
            tabIndex={-1}
            data-ask-heading=""
            className="flex min-w-0 flex-1 items-center gap-1.5 text-sm font-medium text-foreground outline-none"
          >
            {heading ?? (
              <>
                {home && <AskMark />}
                <span className="truncate">{title}</span>
              </>
            )}
          </h2>
        )}
        {actions && <div className={cn('flex shrink-0 items-center gap-0.5', !titled && 'ml-auto')}>{actions}</div>}
        <button
          type="button"
          onClick={onClose}
          data-testid={closeTestId}
          aria-label="Close"
          title={`Close (${chordLabel(keys, isMac)})`}
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
            !actions && !titled && 'ml-auto'
          )}
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
