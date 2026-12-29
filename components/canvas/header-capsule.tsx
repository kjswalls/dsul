'use client';

import { useShallow } from 'zustand/react/shallow';
import { memo, useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { format, isToday } from 'date-fns';
import { useTodayDone } from '@/hooks/use-today-done';
import { DAY_DONE_CHIP } from '@/lib/day-done-moment';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  Leaf,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar as CalendarComponent } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DisplayMenu, type DisplayMenuHandle } from '@/components/primitives/display-menu';
import { DisplayShelf } from '@/components/primitives/display-shelf';
import { DayMessages } from '@/components/notices/day-messages';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import {
  LAYOUT_OPTIONS,
  atlasLayoutOptionsFor,
  effectiveAtlasLayout,
  scopeOptionsFor,
  type ViewOption,
} from '@/lib/view-options';
import { useGoalsEnabled } from '@/lib/extension-gates';
import { AtlasShowMenu } from '@/components/views/atlas/atlas-filters';
import { useIsMobile } from '@/hooks/use-mobile';
import { goToDate, goToDay, stepScope } from '@/lib/nav-commands';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useShortcutKeys } from '@/lib/keyboard-shortcuts-store';
import { formatKeys, isApplePlatform } from '@/lib/commands/keys';

/**
 * The long date's length past which Notebook's masthead (its 28px serif)
 * needs more than the 450px canvas every other date shortens below. Measured
 * in Chromium over every date of a year: the masthead's nav row (calendar,
 * prev, date, next) is at most 360px up to 17 characters ("Wednesday, May
 * 10"), inside a 450px canvas's content box with room to spare; at 18 it is
 * already 383 ("Monday, November 6"), past it; and the longest,
 * "Wednesday, September 13", is 448, which a 520px canvas holds.
 * app/globals.css ("The header on a narrow canvas") shortens the wide ones
 * below 520 and leaves every other date to the 450 rule, so "Friday,
 * October 2" stays whole on Notebook's 514px day beside a docked rail at 1440.
 */
export const MASTHEAD_WIDE_DATE_CHARS = 17;

/**
 * Floating header capsule at the top of the canvas (Figma view controls
 * #56:51): gray capsule r10; date nav on top, then a white pill (r10, shadow
 * 0 4 4 rgba(0,0,0,.15)) holding the view's shape — layout · scope — and, at
 * its far end, Display and the door into Zen. Under the pill, while any
 * Display setting is on, the Display shelf says which.
 */

