'use client';

import { useAskTab } from '@/lib/use-ask-tab';
import { useShallow } from 'zustand/react/shallow';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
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
import { WeekStrip } from '@/components/mobile/week-strip';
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
import { savedHereText, useSavedHere } from '@/hooks/use-saved-here';
import { SavedHereWords } from '@/components/shell/saved-here-line';
import { useOpenConsole } from '@/lib/console-door';
import { useDisplaySummary } from '@/lib/display-summary';
import { useOrganizeEnabled } from '@/lib/extension-gates';
import { OrganizeGlyph } from '@/components/mobile/tab-glyphs';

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
 *   - Left, a 42pt key in clear glass (.m-head .m-frost-key): Organize.
 *   - Middle, the title as bare words, one line, no key behind them: "Today
 *     Fri, Dec 25 ⌄", a weekday and its date on another day, or on Week the
 *     range and "Week". The layout is not in it (Kirby, 2026-12-26): the
 *     menu shows it.
 *   - Right, the same key with your avatar: Settings.
 *   - Under them, while Display has anything set, one glass chip per
 *     setting (components/mobile/display-chips.tsx), each with its ✕.
 *
 * Behind all of it, a fade to clear (.m-head-fade): the page colour thinning
 * to nothing past the keys, no blur, so nothing reads as a bar.
 *
 * A tap on the title opens the title menu as a card over the list: the title
 * row and the menu (the week strip, then one line of Day | Week, the layouts
 * as icons, Display and the month) become one raised card, and the chips move
 * into the tray under it, as desktop's shelf sits under its card header. The
 * list does not move: `--m-head-h` holds its resting value while the card is
 * out. Another tap on the title, a tap outside the card or Escape folds it.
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
  const [mounted, setMounted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // The Display menu's handle, shared with the shelf at the foot of the row.
  const displayRef = useRef<DisplayMenuHandle>(null);
  const titleRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => setMounted(true), []);
  // Held while the card is out: it lies over the list, which stays put.
  useShellVar(headerRef, '--m-head-h', menuOpen);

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

  // Braindump is a page of its own over Today, with its own top row.
  if (activeTab !== 'today' || braindumpOpen) return null;

  return (
    <header
      ref={headerRef}
      data-testid="mobile-header"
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
      <span aria-hidden className="m-head-fade pointer-events-none absolute inset-x-0 top-0" />

      {/* Open, a tap anywhere off the card folds it. Not a button in the tab
          order: Escape and the title already fold it from the keyboard. */}
      {menuOpen && (
        <div
          aria-hidden
          data-testid="mobile-menu-scrim"
          onClick={fold}
          className="pointer-events-auto fixed inset-0"
        />
      )}

      <div className="relative px-[var(--m-key-gutter)] pt-[var(--m-keys-top)]">
        {/* The tray and the card: nothing at rest, so the keys and the chips
            float on their own frost; open, the tray holds a raised card (the
            title row and the menu) with the chips under it. */}
        <div className={cn('m-head-tray', menuOpen && 'pointer-events-auto')} data-open={menuOpen ? '' : undefined}>
          <div className="m-head-card">
            <div className="flex items-center gap-2">
              <OrganizeKey />

              <button
                ref={titleRef}
                type="button"
                data-testid="header-date"
                // Same machine-readable date as the desktop capsule, so one
                // navigation helper works across both shells. The visible copy
                // is a relative word as often as not, which no format-string
                // assertion could match.
                data-date={mounted ? format(selectedDate, 'yyyy-MM-dd') : ''}
                aria-expanded={menuOpen}
                aria-controls={menuOpen ? 'mobile-title-menu' : undefined}
                // Composed FROM the visible words, not instead of them (WCAG
                // 2.5.3): the readout is the whole of what this button says.
                aria-label={
                  mounted
                    ? `${title}, ${savedHere ? savedHereText(savedHere, 'phone') : subtitle}. Layout and date.`
                    : 'Layout and date'
                }
                onClick={() => setMenuOpen((o) => !o)}
                className="m-head-title pointer-events-auto flex min-w-0 flex-1 select-none items-center justify-center gap-1.5 px-3 text-[15px] leading-5 [-webkit-touch-callout:none]"
              >
                {mounted ? (
                  <>
                    <span className="flex-none truncate font-semibold tracking-[-0.01em] text-foreground">{title}</span>
                    {savedHere ? (
                      // Changes waiting to reach the server take the date's
                      // place (Kirby's A); the date is in the title menu.
                      <span data-testid="saved-here" className="flex min-w-0 items-center gap-1 text-[13px] text-muted-foreground">
                        <SavedHereWords state={savedHere} where="phone" />
                      </span>
                    ) : (
                      <span className="min-w-0 truncate text-muted-foreground">{subtitle}</span>
                    )}
                    <ChevronDown
                      aria-hidden
                      className={cn(
                        'size-3 flex-none text-muted-foreground transition-transform duration-300 motion-reduce:transition-none',
                        menuOpen && 'rotate-180'
                      )}
                      strokeWidth={2.25}
                    />
                  </>
                ) : (
                  // Pre-mount the date is whatever the server rendered; hold the
                  // space rather than paint a value the client may replace.
                  <span className="h-5 w-36" />
                )}
              </button>
              {/* The day's notes (season, trip) as glyphs beside the title, the
                  sentences on tap (components/notices/day-messages.tsx). */}
              <span className="pointer-events-auto flex empty:hidden">
                <DayMessages scope={scope} />
              </span>
              {/* The Display menu, opened from the title menu and the chips. Its
                  own trigger is invisible and inert, so it is never a second
                  tab stop; `open(titleRef)` hands focus back to the title. */}
              <span inert className="pointer-events-none absolute size-0 overflow-hidden opacity-0">
                <DisplayMenu ref={displayRef} surface="canvas" trigger="icon" scope={scope} rows />
              </span>

              <AvatarKey href={settingsHref} />
            </div>

            {menuOpen && mounted && (
              <TitleMenu
                scope={scope}
                layout={layout}
                week={week}
                onFold={fold}
                onDisplay={() => {
                  fold();
                  // After the menu has folded, so the Display menu's own focus
                  // handling is not fighting the title's.
                  setTimeout(() => displayRef.current?.open(titleRef), 0);
                }}
              />
            )}
          </div>

          {/* What the Display menu has set, one chip per setting, while
              anything is. */}
          <DisplayChips menu={displayRef} fallback={titleRef} />
        </div>
      </div>

      {scope === 'day' && layout === 'buckets' && <HeaderPartTrack />}
    </header>
  );
}

