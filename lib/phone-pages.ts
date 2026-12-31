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
  // The path alone: a query (an item's ?day=) is the same page.
  if (window.location.pathname === href.split('?')[0]) return true;
  navigate(href);
  return true;
}

// ── Back ─────────────────────────────────────────────────────────────────────
//
// The K5 back key is the browser's Back when there is an in-app page behind
// this one, so it and Safari's edge swipe walk the same stack. A page reached
// straight from outside (a shared link, a fresh load) has nothing of ours
// behind it, and Back would leave dsul, so the key goes home instead.
//
// Where the Navigation API answers (Chromium, Safari 26.2+), it is the whole
// answer: every entry after the one this document loaded on was made by an
// in-app navigation, so a page is behind exactly when the current entry's
// index is past that first one. Back and Forward (a button, an edge swipe)
// move the index both ways, so neither can desync it.
//
// Elsewhere PhonePageNavigator keeps a stack of the paths it has seen: a
// client navigation truncates and pushes, and a popstate moves one step
// toward whichever neighbour it landed on, back or forward.

type NavigationLike = { currentEntry?: { index?: number } | null };

function navigationIndex(): number | null {
  if (typeof window === 'undefined') return null;
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  const i = nav?.currentEntry?.index;
  return typeof i === 'number' && i >= 0 ? i : null;
}

let firstIndex: number | null = null;
let stack: string[] = [];
let at = -1;

/** The document's first page: where counting starts. */
export function startPageCount(path: string): void {
  firstIndex = navigationIndex();
  stack = [path];
  at = 0;
}

/** A client navigation forward to `path`. */
export function notePageForward(path: string): void {
  stack = stack.slice(0, at + 1);
  stack.push(path);
  at = stack.length - 1;
}

/** A browser Back or Forward that landed on `path`. */
export function notePagePop(path: string): void {
  if (at > 0 && stack[at - 1] === path) at -= 1;
  else if (stack[at + 1] === path) at += 1;
  else {
    // Somewhere this count never saw: start again from here.
    stack = [path];
    at = 0;
  }
}

/** Whether a page of ours sits `steps` behind the one on screen. */
export function hasPageBehind(steps = 1): boolean {
  const i = navigationIndex();
  if (i !== null && firstIndex !== null) return i - steps >= firstIndex;
  return at >= steps;
}

/** This page's place in the history, where the browser says; null elsewhere. */
export const pageIndex = (): number | null => navigationIndex();

/** Steps back from here to the page before the one at `index` (pageIndex, read there). */
export function pagesSince(index: number | null): number | null {
  const i = navigationIndex();
  return i === null || index === null ? null : i - index + 1;
}

/** For tests. */
export function __resetPhonePagesForTests(): void {
  navigate = null;
  firstIndex = null;
  stack = [];
  at = -1;
}
