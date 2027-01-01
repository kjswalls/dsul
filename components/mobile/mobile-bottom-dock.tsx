'use client';

import { useAskTab } from '@/lib/use-ask-tab';
import { ASK_WAIT_COPY, retryAskWait, useAskWait } from '@/lib/ask-wait';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AskMarkIcon, AskMarkUnlitIcon } from '@/components/ai/ask-mark';
import { BoundComposer } from '@/components/ai/bound-composer';
import { ProposalCard, ProposalLookProvider } from '@/components/ai/proposal-card';
import { useNeedsYouCount } from '@/components/ai/needs-you/needs-you-badge';
import { Omnibar } from '@/components/sidebar/omnibar';
import { DockNoticesMobile } from '@/components/sidebar/dock-notices';
import { QuestionHintDock } from '@/components/ai/ask/question-hint';
import { FootSlot } from '@/components/notices/tucked-notice';
import { useToastAnchor } from '@/hooks/use-toast-anchor';
import { useShellVar } from '@/hooks/use-shell-var';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { ORGANIZE_PAGE } from '@/lib/console-door';
import {
  setupPageShown,
  shownMobileTab,
  useMobileNavStore,
} from '@/lib/mobile-nav-store';
import {
  revealChat,
  useAskHomeShown,
  useChatCardHomeShown,
  useChatCardSurface,
  useChatHostCard,
  usePhoneComposerBinding,
} from '@/lib/open-chat';
import { phoneArrivalFocuses, useRailStore } from '@/lib/rail-store';
import { useUIStore } from '@/lib/ui-store';
import { cn } from '@/lib/utils';
import { BraindumpGlyph, TodayGlyph } from '@/components/mobile/tab-glyphs';
import { AddDetailsStrip, PlusKey, PlusMenu } from '@/components/mobile/plus-menu';
import { PhoneSelectionBar, usePhoneSelectionShown } from '@/components/mobile/phone-selection-bar';
import { NO_DETAILS, type AddDetails } from '@/lib/add-details';
import { toDateStr } from '@/lib/recurrence';
import { fieldDayWord } from '@/lib/field-day';
import { usePlannerStore } from '@/lib/planner-store';


/**
 * Mobile bottom dock: bar D of the mobile overhaul (spec in
 * /mnt/project-files/handoffs/mobile-overhaul-build.md, phase 1), drawn the
 * same as the iPhone app's. It floats over Today's view, which scrolls under
 * it:
 *
 *   1. The field: the dock's omnibar as a slim 44pt field with 16pt corners,
 *      a plain grey + key on the left and, while there is text, the ↵ keycap
 *      on a lime skirt on the right. On the Ask tab the field is Ask's
 *      composer instead, with who answers under it.
 *   2. Label-less icon tabs, 12pt under the field (the Claude app's gap):
 *      Braindump, Today, Ask (IconTabs). The one on screen is a filled white
 *      glyph on a soft plate that slides between tabs, or follows a finger
 *      scrubbing the row and snaps to the nearest tab when it lifts. Ask is drawn only while a model
 *      answers (or one needs fixing); with no model connected nothing on the
 *      bar mentions AI. The row folds away while a field has the caret.
 *
 * The field is always there (Kirby, 2026-12-21: a field that appeared on a
 * tap of a + key made the keyboard feel jumpy), and rises with the keyboard
 * when it takes the caret while the tab row folds away under it. ↵ adds to
 * the tab it is on: a task on today, or a braindump capture. Behind it, the
 * frosted tray from the bottom edge up (rows blur behind the field and the
 * tabs with no gap).
 *
 * While rows are selected the field gives its place to what can be done with
 * them (components/mobile/phone-selection-bar.tsx); the tabs stay.
 *
 * The app's notices are tucked behind the field's top edge on every tab, and
 * the catch-up card stays above it.
 * NOT overflow-hidden: the omnibar's results panel opens upward out of it.
 *
 * The dock publishes its own height as `--m-dock-h` on the shell, which the
 * views read to end their column above it (app/globals.css, [data-m-under]).
 */
