'use client';

import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useSwipeable, type SwipeEventData } from 'react-swipeable';

import { UserProfileDropdown } from '@/components/planner/user-profile-dropdown';
import { AvatarKey, MobileHeader } from '@/components/mobile/mobile-header';
import { MobileBottomDock } from '@/components/mobile/mobile-bottom-dock';
import { MobileViewRouter } from '@/components/mobile/mobile-view-router';
import { AskTab } from '@/components/mobile/ask-tab';
import { SetupTab } from '@/components/mobile/setup-tab';
import { ScheduleSheet } from '@/components/mobile/schedule-sheet';
import { BraindumpSheet } from '@/components/mobile/braindump-sheet';
import { ModSheet } from '@/components/mods/mod-sheet';
import { PeekOverlay } from '@/components/mobile/peek-overlay';
import { PickDaySheet } from '@/components/mobile/pick-day-sheet';
import { PhoneHints } from '@/components/mobile/phone-hints';
import { setPhoneHoldMode } from '@/lib/dnd/hold-touch-sensor';
import { usePeekStore } from '@/lib/peek-store';
import { useDragJump } from '@/hooks/use-drag-jump';
import { useSafariBarLift } from '@/hooks/use-safari-bar-lift';
import { browserStores, countVisit } from '@/lib/phone-web';
import { setModSheetHost } from '@/lib/mods/ui/open-panel';
import { PlannerSyncLine } from '@/components/shell/planner-sync-line';
import { PreviewReplayLine } from '@/components/shell/preview-replay-line';
import {
  chatOffered,
  setupPageShown,
  shownMobileTab,
  useMobileNavStore,
} from '@/lib/mobile-nav-store';
import { useUIStore } from '@/lib/ui-store';
import { useViewStore } from '@/lib/view-store';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { useRailStore } from '@/lib/rail-store';
import { rowSwipeActive, closeAllRowSwipes } from '@/lib/row-swipe';
import { SectionBoundary } from '@/components/primitives/section-boundary';
import { cn } from '@/lib/utils';
import { PAGE_SCROLL_ATTR, pageScrollIsUsers } from '@/lib/phone-page-scroll';
import { phoneView } from '@/lib/phone-today';
import { isStandaloneHere } from '@/lib/reminders/reach';

/**
 * The shell's height while a soft keyboard is up.
 *
 * `100dvh` is the LAYOUT viewport, which the keyboard does not shrink on iOS and
 * shrinks only under `interactive-widget=resizes-content` on Android — so a
 * bottom-docked input is the first thing the keyboard covers, and a shell that
 * cannot scroll has no way to bring it back. Clamping the column to the VISUAL
 * viewport lands the dock on top of the keyboard instead, for the omnibar and
 * the chat composer alike.
 *
 * The 120px floor is what separates a keyboard from a URL bar: Safari's chrome
 * costs the visual viewport ~60–90px whenever it is expanded, and reacting to
 * that would resize the shell every time the page is scrolled up.
 *
 * The occlusion is measured against `vv.height * vv.scale`, not `vv.height`:
 * pinch-zoom shrinks the visual viewport by the scale factor for a reason that
 * has nothing to do with anything covering it, and iOS Safari has ignored
 * `maximum-scale` for pinch since iOS 10 (app/layout.tsx asks anyway). Raw
 * heights made a 1.2× pinch read as a 133px keyboard and collapsed the whole
 * column — header, content and dock — into the top half of the screen, taking
 * DaySchedule's derived hour height down with it.
 */
function useKeyboardSafeHeight(): number | null {
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () =>
      setHeight(window.innerHeight - vv.height * vv.scale > 120 ? vv.height : null);
    sync();
    vv.addEventListener('resize', sync);
    return () => vv.removeEventListener('resize', sync);
  }, []);

  return height;
}

/**
 * A browser tab on a touch screen: the one place the page scrolls instead of
 * the box (lib/phone-page-scroll.ts). Not installed (no browser bar to
 * shrink), and not a narrow desktop window or the desktop app, which have no
 * bar that folds and would trade the box for a page scrollbar. False on the
 * server, so the first paint is the box.
 */
