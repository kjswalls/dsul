import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  groupByOf,
  isCanvasGroupBy,
  isGroupBy,
  type CanvasGroupBy,
  type TimeBucket,
} from './planner-types';
import { usePlannerStore } from './planner-store';
import { EMPTY_VIEW_FILTERS, normalizeFilters, type ViewFilters } from './filters';
import { containerRef } from './container-registry';
import { isSortBy, type SortBy } from './sort-rows';
// Type-only, so it is erased at compile time and lib/local-state.ts importing
// this store back does not make a runtime cycle — the same trick the
// week-columns note below relies on.
import type { ClearScope } from './local-state';
import type { AtlasKind } from './atlas-model';
import { prefersReducedMotion } from './zen-transition';
// week-columns imports ViewLayout back from here, but type-only — erased at
// compile time, so there is no runtime cycle.
import {
  clampWeekDays,
  isScalableLayout,
  stepWeekDaysFromLastCanvas,
} from './week-columns';

/**
 * View preferences for the redesigned canvas: what slice of time you're
 * looking at (scope), how it's laid out (layout), and what's shown.
 *
 * Source of truth going forward. During the migration (P2–P5) the legacy
 * fields in planner-store (viewMode, timelineItemFilter) are kept mirrored so
 * the old timeline/week-view keep working until their rewrites land; the
 * mirrors and the legacy fields are deleted in P8.
 */

export type ViewScope = 'day' | 'week' | 'atlas';
/**
 * Atlas's own layouts (memory/plans: the Atlas design, D2). A separate field,
 * never folded into `ViewLayout`: `layout` feeds both routers, the skeleton,
 * the week scale, the Display menu, recipes and mods, and a trip to Atlas must
 * leave the Day/Week layout exactly as it was. PR1 ships only `map`.
 */
export type AtlasLayout = 'map' | 'momentum' | 'goal' | 'timeline';

const VIEW_SCOPES: readonly ViewScope[] = ['day', 'week', 'atlas'];
const ATLAS_LAYOUTS: readonly AtlasLayout[] = ['map', 'momentum', 'goal', 'timeline'];

export function isViewScope(v: unknown): v is ViewScope {
  return typeof v === 'string' && (VIEW_SCOPES as readonly string[]).includes(v);
}

const ATLAS_KINDS: readonly AtlasKind[] = ['project', 'goal', 'routine', 'season'];

/** A stored kind list, kept to known kinds, each once. */
export function atlasKindsOf(v: unknown): AtlasKind[] {
  if (!Array.isArray(v)) return [];
  return ATLAS_KINDS.filter((k) => v.includes(k));
}

export function isAtlasLayout(v: unknown): v is AtlasLayout {
  return typeof v === 'string' && (ATLAS_LAYOUTS as readonly string[]).includes(v);
}
export type ViewLayout = 'buckets' | 'schedule' | 'list';
export type TypeFilter = 'all' | 'tasks' | 'habits';
export type BraindumpGroupBy = 'none' | 'type' | 'project' | 'priority' | 'routine' | 'season' | 'goal';

const BRAINDUMP_GROUP_BY_VALUES: readonly BraindumpGroupBy[] = [
  'none',
  'type',
  'project',
  'priority',
  'routine',
  'season',
  'goal',
];

/**
 * Coerce a persisted `braindumpGroupBy`.
 *
 * Same hazard `isGroupBy` guards on the canvas side: an unrecognised string
 * reaches `groupRows`, whose container branch is the fallthrough, so a stale or
 * devtools-edited value would silently group the braindump by project. This
 * union is user-persisted in `dsul-view` and was widened after ship, so a blob
 * written when it was 'none' | 'type' | 'project' is fine, but a garbage value is
 * not — and unlike the canvas keys, this one was never coerced in `merge` before.
 * 'priority' joined later still; a stale 'priority' that no view-store write has
 * yet overwritten with the coerced 'none' now resolves to a real grouping.
 */
export const isBraindumpGroupBy = (v: unknown): v is BraindumpGroupBy =>
  typeof v === 'string' && (BRAINDUMP_GROUP_BY_VALUES as readonly string[]).includes(v);

/**
 * A persisted axis under its pre-rename name. Seasons were "programs" until
 * migration 046, and a blob written before that holds `'program'` — which the
 * guards would otherwise quietly reset to 'none', dropping a grouping the user
 * chose. Anything else passes through for the guards to judge.
 */
