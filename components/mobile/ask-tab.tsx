'use client';

import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { ChevronLeft, History } from 'lucide-react';
import { AskMarkIcon } from '@/components/ai/ask-mark';
import { TabTitle } from '@/components/mobile/tab-title';
import { usePageHead } from '@/hooks/use-page-head';
import { AskHome } from '@/components/ai/ask/ask-home';
import { ConversationView } from '@/components/ai/ask/conversation-view';
import { ConversationTitleMenu } from '@/components/ai/ask/conversation-title-menu';
import { HistoryView } from '@/components/ai/ask/history-view';
import { keepInView } from '@/components/ai/ask/keep-in-view';
import { NewChatButton } from '@/components/ai/ask/new-chat-empty';
import {
  conversationHeaderAction,
  useBackLabel,
  useConversationHeader,
  useConversationTitle,
} from '@/components/ai/rail/rail-header';
import { ItemDialog, type ItemDialogState } from '@/components/planner/item-dialog';
import { ProposalLookProvider } from '@/components/ai/proposal-card';
import { resolveConversationId, useConversationsStore } from '@/lib/conversations-store';
import { openHistory } from '@/lib/open-chat';
import { usePlannerStore } from '@/lib/planner-store';
import { selectPlannerSettled, usePlannerSettled } from '@/lib/planner-ready';
import { phoneArrivalFocuses, useRailStore, type AskView } from '@/lib/rail-store';
import { cn } from '@/lib/utils';

/** One key per view, so the body remounts (and slides) exactly when the top changes. */
function viewKeyOf(view: AskView | undefined): string {
  if (!view) return 'home';
  if (view.kind === 'conversation') return `conv:${view.id}`;
  if (view.kind === 'item') return `item:${view.itemId}`;
  return 'history';
}

const back = () => useRailStore.getState().back('phone');

/**
 * An item view that is still on top leaves: it is gone, or it left for its own
 * page. Popped, unless `toConversation`: an item opened for its conversation
 * before the planner settled, never found, gives way to that conversation
 * (`fallbackConversation`), which is what openConversation pushes for a gone
 * item on fresh rows. A push, so the level rule replaces the item with it.
 */
function leaveItem(itemId: string, o: { toConversation?: boolean } = {}): void {
  const rail = useRailStore.getState();
  const top = rail.stacks.phone.at(-1);
  if (top?.kind !== 'item' || top.itemId !== itemId) return;
  const id = o.toConversation ? top.fallbackConversation : undefined;
  if (!id) {
    rail.back('phone');
    return;
  }
  rail.push('phone', top.returnFocus ? { kind: 'conversation', id, returnFocus: top.returnFocus } : { kind: 'conversation', id });
}

/**
 * The phone's Ask tab: Ask home, the same home as the desktop rail's, with the
 * same stack (`stacks.phone`, lib/rail-store.ts) under Today's kind of top row.
 *
 *  - HEADER (Kirby, 2026-12-15: match Today). K5 keys either side of the
 *    title. At home: History (the clock; gone while saving is off, with
 *    nothing to list), "Ask", your avatar (Settings). Pushed: "‹" (back to
 *    the view beneath, named for a screen reader), the view's title (a saved
 *    conversation's is its ⌄ menu), "+" (History instead on a new chat, and
 *    neither on one over History, whose "‹" is the way there: the rail's
 *    rule, rail-header.tsx). No ✕: the tab is the way out.
 *  - BODY, by the top of the stack: Ask home; History; a conversation with no
 *    box of its own (the dock's bar is this tab's one box, bound to what is
 *    on top: lib/open-chat.ts usePhoneComposerBinding); an item.
 *  - ITEMS PUSH. While this is mounted every `openEditFor` pushes the item
 *    over Ask instead of opening the drawer (rail-store's interceptor), so an
 *    item opened from here (a Needs-you title, an activity row, a History
 *    row) is a view like the others, and Back (the "‹", or a swipe right)
 *    returns to where it was opened. Today and Braindump never mount this, so
 *    they keep the drawer.
 *  - LEAVING THE TAB keeps everything: the stack and the drafts are
 *    rail-store's, and a conversation's plan card outlives its view (the
 *    `conv:` exemption), so coming back finds the same view, its card and the
 *    half-typed text.
 *  - FOCUS ACROSS A MOVE, as in the rail: a push or a Back removes what held
 *    focus, so when focus was this tab's (or lost), the new view's heading
 *    takes it, or after a Back the control that pushed the view
 *    (`returnFocus`), scrolled into sight in its own scroller (keepInView).
 *    A send from the dock that pushed a conversation leaves
 *    focus with the dock; a move to Ask home or History takes it from the
 *    dock, so the keyboard goes down over what is there to tap.
 */
