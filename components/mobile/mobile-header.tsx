'use client';

import { useAskTab } from '@/lib/use-ask-tab';
import { useShallow } from 'zustand/react/shallow';
import { useCallback, useState, useEffect, useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { addDays, addMonths, format, isSameDay, isToday, isTomorrow, isYesterday, startOfMonth } from 'date-fns';
import {
  Rows3,
  List,
  Clock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Undo2,
  User,
} from 'lucide-react';
import { getInitials } from '@/components/planner/user-profile-dropdown';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { MonthSheetCalendar } from '@/components/mobile/month-sheet-calendar';
import { MonthGrabber, WeekStrip } from '@/components/mobile/week-strip';
import { DisplayMenu, type DisplayMenuHandle } from '@/components/primitives/display-menu';
import { DisplayChips } from '@/components/mobile/display-chips';
import { DayMessages } from '@/components/notices/day-messages';
import { IconTrack } from '@/components/mobile/icon-track';
import { PartTrack } from '@/components/mobile/part-track';
import { usePhonePart } from '@/hooks/use-phone-part';
import { useShellVar } from '@/hooks/use-shell-var';
import { usePlannerStore } from '@/lib/planner-store';
import { useMobileNavStore, shownMobileTab } from '@/lib/mobile-nav-store';
import { useSessionUserStore } from '@/lib/session-user-store';
import { useViewStore, type ViewLayout } from '@/lib/view-store';
import { goToDate, goToDay } from '@/lib/nav-commands';
import { phoneLayouts, phoneView, weekOf, weekRangeLabel, weekStartIndex } from '@/lib/phone-today';
import { cn } from '@/lib/utils';
import { prefersReducedMotion } from '@/lib/zen-transition';
import { savedHereText, useSavedHere } from '@/hooks/use-saved-here';
import { SavedHereWords } from '@/components/shell/saved-here-line';
import { organizeHref, useOpenConsole } from '@/lib/console-door';
import { useDisplaySummary } from '@/lib/display-summary';
import { useOrganizeEnabled } from '@/lib/extension-gates';
import { OrganizeGlyph } from '@/components/mobile/tab-glyphs';
import { CalendarTile } from '@/components/mobile/calendar-tile';

/** Copy shown when Organize is switched off; the key stays, inert, and says so. */
const ORGANIZE_OFF = 'Organize is off. Switch it on in Settings → Extensions';

interface MobileHeaderProps {
  /** Where the avatar key goes: Settings, as a real link (it prefetches). */
  settingsHref: string;
}

const LAYOUT_META: Record<ViewLayout, { label: string; icon: typeof Rows3 }> = {
  list: { label: 'List', icon: List },
  buckets: { label: 'Buckets', icon: Rows3 },
  schedule: { label: 'Schedule', icon: Clock },
};

/**
 * Mobile header on Today, E2 (Kirby's pick, 2026-12-26, mock "top controls"
 * rounds 4 and 5) in G4's dress (Kirby's pick, 2026-12-27, round 7), drawn
 * the same as the iPhone app's. It floats over the view, which scrolls under
 * it:
 *
 *   - One line, like a phone's own top bar (round 9, Kirby's L3 + D4s,
 *     2026-12-28). Left, the title: a small calendar tile (today's carries
 *     a lime square), the short weekday ("Mon", or "Week" on Week) and a
 *     frosted chevron. Its accessible name still says the whole day.
 *   - Right, small bare icons, no glass: Display (a lime square while
 *     anything is set), Organize, and your avatar for Settings. Each takes
 *     a full 42pt tap.
 *   - Under them, while Display has anything set, one glass chip per
 *     setting (components/mobile/display-chips.tsx), each with its ✕.
 *
 * Behind all of it, a fade to clear (.m-head-fade): the page colour thinning
 * to nothing past the keys, no blur, so nothing reads as a bar.
 *
 * A tap on the title opens the title menu as a card over the list: the title
 * row and the menu (the month line, the week strip, then one line of
 * Day | Week and the layouts as icons) become one raised card, and the chips move
 * into the tray under it, as desktop's shelf sits under its card header. The
 * list does not move: `--m-head-h` holds its resting value while the card is
 * out, and it still scrolls under the card (Kirby, 2026-12-28). Another tap
 * on the title, a tap outside the card or Escape folds it; a drag outside it
 * only scrolls, and the tap that folds it never reaches the row under it
 * (`useTapOffFolds`).
 * Back to today shows under the line while you are away.
 *
 * On Day × Buckets the part track (S1) hangs under the header and stays as the
 * list scrolls (components/mobile/part-track.tsx).
 *
 * Ask, or the setup page in its place, brings its own header, so this renders
 * nothing there (the shell keeps the safe-area inset).
 */
export function MobileHeader({ settingsHref }: MobileHeaderProps) {
  const { selectedDate, weekStartDay } = usePlannerStore(
    useShallow((s) => ({ selectedDate: s.selectedDate, weekStartDay: s.weekStartDay }))
  );
  const { storedScope, storedLayout } = useViewStore(
    useShallow((s) => ({ storedScope: s.scope, storedLayout: s.layout }))
  );
  const { scope, layout } = phoneView(storedScope, storedLayout);
  // The tab on screen, not the stored one: while the gate offers no chat tab
  // the shell shows Today for a stored 'chat', and Today needs its dated row.
  const storedTab = useMobileNavStore((s) => s.activeTab);
  const activeTab = shownMobileTab(storedTab, useAskTab().reachable);
  const braindumpOpen = useMobileNavStore((st) => st.braindumpOpen);
  // Drawn beside its neighbour while a swipe carries Today in or out.
  const swiping = useMobileNavStore((st) => st.swipe !== null);
  const [mounted, setMounted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // The Display menu's handle, shared with the shelf at the foot of the row.
  const displayRef = useRef<DisplayMenuHandle>(null);
  const titleRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);
  // Braindump is a page of its own over Today, with its own top row.
  const shown = Boolean(swiping) || (activeTab === 'today' && !braindumpOpen);
  // Held while the card is out: it lies over the list, which stays put.
  useShellVar(headerRef, '--m-head-h', menuOpen, shown);

  const week = weekOf(selectedDate, weekStartDay);

  // A relative word where there is one, because "Today" is the phone's whole
  // orientation; otherwise the weekday carries it. Week names its range.
  const relativeDay = isToday(selectedDate)
    ? 'Today'
    : isTomorrow(selectedDate)
      ? 'Tomorrow'
      : isYesterday(selectedDate)
        ? 'Yesterday'
        : null;
  const title = scope === 'week' ? weekRangeLabel(week[0], week[6]) : (relativeDay ?? format(selectedDate, 'EEEE'));
  // Beside the title, quieter: the date the word stands for, the date alone
  // after a weekday, and on Week the word Week.
  const subtitle =
    scope === 'week' ? 'Week' : format(selectedDate, relativeDay ? 'EEE, MMM d' : 'MMM d');
  const savedHere = useSavedHere();
  const fold = () => setMenuOpen(false);
  useTapOffFolds(menuOpen, trayRef, fold);
  const displayKeyRef = useRef<HTMLButtonElement>(null);
  const displayLit = useDisplaySummary('canvas').activeCount > 0;
  // The tile's day: the day on screen, or on Week the week's first.
  const tileDay = scope === 'week' ? week[0] : selectedDate;
  const tileToday = scope === 'week' ? week.some((d) => isToday(d)) : isToday(selectedDate);

  // The parts of the day hang under the line, and the two sit on Organize's
  // frost instead of the fade.
  const parts = scope === 'day' && layout === 'buckets';

  if (!shown) return null;

  return (
    <header
      ref={headerRef}
      data-testid="mobile-header"
      data-tab-page="today"
      data-menu-open={menuOpen ? 'true' : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && menuOpen) {
          fold();
          titleRef.current?.focus();
        }
      }}
      // Floats over the view. The header itself takes no taps, so a row
      // under its empty middle band is still a row; each control opts back in.
      className="m-head pointer-events-none absolute inset-x-0 top-0 z-30"
    >
      <span
        aria-hidden
        className={cn('pointer-events-none', parts ? 'm-page-tray' : 'm-head-fade absolute inset-x-0 top-0')}
      />

      <div className="relative px-[var(--m-key-gutter)] pt-[var(--m-keys-top)]">
        {/* The tray and the card: nothing at rest, so the keys and the chips
            float on their own frost; open, the tray holds a raised card (the
            title row and the menu) with the chips under it. */}
        <div
          ref={trayRef}
          data-testid="mobile-head-tray"
          className={cn('m-head-tray', menuOpen && 'pointer-events-auto')}
          data-open={menuOpen ? '' : undefined}
        >
          <div className="m-head-card">
            <div data-notes-row="" className="flex items-center gap-1">
              <button
                ref={titleRef}
                type="button"
                data-testid="header-date"
                // Same machine-readable date as the desktop capsule, so one
                // navigation helper works across both shells.
                data-date={mounted ? format(selectedDate, 'yyyy-MM-dd') : ''}
                aria-expanded={menuOpen}
                aria-controls={menuOpen ? 'mobile-title-menu' : undefined}
                // The whole day, since the visible words are only its weekday:
                // they come first in it (WCAG 2.5.3).
                aria-label={
                  mounted
                    ? `${title}, ${savedHere ? savedHereText(savedHere, 'phone') : subtitle}. Layout and date.`
                    : 'Layout and date'
                }
                onClick={() => setMenuOpen((o) => !o)}
                className="m-head-title pointer-events-auto -ml-1.5 flex min-w-0 flex-none select-none items-center gap-1.5 px-1.5 text-[15px] leading-5 [-webkit-touch-callout:none]"
              >
                {mounted ? (
                  <>
                    <CalendarTile day={tileDay.getDate()} today={tileToday} className="text-foreground" />
                    {savedHere ? (
                      // Changes waiting to reach the server take the word's
                      // place (Kirby's A); the date is in the title menu.
                      <span data-testid="saved-here" className="flex min-w-0 items-center gap-1 text-[13px] text-muted-foreground">
                        <SavedHereWords state={savedHere} where="phone" />
                      </span>
                    ) : (
                      <span data-testid="header-word" className="flex-none font-normal text-foreground">
                        {scope === 'week' ? 'Week' : format(selectedDate, 'EEE')}
                      </span>
                    )}
                    <span aria-hidden className="m-head-chev text-muted-foreground">
                      <ChevronDown
                        className={cn(
                          'size-2.5 transition-transform duration-300 motion-reduce:transition-none',
                          menuOpen && 'rotate-180'
                        )}
                        strokeWidth={2.5}
                      />
                    </span>
                  </>
                ) : (
                  // Pre-mount the date is whatever the server rendered; hold the
                  // space rather than paint a value the client may replace.
                  <span className="h-5 w-20" />
                )}
              </button>
              {/* The day's notes (season, trip) as glyphs beside the title, the
                  sentences on tap (components/notices/day-messages.tsx). */}
              <span className="pointer-events-auto flex empty:hidden">
                <DayMessages scope={scope} />
              </span>
              {/* The Display menu, opened from its icon and the chips. Its own
                  trigger is invisible and inert, so it is never a second tab
                  stop; `open(ref)` hands focus back to whoever opened it. */}
              <span inert className="pointer-events-none absolute size-0 overflow-hidden opacity-0">
                <DisplayMenu ref={displayRef} surface="canvas" trigger="icon" scope={scope} rows />
              </span>

              <span className="flex-1" />
              <button
                ref={displayKeyRef}
                type="button"
                data-testid="mobile-display-open"
                aria-label={displayLit ? 'Display, some settings on' : 'Display'}
                aria-haspopup="dialog"
                onClick={() => {
                  fold();
                  // After the card has folded, so the Display menu's own focus
                  // handling is not fighting the title's.
                  setTimeout(() => displayRef.current?.open(displayKeyRef), 0);
                }}
                className="m-bar-key pointer-events-auto relative flex flex-none items-center justify-center text-foreground"
              >
                <SlidersHorizontal className="size-[18px]" strokeWidth={1.6} aria-hidden />
                {displayLit && (
                  <span aria-hidden data-testid="display-lit" className="absolute right-[9px] top-[10px] size-[6px] rounded-[2px] bg-primary" />
                )}
              </button>
              <OrganizeKey />
              <AvatarKey href={settingsHref} bare />
            </div>

            {menuOpen && mounted && (
              <TitleMenu
                scope={scope}
                layout={layout}
                week={week}
                onFold={fold}
              />
            )}
          </div>

          {/* What the Display menu has set, one chip per setting, while
              anything is. */}
          <DisplayChips menu={displayRef} fallback={titleRef} />
        </div>
      </div>

      {/* The open card would push the bare tabs down over the rows, so they
          wait out of sight until it folds. */}
      {parts && <HeaderPartTrack hidden={menuOpen} />}
    </header>
  );
}