const renamedAxis = (v: unknown): unknown => (v === 'program' ? 'season' : v);
/** Content typeface: sans = Inter Medium 13 (Linear look), serif = Source Serif SemiBold 15. */
export type TypeMode = 'sans' | 'serif';
/**
 * RETIRED 2026-11-24. This picked the corner and resize marks a schedule block
 * drew on hover (nodes, target, trim). Every block now draws one edge tab
 * (HandleGrip in components/views/day-schedule.tsx) and no view reads this; it
 * stays persisted, unread, like the other settings CLAUDE.md says to leave alone.
 */
export type ScheduleMarkStyle = 'nodes' | 'target' | 'trim';
/**
 * How a bucket is drawn in day/week × buckets. Both variants share everything
 * that made the redesign worth doing — the header band is vacated in each, an
 * empty bucket collapses to its caption, a drag opens a recess, and both are
 * collapsible — so this only picks where the bucket's glyph lives and what the
 * body is at rest.
 *   spine — "floating card". The glyph sits inline in the caption and the body
 *           is a card floating on the canvas. "Now" is a lime rule down the
 *           card's left wall. (The value's name is from the timeline rail it
 *           used to have; it stays because it is persisted.)
 *   tray  — the glyph sits beside the caption and the rows live in a
 *           bordered, recessed tray. "Now" is a solid lime disc plus a lime rule
 *           down the tray's left wall.
 * See components/primitives/bucket-card.tsx.
 */
export type BucketStyle = 'spine' | 'tray';

/**
 * The filter shape lives in lib/filters.ts, which is store-free so the pure
 * derivation modules can import it too.
 *
 * There used to be FOUR declarations of one concept — `BraindumpFilters`,
 * `CanvasFilters`, `DayItemFilters` and `FilterPopoverValue` — and two of them
 * disagreed: `priorities` was `string[]` on one and `Priority[]` on the other,
 * for a value that only ever came from a `Priority[]` const.
 *
 * The braindump and the canvas still hold SEPARATE VALUES; only the shape is
 * shared.
 */
export type { ViewFilters };
export { EMPTY_VIEW_FILTERS };

/** @deprecated Aliases so the rename lands in one commit. Prefer `ViewFilters`. */
export type BraindumpFilters = ViewFilters;
export type CanvasFilters = ViewFilters;

/** The phone's row height (see `phoneDensity`). */
export type PhoneDensity = 'comfortable' | 'compact';

/**
 * Which containers the planner draws as structure of their own (Display ›
 * On the planner; Kirby, 2026-12-09): routines as folds, projects as folds in
 * Day × List's Projects, seasons as a band over the day, goals as a row there
 * while something of theirs is due this week. Routines and projects start on,
 * goals and seasons off. Device-local, like the rest of this store.
 */
export type PlannerShows = { routines: boolean; projects: boolean; goals: boolean; seasons: boolean };
export const PLANNER_SHOWS_DEFAULT: PlannerShows = { routines: true, projects: true, goals: false, seasons: false };
/** Coerce a persisted value: every key a boolean, a missing one its default. */
export function plannerShowsOf(v: unknown): PlannerShows {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const pick = (k: keyof PlannerShows) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : PLANNER_SHOWS_DEFAULT[k]);
  return { routines: pick('routines'), projects: pick('projects'), goals: pick('goals'), seasons: pick('seasons') };
}