function SelectMenu<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: ViewOption<T>[];
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  const current = options.find((o) => o.value === value) ?? options[0];
  const Icon = current.icon;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    // Not modal: a modal menu switches pointer events off on <body>, which
    // restyles every element on the page as it opens and again as it closes,
    // the second time over the view just picked. The sheet below holds the
    // rest of the page still instead, so a press outside still only closes it.
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      {open && createPortal(<div aria-hidden data-select-shield="" className="fixed inset-0 z-40" />, document.body)}
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          aria-label={ariaLabel}
          className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
        >
          <Icon className="h-4 w-4" />
          {/* On a narrow canvas the label goes to the screen reader only and
              the icon carries the control (app/globals.css, "The header on a
              narrow canvas"). */}
          <span data-narrow-sr="">{current.label}</span>
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-[144px]"
        // As a modal menu does: focus landing elsewhere (the planner taking it
        // as it finishes loading) never closes it.
        onFocusOutside={(e) => e.preventDefault()}
        // While the menu is open the sheet covers its button, so a press that
        // reaches the button lands on a menu still fading out, and opens it
        // again. The fading menu must not take that press as one outside it.
        onPointerDownOutside={(e) => {
          if (triggerRef.current?.contains(e.target as Node)) e.preventDefault();
        }}
      >
        {options.map((o) => {
          const OptIcon = o.icon;
          return (
            <DropdownMenuItem
              key={o.value}
              disabled={o.disabled}
              data-testid={`select-option-${o.value}`}
              onClick={() => {
                if (!o.disabled) onChange(o.value);
              }}
              className="gap-2 text-sm"
            >
              <OptIcon className="h-4 w-4 text-muted-foreground" />
              <span className="flex-1">{o.label}</span>
              {/* Why it can't be picked ("Turn on Goals"). The item's own
                  disabled style fades the row; the note says the reason. */}
              {o.disabled && o.note && (
                <span className="text-2xs text-muted-foreground" data-testid={`select-option-note-${o.value}`}>
                  {o.note}
                </span>
              )}
              {/* Inherited colour, not `text-primary-foreground` — that token is
                  --lime-ink, dark-green ink meant to sit ON a lime fill, and on
                  the popover ground it is very nearly invisible. */}
              {o.value === value && <Check className="h-3.5 w-3.5" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The door into Zen, at the end of the view pill: Zen is one more way of
 * looking at the day, so it sits with the controls that choose the view.
 * `data-zen-toggle` is also where the Relay Lift wave starts when the item Zen
 * will show is not on screen to lift (components/zen/zen-stage.tsx).
 *
 * The hint reads the live binding — every shortcut is rebindable — and prints
 * it per platform, so a Ctrl user never sees a ⌘.
 */
function ZenButton() {
  const toggleZen = useViewStore((s) => s.toggleZen);
  const keys = useShortcutKeys('toggle_zen');
  // Safe to read the platform in render: tooltip content only mounts on hover,
  // on the client, so there is no server markup for it to disagree with.
  const hint = formatKeys(keys, isApplePlatform()).join(' + ');
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={toggleZen}
          aria-label="Enter zen"
          data-zen-toggle
          data-testid="header-zen"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Leaf className="h-4 w-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">
        Enter zen
        {hint && <kbd className="font-sans text-(length:--text-xs) opacity-70">{hint}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The canvas header's capsule: the date and its nav, the view pill, Display.
 * memo'd, with no props, for the same reason as ViewRouter: a DesktopShell
 * render for the right column's overlay must not re-render it.
 */
export const HeaderCapsule = memo(function HeaderCapsule() {
  const selectedDate = usePlannerStore((s) => s.selectedDate);
  // Type and the canvas filters left with the popover — DisplayMenu reads them
  // from the store itself rather than taking them through here.
  const { scope, layout, atlasLayout, setScope, setLayout, setAtlasLayout } = useViewStore(useShallow((s) => ({ scope: s.scope, layout: s.layout, atlasLayout: s.atlasLayout, setScope: s.setScope, setLayout: s.setLayout, setAtlasLayout: s.setAtlasLayout })));
  const isMobile = useIsMobile();
  // Atlas (components/views/atlas/): no row 1 (its controls are on the board),
  // Show in Display's place, and the shelf and Zen go, since none reach it.
  const atlas = scope === 'atlas';
  const goalsOn = useGoalsEnabled();
  const goalsAvailable = usePlannerStore((s) => s.goalsAvailable);
  const goalsShown = goalsOn && goalsAvailable;
  const collectionsShown = usePlannerStore((s) => s.collectionsAvailable);
  const [mounted, setMounted] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  // The Display menu's handle, shared with the shelf under the pill, as in the
  // braindump: the shelf's text opens the menu through it, and its ✕s park
  // focus on the trigger before the last setting, or a reset, takes the shelf
  // away.
  const displayRef = useRef<DisplayMenuHandle>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const goPrevious = () => stepScope(-1);
  const goNext = () => stepScope(1);
  // Client-only (the server's clock and zone are not the user's), like
  // everything here that reads the date.
  const todayDone = useTodayDone();
  const longDate = mounted ? format(selectedDate, 'EEEE, MMMM d') : null;

  return (
    // data-header-capsule: the handle the `header: 'masthead'` layout slot
    // restyles by (app/globals.css). Same controls either way.
    <div
      data-header-capsule=""
      // The mount signal on Atlas, where row 1 has no header-date (the e2e
      // readiness contract, tests/e2e/helpers/app.ts, waits on either).
      data-mounted={mounted ? '' : undefined}
      className="inline-flex flex-col gap-1 rounded-[10px] bg-surface-3 p-2 shadow-[var(--shadow-elev-bar)]"
    >
      {/* Row 1 — calendar + date nav. The nav is one unit the row never
          splits; on a canvas too narrow for the date and "Today" side by side,
          Today wraps under it (and the date takes its short form, app/
          globals.css, "The header on a narrow canvas"). At any width where
          they fit this is the one row it always was. */}
      {/* Atlas has no row 1: its camera and tools are on the board itself
          (atlas-board-controls.tsx, Kirby's pick A, 2026-11-21), and only the
          pill, with Show where Display sits, stays up here. */}
      {!atlas && (
      <div className="flex flex-wrap items-center gap-1 px-1">
        <div className="flex items-center gap-1">
          <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="relative h-8 w-8 text-muted-foreground hover:text-foreground"
                aria-label="Open calendar"
              >
                <CalendarIcon className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <CalendarComponent
                mode="single"
                selected={selectedDate}
                onSelect={(date) => {
                  if (date) goToDate(date);
                  setCalendarOpen(false);
                }}
                initialFocus
              />
            </PopoverContent>
          </Popover>

          <Button
            variant="ghost"
            size="icon"
            onClick={goPrevious}
            className="h-8 w-6 text-muted-foreground hover:text-foreground"
            aria-label="Previous"
            data-testid="header-prev"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>

          <button
            onClick={() => setCalendarOpen(true)}
            title="Open calendar"
            data-testid="header-date"
            // The machine-readable selected date. The visible text is a format
            // string ('EEEE, MMMM d') with no delimiter after the day number, so
            // asserting on it needs an anchored regex — an unanchored one matches
            // 'Fri, Aug 15' for a target of 'Friday, August 1', i.e. a 14-day
            // overshoot reads as success. Also empty before hydration; this
            // attribute is not.
            data-date={mounted ? format(selectedDate, 'yyyy-MM-dd') : ''}
            // The short form a narrow canvas shows instead ("Wed, Sep 30"), drawn
            // by CSS so the text itself stays the long form; `data-date-wide`
            // marks a date the masthead shortens sooner (MASTHEAD_WIDE_DATE_CHARS).
            // nowrap: the date is one line at any width.
            data-date-short={mounted ? format(selectedDate, 'EEE, MMM d') : undefined}
            data-date-wide={longDate && longDate.length > MASTHEAD_WIDE_DATE_CHARS ? '' : undefined}
            // Named by the long form at every width. The short form is CSS
            // generated content in place of a display:none span, and that is
            // what a screen reader would otherwise read as the button's name.
            aria-label={longDate ?? undefined}
            className="cursor-pointer whitespace-nowrap rounded-md px-1.5 font-sans text-base font-semibold text-foreground transition-colors hover:bg-accent"
          >
            {longDate ? (
              <span data-date-long="">{longDate}</span>
            ) : (
              <span className="inline-block w-44" />
            )}
          </button>

          <Button
            variant="ghost"
            size="icon"
            onClick={goNext}
            className="h-8 w-6 text-muted-foreground hover:text-foreground"
            aria-label="Next"
            data-testid="header-next"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        {mounted && !isToday(selectedDate) && (
          <button
            onClick={() => goToDay(new Date())}
            className="ml-1 inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label="Go to today"
            data-testid="header-today"
          >
            <span aria-hidden="true" className="inline-block -scale-x-100 font-mono text-(length:--text-xs) leading-none">
              ↵
            </span>
            <span data-narrow-sr="">Today</span>
          </button>
        )}

        {/* Today is cleared (lib/day-done.ts): the lime chip that stays after
            the day done aurora, and shows whether or not the aurora played. */}
        {mounted && isToday(selectedDate) && todayDone !== null && (
          <span
            data-day-done-chip=""
            className="ml-1 inline-flex h-6 items-center gap-1.5 rounded-full bg-primary pl-1.5 pr-2.5 text-xs font-semibold text-primary-foreground"
          >
            <span aria-hidden="true" className="h-[7px] w-[7px] rounded-[2px] bg-primary-foreground" />
            {DAY_DONE_CHIP}
          </span>
        )}

        {/* What the planner has to say about this day (the season holding
            items, a trip, today's review) as glyphs at the row's end, the
            sentences in a popover (components/notices/day-messages.tsx). */}
        <DayMessages className="ml-auto" />
      </div>
      )}

      {/* Row 2 — white pill: shape on the left, content on the right.
          Type used to sit alone on the far left while the filter popover sat on
          the far right, so the pill held one filter at each end with the two
          shape controls between them. Type is a content question and now lives
          in Display with the rest of them; what stays out here is the pair that
          changes the view's SHAPE. */}
      <div
        data-header-pill=""
        className="flex items-center rounded-[10px] bg-surface-2 px-1.5 py-1.5 shadow-[var(--shadow-elev-sm)]"
      >
        {atlas ? (
          // Atlas's own layouts (D2). By goal is disabled, with a note, while
          // Goals is off; a remembered By goal then reads as Your map.
          <SelectMenu
            value={effectiveAtlasLayout(atlasLayout, goalsShown)}
            options={atlasLayoutOptionsFor(goalsShown)}
            onChange={(v) => setAtlasLayout(v)}
            ariaLabel="Layout"
          />
        ) : (
          <SelectMenu
            value={layout}
            options={LAYOUT_OPTIONS}
            onChange={(v) => setLayout(v)}
            ariaLabel="Layout"
          />
        )}
        <SelectMenu
          value={scope}
          options={scopeOptionsFor(isMobile)}
          onChange={(v) => setScope(v)}
          ariaLabel="Scope"
        />
        {atlas && (
          <div className="ml-auto flex items-center">
            <div className="mx-1 h-4 w-px bg-border" />
            <AtlasShowMenu goalsShown={goalsShown} collectionsShown={collectionsShown} />
          </div>
        )}
        {!atlas && (
          <div className="ml-auto flex items-center">
            <div className="mx-1 h-4 w-px bg-border" />
            <DisplayMenu ref={displayRef} surface="canvas" />
            <div className="mx-1 h-4 w-px bg-border" />
            <ZenButton />
          </div>
        )}
      </div>

      {/* The Display shelf: what the menu has set, in words, under the pill —
          the braindump's line, in the braindump's place. It is there only while
          something is set, so a canvas with nothing set keeps the bare
          capsule, and the capsule's gap adds nothing.

          It sits IN FLOW, and this header stands over the hour grid, which
          sizes its rows to the height left below it (lib/use-fit-hour-px.ts):
          the rows re-fit as the shelf comes and goes, and as its paragraph
          wraps onto more lines or fewer, 27px for its first line and 23px for
          each line after. That cost was taken on purpose (asked for
          2026-09-25; measured in memory/plans/display-menu.md, in the addendum
          on the canvas's Display shelf): the shelf is worth that much grid
          while the view is narrowed, and at rest nothing moves. Since
          2026-10-01 the shelf wraps as a paragraph rather than stacking one
          setting per line; the same addendum has the heights before and after.

          contain-inline-size is load-bearing. This capsule is sized by its
          content, and the paragraph's own width is every setting on one line,
          so without containment the capsule would grow to that line and the
          paragraph would never wrap — it needs its width from outside.
          Contained, the capsule keeps the width its two rows give it and the
          shelf takes that. px-4 puts the text under the Layout icon, and a
          0.875rem right inset puts Reset, at the end of its line, under the
          Zen leaf, which the pill insets as much at any font size (its
          px-1.5, then half of what w-8 leaves around the 1rem leaf). The ✕
          that hangs past the last setting on a line is 14px at any size, and
          hangs into that inset and the capsule's own p-2; under a browser
          font size of about 10px the two together come to less, and the ✕
          poked past the capsule's edge. So the inset is the larger of the
          0.875rem and what makes up the 14px. pt-1 and pb-px keep the
          braindump's 8px above and 9px below. */}
      {!atlas && (
        <DisplayShelf
          surface="canvas"
          menu={displayRef}
          className="contain-inline-size px-4 pr-[max(0.875rem,calc(14px-0.5rem))] pt-1 pb-px"
        />
      )}
    </div>
  );
});