export function MobileBottomDock() {
  const storedTab = useMobileNavStore((s) => s.activeTab);
  const dockRef = useRef<HTMLDivElement>(null);

  const { caps, drawn, reachable, pending } = useAskTab();
  const { canChat } = caps;
  const activeTab = shownMobileTab(storedTab, reachable);
  /**
   * The chat tab, while something can answer or the answer is still on its
   * way (Ask's own box from the first frame, which holds an early send:
   * chat-composer.tsx `waiting`). The shell shows the
   * setup page there while the gate offers it, or Today for a chat tab that
   * is not offered at all (components/shell/mobile-shell.tsx), so a composer
   * here would be a field that sends nowhere.
   */
  const chatBar = activeTab === 'chat' && (canChat || pending);
  const askHome = useAskHomeShown('phone') && chatBar;
  // The setup page (or the fix home) is what the chat tab shows: read by the
  // arrival rule below, which must tell arriving on Ask from Ask arriving.
  const onSetupPage = activeTab === 'chat' && setupPageShown(caps);
  /**
   * The catch-up host. "Pick things back up" is local and needs no model
   * (lib/commands/registry.ts), and its card answers on the chat surface — so
   * when there is no chat tab to show it, it shows here, above the bar. No
   * `known` term: the gate is closed while its read is pending or failed, and
   * catch-up is the feature that must still work on that day. Mounted only
   * while the card has something to show, so a resting dock is unchanged.
   */
  const hostCard = useChatHostCard();
  // The catch-up card's surface, or the chat tab's conversation's plan.
  const hostSurface = useChatCardSurface();
  // Whether that card's own home, the chat tab, is on screen to carry it.
  const homeShown = useChatCardHomeShown('phone');
  /**
   * Latched once it shows, as on the desktop (components/sidebar/sidebar-dock.tsx
   * says why): when the gate opens mid-review, the card's new home would be a
   * chat tab the user is not on, so unlatched it would vanish from Today. It
   * stays until it is done or the user goes to the chat tab, which then
   * carries it (`!homeShown`, so it never renders twice), dropped lines and
   * all: those are the proposal store's, not the card's.
   */
  const [hosting, setHosting] = useState(false);
  const catchUpHost = hostCard && !homeShown && (!canChat || hosting);
  if (catchUpHost !== hosting) setHosting(catchUpHost);

  // Arriving on the Ask tab puts the caret in the composer only where typing
  // is the point: a conversation or an item on top. Ask home and History are
  // tap targets, and a keyboard raised over them hides what was to be tapped
  // (rail-store's phoneArrivalFocuses). A request the box consumes, as every
  // Ask focus is; an explicit open (revealChat, `?`, "+") makes its own at
  // any view.
  //
  // Not when the setup page or the fix home turns into Ask under the person
  // (a connect, a fix landing): nobody arrived. The gate lights before the
  // connect that lit it pops the phone's stack home, so this effect would read
  // a conversation left there from before and raise the keyboard over "It
  // works."; and a conversation a fix gives back is to be read before it is
  // typed into.
  const wasOnSetupPage = useRef(onSetupPage);
  useEffect(() => {
    const inPlace = wasOnSetupPage.current;
    wasOnSetupPage.current = onSetupPage;
    if (!chatBar || inPlace) return;
    // Swiped in, Ask is being looked at: the keyboard would rise through the slide.
    if (useMobileNavStore.getState().swiped) return;
    const rail = useRailStore.getState();
    if (phoneArrivalFocuses(rail.stacks.phone)) rail.focusComposer();
  }, [chatBar, onSetupPage]);

  // Measured, not estimated: the onboarding tour's card sits at
  // `--toast-bottom`, and this dock's height moves with the notice stack, the
  // safe-area inset and the chat composer's wrapping. The ref sits on the
  // OUTERMOST box so every one of those is inside what the ResizeObserver
  // watches.
  const braindumpOpen = useMobileNavStore((s) => s.braindumpOpen);

  useToastAnchor(dockRef);
  useShellVar(dockRef, '--m-dock-h');

  // The field takes the keyboard: the tab row folds away under it in the
  // same motion and comes back as it drops (Kirby's K1, 2026-12-21), so only
  // the field and the keyboard move.
  const typing = useDockTyping(dockRef);

  // Where ↵ adds: the tab the field is on, unless the chip in the open field
  // (O2, Kirby 2026-12-25) was tapped to send it to the other place. Only for
  // this one opening of the field: once it lets go of the caret, or the tab
  // changes, it is the tab's again.
  const [destFlip, setDestFlip] = useState(false);
  const [destKey, setDestKey] = useState({ typing, braindumpOpen });
  if (destKey.braindumpOpen !== braindumpOpen || (destKey.typing && !typing)) {
    setDestKey({ typing, braindumpOpen });
    if (destFlip) setDestFlip(false);
  } else if (destKey.typing !== typing) {
    setDestKey({ typing, braindumpOpen });
  }
  const home = braindumpOpen ? 'braindump' : 'today';
  const dest: 'today' | 'braindump' = destFlip ? (home === 'today' ? 'braindump' : 'today') : home;
  // The day an add to the planner lands on: the one it is showing (Kirby,
  // 2026-12-27), named as the header names it (lib/field-day.ts).
  // Resolved in the account's zone, as the grid resolves it (planner-store
  // `resolveDateStr`), so the add lands on the day the grid shows.
  const selectedDate = usePlannerStore((s) => s.selectedDate);
  const zone = usePlannerStore((s) => s.userTimezone) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const addDay = toDateStr(selectedDate, zone);
  const dayWord = fieldDayWord(addDay, toDateStr(new Date(), zone));

  // What the + menu has set for the next add (P2, Kirby 2026-12-26). Kept
  // through the caret leaving (a picker takes it) until ↵ files the item.
  const [details, setDetails] = useState<AddDetails>(NO_DETAILS);
  const [plusOpen, setPlusOpen] = useState(false);
  const closePlus = useCallback(() => setPlusOpen(false), []);
  const clearDetails = useCallback(() => setDetails(NO_DETAILS), []);

  // Rows are selected: what to do with them takes the add field's place. Not
  // on Ask, whose box is a conversation; the selection waits for Today.
  const selectionUp = usePhoneSelectionShown() && !chatBar;

  return (
    <div
      ref={dockRef}
      data-testid="mobile-dock"
      // Floats over the view; `isolate` so the tray and the sunrise behind the
      // bar (z-0) sit under its rows (z-10) without leaving the dock.
      data-typing={typing ? '' : undefined}
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 isolate px-[var(--m-inset)] pt-2 pb-[var(--m-bar-bottom)]"
    >
      <span aria-hidden className="m-tray pointer-events-none absolute inset-x-0 bottom-0 z-0" />

      <div data-testid="mobile-bar-pull" className="pointer-events-auto relative z-10">
        {/* A plain overflow box, not ScrollArea: the Radix wrapper drops max-h.
            The margin lives on the box, which exists only while the card shows. */}
        {catchUpHost && (
          <div className="mb-1.5 max-h-[50vh] overflow-y-auto" data-testid="mobile-catch-up-host">
            <ProposalLookProvider look="rows">
              <ProposalCard surface={hostSurface} />
            </ProposalLookProvider>
          </div>
        )}

        {!chatBar && !selectionUp && <AddDetailsStrip details={details} dated={dest === 'today'} onChange={setDetails} />}
        {/* Tucked behind the field's top edge, on every tab, chat included: one
            voice with one address, so going quiet on the tab where the user is
            talking to the AI would put the two halves of the same conversation
            on different screens. The standing questions, then what was just
            said, on top of them. */}
        <DockNoticesMobile />
        {/* Ask home's: what waits on you, one line (Kirby, 2026-12-31). */}
        {askHome && <QuestionHintDock />}
        <FootSlot />
        <div
          // Focus handoff target for a row that dismisses itself under the
          // keyboard (lib/undo-strip-store.ts has the pattern).
          data-dock-surface
          data-testid="mobile-field-fold"
          data-m-selecting={selectionUp ? '' : undefined}
          className="m-field-slot relative min-w-0"
        >
          {!chatBar && plusOpen && !selectionUp && (
            <PlusMenu dated={dest === 'today'} details={details} onChange={setDetails} onClose={closePlus} />
          )}
          {chatBar ? (
            <AskDockComposer />
          ) : (
            // variant="dock" is explicit because the launcher (Search) mounts
            // the same component as variant="launcher", and the e2e helpers
            // select a shell by data-omnibar-variant. captureRelay: the relay
            // lives inside the field and is struck once, when an item files
            // itself (components/primitives/relay-field.tsx).
            // Kept mounted under the selection bar, so a half-typed line is
            // there when it comes back.
            <div className="m-field-under" inert={selectionUp}>
              <Omnibar
                variant="dock"
                captureRelay
                onAskBeacon={() => revealChat(true)}
                // ↵ adds to the tab the field is on (Kirby, 2026-12-21), and the
                // panel waits for the first letter (P1).
                addTo={dest}
                addDay={addDay}
                addDayWord={dayWord}
                panelOnType
                addDetails={details}
                onDetailsUsed={clearDetails}
                placeholder={`Add to ${dest === 'braindump' ? 'Braindump' : dayWord} or search`}
                capsule={{
                  leading: <PlusKey open={plusOpen} onToggle={() => setPlusOpen((o) => !o)} />,
                  mid: <DestChip dest={dest} dayWord={dayWord} onFlip={() => setDestFlip((f) => !f)} />,
                  enterKey: true,
                }}
              />
            </div>
          )}
          {selectionUp && <PhoneSelectionBar inBraindump={braindumpOpen} />}
        </div>

        <IconTabs
          activeTab={activeTab}
          showAsk={drawn}
          setupShown={setupPageShown(caps)}
        />
      </div>
    </div>
  );
}