interface ViewStore {
  scope: ViewScope;
  layout: ViewLayout;
  /** Atlas's layout (D2), remembered on this device like `layout`. */
  atlasLayout: AtlasLayout;
  /** Atlas's filters (PR2): they carry across its layouts. */
  atlasHideFinished: boolean;
  atlasHideResting: boolean;
  /** Atlas's kind filter: the kinds turned off in Show, any mix. */
  atlasHiddenKinds: AtlasKind[];
  typeFilter: TypeFilter;
  canvasGroupBy: CanvasGroupBy;
  braindumpGroupBy: BraindumpGroupBy;
  /** Ordering, per surface. List surfaces only — see lib/sort-rows.ts. */
  canvasSortBy: SortBy;
  braindumpSortBy: SortBy;
  braindumpFilters: ViewFilters;
  canvasFilters: ViewFilters;
  typeMode: TypeMode;
  scheduleMarkStyle: ScheduleMarkStyle;
  /** The aurora when the last thing on today is ticked (components/celebrate/day-done-aurora.tsx). Device-local. */
  celebrateDayDone: boolean;
  /**
   * How many day columns the week views try to fit across the canvas — the
   * value behind the week scale control. Stored as a day COUNT, not a pixel
   * width, so it keeps meaning the same thing when the canvas resizes under it
   * (item panel, sidebar, window). lib/week-columns.ts turns it into pixels.
   *
   * `null` means the user has never adjusted it, and is NOT the same as landing
   * on the default by choice: while it is null the view picks whichever stop
   * comes nearest TARGET_COL_PX on the canvas it actually has, and keeps
   * re-picking as that canvas changes. The first adjustment writes a number and
   * that is what persists from then on.
   */
  weekDaysVisible: number | null;
  bucketStyle: BucketStyle;
  /**
   * Buckets the user has shut, in BOTH day and week — the state is the bucket,
   * not the bucket-on-a-date, so collapsing Morning shuts it in all seven week
   * columns at once ("I'm not thinking about mornings"). Per-date collapse would
   * make the week view's columns disagree about their own rhythm, and there is
   * no surface that would show you which dates you had shut.
   *
   * An array rather than a Set or a Record so it round-trips through the persist
   * middleware's JSON without a serializer.
   */
  collapsedBuckets: TimeBucket[];
  /**
   * Routines unfolded on the day list (lib/routine-fold.ts), by routine id,
   * and projects unfolded there (lib/project-fold.ts) as `project:<id>`.
   * Folded is the default, so only an open one is stored. Routine ids name
   * the account's own containers, so this is disclosive and is cleared under
   * both scopes, like the filters.
   *
   * A planner fold stays open for the session (the keep-alive planner, a trip
   * to another page) but every load starts folded again (Kirby, 2026-12-20:
   * an open routine left from yesterday read as the default). The merge drops
   * them on rehydrate; only {@link PERSISTED_FOLD_KEYS} come back.
   */
  openRoutineFolds: string[];
  /** Display › On the planner (see PlannerShows). */
  plannerShows: PlannerShows;
  /**
   * Zen — the distraction-free room. True means the whole shell is replaced by
   * the Zen surface (components/zen/zen-room.tsx).
   *
   * It lives HERE, beside scope and layout, rather than in ui-store's
   * `activeDialog`, and the difference is load-bearing: that slot holds one
   * thing at a time, so summoning ⌘K or quick-add from inside Zen would evict
   * the room. As its own flag, dialogs open ON TOP of Zen and closing one
   * returns to it — capture never costs you the room.
   *
   * PERSISTED, unlike the schedule's lane focus (lib/schedule-focus-store.ts),
   * which is deliberately transient. That store holds an inspection gesture; this
   * one holds a place you work for an hour, and a reload mid-session should land
   * you back in it rather than dumping you into the full app.
   *
   * Desktop only for now — see the `view.zen` command. Nothing in the mobile
   * tree reads this.
   */
  zenOpen: boolean;
  /**
   * True while the desktop is animating between the planner and Zen
   * (components/zen/zen-stage.tsx), when BOTH surfaces are mounted. Flipped in
   * the SAME update as `zenOpen`, so nothing ever renders a frame where the flag
   * has moved and this has not: the siblings that swap with the room (the modal
   * editor arm, the help bubble, the bulk bar) and Zen's own date sync wait on
   * it rather than jumping in over the wave. A second flip mid-flight cancels
   * the switch, so it toggles; ZenStage clears it when the wave lands. Never
   * true under reduced motion. Not meaningful across a reload — the merge below
   * forces it off.
   */
  zenMoving: boolean;
  /**
   * How tall the phone's rows are: `compact` is 30px rows and flat buckets
   * (the mobile shell's `data-density`, styled in app/globals.css). Phone web
   * only, and kept on this device like the rest of this store: the iPhone app
   * has no density setting, and the desktop never reads it.
   */
  phoneDensity: PhoneDensity;
  /**
   * Whether the phone's Buckets opens on All (the whole day as one line of
   * parts) rather than on the part of the day it is now. Set by the last
   * choice on the phone's part track (lib/phone-today.ts openingPart), so
   * someone who reads the whole day keeps reading it. Phone web only.
   */
  phoneAllParts: boolean;
  /**
   * Whether the phone's Skipped and Paused shelf is unfolded (Kirby's
   * Folded line, 2026-12-15). Folded by default: one quiet line at the day's
   * foot that a tap opens, and this device remembers which way it was left.
   */
  phoneShelfOpen: boolean;
  /** One-time adoption of legacy planner-store view prefs (see adoptLegacyViewPrefs). */
  adoptedLegacy: boolean;

