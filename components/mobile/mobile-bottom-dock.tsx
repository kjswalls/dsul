'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import { useSwipeable, type SwipeEventData } from 'react-swipeable';
import { Plus } from 'lucide-react';
import { AskMarkIcon, AskMarkUnlitIcon } from '@/components/ai/ask-mark';
import { AnswererLabel, BoundComposer } from '@/components/ai/bound-composer';
import { ProposalCard, ProposalLookProvider } from '@/components/ai/proposal-card';
import { useNeedsYouCount } from '@/components/ai/needs-you/needs-you-badge';
import { Omnibar } from '@/components/sidebar/omnibar';
import { DockNoticesMobile } from '@/components/sidebar/dock-notices';
import { UndoStrip } from '@/components/notices/undo-strip';
import { useToastAnchor } from '@/hooks/use-toast-anchor';
import { useShellVar } from '@/hooks/use-shell-var';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { ORGANIZE_PAGE, useOpenConsole } from '@/lib/console-door';
import { useOrganizeEnabled } from '@/lib/extension-gates';
import {
  chatOffered,
  setupPageShown,
  shownMobileTab,
  useMobileNavStore,
} from '@/lib/mobile-nav-store';
import {
  revealChat,
  useChatCardHomeShown,
  useChatCardSurface,
  useChatHostCard,
  usePhoneComposerBinding,
} from '@/lib/open-chat';
import { phoneArrivalFocuses, useRailStore } from '@/lib/rail-store';
import { useUIStore } from '@/lib/ui-store';
import { cn } from '@/lib/utils';
import { OrganizeGlyph, SearchGlyph, TodayGlyph } from '@/components/mobile/tab-glyphs';

