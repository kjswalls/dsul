'use client';

import { create } from 'zustand';
import type { AICapabilities } from './ai-registry';
import type { TabPage } from './tab-swipe';

/**
 * Which surface the phone shell is showing, as the iPhone app lays them out
 * (memory/handoffs/mobile-web.md, round 3, which Kirby picked on 2026-10-13):
 * Today, and Ask while the AI gate offers it. Default is Today (glanceable on
 * open).
 *
 * Braindump is a tab in the bar again (Kirby, 2026-12-21), drawn as a full
 * page over Today (`braindumpOpen` below), so every door that opened the old
 * drawer opens the page. Organize opens from Today's top-left key and has no
 * tab; Search has none either (the field finds as you type).
 */
export type MobileTab = 'today' | 'chat';

/** The order the dock's tab pill shows the surfaces in. */
export const MOBILE_TAB_ORDER: MobileTab[] = ['today', 'chat'];

/**
 * What the onboarding tour and the palette ask the phone to show. `braindump`
 * is Today with the braindump sheet open over it; the other two are tabs.
 */
export type MobileSurface = 'braindump' | MobileTab;

/** The three answers of the AI gate (lib/ai-registry.ts) that decide the phone's Ask tab. */
export type ChatOffer = Pick<AICapabilities, 'canChat' | 'askInvite' | 'askFix'>;

/**
 * Whether the phone has an Ask tab at all: Ask while something answers, or in
 * its place the setup page ("Set up AI", `askInvite`) or the fix home
 * ("Fix AI", `askFix`). Never while the gate is unknown or failed, which
 * offers nothing (NO_AI), and never once the account has said No AI or this device turned chat off.
 */
export function chatOffered(c: ChatOffer): boolean {
  return c.canChat || c.askInvite || c.askFix;
}

/**
 * Whether the bar DRAWS the Ask tab: Ask, the fix home, or the gate's answer
 * still on its way (`pending`, the connection store's phase 'unknown'). The
 * tab is there from the first frame and leaves only once the server says
 * nothing answers (Kirby, 2026-12-22: "show the ask tab by default before the
 * check finishes"), so a slow status read no longer pops a tab in after the
 * bar has settled. A FAILED read is still pending (Kirby, 2026-12-23): it says
 * nothing about whether an AI is connected, so the tab stays and offers Try
 * again rather than dropping the person on Today unexplained. Ask's own page
 * shows meanwhile with its mark unlit, and its box holds what is sent
 * (lib/ask-wait.ts), so nothing reaches a model before the gate says yes.
 */
export function askTabDrawn(c: ChatOffer, pending: boolean): boolean {
  return c.canChat || c.askFix || pending;
}

/** The connection store's phases that still owe an answer: not asked yet, or asked and failed. */
export function askPending(phase: 'unknown' | 'ready' | 'error'): boolean {
  return phase !== 'ready';
}

/**
 * The `chat` tab holds the setup page or the fix home rather than Ask:
 * offered, and nothing answers. The rule the shell mounts that page by, and
 * the one the phone's palette runs ask before moving off `chat` to reach the
 * omnibar (the setup page keeps the dock's omnibar; Ask's composer takes its
 * place).
 */
export function setupPageShown(c: ChatOffer): boolean {
  return !c.canChat && (c.askInvite || c.askFix);
}

/**
 * The surfaces the phone can actually reach right now: MOBILE_TAB_ORDER
 * without `chat` while it is not offered (`chatOffered`, which callers pass).
 * The tab pill draws these, so a hidden Ask tab is never one tap away.
 */
export function mobileTabOrder(offered: boolean): MobileTab[] {
  return offered ? MOBILE_TAB_ORDER : MOBILE_TAB_ORDER.filter((t) => t !== 'chat');
}

/**
 * The surface the shell SHOWS for a stored `activeTab`. A `chat` that is no
 * longer offered (`chatOffered`) renders as Today in the same frame; the
 * shell's effect then moves the stored tab there too (once the gate has
 * answered), so the tab pill and the content never disagree about where you
 * are.
 */
export function shownMobileTab(activeTab: MobileTab, offered: boolean): MobileTab {
  return activeTab === 'chat' && !offered ? 'today' : activeTab;
}

interface MobileNavStore {
  activeTab: MobileTab;
  /**
   * Whether the Braindump page is up over Today (the bar's Braindump tab).
   * Closed by every tab change.
   */
  braindumpOpen: boolean;
  /**
   * A swipe between two tabs in flight (hooks/use-tab-swipe.ts), from the
   * finger claiming it until the pages have settled: both are drawn, side by
   * side, whichever one is current. Any other change of tab ends it.
   */
  swipe: { from: TabPage; to: TabPage } | null;
  /**
   * The page on screen was brought in by a swipe, so it skips the entrance a
   * tap gives it and the focus arriving takes. Held until the tab changes some
   * other way: dropping it sooner would play the entrance late.
   */
  swiped: boolean;
  setActiveTab: (tab: MobileTab) => void;
  setBraindumpOpen: (open: boolean) => void;
  beginSwipe: (from: TabPage, to: TabPage) => void;
  /** The swipe was let go on `to`: it is the tab now, still sliding home. */
  landSwipe: (to: TabPage) => void;
  endSwipe: () => void;
}

export const useMobileNavStore = create<MobileNavStore>((set) => ({
  activeTab: 'today',
  braindumpOpen: false,
  swipe: null,
  swiped: false,
  setActiveTab: (tab) =>
    set((s) => ({ activeTab: tab, braindumpOpen: false, swipe: null, swiped: s.swiped && s.activeTab === tab })),
  setBraindumpOpen: (open) =>
    set((s) =>
      open
        ? { activeTab: 'today', braindumpOpen: true, swipe: null, swiped: s.swiped && s.activeTab === 'today' }
        : { braindumpOpen: false, swipe: null }
    ),
  beginSwipe: (from, to) => set({ swipe: { from, to }, swiped: true }),
  landSwipe: (to) =>
    set({ activeTab: to === 'chat' ? 'chat' : 'today', braindumpOpen: to === 'braindump', swiped: true }),
  endSwipe: () => set({ swipe: null }),
}));

/**
 * Show a surface by name: the one door for callers that still think in the
 * old three surfaces (the onboarding tour, `goto.braindump`). `braindump`
 * opens the sheet over Today; the tabs close it.
 */
export function showMobileSurface(surface: MobileSurface): void {
  const nav = useMobileNavStore.getState();
  if (surface === 'braindump') nav.setBraindumpOpen(true);
  else nav.setActiveTab(surface);
}

/**
 * Whether the phone draws `page` right now: the one on screen, or either of
 * the two a swipe is moving. `activeTab` is the shown tab (shownMobileTab).
 */
export function tabPageDrawn(
  page: TabPage,
  s: { activeTab: MobileTab; braindumpOpen: boolean; swipe: MobileNavStore['swipe'] }
): boolean {
  if (s.swipe && (s.swipe.from === page || s.swipe.to === page)) return true;
  if (page === 'braindump') return s.activeTab === 'today' && s.braindumpOpen;
  return s.activeTab === page;
}
