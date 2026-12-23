'use client';

import { useAskTab } from '@/lib/use-ask-tab';
import { useShallow } from 'zustand/react/shallow';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useSwipeable } from 'react-swipeable';
import { addDays, format, isSameDay, isToday, isTomorrow, isYesterday } from 'date-fns';
import {
  Rows3,
  List,
  Clock,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Ellipsis,
  Menu,
  AlignJustify,
  CalendarDays,
  SlidersHorizontal,
  User,
} from 'lucide-react';
import { getInitials } from '@/components/planner/user-profile-dropdown';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { MonthSheetCalendar } from '@/components/mobile/month-sheet-calendar';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { DisplayMenu, type DisplayMenuHandle } from '@/components/primitives/display-menu';
import { DisplayShelf } from '@/components/primitives/display-shelf';
import { DayMessages } from '@/components/notices/day-messages';
import { IconTrack } from '@/components/mobile/icon-track';
import { PartTrack } from '@/components/mobile/part-track';
import { usePhonePart } from '@/hooks/use-phone-part';
import { useShellVar } from '@/hooks/use-shell-var';
import { usePlannerStore } from '@/lib/planner-store';
import { useMobileNavStore, shownMobileTab } from '@/lib/mobile-nav-store';
import { useSessionUserStore } from '@/lib/session-user-store';
import { useViewStore, type PhoneDensity, type ViewLayout } from '@/lib/view-store';
import { goToDate, goToDay } from '@/lib/nav-commands';
import { phoneLayouts, phoneView, weekOf, weekRangeLabel, weekStartIndex } from '@/lib/phone-today';
import { cn } from '@/lib/utils';
import { savedHereText, useSavedHere } from '@/hooks/use-saved-here';
import { SavedHereWords } from '@/components/shell/saved-here-line';
import { useOpenConsole } from '@/lib/console-door';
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

/** The phone's two row heights. */
const DENSITIES: { value: PhoneDensity; label: string; icon: typeof Rows3 }[] = [
  { value: 'comfortable', label: 'Snug', icon: Menu },
  { value: 'compact', label: 'Compact', icon: AlignJustify },
];