  setScope: (scope: ViewScope) => void;
  setLayout: (layout: ViewLayout) => void;
  setAtlasLayout: (layout: AtlasLayout) => void;
  setAtlasHideFinished: (on: boolean) => void;
  setAtlasHideResting: (on: boolean) => void;
  setAtlasKindShown: (kind: AtlasKind, shown: boolean) => void;
  /** Show's "Show everything": every kind, finished and resting back on. */
  showAllAtlas: () => void;
  setTypeFilter: (filter: TypeFilter) => void;
  setCanvasGroupBy: (groupBy: CanvasGroupBy) => void;
  setBraindumpGroupBy: (groupBy: BraindumpGroupBy) => void;
  setCanvasSortBy: (sortBy: SortBy) => void;
  setBraindumpSortBy: (sortBy: SortBy) => void;
  setBraindumpFilters: (filters: ViewFilters) => void;
  setCanvasFilters: (filters: ViewFilters) => void;
  /**
   * Follow a container rename through the persisted filter refs.
   *
   * `containers` holds `project:Work` / `group:Wellness` — NAMES, in
   * localStorage, from before containers had stable ids. Renaming was parked
   * until migration 027, so these could never go stale; now they can, and a
   * stale ref does not degrade gracefully: `passesContainerFilter` matches
   * nothing, so the canvas or the braindump empties completely and the only
   * clue is a filter chip naming a project that no longer exists.
   *
   * Called from the rename site rather than from planner-store's action,
   * because this store already imports planner-store and the reverse would
   * close a cycle.
   */
  renameContainerRef: (from: string, to: string) => void;
  setTypeMode: (mode: TypeMode) => void;
  setScheduleMarkStyle: (style: ScheduleMarkStyle) => void;
  setCelebrateDayDone: (on: boolean) => void;
  /** `null` hands the choice back to the width-derived default. */
  setWeekDaysVisible: (days: number | null) => void;
  /** Move along the ladder by `delta` stops; +1 is one step wider. */
  stepWeekDaysVisible: (delta: number) => void;
  setBucketStyle: (style: BucketStyle) => void;
  setPhoneDensity: (density: PhoneDensity) => void;
  setPhoneAllParts: (all: boolean) => void;
  setPhoneShelfOpen: (open: boolean) => void;
  setZenOpen: (open: boolean) => void;
  toggleZen: () => void;
  toggleBucketCollapsed: (bucket: TimeBucket) => void;
  /**
   * Force a bucket open. Called when a drop lands in one (see app-shell's
   * handleDragEnd): dropping into a shut bucket would otherwise swallow the
   * item — the count ticks up but nothing appears, which reads as a failed drop.
   */
  expandBucket: (bucket: TimeBucket) => void;
  /** Unfold or fold one routine on the day list. */
  /** `key` is a routine id, or `<routine id>@<date>` for a week view's per-day fold. */
  setRoutineFoldOpen: (key: string, open: boolean) => void;
  setPlannerShows: (kind: keyof PlannerShows, on: boolean) => void;
  /** Drop this account's view preferences — see lib/local-state.ts. */
  clearUserScopedState: (scope: ClearScope) => void;
}

/**
 * The two fields that say something about a PERSON, at their defaults.
 *
 * `canvasFilters` / `braindumpFilters` hold `project:`/`group:` refs, tag names
 * and goal ids lifted from the signed-in account's own containers. Left behind
 * on a shared browser they name one person's projects inside another person's
 * session — and, more prosaically, silently empty the next user's canvas,
 * because none of those refs resolve. Cleared under BOTH scopes: on an
 * unstamped browser we cannot rule out that they are someone else's.
 */
/**
 * Fold keys in `openRoutineFolds` that survive a reload: a panel's own
 * section folds, not the planner's routine and project folds.
 */
export const PERSISTED_FOLD_KEYS: readonly string[] = ['activity'];

const DISCLOSIVE_DEFAULTS = {
  braindumpFilters: EMPTY_VIEW_FILTERS,
  canvasFilters: EMPTY_VIEW_FILTERS,
  // Routine ids from the account's own containers.
  openRoutineFolds: [] as string[],
} satisfies Partial<ViewStore>;