export function AskTab({ headerAccessory }: { headerAccessory?: ReactNode }) {
  const top = useRailStore((s) => s.stacks.phone.at(-1));
  const beneath = useRailStore((s) => s.stacks.phone.at(-2));
  const lastNav = useRailStore((s) => s.lastNav);
  const backTo = useBackLabel(top ?? null, beneath);
  const conversationTitle = useConversationTitle(top?.kind === 'conversation' ? top.id : null);
  // The rail's rule for a conversation's header (rail-header.tsx), not a copy of it.
  const conversationHeader = useConversationHeader(top);
  const itemTitle = usePlannerStore((s) =>
    top?.kind === 'item' ? (s.items.find((i) => i.id === top.itemId)?.title ?? '') : ''
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  usePageHead(headRef, rootRef);
  const viewKey = viewKeyOf(top);

  // Counted while mounted, in an effect (StrictMode's double mount nets out):
  // the openEditFor interceptor pushes an item over Ask only while a tab is
  // here to show it.
  useEffect(() => useRailStore.getState().hostPhoneAsk(), []);

  // The first AI surface on screen warms the conversation list (History's
  // first page); it never blocks, and never rejects.
  useEffect(() => {
    void useConversationsStore.getState().ensureLoaded();
  }, []);

  const shown = useRef({ key: viewKey, top });
  useEffect(() => {
    const was = shown.current.top;
    const moved = shown.current.key !== viewKey;
    shown.current = { key: viewKey, top };
    const root = rootRef.current;
    if (!moved || !root) return;
    const active = document.activeElement;
    // A move made from outside the tab keeps its focus (the dock's box
    // sending, which pushes the conversation it typed into), except the
    // dock's box itself when the move lands on Ask home or History: those
    // are tap targets, and the keyboard it holds up would hide them
    // (phoneArrivalFocuses, as on arrival).
    const box =
      active instanceof HTMLElement && active.closest('[data-ask-composer]') && !root.contains(active)
        ? active
        : null;
    const lost = !active || active === document.body || root.contains(active);
    if (!lost && !(box && !phoneArrivalFocuses(useRailStore.getState().stacks.phone))) return;
    if (useRailStore.getState().pendingFocus) return;
    const returnTo = useRailStore.getState().lastNav === 'back' ? was?.returnFocus : undefined;
    setTimeout(() => {
      // Only focus that is still lost, parked on the heading or the "‹" React
      // kept from view to view (a Back tapped on "‹ History" leaves focus on
      // what now reads "‹ Ask", as in the rail), or still in the box being
      // let go: anything the user moved to meanwhile keeps it.
      const now = document.activeElement as HTMLElement | null;
      const parked =
        !!now && root.contains(now) && (now.hasAttribute('data-ask-heading') || now.hasAttribute('data-rail-back'));
      if (now && now !== document.body && !parked && now !== box) return;
      const opener = returnTo
        ? Array.from(root.querySelectorAll<HTMLElement>('[data-ask-focus]')).find(
            (el) => el.dataset.askFocus === returnTo
          )
        : undefined;
      (opener ?? root.querySelector<HTMLElement>('[data-ask-heading]'))?.focus({ preventScroll: true });
      // The view beneath remounts at its top (History puts its list back
      // first; Ask home keeps no scroll of its own): the opener is scrolled
      // to, so focus never lands out of sight.
      if (opener) keepInView(opener);
    }, 0);
  }, [viewKey, top]);

  // The phone's top row, as Today draws it (round 9, Kirby 2026-12-28): one
  // line like a phone's own top bar. A bare "‹" first anywhere deeper than
  // home, then the title on the left, and small bare icons on the right:
  // History and your avatar at home, else what the view adds.
  let left: ReactNode;
  let title: ReactNode;
  let right: ReactNode;
  let body: ReactNode;
  if (!top) {
    left = null;
    title = (
      <Heading>
        <TabTitle icon={<AskMarkIcon />} name="Ask" place="New chat" />
      </Heading>
    );
    right = (
      <>
        <PhoneHistoryButton />
        {headerAccessory}
      </>
    );
    body = <AskHome variant="mobile" />;
  } else if (top.kind === 'history') {
    left = <BackButton label={backTo} />;
    title = (
      <Heading>
        <TabTitle icon={<AskMarkIcon />} name="Ask" place="History" />
      </Heading>
    );
    right = <NewChatKey />;
    body = <HistoryView surface="phone" />;
  } else if (top.kind === 'conversation') {
    const id = resolveConversationId(top.id);
    const name = conversationHeader === 'new' ? 'New chat' : (conversationTitle ?? 'New chat');
    const action = conversationHeaderAction(conversationHeader, beneath);
    left = <BackButton label={backTo} />;
    title = (
      <Heading>
        <TabTitle
          icon={<AskMarkIcon />}
          name="Ask"
          place={
            conversationHeader === 'saved' ? (
              <ConversationTitleMenu key={id} id={id} title={name} wide={false} quiet />
            ) : (
              name
            )
          }
        />
      </Heading>
    );
    right = action === 'new-chat' ? <NewChatKey /> : action === 'history' ? <PhoneHistoryButton /> : null;
    body = <ConversationView id={top.id} surface="phone" composer={false} />;
  } else {
    // The item's own title field is its visible heading, a line below; the
    // row's heading names it for a screen reader only.
    left = <BackButton label={backTo} />;
    title = <Heading className="sr-only">{itemTitle}</Heading>;
    right = null;
    body = <PhoneItemView key={top.itemId} itemId={top.itemId} />;
  }
  // Floats over the view with Today's fade under it (Kirby, 2026-12-29), so
  // the view's scroller ([data-m-under-head]) starts under it and rows pass
  // beneath.
  const header = (
    <div ref={headRef} className="m-page-head">
      <span aria-hidden className="m-page-fade" />
    <div
      data-testid="ask-top"
      className="relative flex flex-none items-center gap-1 px-[var(--m-key-gutter)] pt-[calc(var(--m-keys-top)-env(safe-area-inset-top,0px))]"
    >
      {left && <div className="-mr-1.5 -ml-2.5 flex flex-none">{left}</div>}
      <div className="flex min-h-[var(--m-key)] min-w-0 flex-1 items-center text-[15px] leading-5 text-foreground">
        {title}
      </div>
      <div className="flex flex-none items-center justify-end">{right}</div>
    </div>
    </div>
  );

  return (
    <div ref={rootRef} data-ask-tab="" data-m-page="" className="relative flex h-full min-h-0 flex-col [--m-page-head-gap:8px]">
      {header}
      <div
        key={viewKey}
        className={cn(
          'flex min-h-0 flex-1 flex-col',
          // A slide only: an entrance fade would carry the lime accent
          // through a parent's opacity.
          lastNav === 'push' && 'animate-in slide-in-from-right-2 duration-200 motion-reduce:animate-none',
          lastNav === 'back' && 'animate-in slide-in-from-left-2 duration-200 motion-reduce:animate-none'
        )}
      >
        {/* The phone's change card (C2): one row per change, a tick each,
            the buttons in a footer band (components/ai/proposal-card.tsx). */}
        <ProposalLookProvider look="rows">{body}</ProposalLookProvider>
      </div>
    </div>
  );
}

/**
 * The view's heading, focusable on request (tabIndex -1), which is where focus
 * goes when a move removes what held it. One element whatever it holds, so a
 * saved conversation found deleted elsewhere, whose ⌄ goes, keeps the focus.
 * A row, as the rail's is, so the ⌄ menu truncates its own title and keeps
 * its chevron; plain words truncate in a span of their own.
 */
function Heading({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span tabIndex={-1} data-ask-heading="" className={cn('flex min-w-0 items-center outline-none', className)}>
      {typeof children === 'string' ? <span className="truncate">{children}</span> : children}
    </span>
  );
}

/**
 * "‹" back to the view beneath, a bare icon before the title (round 9); the
 * view's name is said, not shown.
 */
function BackButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={back}
      data-testid="ask-back"
      data-rail-back=""
      aria-label={`Back to ${label}`}
      className="m-bar-key flex flex-none items-center justify-center text-foreground"
    >
      <ChevronLeft className="size-5" strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/** "+" for a new chat, a bare icon on the line. */
function NewChatKey() {
  return (
    <NewChatButton
      surface="phone"
      className="m-bar-key flex flex-none items-center justify-center text-foreground"
      iconClassName="size-[18px]"
    />
  );
}

/**
 * History, a bare icon on the line: the clock, named "History". Gone
 * while saving is off (the migration is missing): there would be nothing to
 * list. Back from History hands focus back here (`data-ask-focus`).
 */
function PhoneHistoryButton() {
  const off = useConversationsStore((s) => s.saving === 'off');
  if (off) return null;
  return (
    <button
      type="button"
      data-testid="ask-history"
      data-ask-focus="history"
      aria-label="History"
      title="History"
      onClick={() => openHistory(true, { returnFocus: 'history' })}
      className="m-bar-key flex flex-none items-center justify-center text-foreground"
    >
      <History className="size-[18px]" strokeWidth={1.6} aria-hidden />
    </button>
  );
}

/**
 * An item pushed over Ask: the item panel's body laid into the tab
 * (`presentation="inline"`, which autosaves and has no Escape, click-away,
 * Done or ✕), with its conversation's transcript at the foot
 * (`conversation="transcript"`; the dock's bar asks about the item). The
 * scroller is the item's rail body, so a History row's reveal and a new
 * turn scroll only it.
 *
 * THE PAYLOAD IS A SNAPSHOT, keyed on the item's id alone, exactly as
 * /item/[id] keys its own: ItemDialog reads the live item by id on every
 * render, and treats a new payload as a retarget, which disarms its delete,
 * reset and pause confirms and folds the revealed "+ Add property" chips. A
 * payload rebuilt from every planner write (the panel's own autosave
 * included) would close a confirm mid-edit.
 *
 * THE ITEM IS LOOKED UP ONLY ONCE THE PLANNER HAS SETTLED, as /item/[id] looks
 * up its own and for the same reason: the editor autosaves, and until then the
 * store holds the look-only preview's cached rows (lib/planner-ready.ts).
 * Seeded from a cached row, a chip picked during the preview would be refused
 * by the write barrier without a word, and a field still pending at the
 * landing would write cached text over the fresh row. So the view reads
 * "Loading…" until the load settles, and the editor mounts on the fresh row.
 * Settled rather than loaded: a failed load settles with an empty store, where
 * the item is not found and the view leaves as below, instead of loading for
 * ever behind the failure.
 *
 * Its `onOpenChange(false)` means only that the item is gone (or left for its
 * page), and so does finding no item at all once settled (deleted while the
 * tab was away): either way the view beneath shows. An item opened for its
 * conversation before the planner settled, and not found in this mount, shows
 * that conversation instead (`fallbackConversation`, lib/open-chat.ts
 * openConversation).
 */
function PhoneItemView({ itemId }: { itemId: string }) {
  const settled = usePlannerSettled();
  const item = usePlannerStore((s) => (selectPlannerSettled(s) ? s.items.find((i) => i.id === itemId) : undefined));
  const itemKey = item?.id;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const state = useMemo<ItemDialogState | null>(() => (item ? { mode: 'edit', item } : null), [itemKey]);
  // Found once in this mount: a later disappearance is a delete, which goes back.
  const found = useRef(false);

  useEffect(() => {
    if (itemKey) found.current = true;
    else if (settled) leaveItem(itemId, { toConversation: !found.current });
  }, [settled, itemKey, itemId]);

  if (!state) {
    if (settled) return null;
    return (
      <div data-rail-body="" data-m-under-head="" data-testid="ask-item-loading" aria-busy="true" className="min-h-0 flex-1 px-5 pt-1 pb-4">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </div>
    );
  }
  return (
    <div data-rail-body="" data-m-under-head="" data-testid="ask-item" className="min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-4">
      <ItemDialog
        presentation="inline"
        conversation="transcript"
        state={state}
        onOpenChange={(open) => {
          if (!open) leaveItem(itemId);
        }}
      />
    </div>
  );
}