/** S1 under the title, on Day × Buckets. */
function HeaderPartTrack() {
  const { part, nowPart, pick } = usePhonePart();
  // Inside the header, so the frost band reaches under it too and the parts
  // scrolled up beside it blur rather than show through (Kirby, 2026-12-21).
  return <PartTrack part={part} nowPart={nowPart} onPick={pick} className="relative px-[var(--m-key-gutter)] pt-2" />;
}

/**
 * The title menu, inside the card under the title row: the week strip, then
 * one line (M1, Kirby 2026-12-26): Day | Week, the layouts as icons alone, and
 * two keys, Display and the month. Rows (Snug or Compact) lives in Display.
 */
function TitleMenu({
  scope,
  layout,
  week,
  onFold,
  onDisplay,
}: {
  scope: 'day' | 'week';
  layout: ViewLayout;
  week: Date[];
  /** A day picked from the month folds the whole card, as it always has. */
  onFold: () => void;
  onDisplay: () => void;
}) {
  const { selectedDate, setSelectedDate, weekStartDay } = usePlannerStore(
    useShallow((s) => ({ selectedDate: s.selectedDate, setSelectedDate: s.setSelectedDate, weekStartDay: s.weekStartDay }))
  );
  const { setScope, setLayout } = useViewStore(useShallow((s) => ({ setScope: s.setScope, setLayout: s.setLayout })));
  const displayLit = useDisplaySummary('canvas').activeCount > 0;
  // The month opens in place, from the strip (round 8): the month line's
  // name or the grabber under the strip.
  const [monthOpen, setMonthOpen] = useState(false);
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

      {monthOpen ? (
        <div id="mobile-month" data-testid="mobile-calendar" className="px-0.5">
          <MonthSheetCalendar
            header={false}
            selected={selectedDate}
            month={month}
            onMonthChange={setMonth}
            weekStartsOn={weekStartIndex(weekStartDay)}
            onPick={(date) => {
              goToDay(date);
              setMonthOpen(false);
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

      <MonthGrabber open={monthOpen} onOpen={openMonth} />

      {/* R1 Fill (round 8): the two tracks share the width, Display at the
          end; the month key is gone, since the strip opens the month. */}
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
        <button
          type="button"
          data-testid="mobile-display-open"
          aria-label={displayLit ? 'Display, some settings on' : 'Display'}
          aria-haspopup="dialog"
          onClick={onDisplay}
          className="pointer-events-auto relative grid size-[38px] flex-none place-items-center rounded-[11px] bg-[var(--m-plate)] text-muted-foreground transition-colors active:text-foreground"
        >
          <SlidersHorizontal className="size-[17px]" strokeWidth={1.75} />
          {displayLit && (
            <span aria-hidden className="absolute right-[7px] top-[7px] size-[6px] rounded-full bg-primary" />
          )}
        </button>
      </div>
    </div>
  );
}

/**
 * The grabber under the strip: pull down to open the month in place, up to
 * fold it; a tap toggles. A pointer-only twin of the month line's name, which
 * is the control a screen reader or keyboard uses, so it is hidden from both.
 */
function MonthGrabber({ open, onOpen }: { open: boolean; onOpen: (open: boolean) => void }) {
  const start = useRef<number | null>(null);
  const done = useRef(false);
  return (
    <div
      aria-hidden
      data-testid="mobile-month-grabber"
      onPointerDown={(e) => {
        start.current = e.clientY;
        done.current = false;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current == null || done.current) return;
        const dy = e.clientY - start.current;
        if ((dy > 20 && !open) || (dy < -20 && open)) {
          done.current = true;
          onOpen(!open);
        }
      }}
      onPointerUp={() => {
        if (start.current != null && !done.current) onOpen(!open);
        start.current = null;
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
      className="grid h-4 cursor-ns-resize touch-none place-items-center"
    >
      <span className="h-1 w-[34px] rounded-full bg-muted-foreground/40" />
    </div>
  );
}

/**
 * The top-left K5 key: Organize (Kirby, 2026-12-21, mock round 3 R2), where
 * the Braindump key was before Braindump became a tab. It opens the Organize
 * page; while the extension is off it stays, inert, and says why.
 */
function OrganizeKey() {
  const on = useOrganizeEnabled();
  const openConsole = useOpenConsole();
  return (
    <button
      type="button"
      data-testid="mobile-organize-key"
      aria-label="Organize"
      aria-description={on ? undefined : ORGANIZE_OFF}
      title={on ? undefined : ORGANIZE_OFF}
      disabled={!on}
      onClick={() => openConsole({ section: 'projects' })}
      className="m-frost-key pointer-events-auto flex flex-none items-center justify-center text-foreground disabled:opacity-50"
    >
      <OrganizeGlyph className="size-[19px]" />
    </button>
  );
}

/** The top-right K5 key: your avatar (or initials), which opens Settings. */
export function AvatarKey({ href }: { href: string }) {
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
      className="m-frost-key pointer-events-auto flex flex-none items-center justify-center overflow-hidden text-[14px] font-semibold text-foreground"
    >
      {user?.avatarUrl ? (
        <Avatar className="m-avatar size-[30px]">
          <AvatarImage src={user.avatarUrl} alt="" />
          <AvatarFallback className="bg-transparent text-[13px] font-semibold text-foreground">
            {initials ?? <User className="size-[18px]" strokeWidth={1.75} />}
          </AvatarFallback>
        </Avatar>
      ) : initials ? (
        <span className="m-avatar grid size-[30px] place-items-center rounded-full">{initials}</span>
      ) : (
        <User className="size-[18px]" strokeWidth={1.75} />
      )}
    </Link>
  );
}