/**
 * Mobile header on Today: the K5 top keys of the mobile overhaul (phase 1,
 * spec in /mnt/project-files/handoffs/mobile-overhaul-build.md), drawn the
 * same as the iPhone app's. It floats over the view, which scrolls under it:
 *
 *   - Left, a 42pt frosted key: Braindump, with how many are waiting. It
 *     opens the braindump sheet (phase 3 turns it into the drawer).
 *   - Right, the same key with your avatar: Settings.
 *   - Middle, the title: "Today" over "Sat, Dec 12 · List ⌄", or on Week the
 *     range, "Dec 6 to 12" over "Week · Schedule ⌄".
 *
 * A tap on the title opens E2, the title menu (phase 2, mock #d-r11): the
 * header itself grows downward onto a paper card and pushes the list, holding
 * the week strip (today's number in lime, the chosen day on a plate), Day or
 * Week and the layouts as two tracks on one line, and ⋯ (T2, 2026-12-15),
 * whose sheet holds the row size, Display and Pick a month. Back to today
 * shows under the tracks while you are away. Another tap on the title folds it.
 *
 * On Day × Buckets the part track (S1) hangs under the title and stays as the
 * list scrolls (components/mobile/part-track.tsx).
 *
 * Behind the title only, a paper fade, so rows scrolling up go quiet under the
 * words while the corners stay clear and the keys' frost has rows to blur.
 * The Display shelf hangs under the row whenever it has something to say, and
 * the header publishes its height as `--m-head-h` so the view starts below it.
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
  useShellVar(headerRef, '--m-head-h');

  const layoutLabel = LAYOUT_META[layout].label;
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
  const subtitle =
    scope === 'week' ? `Week · ${layoutLabel}` : `${format(selectedDate, 'EEE, MMM d')} · ${layoutLabel}`;
  const savedHere = useSavedHere();
  const Chevron = menuOpen ? ChevronUp : ChevronDown;

  // Braindump is a page of its own over Today, with its own top row.
  if (activeTab !== 'today' || braindumpOpen) return null;

  return (
    <header
      ref={headerRef}
      data-testid="mobile-header"
      data-menu-open={menuOpen ? 'true' : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && menuOpen) {
          setMenuOpen(false);
          titleRef.current?.focus();
        }
      }}
      // Floats over the view. The header itself takes no taps, so a row
      // under its empty middle band is still a row; each control opts back in.
      className="pointer-events-none absolute inset-x-0 top-0 z-30"
    >
      <span aria-hidden className="m-top-fade pointer-events-none absolute inset-x-0 top-0" />

      {/* E2: open, the header's own top grows onto a paper card that holds
          the title menu. Closed, the card is not there and the keys float. */}
      <div className={cn('relative', menuOpen && 'm-title-card pointer-events-auto')}>
        <div className="relative flex items-center gap-2 px-[var(--m-key-gutter)] pt-[var(--m-keys-top)]">
          <OrganizeKey />

          <div className="flex min-w-0 flex-1 items-center justify-center gap-0.5">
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
              aria-label={mounted ? `${title}, ${savedHere ? savedHereText(savedHere, 'phone') : subtitle}. Layout and date.` : 'Layout and date'}
              onClick={() => setMenuOpen((o) => !o)}
              className="pointer-events-auto flex min-w-0 select-none flex-col items-center rounded-lg px-2 py-0.5 text-center [-webkit-touch-callout:none]"
            >
              {mounted ? (
                <>
                  <span className="max-w-full truncate text-[17px] font-semibold leading-[21px] tracking-[-0.01em] text-foreground">
                    {title}
                  </span>
                  <span className="flex max-w-full items-center gap-0.5 text-[13px] leading-4 text-muted-foreground">
                    {savedHere ? (
                      // Changes waiting to reach the server take the date's
                      // place (Kirby's A); the date is in the title menu.
                      <span data-testid="saved-here" className="flex min-w-0 items-center gap-1">
                        <SavedHereWords state={savedHere} where="phone" />
                      </span>
                    ) : (
                      <>
                        <span className="truncate">{subtitle}</span>
                        <Chevron aria-hidden className="size-3 flex-none" strokeWidth={2} />
                      </>
                    )}
                  </span>
                </>
              ) : (
                // Pre-mount the date is whatever the server rendered; hold the
                // space rather than paint a value the client may replace.
                <span className="h-[37px] w-36" />
              )}
            </button>
            {/* The day's notes (season, trip) as glyphs beside the title, the
                sentences on tap (components/notices/day-messages.tsx). */}
            <span className="pointer-events-auto flex empty:hidden">
              <DayMessages scope={scope} />
            </span>
            {/* The Display menu, opened from the title menu. Its own trigger
                is invisible and inert, so it is never a second tab stop;
                `open(titleRef)` anchors the panel on the title. */}
            <span inert className="pointer-events-none absolute size-0 overflow-hidden opacity-0">
              <DisplayMenu ref={displayRef} surface="canvas" trigger="icon" scope={scope} />
            </span>
          </div>

          <AvatarKey href={settingsHref} />
        </div>

        {menuOpen && mounted && (
          <TitleMenu
            scope={scope}
            layout={layout}
            week={week}
            onFold={() => setMenuOpen(false)}
            onDisplay={() => {
              setMenuOpen(false);
              // After the menu has folded, so the Display menu's own focus
              // handling is not fighting the title's.
              setTimeout(() => displayRef.current?.open(titleRef), 0);
            }}
          />
        )}
      </div>

      {scope === 'day' && layout === 'buckets' && <HeaderPartTrack />}

      <div className="pointer-events-auto relative flex flex-col gap-1 px-4 pt-1.5 empty:hidden">
        {/* The Display shelf: what the Display menu has set, in words, while
            anything is. */}
        <DisplayShelf surface="canvas" menu={displayRef} touch className="px-1 pt-0 pb-1" />
      </div>
    </header>
  );
}

/** S1 under the title, on Day × Buckets. */
function HeaderPartTrack() {
  const { part, nowPart, pick } = usePhonePart();
  // On paper of its own, full width and up to the top edge (behind the keys):
  // the title's fade leaves the corners
  // clear for the keys, so without it the parts scrolled up beside and under
  // the track and showed through (Kirby, 2026-12-21).
  return (
    <div className="relative">
      <span aria-hidden className="m-track-fade pointer-events-none absolute inset-x-0 -top-24 -bottom-5 -z-10" />
      <PartTrack part={part} nowPart={nowPart} onPick={pick} className="px-[var(--m-key-gutter)] pt-2" />
    </div>
  );
}

