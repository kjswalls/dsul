/**
 * Swiping between the phone's tabs (Kirby, 2027-01-01), as numbers and
 * decisions. Braindump, Today and Ask sit side by side in the bar's own order;
 * a sideways swipe that starts on open space carries the page with the finger
 * and brings its neighbour in beside it. hooks/use-tab-swipe.ts moves them.
 *
 * It was taken out once because it fought two other swipes, so both keep
 * theirs: a row's sorting swipe (a finger that starts on a row is the row's),
 * and the browser's own swipe back from the screen's edge.
 */
import type { MobileTab } from './mobile-nav-store';

export type TabPage = 'braindump' | MobileTab;
/** Where a swipe goes along the bar: 1 is a swipe left, to the tab on the right. */
export type SwipeDir = 1 | -1;

/** In a browser tab the screen's edges are its own back and forward swipe. */
export const TAB_SWIPE_EDGE_PX = 24;
/** Let go past this share of the width, and the next tab stays. */
export const TAB_SWIPE_SHARE = 0.35;
/** A flick this fast (px per ms) counts from any distance. */
export const TAB_SWIPE_FLICK = 0.4;
/** The pages' ride home after the finger lifts. */
export const TAB_SWIPE_SETTLE_MS = 300;

/** The tab beside `from`, or null at the end of the row. */
export function neighbourTab(from: TabPage, dir: SwipeDir, askShown: boolean): TabPage | null {
  const order: TabPage[] = askShown || from === 'chat' ? ['braindump', 'today', 'chat'] : ['braindump', 'today'];
  return order[order.indexOf(from) + dir] ?? null;
}

/**
 * Whether letting go changes tabs. `along` is the travel toward the new tab
 * and `speed` its pace at the end, both negative when heading back.
 */
export function tabSwipeCommits(along: number, speed: number, width: number): boolean {
  if (along <= 0) return false;
  if (speed >= TAB_SWIPE_FLICK) return true;
  return along >= width * TAB_SWIPE_SHARE && speed > -TAB_SWIPE_FLICK / 2;
}

/** Things that take a sideways finger themselves, or need a still one. */
const OWNERS = [
  '[data-phone-row]',
  '[data-ghost-row]',
  '[data-no-tab-swipe]',
  '[data-menu-open]',
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '[role="slider"]',
].join(',');

/**
 * Whether what is under the finger keeps this sideways swipe: a row, a field,
 * anything whose `touch-action` says it handles sideways moves, a box that can
 * still scroll that way, or Buckets while it has a part that way
 * (`data-swipe-steps`, components/mobile/phone-buckets.tsx).
 */
export function keepsSideSwipe(target: EventTarget | null, page: Element, dir: SwipeDir): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest(OWNERS)) return true;
  if (target.closest('[data-swipe-steps]')?.getAttribute('data-swipe-steps')?.split(' ').includes(String(dir))) return true;
  for (let el: Element | null = target; el && el !== page; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.touchAction === 'none' || style.touchAction === 'pan-y') return true;
    const room = el.scrollWidth - el.clientWidth;
    if (room > 1 && (style.overflowX === 'auto' || style.overflowX === 'scroll')) {
      if (dir === 1 ? el.scrollLeft < room - 1 : el.scrollLeft > 1) return true;
    }
  }
  return false;
}
