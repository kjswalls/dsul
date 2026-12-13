'use client';

import { useShallow } from 'zustand/react/shallow';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { format, isToday, isTomorrow, isYesterday } from 'date-fns';
import { Rows3, List, Clock, ChevronDown, Inbox, SlidersHorizontal, User } from 'lucide-react';
import { getInitials } from '@/components/planner/user-profile-dropdown';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Calendar as CalendarComponent } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DisplayMenu, type DisplayMenuHandle } from '@/components/primitives/display-menu';
import { DisplayShelf } from '@/components/primitives/display-shelf';
import { DayMessages } from '@/components/notices/day-messages';
import { useBraindumpOpenCount } from '@/hooks/use-braindump-open-count';
import { useShellVar } from '@/hooks/use-shell-var';
import { usePlannerStore } from '@/lib/planner-store';
import { chatOffered, useMobileNavStore, shownMobileTab } from '@/lib/mobile-nav-store';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { useSessionUserStore } from '@/lib/session-user-store';
import { useViewStore, type PhoneDensity, type ViewLayout } from '@/lib/view-store';
import { goToDate } from '@/lib/nav-commands';
import { cn } from '@/lib/utils';

interface MobileHeaderProps {
  /** Where the avatar key goes: Settings, as a real link (it prefetches). */
  settingsHref: string;
}

/**
 * The layouts a phone offers. Mobile is day-only, so this is a subset of the
 * desktop capsule's matrix — there is no scope axis to cross.
 */
const LAYOUTS: { value: ViewLayout; label: string; icon: typeof Rows3 }[] = [
  { value: 'buckets', label: 'Buckets', icon: Rows3 },
  { value: 'list', label: 'List', icon: List },
  { value: 'schedule', label: 'Schedule', icon: Clock },
];

/** The phone's two row heights. */
const DENSITIES: { value: PhoneDensity; label: string }[] = [
  { value: 'comfortable', label: 'Snug' },
  { value: 'compact', label: 'Compact' },
];

/**
 * The week-start preference as date-fns' index.
 *
 * The Go to date popover's month grid reads it, so the phone's calendar starts
 * its weeks where the desktop's do; react-day-picker takes the en-US default
 * (Sunday) unless told otherwise.
 */
function weekStartIndex(day: 'sunday' | 'monday' | 'saturday'): 0 | 1 | 6 {
  return day === 'monday' ? 1 : day === 'saturday' ? 6 : 0;
}