/** How far a press may wander, and how long it may last, and still be a tap. */
const TAP_SLOP_PX = 10;
const TAP_MS = 500;

/**
 * While the card is out the list still scrolls under it (Kirby, 2026-12-28),
 * so there is no scrim: a TAP outside the tray folds it, and a drag (a scroll,
 * a held row, a pull that started or ended on the card) never does. The click
 * that tap would make is swallowed, so folding the card never also opens or
 * ticks the row under the finger. A pointer the browser takes over for a
 * scroll ends in pointercancel, which is never a tap.
 */
function useTapOffFolds(open: boolean, insideRef: RefObject<HTMLElement | null>, fold: () => void) {
  const foldRef = useRef(fold);
  useEffect(() => {
    foldRef.current = fold;
  });
  useEffect(() => {
    if (!open) return;
    let start: { x: number; y: number; at: number } | null = null;
    const inside = (target: EventTarget | null) =>
      target instanceof Node && !!insideRef.current?.contains(target);
    const down = (e: PointerEvent) => {
      if (e.isPrimary === false) return;
      start = inside(e.target) ? null : { x: e.clientX, y: e.clientY, at: e.timeStamp };
    };
    const up = (e: PointerEvent) => {
      const s = start;
      start = null;
      if (!s || e.isPrimary === false || inside(e.target)) return;
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > TAP_SLOP_PX || e.timeStamp - s.at > TAP_MS) return;
      swallowNextClick();
      foldRef.current();
    };
    const cancel = () => {
      start = null;
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', cancel, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', cancel, true);
    };
  }, [open, insideRef]);
}