/**
 * E2's body, under the title on the header's paper card: the week strip, then
 * T2's one line (Day | Week, the layouts, ⋯).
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
  onFold: () => void;
  onDisplay: () => void;
}) {
  const { selectedDate, setSelectedDate, weekStartDay } = usePlannerStore(
    useShallow((s) => ({ selectedDate: s.selectedDate, setSelectedDate: s.setSelectedDate, weekStartDay: s.weekStartDay }))
  );
  const { setScope, setLayout } = useViewStore(useShallow((s) => ({ setScope: s.setScope, setLayout: s.setLayout })));
  const density = useViewStore((s) => s.phoneDensity);
  const setDensity = useViewStore((s) => s.setPhoneDensity);
  const [moreOpen, setMoreOpen] = useState(false);
  const [monthOpen, setMonthOpen] = useState(false);
  const today = new Date();
  // "Back to today" while the day (or, on Week, the week) on screen is not it.
  const away = scope === 'week' ? !week.some((d) => isSameDay(d, today)) : !isToday(selectedDate);

  // The strip pages a week at a time under a sideways swipe. The direction is
  // goToDate's: 'left' moves forward in time (the new day comes in from the
  // right), 'right' moves back, the same as the desktop chevrons.
  const swipe = useSwipeable({
    onSwipedLeft: () => goToDate(addDays(selectedDate, 7), 'left'),
    onSwipedRight: () => goToDate(addDays(selectedDate, -7), 'right'),
    trackMouse: false,
    delta: 40,
  });

  const pickScope = (next: 'day' | 'week') => {
    if (next === scope) return;
    // Week has no Buckets on the phone: carry Buckets over as List.
    if (next === 'week' && layout === 'buckets') setLayout('list');
    setScope(next);
  };

  return (
    <div
      id="mobile-title-menu"
      data-testid="mobile-view-menu"
      // A slide only, no fade: the strip's lime today would otherwise be
      // faded through this parent's opacity (CLAUDE.md's accent rule).
      className="flex flex-col gap-3 px-[var(--m-key-gutter)] pt-3 pb-3.5 animate-in slide-in-from-top-2 duration-200 motion-reduce:animate-none"
    >
      <div role="group" aria-label="Week" className="grid grid-cols-7 gap-1" {...swipe}>
        {week.map((d) => {
          const chosen = isSameDay(d, selectedDate);
          const isNow = isSameDay(d, today);
          return (
            <button
              key={d.toDateString()}
              type="button"
              data-testid="week-day"
              data-date={format(d, 'yyyy-MM-dd')}
              aria-pressed={chosen}
              aria-label={format(d, 'EEEE, MMMM d') + (isNow ? ', today' : '')}
              onClick={() => goToDate(d, d > selectedDate ? 'left' : d < selectedDate ? 'right' : null)}
              className={cn(
                'flex h-[52px] flex-col items-center justify-center gap-0.5 rounded-[12px] transition-colors',
                chosen && 'bg-[var(--m-key-face)] shadow-[inset_0_0_0_0.5px_var(--m-key-hair),0_1px_3px_rgb(0_0_0/8%)]'
              )}
            >
              <span className="text-[10px] font-medium uppercase leading-3 text-muted-foreground">
                {format(d, 'EEEEE')}
              </span>
              <span
                className={cn(
                  'text-[17px] leading-5 tabular-nums',
                  isNow ? 'font-semibold text-day-today' : 'text-foreground'
                )}
              >
                {format(d, 'd')}
              </span>
            </button>
          );
        })}
      </div>

      {/* T2 (Kirby, 2026-12-15): the whole view on one line, Day | Week and
          the layouts as two tracks of one height and well, then ⋯ for what
          is set once (Rows, Display, a far date). */}
      <div className="flex items-center gap-2">
        <IconTrack
          label="Day or week"
          testIdPrefix="mobile-scope-"
          labels="all"
          className="w-[124px] flex-none"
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
          className="min-w-0 flex-1"
          value={layout}
          onChange={setLayout}
          options={phoneLayouts(scope).map((l) => ({ value: l, ...LAYOUT_META[l] }))}
        />
        <button
          type="button"
          data-testid="mobile-view-more"
          aria-label="More view settings"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          className="grid size-[38px] flex-none place-items-center rounded-[12px] bg-[color-mix(in_oklab,var(--surface-3)_86%,transparent)] text-muted-foreground shadow-[inset_0_0_0_0.5px_var(--m-key-hair)] transition-colors active:text-foreground"
        >
          <Ellipsis className="size-[18px]" strokeWidth={1.75} />
        </button>
      </div>

      {away && (
        <button
          type="button"
          data-testid="header-today"
          onClick={() => {
            goToDay(today);
          }}
          className="-my-1 h-8 self-start rounded-[9px] px-1 text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
        >
          Back to today
        </button>
      )}

      {/* The ⋯ sheet: Rows, Display and Pick a month, or the month itself. */}
      <Drawer
        open={moreOpen}
        onOpenChange={(o) => {
          setMoreOpen(o);
          if (!o) setMonthOpen(false);
        }}
      >
        <DrawerContent data-testid="mobile-view-sheet">
          <DrawerHeader className="pb-1">
            {/* On the month the month's own name is the heading; the sheet's
                title stays for screen readers only. */}
            <DrawerTitle className={monthOpen ? 'sr-only' : 'text-left'}>{monthOpen ? 'Pick a month' : 'View'}</DrawerTitle>
            <DrawerDescription className="sr-only">
              {monthOpen ? 'Go to any day.' : 'Row size, what shows, and a far date.'}
            </DrawerDescription>
          </DrawerHeader>
          {monthOpen ? (
            <div className="px-3 pt-1 pb-[max(16px,env(safe-area-inset-bottom))]" data-testid="mobile-calendar">
              <MonthSheetCalendar
                selected={selectedDate}
                weekStartsOn={weekStartIndex(weekStartDay)}
                onPick={(date) => {
                  setSelectedDate(date);
                  setMoreOpen(false);
                  setMonthOpen(false);
                  onFold();
                }}
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1 px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
              <div className="flex items-center gap-3 py-1.5">
                <span className="w-12 flex-none text-[13px] text-muted-foreground">Rows</span>
                <IconTrack
                  label="Rows"
                  testIdPrefix="mobile-density-"
                  labels="all"
                  className="flex-1"
                  value={density}
                  onChange={setDensity}
                  options={DENSITIES}
                />
              </div>
              <SheetRow
                testId="mobile-display-open"
                icon={SlidersHorizontal}
                label="Display"
                onClick={() => {
                  setMoreOpen(false);
                  onDisplay();
                }}
              />
              <SheetRow
                testId="mobile-calendar-open"
                icon={CalendarDays}
                label="Pick a month"
                onClick={() => setMonthOpen(true)}
              />
            </div>
          )}
        </DrawerContent>
      </Drawer>
    </div>
  );
}

/** A line of the ⋯ sheet that leads somewhere: icon, words, chevron. */
function SheetRow({
  testId,
  icon: Icon,
  label,
  onClick,
}: {
  testId: string;
  icon: typeof Rows3;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="flex h-11 items-center gap-3 rounded-[10px] px-1 text-left text-[15px] text-foreground transition-colors active:bg-accent"
    >
      <Icon className="size-[18px] flex-none text-muted-foreground" strokeWidth={1.75} />
      <span className="flex-1">{label}</span>
      <ChevronRight className="size-4 flex-none text-muted-foreground/70" strokeWidth={1.75} />
    </button>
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
        <Avatar className="size-[30px]">
          <AvatarImage src={user.avatarUrl} alt="" />
          <AvatarFallback className="bg-transparent text-[13px] font-semibold text-foreground">
            {initials ?? <User className="size-[18px]" strokeWidth={1.75} />}
          </AvatarFallback>
        </Avatar>
      ) : initials ? (
        <span>{initials}</span>
      ) : (
        <User className="size-[18px]" strokeWidth={1.75} />
      )}
    </Link>
  );
}