/**
 * Whether a field in the dock has the caret (the capture field or Ask's
 * composer): the dock folds its tab row away while it does (K1). Read from
 * focusin/focusout on the dock, so it needs nothing from either field.
 */
export function useDockTyping(dockRef: React.RefObject<HTMLDivElement | null>) {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    const isField = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.matches('input, textarea') || t.isContentEditable);
    const onIn = (e: FocusEvent) => {
      if (isField(e.target)) setTyping(true);
    };
    const onOut = (e: FocusEvent) => {
      const next = e.relatedTarget;
      if (next instanceof Node && dock.contains(next) && isField(next)) return;
      setTyping(false);
    };
    dock.addEventListener('focusin', onIn);
    dock.addEventListener('focusout', onOut);
    if (isField(document.activeElement) && dock.contains(document.activeElement)) setTyping(true);
    return () => {
      dock.removeEventListener('focusin', onIn);
      dock.removeEventListener('focusout', onOut);
    };
  }, [dockRef]);
  return typing;
}

/**
 * Where the open field's ↵ adds, as a chip between its keys (O2, Kirby
 * 2026-12-25): "Today" or "Braindump". A tap sends this add to the other
 * place; the press keeps the caret, so the keyboard stays up.
 *
 * The flip is C4 (Kirby, 2026-12-26): the new icon spins in with a small
 * overshoot, the word fades in, and the chip's width eases to fit. The
 * glyph and word are keyed on the place so each flip replays the keyframes
 * (globals.css, `.m-field-chip [data-chip-in]`); nothing plays on mount.
 */