/** Copy shown when Organize is switched off; the key stays, inert, and says so. */
const ORGANIZE_OFF = 'Organize is off. Switch it on in Settings → Extensions';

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
 *   2. Four label-less icon tabs, 12pt under the field (the Claude app's
 *      gap): Today, Ask, Organize, Search. The one on screen is a filled
 *      white glyph on a soft plate that slides between tabs. Ask is drawn
 *      only while a model answers (or one needs fixing); with no model
 *      connected the bar has three tabs, centered, and nothing on it
 *      mentions AI.
 *
 * On Today the field is tucked away at rest (Kirby, 2026-12-20, "make mobile
 * web feel native"): the bar is the slim tab row with a ring + key at its
 * front, the same at the top of the list as at the bottom, and adding stays
 * one tap. The + opens the field with the caret in it (and the keyboard up,
 * inside that tap); it tucks away again once you leave it empty. It stays
 * open while it holds text, so nothing you typed is ever hidden, and on the
 * Ask tab, where the field is Ask's composer, and while the Braindump sheet,
 * a dialog or the catch-up card is up. Behind it, the frosted tray from the
 * bottom edge up (rows blur behind the field and the tabs with no gap),
 * shorter while tucked. The Braindump count moved to
 * the top-left key (components/mobile/mobile-header.tsx).
 *
 * The app's notice strip, the undo strip and the catch-up card stay above
 * the field on every tab, the one address they had in the old dock.
 * NOT overflow-hidden: the omnibar's results panel opens upward out of it.
 *
 * The dock publishes its own height as `--m-dock-h` on the shell, which the
 * views read to end their column above it (app/globals.css, [data-m-under]).
 */
export function MobileBottomDock() {
  const storedTab = useMobileNavStore((s) => s.activeTab);
  const dockRef = useRef<HTMLDivElement>(null);

  const caps = useAICapabilities();
  const { canChat } = caps;
  const offered = chatOffered(caps);
  const activeTab = shownMobileTab(storedTab, offered);
  /**
   * The chat tab, and only while something can answer. The shell shows the
   * setup page there while the gate offers it, or Today for a chat tab that
   * is not offered at all (components/shell/mobile-shell.tsx), so a composer
   * here would be a field that sends nowhere.
   */
  const chatBar = activeTab === 'chat' && canChat;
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
    const rail = useRailStore.getState();
    if (phoneArrivalFocuses(rail.stacks.phone)) rail.focusComposer();
  }, [chatBar, onSetupPage]);

  // Measured, not estimated: app/globals.css pins the mobile toast at
  // `--toast-bottom`, and this dock's height moves with the notice stack, the
  // safe-area inset and the chat composer's wrapping. The ref sits on the
  // OUTERMOST box so every one of those is inside what the ResizeObserver
  // watches.
  const braindumpOpen = useMobileNavStore((s) => s.braindumpOpen);
  const dialogOpen = useUIStore((s) => s.activeDialog != null);
  const tuckable = activeTab === 'today' && !braindumpOpen && !dialogOpen && !catchUpHost;
  const folded = useFieldTuck(dockRef, tuckable);

  useToastAnchor(dockRef);
  useShellVar(dockRef, '--m-dock-h');

  // A pull up from the bar opens the Braindump drawer (mobile overhaul phase
  // 3), on Today only. Not from a field holding text, where a vertical drag
  // is the caret's or the results panel's.
  const pullUp = useSwipeable({
    onSwipedUp: (e: SwipeEventData) => {
      if (activeTab !== 'today') return;
      const t = e.event.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) {
        if (t.value) return;
      }
      useMobileNavStore.getState().setBraindumpOpen(true);
    },
    trackMouse: false,
    delta: 30,
    preventScrollOnSwipe: false,
  });

  return (
    <div
      ref={dockRef}
      data-testid="mobile-dock"
      // Floats over the view; `isolate` so the tray and the sunrise behind the
      // bar (z-0) sit under its rows (z-10) without leaving the dock.
      data-folded={folded.on ? '' : undefined}
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 isolate px-[var(--m-inset)] pt-2 pb-[var(--m-bar-bottom)]"
    >
      <span aria-hidden className="m-tray pointer-events-none absolute inset-x-0 bottom-0 z-0" />

      <div {...pullUp} data-testid="mobile-bar-pull" className="pointer-events-auto relative z-10">
        {/* The notice and undo strips, above the bar on every tab, chat
            included: one voice with one address, so going quiet on the tab
            where the user is talking to the AI would put the two halves of the
            same conversation on different screens. */}
        <DockNoticesMobile />
        <UndoStrip className="mb-1.5" />

        {/* A plain overflow box, not ScrollArea: the Radix wrapper drops max-h.
            The margin lives on the box, which exists only while the card shows. */}
        {catchUpHost && (
          <div className="mb-1.5 max-h-[50vh] overflow-y-auto" data-testid="mobile-catch-up-host">
            <ProposalLookProvider look="rows">
              <ProposalCard surface={hostSurface} />
            </ProposalLookProvider>
          </div>
        )}

        <div
          // Focus handoff target for a row that dismisses itself under the
          // keyboard (lib/undo-strip-store.ts has the pattern).
          data-dock-surface
          data-testid="mobile-field-fold"
          // Tucked, the field's row closes to nothing (app/globals.css,
          // .m-field-fold) and takes no focus or taps.
          inert={folded.on}
          className="m-field-fold min-w-0"
        >
          {/* Clips only while tucked: open, the omnibar's results panel
              opens upward out of the field and must not be cut off. */}
          <div className="m-field-clip min-h-0">
          {chatBar ? (
            <AskDockComposer />
          ) : (
            // variant="dock" is explicit because the launcher (Search) mounts
            // the same component as variant="launcher", and the e2e helpers
            // select a shell by data-omnibar-variant. captureRelay: the relay
            // lives inside the field and is struck once, when an item files
            // itself (components/primitives/relay-field.tsx).
            <Omnibar
              variant="dock"
              captureRelay
              onAskBeacon={() => revealChat(true)}
              placeholder="Get it out of your head"
              capsule={{ leading: <PlusKey />, enterKey: true }}
            />
          )}
          </div>
        </div>
        {/* Who answers, under the bar on the Ask tab at every view: the
            capsule says "Ask" and a conversation's box says "Reply…", so this
            is the phone's one sign of it. */}
        {chatBar && <AnswererLabel className="mt-1 pl-[22px]" />}

        <IconTabs
          activeTab={activeTab}
          showAsk={canChat || caps.askFix}
          setupShown={setupPageShown(caps)}
          folded={folded.on}
          // On Today's capture bar the + key stays, tucked or open (Kirby,
          // 2026-12-20): a ring while tucked, filled while the field is open.
          addShown={activeTab === 'today' && !chatBar}
          onAdd={() => {
            const field = dockField(dockRef.current);
            // Open and empty, it tucks the field away again.
            if (!folded.on && folded.tuckable && (field?.value ?? '') === '') {
              folded.close();
              return;
            }
            // Open the field inside this tap, so focusing its input still
            // raises the keyboard on iOS.
            flushSync(() => folded.open());
            dockField(dockRef.current)?.focus();
          }}
        />
      </div>
    </div>
  );
}