/**
 * Everything else this store persists — the shape of the screen, and nothing
 * about anyone.
 *
 * Every one is a closed enum, a bounded number or a list of time buckets:
 * which slice of time is on screen and how it is laid out, which axis it is
 * grouped and sorted by, which typeface and which block chrome, how many day
 * columns, which buckets are folded shut. None of it is free text, and none of
 * it is derived from the account's own data, so none of it can identify or
 * describe the person who set it.
 *
 * Cleared only under scope 'all' — when we KNOW the user changed. On an
 * unstamped browser (every existing install, once) it survives, because this
 * store has NO server copy at all: no `saveSettings` call reaches it, so
 * clearing it there would be permanent loss of a preference from which nobody
 * could have learned anything.
 *
 * `adoptedLegacy` is in neither list. It is not a preference but a one-time
 * marker that THIS BROWSER's view-store has already absorbed the old
 * planner-store view prefs (see adoptLegacyViewPrefs below). Resetting it would
 * re-run that adoption against whatever planner-store happens to hold at mount
 * — which after a clear is the defaults, and mid-hydration is a race — and it
 * would also invalidate the fixture tests/e2e/helpers/session.ts seeds, whose
 * whole job is to hold that flag true.
 */
const INERT_DEFAULTS = {
  scope: 'day',
  layout: 'buckets',
  atlasLayout: 'map',
  atlasHideFinished: false,
  atlasHideResting: false,
  atlasHiddenKinds: [] as AtlasKind[],
  typeFilter: 'all',
  canvasGroupBy: 'none',
  braindumpGroupBy: 'none',
  canvasSortBy: 'default',
  braindumpSortBy: 'default',
  typeMode: 'sans',
  scheduleMarkStyle: 'nodes',
  celebrateDayDone: true,
  weekDaysVisible: null,
  bucketStyle: 'spine',
  collapsedBuckets: [],
  phoneDensity: 'comfortable',
  phoneAllParts: false,
  phoneShelfOpen: false,
  zenOpen: false,
  zenMoving: false,
  plannerShows: PLANNER_SHOWS_DEFAULT,
} satisfies Partial<ViewStore>;

const USER_SCOPED_DEFAULTS = { ...INERT_DEFAULTS, ...DISCLOSIVE_DEFAULTS };