function DestChip({
  dest,
  dayWord,
  onFlip,
}: {
  dest: 'today' | 'braindump';
  /** The planner's day, as the field names it ("Today", "Friday", "Jan 5"). */
  dayWord: string;
  onFlip: () => void;
}) {
  const other = dest === 'today' ? 'Braindump' : dayWord;
  const word = dest === 'today' ? dayWord : 'Braindump';
  const ref = useRef<HTMLButtonElement>(null);
  const width = useRef<number | null>(null);
  const shown = useRef(dest);
  // Set by the first tap and kept, so a re-render mid-spin never strips it.
  const [spins, setSpins] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = width.current;
    if (shown.current !== dest && from !== null) {
      el.style.width = '';
      const to = el.offsetWidth;
      if (to !== from) {
        el.style.width = `${from}px`;
        void el.offsetWidth;
        el.style.width = `${to}px`;
      }
    }
    shown.current = dest;
    width.current = el.offsetWidth;
  }, [dest]);
  return (
    <button
      ref={ref}
      type="button"
      data-testid="omnibar-dest-chip"
      className="m-field-chip"
      aria-label={`Adds to ${word}. Tap to add to ${other} instead`}
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        setSpins(true);
        onFlip();
      }}
      onTransitionEnd={(e) => {
        if (e.propertyName === 'width' && e.currentTarget === e.target) e.currentTarget.style.width = '';
      }}
    >
      <span key={`g-${dest}`} data-chip-in={spins ? 'glyph' : undefined} className="inline-flex">
        {dest === 'today' ? (
          <TodayGlyph className="size-[14px]" />
        ) : (
          <BraindumpGlyph className="size-[14px]" />
        )}
      </span>
      <span key={`w-${dest}`} data-chip-in={spins ? 'word' : undefined}>
        {word}
      </span>
    </button>
  );
}

/**
 * Bar D's tabs on their own, for a page outside the shell's dock: the phone's
 * Search page (under its field) and Organize's page (`floating`, at the foot
 * on the frosted tray, where the dock's tabs sit on Today).
 */