/** The click a folding tap would make, eaten before it reaches anything. */
function swallowNextClick() {
  const eat = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener('click', eat, { capture: true, once: true });
  // A tap that makes no click (a moved target, a cancelled press) must not
  // leave the next real click eaten.
  window.setTimeout(() => document.removeEventListener('click', eat, true), 400);
}

/** S1 under the title, on Day × Buckets. */
function HeaderPartTrack({ hidden }: { hidden: boolean }) {
  const { part, nowPart, pick } = usePhonePart();
  // Inside the header, so the frost band reaches under it too and the parts
  // scrolled up beside it blur rather than show through (Kirby, 2026-12-21).
  return (
    <PartTrack
      part={part}
      nowPart={nowPart}
      onPick={pick}
      className={cn('relative px-[var(--m-key-gutter)] pt-2', hidden && 'invisible')}
    />
  );
}

/** The month's grow and fold, and where a pull settles. */
const MONTH_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const MONTH_MS = 300;
/** A pull this far toward the other state settles there. */
const MONTH_COMMIT_PX = 24;
/** Before anything is measured (and in tests): the strip, and six weeks of 44px days. */
const STRIP_H = 58;
const MONTH_H = 6 * 44 + 24;

/**
 * The month under the title menu's strip, as one box that grows from the
 * strip's height to the month's and back (Kirby, 2026-12-28): a pull on the
 * grabber moves it with the finger, and letting go settles it open or folded,
 * by which way it was pulled. A tap (the grabber, the month's name) runs the
 * same grow. Growing, the month is drawn from the chosen day's week down, so
 * the strip seems to open into it, and folding runs that back. Transforms and
 * a clipped height only: nothing fades, so today's lime stays at full strength.
 *
 * The height and the slide are written straight to the two boxes, never through
 * a render: drawing the month's 42 days again on every move of the finger is
 * more than a phone does in a frame.
 */
