'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { createClient } from '@/lib/supabase';
import { usePlannerStore } from '@/lib/planner-store';
import { useSidebarStore } from '@/lib/sidebar-store';
import { useMorningStore } from '@/lib/morning-store';
import { useReminderStore, REMINDER_DEFAULTS } from '@/lib/reminder-store';
import { loadSettings, saveSettings } from '@/lib/settings-service';
import { usePaletteStore } from '@/lib/palette-store';
import { PALETTE_STORAGE_KEY, isThemePalette, paletteDef } from '@/lib/theme-palettes';
import { useLookStore } from '@/lib/look-store';
import {
  DEFAULT_DARK_LOOK,
  DEFAULT_LIGHT_LOOK,
  LOOK_ATTRIBUTES,
  LOOK_STORAGE_KEYS,
  darkLookDef,
  isDarkPickShape,
  isLightPickShape,
  lightLookDef,
  resolveDarkPick,
  resolveLightPick,
} from '@/lib/theme-looks';
import { useUserThemes } from '@/lib/user-themes/store';
import { DEFAULT_LAYOUT, LAYOUT_STORAGE_KEY, isLayoutTheme } from '@/lib/layout-themes';
import { APP_ICON_STORAGE_KEY, isAppIcon } from '@/lib/app-icons';
import { ATLAS_FAR_PAPER_STORAGE_KEY, DEFAULT_ATLAS_FAR_PAPER, isAtlasFarPaper } from '@/lib/atlas-far-looks';
import { useExtensionsStore } from '@/lib/extensions-store';
import { useModsStore } from '@/lib/mods-store';
import { useAIConnectionStore } from '@/lib/ai-connection-store';
import { useOpenClawBrowserStore } from '@/lib/openclaw-browser-store';
import { useChannelSecretsStore } from '@/lib/channel-secrets-store';
import { useGatewayStore } from '@/lib/gateway-store';
import { useNudgeStore } from '@/lib/nudge-store';
import { useAwayStore } from '@/lib/away-store';
import { useAtlasStore } from '@/lib/atlas-store';
import { sessionUserFrom, useSessionUserStore } from '@/lib/session-user-store';
import { isDataDialogArmed, useUIStore } from '@/lib/ui-store';
import { adoptLocalState, clearUserScopedLocalState, localStateOwner } from '@/lib/local-state';
import { clearPlannerSnapshot, warmPlannerSnapshot } from '@/lib/planner-snapshot';
import { startPlannerSnapshotWriter } from '@/lib/planner-snapshot-writer';
import { leaveForLoginIfNoSession, leaveForLoginIfSignedOutPage } from '@/lib/signed-out-redirect';
import { clearSignedInHint } from '@/lib/marketing-site';
import { fetchContainersSeeded, fetchTrashedNames, markContainersSeeded } from '@/lib/db';
import { runFirstRunSeed } from '@/lib/seed-containers';
import { withoutReleasedCaptures } from '@/lib/held-captures';
import { routeNeedsItems } from '@/lib/route-data';
import { BACK_ONLINE_DELAYS_MS, OFFLINE_OPEN, SESSION_ANSWER_MS, surelyOffline } from '@/lib/offline-mode';
import { storedSessionUser } from '@/lib/stored-session';
import { useBackOnline } from '@/hooks/use-back-online';
import { useTheme } from 'next-themes';
import type { TimeBucket } from '@/lib/planner-types';
import type { User } from '@supabase/supabase-js';

