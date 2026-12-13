/**
 * phone-web.ts: what differs when the phone layout runs in a Safari tab rather
 * than from the Home Screen (mobile overhaul phase 7, spec "Phone web
 * differences", mock #d-r20).
 *
 * Two things live here, both pure so they can be tested without a browser:
 *
 * 1. How far Safari's floating bar covers the bottom of a surface, so bar D
 *    and the item page's foot keys sit above it (hooks/use-safari-bar-lift.ts
 *    writes the answer into `--m-safari-under`; app/globals.css adds the 16pt
 *    gap and the safe-area inset).
 * 2. The home-screen hint at the top of Today: one quiet line, from the third
 *    visit, never before the tour is done, never when installed, hidden for
 *    good by its ✕ (components/mobile/home-screen-hint.tsx).
 */

/* ── Safari's bar ───────────────────────────────────────────────────────── */

/**
 * More than this between a surface's bottom and the visible bottom is a soft
 * keyboard, not Safari's bar (the shell resizes itself to the keyboard:
 * components/shell/mobile-shell.tsx useKeyboardSafeHeight, the same floor).
 */
export const SAFARI_BAR_MAX_PX = 120;

/**
 * How many px of a surface's bottom the browser's own bar covers: the gap
 * between the surface's bottom edge and the visual viewport's bottom edge.
 *
 * Zero when nothing covers it (Safari's bar sits below the layout viewport,
 * or the app is installed), while pinch-zoomed (the visual viewport shrinks
 * for a reason that is not a bar), and past SAFARI_BAR_MAX_PX (a keyboard).
 * Whole px, so a sub-pixel wobble during Safari's own animation does not
 * write a new value every frame.
 */
export function safariBarUnder(m: {
  surfaceBottom: number;
  viewportTop: number;
  viewportHeight: number;
  scale: number;
}): number {
  if (Math.abs(m.scale - 1) > 0.01) return 0;
  const under = Math.round(m.surfaceBottom - (m.viewportTop + m.viewportHeight));
  if (under <= 0 || under > SAFARI_BAR_MAX_PX) return 0;
  return under;
}

/* ── The home-screen hint ───────────────────────────────────────────────── */

/**
 * The hint's dismissed-set key (user_settings.dismissed_nudges, through
 * hooks/use-one-time-nudge.ts). Permanent: renaming it un-dismisses it for
 * everyone who closed it. `phone.hint.*` is the phone's hint family.
 */
export { PHONE_HINT_HOMESCREEN as NUDGE_PHONE_HOMESCREEN } from './phone-hint-keys';

/** The visit the hint first shows on. */
export const HOMESCREEN_HINT_FROM_VISIT = 3;

/** Device-local: visits are counted per browser, never per account. */
export const VISITS_KEY = 'dsul.phone.visits';
/** Set once a tab session has been counted, so a reload is not a visit. */
export const VISIT_COUNTED_KEY = 'dsul.phone.visit-counted';

type KV = Pick<Storage, 'getItem' | 'setItem'>;

/** Visits counted on this device so far. 0 when unreadable. */
export function readVisits(local: KV | null): number {
  try {
    const n = Number.parseInt(local?.getItem(VISITS_KEY) ?? '', 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/**
 * Count this visit, once per browser session (sessionStorage dies with the
 * tab, so a reload or a trip to another page is the same visit), and return
 * the total. Storage that throws (private mode, a full quota) counts nothing
 * and answers what it could read.
 */
export function countVisit(local: KV | null, session: KV | null): number {
  const before = readVisits(local);
  try {
    if (!local || !session || session.getItem(VISIT_COUNTED_KEY)) return before;
    session.setItem(VISIT_COUNTED_KEY, '1');
    local.setItem(VISITS_KEY, String(before + 1));
    return before + 1;
  } catch {
    return before;
  }
}

/** The running browser's stores, or null where there are none. */
export function browserStores(): { local: KV | null; session: KV | null } {
  if (typeof window === 'undefined') return { local: null, session: null };
  try {
    return { local: window.localStorage, session: window.sessionStorage };
  } catch {
    return { local: null, session: null };
  }
}

/**
 * Whether the hint shows. Every input must say yes:
 * - `iosTab`: iPhone or iPad Safari in a tab (lib/reminders/reach.ts
 *   isIosBrowserTab). Never when installed, and not on Android, where push
 *   works in the tab and "Share, then Add to Home Screen" is not the way.
 * - `visits`: this device's count has reached the third visit.
 * - `tourDone`: this account's tour has answered and is not showing.
 * - `nudgeActive`: the dismissed set is loaded for this account and does not
 *   hold the hint (useOneTimeNudge's `active`).
 */
export function homeScreenHintShown(s: {
  iosTab: boolean;
  visits: number;
  tourDone: boolean;
  nudgeActive: boolean;
}): boolean {
  return s.iosTab && s.visits >= HOMESCREEN_HINT_FROM_VISIT && s.tourDone && s.nudgeActive;
}