function useMonthFold(selectedDate: Date) {
  const boxRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  /** 0 the strip, 1 the month: where it was last sent. A pull moves `progressRef` alone. */
  const [, setProgress] = useState(0);
  /** A pull is past halfway. */
  const [past, setPast] = useState(false);
  const [dragging, setDragging] = useState(false);
  /** Where it is going, or rests: open or folded. */
  const [target, setTarget] = useState(false);
  const progressRef = useRef(0);
  const fromRef = useRef(0);
  const draggingRef = useRef(false);
  // `row` is the chosen day's row top in the month; `mid` its middle, and
  // `lift` the middle of the strip's chosen number, both from their box's top.
  const [sizes, setSizes] = useState({ strip: STRIP_H, month: MONTH_H, row: 0, mid: 0, lift: 0 });
  const span = Math.max(1, sizes.month - sizes.strip);
  const unmountTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(unmountTimer.current), []);

  const go = (p: number) => {
    progressRef.current = p;
    setProgress(p);
  };

  const { strip, month: monthH, row, mid, lift } = sizes;
  // Folded, the month's chosen row sits where the strip's chosen number does,
  // so the swap back to the strip lands in place instead of jumping the
  // weekday letters' height (Kirby, 2026-12-29: "a little snap back"). Before
  // anything is measured, the row's top meets the box's.
  const folded = lift > 0 && mid > 0 ? lift - mid : -row;
  const paint = () => {
    const box = boxRef.current;
    const inner = innerRef.current;
    const p = progressRef.current;
    if (box) box.style.height = mounted ? `${strip + (monthH - strip) * p}px` : '';
    if (inner) inner.style.transform = `translateY(${folded * (1 - p)}px)`;
  };

  // The strip's height while it is the one drawn; the month's, and the
  // chosen day's row in it, once it is. Measured before paint, so the first
  // frame of a grow already has them.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const inner = innerRef.current;
    if (!mounted && box) {
      const r = box.getBoundingClientRect();
      const num = box.querySelector('[data-chosen] > span:last-child')?.getBoundingClientRect();
      const lift = num && num.height > 0 ? num.top + num.height / 2 - r.top : 0;
      if (r.height > 0) setSizes((s) => (s.strip === r.height && s.lift === lift ? s : { ...s, strip: r.height, lift }));
      return;
    }
    if (!mounted || !inner) return;
    const h = inner.scrollHeight;
    // The chosen day by its mark: the calendar's data-day is a locale string
    // (12/29/2026 in the US), never the ISO date.
    const cell = inner.querySelector('[data-selected-single="true"]');
    // Both are moved by the same transform, so their gap is the row's place.
    const top = inner.getBoundingClientRect().top;
    const c = cell?.getBoundingClientRect();
    const row = c ? Math.max(0, c.top - top) : 0;
    const mid = c && c.height > 0 ? c.top + c.height / 2 - top : 0;
    setSizes((s) =>
      s.row === row && s.mid === mid && (h <= 0 || s.month === h) ? s : { ...s, month: h > 0 ? h : s.month, row, mid }
    );
  }, [mounted, selectedDate]);

  // After every render, so a settle starts from where the finger left it, with
  // the transition this render put on.
  useLayoutEffect(paint);

  const set = (open: boolean, { now = false }: { now?: boolean } = {}) => {
    window.clearTimeout(unmountTimer.current);
    draggingRef.current = false;
    setDragging(false);
    setTarget(open);
    if (open) {
      setMounted(true);
      if (now || prefersReducedMotion()) return go(1);
      // Mounted at the strip's height first, then grown, so it animates.
      go(0);
      requestAnimationFrame(() => requestAnimationFrame(() => go(1)));
      return;
    }
    if (now || prefersReducedMotion() || !mounted) {
      go(0);
      setMounted(false);
      return;
    }
    go(0);
    unmountTimer.current = window.setTimeout(() => setMounted(false), MONTH_MS + 40);
  };

  const pull = (dy: number) => {
    window.clearTimeout(unmountTimer.current);
    if (!draggingRef.current) {
      draggingRef.current = true;
      fromRef.current = mounted ? progressRef.current : 0;
      setDragging(true);
      setMounted(true);
    }
    const p = Math.min(1, Math.max(0, fromRef.current + dy / span));
    progressRef.current = p;
    setPast(p > 0.5);
    paint();
  };

  const letGo = (dy: number) => {
    const wasOpen = fromRef.current > 0.5;
    const open = wasOpen ? dy > -MONTH_COMMIT_PX : dy > MONTH_COMMIT_PX;
    draggingRef.current = false;
    setDragging(false);
    if (open) {
      setTarget(true);
      go(1);
    } else {
      set(false);
    }
  };

  const ease = dragging ? 'none' : `${MONTH_MS}ms ${MONTH_EASE}`;
  const boxStyle: CSSProperties | undefined = mounted
    ? {
        overflow: 'hidden',
        transition: dragging ? 'none' : `height ${ease}`,
      }
    : undefined;
  const innerStyle: CSSProperties = {
    transition: dragging ? 'none' : `transform ${ease}`,
  };

  return {
    boxRef,
    innerRef,
    mounted,
    /** Open (or opening), or pulled past halfway; folding counts as folded at once. */
    open: mounted && (dragging ? past : target),
    set,
    pull,
    letGo,
    boxStyle,
    innerStyle,
  };
}