export function PhoneTabs({ floating = false }: { floating?: boolean }) {
  const storedTab = useMobileNavStore((s) => s.activeTab);
  const { caps, drawn, reachable } = useAskTab();
  const activeTab = shownMobileTab(storedTab, reachable);
  const tabs = <IconTabs activeTab={activeTab} showAsk={drawn} setupShown={setupPageShown(caps)} />;
  if (!floating) return tabs;
  return (
    <div
      data-testid="phone-page-tabs"
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 isolate px-[var(--m-inset)] pt-2 pb-[var(--m-bar-bottom)]"
    >
      <span aria-hidden className="m-tray pointer-events-none absolute inset-x-0 bottom-0 z-0" />
      <div className="pointer-events-auto relative z-10">
        <FootSlot />
        {tabs}
      </div>
    </div>
  );
}

/**
 * Braindump · Today · Ask (Kirby, 2026-12-21, mock round 3 R2; the + key
 * left the row the same day, once the field was always shown):
 * label-less icons, Braindump on the left as on the desktop. The one on
 * screen sits on a soft plate. Ask is there only while a model answers or
 * needs fixing (the fix home); with no model connected the bar is two tabs,
 * and no AI copy. Search is no tab: the field finds and acts as you
 * type. Organize opens from the key at the top left of Today
 * (components/mobile/mobile-header.tsx). Braindump is a full page over
 * Today (`braindumpOpen`, components/mobile/braindump-sheet.tsx), so its
 * tab lights while it is open.
 *
 * `data-tour="mode-card"` is the onboarding tour's phone spotlight, kept from
 * the old dock's mode card so the tour's selector did not have to move.
 */