function useBrowserTabOnTouch(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () =>
      !isStandaloneHere() &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches &&
      // The page's column clips sideways with overflow: clip; a browser
      // without it (iOS 15) would turn every box into a scroller that never
      // scrolls and lose the sticky heads, so it keeps the box.
      typeof CSS !== 'undefined' &&
      CSS.supports('overflow-x', 'clip'),
    () => false
  );
}
const noSubscribe = () => () => {};

/**
 * Today scrolls the page instead of a box (lib/phone-page-scroll.ts): stamps
 * <html> while `on`, and carries where the view stood across a switch either
 * way (the keyboard coming up, the braindump sheet opening), so the rows stay
 * where they were. A new view (another tab, layout or scope) starts at its
 * top, as a fresh box would. A page scroll a sheet or a field's focus made
 * is not where the view stood (pageScrollIsUsers).
 */
function usePageScroll(on: boolean, view: string) {
  const lastY = useRef(0);
  const lastView = useRef(view);
  useEffect(() => {
    const onScroll = (e: Event) => {
      const el = e.target;
      if (el === document) {
        if (document.documentElement.hasAttribute(PAGE_SCROLL_ATTR) && pageScrollIsUsers()) {
          lastY.current = window.scrollY;
        }
      } else if (
        el instanceof HTMLElement &&
        !document.documentElement.hasAttribute(PAGE_SCROLL_ATTR) &&
        el.matches('[data-m-view] [data-slot="scroll-area-viewport"]')
      ) {
        lastY.current = el.scrollTop;
      }
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);
  useLayoutEffect(() => {
    if (lastView.current !== view) {
      lastView.current = view;
      lastY.current = 0;
    }
    const y = Math.max(0, lastY.current);
    if (on) {
      document.documentElement.setAttribute(PAGE_SCROLL_ATTR, '');
      window.scrollTo(0, y);
    } else {
      const port = document.querySelector<HTMLElement>('[data-m-view] [data-slot="scroll-area-viewport"]');
      if (port) port.scrollTop = y;
    }
    return () => document.documentElement.removeAttribute(PAGE_SCROLL_ATTR);
  }, [on, view]);
}

/**
 * Whether a swipe began inside something that scrolls sideways (a reply's
 * code block: chat-transcript.tsx's `[&_pre]:overflow-x-auto`). That drag is
 * the box's own scroll, and is not also Back or a tab change: swiping a long
 * line back into view must not pop the conversation it is in. Read off the
 * box as laid out, so one that fits its content takes the swipe as usual.
 */
function startedInSideScroller(e: SwipeEventData | undefined): boolean {
  let el = e?.event.target instanceof Element ? e.event.target : null;
  while (el && el !== document.body) {
    if (el.scrollWidth > el.clientWidth) {
      const x = getComputedStyle(el).overflowX;
      if (x === 'auto' || x === 'scroll') return true;
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * Mobile layout: the iPhone app's chrome around the web's own views (the
 * mobile overhaul's shell, phase 1, spec in
 * /mnt/project-files/handoffs/mobile-overhaul-build.md). On Today the view is
 * the whole screen and scrolls under two floating layers: the header (the K5
 * Braindump and avatar keys and the title, components/mobile/mobile-header.tsx)
 * and bar D (the field over the icon tabs, on a frosted tray with the sunrise
 * behind it, components/mobile/mobile-bottom-dock.tsx). Braindump is a sheet
 * over Today (components/mobile/braindump-sheet.tsx), opened from the
 * top-left key, not a tab. The spacing and corner numbers are tokens on this
 * element (app/globals.css, `.mobile-ground`).
 *
 * Ask is there while the AI gate offers it (lib/ai-registry.ts): Ask while
 * something answers, and in its place the setup page or the fix home
 * (components/mobile/setup-tab.tsx) while the gate invites or offers the fix.
 * Surfaces reuse the desktop primitives (DayBuckets/DayList/DaySchedule via
 * MobileViewRouter, the rail's Ask views via AskTab, the setup column's
 * pieces via SetupTab, the shared Braindump in the sheet). Rendered under the
 * shell's single DndContext, so items stay draggable, braindump to hour
 * included.
 *
 * There is no swipe between tabs any more: it fought the browser's own edge
 * swipe and the rows' swipe actions. Inside Ask a swipe right is still Back.
 *
 * Content sits directly on the paper backdrop; the keyed cross-fade box below
 * carries the layout duties (min-h-0 / flex-1 / overflow-hidden, so each
 * view's own full-height ScrollArea has something to be full-height OF).
 */
export const MobileShell = memo(function MobileShell() {
  const storedTab = useMobileNavStore((s) => s.activeTab);
  const openDialog = useUIStore((s) => s.openDialog);
  const shellHeight = useKeyboardSafeHeight();
  const browserTab = useBrowserTabOnTouch();
  // In a Safari tab, bar D sits above Safari's floating bar (phase 7).
  const groundRef = useRef<HTMLDivElement>(null);
  useSafariBarLift(groundRef);
  // One visit per browser session, device-local: the home-screen hint on
  // Today waits for the third (lib/phone-web.ts, home-screen-hint.tsx).
  useEffect(() => {
    const { local, session } = browserStores();
    countVisit(local, session);
  }, []);
  const density = useViewStore((s) => s.phoneDensity);
  const caps = useAICapabilities();
  const { known, canChat } = caps;
  const offered = chatOffered(caps);
  // Offered and nothing answers: the chat tab hosts the setup page (or the
  // fix home), which is not Ask and wears none of Ask's markers.
  const setupShown = setupPageShown(caps);

  /**
   * The chat tab exists only while the gate offers it: Ask, or the setup page
   * or the fix home in Ask's place. A key that stops working therefore keeps
   * the tab, and the conversation on it turns into the fix home in place, its
   * stack and draft kept for when the fix lands. A tab the user was on when
   * nothing is offered any more (No AI chosen, chat turned off here, a sign-in
   * as someone without AI) renders as Today in the SAME frame — this value —
   * and the effect below moves the stored tab there once the gate has
   * actually answered. Not while it is unknown: a session start is not news
   * that chat went away, and the store's tab is the user's place.
   */
  const activeTab = shownMobileTab(storedTab, offered);
  useEffect(() => {
    if (known && !offered && storedTab === 'chat') {
      useMobileNavStore.getState().setActiveTab('today');
    }
  }, [known, offered, storedTab]);

  // In a browser tab, Today scrolls the page so Edge and Safari can shrink
  // their bars (lib/phone-page-scroll.ts). Touch only, not installed, not with the
  // keyboard up or the braindump sheet open, and not on Week × Schedule.
  const braindumpOpen = useMobileNavStore((s) => s.braindumpOpen);
  const storedScope = useViewStore((s) => s.scope);
  const storedLayout = useViewStore((s) => s.layout);
  const drawn = phoneView(storedScope, storedLayout);
  const pageScroll =
    browserTab &&
    activeTab === 'today' &&
    shellHeight === null &&
    !braindumpOpen &&
    !(drawn.scope === 'week' && drawn.layout === 'schedule');
  usePageScroll(pageScroll, `${activeTab}:${drawn.scope}:${drawn.layout}`);

  // Close any open row swipe-actions, and a peek, when switching tabs.
  useEffect(() => {
    closeAllRowSwipes();
    usePeekStore.getState().close();
  }, [activeTab]);

  // On the phone a touch hold arms a drag and a move starts it, so a still
  // hold can open the peek instead (lib/dnd/hold-touch-sensor.ts).
  useEffect(() => setPhoneHoldMode(true), []);

  // A row dragged over a Buckets part tab opens that part (hooks/use-drag-jump.ts).
  useDragJump(activeTab === 'today');

  // A mod's panel opens in this shell's sheet while it is mounted, never in
  // the desktop rail (lib/mods/ui/open-panel.ts).
  useEffect(() => setModSheetHost(), []);

  // Inside Ask, a swipe right is Back: a conversation or an item pops to what
  // it was opened from (the iOS edge-swipe, and the one gesture the capsule's
  // ‹ answers on a screen with no hardware back). Only while Ask is what
  // shows: on the setup page or the fix home the stack is under a page that
  // has no Back. Tabs are no longer a swipe apart.
  const swipeHandlers = useSwipeable({
    onSwipedRight: (e?: SwipeEventData) => {
      if (rowSwipeActive.current || startedInSideScroller(e)) return;
      const rail = useRailStore.getState();
      if (activeTab === 'chat' && canChat && rail.stacks.phone.length > 0) rail.back('phone');
    },
    trackMouse: false,
    delta: 50,
    preventScrollOnSwipe: false,
  });

  /**
   * The one user menu for Ask, or the setup page in its place, whose header is
   * a capsule rather than Today's top row. Today has no user menu: its
   * avatar key goes to Settings (mobile-header.tsx), so at most one menu is
   * in the tree at a time — which is also the contract `waitForAppReady`
   * leans on when it looks up "User menu" (or the avatar key) without
   * disambiguating.
   */
  const userMenu = (
    // The avatar is sized down to 24px for the capsule, which is 13px shorter
    // than the Today card: the shared trigger's 32px leaves 2.5px of clearance
    // in a 37px pill and its hover ring eats even that, where both artboards
    // (BraindumpTab.dc.html, ChatTab.dc.html) draw 24. The BUTTON stays at 28,
    // so the drawn size matches the artboard and the touch target matches its
    // row-mates: braindump.tsx grew the display menu, the organize button and
    // the add button to 28px for this row precisely because it is aimed at with
    // a thumb, and this is the only route to Settings on either tab. Done from
    // the mount, as the header's DisplayMenu wrapper is, so the desktop trigger
    // and the Today card's copy keep the default.
    <span className="flex [&>button]:size-7 [&_[data-slot=avatar]]:size-6">
      <UserProfileDropdown
        settingsHref="/settings"
        onOpenBugReport={() => openDialog({ type: 'bug-report' })}
      />
    </span>
  );

  return (
    <div
      ref={groundRef}
      // mobile-ground: the CSS half of the --canvas alias below. A token whose
      // value was already color-mixed on <html> cannot see an inline override
      // here, so the two --bkt-tray* tokens are re-cut against this element in
      // app/globals.css instead. Class, not inline style, because they only
      // move in dark mode.
      className="mobile-ground relative flex flex-col bg-background md:hidden"
      // Compact rows (app/globals.css), the layout capsule's menu's choice.
      data-density={density}
      style={{
        // When the page scrolls the shell grows with the view instead
        // (app/globals.css, [data-m-page-scroll]).
        height: pageScroll ? undefined : shellHeight ? `${shellHeight}px` : '100dvh',
        // `--canvas` means "the surface the views are painted on", and with the
        // panel gone that surface IS the paper backdrop here. It is not a
        // cosmetic alias: a dozen marks under this tree paint a 1px halo or an
        // opaque cover in it so they read as sitting ON the view — the
        // schedule's beads and lane caps, the swipe-row's sliding face. In
        // light mode canvas and paper are within 0.01 L and nothing showed;
        // dark mode puts them 0.04 apart, which is a visible lighter ring
        // around every bead and a lighter strip behind every swiped row. Scoped
        // to this shell, so the desktop canvas keeps its own value.
        //
        // It is not the answer for Buckets, and no alias could be: rows there
        // sit on a bucket CARD (`--bkt-card` = surface-2), which is a different
        // colour again. SwipeRow stopped naming a ground for that reason — its
        // face is transparent now and reads whatever is under it — so nothing
        // below this line depends on --canvas being the right colour for every
        // surface in the shell at once.
        ['--canvas' as string]: 'var(--background)',
      }}
    >
      {/* Today's header floats over the view (the K5 keys and the title,
          components/mobile/mobile-header.tsx), which scrolls under it. Ask and
          the setup page bring their own header, in flow, under the inset. */}
      {activeTab === 'today' ? <MobileHeader settingsHref="/settings" /> : <div className="pt-safe flex-none" />}

      {/* The past-due pill used to sit here, mounted on Today only — which is
          also what made it a per-tab surface with a single global open flag, and
          the source of a drawer that could open on a tab it wasn't rendered on.
          It is a line in the bottom dock now
          (components/sidebar/dock-notices.tsx), which is mounted on every tab
          except Chat, so Braindump and Chat gained a voice they never had and
          Today got its 38px of content back. The waiting line itself has since
          gone (ghost rows phase 2): the leftovers fold at the top of Today
          holds the pile. */}

      <div
        // On Today the view is the whole screen and scrolls under the header
        // and the bar (`data-m-under`: app/globals.css starts its column under
        // the title and ends it above the bar). Ask and the setup page end
        // above the bar instead.
        data-m-under={activeTab === 'today' ? '' : undefined}
        className={cn(
          'relative flex min-h-0 flex-1 flex-col overflow-hidden',
          activeTab !== 'today' && 'pb-[var(--m-dock-h,132px)]'
        )}
        {...swipeHandlers}
      >
        {/* The braindump sheet, over Today's view and above the dock, so
            the capture bar, its count and the tabs stay in reach while it is
            open (components/mobile/braindump-sheet.tsx). */}
        <BraindumpSheet />

        {/* The look-only preview's sync line (planner-sync-line.tsx), along the
            content's top edge under the header card. Here, outside the keyed
            tab below, so a tab change neither remounts it nor fades it. */}
        <PlannerSyncLine
          className={cn(
            'm-pin absolute inset-x-6 z-[5]',
            activeTab === 'today' ? 'top-[calc(var(--m-content-top)-6px)]' : 'top-0'
          )}
        />
        <PreviewReplayLine
          className={cn('m-pin absolute inset-x-0 z-[6]', activeTab === 'today' ? 'top-[calc(var(--m-content-top)+4px)]' : 'top-2')}
        />

        {/* Keyed on activeTab → a soft cross-fade on tab change (auto-disabled
            under [data-reduce-motion]). Not into Ask: its home carries the lime
            accent (a run come back), which never fades through a parent's
            opacity (CLAUDE.md), and AskTab slides its own views instead. The
            setup page in Ask's place has nothing lime, so it fades as the
            others do; when it turns into Ask the key holds (`chat` either way),
            nothing remounts, and the class is gone in the same commit that
            mounts Ask. */}
        <div
          key={activeTab}
          // The view's own column, which the page scrolls in a browser tab.
          data-m-view=""
          className={cn(
            'flex min-h-0 flex-1 flex-col overflow-hidden',
            (activeTab !== 'chat' || setupShown) && 'animate-in fade-in-0 duration-200'
          )}
        >
          {/* One boundary per tab body (#74): this div is keyed by the tab, so
              switching tabs remounts it and clears a caught error. The dock
              below stays up either way. */}
          <SectionBoundary label={activeTab === 'chat' ? 'chat' : 'day'}>
          {activeTab === 'chat' && canChat && <AskTab headerAccessory={<AvatarKey href="/settings" />} />}
          {activeTab === 'chat' && setupShown && <SetupTab headerAccessory={userMenu} />}

          {/* Straight onto the paper. `canvas-container` already narrows its
              2rem desktop gutter to the artboards' 14px under 768px, so the
              views need nothing from the shell but height. */}
          {activeTab === 'today' && <MobileViewRouter />}
          </SectionBoundary>
        </div>
      </div>

      <MobileBottomDock />

      {/* The one-time hints above the bar (lib/phone-hints.ts), each once,
          never before the first-run tour is done. */}
      <PhoneHints />

      {/* The long-hold peek, over everything in the shell, the bar included. */}
      <PeekOverlay />

      <ScheduleSheet />
      <PickDaySheet />
      <ModSheet />
    </div>
  );
});