/**
 * The title menu, inside the card under the title row: the month line, the
 * week strip, then one line: Day | Week and the layouts as icons alone.
 * Display moved up to the header's line (round 9); Rows (Snug or Compact)
 * lives in Display.
 */
function TitleMenu({
  scope,
  layout,
  week,
  onFold,
}: {
  scope: 'day' | 'week';
  layout: ViewLayout;
  week: Date[];
  /** A day picked from the month folds the whole card, as it always has. */
  onFold: () => void;
}) {
  const { selectedDate, setSelectedDate, weekStartDay } = usePlannerStore(
    useShallow((s) => ({ selectedDate: s.selectedDate, setSelectedDate: s.setSelectedDate, weekStartDay: s.weekStartDay }))
  );
  const { setScope, setLayout } = useViewStore(useShallow((s) => ({ setScope: s.setScope, setLayout: s.setLayout })));
  // The month opens in place, from the strip (round 8): the month line's
  // name or the grabber under the strip, which the month follows as it is
  // pulled (Kirby, 2026-12-28; `useMonthFold`).
  const {
    boxRef: monthBoxRef,
    innerRef: monthInnerRef,
    mounted: monthMounted,
    open: monthOpen,
    set: setMonthOpen,
    pull: pullMonth,
    letGo: letGoMonth,
    boxStyle: monthBoxStyle,
    innerStyle: monthInnerStyle,
  } = useMonthFold(selectedDate);
  // The strip that takes over from a folded month eases in (Kirby,
  // 2026-12-30): its weekday letters and the chosen day's plate, which the
  // month's row has none of, rather than popping in on the swap. Played with
  // the Web Animations API and no fill, so if it never runs the strip simply
  // shows as it always has; nothing is ever left hidden. Letters fade (never
  // lime); the plate is a background colour, not opacity.
  const hadMonth = useRef(monthMounted);
  useLayoutEffect(() => {
    const was = hadMonth.current;
    hadMonth.current = monthMounted;
    if (!was || monthMounted || prefersReducedMotion()) return;
    const box = monthBoxRef.current;
    if (!box || typeof Element === 'undefined' || !('animate' in Element.prototype)) return;
    const timing = { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' };
    box.querySelectorAll<HTMLElement>('[data-testid="week-day"] > span:first-child').forEach((el) =>
      el.animate([{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], timing)
    );
    const plate = box.querySelector<HTMLElement>('[data-chosen]');
    if (plate) {
      const to = getComputedStyle(plate).backgroundColor;
      plate.animate([{ backgroundColor: 'transparent' }, { backgroundColor: to }], timing);
    }
  }, [monthMounted, monthBoxRef]);
  const [month, setMonth] = useState(() => startOfMonth(selectedDate));
  const today = new Date();
  // "Back to today" while the day (or, on Week, the week) on screen is not it.
  const away = scope === 'week' ? !week.some((d) => isSameDay(d, today)) : !isToday(selectedDate);
  // The month line names the strip's month (by its middle day, so a week
  // across two months reads as the one it is mostly in), or the open month.
  const lineMonth = monthOpen ? month : week[3];

  const openMonth = (open: boolean) => {
    if (open) setMonth(startOfMonth(selectedDate));
    setMonthOpen(open);
  };

  const pickScope = (next: 'day' | 'week') => {
    if (next === scope) return;
    // Week has no Buckets on the phone: carry Buckets over as List.
    if (next === 'week' && layout === 'buckets') setLayout('list');
    setScope(next);
  };

  const lineKey = 'grid size-[30px] place-items-center rounded-[9px] text-muted-foreground active:bg-[var(--m-plate)]';

  return (
    <div
      id="mobile-title-menu"
      data-testid="mobile-view-menu"
      // The card grows by its own height; no fade: the strip's lime today
      // would otherwise be faded through this parent's opacity (CLAUDE.md's
      // accent rule).
      className="pointer-events-auto flex flex-col gap-1 px-0.5 pt-2 pb-0.5 animate-in slide-in-from-top-1 duration-200 motion-reduce:animate-none"
    >
      {/* The month line (B2, round 8): the month's name, which opens the
          month in place, and Back to today at its end while you are away. */}
      <div className="flex h-[30px] items-center gap-1 px-1">
        <button
          type="button"
          data-testid="mobile-calendar-open"
          aria-expanded={monthOpen}
          aria-controls={monthOpen ? 'mobile-month' : undefined}
          aria-label={`${format(lineMonth, 'MMMM yyyy')}. ${monthOpen ? 'Fold the month' : 'Open the month'}`}
          onClick={() => openMonth(!monthOpen)}
          className="flex h-[30px] items-center gap-1 rounded-[9px] px-1 text-[13px] font-semibold active:bg-[var(--m-plate)]"
        >
          {format(lineMonth, 'MMMM yyyy')}
          <ChevronDown
            aria-hidden
            className={cn(
              'size-3 text-muted-foreground transition-transform duration-300 motion-reduce:transition-none',
              monthOpen && 'rotate-180'
            )}
            strokeWidth={2.25}
          />
        </button>
        {monthOpen && (
          <>
            {/* Named as DayPicker names its own arrows (the e2e helper finds
                them by these words); a sideways swipe turns it too. */}
            <button type="button" aria-label="Go to the Previous Month" onClick={() => setMonth((m) => addMonths(m, -1))} className={lineKey}>
              <ChevronLeft className="size-4" />
            </button>
            <button type="button" aria-label="Go to the Next Month" onClick={() => setMonth((m) => addMonths(m, 1))} className={lineKey}>
              <ChevronRight className="size-4" />
            </button>
          </>
        )}
        <span className="flex-1" />
        {away && (
          <button
            type="button"
            data-testid="header-today"
            aria-label="Back to today"
            onClick={() => {
              goToDay(today);
              if (monthOpen) setMonth(startOfMonth(today));
            }}
            className="flex h-[26px] items-center gap-1 rounded-full bg-[var(--m-plate)] px-2.5 text-[12.5px] font-semibold text-foreground"
          >
            <Undo2 aria-hidden className="size-3" strokeWidth={2.25} />
            Today
          </button>
        )}
      </div>

      <div ref={monthBoxRef} style={monthBoxStyle} className="relative">
      {monthMounted ? (
        <div ref={monthInnerRef} style={monthInnerStyle} id="mobile-month" data-testid="mobile-calendar" className="px-0.5">
          <MonthSheetCalendar
            header={false}
            selected={selectedDate}
            month={month}
            onMonthChange={setMonth}
            weekStartsOn={weekStartIndex(weekStartDay)}
            onPick={(date) => {
              goToDay(date);
              setMonthOpen(false, { now: true });
              onFold();
            }}
          />
        </div>
      ) : (
        <WeekStrip
          selectedDate={selectedDate}
          weekStartDay={weekStartDay}
          onPick={(d) => goToDate(d, d > selectedDate ? 'left' : d < selectedDate ? 'right' : null)}
          // goToDate's direction: 'left' moves forward in time (the new day
          // comes in from the right), as the desktop chevrons do.
          onPage={(delta) => goToDate(addDays(selectedDate, delta * 7), delta > 0 ? 'left' : 'right')}
          onScrub={(d) => setSelectedDate(d)}
        />
      )}
      </div>

      <MonthGrabber
        open={monthOpen}
        onOpen={openMonth}
        onPull={(dy) => {
          if (!monthMounted) setMonth(startOfMonth(selectedDate));
          pullMonth(dy);
        }}
        onLetGo={letGoMonth}
      />

      {/* R1 Fill (round 8): the two tracks share the width. Display went up
          to the header's line in round 9. */}
      <div className="flex items-center gap-2">
        <IconTrack
          label="Day or week"
          testIdPrefix="mobile-scope-"
          labels="all"
          className="flex-1"
          value={scope}
          onChange={pickScope}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
          ]}
        />
        <IconTrack
          label="Layout"
          testIdPrefix="mobile-layout-"
          labels="none"
          className="flex-[1.25]"
          value={layout}
          onChange={setLayout}
          options={phoneLayouts(scope).map((l) => ({ value: l, ...LAYOUT_META[l] }))}
        />
      </div>
    </div>
  );
}

