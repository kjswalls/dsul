'use client';

import { PropertyChip } from '@/components/primitives/property-chip';
import { ColorSwatchGrid } from '@/components/primitives/color-swatch-picker';
import { IconPicker } from '@/components/primitives/icon-picker';
import { DateRangeChip } from '@/components/primitives/organizer-chips';
import { BufferedTextarea } from '@/components/planner/organize/detail-parts';
import { ContainerNameField, FillBox } from '@/components/ai/rail/routine-head';
import { usePlannerStore } from '@/lib/planner-store';
import { formatShort, useToday } from '@/lib/collections';
import { isSeasonActiveOn } from '@/lib/active';
import { daysBetween } from '@/lib/container-schedule';
import { cn } from '@/lib/utils';
import type { Season } from '@/lib/planner-types';

/**
 * A season's kind chip in the rail's top row, the routine's, project's and
 * goal's twin: the identity square and the noun, filled, its menu the colour.
 */
export function SeasonKindChip({ season, color }: { season: Season; color: string }) {
  const updateSeason = usePlannerStore((s) => s.updateSeason);
  return (
    <PropertyChip
      label="Season"
      value="Season"
      swatch={color}
      swatchShape="square"
      ariaLabel="Season colour"
      alwaysChevron
      testId="container-rail-kind"
      className="font-medium"
      contentClassName="w-auto p-2"
    >
      {(close) => (
        <ColorSwatchGrid
          value={season.color}
          onPick={(next) => {
            updateSeason(season.id, { color: next });
            close();
          }}
        />
      )}
    </PropertyChip>
  );
}

/**
 * Where today sits in a season's dated run: days through of days in it, and
 * the week. Null unless it follows its dates, has both ends, and today is
 * inside them (a run not started or over has no "through").
 */
export function seasonRun(season: Season, todayStr: string) {
  const { startsOn, endsOn } = season;
  if (season.state !== 'auto' || !startsOn || !endsOn || endsOn < startsOn) return null;
  if (todayStr < startsOn || todayStr > endsOn) return null;
  const span = daysBetween(startsOn, endsOn) + 1;
  const through = daysBetween(startsOn, todayStr) + 1;
  const weeks = Math.max(1, Math.ceil(span / 7));
  const week = Math.min(weeks, Math.floor((through - 1) / 7) + 1);
  return { through, span, week, weeks, endsOn };
}

/**
 * The season's title line, the item panel's (Kirby's pick, 2026-12-12): a box
 * that fills as the season's dates pass, then the name as the serif title
 * field. Shared by the rail's panel, Organize's pane and the season's page.
 */
export function SeasonTitle({ season, testId, large = false }: { season: Season; testId: string; large?: boolean }) {
  const updateSeason = usePlannerStore((s) => s.updateSeason);
  const { todayStr } = useToday();
  const run = seasonRun(season, todayStr);
  return (
    <div className="flex items-center gap-2.5">
      <FillBox
        through={run?.through ?? 0}
        of={run?.span ?? 0}
        label={run ? `Day ${run.through} of ${run.span}` : 'Not running on its dates'}
      />
      <ContainerNameField
        id={season.id}
        name={season.name}
        ariaLabel="Season name"
        testId={testId}
        large={large}
        onRename={(name) => updateSeason(season.id, { name })}
      />
    </div>
  );
}

/** The season's note, plain text under the title. Emptying it removes it. */
export function SeasonNotes({ season, testId }: { season: Season; testId: string }) {
  const updateSeason = usePlannerStore((s) => s.updateSeason);
  return (
    <BufferedTextarea
      value={season.notes ?? ''}
      onCommit={(next) => updateSeason(season.id, { notes: next.trim() || undefined })}
      placeholder="Add a note…"
      ariaLabel="Season note"
      testId={testId}
      className="text-foreground/80"
    />
  );
}

/**
 * The season's dates, under Dates alone: On and Off are manual overrides that
 * always win, so a range beside them would be a control with no effect. The
 * dates stay on the row meanwhile, waiting. The chip fences start ≤ end, and
 * both ends are included.
 */
export function SeasonDatesChip({ season, testIdPrefix }: { season: Season; testIdPrefix: string }) {
  const updateSeason = usePlannerStore((s) => s.updateSeason);
  if (season.state !== 'auto') return null;
  return (
    <DateRangeChip
      start={season.startsOn}
      end={season.endsOn}
      startLabel="Starts"
      endLabel="Ends"
      emptyLabel="Runs"
      testIdPrefix={testIdPrefix}
      onChange={(startsOn, endsOn) => updateSeason(season.id, { startsOn, endsOn })}
    />
  );
}

/** The season's glyph as a chip-sized key. */
export function SeasonIconChip({ season, testId }: { season: Season; testId: string }) {
  const updateSeason = usePlannerStore((s) => s.updateSeason);
  return (
    <span data-testid={testId} className="contents">
      <IconPicker
        value={season.icon}
        name={season.name}
        variant="ghost"
        label="Icon"
        onSelect={(icon) => updateSeason(season.id, { icon })}
        className="bg-secondary hover-wash size-7 rounded-sm [&_svg]:size-3.5"
      />
    </span>
  );
}

/** A season's state as menu verbs (the rail's ⋯), as a routine's Pause is there. */
export const SEASON_STATE_VERBS: Record<Season['state'], string> = {
  active: 'Keep on by hand',
  paused: 'Turn off',
  auto: 'Follow its dates',
};

/**
 * What the switch card says, in the season's own words: whether it is on, and
 * why. Never "missed" or "behind".
 */
