'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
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
import { ORGANIZE_PAGE } from '@/lib/console-door';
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
import { BraindumpGlyph, TodayGlyph } from '@/components/mobile/tab-glyphs';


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
 *   2. The + key and label-less icon tabs, 12pt under the field (the Claude
 *      app's gap): Braindump, Today, Ask (IconTabs). The one on screen is a
 *      filled white glyph on a soft plate that slides between tabs, or
 *      follows a finger scrubbing the row. Ask is drawn only while a model
 *      answers (or one needs fixing); with no model connected nothing on the
 *      bar mentions AI. The row folds away while a field has the caret.
 *
 * On Today the field is tucked away at rest (Kirby, 2026-12-20, "make mobile
 * web feel native"): the bar is the slim tab row with a ring + key at its
 * front, the same at the top of the list as at the bottom, and adding stays
 * one tap. The + opens the field with the caret in it (and the keyboard up,
 * inside that tap); it tucks away again once you leave it empty. It stays
 * open while it holds text, so nothing you typed is ever hidden, and on the
 * Ask tab, where the field is Ask's composer, and while a dialog or the
 * catch-up card is up. Braindump tucks it as Today does, and ↵ adds to the
 * tab it was opened on: a task on today, or a braindump capture. Behind it,
 * the frosted tray from the bottom edge up (rows blur behind the field and
 * the tabs with no gap), shorter while tucked.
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
  // Today and Braindump both tuck the field (Braindump is a tab, Kirby
  // 2026-12-21); Ask's composer is always open.
  const tuckable = activeTab === 'today' && !dialogOpen && !catchUpHost;
  const folded = useFieldTuck(dockRef, tuckable);

  useToastAnchor(dockRef);
  useShellVar(dockRef, '--m-dock-h');

  // The field takes the keyboard: the tab row folds away under it in the
  // same motion and comes back as it drops (Kirby's K1, 2026-12-21), so only
  // the field and the keyboard move.
  const typing = useDockTyping(dockRef);

  return (
    <div
      ref={dockRef}
      data-testid="mobile-dock"
      // Floats over the view; `isolate` so the tray and the sunrise behind the
      // bar (z-0) sit under its rows (z-10) without leaving the dock.
      data-folded={folded.on ? '' : undefined}
      data-typing={typing ? '' : undefined}
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 isolate px-[var(--m-inset)] pt-2 pb-[var(--m-bar-bottom)]"
    >
      <span aria-hidden className="m-tray pointer-events-none absolute inset-x-0 bottom-0 z-0" />

      <div data-testid="mobile-bar-pull" className="pointer-events-auto relative z-10">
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
              // ↵ adds to the tab the field is on (Kirby, 2026-12-21), and the
              // panel waits for the first letter (P1).
              addTo={braindumpOpen ? 'braindump' : 'today'}
              panelOnType
              placeholder={braindumpOpen ? 'Add to Braindump' : 'Add to Today'}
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
          folded={folded.on && !chatBar}
          onAdd={() => {
            // On Ask the composer is always open: + puts the caret in it.
            if (chatBar) {
              useRailStore.getState().focusComposer();
              return;
            }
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
/**
 * Whether a field in the dock has the caret (the capture field or Ask's
 * composer): the dock folds its tab row away while it does (K1). Read from
 * focusin/focusout on the dock, so it needs nothing from either field.
 */
function useDockTyping(dockRef: React.RefObject<HTMLDivElement | null>) {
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
 * + · Braindump · Today · Ask (Kirby, 2026-12-21, mock round 3 R2):
 * label-less icons, Braindump on the left as on the desktop. The one on
 * screen sits on a soft plate. Ask is there only while a model answers or
 * needs fixing (the fix home); with no model connected the bar is + and two
 * tabs, and no AI copy. Search is no tab: the field finds and acts as you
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
  folded = false,
  onAdd,
}: {
  activeTab: 'today' | 'chat';
  showAsk: boolean;
  setupShown: boolean;
  /** The dock's field is tucked away: the + key is its plain ring. */
  folded?: boolean;
  onAdd?: () => void;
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
  }, [shown, showAsk]);

  const scrub = useBarScrub(navRef, plateRef, (id) => setScrubbed(id), (id) => {
    setScrubbed(null);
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
      {onAdd && <AddKey lit={!folded} onAdd={onAdd} />}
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

/**
 * Scrubbing the bar (Kirby's T2, 2026-12-21): a finger put down on the tab
 * row and slid along it carries the plate under the finger, lighting the tab
 * it is over; lifting there switches to it. A tap is still a tap (the move
 * has to pass a few px first), and the + key is never scrubbed onto. A
 * sideways swipe anywhere else on the screen never changes tabs.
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
      if (!e.isPrimary || (e.target as Element).closest('[data-testid="mobile-tab-add"]')) return;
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

/**
 * The + key at the front of the tab row (P5, a hairline ring, where the field
 * has P1's grey key). It is always there (Kirby, 2026-12-21, on Ask too).
 * While the field is open (`lit`) the ring melts away and the + goes bold
 * (Q3), so it reads as in use without taking the plate from the tab on
 * screen. Tucked, a tap opens the field with the caret in it; open, it tucks
 * an empty field away or puts the caret back. It never takes focus from the
 * field (mousedown is held), so a tap on it while typing is not read as
 * leaving the bar.
 * No aurora on it: that light means AI activity.
 */
function AddKey({ lit, onAdd }: { lit: boolean; onAdd: () => void }) {
  return (
    <span className="m-add-slot" data-shown="">
      <button
        type="button"
        data-testid="mobile-tab-add"
        aria-label={lit ? 'Put the field away' : 'Add'}
        aria-pressed={lit}
        data-lit={lit ? '' : undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onAdd}
        className="m-add-key flex size-8 items-center justify-center rounded-[10px] text-foreground"
      >
        <Plus className="size-[18px]" strokeWidth={lit ? 2.6 : 2} />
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