export const useViewStore = create<ViewStore>()(
  persist(
    (set) => ({
      ...USER_SCOPED_DEFAULTS,
      adoptedLegacy: false,

      clearUserScopedState: (scope) =>
        set(scope === 'all' ? { ...USER_SCOPED_DEFAULTS } : { ...DISCLOSIVE_DEFAULTS }),

      setScope: (scope) => {
        set({ scope });
        // Atlas is NOT mirrored (D1): the mirror writes `default_view` to the
        // server, every device reads it back (the phone too), and planner-store's
        // ViewMode stays 'day' | 'week'. This device still reopens on Atlas,
        // because `scope` persists in dsul-view.
        //
        // Atlas has no day of its own and its rows act on today, so the hidden
        // selected day follows: the palette's item verbs, the status bar's
        // counts and every other selectedDate reader then agree with the cards
        // (design rule 4). Going back to Day lands on today, which is what a
        // date command from Atlas already means.
        if (scope === 'atlas') {
          usePlannerStore.getState().setSelectedDate(new Date());
          return;
        }
        // Legacy mirror + user-settings sync (planner-store persists default_view)
        usePlannerStore.getState().setViewMode(scope);
      },
      setLayout: (layout) => set({ layout }),
      setAtlasLayout: (atlasLayout) => set({ atlasLayout }),
      setAtlasHideFinished: (atlasHideFinished) => set({ atlasHideFinished }),
      setAtlasHideResting: (atlasHideResting) => set({ atlasHideResting }),
      setAtlasKindShown: (kind, shown) =>
        set((s) => {
          const rest = s.atlasHiddenKinds.filter((k) => k !== kind);
          return { atlasHiddenKinds: shown ? rest : [...rest, kind] };
        }),
      showAllAtlas: () => set({ atlasHideFinished: false, atlasHideResting: false, atlasHiddenKinds: [] }),
      setTypeFilter: (typeFilter) => {
        set({ typeFilter });
        usePlannerStore.getState().setTimelineItemFilter(typeFilter);
      },
      setCanvasGroupBy: (canvasGroupBy) => {
        set({ canvasGroupBy });
        usePlannerStore.getState().setGroupBy(groupByOf(canvasGroupBy));
      },
      setBraindumpGroupBy: (braindumpGroupBy) => set({ braindumpGroupBy }),
      setCanvasSortBy: (canvasSortBy) => set({ canvasSortBy }),
      setBraindumpSortBy: (braindumpSortBy) => set({ braindumpSortBy }),
      setBraindumpFilters: (braindumpFilters) => set({ braindumpFilters }),
      setCanvasFilters: (canvasFilters) => set({ canvasFilters }),

      renameContainerRef: (from, to) => {
        // One CLASSIFY kind since 039, so the prefix is a constant rather than a
        // parameter — built through `containerRef` so the grammar has one home.
        const oldRef = containerRef('project', from);
        const newRef = containerRef('project', to);
        const swap = (filters: ViewFilters): ViewFilters => {
          if (!filters.containers.includes(oldRef)) return filters;
          // Through a Set: renaming Work → Home while BOTH were selected would
          // otherwise leave two identical refs, and the chip row would render
          // "Home" twice.
          return {
            ...filters,
            containers: [...new Set(filters.containers.map((c) => (c === oldRef ? newRef : c)))],
          };
        };
        set((s) => ({
          canvasFilters: swap(s.canvasFilters),
          braindumpFilters: swap(s.braindumpFilters),
        }));
      },
      setTypeMode: (typeMode) => set({ typeMode }),
      setScheduleMarkStyle: (scheduleMarkStyle) => set({ scheduleMarkStyle }),
      setCelebrateDayDone: (celebrateDayDone) => set({ celebrateDayDone }),
      // Clamped on the way IN, so nothing downstream has to defend against a
      // hand-edited localStorage value or a stale ladder. `null` passes through
      // untouched — it is the "never adjusted" state, not a bad number.
      setWeekDaysVisible: (days) =>
        set({ weekDaysVisible: days === null ? null : clampWeekDays(days) }),
      // Stepping is always an adjustment, so it resolves the current effective
      // value first — from the last measured canvas when nothing is stored yet —
      // and writes a concrete number. Stepping from null must not jump.
      //
      // One step is one visible change of COLUMN WIDTH, not one day: stops that
      // resolve to the same width are one rung (see weekRungs), so a shortcut can
      // move the stored count by more than one and never by nothing.
      stepWeekDaysVisible: (delta) =>
        set((s) => ({ weekDaysVisible: stepWeekDaysFromLastCanvas(s.weekDaysVisible, delta) })),
      setBucketStyle: (bucketStyle) => set({ bucketStyle }),
      setPhoneDensity: (phoneDensity) => set({ phoneDensity }),
      setPhoneAllParts: (phoneAllParts) => set({ phoneAllParts }),
      setPhoneShelfOpen: (phoneShelfOpen) => set({ phoneShelfOpen }),
      setZenOpen: (zenOpen) => set((s) => zenSwitch(s, zenOpen)),
      toggleZen: () => set((s) => zenSwitch(s, !s.zenOpen)),
      toggleBucketCollapsed: (bucket) =>
        set((s) => ({
          collapsedBuckets: s.collapsedBuckets.includes(bucket)
            ? s.collapsedBuckets.filter((b) => b !== bucket)
            : [...s.collapsedBuckets, bucket],
        })),
      // Returns the SAME array when the bucket is already open. Every bucket
      // card subscribes to this slice, and a drop fires on every drag — handing
      // back a fresh array each time would re-render all 28 week cards for a
      // state change that didn't happen.
      // The same array back when nothing changes, as expandBucket does: every
      // fold subscribes to this slice.
      setRoutineFoldOpen: (routineId, open) =>
        set((s) => {
          const has = s.openRoutineFolds.includes(routineId);
          if (has === open) return s;
          return {
            // A week view keys a fold by day (`<routine>@<date>`) and keeps
            // one day open per routine, so opening Tuesday's shuts Monday's
            // and the list never grows past one day key per routine.
            openRoutineFolds: open
              ? [...s.openRoutineFolds.filter((id) => !(routineId.includes('@') && id.startsWith(`${routineId.split('@')[0]}@`))), routineId]
              : s.openRoutineFolds.filter((id) => id !== routineId),
          };
        }),
      setPlannerShows: (kind, on) =>
        set((s) => (s.plannerShows[kind] === on ? s : { plannerShows: { ...s.plannerShows, [kind]: on } })),
      expandBucket: (bucket) =>
        set((s) =>
          s.collapsedBuckets.includes(bucket)
            ? { collapsedBuckets: s.collapsedBuckets.filter((b) => b !== bucket) }
            : s
        ),
    }),
    {
      // NOT bumped for weekDaysVisible. zustand's default merge keeps the
      // initial value for any key the persisted payload lacks, so an existing
      // 'dsul-view' blob rehydrates with the default and no migration. A bump
      // would invalidate every stored payload — including the literal version:1
      // one tests/e2e/helpers/session.ts seeds, which would reset adoptedLegacy
      // and re-run the legacy adoption on a fixture.
      name: 'dsul-view',
      version: 1,
      /**
       * Deep-merge the two filter objects; shallow-merge everything else.
       *
       * The sentence above — "keeps the initial value for any key the persisted
       * payload lacks" — is true of TOP-LEVEL keys only. zustand's default merge
       * is `{...current, ...persisted}`, so a NESTED object is replaced
       * wholesale: a stored `canvasFilters` that predates `containers` wins
       * entirely, `filters.containers` reads `undefined`, and `.length` throws
       * on the first render. That is a white screen, not a degraded filter.
       *
       * And the e2e suite cannot catch it. tests/e2e/helpers/session.ts seeds a
       * blob that OMITS both filter objects, so every spec rehydrates fresh
       * defaults and stays green while a real browser breaks. The unit test in
       * tests/unit/view-store-merge.test.ts exists for exactly that gap — do not
       * delete it because "e2e covers this".
       *
       * A `merge` is independent of `version`, so this needs no bump (see above
       * for why a bump is not available anyway).
       */
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<ViewStore> & Record<string, unknown>;
        const canvasAxis = renamedAxis(p.canvasGroupBy);
        const braindumpAxis = renamedAxis(p.braindumpGroupBy);
        return {
          ...current,
          ...p,
          // Coerced since Atlas made scope a three-way value: a stale or
          // hand-edited string would reach both routers' branches, and a
          // blob that predates `atlasLayout` gets the default from the spread.
          scope: isViewScope(p.scope) ? p.scope : 'day',
          atlasLayout: isAtlasLayout(p.atlasLayout) ? p.atlasLayout : 'map',
          atlasHideFinished: p.atlasHideFinished === true,
          atlasHideResting: p.atlasHideResting === true,
          atlasHiddenKinds: atlasKindsOf(p.atlasHiddenKinds),
          braindumpFilters: normalizeFilters(p.braindumpFilters),
          canvasFilters: normalizeFilters(p.canvasFilters),
          // Scalars, so the shallow spread already supplies the default for a
          // blob that predates them. Coerced anyway because the value reaches a
          // COMPARATOR: an unrecognised string falls through sortRows' branches
          // to the priority arm and silently reorders the list, and a persisted
          // payload is user-editable in devtools.
          canvasSortBy: isSortBy(p.canvasSortBy) ? p.canvasSortBy : 'default',
          braindumpSortBy: isSortBy(p.braindumpSortBy) ? p.braindumpSortBy : 'default',
          // Same reason, one release later: 'status' WAS a legal GroupBy and is
          // sitting in real payloads. It falls through groupRows' branches to the
          // container arm, so a stale blob would silently group by project — and
          // the Grouping row would render "None" over it, because no option
          // matches, while the trigger counted it as one active clause.
          canvasGroupBy: isCanvasGroupBy(canvasAxis) ? canvasAxis : 'none',
          // The braindump's own axis, uncoerced before this — it predates the
          // routine/season values, so a blob written earlier holds a value that
          // is still legal, but a garbage one would fall through groupRows to the
          // container arm exactly as a stale canvasGroupBy would.
          braindumpGroupBy: isBraindumpGroupBy(braindumpAxis) ? braindumpAxis : 'none',
          // Coerced for the same reason the enums above are, with a sharper
          // failure: this one decides whether the app renders its shell AT ALL.
          // A devtools-edited or hand-written `"false"` is a truthy string, and
          // the whole planner would be replaced by the Zen room on load. `=== true`
          // makes every non-boolean read as closed; a blob that predates the field
          // is `undefined` and lands on the same answer.
          zenOpen: p.zenOpen === true,
          // Nested, so the shallow spread would let an older or hand-edited
          // blob replace it whole and leave a key undefined.
          plannerShows: plannerShowsOf(p.plannerShows),
          // Planner folds load shut; a panel's section fold keeps its place.
          openRoutineFolds: Array.isArray(p.openRoutineFolds)
            ? p.openRoutineFolds.filter((k): k is string => typeof k === 'string' && PERSISTED_FOLD_KEYS.includes(k))
            : [],
          // A closed pair, coerced like the enums above: anything else reads
          // as the default rows.
          phoneDensity: p.phoneDensity === 'compact' ? 'compact' : 'comfortable',
          phoneAllParts: p.phoneAllParts === true,
          phoneShelfOpen: p.phoneShelfOpen === true,
          // A reload lands on a surface, never mid-animation.
          zenMoving: false,
        };
      },
    }
  )
);