function IconTabs({
  activeTab,
  showAsk,
  setupShown,
}: {
  activeTab: 'today' | 'chat';
  showAsk: boolean;
  setupShown: boolean;
}) {
  const setActiveTab = useMobileNavStore((s) => s.setActiveTab);
  const dialog = useUIStore((s) => s.activeDialog?.type);
  const pathname = usePathname();
  const router = useRouter();
  // The bar is on Organize's page and on Search too (Kirby, 2026-12-15), so a
  // tab may be pressed away from the shell: every tab goes home to it.
  const onOrganizePage = pathname?.startsWith(ORGANIZE_PAGE) ?? false;
  const covered = dialog === 'organize' || dialog === 'launcher' || onOrganizePage;
  const goHome = () => {
    if (pathname !== '/') router.push('/');
  };
  const leaveCover = () => {
    const d = useUIStore.getState().activeDialog?.type;
    if (d === 'launcher' || d === 'organize') useUIStore.getState().closeDialog();
  };
  const braindumpOpen = useMobileNavStore((s) => s.braindumpOpen);
  const AskGlyph = setupShown ? AskMarkUnlitIcon : AskMarkIcon;
  // What is waiting on the user, on the Ask tab as on the desktop's Ask key;
  // Ask home lists it all.
  const { canChat } = useAICapabilities();
  const { open: waiting } = useNeedsYouCount();
  const selected: TabId | null = covered
    ? null
    : activeTab === 'chat'
      ? 'chat'
      : braindumpOpen
        ? 'braindump'
        : 'today';
  const go = (id: TabId) => {
    leaveCover();
    if (id === 'braindump') useMobileNavStore.getState().setBraindumpOpen(true);
    else setActiveTab(id);
    goHome();
  };

  // The plate: one soft tile under the tab on screen, sliding between tabs
  // (with a small overshoot) rather than jumping. Placed by measurement, so
  // the two-tab and three-tab rows need no sums; it appears in place the
  // first time, then moves. While a finger scrubs the bar it follows the
  // finger instead (`scrub`).
  const navRef = useRef<HTMLElement>(null);
  const plateRef = useRef<HTMLSpanElement>(null);
  const [scrubbed, setScrubbed] = useState<TabId | null>(null);
  // Bumped as a scrub lifts, so the plate is placed again even when the tab
  // under the finger is the one it already showed: it snaps from wherever
  // the finger left it onto that tab.
  const [lifts, setLifts] = useState(0);
  const shown = scrubbed ?? selected;
  useLayoutEffect(() => {
    const nav = navRef.current;
    const plate = plateRef.current;
    if (!nav || !plate) return;
    const place = () => {
      if (plate.hasAttribute('data-scrub')) return;
      const key = shown ? nav.querySelector<HTMLElement>(`[data-testid="mobile-tab-${shown}"]`) : null;
      if (!key) {
        plate.style.opacity = '0';
        return;
      }
      plate.style.opacity = '';
      plate.style.width = `${key.offsetWidth}px`;
      plate.style.height = `${key.offsetHeight}px`;
      plate.style.transform = `translate(${key.offsetLeft}px, ${key.offsetTop}px)`;
    };
    place();
    // Not sliding on the first frame: arrival is in place.
    requestAnimationFrame(() => plate.setAttribute('data-ready', ''));
    const ro = new ResizeObserver(place);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [shown, showAsk, lifts]);

  const scrub = useBarScrub(navRef, plateRef, (id) => setScrubbed(id), (id) => {
    setScrubbed(null);
    setLifts((n) => n + 1);
    if (id && id !== selected) go(id);
  });

  return (
    <nav
      ref={navRef}
      aria-label="Surfaces"
      data-tour="mode-card"
      data-testid="mobile-tab-pill"
      data-tabs={showAsk ? 3 : 2}
      data-surface={selected ?? undefined}
      {...scrub}
      className="m-tabs relative flex items-center justify-around px-3"
    >
      <span ref={plateRef} aria-hidden data-testid="mobile-tab-plate" className="m-tab-plate" />
      <TabKey
        id="braindump"
        label="Braindump"
        icon={<BraindumpGlyph className="size-5" />}
        selected={shown === 'braindump'}
        onClick={() => go('braindump')}
      />
      <TabKey
        id="today"
        label="Today"
        icon={<TodayGlyph className="size-5" />}
        selected={shown === 'today'}
        onClick={() => go('today')}
      />
      {showAsk && (
        <TabKey
          id="chat"
          label={setupShown ? 'Fix AI' : 'Ask'}
          icon={<AskGlyph className="size-[19px]" />}
          count={canChat ? waiting : 0}
          selected={shown === 'chat'}
          onClick={() => go('chat')}
        />
      )}
    </nav>
  );
}

type TabId = 'braindump' | 'today' | 'chat';

/** A key of the tab row; the item page's moves wear it too (components/mobile/item-foot.tsx). */
export const M_TAB_KEY =
  'm-tab relative z-[1] flex h-[38px] w-14 flex-none items-center justify-center rounded-[12px] transition-colors [-webkit-touch-callout:none]';

/**
 * Scrubbing the bar (Kirby's T2, 2026-12-21): a finger put down on the tab
 * row and slid along it carries the plate under the finger, lighting the tab
 * it is over; lifting there switches to it and the plate snaps onto that tab
 * (Kirby, 2026-12-21). A tap is still a tap (the move has to pass a few px
 * first). A sideways swipe on a page's open space changes tabs too
 * (hooks/use-tab-swipe.ts).
 */
function useBarScrub(
  navRef: React.RefObject<HTMLElement | null>,
  plateRef: React.RefObject<HTMLSpanElement | null>,
  onOver: (id: TabId | null) => void,
  onLift: (id: TabId | null) => void
) {
  const g = useRef<{ x: number; id: number; on: boolean; over: TabId | null } | null>(null);
  const justEnded = useRef(false);
  const tabs = () =>
    [...(navRef.current?.querySelectorAll<HTMLElement>('[data-tab]') ?? [])].filter(
      (t) => !(t as HTMLButtonElement).disabled
    );
  const end = (lift: boolean) => {
    const cur = g.current;
    g.current = null;
    const plate = plateRef.current;
    if (plate) plate.removeAttribute('data-scrub');
    if (!cur?.on) return;
    justEnded.current = true;
    onLift(lift ? cur.over : null);
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      justEnded.current = false;
      if (!e.isPrimary) return;
      g.current = { x: e.clientX, id: e.pointerId, on: false, over: null };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const cur = g.current;
      const nav = navRef.current;
      const plate = plateRef.current;
      if (!cur || e.pointerId !== cur.id || !nav || !plate) return;
      if (!cur.on) {
        if (Math.abs(e.clientX - cur.x) < 8) return;
        cur.on = true;
        try {
          nav.setPointerCapture(e.pointerId);
        } catch {
          // A pointer the browser has already let go of: nothing to capture.
        }
        plate.setAttribute('data-scrub', '');
      }
      const list = tabs();
      if (list.length === 0) return;
      const r = nav.getBoundingClientRect();
      const x = e.clientX - r.left;
      let best = list[0];
      for (const t of list) {
        if (Math.abs(t.offsetLeft + t.offsetWidth / 2 - x) < Math.abs(best.offsetLeft + best.offsetWidth / 2 - x)) best = t;
      }
      const lo = list[0].offsetLeft;
      const hi = list[list.length - 1].offsetLeft;
      const left = Math.max(lo, Math.min(hi, x - best.offsetWidth / 2));
      plate.style.opacity = '';
      plate.style.transform = `translate(${left}px, ${best.offsetTop}px)`;
      const id = best.dataset.tab as TabId;
      if (id !== cur.over) {
        cur.over = id;
        onOver(id);
      }
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    // A scrub ends in a lift, not a tap on the tab under the finger.
    onClickCapture: (e: React.MouseEvent) => {
      if (justEnded.current) {
        justEnded.current = false;
        e.stopPropagation();
        e.preventDefault();
      }
    },
  };
}

function TabKey({
  id,
  label,
  icon,
  selected,
  disabled = false,
  description,
  count = 0,
  onClick,
}: {
  id: string;
  /** The tab's name, said rather than shown: the bar is icons only. */
  label: string;
  icon: React.ReactNode;
  selected: boolean;
  disabled?: boolean;
  description?: string;
  /** What is waiting on the user, on the icon's corner (the Ask tab's). */
  count?: number;
  onClick: () => void;
}) {
  // The tab's own move as it fills in (app/globals.css, "The phone bar's
  // tabs"): only when it becomes the one on screen, never on first paint.
  const [go, setGo] = useState(false);
  const was = useRef(selected);
  useEffect(() => {
    if (selected && !was.current) setGo(true);
    was.current = selected;
  }, [selected]);
  useEffect(() => {
    if (!go) return;
    // The longest move (Search's swing) is 700ms; Ask's last tile starts late.
    const t = window.setTimeout(() => setGo(false), 760);
    return () => window.clearTimeout(t);
  }, [go]);
  return (
    <button
      type="button"
      data-testid={`mobile-tab-${id}`}
      data-tour={`tab-${id}`}
      data-tab={id}
      data-on={selected ? '' : undefined}
      data-tab-go={go ? '' : undefined}
      aria-label={label}
      aria-current={selected ? 'page' : undefined}
      aria-description={description}
      title={description}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        M_TAB_KEY,
        selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
        disabled && 'opacity-50'
      )}
    >
      <span className="relative" data-tab-move="">
        {icon}
        {count > 0 && (
          <span
            data-ask-count=""
            data-testid={`mobile-tab-${id}-count`}
            className="absolute -top-2 -right-3 grid place-items-center"
          >
            <span className="ask-count-disc grid h-[17px] min-w-[17px] place-items-center rounded-full px-1 text-[10px] leading-none font-semibold tabular-nums">
              {count > 9 ? '9+' : count}
            </span>
            <span className="sr-only">{` waiting on you`}</span>
          </span>
        )}
      </span>
    </button>
  );
}