export function SupabaseProvider({ children }: { children: React.ReactNode }) {
  const initializeStore = usePlannerStore((s) => s.initializeStore);
  const identifyUser = usePlannerStore((s) => s.identifyUser);
  const clearStore = usePlannerStore((s) => s.clearStore);
  const { setTheme } = useTheme();
  const hydratedUserId = useRef<string | null>(null);
  /** Its sibling for the planner load itself — see loadPlanner. */
  const loadedUserId = useRef<string | null>(null);
  /**
   * Whether this page has offered the look-only preview yet (lib/planner-snapshot.ts).
   * Once per page lifetime, on the first load attempt — see loadPlanner.
   */
  const previewOffered = useRef(false);

  /**
   * Does the route on screen render any of what `loadPlanner` fetches?
   *
   * Held in a ref as well as read directly, for the same reason `setTheme` is
   * (see below): `adoptUser` runs inside the auth effect, which must NOT be
   * torn down and re-subscribed on every navigation — Supabase re-resolves
   * `getSession()` when it is, and the whole account would re-adopt on each
   * route change. The ref is what lets that effect read a value it is not
   * allowed to depend on.
   */
  const pathname = usePathname();
  const needsItems = routeNeedsItems(pathname);
  const needsItemsRef = useRef(needsItems);
  useEffect(() => {
    needsItemsRef.current = needsItems;
  }, [needsItems]);

  /**
   * `loadPlanner`, reachable from outside the auth effect that defines it.
   *
   * The load keeps its latch, its unlatch-on-failure and its first-run seeding
   * exactly where they are — that ordering is the design and moving it would be
   * the change, not the gate. This only gives the navigation effect below a way
   * to ask for the same load the auth path would have asked for.
   */
  const loadPlannerRef = useRef<((userId: string) => void) | null>(null);
  /** Its sibling for the post-load reads — see hydrateAfterLoad. */
  const hydrateAfterLoadRef = useRef<((userId: string) => void) | null>(null);

  /**
   * setTheme, held at arm's length from the auth effect below.
   *
   * next-themes builds setTheme as `useCallback(…, [theme])`, so CHANGING THE
   * THEME MINTS A NEW FUNCTION IDENTITY. Naming it directly in the auth
   * effect's dep array therefore tore that effect down and re-ran it on every
   * theme flip: the subscription was recycled and `getSession()` resolved with
   * the same live session, so `initializeStore()` ran again — refetching six
   * tables, resetting `isLoading` to true, and wiping the undo history for a
   * colour change. On /settings the whole page dropped to its hydration-gate
   * placeholder while that ran, which is how this was finally spotted; it had
   * been happening silently since #81.
   *
   * A ref, not `useEffectEvent`/eslint-disable: the effect needs the LATEST
   * setTheme (hydration can arrive long after mount) but must never re-run
   * because of it, and that is precisely what a ref expresses.
   */
  const setThemeRef = useRef(setTheme);
  useEffect(() => {
    setThemeRef.current = setTheme;
  }, [setTheme]);

  // Apply animations setting to <html> element
  const animationsEnabled = usePlannerStore((s) => s.animationsEnabled);
  useEffect(() => {
    const html = document.documentElement;
    if (animationsEnabled) {
      html.removeAttribute('data-reduce-motion');
    } else {
      html.setAttribute('data-reduce-motion', 'true');
    }
  }, [animationsEnabled]);

  // The palette's single DOM writer (the data-reduce-motion pattern above):
  // stamp <html data-theme>, mirror the raw localStorage key the layout.tsx
  // pre-hydration script reads, and re-point the theme-color metas at the
  // palette's ground so PWA chrome follows the swap. Mutating the EXISTING
  // media-keyed metas (rather than appending one) keeps light/dark switching
  // with the OS the way the static viewport export always has.
  const palette = usePaletteStore((s) => s.palette);
  const lightLook = useLookStore((s) => s.light);
  const darkLook = useLookStore((s) => s.dark);
  // A user theme's pick resolves against the registry, so both effects below
  // re-run when it changes (rows arriving, a theme switched off, safe mode).
  const userThemesRev = useUserThemes((s) => s.rev);
  useEffect(() => {
    const html = document.documentElement;
    if (palette === 'default') {
      delete html.dataset.theme;
    } else {
      html.dataset.theme = palette;
    }
    try {
      if (palette === 'default') {
        window.localStorage.removeItem(PALETTE_STORAGE_KEY);
      } else {
        window.localStorage.setItem(PALETTE_STORAGE_KEY, palette);
      }
    } catch {
      // Private mode — the stamp still applies for this session.
    }
    // A theme with its own ground names its own chrome colour; the defaults
    // (Paper, Night) defer to the palette, which is the only thing tinting them.
    const colors = paletteDef(palette).themeColor;
    const light = lightLookDef(resolveLightPick(lightLook)).themeColor ?? colors.light;
    const dark = darkLookDef(resolveDarkPick(darkLook)).themeColor ?? colors.dark;
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      const media = meta.getAttribute('media') ?? '';
      meta.setAttribute('content', media.includes('dark') ? dark : light);
    });
  }, [palette, lightLook, darkLook, userThemesRev]);

  // The themes' single DOM writer, same pattern as the palette above. BOTH
  // picks are stamped at all times — the CSS blocks are mode-scoped, so a mode
  // switch needs no JS and no flash. A default pick is the absence of its
  // attribute, which is also what the pre-hydration script leaves behind.
  // The stamp is what SHOWS (a user theme that is off or missing shows the
  // default); the mirror is the PICK, so the theme comes back when it does.
  useEffect(() => {
    const html = document.documentElement;
    const picks = [
      ['light', lightLook, resolveLightPick(lightLook), DEFAULT_LIGHT_LOOK],
      ['dark', darkLook, resolveDarkPick(darkLook), DEFAULT_DARK_LOOK],
    ] as const;
    for (const [mode, pick, shown, fallback] of picks) {
      if (shown === fallback) html.removeAttribute(LOOK_ATTRIBUTES[mode]);
      else html.setAttribute(LOOK_ATTRIBUTES[mode], shown);
      try {
        if (pick === fallback) window.localStorage.removeItem(LOOK_STORAGE_KEYS[mode]);
        else window.localStorage.setItem(LOOK_STORAGE_KEYS[mode], pick);
      } catch {
        // Private mode — the stamp still applies for this session.
      }
    }
  }, [lightLook, darkLook, userThemesRev]);

  // The layout's localStorage mirror. No DOM stamp here: the desktop shell
  // stamps its own root (lib/layout-themes.ts), which keeps a layout off the
  // phone without a media query.
  const layout = useLookStore((s) => s.layout);
  useEffect(() => {
    try {
      if (layout === DEFAULT_LAYOUT) window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
      else window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
    } catch {
      // Private mode — the pick still holds for this session.
    }
  }, [layout]);

  // The app icon's localStorage mirror. No DOM stamp here either: FaviconSync
  // owns the tab's links. Written only once the pick is KNOWN (lib/look-store.ts)
  // and kept even when it is Aurora, because an explicit Aurora is what lets
  // the desktop bridge tell the shell so on the next load before the server
  // answers; the untouched fallback is never written.
  const appIcon = useLookStore((s) => s.appIcon);
  const appIconKnown = useLookStore((s) => s.appIconKnown);
  useEffect(() => {
    if (!appIconKnown) return;
    try {
      window.localStorage.setItem(APP_ICON_STORAGE_KEY, appIcon);
    } catch {
      // Private mode — the pick still holds for this session.
    }
  }, [appIcon, appIconKnown]);

  // Atlas's far zoom on a light theme (Bloom or Dusk): device only until 087
  // is on prod (design D11), so this mirror is its only home. No hydrate line
  // and no settings-service column until the follow-up.
  const atlasFarPaper = useLookStore((s) => s.atlasFarPaper);
  useEffect(() => {
    try {
      if (atlasFarPaper === DEFAULT_ATLAS_FAR_PAPER) window.localStorage.removeItem(ATLAS_FAR_PAPER_STORAGE_KEY);
      else window.localStorage.setItem(ATLAS_FAR_PAPER_STORAGE_KEY, atlasFarPaper);
    } catch {
      // Private mode: the pick still holds for this session.
    }
  }, [atlasFarPaper]);

  // The planner snapshot (lib/planner-snapshot.ts): its writer for the page's
  // lifetime, and an orphan purge. Declared BEFORE the auth effect, so the purge
  // is asked for ahead of anything that effect reads. A sign-out's hard
  // navigation can abort the IndexedDB clear, but the owner stamp went
  // synchronously — so an unowned browser holding a snapshot (/login, after
  // that sign-out) is exactly the leftover to drop.
  useEffect(() => {
    if (localStateOwner() === null) clearPlannerSnapshot();
    return startPlannerSnapshotWriter();
  }, []);

  useBackOnline();

  useEffect(() => {
    const supabase = createClient();
    let settingsRetry: ReturnType<typeof setTimeout> | undefined;

    /** `again`: the second reading, after a first the server did not answer. */
    const hydrateSettings = async (userId: string, again = false) => {
      // Skip if we've already hydrated for this user — prevents Supabase auth events
      // (TOKEN_REFRESHED, duplicate SIGNED_IN) from overwriting user's in-session theme changes
      if (hydratedUserId.current === userId) return;
      hydratedUserId.current = userId;

      // The account-switch clear that used to live here has moved UP, into
      // `adoptUser` below, and widened from morning-store to every store that
      // persists per-user state (lib/local-state.ts). It still happens NOW,
      // synchronously, before the `loadSettings` await on the line below —
      // which is the property this comment was originally defending: THAT
      // window is spent at fail-closed defaults instead of on someone else's
      // `morningAutoAgeEnabled: true`, and the auto-age sweep is an unattended
      // data mutation with time to run inside it.
      //
      // Only that window. The earlier one — mount until `getSession()` resolves
      // — is not covered by anything here and never was: nothing knows who is
      // signed in yet, so the stores hold whatever localStorage rehydrated. The
      // sweep is protected across it by `settingsHydratedUserId`, which is not
      // persisted and so starts null on every load.
      //
      // What changed is the TEST for "is this someone else's". This used to
      // compare against the previous user in memory and deliberately did
      // nothing on a plain page load, because "the persisted values there are
      // the same user's own" — an assumption a shared browser makes false, and
      // one nothing in memory can check after a reload. The persisted owner
      // stamp can, so the plain-page-load case is now decided rather than
      // assumed, and a returning user still gets no wipe and no banner flash.
      let stale = false;
      const settings = await loadSettings(userId, () => {
        stale = true;
      });

      // A slower response for a PREVIOUS account must never land on the current
      // one. If a sign-in raced us, `hydratedUserId.current` has already moved
      // on, and everything below — theme, timezone, morning settings — belongs
      // to the wrong person, so it is dropped wholesale rather than partially
      // applied.
      if (hydratedUserId.current !== userId) return;

      // Not from the server: these are what this browser last knew. Shown at
      // once, and read again until the server says what stands.
      if (stale) {
        clearTimeout(settingsRetry);
        settingsRetry = setTimeout(() => {
          if (hydratedUserId.current !== userId) return;
          hydratedUserId.current = null;
          void hydrateSettings(userId, true);
        }, BACK_ONLINE_DELAYS_MS[1]);
        if (again) return;
      }

      usePlannerStore.setState({
        compactMode: settings.compact_mode ?? false,
        chillMode: settings.chill_mode ?? false,
        showCurrentTimeIndicator: settings.show_time_indicator ?? true,
        showCompletedTasks: settings.show_completed_tasks ?? true,
        animationsEnabled: settings.animations_enabled ?? true,
        weekStartDay: (settings.week_start_day as 'sunday' | 'monday' | 'saturday') ?? 'sunday',
        defaultView: (settings.default_view as 'day' | 'week') ?? 'day',
        defaultTimeBucket: (settings.default_time_bucket as TimeBucket) ?? 'anytime',
        timeFormat: (settings.time_format as '12h' | '24h') ?? '12h',
        // The view it opens on. Read again, the person may have moved on.
        ...(again ? null : { viewMode: (settings.default_view as 'day' | 'week') ?? 'day' }),
        userTimezone: settings.timezone?.trim() || null,
      });

      useSidebarStore.setState({
        leftSidebarHoverEnabled: settings.left_sidebar_hover ?? false,
      });

      // Via the action, not setState: applyServerSettings stamps
      // `settingsHydratedUserId` in the same set(), which is the signal the
      // auto-age sweep gates on. A bare setState here would leave the sweep
      // unable to tell these values from the localStorage leftovers of whoever
      // used this browser last.
      useMorningStore.getState().applyServerSettings(userId, {
        // A new account's row says true (migration 086's column default, and
        // settings-service's first-run seed). A NULL is a value nobody chose
        // and no default wrote, and reads as off, like the store before its
        // settings land: an unknown never draws the fold.
        morningCheckEnabled: settings.morning_check_enabled ?? false,
        morningCheckTime: settings.morning_check_time ?? '08:00',
        // Never on an old copy's word: it moves things by itself.
        morningAutoAgeEnabled: !stale && (settings.morning_auto_age_enabled ?? false),
        morningAutoAgeDays: settings.morning_auto_age_days ?? 30,
        // The auto-age last-run stamp is deliberately local-only and per-user
        // (morningAutoAgeLastRunByUser) — not hydrated.
      });

      // The end of day review is retired everywhere (ghost rows), so its
      // columns (eod_review_enabled, eod_review_time) are no longer hydrated.
      // The columns stay.

      // Reminder settings (migration 032). setState rather than an action: the store holds no user-scoped derived state that a
      // stamp would have to guard, because it is not persisted — see its note.
      useReminderStore.setState({
        remindersEnabled: settings.habit_reminders_enabled ?? REMINDER_DEFAULTS.remindersEnabled,
        lastCallEnabled: settings.habit_last_call_enabled ?? REMINDER_DEFAULTS.lastCallEnabled,
        lastCallTime: settings.habit_last_call_time ?? REMINDER_DEFAULTS.lastCallTime,
        stakesEnabled: settings.stakes_enabled ?? REMINDER_DEFAULTS.stakesEnabled,
        stakesSettleTime: settings.stakes_settle_time ?? REMINDER_DEFAULTS.stakesSettleTime,
      });

      if (settings.theme) {
        setThemeRef.current(settings.theme);
      }

      // Palette hydration snaps (no eased wrapper) — same rule as the theme
      // line above: only user-initiated changes get the cross-fade. A null /
      // never-set column falls through and the device's localStorage choice
      // stands; an explicit 'default' in the column IS applied.
      //
      // ?reset-theme consumed here, one-shot: the layout script already
      // cleared localStorage before first paint, but the server row would
      // re-apply the broken palette right now — so the reset skips that apply
      // and persists 'default' (not null: null means "never chosen"), making
      // the escape hatch durable across reloads and devices.
      let paletteReset = false;
      try {
        paletteReset = sessionStorage.getItem('dsul-palette-reset') === '1';
        if (paletteReset) sessionStorage.removeItem('dsul-palette-reset');
      } catch {
        // Private mode — no flag to consume.
      }
      if (paletteReset) {
        // The escape hatch resets the themes too: a theme bad enough to hide
        // the UI is exactly what ?reset-theme exists for.
        saveSettings(userId, {
          theme_palette: 'default',
          theme_light: DEFAULT_LIGHT_LOOK,
          theme_dark: DEFAULT_DARK_LOOK,
          layout: DEFAULT_LAYOUT,
        });
        useLookStore.getState().setLight(DEFAULT_LIGHT_LOOK);
        useLookStore.getState().setDark(DEFAULT_DARK_LOOK);
        useLookStore.getState().setLayout(DEFAULT_LAYOUT);
      } else {
        if (isThemePalette(settings.theme_palette)) {
          usePaletteStore.getState().setPalette(settings.theme_palette);
        }
        // Same null rule as the palette: never chosen on any device leaves
        // this device's pick standing.
        // A user theme's slug is kept even before its row loads: what shows
        // resolves separately, so the pick survives until the theme does.
        if (isLightPickShape(settings.theme_light)) {
          useLookStore.getState().setLight(settings.theme_light);
        }
        if (isDarkPickShape(settings.theme_dark)) {
          useLookStore.getState().setDark(settings.theme_dark);
        }
        if (isLayoutTheme(settings.layout)) {
          useLookStore.getState().setLayout(settings.layout);
        }
      }
      // Outside the reset on purpose: ?reset-theme recovers a page made
      // unreadable, and an icon cannot do that, so the pick still applies.
      // Same null rule as the rest: never chosen leaves this device's pick.
      if (isAppIcon(settings.app_icon)) {
        useLookStore.getState().setAppIcon(settings.app_icon);
      }
      // Atlas zoomed out on a light theme (087). Same null rule, and outside
      // the reset for the same reason as the icon: it cannot hide the page.
      if (isAtlasFarPaper(settings.atlas_far_paper)) {
        useLookStore.getState().setAtlasFarPaper(settings.atlas_far_paper);
      }
    };

    /**
     * First-run container seeding (organize-console decision 2), run AFTER the
     * load has resolved and only when it resolved cleanly.
     *
     * The DECISION lives in lib/seed-containers.ts — the order of its steps is
     * the design, and an ordering that only exists inside a provider closure is
     * an ordering no test can reach. This is the trigger and the wiring.
     *
     * `snapshot` is a thunk rather than a value: three awaits happen inside, and
     * Supabase re-emits SIGNED_IN on every hidden→visible transition, so the
     * store has to be read at the moment it is used rather than closed over.
     *
     * Failures are swallowed to a console line by design. This is a nicety
     * running behind a load that already succeeded, and a toast about a starter
     * set nobody asked for would be the first thing a new account ever said to
     * its owner. Nothing is latched on failure, so the next load retries.
     */
    const seedIfFirstRun = (userId: string) =>
      runFirstRunSeed(userId, {
        hasSeeded: fetchContainersSeeded,
        markSeeded: markContainersSeeded,
        trashedNames: fetchTrashedNames,
        snapshot: () => {
          const s = usePlannerStore.getState();
          // A capture held through the load is filed just after the landing,
          // ahead of this read (lib/held-captures.ts). It is not the account's
          // data: decided on it, a brand-new account would adopt nothing and
          // latch with no starter set.
          return {
            userId: s.userId,
            isLoading: s.isLoading,
            loadFailedUserId: s.loadFailedUserId,
            projects: s.projects,
            items: withoutReleasedCaptures(s.userId, s.items),
          };
        },
        commit: (plan, forUserId) =>
          usePlannerStore.getState().seedStarterContainers(plan, forUserId),
      }).catch((error) => console.error('first-run container seeding failed', error));

    /**
     * Load the planner ONCE per account, for the same reason hydrateSettings
     * above dedupes — and with more at stake.
     *
     * Supabase re-emits SIGNED_IN on every hidden→visible transition
     * (GoTrueClient's `_recoverAndRefresh` runs on a visibility change and
     * announces any session still inside its expiry margin), and broadcasts it
     * across tabs on top of that. So a plain tab switch used to re-enter
     * initializeStore, which opens by clearing `historyStack`, `actionLog` and
     * `historyIndex` and lands `canUndo: false`.
     *
     * The whole in-session undo stack, gone on a tab switch. That matters here
     * more than anywhere: ⌘Z is the entire safety net the Organize console's
     * delete confirms promise ("⌘Z brings it back now"), and Phase 4's Trash
     * leans on it again for restore. It also reopens the load window — the
     * refetch replaces `items`/`projects`/`routines` wholesale, so a rename
     * committed while it is in flight is silently reverted to pre-fetch data.
     *
     * Same escape hatch as hydrateSettings: a DIFFERENT user still loads, so an
     * account switch with no intervening SIGNED_OUT is not stranded on the
     * previous account's data.
     */
    /**
     * The reads nothing on the planner's first paint consumes, held until the
     * item load has settled instead of joining it.
     *
     * On a cold database every request in the first burst queues at the
     * gateway, so each one that rides beside the seven-table load delays the
     * grid. These three render nothing there: which channel credentials are
     * SET and which gateway is configured are read only by /settings, and the
     * dismissed-nudge set only by useOneTimeNudge — and a nudge has no
     * business firing before the items it is about exist. hydrateSettings and
     * the extensions store stay in the burst (adoptUser): one paints the grid
     * and gates /settings, the other drives grouping and streaks.
     *
     * Each store dedupes its own call (channel-secrets stamps before its
     * await; gateway and nudges hold an in-flight claim), so the few places
     * that can ask twice — the load's `.then` and the navigation effect, a
     * boot's double adoption — cost nothing. Same fire-and-forget posture as
     * before: none of them can fail the data load.
     *
     * `hydrate` is read off getState() AT CALL TIME, never captured: the
     * provider tests stub it through setState.
     */
    const hydrateAfterLoad = (userId: string) => {
      useChannelSecretsStore.getState().hydrate(userId);
      useGatewayStore.getState().hydrate(userId);
      useNudgeStore.getState().hydrate(userId);
    };
    /** "Has THIS account's load landed (ok or failed) and is it still on screen?" */
    const plannerSettledFor = (userId: string) => {
      const s = usePlannerStore.getState();
      return s.userId === userId && !s.isLoading;
    };

    const loadPlanner = (userId: string) => {
      if (loadedUserId.current === userId) return;
      loadedUserId.current = userId;
      // The look-only preview (lib/planner-snapshot.ts) is offered ONCE per
      // page lifetime, on the first load attempt. Never on a retry: Retry calls
      // initializeStore bare, and a SIGNED_IN after a failure (or an account
      // switch) comes back here — re-previewing each offline retry would
      // flicker cached → empty. Such a load is bare here too. Asked at APPLY
      // time, not now: still on '/', and no data dialog armed (the /settings →
      // Organize arm-then-push opens the console on fresh data, as it does
      // without a preview). A first load on /item/x spends the offer, and its
      // answer is no.
      let preview: (() => boolean) | undefined;
      if (!previewOffered.current) {
        previewOffered.current = true;
        preview = () => window.location.pathname === '/' && !isDataDialogArmed();
      }
      // UNLATCHED ON FAILURE, and this half matters as much as the guard. A
      // failed load is a designed outcome, not a freak one: fetchRoutines
      // rethrows deliberately so a blip fails the WHOLE load rather than
      // arriving with an empty routines array (which would make every member of
      // a paused routine resolve as live and hand the auto-age sweep a pile of
      // suddenly-unprotected items). Before this guard existed, the next
      // SIGNED_IN retried; latching unconditionally turns one transient failure
      // into an app that never loads again until the user reloads by hand.
      //
      // READ OFF `error`, NOT off a rejection. The first version of this hung
      // the unlatch on `.catch()` and was dead code: initializeStore wraps its
      // whole body in try/catch and RESOLVES on failure, recording the message
      // in `error` instead of rethrowing. A safety net that cannot fire is
      // worse than none, because it reads as covered.
      //
      // The `userId` re-check is for a raced account switch: a slow failure for
      // the previous account must not unlatch the current one and trigger a
      // second load of someone else's data.
      // Trips (vacation mode) load beside the planner, never inside its one
      // set(): they are not undo state. The auto-age sweep waits for both.
      void useAwayStore.getState().load(userId);
      (preview ? initializeStore(userId, { preview }) : initializeStore(userId)).then(
        () => {
          const state = usePlannerStore.getState();
          // The deferred reads go out on a FAILED load too, ahead of the unlatch
          // below: the settings rows they fill must not wait on a retry that
          // may never come. `plannerSettledFor` is also what bows out a load
          // that no longer speaks for the screen — superseded by a newer load
          // of the same account (whose own `.then` does this), switched away
          // from (userId moved on), or signed out of (clearStore nulled it).
          if (plannerSettledFor(userId)) hydrateAfterLoad(userId);
          if (state.error && state.userId === userId && loadedUserId.current === userId) {
            loadedUserId.current = null;
            return;
          }
          // Only on a load that WORKED. Seeding off a failed load would read
          // empty arrays that mean "the fetch broke", decide the account is
          // brand new, and write a starter set into an account that already has
          // containers it could not see.
          // Nor on this browser's own copy, which may be days old.
          if (!state.error && !state.isOffline) void seedIfFirstRun(userId);
        },
        // Kept as belt and braces: if the store's catch is ever removed, this
        // is what stops the latch becoming permanent again.
        () => {
          if (loadedUserId.current === userId) loadedUserId.current = null;
          if (plannerSettledFor(userId)) hydrateAfterLoad(userId);
        }
      );
    };

    /**
     * Everything that happens for an established session, in the one order that
     * is safe.
     *
     * `adoptLocalState` IS FIRST, and that is the whole ordering constraint.
     * Every localStorage-persisted store is browser-global, so until this line
     * runs the app may be holding the last person to use this browser — see
     * lib/local-state.ts for the four ways that happens, two of which deliver
     * no event at all and are only reachable through its persisted owner stamp.
     * It clears synchronously and it is a no-op when this account already owns
     * the state, which is the common case: Supabase re-emits SIGNED_IN on every
     * hidden→visible transition, and a clear on one of those would throw away
     * preferences set this session.
     *
     * Then the loads, which must NOT precede it — a clear landing on top of a
     * freshly hydrated store would reset the values that just arrived.
     */
    const adoptUser = (user: User) => {
      const userId = user.id;
      adoptLocalState(userId);
      // The name and avatar the chrome shows, off the user this session
      // already holds — so no widget has to spend a GET /auth/v1/user on its
      // own mount. After the local-state adoption, before the loads, and in
      // the same synchronous block as identifyUser: an A→B switch replaces the
      // profile in the same tick as the planner wipe. Display only — see
      // lib/session-user-store.ts.
      useSessionUserStore.getState().setUser(sessionUserFrom(user));
      // WHO, before anything that needs to know. `userId` on planner-store used
      // to be stamped only by initializeStore, which made "signed in" and "the
      // item fetch has begun" the same fact — so a surface that needed only the
      // first (the /settings hydration gate is the one that matters) could not
      // be served without starting the second. Stamping it here, ahead of every
      // load below, is what decouples them; see the action's note.
      const previousUserId = usePlannerStore.getState().userId;
      identifyUser(userId);
      // THE WIPE AND THE LATCH HAVE TO MOVE TOGETHER. `identifyUser` empties
      // the store whenever the account changes, and `loadedUserId` is what
      // stops `loadPlanner` re-entering a load it has already done — so an
      // account that is wiped while its latch still names it can never be
      // loaded again. Supabase broadcasts SIGNED_IN across tabs, so A → B → A
      // arrives as two adoptions with no navigation between them: the second
      // wipes A's rows, the latch still reads 'A', and the next trip to the
      // planner is refused its items and sits empty with no error to explain
      // it. Clearing the latch on the same condition as the wipe is what keeps
      // the two from disagreeing.
      if (previousUserId !== userId) loadedUserId.current = null;
      // The item load, only where an item is rendered. On a lean route
      // (lib/route-data.ts) the stamp above is the whole of what the page
      // needs, and the navigation effect below picks the load up the moment
      // the user goes somewhere that does need it.
      if (needsItemsRef.current) loadPlanner(userId);
      hydrateSettings(userId);
      // Deliberately NOT part of planner-store's Promise.all: that batch
      // gates the overdue sweep, and extensions must never be able to fail
      // the data load.
      useExtensionsStore.getState().hydrate(userId);
      // The AI gate, in the same burst and for the same reason as extensions:
      // every AI surface stays hidden until it answers (fail closed), so it
      // must not queue behind the item load, and it must never be able to
      // fail that load. Its own window absorbs the SIGNED_IN re-emits.
      void useAIConnectionStore.getState().hydrate(userId);
      // This browser's own pairing with an OpenClaw gateway (IndexedDB, device-local).
      void useOpenClawBrowserStore.getState().hydrate(userId);
      // Channel secrets, gateway, dismissed nudges: AFTER the load, not beside
      // it — see hydrateAfterLoad. Where no load runs (a lean route), or it
      // has already settled (a visibility SIGNED_IN, a retry event), there is
      // nothing to wait for; that second case is also what keeps
      // channel-secrets' "un-stamp and retry on the next auth event" contract.
      //
      // MUST follow loadPlanner. On a needs-items route a pending load reads
      // as unsettled here only because initializeStore raises isLoading
      // synchronously before its first await (and identifyUser does on a
      // switch) — so the check is left to the load's own `.then`. A boot's
      // double adoption (getSession + the client's SIGNED_IN) dedupes the same
      // way: the second loadPlanner is latched, the load is still pending, and
      // only the one `.then` calls through.
      if (!needsItemsRef.current || plannerSettledFor(userId)) hydrateAfterLoad(userId);
    };

    // Published for the navigation effect below, which needs the SAME load —
    // latch, failure unlatch and first-run seeding included — rather than a
    // second copy of it.
    loadPlannerRef.current = loadPlanner;
    hydrateAfterLoadRef.current = hydrateAfterLoad;

    // The cached planner's read, started BESIDE getSession rather than after
    // it: a token refresh can hold getSession for longer than the skeleton's
    // 250ms grace. Only a prefetch into memory, keyed on the on-disk owner
    // stamp — nothing is painted until initializeStore offers the preview for
    // the confirmed account, and a different account's adoption clears it
    // (RAW_CLEARERS bumps the epoch, which voids the prefetch). Only where the
    // route renders items; a lean route has no load to preview.
    if (needsItemsRef.current) warmPlannerSnapshot(localStateOwner());

    // With no network getSession can hold for 30s on a token to refresh, so
    // after a moment the sign-in this browser holds is taken as it stands
    // (lib/stored-session.ts). Only the account whose planner is on this
    // browser already: anyone else waits to be confirmed.
    let settled = false;
    const early = OFFLINE_OPEN
      ? setTimeout(
          () => {
            void storedSessionUser(supabase).then((user) => {
              if (settled || !user || user.id !== localStateOwner()) return;
              if (usePlannerStore.getState().userId === null) adoptUser(user);
            });
          },
          surelyOffline() ? 0 : SESSION_ANSWER_MS
        )
      : undefined;

    // What the server could not say while the planner was opened offline.
    const stopOffline = usePlannerStore.subscribe((s, prev) => {
      if (!prev.isOffline || s.isOffline || s.isLoading || !s.userId || s.userId !== prev.userId) return;
      const userId = s.userId;
      // Not inside the planner's own set().
      queueMicrotask(() => {
        if (usePlannerStore.getState().userId !== userId) return;
        void useAwayStore.getState().load(userId);
        void useExtensionsStore.getState().hydrate(userId);
        void useAIConnectionStore.getState().hydrate(userId);
        hydrateAfterLoad(userId);
        void seedIfFirstRun(userId);
      });
    });

    // Check current session on mount
    supabase.auth.getSession().then(
      ({ data: { session }, error }) => {
        settled = true;
        if (session?.user) adoptUser(session.user);
        // NOTHING STORED, and nothing will ever say so: supabase-js emits
        // SIGNED_OUT only for a session it held, so a page that never had one
        // (the desktop app's first launch, with the server gate not catching
        // it) sat on PlannerSkeleton for good. See lib/signed-out-redirect.ts.
        //
        // `!error` keeps an offline user when getSession RESOLVES. A stored
        // session whose refresh could not reach Supabase comes back with no
        // session but WITH an AuthRetryableFetchError, and auth-js keeps it to
        // retry; sending that user to /login would strand them on a sign-in
        // form they cannot use, so they stay where they are. That is the
        // backstop, not the usual road: a real offline launch rejects (below).
        //
        // The planner snapshot goes with it: with no session (expired, revoked
        // or never), no account's whole planner should sit at rest here.
        else if (!session && !error) {
          clearPlannerSnapshot();
          leaveForLoginIfNoSession();
        }
      },
      // A rejection proves nothing about the account, and it is how an offline
      // launch with an expired session actually ends. auth-js retries the
      // refresh for up to ~30s, and getSession holds the auth lock while it
      // waits on it. The subscription below asks for that lock to announce
      // INITIAL_SESSION, gives up waiting after lockAcquireTimeout (5s) and
      // steals it, so getSession rejects with "Lock … was released because
      // another request stole it", about 31s after load (Chromium, a refresh
      // answering 503). A request from another tab can steal it the same way.
      // That user still holds a session either way, so this neither bounces
      // nor clears a cookie; it only stops being unhandled.
      (err) => console.error('[auth] getSession failed on mount', err)
    );

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session?.user) {
        adoptUser(session.user);
      } else if ((event === 'USER_UPDATED' || event === 'TOKEN_REFRESHED') && session?.user) {
        // PROFILE ONLY. Never adoptUser, never the loadedUserId /
        // hydratedUserId latches: a refresh routed through the adoption path
        // is the re-adopt-on-refresh bug those latches exist to stop (a reload
        // that wipes the undo stack). And only for the account already shown —
        // an event naming someone else is not an account switch; SIGNED_IN is.
        const s = useSessionUserStore.getState();
        if (s.user?.id === session.user.id) s.setUser(sessionUserFrom(session.user));
        // Nobody adopted yet: the refresh that getSession gave up waiting for
        // came through at last.
        else if (!s.user && usePlannerStore.getState().userId === null) adoptUser(session.user);
      } else if (event === 'SIGNED_OUT') {
        settled = true;
        hydratedUserId.current = null;
        loadedUserId.current = null;
        clearStore();
        // Not persisted, and each already re-clears itself on a bare account
        // switch through its own hydratedUserId guard — so they stay here,
        // where the only gap they have (a sign-out with no sign-in after it) is.
        useExtensionsStore.getState().reset();
        useModsStore.getState().reset();
        useChannelSecretsStore.getState().reset();
        useGatewayStore.getState().reset();
        useNudgeStore.getState().reset();
        useAwayStore.getState().reset();
        // Atlas's places: memory only, loaded by AtlasView (never at sign-in);
        // its per-device blob goes with the RAW_CLEARERS.
        useAtlasStore.getState().reset();
        // The AI gate: not persisted, and an account switch already clears it
        // synchronously inside its hydrate. This covers the same gap as the
        // five above (a sign-out with no sign-in after it), and drops any
        // answer still in flight for the account that left.
        useAIConnectionStore.getState().reset();
        useSessionUserStore.getState().clear();
        // The retired first-run chat flag; kept inert. ui-store is a module
        // singleton and outlives the account, so a flag left up here would
        // carry to the NEXT account.
        useUIStore.getState().setChatOnboardingActive(false);
        // clearStore only resets the planner's DATA. Everything this browser
        // has persisted ABOUT the account — the AI settings and the chat
        // transcripts, the canvas filters, the morning decay policy, the
        // planner preference slice — is dropped here, and the ownership stamp
        // with it. Sign-out is not the only path this runs on (see
        // lib/local-state.ts), but it is the one the user asked for.
        clearUserScopedLocalState();
        // dsul.app's "open your planner" flag (lib/marketing-site.ts). Here
        // rather than in each Sign out button: a sign-out whose network call
        // fails emits no SIGNED_OUT and keeps the session, so the flag stays.
        clearSignedInHint();
        // Last, once everything above is dropped: a session that ended under
        // the page (a revoked refresh token) has no button pushing /login, and
        // on '/' the planner would otherwise sit on its loading skeleton for
        // good. See lib/signed-out-redirect.ts.
        leaveForLoginIfSignedOutPage();
      }
    });

    return () => {
      settled = true;
      clearTimeout(early);
      clearTimeout(settingsRetry);
      stopOffline();
      subscription.unsubscribe();
    };
    // setTheme is deliberately absent — see setThemeRef above. Both remaining
    // deps are zustand actions, created once by the store creator and stable
    // for its lifetime, so this effect now runs exactly once per mount.
    // Zustand actions are minted once by `create` and never re-identified, so
    // naming a third one here cannot re-run this effect — unlike `setTheme`,
    // which is why that one is held behind a ref at the top of this file.
    // `needsItems` is deliberately absent for the same reason and read through
    // its ref instead: re-running this effect per navigation would re-resolve
    // getSession and re-adopt the account on every route change.
  }, [initializeStore, identifyUser, clearStore]);

  /**
   * Arriving somewhere that DOES need the items, having skipped the load.
   *
   * The auth path above only fires on a Supabase event, and a client-side
   * navigation is not one — so without this, /settings → / would land on the
   * planner with an empty store and nothing left to ask for it.
   *
   * Keyed on the BOOLEAN, not the pathname: /item/a → /item/b must not re-enter
   * a load that has already happened. `loadPlanner`'s own latch would refuse it
   * anyway, and this keeps the effect from running at all on the common case.
   *
   * `userId` comes from the store rather than a local, because the two orders
   * are both real: land on / first and `adoptUser` does the load (this runs
   * before the session resolves, sees no user, and correctly does nothing);
   * arrive from a lean route and the stamp is already there.
   *
   * The opposite direction rides the same effect: LEAVING for a lean route
   * flushes the post-load reads (hydrateAfterLoad) that the load would
   * otherwise have released, since that is the page that shows them.
   */
  useEffect(() => {
    const userId = usePlannerStore.getState().userId;
    if (!userId) return;
    if (needsItems) loadPlannerRef.current?.(userId);
    // Left for a lean route with the load still in flight (/ → /settings
    // before it settles): settings reads these now, and the load's `.then`
    // may be a while. The stores dedupe, so its later call is a no-op.
    else hydrateAfterLoadRef.current?.(userId);
  }, [needsItems]);

  return <>{children}</>;
}