/**
 * Whether the field is tucked away (`on`): at rest on Today, and again once
 * it is left empty. `open()` is the + key's. It tucks back when a finger
 * lands outside the dock or focus leaves it, unless the field holds text (a
 * tuck must never take what you were typing); a press inside the dock (the
 * results panel, the ↵ key) keeps it. A focus request from elsewhere (a
 * command's "focus the capture field", ui-store's omnibarFocusToken) opens it
 * first, since a tucked field is inert and takes no focus.
 */
function useFieldTuck(dockRef: React.RefObject<HTMLDivElement | null>, tuckable: boolean) {
  const [open, setOpen] = useState(false);
  // Off Today, or under the Braindump sheet, a dialog or the catch-up card,
  // the field shows whatever `open` says. Back where it may tuck, it opens
  // only for text it was left holding: a sheet closing must never hide what
  // you had typed behind the + key.
  const wasTuckable = useRef(tuckable);
  useLayoutEffect(() => {
    if (tuckable && !wasTuckable.current) setOpen((dockField(dockRef.current)?.value ?? '') !== '');
    wasTuckable.current = tuckable;
  }, [tuckable, dockRef]);

  useEffect(() => {
    const dock = dockRef.current;
    if (!tuckable || !open || !dock) return;
    const tuck = () => {
      const f = dockField(dock);
      if (f && f.value !== '') return;
      if (f && document.activeElement === f) f.blur();
      setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && dock.contains(e.target)) return;
      tuck();
    };
    const onOut = (e: FocusEvent) => {
      const next = e.relatedTarget;
      if (next instanceof Node && dock.contains(next)) return;
      tuck();
    };
    document.addEventListener('pointerdown', onDown, true);
    dock.addEventListener('focusout', onOut);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      dock.removeEventListener('focusout', onOut);
    };
  }, [tuckable, open, dockRef]);

  const focusToken = useUIStore((s) => s.omnibarFocusToken);
  const seenToken = useRef(focusToken);
  const tucked = tuckable && !open;
  const focusOnOpen = useRef(false);
  useEffect(() => {
    if (seenToken.current === focusToken) return;
    seenToken.current = focusToken;
    if (!tucked) return;
    focusOnOpen.current = true;
    setOpen(true);
  }, [focusToken, tucked]);
  useEffect(() => {
    if (!open || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    dockField(dockRef.current)?.focus();
  }, [open, dockRef]);

  const close = () => {
    const f = dockField(dockRef.current);
    if (f && f.value !== '') return;
    if (f && document.activeElement === f) f.blur();
    setOpen(false);
  };
  return { on: tucked, open: () => setOpen(true), close, tuckable };
}

function dockField(dock: HTMLElement | null): HTMLInputElement | null {
  return dock?.querySelector<HTMLInputElement>('[data-testid="omnibar-input"]') ?? null;
}

/**
 * The plain grey + key at the front of the field, its corners nested in the
 * field's (16 less the 7pt inset). Attachments land here in a later phase;
 * for now it is the field's own front, and a tap on it focuses the field
 * (pointer-events-none lets it fall through to the pill's focus handler).
 */
function PlusKey() {
  return (
    <span
      aria-hidden
      data-testid="mobile-plus-key"
      className="pointer-events-none flex size-[var(--m-field-key,36px)] flex-none items-center justify-center rounded-[var(--m-field-key-radius,9px)] bg-surface-3 text-foreground"
    >
      <Plus className="size-[18px]" strokeWidth={2} />
    </span>
  );
}