const ORGANIZE_KEY_TARGET = { section: 'projects' } as const;

/**
 * Organize, a bare icon on the header's line (round 9; it was the top-left K5
 * key from Kirby's 2026-12-21 R2) (Kirby, 2026-12-21, mock round 3 R2), where
 * the Braindump key was before Braindump became a tab. It opens the Organize
 * page; while the extension is off it stays, inert, and says why.
 */
function OrganizeKey() {
  const on = useOrganizeEnabled();
  const openConsole = useOpenConsole();
  // The page fetched before it is asked for, as the avatar key's Link does for
  // Settings: a bare push waited on two trips to the server after the tap. The
  // press asks again, which costs nothing while the copy is fresh.
  const router = useRouter();
  const warm = useCallback(() => router.prefetch(organizeHref(ORGANIZE_KEY_TARGET)), [router]);
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(warm, 1000);
    return () => clearTimeout(t);
  }, [on, warm]);
  return (
    <button
      type="button"
      data-testid="mobile-organize-key"
      aria-label="Organize"
      aria-description={on ? undefined : ORGANIZE_OFF}
      title={on ? undefined : ORGANIZE_OFF}
      disabled={!on}
      onPointerDown={warm}
      onClick={() => openConsole(ORGANIZE_KEY_TARGET)}
      className="m-bar-key pointer-events-auto flex flex-none items-center justify-center text-foreground disabled:opacity-50"
    >
      <OrganizeGlyph className="size-[18px]" />
    </button>
  );
}