/** One flip of the Zen flag, with the animation state that rides along. */
function zenSwitch(
  s: { zenOpen: boolean; zenMoving: boolean },
  zenOpen: boolean
): { zenOpen: boolean; zenMoving: boolean } {
  if (zenOpen === s.zenOpen) return { zenOpen, zenMoving: s.zenMoving };
  return { zenOpen, zenMoving: !s.zenMoving && !prefersReducedMotion() };
}

/**
 * True when the canvas should run edge-to-edge instead of the 1100px column.
 *
 * The week COLUMN views only. `canvas-container`'s cap exists so a day's rows
 * don't stretch into unreadable 2000px lines, and that argument holds just as
 * well for Week × List — but a grid of seven day columns is the one thing on
 * this canvas that can actually use the width, and capping it at 1100px is why
 * seven columns never fit on any monitor. The header capsule and the past-due
 * bar read this too, so all three keep the shared left edge that
 * `@utility canvas-container` exists to guarantee.
 */
export function useCanvasWide(): boolean {
  return useViewStore(
    (s) => s.scope === 'atlas' || (s.scope === 'week' && isScalableLayout(s.layout))
  );
}

/**
 * Whether the week scale control is showing: the week COLUMN views only.
 *
 * Split off `useCanvasWide` when Atlas went wide too (design D7). The header
 * row's far end used to key on "wide", because only the week columns were wide
 * and WeekScale held the far end there; on Atlas the row is wide but WeekScale
 * is gone, so the Ask button, the Needs-you badge and the mod key take the far
 * end again by asking this instead.
 */