/**
 * Bar D's tabs on their own, for a page outside the shell's dock: the phone's
 * Search page (under its field) and Organize's page (`floating`, at the foot
 * on the frosted tray, where the dock's tabs sit on Today).
 */
export function PhoneTabs({ floating = false }: { floating?: boolean }) {
  const storedTab = useMobileNavStore((s) => s.activeTab);
  const caps = useAICapabilities();
  const activeTab = shownMobileTab(storedTab, chatOffered(caps));
  const tabs = <IconTabs activeTab={activeTab} showAsk={caps.canChat || caps.askFix} setupShown={setupPageShown(caps)} />;
  if (!floating) return tabs;
  return (
    <div
      data-testid="phone-page-tabs"
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 isolate px-[var(--m-inset)] pt-2 pb-[var(--m-bar-bottom)]"
    >
      <span aria-hidden className="m-tray pointer-events-none absolute inset-x-0 bottom-0 z-0" />
      <div className="pointer-events-auto relative z-10">{tabs}</div>
    </div>
  );
}

/**
 * Today · Ask · Organize · Search, label-less icons. The one on screen sits on
 * a soft plate. Ask is there only while a model answers or needs fixing (the
 * fix home); with no model connected there are three tabs, centered, and no AI
 * copy. Organize opens the Organize console; while its extension is off the
 * key stays, inert, and says why. Search opens the ⌘K launcher.
 *
 * `data-tour="mode-card"` is the onboarding tour's phone spotlight, kept from
 * the old dock's mode card so the tour's selector did not have to move.
 */
function IconTabs({
  activeTab,
  showAsk,
  setupShown,
  folded = false,
  addShown = false,
  onAdd,
}: {
  activeTab: 'today' | 'chat';
  showAsk: boolean;
  setupShown: boolean;
  /** The dock's field is tucked away: the + key stands at the front of the row. */
  folded?: boolean;
  /** The + key stands at the front of the row (Today's capture bar). */
  addShown?: boolean;
  onAdd?: () => void;
}) {
  const setActiveTab = useMobileNavStore((s) => s.setActiveTab);
  const organizeOn = useOrganizeEnabled();
  const dialog = useUIStore((s) => s.activeDialog?.type);
  const pathname = usePathname();
  const router = useRouter();
  // The bar is on Organize's page and on Search too (Kirby, 2026-12-15), so a
  // tab may be pressed away from the shell: Today and Ask go home to it,
  // Search opens the launcher there (it lives in the planner's shell).
  const onOrganizePage = pathname?.startsWith(ORGANIZE_PAGE) ?? false;
  const organizeOpen = dialog === 'organize' || onOrganizePage;
  const searchOpen = dialog === 'launcher';
  const openConsole = useOpenConsole();
  const goHome = () => {
    if (pathname !== '/') router.push('/');
  };
  const leaveSearch = () => {
    if (searchOpen) useUIStore.getState().closeDialog();
  };
  const toTab = (tab: 'today' | 'chat') => {
    leaveSearch();
    setActiveTab(tab);
    goHome();
  };
  // What the bar reports as the surface on screen: the braindump sheet
  // counts, since it covers Today's view while it is open.
  const braindumpOpen = useMobileNavStore((s) => s.braindumpOpen);
  const AskGlyph = setupShown ? AskMarkUnlitIcon : AskMarkIcon;
  // What is waiting on the user, on the Ask tab as on the desktop's Ask key;
  // Ask home lists it all.
  const { canChat } = useAICapabilities();
  const { open: waiting } = useNeedsYouCount();
  const covered = organizeOpen || searchOpen;
  const selected = searchOpen
    ? 'search'
    : organizeOpen
      ? 'organize'
      : activeTab === 'chat'
        ? 'chat'
        : 'today';

  // The plate: one soft tile under the tab on screen, sliding between tabs
  // (with a small overshoot) rather than jumping. Placed by measurement, so
  // the three-tab and four-tab rows and the tucked row's + key need no sums;
  // it appears in place the first time, then moves.
  const navRef = useRef<HTMLElement>(null);
  const plateRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    const plate = plateRef.current;
    if (!nav || !plate) return;
    const place = () => {
      const key = nav.querySelector<HTMLElement>(`[data-testid="mobile-tab-${selected}"]`);
      if (!key) return;
      plate.style.width = `${key.offsetWidth}px`;
      plate.style.height = `${key.offsetHeight}px`;
      plate.style.transform = `translate(${key.offsetLeft}px, ${key.offsetTop}px)`;
    };
    place();
    // Not sliding on the first frame: arrival is in place.
    requestAnimationFrame(() => plate.setAttribute('data-ready', ''));
    const ro = new ResizeObserver(place);
    ro.observe(nav);
    // The + key's slide moves every tab across: follow it to its end.
    nav.addEventListener('transitionend', place);
    return () => {
      ro.disconnect();
      nav.removeEventListener('transitionend', place);
    };
  }, [selected, showAsk, folded, addShown]);

  return (
    <nav
      ref={navRef}
      aria-label="Surfaces"
      data-tour="mode-card"
      data-testid="mobile-tab-pill"
      data-tabs={showAsk ? 4 : 3}
      data-surface={braindumpOpen && activeTab === 'today' ? 'braindump' : activeTab}
      className={cn(
        'm-tabs relative flex items-center',
        showAsk || addShown ? 'justify-around px-3' : 'justify-center gap-[34px]'
      )}
    >
      <span ref={plateRef} aria-hidden data-testid="mobile-tab-plate" className="m-tab-plate" />
      {onAdd && <AddKey shown={addShown} lit={addShown && !folded} onAdd={onAdd} />}
      <TabKey
        id="today"
        label="Today"
        icon={<TodayGlyph className="size-5" />}
        selected={activeTab === 'today' && !covered}
        onClick={() => toTab('today')}
      />
      {showAsk && (
        <TabKey
          id="chat"
          label={setupShown ? 'Fix AI' : 'Ask'}
          icon={<AskGlyph className="size-[19px]" />}
          count={canChat ? waiting : 0}
          selected={activeTab === 'chat' && !covered}
          onClick={() => toTab('chat')}
        />
      )}
      <TabKey
        id="organize"
        label="Organize"
        icon={<OrganizeGlyph className="size-5" />}
        selected={organizeOpen}
        disabled={!organizeOn}
        description={organizeOn ? undefined : ORGANIZE_OFF}
        onClick={() => {
          if (onOrganizePage) return;
          leaveSearch();
          openConsole({ section: 'projects' });
        }}
      />
      <TabKey
        id="search"
        label="Search and commands"
        icon={<SearchGlyph className="size-5" />}
        selected={searchOpen}
        onClick={() => {
          if (searchOpen) return;
          useUIStore.getState().openDialog({ type: 'launcher' });
          goHome();
        }}
      />
    </nav>
  );
}