/**
 * Your avatar (or initials), which opens Settings: a K5 key in glass, or with
 * `bare`, a small avatar on Today's line (round 9) with the key's full tap.
 */
export function AvatarKey({ href, bare = false }: { href: string; bare?: boolean }) {
  const user = useSessionUserStore((s) => s.user);
  const email = user?.email ?? null;
  const initials = email ? getInitials(email, user?.displayName ?? null) : null;
  return (
    <Link
      href={href}
      data-testid="mobile-avatar-key"
      // Present once a signed-in user is known (the key itself always shows):
      // what tests/e2e/helpers/app.ts waitForAppReady checks the session by.
      data-signed-in={user ? '' : undefined}
      aria-label="Settings"
      className={cn(
        'pointer-events-auto flex flex-none items-center justify-center overflow-hidden font-semibold text-foreground',
        bare ? 'm-bar-key text-[11px]' : 'm-frost-key text-[14px]'
      )}
    >
      {user?.avatarUrl ? (
        <Avatar className={cn('m-avatar', bare ? 'size-[22px]' : 'size-[30px]')}>
          <AvatarImage src={user.avatarUrl} alt="" />
          <AvatarFallback className={cn('bg-transparent font-semibold text-foreground', bare ? 'text-[10px]' : 'text-[13px]')}>
            {initials ?? <User className="size-[18px]" strokeWidth={1.75} />}
          </AvatarFallback>
        </Avatar>
      ) : initials ? (
        <span
          className={cn(
            'm-avatar grid place-items-center rounded-full',
            // Bare, the initials need an edge of their own to read as a face.
            bare ? 'size-[22px] shadow-[inset_0_0_0_1.25px_currentColor]' : 'size-[30px]'
          )}
        >
          {initials}
        </span>
      ) : (
        <User className="size-[18px]" strokeWidth={1.75} />
      )}
    </Link>
  );
}