/**
 * Mobile header on Today: the K5 top keys of the mobile overhaul (phase 1,
 * spec in /mnt/project-files/handoffs/mobile-overhaul-build.md), drawn the
 * same as the iPhone app's. It floats over the view, which scrolls under it:
 *
 *   - Left, a 42pt frosted key: Braindump, with how many are waiting. It
 *     opens the braindump sheet (phase 3 turns it into the drawer).
 *   - Right, the same key with your avatar: Settings.
 *   - Middle, the title: "Today" over "Sat, Dec 12 · List ⌄". A tap opens one
 *     popover with the layouts, the row size, Display… and Go to date (the
 *     E2 title menu replaces it in phase 2).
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
  const { selectedDate, setSelectedDate, weekStartDay } = usePlannerStore(
    useShallow((s) => ({ selectedDate: s.selectedDate, setSelectedDate: s.setSelectedDate, weekStartDay: s.weekStartDay }))
  );
  const { layout, setLayout } = useViewStore(useShallow((s) => ({ layout: s.layout, setLayout: s.setLayout })));
  const density = useViewStore((s) => s.phoneDensity);
  const setDensity = useViewStore((s) => s.setPhoneDensity);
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

  const currentLayout = LAYOUTS.find((l) => l.value === layout) ?? LAYOUTS[0];

  // A relative word where there is one, because "Today" is the phone's whole
  // orientation; otherwise the weekday carries it.
  const relativeDay = isToday(selectedDate)
    ? 'Today'
    : isTomorrow(selectedDate)
      ? 'Tomorrow'
      : isYesterday(selectedDate)
        ? 'Yesterday'
        : null;
  const title = relativeDay ?? format(selectedDate, 'EEEE');
  const subtitle = `${format(selectedDate, 'EEE, MMM d')} · ${currentLayout.label}`;
  const onToday = isToday(selectedDate);

  if (activeTab !== 'today') return null;

  return (
    <header
      ref={headerRef}
      data-testid="mobile-header"
      // Floats over the view. The header itself takes no taps, so a row
      // under its empty middle band is still a row; each control opts back in.
      className="pointer-events-none absolute inset-x-0 top-0 z-30"
    >
      <span aria-hidden className="m-top-fade pointer-events-none absolute inset-x-0 top-0" />

      <div className="relative flex items-center gap-2 px-[var(--m-key-gutter)] pt-[var(--m-keys-top)]">
        <BraindumpKey />

        <div className="flex min-w-0 flex-1 items-center justify-center gap-0.5">
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger asChild>
              <button
                ref={titleRef}
                type="button"
                data-testid="header-date"
                // Same machine-readable date as the desktop capsule, so one
                // navigation helper works across both shells. The visible copy
                // is a relative word as often as not, which no format-string
                // assertion could match.
                data-date={mounted ? format(selectedDate, 'yyyy-MM-dd') : ''}
                // Composed FROM the visible words, not instead of them (WCAG
                // 2.5.3): the readout is the whole of what this button says.
                aria-label={mounted ? `${title}, ${subtitle}. Layout and date.` : 'Layout and date'}
                className="pointer-events-auto flex min-w-0 select-none flex-col items-center rounded-lg px-2 py-0.5 text-center [-webkit-touch-callout:none]"
              >
                {mounted ? (
                  <>
                    <span className="max-w-full truncate text-[17px] font-semibold leading-[21px] tracking-[-0.01em] text-foreground">
                      {title}
                    </span>
                    <span className="flex max-w-full items-center gap-0.5 text-[13px] leading-4 text-muted-foreground">
                      <span className="truncate">{subtitle}</span>
                      <ChevronDown aria-hidden className="size-3 flex-none" strokeWidth={2} />
                    </span>
                  </>
                ) : (
                  // Pre-mount the date is whatever the server rendered; hold the
                  // space rather than paint a value the client may replace.
                  <span className="h-[37px] w-36" />
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="center" sideOffset={10} data-testid="mobile-view-menu">
              <div className="flex flex-col gap-2 p-3 pb-1">
                {mounted && !onToday && (
                  <button
                    type="button"
                    data-testid="header-today"
                    onClick={() => {
                      goToDate(new Date(), selectedDate > new Date() ? 'right' : 'left');
                      setMenuOpen(false);
                    }}
                    className="h-8 rounded-[9px] bg-surface-3 text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
                  >
                    Back to today
                  </button>
                )}
                <Segmented label="Layout">
                  {LAYOUTS.map((l) => (
                    <SegmentKey
                      key={l.value}
                      testId={`mobile-layout-${l.value}`}
                      pressed={l.value === layout}
                      onClick={() => {
                        setLayout(l.value);
                        setMenuOpen(false);
                      }}
                    >
                      <l.icon className="size-4" strokeWidth={1.75} />
                      {l.label}
                    </SegmentKey>
                  ))}
                </Segmented>
                <div className="flex items-center gap-2">
                  <Segmented label="Rows" className="flex-1">
                    {DENSITIES.map((d) => (
                      <SegmentKey
                        key={d.value}
                        testId={`mobile-density-${d.value}`}
                        pressed={d.value === density}
                        onClick={() => setDensity(d.value)}
                      >
                        {d.label}
                      </SegmentKey>
                    ))}
                  </Segmented>
                  <button
                    type="button"
                    data-testid="mobile-display-open"
                    onClick={() => {
                      setMenuOpen(false);
                      // After this popover has closed, so the Display menu's
                      // own focus handling is not fighting this one's return.
                      setTimeout(() => displayRef.current?.open(titleRef), 0);
                    }}
                    className="flex h-8 items-center gap-1.5 rounded-[9px] px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <SlidersHorizontal className="size-4" />
                    Display…
                  </button>
                </div>
              </div>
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
                  setMenuOpen(false);
                }}
              />
            </PopoverContent>
          </Popover>
          {/* The day's notes (season, trip) as glyphs beside the title, the
              sentences on tap (components/notices/day-messages.tsx). */}
          <span className="pointer-events-auto flex empty:hidden">
            <DayMessages scope="day" />
          </span>
          {/* The Display menu, opened from the title's popover. Its own
              trigger is invisible and inert, so it is never a second tab
              stop; `open(titleRef)` anchors the panel on the title. The
              `scope="day"` is because this shell IS day-only. */}
          <span inert className="pointer-events-none absolute size-0 overflow-hidden opacity-0">
            <DisplayMenu ref={displayRef} surface="canvas" trigger="icon" scope="day" />
          </span>
        </div>

        <AvatarKey href={settingsHref} />
      </div>

      <div className="pointer-events-auto relative flex flex-col gap-1 px-4 pt-1.5 empty:hidden">
        {/* The Display shelf: what the Display menu has set, in words, while
            anything is. */}
        <DisplayShelf surface="canvas" menu={displayRef} touch className="px-1 pt-0 pb-1" />
      </div>
    </header>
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

function Segmented({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div role="group" aria-label={label} className={cn('flex gap-0.5 rounded-[11px] bg-surface-3 p-0.5', className)}>
      {children}
    </div>
  );
}

function SegmentKey({
  testId,
  pressed,
  onClick,
  children,
}: {
  testId: string;
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[9px] px-2.5 text-[13px] transition-colors',
        pressed
          ? 'bg-[var(--paper-3)] font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/8%)]'
          : 'text-muted-foreground hover:text-foreground'
      )}
    >
      {children}
    </button>
  );
}