/**
 * The + key at the front of the tab row (Kirby's pick, 2026-12-19: P5, a
 * hairline ring, where the field has P1's grey key). It stands there on
 * Today's capture bar: a ring while the field is tucked away, filled while
 * it is open (`lit`, Kirby 2026-12-20, as a current tab's glyph fills). A tap
 * opens the field with the caret in it; lit, it tucks an empty field away.
 * It never takes focus from the field (mousedown is held), so a tap on it
 * while typing is not read as leaving the bar.
 * No aurora on it: that light means AI activity.
 */
function AddKey({ shown, lit, onAdd }: { shown: boolean; lit: boolean; onAdd: () => void }) {
  return (
    <span className="m-add-slot" data-shown={shown ? '' : undefined}>
      <button
        type="button"
        data-testid="mobile-tab-add"
        aria-label={lit ? 'Put the field away' : 'Add'}
        aria-pressed={shown ? lit : undefined}
        tabIndex={shown ? 0 : -1}
        aria-hidden={shown ? undefined : true}
        data-lit={lit ? '' : undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onAdd}
        className="m-add-key flex size-8 items-center justify-center rounded-[10px] text-foreground"
      >
        <Plus className="size-[18px]" strokeWidth={2} />
      </button>
    </span>
  );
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
        'm-tab relative z-[1] flex h-[38px] w-14 flex-none items-center justify-center rounded-[12px] transition-colors [-webkit-touch-callout:none]',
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
  return <BoundComposer variant="dock" surface="phone" binding={binding} placeholder={placeholder} label={false} />;
}