export function useWeekScaleShown(): boolean {
  return useViewStore((s) => s.scope === 'week' && isScalableLayout(s.layout));
}

/**
 * Adopt the user's existing planner-store view prefs the first time the new
 * shell mounts, so nobody's saved day/week + filter choice resets. Runs once;
 * afterwards view-store is authoritative.
 */
export function adoptLegacyViewPrefs() {
  const view = useViewStore.getState();
  if (view.adoptedLegacy) return;
  const legacy = usePlannerStore.getState();
  useViewStore.setState({
    scope: legacy.viewMode,
    typeFilter: legacy.timelineItemFilter,
    // The second door 'status' can come through: planner-storage partializes
    // `groupBy`, so a blob written before Phase 5a deleted the member rehydrates
    // planner-store with it and this copies it across on first mount. The
    // declared type says that cannot happen; the stored JSON disagrees.
    canvasGroupBy: isGroupBy(legacy.groupBy) ? legacy.groupBy : 'none',
    adoptedLegacy: true,
  });
}

/**
 * Keep the persisted filter refs following their containers' names.
 *
 * DRIVEN BY THE STORE, not by the rename call site, and that difference is the
 * whole point. Called optimistically from the Organize console, the remap had no
 * inverse: undo restored the container's old name and the localStorage ref kept
 * the new one, so a single ⌘Z after a rename emptied the canvas — a NEW way to
 * cause exactly the harm the remap was added to prevent, and a worse one,
 * because localStorage survives the reload that would have fixed it.
 *
 * Comparing the id's name against its PREVIOUS name makes rename, undo and redo
 * one case instead of three: whatever moves a container's name, the refs follow.
 *
 * Known gap, and it is narrow: if the container UPDATE is rejected by the DB the
 * store stays optimistic, so refs and store agree until a reload re-reads the
 * old name — and the ref is then stale. Nothing here can see that rejection.
 * Carrying ids in the refs instead of names is the real fix and is a persisted-
 * format change; `takenBy` already refuses the collision that causes almost
 * every such rejection.
 */
const remapRefs = (
  before: { id: string; name: string }[],
  after: { id: string; name: string }[],
) => {
  for (const now of after) {
    const was = before.find((b) => b.id === now.id);
    if (was && was.name !== now.name) {
      useViewStore.getState().renameContainerRef(was.name, now.name);
    }
  }
};

// Optional-called because this runs at IMPORT time, and a unit test that mocks
// `@/lib/planner-store` with only the members it needs has no `subscribe` — the
// module-level call then throws while the mocked module is being evaluated, and
// the failure surfaces as an unrelated suite collecting zero tests. Real zustand
// always has it; the dedicated coverage in tests/unit/view-store-merge.test.ts
// drives the actual store.
//
// Not off the look-only preview: the landing replaces cached names with the
// server's, which is a load, not a rename. Loads have never remapped refs, and
// a chain of remote renames (Y B→C, then X A→B) would mis-point them for good.
usePlannerStore.subscribe?.((state, prev) => {
  if (state.projects !== prev.projects && !prev.isPreview) remapRefs(prev.projects, state.projects);
});