export function seasonSwitchCopy(season: Season, todayStr: string): { title: string; sub: string } {
  const live = isSeasonActiveOn(season, todayStr);
  const { startsOn, endsOn } = season;
  if (season.state === 'active') {
    return {
      title: 'On until you turn it off',
      sub: startsOn || endsOn ? 'Its dates are set aside while it is on by hand.' : 'Everything it holds is showing.',
    };
  }
  if (season.state === 'paused') {
    return { title: 'Off', sub: 'Everything it holds is hidden. Streaks and history stay as they are.' };
  }
  if (live) {
    const run = seasonRun(season, todayStr);
    if (run) return { title: 'On now, by its dates', sub: `Week ${run.week} of ${run.weeks} · turns off after ${formatShort(run.endsOn)}` };
    if (endsOn) return { title: 'On now, by its dates', sub: `Turns off after ${formatShort(endsOn)}` };
    if (startsOn) return { title: 'On now, by its dates', sub: `On since ${formatShort(startsOn)}` };
    return { title: 'On every day', sub: 'Give it dates to make it follow the calendar.' };
  }
  if (startsOn && todayStr < startsOn) {
    return { title: `Off until ${formatShort(startsOn)}`, sub: `It turns on by itself on ${formatShort(startsOn)}.` };
  }
  return {
    title: endsOn ? `Ended ${formatShort(endsOn)}` : 'Off',
    sub: 'Everything it holds is hidden. Turn it on to bring it back.',
  };
}

/**
 * The switch card (Kirby, 2026-12-12: option A with C's card): whether the
 * season is on and why, with the switch right there, a thin line for how far
 * through its dates, and "Switch to this season" when it is off and another
 * is on.
 *
 * The switch writes setSeasonState directly, never updateSeason (it stamps its
 * own history label). Turning on goes back to following the dates when they
 * cover today, else holds it on by hand; turning off always holds it off.
 */
export function SeasonSwitch({ season, testPrefix }: { season: Season; testPrefix: string }) {
  const seasons = usePlannerStore((s) => s.seasons);
  const setSeasonState = usePlannerStore((s) => s.setSeasonState);
  const swapToSeason = usePlannerStore((s) => s.swapToSeason);
  const { todayStr } = useToday();
  const live = isSeasonActiveOn(season, todayStr);
  const { title, sub } = seasonSwitchCopy(season, todayStr);
  const run = seasonRun(season, todayStr);
  // Only when there is something to swap AWAY from: with no other season on,
  // "Switch to this" and the switch would be the same button twice.
  const displaced = seasons.filter((p) => p.id !== season.id && isSeasonActiveOn(p, todayStr));

  const flip = () => {
    if (live) return setSeasonState(season.id, 'paused');
    const byDates = isSeasonActiveOn({ ...season, state: 'auto' }, todayStr) && (!!season.startsOn || !!season.endsOn);
    setSeasonState(season.id, byDates ? 'auto' : 'active');
  };

  return (
    <div
      data-testid={`${testPrefix}-switch-card`}
      data-live={live ? 'true' : 'false'}
      className="border-border bg-card flex flex-col gap-2.5 rounded-[10px] border px-3 py-2.5"
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={live}
          aria-label={live ? `Turn ${season.name} off` : `Turn ${season.name} on`}
          data-testid={`${testPrefix}-switch`}
          onClick={flip}
          className={cn(
            'relative h-[18px] w-[30px] shrink-0 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            live ? 'bg-foreground' : 'bg-muted-foreground/30'
          )}
        >
          <span
            aria-hidden
            className={cn(
              'bg-background absolute top-[2px] size-[14px] rounded-full shadow-sm transition-[left]',
              live ? 'left-[14px]' : 'left-[2px]'
            )}
          />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-foreground text-sm font-medium" data-testid={`${testPrefix}-switch-title`}>
            {title}
          </p>
          <p className="text-muted-foreground text-2xs" data-testid={`${testPrefix}-state-note`}>
            {sub}
          </p>
        </div>
      </div>
      {run && (
        // Its own element for the lime, never a parent's opacity (the accent rule).
        <div className="bg-muted h-1 w-full overflow-hidden rounded-full" aria-hidden>
          <div
            data-testid={`${testPrefix}-run-fill`}
            className="bg-primary h-full rounded-full"
            style={{ width: `${Math.round((run.through / run.span) * 100)}%` }}
          />
        </div>
      )}
      {!live && displaced.length > 0 && (
        <button
          type="button"
          onClick={() => swapToSeason(season.id)}
          data-testid={`${testPrefix}-swap`}
          className="hover:bg-accent -mx-1.5 flex flex-col items-start gap-0.5 rounded-[6px] px-1.5 py-1 text-left"
        >
          <span className="text-foreground text-xs font-medium">Switch to this season</span>
          <span className="text-muted-foreground text-2xs">
            Turns off {displaced.map((p) => p.name).join(', ')}. One undo puts it all back.
          </span>
        </button>
      )}
    </div>
  );
}

/**
 * The top of a season's panel in the item panel's grammar, the other kinds'
 * twin: title with its fill box, the note, the dates and icon as chips, then
 * the switch card. Its state's other choices live in the panel's ⋯.
 */
export function SeasonHead({ season }: { season: Season }) {
  return (
    <>
      <SeasonTitle season={season} testId="container-rail-title" />
      <SeasonNotes season={season} testId="container-rail-notes" />
      <div className="flex flex-wrap items-center gap-1.5" data-testid="container-rail-props">
        <SeasonDatesChip season={season} testIdPrefix="container-rail-runs" />
        <SeasonIconChip season={season} testId="container-rail-season-icon" />
      </div>
      <SeasonSwitch season={season} testPrefix="container-rail-season" />
    </>
  );
}
