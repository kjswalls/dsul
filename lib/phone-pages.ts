/**
 * Items and containers open as PAGES on the phone (mobile overhaul phase 4,
 * spec "Item and container pages"): /item/<id>, /routine/<id>, /project/<id>,
 * /goal/<id> and /season/<id>, the prerendered detail shells
 * (lib/detail-routes.mjs), pushed onto the browser's own history so Safari's
 * edge swipe and the K5 back key are one real Back, and pages stack
 * (routine -> habit -> back).
 *
 * The doors that open things are plain functions (ui-store's openEditFor,
 * lib/open-container.ts), with no router of their own, so the root layout's
 * PhonePageNavigator (components/shell/phone-page-navigator.tsx) registers
 * the router's push here. With none registered (unit tests, the server) or
 * on a desktop-sized window, `openPhonePage` declines and the caller opens
 * the thing the way it always has.
 *
 * "Phone" is the same signal AppShell picks its shell by (hooks/use-mobile.ts,
 * `innerWidth < 768`), read fresh at the open: the detail pages sit outside
 * the planner shell (PlannerKeeper hides it), so nothing the phone shell
 * mounts can answer there.
 */

const PHONE_MAX_WIDTH = 768;

let navigate: ((href: string) => void) | null = null;

/** The router's push, from the root layout. Returns its own unregister. */
export function registerPhoneNavigator(fn: (href: string) => void): () => void {
  navigate = fn;
  return () => {
    if (navigate === fn) navigate = null;
  };
}

export function isPhoneViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < PHONE_MAX_WIDTH;
}

/**
 * Push `href` as a page on the phone. True when the open was taken (pushed, or
 * already the page on screen); false on a desktop-sized window or with no
 * navigator, where the caller opens it its own way.
 */
export function openPhonePage(href: string): boolean {
  if (!navigate || !isPhoneViewport()) return false;
  if (window.location.pathname === href) return true;
  navigate(href);
  return true;
}

// ── Back ─────────────────────────────────────────────────────────────────────
//
// The K5 back key is the browser's Back when there is an in-app page behind
// this one, so it and Safari's edge swipe walk the same stack. A page reached
// straight from outside (a shared link, a fresh load) has nothing of ours
// behind it, and Back would leave dsul, so the key goes home instead.
// PhonePageNavigator counts: every client navigation forward adds one, every
// browser Back (popstate) takes one away.

let depth = 0;

export function notePageForward(): void {
  depth += 1;
}

export function notePageBack(): void {
  depth = Math.max(0, depth - 1);
}

/** Whether a page of ours sits behind the one on screen. */
export function hasPageBehind(): boolean {
  return depth > 0;
}

/** For tests. */
export function __resetPhonePagesForTests(): void {
  navigate = null;
  depth = 0;
}