/**
 * The Ask tab's box: the dock pill, bound to the top of the phone's Ask stack
 * (usePhoneComposerBinding), its text kept per binding and its focus taken
 * only on request (BoundComposer). The label is the dock's own row.
 */
function AskDockComposer() {
  const { binding, placeholder } = usePhoneComposerBinding();
  const wait = useAskWait();
  return (
    <>
      {/* The field says the waiting itself; a screen reader hears it here. */}
      <div role="status" data-testid="ask-wait" data-step={wait ?? undefined}>
        {wait === 'failed' ? (
          <p className="flex items-center gap-2 px-2 pb-2 text-sm text-foreground">
            {ASK_WAIT_COPY.failed}
            <button
              type="button"
              data-testid="ask-wait-retry"
              onClick={retryAskWait}
              // A plain underlined link (Kirby, 2026-12-23), padded out to a thumb's reach.
              className="-my-2 py-2 underline underline-offset-[3px] active:text-muted-foreground"
            >
              {ASK_WAIT_COPY.retry}
            </button>
          </p>
        ) : (
          wait && <span className="sr-only">{ASK_WAIT_COPY[wait]}</span>
        )}
      </div>
      <BoundComposer
        variant="dock"
        surface="phone"
        binding={binding}
        placeholder={placeholder}
        label={false}
        labelInField
        waiting={wait}
      />
    </>
  );
}
