import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { useUIStore } from '@/lib/ui-store';

/**
 * The phone's top row (the mobile overhaul's K5 keys, phase 1): the Braindump
 * key, the title that opens E2, the title menu (phase 2: the week strip, Day
 * or Week, the layouts, the rows, Display… and Go to date), and the avatar
 * key that goes to Settings.
 *
 * Render-and-write tests for the same reason the display-menu ones are: the
 * risk here is in the WIRING. The title carries the machine-readable date
 * tests/e2e/helpers/app.ts navigates by, and the title menu has to both
 * READ and WRITE the layout and the row size, which a props-level test of an
 * icon would pass with either half wrong.
 */

// The Display menu picks its sheet off this; the phone's tests turn it on.
const touch = vi.hoisted(() => ({ current: false }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => touch.current }));

vi.mock('@/lib/db', () => ({
  fetchItems: vi.fn(async () => []),
  fetchProjects: vi.fn(async () => []),
  fetchItemTypes: vi.fn(async () => []),
  fetchRoutines: vi.fn(async () => []),
  fetchSeasons: vi.fn(async () => []),
  fetchGoals: vi.fn(async () => []),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({
  createClient: vi.fn(() => ({
    auth: {
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  })),
}));
// The header renders UserProfileDropdown, which calls useRouter — outside a
// Next tree that throws "invariant expected app router to be mounted".
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

import { MobileHeader } from '@/components/mobile/mobile-header';
import { UserProfileDropdown } from '@/components/planner/user-profile-dropdown';
import { usePlannerStore } from '@/lib/planner-store';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { useViewStore } from '@/lib/view-store';
import {
  seedAI,
  AI_HIDDEN,
  CONNECTED_MODEL,
  KEY_TURNED_DOWN,
  NOTHING_CONNECTED,
  type SeedAI,
} from './helpers/ai-fixtures';

/** jsdom implements neither PointerEvent nor pointer capture; Radix needs both. */
beforeAll(() => {
  if (!('PointerEvent' in globalThis)) {
    (globalThis as unknown as { PointerEvent: unknown }).PointerEvent = MouseEvent;
  }
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
  if (!('ResizeObserver' in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

/** Monday, 24 August 2026 — the artboard's date, in a Sun-start week 23…29. */
const MONDAY = new Date(2026, 7, 24);

const renderHeader = () => render(<MobileHeader settingsHref="/settings/day" />);
/** The title menu holds the week, Day | Week, the layouts and ⋯ (rows, Display, the month). */
const openMenu = () => fireEvent.click(screen.getByTestId('header-date'));

beforeEach(() => {
  usePlannerStore.setState({ selectedDate: MONDAY, weekStartDay: 'sunday' });
  useViewStore.setState({ layout: 'buckets', scope: 'day', phoneAllParts: false });
  useMobileNavStore.setState({ activeTab: 'today' });
});
afterEach(() => {
  cleanup();
  touch.current = false;
});

describe('the title', () => {
  it('shows a calendar tile and the short weekday, says the whole day, and carries the date for the e2e helpers', () => {
    renderHeader();
    const title = screen.getByTestId('header-date');
    expect(title).toHaveAttribute('data-date', '2026-08-24');
    // D4s (round 9): the tile's day number, then the short weekday.
    expect(title).toHaveTextContent(/^24Mon$/);
    expect(title).toHaveAccessibleName('Monday, Aug 24. Layout and date.');
    expect(screen.queryByTestId('calendar-tile-today')).toBeNull();
    expect(title).not.toHaveTextContent('Buckets');
    // The week strip lives in the title menu, folded at rest.
    expect(screen.queryAllByTestId('week-day')).toHaveLength(0);
    expect(title).toHaveAttribute('aria-expanded', 'false');
  });

  it('says Week on Week, with the week\'s first day on the tile and its range in the name', () => {
    useViewStore.setState({ scope: 'week', layout: 'schedule' });
    renderHeader();
    const title = screen.getByTestId('header-date');
    expect(title).toHaveTextContent(/^23Week$/);
    expect(title).toHaveAccessibleName('Aug 23 to 29, Week. Layout and date.');
  });

  it('marks today with the lime square, and says Today in the name', () => {
    usePlannerStore.setState({ selectedDate: new Date() });
    renderHeader();
    const title = screen.getByTestId('header-date');
    expect(title.textContent).toMatch(/^\d{1,2}[A-Z][a-z]{2}$/);
    expect(screen.getByTestId('calendar-tile-today')).toBeInTheDocument();
    expect(title.getAttribute('aria-label')).toMatch(/^Today, [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\. Layout and date\.$/);
  });

  it('draws a stored Week Buckets as Week List, which the phone offers', () => {
    useViewStore.setState({ scope: 'week', layout: 'buckets' });
    renderHeader();
    openMenu();
    expect(screen.getByTestId('mobile-layout-list')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('mobile-layout-buckets')).toBeNull();
  });

  it('offers a way back to today on another day, and none on today', async () => {
    renderHeader();
    openMenu();
    fireEvent.click(await screen.findByTestId('header-today'));
    const now = usePlannerStore.getState().selectedDate;
    expect(now.toDateString()).toBe(new Date().toDateString());
    cleanup();
    renderHeader();
    openMenu();
    await screen.findByTestId('mobile-view-menu');
    expect(screen.queryByTestId('header-today')).toBeNull();
  });
});

describe('the week strip and the month (round 8)', () => {
  const row = () => screen.getByRole('group', { name: 'Week' });
  /** jsdom lays nothing out: give the strip a 280px row at x 0. */
  const layOut = () =>
    vi.spyOn(row(), 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 280, height: 50, right: 280, bottom: 50, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);

  it('pages a whole week on a sideways drag, forward on a drag left', () => {
    renderHeader();
    openMenu();
    layOut();
    const day = screen.getAllByTestId('week-day')[4];
    fireEvent.pointerDown(day, { clientX: 200, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(row(), { clientX: 120, clientY: 22, pointerId: 1 });
    fireEvent.pointerUp(row(), { clientX: 120, clientY: 22, pointerId: 1 });
    // Aug 24 (Monday) + 7.
    expect(usePlannerStore.getState().selectedDate.getDate()).toBe(31);
    expect(usePlannerStore.getState().navDirection).toBe('left');
  });

  it('leaves the week alone on a short drag, and the drag is not a tap', () => {
    renderHeader();
    openMenu();
    layOut();
    const day = screen.getAllByTestId('week-day')[4];
    fireEvent.pointerDown(day, { clientX: 200, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(row(), { clientX: 188, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(row(), { clientX: 188, clientY: 20, pointerId: 1 });
    fireEvent.click(day);
    expect(usePlannerStore.getState().selectedDate.getDate()).toBe(24);
  });

  it('scrubs: a press on the chosen day and a drag along the row moves the pick day by day', () => {
    renderHeader();
    openMenu();
    layOut();
    const chosen = screen.getAllByTestId('week-day')[1];
    expect(chosen).toHaveAttribute('aria-pressed', 'true');
    fireEvent.pointerDown(chosen, { clientX: 60, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(row(), { clientX: 140, clientY: 20, pointerId: 1 });
    // 140 of 280 is the fourth column: Wednesday Aug 26.
    expect(usePlannerStore.getState().selectedDate.getDate()).toBe(26);
    fireEvent.pointerMove(row(), { clientX: 275, clientY: 20, pointerId: 1 });
    expect(usePlannerStore.getState().selectedDate.getDate()).toBe(29);
    fireEvent.pointerUp(row(), { clientX: 275, clientY: 20, pointerId: 1 });
    // Still the same week: a scrub never pages.
    expect(screen.getAllByTestId('week-day')[0]).toHaveAttribute('data-date', '2026-08-23');
  });

  it('opens the month in place from its name, picks a day there, and folds the card', () => {
    renderHeader();
    openMenu();
    fireEvent.click(screen.getByTestId('mobile-calendar-open'));
    expect(screen.getByTestId('mobile-calendar-open')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryAllByTestId('week-day')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Go to the Next Month' }));
    expect(screen.getByTestId('mobile-calendar-open')).toHaveTextContent('September 2026');
    const sept10 = screen.getByTestId('mobile-calendar').querySelector('[data-day="2026-09-10"] button')!;
    fireEvent.click(sept10);
    expect(usePlannerStore.getState().selectedDate.toDateString()).toBe(new Date(2026, 8, 10).toDateString());
    // A day picked from the month folds the whole card, as before round 8.
    expect(screen.queryByTestId('mobile-view-menu')).not.toBeInTheDocument();
  });

  it('opens and folds the month with a pull on the grabber', async () => {
    renderHeader();
    openMenu();
    const grab = screen.getByTestId('mobile-month-grabber');
    fireEvent.pointerDown(grab, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(grab, { clientY: 130, pointerId: 1 });
    fireEvent.pointerUp(grab, { clientY: 130, pointerId: 1 });
    expect(screen.getByTestId('mobile-calendar')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-calendar-open')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.pointerDown(grab, { clientY: 130, pointerId: 1 });
    fireEvent.pointerMove(grab, { clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(grab, { clientY: 100, pointerId: 1 });
    // Folded at once; the month leaves once its fold has run.
    expect(screen.getByTestId('mobile-calendar-open')).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(screen.queryByTestId('mobile-calendar')).toBeNull());
  });

  it('follows a pull on the grabber, and a short one settles back', () => {
    renderHeader();
    openMenu();
    const grab = screen.getByTestId('mobile-month-grabber');
    fireEvent.pointerDown(grab, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(grab, { clientY: 160, pointerId: 1 });
    // Mid-pull the month is there, clipped to a box between the two heights.
    const box = screen.getByTestId('mobile-calendar').parentElement!;
    const mid = parseFloat(box.style.height);
    expect(mid).toBeGreaterThan(58);
    expect(mid).toBeLessThan(6 * 44 + 24);
    fireEvent.pointerMove(grab, { clientY: 110, pointerId: 1 });
    fireEvent.pointerUp(grab, { clientY: 110, pointerId: 1 });
    // Only 10px down at the end: it settles folded.
    expect(screen.getByTestId('mobile-calendar-open')).toHaveAttribute('aria-expanded', 'false');
  });

  it('puts Back to today on the month line as a chip', async () => {
    renderHeader();
    openMenu();
    const back = await screen.findByTestId('header-today');
    expect(back).toHaveAccessibleName('Back to today');
    expect(back).toHaveTextContent('Today');
  });
});

describe('the title menu (E2)', () => {
  it('grows under the title on a tap and folds on the next', () => {
    renderHeader();
    openMenu();
    expect(screen.getByTestId('header-date')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('mobile-view-menu')).toBeInTheDocument();
    openMenu();
    expect(screen.queryByTestId('mobile-view-menu')).toBeNull();
  });

  it('shows the week with the chosen day pressed, and moves to a day from it', () => {
    renderHeader();
    openMenu();
    const days = screen.getAllByTestId('week-day');
    expect(days).toHaveLength(7);
    expect(days[0]).toHaveAttribute('data-date', '2026-08-23');
    expect(days[1]).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(days[3]);
    expect(usePlannerStore.getState().selectedDate.getDate()).toBe(26);
  });

  it('slides the day in from the side it lies on, as the desktop chevrons do', () => {
    renderHeader();
    openMenu();
    // A later day comes in from the right: goToDate's 'left'.
    fireEvent.click(screen.getAllByTestId('week-day')[4]);
    expect(usePlannerStore.getState().navDirection).toBe('left');
    // An earlier one from the left.
    fireEvent.click(screen.getAllByTestId('week-day')[0]);
    expect(usePlannerStore.getState().navDirection).toBe('right');
  });

  it('switches to Week, carrying Buckets over as List, and offers no Week Buckets', () => {
    renderHeader();
    openMenu();
    fireEvent.click(screen.getByTestId('mobile-scope-week'));
    expect(useViewStore.getState().scope).toBe('week');
    expect(useViewStore.getState().layout).toBe('list');
    expect(screen.queryByTestId('mobile-layout-buckets')).toBeNull();
    expect(screen.getByTestId('mobile-layout-list')).toHaveAttribute('aria-pressed', 'true');
  });

  it('hangs the part track under the title on Day × Buckets only', () => {
    renderHeader();
    expect(screen.getByTestId('phone-part-track')).toBeInTheDocument();
    cleanup();
    useViewStore.setState({ layout: 'list' });
    renderHeader();
    expect(screen.queryByTestId('phone-part-track')).toBeNull();
  });

  it('picks a part on the track, and remembers All', () => {
    renderHeader();
    // Not today: Buckets opens on All.
    expect(screen.getByTestId('phone-part-all')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('phone-part-evening'));
    expect(screen.getByTestId('phone-part-evening')).toHaveAttribute('aria-pressed', 'true');
    expect(useViewStore.getState().phoneAllParts).toBe(false);
    fireEvent.click(screen.getByTestId('phone-part-all'));
    expect(useViewStore.getState().phoneAllParts).toBe(true);
  });

  it('reads the current layout and sets another', async () => {
    renderHeader();
    openMenu();
    expect(await screen.findByTestId('mobile-layout-buckets')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('mobile-layout-schedule'));
    expect(useViewStore.getState().layout).toBe('schedule');
  });

  it('keeps Display off the card (it is on the header\'s line), the month on its own line over the strip, and no ⋯', () => {
    renderHeader();
    openMenu();
    expect(screen.queryByTestId('mobile-view-more')).toBeNull();
    expect(screen.getByTestId('mobile-view-menu').querySelector('[data-testid="mobile-display-open"]')).toBeNull();
    // Round 8: the month's name opens the month in place; no month key.
    expect(screen.getByTestId('mobile-calendar-open')).toHaveAccessibleName('August 2026. Open the month');
    expect(screen.getByTestId('mobile-calendar-open')).toHaveTextContent('August 2026');
    // The layouts are icons alone; their names are in the labels.
    expect(screen.getByTestId('mobile-layout-buckets')).toHaveTextContent('');
    expect(screen.getByTestId('mobile-layout-buckets')).toHaveAccessibleName('Buckets');
  });

  it('folds on a tap off the card (not a drag), and on Escape', () => {
    renderHeader();
    openMenu();
    // A drag off the card only scrolls: the card stays.
    fireEvent.pointerDown(document.body, { clientX: 10, clientY: 400, isPrimary: true });
    fireEvent.pointerUp(document.body, { clientX: 10, clientY: 300, isPrimary: true });
    expect(screen.getByTestId('mobile-view-menu')).toBeInTheDocument();
    // A tap folds it, and its click reaches nothing under it.
    const under = vi.fn();
    document.body.addEventListener('click', under);
    fireEvent.pointerDown(document.body, { clientX: 10, clientY: 400, isPrimary: true });
    fireEvent.pointerUp(document.body, { clientX: 10, clientY: 400, isPrimary: true });
    fireEvent.click(document.body);
    document.body.removeEventListener('click', under);
    expect(under).not.toHaveBeenCalled();
    expect(screen.queryByTestId('mobile-view-menu')).toBeNull();
    openMenu();
    fireEvent.keyDown(screen.getByTestId('mobile-view-menu'), { key: 'Escape' });
    expect(screen.queryByTestId('mobile-view-menu')).toBeNull();
  });

  it('sets Compact rows from the Display sheet, and calls the default Snug', async () => {
    touch.current = true;
    useViewStore.setState({ phoneDensity: 'comfortable' });
    renderHeader();
    openMenu();
    fireEvent.click(screen.getByTestId('mobile-display-open'));
    // Rows moved into Display when the ⋯ sheet went.
    expect(await screen.findByTestId('mobile-density-comfortable')).toHaveAccessibleName('Snug');
    fireEvent.click(screen.getByTestId('mobile-density-compact'));
    expect(useViewStore.getState().phoneDensity).toBe('compact');
  });

  // The chat tab is on screen only while the gate offers it: Ask while
  // something answers, the setup page or the fix home in its place while the
  // gate invites or offers the fix. Each brings its own capsule and the user
  // menu in it, so the header renders nothing.
  it.each<[string, SeedAI]>([
    ['Ask', CONNECTED_MODEL],
    ['the setup page', NOTHING_CONNECTED],
    ['the fix home', KEY_TURNED_DOWN],
  ])('stays off the dateless tabs, which render no canvas for it to switch: %s', (_, s) => {
    const unseed = seedAI(s);
    try {
      useMobileNavStore.setState({ activeTab: 'chat' });
      renderHeader();

      expect(screen.queryByTestId('header-date')).toBeNull();
      expect(screen.queryByTestId('mobile-braindump-count')).toBeNull();
      expect(screen.queryByTestId('mobile-avatar-key')).toBeNull();
    } finally {
      unseed();
    }
  });

  it.each<[string, SeedAI | undefined]>([
    ['the account has said No AI', AI_HIDDEN],
  ])('follows the tab the shell shows: a stored chat tab that is not offered is Today, keys and all (%s)', (_, s) => {
    // The shell renders Today for it (shownMobileTab); a dateless header over
    // Today would leave the phone with no date and no way to Settings.
    const unseed = seedAI(s);
    try {
      useMobileNavStore.setState({ activeTab: 'chat' });
      renderHeader();

      expect(screen.getByTestId('header-date')).toBeInTheDocument();
      expect(screen.getByTestId('mobile-avatar-key')).toBeInTheDocument();
    } finally {
      unseed();
    }
  });
});

describe('the top keys', () => {
  it('opens Organize from the left key, where Braindump used to be', () => {
    renderHeader();
    const key = screen.getByTestId('mobile-organize-key');
    expect(key).toHaveAccessibleName('Organize');
    expect(screen.queryByTestId('mobile-braindump-count')).toBeNull();
    fireEvent.click(key);
    expect(useUIStore.getState().activeDialog?.type).toBe('organize');
    act(() => useUIStore.getState().closeDialog());
  });

  it('steps aside for the Braindump page, which has its own top row', () => {
    useMobileNavStore.setState({ braindumpOpen: true });
    try {
      renderHeader();
      expect(screen.queryByTestId('mobile-header')).toBeNull();
    } finally {
      useMobileNavStore.setState({ braindumpOpen: false });
    }
  });

  it('reaches Settings from the avatar key through a real link, not a push', () => {
    // A mounted <Link> prefetches the settings route chunk in production; an
    // imperative push would pay that fetch at tap time.
    renderHeader();
    const avatar = screen.getByTestId('mobile-avatar-key');
    expect(avatar.tagName).toBe('A');
    expect(avatar).toHaveAttribute('href', '/settings/day');
    expect(avatar).toHaveAccessibleName('Settings');
  });

  it('draws Display, Organize and the avatar as bare icons on one line, in that order (round 9)', () => {
    renderHeader();
    const keys = ['mobile-display-open', 'mobile-organize-key', 'mobile-avatar-key'].map((id) => screen.getByTestId(id));
    for (const k of keys) {
      expect(k.className).toContain('m-bar-key');
      expect(k.className).not.toContain('m-frost-key');
    }
    expect(keys[0].compareDocumentPosition(keys[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(keys[1].compareDocumentPosition(keys[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The title comes first, on the left.
    expect(screen.getByTestId('header-date').compareDocumentPosition(keys[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('marks Display with a lime square only while something is set', () => {
    renderHeader();
    expect(screen.getByTestId('mobile-display-open')).toHaveAccessibleName('Display');
    expect(screen.queryByTestId('display-lit')).toBeNull();
  });
});

describe('the user menu', () => {
  it('carries the bug-report entry only where a handler is supplied', async () => {
    // The mobile header retired its standalone bug-report button into this
    // menu, and the menu is shared. An unconditional row would put a dead entry
    // in every other mount — hence the prop gate, asserted from both sides.
    render(<UserProfileDropdown settingsHref="/settings/day" />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'User menu' }), { button: 0 });
    expect(await screen.findByRole('menuitem', { name: /Settings/ })).toBeInTheDocument();
    expect(screen.queryByTestId('user-menu-bug-report')).toBeNull();

    cleanup();

    const onOpenBugReport = vi.fn();
    render(<UserProfileDropdown settingsHref="/settings/day" onOpenBugReport={onOpenBugReport} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'User menu' }), { button: 0 });
    fireEvent.click(await screen.findByTestId('user-menu-bug-report'));
    expect(onOpenBugReport).toHaveBeenCalledTimes(1);
  });

  it('reaches Settings through a real link, not a push', async () => {
    // This is the only route to Settings on either mobile tab, and the whole
    // reason it takes an href: opening the menu MOUNTS this row, and a mounted
    // <Link> is what prefetches the settings route chunk in production. An
    // imperative router.push renders an identical-looking menuitem that pays
    // that fetch at tap time instead — so the property has to be asserted on
    // the element, where the difference actually shows.
    render(<UserProfileDropdown settingsHref="/settings/day" />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'User menu' }), { button: 0 });

    const settings = await screen.findByRole('menuitem', { name: /Settings/ });
    expect(settings.tagName).toBe('A');
    expect(settings).toHaveAttribute('href', '/settings/day');
  });
});

/**
 * The header leaves the DOM on Braindump and Ask while its component stays
 * mounted. Watching the element that left once published a height of 0 for
 * good, so Today came back with its fade ending above the chips (Kirby,
 * 2027-01-02).
 */
describe('the height Today is measured by', () => {
  it('is measured again on the header that comes back from Braindump', async () => {
    const watched: { el: Element; cb: () => void }[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(private cb: () => void) {}
      observe(el: Element) { watched.push({ el, cb: this.cb }); }
      unobserve() {}
      disconnect() {
        for (let i = watched.length - 1; i >= 0; i--) if (watched[i].cb === this.cb) watched.splice(i, 1);
      }
    });
    // Laid out only while it is in the page, as a browser answers.
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.isConnected ? 86 : 0;
    });
    try {
      render(<div className="mobile-ground" data-testid="ground"><MobileHeader settingsHref="/settings" /></div>);
      const shown = () => screen.getByTestId('ground').style.getPropertyValue('--m-head-h');
      const resized = () => watched.forEach((w) => w.cb());
      expect(shown()).toBe('86px');
      act(() => useMobileNavStore.setState({ braindumpOpen: true }));
      act(resized);
      expect(shown()).toBe('86px');
      act(() => useMobileNavStore.setState({ braindumpOpen: false }));
      expect(shown()).toBe('86px');
      expect(watched.some((w) => w.el === screen.getByTestId('mobile-header'))).toBe(true);
    } finally {
      height.mockRestore();
      vi.unstubAllGlobals();
      useMobileNavStore.setState({ braindumpOpen: false });
    }
  });
});
