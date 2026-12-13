'use client';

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
  CalendarDays,
  Inbox,
  SlidersHorizontal,
  User,
} from 'lucide-react';
import { getInitials } from '@/components/planner/user-profile-dropdown';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Calendar as CalendarComponent } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DisplayMenu, type DisplayMenuHandle } from '@/components/primitives/display-menu';
import { DisplayShelf } from '@/components/primitives/display-shelf';
import { DayMessages } from '@/components/notices/day-messages';
import { IconTrack } from '@/components/mobile/icon-track';
import { PartTrack } from '@/components/mobile/part-track';
import { usePhonePart } from '@/hooks/use-phone-part';
import { useBraindumpOpenCount } from '@/hooks/use-braindump-open-count';
import { useShellVar } from '@/hooks/use-shell-var';
import { usePlannerStore } from '@/lib/planner-store';
import { chatOffered, useMobileNavStore, shownMobileTab } from '@/lib/mobile-nav-store';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { useSessionUserStore } from '@/lib/session-user-store';
import { useViewStore, type PhoneDensity, type ViewLayout } from '@/lib/view-store';
import { goToDate } from '@/lib/nav-commands';
import { phoneLayouts, phoneView, weekOf, weekRangeLabel, weekStartIndex } from '@/lib/phone-today';
import { cn } from '@/lib/utils';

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
const DENSITIES: { value: PhoneDensity; label: string }[] = [
  { value: 'comfortable', label: 'Snug' },
  { value: 'compact', label: 'Compact' },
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
 * Week, the layouts on the icon track, and a quiet row with Back to today,
 * the row size, Display… and a calendar for far dates. Another tap on the
 * title folds it.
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
  const activeTab = shownMobileTab(storedTab, chatOffered(useAICapabilities()));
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
  const Chevron = menuOpen ? ChevronUp : ChevronDown;

  if (activeTab !== 'today') return null;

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
          <BraindumpKey />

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
              aria-label={mounted ? `${title}, ${subtitle}. Layout and date.` : 'Layout and date'}
              onClick={() => setMenuOpen((o) => !o)}
              className="pointer-events-auto flex min-w-0 select-none flex-col items-center rounded-lg px-2 py-0.5 text-center [-webkit-touch-callout:none]"
            >
              {mounted ? (
                <>
                  <span className="max-w-full truncate text-[17px] font-semibold leading-[21px] tracking-[-0.01em] text-foreground">
                    {title}
                  </span>
                  <span className="flex max-w-full items-center gap-0.5 text-[13px] leading-4 text-muted-foreground">
                    <span className="truncate">{subtitle}</span>
                    <Chevron aria-hidden className="size-3 flex-none" strokeWidth={2} />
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
  return <PartTrack part={part} nowPart={nowPart} onPick={pick} className="px-[var(--m-key-gutter)] pt-2" />;
}

/**
 * E2's body, under the title on the header's paper card: the week strip, Day
 * or Week with the layouts, and a quiet row of the rest.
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
  const [calendarOpen, setCalendarOpen] = useState(false);
  const today = new Date();
  // "Back to today" while the day (or, on Week, the week) on screen is not it.
  const away = scope === 'week' ? !week.some((d) => isSameDay(d, today)) : !isToday(selectedDate);

  // The strip pages a week at a time under a sideways swipe.
  const swipe = useSwipeable({
    onSwipedLeft: () => goToDate(addDays(selectedDate, 7), 'right'),
    onSwipedRight: () => goToDate(addDays(selectedDate, -7), 'left'),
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
              onClick={() => goToDate(d, d > selectedDate ? 'right' : d < selectedDate ? 'left' : null)}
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

      <div className="flex items-center gap-3">
        <div role="group" aria-label="Day or week" className="flex flex-none items-center gap-3 pl-1">
          {(['day', 'week'] as const).map((s) => (
            <button
              key={s}
              type="button"
              data-testid={`mobile-scope-${s}`}
              aria-pressed={scope === s}
              onClick={() => pickScope(s)}
              className={cn(
                'py-1 text-[14px] transition-colors',
                scope === s ? 'font-semibold text-foreground' : 'text-muted-foreground'
              )}
            >
              {s === 'day' ? 'Day' : 'Week'}
            </button>
          ))}
        </div>
        <IconTrack
          label="Layout"
          testIdPrefix="mobile-layout-"
          className="min-w-0 flex-1"
          value={layout}
          onChange={setLayout}
          options={phoneLayouts(scope).map((l) => ({ value: l, ...LAYOUT_META[l] }))}
        />
      </div>

      <div className="flex items-center gap-1 text-[13px]">
        {away && (
          <button
            type="button"
            data-testid="header-today"
            onClick={() => {
              goToDate(today, selectedDate > today ? 'left' : 'right');
            }}
            className="h-8 rounded-[9px] px-2 font-medium text-foreground transition-colors hover:bg-accent"
          >
            Back to today
          </button>
        )}
        <div role="group" aria-label="Rows" className="ml-auto flex items-center">
          {DENSITIES.map((d) => (
            <button
              key={d.value}
              type="button"
              data-testid={`mobile-density-${d.value}`}
              aria-pressed={d.value === density}
              onClick={() => setDensity(d.value)}
              className={cn(
                'h-8 rounded-[9px] px-2 transition-colors',
                d.value === density ? 'font-medium text-foreground' : 'text-muted-foreground'
              )}
            >
              {d.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-testid="mobile-display-open"
          onClick={onDisplay}
          className="flex h-8 items-center gap-1.5 rounded-[9px] px-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <SlidersHorizontal className="size-4" />
          Display…
        </button>
        <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="mobile-calendar-open"
              aria-label="Go to date"
              className="grid size-8 place-items-center rounded-[9px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <CalendarDays className="size-4" strokeWidth={1.75} />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="end" sideOffset={8} data-testid="mobile-calendar">
            <CalendarComponent
              mode="single"
              selected={selectedDate}
              // Without this the picker opens on the CURRENT month whatever
              // the cursor is on (react-day-picker takes `today`, not
              // `selected`, as its initial month).
              defaultMonth={selectedDate}
              weekStartsOn={weekStartIndex(weekStartDay)}
              onSelect={(date) => {
                if (date) setSelectedDate(date);
                setCalendarOpen(false);
                onFold();
              }}
            />
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

/** The top-left K5 key: Braindump, with how many are waiting. */
function BraindumpKey() {
  const count = useBraindumpOpenCount();
  const open = useMobileNavStore((s) => s.braindumpOpen);
  return (
    <button
      type="button"
      data-testid="mobile-braindump-count"
      aria-label={count === null ? 'Braindump' : `Braindump, ${count} ${count === 1 ? 'item' : 'items'}`}
      aria-expanded={open}
      onClick={() => useMobileNavStore.getState().setBraindumpOpen(!open)}
      className="m-frost-key pointer-events-auto flex flex-none items-center justify-center gap-1.5 px-[11px] text-[15px] font-semibold tabular-nums text-foreground"
    >
      <Inbox className="size-[19px]" strokeWidth={1.75} />
      {count !== null && count > 0 && <span className="font-num">{count}</span>}
    </button>
  );
}

/** The top-right K5 key: your avatar (or initials), which opens Settings. */
function AvatarKey({ href }: { href: string }) {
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
